import { randomUUID } from 'node:crypto';
import type Database from 'better-sqlite3';
import { runCardQa } from './card-qa';
import { devEnvironmentProfile, type DevEnvironmentRunner } from './dev-environment';
import { integrationEvidence } from './integration-evidence';
import type { StudioStore } from './store';

interface QaReceiptRow {
  id: string; activation_id: string; workflow_id: string; card_id: string; test_id: number;
  report_id: string; preview_run_id: string; source_head: string; profile_fingerprint: string;
}

export function installQueueAutoQa(db: Database.Database): void {
  db.exec(`CREATE TABLE IF NOT EXISTS queue_auto_qa_receipts (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    activation_id TEXT NOT NULL REFERENCES queue_activations(id) ON DELETE CASCADE,
    workflow_id TEXT NOT NULL REFERENCES workflows(id) ON DELETE CASCADE,
    card_id TEXT NOT NULL REFERENCES cards(id) ON DELETE CASCADE,
    test_id INTEGER NOT NULL REFERENCES integration_test_runs(id) ON DELETE CASCADE,
    report_id TEXT NOT NULL REFERENCES card_qa_reports(id) ON DELETE CASCADE,
    preview_run_id TEXT NOT NULL REFERENCES dev_environment_runs(id) ON DELETE CASCADE,
    source_head TEXT NOT NULL,
    profile_fingerprint TEXT NOT NULL,
    checked_at TEXT NOT NULL,
    UNIQUE(activation_id, card_id)
  );`);
}

function currentActivationId(store: StudioStore, projectId: string): string | null {
  const row = store.db.prepare(`SELECT id FROM queue_activations
    WHERE project_id = ? AND ended_at IS NULL ORDER BY rowid DESC LIMIT 1`).get(projectId) as { id: string } | undefined;
  return row?.id ?? null;
}

/** A later manual QA report must be reviewed before the queue can reuse an earlier pass. */
export function queueAutoQaSuperseded(store: StudioStore, projectId: string, cardId: string): boolean {
  const activationId = currentActivationId(store, projectId);
  if (!activationId) return false;
  const receipt = store.db.prepare('SELECT report_id FROM queue_auto_qa_receipts WHERE activation_id = ? AND card_id = ?')
    .get(activationId, cardId) as { report_id: string } | undefined;
  if (!receipt) return false;
  const latest = store.db.prepare('SELECT id FROM card_qa_reports WHERE card_id = ? ORDER BY rowid DESC LIMIT 1')
    .get(cardId) as { id: string } | undefined;
  return Boolean(latest && latest.id !== receipt.report_id);
}

/** A saved QA receipt is usable only for the active queue start and current tested source. */
export function queueAutoQaCurrent(store: StudioStore, projectId: string, workflowId: string, cardId: string): boolean {
  const activationId = currentActivationId(store, projectId);
  if (!activationId) return false;
  const receipt = store.db.prepare(`SELECT id, activation_id, workflow_id, card_id, test_id,
    report_id, preview_run_id, source_head, profile_fingerprint FROM queue_auto_qa_receipts
    WHERE activation_id = ? AND card_id = ?`).get(activationId, cardId) as QaReceiptRow | undefined;
  if (!receipt || receipt.workflow_id !== workflowId) return false;
  if (queueAutoQaSuperseded(store, projectId, cardId)) return false;
  const test = integrationEvidence(store, cardId).test;
  if (!test || test.state !== 'passed' || !test.current || test.id !== receipt.test_id || test.sourceHead !== receipt.source_head) return false;
  const policy = store.db.prepare('SELECT auto_qa_profile_hash AS hash FROM project_queues WHERE project_id = ?')
    .get(projectId) as { hash: string | null } | undefined;
  const profile = devEnvironmentProfile(store, projectId);
  if (!policy?.hash || !profile || profile.fingerprint !== policy.hash || receipt.profile_fingerprint !== policy.hash) return false;
  const report = store.db.prepare(`SELECT status, page_check, screenshot_png, git_evidence_json
    FROM card_qa_reports WHERE id = ? AND card_id = ?`).get(receipt.report_id, cardId) as {
      status: string; page_check: string; screenshot_png: Buffer | null; git_evidence_json: string;
    } | undefined;
  const preview = store.db.prepare('SELECT state, card_id FROM dev_environment_runs WHERE id = ?')
    .get(receipt.preview_run_id) as { state: string; card_id: string } | undefined;
  if (!report || report.status !== 'passed' || report.page_check !== 'complete' || !report.screenshot_png?.length
    || !preview || preview.card_id !== cardId || preview.state !== 'stopped') return false;
  try {
    const git = JSON.parse(report.git_evidence_json) as { state?: string; scope?: string; startHead?: string; endHead?: string };
    return git.state === 'clean' && git.scope === 'card-worktree'
      && git.startHead === receipt.source_head && git.endHead === receipt.source_head;
  } catch { return false; }
}

/** Runs one bounded page-load check against this card's owned local preview. */
export async function runAutomaticQueueQa(store: StudioStore, runner: DevEnvironmentRunner,
  projectId: string, workflowId: string, cardId: string): Promise<void> {
  const queue = store.projectQueue(projectId);
  if (queue.state !== 'running' || queue.activeWorkflowId !== workflowId || !queue.autoQa)
    throw new Error('The queue no longer authorizes automatic browser QA.');
  const test = integrationEvidence(store, cardId).test;
  if (!test || test.state !== 'passed' || !test.current || !test.endedAt)
    throw new Error('A current passed npm test is required before automatic browser QA.');
  const activationId = currentActivationId(store, projectId);
  if (!activationId) throw new Error('The queue start receipt is missing.');
  const policy = store.db.prepare('SELECT auto_qa_profile_hash AS hash FROM project_queues WHERE project_id = ?')
    .get(projectId) as { hash: string | null } | undefined;
  const profile = devEnvironmentProfile(store, projectId);
  if (!policy?.hash || !profile || profile.fingerprint !== policy.hash)
    throw new Error('The approved development preview profile changed. Pause and review it again.');

  const stillAuthorized = (): void => {
    const current = store.projectQueue(projectId);
    if (current.state !== 'running' || current.activeWorkflowId !== workflowId
      || currentActivationId(store, projectId) !== activationId)
      throw new Error('The queue changed before the managed browser QA preview started.');
  };
  const run = await runner.start(cardId, stillAuthorized);
  let reportId: string | null = null;
  try {
    const deadline = Date.now() + 25_000;
    let ready = runner.card(cardId);
    while (ready?.id === run.id && ready.state === 'starting' && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 250));
      ready = runner.card(cardId);
    }
    if (!ready || ready.id !== run.id || ready.state !== 'ready')
      throw new Error('The managed card preview did not become ready.');
    await runner.verifyCurrentPreviewAsync(cardId, run.id);
    const report = await runCardQa(store, { cardId, url: run.url, viewport: 'desktop' });
    reportId = report.id;
    await runner.verifyCurrentPreviewAsync(cardId, run.id);
    const git = report.gitEvidence;
    if (report.status !== 'passed' || report.pageCheck !== 'complete' || !report.screenshotAvailable
      || !git || git.state !== 'clean' || git.scope !== 'card-worktree'
      || git.startHead !== test.sourceHead || git.endHead !== test.sourceHead)
      throw new Error(`Browser QA did not pass for the tested card commit; inspect report ${report.id}.`);
  } finally {
    const latest = runner.card(cardId);
    if (latest?.id === run.id && (latest.state === 'starting' || latest.state === 'ready')) runner.stop(run.id);
  }
  if (!reportId || store.projectQueue(projectId).state !== 'running'
    || store.projectQueue(projectId).activeWorkflowId !== workflowId
    || currentActivationId(store, projectId) !== activationId)
    throw new Error('The queue changed during browser QA; review the saved report.');
  store.db.prepare(`INSERT INTO queue_auto_qa_receipts
    (id, project_id, activation_id, workflow_id, card_id, test_id, report_id, preview_run_id,
      source_head, profile_fingerprint, checked_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
    randomUUID(), projectId, activationId, workflowId, cardId, test.id, reportId, run.id,
    test.sourceHead, profile.fingerprint, new Date().toISOString());
  if (!queueAutoQaCurrent(store, projectId, workflowId, cardId))
    throw new Error('The saved QA receipt no longer matches the tested card source.');
}
