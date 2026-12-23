export const FETCH_MINUTES = [5, 15, 60] as const;

/** Personal choices for one repository on this device. They never leave it and are never read from shared data. */
export interface GitDefaults {
  /** Full branch name such as refs/heads/main. Null follows the branch of the project folder. */
  baseRef: string | null;
  autoFetch: boolean;
  fetchMinutes: typeof FETCH_MINUTES[number];
  /** Suggested for cards that never ran. Every start can still decide otherwise. */
  ownFolder: boolean;
  /** Removes folders of finished cards that hold nothing of their own any more. */
  autoCleanup: boolean;
  /** Reads the pull request of an open card again every few minutes. */
  prRefresh: boolean;
  /** Also says whether this person could pass over a missing review. Never changes the state itself. */
  prException: boolean;
}

export interface GitBranch { ref: string; name: string; remote: boolean; commit: string }

/** `program`: the sign-in needs a program that could open a window. */
export type GitFetchProblem = 'program' | 'no-remote' | 'sign-in' | 'offline' | 'missing' | 'failed';

/** What was observed last. A failed attempt never replaces the last successful one. */
export interface GitFetchState {
  remote: string | null;
  lastSuccessAt: string | null;
  lastAttemptAt: string | null;
  problem: GitFetchProblem | null;
  nextAt: string | null;
}

export interface GitDefaultsView {
  projectId: string;
  /** Changes when another repository takes the place of this one. */
  repositoryId: string;
  repositoryPath: string;
  defaults: GitDefaults;
  /** Null when no branch is checked out in the project folder. */
  checkedOut: string | null;
  branches: GitBranch[];
  baseMissing: boolean;
  fetch: GitFetchState;
}

export interface SaveGitDefaults { projectId: string; repositoryId: string; defaults: GitDefaults }
