/** Persisted human conversation for one authenticated team project. */
export interface TeamProjectMessage {
  id: string;
  projectId: string;
  mutationId: string;
  authorId: string;
  authorName: string;
  body: string;
  /** Null is the project-wide conversation; otherwise the saved Board card owns this thread. */
  topicCardId: string | null;
  createdAt: string;
  /** Public human answers only. A null answer means no explicit link has been saved. */
  managerQuestionId?: string;
  managerAnswerId?: string | null;
}

export interface TeamProjectMessageResult {
  message: TeamProjectMessage;
  repeated: boolean;
}

export const markedForOwner = (text: string) => /^@Manager(?:\s|$)/u.test(text);
export const isManagerQuestion = (text: string) => markedForOwner(text) && !!text.slice('@Manager'.length).trim();

export interface ManagerQuestionScope {
  workspaceId: string;
  projectId: string;
  expectedMemberId: string;
  assignmentId?: string;
  assignmentRevision?: number;
}

export type ManagerQuestionQuery = ManagerQuestionScope & { before?: string; source?: string };
export type ManagerQuestionPost = ManagerQuestionScope & {
  sourceMessageId: string; sourceDigest: string; topicCardId: string | null; mutationId: string; body: string;
};
export interface ManagerQuestion {
  source: TeamProjectMessage;
  sourceDigest: string;
  topicTitle: string | null;
  answer: TeamProjectMessage | null;
}
export interface ManagerQuestionPage extends ManagerQuestionScope {
  items: ManagerQuestion[];
  hasMore: boolean;
  full: boolean;
}
export const managerQuestionPageSize = 12;
export const questionsUnsupported = 'TEAM_QUESTIONS_UNSUPPORTED';
export const questionChanged = 'TEAM_QUESTION_CHANGED';
export const questionDenied = 'TEAM_QUESTION_DENIED';
