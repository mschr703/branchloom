import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { saveDevEnvironmentProfile } from '../../src/main/dev-environment';
import { ensureCardWorktree } from '../../src/main/git-worktree';
import { runIntegrationTest, setIntegrationTestScript } from '../../src/main/integration-evidence';
import { enqueueIntegration, prepareIntegration } from '../../src/main/integration-queue';
import { queueAutoQaCurrent } from '../../src/main/queue-auto-qa';
import { StudioStore } from '../../src/main/store';

const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true, maxRetries: 4, retryDelay: 100 }); });

function git(cwd: string, ...args: string[]): string {
  const result = spawnSync('git', args, { cwd, encoding: 'utf8', windowsHide: true });
  if (result.status !== 0) throw new Error(String(result.stderr || result.error));
  return result.stdout.trim();
}

describe('automatic queue browser QA provenance', () => {
  it('accepts only a stopped managed preview and passing report for the current tested commit and queue start', async () => {
    const root = mkdtempSync(join(tmpdir(), 'branchloom-auto-qa-')); roots.push(root);
    const repo = join(root, 'repo'); const data = join(root, 'data');
    mkdirSync(repo); mkdirSync(data);
    git(repo, 'init', '-q');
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
      const sourceHead = git(tree.path, 'rev-parse', 'HEAD');
      store.finishSession(session.id, 'exited', 0);
      setIntegrationTestScript(store, { projectId: project.id, scriptName: 'verify' });
      store.setQueueAutoTest({ projectId: project.id, enabled: true, confirm: true });
      const profile = saveDevEnvironmentProfile(store, { projectId: project.id, executable: 'node',
        args: ['server.js', '--host', '127.0.0.1', '--port', '{port}'], healthPath: '/', healthMarker: 'Ready' });
      store.setQueueAutoQa({ projectId: project.id, enabled: true, confirm: true });
      const workflow = store.createWorkflow({ projectId: project.id, name: 'Check', cardIds: [card.id],
        steps: [{ id: 'execute', columnId: columns[2]!.id, agentId: agent.id, requireApproval: false }] });
      store.saveProjectQueue({ projectId: project.id, state: 'running', templateWorkflowId: workflow.id,
        activeWorkflowId: workflow.id, pauseReason: null });
      enqueueIntegration(store, card.id); prepareIntegration(store, card.id);
      const activation = store.db.prepare('SELECT id FROM queue_activations WHERE project_id = ? AND ended_at IS NULL')
        .get(project.id) as { id: string };
      const test = await runIntegrationTest(store, card.id, undefined, undefined, activation.id);
      expect(test).toMatchObject({ state: 'passed', current: true, sourceHead });
      expect(queueAutoQaCurrent(store, project.id, workflow.id, card.id)).toBe(false);

      const previewId = randomUUID();
      store.db.prepare(`INSERT INTO dev_environment_runs
        (id, project_id, card_id, worktree_path, branch, port, state, started_at, ended_at)
        VALUES (?, ?, ?, ?, ?, 45678, 'stopped', ?, ?)`).run(
        previewId, project.id, card.id, tree.path, tree.branch, new Date().toISOString(), new Date().toISOString());
      const reportId = randomUUID();
      store.db.prepare(`INSERT INTO card_qa_reports
        (id, card_id, project_id, requested_url, started_at, ended_at, status, diagnostics_json,
          page_check, page_observations_json, screenshot_png, viewport_width, viewport_height, git_evidence_json)
        VALUES (?, ?, ?, ?, ?, ?, 'passed', '[]', 'complete', '[]', ?, 1280, 800, ?)`).run(
        reportId, card.id, project.id, 'http://127.0.0.1:45678/', new Date().toISOString(), new Date().toISOString(),
        Buffer.from('synthetic screenshot'), JSON.stringify({ scope: 'card-worktree', startHead: sourceHead,
          endHead: sourceHead, dirtyAtStart: false, dirtyAtEnd: false, state: 'clean' }));
      store.db.prepare(`INSERT INTO queue_auto_qa_receipts
        (id, project_id, activation_id, workflow_id, card_id, test_id, report_id, preview_run_id,
          source_head, profile_fingerprint, checked_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
        randomUUID(), project.id, activation.id, workflow.id, card.id, test.id, reportId, previewId,
        sourceHead, profile.fingerprint, new Date().toISOString());
      expect(queueAutoQaCurrent(store, project.id, workflow.id, card.id)).toBe(true);
      store.db.prepare("UPDATE card_qa_reports SET status = 'failed' WHERE id = ?").run(reportId);
      expect(queueAutoQaCurrent(store, project.id, workflow.id, card.id)).toBe(false);
      store.db.prepare("UPDATE card_qa_reports SET status = 'passed' WHERE id = ?").run(reportId);
      store.saveProjectQueue({ projectId: project.id, state: 'paused', templateWorkflowId: workflow.id,
        activeWorkflowId: workflow.id, pauseReason: 'synthetic pause' });
      store.saveProjectQueue({ projectId: project.id, state: 'running', templateWorkflowId: workflow.id,
        activeWorkflowId: workflow.id, pauseReason: null });
      expect(queueAutoQaCurrent(store, project.id, workflow.id, card.id)).toBe(false);
    } finally { store.close(); }
  });
});
