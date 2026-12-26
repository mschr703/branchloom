import { compareIdeas, ideaText, type Idea } from '../shared/ideas';
import { ORGANIZE_IDEAS_LIMIT, type ChatSource } from '../shared/project-chat';
import { cut, modelDescription, openingTexts } from './project-board-context';
import { withoutTrelloCardLinks } from './trello-card-links';
import { MAX_PLANNING_CONTEXT_CARDS } from './project-card-context';
import { sharedTeamTitle } from './sensitive-content';
import { descriptionSearch } from './team-manager-descriptions';

/** Cited for a statement about the whole collection. */
export const IDEAS_SOURCE = 'ideas';
/** A question about something else still finds a fitting idea, without carrying the whole collection along. */
const BESIDE = { ideas: 60, text: 4_000, opening: 160 };
const ASKED = { ideas: MAX_PLANNING_CONTEXT_CARDS, text: 24_000, opening: 500 };
const MAX_MATCHING = 5;
const MAX_NAME = 60;

export interface IdeaRow {
  id: string; title: string; text?: string; note?: 'withheld';
  /** The Trello list it came from. */ list?: string;
  /** What the person already decided about it. */ kind?: string; area?: string; priority?: string;
}
export interface IdeaContext { rows: IdeaRow[]; hits: Map<string, ChatSource>; total: number }

const collection = /(?<!\p{L})(?:ideen?\p{L}*|notiz(?:en)?|sammlung|trello\p{L}*|backlog|ideas?|notes?|collection|idées?|иде[яиюй]\p{L}*|замет\p{L}*)(?!\p{L})|想法|创意|点子|灵感/iu;
export const mentionsIdeas = (texts: readonly string[]) => texts.some(text => collection.test(text));

/** Whatever became a card, a planned box or a part of another idea is no longer waiting. */
const waiting = (idea: Idea) => !idea.cardId && !idea.acceptedPlanNodeId && !idea.mergedIntoIdeaId && idea.split?.role !== 'source';

/** The person's own collection on this device with short numbers, in the order of the Ideenraum. */
export function ideaContext(ideas: readonly Idea[], question: string, earlier: readonly string[], asked: boolean): IdeaContext {
  const open = ideas.filter(waiting);
  open.sort(compareIdeas(open.some(idea => idea.position !== undefined) ? 'own' : 'recent'));
  const limits = asked ? ASKED : BESIDE;
  const search = descriptionSearch(open.map(idea => ({ id: idea.id, title: idea.title, description: ideaText(idea),
    planningArea: idea.review?.area ?? null, nextStep: null, archivedAt: null })), question, earlier.join(' '));
  const matching = search.select(null).chosen.slice(0, MAX_MATCHING);
  const details = search.describe(matching);
  const kept = new Set([...matching, ...open].map(idea => idea.id).filter((id, index, all) => all.indexOf(id) === index).slice(0, limits.ideas));
  const listed = open.filter(idea => kept.has(idea.id));
  const texts = new Map(listed.map(idea => {
    const text = modelDescription(ideaText(idea));
    const detail = details.get(idea.id)?.description;
    return [idea.id, text !== null && detail ? modelDescription(detail) : text];
  }));
  const openings = openingTexts(listed.filter(idea => !details.has(idea.id)).map(({ id }) => ({ id, text: texts.get(id) })), limits.text, limits.opening);
  const hits = new Map<string, ChatSource>();
  const rows = listed.map((idea, index): IdeaRow => {
    const id = 'I' + (index + 1), title = sharedTeamTitle(withoutTrelloCardLinks(idea.title)), text = texts.get(idea.id);
    const shown = (details.has(idea.id) ? text : openings.get(idea.id)) ?? '';
    const [list, area] = [idea.trelloList, idea.review?.area].map(name => name && modelDescription(name));
    hits.set(id, { kind: 'idea', sourceId: idea.id, title, snippet: shown, updatedAt: idea.updatedAt, gitRef: null, path: null, cardId: null, sessionId: null });
    return { id, title, ...(shown && { text: shown }), ...(text === null && { note: 'withheld' as const }),
      ...(list && { list: cut(list, MAX_NAME) }), ...(idea.review?.kind && { kind: idea.review.kind }), ...(area && { area: cut(area, MAX_NAME) }),
      ...(idea.review?.priority && idea.review.priority !== 'none' && { priority: idea.review.priority }) };
  });
  return { rows, hits, total: open.length };
}

export function ideasPrompt({ rows, total }: IdeaContext): string[] {
  if (!total) return ['The collection of ideas is empty. Leave organizeIdeaIds empty and use organizeFrom cards.'];
  const left = total - rows.length;
  return [
    'Ideas is the private collection of this person: own notes and imported Trello entries that are not on the board. They are no cards and nobody works on them. ' +
      'text is the beginning of an idea or the passages that fit the question. withheld means that the text was kept back because it looks like it contains a secret. list is the Trello list it came from. kind, area and priority are what the person already decided.' +
      (left ? ' notSupplied counts further ideas. Say so when the answer needs all of them.' : ' No other idea is waiting.') +
      ` Cite idea IDs such as I1 like board IDs, or "${IDEAS_SOURCE}" for a statement about the whole collection.`,
    'An order can also concern the ideas, such as sorting imported entries in or putting an idea on the board. Then fill organizeGoal with organizeFrom ideas. The proposal can turn ideas into cards in fitting columns and keep explanations as information. Use organizeFrom cards for cards that are already on the board. ' +
      'Put idea IDs into organizeIdeaIds only when the person means certain ideas, otherwise leave it empty. Never draft a new card for something that is already an idea, and never put an idea into changeCards.',
    `Ideas: ${JSON.stringify({ ideas: rows, ...(left && { notSupplied: left }) })}`,
  ];
}

export const organizeFields = {
  organizeFrom: { type: 'string', enum: ['cards', 'ideas'] },
  organizeIdeaIds: { type: 'array', items: { type: 'string' } },
};
export const NO_IDEAS = 'Use organizeFrom cards and leave organizeIdeaIds empty.';

/** Whether an order means the collection, and which ideas if not all of them. */
export function orderedIdeas(item: Record<string, unknown>, ideas: IdeaContext | undefined, activeCards: number): { meant: boolean; ids: string[] } {
  // With fewer than two cards nothing else can be put in order.
  if (!ideas?.total || item.organizeFrom !== 'ideas' && activeCards > 1) return { meant: false, ids: [] };
  const named = Array.isArray(item.organizeIdeaIds) ? item.organizeIdeaIds : [];
  const ids = [...new Set(named.flatMap(id => ideas.hits.has(id) ? [id as string] : []))].slice(0, ORGANIZE_IDEAS_LIMIT);
  return { meant: true, ids: ids.length < ideas.total ? ids : [] };
}
