/** Why a card folder stays. Without a reason everything in it also exists elsewhere. */
export type KeepReason = 'busy' | 'uncertain' | 'changes' | 'ignored' | 'unmerged' | 'git' | 'unreadable' | 'unfinished';
export interface CardFolder {
  cardId: string;
  title: string;
  path: string;
  branch: string;
  /** Marked as completed, archived or in a last column such as "Done". */
  finished: boolean;
  lastUsedAt: string;
  keep: KeepReason | null;
  /** Names exactly the checked state. Missing for a folder that stays. */
  token: string | null;
  /** Every commit is also on a server, as far as the last fetch or push shows. Missing for a folder that stays. */
  uploaded: boolean | null;
}
export interface RemovedCardFolder { cardId: string; title: string; branch: string; at: string; automatic: boolean }
export interface CardFoldersView { projectId: string; folders: CardFolder[]; removed: RemovedCardFolder[] }
export interface RemoveCardFolder { projectId: string; cardId: string; token: string; confirmed: true }
export type RemovalOutcome = 'removed' | 'changed';
