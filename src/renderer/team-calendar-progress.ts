import { validCalendarDate } from '../shared/card-schedule';
import { localDateKey } from './calendar-model';

export interface TeamCalendarCard {
  id: string;
  title: string;
  plannedDueDate?: string | null;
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

/** A card that is done no longer waits for its planned day. */
export function teamCardPlans(cards: TeamCalendarCard[]): Array<{ cardId: string; title: string; date: string }> {
  return cards.flatMap((card) => card.plannedDueDate && !card.completedAt && validCalendarDate(card.plannedDueDate)
    ? [{ cardId: card.id, title: card.title, date: card.plannedDueDate }] : [])
    .sort((a, b) => a.date.localeCompare(b.date) || a.title.localeCompare(b.title));
}
