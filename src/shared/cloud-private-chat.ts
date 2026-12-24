import type { DeviceManagerScope } from './device-manager';
import type { EvaluatedCards, ProjectChatFinding, ProjectChatInput } from './project-chat';

export type PrivateChatRequest = DeviceManagerScope & {
  /** Answers of the team manager that this person may post for everyone. They never rest on descriptions. */ audience?: 'team' } & (
  | { action: 'open' }
  | { action: 'select'; ticket: string; agentId: string }
  | { action: 'ask'; ticket: string; agentId: string; question: string; cardId?: string; confirmed: true;
    /** What was said in this topic before the question, oldest first. Only for answers to the team chat. */ chat?: TeamChatLine[];
    /** Decides only if the message itself shows no language. */ language?: ProjectChatInput['language'] }
  | { action: 'close' | 'check' | 'stop'; ticket: string }
);

/** Everybody in the project reads these lines, so they may go to the team manager. */
export interface TeamChatLine { author: string; text: string }
export const MAX_TEAM_CHAT_LINES = 7;
export const MAX_TEAM_CHAT_LINE = 600;
/** A question from the team chat has room for this much. */
export const MAX_TEAM_QUESTION = 1200;

export interface PrivateChatCard { id: string; title: string; column: string }
/** What the answer rests on. */
export interface PrivateChatFinding extends ProjectChatFinding { cards: PrivateChatCard[]; evaluated?: EvaluatedCards;
  /** Card descriptions that the agent could read for this answer. */ opened?: number }

/** `right`: this person may not open descriptions in this project. `service`: the team service does not hand them over.
 * `team`: the answer is meant for everyone, and not everyone may open them. */
export type DescriptionAccess = 'included' | 'right' | 'service' | 'team';

export interface PrivateChatView extends DeviceManagerScope {
  ticket: string;
  profiles: Array<{ id: string; name: string; kind: import('./types').AgentPreset['kind']; model: string | null }>;
  agentId: string | null;
  /** Nobody has chosen yet. The private chat offers this profile until the first question. A team manager is only ever chosen by a person. */
  suggested?: string;
  /** The saved choice while it cannot answer. Nothing takes its place by itself. */
  missingAgentId?: string;
  cards: PrivateChatCard[];
  truncated: boolean;
  descriptions: DescriptionAccess;
  /** May open and approve an ordering proposal for this project. */
  mayOrder?: boolean;
  attempts: number;
  limit: number;
  answer?: string;
  finding?: PrivateChatFinding;
}
