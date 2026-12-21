import { assertSafeModelContext } from './sensitive-content';
import type { GitIdentity, ProjectRepository, RepoGrant, RepoInfo, RepoTarget } from '../shared/project-repositories';

export type StoredGrant = RepoGrant & { userId: string; invitationId: string | null; key: string };
export type RepoData = { projectId: string; memberId: string; workspaceId: string; owner: boolean;
  repositories: ProjectRepository[]; grants: StoredGrant[] };
export type Change =
  | { action: 'save'; repo: RepoInfo; rules: string; privatePaths: string[]; expectedRevision: number; commit: string }
  | { action: 'disconnect'; repositoryId: string; expectedRevision: number }
  | { action: 'reserve'; repositoryId: string; target: RepoTarget; user: GitIdentity; access: 'read' | 'write';
      expectedRevision: number; key: string }
  | { action: 'forget'; repositoryId: string; key: string }
  | { action: 'finish'; repositoryId: string; key: string; status: RepoGrant['status']; invitationId: string | null };

export function ensure(value: unknown): asserts value {
  if (!value) throw new Error('Invalid repository request.');
}
export const uuid = (value: unknown): value is string => typeof value === 'string' &&
  /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(value);
export const numericId = (value: unknown): value is string => typeof value === 'string' && /^[1-9]\d{0,19}$/.test(value);
export function loginName(value: unknown): value is string {
  return typeof value === 'string' && /^[a-z\d](?:[a-z\d-]{0,37}[a-z\d])?$/i.test(value);
}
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
  return { workspaceId: row.workspaceId, memberId: row.memberId, projectId: row.projectId, owner: row.owner, repositories, grants };
}
