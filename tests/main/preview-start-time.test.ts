import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DevEnvironmentRunner, saveDevEnvironmentProfile } from '../../src/main/dev-environment';
import { ensureCardWorktree } from '../../src/main/git-worktree';
import { runIntegrationTest, setIntegrationTestScript } from '../../src/main/integration-evidence';
import { enqueueIntegration, prepareIntegration } from '../../src/main/integration-queue';
import { runAutomaticQueueQa } from '../../src/main/queue-auto-qa';
import { StudioStore } from '../../src/main/store';

/** Listens at once, but answers only after its first build, like the servers of larger frameworks do. */
const server = `const http = require('node:http'), fs = require('node:fs');
const port = Number(process.argv[process.argv.indexOf('--port') + 1]), takes = Number(process.argv[2]);
http.createServer((_request, response) => {
  const answer = () => fs.existsSync('built') ? setTimeout(() => response.end('<title>Shop</title>'), takes) : setTimeout(answer, 50);
  answer();
}).listen(port, '127.0.0.1', () => console.log('building'));
`;

let root: string, store: StudioStore, runner: DevEnvironmentRunner, projectId: string, cardId: string, folder: string;
/** The clock can be moved, so a build of most of a minute takes no time here. */
let ahead: number;
const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, windowsHide: true, stdio: 'pipe' });
const commit = (cwd: string, message: string) => {
  git(cwd, 'add', '.');
  git(cwd, '-c', 'user.name=Branchloom Test', '-c', 'user.email=test@example.invalid', 'commit', '-qm', message);
};
const save = (takes = 0) => saveDevEnvironmentProfile(store, { projectId, executable: process.execPath,
  args: ['server.js', String(takes), '--host', '127.0.0.1', '--port', '{port}'], healthPath: '/', healthMarker: 'Shop' });
const built = () => { writeFileSync(join(folder, 'built'), ''); };
const building = () => vi.waitFor(() => { expect(runner.card(cardId)?.output).toContain('building'); }, { timeout: 90_000, interval: 50 });
const settled = () => vi.waitFor(() => {
  const run = runner.card(cardId)!;
  expect(run.state).not.toBe('starting');
  return run;
}, { timeout: 90_000, interval: 50 });

beforeEach(() => {
  ahead = 0;
  const now = Date.now;
  vi.spyOn(Date, 'now').mockImplementation(() => now() + ahead);
  root = mkdtempSync(join(tmpdir(), 'branchloom-preview-start-'));
  const repo = join(root, 'repo');
  mkdirSync(repo);
  git(repo, 'init', '-q');
  writeFileSync(join(repo, 'server.js'), server);
  writeFileSync(join(repo, '.gitignore'), 'built\n');
  writeFileSync(join(repo, 'package.json'), JSON.stringify({ name: 'synthetic-shop', version: '1.0.0', scripts: { verify: 'node -e "process.exit(0)"' } }));
  commit(repo, 'base');
  store = new StudioStore(join(root, 'studio.sqlite'));
  projectId = store.createProject({ name: 'Synthetic shop', path: repo }).id;
  cardId = store.createCard({ projectId, columnId: store.snapshot(projectId).columns[0]!.id, title: 'Shop page' }).id;
  folder = ensureCardWorktree(store, cardId).path;
  runner = new DevEnvironmentRunner(store);
});
afterEach(() => {
  runner.dispose();
  store.close();
  vi.restoreAllMocks();
  rmSync(root, { recursive: true, force: true, maxRetries: 4, retryDelay: 100 });
});

// A card has a fresh folder without any cache of earlier builds, so its first page always takes the longest.
describe('the time a card preview has to start', () => {
  it('lasts while the server still builds its first page', async () => {
    save();
    await runner.start(cardId);
    await building();
    ahead = 50_000;
    built();
    expect(await settled()).toMatchObject({ state: 'ready' });
  });

  it('is enough for a project whose every page takes longer than a second', async () => {
    save(1_500);
    built();
    await runner.start(cardId);
    expect(await settled()).toMatchObject({ state: 'ready' });
  });

  it('never lasts longer than a minute, not even while a page is still being answered', async () => {
    save();
    await runner.start(cardId);
    ahead = 59_000;
    const from = performance.now();
    expect(await settled()).toMatchObject({ state: 'failed', output: expect.stringContaining('Readiness marker was not found') });
    // One page alone may take fifteen seconds.
    expect(performance.now() - from).toBeLessThan(12_000);
  });

  it('ends at once when somebody stops the preview', async () => {
    save();
    const run = await runner.start(cardId);
    await building();
    expect(runner.stop(run.id).state).toBe('stopped');
    built();
    await new Promise(resolve => setTimeout(resolve, 600));
    expect(runner.card(cardId)).toMatchObject({ id: run.id, state: 'stopped' });
  });

  it('is waited for by the page check of the queue as well', async () => {
    const columns = store.snapshot(projectId).columns, agentId = store.agents()[0]!.id;
    const session = store.createSession({ cardId, agentId, worktreePath: folder });
    writeFileSync(join(folder, 'page.txt'), 'synthetic page');
    commit(folder, 'page');
    store.finishSession(session.id, 'exited', 0);
    setIntegrationTestScript(store, { projectId, scriptName: 'verify' });
    store.setQueueAutoTest({ projectId, enabled: true, confirm: true });
    save();
    store.setQueueAutoQa({ projectId, enabled: true, confirm: true });
    const workflow = store.createWorkflow({ projectId, name: 'Check', cardIds: [cardId],
      steps: [{ id: 'execute', columnId: columns[2]!.id, agentId, requireApproval: false }] });
    store.saveProjectQueue({ projectId, state: 'running', templateWorkflowId: workflow.id, activeWorkflowId: workflow.id, pauseReason: null });
    enqueueIntegration(store, cardId); prepareIntegration(store, cardId);
    const activation = store.db.prepare('SELECT id FROM queue_activations WHERE project_id = ? AND ended_at IS NULL').pluck().get(projectId) as string;
    expect((await runIntegrationTest(store, cardId, undefined, undefined, activation)).state).toBe('passed');
    // Only the way to the page matters here. The page itself needs a window.
    vi.spyOn(runner, 'verifyCurrentPreviewAsync').mockRejectedValue(new Error('The page is called now.'));
    const check = runAutomaticQueueQa(store, runner, projectId, workflow.id, cardId).then(() => 'passed', (reason: Error) => reason.message);
    await building();
    ahead = 50_000;
    // Long enough for a check that has already given up to say so.
    await new Promise(resolve => setTimeout(resolve, 600));
    built();
    expect(await check).toBe('The page is called now.');
    expect(runner.card(cardId)?.state).toBe('stopped');
  });
});
