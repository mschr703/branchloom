import type Database from 'better-sqlite3';
import { randomUUID } from 'node:crypto';
import { adoptedColumn } from '../shared/adopted-column';
import { queueWorkflowIds, waitsForALook } from '../shared/queue-cards';
import { finishedColumnName } from '../shared/review-destination';
import type { Card, Column, Workflow } from '../shared/types';
import { pendingReview } from './board-reviews';
import { isCardReference } from './card-reference-lock';
import { finishedByHand, saveRelease } from './card-releases';
import { fitsCard } from './card-work-revision';
import { cardFingerprint } from './integration-fingerprint';
import { cardSessionOccupied } from './local-session-occupancy';
import { cardRunDependencies, runDependencyRows } from './parallel-runs';
import { hasSplits } from './run-dependency-query';
import { latestCardRun, PhaseApprovalRefused } from './phase-rules';
import type { StudioStore } from './store';
import { manualResults, renewManualResults } from './workflow-manual-review';

/** What Branchloom did with a card because its result came into the project. */
export function installAdoptedCards(db: Database.Database): void {
  db.exec(`CREATE TABLE IF NOT EXISTS card_adoptions (
      item_id INTEGER PRIMARY KEY REFERENCES integration_items(id) ON DELETE CASCADE,
      card_id TEXT NOT NULL REFERENCES cards(id) ON DELETE CASCADE,
      column_id TEXT NOT NULL, completed_at TEXT, finished_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS workflow_adoptions (
      workflow_id TEXT PRIMARY KEY REFERENCES workflows(id) ON DELETE CASCADE,
      card_id TEXT NOT NULL REFERENCES cards(id) ON DELETE CASCADE,
      content_revision INTEGER NOT NULL, session_id TEXT, adopted_at TEXT NOT NULL);`);
  const add = (table: string, ...names: string[]) => {
    const known = (db.pragma(`table_info(${table})`) as { name: string }[]).map(column => column.name);
    for (const name of names) if (!known.includes(name)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${name} INTEGER`);
  };
  // The version of the card its result answers. Unknown for results that an earlier version of the app adopted.
  add('card_adoptions', 'content_revision');
  // Where both columns of a move stood at that moment. Somebody may put them in another order later or delete one of them.
  add('card_column_events', 'from_position', 'to_position');
  db.exec(`CREATE TRIGGER IF NOT EXISTS card_column_event_places AFTER INSERT ON card_column_events
    BEGIN UPDATE card_column_events SET from_position = (SELECT position FROM columns WHERE id = NEW.from_column_id),
      to_position = (SELECT position FROM columns WHERE id = NEW.to_column_id) WHERE id = NEW.id; END`);
}

export interface Adoption {
  itemId: number; cardId: string;
  /** A person approved exactly this result. That also is the approval a column asks for. */
  byPerson: boolean;
  /** Whoever did something with the card after this moment has decided about it. */
  since: string;
  /**
   * From before Branchloom finished cards by itself. Says whether the result still is in the project.
   * Cards that wait for it stay with the person, so an update of the app sets nothing in motion.
   */
  earlier?: () => boolean;
}

const latestSession = (db: Database.Database, cardId: string) =>
  (db.prepare('SELECT id FROM sessions WHERE card_id = ? ORDER BY started_at DESC, rowid DESC LIMIT 1').pluck().get(cardId) as string | undefined) ?? null;

/** The card is somebody else's right now, or its next step is not decided by its result alone. */
function leavesAlone({ db }: StudioStore, card: Card, since: string): boolean {
  return !!card.archivedAt || isCardReference(db, card.id) || cardSessionOccupied(db, card.id)
    || !!db.prepare(`SELECT 1 FROM team_workflow_bindings WHERE card_id = @id
      UNION ALL SELECT 1 FROM team_member_runs WHERE card_id = @id AND (state IN ('reserved', 'dispatching', 'running') OR created_at > @since)
      UNION ALL SELECT 1 FROM team_agent_launches WHERE card_id = @id AND state IN ('pending', 'dispatching')
      UNION ALL SELECT 1 FROM sessions WHERE card_id = @id AND started_at > @since
      UNION ALL SELECT 1 FROM card_column_events WHERE card_id = @id AND recorded_at > @since LIMIT 1`).get({ id: card.id, since });
}

/** A required review that is still open or a missing approval keeps the card where it is. That is no error. */
export const mayNotMove = (error: unknown) => error instanceof PhaseApprovalRefused || (error as Error).message === pendingReview;

/**
 * The result of a card is in the project, so the card is finished: it goes to the column for finished work, its open route ends and
 * cards that waited for it are free. Call it in a transaction, so it is all of it or nothing. It never starts an agent. Says whether anything changed.
 */
export function finishAdoptedCard(store: StudioStore, { itemId, cardId, byPerson, since, earlier }: Adoption): boolean {
  const { db } = store, card = store.card(cardId);
  if (leavesAlone(store, card, since) || earlier && !earlier()) return false;
  const columns = (db.prepare('SELECT id FROM columns WHERE project_id = ?').pluck().all(card.projectId) as string[]).map(id => store.column(id));
  const target = adoptedColumn(columns, card.columnId)!;
  const confirmed = new Set(manualResults(store, cardId));

  for (const flow of openRoutes(store, card)) {
    endRoute(store, flow, card);
    if (byPerson) confirmed.add(flow.id);
  }
  if (target.id !== card.columnId)
    store.moveCard({ id: cardId, columnId: target.id, ...(byPerson && { approval: { cardUpdatedAt: card.updatedAt, sessionId: latestCardRun(store, cardId)?.id ?? null } }) });
  // The rest of the app knows finished work by the name of its column. Everywhere else the card has to say so itself.
  const completedAt = finishedColumnName(target.name) || card.completedAt ? null : store.setCardCompleted({ id: cardId, completed: true }).completedAt!;
  db.prepare(`INSERT OR REPLACE INTO card_adoptions (item_id, card_id, column_id, completed_at, finished_at, content_revision)
    VALUES (@itemId, @cardId, @columnId, @completedAt, @finishedAt, (SELECT CASE WHEN @earlier THEN NULL
      -- Without a person who looked at the card, the result only answers what its last run was asked.
      WHEN i.review_mode = 'queue-unattended' THEN (SELECT content_revision FROM session_card_revisions WHERE session_id = @sessionId)
      ELSE c.content_revision END FROM integration_items i JOIN cards c ON c.id = i.card_id WHERE i.id = @itemId))`)
    .run({ itemId, cardId, columnId: target.id, completedAt, finishedAt: new Date().toISOString(), earlier: Number(!!earlier), sessionId: latestSession(db, cardId) });
  renewManualResults(store, confirmed);
  if (!earlier) releaseWaitingCards(store, card);
  return true;
}

/** Routes that could still move or start this card. One that was only planned counts if the adopted run was started without it. */
function openRoutes(store: StudioStore, card: Card): Workflow[] {
  const active = queueWorkflowIds(store.projectQueue(card.projectId));
  const started = store.db.prepare('SELECT max(started_at) FROM sessions WHERE card_id = ?').pluck().get(card.id) as string | null;
  const ids = store.db.prepare(`SELECT w.id FROM workflows w WHERE w.project_id = ? AND w.state IN ('running', 'paused', 'draft')
    AND EXISTS (SELECT 1 FROM json_each(w.card_ids_json) WHERE value = ?) ORDER BY w.created_at, w.rowid`).pluck().all(card.projectId, card.id) as string[];
  return ids.map(id => store.workflow(id)).filter(flow => flow.state !== 'draft' || !!flow.queueHold || active.includes(flow.id)
    || !!flow.plan && !!started && flow.createdAt <= started);
}

function endRoute(store: StudioStore, flow: Workflow, card: Card): void {
  const { db } = store, now = new Date().toISOString();
  if (flow.cardIds.length > 1) {
    // The other cards of the route go on without this one.
    db.prepare('UPDATE workflows SET card_ids_json = ?, updated_at = ? WHERE id = ?').run(JSON.stringify(flow.cardIds.filter(id => id !== card.id)), now, flow.id);
    return;
  }
  if (waitsForALook(flow) && !flow.queueSkip) {
    // Its last step only waited for somebody to accept the work.
    store.setWorkflowState(flow.id, 'running');
    store.confirmManualWait(flow.id, flow.currentStep);
    store.advanceWorkflow(flow.id);
  } else {
    // The steps keep what was recorded about them. That the result is in the project does not prove them.
    db.prepare("UPDATE workflow_step_haltpoints SET state = 'cancelled', closed_at = ? WHERE workflow_id = ? AND state IN ('requested', 'reached')").run(now, flow.id);
    db.prepare("UPDATE workflows SET state = 'done', current_step = ?, updated_at = ? WHERE id = ?").run(flow.steps.length, now, flow.id);
    db.prepare(`INSERT OR REPLACE INTO workflow_adoptions (workflow_id, card_id, content_revision, session_id, adopted_at)
      VALUES (?, ?, (SELECT content_revision FROM cards WHERE id = ?), ?, ?)`).run(flow.id, card.id, card.id, latestSession(db, card.id), now);
  }
  store.clearWorkflowStartError(flow.id);
  store.leaveQueue(card.projectId, flow.id);
}

/** A person accepted this work, or its own tests and the rules of the project did. That is the answer the next cards waited for. */
function releaseWaitingCards(store: StudioStore, card: Card): void {
  const { db } = store;
  const candidates = db.prepare(`SELECT id FROM cards WHERE project_id = @projectId AND archived_at IS NULL AND (@split OR id IN (
    SELECT child_card_id FROM card_splits WHERE depends_on_card_id = @id
    UNION SELECT child_card_id FROM card_run_dependencies WHERE prerequisite_card_id = @id
    UNION SELECT child_card_id FROM whiteboard_edge_dependencies WHERE prerequisite_card_id = @id))`).pluck()
    .all({ projectId: card.projectId, id: card.id, split: Number(hasSplits(db, card.projectId)) }) as string[];
  const waiting = runDependencyRows(store, candidates).filter(row => row.prerequisite_id === card.id);
  if (!waiting.length) return;
  // In a team the release belongs to the person whose device holds the project.
  const owner = db.prepare(`SELECT m.id FROM team_projects p JOIN team_members m ON m.workspace_id = p.workspace_id AND m.role = 'owner' AND m.revoked_at IS NULL
    WHERE p.project_id = ? ORDER BY m.created_at LIMIT 1`).pluck().get(card.projectId) as string | undefined;
  for (const link of waiting) {
    const { status, hand } = cardRunDependencies(store, link.child_card_id, [link]).items[0]!;
    if (status === 'blocked' && hand) saveRelease(db, link, owner ?? null);
  }
}

/** Whoever pulls the card back takes the mark along that only the adoption had set. Says whether it did. Call it inside the move. */
export function reopenAdopted(db: Database.Database, card: Card, to: Column, now: string): boolean {
  if (!card.completedAt) return false;
  const left = db.prepare(`SELECT c.position FROM card_adoptions a JOIN columns c ON c.id = coalesce((SELECT id FROM columns WHERE id = a.column_id), ?)
    WHERE a.card_id = ? AND a.completed_at = ?`).pluck().get(card.columnId, card.id, card.completedAt) as number | undefined;
  if (left === undefined || to.position >= left) return false;
  db.prepare('UPDATE cards SET completed_at = NULL WHERE id = ?').run(card.id);
  db.prepare("INSERT INTO card_schedule_events (id, card_id, kind, before_value, after_value, recorded_at) VALUES (?, ?, 'completion', ?, NULL, ?)")
    .run(randomUUID(), card.id, card.completedAt, now);
  return true;
}

/**
 * Somebody opened the card again since then: took its mark away, or pulled it to the left and did not bring it back.
 * The last word counts: a mark or a column for finished work finishes the card once more. Only what happened to the card
 * says so. Another order of the columns, a new name or a deleted column moves no card.
 */
export function openedAgain(db: Database.Database, cardId: string, since: string | null): boolean {
  const moves = db.prepare(`SELECT to_column_name AS name, recorded_at AS at,
      coalesce(from_position, (SELECT position FROM columns WHERE id = from_column_id)) AS source,
      coalesce(to_position, (SELECT position FROM columns WHERE id = to_column_id)) AS target
    FROM card_column_events WHERE card_id = ? AND recorded_at >= ? ORDER BY rowid`).all(cardId, since) as { name: string; at: string; source: number | null; target: number | null }[];
  // A move to the left takes the mark of the adoption along. Every other time somebody set or took it on purpose.
  const mark = db.prepare(`SELECT recorded_at AS at, after_value IS NOT NULL AS done FROM card_schedule_events mark WHERE card_id = ? AND kind = 'completion' AND recorded_at >= ?
    AND (after_value IS NOT NULL OR NOT EXISTS (SELECT 1 FROM card_column_events WHERE card_id = mark.card_id AND recorded_at = mark.recorded_at AND to_position < from_position))
    ORDER BY rowid DESC LIMIT 1`).get(cardId, since) as { at: string; done: number } | undefined;
  const finished = moves.map(move => finishedColumnName(move.name)).lastIndexOf(true);
  if (mark && !mark.done && (moves[finished]?.at ?? '') <= mark.at) return true;
  const later = moves.slice(finished + 1).filter(move => !mark?.done || move.at >= mark.at), last = later.at(-1);
  return !!last && (last.target ?? -Infinity) < Math.max(...later.map(move => move.source ?? Infinity));
}

/**
 * The adopted result still is all this card asks for: nobody changed the work, started it again or opened the card again since then.
 * How the card is sorted says nothing about that, and its column alone proves nothing. Whether the commits still are in the project is up to Git.
 */
export function adoptedResultStands(store: StudioStore, cardId: string): boolean {
  const { db } = store;
  const result = db.prepare(`SELECT i.card_fingerprint AS fingerprint, a.content_revision AS revision, ${fitsCard('a')} AS fits, a.completed_at AS mark, a.finished_at AS since
    FROM card_adoptions a JOIN integration_items i ON i.id = a.item_id AND i.card_id = a.card_id AND i.state = 'integrated'
    WHERE a.card_id = @cardId AND NOT EXISTS (SELECT 1 FROM sessions WHERE card_id = @cardId AND started_at >= a.finished_at
      UNION ALL SELECT 1 FROM team_member_runs WHERE card_id = @cardId AND created_at >= a.finished_at)`)
    .get({ cardId }) as { fingerprint: string; revision: number | null; fits: number; mark: string | null; since: string } | undefined;
  if (!result || cardSessionOccupied(db, cardId)) return false;
  if (result.revision === null) return result.fingerprint === cardFingerprint(store, cardId);
  // On a board without a column for finished work only a mark says that the card is finished.
  return !!result.fits && !openedAgain(db, cardId, result.since) && (!result.mark || finishedByHand(db, cardId));
}

/** The result this route was ended with is still the state of its card. */
export function adoptionStands(store: StudioStore, workflowId: string): boolean {
  return !!store.db.prepare(`SELECT 1 FROM workflow_adoptions a JOIN cards c ON c.id = a.card_id AND c.archived_at IS NULL
    WHERE a.workflow_id = ? AND ${fitsCard('a')} AND a.session_id IS (SELECT id FROM sessions WHERE card_id = c.id ORDER BY started_at DESC, rowid DESC LIMIT 1)`).get(workflowId);
}
