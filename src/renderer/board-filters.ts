import type { Card, CardPriority } from '../shared/types';

export type BoardVisibility = 'active' | 'archived' | 'all' | 'references';
export interface BoardFilters { query: string; columnId: string; visibility: BoardVisibility; references?: ReadonlySet<string>; priority?: CardPriority | ''; label?: string; matchesReviewer?: (id: string, query: string) => boolean | undefined }

export function filterBoardCards(cards: Card[], filters: BoardFilters): Card[] {
  const query = filters.query.trim().toLocaleLowerCase('de-DE');
  return cards.filter((card) => {
    if (filters.visibility === 'active' && card.archivedAt) return false;
    if (filters.visibility === 'archived' && !card.archivedAt) return false;
    if (filters.visibility === 'references' && (card.archivedAt || !filters.references?.has(card.id))) return false;
    if (filters.columnId && card.columnId !== filters.columnId) return false;
    if (filters.priority && card.priority !== filters.priority) return false;
    if (filters.label && !card.labels.some((label) => label.toLocaleLowerCase('de-DE') === filters.label!.toLocaleLowerCase('de-DE'))) return false;
    return !query || filters.matchesReviewer?.(card.id, query) || `${card.title} ${card.description} ${card.labels.join(' ')}`.toLocaleLowerCase('de-DE').includes(query);
  });
}
