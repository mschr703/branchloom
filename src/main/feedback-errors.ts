import { MAX_FEEDBACK_CARDS, type FeedbackPlan } from '../shared/feedback-round';
import { finishedColumnName } from '../shared/review-destination';
import type { Card, Column } from '../shared/types';
import { pictureHead } from './diff-pictures';
import type { SavedErrors, SavedRound, Shot } from './feedback-rounds';
import type { PlayTest } from './roblox-studio';
import { errorCard, sameError, type StudioError } from './studio-errors';

const MOST_AT_ONCE = MAX_FEEDBACK_CARDS / 2;

type Board = { cards: readonly (Pick<Card, 'id' | 'columnId' | 'title'> & Partial<Pick<Card, 'description' | 'archivedAt' | 'completedAt'>>)[]; columns: readonly Pick<Column, 'id' | 'name'>[] };

/** What Studio showed, as a picture of a round. Null when it is none. */
export function studioShot(bytes: Buffer | null): Shot | null {
  const head = bytes && pictureHead(bytes), type = head?.type === 'image/png' ? 'png' : head?.type === 'image/jpeg' ? 'jpg' : null;
  return head && type && head.width > 0 && head.height > 0 ? { bytes: bytes!, type, width: head.width, height: head.height } : null;
}

/** Drafts of new errors. What an open card already asks for gets none. A finished card did not help, so its error counts as new. */
export function foundErrors(fresh: readonly StudioError[], { place, playing }: PlayTest, board: Board, picture: string | null, language: string, before = 0): SavedErrors {
  const columns = new Map(board.columns.map(({ id, name }) => [id, name])), open = board.cards.filter(card => !card.archivedAt && !card.completedAt && !finishedColumnName(columns.get(card.columnId) ?? ''));
  const found: SavedErrors = { place, more: 0, known: [], drafts: [], planned: [], pictures: picture ? [picture] : [], ...(!picture && { noPicture: playing ? 'failed' : 'stopped' }) };
  for (const error of fresh) {
    const card = open.find(item => sameError(error, item));
    if (!card && found.drafts.length === MOST_AT_ONCE) { found.more++; continue; }
    found.known.push(error.key);
    const draft = { key: `E${before + found.known.length}`, ...errorCard(error, place, language), pieces: [], pictures: [...found.pictures] };
    if (card) found.planned.push({ kind: 'card', id: card.id, title: card.title, place: columns.get(card.columnId) ?? '', pieces: [], pictures: [], draft });
    else found.drafts.push(draft);
  }
  return found;
}

export const joinErrors = (before: SavedErrors | undefined, found: SavedErrors): SavedErrors => before ? { ...found, known: [...before.known, ...found.known], drafts: [...before.drafts, ...found.drafts],
  planned: [...before.planned, ...found.planned], pictures: [...before.pictures, ...found.pictures] } : found;

export const withErrors = (plan: FeedbackPlan, errors: SavedErrors | undefined): FeedbackPlan =>
  errors ? { ...plan, drafts: [...plan.drafts, ...errors.drafts], planned: [...plan.planned, ...errors.planned] } : plan;

/** What the person said and showed. Nobody has to read the errors to make cards of them. */
export const withoutErrors = (round: SavedRound): SavedRound => round.errors ? { ...round, pictures: round.pictures.filter(({ id }) => !round.errors!.pictures.includes(id)) } : round;
