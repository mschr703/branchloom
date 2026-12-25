/**
 * What keeps adopted work on this device. `own-commits`: something that nobody adopted would go up as well. `moved`: the folder is on
 * another branch or has another address than the person agreed to. `check` and `check-failed`: the project has a check of its own before a push.
 */
export type GitUploadProblem = 'behind' | 'own-commits' | 'moved' | 'check' | 'check-failed' | 'sign-in' | 'program' | 'denied' | 'refused' | 'large' | 'missing' | 'offline' | 'failed';

/** Where the work of a project folder goes. The address has no name or password of anybody in it. */
export interface GitUploadTarget {
  /** Names exactly this address and branch. The person agrees to that and to nothing else. */
  place: string;
  address: string;
  branch: string;
}

/** Stays on this device. */
export interface GitUploadView {
  repositoryId: string;
  on: boolean;
  /** Null without a branch or without one clear address behind it. */
  target: GitUploadTarget | null;
  /** Whether everybody can read it there without signing in. Only on request, and null when nobody could tell. */
  open?: boolean | null;
  busy: boolean;
  problem: GitUploadProblem | null;
  /** Commits on this device that nobody adopted. Counted only when they hold something back. */
  own: number;
  /** Adopted work is still only on this device. */
  waiting: boolean;
  lastSuccessAt: string | null;
  nextAt: string | null;
}

/** A project of this device, or the folder that a member of a team project chose on it. */
export type GitUploadScope = { projectId: string; workspaceId?: undefined; memberId?: undefined } | { projectId: string; workspaceId: string; memberId: string };
