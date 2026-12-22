import type { Card, Column, WhiteboardNode } from './types';

export const MAX_WHITEBOARD_NODES = 500;
export const MAX_TEAM_BOARD_CARDS = 200;
/** A current app asks for every open card. Only a board beyond this size stays partial. */
export const MAX_FULL_TEAM_BOARD_CARDS = 1_000;
export type MapCard = Pick<Card, 'projectId' | 'id' | 'columnId' | 'position' | 'title' | 'archivedAt' | 'createdAt'>;
export type MapColumn = Pick<Column, 'projectId' | 'id' | 'name' | 'position'>;

/** The team projection already contains only active cards, in their Board order. */
export function teamWhiteboardCardPreview(projectId: string, board: {
  columns: readonly Pick<MapColumn, 'id' | 'name'>[];
  cards: readonly Pick<MapCard, 'id' | 'title' | 'columnId'>[];
}, nodes: readonly WhiteboardNode[]) {
  return whiteboardCardPreview(projectId,
    board.columns.map(({ id, name }, position) => ({ projectId, id, name, position })),
    board.cards.map(({ id, title, columnId }, position) => ({ projectId, id, title, columnId, position, archivedAt: null, createdAt: '' })),
    nodes);
}

/** Match the active Board, including completed cards until archived. A manually linked box counts too. */
export function whiteboardCardPreview(projectId: string, columns: readonly MapColumn[], cards: readonly MapCard[],
  nodes: readonly WhiteboardNode[]) {
  const local = nodes.filter(node => node.projectId === projectId);
  const linked = new Set(local.flatMap(node => node.reference?.kind === 'card' ? [node.reference.cardId] : []));
  const groups = columns.filter(column => column.projectId === projectId)
    .sort((a, b) => a.position - b.position)
    .map((column, index) => ({ column, index, cards: [] as MapCard[] }));
  const byId = new Map(groups.map(group => [group.column.id, group]));
  const active = new Set<string>();
  for (const card of cards) {
    const group = byId.get(card.columnId);
    if (!group || card.projectId !== projectId || card.archivedAt || active.has(card.id)) continue;
    active.add(card.id);
    if (!linked.has(card.id)) group.cards.push(card);
  }
  const missing = groups.filter(group => group.cards.length);
  for (const group of missing) {
    group.cards.sort((a, b) => a.position - b.position || a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
  }
  return {
    groups: missing, active: active.size, available: Math.max(0, MAX_WHITEBOARD_NODES - local.length),
    cardIds: missing.flatMap(group => group.cards.map(card => card.id)),
  };
}
