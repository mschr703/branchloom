import type { Card, Column } from '../shared/types';

export const MAX_PLANNING_CONTEXT_CARDS = 300;
export const MAX_DETAILED_PLANNING_CARDS = 20;

/** An overview request needs the whole card inventory, including cards that an index search would miss. */
export function asksForProjectPlan(question: string): boolean {
  if (/(?:diese|dieser|this|selected|konkrete|specific)\s+(?:karte|card|nachricht|message)/iu.test(question)) return false;
  // Match the whole question so a qualifier like “zu Login” keeps the search scoped.
  if (/^(?:hey,?\s+)?was\s+haben\s+wir\s+(?:eigentlich\s+)?(?:im|in\s+dem)\s+projekt(?:\s+eigentlich)?[?!.]*$/iu.test(question.trim())) return true;
  return /(?:alle|all|gesamte|entire|überblick|overview|bisher|roadmap|overall|projektplan|project plan|welche\s+karten|which\s+cards)/iu.test(question)
    && /(?:projekt|project|karte|card|aufgabe|task|plan|roadmap|geplant|planned|bisher)/iu.test(question)
    || /(?:im|in the)\s+(?:ganzen\s+)?(?:projekt|project).*(?:geplant|planned|plan|status|offen)/iu.test(question)
    || /\b(?:was|what)\b.*(?:geplant|planned|plan(?:ung)?|ansteht|working on)/iu.test(question)
    || /\b(?:woran|what)\b.*(?:arbeiten|working on)/iu.test(question);
}

export function planningCardCatalog(cards: readonly Card[], columns: readonly Column[], question = '') {
  if (cards.length > MAX_PLANNING_CONTEXT_CARDS) throw new Error(
    `Der Projektüberblick enthält mehr als ${MAX_PLANNING_CONTEXT_CARDS} Karten. Bitte eine Spalte oder Aufgabe eingrenzen.`);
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
  // Keep the entire task inventory, while spending the detail budget on current work.
  // Explicitly named cards get priority; source IDs and order remain stable.
  const detailed = new Set([...cards].sort((left, right) =>
    Number(named.has(right.id)) - Number(named.has(left.id)) ||
    Number(left.archivedAt !== null) - Number(right.archivedAt !== null) ||
    right.updatedAt.localeCompare(left.updatedAt) || left.id.localeCompare(right.id))
    .slice(0, MAX_DETAILED_PLANNING_CARDS).map((card) => card.id));
  return cards.map((card) => ({
    id: card.id, title: card.title, column: names.get(card.columnId) ?? 'Unbekannte Spalte',
    description: detailed.has(card.id) ? card.description.slice(0, 320) : '',
    planningArea: detailed.has(card.id) ? card.planningArea ?? null : null,
    nextStep: detailed.has(card.id) ? card.nextStep ?? null : null,
    detailsIncluded: detailed.has(card.id), plannedDueDate: card.plannedDueDate ?? null,
    priority: card.priority, archived: card.archivedAt !== null,
    updatedAt: card.updatedAt,
  }));
}
