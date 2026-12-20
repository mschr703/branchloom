import type Database from 'better-sqlite3';
import type { Session } from '../shared/types';
import { BASIS_PICKER_UNAVAILABLE, BASIS_RESUME_STALE, BASIS_RESUME_UNCERTAIN, type BasisResumeRestriction } from '../shared/worktree-basis';
import type { CardWorktree, StudioStore } from './store';

export function installBasisReceipts(db: Database.Database): void {
  db.exec(`CREATE TABLE IF NOT EXISTS worktree_basis_receipts (
    session_id TEXT PRIMARY KEY REFERENCES sessions(id) ON DELETE CASCADE,
    branch TEXT NOT NULL, worktree_created_at TEXT NOT NULL,
    previous_head TEXT NOT NULL, next_head TEXT NOT NULL,
    attempt_id TEXT NOT NULL, prepared_at TEXT NOT NULL, advanced_at TEXT
  )`);
}

/** Persist the intent before Git can touch the checkout. A crash or failed DB
 * commit after Git must never make an old session resumable on the new base. */
export function reserveBasisAdvance(db: Database.Database, record: CardWorktree, from: string, to: string, attempt: string) {
  if (db.inTransaction) throw new Error('Unabhängige Speicherung erforderlich.');
  db.prepare(`INSERT INTO worktree_basis_receipts
    (session_id, branch, worktree_created_at, previous_head, next_head, attempt_id, prepared_at)
    SELECT id, ?, ?, ?, ?, ?, ? FROM sessions
    WHERE project_id=? AND card_id=? AND worktree_path=? AND started_at>=?
    ON CONFLICT(session_id) DO NOTHING`)
    .run(record.branch, record.createdAt, from, to, attempt, new Date().toISOString(), record.projectId, record.cardId, record.path, record.createdAt);
}

export function settleBasisAdvance(db: Database.Database, attempt: string, started: boolean) {
  if (started) db.prepare('UPDATE worktree_basis_receipts SET advanced_at=? WHERE attempt_id=? AND advanced_at IS NULL')
    .run(new Date().toISOString(), attempt);
  else db.prepare('DELETE FROM worktree_basis_receipts WHERE attempt_id=? AND advanced_at IS NULL').run(attempt);
}

/** A prepared attempt is just as ineligible as a completed one. It can survive a crash after Git. */
export function basisSessionBlocker(store: StudioStore, sessionId: string): string | null {
  const receipt = store.db.prepare('SELECT advanced_at FROM worktree_basis_receipts WHERE session_id=?')
    .get(sessionId) as { advanced_at: string | null } | undefined;
  return receipt ? receipt.advanced_at ? BASIS_RESUME_STALE : BASIS_RESUME_UNCERTAIN : null;
}

/** Never carry a completed step across a basis change. A failed step may still be run afresh. */
export function basisWorkflowBlocker(store: StudioStore, workflowId: string): string | null {
  const sessionId = store.db.prepare(`SELECT p.session_id FROM workflow_progress p
    JOIN worktree_basis_receipts b ON b.session_id=p.session_id
    WHERE p.workflow_id=? AND p.state='complete' ORDER BY b.advanced_at IS NULL DESC LIMIT 1`).pluck().get(workflowId);
  return typeof sessionId === 'string' ? basisSessionBlocker(store, sessionId) : null;
}

/** Keep old reviews and tests invalid after a fresh run, even when Git later returns to the same commit pair. */
export function basisFingerprint(store: StudioStore, cardId: string): string[] {
  return store.db.prepare(`SELECT b.attempt_id FROM sessions s JOIN worktree_basis_receipts b ON s.id=b.session_id
    WHERE s.card_id=? ORDER BY b.rowid DESC LIMIT 1`).pluck().all(cardId) as string[];
}

/** QA follows the card worktree even if the latest conversation used the main project folder. */
export function basisReviewCutoff(store: StudioStore, cardId: string, lastExit?: string | null): string {
  if (!lastExit) return '9999';
  const at = store.db.prepare(`SELECT max(coalesce(b.advanced_at,b.prepared_at))
    FROM sessions s JOIN worktree_basis_receipts b ON s.id=b.session_id WHERE s.card_id=?`).pluck().get(cardId);
  return typeof at === 'string' && at > lastExit ? at : lastExit;
}

/** Only expose the restriction for visible sessions. The picker itself cannot filter earlier
 * conversations. An exact new thread is safe, but another row for an old ID must not revive it. */
export function basisResumeRestrictions(store: StudioStore, sessions: readonly Session[]): Record<string, BasisResumeRestriction> {
  const ids = sessions.filter(row => row.worktreePath && !row.codexEphemeral).map(row => row.id);
  if (!ids.length || !store.db.prepare('SELECT 1 FROM worktree_basis_receipts LIMIT 1').get()) return {};
  const rows = store.db.prepare(`SELECT s.id, CASE
      WHEN max(CASE WHEN old.id=s.id OR old.codex_thread_id=s.codex_thread_id COLLATE NOCASE
        THEN b.advanced_at IS NULL ELSE 0 END) THEN 'inspect'
      WHEN max(old.id=s.id OR old.codex_thread_id=s.codex_thread_id COLLATE NOCASE) THEN 'advanced'
      ELSE 'picker' END AS reason
    FROM json_each(?) scope JOIN sessions s ON s.id=scope.value
      JOIN sessions old ON old.card_id=s.card_id AND old.project_id=s.project_id AND old.worktree_path=s.worktree_path
      JOIN worktree_basis_receipts b ON b.session_id=old.id GROUP BY s.id`)
    .all(JSON.stringify(ids)) as { id: string; reason: BasisResumeRestriction }[];
  return Object.fromEntries(rows.map(row => [row.id, row.reason]));
}

export function assertBasisResume(store: StudioStore, previous: Session, picker = false) {
  if (!previous.worktreePath) return;
  const blocked = basisSessionBlocker(store, previous.id);
  if (blocked) throw Error(blocked);
  const reason = basisResumeRestrictions(store, [previous])[previous.id];
  if (reason === 'inspect') throw Error(BASIS_RESUME_UNCERTAIN);
  if (reason === 'advanced') throw Error(BASIS_RESUME_STALE);
  if (reason === 'picker' && picker) throw Error(BASIS_PICKER_UNAVAILABLE);
}
