import type Database from 'better-sqlite3';
import type { IdeaTransfer, ReturnedIdea, TransferStay } from '../shared/idea-transfer';
import { validPlanningArea } from '../shared/project-planning';
import { validProfileName } from '../shared/team-profile';
import { TEAM_ORDER_INVALID, TEAM_ORDER_LOCKED } from '../shared/team-run-order';
import { chosenCards, chosenIdeas, reviewTransfer, transferStamp, type TransferredCard, type TransferSource } from './idea-transfer';
import { projectPauseRequested } from './project-pause';
import { PLANNING_CHANGED, PLANNING_LIMIT } from './project-planning-store';
import type { StudioStore } from './store';
import { safeArchiveTitle } from './team-archive-requests';
import { requireTeamTrelloAccess } from './team-trello-ideas';

/** One undo names a preview and nothing else. */
export const TEAM_TRANSFER_BYTES = 1024;
/** 5,000 titles of 160 characters with their identifiers. */
export const TEAM_TRANSFER_ANSWER_BYTES = 4 * 1024 * 1024;

/** With automatic placement every new card gets its own box. Nobody has touched this one yet, so it goes with its card. */
const placedBox = `b.reference_kind='card' AND b.plan_state='draft' AND b.content_revision=0 AND b.section_id IS NULL
  AND EXISTS (SELECT 1 FROM team_whiteboard_auto_fill WHERE project_id=b.project_id AND enabled=1)
  AND NOT EXISTS (SELECT 1 FROM whiteboard_edges WHERE source_id=b.id OR target_id=b.id)`;
const sharedSource: TransferSource = { own: ['team_trello_ideas', 'team_whiteboard_promotions'], queries: [
  `SELECT card_id FROM team_trello_ideas WHERE card_id IN ${chosenCards} AND id NOT IN ${chosenIdeas}`,
  `SELECT card_id FROM trello_imports t WHERE card_id IN ${chosenCards} AND NOT EXISTS (SELECT 1 FROM team_trello_ideas s
    WHERE s.project_id=t.project_id AND s.source_id=t.source_id AND s.id IN ${chosenIdeas})`,
  `SELECT card_id FROM whiteboard_nodes b WHERE card_id IN ${chosenCards} AND id NOT IN ${chosenIdeas} AND NOT (${placedBox})`,
  `SELECT card_id FROM team_whiteboard_promotions WHERE card_id IN ${chosenCards} AND node_id NOT IN ${chosenIdeas}`,
  `SELECT existing_card_id FROM team_whiteboard_promotions WHERE existing_card_id IN ${chosenCards}`,
] };

/** A collected Trello card keeps its text for good. A box may have been rewritten or removed since. */
function lostSources(db: Database.Database, projectId: string, rows: TransferredCard[]): Map<string, TransferStay> {
  const idea = db.prepare('SELECT 1 FROM team_trello_ideas WHERE project_id=? AND id=? AND card_id=?');
  const box = db.prepare(`SELECT trim(b.title) IS trim(c.title) AND trim(b.description) IS trim(c.description) FROM whiteboard_nodes b
    JOIN cards c ON c.id=b.card_id JOIN team_whiteboard_promotions p ON p.project_id=b.project_id AND p.node_id=b.id AND p.card_id=c.id
    WHERE b.project_id=? AND b.id=? AND b.card_id=? AND b.plan_state='accepted'`).pluck();
  return new Map(rows.flatMap(({ ideaId, cardId }): [string, TransferStay][] => {
    if (idea.get(projectId, ideaId, cardId)) return [];
    const same = box.get(projectId, ideaId, cardId);
    return same ? [] : [[cardId, same === 0 ? 'edited' : 'source']];
  }));
}

function review(store: StudioStore, projectId: string) {
  const { db } = store;
  const saved = db.prepare(`SELECT t.transferred_at AS at, t.rows_json AS rows, m.display_name AS name FROM team_idea_transfers t
    JOIN team_members m ON m.id=t.actor_id WHERE t.project_id=?`).get(projectId) as { at: string; rows: string; name: string } | undefined;
  if (!saved) return null;
  const made = JSON.parse(saved.rows) as TransferredCard[];
  const { rows, back, stay } = reviewTransfer(db, projectId, made, sharedSource, lostSources(db, projectId, made));
  if (!rows.length) return null;
  const safe = <Item extends { title: string }>(items: Item[]) => items.map(item => ({ ...item, title: safeArchiveTitle(item.title) }));
  const result = { at: saved.at, ...(validProfileName(saved.name) && { by: saved.name }), back: safe(back), stay: safe(stay) };
  return { rows, preview: { ...result, stamp: transferStamp(result) } satisfies IdeaTransfer };
}

/** Whoever may release plans for this project sees what the last transfer made and what an undo would do right now. */
export function readTeamTransfer(store: StudioStore, projectId: string, credential: string) {
  return store.db.transaction(() => {
    requireTeamTrelloAccess(store, projectId, credential);
    return { projectId, transfer: review(store, projectId)?.preview ?? null };
  })();
}

const stampPattern = /^[a-f0-9]{64}$/;

/** Takes back exactly the preview that was confirmed. Rights, revisions and activity are checked again in the same transaction. */
export function undoTeamTransfer(store: StudioStore, projectId: string, raw: unknown, credential: string): { projectId: string; returned: ReturnedIdea[] } {
  const change = raw as { action: 'undo'; stamp: string; confirmed: true } | null;
  if (!change || typeof change !== 'object' || Object.keys(change).length !== 3 || change.action !== 'undo' || change.confirmed !== true ||
      typeof change.stamp !== 'string' || !stampPattern.test(change.stamp)) throw Error(TEAM_ORDER_INVALID);
  const { db } = store;
  return db.transaction(() => {
    requireTeamTrelloAccess(store, projectId, credential);
    const current = review(store, projectId);
    if (!current || current.preview.stamp !== change.stamp) throw Error(PLANNING_CHANGED);
    if (projectPauseRequested(store, projectId) || store.projectQueue(projectId).state === 'running') throw Error(TEAM_ORDER_LOCKED);
    const stamp = new Date().toISOString();
    const choice = db.prepare('SELECT priority, planning_area AS area FROM cards WHERE id=?');
    const reopen = db.prepare('UPDATE team_trello_ideas SET card_id=NULL, promoted_at=NULL, promoted_by=NULL WHERE project_id=? AND id=? AND card_id=?');
    const unlink = db.prepare('DELETE FROM trello_imports WHERE project_id=? AND card_id=?');
    const redraft = db.prepare(`UPDATE whiteboard_nodes SET plan_state='draft', reference_kind=NULL, card_id=NULL, content_revision=content_revision+1, updated_at=?
      WHERE project_id=? AND id=? AND card_id=? AND plan_state='accepted'`);
    const forgive = db.prepare('DELETE FROM team_whiteboard_promotions WHERE project_id=? AND node_id=? AND card_id=?');
    const unplace = db.prepare(`DELETE FROM whiteboard_nodes AS b WHERE project_id=? AND card_id=? AND ${placedBox}`);
    const forget = db.prepare("DELETE FROM project_memory_sources WHERE project_id=? AND kind='task' AND source_id=?");
    const remove = db.prepare('DELETE FROM cards WHERE id=? AND project_id=?');
    const returned = current.rows.map(({ ideaId, cardId, reference }): ReturnedIdea => {
      const { priority, area } = choice.get(cardId) as { priority: ReturnedIdea['priority']; area: string | null };
      if (reopen.run(projectId, ideaId, cardId).changes) unlink.run(projectId, cardId);
      else if (redraft.run(stamp, projectId, ideaId, cardId).changes !== 1 || forgive.run(projectId, ideaId, cardId).changes !== 1) throw Error(PLANNING_CHANGED);
      unplace.run(projectId, cardId);
      forget.run(projectId, cardId);
      if (remove.run(cardId, projectId).changes !== 1) throw Error(PLANNING_CHANGED);
      return { id: ideaId, cardId, reference, priority, ...(area && { area }) };
    });
    db.prepare('DELETE FROM team_idea_transfers WHERE project_id=?').run(projectId);
    return { projectId, returned };
  }).immediate();
}

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const priorities: readonly ReturnedIdea['priority'][] = ['none', 'low', 'medium', 'high', 'urgent'];
const reasons: readonly TransferStay[] = ['edited', 'used', 'needed', 'source'];
const line = (value: unknown, max: number): value is string => typeof value === 'string' && !!value && value.length <= max && !/[\u0000-\u001f\u007f]/.test(value);
const unique = (ids: string[]) => new Set(ids).size === ids.length;

/** Keeps the known fields only, so that a newer team server may send more. */
export function checkedTeamTransfer(raw: unknown, projectId: string): IdeaTransfer | null {
  const answer = raw as { projectId: string; transfer: IdeaTransfer | null } | null;
  if (answer?.projectId !== projectId || answer.transfer === undefined) throw Error(TEAM_ORDER_INVALID);
  const value = answer.transfer;
  if (value === null) return null;
  const { at, by, stamp, back, stay } = value;
  if (typeof at !== 'string' || !Number.isFinite(Date.parse(at)) || typeof stamp !== 'string' || !stampPattern.test(stamp) || by !== undefined && !line(by, 120) ||
      !Array.isArray(back) || !Array.isArray(stay) || !back.length || back.length + stay.length > PLANNING_LIMIT ||
      back.some(row => !row || !uuid.test(row.ideaId) || !uuid.test(row.cardId) || !line(row.title, 160)) ||
      stay.some(row => !row || !uuid.test(row.cardId) || !line(row.title, 160) || typeof row.reason !== 'string') ||
      !unique([...back, ...stay].map(row => row.cardId)) || !unique(back.map(row => row.ideaId))) throw Error(TEAM_ORDER_INVALID);
  return { at, ...(by && { by }), stamp, back: back.map(({ ideaId, cardId, title }) => ({ ideaId, cardId, title })),
    stay: stay.map(({ cardId, title, reason }) => ({ cardId, title, reason: reasons.includes(reason) ? reason : 'used' })) };
}

export function checkedReturnedIdeas(raw: unknown, projectId: string): ReturnedIdea[] {
  const answer = raw as { projectId: string; returned: ReturnedIdea[] } | null;
  if (answer?.projectId !== projectId || !Array.isArray(answer.returned) || !answer.returned.length || answer.returned.length > PLANNING_LIMIT)
    throw Error(TEAM_ORDER_INVALID);
  const rows = answer.returned.map((row): ReturnedIdea => {
    if (!row || !uuid.test(row.id) || !uuid.test(row.cardId) || typeof row.reference !== 'boolean' || !priorities.includes(row.priority) ||
        row.area !== undefined && !validPlanningArea(row.area)) throw Error(TEAM_ORDER_INVALID);
    const { id, cardId, reference, priority, area } = row;
    return { id, cardId, reference, priority, ...(area && { area }) };
  });
  if (!unique(rows.map(row => row.id))) throw Error(TEAM_ORDER_INVALID);
  return rows;
}
