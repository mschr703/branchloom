export type TeamCardBriefRequest = {
  workspaceId: string;
  projectId: string;
  expectedMemberId: string;
  cardId: string;
  expectedRevision: number;
};

export type TeamCardBrief = {
  workspaceId: string;
  projectId: string;
  memberId: string;
  cardId: string;
  revision: number;
  /** null means withheld, an empty string is a confirmed blank description. */
  description: string | null;
};
