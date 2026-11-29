import { createHash } from 'node:crypto';
import type Database from 'better-sqlite3';
import type { TeamWhiteboardEdge, TeamWhiteboardMutationResult, TeamWhiteboardNode,
  TeamWhiteboardPromotionPreview, TeamWhiteboardPromotionResult,
  TeamWhiteboardOperation, TeamWhiteboardSnapshot } from '../shared/team-whiteboard';
import type { StudioStore } from './store';
import { requireTeamProjectCapability } from './team-workspace';
import { createWhiteboardEdge, createWhiteboardNode, deleteWhiteboardEdge, deleteWhiteboardNode,
  updateWhiteboardEdge, updateWhiteboardNode, whiteboardSnapshot } from './whiteboard';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const MAX_SNAPSHOT_BYTES = 2 * 1024 * 1024;
const CHANGED = 'Whiteboard object changed. Reload before retrying.';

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
      card_id TEXT NOT NULL,
      preview_token TEXT NOT NULL,
      created_at TEXT NOT NULL,
      PRIMARY KEY (workspace_id, mutation_id), UNIQUE (project_id, node_id));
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
  projectId: string, id: string, expected: number): void {
  if (!UUID.test(id) || !Number.isSafeInteger(expected) || expected < 0) throw new Error('Invalid team Whiteboard operation.');
  const row = store.db.prepare(`SELECT content_revision, plan_state FROM ${table} WHERE id = ? AND project_id = ?`)
    .get(id, projectId) as { content_revision: number; plan_state: string } | undefined;
  if (!row || row.content_revision !== expected) throw new Error(CHANGED);
  if (row.plan_state !== 'draft') throw new Error('Accepted Whiteboard objects cannot be changed through a draft edit.');
}

function checkedKeys(value: Record<string, unknown>, allowed: readonly string[], required: readonly string[]): void {
  if (Object.keys(value).some((key) => !allowed.includes(key)) || required.some((key) => !Object.hasOwn(value, key)))
    throw new Error('Invalid team Whiteboard operation.');
}

function checkedOperation(value: unknown): TeamWhiteboardOperation {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid team Whiteboard operation.');
  const item = value as Record<string, unknown>;
  if (item.kind === 'create-node') checkedKeys(item,
    ['kind', 'title', 'description', 'x', 'y', 'width', 'height', 'shape'], ['kind', 'title', 'x', 'y']);
  else if (item.kind === 'update-node') checkedKeys(item,
    ['kind', 'id', 'expectedRevision', 'title', 'description', 'x', 'y', 'width', 'height', 'shape'],
    ['kind', 'id', 'expectedRevision']);
  else if (item.kind === 'delete-node' || item.kind === 'delete-edge') checkedKeys(item,
    ['kind', 'id', 'expectedRevision'], ['kind', 'id', 'expectedRevision']);
  else if (item.kind === 'create-edge') checkedKeys(item,
    ['kind', 'sourceId', 'targetId', 'label', 'lineStyle', 'endMarker'], ['kind', 'sourceId', 'targetId']);
  else if (item.kind === 'update-edge') checkedKeys(item,
    ['kind', 'id', 'expectedRevision', 'label', 'lineStyle', 'endMarker'], ['kind', 'id', 'expectedRevision']);
  else throw new Error('Invalid team Whiteboard operation.');
  return item as TeamWhiteboardOperation;
}

function nodeResult(store: StudioStore, projectId: string, id: string): TeamWhiteboardNode {
  const value = whiteboardSnapshot(store, projectId).nodes.find((node) => node.id === id);
  const row = store.db.prepare('SELECT content_revision, plan_state FROM whiteboard_nodes WHERE id = ? AND project_id = ?')
    .get(id, projectId) as { content_revision: number; plan_state: 'draft' | 'accepted' } | undefined;
  if (!value || !row) throw new Error(CHANGED);
  return { ...value, revision: row.content_revision, planState: row.plan_state };
}

function edgeResult(store: StudioStore, projectId: string, id: string): TeamWhiteboardEdge {
  const value = whiteboardSnapshot(store, projectId).edges.find((edge) => edge.id === id);
  const row = store.db.prepare('SELECT content_revision, plan_state FROM whiteboard_edges WHERE id = ? AND project_id = ?')
    .get(id, projectId) as { content_revision: number; plan_state: 'draft' | 'accepted' } | undefined;
  if (!value || !row) throw new Error(CHANGED);
  return { ...value, revision: row.content_revision, planState: row.plan_state };
}

export function readTeamWhiteboard(store: StudioStore, input: { credential: string;
  projectId: string }): TeamWhiteboardSnapshot {
  return store.db.transaction(() => {
    requireTeamProjectCapability(store.db, input.credential, input.projectId, 'read');
    const board = whiteboardSnapshot(store, input.projectId);
    const nodeVersions = new Map((store.db.prepare('SELECT id, content_revision, plan_state FROM whiteboard_nodes WHERE project_id = ?')
      .all(input.projectId) as Array<{ id: string; content_revision: number; plan_state: 'draft' | 'accepted' }>).map((row) => [row.id, row]));
    const edgeVersions = new Map((store.db.prepare('SELECT id, content_revision, plan_state FROM whiteboard_edges WHERE project_id = ?')
      .all(input.projectId) as Array<{ id: string; content_revision: number; plan_state: 'draft' | 'accepted' }>).map((row) => [row.id, row]));
    const result = { projectId: input.projectId, revision: revision(store, input.projectId),
      nodes: board.nodes.map((node) => ({ ...node, revision: nodeVersions.get(node.id)?.content_revision ?? 0,
        planState: nodeVersions.get(node.id)?.plan_state ?? 'accepted' as const })),
      edges: board.edges.map((edge) => ({ ...edge, revision: edgeVersions.get(edge.id)?.content_revision ?? 0,
        planState: edgeVersions.get(edge.id)?.plan_state ?? 'accepted' as const })) };
    if (Buffer.byteLength(JSON.stringify(result)) > MAX_SNAPSHOT_BYTES)
      throw new Error('Whiteboard snapshot is too large for team preview.');
    return result;
  })();
}

/** Object commands commute across IDs; business state and card creation are never edited here. */
export function applyTeamWhiteboardMutation(store: StudioStore, input: { credential: string;
  projectId: string; mutationId: string; operation: unknown }): TeamWhiteboardMutationResult {
  if (!UUID.test(input.projectId) || !UUID.test(input.mutationId)) throw new Error('Invalid team Whiteboard operation.');
  const operation = checkedOperation(input.operation);
  const operationHash = digest(operation);
  return store.db.transaction(() => {
    const actor = requireTeamProjectCapability(store.db, input.credential, input.projectId, 'edit_draft');
    const old = store.db.prepare(`SELECT actor_id, project_id, operation_hash, result_json
      FROM team_whiteboard_commands WHERE workspace_id = ? AND mutation_id = ?`)
      .get(actor.workspaceId, input.mutationId) as CommandRow | undefined;
    if (old) {
      if (old.actor_id !== actor.id || old.project_id !== input.projectId || old.operation_hash !== operationHash)
        throw new Error('Team Whiteboard mutation ID was already used for another operation.');
      return { ...JSON.parse(old.result_json) as TeamWhiteboardMutationResult, repeated: true };
    }
    let result: Omit<TeamWhiteboardMutationResult, 'projectId' | 'revision' | 'repeated'> = {};
    if (operation.kind === 'create-node') {
      const created = createWhiteboardNode(store, { projectId: input.projectId, ...operation, reference: null, planState: 'draft' });
      result = { node: nodeResult(store, input.projectId, created.id) };
    } else if (operation.kind === 'update-node') {
      objectRevision(store, 'whiteboard_nodes', input.projectId, operation.id, operation.expectedRevision);
      const linked = store.db.prepare('SELECT card_id FROM whiteboard_nodes WHERE id = ? AND project_id = ?')
        .get(operation.id, input.projectId) as { card_id: string | null };
      if (linked.card_id && ['title', 'description', 'shape'].some((key) => Object.hasOwn(operation, key)))
        throw new Error('Linked task content must be edited through the card.');
      updateWhiteboardNode(store, { projectId: input.projectId, ...operation });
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
        throw new Error('Linked task nodes cannot be deleted through a Whiteboard draft edit.');
      deleteWhiteboardNode(store, { projectId: input.projectId, id: operation.id });
      result = { deletedId: operation.id };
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
    const saved: TeamWhiteboardMutationResult = { projectId: input.projectId,
      revision: revision(store, input.projectId), repeated: false, ...result };
    store.db.prepare(`INSERT INTO team_whiteboard_commands
      (workspace_id, mutation_id, actor_id, project_id, operation_hash, result_json, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)`).run(actor.workspaceId, input.mutationId, actor.id, input.projectId,
        operationHash, JSON.stringify(saved), new Date().toISOString());
    return saved;
  }).immediate();
}

function promotionActor(store: StudioStore, credential: string, projectId: string) {
  const actor = requireTeamProjectCapability(store.db, credential, projectId, 'accept_plan');
  if (actor.role !== 'owner' && actor.role !== 'admin')
    throw new Error('Only a project owner or admin may accept a Whiteboard plan.');
  return actor;
}

function promotionPreview(store: StudioStore, input: { workspaceId: string; projectId: string; nodeId: string;
  targetColumnId: string }): TeamWhiteboardPromotionPreview {
  if (![input.projectId, input.nodeId, input.targetColumnId].every((value) => UUID.test(value)))
    throw new Error('Invalid Whiteboard promotion.');
  const column = store.column(input.targetColumnId);
  if (column.projectId !== input.projectId) throw new Error('Whiteboard target column belongs to another project.');
  const node = whiteboardSnapshot(store, input.projectId).nodes.find((value) => value.id === input.nodeId);
  const row = store.db.prepare('SELECT content_revision, plan_state, card_id FROM whiteboard_nodes WHERE id = ? AND project_id = ?')
    .get(input.nodeId, input.projectId) as { content_revision: number; plan_state: string; card_id: string | null } | undefined;
  if (!node || !row || row.plan_state !== 'draft' || row.card_id ||
    (node.shape !== 'card' && node.shape !== 'step') || node.reference)
    throw new Error('Only an unlinked draft task or step can be promoted.');
  const sourceRevision = row.content_revision;
  const title = node.title;
  const description = node.description;
  return { projectId: input.projectId, nodeId: input.nodeId, sourceRevision,
    targetColumnId: input.targetColumnId, title, description,
    previewToken: digest({ workspaceId: input.workspaceId, projectId: input.projectId, nodeId: input.nodeId, sourceRevision,
      targetColumnId: input.targetColumnId, title, description, planState: row.plan_state }) };
}

/** Preview is a versioned consent snapshot; no task exists until the distinct accept call. */
export function previewTeamWhiteboardPromotion(store: StudioStore, input: { credential: string;
  projectId: string; nodeId: string; targetColumnId: string }): TeamWhiteboardPromotionPreview {
  return store.db.transaction(() => {
    const actor = promotionActor(store, input.credential, input.projectId);
    return promotionPreview(store, { ...input, workspaceId: actor.workspaceId });
  })();
}

/** A repeated accept returns the original card, even after a network reply was lost. */
export function acceptTeamWhiteboardPromotion(store: StudioStore, input: { credential: string;
  projectId: string; nodeId: string; targetColumnId: string; previewToken: string;
  mutationId: string }): TeamWhiteboardPromotionResult {
  if (!UUID.test(input.mutationId) || typeof input.previewToken !== 'string' ||
    !/^[0-9a-f]{64}$/.test(input.previewToken)) throw new Error('Invalid Whiteboard promotion.');
  return store.db.transaction(() => {
    const actor = promotionActor(store, input.credential, input.projectId);
    const previous = store.db.prepare(`SELECT actor_id, project_id, node_id, target_column_id, card_id, preview_token
      FROM team_whiteboard_promotions WHERE workspace_id = ? AND mutation_id = ?`)
      .get(actor.workspaceId, input.mutationId) as { actor_id: string; project_id: string;
        node_id: string; target_column_id: string; card_id: string; preview_token: string } | undefined;
    if (previous) {
      if (previous.actor_id !== actor.id || previous.project_id !== input.projectId ||
        previous.node_id !== input.nodeId || previous.target_column_id !== input.targetColumnId ||
        previous.preview_token !== input.previewToken)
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
    if (store.projectQueue(input.projectId).state === 'running')
      throw new Error('Pause the project queue before promoting a Whiteboard draft.');
    const card = store.createCard({ projectId: input.projectId, columnId: input.targetColumnId,
      title: preview.title, description: preview.description });
    store.db.prepare(`UPDATE whiteboard_nodes SET plan_state = 'accepted', reference_kind = 'card', card_id = ?,
      content_revision = content_revision + 1, updated_at = ? WHERE id = ? AND project_id = ? AND plan_state = 'draft'`)
      .run(card.id, new Date().toISOString(), input.nodeId, input.projectId);
    store.db.prepare(`INSERT INTO team_whiteboard_promotions
      (workspace_id, mutation_id, actor_id, project_id, node_id, target_column_id, card_id, preview_token, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(actor.workspaceId, input.mutationId, actor.id,
        input.projectId, input.nodeId, input.targetColumnId, card.id, input.previewToken, new Date().toISOString());
    return { projectId: input.projectId, nodeId: input.nodeId, cardId: card.id,
      revision: revision(store, input.projectId), repeated: false };
  }).immediate();
}
