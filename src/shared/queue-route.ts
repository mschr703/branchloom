import type { Column, ColumnEffort, QueueState, Workflow } from './types';

/** The plain switch of the queue: one agent works on the card, a second one may read what it did, then the card waits in the next column for a person. */
export interface QueueRouteInput {
  projectId: string; name: string; workColumnId: string; doneColumnId: string;
  agentId: string; model: string | null; effort: ColumnEffort | null;
  reviewerId?: string | null;
}

/** The route behind that switch belongs to no card. With one of its own it would keep that card out of the queue. */
export const isQueueRoute = (workflow: Pick<Workflow, 'cardIds'>): boolean => workflow.cardIds.length === 0;

const key = (column: Pick<Column, 'name'>) => column.name.trim().toLocaleLowerCase('de-DE');
export const isTodoColumn = (column: Pick<Column, 'name'>): boolean => key(column) === 'to do';

/** Where the agent works and where its card waits afterwards, unless somebody chooses otherwise. */
export function usualQueueColumns(columns: readonly Column[]): { work: string; done: string } {
  const row = [...columns].sort((a, b) => a.position - b.position).filter(column => !isTodoColumn(column));
  const work = row.find(column => key(column) === 'executing') ?? row.find(column => column.agentId) ?? row[0];
  const later = row.slice(row.findIndex(column => column === work) + 1);
  const done = later.find(column => key(column) === 'review') ?? later[0] ?? row.find(column => column !== work);
  return { work: work?.id ?? '', done: done?.id ?? '' };
}

/** A running queue starts the cards in To Do by itself, so on a shared board only somebody who may start agents puts cards there. */
export const queueTakesFrom = (queueState: QueueState | undefined, column: Pick<Column, 'name'>): boolean => queueState === 'running' && isTodoColumn(column);
