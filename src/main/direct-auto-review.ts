import { managerDecisionStale } from './manager-run-decisions';
import { basisSessionBlocker } from './worktree-basis-receipts';
import type Database from 'better-sqlite3';
import type { Card } from '../shared/types';
import type { DirectAutoReviewOutcome, DirectReviewRoute } from '../shared/direct-auto-review';
import type { StudioStore } from './store';
import { sessionFinalization } from './session-finalization';
import { movesOnTo, phaseRules } from './phase-rules';
import { safeReviewDestination } from './review-destination';

interface RouteRow { project_id: string; enabled: number; target_column_id: string | null; revision: number; updated_at: string }
interface CandidateRow { session_id: string; project_id: string; source_column_id: string | null; target_column_id: string | null;
  route_revision: number; card_updated_at: string; content_revision: number; state: DirectAutoReviewOutcome['state'];
  reason: DirectAutoReviewOutcome['reason']; resolved_at: string | null }

export function installDirectAutoReview(db: Database.Database): void {
  db.exec(`CREATE TABLE IF NOT EXISTS project_direct_review_routes (
    project_id TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
    enabled INTEGER NOT NULL CHECK (enabled IN (0, 1)),
    target_column_id TEXT REFERENCES columns(id) ON DELETE SET NULL,
    revision INTEGER NOT NULL CHECK (revision > 0),
    updated_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS session_auto_review_candidates (
    session_id TEXT PRIMARY KEY REFERENCES sessions(id) ON DELETE CASCADE,
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    source_column_id TEXT REFERENCES columns(id) ON DELETE SET NULL,
    target_column_id TEXT REFERENCES columns(id) ON DELETE SET NULL,
    route_revision INTEGER NOT NULL,
    card_updated_at TEXT NOT NULL,
    content_revision INTEGER NOT NULL,
    state TEXT NOT NULL DEFAULT 'pending' CHECK (state IN ('pending', 'moved', 'skipped')),
    reason TEXT CHECK (reason IS NULL OR reason IN ('process','git','no-change','turn','revision','route','session','move')),
    resolved_at TEXT
  );`);
}

export function directReviewRoute(store: StudioStore, projectId: string): DirectReviewRoute {
  store.project(projectId);
  const row = store.db.prepare('SELECT * FROM project_direct_review_routes WHERE project_id = ?').get(projectId) as RouteRow | undefined;
  return row ? { projectId, enabled: row.enabled === 1, targetColumnId: row.target_column_id,
    revision: row.revision, updatedAt: row.updated_at }
    : { projectId, enabled: false, targetColumnId: null, revision: 0, updatedAt: null };
}

/** This is an opt-in routing destination, not a workflow permission or a quality verdict. */
export function setDirectReviewRoute(store: StudioStore, input: {
  projectId: string; enabled: boolean; targetColumnId: string | null; expectedRevision: number;
}): DirectReviewRoute {
  if (!input || typeof input.projectId !== 'string' || typeof input.enabled !== 'boolean'
    || input.targetColumnId !== null && typeof input.targetColumnId !== 'string'
    || !Number.isInteger(input.expectedRevision) || input.expectedRevision < 0) throw new Error('Ungültige Review-Route.');
  return store.db.transaction(() => {
    const current = directReviewRoute(store, input.projectId);
    if (current.revision !== input.expectedRevision) throw new Error('Review-Route wurde inzwischen geändert. Lade die Einstellungen neu.');
    const targetColumnId = input.enabled ? input.targetColumnId : null;
    if (input.enabled && !targetColumnId) throw new Error('Zielspalte für Review auswählen.');
    if (targetColumnId) {
      const target = store.column(targetColumnId);
      if (target.projectId !== input.projectId) throw new Error('Review-Zielspalte gehört nicht zu diesem Projekt.');
      if (target.autoStart) throw new Error('Review-Ziel darf keinen Agenten automatisch starten.');
      if (!safeReviewDestination(store, input.projectId, targetColumnId))
        throw new Error('Die letzte oder eine klar benannte Abschluss-Spalte kann nicht als automatisches Review-Ziel dienen.');
    }
    const stamp = new Date().toISOString();
    store.db.prepare(`INSERT INTO project_direct_review_routes (project_id, enabled, target_column_id, revision, updated_at)
      VALUES (?, ?, ?, ?, ?) ON CONFLICT(project_id) DO UPDATE SET
      enabled = excluded.enabled, target_column_id = excluded.target_column_id,
      revision = excluded.revision, updated_at = excluded.updated_at`)
      .run(input.projectId, Number(input.enabled), targetColumnId, current.revision + 1, stamp);
    return directReviewRoute(store, input.projectId);
  }).immediate();
}

/** The rule of the column goes before the review column of the project. A column's own rule carries revision 0. */
export function destinationAfterTurn(store: StudioStore, projectId: string, columnId: string): { targetId: string; revision: number } | null {
  const { next } = phaseRules(store, columnId), route = directReviewRoute(store, projectId), to = movesOnTo(store, columnId);
  const found = to ? { targetId: to.columnId, revision: 0 }
    : next === 'project' && route.enabled && route.targetColumnId ? { targetId: route.targetColumnId, revision: route.revision } : null;
  return found && found.targetId !== columnId && safeReviewDestination(store, projectId, found.targetId)
    && (next === 'project' || store.column(found.targetId).position > store.column(columnId).position) ? found : null;
}

/** Capture the user's route and the exact card revision before the CLI starts. */
export function reserveDirectAutoReview(store: StudioStore, sessionId: string): void {
  const session = store.session(sessionId);
  const card = store.card(session.cardId);
  const destination = destinationAfterTurn(store, session.projectId, card.columnId);
  if (!destination || store.projectQueue(session.projectId).state === 'running') return;
  const revision = store.db.prepare('SELECT content_revision FROM session_card_revisions WHERE session_id = ? AND card_id = ?')
    .get(sessionId, card.id) as { content_revision: number } | undefined;
  if (!revision) return;
  store.db.prepare(`INSERT OR IGNORE INTO session_auto_review_candidates
    (session_id, project_id, source_column_id, target_column_id, route_revision, card_updated_at, content_revision)
    VALUES (?, ?, ?, ?, ?, ?, ?)`)
    .run(sessionId, session.projectId, card.columnId, destination.targetId, destination.revision, card.updatedAt, revision.content_revision);
}

export function directAutoReviewOutcome(store: StudioStore, sessionId: string): DirectAutoReviewOutcome | null {
  store.session(sessionId);
  const row = store.db.prepare('SELECT session_id, state, reason, resolved_at FROM session_auto_review_candidates WHERE session_id = ?')
    .get(sessionId) as Pick<CandidateRow, 'session_id' | 'state' | 'reason' | 'resolved_at'> | undefined;
  return row ? { sessionId: row.session_id, state: row.state, reason: row.reason, resolvedAt: row.resolved_at } : null;
}

/** Runs only after onExit and the bounded Git capture; every failed check leaves the card where it is. */
export function settleDirectAutoReview(store: StudioStore, sessionId: string): Card | null {
  const skip = (reason: NonNullable<DirectAutoReviewOutcome['reason']>): null => {
    store.db.prepare("UPDATE session_auto_review_candidates SET state = 'skipped', reason = ?, resolved_at = ? WHERE session_id = ? AND state = 'pending'")
      .run(reason, new Date().toISOString(), sessionId);
    return null;
  };
  try {
    return store.db.transaction(() => {
      const row = store.db.prepare('SELECT * FROM session_auto_review_candidates WHERE session_id = ?')
        .get(sessionId) as CandidateRow | undefined;
      if (!row || row.state !== 'pending') return null;
      const session = store.sessionForProject(row.project_id, row.session_id);
      if (basisSessionBlocker(store, sessionId)) return skip('git');
      const receipt = sessionFinalization(store, sessionId);
      if (session.state !== 'exited' || session.exitCode !== 0 || !receipt?.processExitedAt || receipt.processExitCode !== 0 || receipt.stopRequestedAt)
        return skip('process');
      const result = store.db.prepare('SELECT git_head, file_count FROM session_run_git_result WHERE session_id = ?')
        .get(sessionId) as { git_head: string; file_count: number } | undefined;
      if (receipt.gitCapture !== 'captured' || !receipt.gitCaptureFinishedAt || !result) return skip('git');
      const launch = store.db.prepare('SELECT agent_kind, mode, git_head, git_dirty FROM session_run_evidence WHERE session_id = ?')
        .get(sessionId) as { agent_kind: string; mode: string; git_head: string | null; git_dirty: number | null } | undefined;
      const origin = store.db.prepare('SELECT origin FROM session_usage_origins WHERE session_id = ?').get(sessionId) as { origin: string } | undefined;
      if (launch?.agent_kind !== 'codex' || launch.mode !== 'one-shot' || origin?.origin !== 'direct') return skip('session');
      // A Git snapshot alone can describe a refusal or a text-only answer. A changed HEAD
      // proves a new commit; otherwise files count only when the checkout was clean at launch.
      if (launch.git_dirty === null) return skip('git');
      if (!launch.git_head || result.git_head === launch.git_head && !(launch.git_dirty === 0 && result.file_count > 0))
        return skip('no-change');
      const turn = store.db.prepare(`SELECT id, kind FROM codex_observed_events WHERE session_id = ?
        AND kind IN ('turn-started','turn-completed','error') ORDER BY id DESC LIMIT 1`).get(sessionId) as { id: number; kind: string } | undefined;
      if (turn?.kind !== 'turn-completed'
        || !store.db.prepare("SELECT 1 FROM codex_observed_events WHERE session_id = ? AND kind = 'turn-started' AND id < ? LIMIT 1").get(sessionId, turn.id)
        || store.db.prepare("SELECT 1 FROM codex_observed_events WHERE session_id = ? AND kind = 'error' LIMIT 1").get(sessionId)) return skip('turn');
      if (!row.source_column_id || managerDecisionStale(store, sessionId)) return skip('revision');
      const destination = destinationAfterTurn(store, session.projectId, row.source_column_id);
      if (!row.target_column_id || !destination || destination.targetId !== row.target_column_id || destination.revision !== row.route_revision
        || store.projectQueue(session.projectId).state === 'running') return skip('route');
      const target = store.column(row.target_column_id);
      const card = store.card(session.cardId);
      const revision = store.db.prepare('SELECT content_revision FROM cards WHERE id = ?').get(card.id) as { content_revision: number };
      if (card.archivedAt || card.columnId !== row.source_column_id || card.updatedAt !== row.card_updated_at
        || revision.content_revision !== row.content_revision || store.latestSession(card.id)?.id !== sessionId
        || store.db.prepare("SELECT 1 FROM sessions WHERE card_id = ? AND state = 'running' LIMIT 1").get(card.id)) return skip('revision');
      if (target.id === card.columnId) return skip('route');
      const moved = store.moveCard({ id: card.id, columnId: target.id });
      const stamp = new Date().toISOString();
      const decided = store.db.prepare("UPDATE session_auto_review_candidates SET state = 'moved', reason = NULL, resolved_at = ? WHERE session_id = ? AND state = 'pending'")
        .run(stamp, sessionId);
      const marked = store.db.prepare('UPDATE session_finalizations SET review_marked_at = ?, review_column_id = ? WHERE session_id = ? AND review_marked_at IS NULL')
        .run(stamp, target.id, sessionId);
      if (decided.changes !== 1 || marked.changes !== 1) throw new Error('Review-Vormerkung konnte nicht sicher gespeichert werden.');
      return moved;
    }).immediate();
  } catch {
    try { return skip('move'); } catch { return null; }
  }
}

/** Startup never replays a CLI; it only resolves durable receipts left between capture and routing. */
export function reconcilePendingDirectAutoReviews(store: StudioStore): void {
  const rows = store.db.prepare("SELECT session_id FROM session_auto_review_candidates WHERE state = 'pending' ORDER BY session_id")
    .all() as Array<{ session_id: string }>;
  for (const row of rows) settleDirectAutoReview(store, row.session_id);
}
