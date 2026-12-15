import type Database from 'better-sqlite3';
import { randomUUID } from 'node:crypto';
import type { CardDisclosureSummary, DisclosureNotice } from '../shared/card-disclosure-check';
import type { StudioStore } from './store';

/** Only the local preparation transition creates work. Enabling a project never scans its history. */
export function installDisclosureMonitor(db: Database.Database): void {
  db.exec(`CREATE TABLE IF NOT EXISTS disclosure_projects (
    project_id TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE
  );
  CREATE TABLE IF NOT EXISTS disclosure_reviews (
    id TEXT PRIMARY KEY DEFAULT (lower(hex(randomblob(16)))),
    project_id TEXT NOT NULL REFERENCES disclosure_projects(project_id) ON DELETE CASCADE,
    item_id INTEGER NOT NULL REFERENCES integration_items(id) ON DELETE CASCADE,
    card_id TEXT NOT NULL, content_revision INTEGER NOT NULL, card_updated_at TEXT NOT NULL,
    preview_token TEXT NOT NULL, card_fingerprint TEXT NOT NULL,
    source_head TEXT NOT NULL, target_head TEXT NOT NULL,
    state TEXT NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','clear','warning','incomplete','failed','stale')),
    scanned INTEGER, credentials INTEGER, paths INTEGER, metadata INTEGER, unreadable INTEGER,
    checked_at TEXT, dismissed INTEGER NOT NULL DEFAULT 0,
    UNIQUE(item_id, preview_token, card_fingerprint)
  );
  CREATE INDEX IF NOT EXISTS disclosure_pending ON disclosure_reviews(state, project_id);
  CREATE INDEX IF NOT EXISTS disclosure_card ON disclosure_reviews(card_id);
  CREATE TABLE IF NOT EXISTS disclosure_claims (
    review_id TEXT PRIMARY KEY REFERENCES disclosure_reviews(id) ON DELETE CASCADE,
    owner TEXT NOT NULL, expires_at INTEGER NOT NULL
  );
  CREATE TEMP TRIGGER IF NOT EXISTS disclosure_prepared
    AFTER UPDATE OF state, preview_token ON main.integration_items
    WHEN NEW.state = 'ready' AND NEW.source_kind = 'local-run' AND NEW.preview_token IS NOT NULL
      AND (OLD.state <> 'ready' OR OLD.preview_token IS NOT NEW.preview_token OR OLD.card_fingerprint <> NEW.card_fingerprint)
    BEGIN
      INSERT OR IGNORE INTO disclosure_reviews
        (project_id, item_id, card_id, content_revision, card_updated_at, preview_token, card_fingerprint, source_head, target_head)
      SELECT opt.project_id, NEW.id, c.id, c.content_revision, c.updated_at, NEW.preview_token,
        NEW.card_fingerprint, NEW.source_head, NEW.target_head
      FROM disclosure_projects opt JOIN cards c ON c.project_id = opt.project_id
      WHERE opt.project_id = NEW.project_id AND c.id = NEW.card_id AND c.archived_at IS NULL;
    END;
  CREATE TEMP VIEW IF NOT EXISTS disclosure_sources AS
    SELECT r.*, c.title, p.path AS target_path, i.target_branch, i.repository_key,
      coalesce(d.path, w.path) AS worktree_path, coalesce(d.branch, w.branch) AS worktree_branch
    FROM disclosure_reviews r
    JOIN integration_items i ON i.id = r.item_id AND i.card_id = r.card_id AND i.project_id = r.project_id
    JOIN projects p ON p.id = i.project_id
    JOIN cards c ON c.id = i.card_id AND c.project_id = i.project_id
    JOIN card_worktrees w ON w.card_id = c.id AND w.project_id = p.id
    LEFT JOIN divergent_integration_attempts d ON d.item_id = i.id AND d.card_id = i.card_id
    WHERE i.state = 'ready' AND i.source_kind = 'local-run' AND i.preview_token = r.preview_token
      AND i.source_head = r.source_head AND i.target_head = r.target_head AND i.card_fingerprint = r.card_fingerprint
      AND c.archived_at IS NULL AND c.content_revision = r.content_revision AND c.updated_at = r.card_updated_at
      AND NOT EXISTS (SELECT 1 FROM project_run_pauses WHERE project_id = i.project_id)
      AND (SELECT s.state = 'exited' AND s.exit_code = 0 AND s.worktree_path = w.path
        FROM sessions s WHERE s.card_id = i.card_id AND s.project_id = i.project_id
        ORDER BY s.started_at DESC, s.rowid DESC LIMIT 1)
      AND coalesce((SELECT q.status FROM card_qa_reports q WHERE q.card_id = i.card_id ORDER BY q.rowid DESC LIMIT 1), 'passed') = 'passed';
  CREATE TEMP VIEW IF NOT EXISTS disclosure_notices AS
    SELECT id, project_id, card_id, title, checked_at, 'Git-Stand ' || substr(source_head, 1, 8) AS location,
      CASE state WHEN 'warning' THEN 'Möglicherweise vertrauliche Inhalte gefunden. Prüfe die Commits vor dem Teilen.'
        WHEN 'incomplete' THEN 'Ein Teil der Commits ließ sich nicht vollständig prüfen.'
        ELSE 'Die lokale Prüfung ist fehlgeschlagen. Prüfe die Commits erneut.' END AS body
    FROM disclosure_sources WHERE state IN ('warning','incomplete','failed') AND dismissed = 0;`);
}

export function setDisclosureMonitorEnabled(store: StudioStore, input: { projectId: string; enabled: boolean }): boolean {
  if (!input || typeof input.projectId !== 'string' || typeof input.enabled !== 'boolean') throw new Error('Ungültige Einstellung.');
  store.project(input.projectId);
  store.db.prepare(input.enabled
    ? 'INSERT OR IGNORE INTO disclosure_projects(project_id) VALUES (?)'
    : 'DELETE FROM disclosure_projects WHERE project_id = ?').run(input.projectId);
  return input.enabled;
}

export function disclosureMonitorEnabled(store: StudioStore, projectId: string) {
  return !!store.db.prepare('SELECT 1 FROM disclosure_projects WHERE project_id = ?').get(projectId);
}

export function dismissDisclosureNotice(store: StudioStore, input: DisclosureNotice): void {
  if (!input || [input.projectId, input.cardId, input.reviewId].some(id => typeof id !== 'string' || !id))
    throw new Error('Ungültiger Datenschutzhinweis.');
  const saved = store.db.prepare(`UPDATE disclosure_reviews SET dismissed = 1
    WHERE id IN (SELECT id FROM disclosure_notices WHERE project_id = ? AND card_id = ? AND id = ?)`)
    .run(input.projectId, input.cardId, input.reviewId);
  if (!saved.changes) throw new Error('Dieser Datenschutzhinweis ist nicht mehr aktuell.');
}

export interface DisclosureReview {
  id: string; project_id: string; card_id: string; card_fingerprint: string;
  source_head: string; target_head: string; target_branch: string; target_path: string;
  worktree_path: string; worktree_branch: string; repository_key: string;
  state: 'pending' | 'stale' | 'failed' | CardDisclosureSummary['state'];
  scanned: number; credentials: number; paths: number; metadata: number; unreadable: number; checked_at: string;
}

/** Avoid a write lock on idle polls. A stale claim expires after the worker deadline and Git checks. */
export function claimPendingDisclosure(store: StudioStore) {
  const now = Date.now();
  const next = store.db.prepare(`SELECT * FROM disclosure_sources r WHERE state = 'pending'
    AND NOT EXISTS (SELECT 1 FROM disclosure_claims WHERE review_id = r.id AND expires_at > ?)
    ORDER BY item_id LIMIT 1`).get(now) as DisclosureReview | undefined;
  if (!next) return;
  const owner = randomUUID();
  const claimed = store.db.prepare(`INSERT INTO disclosure_claims(review_id, owner, expires_at)
    SELECT id, ?, ? FROM disclosure_sources WHERE id = ? AND state = 'pending'
    ON CONFLICT(review_id) DO UPDATE SET owner = excluded.owner, expires_at = excluded.expires_at
    WHERE disclosure_claims.expires_at <= ?`).run(owner, now + 60_000, next.id, now);
  if (claimed.changes) return { ...next, owner };
}

export function releaseDisclosure(store: StudioStore, claim: { id: string; owner: string }) {
  if (store.db.open) store.db.prepare('DELETE FROM disclosure_claims WHERE review_id = ? AND owner = ?').run(claim.id, claim.owner);
}

export function cardDisclosure(store: StudioStore, cardId: string): DisclosureReview | undefined {
  return store.db.prepare('SELECT * FROM disclosure_sources WHERE card_id = ?').get(cardId) as DisclosureReview | undefined;
}

/** Never persist a worker message, Git path or text. Only these four counts and the outcome can cross the boundary. */
export function finishDisclosure(store: StudioStore, claim: { id: string; owner: string }, result: CardDisclosureSummary | 'stale' | 'failed') {
  const count = (category: CardDisclosureSummary['findings'][number]['category']) =>
    typeof result === 'string' ? 0 : result.findings.find(item => item.category === category)?.count ?? 0;
  store.db.prepare(`UPDATE disclosure_reviews
    SET state = ?, scanned = ?, credentials = ?, paths = ?, metadata = ?, unreadable = ?, checked_at = ?
    WHERE id = ? AND state = 'pending' AND EXISTS (SELECT 1 FROM disclosure_claims WHERE review_id = disclosure_reviews.id AND owner = ?)`)
    .run(typeof result === 'string' ? result : result.state,
      typeof result === 'string' ? 0 : result.scannedBlobs, count('credential'), count('sensitive-path'), count('metadata'),
      count('unreadable'), new Date().toISOString(), claim.id, claim.owner);
}
