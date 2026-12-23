import type Database from 'better-sqlite3';
import type { TeamIdeaOrder } from '../shared/team-trello';
import { TEAM_ORDER_CHANGED, TEAM_ORDER_INVALID } from '../shared/team-run-order';

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** One order for the whole team, empty until somebody arranges the list. A later import continues at the end. */
export function installTeamIdeaOrder(db: Database.Database) {
  const columns = db.pragma('table_info(team_trello_ideas)') as Array<{ name: string }>;
  if (!columns.some(column => column.name === 'position')) db.exec('ALTER TABLE team_trello_ideas ADD COLUMN position INTEGER');
}

/** Use it for t, the collected idea. */
export const TEAM_IDEA_ORDER = 't.position IS NULL, t.position, t.rowid';

const orderedIds = (db: Database.Database, projectId: string) =>
  db.prepare(`SELECT t.id FROM team_trello_ideas t WHERE t.project_id=? ORDER BY ${TEAM_IDEA_ORDER}`).pluck().all(projectId) as string[];

/** The planning dialog follows the list. Cards that are no collected ideas keep their place in front. */
export function arrangeTeamIdeas<Item extends { id: string }>(db: Database.Database, projectId: string, items: Item[]): Item[] {
  const places = new Map(orderedIds(db, projectId).map((id, index) => [id, index]));
  return items.sort((a, b) => (places.get(a.id) ?? -1) - (places.get(b.id) ?? -1));
}

export function checkedTeamIdeaOrder(raw: unknown): TeamIdeaOrder {
  const value = raw as TeamIdeaOrder | null;
  if (!value || typeof value !== 'object' || Object.keys(value).length !== 4 || value.action !== 'order' || !uuid.test(value.ideaId) ||
      !uuid.test(value.targetId) || value.ideaId === value.targetId || typeof value.after !== 'boolean') throw Error(TEAM_ORDER_INVALID);
  return value;
}

/** Puts one idea directly before or after another one. Two people can arrange at the same time, because no list travels with it. */
export function placeTeamIdea(db: Database.Database, projectId: string, { ideaId, targetId, after }: TeamIdeaOrder) {
  const ids = orderedIds(db, projectId), rest = ids.filter(id => id !== ideaId), target = rest.indexOf(targetId);
  if (rest.length === ids.length || target < 0) throw Error(TEAM_ORDER_CHANGED);
  rest.splice(target + (after ? 1 : 0), 0, ideaId);
  const place = db.prepare('UPDATE team_trello_ideas SET position=? WHERE id=? AND position IS NOT ?');
  rest.forEach((id, position) => place.run(position, id, position));
}
