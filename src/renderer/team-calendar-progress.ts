import { localDateKey } from './calendar-model';

export interface TeamCalendarCard {
  id: string;
  title: string;
  completedAt?: string | null;
}

export interface TeamCardCompletion {
  cardId: string;
  title: string;
  completedAt: string;
  date: string;
}

/** Only explicit card completion stamps from the authenticated team board count as progress. */
export function teamCardCompletions(cards: TeamCalendarCard[]): TeamCardCompletion[] {
  return cards.flatMap((card) => {
    if (!card.completedAt) return [];
    const instant = new Date(card.completedAt);
    if (!Number.isFinite(instant.getTime()) || instant.toISOString() !== card.completedAt) return [];
    return [{ cardId: card.id, title: card.title, completedAt: card.completedAt, date: localDateKey(instant) }];
  }).sort((a, b) => b.completedAt.localeCompare(a.completedAt) || a.cardId.localeCompare(b.cardId));
}
