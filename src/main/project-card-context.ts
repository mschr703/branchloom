import type { Card, Column } from '../shared/types';
import { scanModelContext } from './sensitive-content';

export const MAX_PLANNING_CONTEXT_CARDS = 300;
export const MAX_DETAILED_PLANNING_CARDS = 20;

const fold = (text: string) => text.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

/** Match only the fields the caller can disclose. Preserve board order for equal scores. */
export function titleRelevance(question: string) {
  const query = ' ' + fold(question) + ' ';
  const terms = [...new Set(query.split(' ').filter(term => (term.length >= 3 || /^(ui|ux|qa)$/u.test(term)) &&
    !/^(?:the|for|and|what|that|with|this|which|about|project|card|task|was|für|und|ist|der|die|das|wie|wir|mit|bei|den|projekt|karte|aufgabe|haben|welche|bitte|status)$/u.test(term)))].slice(0, 60);
  return (value: string) => {
    const text = fold(value);
    if (text.length < 2) return 0;
    if (query.includes(' ' + text + ' ') || (/\p{Script=Han}/u.test(text) && query.includes(text))) return 100;
    const words = new Set(text.split(' '));
    return terms.reduce((score, term) => score + (words.has(term) ? 1 : 0), 0);
  };
}

export function relevantTitles<T extends { title: string }>(cards: readonly T[], question: string) {
  const score = titleRelevance(question);
  return cards.map(card => ({ card, score: score(card.title) }))
    .sort((a, b) => b.score - a.score).map(row => row.card);
}

/** This opt-in projection carries no descriptions, identifiers, private notes or run reports. */
export function compactBoardTitles(cards: readonly { title: string }[], question: string, truncated = false) {
  const selected = relevantTitles(cards, question).slice(0, MAX_PLANNING_CONTEXT_CARDS);
  return {
    titles: selected.map(card => card.title.length <= 100 ? card.title
      : card.title.slice(0, 99).replace(/[\ud800-\udbff]$/, '') + '…'),
    partial: truncated || selected.length < cards.length || selected.some(card => card.title.length > 100),
  };
}

/** The active cards a planner should know, the fitting ones first, so that it does not plan one of them again.
 * A title with an access key or a private path stays here and does not hold up the question. */
export function cardsForPlanner(cards: readonly Pick<Card, 'id' | 'title' | 'columnId' | 'archivedAt'>[], question: string) {
  const active = cards.filter(card => !card.archivedAt);
  const safe = active.filter(card => !scanModelContext([{ field: '', text: card.title }]).length), kept = active.length - safe.length;
  const known = relevantTitles(safe, question).slice(0, MAX_PLANNING_CONTEXT_CARDS)
    .map(({ id, title, columnId }) => ({ id, title, columnId }));
  return { known, share: `${known.length} of ${active.length}, the best matches first`
    + (kept ? `, ${kept} kept back because the title holds an access key or a private path, tell the user once` : '') };
}

/** "A project" or "an idea for a card" is not this project. "Allgemein" would otherwise count as the overview word "all". */
export const withoutAnyProject = (text: string) => text.replace(
  /(?<!\p{L})(?:allgemein\p{L}*|(?:ein(?:e[mnrs]?)?|an?|une?) (?:\p{L}+[ -])?(?:projekt\p{L}*|project|projet|karte|card|carte|aufgabe|task|board|plan|roadmap))(?!\p{L})/giu, ' ');

/** A quoted name or passage calls for a search, even if it contains an overview word. */
export function quotedPhrases(question: string): string[] {
  const quotes = /„[^„“”\n]{1,240}[“”]|“[^“”\n]{1,240}”|"[^"\n]{1,240}"|«[^«»\n]{1,240}»|»[^«»\n]{1,240}«|「[^「」\n]{1,240}」/gu;
  return [...question.matchAll(quotes)].map(match => match[0].slice(1, -1).trim())
    .filter(text => /[\p{L}\p{N}]/u.test(text)).slice(0, 8);
}

/** An overview request needs the whole card inventory, including cards that an index search would miss. */
export function asksForProjectPlan(message: string): boolean {
  if (quotedPhrases(message).length) return false;
  const question = withoutAnyProject(message);
  if (/(?:diese|dieser|this|selected|konkrete|specific)\s+(?:karte|card|nachricht|message)/iu.test(question)) return false;
  // Match the whole question so a qualifier like “zu Login” keeps the search scoped.
  if (/^(?:hey,?\s+)?was\s+haben\s+wir\s+(?:eigentlich\s+)?(?:im|in\s+dem)\s+projekt(?:\s+eigentlich)?[?!.]*$/iu.test(question.trim())) return true;
  if (/^(?:what(?:'s| is| do we have) (?:in (?:this|the|our) project|on (?:this|the|our) board)|how is (?:this|the|our) project going|wie (?:steht es um|läuft) (?:unser|das) projekt|was (?:steht|liegt) (?:alles )?auf (?:unserem|dem) board|où en est (?:le|notre) projet|что (?:у нас )?в проекте|项目(?:进展如何|里有什么))[?!.？]*$/iu.test(question.trim())) return true;
  return /(?<!\p{L})(?:alle[nrms]?|all|gesamte[nrms]?|entire|überblick|overview|bisher|roadmap|overall|projektplan|project plan|welche\s+karten|which\s+cards)(?!\p{L})/iu.test(question)
    && /(?:projekt|project|karte|card|aufgabe|task|plan|roadmap|geplant|planned|bisher)/iu.test(question)
    || /(?:im|in the)\s+(?:ganzen\s+)?(?:projekt|project)(?!\p{L})[^?!.]*(?:geplant|planned|plan|status|offen)/iu.test(question)
    || /\b(?:was|what)\b.*(?:geplant|planned|plan(?:ung)?|ansteht|working on)/iu.test(question)
    || /\b(?:woran|what)\b.*(?:arbeiten|working on)/iu.test(question);
}

export function planningCardCatalog(cards: readonly Card[], columns: readonly Column[], question = '') {
  const names = new Map(columns.map((column) => [column.id, column.name]));
  const loweredQuestion = question.toLocaleLowerCase();
  const isWordCharacter = (character: string) => /[\p{L}\p{N}]/u.test(character);
  const namedInQuestion = (card: Card) => {
    if (loweredQuestion.includes(card.id.toLocaleLowerCase())) return true;
    const title = card.title.trim().toLocaleLowerCase();
    if (title.length < 2) return false;
    for (let at = loweredQuestion.indexOf(title); at !== -1; at = loweredQuestion.indexOf(title, at + 1)) {
      if (!isWordCharacter(loweredQuestion[at - 1] ?? '') &&
        !isWordCharacter(loweredQuestion[at + title.length] ?? '')) return true;
    }
    return false;
  };
  const named = new Set(cards.filter(namedInQuestion).map((card) => card.id));
  const match = titleRelevance(question);
  const relevance = new Map(cards.map(card => [card.id,
    match(card.title) * 3 + match(card.planningArea ?? '') + match(card.nextStep ?? '')]));
  // Apply both budgets to the same ranking. Return the selected subset in stable board order.
  const ranked = [...cards].sort((left, right) =>
    Number(named.has(right.id)) - Number(named.has(left.id)) ||
    relevance.get(right.id)! - relevance.get(left.id)! ||
    Number(left.archivedAt !== null) - Number(right.archivedAt !== null) ||
    right.updatedAt.localeCompare(left.updatedAt) || left.id.localeCompare(right.id));
  const chosen = new Set(ranked.slice(0, MAX_PLANNING_CONTEXT_CARDS));
  const detailed = new Set(ranked.slice(0, MAX_DETAILED_PLANNING_CARDS).map(card => card.id));
  return cards.filter(card => chosen.has(card)).map((card) => ({
    id: card.id, title: card.title, column: names.get(card.columnId) ?? 'Unbekannte Spalte',
    description: detailed.has(card.id) ? card.description.slice(0, 320) : '',
    planningArea: detailed.has(card.id) ? card.planningArea ?? null : null,
    nextStep: detailed.has(card.id) ? card.nextStep ?? null : null,
    detailsIncluded: detailed.has(card.id), plannedDueDate: card.plannedDueDate ?? null,
    priority: card.priority, archived: card.archivedAt !== null,
    updatedAt: card.updatedAt,
  }));
}
