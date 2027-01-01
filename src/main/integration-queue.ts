import { finishAdoptedCard, mayNotMove } from './adopted-card';
import { pendingReview } from './pending-reviews';
import { cardFingerprint, fingerprint } from './integration-fingerprint';
import { spawnSync } from 'node:child_process';
import type { LastRunDoubt } from '../shared/integration-evidence';
import type { ExpectedMemberIntegration, IntegrationItem, IntegrationPolicy, IntegrationState } from '../shared/integration-queue';
import { queueWorkflowIds } from '../shared/queue-cards';
import { assertProjectCanStart } from './project-pause';
import { lookAtCard, mergeCardWorktree, repositoryKey, worktreeRepositoryKey } from './git-worktree';
import { assertTargetFree, discardAttempt, divergentIntegration, divergentPreviewToken, installDivergentIntegration, mergeDivergentIntegration, reviewedCommit } from './divergent-integration';
import { latestRunEnd } from './latest-run';
import { memberIntegrationSource, memberReviewPath, memberTransferReceipt, mergeMemberIntegrationSource } from './member-integration-source';
import { archiveIntegrationResult, installIntegrationResultHistory } from './integration-result-history';
import { OPEN_OVERLAP, overlapReason } from './open-project-files';
import type { StudioStore } from './store';
import { rejoinCard } from './taken-back';
import { requireRoleChecks } from './custom-roles';
import { requireCurrentContext } from './project-reading-list';
import { managerRevisionBlocker, requireCurrentManagerRevision, requireMemberDecisions, requirementChanges } from './manager-run-decisions';
import { queueAutoQaReceiptMatches } from './queue-auto-qa-proof';
import { queueDeadlineMatchesActiveStart } from './queue-activations';
import { queueAgentReviewMatches } from './queue-agent-review';
import { teamCoordinationBlocker } from './team-coordination';
import { untestedResult } from './untested-result';

export { cardFingerprint };

export interface Row {
  id: number; project_id: string; card_id: string; repository_key: string; target_branch: string;
  source_kind: 'local-run' | 'member-transfer'; transfer_id: string | null; manifest_sha256: string | null;
  source_head: string; target_head: string; card_fingerprint: string; preview_token: string | null;
  state: IntegrationState; reason: string | null; created_at: string; updated_at: string; integrated_head: string | null;
  owner_pid: number | null; approval_mode: 'manual' | 'automatic' | null;
  review_mode: 'human' | 'queue-unattended' | null;
}

const item = (row: Row): IntegrationItem => ({ id: row.id, projectId: row.project_id, cardId: row.card_id,
  sourceKind: row.source_kind, transferId: row.transfer_id, manifestSha256: row.manifest_sha256,
  previewToken: row.preview_token,
  targetBranch: row.target_branch, sourceHead: row.source_head, targetHead: row.target_head,
  cardFingerprint: row.card_fingerprint, state: row.state, reason: row.reason, createdAt: row.created_at,
  updatedAt: row.updated_at, integratedHead: row.integrated_head, approvalMode: row.approval_mode,
  reviewMode: row.review_mode });
const stamp = () => new Date().toISOString();

function latestIntegrationRun(store: StudioStore, cardId: string) {
  return store.db.prepare('SELECT id FROM sessions WHERE card_id = ? ORDER BY started_at DESC, rowid DESC LIMIT 1')
    .get(cardId) as { id: string } | undefined;
}

/** Only a person can say that the work is good although the last run was stopped or worked elsewhere. `known` is what the person was told. */
function runAllows(store: StudioStore, cardId: string, worktreePath: string, known?: LastRunDoubt): boolean {
  const end = latestRunEnd(store, cardId, worktreePath);
  if (end && end !== 'finished' && end !== known) throw new Error('The latest run of this card was stopped or worked elsewhere. Look at the changes and adopt them yourself.');
  return end !== null;
}

function qaFailure(store: StudioStore, cardId: string): string | null {
  const latest = store.db.prepare('SELECT status FROM card_qa_reports WHERE card_id = ? ORDER BY rowid DESC LIMIT 1')
    .get(cardId) as { status: string } | undefined;
  return latest && latest.status !== 'passed' ? 'The latest saved browser QA report failed. Review it before integration.' : null;
}

export function installIntegrationQueue(store: StudioStore): void {
  store.db.exec(`CREATE TABLE IF NOT EXISTS integration_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    card_id TEXT NOT NULL UNIQUE REFERENCES cards(id) ON DELETE CASCADE,
    source_kind TEXT NOT NULL DEFAULT 'local-run' CHECK (source_kind IN ('local-run','member-transfer')),
    transfer_id TEXT, manifest_sha256 TEXT,
    repository_key TEXT NOT NULL, target_branch TEXT NOT NULL,
    source_head TEXT NOT NULL, target_head TEXT NOT NULL, card_fingerprint TEXT NOT NULL,
    preview_token TEXT, state TEXT NOT NULL CHECK (state IN ('queued','ready','blocked','integrating','integrated')),
    reason TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, integrated_head TEXT,
    owner_pid INTEGER, approval_mode TEXT CHECK (approval_mode IN ('manual','automatic')),
    review_mode TEXT CHECK (review_mode IN ('human','queue-unattended')));
    CREATE INDEX IF NOT EXISTS idx_integration_order ON integration_items(repository_key, target_branch, state, id);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_integration_target_lock ON integration_items(repository_key, target_branch) WHERE state = 'integrating';
    CREATE TABLE IF NOT EXISTS integration_batches (
      id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      first_item_id INTEGER NOT NULL, item_ids TEXT NOT NULL, cards TEXT NOT NULL,
      target_branch TEXT NOT NULL, target_head TEXT NOT NULL, result_head TEXT NOT NULL,
      script_name TEXT NOT NULL, tested_at TEXT, integrated_at TEXT);
    CREATE INDEX IF NOT EXISTS idx_integration_batch_item ON integration_batches(first_item_id);
    CREATE TABLE IF NOT EXISTS integration_policies (
      project_id TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
      mode TEXT NOT NULL CHECK (mode IN ('manual','automatic')),
      updated_at TEXT NOT NULL);`);
  const columns = store.db.prepare('PRAGMA table_info(integration_items)').all() as Array<{ name: string }>;
  if (!columns.some((column) => column.name === 'owner_pid'))
    store.db.exec('ALTER TABLE integration_items ADD COLUMN owner_pid INTEGER');
  if (!columns.some((column) => column.name === 'approval_mode'))
    store.db.exec("ALTER TABLE integration_items ADD COLUMN approval_mode TEXT CHECK (approval_mode IN ('manual','automatic'))");
  if (!columns.some((column) => column.name === 'review_mode'))
    store.db.exec("ALTER TABLE integration_items ADD COLUMN review_mode TEXT CHECK (review_mode IN ('human','queue-unattended'))");
  if (!columns.some((column) => column.name === 'source_kind'))
    store.db.exec("ALTER TABLE integration_items ADD COLUMN source_kind TEXT NOT NULL DEFAULT 'local-run' CHECK (source_kind IN ('local-run','member-transfer'))");
  if (!columns.some((column) => column.name === 'transfer_id'))
    store.db.exec('ALTER TABLE integration_items ADD COLUMN transfer_id TEXT');
  if (!columns.some((column) => column.name === 'manifest_sha256'))
    store.db.exec('ALTER TABLE integration_items ADD COLUMN manifest_sha256 TEXT');
  installIntegrationResultHistory(store);
  installDivergentIntegration(store);
}

export function integrationPolicy(store: StudioStore, projectId: string): IntegrationPolicy {
  store.project(projectId);
  const row = store.db.prepare('SELECT mode, updated_at FROM integration_policies WHERE project_id = ?')
    .get(projectId) as { mode: IntegrationPolicy['mode']; updated_at: string } | undefined;
  return { projectId, mode: row?.mode ?? 'manual', updatedAt: row?.updated_at ?? null };
}

/** Automatic Git writes require an explicit project decision and a configured test script. */
export function setIntegrationPolicy(store: StudioStore, input: { projectId: string; mode: IntegrationPolicy['mode']; confirm: boolean }): IntegrationPolicy {
  if (!input || typeof input.projectId !== 'string' || !['manual', 'automatic'].includes(input.mode))
    throw new Error('Invalid integration policy.');
  store.project(input.projectId);
  if (input.mode === 'automatic' && integrationPolicy(store, input.projectId).mode !== 'automatic'
    && store.projectQueue(input.projectId).state === 'running')
    throw new Error('Pause the project queue before enabling automatic integration.');
  if (input.mode === 'automatic') {
    if (input.confirm !== true) throw new Error('Explicit automatic integration consent is required.');
    const script = store.db.prepare('SELECT script_name FROM integration_test_config WHERE project_id = ?')
      .get(input.projectId) as { script_name: string } | undefined;
    if (!script) throw new Error('Configure an npm integration test before enabling automatic integration.');
  }
  store.db.prepare(`INSERT INTO integration_policies (project_id, mode, updated_at) VALUES (?, ?, ?)
    ON CONFLICT(project_id) DO UPDATE SET mode = excluded.mode, updated_at = excluded.updated_at`)
    .run(input.projectId, input.mode, stamp());
  return integrationPolicy(store, input.projectId);
}

function rowForCard(store: StudioStore, cardId: string): Row | undefined {
  return store.db.prepare('SELECT * FROM integration_items WHERE card_id = ?').get(cardId) as Row | undefined;
}

export function memberIntegrationProject(store: StudioStore, cardId: string): string | null {
  const left = store.db.prepare("SELECT item_json FROM take_backs WHERE card_id = ? ORDER BY id DESC LIMIT 1").pluck().get(cardId) as string | undefined;
  const row = rowForCard(store, cardId) ?? (left && JSON.parse(left) as Row);
  return row && row.source_kind === 'member-transfer' ? row.project_id : null;
}

function commitIsAncestor(path: string, ancestor: string, descendant: string): boolean {
  const result = spawnSync('git', ['merge-base', '--is-ancestor', ancestor, descendant], {
    cwd: path, encoding: 'utf8', windowsHide: true, timeout: 30_000,
    env: recoveryGitEnvironment(),
  });
  if (result.error || (result.status !== 0 && result.status !== 1)) throw new Error('Git ancestry could not be verified.');
  return result.status === 0;
}

function priorIntegrationIsPresent(path: string, integratedHead: string | null, targetHead: string): boolean {
  if (!integratedHead || !/^[a-f0-9]{40,64}$/iu.test(integratedHead)) return false;
  try { return commitIsAncestor(path, integratedHead, targetHead); }
  catch { return false; }
}

function gitRead(path: string, args: string[]): string {
  const result = spawnSync('git', args, {
    cwd: path, encoding: 'utf8', windowsHide: true, timeout: 30_000, maxBuffer: 64 * 1024 * 1024,
    env: recoveryGitEnvironment(),
  });
  if (result.error || result.status !== 0) throw new Error('Git target could not be verified.');
  return result.stdout.trim();
}

export function recoveryGitEnvironment(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_NO_REPLACE_OBJECTS: '1',
    GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: process.platform === 'win32' ? 'NUL' : '/dev/null' };
  // Inherited Git location/config overrides must not change ancestry during recovery.
  for (const key of Object.keys(env)) {
    if (key.startsWith('GIT_CONFIG_') && !['GIT_CONFIG_NOSYSTEM', 'GIT_CONFIG_GLOBAL'].includes(key)) delete env[key];
    if (['GIT_DIR', 'GIT_WORK_TREE', 'GIT_COMMON_DIR', 'GIT_INDEX_FILE', 'GIT_OBJECT_DIRECTORY',
      'GIT_ALTERNATE_OBJECT_DIRECTORIES', 'GIT_REPLACE_REF_BASE', 'GIT_NAMESPACE',
      'GIT_CEILING_DIRECTORIES'].includes(key)) delete env[key];
  }
  return env;
}

export function assertExpectedMemberIntegration(row: IntegrationItem, expected?: ExpectedMemberIntegration): void {
  if (row.sourceKind !== 'member-transfer') return;
  if (!expected || row.transferId !== expected.transferId || row.previewToken !== expected.previewToken ||
      row.sourceHead !== expected.sourceHead) {
    throw new Error('The member result changed since it was shown. Refresh and review the exact result again.');
  }
}

function ownerIsAlive(pid: number | null): boolean {
  if (!pid || !Number.isSafeInteger(pid) || pid < 1) return false;
  try { process.kill(pid, 0); return true; }
  catch (error) { return (error as NodeJS.ErrnoException).code !== 'ESRCH'; }
}

/**
 * The result is in the project, so its card is finished. The review and the test of exactly this result keep counting,
 * because only the place of the card changed and not its work. Git has already moved, so nothing here may undo the adoption.
 */
export function finishCard(store: StudioStore, row: Row, earlier?: () => boolean): boolean {
  try {
    return store.db.transaction(() => {
      const before = cardFingerprint(store, row.card_id);
      if (!finishAdoptedCard(store, { itemId: row.id, cardId: row.card_id, byPerson: row.approval_mode !== 'automatic', since: row.updated_at, ...(earlier && { earlier }) })) return false;
      const after = cardFingerprint(store, row.card_id);
      for (const [table, key] of [['integration_items', 'id'], ['integration_reviews', 'item_id'], ['integration_test_runs', 'item_id']])
        store.db.prepare(`UPDATE ${table} SET card_fingerprint = ? WHERE ${key} = ? AND card_fingerprint = ?`).run(after, row.id, before);
      return true;
    })();
  } catch (error) {
    if (!mayNotMove(error)) console.error('[Branchloom] an adopted card stays in its column', error);
    return false;
  }
}

/** Results that came into the project before Branchloom finished their cards by itself. Whatever happened to a card since then stays. Once per result. */
export function finishEarlierAdoptions(store: StudioStore): string[] {
  const rows = store.db.prepare(`SELECT i.* FROM integration_items i WHERE i.state = 'integrated'
    AND NOT EXISTS (SELECT 1 FROM card_adoptions WHERE item_id = i.id) ORDER BY i.id`).all() as Row[];
  const projects = new Set<string>(), branches = new Map<string, string[]>();
  for (const row of rows) {
    // Somebody may have taken the commits out of the branch again.
    const present = () => {
      const path = store.project(row.project_id).path, key = `${path}\0${row.target_branch}`;
      if (!branches.has(key)) {
        try { branches.set(key, gitRead(path, ['rev-list', `refs/heads/${row.target_branch}`, '--']).split('\n')); }
        catch { branches.set(key, []); }
      }
      return branches.get(key)!.includes(row.source_head);
    };
    if (finishCard(store, row, present)) projects.add(row.project_id);
  }
  return [...projects];
}

function update(store: StudioStore, id: number, state: IntegrationState, reason: string | null, integratedHead: string | null = null): IntegrationItem {
  store.db.transaction(() => {
    const now = stamp();
    // A batch reserves one target slot. Its remaining cards share the exact same Git outcome,
    // including recovery after a crash between the single fast-forward and this receipt.
    const batch = store.db.prepare(`SELECT b.id, b.item_ids FROM integration_batches b JOIN integration_items i
      ON i.id = b.first_item_id AND i.preview_token = b.id WHERE i.id = ? AND i.state = 'integrating'`)
      .get(id) as { id: string; item_ids: string } | undefined;
    const adopted = state !== 'integrated' ? [] : store.db.prepare(`SELECT * FROM integration_items WHERE id = @id
      OR id IN (SELECT value FROM json_each(@ids)) AND preview_token = @batch ORDER BY id`).all({ id, ids: batch?.item_ids ?? '[]', batch: batch?.id ?? null }) as Row[];
    if (batch) {
      store.db.prepare(`UPDATE integration_items SET state = ?, reason = ?, updated_at = ?, integrated_head = ?
        WHERE id IN (SELECT value FROM json_each(?)) AND preview_token = ?`)
        .run(state, reason, now, integratedHead, batch.item_ids, batch.id);
      if (state === 'integrated') store.db.prepare('UPDATE integration_batches SET integrated_at = ? WHERE id = ?').run(now, batch.id);
    }
    store.db.prepare('UPDATE integration_items SET state = ?, reason = ?, updated_at = ?, integrated_head = ?, owner_pid = NULL WHERE id = ?')
      .run(state, reason, now, integratedHead, id);
    for (const row of adopted) finishCard(store, row);
  })();
  return item(store.db.prepare('SELECT * FROM integration_items WHERE id = ?').get(id) as Row);
}

/** A crash after Git succeeds cannot cause the same commit to be merged again. Unknown outcomes stay blocked. */
export function reconcileIntegration(store: StudioStore, cardId: string): IntegrationItem | null {
  const row = rowForCard(store, cardId);
  if (!row) { store.card(cardId); return null; }
  if (row.state !== 'integrating') return item(row);
  // A second app process may read the queue while the original synchronous Git
  // command is still running. Only an absent owner is safe to reconcile.
  if (ownerIsAlive(row.owner_pid)) return item(row);
  if (row.preview_token && store.db.prepare('SELECT 1 FROM integration_batches WHERE id=? AND tested_at IS NULL').get(row.preview_token))
    return update(store, row.id, 'blocked', 'Die gemeinsame Prüfung wurde unterbrochen. Prüfe die Ergebnisse erneut.');
  try {
    const targetPath = store.project(row.project_id).path;
    if (worktreeRepositoryKey(targetPath) !== row.repository_key) return item(row);
    // The card worktree may have been removed after Git finished. The stored
    // target branch, rather than its current checkout, is the recovery source.
    const targetHead = gitRead(targetPath, ['rev-parse', '--verify', `refs/heads/${row.target_branch}`]);
    if (commitIsAncestor(targetPath, row.source_head, targetHead)) return update(store, row.id, 'integrated', null, targetHead);
    return update(store, row.id, 'blocked', 'App was interrupted during integration. Git does not show the source commit in the target; review before retry.');
  } catch { return item(row); }
}

/** Called under the same immediate transaction as the verified batch write or failed test. */
export function settleBatchReservation(store: StudioStore, id: string, reason: string | null): void {
  const row = store.db.prepare(`SELECT i.id, i.source_head FROM integration_batches b JOIN integration_items i
    ON i.id=b.first_item_id AND i.preview_token=b.id WHERE b.id=? AND i.owner_pid=? AND i.state='integrating'`)
    .get(id, process.pid) as { id: number; source_head: string } | undefined;
  if (!row) throw Error('Die Reservierung für die gemeinsame Integration hat sich geändert.');
  update(store, row.id, reason ? 'blocked' : 'integrated', reason, reason ? null : row.source_head);
}

export function integrationQueue(store: StudioStore, projectId: string): IntegrationItem[] {
  store.project(projectId);
  // A target slot may have been reserved by another project using the same repository.
  const pending = store.db.prepare("SELECT card_id FROM integration_items WHERE state = 'integrating'").all() as Array<{ card_id: string }>;
  for (const row of pending) reconcileIntegration(store, row.card_id);
  const rows = store.db.prepare('SELECT card_id FROM integration_items WHERE project_id = ? ORDER BY id').all(projectId) as Array<{ card_id: string }>;
  return rows.map((row) => reconcileIntegration(store, row.card_id)!).filter(Boolean);
}

/** What colleagues hand over waits at the card and not in the line. Only an earlier version left it here, and it gives way. */
const standsInLine = ({ state, source_kind }: Row): boolean => state === 'integrating' || state !== 'integrated' && source_kind !== 'member-transfer';

/** Explicitly queue a successfully finished card with a saved, clean Git worktree. */
export function enqueueIntegration(store: StudioStore, cardId: string): IntegrationItem {
  const card = store.card(cardId);
  if (card.archivedAt) throw new Error('Archived cards cannot be queued for integration.');
  const existing = rowForCard(store, cardId);
  // What was taken back has to be part of the card again before Git compares it.
  if (!existing) rejoinCard(store, cardId);
  const look = lookAtCard(store, cardId), review = look?.review, key = look && repositoryKey(look.project.commonDir);
  if (existing?.state === 'integrated' && review && review.sourceHead === existing.source_head
    && review.targetBranch === existing.target_branch && review.sourceStatus.length === 0
    && key === existing.repository_key
    && cardFingerprint(store, cardId) === existing.card_fingerprint
    && priorIntegrationIsPresent(review.targetPath, existing.integrated_head, review.targetHead)) return item(existing);
  if (!review || !key || !review.targetBranch || review.ahead < 1) throw new Error('A saved worktree with new commits and an active target branch is required.');
  if (!latestRunEnd(store, cardId, review.path)) throw new Error('The latest card run must finish successfully in its saved worktree.');
  if (existing && standsInLine(existing)) throw new Error('This card is already in the integration queue.');
  return store.db.transaction(() => insertLocalIntegration(store, cardId, key, review.targetBranch!, review.sourceHead, review.targetHead)).immediate();
}

/** Call only with a freshly verified card worktree in the caller's write transaction. */
export function insertLocalIntegration(store: StudioStore, cardId: string, key: string, targetBranch: string,
  sourceHead: string, targetHead: string): IntegrationItem {
  if (!store.db.inTransaction) throw new Error('The local integration needs an active reservation.');
  const card = store.card(cardId);
  const existing = rowForCard(store, cardId);
  if (existing && standsInLine(existing)) throw new Error('This card is already in the integration queue.');
  const createdAt = stamp();
  if (existing) {
    if (existing.state === 'integrated') archiveIntegrationResult(store, item(existing), existing.repository_key);
    store.db.prepare('DELETE FROM integration_items WHERE id = ?').run(existing.id);
  }
  store.db.prepare(`INSERT INTO integration_items
    (project_id, card_id, repository_key, target_branch, source_head, target_head, card_fingerprint, preview_token, state, reason, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, NULL, 'queued', NULL, ?, ?)`).run(card.projectId, cardId, key, targetBranch,
    sourceHead, targetHead, cardFingerprint(store, cardId), createdAt, createdAt);
  return item(rowForCard(store, cardId)!);
}

/** A running queue still needs this record while it works on the card, for example for its test. A card it has finished or set aside waits for a person. */
function queueWorksOn(store: StudioStore, row: Row): boolean {
  const queue = store.projectQueue(row.project_id);
  const flow = store.db.prepare('SELECT workflow_id FROM queue_runs WHERE project_id = ? AND card_id = ?').pluck().get(row.project_id, row.card_id) as string | undefined;
  return queue.state === 'running' && flow !== undefined && queueWorkflowIds(queue).includes(flow);
}

/** Takes a card out of the line again. The card and the project stay as they are, and so does a merge somebody worked on. */
export function withdrawIntegration(store: StudioStore, cardId: string, mode?: 'turn'): void {
  store.card(cardId);
  store.db.transaction(() => {
    const row = rowForCard(store, cardId);
    if (!row || row.state === 'integrated') return;
    if (row.state === 'integrating') throw new Error('Integration is already completed or being reconciled.');
    if (store.db.prepare("SELECT 1 FROM integration_test_runs WHERE item_id = ? AND state = 'running'").get(row.id))
      throw new Error('An integration test is still running for this card.');
    if (queueWorksOn(store, row)) throw new Error('The queue is still working on this card.');
    // A turn has no permission to detach an unresolved or manually edited merge from its card.
    if (!discardAttempt(store, cardId, mode) && mode === 'turn') return;
    store.db.prepare('DELETE FROM integration_items WHERE id = ?').run(row.id);
  }).immediate();
}

/** Gives a place back that was only taken to look at a card. With a test, an answer or a merge of its own the card keeps it. */
export function releaseIntegration(store: StudioStore, cardId: string): boolean {
  return store.db.transaction(() => {
    const row = rowForCard(store, cardId);
    if (!row || row.source_kind === 'member-transfer' || !['queued', 'ready', 'blocked'].includes(row.state) || queueWorksOn(store, row)) return false;
    return store.db.prepare(`DELETE FROM integration_items WHERE id = ? AND NOT EXISTS (SELECT 1 FROM divergent_integration_attempts WHERE item_id = integration_items.id)
      AND NOT EXISTS (SELECT 1 FROM integration_test_runs WHERE item_id = integration_items.id) AND NOT EXISTS (SELECT 1 FROM integration_reviews WHERE item_id = integration_items.id)`)
      .run(row.id).changes > 0;
  }).immediate();
}

/** The owner deliberately queues one exact, already imported member result. */
export function enqueueMemberIntegration(store: StudioStore, input: { projectId: string; transferId: string }): IntegrationItem {
  if (!input || typeof input.projectId !== 'string' || typeof input.transferId !== 'string') {
    throw new Error('Invalid member integration request.');
  }
  const source = memberIntegrationSource(store, input.transferId);
  if (source.projectId !== input.projectId) throw new Error('Member result belongs to another project.');
  const existing = rowForCard(store, source.cardId);
  if (existing?.state === 'integrated' && existing.transfer_id === source.transferId
    && existing.manifest_sha256 === source.manifestSha256 && existing.source_head === source.sourceHead
    && existing.target_head === source.targetHead && existing.target_branch === source.targetBranch
    && existing.repository_key === source.repositoryKey
    && cardFingerprint(store, source.cardId) === existing.card_fingerprint
    && priorIntegrationIsPresent(source.targetPath, existing.integrated_head, source.targetHead)) return item(existing);
  if (existing && existing.state !== 'integrated') throw new Error('This card is already in the integration queue.');
  const createdAt = stamp();
  return store.db.transaction(() => {
    if (existing) {
      archiveIntegrationResult(store, item(existing), existing.repository_key);
      store.db.prepare('DELETE FROM integration_items WHERE id = ?').run(existing.id);
    }
    store.db.prepare(`INSERT INTO integration_items
      (project_id, card_id, source_kind, transfer_id, manifest_sha256, repository_key,
       target_branch, source_head, target_head, card_fingerprint, preview_token,
       state, reason, created_at, updated_at)
      VALUES (?, ?, 'member-transfer', ?, ?, ?, ?, ?, ?, ?, NULL, 'queued', NULL, ?, ?)`).run(
      source.projectId, source.cardId, source.transferId, source.manifestSha256,
      source.repositoryKey, source.targetBranch, source.sourceHead, source.targetHead,
      cardFingerprint(store, source.cardId), createdAt, createdAt);
    return item(rowForCard(store, source.cardId)!);
  }).immediate();
}

/** Writes down that a result of a colleague is in the project. Call it in the transaction that also moves Git. An earlier adoption of the card goes to the history. */
export function enterMemberResult(store: StudioStore, given: { projectId: string; cardId: string; transferId: string; manifestSha256: string; repositoryKey: string;
  targetBranch: string; targetHead: string; sourceHead: string; previewToken: string }): Row {
  const existing = rowForCard(store, given.cardId), at = stamp();
  if (existing?.state === 'integrated') archiveIntegrationResult(store, item(existing), existing.repository_key);
  if (existing) store.db.prepare('DELETE FROM integration_items WHERE id = ?').run(existing.id);
  store.db.prepare(`INSERT INTO integration_items (project_id, card_id, source_kind, transfer_id, manifest_sha256, repository_key, target_branch, source_head, target_head,
    card_fingerprint, preview_token, state, created_at, updated_at, integrated_head, approval_mode, review_mode)
    VALUES (@projectId, @cardId, 'member-transfer', @transferId, @manifestSha256, @repositoryKey, @targetBranch, @sourceHead, @targetHead, @revision, @previewToken, 'integrated', @at, @at, @sourceHead, 'manual', 'human')`)
    .run({ ...given, at, revision: cardFingerprint(store, given.cardId) });
  return rowForCard(store, given.cardId)!;
}

/** What kept a ready card from going into the project by itself. Until then nobody asks Git again, unless the card is prepared again. */
interface HeldUp { token: string | null; error: unknown; until: number }
const heldUp = new WeakMap<StudioStore, Map<string, HeldUp>>(), ASK_GIT_AGAIN_MS = 60_000;

/** Refresh the actual Git base and card revision. Divergence remains visible and untouched. */
export function prepareIntegration(store: StudioStore, cardId: string, checkTurn?: () => void): IntegrationItem {
  heldUp.get(store)?.delete(cardId);
  const row = rowForCard(store, cardId);
  checkTurn?.();
  if (!row) throw new Error('Card is not in the integration queue.');
  if (row.state === 'integrated' || row.state === 'integrating') throw new Error('Integration is already completed or being reconciled.');
  if (row.preview_token && store.db.prepare(`SELECT 1 FROM integration_batches b JOIN integration_items i
    ON i.id=b.first_item_id AND i.preview_token=b.id WHERE b.id=? AND i.state='integrating'`).get(row.preview_token))
    throw new Error('Die gemeinsame Integration dieser Karte läuft noch.');
  if (row.source_kind === 'member-transfer') {
    try {
      const source = memberIntegrationSource(store, row.transfer_id ?? '');
      if (source.projectId !== row.project_id || source.cardId !== row.card_id ||
        source.manifestSha256 !== row.manifest_sha256 || source.repositoryKey !== row.repository_key ||
        source.targetBranch !== row.target_branch || source.sourceHead !== row.source_head ||
        source.targetHead !== row.target_head) {
        throw new Error('The queued member result or target changed. Queue the exact result again.');
      }
      const revision = cardFingerprint(store, cardId);
      const token = fingerprint([source.previewToken, revision]);
      store.db.prepare(`UPDATE integration_items SET card_fingerprint = ?, preview_token = ?,
        state = 'ready', reason = NULL, updated_at = ? WHERE id = ?`)
        .run(revision, token, stamp(), row.id);
      return item(rowForCard(store, cardId)!);
    } catch (error) {
      return update(store, row.id, 'blocked', error instanceof Error ? error.message.slice(0, 500)
        : 'The member result could not be prepared.');
    }
  }
  // A review can arrive while Git is reading. Keep the write lock only for the check and update.
  const save = (write: () => IntegrationItem) => checkTurn
    ? store.db.transaction(() => { checkTurn(); return write(); }).immediate() : write();
  const look = lookAtCard(store, cardId), review = look?.review;
  if (!look || !review?.targetBranch || repositoryKey(look.project.commonDir) !== row.repository_key || review.targetBranch !== row.target_branch)
    return save(() => update(store, row.id, 'blocked', 'The target repository or branch changed. The queued target must be reviewed.'));
  const card = store.card(cardId);
  const attempt = divergentIntegration(store, cardId, look);
  // A started merge must not hide what a person has to solve first, such as open files in the project.
  const blockers = review.blockers.map(blocker => blocker === OPEN_OVERLAP ? overlapReason(review.overlap) : blocker);
  const first = blockers.filter(blocker => !blocker.startsWith('Branches sind auseinander')).join(' ');
  const reason = card.archivedAt ? 'The card is archived.'
    : !latestRunEnd(store, cardId, review.path) ? 'The latest card run is no longer a successful worktree run.'
      : managerRevisionBlocker(store, cardId) ?? qaFailure(store, cardId) ?? (attempt ? first || attempt.reason : blockers.join(' '));
  const ready = attempt ? attempt.state === 'ready' && !reason : review.canFastForward && !reason;
  const sourceHead = attempt?.state === 'ready' && attempt.resultHead ? attempt.resultHead : review.sourceHead;
  const previewToken = ready && review.targetBranch ? (attempt
    ? divergentPreviewToken(cardId, sourceHead, review.targetBranch, review.targetHead, look.stamp) : review.previewToken) : null;
  return save(() => {
    store.db.prepare(`UPDATE integration_items SET source_head = ?, target_head = ?, card_fingerprint = ?, preview_token = ?, state = ?, reason = ?, updated_at = ? WHERE id = ?`)
      .run(sourceHead, review.targetHead, cardFingerprint(store, cardId), previewToken,
        ready ? 'ready' : 'blocked', reason || null, stamp(), row.id);
    return item(rowForCard(store, cardId)!);
  });
}

/** For a card of this computer `own` names its folder and the repository, and whether the result was joined somewhere else. */
interface PreparedIntegration { item: IntegrationItem; worktreePath: string; repositoryKey: string; previewToken: string; own?: { path: string; commonDir: string; joined: boolean } }
/** Immutable Git/card snapshot that a separate check or review may attest to. */
export function currentPreparedIntegration(store: StudioStore, cardId: string): PreparedIntegration {
  const row = rowForCard(store, cardId);
  if (!row || row.state !== 'ready' || !row.preview_token) throw new Error('Prepare this integration again before checking it.');
  if (cardFingerprint(store, cardId) !== row.card_fingerprint) throw new Error('Card changed since preparation. Prepare again.');
  if (row.source_kind === 'member-transfer') {
    const source = memberIntegrationSource(store, row.transfer_id ?? '');
    if (source.projectId !== row.project_id || source.cardId !== cardId ||
      source.manifestSha256 !== row.manifest_sha256 || source.repositoryKey !== row.repository_key ||
      source.targetBranch !== row.target_branch || source.sourceHead !== row.source_head ||
      source.targetHead !== row.target_head ||
      fingerprint([source.previewToken, row.card_fingerprint]) !== row.preview_token) {
      throw new Error('The member result changed since preparation. Prepare and verify again.');
    }
    return { item: item(row), worktreePath: source.reviewPath,
      repositoryKey: source.repositoryKey, previewToken: row.preview_token };
  }
  const look = lookAtCard(store, cardId), review = look?.review;
  const attempt = divergentIntegration(store, cardId, look);
  // Somebody went on in the project folder. Nothing else has changed, so the files say it best.
  const inTheWay = review?.overlap.length ? review.overlap : attempt?.overlap;
  if (inTheWay) throw new Error(overlapReason(inTheWay));
  const valid = attempt ? attempt.state === 'ready' && attempt.resultHead === row.source_head
    && attempt.originalSourceHead === review?.sourceHead && review?.targetHead === row.target_head
    && review?.targetBranch === row.target_branch
    && divergentPreviewToken(cardId, row.source_head, row.target_branch, row.target_head, look!.stamp) === row.preview_token
    : review?.canFastForward && review.previewToken === row.preview_token && review.sourceHead === row.source_head
      && review.targetHead === row.target_head && review.targetBranch === row.target_branch;
  if (!look || !review || !valid || repositoryKey(look.project.commonDir) !== row.repository_key)
    throw new Error('Git base or source changed since preparation. Prepare and verify again.');
  if (!latestRunEnd(store, cardId, review.path) || qaFailure(store, cardId))
    throw new Error('Card run or browser QA changed since preparation. Prepare again.');
  return { item: item(row), worktreePath: attempt?.path ?? review.path, repositoryKey: row.repository_key, previewToken: row.preview_token,
    own: { path: review.path, commonDir: look.project.commonDir, joined: attempt !== null } };
}

/** The timer comes every few seconds. Each look at a card starts Git several times, and the whole app waits for the answers. */
function preparedForAutomatic(store: StudioStore, { card_id, preview_token }: Row): PreparedIntegration {
  const cards = heldUp.get(store) ?? new Map<string, HeldUp>(), last = cards.get(card_id);
  if (last?.token === preview_token && performance.now() < last.until) throw last.error;
  try {
    const prepared = currentPreparedIntegration(store, card_id);
    cards.delete(card_id);
    return prepared;
  } catch (error) {
    heldUp.set(store, cards.set(card_id, { token: preview_token, error, until: performance.now() + ASK_GIT_AGAIN_MS }));
    throw error;
  }
}

function requireBoundEvidence(store: StudioStore, row: Row, reviewRequired = true, withoutTest = false, commonDir?: string): void {
  if (row.source_kind === 'local-run') requireCurrentManagerRevision(store, row.card_id);
  else requireMemberDecisions(store.db, row.project_id, row.card_id, memberTransferReceipt(store, row.transfer_id ?? '').manifest.runId);
  requireRoleChecks(store, row.project_id, row.card_id, row.source_head, false,
    row.source_kind === 'member-transfer' ? row.source_head : reviewedCommit(store.db, row.card_id, row.source_head));
  const review = store.db.prepare('SELECT source_head, target_head, card_fingerprint, transfer_id, manifest_sha256, preview_token FROM integration_reviews WHERE item_id = ?')
    .get(row.id) as { source_head: string; target_head: string; card_fingerprint: string; preview_token: string | null;
      transfer_id: string | null; manifest_sha256: string | null } | undefined;
  if (reviewRequired && (!review || review.preview_token !== row.preview_token || review.source_head !== row.source_head || review.target_head !== row.target_head
    || review.card_fingerprint !== row.card_fingerprint || review.transfer_id !== row.transfer_id ||
    review.manifest_sha256 !== row.manifest_sha256)) throw new Error('Review this exact prepared Git diff before integration.');
  const test = store.db.prepare('SELECT state, source_head, target_head, card_fingerprint, script_name, transfer_id, manifest_sha256, preview_token FROM integration_test_runs WHERE item_id = ? ORDER BY id DESC LIMIT 1')
    .get(row.id) as { state: string; source_head: string; target_head: string; card_fingerprint: string; preview_token: string | null;
      script_name: string; transfer_id: string | null; manifest_sha256: string | null } | undefined;
  if (test?.state === 'running') throw new Error('An integration test is still running for this card.');
  const config = store.db.prepare('SELECT script_name FROM integration_test_config WHERE project_id = ?')
    .get(row.project_id) as { script_name: string } | undefined;
  if (!config) {
    const member = row.source_kind === 'member-transfer';
    const untested = untestedResult(store, { itemId: row.id, projectId: row.project_id, sourceHead: row.source_head, targetHead: row.target_head, member, commonDir,
      path: member ? memberReviewPath(store, row.transfer_id ?? '') : store.project(row.project_id).path });
    if (untested && (untested.script || !withoutTest))
      throw new Error(member ? 'Configure and pass an npm integration test for this member result before merging.'
        : 'Configure and run an npm integration test for this divergent result before merging.');
    return;
  }
  if (!test || test.state !== 'passed' || test.preview_token !== row.preview_token || test.source_head !== row.source_head || test.target_head !== row.target_head
    || test.card_fingerprint !== row.card_fingerprint || test.script_name !== config.script_name ||
    test.transfer_id !== row.transfer_id || test.manifest_sha256 !== row.manifest_sha256)
    throw new Error('Run the configured test script successfully for this exact source and target before integration.');
}

/** A time-bounded, currently running queue may replace per-card human review only for its own tested result. */
function unreviewedQueueIntegrationAuthorized(store: StudioStore, row: Row): boolean {
  if (row.source_kind !== 'local-run') return false;
  if (store.db.prepare('SELECT item_id FROM divergent_integration_attempts WHERE item_id = ?').get(row.id)) return false;
  const queue = store.projectQueue(row.project_id);
  if (queue.state !== 'running' || !queue.autoTest || !queue.autoIntegrateUnreviewed
    || !queue.runUntil || !Number.isFinite(Date.parse(queue.runUntil))
    || Date.parse(queue.runUntil) <= Date.now()
    || !queueDeadlineMatchesActiveStart(store.db, row.project_id, queue.runUntil)) return false;
  const activation = store.db.prepare(`SELECT id FROM queue_activations
    WHERE project_id = ? AND ended_at IS NULL ORDER BY rowid DESC LIMIT 1`).get(row.project_id) as { id: string } | undefined;
  const claimed = store.db.prepare(`SELECT q.workflow_id AS workflowId, q.activation_id AS activationId,
    w.state AS workflowState, w.current_step AS currentStep, json_array_length(w.steps_json) AS stepCount
    FROM queue_runs q JOIN workflows w ON w.id = q.workflow_id
    WHERE q.project_id = ? AND q.card_id = ?`).get(row.project_id, row.card_id) as {
      workflowId: string; activationId: string | null; workflowState: string; currentStep: number; stepCount: number;
    } | undefined;
  if (!activation || !claimed || claimed.activationId !== activation.id
    || claimed.workflowState !== 'done' || claimed.currentStep < claimed.stepCount) return false;
  const test = store.db.prepare(`SELECT id, queue_activation_id AS activationId, script_hash AS scriptHash FROM integration_test_runs
    WHERE item_id = ? ORDER BY id DESC LIMIT 1`).get(row.id) as { id: number; activationId: string | null; scriptHash: string } | undefined;
  const approval = store.db.prepare('SELECT auto_test_script_hash AS hash FROM project_queues WHERE project_id = ?')
    .get(row.project_id) as { hash: string | null } | undefined;
  if (!test || test.activationId !== activation.id || !approval?.hash || test.scriptHash !== approval.hash) return false;
  if (!queueAgentReviewMatches(store, { projectId: row.project_id, cardId: row.card_id,
    workflowId: claimed.workflowId, activationId: activation.id, sourceHead: row.source_head,
    targetHead: row.target_head })) return false;
  const reviewer = store.workflowProgress(claimed.workflowId, claimed.stepCount - 1).find((step) => step.cardId === row.card_id);
  if (!reviewer?.sessionId || latestIntegrationRun(store, row.card_id)?.id !== reviewer.sessionId ||
    teamCoordinationBlocker(store, row.card_id, reviewer.sessionId, row.source_head)) return false;
  // Whether a later decision concerns this card is for a person to see.
  if (requirementChanges(store, row.card_id).nearby.some(item => !item.talkOnly)) return false;
  return !queue.autoQa || queueAutoQaReceiptMatches(store, { projectId: row.project_id, workflowId: claimed.workflowId,
    cardId: row.card_id, testId: test.id, sourceHead: row.source_head, activationId: activation.id });
}

/** A queue without individual diff review must at least reject Git's whitespace errors. */
function checkUnreviewedQueueDiff(store: StudioStore, row: Row): void {
  const result = spawnSync('git', ['diff', '--check', '--no-ext-diff',
    `${row.target_head}..${row.source_head}`, '--'], {
    cwd: store.project(row.project_id).path, encoding: 'utf8', windowsHide: true,
    timeout: 30_000, maxBuffer: 64 * 1024, env: recoveryGitEnvironment(),
  });
  if (result.error || result.status !== 0)
    throw new Error('The unattended queue diff failed git diff --check. Review its changes before integration.');
}

export function queueUnreviewedIntegrationAuthorized(store: StudioStore, cardId: string): boolean {
  const row = rowForCard(store, cardId);
  return Boolean(row && integrationPolicy(store, row.project_id).mode === 'automatic'
    && unreviewedQueueIntegrationAuthorized(store, row));
}

function integratePreparedMember(store: StudioStore, row: Row, withoutTest = false): IntegrationItem {
  assertProjectCanStart(store, row.project_id);
  if (row.state !== 'ready' || !row.preview_token || row.source_kind !== 'member-transfer') {
    throw new Error('Prepare this member result again before approval.');
  }
  const prepared = currentPreparedIntegration(store, row.card_id);
  const source = memberIntegrationSource(store, row.transfer_id ?? '');
  if (prepared.previewToken !== row.preview_token ||
      source.sourceHead !== row.source_head || source.targetHead !== row.target_head) {
    throw new Error('The prepared member result changed.');
  }
  const pending = store.db.prepare(`SELECT card_id FROM integration_items WHERE repository_key = ?
    AND target_branch = ? AND state = 'integrating' AND id != ?`).all(row.repository_key, row.target_branch, row.id) as
      Array<{ card_id: string }>;
  for (const entry of pending) reconcileIntegration(store, entry.card_id);
  assertTargetFree(store, row);
  requireBoundEvidence(store, row, true, withoutTest);
  store.db.transaction(() => {
    assertProjectCanStart(store, row.project_id);
    const current = rowForCard(store, row.card_id);
    if (!current || current.state !== 'ready' || current.preview_token !== row.preview_token ||
        current.transfer_id !== row.transfer_id || current.manifest_sha256 !== row.manifest_sha256) {
      throw new Error('Member integration state changed.');
    }
    if (cardFingerprint(store, row.card_id) !== row.card_fingerprint ||
        memberIntegrationSource(store, row.transfer_id ?? '').previewToken !== source.previewToken) {
      throw new Error('The member result or card changed before approval.');
    }
    requireBoundEvidence(store, current, true, withoutTest);
    store.db.prepare(`UPDATE integration_items SET state = 'integrating', reason = NULL, updated_at = ?,
      integrated_head = NULL, owner_pid = ?, approval_mode = 'manual', review_mode = 'human' WHERE id = ?`)
      .run(stamp(), process.pid, row.id);
  }).immediate();
  try {
    return store.db.transaction(() => {
      const current = rowForCard(store, row.card_id);
      if (!current || current.state !== 'integrating' || current.owner_pid !== process.pid ||
          current.transfer_id !== row.transfer_id || current.manifest_sha256 !== row.manifest_sha256) {
        throw new Error('Member integration reservation changed.');
      }
      if (cardFingerprint(store, row.card_id) !== current.card_fingerprint ||
          memberIntegrationSource(store, row.transfer_id ?? '').previewToken !== source.previewToken) {
        throw new Error('Member result changed during integration.');
      }
      requireBoundEvidence(store, current, true, withoutTest);
      mergeMemberIntegrationSource(store, source);
      return update(store, row.id, 'integrated', null, row.source_head);
    }).immediate();
  } catch (error) {
    store.db.prepare('UPDATE integration_items SET owner_pid = NULL WHERE id = ? AND owner_pid = ?')
      .run(row.id, process.pid);
    const recovered = reconcileIntegration(store, row.card_id);
    if (recovered?.state === 'integrated' || recovered?.state === 'integrating') return recovered;
    throw error;
  }
}

function requireAutomaticEvidence(store: StudioStore, row: Row): void {
  if (integrationPolicy(store, row.project_id).mode !== 'automatic')
    throw new Error('Automatic integration was disabled before the Git write.');
  const coordination = teamCoordinationBlocker(store, row.card_id, latestIntegrationRun(store, row.card_id)?.id ?? null, row.source_head);
  if (coordination) throw new Error(coordination);
  const manualRevision = store.db.prepare('SELECT id FROM manual_file_revisions WHERE card_id = ? AND applied_at IS NULL LIMIT 1')
    .get(row.card_id);
  if (manualRevision) throw new Error('An unresolved manual file revision belongs to this card. Review it before automatic integration.');
  const config = store.db.prepare('SELECT script_name FROM integration_test_config WHERE project_id = ?')
    .get(row.project_id) as { script_name: string } | undefined;
  if (!config) throw new Error('Automatic integration requires a configured npm test.');
  const unattended = unreviewedQueueIntegrationAuthorized(store, row);
  requireBoundEvidence(store, row, !unattended);
  requireCurrentContext(store, row.card_id, row.source_head, row.target_head);
  if (unattended) checkUnreviewedQueueDiff(store, row);
  const test = store.db.prepare(`SELECT id, state, exit_code, ended_at, script_name, source_head, target_head, card_fingerprint
    FROM integration_test_runs WHERE item_id = ? ORDER BY id DESC LIMIT 1`).get(row.id) as {
      id: number; state: string; exit_code: number | null; ended_at: string | null; script_name: string;
      source_head: string; target_head: string; card_fingerprint: string;
    } | undefined;
  if (!test || test.state !== 'passed' || test.exit_code !== 0 || !test.ended_at || test.script_name !== config.script_name
    || test.source_head !== row.source_head || test.target_head !== row.target_head || test.card_fingerprint !== row.card_fingerprint)
    throw new Error('Automatic integration needs a current, passing npm test for this exact Git and card revision.');
  if (store.projectQueue(row.project_id).autoQa) {
    const claimed = store.db.prepare('SELECT workflow_id FROM queue_runs WHERE project_id = ? AND card_id = ?')
      .get(row.project_id, row.card_id) as { workflow_id: string } | undefined;
    const activation = store.db.prepare(`SELECT id FROM queue_activations
      WHERE project_id = ? AND ended_at IS NULL ORDER BY rowid DESC LIMIT 1`)
      .get(row.project_id) as { id: string } | undefined;
    if (claimed && !queueAutoQaReceiptMatches(store, { projectId: row.project_id, workflowId: claimed.workflow_id,
      cardId: row.card_id, testId: test.id, sourceHead: row.source_head, activationId: activation?.id }))
      throw new Error('Automatic integration waits for the approved queue browser QA receipt for this exact test and card commit.');
  }
}

/** Shared durable target slot and ff-only checks for both deliberate policies. */
function integratePrepared(store: StudioStore, input: { cardId: string; mode: 'manual' | 'automatic'; withoutTest?: boolean; lastRun?: LastRunDoubt;
  expectedMember?: ExpectedMemberIntegration }, checkTurn?: () => void): IntegrationItem {
  const row = rowForCard(store, input.cardId);
  checkTurn?.();
  if (row) assertProjectCanStart(store, row.project_id);
  if (!row || row.state !== 'ready' || !row.preview_token) throw new Error('Prepare this integration again before approval.');
  if (row.source_kind === 'member-transfer') {
    if (input.mode !== 'manual') throw new Error('Member results require manual integration approval.');
    assertExpectedMemberIntegration(item(row), input.expectedMember);
    return integratePreparedMember(store, row, input.withoutTest);
  }
  if (input.mode === 'automatic') requireAutomaticEvidence(store, row);
  const previewToken = row.preview_token;
  const running = store.db.prepare(`SELECT card_id FROM integration_items WHERE repository_key = ? AND target_branch = ?
    AND id <> ? AND state = 'integrating'`).all(row.repository_key, row.target_branch, row.id) as Array<{ card_id: string }>;
  for (const pending of running) reconcileIntegration(store, pending.card_id);
  assertTargetFree(store, row);
  if (cardFingerprint(store, input.cardId) !== row.card_fingerprint) throw new Error('Card changed since preparation. Prepare again.');
  const prepared = input.mode === 'automatic' ? preparedForAutomatic(store, row) : currentPreparedIntegration(store, input.cardId), { own } = prepared;
  if (!own || prepared.previewToken !== row.preview_token || prepared.item.sourceHead !== row.source_head)
    throw new Error('Git base or source changed since preparation. Prepare and verify again.');
  if (!runAllows(store, input.cardId, own.path, input.lastRun) || qaFailure(store, input.cardId))
    throw new Error('Card run or browser QA changed since preparation. Prepare again.');
  requireBoundEvidence(store, row, input.mode !== 'automatic' || !unreviewedQueueIntegrationAuthorized(store, row), input.withoutTest, own.commonDir);
  store.db.transaction(() => {
    checkTurn?.();
    assertProjectCanStart(store, row.project_id);
    const current = rowForCard(store, input.cardId);
    if (!current || current.state !== 'ready' || current.preview_token !== previewToken) throw new Error('Integration state changed.');
    assertTargetFree(store, row);
    if (cardFingerprint(store, input.cardId) !== row.card_fingerprint) throw new Error('Card changed since preparation. Prepare again.');
    if (!runAllows(store, input.cardId, own.path, input.lastRun) || qaFailure(store, input.cardId))
      throw new Error('Card run or browser QA changed since preparation. Prepare again.');
    requireBoundEvidence(store, current, input.mode !== 'automatic' || !unreviewedQueueIntegrationAuthorized(store, current), input.withoutTest, own.commonDir);
    if (input.mode === 'automatic') requireAutomaticEvidence(store, current);
    const reviewMode = input.mode === 'automatic' && unreviewedQueueIntegrationAuthorized(store, current)
      ? 'queue-unattended' : 'human';
    store.db.prepare("UPDATE integration_items SET state = 'integrating', reason = NULL, updated_at = ?, integrated_head = NULL, owner_pid = ?, approval_mode = ?, review_mode = ? WHERE id = ?")
      .run(stamp(), process.pid, input.mode, reviewMode, row.id);
  }).immediate();
  try {
    // The durable reservation above survives a crash. This second transaction
    // holds the SQLite write lock across the last evidence check and Git write,
    // so another app process cannot change the card or QA in between.
    return store.db.transaction(() => {
      const current = rowForCard(store, input.cardId);
      if (!current || current.state !== 'integrating' || current.owner_pid !== process.pid || current.preview_token !== previewToken)
        throw new Error('Integration reservation changed.');
      if (cardFingerprint(store, input.cardId) !== current.card_fingerprint
        || !runAllows(store, input.cardId, own.path, input.lastRun) || qaFailure(store, input.cardId))
        throw new Error('Card run or browser QA changed during integration.');
      requireBoundEvidence(store, current, input.mode !== 'automatic' || !unreviewedQueueIntegrationAuthorized(store, current), input.withoutTest, own.commonDir);
      if (input.mode === 'automatic') requireAutomaticEvidence(store, current);
      // Both look at the card, its folder and the project anew before Git writes.
      if (own.joined) mergeDivergentIntegration(store, input.cardId, row.source_head, row.target_head, previewToken);
      else mergeCardWorktree(store, { cardId: input.cardId, previewToken, confirm: true });
      return update(store, row.id, 'integrated', null, row.source_head);
    }).immediate();
  } catch (error) {
    // The Git command may have succeeded before a process error. Reconcile its actual target state.
    store.db.prepare('UPDATE integration_items SET owner_pid = NULL WHERE id = ? AND owner_pid = ?')
      .run(row.id, process.pid);
    const recovered = reconcileIntegration(store, input.cardId);
    if (recovered?.state === 'integrated') return recovered;
    if (recovered?.state === 'integrating') return recovered;
    throw error;
  }
}

/** The UI's explicit one-card merge remains available regardless of project policy. */
export function approveIntegration(store: StudioStore, input: { cardId: string; confirm: boolean; withoutTest?: true; lastRun?: LastRunDoubt;
  expectedMember?: ExpectedMemberIntegration }, checkTurn?: () => void): IntegrationItem {
  if (input.confirm !== true) throw new Error('Explicit integration approval is required.');
  return integratePrepared(store, { cardId: input.cardId, mode: 'manual', withoutTest: input.withoutTest === true, lastRun: input.lastRun, expectedMember: input.expectedMember }, checkTurn);
}

/** The oldest released card of every target branch goes first. One that cannot go on holds up nobody. Never prepare, run tests, or resolve conflicts here. */
export function advanceAutomaticIntegrations(store: StudioStore): IntegrationItem[] {
  const pending = store.db.prepare(`SELECT card_id, repository_key, target_branch, state FROM integration_items
    WHERE state IN ('ready','integrating') ORDER BY repository_key, target_branch, id`).all() as
    Array<{ card_id: string; repository_key: string; target_branch: string; state: IntegrationState }>;
  const key = (entry: { repository_key: string; target_branch: string }) => `${entry.repository_key}\0${entry.target_branch}`;
  // Every adoption moves the branch, so the next card needs a new look first.
  const moving = new Set(pending.filter(entry => entry.state === 'integrating').map(key));
  const completed: IntegrationItem[] = [];
  for (const entry of pending) {
    if (moving.has(key(entry))) continue;
    const row = rowForCard(store, entry.card_id);
    if (row?.source_kind === 'member-transfer') continue;
    // The points of the review may still change this work.
    if (pendingReview(store.db, entry.card_id)) continue;
    if (!row || row.state !== 'ready' || integrationPolicy(store, row.project_id).mode !== 'automatic') continue;
    try { completed.push(integratePrepared(store, { cardId: row.card_id, mode: 'automatic' })); moving.add(key(entry)); }
    catch (error) {
      // Leave the prepared snapshot intact; surface why the optional worker is waiting.
      const latest = rowForCard(store, row.card_id);
      if (latest?.state === 'ready') {
        const reason = (error instanceof Error ? error.message : 'Automatic integration needs review.').slice(0, 500);
        if (latest.reason !== reason) store.db.prepare('UPDATE integration_items SET reason = ?, updated_at = ? WHERE id = ?')
          .run(reason, stamp(), latest.id);
      }
    }
  }
  return completed;
}
