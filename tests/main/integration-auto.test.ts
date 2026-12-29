import { afterEach, describe, expect, it, vi } from 'vitest';
import { randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { attestIntegrationReview, runIntegrationTest, setIntegrationTestScript } from '../../src/main/integration-evidence';
import { advanceAutomaticIntegrations, enqueueIntegration, integrationPolicy, integrationQueue, prepareIntegration, setIntegrationPolicy } from '../../src/main/integration-queue';
import { ensureCardWorktree } from '../../src/main/git-worktree';
import { saveDevEnvironmentProfile } from '../../src/main/dev-environment';
import { setProjectRunPause } from '../../src/main/project-pause';
import { StudioStore } from '../../src/main/store';
import { postLocalCoordination, recordTeamCoordinationLaunch, saveTeamCoordination } from '../../src/main/team-coordination';
import { createTeamWorkspace } from '../../src/main/team-workspace';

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
function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-integration-auto-'));
  roots.push(root);
  const repo = join(root, 'repo'); const data = join(root, 'data');
  mkdirSync(repo); mkdirSync(data); git(repo, ['init', '-q']);
  commit(repo, 'package.json', JSON.stringify({ name: 'synthetic-integration-auto', version: '1.0.0',
    scripts: { verify: 'node -e "process.stdout.write(\'AUTO_TEST_OK\\n\')"' } }));
  const dbPath = join(data, 'studio.sqlite');
  const store = new StudioStore(dbPath);
  const project = store.createProject({ name: 'Synthetic', path: repo });
  const columnId = store.snapshot(project.id).columns[0]!.id;
  function completedCard(name: string, file: string) {
    const card = store.createCard({ projectId: project.id, columnId, title: name });
    const tree = ensureCardWorktree(store, card.id);
    const session = store.createSession({ cardId: card.id, agentId: store.agents()[0]!.id, worktreePath: tree.path });
    const head = commit(tree.path, file, name);
    store.finishSession(session.id, 'exited', 0);
    enqueueIntegration(store, card.id);
    prepareIntegration(store, card.id);
    return { card, tree, head };
  }
  return { store, project, repo, dbPath, completedCard };
}

describe('opt-in automatic integration', () => {
  it('holds a reviewed, tested merge when the team asks a question or changes the agreement', async () => {
    const f = fixture();
    try {
      const { card, tree } = f.completedCard('Service', 'result.txt');
      const original = git(f.repo, ['rev-parse', 'HEAD']);
      const peer = f.store.createCard({ projectId: f.project.id, columnId: card.columnId, title: 'Client' });
      const owner = createTeamWorkspace(f.store.db, { workspaceName: 'Synthetic', projectId: f.project.id, ownerName: 'Owner' });
      const scope = { workspaceId: owner.workspaceId, projectId: f.project.id };
      const save = { ...scope, credential: owner.credential, cardId: card.id, cardIds: [card.id, peer.id],
        groupId: null, expectedRevision: 0, agreement: 'Use JSON.' };
      const group = saveTeamCoordination(f.store, save).group!;
      const agentId = f.store.agents()[0]!.id;
      const run = f.store.createSession({ cardId: card.id, agentId, worktreePath: tree.path });
      recordTeamCoordinationLaunch(f.store, card.id, run.id, group);
      f.store.finishSession(run.id, 'exited', 0);
      prepareIntegration(f.store, card.id);
      setIntegrationTestScript(f.store, { projectId: f.project.id, scriptName: 'verify' });
      setIntegrationPolicy(f.store, { projectId: f.project.id, mode: 'automatic', confirm: true });
      attestIntegrationReview(f.store, { cardId: card.id, confirm: true });
      expect(await runIntegrationTest(f.store, card.id)).toMatchObject({ state: 'passed', current: true });
      const other = f.store.createSession({ cardId: peer.id, agentId });
      recordTeamCoordinationLaunch(f.store, peer.id, other.id, group);
      postLocalCoordination(f.store, { ...scope, cardId: peer.id, runId: other.id, groupId: group.id,
        revision: group.revision, mutationId: randomUUID(), kind: 'question', text: 'Which property?' });
      f.store.finishSession(other.id, 'exited', 0);
      expect(advanceAutomaticIntegrations(f.store)).toEqual([]);
      expect(integrationQueue(f.store, f.project.id)[0]?.reason).toContain('Fragen');
      const current = saveTeamCoordination(f.store, { ...save, groupId: group.id,
        expectedRevision: group.revision, agreement: 'Use XML.' }).group!;
      expect(advanceAutomaticIntegrations(f.store)).toEqual([]);
      expect(integrationQueue(f.store, f.project.id)[0]?.reason).toContain('geändert');
      const latest = f.store.createSession({ cardId: card.id, agentId, worktreePath: tree.path });
      recordTeamCoordinationLaunch(f.store, card.id, latest.id, current);
      f.store.finishSession(latest.id, 'exited', 0);
      expect(advanceAutomaticIntegrations(f.store)).toEqual([]);
      expect(integrationQueue(f.store, f.project.id)[0]?.reason).toContain('Card changed');
      expect(git(f.repo, ['rev-parse', 'HEAD'])).toBe(original);
    } finally { f.store.close(); }
  }, 60_000);

  it('cannot be enabled after a queue start but can be disabled immediately', () => {
    const f = fixture();
    try {
      setIntegrationTestScript(f.store, { projectId: f.project.id, scriptName: 'verify' });
      f.store.saveProjectQueue({ projectId: f.project.id, state: 'running', templateWorkflowId: null,
        activeWorkflowId: null, pauseReason: null });
      expect(() => setIntegrationPolicy(f.store, { projectId: f.project.id, mode: 'automatic', confirm: true })).toThrow('Pause the project queue');
      expect(integrationPolicy(f.store, f.project.id).mode).toBe('manual');
      f.store.saveProjectQueue({ projectId: f.project.id, state: 'paused', templateWorkflowId: null,
        activeWorkflowId: null, pauseReason: 'Synthetic review pause' });
      setIntegrationPolicy(f.store, { projectId: f.project.id, mode: 'automatic', confirm: true });
      f.store.saveProjectQueue({ projectId: f.project.id, state: 'running', templateWorkflowId: null,
        activeWorkflowId: null, pauseReason: null });
      expect(() => setIntegrationTestScript(f.store, { projectId: f.project.id, scriptName: 'other' })).toThrow('Pause the project queue');
      expect(setIntegrationPolicy(f.store, { projectId: f.project.id, mode: 'manual', confirm: false }).mode).toBe('manual');
      expect(setIntegrationTestScript(f.store, { projectId: f.project.id, scriptName: 'other' })).toBe('other');
    } finally { f.store.close(); }
  });

  it('defaults to manual, requires a configured test and explicit consent, and persists disablement', () => {
    const f = fixture();
    try {
      expect(integrationPolicy(f.store, f.project.id).mode).toBe('manual');
      expect(() => setIntegrationPolicy(f.store, { projectId: f.project.id, mode: 'automatic', confirm: true })).toThrow('Configure');
      setIntegrationTestScript(f.store, { projectId: f.project.id, scriptName: 'verify' });
      expect(() => setIntegrationPolicy(f.store, { projectId: f.project.id, mode: 'automatic', confirm: false })).toThrow('consent');
      expect(setIntegrationPolicy(f.store, { projectId: f.project.id, mode: 'automatic', confirm: true }).mode).toBe('automatic');
      expect(() => setIntegrationTestScript(f.store, { projectId: f.project.id, scriptName: '' })).toThrow('Disable');
      f.store.close();
      const reopened = new StudioStore(f.dbPath);
      try {
        expect(integrationPolicy(reopened, f.project.id).mode).toBe('automatic');
        expect(setIntegrationPolicy(reopened, { projectId: f.project.id, mode: 'manual', confirm: false }).mode).toBe('manual');
      } finally { reopened.close(); }
    } finally { if (f.store.db.open) f.store.close(); }
  });

  it('merges only after exact human review and passing npm test, then records and deduplicates the result', async () => {
    const f = fixture();
    try {
      const first = f.completedCard('Login', 'login.txt');
      const original = git(f.repo, ['rev-parse', 'HEAD']);
      setIntegrationTestScript(f.store, { projectId: f.project.id, scriptName: 'verify' });
      expect(advanceAutomaticIntegrations(f.store)).toEqual([]);
      setIntegrationPolicy(f.store, { projectId: f.project.id, mode: 'automatic', confirm: true });
      expect(advanceAutomaticIntegrations(f.store)).toEqual([]);
      attestIntegrationReview(f.store, { cardId: first.card.id, confirm: true });
      expect(advanceAutomaticIntegrations(f.store)).toEqual([]);
      expect(git(f.repo, ['rev-parse', 'HEAD'])).toBe(original);
      const test = await runIntegrationTest(f.store, first.card.id);
      expect(test).toMatchObject({ state: 'passed', current: true });
      f.store.db.prepare(`INSERT INTO manual_file_revisions
        (id, card_id, project_id, path, base_head, target_branch, target_head, target_hash, manual_text, base_text, captured_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .run('synthetic-manual-revision', first.card.id, f.project.id, 'login.txt', original, git(f.repo, ['branch', '--show-current']), original,
          'synthetic-hash', 'local text', '', new Date().toISOString());
      expect(advanceAutomaticIntegrations(f.store)).toEqual([]);
      expect(git(f.repo, ['rev-parse', 'HEAD'])).toBe(original);
      f.store.db.prepare('DELETE FROM manual_file_revisions WHERE id = ?').run('synthetic-manual-revision');
      setIntegrationPolicy(f.store, { projectId: f.project.id, mode: 'manual', confirm: false });
      expect(advanceAutomaticIntegrations(f.store)).toEqual([]);
      expect(git(f.repo, ['rev-parse', 'HEAD'])).toBe(original);
      setIntegrationPolicy(f.store, { projectId: f.project.id, mode: 'automatic', confirm: true });
      expect(advanceAutomaticIntegrations(f.store)).toMatchObject([{ cardId: first.card.id, state: 'integrated',
        integratedHead: first.head, approvalMode: 'automatic' }]);
      expect(git(f.repo, ['rev-parse', 'HEAD'])).toBe(first.head);
      f.store.close();
      const reopened = new StudioStore(f.dbPath);
      try {
        expect(integrationQueue(reopened, f.project.id)[0]).toMatchObject({ state: 'integrated', approvalMode: 'automatic' });
        expect(advanceAutomaticIntegrations(reopened)).toEqual([]);
        expect(git(f.repo, ['rev-parse', 'HEAD'])).toBe(first.head);
      } finally { reopened.close(); }
    } finally { if (f.store.db.open) f.store.close(); }
  });

  it('waits for the approved queue QA receipt before an automatic merge of a queued card', async () => {
    const f = fixture();
    try {
      const first = f.completedCard('Checked card', 'checked.txt');
      const original = git(f.repo, ['rev-parse', 'HEAD']);
      const columns = f.store.snapshot(f.project.id).columns;
      const agent = f.store.agents()[0]!;
      const templateCard = f.store.createCard({ projectId: f.project.id, columnId: columns[0]!.id, title: 'Template' });
      const template = f.store.createWorkflow({ projectId: f.project.id, name: 'Run', cardIds: [templateCard.id],
        steps: [{ id: 'execute', columnId: columns[2]!.id, agentId: agent.id, requireApproval: false }] });
      setIntegrationTestScript(f.store, { projectId: f.project.id, scriptName: 'verify' });
      f.store.setQueueAutoTest({ projectId: f.project.id, enabled: true, confirm: true });
      const profile = saveDevEnvironmentProfile(f.store, { projectId: f.project.id, executable: 'node',
        args: ['server.js', '127.0.0.1', '{port}'], healthPath: '/', healthMarker: 'Ready' });
      f.store.setQueueAutoQa({ projectId: f.project.id, enabled: true, confirm: true });
      setIntegrationPolicy(f.store, { projectId: f.project.id, mode: 'automatic', confirm: true });
      f.store.saveProjectQueue({ projectId: f.project.id, state: 'running', templateWorkflowId: template.id,
        activeWorkflowId: null, pauseReason: null });
      const workflow = f.store.claimQueueCard(f.project.id, first.card.id, template.id);
      f.store.saveProjectQueue({ projectId: f.project.id, state: 'running', templateWorkflowId: template.id,
        activeWorkflowId: workflow.id, pauseReason: null });
      attestIntegrationReview(f.store, { cardId: first.card.id, confirm: true });
      const test = await runIntegrationTest(f.store, first.card.id);
      expect(test).toMatchObject({ state: 'passed', current: true });
      expect(advanceAutomaticIntegrations(f.store)).toEqual([]);
      expect(integrationQueue(f.store, f.project.id)[0]?.reason).toContain('queue browser QA receipt');
      expect(git(f.repo, ['rev-parse', 'HEAD'])).toBe(original);

      const stamp = new Date().toISOString();
      const activation = f.store.db.prepare('SELECT id FROM queue_activations WHERE project_id = ? AND ended_at IS NULL')
        .get(f.project.id) as { id: string };
      f.store.db.prepare(`INSERT INTO dev_environment_runs
        (id, project_id, card_id, worktree_path, branch, port, state, started_at, ended_at)
        VALUES ('synthetic-qa-preview', ?, ?, ?, 'synthetic-card', 43126, 'stopped', ?, ?)`)
        .run(f.project.id, first.card.id, first.tree.path, stamp, stamp);
      f.store.db.prepare(`INSERT INTO card_qa_reports
        (id, card_id, project_id, requested_url, started_at, ended_at, status, diagnostics_json,
          page_check, page_observations_json, screenshot_png, viewport_width, viewport_height, git_evidence_json)
        VALUES ('synthetic-qa-report', ?, ?, 'http://127.0.0.1:43126/', ?, ?, 'passed', '[]',
          'complete', '[]', ?, 1280, 800, ?)`).run(first.card.id, f.project.id, stamp, stamp,
          Buffer.from('synthetic PNG'), JSON.stringify({ state: 'clean', scope: 'card-worktree',
            startHead: first.head, endHead: first.head }));
      f.store.db.prepare(`INSERT INTO queue_auto_qa_receipts
        (id, project_id, activation_id, workflow_id, card_id, test_id, report_id, preview_run_id,
          source_head, profile_fingerprint, checked_at)
        VALUES ('synthetic-qa-receipt', ?, ?, ?, ?, ?, 'synthetic-qa-report', 'synthetic-qa-preview', ?, ?, ?)`)
        .run(f.project.id, activation.id, workflow.id, first.card.id, test.id, '0'.repeat(40), profile.fingerprint, stamp);
      expect(advanceAutomaticIntegrations(f.store)).toEqual([]);
      expect(git(f.repo, ['rev-parse', 'HEAD'])).toBe(original);
      f.store.db.prepare('UPDATE queue_auto_qa_receipts SET source_head = ? WHERE id = ?')
        .run(first.head, 'synthetic-qa-receipt');
      expect(advanceAutomaticIntegrations(f.store)).toMatchObject([{ cardId: first.card.id,
        state: 'integrated', integratedHead: first.head, approvalMode: 'automatic' }]);
      expect(git(f.repo, ['rev-parse', 'HEAD'])).toBe(first.head);
    } finally { f.store.close(); }
  }, 120_000);

  it('leaves a card that Git holds up alone for a minute, because every look holds up the whole app', async () => {
    const f = fixture(), clock = vi.spyOn(performance, 'now').mockReturnValue(1_000);
    try {
      const { card, head } = f.completedCard('Login', 'login.txt'), mine = join(f.repo, 'login.txt');
      setIntegrationTestScript(f.store, { projectId: f.project.id, scriptName: 'verify' });
      setIntegrationPolicy(f.store, { projectId: f.project.id, mode: 'automatic', confirm: true });
      attestIntegrationReview(f.store, { cardId: card.id, confirm: true });
      await runIntegrationTest(f.store, card.id);
      const heldUp = () => {
        writeFileSync(mine, 'my own open work');
        expect(advanceAutomaticIntegrations(f.store)).toEqual([]);
        expect(integrationQueue(f.store, f.project.id)[0]).toMatchObject({ state: 'ready', reason: expect.stringContaining('login.txt') });
        unlinkSync(mine);
      };
      heldUp();
      clock.mockReturnValue(60_000);
      expect(advanceAutomaticIntegrations(f.store)).toEqual([]);
      clock.mockReturnValue(61_000);
      // The minute is over, and the file is in the way again.
      heldUp();
      expect(advanceAutomaticIntegrations(f.store)).toEqual([]);
      // Somebody prepared the card again, so it does not wait any longer.
      expect(prepareIntegration(f.store, card.id)).toMatchObject({ state: 'ready', reason: null });
      expect(advanceAutomaticIntegrations(f.store)).toMatchObject([{ cardId: card.id, state: 'integrated', integratedHead: head }]);
    } finally { clock.mockRestore(); f.store.close(); }
  }, 120_000);

  it('respects project pause and adopts nothing with a stale base', async () => {
    const f = fixture();
    try {
      const first = f.completedCard('Login', 'login.txt');
      const second = f.completedCard('Navigation', 'navigation.txt');
      setIntegrationTestScript(f.store, { projectId: f.project.id, scriptName: 'verify' });
      setIntegrationPolicy(f.store, { projectId: f.project.id, mode: 'automatic', confirm: true });
      attestIntegrationReview(f.store, { cardId: first.card.id, confirm: true });
      await runIntegrationTest(f.store, first.card.id);
      attestIntegrationReview(f.store, { cardId: second.card.id, confirm: true });
      await runIntegrationTest(f.store, second.card.id);
      const original = git(f.repo, ['rev-parse', 'HEAD']);
      setProjectRunPause(f.store, { projectId: f.project.id, paused: true });
      expect(advanceAutomaticIntegrations(f.store)).toEqual([]);
      expect(git(f.repo, ['rev-parse', 'HEAD'])).toBe(original);
      setProjectRunPause(f.store, { projectId: f.project.id, paused: false });
      expect(advanceAutomaticIntegrations(f.store)).toMatchObject([{ cardId: first.card.id, integratedHead: first.head }]);
      expect(advanceAutomaticIntegrations(f.store)).toEqual([]);
      expect(git(f.repo, ['rev-parse', 'HEAD'])).toBe(first.head);
      expect(git(second.tree.path, ['rev-parse', 'HEAD'])).toBe(second.head);
    } finally { f.store.close(); }
  });
});
