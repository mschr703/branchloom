import { MAX_CHANGE_CARDS, onlyPlace, type CardChange } from '../shared/card-change';
import type { ProjectChatInput, ProjectChatSuggestion } from '../shared/project-chat';
import type { Card } from '../shared/types';

/** Also in the schema of an answer that may not change a card. Every field has to be there. */
export const changeFields = {
  changeCards: { type: 'array', items: { type: 'string' } },
  changeOld: { type: 'string' },
  changeTitle: { type: 'string' },
  changeMark: { type: 'string', enum: ['none', 'info', 'task'] },
};
export const NO_CHANGE = 'Leave changeCards, changeOld and changeTitle empty and use changeMark none.';

export const changeRule = 'Use suggestionKind change when the person wants something added, corrected or removed on one existing card, or wants to keep one card as information or as a task. A plain wish such as “the price should be visible at the cola machine” is enough. A question is no wish. ' +
  `Put the board ID of the card that was meant into changeCards. Only when several cards fit equally well, list up to ${MAX_CHANGE_CARDS} of them, the most likely first, and ask in the answer which one is meant. ` +
  'suggestionBody is the new wording exactly as it should stand on the card, in the language of the card, without an introduction and without what the card already says. changeOld is the passage of that card that it replaces, copied word for word, or empty when the wording is added at the end. To remove a passage, put it into changeOld and leave suggestionBody empty. ' +
  'changeTitle is a new title only when the person asks for one. changeMark is info or task only when nothing but this mark should change. Leave suggestionTitle and suggestionSteps empty. ' +
  'Name the card in the answer, say in a sentence what would be different there, and never say that it has been changed. The person checks the draft and saves it. When the card already says what the person wants, use suggestionKind none and tell them. Several cards at once belong into organizeGoal.';

interface Fields { cards: string[]; old: string; title: string; mark: string; body: string }

/** An answer without these fields comes from an agent that proposes no change. */
export function changeFrom(item: Record<string, unknown>): Fields | undefined {
  const { changeCards: cards = [], changeOld: old = '', changeTitle: title = '', changeMark: mark = 'none', suggestionBody: body } = item;
  if (!Array.isArray(cards) || !cards.every(id => typeof id === 'string') || typeof old !== 'string' || typeof title !== 'string'
    || typeof body !== 'string' || !['none', 'info', 'task'].includes(String(mark))) return;
  return { cards, old, title: title.trim(), mark: String(mark), body: body.trim() };
}

export const openChangeRule = 'Open change is the draft that the person has not saved yet. When they correct it or say which card they mean, return the complete corrected change and keep what they did not mention. Otherwise use suggestionKind none and leave it alone.';

/** The person's own draft comes back from the window, so it is read like an answer. `numbers` gives the board IDs of cards. */
export function openChange(value: ProjectChatInput['change'], numbers: ReadonlyMap<string, string>) {
  if (!value || !Array.isArray(value.cardIds) || [value.body, value.old ?? '', value.title ?? ''].some(text => typeof text !== 'string' || text.length > 8_000)) return;
  const changeCards = value.cardIds.slice(0, MAX_CHANGE_CARDS).flatMap(id => numbers.get(id) ?? []);
  return changeCards.length ? { changeCards, changeOld: value.old ?? '', suggestionBody: value.body, changeTitle: value.title ?? '',
    changeMark: value.mark === 'info' || value.mark === 'task' ? value.mark : 'none' } : undefined;
}

/** What a person can check and save. Nothing here writes to a card. */
export function readCardChange({ cards: ids, old, title, mark, body }: Fields, known: (id: string) => Card | undefined, references: readonly string[]):
  { suggestion: ProjectChatSuggestion | null; cards: Card[]; problem?: string } {
  const cards = [...new Map(ids.flatMap(id => known(id) ?? []).map(card => [card.id, card])).values()].slice(0, MAX_CHANGE_CARDS);
  const [card, other] = cards;
  if (!card) return { suggestion: null, cards, problem: 'proposed a change without the board ID of an active card in changeCards' };
  const draft = (text: string, change: Omit<CardChange, 'cardIds'> = {}, meant = cards): ProjectChatSuggestion =>
    ({ kind: 'change', title: meant[0]!.title, body: text, steps: [], change: { cardIds: meant.map(({ id }) => id), ...change } });
  if (mark !== 'none') {
    const open = cards.filter(({ id }) => references.includes(id) !== (mark === 'info'));
    return { cards, suggestion: open.length ? draft('', { mark: mark as 'info' | 'task' }, open) : null };
  }
  // A passage or a title belongs to one card. Which one is still open here.
  if (other) return { cards, suggestion: body ? draft(body) : null };
  const renamed = title && title.length <= 160 && title !== card.title.trim() ? { title } : {};
  const place = old.trim() ? onlyPlace(card.description, old) : undefined;
  if (old.trim() && !place) return { cards, suggestion: body ? draft(body, { ...renamed, unplaced: true }) : renamed.title ? draft('', renamed) : null,
    problem: 'gave a changeOld that is not exactly one passage of this card' };
  const passage = place && card.description.slice(...place);
  const same = passage ? passage === body : !body || !!onlyPlace(card.description, body);
  if (same) return { cards, suggestion: renamed.title ? draft('', renamed) : null };
  return { cards, suggestion: draft(body, { ...(passage && { old: passage }), ...renamed }) };
}
