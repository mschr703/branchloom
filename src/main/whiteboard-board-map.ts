import { MAX_WHITEBOARD_NODES, whiteboardCardPreview, type MapCard, type MapColumn } from '../shared/whiteboard-board-map';
import { WHITEBOARD_MAX_POSITION, whiteboardColumnNodeSize } from '../shared/whiteboard-geometry';
import { whiteboardLevel } from '../shared/whiteboard-levels';
import type { StudioStore } from './store';
import { createWhiteboardNode, whiteboardSnapshot } from './whiteboard';
import { whiteboardFreeLines } from './whiteboard-lines';

const width = 288;
const gap = 32;
const stride = width + gap;

// Keep space for the linked title, column and draft label. Actual height stays automatic.
const cardHeight = (title: string) => 112 + Math.min(20, Math.ceil(title.length / 22)) * 20;

/** Recheck the preview under a write lock, including references created in another window. */
export function syncWhiteboardCards(store: StudioStore, input: { projectId: string; cardIds: string[] }): { added: number } {
  const validId = (id: unknown) => typeof id === 'string' && id.length > 0 && id.length <= 256 && !id.includes('\0');
  if (!validId(input?.projectId) || !Array.isArray(input.cardIds) || input.cardIds.length > MAX_WHITEBOARD_NODES
    || !input.cardIds.every(validId)) throw new Error('Ungültige Kartenauswahl für das Whiteboard.');
  const { projectId } = input;
  const ids = [...new Set(input.cardIds)];
  return store.db.transaction(() => {
    if (store.db.prepare('SELECT 1 FROM team_projects WHERE project_id = ?').get(projectId))
      throw new Error('Board-Karten lassen sich nur in lokalen Projekten ergänzen.');
    const board = whiteboardSnapshot(store, projectId);
    const cards = store.db.prepare(`SELECT id, project_id AS projectId, column_id AS columnId, title, position,
      archived_at AS archivedAt, created_at AS createdAt FROM cards
      WHERE project_id = ? AND id IN (SELECT value FROM json_each(?))`)
      .all(projectId, JSON.stringify(ids)) as MapCard[];
    if (cards.length !== ids.length) throw new Error('Karte fehlt in diesem Projekt. Bitte das Board erneut prüfen.');
    const columns = store.db.prepare('SELECT id, project_id AS projectId, name, position FROM columns WHERE project_id = ? ORDER BY position')
      .all(projectId) as MapColumn[];
    const preview = whiteboardCardPreview(projectId, columns, cards, board.nodes);
    return placeWhiteboardCards(store, projectId, board, preview);
  }).immediate();
}

/** Both callers resolve their own authorized card set under an immediate transaction. */
export function placeWhiteboardCards(store: StudioStore, projectId: string, board: ReturnType<typeof whiteboardSnapshot>,
  preview: ReturnType<typeof whiteboardCardPreview>): { added: number } {
  if (preview.cardIds.length > preview.available) throw new Error(`Maximal ${MAX_WHITEBOARD_NODES} Whiteboard-Boxen pro Projekt.`);
  if (!preview.cardIds.length) return { added: 0 };

  // New cards go on the main board. What lies in a sub-board takes no room there.
  const main = whiteboardLevel(board, null);
  const occupied = [
    ...(main.sections ?? []),
    ...main.nodes.map(node => {
      const size = whiteboardColumnNodeSize(node);
      const height = node.reference?.kind === 'card' ? cardHeight(node.title) : Math.max(240, size.height);
      return { x: node.x, y: node.y, width: size.width, height: node.height ?? height };
    }),
    ...whiteboardFreeLines(store, projectId).filter(line => !line.boardId).map(line => ({
      x: Math.min(line.x1, line.x2), y: Math.min(line.y1, line.y2),
      width: Math.abs(line.x1 - line.x2), height: Math.abs(line.y1 - line.y2),
    })),
  ];
  for (const group of preview.groups) {
    // Free boxes retain their individual layout even if the source card later changes columns.
    let x = (group.index % Math.floor(WHITEBOARD_MAX_POSITION / stride)) * stride;
    const lane = () => occupied.filter(item => item.x < x + stride && item.x + item.width + gap > x)
      .sort((a, b) => a.y - b.y);
    let obstacles = lane();
    let y = 0;
    for (const card of group.cards) {
      const height = cardHeight(card.title);
      for (;;) {
        for (const item of obstacles) {
          if (y + height + gap <= item.y) break;
          y = Math.max(y, item.y + item.height + gap);
        }
        if (y + height <= WHITEBOARD_MAX_POSITION) break;
        // Long columns continue left of the Board grid instead of exceeding the coordinate limit.
        x = Math.min(0, x) - stride;
        if (x < -WHITEBOARD_MAX_POSITION) throw new Error('Kein freier Platz für weitere Board-Karten.');
        obstacles = lane();
        y = 0;
      }
      createWhiteboardNode(store, { projectId, title: card.title.slice(0, 120), shape: 'card', planState: 'draft',
        reference: { kind: 'card', cardId: card.id }, x, y, width });
      occupied.push({ x, y, width, height });
      y += height + gap;
    }
  }
  return { added: preview.cardIds.length };
}
