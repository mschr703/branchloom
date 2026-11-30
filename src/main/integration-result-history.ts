import type { IntegrationItem } from '../shared/integration-queue';
import type { StudioStore } from './store';

export interface ArchivedIntegrationAttempt {
  schemaVersion: 1;
  item: IntegrationItem;
  titleAtArchive: string;
  repositoryKey: string;
  archivedAt: string;
  review: { source_head: string; target_head: string; card_fingerprint: string;
    transfer_id: string | null; manifest_sha256: string | null; reviewed_at: string } | null;
  tests: Array<{ source_head: string; target_head: string; card_fingerprint: string;
    transfer_id: string | null; manifest_sha256: string | null; script_name: string;
    state: string; exit_code: number | null; ended_at: string | null; output_tail: string }>;
}

export function installIntegrationResultHistory(store: StudioStore): void {
  store.db.exec(`CREATE TABLE IF NOT EXISTS integration_result_history (
    item_id INTEGER PRIMARY KEY,
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    card_id TEXT NOT NULL,
    archived_at TEXT NOT NULL,
    snapshot_json TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS idx_integration_history_project ON integration_result_history(project_id, item_id DESC);`);
}

/** Called inside the re-queue transaction, before the old row and cascading receipts are deleted. */
export function archiveIntegrationResult(store: StudioStore, item: IntegrationItem, repositoryKey: string): void {
  if (item.state !== 'integrated') throw new Error('Only a completed integration can be archived for re-queue.');
  const review = store.db.prepare(`SELECT source_head, target_head, card_fingerprint, transfer_id,
    manifest_sha256, reviewed_at FROM integration_reviews WHERE item_id = ?`).get(item.id) as
    ArchivedIntegrationAttempt['review'] | undefined;
  const tests = store.db.prepare(`SELECT source_head, target_head, card_fingerprint, transfer_id,
    manifest_sha256, script_name, state, exit_code, ended_at, output_tail
    FROM integration_test_runs WHERE item_id = ? ORDER BY id`).all(item.id) as
    ArchivedIntegrationAttempt['tests'];
  const snapshot: ArchivedIntegrationAttempt = { schemaVersion: 1, item, titleAtArchive: store.card(item.cardId).title,
    repositoryKey, archivedAt: new Date().toISOString(), review: review ?? null, tests };
  store.db.prepare(`INSERT INTO integration_result_history
    (item_id, project_id, card_id, archived_at, snapshot_json) VALUES (?, ?, ?, ?, ?)`)
    .run(item.id, item.projectId, item.cardId, snapshot.archivedAt, JSON.stringify(snapshot));
}

export function archivedIntegrationResults(store: StudioStore, projectId: string, limit: number):
  { attempts: ArchivedIntegrationAttempt[]; omittedCount: number } {
  const rows = store.db.prepare(`SELECT snapshot_json FROM integration_result_history
    WHERE project_id = ? ORDER BY item_id DESC LIMIT ?`).all(projectId, limit) as
    Array<{ snapshot_json: string }>;
  const count = store.db.prepare('SELECT count(*) AS total FROM integration_result_history WHERE project_id = ?')
    .get(projectId) as { total: number };
  const attempts = rows.map((row): ArchivedIntegrationAttempt => {
    let value: ArchivedIntegrationAttempt;
    try { value = JSON.parse(row.snapshot_json) as ArchivedIntegrationAttempt; }
    catch { throw new Error('Saved integration history is unreadable.'); }
    if (!value || value.schemaVersion !== 1 || !value.item || value.item.projectId !== projectId || value.item.state !== 'integrated'
      || !Number.isSafeInteger(value.item.id) || typeof value.repositoryKey !== 'string'
      || typeof value.archivedAt !== 'string' || typeof value.titleAtArchive !== 'string'
      || !Array.isArray(value.tests)) throw new Error('Saved integration history is invalid.');
    return value;
  });
  return { attempts, omittedCount: count.total - attempts.length };
}
