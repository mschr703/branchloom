import type { CardWait } from '../shared/card-waits';
import { finishedColumnName } from '../shared/review-destination';
import type { Card, ProjectSnapshot } from '../shared/types';

export const WAIT_LIMIT = 8;

const inFinishedColumn = (snapshot: ProjectSnapshot, card: Card) => finishedColumnName(snapshot.columns.find(column => column.id === card.columnId)?.name ?? '');
/** Work is still ahead, so it matters what the card waits for. */
export const awaitsWork = (snapshot: ProjectSnapshot, card: Card) => !snapshot.references?.includes(card.id) && !card.archivedAt && !card.completedAt && !inFinishedColumn(snapshot, card);

export const waitsOf = (snapshot: ProjectSnapshot, cardId: string): CardWait[] => snapshot.cardWaits?.[cardId] ?? [];
export const waitingFor = (snapshot: ProjectSnapshot, cardId: string): Card[] =>
  snapshot.cards.filter(card => awaitsWork(snapshot, card) && waitsOf(snapshot, card.id).some(wait => wait.cardId === cardId));

/** Null where the card waits for nothing or the team decides. */
export function waitStage(waits: CardWait[]): 'waiting' | 'free' | null {
  if (!waits.length || waits.some(wait => wait.state === null)) return null;
  return waits.every(wait => wait.state === 'done') ? 'free' : 'waiting';
}

/** What the front of a card says. Once work began or ended, it says that instead. */
export function shownWaitStage(snapshot: ProjectSnapshot, card: Card): ReturnType<typeof waitStage> {
  const stage = awaitsWork(snapshot, card) ? waitStage(waitsOf(snapshot, card.id)) : null;
  return stage === 'free' && snapshot.sessions.some(session => session.cardId === card.id) ? null : stage;
}

export interface WaitCandidate { card: Card; column: string; /** It already waits for this card, directly or through others. */ circle: boolean }

/** Every card this one could wait for. What is still ahead comes first. */
export function waitCandidates(snapshot: ProjectSnapshot, card: Card): WaitCandidate[] {
  const chosen = new Set(waitsOf(snapshot, card.id).map(wait => wait.cardId));
  const behind = new Set([card.id]);
  // The set grows while it is walked, so the whole chain is followed.
  for (const id of behind) for (const [child, waits] of Object.entries(snapshot.cardWaits ?? {})) if (waits.some(wait => wait.cardId === id)) behind.add(child);
  const place = new Map(snapshot.columns.map((column, index) => [column.id, index]));
  return snapshot.cards.filter(item => item.id !== card.id && !item.archivedAt && !chosen.has(item.id) && !snapshot.references?.includes(item.id))
    .map(item => ({ card: item, column: snapshot.columns.find(column => column.id === item.columnId)?.name ?? '', circle: behind.has(item.id), ahead: awaitsWork(snapshot, item) }))
    .sort((a, b) => Number(b.ahead) - Number(a.ahead) || (place.get(a.card.columnId) ?? 0) - (place.get(b.card.columnId) ?? 0) || a.card.position - b.card.position);
}

export interface PendingRelease { cardId: string; title: string; revision: number; cards: Card[] }

/** Cards a person finished, each with the cards that wait for the confirmation. */
export function pendingReleases(snapshot: ProjectSnapshot): PendingRelease[] {
  const found = new Map<string, PendingRelease>();
  for (const card of snapshot.cards) if (awaitsWork(snapshot, card)) for (const wait of waitsOf(snapshot, card.id)) if (wait.state === 'confirm') {
    const entry = found.get(wait.cardId) ?? { cardId: wait.cardId, title: wait.title, revision: wait.revision, cards: [] };
    entry.cards.push(card);
    found.set(wait.cardId, entry);
  }
  return [...found.values()];
}

interface BoardMemory { waiting: Set<string>; free: Set<string>; later: Set<string> }
const boards = new Map<string, BoardMemory>();
/** What the board already said in this run of the app. It stays while another view is open. */
export function boardMemory(projectId: string): BoardMemory {
  return boards.get(projectId) ?? boards.set(projectId, { waiting: new Set(), free: new Set(), later: new Set() }).get(projectId)!;
}

/** Notes which cards stopped waiting since the last look. */
export function noticeFreeCards(snapshot: ProjectSnapshot): void {
  const memory = boardMemory(snapshot.project.id);
  const running = new Set(snapshot.sessions.filter(session => session.state === 'running').map(session => session.cardId));
  const waiting = new Set<string>(), free = new Set<string>();
  for (const card of snapshot.cards) if (awaitsWork(snapshot, card)) {
    const stage = waitStage(waitsOf(snapshot, card.id));
    if (stage === 'waiting') waiting.add(card.id);
    if (stage === 'free' && !running.has(card.id) && (memory.waiting.has(card.id) || memory.free.has(card.id))) free.add(card.id);
  }
  memory.waiting = waiting;
  memory.free = free;
}
