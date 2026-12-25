import { createHash, randomUUID } from 'node:crypto';
import type Database from 'better-sqlite3';
import type { TeamPlanBundleInput, TeamPlanBundlePreview, TeamPlanBundleRequest, TeamPlanBundleResult,
  TeamPlanRequest, TeamPlanRequestResult, TeamWhiteboardEdge, TeamWhiteboardMutationResult, TeamWhiteboardNode,
  TeamWhiteboardPromotionPreview, TeamWhiteboardPromotionResult,
  TeamWhiteboardOperation, TeamWhiteboardSnapshot } from '../shared/team-whiteboard';
import type { StudioStore } from './store';
import { teamBoardSnapshot } from './team-board';
import { MAX_FULL_TEAM_BOARD_CARDS, MAX_WHITEBOARD_NODES, teamWhiteboardCardPreview } from '../shared/whiteboard-board-map';
import { hideTeamCards, teamCardInbox } from './team-whiteboard-inbox';
import { installTeamBoardAutoFill, teamBoardAutoFill, setTeamBoardAutoFill, reconcileTeamBoardCards,
  type TeamBoardMaintenance } from './team-whiteboard-auto-fill';
import { placeWhiteboardCards } from './whiteboard-board-map';
import { MAX_WHITEBOARD_FREE_LINES, whiteboardFreeLines } from './whiteboard-lines';
import { checkedLevel, checkedLevelOperation, deleteTeamBoard, olderTeamWhiteboard } from './team-whiteboard-levels';
import { checkedBoardId, acrossLevels } from './whiteboard-levels';
import { observeTeamCommand, takeBackTeamCommand } from './team-whiteboard-undo';
import { moveWhiteboardItems } from './whiteboard-move';
import { checkedTeamWhiteboardProjection, localWhiteboardAttachment, projectTeamNode } from './team-whiteboard-projection';
import { requireTeamProjectCapability, teamMemberHasProjectCapability } from './team-workspace';
import { createWhiteboardEdge, createWhiteboardNode, createWhiteboardSection, deleteWhiteboardEdge,
  deleteWhiteboardNode, deleteWhiteboardSection, insertWhiteboardEdgeDependency, previewWhiteboardEdgeDependency,
  updateWhiteboardEdge, updateWhiteboardNode, updateWhiteboardSection, whiteboardSnapshot } from './whiteboard';
import { applyWhiteboardChanges, checkedWhiteboardChanges } from './whiteboard-changes';
import { bringsPlace, MAX_WHITEBOARD_CHANGES_BYTES, WHITEBOARD_CHANGES_CONFLICT, WHITEBOARD_CHANGES_UNSUPPORTED } from '../shared/whiteboard-changes';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const MAX_SNAPSHOT_BYTES = 2 * 1024 * 1024;
const CHANGED = 'Whiteboard object changed. Reload before retrying.';
const ACCEPTED = 'Accepted Whiteboard objects cannot be changed through a draft edit.';
const LOCAL_ATTACHMENT = "reference_kind IN ('file','folder') OR content_kind = 'image' OR material_url IS NOT NULL";
const LINKED = 'Linked task nodes cannot be deleted through a Whiteboard draft edit.';
const ACROSS_LEVELS = acrossLevels().message;
const LOCAL = 'Local attachment placeholders cannot be edited on the team Whiteboard.';

type CommandRow = { actor_id: string; project_id: string; operation_hash: string; result_json: string };

export function installTeamWhiteboard(db: Database.Database): void {
  // Recreate delete triggers on upgrade: cascaded project deletion must not resurrect state.
  db.exec('DROP TRIGGER IF EXISTS team_whiteboard_node_delete; DROP TRIGGER IF EXISTS team_whiteboard_edge_delete;');
  db.exec(`CREATE TABLE IF NOT EXISTS team_whiteboard_state (
    project_id TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
    revision INTEGER NOT NULL DEFAULT 0 CHECK (revision >= 0));
    CREATE TABLE IF NOT EXISTS team_whiteboard_commands (
      workspace_id TEXT NOT NULL REFERENCES team_workspaces(id) ON DELETE CASCADE,
      mutation_id TEXT NOT NULL, actor_id TEXT NOT NULL REFERENCES team_members(id),
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      operation_hash TEXT NOT NULL, result_json TEXT NOT NULL,
      created_at TEXT NOT NULL,
      PRIMARY KEY (workspace_id, mutation_id));
    CREATE TABLE IF NOT EXISTS team_whiteboard_promotions (
      workspace_id TEXT NOT NULL REFERENCES team_workspaces(id) ON DELETE CASCADE,
      mutation_id TEXT NOT NULL,
      actor_id TEXT NOT NULL REFERENCES team_members(id),
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      node_id TEXT NOT NULL,
      target_column_id TEXT NOT NULL,
      existing_card_id TEXT,
      card_id TEXT NOT NULL,
      preview_token TEXT NOT NULL,
      created_at TEXT NOT NULL,
      PRIMARY KEY (workspace_id, mutation_id), UNIQUE (project_id, node_id));
    CREATE TABLE IF NOT EXISTS team_plan_requests (
      id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL REFERENCES team_workspaces(id) ON DELETE CASCADE,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      node_id TEXT NOT NULL,
      source_revision INTEGER NOT NULL,
      target_column_id TEXT NOT NULL,
      existing_card_id TEXT,
      title TEXT NOT NULL,
      description TEXT NOT NULL,
      preview_token TEXT NOT NULL,
      requester_id TEXT NOT NULL REFERENCES team_members(id),
      request_mutation_id TEXT NOT NULL,
      status TEXT NOT NULL CHECK(status IN ('pending','approved','rejected')),
      created_at TEXT NOT NULL,
      decided_by_id TEXT REFERENCES team_members(id),
      decided_at TEXT,
      reason TEXT,
      decision TEXT CHECK(decision IN ('approve','reject')),
      decision_mutation_id TEXT,
      card_id TEXT,
      UNIQUE (workspace_id, request_mutation_id),
      UNIQUE (workspace_id, decision_mutation_id));
    CREATE UNIQUE INDEX IF NOT EXISTS team_plan_one_pending_per_node
      ON team_plan_requests(project_id, node_id) WHERE status = 'pending';
    CREATE TABLE IF NOT EXISTS team_plan_bundles (
      id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL REFERENCES team_workspaces(id) ON DELETE CASCADE,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      source_node_id TEXT NOT NULL,
      target_node_id TEXT NOT NULL,
      edge_id TEXT NOT NULL,
      preview_json TEXT NOT NULL,
      preview_token TEXT NOT NULL,
      requester_id TEXT NOT NULL REFERENCES team_members(id),
      request_mutation_id TEXT NOT NULL,
      request_kind TEXT NOT NULL CHECK(request_kind IN ('proposal','direct')),
      status TEXT NOT NULL CHECK(status IN ('pending','approved','rejected')),
      created_at TEXT NOT NULL,
      decided_by_id TEXT REFERENCES team_members(id),
      decided_at TEXT,
      reason TEXT,
      decision TEXT CHECK(decision IN ('approve','reject')),
      decision_mutation_id TEXT,
      source_card_id TEXT REFERENCES cards(id),
      target_card_id TEXT REFERENCES cards(id),
      UNIQUE (workspace_id, request_mutation_id),
      UNIQUE (workspace_id, decision_mutation_id));
    CREATE INDEX IF NOT EXISTS team_plan_bundles_project
      ON team_plan_bundles(project_id, status, created_at DESC);
    CREATE TRIGGER IF NOT EXISTS team_whiteboard_column_update AFTER UPDATE ON whiteboard_sections
    WHEN NEW.team_column = 1 BEGIN
      INSERT INTO team_whiteboard_state (project_id, revision) VALUES (NEW.project_id, 1)
      ON CONFLICT(project_id) DO UPDATE SET revision = revision + 1;
    END;
    CREATE TRIGGER IF NOT EXISTS team_whiteboard_column_delete AFTER DELETE ON whiteboard_sections
    WHEN OLD.team_column = 1 BEGIN
      INSERT INTO team_whiteboard_state (project_id, revision)
      SELECT OLD.project_id, 1 WHERE EXISTS (SELECT 1 FROM projects WHERE id = OLD.project_id)
      ON CONFLICT(project_id) DO UPDATE SET revision = revision + 1;
    END;
    CREATE TRIGGER IF NOT EXISTS team_whiteboard_node_insert AFTER INSERT ON whiteboard_nodes BEGIN
      INSERT INTO team_whiteboard_state (project_id, revision) VALUES (NEW.project_id, 1)
      ON CONFLICT(project_id) DO UPDATE SET revision = revision + 1;
    END;
    CREATE TRIGGER IF NOT EXISTS team_whiteboard_node_update AFTER UPDATE ON whiteboard_nodes BEGIN
      INSERT INTO team_whiteboard_state (project_id, revision) VALUES (NEW.project_id, 1)
      ON CONFLICT(project_id) DO UPDATE SET revision = revision + 1;
    END;
    CREATE TRIGGER IF NOT EXISTS team_whiteboard_node_delete AFTER DELETE ON whiteboard_nodes BEGIN
      INSERT INTO team_whiteboard_state (project_id, revision)
      SELECT OLD.project_id, 1 WHERE EXISTS (SELECT 1 FROM projects WHERE id = OLD.project_id)
      ON CONFLICT(project_id) DO UPDATE SET revision = revision + 1;
    END;
    CREATE TRIGGER IF NOT EXISTS team_whiteboard_edge_insert AFTER INSERT ON whiteboard_edges BEGIN
      INSERT INTO team_whiteboard_state (project_id, revision) VALUES (NEW.project_id, 1)
      ON CONFLICT(project_id) DO UPDATE SET revision = revision + 1;
    END;
    CREATE TRIGGER IF NOT EXISTS team_whiteboard_edge_update AFTER UPDATE ON whiteboard_edges BEGIN
      INSERT INTO team_whiteboard_state (project_id, revision) VALUES (NEW.project_id, 1)
      ON CONFLICT(project_id) DO UPDATE SET revision = revision + 1;
    END;
    CREATE TRIGGER IF NOT EXISTS team_whiteboard_edge_delete AFTER DELETE ON whiteboard_edges BEGIN
      INSERT INTO team_whiteboard_state (project_id, revision)
      SELECT OLD.project_id, 1 WHERE EXISTS (SELECT 1 FROM projects WHERE id = OLD.project_id)
      ON CONFLICT(project_id) DO UPDATE SET revision = revision + 1;
    END;`);
  installTeamBoardAutoFill(db);
  // Existing workspaces retain their pending requests and idempotent accept records.
  for (const table of ['team_whiteboard_promotions', 'team_plan_requests']) {
    const columns = db.pragma(`table_info(${table})`) as Array<{ name: string }>;
    if (!columns.some((column) => column.name === 'existing_card_id'))
      db.exec(`ALTER TABLE ${table} ADD COLUMN existing_card_id TEXT`);
  }
}

function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object') return Object.fromEntries(
    Object.entries(value as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b))
      .map(([key, entry]) => [key, canonical(entry)]));
  return value;
}

function digest(value: unknown): string {
  return createHash('sha256').update(JSON.stringify(canonical(value))).digest('hex');
}

function revision(store: StudioStore, projectId: string): number {
  const row = store.db.prepare('SELECT revision FROM team_whiteboard_state WHERE project_id = ?')
    .get(projectId) as { revision: number } | undefined;
  return row?.revision ?? 0;
}

function objectRevision(store: StudioStore, table: 'whiteboard_nodes' | 'whiteboard_edges',
  projectId: string, id: string, expected: number, allowLater = false, subBoards = false): void {
  if (typeof id !== 'string' || !UUID.test(id) || !Number.isSafeInteger(expected) || expected < 0)
    throw new Error('Invalid team Whiteboard operation.');
  const row = store.db.prepare(`SELECT content_revision, plan_state, ${table === 'whiteboard_nodes' ? 'is_board' : '0 AS is_board'} FROM ${table} WHERE id = ? AND project_id = ?`)
    .get(id, projectId) as { content_revision: number; plan_state: string; is_board: number } | undefined;
  if (!row || row.content_revision < expected || (!allowLater && row.content_revision !== expected)) throw new Error(CHANGED);
  // A sub-board is a place and has nothing to accept. An app without levels gets it locked and may not write to it blindly.
  if (row.plan_state !== 'draft' && !(subBoards && row.is_board)) throw new Error(ACCEPTED);
  if (table === 'whiteboard_nodes' && store.db.prepare(`SELECT 1 FROM whiteboard_nodes WHERE id = ? AND project_id = ?
      AND (${LOCAL_ATTACHMENT})`).get(id, projectId)) throw new Error(LOCAL);
}

function requireColumn(store: StudioStore, projectId: string, id: string, expectedUpdatedAt?: string): void {
  if (typeof id !== 'string' || !UUID.test(id)) throw new Error('Invalid team Whiteboard operation.');
  const column = store.db.prepare(`SELECT updated_at FROM whiteboard_sections
    WHERE project_id = ? AND id = ? AND layout = 'column' AND team_column = 1`)
    .get(projectId, id) as { updated_at: string } | undefined;
  if (!column || (expectedUpdatedAt !== undefined && column.updated_at !== expectedUpdatedAt)) throw new Error(CHANGED);
}

/** A sub-board that is gone is a newer state, not a wrong command. */
function requireLevel(store: StudioStore, projectId: string, boardId: string | null | undefined): void {
  try { checkedBoardId(store, projectId, boardId); } catch { throw new Error(CHANGED); }
}

// Reflow can move siblings that were not named by the command. Check each affected member
// inside the transaction, before touching its geometry. Only plan reviewers may shift accepted work.
function columnWrite(store: StudioStore, projectId: string, actor: { id: string; role: string }) {
  const member = store.db.prepare(`SELECT plan_state, is_board, (${LOCAL_ATTACHMENT}) AS attachment
    FROM whiteboard_nodes WHERE project_id = ? AND id = ?`);
  let reviewer: boolean | undefined;
  const reviews = () => reviewer ??= (actor.role === 'owner' || actor.role === 'admin')
    && teamMemberHasProjectCapability(store.db, actor.id, projectId, 'accept_plan');
  return { reviews, beforeMove(id: string) {
    const row = member.get(projectId, id) as { plan_state: string; is_board: number; attachment: number } | undefined;
    if (!row) throw new Error(CHANGED);
    if (row.attachment) throw new Error(LOCAL);
    if (row.plan_state === 'draft' || row.is_board) return;
    if (!reviews()) throw new Error(ACCEPTED);
  } };
}

function checkedKeys(value: Record<string, unknown>, allowed: readonly string[], required: readonly string[]): void {
  if (Object.keys(value).some((key) => !allowed.includes(key)) || required.some((key) => !Object.hasOwn(value, key)))
    throw new Error('Invalid team Whiteboard operation.');
}

function checkedOperation(value: unknown): TeamWhiteboardOperation {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid team Whiteboard operation.');
  const item = value as Record<string, unknown>;
  if (item.kind === 'set-board-auto-fill') {
    const keys = ['kind', 'enabled', 'expectedVersion'];
    checkedKeys(item, keys, keys);
    if (typeof item.enabled !== 'boolean' || typeof item.expectedVersion !== 'number' ||
      !Number.isSafeInteger(item.expectedVersion) || item.expectedVersion < 0 || item.expectedVersion === Number.MAX_SAFE_INTEGER)
      throw new Error('Invalid team Whiteboard operation.');
  } else if (item.kind === 'sync-board-cards' || item.kind === 'hide-cards') {
    const keys = item.kind === 'hide-cards' ? ['kind', 'cardIds', 'hidden'] : ['kind', 'cardIds'];
    checkedKeys(item, keys, keys);
    if (item.kind === 'hide-cards' && typeof item.hidden !== 'boolean') throw new Error('Invalid team Whiteboard operation.');
    if (!Array.isArray(item.cardIds) || !item.cardIds.length || item.cardIds.length > MAX_WHITEBOARD_NODES ||
      !item.cardIds.every(id => typeof id === 'string' && UUID.test(id)) || new Set(item.cardIds).size !== item.cardIds.length)
      throw new Error('Invalid team Whiteboard operation.');
  } else if (item.kind === 'create-column') checkedKeys(item, ['kind', 'title', 'x', 'y', 'boardId'], ['kind', 'title', 'x', 'y']);
  else if (item.kind === 'update-column' || item.kind === 'delete-column') {
    const required = ['kind', 'id', 'expectedUpdatedAt'];
    const fields = ['title', 'x', 'y'];
    checkedKeys(item, item.kind === 'update-column' ? [...required, ...fields] : required, required);
    if (typeof item.expectedUpdatedAt !== 'string' || !item.expectedUpdatedAt ||
      (item.kind === 'update-column' && !fields.some(field => item[field] !== undefined)))
      throw new Error('Invalid team Whiteboard operation.');
  } else if (item.kind === 'place-node') {
    const required = ['kind', 'id', 'expectedRevision', 'expectedBoardRevision', 'sectionId', 'x', 'y'];
    checkedKeys(item, required, required);
    if (!Number.isSafeInteger(item.expectedBoardRevision) || (item.expectedBoardRevision as number) < 0 ||
      !Number.isFinite(item.x) || !Number.isFinite(item.y)) throw new Error('Invalid team Whiteboard operation.');
  } else if (item.kind === 'create-node') checkedKeys(item,
    ['kind', 'title', 'description', 'x', 'y', 'width', 'height', 'shape', 'sectionId', 'boardId', 'subBoard'], ['kind', 'title', 'x', 'y']);
  else if (item.kind === 'update-node') {
    const fields = ['title', 'description', 'x', 'y', 'width', 'height', 'shape'];
    checkedKeys(item, ['kind', 'id', 'expectedRevision', ...fields, 'base'], ['kind', 'id', 'expectedRevision']);
    if (item.base !== undefined) {
      if (!item.base || typeof item.base !== 'object' || Array.isArray(item.base))
        throw new Error('Invalid team Whiteboard operation.');
      const base = item.base as Record<string, unknown>;
      const changed = fields.filter((field) => Object.hasOwn(item, field));
      if (!changed.length || Object.keys(base).length !== changed.length || changed.some((field) => !Object.hasOwn(base, field)))
        throw new Error('Invalid team Whiteboard operation.');
    }
  }
  else if (item.kind === 'delete-node' || item.kind === 'delete-edge') checkedKeys(item,
    ['kind', 'id', 'expectedRevision'], ['kind', 'id', 'expectedRevision']);
  else if (item.kind === 'delete-board' || item.kind === 'move-items') {
    const required = item.kind === 'delete-board' ? ['kind', 'id', 'expectedRevision', 'contents'] : ['kind', 'nodeIds', 'boardId', 'expected'];
    checkedKeys(item, item.kind === 'delete-board' ? required : [...required, 'sectionIds', 'lineIds', 'newBoard'], required);
    if (!checkedLevelOperation(item)) throw new Error('Invalid team Whiteboard operation.');
  } else if (item.kind === 'take-back') {
    checkedKeys(item, ['kind', 'id'], ['kind', 'id']);
    if (typeof item.id !== 'string' || !UUID.test(item.id)) throw new Error('Invalid team Whiteboard operation.');
  } else if (item.kind === 'create-edge') checkedKeys(item,
    ['kind', 'sourceId', 'targetId', 'label', 'lineStyle', 'endMarker'], ['kind', 'sourceId', 'targetId']);
  else if (item.kind === 'update-edge') checkedKeys(item,
    ['kind', 'id', 'expectedRevision', 'label', 'lineStyle', 'endMarker'], ['kind', 'id', 'expectedRevision']);
  else if (item.kind === 'change-set') {
    checkedKeys(item, ['kind', 'changes'], ['kind', 'changes']);
    if (Buffer.byteLength(JSON.stringify(item)) > MAX_WHITEBOARD_CHANGES_BYTES) throw new Error('Invalid team Whiteboard operation.');
    try { checkedWhiteboardChanges(item.changes); } catch { throw new Error('Invalid team Whiteboard operation.'); }
  } else throw new Error('Invalid team Whiteboard operation.');
  if ((item.kind === 'create-node' || item.kind === 'create-column') && !checkedLevel(item.boardId) || (item.subBoard !== undefined && item.subBoard !== true))
    throw new Error('Invalid team Whiteboard operation.');
  return item as TeamWhiteboardOperation;
}

/** The open cards that every member may see, far beyond the first page an older app asks for. */
const allBoardCards = (store: StudioStore, projectId: string) =>
  teamBoardSnapshot(store, projectId, undefined, MAX_FULL_TEAM_BOARD_CARDS);

function nodeResult(store: StudioStore, projectId: string, id: string): TeamWhiteboardNode {
  const value = whiteboardSnapshot(store, projectId).nodes.find((node) => node.id === id);
  const row = store.db.prepare('SELECT content_revision, plan_state FROM whiteboard_nodes WHERE id = ? AND project_id = ?')
    .get(id, projectId) as { content_revision: number; plan_state: 'draft' | 'accepted' } | undefined;
  if (!value || !row) throw new Error(CHANGED);
  if (value.reference?.kind === 'card') {
    const shared = allBoardCards(store, projectId);
    const cardId = value.reference.cardId;
    const card = shared.cards.find((item) => item.id === cardId);
    const columnName = shared.columns.find((item) => item.id === card?.columnId)?.name;
    return projectTeamNode({ ...value, title: card?.title ?? '[Karte im Team-Board nicht sichtbar]',
      linkedTask: card && columnName ? { cardId: card.id, columnId: card.columnId,
        columnName, archived: false } : null,
      revision: row.content_revision, planState: row.plan_state });
  }
  return projectTeamNode({ ...value, revision: row.content_revision, planState: row.plan_state });
}

function edgeResult(store: StudioStore, projectId: string, id: string): TeamWhiteboardEdge {
  const value = whiteboardSnapshot(store, projectId).edges.find((edge) => edge.id === id);
  const row = store.db.prepare('SELECT content_revision, plan_state FROM whiteboard_edges WHERE id = ? AND project_id = ?')
    .get(id, projectId) as { content_revision: number; plan_state: 'draft' | 'accepted' } | undefined;
  if (!value || !row) throw new Error(CHANGED);
  return { ...value, revision: row.content_revision, planState: row.plan_state };
}

/** `levels` is set by an app that knows sub-boards. */
export function readTeamWhiteboard(store: StudioStore, input: { credential: string;
  projectId: string; levels?: boolean }): TeamWhiteboardSnapshot {
  return store.db.transaction(() => {
    requireTeamProjectCapability(store.db, input.credential, input.projectId, 'read');
    const whole = projectWhiteboardSnapshot(store, input);
    return input.levels ? whole : olderTeamWhiteboard(whole);
  })();
}

export function flushTeamBoardAutoFill(store: StudioStore, policy: TeamBoardMaintenance): void {
  reconcileTeamBoardCards(store, policy, projectId => projectWhiteboardSnapshot(store, { projectId }));
}

// Only called during an authorized read or to enforce the same wire limits on a background write.
function projectWhiteboardSnapshot(store: StudioStore, input: { projectId: string }): TeamWhiteboardSnapshot {
  const board = whiteboardSnapshot(store, input.projectId);
  const sharedBoard = allBoardCards(store, input.projectId);
  const sharedCards = new Map(sharedBoard.cards.map((card) => [card.id, card]));
  const sharedColumns = new Map(sharedBoard.columns.map((column) => [column.id, column.name]));
  const nodeVersions = new Map((store.db.prepare('SELECT id, content_revision, plan_state FROM whiteboard_nodes WHERE project_id = ?')
    .all(input.projectId) as Array<{ id: string; content_revision: number; plan_state: 'draft' | 'accepted' }>).map((row) => [row.id, row]));
  const edgeVersions = new Map((store.db.prepare('SELECT id, content_revision, plan_state FROM whiteboard_edges WHERE project_id = ?')
    .all(input.projectId) as Array<{ id: string; content_revision: number; plan_state: 'draft' | 'accepted' }>).map((row) => [row.id, row]));
  if (store.db.prepare('SELECT 1 FROM whiteboard_free_lines WHERE project_id = ? LIMIT 1 OFFSET ?')
    .get(input.projectId, MAX_WHITEBOARD_FREE_LINES)) throw new Error('Whiteboard snapshot is too large for team preview.');
  const result = checkedTeamWhiteboardProjection({ projectId: input.projectId, revision: revision(store, input.projectId),
    columnsEnabled: true, boardMapEnabled: true, changeSetsEnabled: true, cardBoxesEnabled: true, columnSetsEnabled: true, boardSetsEnabled: true, levelsEnabled: true, boardAutoFill: teamBoardAutoFill(store.db, input.projectId),
    cardInbox: teamCardInbox(store, input.projectId, sharedBoard, board.nodes),
    sections: board.sections ?? [], lines: whiteboardFreeLines(store, input.projectId),
    nodes: board.nodes.map((node) => {
      const linked = node.reference?.kind === 'card' ? sharedCards.get(node.reference.cardId) : null;
      return { ...node,
        title: node.reference?.kind === 'card' ? linked?.title ?? '[Karte im Team-Board nicht sichtbar]' : node.title,
        linkedTask: node.reference?.kind === 'card' && linked ? {
          cardId: linked.id, columnId: linked.columnId,
          columnName: sharedColumns.get(linked.columnId) ?? '[Spalte nicht sichtbar]', archived: false,
        } : null,
        revision: nodeVersions.get(node.id)?.content_revision ?? 0,
        planState: nodeVersions.get(node.id)?.plan_state ?? 'accepted' as const };
    }),
    edges: board.edges.map((edge) => ({ ...edge, revision: edgeVersions.get(edge.id)?.content_revision ?? 0,
      planState: edgeVersions.get(edge.id)?.plan_state ?? 'accepted' as const })) });
  if (Buffer.byteLength(JSON.stringify(result)) > MAX_SNAPSHOT_BYTES)
    throw new Error('Whiteboard snapshot is too large for team preview.');
  return result;
}

/** Placement depends on the entire stack. Independent text edits still commute across IDs. */
export function applyTeamWhiteboardMutation(store: StudioStore, input: { credential: string;
  projectId: string; mutationId: string; operation: unknown }): TeamWhiteboardMutationResult {
  if (!UUID.test(input.projectId) || !UUID.test(input.mutationId)) throw new Error('Invalid team Whiteboard operation.');
  const operation = checkedOperation(input.operation);
  const operationHash = digest(operation);
  let keep: (() => void) | undefined;
  const run = store.db.transaction((): TeamWhiteboardMutationResult => {
    const actor = requireTeamProjectCapability(store.db, input.credential, input.projectId, 'edit_draft');
    if (operation.kind === 'set-board-auto-fill') promotionActor(store, input.credential, input.projectId);
    const old = store.db.prepare(`SELECT actor_id, project_id, operation_hash, result_json
      FROM team_whiteboard_commands WHERE workspace_id = ? AND mutation_id = ?`)
      .get(actor.workspaceId, input.mutationId) as CommandRow | undefined;
    if (old) {
      if (old.actor_id !== actor.id || old.project_id !== input.projectId || old.operation_hash !== operationHash)
        throw new Error('Team Whiteboard mutation ID was already used for another operation.');
      const saved = JSON.parse(old.result_json) as TeamWhiteboardMutationResult;
      return { ...saved, ...(saved.node && { node: projectTeamNode(saved.node) }), repeated: true };
    }
    const { projectId } = input;
    const before = revision(store, projectId);
    const write = columnWrite(store, projectId, actor);
    const scope = { memberId: actor.id, projectId, mutationId: input.mutationId };
    let result: Omit<TeamWhiteboardMutationResult, 'projectId' | 'revision' | 'repeated'> = {};
    if (operation.kind === 'set-board-auto-fill') {
      setTeamBoardAutoFill(store.db, projectId, operation.enabled, operation.expectedVersion);
    } else if (operation.kind === 'sync-board-cards') {
      // Only accept IDs from the current shared projection. Never fall back to
      // local cards, client titles or a focused card outside the visible slice.
      const visible = allBoardCards(store, projectId);
      const requested = new Set(operation.cardIds);
      const cards = visible.cards.filter(card => requested.has(card.id));
      if (cards.length !== requested.size) throw new Error(CHANGED);
      const board = whiteboardSnapshot(store, projectId);
      const preview = teamWhiteboardCardPreview(projectId, { columns: visible.columns, cards }, board.nodes);
      result = placeWhiteboardCards(store, projectId, board, preview);
      // Roll the entire batch back if the new projection exceeds the wire limit.
      if (result.added) readTeamWhiteboard(store, { credential: input.credential, projectId });
    } else if (operation.kind === 'hide-cards') {
      hideTeamCards(store, projectId, operation, allBoardCards(store, projectId), CHANGED);
      result = { changed: operation.cardIds.length };
    } else if (operation.kind === 'change-set') {
      const apply = () => applyWhiteboardChanges(store, { projectId, changes: operation.changes }, { write,
        node: id => objectRevision(store, 'whiteboard_nodes', projectId, id, 0, true, true),
        edge: id => objectRevision(store, 'whiteboard_edges', projectId, id, 0, true),
        section: id => requireColumn(store, projectId, id) });
      try {
        // The app of a member cannot remove a column or a sub-board together with its boxes, or bring it back under the same ID.
        if (bringsPlace(operation.changes)) ({ keep } = observeTeamCommand(store, scope, apply));
        else apply();
      } catch (error) {
        const { message } = error as Error;
        // Work accepted since the proposal is a newer state too.
        if (message === WHITEBOARD_CHANGES_CONFLICT || message === ACCEPTED) throw new Error(CHANGED);
        throw message === WHITEBOARD_CHANGES_UNSUPPORTED ? new Error('Invalid team Whiteboard operation.') : error;
      }
      result = { changed: operation.changes.length };
      if (operation.changes.some(change => change.kind === 'create-node' || change.kind === 'create-section')) readTeamWhiteboard(store, { credential: input.credential, projectId });
    } else if (operation.kind === 'create-column') {
      requireLevel(store, projectId, operation.boardId);
      result = { section: createWhiteboardSection(store, { projectId, ...operation, layout: 'column' }, 'team') };
    } else if (operation.kind === 'update-column' || operation.kind === 'delete-column') {
      requireColumn(store, projectId, operation.id, operation.expectedUpdatedAt);
      if (operation.kind === 'update-column') {
        result = { section: updateWhiteboardSection(store, { projectId, ...operation }, write) };
      } else {
        deleteWhiteboardSection(store, { projectId, id: operation.id }, write);
        result = { deletedId: operation.id };
      }
    } else if (operation.kind === 'place-node') {
      if (operation.expectedBoardRevision !== before) throw new Error(CHANGED);
      objectRevision(store, 'whiteboard_nodes', projectId, operation.id, operation.expectedRevision, false, true);
      const source = store.db.prepare('SELECT section_id FROM whiteboard_nodes WHERE project_id = ? AND id = ?')
        .get(projectId, operation.id) as { section_id: string | null };
      if (source.section_id !== null) requireColumn(store, projectId, source.section_id);
      if (operation.sectionId !== null) requireColumn(store, projectId, operation.sectionId);
      updateWhiteboardNode(store, { projectId, ...operation }, write);
      result = { node: nodeResult(store, projectId, operation.id) };
    } else if (operation.kind === 'create-node') {
      requireLevel(store, projectId, operation.boardId);
      if (operation.sectionId !== undefined) requireColumn(store, projectId, operation.sectionId);
      const created = createWhiteboardNode(store, { projectId, ...operation, reference: null, planState: 'draft' },
        { ...write, append: true });
      result = { node: nodeResult(store, input.projectId, created.id) };
    } else if (operation.kind === 'update-node') {
      objectRevision(store, 'whiteboard_nodes', input.projectId, operation.id, operation.expectedRevision, Boolean(operation.base), Boolean(operation.base));
      if (operation.base) {
        // A stale client may write only fields that still equal the values it read.
        // Untouched fields keep the latest host values inside this transaction.
        const current = nodeResult(store, input.projectId, operation.id);
        for (const field of Object.keys(operation.base) as Array<keyof typeof operation.base>) {
          if (!Object.is(current[field], operation.base[field])) throw new Error(CHANGED);
        }
      }
      const linked = store.db.prepare(`SELECT n.card_id, s.team_column FROM whiteboard_nodes n
        LEFT JOIN whiteboard_sections s ON s.id = n.section_id AND s.project_id = n.project_id
        WHERE n.id = ? AND n.project_id = ?`)
        .get(operation.id, projectId) as { card_id: string | null; team_column: number | null };
      if (linked.team_column && (operation.x !== undefined || operation.y !== undefined)) throw new Error(CHANGED);
      if (linked.card_id && ['title', 'description', 'shape'].some((key) => Object.hasOwn(operation, key)))
        throw new Error('Linked task content must be edited through the card.');
      updateWhiteboardNode(store, { projectId, ...operation }, write);
      result = { node: nodeResult(store, input.projectId, operation.id) };
    } else if (operation.kind === 'delete-node') {
      objectRevision(store, 'whiteboard_nodes', input.projectId, operation.id, operation.expectedRevision);
      const linked = store.db.prepare('SELECT card_id FROM whiteboard_nodes WHERE id = ? AND project_id = ?')
        .get(operation.id, input.projectId) as { card_id: string | null };
      const linkedEdge = store.db.prepare(`SELECT 1 FROM whiteboard_edges edge
        LEFT JOIN whiteboard_edge_cards link ON link.edge_id = edge.id
        WHERE edge.project_id = ? AND (edge.source_id = ? OR edge.target_id = ?)
        AND (link.edge_id IS NOT NULL OR edge.plan_state = 'accepted') LIMIT 1`)
        .get(input.projectId, operation.id, operation.id);
      if (linked.card_id || linkedEdge)
        throw new Error(LINKED);
      deleteWhiteboardNode(store, { projectId, id: operation.id }, write);
      result = { deletedId: operation.id };
    } else if (operation.kind === 'delete-board') {
      objectRevision(store, 'whiteboard_nodes', projectId, operation.id, operation.expectedRevision, false, true);
      ({ keep } = observeTeamCommand(store, scope, () =>
        deleteTeamBoard(store, projectId, operation, { changed: CHANGED, accepted: ACCEPTED, attachment: LOCAL, linked: LINKED, reviewer: write.reviews, write })));
      result = { deletedId: operation.id };
    } else if (operation.kind === 'move-items') {
      const moved = observeTeamCommand(store, scope, () => moveWhiteboardItems(store, { projectId, ...operation }, { changed: CHANGED, write,
        edge: edge => { if (edge.planState !== 'draft' && !write.reviews()) throw new Error(ACCEPTED); } }));
      result = { changed: moved.result };
      keep = moved.keep;
    } else if (operation.kind === 'take-back') {
      ({ keep } = takeBackTeamCommand(store, scope, operation.id, { changed: CHANGED, accepted: ACCEPTED, write }));
      // What returns may not fit beside the work that has been added since.
      readTeamWhiteboard(store, { credential: input.credential, projectId, levels: true });
    } else if (operation.kind === 'create-edge') {
      const created = createWhiteboardEdge(store, { projectId: input.projectId, ...operation, planState: 'draft' });
      result = { edge: edgeResult(store, input.projectId, created.id) };
    } else if (operation.kind === 'update-edge') {
      objectRevision(store, 'whiteboard_edges', input.projectId, operation.id, operation.expectedRevision);
      if (store.db.prepare('SELECT 1 FROM whiteboard_edge_cards WHERE edge_id = ?').get(operation.id))
        throw new Error('Linked task connections cannot be changed through a Whiteboard draft edit.');
      updateWhiteboardEdge(store, { projectId: input.projectId, ...operation });
      result = { edge: edgeResult(store, input.projectId, operation.id) };
    } else {
      objectRevision(store, 'whiteboard_edges', input.projectId, operation.id, operation.expectedRevision);
      if (store.db.prepare('SELECT 1 FROM whiteboard_edge_cards WHERE edge_id = ?').get(operation.id))
        throw new Error('Linked task connections cannot be deleted through a Whiteboard draft edit.');
      deleteWhiteboardEdge(store, { projectId: input.projectId, id: operation.id });
      result = { deletedId: operation.id };
    }
    // Triggers count each changed row for host-local writes. Inside this immediate transaction
    // expose one revision per command, even for an empty column or a multi-node reflow.
    const saved: TeamWhiteboardMutationResult = { projectId, revision: result.added === 0 ? before : before + 1, repeated: false, ...result };
    store.db.prepare(`INSERT INTO team_whiteboard_state (project_id, revision) VALUES (?, ?)
      ON CONFLICT(project_id) DO UPDATE SET revision = excluded.revision`).run(projectId, saved.revision);
    store.db.prepare(`INSERT INTO team_whiteboard_commands
      (workspace_id, mutation_id, actor_id, project_id, operation_hash, result_json, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)`).run(actor.workspaceId, input.mutationId, actor.id, input.projectId,
        operationHash, JSON.stringify(saved), new Date().toISOString());
    return saved;
  });
  try {
    const saved = run.immediate();
    keep?.();
    return saved;
  } catch (error) {
    // Someone moved one of the boxes to another level in the meantime.
    throw (error as Error).message === ACROSS_LEVELS ? new Error(CHANGED) : error;
  }
}

function promotionActor(store: StudioStore, credential: string, projectId: string) {
  const actor = requireTeamProjectCapability(store.db, credential, projectId, 'accept_plan');
  if (actor.role !== 'owner' && actor.role !== 'admin')
    throw new Error('Only a project owner or admin may accept a Whiteboard plan.');
  return actor;
}

function promotionPreview(store: StudioStore, input: { workspaceId: string; projectId: string; nodeId: string;
  targetColumnId: string; existingCardId?: string | null }): TeamWhiteboardPromotionPreview {
  if (![input.projectId, input.nodeId, input.targetColumnId].every((value) => UUID.test(value)))
    throw new Error('Invalid Whiteboard promotion.');
  if (input.existingCardId != null && !UUID.test(input.existingCardId))
    throw new Error('Invalid Whiteboard promotion.');
  const column = store.column(input.targetColumnId);
  if (column.projectId !== input.projectId) throw new Error('Whiteboard target column belongs to another project.');
  let card = null as ReturnType<StudioStore['card']> | null;
  if (input.existingCardId) {
    try { card = store.card(input.existingCardId); }
    catch { throw new Error(CHANGED); }
  }
  if (card && card.projectId !== input.projectId) throw new Error('Linked card belongs to another project.');
  if (card && card.columnId !== column.id) throw new Error(CHANGED);
  const sharedBoard = allBoardCards(store, input.projectId);
  const sharedCard = card ? sharedBoard.cards.find((item) => item.id === card.id) : null;
  if (card && !sharedCard) throw new Error('Card is unavailable in the shared Board excerpt.');
  const sharedColumn = sharedBoard.columns.find((item) => item.id === column.id);
  if (!sharedColumn) throw new Error(CHANGED);
  if (!card && column.autoStart) throw new Error('Choose a column without automatic agent start.');
  if (!card && store.projectQueue(input.projectId).state === 'running')
    throw new Error('Pause the project queue before promoting a Whiteboard draft.');
  const node = whiteboardSnapshot(store, input.projectId).nodes.find((value) => value.id === input.nodeId);
  const row = store.db.prepare('SELECT content_revision, plan_state, card_id FROM whiteboard_nodes WHERE id = ? AND project_id = ?')
    .get(input.nodeId, input.projectId) as { content_revision: number; plan_state: string; card_id: string | null } | undefined;
  if (!node || !row || row.plan_state !== 'draft' || row.card_id ||
    (node.shape !== 'card' && node.shape !== 'step') || node.reference || localWhiteboardAttachment(node))
    throw new Error('Only an unlinked draft task or step can be promoted.');
  const sourceRevision = row.content_revision;
  const title = node.title;
  const description = node.description;
  const details = { projectId: input.projectId, nodeId: input.nodeId, sourceRevision,
    targetColumnId: input.targetColumnId, mode: card ? 'link' as const : 'create' as const,
    cardId: card?.id ?? null, cardTitle: sharedCard?.title ?? title,
    columnName: sharedColumn.name, archived: Boolean(card?.archivedAt), title, description };
  return { ...details,
    previewToken: digest({ workspaceId: input.workspaceId, ...details,
      cardUpdatedAt: card?.updatedAt ?? null, cardArchivedAt: card?.archivedAt ?? null,
      cardTitle: card?.title ?? null, cardDescription: card?.description ?? null,
      columnAutoStart: card ? null : column.autoStart,
      queueState: card ? null : store.projectQueue(input.projectId).state,
      planState: row.plan_state }) };
}

/** Preview is a versioned consent snapshot; no task exists until the distinct accept call. */
export function previewTeamWhiteboardPromotion(store: StudioStore, input: { credential: string;
  projectId: string; nodeId: string; targetColumnId: string; existingCardId?: string | null }): TeamWhiteboardPromotionPreview {
  return store.db.transaction(() => {
    const actor = promotionActor(store, input.credential, input.projectId);
    return promotionPreview(store, { ...input, workspaceId: actor.workspaceId });
  })();
}

/** A member may inspect the exact source to propose, without receiving acceptance rights. */
export function previewTeamPlanRequest(store: StudioStore, input: { credential: string;
  projectId: string; nodeId: string; targetColumnId: string; existingCardId?: string | null }): TeamWhiteboardPromotionPreview {
  return store.db.transaction(() => {
    const actor = requireTeamProjectCapability(store.db, input.credential, input.projectId, 'propose_plan');
    return promotionPreview(store, { ...input, workspaceId: actor.workspaceId });
  })();
}

/** A repeated accept returns the original card, even after a network reply was lost. */
export function acceptTeamWhiteboardPromotion(store: StudioStore, input: { credential: string;
  projectId: string; nodeId: string; targetColumnId: string; previewToken: string;
  mutationId: string; existingCardId?: string | null }): TeamWhiteboardPromotionResult {
  if (!UUID.test(input.mutationId) || typeof input.previewToken !== 'string' ||
    !/^[0-9a-f]{64}$/.test(input.previewToken) ||
    (input.existingCardId != null && !UUID.test(input.existingCardId))) throw new Error('Invalid Whiteboard promotion.');
  return store.db.transaction(() => {
    const actor = promotionActor(store, input.credential, input.projectId);
    const previous = store.db.prepare(`SELECT actor_id, project_id, node_id, target_column_id,
      existing_card_id, card_id, preview_token
      FROM team_whiteboard_promotions WHERE workspace_id = ? AND mutation_id = ?`)
      .get(actor.workspaceId, input.mutationId) as { actor_id: string; project_id: string;
        node_id: string; target_column_id: string; existing_card_id: string | null;
        card_id: string; preview_token: string } | undefined;
    if (previous) {
      if (previous.actor_id !== actor.id || previous.project_id !== input.projectId ||
        previous.node_id !== input.nodeId || previous.target_column_id !== input.targetColumnId ||
        previous.preview_token !== input.previewToken || previous.existing_card_id !== (input.existingCardId ?? null))
        throw new Error('Whiteboard promotion ID was already used for another action.');
      return { projectId: input.projectId, nodeId: input.nodeId, cardId: previous.card_id,
        revision: revision(store, input.projectId), repeated: true };
    }
    let preview: TeamWhiteboardPromotionPreview;
    try { preview = promotionPreview(store, { ...input, workspaceId: actor.workspaceId }); }
    catch (error) {
      if (error instanceof Error && ['Only an unlinked draft task or step can be promoted.',
        'Column not found', 'Whiteboard target column belongs to another project.'].includes(error.message))
        throw new Error(CHANGED);
      throw error;
    }
    if (preview.previewToken !== input.previewToken) throw new Error(CHANGED);
    if (store.db.prepare(`SELECT 1 FROM team_plan_bundles WHERE project_id = ? AND status = 'pending'
      AND (source_node_id = ? OR target_node_id = ?)`)
      .get(input.projectId, input.nodeId, input.nodeId))
      throw new Error('A plan bundle for this box is already pending.');
    if (!preview.cardId && store.projectQueue(input.projectId).state === 'running')
      throw new Error('Pause the project queue before promoting a Whiteboard draft.');
    const card = preview.cardId ? store.card(preview.cardId) : store.createCard({
      projectId: input.projectId, columnId: input.targetColumnId,
      title: preview.title, description: preview.description });
    store.db.prepare(`UPDATE whiteboard_nodes SET plan_state = 'accepted', reference_kind = 'card', card_id = ?,
      content_revision = content_revision + 1, updated_at = ? WHERE id = ? AND project_id = ? AND plan_state = 'draft'`)
      .run(card.id, new Date().toISOString(), input.nodeId, input.projectId);
    store.db.prepare(`INSERT INTO team_whiteboard_promotions
      (workspace_id, mutation_id, actor_id, project_id, node_id, target_column_id,
      existing_card_id, card_id, preview_token, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(actor.workspaceId, input.mutationId, actor.id,
        input.projectId, input.nodeId, input.targetColumnId, input.existingCardId ?? null,
        card.id, input.previewToken, new Date().toISOString());
    return { projectId: input.projectId, nodeId: input.nodeId, cardId: card.id,
      revision: revision(store, input.projectId), repeated: false };
  }).immediate();
}

type PlanRequestRow = {
  id: string; project_id: string; node_id: string; source_revision: number;
  target_column_id: string; existing_card_id: string | null;
  title: string; description: string; preview_token: string;
  requester_id: string; requester_name: string; status: TeamPlanRequest['status']; created_at: string;
  decided_by_id: string | null; decided_by_name: string | null; decided_at: string | null;
  reason: string | null; card_id: string | null; request_mutation_id: string;
  decision_mutation_id: string | null; decision: 'approve' | 'reject' | null;
};

const REQUEST_SELECT = `SELECT request.*, requester.display_name AS requester_name,
  decider.display_name AS decided_by_name FROM team_plan_requests request
  JOIN team_members requester ON requester.id = request.requester_id
  LEFT JOIN team_members decider ON decider.id = request.decided_by_id`;

function planRequest(row: PlanRequestRow): TeamPlanRequest {
  return { id: row.id, requestMutationId: row.request_mutation_id,
    projectId: row.project_id, nodeId: row.node_id,
    sourceRevision: row.source_revision, targetColumnId: row.target_column_id,
    existingCardId: row.existing_card_id, previewToken: row.preview_token,
    title: row.title, description: row.description, requesterId: row.requester_id,
    requesterName: row.requester_name, status: row.status, createdAt: row.created_at,
    decidedById: row.decided_by_id, decidedByName: row.decided_by_name,
    decidedAt: row.decided_at, reason: row.reason, cardId: row.card_id };
}

function bumpPlanRevision(store: StudioStore, projectId: string): void {
  store.db.prepare(`INSERT INTO team_whiteboard_state (project_id, revision) VALUES (?, 1)
    ON CONFLICT(project_id) DO UPDATE SET revision = revision + 1`).run(projectId);
}

/** Admins see the project queue; other members can inspect only their own requests. */
export function listTeamPlanRequests(store: StudioStore, input: { credential: string; projectId: string }): TeamPlanRequest[] {
  return store.db.transaction(() => {
    const actor = requireTeamProjectCapability(store.db, input.credential, input.projectId, 'read');
    const mayReview = (actor.role === 'owner' || actor.role === 'admin') &&
      teamMemberHasProjectCapability(store.db, actor.id, input.projectId, 'accept_plan');
    const rows = store.db.prepare(`${REQUEST_SELECT}
      WHERE request.project_id = ? AND request.workspace_id = ? ${mayReview ? '' : 'AND request.requester_id = ?'}
      ORDER BY (request.status = 'pending') DESC, request.created_at DESC, request.id DESC LIMIT 100`)
      .all(input.projectId, actor.workspaceId, ...(mayReview ? [] : [actor.id])) as PlanRequestRow[];
    return rows.map(planRequest);
  })();
}

/** Submission freezes the exact task-box contents but makes no accepted business change. */
export function submitTeamPlanRequest(store: StudioStore, input: { credential: string;
  projectId: string; nodeId: string; targetColumnId: string; sourceRevision: number;
  previewToken: string; mutationId: string; existingCardId?: string | null }): TeamPlanRequestResult {
  if (![input.projectId, input.nodeId, input.targetColumnId, input.mutationId].every((value) => UUID.test(value)))
    throw new Error('Invalid team plan request.');
  if (!Number.isSafeInteger(input.sourceRevision) || input.sourceRevision < 0 ||
    typeof input.previewToken !== 'string' || !/^[0-9a-f]{64}$/.test(input.previewToken) ||
    (input.existingCardId != null && !UUID.test(input.existingCardId)))
    throw new Error('Invalid team plan request.');
  return store.db.transaction(() => {
    const actor = requireTeamProjectCapability(store.db, input.credential, input.projectId, 'propose_plan');
    const previous = store.db.prepare(`${REQUEST_SELECT}
      WHERE request.workspace_id = ? AND request.request_mutation_id = ?`)
      .get(actor.workspaceId, input.mutationId) as PlanRequestRow | undefined;
    if (previous) {
      if (previous.requester_id !== actor.id || previous.project_id !== input.projectId ||
        previous.node_id !== input.nodeId || previous.target_column_id !== input.targetColumnId ||
        previous.source_revision !== input.sourceRevision || previous.preview_token !== input.previewToken ||
        previous.existing_card_id !== (input.existingCardId ?? null))
        throw new Error('Team plan request ID was already used for another proposal.');
      return { request: planRequest(previous), repeated: true };
    }
    const existing = store.db.prepare(`SELECT 1 FROM team_plan_requests
      WHERE project_id = ? AND node_id = ? AND status = 'pending'`)
      .get(input.projectId, input.nodeId);
    if (existing) throw new Error('A plan request for this box is already pending.');
    if (store.db.prepare(`SELECT 1 FROM team_plan_bundles WHERE project_id = ? AND status = 'pending'
      AND (source_node_id = ? OR target_node_id = ?)`)
      .get(input.projectId, input.nodeId, input.nodeId))
      throw new Error('A plan bundle for this box is already pending.');
    const preview = promotionPreview(store, { ...input, workspaceId: actor.workspaceId });
    if (preview.sourceRevision !== input.sourceRevision || preview.previewToken !== input.previewToken)
      throw new Error(CHANGED);
    const id = randomUUID();
    const createdAt = new Date().toISOString();
    store.db.prepare(`INSERT INTO team_plan_requests (id, workspace_id, project_id, node_id,
      source_revision, target_column_id, existing_card_id, title, description, preview_token, requester_id,
      request_mutation_id, status, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?)`).run(id, actor.workspaceId,
        input.projectId, input.nodeId, preview.sourceRevision, input.targetColumnId,
        input.existingCardId ?? null,
        preview.title, preview.description, preview.previewToken, actor.id, input.mutationId, createdAt);
    bumpPlanRevision(store, input.projectId);
    const saved = store.db.prepare(`${REQUEST_SELECT} WHERE request.id = ?`).get(id) as PlanRequestRow;
    return { request: planRequest(saved), repeated: false };
  }).immediate();
}

/** The decision and promotion commit atomically; stale sources and revoked requesters cannot be approved. */
export function decideTeamPlanRequest(store: StudioStore, input: { credential: string; projectId: string;
  requestId: string; decision: 'approve' | 'reject'; reason: string; mutationId: string }): TeamPlanRequestResult {
  if (![input.projectId, input.requestId, input.mutationId].every((value) => UUID.test(value)) ||
    !['approve', 'reject'].includes(input.decision) || typeof input.reason !== 'string' ||
    (input.decision === 'reject' && !input.reason.trim()) || input.reason.length > 1000)
    throw new Error('Invalid team plan decision.');
  const reason = input.reason.trim();
  return store.db.transaction(() => {
    const actor = promotionActor(store, input.credential, input.projectId);
    const used = store.db.prepare(`${REQUEST_SELECT}
      WHERE request.workspace_id = ? AND request.decision_mutation_id = ?`)
      .get(actor.workspaceId, input.mutationId) as PlanRequestRow | undefined;
    if (used) {
      if (used.id !== input.requestId || used.decided_by_id !== actor.id || used.decision !== input.decision ||
        used.reason !== (reason || null)) throw new Error('Team plan decision ID was already used for another action.');
      return { request: planRequest(used), repeated: true };
    }
    const row = store.db.prepare(`${REQUEST_SELECT}
      WHERE request.id = ? AND request.workspace_id = ? AND request.project_id = ?`)
      .get(input.requestId, actor.workspaceId, input.projectId) as PlanRequestRow | undefined;
    if (!row) throw new Error('Team plan request not found.');
    if (row.status !== 'pending') throw new Error('Team plan request has already been decided.');
    let cardId: string | null = null;
    if (input.decision === 'approve') {
      if (!teamMemberHasProjectCapability(store.db, row.requester_id, input.projectId, 'propose_plan'))
        throw new Error('Team plan requester no longer has project access.');
      let current: TeamWhiteboardPromotionPreview;
      try { current = promotionPreview(store, { workspaceId: actor.workspaceId,
        projectId: input.projectId, nodeId: row.node_id, targetColumnId: row.target_column_id,
        existingCardId: row.existing_card_id }); }
      catch { throw new Error(CHANGED); }
      // Requests saved before the create/link preview upgrade used a smaller token.
      // Keep those pending create requests approvable only when their original
      // source still matches; promotionPreview above still enforces current
      // column, queue and project safety before the new token is accepted.
      const legacyCreateToken = row.existing_card_id === null ? digest({
        workspaceId: actor.workspaceId, projectId: input.projectId, nodeId: row.node_id,
        sourceRevision: current.sourceRevision, targetColumnId: row.target_column_id,
        title: current.title, description: current.description, planState: 'draft',
      }) : null;
      if (current.sourceRevision !== row.source_revision ||
        current.title !== row.title || current.description !== row.description ||
        (current.previewToken !== row.preview_token && legacyCreateToken !== row.preview_token))
        throw new Error(CHANGED);
      const promoted = acceptTeamWhiteboardPromotion(store, { credential: input.credential,
        projectId: input.projectId, nodeId: row.node_id, targetColumnId: row.target_column_id,
        previewToken: current.previewToken, mutationId: input.mutationId,
        existingCardId: row.existing_card_id });
      cardId = promoted.cardId;
    }
    store.db.prepare(`UPDATE team_plan_requests SET status = ?, decided_by_id = ?, decided_at = ?,
      reason = ?, decision = ?, decision_mutation_id = ?, card_id = ? WHERE id = ? AND status = 'pending'`)
      .run(input.decision === 'approve' ? 'approved' : 'rejected', actor.id,
        new Date().toISOString(), reason || null, input.decision, input.mutationId, cardId, input.requestId);
    bumpPlanRevision(store, input.projectId);
    const saved = store.db.prepare(`${REQUEST_SELECT} WHERE request.id = ?`).get(input.requestId) as PlanRequestRow;
    return { request: planRequest(saved), repeated: false };
  }).immediate();
}

type BundleRow = {
  id: string; workspace_id: string; project_id: string; source_node_id: string; target_node_id: string;
  edge_id: string; preview_json: string; preview_token: string; requester_id: string;
  requester_name: string; request_mutation_id: string; request_kind: 'proposal' | 'direct';
  status: TeamPlanBundleRequest['status']; created_at: string; decided_by_id: string | null;
  decided_by_name: string | null; decided_at: string | null; reason: string | null;
  decision: 'approve' | 'reject' | null; decision_mutation_id: string | null;
  source_card_id: string | null; target_card_id: string | null;
};

const BUNDLE_SELECT = `SELECT bundle.*, requester.display_name AS requester_name,
  decider.display_name AS decided_by_name FROM team_plan_bundles bundle
  JOIN team_members requester ON requester.id = bundle.requester_id
  LEFT JOIN team_members decider ON decider.id = bundle.decided_by_id`;

function checkedBundleInput(input: unknown): TeamPlanBundleInput {
  if (!input || typeof input !== 'object') throw new Error('Invalid team plan bundle.');
  const value = input as Record<string, unknown>;
  if (!['sourceNodeId', 'targetNodeId', 'edgeId', 'sourceColumnId', 'targetColumnId']
    .every((key) => typeof value[key] === 'string' && UUID.test(value[key] as string)) ||
    ['sourceExistingCardId', 'targetExistingCardId'].some((key) =>
      value[key] != null && (typeof value[key] !== 'string' || !UUID.test(value[key] as string))) ||
    value.sourceNodeId === value.targetNodeId ||
    (value.sourceExistingCardId && value.sourceExistingCardId === value.targetExistingCardId) ||
    ((value.sourceExistingCardId || value.targetExistingCardId) && value.dependency !== 'none') ||
    !['none', 'source-before-target', 'target-before-source'].includes(String(value.dependency)))
    throw new Error('Invalid team plan bundle.');
  return { sourceNodeId: value.sourceNodeId as string, targetNodeId: value.targetNodeId as string,
    edgeId: value.edgeId as string, sourceColumnId: value.sourceColumnId as string,
    targetColumnId: value.targetColumnId as string,
    ...(value.sourceExistingCardId ? { sourceExistingCardId: value.sourceExistingCardId as string } : {}),
    ...(value.targetExistingCardId ? { targetExistingCardId: value.targetExistingCardId as string } : {}),
    dependency: value.dependency as TeamPlanBundleInput['dependency'] };
}

function bundleRequest(row: BundleRow): TeamPlanBundleRequest {
  return { id: row.id, requestMutationId: row.request_mutation_id, projectId: row.project_id,
    preview: JSON.parse(row.preview_json) as TeamPlanBundlePreview,
    requesterId: row.requester_id, requesterName: row.requester_name,
    status: row.status, createdAt: row.created_at, decidedById: row.decided_by_id,
    decidedByName: row.decided_by_name, decidedAt: row.decided_at, reason: row.reason,
    sourceCardId: row.source_card_id, targetCardId: row.target_card_id };
}

function bundlePreview(store: StudioStore, workspaceId: string, projectId: string,
  input: TeamPlanBundleInput): TeamPlanBundlePreview {
  const selected = checkedBundleInput(input);
  const source = promotionPreview(store, { workspaceId, projectId,
    nodeId: selected.sourceNodeId, targetColumnId: selected.sourceColumnId,
    existingCardId: selected.sourceExistingCardId });
  const target = promotionPreview(store, { workspaceId, projectId,
    nodeId: selected.targetNodeId, targetColumnId: selected.targetColumnId,
    existingCardId: selected.targetExistingCardId });
  const edge = store.db.prepare(`SELECT id, source_id, target_id, label, content_revision, plan_state
    FROM whiteboard_edges WHERE id = ? AND project_id = ?`).get(input.edgeId, projectId) as
    { id: string; source_id: string; target_id: string; label: string;
      content_revision: number; plan_state: string } | undefined;
  if (!edge || edge.plan_state !== 'draft' || edge.source_id !== input.sourceNodeId ||
    edge.target_id !== input.targetNodeId ||
    store.db.prepare('SELECT 1 FROM whiteboard_edge_cards WHERE edge_id = ?').get(input.edgeId))
    throw new Error('Only a draft connection between the selected task boxes can be proposed.');
  const preview = { ...selected, projectId,
    source: { nodeId: source.nodeId, revision: source.sourceRevision, title: source.title,
      description: source.description, targetColumnId: source.targetColumnId,
      ...(source.cardId ? { cardId: source.cardId, cardTitle: source.cardTitle,
        columnName: source.columnName } : {}) },
    target: { nodeId: target.nodeId, revision: target.sourceRevision, title: target.title,
      description: target.description, targetColumnId: target.targetColumnId,
      ...(target.cardId ? { cardId: target.cardId, cardTitle: target.cardTitle,
        columnName: target.columnName } : {}) },
    edge: { id: edge.id, revision: edge.content_revision, sourceId: edge.source_id,
      targetId: edge.target_id, label: edge.label } };
  return { ...preview, previewToken: digest({ workspaceId, ...preview,
    ...(source.cardId || target.cardId ? { sourcePromotionToken: source.previewToken,
      targetPromotionToken: target.previewToken } : {}) }) };
}

function matchingBundle(row: BundleRow, actorId: string, projectId: string,
  input: TeamPlanBundleInput, token: string, kind: BundleRow['request_kind']): boolean {
  const saved = bundleRequest(row).preview;
  return row.requester_id === actorId && row.project_id === projectId && row.request_kind === kind &&
    row.preview_token === token &&
    ['sourceNodeId', 'targetNodeId', 'edgeId', 'sourceColumnId', 'targetColumnId', 'dependency',
      'sourceExistingCardId', 'targetExistingCardId']
      .every((key) => (saved[key as keyof TeamPlanBundleInput] ?? null) ===
        (input[key as keyof TeamPlanBundleInput] ?? null));
}

function assertNoPendingPlan(store: StudioStore, projectId: string, sourceId: string, targetId: string): void {
  if (store.db.prepare(`SELECT 1 FROM team_plan_requests WHERE project_id = ? AND status = 'pending'
    AND node_id IN (?, ?)`).get(projectId, sourceId, targetId) ||
    store.db.prepare(`SELECT 1 FROM team_plan_bundles WHERE project_id = ? AND status = 'pending'
      AND (source_node_id IN (?, ?) OR target_node_id IN (?, ?))`)
      .get(projectId, sourceId, targetId, sourceId, targetId))
    throw new Error('A plan request for a selected box is already pending.');
}

function promoteBundle(store: StudioStore, preview: TeamPlanBundlePreview):
  { sourceCardId: string; targetCardId: string } {
  if (store.projectQueue(preview.projectId).state === 'running')
    throw new Error('Pause the project queue before promoting a Whiteboard draft.');
  const sourceCard = preview.sourceExistingCardId ? store.card(preview.sourceExistingCardId) : store.createCard({ projectId: preview.projectId,
    columnId: preview.sourceColumnId, title: preview.source.title,
    description: preview.source.description });
  const targetCard = preview.targetExistingCardId ? store.card(preview.targetExistingCardId) : store.createCard({ projectId: preview.projectId,
    columnId: preview.targetColumnId, title: preview.target.title,
    description: preview.target.description });
  const stamp = new Date().toISOString();
  const acceptNode = store.db.prepare(`UPDATE whiteboard_nodes SET plan_state = 'accepted',
    reference_kind = 'card', card_id = ?, content_revision = content_revision + 1, updated_at = ?
    WHERE id = ? AND project_id = ? AND plan_state = 'draft' AND content_revision = ?`);
  if (acceptNode.run(sourceCard.id, stamp, preview.sourceNodeId, preview.projectId,
    preview.source.revision).changes !== 1 ||
    acceptNode.run(targetCard.id, stamp, preview.targetNodeId, preview.projectId,
      preview.target.revision).changes !== 1) throw new Error(CHANGED);
  if (store.db.prepare(`UPDATE whiteboard_edges SET plan_state = 'accepted',
    content_revision = content_revision + 1, updated_at = ?
    WHERE id = ? AND project_id = ? AND plan_state = 'draft' AND content_revision = ?`)
    .run(stamp, preview.edgeId, preview.projectId, preview.edge.revision).changes !== 1) throw new Error(CHANGED);
  if (preview.dependency !== 'none') {
    const current = previewWhiteboardEdgeDependency(store, { projectId: preview.projectId,
      edgeId: preview.edgeId, direction: preview.dependency });
    if (current.sourceCardId !== sourceCard.id || current.targetCardId !== targetCard.id) throw new Error(CHANGED);
    insertWhiteboardEdgeDependency(store, current);
  }
  return { sourceCardId: sourceCard.id, targetCardId: targetCard.id };
}

/** A source-backed preview does not write cards or infer task semantics from a line. */
export function previewTeamPlanBundle(store: StudioStore, input: { credential: string;
  projectId: string } & TeamPlanBundleInput): TeamPlanBundlePreview {
  const selected = checkedBundleInput(input);
  return store.db.transaction(() => {
    const actor = requireTeamProjectCapability(store.db, input.credential, input.projectId, 'propose_plan');
    return bundlePreview(store, actor.workspaceId, input.projectId, selected);
  })();
}

/** Members can propose the frozen preview; only an admin decision changes canonical tasks. */
export function submitTeamPlanBundle(store: StudioStore, input: { credential: string; projectId: string;
  previewToken: string; mutationId: string } & TeamPlanBundleInput): TeamPlanBundleResult {
  const selected = checkedBundleInput(input);
  if (!UUID.test(input.projectId) || !UUID.test(input.mutationId) || !/^[0-9a-f]{64}$/.test(input.previewToken))
    throw new Error('Invalid team plan bundle.');
  return store.db.transaction(() => {
    const actor = requireTeamProjectCapability(store.db, input.credential, input.projectId, 'propose_plan');
    const previous = store.db.prepare(`${BUNDLE_SELECT} WHERE bundle.workspace_id = ? AND bundle.request_mutation_id = ?`)
      .get(actor.workspaceId, input.mutationId) as BundleRow | undefined;
    if (previous) {
      if (!matchingBundle(previous, actor.id, input.projectId, selected, input.previewToken, 'proposal'))
        throw new Error('Team plan bundle ID was already used for another proposal.');
      return { request: bundleRequest(previous), repeated: true };
    }
    const preview = bundlePreview(store, actor.workspaceId, input.projectId, selected);
    if (preview.previewToken !== input.previewToken) throw new Error(CHANGED);
    assertNoPendingPlan(store, input.projectId, input.sourceNodeId, input.targetNodeId);
    const id = randomUUID();
    store.db.prepare(`INSERT INTO team_plan_bundles (id, workspace_id, project_id, source_node_id,
      target_node_id, edge_id, preview_json, preview_token, requester_id, request_mutation_id,
      request_kind, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'proposal', 'pending', ?)`)
      .run(id, actor.workspaceId, input.projectId, input.sourceNodeId, input.targetNodeId, input.edgeId,
        JSON.stringify(preview), preview.previewToken, actor.id, input.mutationId, new Date().toISOString());
    bumpPlanRevision(store, input.projectId);
    return { request: bundleRequest(store.db.prepare(`${BUNDLE_SELECT} WHERE bundle.id = ?`).get(id) as BundleRow),
      repeated: false };
  }).immediate();
}

/** Admins may commit the same explicit preview directly, with an idempotent receipt. */
export function acceptTeamPlanBundle(store: StudioStore, input: { credential: string; projectId: string;
  previewToken: string; mutationId: string } & TeamPlanBundleInput): TeamPlanBundleResult {
  const selected = checkedBundleInput(input);
  if (!UUID.test(input.projectId) || !UUID.test(input.mutationId) || !/^[0-9a-f]{64}$/.test(input.previewToken))
    throw new Error('Invalid team plan bundle.');
  return store.db.transaction(() => {
    const actor = promotionActor(store, input.credential, input.projectId);
    const previous = store.db.prepare(`${BUNDLE_SELECT} WHERE bundle.workspace_id = ? AND bundle.request_mutation_id = ?`)
      .get(actor.workspaceId, input.mutationId) as BundleRow | undefined;
    if (previous) {
      if (!matchingBundle(previous, actor.id, input.projectId, selected, input.previewToken, 'direct'))
        throw new Error('Team plan bundle ID was already used for another action.');
      return { request: bundleRequest(previous), repeated: true };
    }
    const preview = bundlePreview(store, actor.workspaceId, input.projectId, selected);
    if (preview.previewToken !== input.previewToken) throw new Error(CHANGED);
    assertNoPendingPlan(store, input.projectId, input.sourceNodeId, input.targetNodeId);
    const cards = promoteBundle(store, preview);
    const id = randomUUID();
    const stamp = new Date().toISOString();
    store.db.prepare(`INSERT INTO team_plan_bundles (id, workspace_id, project_id, source_node_id,
      target_node_id, edge_id, preview_json, preview_token, requester_id, request_mutation_id,
      request_kind, status, created_at, decided_by_id, decided_at, decision,
      source_card_id, target_card_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'direct', 'approved',
      ?, ?, ?, 'approve', ?, ?)`)
      .run(id, actor.workspaceId, input.projectId, input.sourceNodeId, input.targetNodeId, input.edgeId,
        JSON.stringify(preview), preview.previewToken, actor.id, input.mutationId, stamp,
        actor.id, stamp, cards.sourceCardId, cards.targetCardId);
    bumpPlanRevision(store, input.projectId);
    return { request: bundleRequest(store.db.prepare(`${BUNDLE_SELECT} WHERE bundle.id = ?`).get(id) as BundleRow),
      repeated: false };
  }).immediate();
}

/** Admins see all requests; a normal member can inspect only their own proposals. */
export function listTeamPlanBundles(store: StudioStore, input: { credential: string; projectId: string }): TeamPlanBundleRequest[] {
  return store.db.transaction(() => {
    const actor = requireTeamProjectCapability(store.db, input.credential, input.projectId, 'read');
    const mayReview = (actor.role === 'owner' || actor.role === 'admin') &&
      teamMemberHasProjectCapability(store.db, actor.id, input.projectId, 'accept_plan');
    const rows = store.db.prepare(`${BUNDLE_SELECT} WHERE bundle.workspace_id = ? AND bundle.project_id = ?
      ${mayReview ? '' : 'AND bundle.requester_id = ?'} ORDER BY (bundle.status = 'pending') DESC,
      bundle.created_at DESC, bundle.id DESC LIMIT 100`)
      .all(actor.workspaceId, input.projectId, ...(mayReview ? [] : [actor.id])) as BundleRow[];
    return rows.map(bundleRequest);
  })();
}

/** One transaction makes two cards, their references and one optional dependency indivisible. */
export function decideTeamPlanBundle(store: StudioStore, input: { credential: string; projectId: string;
  requestId: string; decision: 'approve' | 'reject'; reason: string; mutationId: string }): TeamPlanBundleResult {
  if (![input.projectId, input.requestId, input.mutationId].every((value) => UUID.test(value)) ||
    !['approve', 'reject'].includes(input.decision) || typeof input.reason !== 'string' ||
    (input.decision === 'reject' && !input.reason.trim()) || input.reason.length > 1000)
    throw new Error('Invalid team plan bundle decision.');
  const reason = input.reason.trim();
  return store.db.transaction(() => {
    const actor = promotionActor(store, input.credential, input.projectId);
    const used = store.db.prepare(`${BUNDLE_SELECT} WHERE bundle.workspace_id = ? AND bundle.decision_mutation_id = ?`)
      .get(actor.workspaceId, input.mutationId) as BundleRow | undefined;
    if (used) {
      if (used.id !== input.requestId || used.decided_by_id !== actor.id || used.decision !== input.decision ||
        used.reason !== (reason || null)) throw new Error('Team plan bundle decision ID was already used.');
      return { request: bundleRequest(used), repeated: true };
    }
    const row = store.db.prepare(`${BUNDLE_SELECT} WHERE bundle.id = ? AND bundle.workspace_id = ?
      AND bundle.project_id = ?`).get(input.requestId, actor.workspaceId, input.projectId) as BundleRow | undefined;
    if (!row) throw new Error('Team plan bundle not found.');
    if (row.status !== 'pending') throw new Error('Team plan bundle has already been decided.');
    let cards: { sourceCardId: string; targetCardId: string } | null = null;
    if (input.decision === 'approve') {
      if (!teamMemberHasProjectCapability(store.db, row.requester_id, input.projectId, 'propose_plan'))
        throw new Error('Team plan requester no longer has project access.');
      let current: TeamPlanBundlePreview;
      try { current = bundlePreview(store, actor.workspaceId, input.projectId,
        bundleRequest(row).preview); }
      catch { throw new Error(CHANGED); }
      if (current.previewToken !== row.preview_token) throw new Error(CHANGED);
      cards = promoteBundle(store, current);
    }
    store.db.prepare(`UPDATE team_plan_bundles SET status = ?, decided_by_id = ?, decided_at = ?,
      reason = ?, decision = ?, decision_mutation_id = ?, source_card_id = ?, target_card_id = ?
      WHERE id = ? AND status = 'pending'`)
      .run(input.decision === 'approve' ? 'approved' : 'rejected', actor.id, new Date().toISOString(),
        reason || null, input.decision, input.mutationId, cards?.sourceCardId ?? null,
        cards?.targetCardId ?? null, input.requestId);
    bumpPlanRevision(store, input.projectId);
    return { request: bundleRequest(store.db.prepare(`${BUNDLE_SELECT} WHERE bundle.id = ?`)
      .get(input.requestId) as BundleRow), repeated: false };
  }).immediate();
}
