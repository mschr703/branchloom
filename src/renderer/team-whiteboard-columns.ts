import type { Node, ReactFlowInstance } from '@xyflow/react';
import type { TeamWhiteboardNode, TeamWhiteboardOperation, TeamWhiteboardSnapshot } from '../shared/team-whiteboard';
import type { WhiteboardSection } from '../shared/types';
import { WHITEBOARD_COLUMN_GAP, WHITEBOARD_COLUMN_MIN_HEIGHT, WHITEBOARD_COLUMN_WIDTH, whiteboardColumnNodeSize } from '../shared/whiteboard-geometry';
import { columnDrop, columnEnd, type ColumnDrop } from './whiteboard-column';

type Point = { x: number; y: number };

export function usesTeamColumns(operation: TeamWhiteboardOperation) {
  return operation.kind === 'create-column' || operation.kind === 'update-column' || operation.kind === 'delete-column'
    || operation.kind === 'place-node' || (operation.kind === 'create-node' && !!operation.sectionId);
}

export function columnPosition(board: TeamWhiteboardSnapshot, center: Point, dropped: boolean) {
  const width = WHITEBOARD_COLUMN_WIDTH, height = WHITEBOARD_COLUMN_MIN_HEIGHT;
  const x = Math.round(center.x - width / 2), y = Math.round(center.y - (dropped ? 22 : height / 2));
  if (dropped) return { x, y };
  // Keep the new heading reachable, even when the centre already contains a box.
  const occupied = [...board.nodes.map(node => ({ ...node, ...whiteboardColumnNodeSize(node) })), ...(board.sections ?? [])];
  for (const offset of [0, 1, -1, 2, -2]) {
    const left = x + offset * (width + 32);
    if (!occupied.some(item => item.x < left + width + 16 && item.x + item.width > left - 16 &&
      item.y < y + height + 16 && item.y + item.height > y - 16)) return { x: left, y };
  }
  return { x, y: Math.max(...occupied.map(item => item.y + item.height)) + 32 };
}

export function columnAppend(board: TeamWhiteboardSnapshot, section: WhiteboardSection): ColumnDrop {
  const position = columnEnd(board, section);
  // The host centres new, automatically sized boxes within the column.
  const x = Math.round(section.x + (section.width - whiteboardColumnNodeSize({}).width) / 2);
  return { x, y: position.y, id: section.id, top: position.y - section.y - WHITEBOARD_COLUMN_GAP / 2 };
}

/** New drafts always append. Existing drafts use the exact slot under the pointer. */
export function teamColumnDrop(board: TeamWhiteboardSnapshot, point: Point, source?: TeamWhiteboardNode) {
  if (!board.columnsEnabled) return null;
  const target = columnDrop(board, point, source?.id);
  if (source || !target) return target;
  const column = board.sections?.find(item => item.id === target.id);
  return column ? columnAppend(board, column) : null;
}

export function dragPoint(api: ReactFlowInstance | null, event: MouseEvent | TouchEvent, node: Node) {
  const pointer = 'changedTouches' in event ? event.changedTouches[0] : event;
  if (api && pointer && Number.isFinite(pointer.clientX) && Number.isFinite(pointer.clientY))
    return api.screenToFlowPosition({ x: pointer.clientX, y: pointer.clientY });
  return { x: node.position.x + (node.measured?.width ?? 220) / 2, y: node.position.y + (node.measured?.height ?? 100) / 2 };
}

export function protectedMember(node: TeamWhiteboardNode, canAcceptPlan: boolean) {
  return node.localAttachment || (!canAcceptPlan && node.planState === 'accepted' && !node.subBoard);
}

/** Reordering within a column moves only the siblings between the old and new slots.
 * Changing columns closes the gap in one stack and opens a gap in the other. */
export function shiftsProtectedMember(board: TeamWhiteboardSnapshot, source: TeamWhiteboardNode,
  target: { sectionId: string | null; y: number }, canAcceptPlan: boolean) {
  return board.nodes.some(node => {
    if (!node.sectionId || !protectedMember(node, canAcceptPlan)) return false;
    const closesGap = node.sectionId === source.sectionId && node.y > source.y;
    const opensGap = node.sectionId === target.sectionId && node.y >= target.y;
    return closesGap !== opensGap;
  });
}
