import { createHash, randomUUID } from 'node:crypto';
import type { PlanningChange, PlanningInventory } from '../shared/project-planning';
import { obviousTerminalColumnName } from '../shared/review-destination';
import { TEAM_ORDER_DENIED, TEAM_ORDER_INVALID, TEAM_ORDER_LOCKED } from '../shared/team-run-order';
import { insertManualRunDependency } from './parallel-runs';
import { projectPauseRequested } from './project-pause';
import { sharedTeamTitle } from './sensitive-content';
import type { StudioStore } from './store';
import { suspiciousTeamPlanText } from './team-plan-snapshot';
import { acceptTeamWhiteboardPromotion, previewTeamWhiteboardPromotion, readTeamWhiteboard } from './team-whiteboard';
import { requireTeamProjectCapability, teamMemberHasProjectCapability } from './team-workspace';

const changed = 'Team data changed. Reload before retrying.';

function inventory(store: StudioStore, projectId: string, credential: string) {
  const { db } = store;
  const actor = requireTeamProjectCapability(db, credential, projectId, 'accept_plan');
  if ((actor.role !== 'owner' && actor.role !== 'admin') ||
      !teamMemberHasProjectCapability(db, actor.id, projectId, 'manage_task')) throw Error(TEAM_ORDER_DENIED);

  // SharedIdeaList shows shared Whiteboard text. There is no reliable origin flag
  // for the capture dialog. Never open a local idea or guess matches by title.
  const board = readTeamWhiteboard(store, { projectId, credential });
  const columns = db.prepare('SELECT id, name, auto_start, position FROM columns WHERE project_id=? ORDER BY position, id')
    .all(projectId) as { id: string; name: string; auto_start: number }[];
  const ideaColumns = columns.filter(c => !c.auto_start && !obviousTerminalColumnName(c.name) &&
    !/^(closed|terminé|完成|已完成|готово)$/iu.test(c.name.trim()) && !suspiciousTeamPlanText(c.name))
    .map(c => ({ id: c.id, name: sharedTeamTitle(c.name) }));
  const destinations = db.prepare(`SELECT id, column_id, position, content_revision, updated_at, archived_at, completed_at
    FROM cards WHERE project_id=? ORDER BY column_id, position, id`).all(projectId);
  // An individual request or a two-box bundle needs its own separate decision.
  // The promotion receipt also survives the loss of the original card reference.
  const claims = db.prepare(`SELECT node_id AS id, 'approved' AS status FROM team_whiteboard_promotions WHERE project_id=@id
    UNION SELECT node_id, status FROM team_plan_requests WHERE project_id=@id AND status IN ('pending','approved')
    UNION SELECT source_node_id, status FROM team_plan_bundles WHERE project_id=@id AND status IN ('pending','approved')
    UNION SELECT target_node_id, status FROM team_plan_bundles WHERE project_id=@id AND status IN ('pending','approved')
    ORDER BY id, status`).all({ id: projectId }) as { id: string; status: 'pending' | 'approved' }[];
  const pending = new Set(claims.filter(c => c.status === 'pending').map(c => c.id));
  const accepted = new Set(claims.filter(c => c.status === 'approved').map(c => c.id));
  const excluded = { archived: 0, completed: 0, locked: 0 };
  const cards: PlanningInventory['cards'] = [];
  for (const node of board.nodes) {
    if (node.reference?.kind === 'card' || node.linkedTask || accepted.has(node.id)) {
      excluded.completed++;
    } else if (node.planState !== 'draft' || (node.shape !== 'card' && node.shape !== 'step') ||
        node.reference || node.sourceIdeaId || node.localAttachment || node.materialUrl || node.contentKind !== 'plain' ||
        pending.has(node.id) || suspiciousTeamPlanText(node.title) || suspiciousTeamPlanText(node.description)) {
      excluded.locked++;
    } else {
      cards.push({ id: node.id, title: sharedTeamTitle(node.title), columnId: 'ideas', column: 'Whiteboard',
        priority: 'none', after: [] });
    }
  }
  const paused = projectPauseRequested(store, projectId);
  const queue = store.projectQueue(projectId);
  const canApply = !paused && queue.state !== 'running' && ideaColumns.length > 0;
  const canPlan = canApply && teamMemberHasProjectCapability(db, actor.id, projectId, 'start_agent');
  const digest = createHash('sha256').update(JSON.stringify(['team-ideas', actor.workspaceId, actor.id, actor.role,
    projectId, board.revision, board.nodes, claims, columns, destinations, paused, queue.state, queue.updatedAt, canPlan])).digest('hex');
  return { cards, ideaColumns, digest, excluded, canPlan, canApply };
}

/** projectPlanningData validates the selected DAG and holds the write lock across every promotion and link. */
export function teamIdeaPlanning(store: StudioStore, projectId: string, change: PlanningChange,
  credential: string): PlanningInventory {
  if (change.source !== 'ideas') throw Error(TEAM_ORDER_INVALID);
  const before = inventory(store, projectId, credential);
  if (change.action === 'read') return before;
  if (!before.canApply) throw Error(TEAM_ORDER_LOCKED);
  if (change.digest !== before.digest) throw Error(changed);
  const eligible = new Set(before.cards.map(c => c.id));
  if (!store.db.inTransaction || !change.confirmed || !change.reorder ||
      !before.ideaColumns.some(c => c.id === change.columnId) || change.edits.some(e => !eligible.has(e.id)))
    throw Error(TEAM_ORDER_INVALID);
  const ids = new Map<string, string>();
  for (const edit of change.edits) {
    const target = { credential, projectId, nodeId: edit.id, targetColumnId: change.columnId };
    const preview = previewTeamWhiteboardPromotion(store, target);
    const receipt = acceptTeamWhiteboardPromotion(store, { ...target,
      mutationId: randomUUID(), previewToken: preview.previewToken });
    if (receipt.repeated || receipt.nodeId !== edit.id) throw Error(changed);
    ids.set(edit.id, receipt.cardId);
    if (edit.priority !== 'none') store.updateCard({ id: receipt.cardId, priority: edit.priority });
  }
  for (const edit of change.edits) for (const parent of edit.after)
    insertManualRunDependency(store, ids.get(edit.id)!, ids.get(parent)!);
  return { ...inventory(store, projectId, credential), created: ids.size };
}
