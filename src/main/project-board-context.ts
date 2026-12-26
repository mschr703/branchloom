import type { Card } from '../shared/types';
import type { EvaluatedCards } from '../shared/project-chat';
import type { ProjectMemoryHit } from '../shared/project-memory-index';
import { openPurpose } from './planning-board-columns';
import { MAX_PLANNING_CONTEXT_CARDS, relevantTitles } from './project-card-context';
import { stateFields, type CardStates, type StateFields } from './project-card-states';
import { visibleText } from './project-memory-index';
import { redactSensitiveText, scanModelContext, sharedTeamTitle } from './sensitive-content';
import { withheldCardDescription } from './team-card-brief';
import { withoutTrelloCardLinks } from './trello-card-links';

/** All openings together. A small board shows more of each card than a large one. */
const BOARD_TEXT = 24_000;
const MAX_OPENING = 500;
const MAX_NAME = 60;
/** Cited for a statement about the whole board, such as a count. */
export const BOARD_SOURCE = 'board';

export interface BoardRow extends StateFields {
  id: string; title: string; column: string; text?: string; note?: 'withheld' | 'archived';
  /** The person marked this card as information. It is never work. */
  info?: true; priority?: string; area?: string; due?: string; done?: string;
  /** The day when the card came into its column. */ since?: string;
}
/** `cards` counts all active cards, also those that are not supplied. It is absent if nobody knows it. */
export interface BoardColumn { name: string; cards?: number; purpose?: string; startsAgent?: true }
export interface BoardContext { columns: BoardColumn[]; rows: BoardRow[]; hits: Map<string, ProjectMemoryHit>; total: number;
  /** The team server has more cards than it handed over and does not say how many. */ uncounted?: true;
  /** The rows say what holds a card back. `some`: older failed runs can be missing. */ states?: 'all' | 'some' }
/** What an answer rests on when it could not cover every card. `total` is absent if nobody knows it. */
export const evaluatedCards = (board: BoardContext): EvaluatedCards | undefined => board.uncounted ? { cards: board.rows.length }
  : board.total > board.rows.length ? { cards: board.rows.length, total: board.total } : undefined;

/** The day as the person on this device sees it. */
export const localDay = (at: Date) => [at.getFullYear(), at.getMonth() + 1, at.getDate()].map(part => String(part).padStart(2, '0')).join('-');

/** A user path is common in notes and only loses the name. Everything else that looks like a secret keeps the text here. */
export function modelText(value: string): string | null {
  const findings = scanModelContext([{ field: 'card', text: value }]);
  if (!findings.length) return visibleText(value);
  return findings.every(finding => finding.category === 'privater Benutzerpfad') ? visibleText(redactSensitiveText(value).text) : null;
}

/** Apply the planning filter to the entire source, before selecting any passage. */
export function modelDescription(value: string): string | null {
  const text = withoutTrelloCardLinks(value);
  return withheldCardDescription(text) ? null : visibleText(text);
}

export const cut = (text: string, limit: number) => text.length <= limit ? text
  : text.slice(0, limit - 2).replace(/[\ud800-\udbff]$/u, '').trimEnd() + ' …';

/** Short texts stay whole. The rest of the budget goes to the long ones. */
export function openingTexts(texts: readonly { id: string; text?: string | null }[], budget: number, longest: number): Map<string, string> {
  const openings = new Map<string, string>();
  [...texts].sort((a, b) => (a.text?.length ?? 0) - (b.text?.length ?? 0)).forEach(({ id, text }, index) => {
    const opening = text ? cut(text, Math.min(longest, Math.floor(budget / (texts.length - index)))) : '';
    budget -= opening.length;
    openings.set(id, opening);
  });
  return openings;
}

/** The name under which an agent sees a column. */
export const columnLabel = (name: string) => cut(sharedTeamTitle(name), MAX_NAME);

/** Every card in one bounded list with short numbers, in board order. Archived cards only join when asked for the whole history. */
export function boardContext(cards: readonly Card[], columns: readonly { id: string; name: string; purpose?: string; autoStart?: boolean; startsAgent?: boolean }[], question: string,
  { references = [], archived = false, arrivals, states, olderRuns = false, keep = [], missing = 0, describe = card => modelDescription(card.description) }: { references?: readonly string[]; archived?: boolean;
    /** Cards of the board that the caller could not load. */ missing?: number | 'unknown';
    /** When a card came into its column, for a conversation that may know it. */ arrivals?: ReadonlyMap<string, string>;
    /** What holds a card back. */ states?: CardStates; /** The caller may not know every failed run. */ olderRuns?: boolean;
    /** Cards that the caller describes in detail. */ keep?: readonly string[];
    /** Null keeps a text back and says so. A conversation without descriptions returns nothing. */ describe?: (card: Card) => string | null } = {}): BoardContext {
  const place = new Map(columns.map((column, index) => [column.id, index]));
  const listed = cards.filter(card => archived || !card.archivedAt)
    .sort((a, b) => (place.get(a.columnId) ?? columns.length) - (place.get(b.columnId) ?? columns.length));
  const first = new Set(keep);
  const kept = new Set((listed.length <= MAX_PLANNING_CONTEXT_CARDS ? listed
    : relevantTitles([...listed].sort((a, b) => Number(!!a.archivedAt) - Number(!!b.archivedAt)), question)
      .sort((a, b) => Number(first.has(b.id)) - Number(first.has(a.id)))
      .slice(0, MAX_PLANNING_CONTEXT_CARDS)).map(card => card.id));
  const names = new Map(columns.map(column => [column.id, columnLabel(column.name)]));
  const info = new Set(references);
  const chosen = listed.filter(card => kept.has(card.id)).map(card => ({ card, text: card.archivedAt ? '' : describe(card) }));
  const openings = openingTexts(chosen.map(({ card, text }) => ({ id: card.id, text })), BOARD_TEXT, MAX_OPENING);
  const hits = new Map<string, ProjectMemoryHit>(), numbers = new Map(chosen.map(({ card }, index) => [card.id, 'C' + (index + 1)]));
  const rows = chosen.map(({ card, text }): BoardRow => {
    const id = numbers.get(card.id)!, column = names.get(card.columnId) ?? '', state = states?.get(card.id);
    const title = sharedTeamTitle(withoutTrelloCardLinks(card.title));
    const opening = openings.get(card.id)!;
    const area = card.planningArea && modelText(card.planningArea), arrived = arrivals?.get(card.id);
    hits.set(id, { kind: 'task', sourceId: card.id, title, snippet: opening, ...(card.archivedAt && { archived: true as const }),
      updatedAt: card.updatedAt, gitRef: null, path: null, cardId: card.id, sessionId: null });
    return { id, title, column, ...(opening && { text: opening }),
      ...(text === null ? { note: 'withheld' as const } : card.archivedAt && { note: 'archived' as const }),
      ...(info.has(card.id) && { info: true as const }), ...(card.priority !== 'none' && { priority: card.priority }),
      ...(area && { area: cut(area, MAX_NAME) }), ...(card.plannedDueDate && { due: card.plannedDueDate }),
      ...(card.completedAt && { done: localDay(new Date(card.completedAt)) }), ...(arrived && { since: localDay(new Date(arrived)) }),
      ...(state && stateFields(state, card, column, info.has(card.id), other => numbers.get(other))) };
  });
  const filled = new Map<string, number>();
  for (const { archivedAt, columnId } of cards) if (!archivedAt) filled.set(columnId, (filled.get(columnId) ?? 0) + 1);
  const shown = columns.map(({ id, purpose, autoStart, startsAgent }): BoardColumn => ({ name: names.get(id)!, ...(!missing && { cards: filled.get(id) ?? 0 }),
    ...(openPurpose(purpose) && { purpose }), ...((autoStart || startsAgent) && { startsAgent: true as const }) }));
  return { columns: shown, rows, hits, total: listed.length + (missing === 'unknown' ? 0 : missing), ...(missing === 'unknown' && { uncounted: true as const }), ...(states && { states: olderRuns ? 'some' as const : 'all' as const }) };
}
