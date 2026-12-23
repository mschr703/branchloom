import { basisSessionBlocker } from './worktree-basis-receipts';
import { holdSessionUntilExit, releaseExitedSession } from './local-session-occupancy';
import type Database from 'better-sqlite3';
import type { Card } from '../shared/types';
import type { DirectSessionReviewGate, SessionFinalizationReceipt } from '../shared/session-recovery';
import type { StudioStore } from './store';
import { obviousTerminalColumnName } from '../shared/review-destination';

interface ReceiptRow {
  stop_requested_at: string | null;
  process_exited_at: string | null;
  process_exit_code: number | null;
  git_capture_state: SessionFinalizationReceipt['gitCapture'];
  git_capture_finished_at: string | null;
  review_marked_at: string | null;
  review_column_id: string | null;
}

export function installSessionFinalization(db: Database.Database): void {
  db.exec(`CREATE TABLE IF NOT EXISTS session_finalizations (
    session_id TEXT PRIMARY KEY REFERENCES sessions(id) ON DELETE CASCADE,
    stop_requested_at TEXT,
    process_exited_at TEXT,
    process_exit_code INTEGER,
    git_capture_state TEXT NOT NULL DEFAULT 'pending' CHECK (git_capture_state IN ('pending', 'captured', 'failed')),
    git_capture_finished_at TEXT,
    review_marked_at TEXT,
    review_column_id TEXT REFERENCES columns(id)
  );`);
}

export function sessionFinalization(store: StudioStore, sessionId: string): SessionFinalizationReceipt | null {
  const row = store.db.prepare('SELECT * FROM session_finalizations WHERE session_id = ?').get(sessionId) as ReceiptRow | undefined;
  return row ? {
    stopRequestedAt: row.stop_requested_at, processExitedAt: row.process_exited_at,
    processExitCode: row.process_exit_code, gitCapture: row.git_capture_state,
    gitCaptureFinishedAt: row.git_capture_finished_at, reviewMarkedAt: row.review_marked_at,
    reviewColumnId: row.review_column_id,
  } : null;
}

/** Persist intent before kill(); a stopped session is not an exited process. */
export function recordStopRequested(store: StudioStore, sessionId: string): void {
  const session = store.session(sessionId);
  const stamp = new Date().toISOString();
  store.db.transaction(() => {
    store.db.prepare('INSERT OR IGNORE INTO session_finalizations (session_id) VALUES (?)').run(sessionId);
    store.db.prepare('UPDATE session_finalizations SET stop_requested_at = COALESCE(stop_requested_at, ?) WHERE session_id = ?').run(stamp, sessionId);
  })();
  if (session.state === 'running') holdSessionUntilExit(store.db, sessionId);
}

/** Called only by the attached child process's onExit event. */
export function recordProcessExited(store: StudioStore, sessionId: string, exitCode: number | null): void {
  store.session(sessionId);
  const stamp = new Date().toISOString();
  store.db.transaction(() => {
    store.db.prepare('INSERT OR IGNORE INTO session_finalizations (session_id) VALUES (?)').run(sessionId);
    store.db.prepare(`UPDATE session_finalizations SET process_exited_at = ?, process_exit_code = ?
      WHERE session_id = ? AND process_exited_at IS NULL`).run(stamp, exitCode, sessionId);
  })();
  releaseExitedSession(store.db, sessionId);
}

export function recordGitCaptureSettled(store: StudioStore, sessionId: string, captured: boolean): void {
  const changed = store.db.prepare(`UPDATE session_finalizations
    SET git_capture_state = ?, git_capture_finished_at = ?
    WHERE session_id = ? AND process_exited_at IS NOT NULL AND git_capture_state = 'pending'`)
    .run(captured ? 'captured' : 'failed', new Date().toISOString(), sessionId);
  if (changed.changes !== 1) throw new Error('Git-Ergebnisaufnahme konnte keinem bestätigten Prozessende zugeordnet werden.');
}

/** An explicit human routing choice. This gate says nothing about task quality or completion. */
export function directSessionReviewGate(store: StudioStore, sessionId: string): DirectSessionReviewGate {
  const session = store.session(sessionId);
  const card = store.card(session.cardId);
  const blocked = (reason: string): DirectSessionReviewGate => ({ eligible: false, reason, sourceColumnId: card.columnId, cardUpdatedAt: card.updatedAt });
  if (card.archivedAt) return blocked('Archivierte Karte zuerst wiederherstellen.');
  const basis = basisSessionBlocker(store, sessionId);
  if (basis) return blocked(basis);
  const origin = store.db.prepare('SELECT origin FROM session_usage_origins WHERE session_id = ?').get(sessionId) as { origin: string } | undefined;
  const launch = store.db.prepare('SELECT mode FROM session_run_evidence WHERE session_id = ?').get(sessionId) as { mode: string } | undefined;
  if (origin?.origin !== 'direct' || !['interactive', 'resume', 'one-shot'].includes(launch?.mode ?? '')) return blocked('Nur direkte Kartenläufe können hier manuell zur Prüfung vorgemerkt werden.');
  if (store.latestSession(card.id)?.id !== sessionId || store.db.prepare("SELECT 1 FROM sessions WHERE card_id = ? AND state = 'running' LIMIT 1").get(card.id))
    return blocked('Ein anderer Kartenlauf ist inzwischen aktuell oder läuft noch.');
  const receipt = sessionFinalization(store, sessionId);
  if (!receipt?.processExitedAt) return blocked('Das tatsächliche Prozessende ist noch nicht bestätigt.');
  if (receipt.gitCapture === 'pending' || !receipt.gitCaptureFinishedAt) return blocked('Die Git-Ergebnisaufnahme läuft noch.');
  if (!['stopped', 'exited'].includes(session.state)) return blocked('Dieser Lauf ist nicht für die manuelle Review-Vormerkung freigegeben.');
  if (receipt.reviewMarkedAt) return blocked('Diese Sitzung wurde bereits zur Prüfung vorgemerkt.');
  return { eligible: true, reason: null, sourceColumnId: card.columnId, cardUpdatedAt: card.updatedAt };
}

export function markDirectSessionForReview(store: StudioStore, input: {
  projectId: string; cardId: string; sessionId: string; targetColumnId: string;
  expectedColumnId: string; expectedCardUpdatedAt: string;
}): Card {
  if (!input || Object.values(input).some((value) => typeof value !== 'string' || !value)) throw new Error('Ungültige Review-Vormerkung.');
  return store.db.transaction(() => {
    const session = store.sessionForProject(input.projectId, input.sessionId);
    if (session.cardId !== input.cardId) throw new Error('Lauf gehört nicht zu dieser Karte.');
    const gate = directSessionReviewGate(store, session.id);
    if (!gate.eligible) throw new Error(gate.reason ?? 'Review-Vormerkung nicht verfügbar.');
    if (gate.sourceColumnId !== input.expectedColumnId || gate.cardUpdatedAt !== input.expectedCardUpdatedAt)
      throw new Error('Die Karte wurde seit dem Öffnen geändert. Bitte neu prüfen.');
    const target = store.column(input.targetColumnId);
    if (target.projectId !== input.projectId || target.id === gate.sourceColumnId) throw new Error('Andere Zielspalte dieses Projekts wählen.');
    if (target.autoStart) throw new Error('Automatisch startende Zielspalte ist für die manuelle Review-Vormerkung nicht geeignet.');
    if (obviousTerminalColumnName(target.name) || !store.db.prepare('SELECT 1 FROM columns WHERE project_id = ? AND position > ? LIMIT 1')
      .get(input.projectId, target.position)) throw new Error('Abschluss-Spalte ist für die Review-Vormerkung nicht geeignet.');
    // The person confirmed exactly this run and this state of the card.
    const moved = store.moveCard({ id: input.cardId, columnId: target.id, approval: { cardUpdatedAt: input.expectedCardUpdatedAt, sessionId: session.id } });
    const changed = store.db.prepare('UPDATE session_finalizations SET review_marked_at = ?, review_column_id = ? WHERE session_id = ? AND review_marked_at IS NULL')
      .run(new Date().toISOString(), target.id, session.id);
    if (changed.changes !== 1) throw new Error('Review-Vormerkung wurde bereits ausgeführt.');
    return moved;
  })();
}
