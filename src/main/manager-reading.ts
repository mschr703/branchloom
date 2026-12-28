import { titleRelevance } from './project-card-context';
import type { CardStates } from './project-card-states';

/**
 * Rank only cards the caller can already see. A budget measured in bytes may run out
 * before the card count does, so keep the two ends of an active wait close together.
 * A title match never creates a dependency. A partial response adds no hidden rows.
 */
export function managerReadingOrder<T extends { id: string; title: string; completedAt?: string | null; archivedAt?: string | null }>(
  cards: readonly T[], question: string, states: CardStates | undefined, keep: readonly string[] = [],
): T[] {
  const match = titleRelevance(question);
  const ranked = cards.map(card => ({ card, score: match(card.title) })).sort((a, b) => b.score - a.score);
  const byId = new Map(cards.map(card => [card.id, card]));
  const order = new Set<T>();
  const add = (id: string) => {
    const row = byId.get(id);
    if (row) order.add(row);
  };
  const relevant = new Set(keep);
  for (const { card, score } of ranked.slice(0, 20)) if (score) relevant.add(card.id);
  for (const id of relevant) add(id);

  const active = ranked.filter(({ card }) => !card.archivedAt && !card.completedAt);
  const waits = active.flatMap(({ card }) => (states?.get(card.id)?.waits ?? [])
    .filter(wait => wait.state !== 'done').map(wait => [card.id, wait.cardId] as const));
  for (const [child, parent] of waits) {
    if (relevant.has(child) || relevant.has(parent)) { add(child); add(parent); }
  }
  for (const [child, parent] of waits) { add(child); add(parent); }
  for (const { card } of active) {
    const state = states?.get(card.id);
    if (state?.needs?.length || state?.run || state?.result === 'waiting') add(card.id);
  }
  for (const { card } of ranked) order.add(card);
  return [...order];
}
