import { answerLanguage, type AnswerLanguage } from './answer-language';
import type { RoleScope } from './custom-roles';
import type { DictationLanguage } from './dictation-language';
import type { QuestionLook } from './question';
import type { Combo } from './shortcuts';
import type { SpeechModelId } from './speech-models';
import type { AgentPreset } from './types';

/** A person uses their app or game, talks about it and takes pictures. Cards come out of it at the end. */
export type FeedbackScope = RoleScope;

export const MAX_FEEDBACK_PICTURES = 30;
export const MAX_FEEDBACK_MS = 60 * 60_000;
export const MAX_FEEDBACK_CARDS = 40;
/** A picture lies in the corner for this long. Whoever does not click it keeps it as it is. */
export const PICTURE_SHOWN_MS = 3_000;

export const FEEDBACK_TITLE = 120, FEEDBACK_TEXT = 4_000;
export { MAX_WHITEBOARD_IMAGE_SOURCE_BYTES as FEEDBACK_PNG_BYTES } from './types';

/** Times count from the first word of the round, without its breaks, in milliseconds. */
export interface FeedbackPiece { id: number; at: number; until: number;
  /** `null`: the speech model gave no words for something that was said. */ text: string | null }
export interface FeedbackPicture { id: string; at: number; width: number; height: number;
  /** The person drew on it. */ marked: boolean }

export interface FeedbackDraft { key: string; title: string; description: string; pieces: number[]; pictures: string[] }
/** What the project already plans. It becomes no card, but the person sees it. */
export interface FeedbackPlanned { kind: 'card' | 'idea'; id: string; title: string; place: string; pieces: number[]; pictures: string[];
  /** Nobody said it, it is an error of the test game. This card comes out of it when the person wants another one. */ draft?: FeedbackDraft }
export interface FeedbackPlan {
  /** A typed draft with an optional local picture, without a recording or an agent. */
  written?: true;
  /** The agent that made the cards, or null when no agent read the feedback. */ by: string | null;
  drafts: FeedbackDraft[];
  planned: FeedbackPlanned[];
  /** Read and found to be no feedback, such as words to somebody else in the room. */ aside: number[];
  /** Neither a card nor anything above took these up. */ open: number[];
  openPictures: string[];
  /** Looked like credentials, so the agent never got them. */ withheld: number[];
  /** What was already created before the connection broke. */ created?: FeedbackCreated[];
}
export interface FeedbackCreated { key: string; cardId: string; title: string }

/** Errors that Roblox Studio showed while somebody tested the game. */
export interface FeedbackStudio { place: string;
  /** Nobody spoke, and no other picture was taken. */ only: boolean;
  /** Different errors that did not fit. */ more: number;
  /** The test game had already ended, or Studio gave none. */ noPicture?: 'stopped' | 'failed' }

export type FeedbackMicrophone = 'denied' | 'none' | 'missing' | 'inUse' | 'unavailable' | 'failed' | 'lost' | 'locked';
/** `unwritten`: the sound comes in, but the model makes no words of it. */
export type FeedbackProblem = FeedbackMicrophone | 'picture' | 'tooManyPictures' | 'tooLong' | 'unwritten';

export interface FeedbackRound {
  id: string;
  projectId: string;
  workspaceId: string | null;
  startedAt: string;
  state: 'starting' | 'recording' | 'paused' | 'finishing' | 'ended';
  /** The app ended in the middle of the round. */ interrupted: boolean;
  /** Time with an open microphone. While it is open, `since` counts on. */ spokenMs: number;
  since: number | null;
  /** Pieces whose words are still on their way. */ waiting: number;
  pieces: FeedbackPiece[];
  pictures: FeedbackPicture[];
  problem?: FeedbackProblem;
  plan?: FeedbackPlan;
  studio?: FeedbackStudio;
  /** The agent is reading right now. */ asking: boolean;
  /** Why it could not. */ failure?: string;
}

export type FeedbackReader = Pick<AgentPreset, 'id' | 'name' | 'kind' | 'model'>;
export interface FeedbackView {
  round: FeedbackRound | null;
  /** Another project is being recorded right now. */ elsewhere: string | null;
  readers: FeedbackReader[];
  readerId: string | null;
  /** The game in Roblox Studio whose errors can become cards. */ studio?: string;
  /** Only on the response to an explicit import, never saved with the round. */
  notice?: 'no-errors' | 'no-new-errors';
}

export interface FeedbackVoice { microphone: string; model: SpeechModelId; detect: boolean; language: DictationLanguage }
export interface FeedbackStart { voice: FeedbackVoice; look: QuestionLook; language: string;
  /** Takes a picture while the round runs, also outside of the app. */ keys: Combo[];
  readerId: string | null }

export type FeedbackCall = FeedbackScope & (
  | { action: 'read' | 'pause' | 'resume' | 'photo' | 'finish' }
  | ({ action: 'start' } & FeedbackStart)
  | { action: 'write'; language: string; text: string; png?: Uint8Array }
  | { action: 'errors'; language: string }
  | { action: 'ask'; roundId: string; /** `null` sorts without an agent. */ readerId: string | null; language: string }
  | { action: 'discard'; roundId: string });
export type FeedbackCardsInput = FeedbackScope & { roundId: string; columnId: string; drafts: FeedbackDraft[] };
export interface FeedbackCardsResult { cards: FeedbackCreated[];
  /** Why the rest could not be created. The round stays and can go on. */ failure?: string }

/** A picture on a finished card, with the words around it. */
export interface CardFeedbackPicture { id: string; said: string; marked: boolean; takenAt: string }
export interface CardFeedbackScope { cardId: string; workspaceId?: string }

/** What the small windows of a round show. */
export interface FeedbackBar {
  state: FeedbackRound['state'];
  spokenMs: number;
  since: number | null;
  pictures: number;
  problem?: FeedbackProblem;
  photoKeys: Combo[];
  microphone: string;
  language: string;
  look: QuestionLook;
}
export type FeedbackWindowView = { kind: 'bar'; bar: FeedbackBar }
  | { kind: 'picture'; id: string; shownMs: number; language: string; look: QuestionLook }
  | { kind: 'draw'; id: string; language: string; look: QuestionLook; /** The round ends, so what is drawn by now counts. */ done?: true };
export interface FeedbackWindowAPI {
  view(): Promise<FeedbackWindowView>;
  onView(callback: (view: FeedbackWindowView) => void): () => void;
  /** What the microphone does. `closed` answers a pause or the end, after the last piece. */
  microphone(state: 'open' | 'closed' | FeedbackMicrophone): Promise<void>;
  /** Samples since the microphone was opened. */
  piece(from: number, until: number, wav: Uint8Array): Promise<void>;
  photo(): Promise<void>;
  pause(): Promise<void>;
  resume(): Promise<void>;
  finish(): Promise<void>;
  /** The person drags the bar. */
  move(x: number, y: number): Promise<void>;
  picture(): Promise<Uint8Array>;
  /** The pointer rests on the small picture. */
  hold(on: boolean): Promise<void>;
  draw(): Promise<void>;
  /** `null` keeps the picture as it was. */
  drawn(png: Uint8Array | null): Promise<void>;
}

/** The words that were said about a picture: shortly before it and until the talk moves on. */
export function wordsAround(at: number, pieces: readonly FeedbackPiece[]): string {
  const said = pieces.filter((piece): piece is FeedbackPiece & { text: string } => piece.text !== null);
  const near = said.filter(piece => piece.until >= at - 10_000 && piece.at <= at + 20_000);
  return (near.length ? near : said).map(piece => piece.text).join(' ');
}

const saidWords: Record<AnswerLanguage, (text: string) => string> = { de: text => `Gesagt: „${text}“`, en: text => `Said: “${text}”`, fr: text => `Dit : « ${text} »`,
  'zh-CN': text => `原话：“${text}”`, ru: text => `Сказано: «${text}»` };
/** The exact words belong to the card, whoever reworded the rest. */
export function withWords(description: string, pieces: readonly number[], round: { pieces: readonly FeedbackPiece[]; language: string }): string {
  const chosen = round.pieces.filter(({ id, text }) => text !== null && pieces.includes(id));
  if (!chosen.length) return description.trim();
  const text = chosen.map((piece, index) => {
    const before = chosen[index - 1];
    return (before && round.pieces.indexOf(piece) !== round.pieces.indexOf(before) + 1 ? '… ' : '') + piece.text;
  }).join(' ');
  return [description.trim(), saidWords[answerLanguage(round.language)](text)].filter(Boolean).join('\n\n');
}
/** The first sentence, cut at a word. */
export function shortTitle(text: string): string {
  const sentence = text.split(/(?<=[.!?。！？])\s/u)[0]!.trim();
  return sentence.length <= 70 ? sentence.replace(/[.。]$/u, '') : sentence.slice(0, 68).replace(/\s+\S*$/u, '') + ' …';
}

/** How Electron names a key for the whole computer. `null`: this one only works inside of the app. */
export function acceleratorOf(combo: Combo): string | null {
  if (combo.startsWith('Mouse')) return null;
  const parts = combo.endsWith('++') ? [...combo.slice(0, -2).split('+'), 'Plus'] : combo.split('+'), key = parts.pop()!;
  const names: Record<string, string> = { Enter: 'Return', ArrowUp: 'Up', ArrowDown: 'Down', ArrowLeft: 'Left', ArrowRight: 'Right' };
  if (!names[key] && !/^(?:[A-Z0-9]|F\d{1,2}|Space|Home|End|PageUp|PageDown|Insert|Delete|Plus|[!-/:-@[-`{-~])$/.test(key)) return null;
  // A letter alone would be missing everywhere else while the round runs.
  if (!parts.some(part => part === 'Mod' || part === 'Alt') && !/^F\d{1,2}$/.test(key)) return null;
  return [...parts.map(part => part === 'Mod' ? 'CommandOrControl' : part), names[key] ?? key].join('+');
}

export const feedbackClock = (ms: number): string => `${Math.floor(ms / 60_000)}:${String(Math.floor(ms / 1_000) % 60).padStart(2, '0')}`;
