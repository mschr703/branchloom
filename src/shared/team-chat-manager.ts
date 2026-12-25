import type { DeviceManagerScope } from './device-manager';
import type { ProjectChatInput } from './project-chat';

/** The manager reads the team chat on the device of the owner and answers by itself. Off until the owner switches it on. */
export type TeamChatManagerRequest = DeviceManagerScope & (
  | { action: 'status' }
  | { action: 'on'; /** The agent that the owner sees beside the button. */ agentId: string; /** For replies to messages that show no language. */ language?: ProjectChatInput['language'];
    /** What the manager says first, so that everybody knows who reads along. */ greeting?: string }
  | { action: 'off' | 'retry' }
);
export type TeamChatManagerState = 'off' | 'reading' | 'answering' | 'waiting' | 'paused' | 'limit' | 'failed';
export interface TeamChatManagerView {
  state: TeamChatManagerState;
  /** Who answers. Missing until somebody was chosen. */
  agentId: string | null;
  /** Everything after this moment is answered by itself. Missing while it is off. */
  since?: string;
  /** Why nothing was answered. One of the known codes. */
  failure?: string;
}
