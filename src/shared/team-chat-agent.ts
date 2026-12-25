import type { RunEndKind } from './agent-post';
import type { Standstill } from './standstill';

/** What a member's own device does for its agents in a team chat. */
export interface TeamChatAgentScope { workspaceId: string; projectId: string; memberId: string }
export type TeamChatAgentRequest = TeamChatAgentScope & (
  /** The latest run of this device on every card that the chat is about. */
  | { action: 'list' }
  /** Lets the agent go on with an answer from the chat. Returns as soon as it works again. */
  | { action: 'continue'; cardId: string; messageId: string });
export interface OwnChatRun {
  cardId: string;
  kind: RunEndKind;
  /** What the agent said, and whether the chat shows it too. */
  text: string;
  shared: boolean;
  /** The agent asked something and can go on here. */
  waits: boolean;
}
/** An agent of this device that may not get on, with the command or the error that the chat does not get. */
export interface OwnStandstill extends Standstill { cardId: string }
export interface TeamChatAgentView { runs: OwnChatRun[]; stuck?: OwnStandstill[] }

export const chatAgentErrors = {
  input: 'Diese Anfrage aus dem Team-Chat ist ungültig.',
  answer: 'Diese Antwort steht nicht mehr im Chat. Schreib sie bitte noch einmal.',
  over: 'Auf dieser Karte wartet kein Agent mehr auf eine Antwort.',
  profile: 'Den Agenten von damals gibt es auf diesem Gerät nicht mehr. Starte einen anderen direkt auf der Karte.',
} as const;
