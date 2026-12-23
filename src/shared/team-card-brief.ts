export type TeamCardBriefRequest = {
  workspaceId: string;
  projectId: string;
  expectedMemberId: string;
  cardId: string;
  expectedRevision: number;
  /** Also ask what else the card says about its task. Older team servers ignore it. */
  withTask?: boolean;
};

export type TeamCardBrief = {
  workspaceId: string;
  projectId: string;
  memberId: string;
  cardId: string;
  revision: number;
  /** null means withheld, an empty string is a confirmed blank description. */
  description: string | null;
  /** Only if asked for. null means withheld, missing means that the team server does not know it yet. */
  task?: import('./team-card-task').TeamCardTask & { title: string } | null;
  /** The commit a run of this card would start from right now. */
  base?: string;
};
