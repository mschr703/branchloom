import type { Card, Column, Session } from '../shared/types';
import { validCalendarDate } from '../shared/card-schedule';

export type PlannerGrouping = 'area' | 'stage';
export type PlannerSort = 'board' | 'due';

export interface PlannerGroup {
  key: string;
  label: string;
  cards: Card[];
}

/** Older snapshots can still use their first label; new cards use the dedicated area. */
export function cardPlanningArea(card: Card): string | null {
  if (card.planningArea !== undefined) return card.planningArea?.trim() || null;
  return card.labels.find((label) => label.trim())?.trim() ?? null;
}

export function groupPlannerCards(cards: Card[], columns: Column[], grouping: PlannerGrouping, sortBy: PlannerSort = 'board'): PlannerGroup[] {
  const boardOrder = (a: Card, b: Card) => a.position - b.position || a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id);
  const dueOrder = (a: Card, b: Card) => {
    const first = a.plannedDueDate && validCalendarDate(a.plannedDueDate) ? a.plannedDueDate : null;
    const second = b.plannedDueDate && validCalendarDate(b.plannedDueDate) ? b.plannedDueDate : null;
    return first && second ? first.localeCompare(second) || boardOrder(a, b) : first ? -1 : second ? 1 : boardOrder(a, b);
  };
  const sorted = [...cards].sort(sortBy === 'due' ? dueOrder : boardOrder);
  if (grouping === 'stage') {
    const groups = [...columns].sort((a, b) => a.position - b.position).map((column) => ({
      key: column.id,
      label: column.name,
      cards: sorted.filter((card) => card.columnId === column.id),
    })).filter((group) => group.cards.length > 0);
    const known = new Set(columns.map((column) => column.id));
    const unplaced = sorted.filter((card) => !known.has(card.columnId));
    return unplaced.length ? [...groups, { key: 'missing-stage', label: '', cards: unplaced }] : groups;
  }

  const groups = new Map<string, PlannerGroup>();
  for (const card of sorted) {
    const area = cardPlanningArea(card);
    const key = area?.toLocaleLowerCase() ?? '';
    const group = groups.get(key) ?? { key, label: area ?? '', cards: [] };
    group.cards.push(card);
    groups.set(key, group);
  }
  return [...groups.values()].sort((a, b) => !a.key ? 1 : !b.key ? -1 : a.label.localeCompare(b.label));
}

export function latestCardSession(sessions: Session[], cardId: string): Session | null {
  return sessions.filter((session) => session.cardId === cardId)
    .sort((a, b) => Number(b.state === 'running') - Number(a.state === 'running') || b.startedAt.localeCompare(a.startedAt) || b.id.localeCompare(a.id))[0] ?? null;
}
