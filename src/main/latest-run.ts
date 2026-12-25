import type { LastRunDoubt } from '../shared/integration-evidence';
import type { StudioStore } from './store';
import { basisSessionBlocker } from './worktree-basis-receipts';

type Run = { id: string; state: string; exit_code: number | null; worktree_path: string | null };
const latest = (store: StudioStore, cardId: string, path: string | null = null) => store.db.prepare(`SELECT id, state, exit_code, worktree_path FROM sessions
  WHERE card_id = @cardId AND (@path IS NULL OR worktree_path = @path) ORDER BY started_at DESC, rowid DESC LIMIT 1`).get({ cardId, path }) as Run | undefined;

/**
 * How the work in the folder of a card was left. `stopped` and `elsewhere` leave the answer to a person.
 * Null when no run finished there or an agent still works.
 */
export function latestRunEnd(store: StudioStore, cardId: string, worktreePath: string): 'finished' | LastRunDoubt | null {
  const last = latest(store, cardId), here = last?.worktree_path === worktreePath ? last : latest(store, cardId, worktreePath);
  if (!last || !here || last.state === 'running' || basisSessionBlocker(store, here.id)) return null;
  if (here.state === 'stopped') return 'stopped';
  return here.state !== 'exited' || here.exit_code !== 0 ? null : here === last ? 'finished' : 'elsewhere';
}
