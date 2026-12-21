import { useState } from 'react';
import type { SuggestedCard, WorkflowPlanTask } from '../../shared/workflow-plan';

const normalized = (text: string) => text.normalize('NFKC').trim().toLowerCase().replace(/\s+/g, ' ');

/** A model match is a hint, never a binding. Require a deliberate choice on collisions,
 * including a second application of a saved template whose cards already exist. */
export function useCardChoices(tasks: WorkflowPlanTask[], cards: { id: string; title: string }[],
  bindings: unknown[], suggestions?: SuggestedCard[]) {
  const [decisions, setDecisions] = useState<Record<string, string>>({});
  const options = tasks.map(task => {
    const suggested = suggestions?.find(item => item.taskId === task.id);
    const title = normalized(task.title);
    const existing = cards.filter(card => normalized(card.title) === title || card.id === suggested?.cardId);
    const stamp = JSON.stringify([suggested?.cardId, ...existing.map(card => card.id).sort()]);
    return { stamp, match: existing.find(card => card.id === suggested?.cardId) ?? existing[0] ?? (suggested &&
      { id: suggested.cardId, title: suggested.title }) };
  });
  const pending = tasks.map((task, index) => !bindings[index] && !!options[index]?.match &&
    decisions[task.id] !== options[index]?.stamp);
  return {
    options, pending, unresolved: pending.includes(true),
    decide: (index: number) => setDecisions(old => ({ ...old, [tasks[index]!.id]: options[index]!.stamp })),
  };
}
