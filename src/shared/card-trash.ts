import type { TeamTrashEffects, TrashLinks } from './team-card-trash';
import type { Card } from './types';

export type TrashRequest = { projectId: string } & (
  | { action: 'list' }
  | { action: 'move'; confirmed: true; cardId: string; expected: Pick<Card, 'columnId' | 'title' | 'updatedAt' | 'archivedAt'> }
  | { action: 'restore'; confirmed: true; cardId: string; stamp: string }
  | { action: 'purge'; confirmed: true; permanent: true; cardId: string; stamp: string }
);

export interface TrashEffectsRequest { projectId: string; cardId: string }
/** What hangs on a card, counted the same way as in a team. `locked` means that its work or the queue is still running. */
export type TrashEffects = TrashLinks & Pick<TeamTrashEffects, 'locked' | 'trello'>;
export type LocalTrashEffects = TrashEffectsRequest & TrashEffects;

export interface TrashedCard {
  id: string;
  title: string;
  columnName: string;
  deletedAt: string;
  archived: boolean;
  stamp: string;
}

export interface CardTrash { projectId: string; items: TrashedCard[] }

export function trashRequest(card: Card): Exclude<TrashRequest, { action: 'list' }> {
  const { projectId, id, columnId, title, updatedAt, archivedAt } = card;
  return { action: 'move', projectId, cardId: id, confirmed: true, expected: { columnId, title, updatedAt, archivedAt } };
}
