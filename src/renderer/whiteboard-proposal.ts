import type { WhiteboardDiscussionReply, WhiteboardDiscussionSource } from '../shared/whiteboard-discussion';
import type { Idea } from '../shared/ideas';
import type { WhiteboardNode } from '../shared/types';

export interface StagedWhiteboardRevision {
  id: string;
  title: string;
  description: string;
  expectedUpdatedAt: string;
}

/** A cited answer describes the source at reply time, not necessarily the current canvas. */
export function discussionSourceState(
  source: WhiteboardDiscussionSource | undefined,
  node: WhiteboardNode | undefined,
  currentTitle: string | undefined,
  currentCardStatus: string | null = null,
): 'current' | 'changed' | 'removed' {
  if (!node) return 'removed';
  if (!source || source.updatedAt !== node.updatedAt || source.title !== currentTitle
    || source.planState !== (node.planState ?? 'accepted') || source.cardStatus !== currentCardStatus) return 'changed';
  return 'current';
}

export function discussionIdeaSourceState(
  source: WhiteboardDiscussionSource,
  node: WhiteboardNode | undefined,
  ideas: readonly Idea[],
): 'current' | 'changed' | 'removed' {
  if (!source.ideaSource) return 'current';
  const ideaId = node?.sourceIdeaId ?? (node?.reference?.kind === 'idea' ? node.reference.ideaId : null);
  const idea = ideas.find((item) => item.id === ideaId && item.projectId === node?.projectId);
  if (!idea) return 'removed';
  return idea.updatedAt === source.ideaSource.updatedAt
    && idea.title.slice(0, 160) === source.ideaSource.title
    && idea.body.slice(0, 600) === source.ideaSource.body ? 'current' : 'changed';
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
  if (discussionSourceState(reply.sources.find((source) => source.id === id), node, node.title) !== 'current') return null;
  const title = reply.suggestedTitle.trim() || node.title;
  const description = reply.suggestedDescription.trim() || node.description;
  if (title === node.title && description === node.description) return null;
  return { id, title, description, expectedUpdatedAt: node.updatedAt };
}
