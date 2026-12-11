import type { WhiteboardDiscussionConnection, WhiteboardDiscussionReply, WhiteboardDiscussionSource } from '../shared/whiteboard-discussion';
import type { Idea } from '../shared/ideas';
import type { WhiteboardEdge, WhiteboardNode } from '../shared/types';

export interface StagedWhiteboardRevision {
  id: string;
  title: string;
  description: string;
  expectedUpdatedAt: string;
}

export interface WhiteboardRevisionParts { title: boolean; description: boolean }

/** A changed, added, or removed selected line invalidates the answer's relationship evidence. */
export function discussionConnectionsCurrent(
  expected: readonly WhiteboardDiscussionConnection[],
  edges: readonly WhiteboardEdge[],
  selectedIds: readonly string[],
): boolean {
  const ids = new Set(selectedIds);
  const current = edges.filter((edge) => ids.has(edge.sourceId) && ids.has(edge.targetId)).slice(0, 24)
    .map((edge) => ({ id: edge.id, sourceId: edge.sourceId, targetId: edge.targetId, label: edge.label,
      updatedAt: edge.updatedAt, planState: edge.planState ?? 'accepted', runDependency: edge.runDependency ?? null }));
  return current.length === expected.length && current.every((item, index) => {
    const source = expected[index];
    return item.id === source?.id && item.sourceId === source.sourceId && item.targetId === source.targetId
      && item.label === source.label && item.updatedAt === source.updatedAt && item.planState === source.planState
      && item.runDependency?.childCardId === source.runDependency?.childCardId
      && item.runDependency?.prerequisiteCardId === source.runDependency?.prerequisiteCardId;
  });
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
  parts: WhiteboardRevisionParts = { title: true, description: true },
): StagedWhiteboardRevision | null {
  const id = reply.suggestedNodeId;
  if (!id || !selectedIds.includes(id) || !reply.citedNodeIds.includes(id)) return null;
  const node = nodes.find((item) => item.id === id);
  if (!node || node.reference?.kind === 'card') return null;
  if (discussionSourceState(reply.sources.find((source) => source.id === id), node, node.title) !== 'current') return null;
  const title = parts.title ? reply.suggestedTitle.trim() || node.title : node.title;
  const description = parts.description ? reply.suggestedDescription.trim() || node.description : node.description;
  if (title === node.title && description === node.description) return null;
  return { id, title, description, expectedUpdatedAt: node.updatedAt };
}
