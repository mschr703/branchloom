import { endCardScript, hasScript, notePreparation, preparation, runCardScript, runningCardScript, scriptRuns } from './card-scripts';
import { repositoryOf, unlessSlow } from './git-defaults';
import { ensureCardWorktree } from './git-worktree';
import { cardRunGate } from './parallel-runs';
import type { StudioStore } from './store';
import { removedFolder } from './worktree-removal';

/** Only for a start by the person at this device. Queues, workflows and team members never get here, so they never start a script. */
export async function prepareCardFolder(store: StudioStore, cardId: string,
  request?: { signal: AbortSignal | undefined; predecessors: () => unknown; preparedFolder: () => void }): Promise<void> {
  const { projectId } = store.card(cardId);
  let repositoryId: string;
  try { repositoryId = repositoryOf(store.project(projectId).path).id; } catch (error) { return unlessSlow(error, undefined); /* The start itself names the reason. */ }
  if (!hasScript(store, repositoryId, 'prepare')) return;
  if (scriptRuns(cardId)) throw new Error('Das Vorbereitungsskript dieser Karte läuft noch.');
  const record = store.cardWorktree(cardId);
  if (record && !removedFolder(store, record)) {
    const noted = preparation(store, cardId);
    if (noted?.state !== 'open') return;
    // Someone already worked in it without the script, for example the queue.
    if (store.db.prepare('SELECT 1 FROM sessions WHERE card_id=? AND worktree_path=? AND started_at>=? LIMIT 1').get(cardId, record.path, noted.at)) return notePreparation(store, cardId, null);
  }
  if (!cardRunGate(store, cardId).canStart) return;
  request?.predecessors();
  // Noted first, so that a folder whose creation was interrupted is still prepared.
  notePreparation(store, cardId, 'open');
  ensureCardWorktree(store, cardId);
  request?.preparedFolder();
  const pending = runCardScript(store, cardId, 'prepare'), own = runningCardScript(cardId);
  const stop = () => { if (own && runningCardScript(cardId) === own) endCardScript(cardId); };
  request?.signal?.addEventListener('abort', stop, { once: true });
  try { await pending; }
  finally { request?.signal?.removeEventListener('abort', stop); }
  notePreparation(store, cardId, 'done');
}
