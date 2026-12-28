import type Database from 'better-sqlite3';
import { textHash } from './card-knowledge';

/** Record only the source IDs and any permanent loss of access. The old text stays out of these records.
 * A request to stop is not proof of termination. An offline device sees it only after reconnecting. */
export function installRunSourceAccess(db: Database.Database): void {
  db.exec('CREATE TABLE IF NOT EXISTS withdrawn_member_access (run_id TEXT PRIMARY KEY REFERENCES team_member_runs(id) ON DELETE CASCADE)');
  if (db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='run_reference_access'").get()) return;
  const stop = `UPDATE team_member_runs SET stop_requested_at=strftime('%Y-%m-%dT%H:%M:%fZ','now')
    WHERE id IN (SELECT run_id FROM run_reference_access WHERE member=1 AND withdrawn=1)
    AND state IN ('dispatching','running') AND stop_requested_at IS NULL;`;
  const sources = `UPDATE run_reference_access SET withdrawn=1 WHERE source_id=OLD.id; ${stop}`;
  db.exec(`CREATE TABLE run_reference_access (
      run_id TEXT NOT NULL, member INTEGER NOT NULL, source_id TEXT NOT NULL, withdrawn INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY(run_id,member,source_id));
    CREATE INDEX run_reference_source ON run_reference_access(source_id);
    CREATE TRIGGER run_reference_local_deleted AFTER DELETE ON sessions
      BEGIN DELETE FROM run_reference_access WHERE run_id=OLD.id AND member=0; END;
    CREATE TRIGGER run_reference_member_deleted AFTER DELETE ON team_member_runs
      BEGIN DELETE FROM run_reference_access WHERE run_id=OLD.id AND member=1; END;
    CREATE TRIGGER withdrawn_run_source AFTER DELETE ON card_knowledge BEGIN ${sources} END;
    CREATE TRIGGER changed_run_source AFTER UPDATE OF title,description,archived_at ON cards
      WHEN (OLD.title<>NEW.title OR OLD.description<>NEW.description OR OLD.archived_at IS NOT NEW.archived_at)
        AND EXISTS(SELECT 1 FROM card_knowledge WHERE id=OLD.id)
      BEGIN ${sources} END;
    CREATE TRIGGER lost_run_code_access AFTER INSERT ON team_member_code_access
      BEGIN
        INSERT OR IGNORE INTO withdrawn_member_access SELECT id FROM team_member_runs
          WHERE actor_id=NEW.member_id AND state IN ('reserved','dispatching','running');
        UPDATE team_member_runs SET state='cancelled',updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now')
          WHERE actor_id=NEW.member_id AND state='reserved';
        UPDATE team_member_runs SET stop_requested_at=strftime('%Y-%m-%dT%H:%M:%fZ','now')
          WHERE actor_id=NEW.member_id AND state IN ('dispatching','running') AND stop_requested_at IS NULL;
      END;
    CREATE TRIGGER claimed_run_source AFTER INSERT ON team_run_knowledge
      BEGIN INSERT OR IGNORE INTO run_reference_access(run_id,member,source_id) VALUES(NEW.run_id,1,NEW.card_id); END;
    INSERT OR IGNORE INTO run_reference_access
      SELECT m.session_id,0,m.source_id,k.id IS NULL OR c.id IS NULL OR c.archived_at IS NOT NULL OR k.created_at>s.started_at
      FROM session_run_memory m JOIN sessions s ON s.id=m.session_id LEFT JOIN card_knowledge k ON k.id=m.source_id
      LEFT JOIN cards c ON c.id=m.source_id AND c.project_id=s.project_id WHERE m.kind='reference';
    INSERT OR IGNORE INTO run_reference_access
      SELECT m.run_id,1,m.card_id,k.id IS NULL OR c.id IS NULL OR c.archived_at IS NOT NULL OR k.created_at<>m.released_at
      FROM team_run_knowledge m JOIN team_member_runs r ON r.id=m.run_id LEFT JOIN card_knowledge k ON k.id=m.card_id
      LEFT JOIN cards c ON c.id=m.card_id AND c.project_id=r.project_id;`);
  const used = db.prepare(`SELECT c.id,c.title,c.description,k.text_hash FROM cards c JOIN card_knowledge k ON k.id=c.id
    WHERE EXISTS(SELECT 1 FROM run_reference_access WHERE source_id=k.id)`).all() as
    { id: string; title: string; description: string; text_hash: string }[];
  for (const card of used) if (card.text_hash !== textHash(card))
    db.prepare('UPDATE run_reference_access SET withdrawn=1 WHERE source_id=?').run(card.id);
  // A continuation may have no memory receipt of its own.
  db.exec(`INSERT INTO run_reference_access
    SELECT later.id,0,r.source_id,max(r.withdrawn) FROM run_reference_access r JOIN sessions s ON s.id=r.run_id AND r.member=0
    JOIN sessions later ON later.card_id=s.card_id AND later.codex_thread_id=s.codex_thread_id AND later.rowid>s.rowid
    WHERE s.codex_thread_id IS NOT NULL GROUP BY later.id,r.source_id
    ON CONFLICT(run_id,member,source_id) DO UPDATE SET withdrawn=max(withdrawn,excluded.withdrawn);
    ${stop}`);
}

export function runSourceLost(db: Database.Database, id: string, member: boolean): boolean {
  return !!db.prepare('SELECT 1 FROM run_reference_access WHERE run_id=? AND member=? AND withdrawn=1').get(id, Number(member)) ||
    member && !!db.prepare('SELECT 1 FROM withdrawn_member_access WHERE run_id=?').get(id);
}

export function assertConversationSources(db: Database.Database, cardId: string, thread: string | null) {
  // A free picker cannot identify the selected thread in advance.
  if (db.prepare(`SELECT 1 FROM sessions s JOIN run_reference_access r ON r.run_id=s.id AND r.member=0
    WHERE s.card_id=? AND (? IS NULL OR (s.codex_thread_id=? AND r.withdrawn=1))`).get(cardId, thread, thread))
    throw Error('Die Quellen dieses Gesprächs sind nicht mehr bestätigt. Starte die Karte mit freigegebenen Quellen neu.');
}

/** Binding an inherited reference is not a new release. Keep it separate from the direct choices in the receipt. */
export function inheritReportSources(db: Database.Database, runId: string, member: boolean, reports: string[]) {
  for (const source of new Set(reports)) {
    if (runSourceLost(db, source, false) || runSourceLost(db, source, true))
      throw Error('Die Quellen der Übergabe haben sich geändert. Prüfe den Auftrag erneut.');
    db.prepare(`INSERT OR IGNORE INTO run_reference_access(run_id,member,source_id)
      SELECT ?,?,source_id FROM run_reference_access WHERE run_id=?`).run(runId, Number(member), source);
  }
}

/** Record before launch, independently of optional launch evidence. A continued thread retains its old context. */
export function bindRunSources(db: Database.Database, sessionId: string, cardId: string, thread: string | null, ids: string[], reports: string[] = []) {
  inheritReportSources(db, sessionId, false, reports);
  if (thread) {
    assertConversationSources(db, cardId, thread);
    db.prepare(`INSERT OR IGNORE INTO run_reference_access(run_id,member,source_id)
      SELECT ?,0,r.source_id FROM sessions s JOIN run_reference_access r ON r.run_id=s.id AND r.member=0
      WHERE s.card_id=? AND s.codex_thread_id=?`).run(sessionId, cardId, thread);
  }
  for (const id of ids) db.prepare('INSERT OR IGNORE INTO run_reference_access(run_id,member,source_id) VALUES (?,0,?)').run(sessionId, id);
}
