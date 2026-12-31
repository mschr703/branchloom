import { conflictBlocks } from './team-conflict';
import { createHash } from 'node:crypto';
import type Database from 'better-sqlite3';
import { savedCardPlanningContext } from '../shared/card-planning-context';
import { finishedColumnName } from '../shared/review-destination';
import { fitsCard } from './card-work-revision';
import type { StudioStore } from './store';
import { coordinationForCard } from './team-coordination';

/** Work a person finished has no run and no check behind it. A person's confirmation releases the next card, for one link at a time. */
export function installCardReleases(db: Database.Database): void {
  db.exec(`CREATE TABLE IF NOT EXISTS card_dependency_releases (
    child_card_id TEXT NOT NULL REFERENCES cards(id) ON DELETE CASCADE,
    prerequisite_card_id TEXT NOT NULL REFERENCES cards(id) ON DELETE CASCADE,
    content_revision INTEGER NOT NULL, session_id TEXT, reopened INTEGER NOT NULL, released_at TEXT NOT NULL,
    released_by TEXT, member_run_id TEXT, content_hash TEXT,
    PRIMARY KEY (child_card_id, prerequisite_card_id)
  );`);
  const known = (db.pragma('table_info(card_dependency_releases)') as { name: string }[]).map(column => column.name);
  for (const name of ['released_by', 'member_run_id', 'content_hash'])
    if (!known.includes(name)) db.exec(`ALTER TABLE card_dependency_releases ADD COLUMN ${name} TEXT`);
}

/** `releasedAt` is null while the confirmation is missing. `again` says that an earlier one no longer fits. `by` names a member of the team. */
export interface HandFinish { releasedAt: string | null; by?: string; again?: true }
type Link = { child_card_id: string; prerequisite_id: string; content_revision: number; created_at: string };

/**
 * Undefined unless a person finished the card and may answer for it. A device alone knows only its own confirmations.
 * The members of a team cannot see those, so a team project counts only what the team server saved.
 */
export function handFinish(store: StudioStore, link: Link): HandFinish | undefined {
  const { db } = store;
  if (!finishedByHand(db, link.prerequisite_id)) return undefined;
  const shared = !!db.prepare('SELECT 1 FROM team_projects t JOIN cards c ON c.project_id=t.project_id WHERE c.id=?').get(link.prerequisite_id);
  if (shared && (memberActive(db, link.prerequisite_id) || agreementHold(store, link.prerequisite_id))) return undefined;
  const saved = db.prepare(`SELECT ${fitsCard('saved', 'prerequisite_card_id')} AS fits, session_id AS session, reopened, released_at AS releasedAt,
      released_by AS by, member_run_id AS run, content_hash AS hash
    FROM card_dependency_releases saved WHERE child_card_id=? AND prerequisite_card_id=?`).get(link.child_card_id, link.prerequisite_id) as
    (Basis & { fits: number; releasedAt: string; by: string | null }) | undefined;
  if (!saved || shared !== Boolean(saved.by)) return { releasedAt: null };
  const now = basis(db, link.prerequisite_id);
  // Moving, sorting or assigning a team card also raises its revision. Only the work itself matters here.
  const same = shared ? saved.hash === now.hash && saved.run === now.run : saved.fits;
  return same && saved.session === now.session && saved.reopened === now.reopened && saved.releasedAt >= link.created_at
    ? { releasedAt: saved.releasedAt, ...(saved.by && { by: saved.by }) } : { releasedAt: null, again: true };
}

/** Marked as completed or moved to a column for finished work. A reference delivers no result. */
export function finishedByHand(db: Database.Database, cardId: string): boolean {
  const card = db.prepare(`SELECT c.completed_at AS completed, col.name AS stage FROM cards c JOIN columns col ON col.id=c.column_id
    WHERE c.id=? AND NOT EXISTS (SELECT 1 FROM card_references WHERE id=c.id)`).get(cardId) as { completed: string | null; stage: string } | undefined;
  return !!card && (!!card.completed || finishedColumnName(card.stage));
}

/** What the agreement of a team demands before anyone may answer for this card. */
export function agreementHold(store: StudioStore, cardId: string): 'agreement' | 'question' | 'proof' | null {
  const group = coordinationForCard(store, cardId);
  if (!group) return null;
  if (group.stale) return 'agreement';
  if (conflictBlocks(store.db, cardId)) return 'question';
  const answered = new Set(group.messages.map(message => message.replyTo));
  if (group.messages.some(message => message.kind === 'question' && !answered.has(message.id))) return 'question';
  return group.check ? 'proof' : null;
}

function memberActive(db: Database.Database, cardId: string): boolean {
  return !!db.prepare(`SELECT 1 FROM team_member_runs WHERE card_id=@cardId AND
      (state IN ('running','dispatching') OR state='reserved' AND expires_at>@now)
    UNION ALL SELECT 1 FROM team_agent_launches WHERE card_id=@cardId AND state IN ('pending','dispatching') LIMIT 1`)
    .get({ cardId, now: new Date().toISOString() });
}

/** The state of the finished card a confirmation is about. */
interface Basis { hash: string | null; session: string | null; run: string | null; reopened: number }
function basis(db: Database.Database, cardId: string): Basis {
  const card = db.prepare(`SELECT title, description, planning_area AS planningArea, next_step AS nextStep, planned_due_date AS plannedDueDate
    FROM cards WHERE id=?`).get(cardId) as { title: string; description: string } & Parameters<typeof savedCardPlanningContext>[0];
  return {
    hash: createHash('sha256').update(JSON.stringify([card.title, card.description, savedCardPlanningContext(card)])).digest('hex'),
    session: db.prepare('SELECT id FROM sessions WHERE card_id=? ORDER BY started_at DESC, rowid DESC LIMIT 1').pluck().get(cardId) as string ?? null,
    // A reservation that never started changed nothing.
    run: db.prepare(`SELECT id FROM team_member_runs r WHERE card_id=? AND EXISTS (SELECT 1 FROM team_member_start_scopes WHERE run_id=r.id)
      ORDER BY created_at DESC, rowid DESC LIMIT 1`).pluck().get(cardId) as string ?? null,
    reopened: timesReopened(db, cardId),
  };
}

/** Whoever opens a card again takes back what the confirmation was about, even if the card is finished once more. */
function timesReopened(db: Database.Database, cardId: string): number {
  const moves = db.prepare('SELECT from_column_name AS source, to_column_name AS target FROM card_column_events WHERE card_id=?')
    .all(cardId) as { source: string; target: string }[];
  return moves.filter(move => finishedColumnName(move.source) && !finishedColumnName(move.target)).length +
    (db.prepare("SELECT count(*) FROM card_schedule_events WHERE card_id=? AND kind='completion' AND after_value IS NULL").pluck().get(cardId) as number);
}

/** `by` is the member the team server authenticated. Without it the confirmation belongs to this device. */
export function saveRelease(db: Database.Database, link: Link, by: string | null = null): void {
  const { hash, session, run, reopened } = basis(db, link.prerequisite_id);
  const releasedAt = new Date(Math.max(Date.now(), Date.parse(link.created_at))).toISOString();
  db.prepare(`INSERT OR REPLACE INTO card_dependency_releases (child_card_id, prerequisite_card_id, content_revision, session_id, reopened, released_at,
      released_by, member_run_id, content_hash) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(link.child_card_id, link.prerequisite_id, link.content_revision, session, reopened, releasedAt, by, run, hash);
}

export function dropRelease(db: Database.Database, childId: string, prerequisiteId: string): void {
  db.prepare('DELETE FROM card_dependency_releases WHERE child_card_id=? AND prerequisite_card_id=?').run(childId, prerequisiteId);
}
