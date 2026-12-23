import type { StudioStore } from './store';
import type { ColumnWrite } from './whiteboard';
import { MAX_WHITEBOARD_STEPS, WhiteboardHistory, type WhiteboardRowStep } from './whiteboard-history';
import { WHITEBOARD_STEP_CONFLICT } from '../shared/whiteboard-history';

const MAX_KEPT_BYTES = 32 * 1024 * 1024;
interface Kept { memberId: string; projectId: string; step: WhiteboardRowStep; direction: 'undo' | 'redo'; bytes: number }

/** Moves between levels and removed sub-boards reach further than the app of a member can restore by itself.
 * The host keeps their rows, in memory like the steps of a local Whiteboard, until the person takes the command back. */
const hosts = new WeakMap<StudioStore, Map<string, Kept>>();

/** Runs a command that can be taken back. Call the second part once it is saved. */
export function observeTeamCommand<T>(store: StudioStore, scope: { memberId: string; projectId: string; mutationId: string }, action: () => T): { result: T; keep(): void } {
  const { result, step } = new WhiteboardHistory(store).observe(scope.projectId, action);
  return { result, keep: () => { if (step && step !== 'lost') remember(store, scope, step, 'undo'); } };
}

/** Restores what lay there before a command of this member. The answer can be taken back the same way. */
export function takeBackTeamCommand(store: StudioStore, scope: { memberId: string; projectId: string; mutationId: string }, id: string,
  rules: { changed: string; accepted: string; write: ColumnWrite & { reviews(): boolean } }): { keep(): void } {
  const kept = hosts.get(store)?.get(id);
  if (!kept || kept.memberId !== scope.memberId || kept.projectId !== scope.projectId) throw new Error(rules.changed);
  const { step, direction } = kept;
  // A sub-board has nothing to approve. For everything else the rights of today count.
  const accepted = step.changes.some(({ before, after }) => [before, after].some(row => row?.plan_state === 'accepted' && !row.is_board));
  if (accepted && !rules.write.reviews()) throw new Error(rules.accepted);
  try { new WhiteboardHistory(store).apply(scope.projectId, step, direction); }
  catch (error) { throw (error as Error).message === WHITEBOARD_STEP_CONFLICT ? new Error(rules.changed) : error; }
  return { keep: () => { hosts.get(store)?.delete(id); remember(store, scope, step, direction === 'undo' ? 'redo' : 'undo'); } };
}

function remember(store: StudioStore, { memberId, projectId, mutationId }: { memberId: string; projectId: string; mutationId: string },
  step: WhiteboardRowStep, direction: Kept['direction']): void {
  const kept = hosts.get(store) ?? new Map<string, Kept>();
  hosts.set(store, kept);
  kept.set(mutationId, { memberId, projectId, step, direction, bytes: JSON.stringify(step.changes).length });
  const own = [...kept].filter(([, item]) => item.memberId === memberId && item.projectId === projectId);
  for (const [id] of own.slice(0, -MAX_WHITEBOARD_STEPS)) kept.delete(id);
  let bytes = [...kept.values()].reduce((sum, item) => sum + item.bytes, 0);
  for (const [id, item] of kept) {
    if (bytes <= MAX_KEPT_BYTES || kept.size === 1) break;
    kept.delete(id); bytes -= item.bytes;
  }
}
