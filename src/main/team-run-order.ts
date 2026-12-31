import type { TeamCoordinationSave } from '../shared/team-coordination';
import { checkedAgreementOrder, checkedTeamRunOrderChange, TEAM_ORDER_CHANGED, TEAM_ORDER_CYCLE, TEAM_ORDER_DENIED, TEAM_ORDER_INVALID,
  TEAM_ORDER_LOCKED, type TeamRunOrderChange, type TeamRunOrderResult } from '../shared/team-run-order';
import { SORTED, WORK_CHANGED } from './card-work-revision';
import { insertManualRunDependency, validateCardRunDependencyAddition } from './parallel-runs';
import { isCardReference } from './card-reference-lock';
import type { StudioStore } from './store';
import { busyCards, saveTeamCoordination, teamCoordination } from './team-coordination';
import { projectPauseRequested } from './project-pause';
import { createTeamCard, requireTeamProjectCapability } from './team-workspace';
import { checkedTeamCardBefore, newPrerequisite } from '../shared/team-run-order';
import { suspiciousTeamPlanText } from './team-plan-snapshot';
import { obviousTerminalColumnName } from '../shared/review-destination';

export { TEAM_ORDER_CHANGED, TEAM_ORDER_CYCLE, TEAM_ORDER_DENIED, TEAM_ORDER_INVALID, TEAM_ORDER_LOCKED };

function authorize(store: StudioStore, credential: string, change: Pick<TeamRunOrderChange, 'workspaceId' | 'projectId' | 'expectedMemberId'>): void {
  try {
    const actor = requireTeamProjectCapability(store.db, credential, change.projectId, 'manage_task');
    requireTeamProjectCapability(store.db, credential, change.projectId, 'accept_plan');
    if (actor.workspaceId === change.workspaceId && actor.id === change.expectedMemberId &&
      (actor.role === 'owner' || actor.role === 'admin')) return;
  } catch {
    // Keep unavailable projects, accounts and credentials indistinguishable.
  }
  throw new Error(TEAM_ORDER_DENIED);
}

function changeEdge(store: StudioStore, change: TeamRunOrderChange): void {
  const { childCardId: child, prerequisiteCardId: prerequisite } = change;
  const { db } = store;
  if (change.action === 'remove') {
    // Guard both inherited sources even if a legacy database also contains a manual row.
    const removed = db.prepare(`DELETE FROM card_run_dependencies
      WHERE child_card_id = @child AND prerequisite_card_id = @prerequisite
        AND NOT EXISTS (SELECT 1 FROM workflow_active_links a WHERE a.child=@child AND a.parent=@prerequisite)
        AND NOT EXISTS (SELECT 1 FROM team_workflow_bindings b, json_each(b.after_json) edge
          WHERE b.card_id = @child AND edge.value = @prerequisite)
        AND NOT EXISTS (SELECT 1 FROM card_splits WHERE child_card_id = @child AND depends_on_card_id = @prerequisite)
        AND NOT EXISTS (SELECT 1 FROM whiteboard_edge_dependencies
          WHERE child_card_id = @child AND prerequisite_card_id = @prerequisite)`).run({ child, prerequisite });
    if (removed.changes !== 1) throw new Error(TEAM_ORDER_CHANGED);
  } else {
    // A reference cannot deliver a result. Check in the write transaction after
    // the receipt lookup so an existing link can still be replayed or removed.
    if (isCardReference(db, prerequisite)) throw new Error(TEAM_ORDER_CHANGED);
    try {
      validateCardRunDependencyAddition(store, child, prerequisite);
    } catch (error) {
      if (error instanceof Error && error.message === TEAM_ORDER_CYCLE) throw new Error(TEAM_ORDER_CYCLE);
      throw new Error(TEAM_ORDER_CHANGED);
    }
    insertManualRunDependency(store, child, prerequisite);
  }
}

/** Grant no start, QA or plan approval. One atomic command owns just one manual edge and its child's revision. */
export function changeTeamRunOrder(store: StudioStore, credential: string, input: TeamRunOrderChange): TeamRunOrderResult {
  const change = checkedTeamRunOrderChange(input);
  const { workspaceId, projectId, expectedMemberId, childCardId, prerequisiteCardId, expectedChildRevision,
    expectedPrerequisiteRevision, action, mutationId } = change;
  const { db } = store;
  return db.transaction(() => {
    authorize(store, credential, change);
    const payload = JSON.stringify({ action, prerequisiteCardId, expectedPrerequisiteRevision });
    const revision = expectedChildRevision + 1;
    const receipt = { childCardId, prerequisiteCardId, action, revision };
    const previous = db.prepare(`SELECT actor_id, project_id, card_id, command, payload_json, base_revision, committed_revision
      FROM team_card_commands WHERE workspace_id = ? AND mutation_id = ?`).get(workspaceId, mutationId) as {
      actor_id: string; project_id: string; card_id: string; command: string; payload_json: string;
      base_revision: number; committed_revision: number;
    } | undefined;
    if (previous) {
      if (previous.actor_id !== expectedMemberId || previous.project_id !== projectId || previous.card_id !== childCardId ||
        previous.command !== 'run_order' || previous.payload_json !== payload || previous.base_revision !== expectedChildRevision ||
        previous.committed_revision !== revision) throw new Error(TEAM_ORDER_CHANGED);
      return { ...receipt, repeated: true };
    }

    const current = db.prepare(`SELECT 1 FROM cards
      WHERE project_id = ? AND id = ? AND content_revision = ? AND archived_at IS NULL`);
    if (!current.get(projectId, childCardId, expectedChildRevision) ||
      !current.get(projectId, prerequisiteCardId, expectedPrerequisiteRevision)) throw new Error(TEAM_ORDER_CHANGED);
    if (projectPauseRequested(store, projectId) ||
      busyCards(db, new Set([childCardId, prerequisiteCardId])) || store.projectQueue(projectId).state === 'running' ||
      db.prepare(`SELECT 1 FROM workflows w, json_each(w.card_ids_json) c
        WHERE w.project_id = ? AND w.state IN ('running','paused') AND c.value IN (?, ?) LIMIT 1`)
        .get(projectId, childCardId, prerequisiteCardId)) throw new Error(TEAM_ORDER_LOCKED);

    changeEdge(store, change);
    // Both review paths check the child's exact revision. Preserve the producer's evidence and the group agreement.
    const stamp = new Date().toISOString();
    const updated = db.prepare(`UPDATE cards SET ${action === 'add' ? WORK_CHANGED : SORTED}, updated_at = ?
      WHERE id = ? AND project_id = ? AND content_revision = ? AND archived_at IS NULL`)
      .run(stamp, childCardId, projectId, expectedChildRevision);
    if (updated.changes !== 1) throw new Error(TEAM_ORDER_CHANGED);
    db.prepare(`INSERT INTO team_card_commands (workspace_id, mutation_id, actor_id, project_id, card_id,
      command, payload_json, base_revision, committed_revision, created_at) VALUES (?, ?, ?, ?, ?, 'run_order', ?, ?, ?, ?)`)
      .run(workspaceId, mutationId, expectedMemberId, projectId, childCardId, payload, expectedChildRevision, revision, stamp);
    return { ...receipt, repeated: false };
  }).immediate();
}

/** The two existing command ledgers are keyed separately. Reuse the same mutation ID for both
 * so a retry can recover the original pair but can never convert an ordinary creation into an edge. */
export function insertTeamCardBefore(store: StudioStore, credential: string, input: unknown): TeamRunOrderResult {
  const command = checkedTeamCardBefore(input);
  const { projectId, title, columnId, childCardId, mutationId } = command;
  return store.db.transaction(() => {
    authorize(store, credential, command);
    if (suspiciousTeamPlanText(title)) throw Error(TEAM_ORDER_INVALID);
    const creation = createTeamCard(store, { credential, projectId, title, columnId, mutationId });
    if (!creation.repeated) {
      const current = store.db.prepare(`SELECT column_id FROM cards
        WHERE id = ? AND project_id = ? AND completed_at IS NULL AND archived_at IS NULL`)
        .pluck().get(childCardId, projectId) as string | undefined;
      if (!current || [columnId, current].some(id => obviousTerminalColumnName(store.column(id).name)))
        throw Error(TEAM_ORDER_CHANGED);
    }
    const order = changeTeamRunOrder(store, credential, newPrerequisite(command, creation.cardId));
    if (order.repeated !== creation.repeated) throw Error(TEAM_ORDER_CHANGED);
    return order;
  }).immediate();
}

/** Two explicit approvals in one transaction. Never silently keep only half the preview. */
export function saveOrderedTeamCoordination(store: StudioStore, input: TeamCoordinationSave & { credential: string }) {
  const order = checkedAgreementOrder(input);
  const { credential, projectId, workspaceId, cardId } = input;
  return store.db.transaction(() => {
    authorize(store, credential, order);
    saveTeamCoordination(store, { ...input, order: undefined });
    const receipt = changeTeamRunOrder(store, credential, order);
    if (receipt.repeated) throw Error(TEAM_ORDER_CHANGED);
    const snapshot = teamCoordination(store, { credential, projectId, workspaceId, cardId });
    if (!snapshot.group || snapshot.group.stale || snapshot.group.cards.find(c => c.id === order.childCardId)?.revision !== receipt.revision)
      throw Error(TEAM_ORDER_CHANGED);
    return snapshot;
  }).immediate();
}
