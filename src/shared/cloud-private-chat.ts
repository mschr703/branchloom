import type { DeviceManagerScope } from './device-manager';

export type PrivateChatRequest = DeviceManagerScope & (
  | { action: 'open' }
  | { action: 'select'; ticket: string; agentId: string }
  | { action: 'ask'; ticket: string; agentId: string; question: string; cardId?: string; confirmed: true }
  | { action: 'close' | 'check' | 'stop'; ticket: string }
);

export interface PrivateChatView extends DeviceManagerScope {
  ticket: string;
  profiles: Array<{ id: string; name: string; model: string | null }>;
  agentId: string | null;
  cards: Array<{ id: string; title: string; column: string }>;
  truncated: boolean;
  attempts: number;
  limit: number;
  answer?: string;
}
