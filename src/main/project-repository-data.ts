import { assertSafeModelContext } from './sensitive-content';
import type { GitIdentity, ProjectRepository, RepoAccess, RepoGrant, RepoInfo, RepoNeed, RepoPerson, RepoPlan, RepoTarget } from '../shared/project-repositories';
import { validGithubId, validGithubLogin } from '../shared/account-github';

export type StoredGrant = RepoGrant & { userId: string; invitationId: string | null; key: string };
/** A member sees a repository only with one of these. */
export const openGrant = (grant: StoredGrant) => ['invited', 'existing', 'untracked'].includes(grant.status);
export type RepoData = { projectId: string; memberId: string; workspaceId: string; owner: boolean;
  repositories: ProjectRepository[]; grants: StoredGrant[];
  /** Only a service that keeps rules sends these. */
  plans?: RepoPlan[]; people?: RepoPerson[]; waiting?: number };
export type PlanChange = { action: 'plan'; repositoryId: string; need: RepoNeed; access: RepoAccess; people: string[]; expectedRevision: number };
export type Change =
  | PlanChange
  | { action: 'save'; repo: RepoInfo; rules: string; privatePaths: string[]; expectedRevision: number; commit: string }
  | { action: 'disconnect'; repositoryId: string; expectedRevision: number }
  | { action: 'reserve'; repositoryId: string; target: RepoTarget; user: GitIdentity; access: 'read' | 'write';
      expectedRevision: number; key: string; expectedPlan?: number; apart?: boolean }
  | { action: 'forget'; repositoryId: string; key: string }
  | { action: 'finish'; repositoryId: string; key: string; status: RepoGrant['status']; invitationId: string | null };

export function ensure(value: unknown): asserts value {
  if (!value) throw new Error('Invalid repository request.');
}
export const uuid = (value: unknown): value is string => typeof value === 'string' &&
  /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(value);
// The same accounts that people confirm in their profile, including the names that companies manage.
export const numericId = validGithubId;
export const loginName = validGithubLogin;
export function checkIdentity(value: GitIdentity) {
  ensure(value && loginName(value.login) && numericId(value.id));
  return { login: value.login, id: value.id };
}
export function targetId(target: RepoTarget): string {
  ensure(target && typeof target === 'object' && Object.keys(target).length === 1);
  const id = 'memberId' in target ? target.memberId : target.inviteId;
  ensure(uuid(id));
  return id;
}
export function validSlug(name: unknown): name is string {
  if (typeof name !== 'string') return false;
  const [owner, repo, extra] = name.split('/');
  return loginName(owner) && !!repo && extra === undefined && /^[a-z0-9_.-]{1,100}$/i.test(repo)
    && !/^\.+$|\.git$/i.test(repo);
}

export function checkedRepo(repo: RepoInfo): RepoInfo {
  ensure(repo && numericId(repo.id) && validSlug(repo.fullName) &&
    ['public', 'private', 'internal'].includes(repo.visibility) && ['User', 'Organization'].includes(repo.ownerType));
  const branch = repo.defaultBranch;
  ensure(typeof branch === 'string' && /^[\w][\w./-]{0,199}$/.test(branch) && !/\.\.|\/\.|\/\/|[./]$|\.lock$/i.test(branch));
  return { id: repo.id, fullName: repo.fullName, visibility: repo.visibility, defaultBranch: branch, ownerType: repo.ownerType };
}

export function checkedPolicy(row: ProjectRepository): ProjectRepository {
  const info = checkedRepo(row);
  ensure(Number.isSafeInteger(row.revision) && row.revision > 0 && typeof row.rules === 'string' && row.rules.length <= 2000 &&
    !/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f\u202a-\u202e\u2066-\u2069]/.test(row.rules));
  ensure(Array.isArray(row.privatePaths) && row.privatePaths.length <= 20);
  const privatePaths = row.privatePaths.map((path: unknown) => {
    ensure(typeof path === 'string' && path.length > 0 && path.length <= 160 && path === path.trim() &&
      !/(?:^|\/)\.{1,2}(?:$|\/)|^\/|\/\/|[\\:\x00-\x1f\x7f]/.test(path));
    ensure(!/[!\[\]{}]/.test(path));
    return path;
  });
  const text = [row.rules, ...privatePaths].join('\n');
  assertSafeModelContext([{ field: 'Repository rules', text }]);
  ensure(!/github_pat_|https?:\/\/[^\s/]+@|\bBearer\s+\S{12,}/i.test(text));
  ensure(typeof row.commit === 'string' && /^[a-f0-9]{40}$/.test(row.commit) && !/^0+$/.test(row.commit));
  return { ...info, revision: row.revision, rules: row.rules.trim(), privatePaths, commit: row.commit };
}

export function checkedPlan(row: RepoPlan): RepoPlan {
  ensure(row && numericId(row.repositoryId) && ['required', 'optional', 'private'].includes(row.need) &&
    (row.access === 'read' || row.access === 'write') && Number.isSafeInteger(row.revision) && row.revision > 0);
  const { repositoryId, need, access, people, revision } = row;
  ensure(Array.isArray(people) && people.length <= 500 && people.every(uuid) && new Set(people).size === people.length &&
    (need === 'private' || !people.length));
  return { repositoryId, need, access, people: [...people], revision };
}

function checkedPeople(rows: unknown): RepoPerson[] {
  ensure(Array.isArray(rows) && rows.length <= 500);
  return rows.map(row => {
    ensure(row && uuid(row.id) && typeof row.displayName === 'string' && row.displayName.length <= 200 && typeof row.write === 'boolean');
    return { id: row.id, displayName: row.displayName, write: row.write };
  });
}

export function checkedData(value: unknown, scope: { workspaceId: string; projectId: string; expectedMemberId: string }): RepoData {
  const row = value as RepoData;
  ensure(row && row.workspaceId === scope.workspaceId && row.projectId === scope.projectId &&
    row.memberId === scope.expectedMemberId && typeof row.owner === 'boolean' &&
    Array.isArray(row.repositories) && row.repositories.length <= 16 && Array.isArray(row.grants));
  const repositories = row.repositories.map(checkedPolicy);
  const ids = new Set(repositories.map(repo => repo.id));
  ensure(ids.size === repositories.length);
  const grants = row.grants.map(g => {
    ensure(g && ids.has(g.repositoryId) && uuid(g.key) && numericId(g.userId) && loginName(g.login) &&
      (g.inviteId === undefined || uuid(g.inviteId)) && (g.memberId === undefined || uuid(g.memberId)) &&
      (g.inviteId || g.memberId) && (g.invitationId === null || numericId(g.invitationId)) &&
      (g.access === 'write' || g.access === 'read') &&
      ['pending', 'existing', 'invited', 'untracked', 'manual', 'removed', 'failed'].includes(g.status));
    if (!row.owner) ensure(g.memberId === row.memberId && ['invited', 'untracked', 'existing'].includes(g.status));
    const { repositoryId, key, userId, login, inviteId, memberId, access, status, invitationId } = g;
    return { repositoryId, key, userId, login, inviteId, memberId, access, status, invitationId };
  });
  ensure(row.owner || repositories.every(repo => grants.some(g => g.repositoryId === repo.id)));
  const data: RepoData = { workspaceId: row.workspaceId, memberId: row.memberId, projectId: row.projectId, owner: row.owner, repositories, grants };
  if (row.plans === undefined) return data;
  ensure(Array.isArray(row.plans));
  const plans = row.plans.map(checkedPlan);
  ensure(plans.every(plan => ids.has(plan.repositoryId)) && new Set(plans.map(plan => plan.repositoryId)).size === plans.length);
  if (row.owner) return { ...data, plans, people: checkedPeople(row.people) };
  ensure(Number.isSafeInteger(row.waiting) && row.waiting! >= 0 && row.waiting! <= 16 && plans.every(plan => !plan.people.length));
  return { ...data, plans, waiting: row.waiting };
}
