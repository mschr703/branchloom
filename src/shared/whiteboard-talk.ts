import type { WhiteboardChange } from './whiteboard-changes';

export const MAX_TALK_QUESTION = 2_000;
/** Turns that go along with a follow-up, and how much of each. */
export const MAX_TALK_TURNS = 6, MAX_TALK_TURN = 1_500;

export interface WhiteboardTalkTurn { role: 'user' | 'assistant'; text: string }

/** A question about the open whiteboard as a whole, together with what its inner whiteboards hold. */
export interface WhiteboardTalkInput {
  projectId: string;
  /** Null is the main board. */
  boardId: string | null;
  /** May stay empty when the agent is asked to plan. */
  question: string;
  /** Look for gaps and propose the next version of the plan. */
  plan?: true;
  /** The agent, model and level shown before sending. Another choice must not answer unseen. */
  recipientKey: string;
  history?: WhiteboardTalkTurn[];
  /** Edits the person is still comparing. A follow-up corrects them instead of starting over. */
  proposal?: WhiteboardChange[];
}

/** The member asks an agent on the own device, either the manager of the project or the own workflow agent. */
export type TeamWhiteboardTalkInput = Omit<WhiteboardTalkInput, 'recipientKey'> & { workspaceId: string; expectedMemberId: string; managerKey?: string; recipientKey?: string };

export interface WhiteboardTalkReply {
  answer: string;
  /** Boxes the answer relies on, on any level. */
  cited: Array<{ id: string; title: string }>;
  /** What it took from the project index. */
  sources: Array<{ id: string; title: string }>;
  /** Edits to compare on the canvas. Nothing is saved before the person accepts them. */
  proposal: WhiteboardChange[];
  /** The agent proposed an edit that is not possible here, so none of its edits are offered. */
  proposalRefused?: true;
  /** Boxes that stayed on this device, because their text looks like a password or a key, or because they hold a local file. */
  withheld: number;
  /** Boxes that found no room in one question. */
  left: number;
}
