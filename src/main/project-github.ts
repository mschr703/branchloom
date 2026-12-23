import type { GitIdentity, RepoAccess, RepoInfo, RepoPermission } from '../shared/project-repositories';
import { checkedRepo, loginName, validSlug } from './project-repository-data';
import { githubCliTransport, launchGitHubLogin, type GitHubTransport } from './project-github-transport';

export { githubAppTransport, type GitHubTransport } from './project-github-transport';
export type GitHubUser = GitIdentity;
export type GitHubRepository = RepoInfo & { canAdmin: boolean; canRead: boolean; canWrite: boolean };
export type GitHubGrant = {
  repositoryId: string; fullName: string; userId: string; login: string; access: RepoAccess;
  status: 'existing' | 'invited' | 'untracked'; invitationId: string | null;
};

const invalid = 'Ungültige GitHub-Daten.';
const changed = 'GitHub-Konto oder Repository stimmt nicht mehr überein. Bitte erneut prüfen.';
const review = 'Die Berechtigung bei GitHub hat sich geändert. Bitte dort prüfen.';
const pending = new Set<string>();

function isId(id: unknown): id is string {
  return typeof id === 'string' && /^[1-9]\d{0,15}$/.test(id) && Number.isSafeInteger(Number(id));
}
function idOf(id: unknown) {
  if (!Number.isSafeInteger(id) || !isId(String(id))) throw new Error(invalid);
  return String(id);
}
function loginOf(login: unknown) {
  if (!loginName(login)) throw new Error(invalid);
  return login;
}
function nameOf(name: unknown) {
  if (!validSlug(name)) throw new Error(invalid);
  return name;
}
function equals(a: string, b: string) { return a.toLowerCase() === b.toLowerCase(); }

function fields(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(invalid);
  return value as Record<string, unknown>;
}
function identity(body: unknown): GitHubUser {
  const account = fields(body);
  if (account.type !== 'User') throw new Error(invalid);
  return { id: idOf(account.id), login: loginOf(account.login) };
}
function matchingUser(body: unknown, user: GitHubUser) {
  const actual = identity(body);
  return actual.id === user.id && equals(actual.login, user.login);
}
function supports(repo: GitHubRepository, access: RepoAccess) {
  return access === 'read' ? repo.canRead : repo.canWrite;
}
function grantIsValid(g: GitHubGrant) {
  if (!isId(g.repositoryId) || !isId(g.userId) || !['read', 'write'].includes(g.access) ||
      !['existing', 'invited', 'untracked'].includes(g.status) ||
      (g.invitationId !== null && !isId(g.invitationId)) ||
      (g.status === 'invited' && !g.invitationId) || (g.status === 'existing' && g.invitationId)) {
    throw new Error(invalid);
  }
  loginOf(g.login);
  nameOf(g.fullName);
}

function sameInvitation(value: Record<string, unknown>, g: GitHubGrant) {
  const repo = fields(value.repository);
  return value.expired !== true && value.permissions === g.access &&
    idOf(repo.id) === g.repositoryId && equals(nameOf(repo.full_name), g.fullName) &&
    matchingUser(value.invitee, { id: g.userId, login: g.login });
}

function ensure(status: number, expected: number) {
  if (status === expected) return;
  if (status === 401) throw new Error('Bitte zuerst bei GitHub anmelden.');
  if (status === 403 || status === 404) throw new Error('Kein Zugriff bei GitHub oder Eintrag nicht gefunden.');
  if (status === 429) throw new Error('Zu viele GitHub-Anfragen. Bitte später erneut versuchen.');
  throw new Error('GitHub hat die Aktion nicht bestätigt. Bitte vor einem neuen Versuch den Stand prüfen.');
}

// A PUT also changes an existing collaborator's role. Never allow two local grants
// to interleave their preflight reads, even from different windows or services.
async function exclusive<T>(repoId: string, userId: string, operation: () => Promise<T>) {
  const key = repoId + ':' + userId;
  if (pending.has(key)) throw new Error('Die GitHub-Berechtigung wird bereits bearbeitet.');
  pending.add(key);
  try { return await operation(); }
  finally { pending.delete(key); }
}

export class ProjectGitHub {
  constructor(private readonly request: GitHubTransport = githubCliTransport,
    private readonly checkoutIdentityRequest: GitHubTransport = githubCliTransport) {}

  async login(): Promise<void> {
    if (this.request !== githubCliTransport) throw new Error('Bitte über die GitHub App anmelden.');
    return launchGitHubLogin();
  }

  private async get(path: string) {
    const { status, body } = await this.request('GET', path);
    ensure(status, 200);
    return body;
  }

  async currentUser(): Promise<GitHubUser> {
    return identity(await this.get('user'));
  }

  // The trusted checkout helper authenticates through gh. An App session alone
  // must never silently select a different local GitHub account for cloning.
  async verifyCheckoutIdentity(user: GitHubUser): Promise<void> {
    const active = await new ProjectGitHub(this.checkoutIdentityRequest).currentUser();
    if (active.id !== user.id || !equals(active.login, user.login)) throw new Error(changed);
  }

  async user(login: string): Promise<GitHubUser> {
    const account = identity(await this.get('users/' + loginOf(login)));
    if (!equals(account.login, login)) throw new Error(changed);
    return account;
  }

  async repository(fullName: string): Promise<GitHubRepository> {
    return this.repositoryOf(await this.get('repos/' + nameOf(fullName)), fullName);
  }

  private repositoryOf(body: unknown, fullName: string): GitHubRepository {
    const row = fields(body);
    const ownerType = fields(row.owner).type;
    const visibility = row.visibility;
    const defaultBranch = row.default_branch;
    if (!equals(nameOf(row.full_name), fullName)) throw new Error(changed);
    if ((visibility !== 'private' && visibility !== 'public' && visibility !== 'internal') ||
        (visibility === 'public' ? row.private !== false : row.private !== true) ||
        (ownerType !== 'User' && ownerType !== 'Organization') ||
        typeof defaultBranch !== 'string') {
      throw new Error(invalid);
    }
    const permissions = fields(row.permissions);
    const enabled = row.archived !== true && row.disabled !== true;
    return {
      ...checkedRepo({ id: idOf(row.id), fullName: nameOf(row.full_name), visibility, defaultBranch, ownerType }),
      canRead: row.disabled !== true && permissions.pull === true,
      canWrite: enabled && permissions.push === true, canAdmin: enabled && permissions.admin === true,
    };
  }

  private async verified(repo: RepoInfo) {
    const actual = await this.repository(repo.fullName);
    if (actual.id !== repo.id || actual.ownerType !== repo.ownerType || actual.visibility !== repo.visibility ||
      actual.defaultBranch !== repo.defaultBranch) throw new Error(changed);
    return actual;
  }

  async branchHead(repo: RepoInfo): Promise<string> {
    const current = await this.verified(repo);
    if (!current.canRead) throw new Error(review);
    const branch = fields(await this.get('repos/' + current.fullName + '/branches/' + encodeURIComponent(current.defaultBranch)));
    const sha = fields(branch.commit).sha;
    if (branch.name !== current.defaultBranch || typeof sha !== 'string' || !/^[a-f0-9]{40}$/.test(sha)) throw new Error(invalid);
    return sha;
  }

  private async find(path: string, test: (item: Record<string, unknown>) => boolean) {
    const separator = path.includes('?') ? '&' : '?';
    for (let page = 1; page <= 10; page++) {
      const results = await this.get(path + separator + 'per_page=100&page=' + page);
      if (!Array.isArray(results)) throw new Error(invalid);
      for (const result of results) if (test(fields(result))) return fields(result);
      if (results.length < 100) return undefined;
    }
    throw new Error('Zu viele Einträge für eine sichere Prüfung. Bitte direkt auf GitHub prüfen.');
  }

  private async pendingFor(base: string, target: GitHubUser) {
    return this.find(base + '/invitations', row => {
      if (row.invitee == null) return false;
      const user = fields(row.invitee);
      return idOf(user.id) === target.id || equals(loginOf(user.login), target.login);
    });
  }

  /**
   * Reads what GitHub grants right now and changes nothing. Only a clear answer counts, so an outage, a limit or
   * a renamed repository is an error and never looks like missing access.
   */
  async access(repo: RepoInfo, user: GitHubUser, own: boolean): Promise<{ permission: RepoPermission; invited: boolean }> {
    if (own) {
      const { status, body } = await this.request('GET', 'repos/' + nameOf(repo.fullName));
      // GitHub answers 404 for a private repository that this account must not know about.
      if (status !== 404) ensure(status, 200);
      const actual = status === 404 ? undefined : this.repositoryOf(body, repo.fullName);
      if (actual && actual.id !== repo.id) throw new Error(changed);
      const permission = actual?.canAdmin ? 'admin' : actual?.canWrite ? 'write' : actual?.canRead ? 'read' : 'none';
      if (permission === 'admin' || permission === 'write') return { permission, invited: false };
      const open = await this.find('user/repository_invitations', row => row.expired !== true && idOf(fields(row.repository).id) === repo.id);
      return { permission, invited: !!open };
    }
    const current = await this.verified(repo);
    const base = 'repos/' + current.fullName;
    const { status, body } = await this.request('GET', base + '/collaborators/' + loginOf(user.login) + '/permission');
    if (status !== 404) ensure(status, 200);
    const role = status === 404 ? { permission: 'none' } : fields(body);
    if (status !== 404 && !matchingUser(role.user, user)) throw new Error(changed);
    const permission = (['admin', 'write', 'read', 'none'] as const).find(value => value === role.permission);
    if (!permission) throw new Error(invalid);
    if (permission === 'admin' || permission === 'write') return { permission, invited: false };
    // Only an admin sees invitations. Without that view "no invitation" would be a guess.
    if (!current.canAdmin) throw new Error(review);
    const open = await this.pendingFor(base, user);
    return { permission, invited: !!open && open.expired !== true };
  }

  async invite(repo: RepoInfo, target: GitHubUser, access: RepoAccess): Promise<GitHubGrant> {
    if (!isId(repo.id) || !isId(target.id) || (access !== 'read' && access !== 'write')) throw new Error(invalid);
    return exclusive(repo.id, target.id, async (): Promise<GitHubGrant> => {
      const [current, user] = await Promise.all([this.verified(repo), this.user(target.login)]);
      if (user.id !== target.id) throw new Error(changed);
      const grant: GitHubGrant = { repositoryId: current.id, fullName: current.fullName,
        userId: user.id, login: user.login, access, status: 'existing', invitationId: null };
      if (current.visibility === 'public' && access === 'read') return grant;
      if (!current.canAdmin) throw new Error('Zum Einladen werden Adminrechte für das Repository benötigt.');

      const base = 'repos/' + current.fullName;
      const path = base + '/collaborators/' + user.login;
      const prior = await this.pendingFor(base, user);
      if (prior) {
        if (!sameInvitation(prior, grant)) throw new Error(review);
        return { ...grant, status: 'untracked', invitationId: idOf(prior.id) };
      }
      const result = await this.request('GET', path);
      if (result.status === 204) {
        const role = fields(await this.get(path + '/permission'));
        if (!matchingUser(role.user, user)) throw new Error(changed);
        if (role.permission === 'admin' || role.permission === 'write' ||
          (role.permission === 'read' && access === 'read')) return grant;
        throw new Error(review);
      }
      ensure(result.status, 404);
      if (current.ownerType === 'User' && access === 'read') {
        throw new Error('Private persönliche Repositories erlauben keine Einladung mit reinem Lesezugriff.');
      }
      const body = current.ownerType === 'User' ? {} : { permission: access === 'read' ? 'pull' as const : 'push' as const };
      const added = await this.request('PUT', path, body);
      // GitHub may have applied access directly or raced another admin. Without a new
      // invitation id, ownership cannot be attributed and automatic removal is prohibited.
      if (added.status === 204) return { ...grant, status: 'untracked' };
      ensure(added.status, 201);
      const invitation = fields(added.body);
      if (!sameInvitation(invitation, grant)) throw new Error(review);
      return { ...grant, status: 'invited', invitationId: idOf(invitation.id) };
    });
  }

  /** Accept only an explicitly chosen invitation for the signed-in member, never all pending invitations. */
  async accept(grant: GitHubGrant): Promise<GitHubRepository> {
    grantIsValid(grant);
    return exclusive(grant.repositoryId, grant.userId, async () => {
      const actor = await this.currentUser();
      if (actor.id !== grant.userId || !equals(actor.login, grant.login)) throw new Error(changed);
      if (grant.invitationId) {
        const path = 'user/repository_invitations';
        const pending = await this.find(path, row => idOf(row.id) === grant.invitationId);
        if (pending) {
          if (!sameInvitation(pending, grant)) throw new Error(changed);
          ensure((await this.request('PATCH', path + '/' + grant.invitationId)).status, 204);
        }
      }
      // A retry after success, prior grant or manual acceptance must prove effective access.
      const current = await this.repository(grant.fullName);
      if (current.id !== grant.repositoryId || !supports(current, grant.access)) throw new Error(review);
      return current;
    });
  }

  /** Caller supplies an owner-confirmed grant loaded from trusted local storage. Never a renderer payload.
   * Removing a collaborator may affect private forks. A team removal alone is not consent. */
  async revoke(grant: GitHubGrant): Promise<'cancelled' | 'removed' | 'unchanged' | 'manual'> {
    grantIsValid(grant);
    if (grant.status !== 'invited') return 'unchanged';
    return exclusive(grant.repositoryId, grant.userId, async () => {
      const [repo, user] = await Promise.all([this.repository(grant.fullName), this.user(grant.login)]);
      if (!repo.canAdmin || repo.id !== grant.repositoryId || user.id !== grant.userId) throw new Error(changed);
      const base = 'repos/' + repo.fullName;
      const prior = await this.pendingFor(base, user);
      if (prior) {
        if (idOf(prior.id) !== grant.invitationId || !sameInvitation(prior, grant)) return 'manual';
        ensure((await this.request('DELETE', base + '/invitations/' + grant.invitationId)).status, 204);
        return 'cancelled';
      }
      const path = base + '/collaborators/' + user.login;
      const membership = await this.request('GET', path);
      if (membership.status === 404) return 'unchanged';
      ensure(membership.status, 204);
      // A permission lookup aggregates team membership, custom roles and inherited access.
      // Require a direct collaborator of exactly the originally confirmed standard role too.
      const direct = await this.find(base + '/collaborators?affiliation=direct', row => idOf(row.id) === user.id);
      if (!direct || !matchingUser(direct, user) || direct.role_name !== grant.access) return 'manual';
      const role = fields(await this.get(path + '/permission'));
      if (!matchingUser(role.user, user) || role.permission !== grant.access || role.role_name !== grant.access) return 'manual';
      ensure((await this.request('DELETE', path)).status, 204);
      return 'removed';
    });
  }
}
