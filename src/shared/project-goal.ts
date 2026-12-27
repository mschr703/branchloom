import { readQuestions, type DraftQuestion } from './card-questions';
import { chosenCards } from './starter-pack';

/** What a goal and one proposal may hold. */
export const GOAL_LIMITS = { title: 90, text: 800, signs: 6, sign: 200, parts: 12, partTitle: 120, partText: 3_000, points: 5, point: 300, after: 8, goals: 20 } as const;

/** One card of a proposal. */
export interface GoalPart {
  /** Its name in this proposal. For a card that is on the board already, its number. */
  key: string;
  title: string;
  description: string;
  /** When the card is done. */
  points: string[];
  /** What has to be finished first: keys of parts further up, or numbers of cards on the board. */
  after: string[];
  /** Positions in the signs of the goal that this card brings about. */
  signs: number[];
  /** The card exists already and stays as it is. */
  cardId?: string;
  /** What only the person can know about it. Without an answer it stays with the card. */
  questions?: DraftQuestion[];
  /** The person does not want this one. */
  out?: true;
}
/** A draft. Nothing of it stands on the board before a person has confirmed it. */
export interface GoalProposal { title: string; text: string; /** What people see once the goal is reached. */ signs: string[]; parts: GoalPart[] }

export interface GoalCard { cardId: string; signs: number[] }
/** Something people should be able to do in the finished product. It takes several cards. */
export interface ProjectGoal {
  id: string;
  title: string;
  text: string;
  signs: string[];
  /** In the order of the work. */
  cards: GoalCard[];
  /** Cards that nobody has confirmed yet. */
  draft?: GoalProposal;
  createdAt: string;
  /** Only a person says so. */
  reachedAt?: string;
}

export type GoalCall = { projectId: string } & (
  | { action: 'propose'; /** Missing for a new goal. */ goalId?: string; proposal: GoalProposal }
  | { action: 'create'; goalId: string; proposal: GoalProposal; /** The running queue leaves the new cards alone until a person lets each one go. */ hold?: boolean }
  /** `release` lets its cards go that the running queue still leaves alone. */
  | { action: 'discard' | 'reach' | 'reopen' | 'remove' | 'release'; goalId: string }
  | { action: 'leave'; goalId: string; cardId: string });
export interface GoalAnswer {
  goals: ProjectGoal[];
  /** The goal the call was about, as long as it exists. */
  goalId?: string;
  created?: number;
  /** Only the cards inserted by this confirmation, in the reviewed order. */
  createdCardIds?: string[];
}

const record = (value: unknown) => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
const list = (value: unknown): unknown[] => Array.isArray(value) ? value : [];
const words = (value: unknown, limit: number) => typeof value === 'string' ? value.replaceAll('\0', '').replace(/\r\n?/gu, '\n').trim().slice(0, limit).replace(/[\ud800-\udbff]$/u, '').trimEnd() : '';
const line = (value: unknown, limit: number) => words(typeof value === 'string' ? value.replace(/\s+/gu, ' ') : value, limit);
const KEY = 64;

/** Reads a proposal of an agent, a window or the disk. What does not fit is left out, and what pointed there follows. */
export function readProposal(value: unknown): GoalProposal {
  const item = record(value), signs: string[] = [], places = new Map<number, number>();
  for (const [index, sign] of list(item.signs).entries()) {
    const text = line(sign, GOAL_LIMITS.sign);
    if (!text || signs.length === GOAL_LIMITS.signs) continue;
    places.set(index, signs.length);
    signs.push(text);
  }
  const given = list(item.parts).map(record), keys = new Set(given.map(part => part.key)), parts: GoalPart[] = [];
  for (const part of given) {
    const key = part.key, cardId = typeof part.cardId === 'string' && part.cardId.length <= KEY ? part.cardId : undefined;
    if (typeof key !== 'string' || !key || key.length > KEY || parts.length === GOAL_LIMITS.parts || parts.some(earlier => earlier.key === key || cardId && earlier.cardId === cardId)) continue;
    // Only cards further up count, so no two of them can wait for each other.
    const after = [...new Set(list(part.after))].filter((id): id is string => typeof id === 'string' && !!id && id.length <= KEY && (keys.has(id) ? parts.some(earlier => earlier.key === id) : true));
    const questions = cardId ? [] : readQuestions(part.questions);
    parts.push({ key, title: line(part.title, GOAL_LIMITS.partTitle), description: cardId ? '' : words(part.description, GOAL_LIMITS.partText),
      points: cardId ? [] : list(part.points).map(point => line(point, GOAL_LIMITS.point)).filter(Boolean).slice(0, GOAL_LIMITS.points),
      after: cardId ? [] : after.slice(0, GOAL_LIMITS.after), signs: [...new Set(list(part.signs).flatMap(sign => places.get(sign as number) ?? []))].sort((a, b) => a - b),
      ...(cardId && { cardId }), ...(questions.length && { questions }), ...(part.out === true && { out: true as const }) });
  }
  return { title: line(item.title, GOAL_LIMITS.title), text: words(item.text, GOAL_LIMITS.text), signs, parts };
}

/** What would come onto the board. Whoever waited for a card that was left out waits for what it waited for. */
export const chosenParts = ({ parts }: Pick<GoalProposal, 'parts'>): GoalPart[] => {
  const out = new Set(parts.filter(part => part.out).map(part => part.key));
  return chosenCards(parts, key => !out.has(key));
};

/** Signs that no card brings about. */
export const uncoveredSigns = (signs: readonly string[], cards: readonly { signs: readonly number[] }[]): number[] =>
  signs.flatMap((_, index) => cards.some(card => card.signs.includes(index)) ? [] : [index]);

/** Cards of the goal point to its signs by their place. So the known signs keep it, and only new ones follow. */
export function joinSigns(known: readonly string[], proposal: GoalProposal): GoalProposal {
  if (!known.length) return proposal;
  const same = (text: string) => text.normalize('NFKC').toLowerCase(), signs = [...known];
  const places = proposal.signs.map(sign => {
    const found = signs.findIndex(item => same(item) === same(sign));
    return found >= 0 ? found : signs.length < GOAL_LIMITS.signs ? signs.push(sign) - 1 : -1;
  });
  return { ...proposal, signs, parts: proposal.parts.map(part => ({ ...part, signs: [...new Set(part.signs.map(sign => places[sign] ?? -1))].filter(place => place >= 0).sort((a, b) => a - b) })) };
}
