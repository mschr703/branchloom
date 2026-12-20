interface WorkflowPlanScope { projectId: string; runId: string }

export type WorkflowPlanEndRequest = WorkflowPlanScope & (
  | { action: 'preview' }
  | { action: 'end'; token: string; confirmed: true }
);

export interface WorkflowPlanEndReview extends WorkflowPlanScope {
  name: string;
  completed: number;
  releases: {
    cardId: string;
    title: string;
    remaining: number;
    predecessors: string[];
    kept: number;
  }[];
  sharedProject: boolean;
  token: string;
  endedAt: string | null;
}
