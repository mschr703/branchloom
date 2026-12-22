import type { TeamAgentScope } from './team-agent-setup';
import type { MemberGithubRefusal } from './account-github';

export type GitIdentity = { id: string; login: string };
export type RepoAccess = 'read' | 'write';
export type RepoScope = TeamAgentScope & { expectedMemberId: string };
export type RepoInfo = {
  id: string; fullName: string; visibility: 'public' | 'private' | 'internal';
  defaultBranch: string; ownerType: 'Organization' | 'User';
};
export type ProjectRepository = RepoInfo & {
  rules: string; privatePaths: string[]; revision: number; commit?: string;
};
export type RepoGrant = {
  repositoryId: string; login: string; access: RepoAccess;
  inviteId?: string; memberId?: string; accepted?: boolean;
  status: 'invited' | 'existing' | 'untracked' | 'pending' | 'manual' | 'removed' | 'failed';
};
export type RepoChoice = { repositoryId: string; revision: number; access: RepoAccess };
export type RepoTarget = { inviteId: string } | { memberId: string };
export type RepoCommand =
  | { action: 'list' | 'identity' | 'login' }
  | { action: 'user'; login: string }
  | { action: 'inspect'; fullName: string }
  | { action: 'save'; repo: RepoInfo; rules: string; privatePaths: string[]; expectedRevision: number }
  | { action: 'disconnect'; repositoryId: string; expectedRevision: number }
  | { action: 'use' | 'unselect'; repositoryId: string; expectedRevision: number }
  | { action: 'invite'; target: { memberId: string }; user: GitIdentity; choices: RepoChoice[]; confirmed: true }
  | { action: 'revoke'; target: RepoTarget; repositoryIds: string[] }
  | { action: 'forget'; target: RepoTarget; repositoryIds: string[] }
  | { action: 'accept' | 'setup'; repositoryIds: string[] }
  | { action: 'preview' | 'locate'; repositoryId: string };
export type RepoRequest = RepoScope & RepoCommand;
export type RepoCheck = {
  allowed: boolean; reason: 'ready' | 'unchanged' | 'unsafe' | 'private' | 'sensitive' | 'unverified';
  commit: string | null; base: string | null; commits: number; files: string[];
};
export type RepoView = {
  owner: boolean; repositories: ProjectRepository[]; grants: RepoGrant[];
  local: Record<string, { path: string; commit: string }>;
  identity?: GitIdentity; user?: GitIdentity; inspected?: RepoInfo; preview?: RepoCheck;
  problems?: Array<{ repositoryId: string; reason: 'failed' | 'manual' | 'unavailable' | 'long-path' | MemberGithubRefusal }>;
  activeId?: string;
  cancelled?: boolean; connectRequired?: boolean;
};
