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
/** Who needs a repository. Only the owner chooses it, and a project without a choice keeps working as before. */
export type RepoNeed = 'required' | 'optional' | 'private';
export type RepoPlan = {
  repositoryId: string; need: RepoNeed; revision: number;
  /** The most that Branchloom gives anybody here. It is no GitHub right by itself. */
  access: RepoAccess;
  /** Chosen people of a private repository, for the owner only. */
  people: string[];
};
export type RepoPerson = { id: string; displayName: string; write: boolean };
export type RepoPermission = 'none' | 'read' | 'write' | 'admin';
export type RepoState = 'connected' | 'invited' | 'missing' | 'setup';
/** What this device knows about one account and one repository. Without a check on GitHub there is no permission. */
export type RepoStanding = { state?: RepoState; permission?: RepoPermission; checkedAt?: string };
export type RepoChoice = { repositoryId: string; revision: number; access: RepoAccess; plan?: number };
export type RepoTarget = { inviteId: string } | { memberId: string };
export type RepoCommand =
  | { action: 'list' | 'identity' | 'login' }
  | { action: 'user'; login: string }
  | { action: 'inspect'; fullName: string }
  | { action: 'save'; repo: RepoInfo; rules: string; privatePaths: string[]; expectedRevision: number }
  | { action: 'disconnect'; repositoryId: string; expectedRevision: number }
  | { action: 'use' | 'unselect'; repositoryId: string; expectedRevision: number }
  | { action: 'invite'; target: { memberId: string }; user: GitIdentity; choices: RepoChoice[]; confirmed: true;
      /** Repositories that the owner confirmed one by one for this person. */ apart?: string[] }
  | { action: 'plan'; repositoryId: string; need: RepoNeed; access: RepoAccess; people: string[]; expectedRevision: number }
  | { action: 'check'; repositoryId: string }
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
  owner: boolean; repositories: ProjectRepository[]; grants: Array<RepoGrant & RepoStanding>;
  /** Missing as long as the team service knows no rules. */
  plans?: RepoPlan[]; people?: RepoPerson[];
  /** Required repositories this member has no access to yet. Their names stay with the owner. */
  waiting?: number;
  own?: Record<string, RepoStanding>;
  local: Record<string, { path: string; commit: string }>;
  identity?: GitIdentity; user?: GitIdentity; inspected?: RepoInfo; preview?: RepoCheck;
  problems?: Array<{ repositoryId: string; reason: 'failed' | 'manual' | 'unavailable' | 'unchecked' | 'long-path' | MemberGithubRefusal }>;
  activeId?: string;
  cancelled?: boolean; connectRequired?: boolean;
};

/** GitHub knows no read-only access to a private repository of a personal account. */
export const possibleAccess = (repo: Pick<RepoInfo, 'visibility' | 'ownerType'>): RepoAccess[] =>
  repo.visibility === 'public' || repo.ownerType === 'Organization' ? ['read', 'write'] : ['write'];
export const plannedFor = (plan: RepoPlan | undefined, memberId: string) =>
  plan?.need === 'required' || (plan?.need === 'private' && plan.people.includes(memberId));
/** What the rule suggests for a person. It never exceeds their role and never turns reading into writing. */
export function plannedAccess(repo: RepoInfo, plan: RepoPlan | undefined, person: Pick<RepoPerson, 'id' | 'write'>): RepoAccess | null {
  if (!plan || !plannedFor(plan, person.id)) return null;
  const access = plan.access === 'write' && person.write ? 'write' : 'read';
  return possibleAccess(repo).includes(access) ? access : null;
}
/** Nobody had chosen this person, so sharing something private takes a confirmation of its own. */
export const needsOwnConsent = (repo: RepoInfo, plan: RepoPlan | undefined, memberId: string) => !!plan &&
  !(plan.need === 'private' && plan.people.includes(memberId)) && (plan.need === 'private' || repo.visibility !== 'public');
