import type { TeamPlan } from './team-plan-transfer';

export const TEAM_PLAN_SNAPSHOT_LIMIT = 4 * 1024 * 1024;
export interface TeamPlanSnapshotTarget {
  workspaceId: string;
  projectId: string;
  expectedMemberId: string;
}

export type TeamPlanOmission = 'local-attachments' | 'sensitive-text' | 'unavailable-links' | 'invalid-checklists';

/** A static reading copy. IDs link items inside the document only.
 * Version 2 holds sub-boards. Without them the document stays version 1, which every app can read. */
export interface TeamPlanSnapshot {
  format: 'branchloom-team-snapshot';
  version: 1 | 2;
  exportedAt: string;
  workspaceId: string;
  projectId: string;
  projectName: string;
  columns: Array<{ id: string; name: string }>;
  cards: Array<Pick<TeamPlan['cards'][number], 'id' | 'columnId' | 'title' | 'priority' | 'labels' |
    'planningArea' | 'nextStep' | 'plannedDueDate' | 'completedAt'>>;
  whiteboard: {
    sections: TeamPlan['sections'];
    nodes: Array<Pick<TeamPlan['nodes'][number], 'id' | 'title' | 'description' | 'x' | 'y' | 'width' |
      'height' | 'shape' | 'contentKind' | 'planState' | 'sectionId' | 'cardId' |
      'boardId' | 'subBoard'> & {
      localAttachment: boolean;
      checklistItems: Array<{ text: string; done: boolean }>;
    }>;
    edges: Array<Pick<TeamPlan['edges'][number], 'id' | 'sourceId' | 'targetId' | 'label' |
      'lineStyle' | 'endMarker' | 'planState'>>;
    lines: TeamPlan['lines'];
  };
  agreements: Array<{ cardIds: string[]; agreement: string; stale: boolean; updatedAt: string }>;
  omissions: TeamPlanOmission[];
}
