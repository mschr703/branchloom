import type { AnswerLanguage } from './answer-language';
import type { EventKind } from './event-notices';

/** The manager never looks more often than once an hour. */
export const WATCH_HOURS = [1, 2, 3, 4, 6, 8, 12, 24] as const;
export const DEFAULT_WATCH_HOURS = 3;
/** After that it asks whether to go on. */
export const WATCH_DAYS = 7;
export const MAX_WATCH_GOAL = 1_000;
/** Cards that one look can judge. The others follow in the next one. */
export const MAX_WATCH_CARDS = 20;

/** Where a statement can be read. The report of the agent is only what it says about itself. */
export type WatchSource = 'test' | 'review' | 'files' | 'report';
export interface WatchPoint {
  /** Null when the card has no criteria and the manager took the point from its text. */
  criterionId: string | null; text: string;
  state: 'met' | 'open' | 'unproven';
  source: WatchSource | null;
  /** Found word for word in that source. */
  quote: string;
}
export type WatchVerdict = 'fits' | 'gaps' | 'unproven';
export interface WatchCard { cardId: string; title: string; state: WatchVerdict; /** The manager's own words. */ reason: string; points: WatchPoint[]; testFailed: boolean }
export type CardWatchCheck = WatchCard & { checkedAt: string; /** An agent has worked on the card since. */ outdated: boolean };
/** What this device saved about a run, without a model. */
export interface WatchHint { key: string; kind: EventKind; cardId: string | null; title: string; at: string }

/** Why no look follows by itself any more. */
export type WatchQuestion = 'expired' | 'failed' | 'recipient';
export interface WatchOrder {
  goal: string; everyHours: number;
  /** 'asks': it stopped and waits for an answer. */
  state: 'on' | 'off' | 'asks'; question: WatchQuestion | null;
  until: string; nextAt: string;
}
export interface WatchReport {
  id: number; by: 'plan' | 'person'; startedAt: string; endedAt: string | null;
  /** 'quiet': nothing had happened, so nobody was asked. */
  state: 'running' | 'done' | 'quiet' | 'failed';
  cards: WatchCard[]; hints: WatchHint[];
  /** What the order asked for beyond the single cards. */
  note: string;
  /** Finished cards that did not fit into this look. */
  left: number;
  /** Their text or report looks like it contains a secret. */
  withheld: Array<{ id: string; title: string }>;
  problem: string | null;
  seen: boolean;
}
export interface WatchOverview {
  order: WatchOrder | null;
  /** Newest first. */
  reports: WatchReport[];
  /** The whole project is paused, so nobody looks. */
  paused: boolean;
}
export interface WatchRequest { projectId: string; goal: string; everyHours: number; recipientKey: string; language: AnswerLanguage }
export interface WatchLook { projectId: string; recipientKey: string; language: AnswerLanguage }

/** Counts what a person should know about. Without evidence nothing is claimed, so that alone is no alarm. */
export const needsAttention = ({ cards, hints }: Pick<WatchReport, 'cards' | 'hints'>): number => cards.filter(card => card.state === 'gaps').length + hints.length;

/** The model judges single points. What they add up to follows from fixed rules. */
export function cardVerdict(points: readonly Pick<WatchPoint, 'state' | 'source'>[], testFailed: boolean): WatchVerdict {
  if (testFailed || points.some(point => point.state === 'open')) return 'gaps';
  return points.length && points.every(point => point.state === 'met' && point.source && point.source !== 'report') ? 'fits' : 'unproven';
}

const looks = /(?<!\p{L})(?:(?:nach|drauf|rein)?(?:schau|guck|kuck)\p{L}*|sieh|(?:über|nach)?prüf\p{L}*|kontrollier\p{L}*|(?:nach)?check\p{L}*|nach(?:zu)?seh\p{L}*|look|review|verify|watch)(?!\p{L})/iu;
const asks = /^(?:wie|was|wann|warum|wieso|wer|wo|welche\p{L}*|how|what|when|why|who|where|which)(?!\p{L}).*\?\s*$/isu;
const builds = /^(?:bitte |please )?(?:bau|erstell|programmier|implementier|entwickl|schreib|build|create|implement|write|add)\p{L}*(?!\p{L})/iu;
const words: Record<string, number> = { eine: 1, einer: 1, zwei: 2, drei: 3, vier: 4, fünf: 5, sechs: 6, acht: 8, zehn: 10, zwölf: 12, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, eight: 8, ten: 10, twelve: 12 };
const nearest = (hours: number) => WATCH_HOURS.find(value => value >= hours) ?? 24;

/** How often an order asks for a look, or null for any other message. It only opens the form, nothing starts by itself. */
export function watchOrderHours(message: string): number | null {
  const text = message.trim();
  if (!text || text.length > MAX_WATCH_GOAL || !looks.test(text) || asks.test(text) || builds.test(text)) return null;
  const every = text.match(/(?<!\p{L})(?:alle|jede|every)\s+(?:(\d{1,3})|(\p{L}+))\s*(?:stunden?|std|hours?|h)(?!\p{L})/iu);
  if (every) return every[1] ? nearest(Number(every[1])) : words[every[2]!.toLowerCase()] ? nearest(words[every[2]!.toLowerCase()]!) : DEFAULT_WATCH_HOURS;
  if (/(?<!\p{L})(?:(?:alle|every)\s+\d{1,3}\s*min\p{L}*|stündlich|jede stunde|hourly|every hour)(?!\p{L})/iu.test(text)) return 1;
  if (/(?<!\p{L})(?:täglich|jeden tag|einmal am tag|daily|every day|once a day)(?!\p{L})/iu.test(text)) return 24;
  return /(?<!\p{L})(?:regelmäßig|regelmässig|regularly)(?!\p{L})/iu.test(text) ? DEFAULT_WATCH_HOURS : null;
}
