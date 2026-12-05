import type { Card } from './types';

/** Saved planning fields are card data, not evidence that the work is done. */
export function savedCardPlanningContext(card: Pick<Card, 'planningArea' | 'nextStep' | 'plannedDueDate'>): string {
  const lines = [
    card.planningArea?.trim() ? `Planning area: ${card.planningArea.trim()}` : null,
    card.nextStep?.trim() ? `Next planned step: ${card.nextStep.trim()}` : null,
    card.plannedDueDate ? `Planned date: ${card.plannedDueDate}` : null,
  ].filter((line): line is string => Boolean(line));
  return lines.length ? `Saved card plan (current card data, not completion evidence):\n${lines.join('\n')}` : '';
}
