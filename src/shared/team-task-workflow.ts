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

export function acceptsTeamDraft(board: CollaborativeTeamBoard): boolean {
  return !!board.supportsWorkflowPlans && !board.truncated && board.projectPauseState === 'active' &&
    board.queueState !== 'running' && board.columns.some(column => column.startsAgent === false);
}
