import type { WhiteboardDiscussionReply } from '../shared/whiteboard-discussion';
import type { WhiteboardNode } from '../shared/types';

export interface StagedWhiteboardRevision {
  id: string;
  title: string;
  description: string;
  expectedUpdatedAt: string;
}

/** Prepare an inspector edit. This does not save it or modify its linked source. */
export function stageWhiteboardRevision(
  reply: WhiteboardDiscussionReply,
  nodes: WhiteboardNode[],
  selectedIds: readonly string[],
): StagedWhiteboardRevision | null {
  const id = reply.suggestedNodeId;
  if (!id || !selectedIds.includes(id) || !reply.citedNodeIds.includes(id)) return null;
  const node = nodes.find((item) => item.id === id);
  if (!node || node.reference?.kind === 'card') return null;
  const title = reply.suggestedTitle.trim() || node.title;
  const description = reply.suggestedDescription.trim() || node.description;
  if (title === node.title && description === node.description) return null;
  return { id, title, description, expectedUpdatedAt: node.updatedAt };
}
