import type { Card } from './types';

export type TrashRequest = { projectId: string } & (
  | { action: 'list' }
  | { action: 'move'; confirmed: true; cardId: string; expected: Pick<Card, 'columnId' | 'title' | 'updatedAt' | 'archivedAt'> }
  | { action: 'restore'; confirmed: true; cardId: string; stamp: string }
);

export interface TrashedCard {
  id: string;
  title: string;
  columnName: string;
  deletedAt: string;
  archived: boolean;
  stamp: string;
}

export interface CardTrash { projectId: string; items: TrashedCard[] }

export function trashRequest(card: Card): TrashRequest {
  const { projectId, id, columnId, title, updatedAt, archivedAt } = card;
  return { action: 'move', projectId, cardId: id, confirmed: true, expected: { columnId, title, updatedAt, archivedAt } };
}
