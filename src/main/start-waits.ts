import type Database from 'better-sqlite3';
import type { CardStartRequest, WaitingStart } from '../shared/start-package';
import { heldStarts, holdStart } from './device-runs';
import { cardRunGate } from './parallel-runs';
import { usesStudio } from './roblox-studio';
import type { StudioStore } from './store';

/** Whoever asked first is first in the map. It ends with the app: an agent that starts by itself after a restart would surprise everybody. */
const lines = new WeakMap<Database.Database, Map<string, { asked: WaitingStart; full: () => boolean; go: () => void; stop: () => void }>>();
const lineOf = ({ db }: StudioStore) => lines.get(db) ?? lines.set(db, new Map()).get(db)!;

/** Only a place is missing, on this device or in Roblox Studio. The start itself says everything else that holds a card back. */
function noPlace(store: StudioStore, { cardId, agentId, mode }: CardStartRequest): boolean {
  try {
    const inStudio = agentId !== undefined && mode !== 'interactive' && usesStudio(store, cardId, store.agent(agentId));
    return cardRunGate(store, cardId, undefined, inStudio).waitsForSlot === true;
  } catch { return false; }
}

export const waitingStart = (store: StudioStore, cardId: string): WaitingStart | undefined => lineOf(store).get(cardId)?.asked;

/** A person asked for the start of this card, and it waits or is being prepared. Nobody else may take the card then. */
export const startAsked = (store: StudioStore, cardId: string): boolean => lineOf(store).has(cardId) || heldStarts(store.db).some(start => start.cardId === cardId);

/** Call when a place may be free, before a queue takes it for its next card. */
export function advanceStarts(store: StudioStore): void {
  for (const wait of lineOf(store).values()) if (!wait.full()) wait.go();
}

export function endStartWait(store: StudioStore, cardId: string): void { lineOf(store).get(cardId)?.stop(); }

/** Runs the start a person asked for as soon as there is a place. Null when the person stopped waiting. */
export async function startWhenFree<T>(store: StudioStore, request: CardStartRequest, start: () => Promise<T>, onFree: (projectId: string) => void): Promise<T | null> {
  const { cardId, agentId, model, effort, prompt } = request, line = lineOf(store), { projectId } = store.card(cardId), full = () => noPlace(store, request);
  if (line.has(cardId)) throw new Error('This card already waits for a free place.');
  const take = () => holdStart(store.db, { projectId, cardId });
  const giveBack = full() ? await new Promise<(() => void) | null>((resolve) => {
    line.set(cardId, { asked: { agentId, model, effort, prompt }, full, go: () => { line.delete(cardId); resolve(take()); }, stop: () => { line.delete(cardId); resolve(null); } });
  }) : take();
  if (!giveBack) return null;
  try { return await start(); } finally { giveBack(); onFree(projectId); }
}
