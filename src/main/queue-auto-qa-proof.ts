import { devEnvironmentProfile } from './dev-environment';
import type { StudioStore } from './store';

interface ReceiptRow {
  id: string; activation_id: string; workflow_id: string; card_id: string; test_id: number;
  report_id: string; preview_run_id: string; source_head: string; profile_fingerprint: string;
}

/** Saved evidence only. The caller must separately check the current npm test and Git integration state. */
export function queueAutoQaReceiptMatches(store: StudioStore, input: {
  projectId: string; workflowId: string; cardId: string; testId: number; sourceHead: string;
  activationId?: string;
}): boolean {
  const receipt = store.db.prepare(`SELECT id, activation_id, workflow_id, card_id, test_id,
    report_id, preview_run_id, source_head, profile_fingerprint FROM queue_auto_qa_receipts
    WHERE project_id = ? AND workflow_id = ? AND card_id = ?
      AND (? IS NULL OR activation_id = ?)
    ORDER BY rowid DESC LIMIT 1`).get(input.projectId, input.workflowId, input.cardId,
    input.activationId ?? null, input.activationId ?? null) as ReceiptRow | undefined;
  if (!receipt || receipt.test_id !== input.testId || receipt.source_head !== input.sourceHead) return false;
  const policy = store.db.prepare('SELECT auto_qa_profile_hash AS hash FROM project_queues WHERE project_id = ?')
    .get(input.projectId) as { hash: string | null } | undefined;
  const profile = devEnvironmentProfile(store, input.projectId);
  if (!policy?.hash || !profile || profile.fingerprint !== policy.hash || receipt.profile_fingerprint !== policy.hash) return false;
  const latest = store.db.prepare('SELECT id FROM card_qa_reports WHERE card_id = ? ORDER BY rowid DESC LIMIT 1')
    .get(input.cardId) as { id: string } | undefined;
  if (latest?.id !== receipt.report_id) return false;
  const report = store.db.prepare(`SELECT status, page_check, screenshot_png, git_evidence_json
    FROM card_qa_reports WHERE id = ? AND card_id = ?`).get(receipt.report_id, input.cardId) as {
      status: string; page_check: string; screenshot_png: Buffer | null; git_evidence_json: string;
    } | undefined;
  const preview = store.db.prepare('SELECT state, card_id FROM dev_environment_runs WHERE id = ?')
    .get(receipt.preview_run_id) as { state: string; card_id: string } | undefined;
  if (!report || report.status !== 'passed' || report.page_check !== 'complete' || !report.screenshot_png?.length
    || !preview || preview.card_id !== input.cardId || preview.state !== 'stopped') return false;
  try {
    const git = JSON.parse(report.git_evidence_json) as { state?: string; scope?: string; startHead?: string; endHead?: string };
    return git.state === 'clean' && git.scope === 'card-worktree'
      && git.startHead === input.sourceHead && git.endHead === input.sourceHead;
  } catch { return false; }
}
