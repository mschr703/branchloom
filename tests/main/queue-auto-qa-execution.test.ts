import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

const browser = vi.hoisted(() => ({ urls: [] as string[], failures: false }));
vi.mock('electron', async () => {
  const { EventEmitter } = await import('node:events');
  class Contents extends EventEmitter {
    private url = '';
    session = { setPermissionRequestHandler: () => undefined, setPermissionCheckHandler: () => undefined,
      on: () => undefined, webRequest: { onBeforeRequest: () => undefined } };
    setWindowOpenHandler() { /* A new window is denied by the caller. */ }
    getURL() { return this.url; }
    async loadURL(url: string) {
      const response = await fetch(url);
      if (!response.ok) throw new Error(`Local preview returned ${response.status}`);
      this.url = url;
      browser.urls.push(url);
      if (browser.failures) this.emit('console-message', { level: 'error', message: 'Synthetic client error', sourceId: url, lineNumber: 1 });
    }
    async executeJavaScript() { return { hasTitle: true, scannedImages: 0, imagesWithoutAlt: 0,
      imagesTruncated: false, clientWidth: 1280, overflowPixels: 0 }; }
    async capturePage() {
      const bytes = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl4bPgAAAAASUVORK5CYII=', 'base64');
      const image = { getSize: () => ({ width: 1280, height: 800 }), resize: () => image, toPNG: () => bytes };
      return image;
    }
  }
  return { BrowserWindow: class {
    private size: [number, number] = [1280, 800];
    private destroyed = false;
    webContents = new Contents();
    setContentSize(width: number, height: number) { this.size = [width, height]; }
    getContentSize() { return this.size; }
    isDestroyed() { return this.destroyed; }
    destroy() { this.destroyed = true; }
  } };
});

import { DevEnvironmentRunner, saveDevEnvironmentProfile } from '../../src/main/dev-environment';
import { ensureCardWorktree } from '../../src/main/git-worktree';
import { runIntegrationTest, setIntegrationTestScript } from '../../src/main/integration-evidence';
import { enqueueIntegration, prepareIntegration } from '../../src/main/integration-queue';
import { queueAutoQaCurrent, queueAutoQaSuperseded, runAutomaticQueueQa } from '../../src/main/queue-auto-qa';
import { StudioStore } from '../../src/main/store';

const roots: string[] = [];
const runners: DevEnvironmentRunner[] = [];
afterEach(() => {
  browser.urls.length = 0;
  browser.failures = false;
  for (const runner of runners.splice(0)) runner.dispose();
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true, maxRetries: 4, retryDelay: 100 });
});

function git(cwd: string, ...args: string[]): string {
  const result = spawnSync('git', args, { cwd, encoding: 'utf8', windowsHide: true });
  if (result.status !== 0) throw new Error(String(result.stderr || result.error));
  return result.stdout.trim();
}

describe('automatic queue browser QA execution', () => {
  it('starts the approved card preview, checks its root page, stops it, and retains only current evidence', async () => {
    const root = mkdtempSync(join(tmpdir(), 'branchloom-auto-qa-run-')); roots.push(root);
    const repo = join(root, 'repo'); const data = join(root, 'data');
    mkdirSync(repo); mkdirSync(data);
    git(repo, 'init', '-q');
    writeFileSync(join(repo, 'server.js'), `const http = require('node:http');
      const port = Number(process.argv[process.argv.indexOf('--port') + 1]);
      http.createServer((_request, response) => { response.writeHead(200, {'content-type':'text/html'});
        response.end('<title>Ready</title><main>Ready</main>'); }).listen(port, '127.0.0.1');`);
    writeFileSync(join(repo, 'package.json'), JSON.stringify({ name: 'synthetic-auto-qa', version: '1.0.0',
      scripts: { verify: 'node -e "process.stdout.write(\'ok\\n\')"' } }));
    git(repo, 'add', '.'); git(repo, '-c', 'user.name=Branchloom Test', '-c', 'user.email=test@example.invalid', 'commit', '-qm', 'base');
    const store = new StudioStore(join(data, 'studio.sqlite'));
    try {
      const project = store.createProject({ name: 'Synthetic QA', path: repo });
      const columns = store.snapshot(project.id).columns;
      const card = store.createCard({ projectId: project.id, columnId: columns[0]!.id, title: 'Checked card' });
      const tree = ensureCardWorktree(store, card.id);
      const agent = store.agents()[0]!;
      const session = store.createSession({ cardId: card.id, agentId: agent.id, worktreePath: tree.path });
      writeFileSync(join(tree.path, 'feature.txt'), 'synthetic feature');
      git(tree.path, 'add', '.'); git(tree.path, '-c', 'user.name=Branchloom Test', '-c', 'user.email=test@example.invalid', 'commit', '-qm', 'feature');
      store.finishSession(session.id, 'exited', 0);
      setIntegrationTestScript(store, { projectId: project.id, scriptName: 'verify' });
      store.setQueueAutoTest({ projectId: project.id, enabled: true, confirm: true });
      saveDevEnvironmentProfile(store, { projectId: project.id, executable: process.execPath,
        args: ['server.js', '--host', '127.0.0.1', '--port', '{port}'], healthPath: '/', healthMarker: 'Ready' });
      store.setQueueAutoQa({ projectId: project.id, enabled: true, confirm: true });
      const workflow = store.createWorkflow({ projectId: project.id, name: 'Check', cardIds: [card.id],
        steps: [{ id: 'execute', columnId: columns[2]!.id, agentId: agent.id, requireApproval: false }] });
      store.saveProjectQueue({ projectId: project.id, state: 'running', templateWorkflowId: workflow.id,
        activeWorkflowId: workflow.id, pauseReason: null });
      enqueueIntegration(store, card.id); prepareIntegration(store, card.id);
      const activation = store.db.prepare('SELECT id FROM queue_activations WHERE project_id = ? AND ended_at IS NULL')
        .get(project.id) as { id: string };
      expect((await runIntegrationTest(store, card.id, undefined, undefined, activation.id)).state).toBe('passed');
      const runner = new DevEnvironmentRunner(store); runners.push(runner);
      // The queue may work on another card at the same time and began that one first.
      const other = store.createCard({ projectId: project.id, columnId: columns[1]!.id, title: 'Other card' });
      const first = store.createWorkflow({ projectId: project.id, name: 'First', cardIds: [other.id], steps: workflow.steps });
      store.saveActiveQueueWorkflows(project.id, [first.id, workflow.id]);
      await runAutomaticQueueQa(store, runner, project.id, workflow.id, card.id);
      expect(browser.urls).toEqual([expect.stringMatching(/^http:\/\/127\.0\.0\.1:\d+\/$/)]);
      expect(runner.card(card.id)?.state).toBe('stopped');
      expect(queueAutoQaCurrent(store, project.id, workflow.id, card.id)).toBe(true);
      const report = store.db.prepare('SELECT status, page_check, screenshot_png FROM card_qa_reports WHERE card_id = ?')
        .get(card.id) as { status: string; page_check: string; screenshot_png: Buffer };
      expect(report).toMatchObject({ status: 'passed', page_check: 'complete' });
      expect(report.screenshot_png.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a');
      // Corrections after a review lead to a new commit, which the same queue start checks once more.
      writeFileSync(join(tree.path, 'feature.txt'), 'corrected feature');
      git(tree.path, 'add', '.'); git(tree.path, '-c', 'user.name=Branchloom Test', '-c', 'user.email=test@example.invalid', 'commit', '-qm', 'corrected');
      prepareIntegration(store, card.id);
      expect((await runIntegrationTest(store, card.id, undefined, undefined, activation.id)).state).toBe('passed');
      expect(queueAutoQaCurrent(store, project.id, workflow.id, card.id)).toBe(false);
      expect(queueAutoQaSuperseded(store, project.id, card.id)).toBe(false);
      await runAutomaticQueueQa(store, runner, project.id, workflow.id, card.id);
      expect(queueAutoQaCurrent(store, project.id, workflow.id, card.id)).toBe(true);
      browser.failures = true;
      await expect(runAutomaticQueueQa(store, runner, project.id, workflow.id, card.id)).rejects.toThrow('Browser QA did not pass');
      expect(runner.card(card.id)?.state).toBe('stopped');
      expect(queueAutoQaSuperseded(store, project.id, card.id)).toBe(true);
      expect(queueAutoQaCurrent(store, project.id, workflow.id, card.id)).toBe(false);
      store.saveProjectQueue({ projectId: project.id, state: 'paused', templateWorkflowId: workflow.id,
        activeWorkflowId: workflow.id, pauseReason: 'synthetic pause' });
      expect(queueAutoQaCurrent(store, project.id, workflow.id, card.id)).toBe(false);
    } finally { store.close(); }
  }, 120_000);
});
