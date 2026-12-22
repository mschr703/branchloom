import { randomUUID } from 'node:crypto';
import type Database from 'better-sqlite3';
import { IDEA_NOTES_LIMIT } from '../shared/ideas';
import { TEAM_ORDER_DENIED, TEAM_ORDER_INVALID, TEAM_ORDER_LOCKED } from '../shared/team-run-order';
import type { TeamTrelloChange, TeamTrelloItem, TeamTrelloResult } from '../shared/team-trello';
import { MAX_WHITEBOARD_NODES } from '../shared/whiteboard-board-map';
import { projectPauseRequested } from './project-pause';
import { teamIdeaPlanning } from './project-planning-team-ideas';
import type { StudioStore } from './store';
import { suspiciousTeamPlanText } from './team-plan-snapshot';
import { requireTeamProjectCapability, teamMemberHasProjectCapability } from './team-workspace';

export const TEAM_TRELLO_BYTES = 10 * 1024 * 1024;
const limit = 5000;

/** Source IDs are scoped to one team project. A removed card cannot revive a confirmed import. */
export function installTeamTrelloIdeas(db: Database.Database) {
  db.exec(`CREATE TABLE IF NOT EXISTS team_trello_ideas (
    id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES team_projects(project_id) ON DELETE CASCADE,
    source_id TEXT NOT NULL, title TEXT NOT NULL, description TEXT NOT NULL, list_name TEXT,
    actor_id TEXT NOT NULL REFERENCES team_members(id), created_at TEXT NOT NULL,
    card_id TEXT REFERENCES cards(id) ON DELETE SET NULL, promoted_at TEXT, promoted_by TEXT REFERENCES team_members(id),
    UNIQUE(project_id, source_id), UNIQUE(card_id)
  )`);
}

function source(value: unknown) {
  if (typeof value !== 'string' || !/^[a-f0-9]{24}$/i.test(value)) throw Error(TEAM_ORDER_INVALID);
  return value.toLowerCase();
}

function text(value: unknown, body = false) {
  if (typeof value !== 'string' || value.length > (body ? IDEA_NOTES_LIMIT : 160) ||
      (!body && (!value.trim() || /[\r\n\t]/.test(value))) ||
      /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\ud800-\udfff]/u.test(value) ||
      suspiciousTeamPlanText(value)) throw Error(TEAM_ORDER_INVALID);
  return body ? value : value.trim();
}

/** Check all fields before transport, including the end of long descriptions. Reject raw exports. */
export function checkedTeamTrelloChange(raw: unknown): TeamTrelloChange {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw Error(TEAM_ORDER_INVALID);
  const command = raw as TeamTrelloChange;
  const fields = Object.keys(command).length;
  if (command.action === 'check' && fields === 2 && Array.isArray(command.sourceIds) && command.sourceIds.length <= limit) {
    const sourceIds = Array.from(command.sourceIds, source);
    if (new Set(sourceIds).size !== sourceIds.length) throw Error(TEAM_ORDER_INVALID);
    return { action: 'check', sourceIds };
  }
  if (command.action !== 'collect' || fields !== 3 || command.confirmed !== true ||
      !Array.isArray(command.items) || !command.items.length || command.items.length > limit)
    throw Error(TEAM_ORDER_INVALID);
  const seen = new Set<string>();
  const items = Array.from(command.items, (item): TeamTrelloItem => {
    if (!item || typeof item !== 'object' || Array.isArray(item) || Object.keys(item).length !== 4)
      throw Error(TEAM_ORDER_INVALID);
    const sourceId = source(item.sourceId);
    if (seen.has(sourceId)) throw Error(TEAM_ORDER_INVALID);
    seen.add(sourceId);
    return { sourceId, title: text(item.title), description: text(item.description, true),
      listName: item.listName === null ? null : text(item.listName) };
  });
  const result = { action: 'collect' as const, confirmed: true as const, items };
  if (Buffer.byteLength(JSON.stringify(result)) > TEAM_TRELLO_BYTES) throw Error(TEAM_ORDER_INVALID);
  return result;
}

export function checkedTeamTrelloResult(raw: unknown, change: TeamTrelloChange): TeamTrelloResult {
  const result = raw as TeamTrelloResult;
  const requested = new Set(change.action === 'check' ? change.sourceIds : change.items.map(item => item.sourceId));
  if (!result || typeof result !== 'object' || Array.isArray(result) || Object.keys(result).length !== 3 ||
      !Array.isArray(result.known) || result.known.length > requested.size ||
      result.known.some(id => !requested.has(id)) || new Set(result.known).size !== result.known.length ||
      result.skipped !== result.known.length || result.created !== (change.action === 'check' ? 0 : requested.size - result.skipped))
    throw Error(TEAM_ORDER_INVALID);
  return { known: result.known, skipped: result.skipped, created: result.created };
}

export function requireTeamTrelloAccess(store: StudioStore, projectId: string, credential: string) {
  const actor = requireTeamProjectCapability(store.db, credential, projectId, 'accept_plan');
  if ((actor.role !== 'owner' && actor.role !== 'admin') ||
      !teamMemberHasProjectCapability(store.db, actor.id, projectId, 'manage_task')) throw Error(TEAM_ORDER_DENIED);
  return actor;
}

/** Import drafts only. The later planning confirmation owns card creation and dependency links. */
export function teamTrelloIdeas(store: StudioStore, projectId: string, raw: unknown, credential: string): TeamTrelloResult {
  const change = checkedTeamTrelloChange(raw);
  const { db } = store;
  const save = db.transaction(() => {
    const actor = requireTeamTrelloAccess(store, projectId, credential);
    const requested = change.action === 'check' ? change.sourceIds : change.items.map(item => item.sourceId);
    const existing = new Set(db.prepare(`WITH wanted AS (SELECT value FROM json_each(@json))
      SELECT source_id FROM team_trello_ideas WHERE project_id=@id AND source_id IN wanted
      UNION SELECT source_id FROM trello_imports WHERE project_id=@id AND source_id IN wanted`)
      .pluck().all({ id: projectId, json: JSON.stringify(requested) }) as string[]);
    const known = requested.filter(id => existing.has(id));
    const result = { known, skipped: known.length, created: 0 };
    if (change.action === 'check' || known.length === requested.length) return result;
    if (projectPauseRequested(store, projectId) || store.projectQueue(projectId).state === 'running')
      throw Error(TEAM_ORDER_LOCKED);
    const fresh = change.items.filter(item => !existing.has(item.sourceId));
    const count = db.prepare('SELECT count(*) FROM team_trello_ideas WHERE project_id=?').pluck().get(projectId) as number;
    if (count + fresh.length > limit || (count + fresh.length + MAX_WHITEBOARD_NODES > limit &&
        teamIdeaPlanning(store, projectId, { action: 'read', source: 'ideas' }, credential).cards.length + fresh.length > limit))
      throw Error(TEAM_ORDER_INVALID);
    const insert = db.prepare(`INSERT INTO team_trello_ideas
      (id, project_id, source_id, title, description, list_name, actor_id, created_at) VALUES (?,?,?,?,?,?,?,?)`);
    const stamp = new Date().toISOString();
    for (const item of fresh) insert.run(randomUUID(), projectId, item.sourceId, item.title, item.description,
      item.listName, actor.id, stamp);
    return { ...result, created: fresh.length };
  });
  return change.action === 'check' ? save() : save.immediate();
}
