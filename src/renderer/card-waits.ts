import type { CardWait } from '../shared/card-waits';
import type { WorkflowEdge } from '../shared/parallel-runs';
import { finishedColumnName } from '../shared/review-destination';
import type { TeamAgentScope } from '../shared/team-agent-setup';

export const WAIT_LIMIT = 8;

export interface WaitCard { id: string; title: string; columnId: string; position: number; revision?: number; archivedAt?: string | null; completedAt?: string | null }
export interface ShownWait extends CardWait {
  /** The run of a member behind the result. */
  runId?: string;
  /** A withdrawn team result needs its own review, never a hand release. */
  withdrawn?: 'manual' | 'plan' | 'workflow' | 'split' | 'whiteboard' | 'branch' | 'coordination';
  /** Not on the loaded team board. Without its content nobody can answer for it here. */
  away?: 'archive' | 'trash' | 'partial';
}
/** What the field, the front of a card and the question above the board need. An own project has it in its snapshot, a team board in `teamWaitBoard`. */
export interface WaitBoard {
  project: { id: string };
  columns: { id: string; name: string }[];
  cards: WaitCard[];
  references?: string[];
  splitParents?: string[];
  directLinks?: WorkflowEdge[];
  cardWaits?: Record<string, ShownWait[]>;
  sessions: { cardId: string; state: string }[];
  /** Only a part of the cards is loaded. */
  partial?: boolean;
}

export interface WaitActions {
  link: (cardId: string, prerequisiteCardId: string, waits: boolean) => Promise<unknown>;
  /** Missing where nobody can answer for a finished card right now. */
  release?: (wait: Pick<CardWait, 'cardId' | 'revision'>, cardIds: string[], released: boolean) => Promise<unknown>;
  /** Only the owner may ask about one withdrawn prerequisite on this project. */
  renewal?: Required<TeamAgentScope>;
  /** Why the links of a card stay as they are for now. */
  held?: (card: WaitCard) => 'rights' | 'busy' | 'offline' | undefined;
}
/** In an own project the person decides everything. */
export const ownWaitActions: WaitActions = {
  link: (cardId, prerequisiteCardId, waits) => window.studio.changeCardWait({ cardId, prerequisiteCardId, waits }),
  release: ({ cardId, revision }, cardIds, released) => window.studio.releaseCardWaits({ prerequisiteCardId: cardId, revision, cardIds, released }),
};

const inFinishedColumn = (snapshot: WaitBoard, card: WaitCard) => finishedColumnName(snapshot.columns.find(column => column.id === card.columnId)?.name ?? '');
/** Work is still ahead, so it matters what the card waits for. */
export const awaitsWork = (snapshot: WaitBoard, card: WaitCard) => !snapshot.references?.includes(card.id) && !card.archivedAt && !card.completedAt && !inFinishedColumn(snapshot, card);

export const waitsOf = (snapshot: WaitBoard, cardId: string): ShownWait[] => snapshot.cardWaits?.[cardId] ?? [];
export const waitingFor = (snapshot: WaitBoard, cardId: string): WaitCard[] =>
  snapshot.cards.filter(card => awaitsWork(snapshot, card) && waitsOf(snapshot, card.id).some(wait => !wait.holdOnly && wait.cardId === cardId));

/** Null where the card waits for nothing. */
export function waitStage(waits: CardWait[]): 'waiting' | 'free' | null {
  if (!waits.length) return null;
  return waits.every(wait => wait.state === 'done') ? 'free' : 'waiting';
}

// An independently finished run and an available input for the next workflow
// card are separate facts. This changes neither permissions nor the run gate.
function boardWaitStage(waits: CardWait[]) {
  return waits.some(wait => wait.reviewInWorkflow) ? 'waiting' : waitStage(waits);
}

/** What the front of a card says. Once work began or ended, it says that instead. */
export function shownWaitStage(snapshot: WaitBoard, card: WaitCard): ReturnType<typeof waitStage> {
  const stage = awaitsWork(snapshot, card) ? boardWaitStage(waitsOf(snapshot, card.id)) : null;
  return stage === 'free' && snapshot.sessions.some(session => session.cardId === card.id) ? null : stage;
}

export interface WaitCandidate { card: WaitCard; column: string; /** It already waits for this card, directly or through others. */ circle: boolean }

// On local boards a split can replace a manual choice by several endpoints,
// or hide a second manual link behind an inherited one to the same endpoint.
const splitLinks = (snapshot: WaitBoard) => snapshot.splitParents?.length ? snapshot.directLinks ?? [] : [];
export function splitWaitChoices(snapshot: WaitBoard, cardId: string): WaitCard[] {
  const direct = new Set(splitLinks(snapshot).filter(link => link.nextId === cardId).map(link => link.firstId));
  if (!direct.size) return [];
  const waits = waitsOf(snapshot, cardId);
  return snapshot.cards.filter(item => {
    if (item.archivedAt || !direct.has(item.id)) return false;
    const wait = waits.find(entry => entry.cardId === item.id);
    return wait ? wait.source === 'split' : snapshot.splitParents?.includes(item.id);
  });
}

/** Every card this one could wait for. What is still ahead comes first. */
export function waitCandidates(snapshot: WaitBoard, card: WaitCard): WaitCandidate[] {
  const chosen = new Set(waitsOf(snapshot, card.id).map(wait => wait.cardId));
  const links = splitLinks(snapshot);
  for (const link of links) if (link.nextId === card.id) chosen.add(link.firstId);
  const behind = new Set([card.id]);
  // The set grows while it is walked, so the whole chain is followed.
  for (const id of behind) {
    for (const [child, waits] of Object.entries(snapshot.cardWaits ?? {})) if (waits.some(wait => !wait.holdOnly && wait.cardId === id)) behind.add(child);
    for (const link of links) if (link.firstId === id) behind.add(link.nextId);
  }
  const place = new Map(snapshot.columns.map((column, index) => [column.id, index]));
  return snapshot.cards.filter(item => item.id !== card.id && !item.archivedAt && !chosen.has(item.id) && !snapshot.references?.includes(item.id))
    .map(item => ({ card: item, column: snapshot.columns.find(column => column.id === item.columnId)?.name ?? '', circle: behind.has(item.id), ahead: awaitsWork(snapshot, item) }))
    .sort((a, b) => Number(b.ahead) - Number(a.ahead) || (place.get(a.card.columnId) ?? 0) - (place.get(b.card.columnId) ?? 0) || a.card.position - b.card.position);
}

export interface PendingRelease { cardId: string; title: string; revision: number; cards: WaitCard[] }

/** Cards a person finished, each with the cards that wait for the confirmation. */
export function pendingReleases(snapshot: WaitBoard): PendingRelease[] {
  const found = new Map<string, PendingRelease>();
  for (const card of snapshot.cards) if (awaitsWork(snapshot, card)) for (const wait of waitsOf(snapshot, card.id)) if (wait.state === 'confirm' && !wait.away) {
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
export function noticeFreeCards(snapshot: WaitBoard): void {
  const memory = boardMemory(snapshot.project.id);
  const started = new Set(snapshot.sessions.map(session => session.cardId));
  const waiting = new Set<string>(), free = new Set<string>();
  for (const card of snapshot.cards) if (awaitsWork(snapshot, card)) {
    const stage = boardWaitStage(waitsOf(snapshot, card.id));
    if (stage === 'waiting') waiting.add(card.id);
    if (stage === 'free' && !started.has(card.id) && (memory.waiting.has(card.id) || memory.free.has(card.id))) free.add(card.id);
  }
  memory.waiting = waiting;
  memory.free = free;
}
