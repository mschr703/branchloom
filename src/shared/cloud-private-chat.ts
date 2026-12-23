import type { DeviceManagerScope } from './device-manager';
import type { EvaluatedCards, ProjectChatFinding, ProjectChatInput } from './project-chat';

export type PrivateChatRequest = DeviceManagerScope & (
  | { action: 'open' }
  | { action: 'select'; ticket: string; agentId: string }
  | { action: 'ask'; ticket: string; agentId: string; question: string; cardId?: string; confirmed: true;
    /** Decides only if the message itself shows no language. */ language?: ProjectChatInput['language'] }
  | { action: 'close' | 'check' | 'stop'; ticket: string }
);

export interface PrivateChatCard { id: string; title: string; column: string }
/** What the answer rests on. */
export interface PrivateChatFinding extends ProjectChatFinding { cards: PrivateChatCard[]; evaluated?: EvaluatedCards }

export interface PrivateChatView extends DeviceManagerScope {
  ticket: string;
  profiles: Array<{ id: string; name: string; model: string | null }>;
  agentId: string | null;
  /** The saved choice while it cannot answer. Nothing takes its place by itself. */
  missingAgentId?: string;
  cards: PrivateChatCard[];
  truncated: boolean;
  /** May open and approve an ordering proposal for this project. */
  mayOrder?: boolean;
  attempts: number;
  limit: number;
  answer?: string;
  finding?: PrivateChatFinding;
}
