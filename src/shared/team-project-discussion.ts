import { readGoalAgreement } from './goal-post';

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
  /** Made from approved card descriptions. `body` is then only a notice, for older versions and everyone without the right. */
  usesDescriptions?: true;
  /** The text itself. The server adds it only for a reader who may open descriptions right now. */
  protectedBody?: string;
  /** Public human answers only. A null answer means no explicit link has been saved. */
  managerQuestionId?: string;
  managerAnswerId?: string | null;
  /** Authority at publication, including a named decision maker for this question only. */
  decides?: boolean;
}

export interface TeamProjectMessageResult {
  message: TeamProjectMessage;
  repeated: boolean;
}

export interface TeamChatDraftScope { workspaceId: string; projectId: string; expectedMemberId: string }
/** A started message. The chat and the card keep their own text about the same card. */
export interface TeamChatDraft { topicCardId: string | null; inCard: boolean; body: string }

export const MAX_DISCUSSION_CARDS = 5_000;
export const MAX_DISCUSSION_CATALOG_BYTES = 512 * 1024;
export const MAX_DISCUSSION_DECISIONS = 300;
export const discussionCatalogVersion = /^[a-f0-9]{64}$/;
export interface TeamDiscussionCatalog {
  version: string;
  truncated: boolean;
  /** Omitted only if the caller already has this version. */
  cards?: Array<{ id: string; title: string }>;
}
export interface TeamDiscussionPage {
  activity?: import('./team-typing').DiscussionActivity;
  messages: TeamProjectMessage[];
  supportsManagerQuestions: boolean;
  /** Missing on a server that would not protect the text. */
  supportsProtectedMessages?: true;
  topicCardIds?: string[];
  topicCatalog?: TeamDiscussionCatalog;
  /** All messages that decided something for the team. Missing on an older server and for everyone who did not ask for them. */
  decisions?: TeamProjectMessage[];
  decisionTopics?: import('./team-decision-topics').DecisionTopics;
}

export const markedForOwner = (text: string) => /^@Manager(?:\s|$)/u.test(text);
export const isManagerQuestion = (text: string) => markedForOwner(text) && !!text.slice('@Manager'.length).trim();

/** A direct question is never authority to create work. A structured approval can quote a question in the title. */
export const managerReadOnlyMessage = (body: string) => !readGoalAgreement(body) &&
  (/^\s*@manager(?!\p{L})/iu.test(body) || /[?？؟]/u.test(body));

export interface ManagerQuestionScope {
  workspaceId: string;
  projectId: string;
  expectedMemberId: string;
  assignmentId?: string;
  assignmentRevision?: number;
}

export type ManagerQuestionQuery = ManagerQuestionScope & { before?: string; source?: string };
/** A public text or a protected one, never both. A server that does not know the second field refuses the message. */
export type MessageText = { body: string; protectedBody?: undefined } | { protectedBody: string; body?: undefined };
/** A receipt has to name exactly the text that was sent, and a protected one as protected. */
export const sameMessageText = (message: TeamProjectMessage, text: MessageText) => text.protectedBody === undefined
  ? !message.usesDescriptions && message.body === text.body.trim()
  : message.usesDescriptions === true && message.protectedBody === text.protectedBody.trim();
export type ManagerQuestionPost = ManagerQuestionScope & MessageText & {
  sourceMessageId: string; sourceDigest: string; topicCardId: string | null; mutationId: string;
};
export interface ManagerQuestion {
  source: TeamProjectMessage;
  sourceDigest: string;
  topicTitle: string | null;
  answer: TeamProjectMessage | null;
  /** Whether the person who asked may open descriptions. Missing on an older server. */
  authorMayRead?: boolean;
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
