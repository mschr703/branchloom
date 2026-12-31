import { createHash, randomUUID } from 'node:crypto';
import type { WorkflowCardLink, WorkflowEdge } from '../shared/parallel-runs';
import { TEAM_ORDER_CHANGED, TEAM_ORDER_INVALID, TEAM_ORDER_LOCKED } from '../shared/team-run-order';
import { SORTED, WORK_CHANGED } from './card-work-revision';
import { cardRunGate, insertManualRunDependency, validateCardRunDependencyAddition } from './parallel-runs';
import { projectPauseRequested } from './project-pause';
import type { StudioStore } from './store';
import { busyCards } from './team-coordination';

// An inherited or team-template prerequisite must be managed at its source.
const editable = `FROM card_run_dependencies d JOIN cards c ON c.id=d.child_card_id
    JOIN cards p ON p.id=d.prerequisite_card_id AND p.project_id=c.project_id
  WHERE c.project_id=? AND c.archived_at IS NULL AND p.archived_at IS NULL AND c.completed_at IS NULL
    AND NOT EXISTS (SELECT 1 FROM card_splits WHERE child_card_id=c.id AND depends_on_card_id=p.id)
    AND NOT EXISTS (SELECT 1 FROM whiteboard_edge_dependencies WHERE child_card_id=c.id AND prerequisite_card_id=p.id)
    AND NOT EXISTS (SELECT 1 FROM workflow_active_links a WHERE a.child=c.id AND a.parent=p.id)
    AND NOT EXISTS (SELECT 1 FROM team_workflow_bindings b, json_each(b.after_json) edge
      WHERE b.card_id=c.id AND edge.value=p.id)`;

const boots = new WeakMap<StudioStore, string>();
export function directWorkflowLinks(store: StudioStore, projectId: string, preview = false): WorkflowEdge[] {
  if (!boots.has(store)) boots.set(store, randomUUID());
  const edges = store.db.prepare(`SELECT p.id AS firstId,c.id AS nextId,c.content_revision AS revision,
      (SELECT generation FROM workflow_plan_links l WHERE l.child=c.id AND l.parent=p.id) AS generation,
      d.created_at,p.content_revision AS first_revision,p.updated_at AS first_update,c.updated_at AS next_update,
      (SELECT id FROM card_column_events WHERE card_id=p.id ORDER BY rowid DESC LIMIT 1) AS first_move,
      (SELECT id FROM card_column_events WHERE card_id=c.id ORDER BY rowid DESC LIMIT 1) AS next_move
      ${editable} ORDER BY d.created_at DESC, c.id, p.id`).all(projectId) as WorkflowEdge[];
  return edges.map(edge => ({ firstId: edge.firstId, nextId: edge.nextId, revision: edge.revision,
    ...(preview && { stamp: createHash('sha256').update(JSON.stringify([boots.get(store), projectId, edge])).digest('hex') }) }));
}

/** Mutate just one edge. Never replace predecessors from a stale renderer snapshot or start a queue. */
export function linkWorkflowCards(store: StudioStore, input: WorkflowCardLink) {
  if (input?.confirmed !== true || typeof input.projectId !== 'string' || !input.projectId
    || ![input.first, input.next].every(c => c && typeof c.id === 'string' && c.id && typeof c.updatedAt === 'string')
    || (input.remove !== undefined && (!Number.isSafeInteger(input.remove?.revision) || input.remove.revision < 0))
    || input.first.id === input.next.id) throw Error(TEAM_ORDER_INVALID);
  const { projectId, first, next } = input;
  return store.db.transaction(() => {
    const current = store.db.prepare(`SELECT 1 FROM cards WHERE id=? AND project_id=? AND updated_at=?
      AND archived_at IS NULL AND (completed_at IS NULL OR ?)`);
    if (![first, next].every(c => current.get(c.id, projectId, c.updatedAt, input.remove && c === first ? 1 : 0)))
      throw Error(TEAM_ORDER_CHANGED);
    if (busyCards(store.db, new Set([first.id, next.id])) || projectPauseRequested(store, projectId)
      || store.projectQueue(projectId).state === 'running'
      || store.db.prepare(`SELECT 1 FROM workflows w, json_each(w.card_ids_json) c
        WHERE w.project_id=? AND w.state IN ('running','paused') AND c.value IN (?,?) LIMIT 1`)
        .get(projectId, first.id, next.id)) throw Error(TEAM_ORDER_LOCKED);
    if (input.remove) {
      if (!store.db.prepare('SELECT 1 ' + editable + ' AND p.id=? AND c.id=? AND c.content_revision=?')
        .get(projectId, first.id, next.id, input.remove.revision)) throw Error(TEAM_ORDER_CHANGED);
      const result = store.db.prepare('DELETE FROM card_run_dependencies WHERE child_card_id=? AND prerequisite_card_id=?')
        .run(next.id, first.id);
      if (result.changes !== 1) throw Error(TEAM_ORDER_CHANGED);
    } else {
      validateCardRunDependencyAddition(store, next.id, first.id);
      insertManualRunDependency(store, next.id, first.id);
    }
    store.db.prepare(`UPDATE cards SET ${input.remove ? SORTED : WORK_CHANGED}, updated_at = ? WHERE id = ?`)
      .run(new Date().toISOString(), next.id);
    return cardRunGate(store, next.id);
  }).immediate();
}
