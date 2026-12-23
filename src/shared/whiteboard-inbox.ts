import { finishesWork } from './planning-columns';
import type { Card, Column, WhiteboardNode } from './types';

/** A card of the board that has no box on the whiteboard yet. */
export interface WaitingCard { id: string; title: string; columnId: string; columnName: string }
type InboxCard = Pick<Card, 'id' | 'projectId' | 'columnId' | 'title' | 'position' | 'createdAt' | 'archivedAt' | 'completedAt'>;
type InboxColumn = Pick<Column, 'id' | 'projectId' | 'name' | 'position'>;

/** Derived from what is saved, so a card leaves as soon as any level shows it and returns when its box is removed.
 * Finished work and cards that only inform stay out. Nobody plans them. */
export function whiteboardInbox(projectId: string, columns: readonly InboxColumn[], cards: readonly InboxCard[],
  nodes: readonly Pick<WhiteboardNode, 'reference'>[], hiddenIds: readonly string[] = [], references: readonly string[] = []): { waiting: WaitingCard[]; hidden: WaitingCard[] } {
  const settled = new Set([...references, ...nodes.flatMap(({ reference }) => reference?.kind === 'card' ? [reference.cardId] : [])]);
  const open = new Map(columns.filter(column => column.projectId === projectId && !finishesWork(column.name)).map(column => [column.id, column]));
  const left = new Set(hiddenIds);
  const free = cards.filter(card => card.projectId === projectId && !card.archivedAt && !card.completedAt && open.has(card.columnId) && !settled.has(card.id))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || open.get(a.columnId)!.position - open.get(b.columnId)!.position || a.position - b.position)
    .map(({ id, title, columnId }) => ({ id, title, columnId, columnName: open.get(columnId)!.name }));
  return { waiting: free.filter(card => !left.has(card.id)), hidden: free.filter(card => left.has(card.id)) };
}
