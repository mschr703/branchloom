import { MAX_CHANGE_CARDS, onlyPlace, openPlan, type CardChange, type CardPlan } from '../shared/card-change';
import { CARD_PRIORITIES } from '../shared/card-metadata';
import { validCalendarDate } from '../shared/card-schedule';
import type { ProjectChatInput, ProjectChatSuggestion } from '../shared/project-chat';
import type { Card, CardPriority } from '../shared/types';
import { columnLabel } from './project-board-context';

const priorities: readonly string[] = CARD_PRIORITIES.map(item => item.value);

/** Also in the schema of an answer that may not change a card. Every field has to be there. */
export const changeFields = {
  changeCards: { type: 'array', items: { type: 'string' } },
  changeOld: { type: 'string' },
  changeTitle: { type: 'string' },
  changeMark: { type: 'string', enum: ['none', 'info', 'task'] },
  changeColumn: { type: 'string' },
  changeDue: { type: 'string' },
  changePriority: { type: 'string', enum: ['keep', ...priorities] },
};
export const NO_CHANGE = 'Leave changeCards, changeOld, changeTitle, changeColumn and changeDue empty and use changeMark none and changePriority keep.';

const wish = 'when the person wants something added, corrected or removed on one existing card, wants to keep one card as information or as a task, or wants one card in another column, with another day or priority. A plain wish such as “the price should be visible at the cola machine” is enough. A question is no wish. ' +
  `Put the board ID of the card that was meant into changeCards. Only when several cards fit equally well, list up to ${MAX_CHANGE_CARDS} of them, the most likely first, and ask in the answer which one is meant. `;
const wording = (body: string) => `${body} is the new wording exactly as it should stand on the card, in the language of the card, without an introduction and without what the card already says. changeOld is the passage of that card that it replaces, copied word for word, or empty when the wording is added at the end. To remove a passage, put it into changeOld and leave ${body} empty. `;
const titleAndMark = 'changeTitle is a new title only when the person asks for one. changeMark is info or task only when nothing but this mark should change. ';
const place = 'changeColumn is the name of a column exactly as Columns lists it when this one card should lie there. Judge by name and purpose, so “the wheel is done” means the column for finished work. changeDue is the new planned day as YYYY-MM-DD, counted from today, or none to remove it. changePriority is the new priority, otherwise keep. These three can change together, but never with new wording, a title or a mark. When the person wants both, propose the new wording first and say that the rest comes after it. When a column with startsAgent would receive the card, say that an agent starts there. ' +
  'Name the card in the answer, say in a sentence what would be different there, and never say that it has been changed. ';
const several = 'Several cards at once belong into organizeGoal.';

export const changeRule = 'Use suggestionKind change ' + wish + wording('suggestionBody') + titleAndMark + 'Leave suggestionTitle and suggestionSteps empty. ' + place +
  'The person checks the draft and saves it. When the card already says what the person wants, use suggestionKind none and tell them. ' + several;

/** A shared answer has only this kind of suggestion, so its fields say on their own whether there is one. */
export const teamChangeFields = { changeBody: { type: 'string' }, ...changeFields };
export const teamChangeRule = (describes: boolean) => 'Fill changeCards and the fields after it ' + wish + (describes ? wording('changeBody')
  : 'changeBody is the new wording exactly as it should stand on the card, without an introduction. It joins the end of the description, which you have not read. Leave changeOld empty. When the person wants something there replaced or removed, say that this needs the descriptions. ') +
  titleAndMark + place + 'The proposal stands below the answer. Whoever may plan this project submits it, and a project admin decides. When the card already says what the person wants, tell them and propose nothing. ' + several + ' Without such a wish, leave changeBody empty as well. ' + NO_CHANGE;

interface Fields { cards: string[]; old: string; title: string; mark: string; body: string; column: string; due: string; priority: string }

type ChangeColumn = { id: string; name: string };

/** An answer without these fields comes from an agent that proposes no change. */
export function changeFrom(item: Record<string, unknown>): Fields | undefined {
  const { changeCards: cards = [], changeOld: old = '', changeTitle: title = '', changeMark: mark = 'none', suggestionBody: body,
    changeColumn: column = '', changeDue: due = '', changePriority: priority = 'keep' } = item;
  if (!Array.isArray(cards) || !cards.every(id => typeof id === 'string') || typeof old !== 'string' || typeof title !== 'string'
    || typeof body !== 'string' || !['none', 'info', 'task'].includes(String(mark))
    || typeof column !== 'string' || typeof due !== 'string' || !['keep', ...priorities].includes(String(priority))) return;
  return { cards, old, title: title.trim(), mark: String(mark), body: body.trim(), column: column.trim(), due: due.trim(), priority: String(priority) };
}

export const openChangeRule = 'Open change is the draft that the person has not saved yet. When they correct it or say which card they mean, return the complete corrected change and keep what they did not mention. Otherwise use suggestionKind none and leave it alone.';

/** The person's own draft comes back from the window, so it is read like an answer. `numbers` gives the board IDs of cards. */
export function openChange(value: ProjectChatInput['change'], numbers: ReadonlyMap<string, string>, columns: readonly ChangeColumn[]) {
  if (!value || !Array.isArray(value.cardIds) || [value.body, value.old ?? '', value.title ?? ''].some(text => typeof text !== 'string' || text.length > 8_000)) return;
  const changeCards = value.cardIds.slice(0, MAX_CHANGE_CARDS).flatMap(id => numbers.get(id) ?? []);
  const { columnId, due, priority } = value.plan ?? {}, column = columns.find(item => item.id === columnId);
  return changeCards.length ? { changeCards, changeOld: value.old ?? '', suggestionBody: value.body, changeTitle: value.title ?? '',
    changeMark: value.mark === 'info' || value.mark === 'task' ? value.mark : 'none', changeColumn: column ? columnLabel(column.name) : '',
    changeDue: due === null ? 'none' : typeof due === 'string' && validCalendarDate(due) ? due : '', changePriority: priority && priorities.includes(priority) ? priority : 'keep' } : undefined;
}

/** Only names and days that exist. Everything else is a reason to ask the agent again. */
function wantedPlan({ column, due, priority }: Fields, columns: readonly ChangeColumn[]): { plan: CardPlan; problem?: string } {
  const plan: CardPlan = {}, problems: string[] = [];
  if (column) {
    const same = (name: string) => name.normalize('NFKC').trim().toLowerCase() === column.normalize('NFKC').toLowerCase();
    const [found, other] = columns.filter(item => same(columnLabel(item.name)));
    if (found && !other) plan.columnId = found.id;
    else problems.push(`gave a changeColumn that does not name exactly one column of this board (${JSON.stringify(column.slice(0, 80))})`);
  }
  if (due === 'none') plan.due = null;
  else if (validCalendarDate(due)) plan.due = due;
  else if (due) problems.push('gave a changeDue that is neither an existing day as YYYY-MM-DD nor none');
  if (priority !== 'keep') plan.priority = priority as CardPriority;
  return { plan, ...(problems.length && { problem: problems.join(' and ') }) };
}

type Reading = { suggestion: ProjectChatSuggestion | null; cards: Card[]; problem?: string };
const draftFor = (meant: readonly Card[], text: string, change: Omit<CardChange, 'cardIds'> = {}): ProjectChatSuggestion =>
  ({ kind: 'change', title: meant[0]!.title, body: text, steps: [], change: { cardIds: meant.map(({ id }) => id), ...change } });

/** Whether an answer without a kind of its own proposes anything. */
export const proposesChange = ({ cards, old, title, mark, body, column, due, priority }: Fields) =>
  cards.length > 0 || [old, title, body, column, due].some(Boolean) || mark !== 'none' || priority !== 'keep';

/** What a person can check and save. Nothing here writes to a card. */
export function readCardChange(fields: Fields, known: (id: string) => Card | undefined, references: readonly string[], columns: readonly ChangeColumn[]): Reading {
  const cards = [...new Map(fields.cards.flatMap(id => known(id) ?? []).map(card => [card.id, card])).values()].slice(0, MAX_CHANGE_CARDS);
  if (!cards.length) return { suggestion: null, cards, problem: 'proposed a change without the board ID of an active card in changeCards' };
  const wording = readWording(fields, cards, references), { plan, problem } = wantedPlan(fields, columns);
  const open = cards.filter(card => openPlan(card, plan));
  if (!wording.suggestion) return { cards, problem: wording.problem ?? problem, suggestion: open.length ? draftFor(open, '', { plan: open.length > 1 ? plan : openPlan(open[0]!, plan) }) : null };
  if (!open.length && !problem) return wording;
  // Two confirmations are clearer than one draft for both, and each can be taken back on its own.
  return { cards, suggestion: { ...wording.suggestion, change: { ...wording.suggestion.change!, later: true } },
    problem: wording.problem ?? 'mixed new wording, a title or a mark with changeColumn, changeDue or changePriority. Propose the new wording first and say that the rest comes after it' };
}

function readWording({ old, title, mark, body }: Fields, cards: Card[], references: readonly string[]): Reading {
  const [card, other] = cards as [Card, ...Card[]];
  const draft = (text: string, change?: Omit<CardChange, 'cardIds'>) => draftFor(cards, text, change);
  if (mark !== 'none') {
    const open = cards.filter(({ id }) => references.includes(id) !== (mark === 'info'));
    return { cards, suggestion: open.length ? draftFor(open, '', { mark: mark as 'info' | 'task' }) : null };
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
