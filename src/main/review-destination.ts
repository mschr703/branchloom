import { obviousTerminalColumnName } from '../shared/review-destination';
import type { StudioStore } from './store';

/** Without a semantic column role, the rightmost stage is treated as terminal. */
export function safeReviewDestination(store: StudioStore, projectId: string, targetId: string): boolean {
  const target = store.column(targetId);
  if (target.projectId !== projectId || target.autoStart || obviousTerminalColumnName(target.name)) return false;
  return Boolean(store.db.prepare('SELECT 1 FROM columns WHERE project_id = ? AND position > ? LIMIT 1')
    .get(projectId, target.position));
}
