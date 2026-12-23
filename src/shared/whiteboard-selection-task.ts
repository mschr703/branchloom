import type { WhiteboardNode } from './types';

export function isWhiteboardQuestion(node: Pick<WhiteboardNode, 'title' | 'shape'>) {
  return node.shape === 'decision' || /[?？]$/u.test(node.title.trimEnd());
}

/** Only explicit task shapes have a simple one-box, one-card outcome. */
export function isWhiteboardSelectionTask(node: WhiteboardNode) {
  return (node.shape === 'card' || node.shape === 'step') && !node.subBoard && !isWhiteboardQuestion(node)
    && !node.reference && !node.sourceIdeaId && !node.materialUrl
    && (node.contentKind ?? 'plain') === 'plain';
}
