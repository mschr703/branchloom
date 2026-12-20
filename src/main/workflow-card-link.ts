import type { WorkflowCardLink } from '../shared/parallel-runs';
import { TEAM_ORDER_CHANGED, TEAM_ORDER_INVALID, TEAM_ORDER_LOCKED } from '../shared/team-run-order';
import { cardRunGate, insertManualRunDependency, validateCardRunDependencyAddition } from './parallel-runs';
import { projectPauseRequested } from './project-pause';
import type { StudioStore } from './store';
import { busyCards } from './team-coordination';

/** The picker adds one edge. Never replace predecessors from a stale renderer snapshot or start a queue. */
export function linkWorkflowCards(store: StudioStore, input: WorkflowCardLink) {
  if (input?.confirmed !== true || typeof input.projectId !== 'string' || !input.projectId
    || ![input.first, input.next].every(c => c && typeof c.id === 'string' && c.id && typeof c.updatedAt === 'string')
    || input.first.id === input.next.id) throw Error(TEAM_ORDER_INVALID);
  const { projectId, first, next } = input;
  return store.db.transaction(() => {
    const current = store.db.prepare(`SELECT 1 FROM cards WHERE id=? AND project_id=? AND updated_at=?
      AND archived_at IS NULL AND completed_at IS NULL`);
    if (![first, next].every(c => current.get(c.id, projectId, c.updatedAt))) throw Error(TEAM_ORDER_CHANGED);
    if (busyCards(store.db, new Set([first.id, next.id])) || projectPauseRequested(store, projectId)
      || store.projectQueue(projectId).state === 'running'
      || store.db.prepare(`SELECT 1 FROM workflows w, json_each(w.card_ids_json) c
        WHERE w.project_id=? AND w.state IN ('running','paused') AND c.value IN (?,?) LIMIT 1`)
        .get(projectId, first.id, next.id)) throw Error(TEAM_ORDER_LOCKED);
    validateCardRunDependencyAddition(store, next.id, first.id);
    insertManualRunDependency(store, next.id, first.id);
    store.db.prepare('UPDATE cards SET content_revision = content_revision + 1, updated_at = ? WHERE id = ?')
      .run(new Date().toISOString(), next.id);
    return cardRunGate(store, next.id);
  }).immediate();
}
