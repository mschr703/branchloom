/** Why a card stays: somebody changed it, something already hangs on it, or a staying card builds on it. */
export type TransferStay = 'edited' | 'used' | 'needed';

/** The last set of notes that was confirmed for the board, and what an undo would do with it right now. */
export interface IdeaTransfer {
  at: string;
  /** Names exactly this preview. A changed card makes it stale. */
  stamp: string;
  back: { ideaId: string; cardId: string; title: string }[];
  stay: { cardId: string; title: string; reason: TransferStay }[];
}

export type IdeaTransferRequest = { projectId: string; action: 'read' } |
  { projectId: string; action: 'undo'; stamp: string; confirmed: true };
