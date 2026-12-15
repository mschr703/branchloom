export interface TeamMemberReviewScope {
  workspaceId: string;
  projectId: string;
  memberId: string;
}

/** Only the exact Executing → Review pair offered by the coordinator can be enabled. */
export interface TeamMemberReviewColumns {
  sourceColumnId: string;
  targetColumnId: string;
}

export interface TeamMemberReviewMove {
  movedAt: string;
  committedRevision: number;
  afterGroupCheck: boolean;
}

export interface TeamMemberReviewRoute extends TeamMemberReviewScope {
  revision: number;
  enabled: boolean;
  /** Null if the saved route or board layout is unsafe. Disabling remains possible. */
  columns: TeamMemberReviewColumns | null;
}

export interface SaveTeamMemberReviewRoute extends TeamMemberReviewScope {
  expectedRevision: number;
  enabled: boolean;
  columns: TeamMemberReviewColumns | null;
}

const uuid = (value: unknown) => typeof value === 'string'
  && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);

export function validReviewColumns(value: unknown): value is TeamMemberReviewColumns {
  return !!value && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).length === 2
    && 'sourceColumnId' in value && 'targetColumnId' in value && uuid(value.sourceColumnId)
    && uuid(value.targetColumnId) && value.sourceColumnId !== value.targetColumnId;
}
