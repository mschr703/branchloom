import type { SessionState } from './types';

/** One message. Claude Code reads its own conversation, so there it may be a pasted error report. */
export const CARD_MESSAGE_LIMIT = 1_000, CARD_TALK_LIMIT = 4_000;

export interface CreateConversationCardInput {
  projectId: string;
  columnId: string;
  requestId: string;
  text: string;
}

export interface CardConversationKey {
  projectId: string;
  cardId: string;
  /** Empty keeps the current conversation, or suggests the same profile as a fresh card start. */
  agentId: string;
}

/** `wait`: Claude Code is working. The message goes to it as soon as the run is finished. */
export type CardConversationRoute = 'start' | 'continue' | 'interactive' | 'prepare' | 'wait' | 'blocked';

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
  /** `interrupted`: the app was closed before the run was finished. */
  state: SessionState | 'interrupted' | null;
  reply: string | null;
  /** Final message from the confirmed one-shot process exit. */
  replyAt?: string | null;
  revisionId: string | null;
}

export interface CardConversation extends CardConversationKey {
  token: string;
  /** Opaque binding for an unsent local draft. Never exposes profile or folder details. */
  destinationToken?: string;
  sessionId: string | null;
  route: CardConversationRoute;
  blockedCode: CardConversationBlockCode | null;
  blockedReason: string | null;
  checkout: 'project' | 'worktree';
  access: 'workspace' | 'full' | 'read-only' | 'terminal';
  pendingRevisionId: string | null;
  latestReply: string | null;
  /** What the agent answered last before the first message in `turns`. */
  opening: { text: string; sessionId: string; agentId: string; replyAt?: string | null } | null;
  latestReplyAt?: string | null;
  /** Claude Code goes on in its saved conversation. Otherwise an agent begins anew with the card and the earlier messages. */
  remembers: boolean;
  /** The app was closed before the last run of Claude Code was finished. The next message starts it again and says so. */
  interrupted: boolean;
  /** Written while Claude Code worked. Sent by itself only when that run finishes, never after a stop, a failure or a restart of the app. */
  waiting: { text: string; createdAt: string; sessionId?: string; matches?: boolean } | null;
  turns: CardConversationTurn[];
  truncated: boolean;
}

export interface SendCardMessageInput extends CardConversationKey {
  /** The game visible before starting, or null when starting without Studio. */
  expectedStudioKey?: string | null;
  token: string;
  route: CardConversationRoute;
  text: string;
  useWorktree: boolean;
}

/** A lookup without a session cannot confirm an explicit launch. Keep the draft in that case. */
export function confirmsCardMessage(input: SendCardMessageInput, result: CardConversation): boolean {
  return result.projectId === input.projectId && result.cardId === input.cardId && result.agentId === input.agentId
    && (input.route !== 'start' && input.route !== 'continue' || !!result.sessionId);
}

/** The text of the message that was waiting, for the field it came from. */
export interface TakenBackCardMessage {
  text: string | null;
  conversation: CardConversation;
}
