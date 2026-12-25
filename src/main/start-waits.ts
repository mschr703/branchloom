import type Database from 'better-sqlite3';
import type { CardStartRequest, WaitingStart } from '../shared/start-package';
import { heldStarts, holdStart } from './device-runs';
import { cardRunGate } from './parallel-runs';
import type { StudioStore } from './store';

/** Whoever asked first is first in the map. It ends with the app: an agent that starts by itself after a restart would surprise everybody. */
const lines = new WeakMap<Database.Database, Map<string, { asked: WaitingStart; go: () => void; stop: () => void }>>();
const lineOf = ({ db }: StudioStore) => lines.get(db) ?? lines.set(db, new Map()).get(db)!;

/** Only a place is missing. The start itself says everything else that holds a card back. */
function noPlace(store: StudioStore, cardId: string): boolean {
  try { return cardRunGate(store, cardId).waitsForSlot === true; } catch { return false; }
}

export const waitingStart = (store: StudioStore, cardId: string): WaitingStart | undefined => lineOf(store).get(cardId)?.asked;

/** A person asked for the start of this card, and it waits or is being prepared. Nobody else may take the card then. */
export const startAsked = (store: StudioStore, cardId: string): boolean => lineOf(store).has(cardId) || heldStarts(store.db).some(start => start.cardId === cardId);

/** Call when a place may be free, before a queue takes it for its next card. */
export function advanceStarts(store: StudioStore): void {
  for (const [cardId, wait] of lineOf(store)) if (!noPlace(store, cardId)) wait.go();
}

export function endStartWait(store: StudioStore, cardId: string): void { lineOf(store).get(cardId)?.stop(); }

/** Runs the start a person asked for as soon as there is a place. Null when the person stopped waiting. */
export async function startWhenFree<T>(store: StudioStore, { cardId, agentId, model, effort, prompt }: CardStartRequest, start: () => Promise<T>, onFree: (projectId: string) => void): Promise<T | null> {
  const line = lineOf(store), { projectId } = store.card(cardId);
  if (line.has(cardId)) throw new Error('This card already waits for a free place.');
  const take = () => holdStart(store.db, { projectId, cardId });
  const giveBack = noPlace(store, cardId) ? await new Promise<(() => void) | null>((resolve) => {
    line.set(cardId, { asked: { agentId, model, effort, prompt }, go: () => { line.delete(cardId); resolve(take()); }, stop: () => { line.delete(cardId); resolve(null); } });
  }) : take();
  if (!giveBack) return null;
  try { return await start(); } finally { giveBack(); onFree(projectId); }
}
