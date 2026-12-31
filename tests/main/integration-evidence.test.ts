import { afterEach, describe, expect, it, vi } from 'vitest';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { attestIntegrationReview, integrationEvidence, npmScriptApprovalHash, runIntegrationTest, runNpm, setIntegrationTestScript, stopIntegrationTest } from '../../src/main/integration-evidence';
import { approveIntegration, enqueueIntegration, prepareIntegration } from '../../src/main/integration-queue';
import { ensureCardWorktree } from '../../src/main/git-worktree';
import { createCardCriterion } from '../../src/main/card-acceptance';
import { keepDecision } from '../../src/main/decisions';
import { addStarterRules, updateReviewRule } from '../../src/main/review-rules';
import { setProjectRunCapacity } from '../../src/main/parallel-runs';
import { StudioStore } from '../../src/main/store';
import { ProjectQueueEngine, testCompletedQueueCard } from '../../src/main/queue';
import { CustomRoles } from '../../src/main/custom-roles';
import { WorkflowEngine } from '../../src/main/workflows';
import { queueResults } from '../../src/main/queue-results';
import type { SessionRunner } from '../../src/main/cli';
import { outlivingScript, withinSeconds } from './outliving-process';

const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); });

function git(cwd: string, args: string[]): string {
  const result = spawnSync('git', args, { cwd, encoding: 'utf8', windowsHide: true });
  if (result.status !== 0) throw new Error(String(result.stderr || result.error));
  return result.stdout.trim();
}
function commit(cwd: string, file: string, text: string): string {
  writeFileSync(join(cwd, file), text);
  git(cwd, ['add', '--', file]);
  git(cwd, ['-c', 'user.name=Branchloom Test', '-c', 'user.email=branchloom-test@example.invalid', 'commit', '-qm', 'Synthetic change']);
  return git(cwd, ['rev-parse', 'HEAD']);
}
function fixture(script = 'node -e "process.stdout.write(\'verified\\n\')"', queueIntegration = true) {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-integration-evidence-'));
  roots.push(root);
  const repo = join(root, 'repo'); const data = join(root, 'data');
  mkdirSync(repo); mkdirSync(data);
  git(repo, ['init', '-q']);
  commit(repo, 'package.json', JSON.stringify({ name: 'synthetic-integration', version: '1.0.0', scripts: { verify: script } }));
  const dbPath = join(data, 'studio.sqlite');
  const store = new StudioStore(dbPath);
  const project = store.createProject({ name: 'Synthetic', path: repo });
  const columnId = store.snapshot(project.id).columns[0]!.id;
  const card = store.createCard({ projectId: project.id, columnId, title: 'Feature' });
  const tree = ensureCardWorktree(store, card.id);
  const session = store.createSession({ cardId: card.id, agentId: store.agents()[0]!.id, worktreePath: tree.path });
  const sourceHead = commit(tree.path, 'feature.txt', 'feature');
  store.finishSession(session.id, 'exited', 0);
  if (queueIntegration) { enqueueIntegration(store, card.id); prepareIntegration(store, card.id); }
  return { store, project, card, tree, sourceHead, repo, dbPath };
}

describe('commit-bound integration evidence', () => {
  it('requires the current configured test for a mandatory role even with a manual review', async () => {
    const { store, project, card, repo, sourceHead } = fixture();
    try {
      const projectId = project.id;
      const roles = new CustomRoles(store, {} as never);
      const agentId = store.agents().find(agent => agent.enabled)!.id;
      await roles.handle({ projectId, action: 'save', revision: 0, role: {
        name: 'Verifier', mission: 'Check the prepared change.', mode: 'required',
        agentId, tools: [], skills: [], advisor: null,
      } });
      const merge = () => approveIntegration(store, { cardId: card.id, confirm: true });
      attestIntegrationReview(store, { cardId: card.id, confirm: true });
      expect(merge).toThrow('Required role check');
      setIntegrationTestScript(store, { projectId, scriptName: 'verify' });
      const receipt = await runIntegrationTest(store, card.id);
      expect(receipt.state).toBe('passed');
      setIntegrationTestScript(store, { projectId, scriptName: '' });
      expect(merge).toThrow('Required role check');
      expect(git(repo, ['rev-parse', 'HEAD'])).not.toBe(sourceHead);
      setIntegrationTestScript(store, { projectId, scriptName: 'verify' });
      expect(merge().state).toBe('integrated');
      expect(git(repo, ['rev-parse', 'HEAD'])).toBe(sourceHead);
    } finally { store.close(); }
  });

  it('adds queue provenance to an existing test history without changing old receipts', () => {
    const { store, dbPath } = fixture();
    store.db.exec('ALTER TABLE integration_test_runs DROP COLUMN queue_activation_id');
    store.close();
    const reopened = new StudioStore(dbPath);
    try {
      const columns = reopened.db.pragma('table_info(integration_test_runs)') as Array<{ name: string }>;
      expect(columns.some((column) => column.name === 'queue_activation_id')).toBe(true);
    } finally { reopened.close(); }
  });

  it('records a passing check for a completed queue card without integrating its commit', async () => {
    const { store, project, card, tree, sourceHead, repo } = fixture(undefined, false);
    try {
      setProjectRunCapacity(store, { projectId: project.id, capacity: 1 });
      setIntegrationTestScript(store, { projectId: project.id, scriptName: 'verify' });
      store.setQueueAutoTest({ projectId: project.id, enabled: true, confirm: true });
      const columnId = store.snapshot(project.id).columns[0]!.id;
      const workflow = store.createWorkflow({ projectId: project.id, name: 'Check only', cardIds: [card.id],
        steps: [{ id: 'check', columnId, agentId: store.agents()[0]!.id, requireApproval: false }] });
      store.saveProjectQueue({ projectId: project.id, state: 'running', templateWorkflowId: workflow.id,
        activeWorkflowId: workflow.id, pauseReason: null });
      await testCompletedQueueCard(store, project.id, workflow.id, card.id);
      const receipt = integrationEvidence(store, card.id).test;
      expect(receipt).toMatchObject({ state: 'passed', current: true, sourceHead });
      const activation = queueResults(store, project.id).latestActivation;
      expect(receipt?.queueActivationId).toBe(activation?.id);
      expect(store.db.prepare('SELECT queue_activation_id FROM integration_test_runs WHERE id = ?').get(receipt?.id))
        .toEqual({ queue_activation_id: activation?.id });
      expect(receipt?.scriptHash).toBe(npmScriptApprovalHash(repo, 'verify'));
      const second = store.createCard({ projectId: project.id, columnId, title: 'Next synthetic card' });
      store.db.prepare("UPDATE workflows SET state = 'done', current_step = 1 WHERE id = ?").run(workflow.id);
      const runner = { start: ({ cardId, agentId }: { cardId: string; agentId: string }) => store.createSession({ cardId, agentId }),
        stop: () => undefined } as unknown as SessionRunner;
      const queue = new ProjectQueueEngine(store, new WorkflowEngine(store, runner));
      store.db.prepare('UPDATE project_queues SET auto_test_script_hash = ? WHERE project_id = ?')
        .run(createHash('sha256').update('different approval').digest('hex'), project.id);
      queue.onBoardChanged(project.id);
      expect(store.projectQueue(project.id).state).toBe('paused');
      expect(store.activeSessionForProject(project.id)).toBeNull();
      store.db.prepare('UPDATE project_queues SET auto_test_script_hash = ? WHERE project_id = ?')
        .run(receipt?.scriptHash, project.id);
      queue.setState({ projectId: project.id, state: 'running' });
      expect(store.projectQueue(project.id).state).toBe('paused');
      expect(store.activeSessionForProject(project.id)).toBeNull();
      const manual = await runIntegrationTest(store, card.id);
      expect(manual).toMatchObject({ state: 'passed', current: true, queueActivationId: null });
      queue.setState({ projectId: project.id, state: 'running' });
      expect(store.projectQueue(project.id).state).toBe('running');
      expect(store.activeSessionForProject(project.id)?.cardId).toBe(second.id);
      queue.dispose();
      expect(git(repo, ['rev-parse', 'HEAD'])).not.toBe(sourceHead);
      expect(git(tree.path, ['rev-parse', 'HEAD'])).toBe(sourceHead);
    } finally { store.close(); }
  });

  it('refuses an unattended test when the prepared npm script differs from the approved body', async () => {
    const { store, project, card } = fixture();
    try {
      setIntegrationTestScript(store, { projectId: project.id, scriptName: 'verify' });
      const expected = createHash('sha256').update('a different approved script').digest('hex');
      await expect(runIntegrationTest(store, card.id, undefined, expected)).rejects.toThrow('script changed');
      expect(integrationEvidence(store, card.id).test).toBeNull();
    } finally { store.close(); }
  });

  it('rejects a new npm pre-script before running the approved main script', async () => {
    const { store, project, card, tree, repo } = fixture();
    try {
      setIntegrationTestScript(store, { projectId: project.id, scriptName: 'verify' });
      const approved = npmScriptApprovalHash(repo, 'verify');
      const manifest = JSON.parse(readFileSync(join(repo, 'package.json'), 'utf8')) as { scripts: Record<string, string> };
      manifest.scripts.preverify = 'node -e "process.exit(1)"';
      commit(tree.path, 'package.json', JSON.stringify(manifest));
      prepareIntegration(store, card.id);
      await expect(runIntegrationTest(store, card.id, undefined, approved)).rejects.toThrow('script changed');
      expect(integrationEvidence(store, card.id).test).toBeNull();
    } finally { store.close(); }
  });

  it('runs a configured npm script in an isolated checkout and gates the manual merge', async () => {
    const { store, project, card, tree, sourceHead, repo } = fixture();
    try {
      setIntegrationTestScript(store, { projectId: project.id, scriptName: 'verify' });
      expect(() => approveIntegration(store, { cardId: card.id, confirm: true })).toThrow('Review');
      attestIntegrationReview(store, { cardId: card.id, confirm: true });
      expect(() => approveIntegration(store, { cardId: card.id, confirm: true })).toThrow('configured test');
      const test = await runIntegrationTest(store, card.id);
      expect(test).toMatchObject({ state: 'passed', current: true, sourceHead, scriptName: 'verify', exitCode: 0 });
      expect(store.db.prepare('SELECT queue_activation_id FROM integration_test_runs WHERE id = ?').get(test.id))
        .toEqual({ queue_activation_id: null });
      expect(test.queueActivationId).toBeNull();
      expect(test.outputTail).toContain('verified');
      expect(git(tree.path, ['status', '--porcelain'])).toBe('');
      expect(approveIntegration(store, { cardId: card.id, confirm: true }).state).toBe('integrated');
      expect(git(repo, ['rev-parse', 'HEAD'])).toBe(sourceHead);
    } finally { store.close(); }
  });

  it('distinguishes an exact adoption from manual edits, another branch, a later commit and a merged result', async () => {
    const { store, project, card, repo, sourceHead } = fixture();
    try {
      setIntegrationTestScript(store, { projectId: project.id, scriptName: 'verify' });
      attestIntegrationReview(store, { cardId: card.id, confirm: true });
      expect((await runIntegrationTest(store, card.id)).state).toBe('passed');
      const adopted = approveIntegration(store, { cardId: card.id, confirm: true });
      expect(adopted.integratedHead).toBe(sourceHead);
      const check = (adoptedCurrent: boolean | null) => {
        const evidence = integrationEvidence(store, card.id);
        expect(evidence.test).toMatchObject({ state: 'passed', current: false, adoptedCurrent });
        expect(evidence.review).toMatchObject({ current: false, adoptedCurrent });
      };
      check(true);
      for (const flag of ['assume-unchanged', 'skip-worktree']) {
        git(repo, ['update-index', '--' + flag, 'feature.txt']);
        writeFileSync(join(repo, 'feature.txt'), 'ignored correction');
        check(null);
        git(repo, ['update-index', '--no-' + flag, 'feature.txt']);
        writeFileSync(join(repo, 'feature.txt'), 'feature');
        check(true);
      }
      writeFileSync(join(repo, 'feature.txt'), 'manual correction');
      check(false);
      writeFileSync(join(repo, 'feature.txt'), 'feature');
      check(true);
      git(repo, ['checkout', '-qb', 'foreign']);
      check(false);
      commit(repo, 'feature.txt', 'other work');
      git(repo, ['checkout', '-q', adopted.targetBranch]);
      check(true);
      writeFileSync(join(repo, 'extra.txt'), 'new file');
      check(false);
      commit(repo, 'extra.txt', 'new file');
      check(false);
      git(repo, ['-c', 'user.name=Branchloom Test', '-c', 'user.email=branchloom-test@example.invalid',
        'merge', '-q', '--no-edit', 'foreign']);
      // A joint adoption can record the merge as integrated_head. The individual test only ran on sourceHead.
      store.db.prepare('UPDATE integration_items SET integrated_head = ? WHERE id = ?')
        .run(git(repo, ['rev-parse', 'HEAD']), adopted.id);
      check(false);
    } finally { store.close(); }
  });

  it('keeps failed and source-mutating scripts from passing the gate', async () => {
    for (const [script, state] of [
      ['node -e "process.exit(2)"', 'failed'],
      ['node -e "require(\'fs\').writeFileSync(\'extra.txt\', \'changed\')"', 'stale'],
    ]) {
      const { store, project, card } = fixture(script);
      try {
        setIntegrationTestScript(store, { projectId: project.id, scriptName: 'verify' });
        attestIntegrationReview(store, { cardId: card.id, confirm: true });
        expect((await runIntegrationTest(store, card.id)).state).toBe(state);
        expect(() => approveIntegration(store, { cardId: card.id, confirm: true })).toThrow('configured test');
      } finally { store.close(); }
    }
  });

  it('invalidates review and test on changed card or target without repeating the test', async () => {
    const { store, project, card, repo } = fixture();
    try {
      setIntegrationTestScript(store, { projectId: project.id, scriptName: 'verify' });
      attestIntegrationReview(store, { cardId: card.id, confirm: true });
      await runIntegrationTest(store, card.id);
      createCardCriterion(store, { cardId: card.id, text: 'An error state is visible.' });
      expect(integrationEvidence(store, card.id).test?.current).toBe(false);
      expect(integrationEvidence(store, card.id).review?.current).toBe(false);
      prepareIntegration(store, card.id);
      expect(() => approveIntegration(store, { cardId: card.id, confirm: true })).toThrow('Review');
      attestIntegrationReview(store, { cardId: card.id, confirm: true });
      expect(() => approveIntegration(store, { cardId: card.id, confirm: true })).toThrow('configured test');
      commit(repo, 'other.txt', 'other');
      expect(integrationEvidence(store, card.id).review?.current).toBe(false);
    } finally { store.close(); }
  });

  it('asks for a new look when a decision that may concern the card arrives while its result is on screen', async () => {
    const { store, project, card, repo, sourceHead } = fixture();
    try {
      const look = async () => {
        expect(prepareIntegration(store, card.id).state).toBe('ready');
        expect((await runIntegrationTest(store, card.id)).state).toBe('passed');
        return attestIntegrationReview(store, { cardId: card.id, confirm: true });
      };
      const adopt = () => approveIntegration(store, { cardId: card.id, confirm: true });
      setIntegrationTestScript(store, { projectId: project.id, scriptName: 'verify' });
      const first = await look();
      expect(first).toMatchObject({ review: { current: true }, test: { current: true } });
      expect(first).not.toHaveProperty('requirements');

      keepDecision(store, { projectId: project.id, what: 'Neben dem Feature steht eine gelbe Lampe.', why: '', replaces: [], language: 'de' });
      const nearby = [{ kind: 'decision', change: 'new', text: 'Neben dem Feature steht eine gelbe Lampe.', via: 'possible', words: ['Feature'] }];
      expect(integrationEvidence(store, card.id)).toMatchObject({ review: { current: false }, test: { current: false }, requirements: { changed: [], nearby } });
      expect(() => attestIntegrationReview(store, { cardId: card.id, confirm: true })).toThrow('Card changed since preparation');
      expect(adopt).toThrow('Card changed since preparation');
      expect(git(repo, ['rev-parse', 'HEAD'])).not.toBe(sourceHead);

      expect(await look()).toMatchObject({ review: { current: true }, test: { current: true }, requirements: { changed: [], nearby } });
      expect(adopt().state).toBe('integrated');
      expect(git(repo, ['rev-parse', 'HEAD'])).toBe(sourceHead);
    } finally { store.close(); }
  }, 60_000);

  it('keeps test and review for a rule that is only about the talk, and names it before the result goes in', async () => {
    const { store, project, card, repo, sourceHead } = fixture();
    try {
      setIntegrationTestScript(store, { projectId: project.id, scriptName: 'verify' });
      expect((await runIntegrationTest(store, card.id)).state).toBe('passed');
      attestIntegrationReview(store, { cardId: card.id, confirm: true });
      const [rule] = addStarterRules(store, { projectId: project.id, rules: ['Antworte auf Deutsch.'] });
      expect(integrationEvidence(store, card.id)).toMatchObject({ review: { current: false }, test: { current: false }, requirements: { changed: [{ kind: 'rule' }], nearby: [] } });
      expect(() => approveIntegration(store, { cardId: card.id, confirm: true })).toThrow('Card changed since preparation');
      updateReviewRule(store, { projectId: project.id, id: rule!.id, talkOnly: true });
      expect(integrationEvidence(store, card.id)).toMatchObject({ review: { current: true }, test: { current: true },
        requirements: { changed: [], nearby: [{ kind: 'rule', change: 'new', text: 'Antworte auf Deutsch.', talkOnly: true }] } });
      expect(approveIntegration(store, { cardId: card.id, confirm: true }).state).toBe('integrated');
      expect(git(repo, ['rev-parse', 'HEAD'])).toBe(sourceHead);
    } finally { store.close(); }
  }, 60_000);

  it('marks an orphaned running test interrupted after restart and never replays it', () => {
    const { store, project, card, dbPath } = fixture();
    setIntegrationTestScript(store, { projectId: project.id, scriptName: 'verify' });
    const item = store.db.prepare('SELECT id, source_head, target_head, card_fingerprint FROM integration_items WHERE card_id = ?').get(card.id) as {
      id: number; source_head: string; target_head: string; card_fingerprint: string;
    };
    store.db.prepare(`INSERT INTO integration_test_runs (item_id, card_id, source_head, target_head, card_fingerprint, script_name, script_hash,
      state, exit_code, output_tail, started_at, ended_at, owner_pid) VALUES (?, ?, ?, ?, ?, 'verify', 'hash', 'running', NULL, '', ?, NULL, NULL)`)
      .run(item.id, card.id, item.source_head, item.target_head, item.card_fingerprint, new Date().toISOString());
    store.close();
    const reopened = new StudioStore(dbPath);
    try {
      expect(integrationEvidence(reopened, card.id).test?.state).toBe('interrupted');
      expect(() => approveIntegration(reopened, { cardId: card.id, confirm: true })).toThrow('Review');
    } finally { reopened.close(); }
  });

  it('does not merge while a test is running even if its project script is cleared', () => {
    const { store, project, card, repo } = fixture();
    try {
      attestIntegrationReview(store, { cardId: card.id, confirm: true });
      const item = store.db.prepare('SELECT id, source_head, target_head, card_fingerprint FROM integration_items WHERE card_id = ?').get(card.id) as {
        id: number; source_head: string; target_head: string; card_fingerprint: string;
      };
      store.db.prepare(`INSERT INTO integration_test_runs (item_id, card_id, source_head, target_head, card_fingerprint, script_name, script_hash,
        state, exit_code, output_tail, started_at, ended_at, owner_pid) VALUES (?, ?, ?, ?, ?, 'verify', 'hash', 'running', NULL, '', ?, NULL, ?)`)
        .run(item.id, card.id, item.source_head, item.target_head, item.card_fingerprint, new Date().toISOString(), process.pid);
      setIntegrationTestScript(store, { projectId: project.id, scriptName: '' });
      const before = git(repo, ['rev-parse', 'HEAD']);
      expect(() => approveIntegration(store, { cardId: card.id, confirm: true })).toThrow('still running');
      expect(git(repo, ['rev-parse', 'HEAD'])).toBe(before);
    } finally { store.close(); }
  });

  it('times out a long script and keeps its result blocked', async () => {
    const { store, project, card } = fixture('node -e "setTimeout(() => process.exit(0), 5000)"');
    try {
      setIntegrationTestScript(store, { projectId: project.id, scriptName: 'verify' });
      attestIntegrationReview(store, { cardId: card.id, confirm: true });
      const result = await runIntegrationTest(store, card.id, 150);
      expect(result.state).not.toBe('passed');
      expect(result.outputTail).toContain('timed out');
      expect(() => approveIntegration(store, { cardId: card.id, confirm: true })).toThrow('configured test');
    } finally { store.close(); }
  });

  it('keeps the result although something that outlives the test still sits in its folder, which goes later', async () => {
    const { store, project, card, tree, repo } = fixture('node leaves.cjs', false), alive = join(repo, '..', 'alive'), over = join(repo, '..', 'over');
    commit(tree.path, 'leaves.cjs', outlivingScript(alive, over, true));
    enqueueIntegration(store, card.id); prepareIntegration(store, card.id);
    setIntegrationTestScript(store, { projectId: project.id, scriptName: 'verify' });
    attestIntegrationReview(store, { cardId: card.id, confirm: true });
    const run = runIntegrationTest(store, card.id);
    try {
      await vi.waitFor(() => expect(readFileSync(alive, 'utf8')).toContain('checkout'), { timeout: 30_000 });
      stopIntegrationTest(card.id);
      expect(await run).toMatchObject({ state: 'failed', outputTail: expect.stringContaining('Test stopped') });
    } finally { writeFileSync(over, ''); await run.catch(() => undefined); store.close(); }
    await vi.waitFor(() => expect(existsSync(readFileSync(alive, 'utf8'))).toBe(false), { timeout: 30_000 });
  });
});

describe('isolating the approved npm check', () => {
  it('only accepts a simple script name or the installation step and respects pre-cancellation', async () => {
    const root = mkdtempSync(join(tmpdir(), 'branchloom-command-')); roots.push(root);
    writeFileSync(join(root, 'package.json'), JSON.stringify({ scripts: { test: 'node -v' } }));
    for (const command of ['--version', ['run', 'test', '--version'], ['help']])
      await expect(runNpm(root, command, 10_000)).rejects.toThrow(/command|script/i);
    await expect(runNpm(root, 'test', 10_000, AbortSignal.abort())).rejects.toMatchObject({ name: 'AbortError' });
  });

  it('installs only locked dependencies without install hooks and runs the approved lifecycle with the device shell', async () => {
    const root = mkdtempSync(join(tmpdir(), 'branchloom-tool-')); roots.push(root);
    const steps = ['pretest', 'test', 'posttest'];
    const scripts = Object.fromEntries([...steps, 'postinstall'].map(step => [step, 'node record.cjs ' + step]));
    writeFileSync(join(root, 'record.cjs'), "require('node:fs').appendFileSync('steps', process.argv[2] + ' ');");
    writeFileSync(join(root, 'package.json'), JSON.stringify({ name: 'fixture', version: '1.0.0', scripts }));
    writeFileSync(join(root, 'package-lock.json'), JSON.stringify({ lockfileVersion: 3, packages: { '': { name: 'fixture', version: '1.0.0' } } }));
    expect(await runNpm(root, ['ci'], 60_000)).toMatchObject({ exitCode: 0, timedOut: false });
    expect(existsSync(join(root, 'steps'))).toBe(false);
    writeFileSync(join(root, '.npmrc'), 'script-shell=unavailable-shell\nignore-scripts=true\n');
    expect(await runNpm(root, ['run', 'test'], 60_000)).toMatchObject({ exitCode: 0, timedOut: false });
    expect(readFileSync(join(root, 'steps'), 'utf8').trim().split(' ')).toEqual(steps);
  }, 125_000);
});

describe('stopping a script of the project', () => {
  it.each(['stopped', 'out of time'])('does not wait for something that outlives it and still holds its output, when %s', async how => {
    const root = mkdtempSync(join(tmpdir(), 'branchloom-npm-')), alive = join(root, 'alive'), over = join(root, 'over'), stopper = new AbortController();
    roots.push(root);
    writeFileSync(join(root, 'test.cjs'), outlivingScript(alive, over));
    writeFileSync(join(root, 'package.json'), JSON.stringify({ name: 'shop', scripts: { test: 'node test.cjs' } }));
    const run = runNpm(root, 'test', how === 'stopped' ? 60_000 : 6_000, stopper.signal);
    try {
      await vi.waitFor(() => expect(existsSync(alive)).toBe(true), { timeout: 20_000 });
      if (how === 'stopped') stopper.abort();
      expect(await withinSeconds(run)).toMatchObject({ timedOut: how !== 'stopped' });
    } finally { writeFileSync(over, ''); await run; }
  });
});
