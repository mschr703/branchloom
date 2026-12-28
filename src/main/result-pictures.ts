import { randomUUID } from 'node:crypto';
import type Database from 'better-sqlite3';
import { capturedPage } from '../shared/captured-page';
import type { CardPictures, PictureSource, ResultPicture, ResultPictureInput, ResultPictureScope, ResultPicturesInput } from '../shared/result-pictures';
import { cardPictureBytes } from './card-feedback';
import type { StudioStore } from './store';

type Store = Pick<StudioStore, 'db' | 'worktreeBase'>;
type Pair = Omit<CardPictures, 'cardId'>;
/** Gives back a JPEG that is at most this wide. */
export type Shrink = (picture: Buffer, width: number) => Buffer;

const RUNS = 100, KEPT = 80, LARGE = 1280, SMALL = 360;

export function installResultPictures(db: Database.Database): void {
  // A card of a team may only live on its server. Then these pictures are only on this device.
  db.exec(`CREATE TABLE IF NOT EXISTS studio_pictures (
    id TEXT PRIMARY KEY, project_id TEXT NOT NULL, workspace_id TEXT NOT NULL DEFAULT '', card_id TEXT NOT NULL, run_id TEXT NOT NULL,
    moment TEXT NOT NULL CHECK (moment IN ('before', 'after')), view TEXT NOT NULL, taken_at TEXT NOT NULL, jpeg BLOB NOT NULL, UNIQUE (run_id, moment)
  );
  CREATE INDEX IF NOT EXISTS studio_pictures_card ON studio_pictures(card_id, workspace_id, taken_at);
  CREATE TRIGGER IF NOT EXISTS studio_pictures_card_gone AFTER DELETE ON cards BEGIN
    DELETE FROM studio_pictures WHERE card_id = OLD.id AND workspace_id = '';
  END`);
}

/** What an agent saw in the game. `view` is the game being built, the player or the server. */
export interface StudioShot { view: string; picture: Buffer; takenAt: string }
export interface StudioShots { before?: StudioShot; after: StudioShot }

/** Keeps how the game looked to the agent of this run. The oldest pictures of a project make room. */
export function keepStudioPictures(db: Database.Database, run: { projectId: string; workspaceId?: string; cardId: string; runId: string }, { before, after }: StudioShots, shrink: Shrink): void {
  const small = [{ moment: 'before', shot: before }, { moment: 'after', shot: after }].flatMap(({ moment, shot }) => shot ? [{ ...shot, moment, jpeg: shrink(shot.picture, LARGE) }] : []);
  const scope = [run.projectId, run.workspaceId ?? ''];
  db.transaction(() => {
    for (const { moment, view, takenAt, jpeg } of small) db.prepare(`INSERT OR REPLACE INTO studio_pictures
      (id, project_id, workspace_id, card_id, run_id, moment, view, taken_at, jpeg) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(randomUUID(), ...scope, run.cardId, run.runId, moment, view, takenAt, jpeg);
    db.prepare(`DELETE FROM studio_pictures WHERE id IN (SELECT id FROM studio_pictures WHERE project_id = ? AND workspace_id = ?
      ORDER BY taken_at DESC, rowid DESC LIMIT -1 OFFSET ?)`).run(...scope, KEPT);
  }).immediate();
}

type PageRow = { id: string; requestedUrl: string; takenAt: string; viewportWidth: number; viewportHeight: number };
const at = (source: PictureSource, { id, takenAt }: Pick<ResultPicture, 'id' | 'takenAt'>): ResultPicture => ({ id, source, takenAt });

/** The page as this run left it and the same page in the same size before. The widest one says most. */
export function pagePair(rows: PageRow[], startedAt: string): Pair | null {
  const start = Date.parse(startedAt);
  const shots = rows.flatMap(row => {
    const page = capturedPage(row), time = Date.parse(row.takenAt);
    return page && Number.isFinite(time) ? [{ row, time, ...page }] : [];
  }).sort((a, b) => b.time - a.time);
  const after = shots.filter(({ time }) => time >= start).sort((a, b) => b.row.viewportWidth - a.row.viewportWidth)[0];
  if (!after) return null;
  const before = shots.find(({ time, route, viewport }) => time < start && route === after.route && viewport === after.viewport);
  return { after: at('page', after.row), ...(before && { before: at('page', before.row) }) };
}

interface Run extends ResultPictureScope { cardId: string; runId: string; startedAt: string }

const pages = ({ db }: Store, { projectId, cardId, startedAt }: Run) => pagePair(db.prepare(`SELECT id, requested_url AS requestedUrl, ended_at AS takenAt, viewport_width AS viewportWidth, viewport_height AS viewportHeight
  FROM card_qa_reports WHERE card_id = ? AND project_id = ? AND screenshot_png IS NOT NULL ORDER BY rowid DESC`).all(cardId, projectId) as PageRow[], startedAt);

type Taken = { id: string; takenAt: string };
/** Without a picture from before in the same run, the last one of an earlier run shows how it was. */
function studio({ db }: Store, { projectId, team, cardId, runId, startedAt }: Run): Pair | null {
  const scope = [cardId, projectId, team?.workspaceId ?? ''], where = 'card_id = ? AND project_id = ? AND workspace_id = ?';
  const own = db.prepare(`SELECT id, moment, view, taken_at AS takenAt FROM studio_pictures WHERE ${where} AND run_id = ?`).all(...scope, runId) as Array<Taken & { moment: string; view: string }>;
  const after = own.find(({ moment }) => moment === 'after');
  if (!after) return null;
  const before = own.find(({ moment }) => moment === 'before') ?? db.prepare(`SELECT id, taken_at AS takenAt FROM studio_pictures
    WHERE ${where} AND moment = 'after' AND view = ? AND taken_at < ? ORDER BY taken_at DESC LIMIT 1`).get(...scope, after.view, startedAt) as Taken | undefined;
  return { after: at('studio', after), ...(before && { before: at('studio', before) }) };
}

/** Screenshots that the design guide asked the agent for. */
function proofs({ db }: Store, { projectId, team, cardId, runId, startedAt }: Run): Pair | null {
  const scope = [cardId, projectId, team?.workspaceId ?? null, team?.memberId ?? null], where = 'card_id = ? AND project_id = ? AND workspace_id IS ? AND member_id IS ? AND png IS NOT NULL';
  const after = db.prepare(`SELECT run_id AS id, captured_at AS takenAt, source FROM design_card_proofs WHERE ${where} AND run_id = ?`).get(...scope, runId) as Taken & { source: string } | undefined;
  if (!after) return null;
  const before = db.prepare(`SELECT run_id AS id, captured_at AS takenAt FROM design_card_proofs WHERE ${where} AND source = ? AND captured_at < ? ORDER BY captured_at DESC LIMIT 1`)
    .get(...scope, after.source, startedAt) as Taken | undefined;
  return { after: at('agent', after), ...(before && { before: at('agent', before) }) };
}

/** What the person saw when this card was written or sent back. */
function person({ db }: Store, { team, cardId, startedAt }: Run): ResultPicture | undefined {
  const found = db.prepare(`SELECT id, taken_at AS takenAt FROM card_feedback_pictures WHERE card_id = ? AND workspace_id = ? AND taken_at < ? ORDER BY taken_at DESC, position DESC LIMIT 1`)
    .get(cardId, team?.workspaceId ?? '', startedAt) as Taken | undefined;
  return found && at('person', found);
}

const started = ({ db }: Store, { projectId, team }: ResultPictureScope, cardId: string, runId: string) => (team
  ? db.prepare('SELECT started_at FROM local_team_usage WHERE run_id = ? AND card_id = ? AND project_id = ? AND workspace_id = ? AND actor_id = ?').pluck().get(runId, cardId, projectId, team.workspaceId, team.memberId)
  : db.prepare('SELECT started_at FROM sessions WHERE id = ? AND card_id = ? AND project_id = ?').pluck().get(runId, cardId, projectId)) as string | undefined;

/** A manual QA picture can illustrate the day, but only Studio and design shots carry the agent's run ID. */
export function hasRunPicture(store: Store, projectId: string, cardId: string, runId: string): boolean {
  const startedAt = started(store, { projectId }, cardId, runId);
  if (!startedAt) return false;
  const run = { projectId, cardId, runId, startedAt };
  return !!(studio(store, run) || proofs(store, run));
}

/** For each of these runs what was really photographed. A run without a picture of its own is left out, because a lone picture from before says nothing about it. */
export function resultPictures(store: Store, { projectId, team, runs }: ResultPicturesInput): CardPictures[] {
  return runs.slice(0, RUNS).flatMap(({ cardId, runId }) => {
    const startedAt = started(store, { projectId, team }, cardId, runId);
    if (!startedAt) return [];
    const run: Run = { projectId, team, cardId, runId, startedAt };
    const pairs = [team ? null : pages(store, run), studio(store, run), proofs(store, run)].filter(pair => pair !== null);
    const found = pairs.find(({ before }) => before) ?? pairs[0];
    if (!found) return [];
    const before = found.before ?? person(store, run);
    return [{ cardId, after: found.after, ...(before && { before }) }];
  });
}

function savedPicture(store: Store, { projectId, team, cardId, id, source }: ResultPictureInput): Buffer | undefined {
  const { db } = store;
  if (source === 'person') return cardPictureBytes(store, { cardId, ...(team && { workspaceId: team.workspaceId }) }, id);
  if (source === 'studio') return db.prepare('SELECT jpeg FROM studio_pictures WHERE id = ? AND card_id = ? AND project_id = ? AND workspace_id = ?').pluck()
    .get(id, cardId, projectId, team?.workspaceId ?? '') as Buffer | undefined;
  if (source === 'agent') return db.prepare('SELECT png FROM design_card_proofs WHERE run_id = ? AND card_id = ? AND project_id = ? AND workspace_id IS ? AND member_id IS ?').pluck()
    .get(id, cardId, projectId, team?.workspaceId ?? null, team?.memberId ?? null) as Buffer | undefined;
  return team ? undefined : db.prepare('SELECT screenshot_png FROM card_qa_reports WHERE id = ? AND card_id = ? AND project_id = ?').pluck().get(id, cardId, projectId) as Buffer | undefined;
}

/** One of these pictures for the page. */
export function resultPicture(store: Store, input: ResultPictureInput, shrink: Shrink): string {
  const picture = savedPicture(store, input);
  if (!picture?.length) throw new Error('Dieses Bild gibt es nicht mehr.');
  return `data:image/jpeg;base64,${shrink(picture, input.small ? SMALL : LARGE).toString('base64')}`;
}
