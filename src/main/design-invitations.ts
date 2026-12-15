import type Database from 'better-sqlite3';
import type { StudioStore } from './store';
import { MAX_SCREENSHOTS, MAX_SCREENSHOT_BYTES } from './card-qa';
import { visualAttemptLimit, visualAttemptWindow, visualSourceKey } from './visual-check-storage';

/** Project-local reminder preference only. No reviewer, model or transfer permissions are stored. */
export function installDesignInvitations(db: Database.Database): void {
  // An inbox refresh must not copy and hash up to 100 MB on Electron's main thread.
  // Keep only digests, scoped to this connection. The temporary triggers below
  // invalidate local replacements. SQLite's data_version covers other connections.
  const hashes = new Map<string, string>();
  let version = -1;
  db.function('cached_visual_key', (id: string, currentVersion: number) => {
    if (version !== currentVersion) { hashes.clear(); version = currentVersion; }
    return hashes.get(id) ?? null;
  });
  db.function('visual_source_key', (id: string, projectId: string, cardId: string, revision: number,
    width: number, height: number, png: Buffer) => {
    const key = visualSourceKey(projectId, cardId, revision, width, height, png);
    if (hashes.size >= MAX_SCREENSHOTS * 2) hashes.clear();
    hashes.set(id, key);
    return key;
  });
  db.function('forget_visual_key', (id: string) => { hashes.delete(id); return null; });
  // The partial index prevents SQLite from building a transient covering index
  // containing full image bytes on every search, even on a digest cache hit.
  db.exec(`CREATE TABLE IF NOT EXISTS design_invitation_settings (
    project_id TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
    previous_reports_json TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS design_invitation_dismissals (
    source_key TEXT PRIMARY KEY,
    report_id TEXT NOT NULL REFERENCES card_qa_reports(id) ON DELETE CASCADE
  );
  CREATE INDEX IF NOT EXISTS design_capture_project ON card_qa_reports(project_id) WHERE screenshot_png IS NOT NULL;
  CREATE TEMP TRIGGER IF NOT EXISTS design_capture_insert AFTER INSERT ON main.card_qa_reports
    BEGIN SELECT forget_visual_key(NEW.id); END;
  CREATE TEMP TRIGGER IF NOT EXISTS design_capture_update
    AFTER UPDATE OF id, project_id, card_id, content_revision, viewport_width, viewport_height, screenshot_png
    ON main.card_qa_reports BEGIN SELECT forget_visual_key(NEW.id); END;
  CREATE TEMP TRIGGER IF NOT EXISTS design_capture_delete AFTER DELETE ON main.card_qa_reports
    BEGIN SELECT forget_visual_key(OLD.id); END;`);
}

export function designInvitationsEnabled(store: StudioStore, projectId: string): boolean {
  store.project(projectId);
  return Boolean(store.db.prepare('SELECT 1 FROM design_invitation_settings WHERE project_id = ?').get(projectId));
}

export function setDesignInvitationsEnabled(store: StudioStore, input: { projectId: string; enabled: boolean }): boolean {
  if (!input || typeof input.projectId !== 'string' || typeof input.enabled !== 'boolean') throw new Error('Ungültige Einstellung.');
  return store.db.transaction(() => {
    store.project(input.projectId);
    if (input.enabled) {
      // Checkpoint the retained IDs instead of wall time or rowid. QA can finish in the
      // same millisecond, and SQLite can reuse a rowid after the last card is removed.
      store.db.prepare(`INSERT OR IGNORE INTO design_invitation_settings (project_id, previous_reports_json)
        SELECT ?, json_group_array(id) FROM (SELECT id FROM card_qa_reports
          WHERE project_id = ? AND screenshot_png IS NOT NULL ORDER BY rowid DESC LIMIT ${MAX_SCREENSHOTS})`)
        .run(input.projectId, input.projectId);
    } else {
      store.db.prepare('DELETE FROM design_invitation_settings WHERE project_id = ?').run(input.projectId);
    }
    return input.enabled;
  }).immediate();
}

/** Both inboxes read the same bounded local projection. No URL, diagnostics or pixels leave this query. */
export function designInvitationSources(scope: 'project' | 'all'): string {
  return `WITH captures AS MATERIALIZED (
    SELECT q.rowid AS position, q.id, q.project_id, q.card_id, q.ended_at, c.title,
      q.viewport_width || ' × ' || q.viewport_height || ' px' AS dimensions,
      COALESCE(cached_visual_key(q.id, (SELECT data_version FROM pragma_data_version)),
        visual_source_key(q.id, q.project_id, q.card_id, q.content_revision, q.viewport_width, q.viewport_height, q.screenshot_png)) AS source_key
    FROM design_invitation_settings opt CROSS JOIN card_qa_reports q ON q.project_id = opt.project_id
    JOIN cards c ON c.id = q.card_id AND c.project_id = q.project_id
    WHERE c.archived_at IS NULL AND q.content_revision = c.content_revision
      ${scope === 'project' ? 'AND opt.project_id = ?' : ''}
      AND q.screenshot_png IS NOT NULL AND typeof(q.screenshot_png) = 'blob' AND length(q.screenshot_png) BETWEEN 1 AND ${MAX_SCREENSHOT_BYTES}
      AND q.viewport_width BETWEEN 1 AND 8192 AND q.viewport_height BETWEEN 1 AND 8192
      AND q.id NOT IN (SELECT value FROM json_each(opt.previous_reports_json))
      AND NOT EXISTS (SELECT 1 FROM project_run_pauses WHERE project_id = q.project_id)
      AND (SELECT count(*) FROM visual_check_attempts WHERE project_id = q.project_id
        AND started_at > unixepoch('subsec') * 1000 - ${visualAttemptWindow}) < ${visualAttemptLimit}
      AND NOT EXISTS (SELECT 1 FROM card_qa_reports newer WHERE newer.card_id = q.card_id AND newer.rowid > q.rowid
        AND newer.requested_url = q.requested_url AND newer.viewport_width = q.viewport_width
        AND newer.viewport_height = q.viewport_height)
    ORDER BY q.rowid DESC LIMIT ${MAX_SCREENSHOTS}
  )
  SELECT * FROM captures q
  WHERE NOT EXISTS (SELECT 1 FROM captures same WHERE same.source_key = q.source_key AND same.position > q.position)
    AND NOT EXISTS (SELECT 1 FROM design_invitation_dismissals WHERE source_key = q.source_key)
    AND NOT EXISTS (SELECT 1 FROM visual_check_results WHERE source_key = q.source_key)
    AND NOT EXISTS (SELECT 1 FROM visual_check_reservations
      WHERE source_key = q.source_key AND expires_at > unixepoch('subsec') * 1000)`;
}

export function dismissDesignInvitation(store: StudioStore, input: { projectId: string; cardId: string; reportId: string }): void {
  if (!input || [input.projectId, input.cardId, input.reportId].some(id => typeof id !== 'string' || !id))
    throw new Error('Ungültiger Designhinweis.');
  const saved = store.db.prepare(`INSERT OR IGNORE INTO design_invitation_dismissals (source_key, report_id)
    SELECT source_key, id FROM (${designInvitationSources('project')}) WHERE card_id = ? AND id = ?`)
    .run(input.projectId, input.cardId, input.reportId);
  if (!saved.changes) throw new Error('Der Designhinweis ist nicht mehr aktuell. Bitte aktualisieren.');
}
