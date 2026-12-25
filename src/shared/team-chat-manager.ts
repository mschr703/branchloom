import type { DeviceManagerScope } from './device-manager';
import type { ProjectChatInput } from './project-chat';
import type { TeamWatchView } from './team-chat-watch';

/** The manager reads the team chat on the device of the owner and answers by itself. Off until the owner switches it on. */
export type TeamChatManagerRequest = DeviceManagerScope & (
  | { action: 'status'; /** The person has the chat in front of them. */ seen?: true }
  | { action: 'on'; /** The agent that the owner sees beside the button. */ agentId: string; /** For replies to messages that show no language. */ language?: ProjectChatInput['language'];
    /** What the manager says first, so that everybody knows who reads along. */ greeting?: string;
    /** Looks at the board by itself from the beginning, this often. */ everyHours?: number }
  | { action: 'watch'; /** How often the manager looks at the board by itself. Null ends it. */ everyHours: number | null }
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
  /** Missing while the manager does not look at the board by itself. */
  watch?: TeamWatchView;
}
/** What the draft of a goal in the chat leaves out. Only the device of the manager has it, until the cards exist. */
export interface TeamChatGoal { /** As in the message, see goal-post.ts. */ id: string; draft: number; /** In the order of the message. */ parts: { description: string; points: string[] }[] }
