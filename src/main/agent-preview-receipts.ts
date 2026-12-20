import type Database from 'better-sqlite3';
import type { BrowserReceipt, SavedBrowserReceipt } from '../shared/agent-preview';

const stamp = () => new Date().toISOString();

/** Construct once per application startup. Browser state, pending notes and bearer grants are memory-only. */
export class BrowserReceipts {
  private readonly db: Database.Database;

  constructor(db: Database.Database) {
    this.db = db;
    db.exec(`CREATE TABLE IF NOT EXISTS offline_browser_receipts (
      id TEXT PRIMARY KEY, session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
      card_id TEXT NOT NULL REFERENCES cards(id) ON DELETE CASCADE, preview_id TEXT NOT NULL,
      card_revision INTEGER NOT NULL, state_hash TEXT NOT NULL, note_hash TEXT NOT NULL,
      scroll_y INTEGER NOT NULL, opened TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
      fetched_at TEXT, state TEXT NOT NULL CHECK(state IN ('pending','fetched','acknowledged','cancelled','expired'))
    );
    CREATE INDEX IF NOT EXISTS offline_browser_session ON offline_browser_receipts(session_id,card_id);
    CREATE UNIQUE INDEX IF NOT EXISTS offline_browser_pending ON offline_browser_receipts(session_id)
      WHERE state IN ('pending','fetched');
    CREATE TRIGGER IF NOT EXISTS offline_browser_expiry AFTER UPDATE OF state ON sessions
      WHEN NEW.state <> 'running'
      BEGIN
        UPDATE offline_browser_receipts SET state='expired', updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now')
          WHERE session_id=NEW.id AND state IN ('pending','fetched');
      END;`);
    db.prepare("UPDATE offline_browser_receipts SET state='expired', updated_at=? WHERE state IN ('pending','fetched')").run(stamp());
  }

  save(receipt: BrowserReceipt): void {
    const { handoffId, sessionId, cardId, previewId, cardRevision, createdAt, stateHash, noteHash, scrollY, opened, state } = receipt;
    if (state === 'pending') {
      const result = this.db.prepare(`INSERT INTO offline_browser_receipts
        (id,session_id,card_id,preview_id,card_revision,state_hash,note_hash,scroll_y,opened,created_at,updated_at,state)
        SELECT ?,id,card_id,?,?,?,?,?,?,?,?,'pending' FROM sessions WHERE id=? AND card_id=? AND state='running'`)
        .run(handoffId, previewId, cardRevision, stateHash, noteHash, scrollY, JSON.stringify(opened), createdAt, createdAt, sessionId, cardId);
      if (result.changes !== 1) throw new Error('unavailable');
      return;
    }
    const now = stamp();
    const previous = state === 'acknowledged' ? ['fetched', 'fetched'] :
      state === 'fetched' ? ['pending','pending'] : ['pending','fetched'];
    const result = this.db.prepare(`UPDATE offline_browser_receipts SET state=?, updated_at=?,
      fetched_at=CASE WHEN ?='fetched' THEN ? ELSE fetched_at END
      WHERE id=? AND session_id=? AND card_id=? AND preview_id=? AND state_hash=? AND note_hash=? AND state IN (?,?)`)
      .run(state, now, state, now, handoffId, sessionId, cardId, previewId, stateHash, noteHash, ...previous);
    // Expiration can race with the session-end trigger. A failed delivery transition must not return any content.
    if (result.changes !== 1 && (state === 'fetched' || state === 'acknowledged')) throw new Error('unavailable');
  }

  latest(sessionId: string, cardId: string): SavedBrowserReceipt | null {
    const row = this.db.prepare(`SELECT id handoffId,session_id sessionId,card_id cardId,preview_id previewId,
      card_revision cardRevision,state_hash stateHash,note_hash noteHash,scroll_y scrollY,opened,
      created_at createdAt,updated_at updatedAt,fetched_at fetchedAt,state FROM offline_browser_receipts
      WHERE session_id=? AND card_id=? ORDER BY rowid DESC LIMIT 1`).get(sessionId, cardId) as
        (Omit<SavedBrowserReceipt, 'opened'> & { opened: string }) | undefined;
    if (!row) return null;
    const opened: unknown = JSON.parse(row.opened);
    if (!Array.isArray(opened) || opened.length > 30 || opened.some(v => !Number.isInteger(v) || v < 0 || v >= 30))
      throw new Error('unavailable');
    return { ...row, opened };
  }
}
