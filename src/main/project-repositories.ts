import type Database from 'better-sqlite3';
import { randomUUID } from 'node:crypto';
import { needsOwnConsent, type GitIdentity, type ProjectRepository, type RepoInfo, type RepoRequest, type RepoScope,
  type RepoView } from '../shared/project-repositories';
import { checkedPolicy, checkedRepo, checkIdentity, ensure, loginName, numericId, openGrant, targetId, uuid, validSlug,
  type Change, type RepoData, type StoredGrant } from './project-repository-data';
import { grantStanding, ownStanding, RepositoryChecks } from './project-repository-access';
import { ProjectGitHub, type GitHubGrant } from './project-github';
import { inspectProjectRepository, provisionProjectRepository, previewPublicPush, isProjectGitPathTooLong, type ProjectCheckout } from './project-git-local';
import type { TeamRemoteClient } from './team-remote-client';
import { memberGithubDiffers, memberGithubMissing } from '../shared/account-github';

type GitHub = Pick<ProjectGitHub, 'access' | 'repository' | 'branchHead' | 'user' | 'currentUser' | 'invite' | 'login' | 'accept' | 'revoke' | 'verifyCheckoutIdentity'>;
type Remote = Pick<TeamRemoteClient, 'repositoryData' | 'checkoutSession'>;
type Exchange = (change?: Change) => Promise<RepoData>;
type Problem = NonNullable<RepoView['problems']>[number];
const same = (a: RepoInfo, b: RepoInfo) => JSON.stringify(checkedRepo(a)) === JSON.stringify(checkedRepo(b));
const matches = (grant: StoredGrant, user?: GitIdentity) => grant.userId === user?.id && grant.login === user.login;
/** The service waits for the confirmed account of the member. Everything else stays a general failure. */
const refusal = (error: unknown): Problem['reason'] =>
  [memberGithubMissing, memberGithubDiffers].find(reason => error instanceof Error && error.message === reason) ?? 'failed';
const keyOf = (s: RepoScope) => JSON.stringify([s.workspaceId, s.projectId, s.expectedMemberId]);
function repoOf(data: RepoData, id: string) {
  const repo = data.repositories.find(r => r.id === id);
  ensure(repo);
  return repo;
}
function providerGrant(row: StoredGrant, repo: RepoInfo): GitHubGrant {
  const { repositoryId, userId, login, access, status, invitationId } = row;
  ensure(status === 'invited' || status === 'existing' || status === 'untracked');
  return { repositoryId, fullName: repo.fullName, userId, login, access, status, invitationId };
}

export class ProjectRepositories {
  private readonly checks: RepositoryChecks;

  constructor(private readonly db: Database.Database, private readonly remote: Remote,
    private readonly chooseDirectory: () => Promise<string | null>, private readonly github: GitHub = new ProjectGitHub(),
    private readonly provision = provisionProjectRepository) {
    db.exec(`CREATE TABLE IF NOT EXISTS device_repository_receipts (
      scope TEXT NOT NULL, operation TEXT NOT NULL, receipt TEXT NOT NULL, PRIMARY KEY(scope,operation));
      CREATE TABLE IF NOT EXISTS device_repository_selections (
      scope TEXT PRIMARY KEY, repository_id TEXT NOT NULL, user_id TEXT NOT NULL, revision INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS device_repository_acceptance (
      scope TEXT NOT NULL, operation TEXT NOT NULL, user_id TEXT NOT NULL, PRIMARY KEY(scope,operation,user_id));
      CREATE TABLE IF NOT EXISTS device_repository_checkouts (
      scope TEXT NOT NULL, repository_id TEXT NOT NULL, user_id TEXT NOT NULL,
      path TEXT NOT NULL, head TEXT NOT NULL, PRIMARY KEY(scope,repository_id,user_id));`);
    this.checks = new RepositoryChecks(db);
  }

  private local(scope: RepoScope, id: string, user: GitIdentity): ProjectCheckout | undefined {
    return this.db.prepare('SELECT path, head AS "commit" FROM device_repository_checkouts WHERE scope=? AND repository_id=? AND user_id=?')
      .get(keyOf(scope),id,user.id) as ProjectCheckout | undefined;
  }

  private async invite(scope: RepoScope, request: Extract<RepoRequest, {action:'invite'}>, exchange: Exchange,
    problems: Problem[]) {
    const { user, target, choices, apart = [] } = request;
    checkIdentity(user);
    targetId(target);
    ensure(request.confirmed === true && uuid(target.memberId) && target.memberId !== scope.expectedMemberId);
    ensure(Array.isArray(choices) && choices.length && choices.length <= 16 &&
      new Set(choices.map(c => c.repositoryId)).size === choices.length);
    const confirmed = await this.github.user(user.login);
    ensure(confirmed.id === user.id && confirmed.login === user.login);
    ensure(Array.isArray(apart) && apart.every(id => choices.some(choice => choice.repositoryId === id)));
    const before = await exchange();
    const planOf = (id: string) => before.plans?.find(plan => plan.repositoryId === id);
    for (const choice of choices) {
      const repo = repoOf(before, choice.repositoryId), plan = planOf(repo.id);
      ensure((choice.plan ?? plan?.revision ?? 0) === (plan?.revision ?? 0) && (!plan || choice.access === 'read' || plan.access === 'write'));
      ensure(!needsOwnConsent(repo, plan, target.memberId) || apart.includes(repo.id));
      ensure(repo.revision === choice.revision && (choice.access === 'write' || choice.access === 'read'));
      ensure(choice.access !== 'read' || repo.visibility === 'public' || repo.ownerType === 'Organization');
    }
    // A second click, or a second device, finds the invitation of the first one. It never sends or raises another.
    const invited = (data: RepoData, id: string, access: string) => data.grants.some(g => g.repositoryId === id && matches(g,confirmed) &&
      g.memberId === target.memberId && g.access === access && (openGrant(g) || g.status === 'pending'));
    for (const { repositoryId, access, revision } of choices) {
      try {
        const key = randomUUID();
        const data = await exchange({ action: 'reserve', repositoryId, target, user: confirmed, access, key, expectedRevision: revision,
          ...(before.plans && { expectedPlan: planOf(repositoryId)?.revision ?? 0 }), ...(apart.includes(repositoryId) && { apart: true }) })
          .catch(async (error: unknown) => {
            if (invited(await exchange(),repositoryId,access)) return null;
            throw error;
          });
        if (!data) continue;
        const repo = repoOf(data,repositoryId);
        ensure(same(repoOf(before,repositoryId),repo) && data.grants.some(g => g.key === key && g.status === 'pending'
          && g.repositoryId === repositoryId && matches(g,confirmed) && g.access === access &&
          g.memberId === target.memberId && !g.inviteId));
        let grant: GitHubGrant;
        try {
          grant = await this.github.invite(repo,confirmed,access);
        } catch {
          await exchange({ action: 'finish', key, repositoryId, status: 'failed', invitationId: null });
          throw Error('GitHub invitation failed.');
        }
        // Only a locally observed new invitation may authorize a later GitHub removal.
        if (grant.status === 'invited') this.db.prepare('INSERT INTO device_repository_receipts VALUES(?,?,?)')
          .run(keyOf(scope),key,JSON.stringify(grant));
        await exchange({ action: 'finish', key, repositoryId, status: grant.status, invitationId: grant.invitationId });
        if (grant.status === 'untracked') problems.push({ repositoryId, reason: 'manual' });
      } catch (error) { problems.push({ repositoryId, reason: refusal(error) }); }
    }
  }

  // GitHub can succeed just before the connection to the coordinator drops. Replay
  // only the matching acknowledgement, never the invitation itself.
  private async reconcileInvites(scope: RepoScope, data: RepoData, exchange: Exchange, problems: Problem[]) {
    let updated = false;
    for (const grant of data.grants) {
      if (grant.status !== 'pending') continue;
      const { repositoryId, key } = grant;
      const row = this.db.prepare('SELECT receipt FROM device_repository_receipts WHERE scope=? AND operation=?')
        .get(keyOf(scope), key) as { receipt: string } | undefined;
      if (!row) continue;
      try {
        const receipt: GitHubGrant = JSON.parse(row.receipt);
        ensure(receipt.status === 'invited' && numericId(receipt.invitationId) &&
          receipt.repositoryId === repositoryId && receipt.fullName === repoOf(data,repositoryId).fullName &&
          receipt.userId === grant.userId && receipt.login === grant.login && receipt.access === grant.access);
        await exchange({ action:'finish', key, repositoryId, status:'invited', invitationId:receipt.invitationId });
        updated = true;
      } catch { problems.push({ repositoryId, reason:'failed' }); }
    }
    return updated;
  }

  private async revoke(scope: RepoScope, request: Extract<RepoRequest, {action:'revoke'}>, exchange: Exchange, problems: Problem[]) {
    const id = targetId(request.target);
    for (const repositoryId of request.repositoryIds) {
      try {
        const data = await exchange();
        const row = data.grants.find(g => g.repositoryId === repositoryId && g.status === 'invited' &&
          (g.inviteId === id || g.memberId === id));
        ensure(row);
        const receipt = this.db.prepare('SELECT receipt FROM device_repository_receipts WHERE scope=? AND operation=?')
          .get(keyOf(scope),row.key) as { receipt: string } | undefined;
        if (!receipt) {
          await exchange({ action:'finish', key:row.key, repositoryId, status:'manual', invitationId:row.invitationId });
          problems.push({ repositoryId, reason:'manual' });
          continue;
        }
        const trusted: GitHubGrant = JSON.parse(receipt.receipt);
        const expected = providerGrant(row,repoOf(data,repositoryId));
        ensure(Object.keys(expected).every(k => expected[k as keyof GitHubGrant] === trusted[k as keyof GitHubGrant]));
        const result = await this.github.revoke(trusted);
        const status = result === 'manual' ? 'manual' : 'removed';
        if (status === 'manual') problems.push({ repositoryId, reason: 'manual' });
        await exchange({ action: 'finish', repositoryId, key: row.key, status, invitationId: trusted.invitationId });
        this.db.prepare('DELETE FROM device_repository_receipts WHERE scope=? AND operation=?').run(keyOf(scope),row.key);
      } catch { problems.push({ repositoryId, reason: 'failed' }); }
    }
  }

  /** Asks GitHub about this account and, for the owner, about everybody who was given access. Nothing changes there. */
  private async check(scope: RepoScope, data: RepoData, repo: ProjectRepository, user: GitIdentity, problems: Problem[]) {
    const grants = data.grants.filter(g => g.repositoryId === repo.id && g.status !== 'removed');
    const own = data.owner ? undefined : grants.find(g => matches(g,user));
    ensure(data.owner || own);
    let missed = false;
    const ask = async (person: GitIdentity, grant: StoredGrant | undefined, self: boolean) => {
      try {
        const answer = await this.github.access(repo,person,self);
        ensure(!self || (await this.github.currentUser()).id === user.id);
        this.checks.save(keyOf(scope),repo.id,person.id,grant,answer);
      } catch { missed = true; }
    };
    await ask(user,own,true);
    if (data.owner) for (const grant of grants) await ask({ id:grant.userId, login:grant.login },grant,false);
    if (missed) problems.push({ repositoryId:repo.id, reason:'unchecked' });
  }

  private selection(scope: RepoScope) {
    return this.db.prepare('SELECT repository_id AS id, user_id AS userId, revision FROM device_repository_selections WHERE scope=?')
      .get(keyOf(scope)) as { id:string; userId:string; revision:number } | undefined;
  }

  private async verifiedCheckout(scope: RepoScope, data: RepoData, repo: ProjectRepository, user: GitIdentity, launch: boolean) {
    const grant = data.grants.find(g => g.repositoryId === repo.id && matches(g,user));
    const local = this.local(scope,repo.id,user);
    ensure((data.owner || grant) && repo.commit && local?.commit === repo.commit);
    if (launch) {
      const current = await this.github.repository(repo.fullName);
      ensure(same(current,repo) && current.canRead && (await this.github.branchHead(repo)) === repo.commit);
    }
    return inspectProjectRepository(local.path,{ fullName:repo.fullName, branch:repo.defaultBranch, commit:repo.commit });
  }

  /** A device choice never changes another member's checkout. A stale selection needs a new confirmation. */
  async selected(scope: RepoScope, launch: boolean) {
    const choice = this.selection(scope);
    if (!choice) return null;
    const user = await this.github.currentUser();
    ensure(user.id === choice.userId);
    const data = await this.remote.repositoryData(scope);
    const repo = repoOf(data,choice.id);
    ensure(repo.revision === choice.revision && repo.commit);
    const checkout = await this.verifiedCheckout(scope,data,repo,user,launch);
    if (launch) {
      const checked = repoOf(await this.remote.repositoryData(scope),choice.id);
      ensure(checked.revision === choice.revision && same(checked,repo) && checked.commit === checkout.commit &&
        this.selection(scope)?.id === choice.id && (await this.github.currentUser()).id === choice.userId);
    }
    return { repo, checkout };
  }

  async execute(request: RepoRequest): Promise<RepoView> {
    ensure(request && uuid(request.workspaceId) && uuid(request.projectId) && uuid(request.expectedMemberId));
    const { workspaceId, projectId, expectedMemberId, action } = request;
    const scope = { workspaceId, projectId, expectedMemberId };
    const session = await this.remote.checkoutSession(workspaceId);
    ensure(expectedMemberId === session.memberId);
    const exchange: Exchange = change => this.remote.repositoryData(scope, change, session);
    const initial = await exchange();
    const result: Partial<RepoView> = {};
    const problems: Problem[] = [];
    if ('repositoryIds' in request) ensure(Array.isArray(request.repositoryIds) && request.repositoryIds.length &&
      request.repositoryIds.length <= 16 && request.repositoryIds.every(numericId) &&
      new Set(request.repositoryIds).size === request.repositoryIds.length);
    if (['inspect','save','disconnect','invite','revoke','user','forget','plan'].includes(action)) ensure(initial.owner);
    if (action === 'inspect') {
      ensure(validSlug(request.fullName));
      const repo = await this.github.repository(request.fullName);
      ensure(repo.canRead);
      result.inspected = checkedRepo(repo);
    } else if (action === 'user') {
      ensure(loginName(request.login));
      result.user = await this.github.user(request.login);
    } else if (action === 'save') {
      const { rules, privatePaths, expectedRevision } = request;
      const repo = checkedRepo(request.repo);
      const commit = await this.github.branchHead(repo);
      checkedPolicy({ ...repo, rules, privatePaths, commit, revision: expectedRevision+1 });
      const current = await this.github.repository(repo.fullName);
      ensure(current.canRead && same(repo,current));
      await exchange({ action, repo, rules, privatePaths, expectedRevision, commit });
    } else if (action === 'disconnect') {
      await exchange({ action, repositoryId:request.repositoryId, expectedRevision:request.expectedRevision });
      this.db.prepare('DELETE FROM device_repository_checkouts WHERE scope=? AND repository_id=?').run(keyOf(scope),request.repositoryId);
      this.db.prepare('DELETE FROM device_repository_selections WHERE scope=? AND repository_id=?').run(keyOf(scope),request.repositoryId);
    } else if (action === 'plan') {
      // A service that knows no rules would drop the choice without a word.
      ensure(initial.plans);
      const { repositoryId, need, access, people, expectedRevision } = request;
      await exchange({ action, repositoryId, need, access, people, expectedRevision });
    } else if (action === 'use' || action === 'unselect') {
      const repo = repoOf(initial,request.repositoryId);
      ensure(repo.revision === request.expectedRevision);
      if (action === 'use') {
        const user = await this.github.currentUser();
        await this.verifiedCheckout(scope,initial,repo,user,true);
        const updated = repoOf(await exchange(),repo.id);
        ensure(same(updated,repo) && updated.commit === repo.commit && updated.revision === repo.revision);
        this.db.prepare('INSERT OR REPLACE INTO device_repository_selections VALUES(?,?,?,?)')
          .run(keyOf(scope),repo.id,user.id,repo.revision);
      } else {
        this.db.prepare('DELETE FROM device_repository_selections WHERE scope=? AND repository_id=?').run(keyOf(scope),repo.id);
      }
    } else if (action === 'login') {
      await this.github.login();
    } else if (action === 'invite') {
      await this.invite(scope,request,exchange,problems);
    } else if (action === 'revoke') {
      await this.revoke(scope,request,exchange,problems);
    } else if (action === 'forget') {
      const target = targetId(request.target);
      for (const repositoryId of request.repositoryIds) {
        const grant = initial.grants.find(g => g.repositoryId === repositoryId &&
          (g.memberId === target || g.inviteId === target) && !['invited','removed'].includes(g.status));
        ensure(grant);
        await exchange({ action, repositoryId, key:grant.key });
        this.db.prepare('DELETE FROM device_repository_receipts WHERE scope=? AND operation=?').run(keyOf(scope),grant.key);
      }
    } else if (action === 'identity') {
      result.identity = await this.github.currentUser();
    } else if (action === 'check') {
      const repo = repoOf(initial,request.repositoryId);
      result.identity = await this.github.currentUser();
      await this.check(scope,initial,repo,result.identity,problems);
    } else if (action === 'accept' || action === 'setup' || action === 'locate' || action === 'preview') {
      const user = result.identity = await this.github.currentUser();
      const ids = 'repositoryIds' in request ? request.repositoryIds : [request.repositoryId];
      const folder = action === 'setup' || action === 'locate' ? await this.chooseDirectory() : undefined;
      if (folder === null) result.cancelled = true;
      else for (const repositoryId of ids) {
        try {
          const fresh = await exchange();
          const repo = repoOf(fresh,repositoryId);
          ensure(repo.revision === repoOf(initial,repositoryId).revision && same(repoOf(initial,repositoryId),repo));
          const grant = fresh.grants.find(g => g.repositoryId === repositoryId && matches(g,user));
          ensure(fresh.owner || grant);
          if (action === 'accept') {
            ensure(grant && !fresh.owner);
            ensure(same(repo,await this.github.accept(providerGrant(grant,repo))));
          } else {
            const actual = await this.github.repository(repo.fullName);
            ensure(same(actual,repo) && actual.canRead && (await this.github.currentUser()).id === user.id);
            const source = { fullName: repo.fullName, branch: repo.defaultBranch, commit: await this.github.branchHead(repo) };
            if (action === 'preview') {
              const local = this.local(scope,repo.id,user);
              ensure(local && repo.visibility === 'public');
              result.preview = await previewPublicPush(local.path,source,repo.privatePaths);
              const verified = repoOf(await exchange(),repo.id);
              ensure(verified.revision === repo.revision && same(verified,repo) &&
                (await this.github.currentUser()).id === user.id && (await this.github.branchHead(repo)) === source.commit);
            } else {
              ensure(folder);
              if (action === 'setup') await this.github.verifyCheckoutIdentity(user);
              const local = action === 'setup' ? await this.provision(folder,source) :
                await inspectProjectRepository(folder,source,{ allowAhead:true });
              ensure(repoOf(await exchange(),repo.id).revision === repo.revision && (await this.github.currentUser()).id === user.id);
              this.db.prepare(`INSERT INTO device_repository_checkouts VALUES(?,?,?,?,?)
                ON CONFLICT(scope,repository_id,user_id) DO UPDATE SET path=excluded.path, head=excluded.head`)
                .run(keyOf(scope),repo.id,user.id,local.path,local.commit);
            }
          }
          if (action !== 'preview') this.checks.forget(keyOf(scope),repo.id,user.id);
          if (grant && action !== 'preview') this.db.prepare('INSERT OR IGNORE INTO device_repository_acceptance VALUES(?,?,?)')
            .run(keyOf(scope),grant.key,user.id);
        } catch (error) {
          if (action === 'preview') delete result.preview;
          problems.push({ repositoryId, reason:isProjectGitPathTooLong(error) ? 'long-path' : 'unavailable' });
        }
      }
    } else ensure(action === 'list');
    const refreshed = action === 'list' && initial.owner && await this.reconcileInvites(scope,initial,exchange,problems);
    const data = action === 'list' && !refreshed ? initial : await exchange();
    if (data.repositories.length && !result.identity && action !== 'login')
      result.identity = await this.github.currentUser().catch(() => undefined);
    await this.remote.checkoutSession(workspaceId,session);
    const grants = data.grants.filter(g => data.owner || matches(g,result.identity));
    const repositories = data.repositories.filter(r => data.owner || grants.some(g => g.repositoryId === r.id));
    const local: RepoView['local'] = {};
    for (const repo of repositories) {
      const row = result.identity && this.local(scope,repo.id,result.identity);
      if (row) local[repo.id] = row;
    }
    const active = this.selection(scope);
    const activeId = repositories.find(r => active && active.id === r.id && active.userId === result.identity?.id &&
      r.revision === active.revision && local[r.id]?.commit === r.commit)?.id;
    const plans = data.plans && { plans: data.plans.filter(plan => repositories.some(repo => repo.id === plan.repositoryId)),
      ...(data.people && { people: data.people }), ...(data.waiting !== undefined && { waiting: data.waiting }) };
    const accepted = (grant: StoredGrant) => !data.owner && !!this.db.prepare(
      'SELECT 1 FROM device_repository_acceptance WHERE scope=? AND operation=? AND user_id=?').get(keyOf(scope),grant.key,grant.userId);
    const own: NonNullable<RepoView['own']> = {};
    if (result.identity) for (const repo of repositories) {
      const grant = data.owner ? undefined : grants.find(g => g.repositoryId === repo.id);
      own[repo.id] = ownStanding({ owner: data.owner, grant, accepted: !!grant && accepted(grant), local: !!local[repo.id],
        check: this.checks.read(keyOf(scope),repo.id,result.identity.id,grant) });
    }
    return { ...result, ...plans, activeId, owner: data.owner, repositories, local, own, problems,
      connectRequired: !data.owner && data.grants.length > grants.length,
      grants: grants.map(row => {
        const { userId, invitationId, key, ...grant } = row;
        return { ...grant, accepted: accepted(row), ...grantStanding(row,this.checks.read(keyOf(scope),row.repositoryId,userId,row)) };
      }) };
  }
}
