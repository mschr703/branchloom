import type Database from 'better-sqlite3';
import { verifyRunSave } from './run-save-proof';
export { exactRunSave } from './run-save-proof';

/** Commits that Branchloom made of what a run left in the folder of its card. The receipt of the run itself stays as it was. */
export function installRunSaves(db: Database.Database): void {
  db.exec(`CREATE TABLE IF NOT EXISTS session_run_saves (
    head TEXT PRIMARY KEY, parent TEXT NOT NULL,
    session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
    follows_run INTEGER NOT NULL, saved_at TEXT NOT NULL, contents_json TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_run_saves_session ON session_run_saves(session_id);
  CREATE TABLE IF NOT EXISTS session_run_save_proofs (
    session_id TEXT PRIMARY KEY REFERENCES session_run_git_result(session_id) ON DELETE CASCADE,
    digest TEXT NOT NULL, verified_digest TEXT
  );`);
}

/** Only a commit right behind the recorded end of a run belongs to it. Somebody may have committed in between, and a merge holds the work of others. */
export function recordRunSave(db: Database.Database, { sessionId, parent, head, merge, contents, lineFeeds }: {
  sessionId: string; parent: string; head: string; merge: boolean;
  contents: Record<string, string>; lineFeeds?: ReadonlyMap<string, string>;
}): void {
  const saved = db.prepare(`INSERT OR IGNORE INTO session_run_saves (head, parent, session_id, follows_run, saved_at, contents_json) VALUES (@head, @parent, @sessionId,
    @merge = 0 AND (EXISTS (SELECT 1 FROM session_run_git_result WHERE session_id = @sessionId AND git_head = @parent)
      OR EXISTS (SELECT 1 FROM session_run_saves WHERE session_id = @sessionId AND head = @parent AND follows_run = 1)), @at, @contents)`)
    .run({ sessionId, parent, head, merge: merge ? 1 : 0, at: new Date().toISOString(), contents: JSON.stringify(contents) });
  if (saved.changes && !merge) {
    try { verifyRunSave(db, sessionId, parent, head, contents, lineFeeds); }
    catch { /* Unavailable proof never changes whether the card was saved. */ }
  }
}

/** What the saved files held in the folder. Git for Windows may write them with other line ends later, and they are still the same work. */
export function savedContents(db: Database.Database, head: string): Map<string, string> {
  const saved = db.prepare('SELECT contents_json FROM session_run_saves WHERE head = ?').pluck().get(head) as string | undefined;
  return new Map(Object.entries(saved ? JSON.parse(saved) as Record<string, string> : {}));
}

/** The commit that holds the work of a run, for a query that names the session `s`. Null as long as nobody saved it. */
export const RUN_SAVE = `(SELECT head FROM session_run_saves WHERE session_id = s.id AND follows_run = 1 ORDER BY rowid DESC LIMIT 1)`;

/** In the folder of a member run: the commit it stood on before Branchloom saved its open files. Git keeps this for one folder and drops it with the folder. */
export const BEFORE_FOLDER_SAVE = 'refs/worktree/branchloom-before-save';

/** The commit an agent or a person made last. Saving the same files as a commit does not make other work of them. */
export function beforeSaves(db: Database.Database, head: string, boundary?: string): string {
  const parent = db.prepare('SELECT parent FROM session_run_saves WHERE head = ?').pluck();
  const seen = new Set<string>();
  for (let next: string | undefined = head; next && !seen.has(next); next = parent.get(head) as string | undefined) {
    head = next;
    if (next === boundary) break;
    seen.add(next);
  }
  return head;
}
