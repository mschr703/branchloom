export const WORKTREE_REPOSITORY_REQUIRED = 'Für einen isolierten Worktree muss der Projektordner in einem Git-Repository liegen.';

/** Only the main process chooses a directory and retains the reviewed operation. */
export type ProjectGitSetupCall = { projectId: string } & (
  | { action: 'read' | 'inspect' | 'choose' | 'preview' | 'restore' }
  | { action: 'apply'; token: string }
);

export type GitSetupPreview = { token: string } & (
  | { kind: 'create'; included: string[]; excluded: string[] }
  | { kind: 'connect' | 'restore'; path: string; root: string | null }
);

export interface ProjectGitLocation {
  path: string;
  root: string | null;
  status: 'plain' | 'connected' | 'unavailable' | 'noGit' | 'team';
  /** Only a passive worktree readiness check asks about HEAD. */
  missingCommit?: true;
  previous?: string;
  preview?: GitSetupPreview;
}

export type GitSetupProblem = 'busy' | 'inUse' | 'notRepo' | 'nested' | 'changed' | 'tooLarge' | 'access' | 'team'
  | 'fullAccess' | 'autoStart' | 'autoQueue' | 'autoIntegrate'
  | 'cardTests' | 'cardPreview' | 'queueTests' | 'queuePreview' | 'queueSteps';
export type ProjectGitSetupResult = ProjectGitLocation | { problem: GitSetupProblem };
