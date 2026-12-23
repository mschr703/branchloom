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
  /** With the reason `ignored` and a token: what the person has to agree to lose. A name with a slash at its end is a whole folder. */
  ignored: string[];
}
export interface RemovedCardFolder { cardId: string; title: string; branch: string; at: string; automatic: boolean }
/** With a stop script, it runs before a folder is removed. */
export interface CardFoldersView { projectId: string; stopScript: boolean; folders: CardFolder[]; removed: RemovedCardFolder[] }
export interface RemoveCardFolder { projectId: string; cardId: string; token: string; confirmed: true; ignored?: boolean; /** Leaves out the person's own stop script, for example because it fails. */ withoutScript?: boolean }
/** More names than this are no longer a list that a person reads. */
export const MAX_NAMED = 50;
export type RemovalOutcome = 'removed' | 'changed';
