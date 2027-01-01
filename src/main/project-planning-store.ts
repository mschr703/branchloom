import { createHash, randomUUID } from 'node:crypto';
import { planningDescription, planningTexts, shownDescriptions } from './planning-description';
import { localIdeaPlanning } from './project-planning-ideas';
import { teamIdeaPlanning } from './project-planning-team-ideas';
import { CARD_PRIORITIES } from '../shared/card-metadata';
import { validPlanningArea, validPlanningDivision, type PlanningCard, type PlanningChange, type PlanningEdit, type PlanningInventory } from '../shared/project-planning';
import { holdsPassage, PASSAGE_LIMIT } from '../shared/card-passage';
import { obviousTerminalColumnName } from '../shared/review-destination';
import { REFERENCE_LIMIT, type ReferenceRequest } from '../shared/card-reference';
import { TEAM_ORDER_CYCLE, TEAM_ORDER_DENIED, TEAM_ORDER_INVALID, TEAM_ORDER_LOCKED } from '../shared/team-run-order';
import { localCardReferences } from './card-reference';
import { referenceIds } from './card-reference-lock';
import { recordStateSource } from './card-state-source';
import { occupiedSessions, pendingExits } from './local-session-occupancy';
import { insertManualRunDependency, runDependencyRows } from './parallel-runs';
import { checkSplitOrder, splitOrder } from './run-dependency-query';
import { withPurpose } from './planning-board-columns';
import { projectPauseRequested } from './project-pause';
import { scanModelContext, sharedTeamTitle } from './sensitive-content';
import type { StudioStore } from './store';
import { teamCardReferences } from './team-card-references';
import { suspiciousTeamPlanText } from './team-plan-snapshot';
import { requireTeamProjectCapability, teamMemberHasProjectCapability } from './team-workspace';

export const PLANNING_CHANGED = 'Team data changed. Reload before retrying.';
export const PLANNING_LIMIT = 5000;
const uuid = (id: unknown): id is string => typeof id === 'string' &&
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id);
export const planningDigest = (value: unknown): value is string =>
  typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);

/** Rebuild the wire payload before a connection is opened. Never forward a proposal's model text apart from a confirmed area. */
export function checkedPlanningChange(change: PlanningChange): PlanningChange {
  if (!change || typeof change !== 'object' || Array.isArray(change)) throw Error(TEAM_ORDER_INVALID);
  const ideas = change.source === 'ideas';
  if (change.action === 'read') {
    const include = change.includeDescriptions === true, sorting = change.sorting === true, whole = change.whole === true;
    const taskDraft = ideas && change.taskDraft === true;
    if (Object.keys(change).length !== 1 + Number(ideas) + Number(include) + Number(sorting) + Number(whole) + Number(taskDraft)) throw Error(TEAM_ORDER_INVALID);
    return {action:'read', ...(ideas && {source:'ideas' as const}), ...(taskDraft && {taskDraft}), ...(include && {includeDescriptions:true as const}),
      ...(sorting && {sorting:true as const}), ...(whole && {whole:true as const})};
  }
  const placed = change.action === 'apply' && ideas && 'place' in change;
  if (change.action !== 'apply' || Object.keys(change).length !== (ideas ? 7 + Number(placed) : 5) || change.confirmed !== true ||
      (placed && change.place !== 'start' && change.place !== 'end') ||
      (ideas && (!uuid(change.columnId) || change.reorder !== true)) ||
      typeof change.reorder !== 'boolean' || !planningDigest(change.digest) || !Array.isArray(change.edits) ||
      !change.edits.length || change.edits.length > PLANNING_LIMIT) throw Error(TEAM_ORDER_INVALID);
  const ids = new Set<string>();
  const edits = Array.from(change.edits, edit => {
    const named = (key: 'area' | 'reference' | 'columnId' | 'passage' | 'division') => !!edit && typeof edit === 'object' && key in edit;
    const area = named('area'), reference = named('reference'), moved = named('columnId'), quoted = moved && named('passage'), divided = ideas && named('division');
    if (!edit || typeof edit !== 'object' || Array.isArray(edit) ||
        Object.keys(edit).length !== 3 + Number(area) + Number(reference) + Number(moved) + Number(quoted) + Number(divided) ||
        (divided && (reference || !validPlanningDivision(edit.division))) ||
        (area && !validPlanningArea(edit.area)) || (moved && !uuid(edit.columnId)) ||
        (quoted && (typeof edit.passage !== 'string' || !edit.passage || edit.passage.length > PASSAGE_LIMIT)) || (reference && edit.reference !== true) ||
        !uuid(edit.id) || ids.has(edit.id) || !CARD_PRIORITIES.some(p => p.value === edit.priority) ||
        !Array.isArray(edit.after) || edit.after.length > 8) throw Error(TEAM_ORDER_INVALID);
    ids.add(edit.id);
    const after = Array.from(edit.after);
    if (!after.every(uuid) || after.includes(edit.id) || new Set(after).size !== after.length)
      throw Error(TEAM_ORDER_INVALID);
    return { id: edit.id, priority: edit.priority, after, ...(area && { area: edit.area }), ...(moved && { columnId: edit.columnId }), ...(quoted && { passage: edit.passage }),
      ...(reference && { reference: true as const }), ...(divided && { division: edit.division }) };
  });
  // A reference never delivers a result, so it cannot be a prerequisite or wait for one.
  const references = new Set(edits.filter(edit => edit.reference).map(edit => edit.id));
  if (edits.some(edit => edit.after.some(parent => edit.reference || references.has(parent)))) throw Error(TEAM_ORDER_INVALID);
  if (change.source === 'ideas') {
    // Every prerequisite must be in this same confirmed selection. Resolve all IDs before inserting a card.
    if (edits.some(edit => edit.after.some(parent => !ids.has(parent)))) throw Error(TEAM_ORDER_INVALID);
    checkCycles(new Map(edits.map(edit => [edit.id, new Set(edit.after)])));
    return { action: 'apply', source: 'ideas', confirmed: true, digest: change.digest, columnId: change.columnId,
      edits, reorder: true, ...(placed && { place: change.place }) };
  }
  return { action: 'apply', confirmed: true, digest: change.digest, edits, reorder: change.reorder };
}

type Row = Pick<PlanningCard, 'id' | 'columnId' | 'column' | 'priority' | 'title'> & {
  revision: number; position: number; archived: string | null; completed: string | null; area: string | null;
};

function access(store: StudioStore, projectId: string, credential?: string) {
  const { db } = store;
  if (credential === undefined) {
    if (db.prepare('SELECT 1 FROM team_projects WHERE project_id=?').get(projectId)) throw Error(TEAM_ORDER_DENIED);
    store.project(projectId);
    return null;
  }
  const member = requireTeamProjectCapability(db, credential, projectId, 'manage_task');
  if ((member.role !== 'owner' && member.role !== 'admin') ||
      !teamMemberHasProjectCapability(db, member.id, projectId, 'accept_plan')) throw Error(TEAM_ORDER_DENIED);
  return { id: member.id, role: member.role, workspaceId: member.workspaceId,
    start: teamMemberHasProjectCapability(db, member.id, projectId, 'start_agent') };
}

/** Include finished runs in the digest too. A short run can both start and finish during a preview. */
function activity(store: StudioStore, projectId: string) {
  const { db } = store;
  return db.prepare(`SELECT 'session' AS kind, card_id AS card, id, state, ended_at AS stamp,
      id IN (SELECT id FROM ${occupiedSessions} WHERE project_id=@projectId) AS busy
      FROM sessions WHERE project_id=@projectId
    UNION ALL SELECT 'member', card_id, id, state, updated_at,
      state IN ('dispatching','running') OR (state='reserved' AND expires_at>@now)
      FROM team_member_runs WHERE project_id=@projectId
    UNION ALL SELECT 'launch', card_id, mutation_id, state, created_at, state IN ('pending','dispatching')
      FROM team_agent_launches WHERE project_id=@projectId
    UNION ALL SELECT 'workflow', c.value, w.id, w.state, w.updated_at, w.state IN ('running','paused')
      FROM workflows w, json_each(w.card_ids_json) c WHERE w.project_id=@projectId
    UNION ALL SELECT 'round', m.card_id, r.id, r.run_id, r.ended_at, r.ended_at IS NULL
      FROM workflow_rounds r JOIN workflow_plan_members m ON m.run_id=r.run_id WHERE r.project_id=@projectId
    UNION ALL SELECT 'integration', card_id, id, state, updated_at, state='integrating'
      FROM integration_items WHERE project_id=@projectId
    UNION ALL SELECT 'test', t.card_id, t.id, t.state, t.started_at, t.state='running'
      FROM integration_test_runs t JOIN integration_items i ON i.id=t.item_id WHERE i.project_id=@projectId
    UNION ALL SELECT 'follow', card_id, id, revoked, expires_at, revoked=0 AND run_id IS NULL AND expires_at>@now
      FROM team_follow_starts WHERE project_id=@projectId
    ORDER BY kind, card, id`).all({ projectId, ...pendingExits(db), now: new Date().toISOString() }) as
      { card: string; busy: number }[];
}

function teamLabel(text: string) {
  // A token at the truncation boundary must not reach a remote model even partially.
  return scanModelContext([{ field: 'label', text }]).length ? '[Sensitive title hidden]' : sharedTeamTitle(text);
}

function snapshot(store: StudioStore, projectId: string, actor: ReturnType<typeof access>, sorting = !actor) {
  const { db } = store;
  const rows = db.prepare(`SELECT c.id, c.column_id AS columnId, col.name AS "column", col.position AS columnPosition,
      col.auto_start, c.title, c.priority, c.position, c.content_revision AS revision, c.updated_at, c.archived_at AS archived,
      c.completed_at AS completed, c.planning_area AS area FROM cards c JOIN columns col ON col.id=c.column_id AND col.project_id=c.project_id
      WHERE c.project_id=? AND c.id NOT IN (SELECT card_id FROM local_card_trash)
      ORDER BY col.position, col.id, c.position, c.created_at, c.id`).all(projectId) as Row[];
  const runs = activity(store, projectId);
  const locked = new Set(runs.filter(r => r.busy).map(r => r.card));
  const references = new Set(referenceIds(db, projectId));
  const excluded: PlanningInventory['excluded'] = { archived: 0, completed: 0, locked: 0,
    ...(!actor && references.size && { references: 0 }) };
  const active = new Map<string, Row>();
  const graph = new Map<string, Set<string>>();
  for (const row of rows) {
    graph.set(row.id, new Set());
    if (row.archived !== null) excluded.archived++;
    else if (row.completed !== null || obviousTerminalColumnName(row.column)) excluded.completed++;
    // An older app accepts no further count in the answer of a team server.
    else if (locked.has(row.id) || actor && references.has(row.id)) excluded.locked++;
    else if (references.has(row.id)) excluded.references!++;
    else active.set(row.id, row);
  }
  if (active.size > PLANNING_LIMIT) throw Error(TEAM_ORDER_INVALID);
  // Keep the entire graph, including paths through locked or completed cards.
  const edges = runDependencyRows(store, [...graph.keys()], true);
  const routes = db.prepare(`SELECT child.card_id AS child, parent.card_id AS parent, w.id AS plan
      FROM workflows w JOIN workflow_plan_members child ON child.workflow_id=w.id
      JOIN json_each(child.after_json) link JOIN workflow_plan_members parent ON parent.workflow_id=link.value
      WHERE w.project_id=? AND w.state NOT IN ('done','cancelled')
    UNION ALL SELECT b.card_id, edge.value, b.plan_id FROM team_workflow_bindings b
      JOIN cards c ON c.id=b.card_id JOIN json_each(b.after_json) edge WHERE c.project_id=?
    ORDER BY child, parent, plan`).all(projectId, projectId) as { child: string; parent: string }[];
  const add = (child: string, parent: string) => {
    if (!graph.has(child) || !graph.has(parent)) throw Error(TEAM_ORDER_INVALID);
    graph.get(child)!.add(parent);
  };
  for (const edge of edges) add(edge.child_card_id, edge.prerequisite_id);
  for (const route of routes) add(route.child, route.parent);
  const queue = store.projectQueue(projectId);
  const canApply = !projectPauseRequested(store, projectId) && queue.state !== 'running';
  const canPlan = canApply && (!actor || actor.start);
  const columns = db.prepare('SELECT id, name, auto_start FROM columns WHERE project_id=? ORDER BY position, id').all(projectId) as
    { id: string; name: string; auto_start: number }[];
  const boardColumns = withPurpose(db, projectId, columns.filter(column => !column.auto_start)
    .map(({ id, name }) => ({ id, name: actor ? teamLabel(name) : name })));
  const digest = createHash('sha256').update(JSON.stringify([projectId, actor, columns, rows, edges, routes, runs,
    queue.state, queue.updatedAt, canApply, ...references])).digest('hex');
  const cards = Array.from(active.values(), ({ id, title, columnId, column, priority, area }) => ({
    id, title: actor ? teamLabel(title) : title, columnId, column: actor ? teamLabel(column) : column,
    priority, after: [...graph.get(id)!], ...(sorting && area && { area: actor ? teamLabel(area) : area }),
  }));
  // An older app accepts no further field in the answer of a team server. It reads the server's capabilities instead.
  return { rows, graph, active, targets: new Set(boardColumns.map(column => column.id)), inventory: { digest, cards, excluded, canPlan, canApply,
    ...(sorting && { boardColumns }), ...(!actor && { areas: true as const, cardReferences: true as const }) } };
}

/** The same check, marker and log as a reference chosen by hand. One protected card refuses the whole transaction. */
function markReferences(store: StudioStore, projectId: string, ids: string[], credential?: string) {
  const run = (request: ReferenceRequest) => credential === undefined ? localCardReferences(store, request) :
    teamCardReferences(store, credential, request);
  for (let start = 0; start < ids.length; start += REFERENCE_LIMIT) {
    const { preview } = run({ projectId, action: 'preview', cardIds: ids.slice(start, start + REFERENCE_LIMIT) });
    run({ projectId, action: 'convert', confirmed: true, cards: preview!.map(({ id, stamp }) => ({ id, stamp })) });
  }
}

/** One non-recursive topological pass over the final graph, even for chains thousands of cards long. */
function checkEdges({ graph, active }: ReturnType<typeof snapshot>, edits: PlanningEdit[]) {
  if (!edits.some(edit => edit.after.length)) return;
  for (const edit of edits) {
    const parents = graph.get(edit.id)!;
    for (const id of edit.after) {
      if (!active.has(id) || parents.has(id) || parents.size >= 8) throw Error(TEAM_ORDER_INVALID);
      parents.add(id);
    }
  }
  checkCycles(graph);
}

function checkCycles(graph: Map<string, Set<string>>) {
  const degree = new Map<string, number>();
  for (const parents of graph.values()) for (const id of parents) degree.set(id, (degree.get(id) ?? 0) + 1);
  const ready = [...graph.keys()].filter(id => !degree.has(id));
  for (const id of ready) for (const parent of graph.get(id)!) {
    const count = degree.get(parent)! - 1;
    degree.set(parent, count);
    if (!count) ready.push(parent);
  }
  if (ready.length !== graph.size) throw Error(TEAM_ORDER_CYCLE);
}

/** The selected slots belong to their original column. Never renumber unselected or archived rows. */
function reorder(rows: Row[], active: Map<string, Row>, edits: PlanningEdit[]) {
  const selected = new Set(edits.map(e => e.id));
  const columns = new Map<string, string[]>();
  for (const { id } of edits) {
    const key = active.get(id)!.columnId;
    if (!columns.has(key)) columns.set(key, []);
    columns.get(key)!.push(id);
  }
  const positions = new Map<string, number>();
  for (const ids of columns.values()) ids.reverse();
  const expected = rows.map(row => {
    if (!selected.has(row.id)) return row.id;
    const id = columns.get(row.columnId)!.pop()!;
    positions.set(id, row.position);
    return id;
  });
  return { positions, expected };
}

/** The order inside each column, whatever the order of the columns. */
function columnOrder(cards: (readonly [string, string])[]) {
  const columns = new Map<string, string[]>();
  for (const [columnId, id] of cards) {
    if (!columns.has(columnId)) columns.set(columnId, []);
    columns.get(columnId)!.push(id);
  }
  return JSON.stringify([...columns].sort(([a], [b]) => a < b ? -1 : 1));
}

export function projectPlanningData(store: StudioStore, projectId: string, change: PlanningChange,
  credential?: string): PlanningInventory {
  const { db } = store;
  const input = checkedPlanningChange(change);
  const transaction = db.transaction(() => {
    const actor = access(store, projectId, credential);
    if (input.source === 'ideas') {
      // Shared notes have no original that could keep both parts together.
      if (actor && input.action === 'apply' && input.edits.some(edit => edit.division)) throw Error(TEAM_ORDER_INVALID);
      if (actor && !actor.start && input.action==='read' && input.includeDescriptions) throw Error(TEAM_ORDER_DENIED);
      const result = credential === undefined ? localIdeaPlanning(store, projectId, input) :
        teamIdeaPlanning(store, projectId, input, credential);
      if (result.cards.length > PLANNING_LIMIT || !result.ideaColumns) throw Error(TEAM_ORDER_INVALID);
      if (input.action === 'apply') {
        if (result.created !== input.edits.length || result.cardIds?.length !== result.created) throw Error(PLANNING_CHANGED);
        // Only a client that names a place knows the list of new cards in the answer.
        if (!input.place) delete result.cardIds;
      }
      return actor && !actor.start ? { ...result, canPlan: false } : result;
    }
    const before = snapshot(store, projectId, actor, !actor || input.action === 'read' && input.sorting);
    if (input.action === 'read') {
      const inventory: PlanningInventory = before.inventory, cards = new Map(inventory.cards.map(c=>[c.id,c]));
      if (input.whole) {
        const bytes = db.prepare('SELECT id, LENGTH(CAST(description AS BLOB)) FROM cards WHERE project_id=? AND archived_at IS NULL')
          .raw().all(projectId) as [string, number][];
        const { textLimit, sizeOf } = planningTexts(new Map(bytes.filter(([id]) => cards.has(id))));
        inventory.textLimit = textLimit;
        // Whoever may not read the texts learns nothing about them, not even their size.
        for (const [id, card] of cards) card.size = !actor || actor.start ? sizeOf(id) : 0;
      }
      if (!input.includeDescriptions) return inventory;
      if (!inventory.canPlan) throw Error(TEAM_ORDER_LOCKED);
      const notes = db.prepare('SELECT id,description FROM cards WHERE project_id=? AND archived_at IS NULL');
      for (const row of notes.iterate(projectId) as Iterable<{id:string;description:string}>) {
        const card = cards.get(row.id);
        if (card) Object.assign(card,planningDescription(row.description,inventory.textLimit));
      }
      return inventory;
    }
    if (!before.inventory.canApply) throw Error(TEAM_ORDER_LOCKED);
    if (input.digest !== before.inventory.digest) throw Error(PLANNING_CHANGED);
    // A card never enters or leaves a column that starts agents. Both ends of a move are checked against the state inside this transaction.
    if (input.edits.some(edit => !before.active.has(edit.id) || actor && edit.area && suspiciousTeamPlanText(edit.area) ||
        edit.columnId && !(before.targets.has(edit.columnId) && before.targets.has(before.active.get(edit.id)!.columnId)))) throw Error(TEAM_ORDER_INVALID);
    // The passage must stand in the text that this board showed to the agent, with a long title shortened alike. Nobody can attach an invented one.
    const text = db.prepare('SELECT title, description FROM cards WHERE project_id=? AND id=?');
    for (const { id, passage } of input.edits) if (passage !== undefined) {
      const { title, description } = text.get(projectId, id) as { title: string; description: string };
      if (!shownDescriptions(description).some(text => holdsPassage([teamLabel(title), text], passage))) throw Error(TEAM_ORDER_INVALID);
    }
    const target = (edit: PlanningEdit) => edit.columnId === before.active.get(edit.id)!.columnId ? undefined : edit.columnId;
    // A reference keeps its priority and never takes part in the new order.
    const tasks = input.edits.filter(edit => !edit.reference);
    checkEdges(before, tasks);
    const checkParts = !actor && tasks.some(edit => edit.after.length);
    const priorOrder = checkParts ? splitOrder(db, projectId) : undefined;
    const order = reorder(before.rows, before.active, input.reorder ? tasks.filter(edit => !target(edit)) : []);
    const stamp = new Date().toISOString();
    const update = db.prepare(`UPDATE cards SET priority=?, planning_area=?, position=?, updated_at=?,
      content_revision=content_revision+?, work_revision=CASE WHEN ? THEN content_revision+1 ELSE work_revision END
      WHERE project_id=? AND id=? AND content_revision=?`);
    const move = db.prepare('UPDATE cards SET position=? WHERE project_id=? AND id=?');
    const log = db.prepare(`INSERT INTO team_card_commands (workspace_id, mutation_id, actor_id, project_id, card_id,
      command, payload_json, base_revision, committed_revision, created_at)
      VALUES (?, ?, ?, ?, ?, 'project_planning', ?, ?, ?, ?)`);
    for (const edit of input.edits) {
      const row = before.active.get(edit.id)!;
      const priority = edit.reference ? row.priority : edit.priority, area = edit.area ?? row.area, columnId = target(edit);
      const position = order.positions.get(row.id) ?? row.position;
      const changed = row.priority !== priority || row.area !== area;
      // As with a single card, another column counts as a new version only in a team.
      const content = changed || edit.after.length > 0 || !!actor && !!columnId;
      if (!content && !columnId && position === row.position) continue;
      for (const id of edit.after) insertManualRunDependency(store, row.id, id);
      // Priority and area changes already increment the revision via card_content_revision_update.
      // A pure move must preserve evidence. An edge-only change needs one explicit increment.
      // A card that now needs another one first was finished too early, so an older result no longer fits it.
      const result = content
        ? update.run(priority, area, position, stamp, Number(!changed), Number(edit.after.length > 0), projectId, row.id, row.revision)
        : move.run(position, projectId, row.id);
      if (result.changes !== 1) throw Error(PLANNING_CHANGED);
      if (columnId) store.moveCard({ id: row.id, columnId });
      if (columnId && edit.passage) recordStateSource(db, row.id, edit.passage);
      if (actor) log.run(actor.workspaceId, randomUUID(), actor.id, projectId, row.id,
        JSON.stringify({ priority, after: edit.after, position, ...(edit.area && { area }), ...(columnId && { columnId, ...(edit.passage && { fromText: true }) }) }),
        row.revision, row.revision + Number(content), stamp);
    }
    // Saved links can be acyclic even when two edits together make a part wait on itself.
    if (checkParts) checkSplitOrder(db, projectId, { before: priorOrder });
    markReferences(store, projectId, input.edits.filter(edit => edit.reference).map(edit => edit.id), credential);
    const after = snapshot(store, projectId, actor);
    // Legacy duplicate positions may not be able to express the requested permutation.
    // Roll back the entire batch if a tie would silently change a different slot.
    const moved = new Map(input.edits.flatMap(edit => target(edit) ? [[edit.id, target(edit)!] as const] : []));
    const expected = before.rows.flatMap((row, i) => moved.has(row.id) ? [] : [[row.columnId, order.expected[i]!] as const]);
    for (const [id, columnId] of moved) expected.push([columnId, id]);
    if (columnOrder(expected) !== columnOrder(after.rows.map(row => [row.columnId, row.id]))) throw Error(PLANNING_CHANGED);
    return after.inventory;
  });
  return input.action === 'read' ? transaction() : transaction.immediate();
}
