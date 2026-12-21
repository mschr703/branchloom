import type { SessionState } from './types';

export interface CreateConversationCardInput {
  projectId: string;
  columnId: string;
  requestId: string;
  text: string;
}

export interface CardConversationKey {
  projectId: string;
  cardId: string;
  /** Empty on lookup selects the latest card agent, then the column or local Codex. */
  agentId: string;
}

export type CardConversationRoute = 'start' | 'continue' | 'interactive' | 'prepare' | 'blocked';

/** Stable IPC identifiers. The diagnostic text is not part of the routing protocol. */
export const cardConversationBlockCodes = [
  'runner-unavailable', 'card-archived', 'agent-unavailable', 'project-paused', 'queue-or-workflow-active',
  'interruption-unreviewed', 'conflicting-session', 'workflow-required', 'run-unverified', 'worktree-changed',
  'process-stopping', 'git-recording', 'process-unavailable', 'terminal-check', 'input-unverified', 'unsupported-profile',
] as const;
export type CardConversationBlockCode = typeof cardConversationBlockCodes[number];

export interface CardConversationTurn {
  id: string;
  text: string;
  createdAt: string;
  sessionId: string | null;
  agentId?: string | null;
  delivery: 'started' | 'submitted' | 'prepared' | 'included' | 'superseded' | 'uncertain';
  state: SessionState | null;
  reply: string | null;
  revisionId: string | null;
}

export interface CardConversation extends CardConversationKey {
  token: string;
  sessionId: string | null;
  route: CardConversationRoute;
  blockedCode: CardConversationBlockCode | null;
  blockedReason: string | null;
  checkout: 'project' | 'worktree';
  access: 'workspace' | 'full' | 'read-only' | 'terminal';
  pendingRevisionId: string | null;
  latestReply: string | null;
  turns: CardConversationTurn[];
  truncated: boolean;
}

export interface SendCardMessageInput extends CardConversationKey {
  token: string;
  route: CardConversationRoute;
  text: string;
  useWorktree: boolean;
}
