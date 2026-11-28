import type { WhiteboardNode } from '../shared/types';

/** Place an unapproved note beside the selected saved boxes, without moving them. */
export function discussionNotePosition(nodes: WhiteboardNode[], selectedIds: string[]): { x: number; y: number } | null {
  const selected = nodes.filter((node) => selectedIds.includes(node.id));
  if (!selected.length) return null;
  const right = Math.max(...selected.map((node) => node.x + (node.width ?? 220)));
  const top = Math.min(...selected.map((node) => node.y));
  return { x: Math.min(99_000, Math.round(right + 64)), y: Math.max(-99_000, Math.round(top)) };
}
