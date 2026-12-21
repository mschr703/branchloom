import type { Node } from '@xyflow/react';
import type { WhiteboardNode, WhiteboardSection, WhiteboardSnapshot } from '../shared/types';
import { WHITEBOARD_COLUMN_GAP, WHITEBOARD_COLUMN_PADDING, WHITEBOARD_COLUMN_TOP,
  whiteboardColumnNodeSize } from '../shared/whiteboard-geometry';

export type ColumnDrop = { id: string; top: number; y: number; x: number };
export type ColumnMove = { id: string; x: number; y: number };

export function columnMembers(nodes: WhiteboardNode[], id: string, except?: string) {
  return nodes.filter(item => item.sectionId === id && item.id !== except).sort((a, b) => a.y - b.y);
}

/** Translate a pointer in canvas space to the insertion Y understood by the store. */
export function columnDrop(board: WhiteboardSnapshot, point: { x: number; y: number }, except?: string): ColumnDrop | null {
  const section = [...(board.sections ?? [])].reverse().find(s => s.layout === 'column' && point.x >= s.x &&
    point.x <= s.x + s.width && point.y >= s.y && point.y <= s.y + s.height);
  if (!section) return null;
  const members = columnMembers(board.nodes, section.id, except);
  const below = members.find(item => point.y < item.y + whiteboardColumnNodeSize(item).height / 2);
  const last = members.at(-1);
  const y = below?.y ?? (last ? last.y + whiteboardColumnNodeSize(last).height + WHITEBOARD_COLUMN_GAP
    : section.y + WHITEBOARD_COLUMN_TOP);
  return { id: section.id, x: section.x + WHITEBOARD_COLUMN_PADDING, y,
    top: y - section.y - WHITEBOARD_COLUMN_GAP / 2 };
}

export function columnEnd(board: WhiteboardSnapshot, section: WhiteboardSection) {
  const last = columnMembers(board.nodes, section.id).at(-1);
  return { x: section.x + WHITEBOARD_COLUMN_PADDING, y: last
    ? last.y + whiteboardColumnNodeSize(last).height + WHITEBOARD_COLUMN_GAP : section.y + WHITEBOARD_COLUMN_TOP };
}

/** Preview a single section drag using absolute offsets from the saved coordinates.
 * The section update is the only write, even if the pointer moves hundreds of times. */
export function previewColumns(nodes: Node[], board: WhiteboardSnapshot, saving: ColumnMove | null, drop: ColumnDrop | null): Node[] {
  const offsets = new Map<string, { x: number; y: number }>();
  const columns = board.sections?.filter(section => section.layout === 'column');
  if (!columns?.length) return nodes;
  const flow = new Map(nodes.map(node => [node.id, node]));
  for (const column of columns) {
    const position = saving?.id === column.id ? saving : flow.get('whiteboard-section:' + column.id)?.position;
    if (position && (position.x !== column.x || position.y !== column.y))
      offsets.set(column.id, { x: position.x - column.x, y: position.y - column.y });
  }
  if (!offsets.size && !drop) return nodes;
  const saved = new Map(board.nodes.map(node => [node.id, node]));
  return nodes.map(node => {
    if (node.type === 'whiteboardSection') {
      if (saving && node.id === 'whiteboard-section:' + saving.id)
        return { ...node, position: { x: saving.x, y: saving.y } };
      if (drop && node.id === 'whiteboard-section:' + drop.id)
        return { ...node, data: { ...node.data, insertAt: drop.top } };
      return node;
    }
    const original = saved.get(node.id);
    const delta = original?.sectionId && offsets.get(original.sectionId);
    return original && delta ? { ...node, position: { x: original.x + delta.x, y: original.y + delta.y } } : node;
  });
}
