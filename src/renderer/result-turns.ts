import { useSyncExternalStore } from 'react';
import type { ResultBatchCard, ResultBatchPreview } from '../shared/result-batch';

/** Where a confirmed selection stands on its way into a project without a test. */
export interface ResultTurns { cards: ResultBatchCard[]; done: number; state: 'running' | 'stopping' | 'stopped' | 'done'; problem?: unknown }

// The person can leave the page while the cards go in, and finds the same state when they come back.
const turns = new Map<string, ResultTurns>(), listeners = new Set<() => void>();
function put(projectId: string, next?: ResultTurns) {
  if (next) turns.set(projectId, next); else turns.delete(projectId);
  for (const tell of listeners) tell();
}
const moving = (state?: ResultTurns) => state?.state === 'running' || state?.state === 'stopping';

/** One card after another, each on top of exactly what the last one left. The first one that needs a person ends it. */
export async function takeTurns({ projectId, cards, targetHead }: ResultBatchPreview): Promise<void> {
  if (moving(turns.get(projectId))) return;
  let now: ResultTurns = { cards, done: 0, state: 'running' }, target = targetHead;
  put(projectId, now);
  for (const { cardId, sourceHead } of cards) {
    try {
      target = (await window.studio.adoptResultInTurn({ projectId, cardId, sourceHead, targetHead: target, confirm: true, withoutTest: true })).integratedHead;
    } catch (problem) { return put(projectId, { ...now, state: 'stopped', problem }); }
    const done = now.done + 1, asked = turns.get(projectId)?.state === 'stopping';
    now = { cards, done, state: done === cards.length ? 'done' : asked ? 'stopped' : 'running' };
    put(projectId, now);
    if (now.state !== 'running') return;
  }
}

/** The card that is on its way still arrives. */
export function stopTurns(projectId: string): void {
  const now = turns.get(projectId);
  if (now?.state === 'running') put(projectId, { ...now, state: 'stopping' });
}
export const forgetTurns = (projectId: string): void => { if (!moving(turns.get(projectId))) put(projectId); };

const listen = (tell: () => void) => { listeners.add(tell); return () => { listeners.delete(tell); }; };
export const useResultTurns = (projectId: string): ResultTurns | undefined => useSyncExternalStore(listen, () => turns.get(projectId));
