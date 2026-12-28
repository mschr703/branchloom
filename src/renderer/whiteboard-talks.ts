import { MAX_TALK_TURN, MAX_TALK_TURNS, type WhiteboardTalkReply, type WhiteboardTalkTurn } from '../shared/whiteboard-talk';
import { talkStore } from './talk-store';

export interface BoardExchange {
  /** Empty when the agent was only asked to plan. */
  question: string; plan?: true;
  /** The whiteboard that was open then. */
  boardId: string | null; where: string;
  /** Missing while the agent still answers. */
  reply?: WhiteboardTalkReply;
  /** What became of the proposal. Without it, it can still be looked at. */
  settled?: 'applied' | 'discarded';
}
export interface BoardTalk {
  exchanges: BoardExchange[]; message: string; busy: boolean; error: string;
  /** The next request belongs to this conversation, including after the chat is reopened. */
  planning: boolean;
  /** An answer came while the conversation was closed. */
  unseen: boolean;
  /** Who answered last. */
  recipientKey?: string;
}
export const KEPT_EXCHANGES = 20;
/** One conversation for each project and person. It goes along through all levels. */
export const boardTalks = talkStore<BoardTalk>({ exchanges: [], message: '', busy: false, error: '', unseen: false, planning: false });

/** The last turns as the agent gets them again. `plan` is the wording for a question without text. */
export function talkHistory(exchanges: readonly BoardExchange[], plan: string): WhiteboardTalkTurn[] {
  return exchanges.flatMap(({ question, reply }): WhiteboardTalkTurn[] => reply ? [{ role: 'user', text: (question || plan).slice(0, MAX_TALK_TURN) },
    { role: 'assistant', text: reply.answer.slice(0, MAX_TALK_TURN) }] : []).slice(-MAX_TALK_TURNS);
}

/** The proposal that can still be decided. A newer one takes the place of an older one. */
export function openProposal(exchanges: readonly BoardExchange[]): BoardExchange | undefined {
  const last = [...exchanges].reverse().find(({ reply }) => reply?.proposal.length);
  return last?.settled ? undefined : last;
}
