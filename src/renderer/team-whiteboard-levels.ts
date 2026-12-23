import type { TeamWhiteboardOperation, TeamWhiteboardSnapshot } from '../shared/team-whiteboard';
import type { whiteboardInside } from '../shared/whiteboard-levels';

/** Needs a team host that stores sub-boards. */
export function usesTeamLevels(operation: TeamWhiteboardOperation) {
  return operation.kind === 'delete-board' || operation.kind === 'move-items' || (operation.kind === 'create-column' && !!operation.boardId)
    || (operation.kind === 'create-node' && !!(operation.boardId || operation.subBoard));
}

/** Whether the host lets this member remove a sub-board with everything in it. What a team cannot remove one by one stays. */
export function teamBoardRemovable(whole: TeamWhiteboardSnapshot, id: string, { ids }: ReturnType<typeof whiteboardInside>, canAcceptPlan: boolean) {
  const inside = whole.nodes.filter(node => ids.has(node.id));
  if (inside.some(node => !node.subBoard && (node.planState === 'accepted' || node.reference?.kind === 'card' || node.localAttachment))) return false;
  const gone = (end: string) => end === id || ids.has(end);
  if (whole.edges.some(edge => (gone(edge.sourceId) || gone(edge.targetId)) && (edge.planState === 'accepted' || edge.cardId))) return false;
  // The team only reads areas and lines. Columns belong to it.
  const readOnly = [...(whole.sections ?? []).filter(section => section.layout !== 'column'), ...whole.lines ?? []];
  return canAcceptPlan || !readOnly.some(item => item.boardId && gone(item.boardId));
}
