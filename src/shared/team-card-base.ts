import type { GitBranch } from './git-defaults';

/** A branch that later runs of one team card start from. The commit makes every device start from the same files. */
export interface TeamBaseSetting { branch: string; commit: string }

export interface TeamCardBase extends TeamBaseSetting {
  /** The person who chose it. The server names them, never the app that asks. */
  by: string;
  at: string;
}

/** Null goes back to the base of the project. */
export type TeamCardBaseChange = {
  workspaceId: string; projectId: string; expectedMemberId: string; cardId: string;
  expectedRevision: number; mutationId: string; base: TeamBaseSetting | null;
};
export type TeamCardBaseReceipt = { cardId: string; revision: number; base: TeamBaseSetting | null; repeated: boolean };

export const TEAM_BASE_BYTES = 2048;
export const TEAM_BASE_UNCHANGED = 'Team card already starts from this commit.';
export const TEAM_BASE_BUSY = 'Team card has an active agent run. Finish it before choosing its base.';
export const TEAM_BASE_GROUPED = 'Cards in one agreement start from the same base. This card cannot have its own.';
export const TEAM_BASE_UNKNOWN = 'The repository of the host device does not contain this commit.';
export const TEAM_BASE_WORKED = 'This team card already has a work folder on the host device. Its base stays.';
export const TEAM_BASE_REPOSITORIES = 'This project uses connected repositories. Their confirmed commit is the base.';
export const TEAM_BASE_REUSED = 'Mutation ID was already used for another card base.';
export const TEAM_BASE_UNSUPPORTED = 'This team server cannot fix a base for a card yet.';
/** The project folder stands on its own branch. A run there would quietly ignore the base of the card. */
export const TEAM_BASE_OWN_FOLDER = 'Diese Teamkarte hat eine eigene Basis und arbeitet deshalb im eigenen Ordner.';
export const TEAM_BASE_ANSWERS: readonly unknown[] = [TEAM_BASE_UNCHANGED, TEAM_BASE_BUSY, TEAM_BASE_GROUPED, TEAM_BASE_UNKNOWN, TEAM_BASE_WORKED,
  TEAM_BASE_REPOSITORIES, TEAM_BASE_REUSED, 'A team member has reserved this card for a run on their device.',
  'Card changed. Reload before applying this team action.', 'Team card is unavailable.'];

/** The short name without a remote. It only informs, no device passes it to Git. */
export const validTeamBranch = (value: unknown): value is string => typeof value === 'string' && value.length > 0 && value.length <= 200
  && /^[^\s~^:?*[\\\u0000-\u001f\u007f/-][^\s~^:?*[\\\u0000-\u001f\u007f]*$/.test(value) && !/\.\.|@\{|\/\/|[/.]$|\.lock(?:\/|$)|\/\.|^\./.test(value);
export const validBaseCommit = (value: unknown): value is string => typeof value === 'string'
  && /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(value) && !/^0+$/.test(value);

export function checkedTeamBase(value: unknown): TeamBaseSetting {
  const item = value as TeamBaseSetting | null;
  if (!item || typeof item !== 'object' || Array.isArray(item) || Object.keys(item).length !== 2
    || !validTeamBranch(item.branch) || !validBaseCommit(item.commit)) throw new Error('Invalid team card base.');
  return { branch: item.branch, commit: item.commit };
}

export const sameTeamBase = (a: TeamBaseSetting | null, b: TeamBaseSetting | null): boolean =>
  (a?.branch ?? null) === (b?.branch ?? null) && (a?.commit ?? null) === (b?.commit ?? null);

/** What the checkout of one person offers. `known`: whether it contains the base that was asked for. */
export interface TeamBaseBranches {
  checkout: boolean; branches: GitBranch[]; known: boolean | null;
  /** The branch of the base that was asked for, now on a commit the card does not have yet. */
  moved: GitBranch | null;
}

/** `origin/release` and `release` are the same branch for the team. How a device calls its remote stays there. */
export const teamBranchName = (ref: string): string => ref.replace(/^refs\/(?:heads\/|remotes\/[^/]+\/)/, '');
