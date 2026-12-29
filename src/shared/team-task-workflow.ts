import type { CollaborativeTeamBoard } from '../main/team-remote-client';
import type { CardBinding, PlanVersion, TeamWorkflowPlanRequest } from './team-workflow-plan';

/** Only the local app sees the link from a confirmed task plan to a team template. */
export type TaskCardLink = CardBinding & { taskId: string };
export type TeamTaskDraft = { source?: PlanVersion; links: TaskCardLink[] };
export type TeamWorkflowPlanCall = TeamWorkflowPlanRequest & { fromTaskPlan?: TaskCardLink[] };

type BoardCard = CollaborativeTeamBoard['cards'][number];
export function canLinkTeamCard(card: BoardCard): boolean {
  // The coordinator deliberately omits runGate when a card has no prerequisites.
  return !card.completedAt && !card.memberRun && !card.runningSince && card.workflowBound === false && !card.workflowStep
    && !card.runGate?.dependencies.some(link => link.source === 'plan');
}

/** Only a retained board edge can point outside the template. The prerequisite
 * is displayed from the current board and never copied into a reusable task. */
export function externalWorkflowLinks(board: CollaborativeTeamBoard, ids: readonly string[]) {
  const members = new Set(ids);
  const cards = new Map(board.cards.map(card => [card.id, card]));
  return board.cards.flatMap(child => !members.has(child.id) ? [] :
    (child.runGate?.dependencies ?? []).flatMap(edge => {
      if (members.has(edge.prerequisiteCardId)) return [];
      const parent = cards.get(edge.prerequisiteCardId);
      const safe = board.supportsExternalWorkflowGates === true && !!parent && edge.source === 'manual' &&
        child.runGate?.cardId === child.id && typeof child.runGate.canStart === 'boolean';
      return [{ child, parent, safe }];
    }));
}

export function acceptsTeamDraft(board: CollaborativeTeamBoard): boolean {
  return !!board.supportsWorkflowPlans && !board.truncated && board.projectPauseState === 'active' &&
    board.queueState !== 'running' && board.columns.some(column => column.startsAgent === false);
}
