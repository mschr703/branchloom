import { randomUUID } from 'node:crypto';
import type Database from 'better-sqlite3';
import { IDEA_NOTES_LIMIT } from '../shared/ideas';
import { TEAM_ORDER_DENIED, TEAM_ORDER_INVALID, TEAM_ORDER_LOCKED } from '../shared/team-run-order';
import type { TeamIdeaList, TeamIdeaRow, TeamIdeaText, TeamTrelloChange, TeamTrelloItem, TeamTrelloResult } from '../shared/team-trello';
import { MAX_WHITEBOARD_NODES } from '../shared/whiteboard-board-map';
import { projectPauseRequested } from './project-pause';
import { teamIdeaPlanning } from './project-planning-team-ideas';
import type { StudioStore } from './store';
import { safeArchiveTitle } from './team-archive-requests';
import { checkedTeamIdeaOrder, installTeamIdeaOrder, placeTeamIdea, TEAM_IDEA_ORDER } from './team-idea-order';
import { suspiciousTeamPlanText } from './team-plan-snapshot';
import { requireTeamProjectCapability, teamMemberHasProjectCapability, type TeamMember } from './team-workspace';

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
  installTeamIdeaOrder(db);
  // Only the last confirmed set of a project can be taken back. Identifiers only, never a title or text.
  db.exec(`CREATE TABLE IF NOT EXISTS team_idea_transfers (
    project_id TEXT PRIMARY KEY REFERENCES team_projects(project_id) ON DELETE CASCADE,
    actor_id TEXT NOT NULL REFERENCES team_members(id), transferred_at TEXT NOT NULL, rows_json TEXT NOT NULL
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

/** Whoever may release plans also takes care of the shared backlog. */
const mayRelease = (db: Database.Database, actor: TeamMember, projectId: string) => (actor.role === 'owner' || actor.role === 'admin') &&
  (['accept_plan', 'manage_task'] as const).every(right => teamMemberHasProjectCapability(db, actor.id, projectId, right));

export function requireTeamTrelloAccess(store: StudioStore, projectId: string, credential: string) {
  const actor = requireTeamProjectCapability(store.db, credential, projectId, 'accept_plan');
  if (!mayRelease(store.db, actor, projectId)) throw Error(TEAM_ORDER_DENIED);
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

/** The only rule for who reads collected descriptions. Today these are the people who can already see them while planning.
 * Titles and list names follow the project right "read". The import keeps its own check in requireTeamTrelloAccess. */
function mayReadIdeaTexts(db: Database.Database, actor: TeamMember, projectId: string) {
  return (actor.role === 'owner' || actor.role === 'admin') &&
    (['accept_plan', 'manage_task'] as const).every(right => teamMemberHasProjectCapability(db, actor.id, projectId, right));
}

const excerptLength = 240;
type StoredIdea = { id: string; title: string; list: string | null; collectedAt: string; taken: number; cardId: string | null; description: string };

/** Every collected idea in its Trello order or the one the team chose, including those already on the board. */
export function teamIdeaList(store: StudioStore, projectId: string, credential: string): TeamIdeaList {
  const { db } = store;
  return db.transaction((): TeamIdeaList => {
    const actor = requireTeamProjectCapability(db, credential, projectId, 'read');
    const texts = mayReadIdeaTexts(db, actor, projectId);
    const rows = db.prepare(`SELECT t.id, t.title, t.list_name AS list, t.created_at AS collectedAt, c.id AS cardId,
        (t.promoted_at IS NOT NULL OR t.card_id IS NOT NULL OR i.source_id IS NOT NULL) AS taken, ${texts ? 't.description' : "''"} AS description
      FROM team_trello_ideas t LEFT JOIN trello_imports i ON i.project_id=t.project_id AND i.source_id=t.source_id
      LEFT JOIN cards c ON c.id=coalesce(t.card_id, i.card_id) AND c.project_id=t.project_id AND c.archived_at IS NULL
      WHERE t.project_id=? ORDER BY ${TEAM_IDEA_ORDER}`).iterate(projectId) as Iterable<StoredIdea>;
    const ideas = Array.from(rows, ({ id, title, list, collectedAt, taken, cardId, description }): TeamIdeaRow => {
      const row = { id, title: safeArchiveTitle(title), list: list && safeArchiveTitle(list), collectedAt, taken: !!taken, ...(cardId && { cardId }) };
      if (!description.trim()) return row;
      if (suspiciousTeamPlanText(description)) return { ...row, hidden: true };
      const text = description.replace(/[\s\u0000-\u001f\u007f]+/g, ' ').trim();
      const excerpt = text.slice(0, excerptLength).replace(/[\uD800-\uDBFF]$/, '');
      // A list or a paragraph loses its shape in one line, so the full text is worth opening too.
      return { ...row, excerpt, ...((excerpt.length < text.length || /\S\s*\n\s*\S/.test(description)) && { more: true as const }) };
    });
    return { projectId, texts, ...(mayRelease(db, actor, projectId) && { arrange: true as const }), ideas };
  })();
}

/** The place is no edit. A reviewed plan stays valid, and neither a pause nor a running queue is touched. */
export function orderTeamIdea(store: StudioStore, projectId: string, raw: unknown, credential: string) {
  const change = checkedTeamIdeaOrder(raw);
  return store.db.transaction(() => {
    requireTeamTrelloAccess(store, projectId, credential);
    placeTeamIdea(store.db, projectId, change);
    return { projectId, ordered: true as const };
  }).immediate();
}

export function teamIdeaText(store: StudioStore, projectId: string, id: string, credential: string): TeamIdeaText {
  const { db } = store;
  if (!mayReadIdeaTexts(db, requireTeamProjectCapability(db, credential, projectId, 'read'), projectId)) throw Error(TEAM_ORDER_DENIED);
  const description = db.prepare('SELECT description FROM team_trello_ideas WHERE project_id=? AND id=?').pluck().get(projectId, id);
  if (typeof description !== 'string' || suspiciousTeamPlanText(description)) throw Error(TEAM_ORDER_INVALID);
  return { id, description };
}

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const line = (value: unknown, max: number): value is string => typeof value === 'string' && !!value && value.length <= max && !/[\u0000-\u001f\u007f]/.test(value);

/** Keeps the known fields only, so that a newer team server may send more. */
export function checkedTeamIdeaList(raw: unknown, projectId: string): TeamIdeaList {
  const value = raw as TeamIdeaList | null;
  if (!value || value.projectId !== projectId || typeof value.texts !== 'boolean' ||
      value.arrange !== undefined && value.arrange !== true || !Array.isArray(value.ideas) || value.ideas.length > limit)
    throw Error(TEAM_ORDER_INVALID);
  const seen = new Set<string>();
  const ideas = value.ideas.map((row): TeamIdeaRow => {
    if (!row || !uuid.test(row.id) || seen.has(row.id) || !line(row.title, 160) || row.list !== null && !line(row.list, 160) ||
        typeof row.taken !== 'boolean' || typeof row.collectedAt !== 'string' || !Number.isFinite(Date.parse(row.collectedAt)) ||
        row.cardId !== undefined && (!uuid.test(row.cardId) || !row.taken) ||
        row.excerpt !== undefined && (!value.texts || !line(row.excerpt, excerptLength)) ||
        [row.more, row.hidden].some(flag => flag !== undefined && (flag !== true || !value.texts))) throw Error(TEAM_ORDER_INVALID);
    seen.add(row.id);
    const { id, title, list, collectedAt, taken, cardId, excerpt, more, hidden } = row;
    return { id, title, list, collectedAt, taken, ...(cardId && { cardId }), ...(excerpt && { excerpt }), ...(more && { more }), ...(hidden && { hidden }) };
  });
  return { projectId, texts: value.texts, ...(value.arrange && { arrange: true }), ideas };
}

export function checkedTeamIdeaText(raw: unknown, id: string): TeamIdeaText {
  const value = raw as TeamIdeaText | null;
  if (!value || value.id !== id || typeof value.description !== 'string' || value.description.length > IDEA_NOTES_LIMIT) throw Error(TEAM_ORDER_INVALID);
  return { id, description: value.description };
}
