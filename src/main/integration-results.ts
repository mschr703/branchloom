import { spawnSync } from 'node:child_process';
import type { IntegrationResultEntry, IntegrationResultFolder } from '../shared/integration-results';
import type { QaGitEvidence } from '../shared/qa-git-evidence';
import { worktreeRepositoryKey } from './git-worktree';
import { cardFingerprint, integrationQueue } from './integration-queue';
import { archivedIntegrationResults } from './integration-result-history';
import type { StudioStore } from './store';

const MAX_ENTRIES = 200;

interface SnapshotRow {
  source_head: string; target_head: string; card_fingerprint: string;
  transfer_id: string | null; manifest_sha256: string | null;
}
interface ReviewRow extends SnapshotRow { reviewed_at: string }
interface TestRow extends SnapshotRow {
  script_name: string; state: string; exit_code: number | null; ended_at: string | null;
}
interface QaRow {
  id: string; status: 'passed' | 'failed' | 'error'; ended_at: string;
  screenshot_available: number; viewport_width: number; viewport_height: number;
  git_evidence_json: string; content_revision: number | null;
}

type InternalEntry = IntegrationResultEntry & { cardFingerprint: string; manifestSha256: string | null };

function matchesSavedSnapshot(row: SnapshotRow, entry: InternalEntry): boolean {
  return row.source_head === entry.sourceHead && row.target_head === entry.targetHead
    && row.card_fingerprint === entry.cardFingerprint && row.transfer_id === entry.transferId
    && row.manifest_sha256 === entry.manifestSha256;
}

function qaCheckoutRelation(store: StudioStore, row: QaRow, entry: InternalEntry):
  NonNullable<IntegrationResultEntry['qa']>['checkoutRelation'] {
  let evidence: QaGitEvidence | null;
  try { evidence = JSON.parse(row.git_evidence_json) as QaGitEvidence | null; }
  catch { return 'unverified'; }
  if (!evidence || evidence.scope !== 'card-worktree' || evidence.state !== 'clean'
    || evidence.dirtyAtStart !== false || evidence.dirtyAtEnd !== false
    || evidence.startHead !== evidence.endHead || !/^[a-f0-9]{40,64}$/iu.test(evidence.startHead ?? ''))
    return 'unverified';
  if (evidence.startHead !== entry.sourceHead) return 'different-source';
  const cardRevision = store.db.prepare('SELECT content_revision FROM cards WHERE id = ?')
    .get(entry.cardId) as { content_revision: number } | undefined;
  // An unchanged Git HEAD alone does not bind the QA observation to the card
  // revision that was queued. If the current card has since changed, be conservative.
  if (row.content_revision === null || !cardRevision || row.content_revision !== cardRevision.content_revision
    || cardFingerprint(store, entry.cardId) !== entry.cardFingerprint) return 'unverified';
  return 'matching-source';
}

function gitRead(path: string, args: string[]): string | null {
  const result = spawnSync('git', args, { cwd: path, encoding: 'utf8', windowsHide: true,
    timeout: 10_000, env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } });
  return result.error || result.status !== 0 ? null : result.stdout.trim();
}

function currentGitPresence(path: string, currentRepositoryKey: string | null, repositoryKey: string,
  branch: string, sourceHead: string, targetHeads: Map<string, string | null>):
  Pick<IntegrationResultEntry, 'gitPresence' | 'currentTargetHead'> {
  try {
    if (!/^[a-f0-9]{40,64}$/u.test(sourceHead) || currentRepositoryKey !== repositoryKey)
      return { gitPresence: 'unverified', currentTargetHead: null };
    if (!targetHeads.has(branch))
      targetHeads.set(branch, gitRead(path, ['rev-parse', '--verify', '--end-of-options', `refs/heads/${branch}`]));
    const currentTargetHead = targetHeads.get(branch);
    if (!currentTargetHead || !/^[a-f0-9]{40,64}$/u.test(currentTargetHead))
      return { gitPresence: 'unverified', currentTargetHead: null };
    const result = spawnSync('git', ['merge-base', '--is-ancestor', sourceHead, currentTargetHead], {
      cwd: path, encoding: 'utf8', windowsHide: true, timeout: 10_000,
      env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
    });
    return { gitPresence: result.error || (result.status !== 0 && result.status !== 1) ? 'unverified'
      : result.status === 0 ? 'present' : 'missing', currentTargetHead };
  } catch { return { gitPresence: 'unverified', currentTargetHead: null }; }
}

/** No Git writes: bounded summary built from durable queue, review and test receipts. */
export function integrationResultFolder(store: StudioStore, projectId: string): IntegrationResultFolder {
  const project = store.project(projectId);
  const all = integrationQueue(store, projectId);
  const recent = all.slice(-MAX_ENTRIES);
  let currentRepositoryKey: string | null = null;
  try { currentRepositoryKey = worktreeRepositoryKey(project.path); } catch { /* A missing project remains visibly unverified. */ }
  const targetHeads = new Map<string, string | null>();
  const entries: IntegrationResultEntry[] = recent.map((item) => {
    const title = store.card(item.cardId).title;
    const entry: InternalEntry = {
      cardId: item.cardId, title, sourceKind: item.sourceKind, transferId: item.transferId,
      state: item.state, reason: item.reason,
      sourceHead: item.sourceHead, targetHead: item.targetHead, targetBranch: item.targetBranch,
      integratedHead: item.integratedHead, approvalMode: item.approvalMode, updatedAt: item.updatedAt,
      ...(item.reviewMode === 'queue-unattended' ? { reviewMode: item.reviewMode } : {}),
      cardFingerprint: item.cardFingerprint, manifestSha256: item.manifestSha256,
      review: null, test: null, qa: null, gitPresence: null, currentTargetHead: null,
    };
    const review = store.db.prepare('SELECT source_head, target_head, card_fingerprint, transfer_id, manifest_sha256, reviewed_at FROM integration_reviews WHERE item_id = ?')
      .get(item.id) as ReviewRow | undefined;
    if (review) entry.review = { reviewedAt: review.reviewed_at, matchesSavedSnapshot: matchesSavedSnapshot(review, entry) };
    const test = store.db.prepare(`SELECT source_head, target_head, card_fingerprint, transfer_id, manifest_sha256, script_name, state, exit_code, ended_at
      FROM integration_test_runs WHERE item_id = ? ORDER BY id DESC LIMIT 1`).get(item.id) as TestRow | undefined;
    if (test) entry.test = { scriptName: test.script_name, state: test.state, exitCode: test.exit_code,
      endedAt: test.ended_at, matchesSavedSnapshot: matchesSavedSnapshot(test, entry) };
    const qa = store.db.prepare(`SELECT id, status, ended_at, CASE WHEN screenshot_png IS NOT NULL THEN 1 ELSE 0 END AS screenshot_available,
      viewport_width, viewport_height, git_evidence_json, content_revision
      FROM card_qa_reports WHERE card_id = ? ORDER BY rowid DESC LIMIT 1`).get(item.cardId) as QaRow | undefined;
    if (qa) entry.qa = { reportId: qa.id, status: qa.status, endedAt: qa.ended_at,
      screenshotAvailable: qa.screenshot_available === 1, viewportWidth: qa.viewport_width,
      viewportHeight: qa.viewport_height, checkoutRelation: qaCheckoutRelation(store, qa, entry) };
    if (entry.state === 'integrated') {
      const row = store.db.prepare('SELECT repository_key FROM integration_items WHERE id = ?')
        .get(item.id) as { repository_key: string };
      Object.assign(entry, currentGitPresence(project.path, currentRepositoryKey, row.repository_key,
        entry.targetBranch, entry.sourceHead, targetHeads));
    }
    const { cardFingerprint: _cardFingerprint, manifestSha256: _manifestSha256, ...publicEntry } = entry;
    return publicEntry;
  });
  const saved = archivedIntegrationResults(store, projectId, MAX_ENTRIES);
  const undone = new Set(store.db.prepare("SELECT item_id FROM take_backs WHERE project_id = ? AND state <> 'leaving'").pluck().all(projectId) as number[]);
  const history = saved.attempts.map((snapshot) => {
    const past = snapshot.item;
    const entry: InternalEntry = {
      cardId: past.cardId, title: snapshot.titleAtArchive, sourceKind: past.sourceKind,
      transferId: past.transferId, state: past.state, reason: past.reason,
      sourceHead: past.sourceHead, targetHead: past.targetHead, targetBranch: past.targetBranch,
      integratedHead: past.integratedHead, approvalMode: past.approvalMode, updatedAt: past.updatedAt,
      ...(past.reviewMode === 'queue-unattended' ? { reviewMode: past.reviewMode } : {}),
      cardFingerprint: past.cardFingerprint, manifestSha256: past.manifestSha256,
      review: null, test: null, qa: null, gitPresence: null, currentTargetHead: null,
    };
    if (snapshot.review) entry.review = {
      reviewedAt: snapshot.review.reviewed_at,
      matchesSavedSnapshot: matchesSavedSnapshot(snapshot.review, entry),
    };
    const lastTest = snapshot.tests.at(-1);
    if (lastTest) entry.test = { scriptName: lastTest.script_name, state: lastTest.state,
      exitCode: lastTest.exit_code, endedAt: lastTest.ended_at,
      matchesSavedSnapshot: matchesSavedSnapshot(lastTest, entry) };
    const tests = snapshot.tests.map((test) => ({ scriptName: test.script_name, state: test.state,
      exitCode: test.exit_code, endedAt: test.ended_at,
      matchesSavedSnapshot: matchesSavedSnapshot(test, entry), outputTail: test.output_tail.slice(-8_000) }));
    // Card QA reports are not linked to integration item IDs. A later report
    // must never be presented as evidence for an older attempt.
    // History describes what was recorded then. Rechecking 200 old commits on
    // each open would stall the UI and still would not change the saved result.
    const { cardFingerprint: _cardFingerprint, manifestSha256: _manifestSha256, ...publicEntry } = entry;
    return { ...publicEntry, attemptId: past.id, archivedAt: snapshot.archivedAt, ...(undone.has(past.id) && { takenBackAt: snapshot.archivedAt }),
      cardFingerprint: past.cardFingerprint, tests };
  });
  return { projectId, projectName: project.name, generatedAt: new Date().toISOString(),
    entries, omittedCount: all.length - recent.length,
    history, omittedHistoryCount: saved.omittedCount };
}
