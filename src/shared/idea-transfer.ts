import type { CardPriority } from './types';

/** Why a card stays: somebody changed it, something already hangs on it, a staying card builds on it,
 * or its box on the team Whiteboard is gone and the card is all that is left of it. */
export type TransferStay = 'edited' | 'used' | 'needed' | 'source';

/** The last set of notes that was confirmed for the board, and what an undo would do with it right now. */
export interface IdeaTransfer {
  at: string;
  /** Names exactly this preview. A changed card makes it stale. */
  stamp: string;
  /** Who confirmed the transfer. Only a shared project names this person. */
  by?: string;
  back: { ideaId: string; cardId: string; title: string }[];
  stay: { cardId: string; title: string; reason: TransferStay }[];
}

export type IdeaTransferRequest = { projectId: string; action: 'read' } |
  { projectId: string; action: 'undo'; stamp: string; confirmed: true };

/** What a shared undo opened again, with the choices that had been confirmed for the card. */
export type ReturnedIdea = { id: string; cardId: string; reference: boolean; priority: CardPriority; area?: string };
