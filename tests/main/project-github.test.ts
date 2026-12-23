import { afterEach, describe, expect, it, vi } from 'vitest';
import { githubAppTransport, ProjectGitHub, type GitHubGrant, type GitHubTransport } from '../../src/main/project-github';

const user = { id: 44, type: 'User', login: 'sample-dev' };
const target = { id: '44', login: user.login };
const metadata = {
  id: 77, full_name: 'sample-team/client', owner: { type: 'Organization' },
  default_branch: 'main', visibility: 'private', private: true, permissions: { pull: true, push: true, admin: true },
};
const repo = { id: '77', fullName: metadata.full_name, defaultBranch: 'main',
  visibility: 'private' as const, ownerType: 'Organization' as const };
const invitation = { id: 500, invitee: user, repository: metadata, permissions: 'write' };
const tracked: GitHubGrant = {
  userId: '44', login: user.login, repositoryId: repo.id, fullName: repo.fullName,
  access: 'write', invitationId: '500', status: 'invited',
};
const base = 'repos/' + repo.fullName;
const member = base + '/collaborators/' + target.login;
const page = '?per_page=100&page=1';
const pending = base + '/invitations' + page;
const userPending = 'user/repository_invitations' + page;
const direct = base + '/collaborators?affiliation=direct&per_page=100&page=1';

type Reply = Awaited<ReturnType<GitHubTransport>>;
function service(routes: Record<string, Reply> = {}) {
  const calls: string[] = [];
  const writes: unknown[] = [];
  const defaults: Record<string, Reply> = {
    user: { status: 200, body: user },
    ['users/' + target.login]: { status: 200, body: user },
    [base]: { status: 200, body: metadata },
    [pending]: { status: 200, body: [] },
    [member]: { status: 404 },
    ['PUT ' + member]: { status: 201, body: invitation },
    [userPending]: { status: 200, body: [invitation] },
    ['PATCH user/repository_invitations/500']: { status: 204 },
    ['DELETE ' + base + '/invitations/500']: { status: 204 },
    ['DELETE ' + member]: { status: 204 },
  };
  const api = new ProjectGitHub(async (method, path, body) => {
    const key = method === 'GET' ? path : method + ' ' + path;
    calls.push(key);
    if (method !== 'GET') writes.push({ method, path, body });
    const reply = routes[key] ?? defaults[key];
    if (!reply) throw new Error('Unexpected request: ' + key);
    return reply;
  });
  return { api, writes, calls };
}

afterEach(() => vi.unstubAllGlobals());

describe('repository identity', () => {
  it('uses a fresh immutable identity and escaped branch path with no GitHub profile details', async () => {
    const sha = 'a'.repeat(40);
    const branch = 'release/web';
    const { api } = service({
      user: { status: 200, body: { ...user, email: 'private@example.test' } },
      [base]: { status: 200, body: { ...metadata, default_branch: branch, description: 'private metadata' } },
      [base + '/branches/release%2Fweb']: { status: 200, body: { name: branch, commit: { sha } } },
    });
    expect(await api.currentUser()).toEqual(target);
    const result = await api.repository(repo.fullName);
    expect(result).toEqual({ ...repo, defaultBranch: branch, canRead: true, canWrite: true, canAdmin: true });
    expect(await api.branchHead(result)).toBe(sha);
    await expect(api.branchHead(repo)).rejects.toThrow();
  });

  it('refuses arbitrary destinations, non-user accounts and malformed metadata before acting', async () => {
    const { api, calls, writes } = service({
      [base]: { status: 200, body: { ...metadata, visibility: 'public' } },
      ['users/' + target.login]: { status: 200, body: { ...user, type: 'Organization' } },
    });
    for (const bad of ['x', '/x/y', 'x/y/z', 'x/..', 'x/y.git', 'https://x/y', 'x/x%2Fy', 'x/y?ok', 'x/\\file']) {
      await expect(api.repository(bad)).rejects.toThrow();
    }
    for (const bad of ['@eve', '--user', 'x/y', 'x?ok', 'x y', 'x\n']) await expect(api.user(bad)).rejects.toThrow();
    expect(calls).toEqual([]);
    await expect(api.user(target.login)).rejects.toThrow();
    await expect(api.repository(repo.fullName)).rejects.toThrow();
    expect(writes).toEqual([]);
  });

  it('rejects reassigned accounts, changed repos, visibility switches and untrusted privilege flags', async () => {
    const variants = [
      { ['users/' + target.login]: { status: 200, body: { ...user, id: 45 } } },
      ...[{ id: 78 }, { visibility: 'public', private: false }, { full_name: 'other/client' },
        { permissions: { pull: true } }, { archived: true }, { default_branch: 'HEAD~1' }]
        .map(changes => ({ [base]: { status: 200, body: { ...metadata, ...changes } } })),
    ];
    for (const routes of variants) {
      const { api, writes } = service(routes);
      await expect(api.invite(repo, target, 'write')).rejects.toThrow();
      expect(writes).toEqual([]);
    }
  });
});

describe('owner grants', () => {
  it.each([['read', 'pull'], ['write', 'push']] as const)('creates only the explicitly requested role %s', async (access, permission) => {
    const { api, writes } = service({
      ['PUT ' + member]: { status: 201, body: { ...invitation, permissions: access } },
    });
    expect(await api.invite(repo, target, access)).toEqual({ ...tracked, access });
    expect(writes).toEqual([{ method: 'PUT', path: member, body: { permission } }]);
  });

  it('never sends read invites for a public repository or silently grants write for a personal one', async () => {
    const open = service({ [base]: { status: 200, body: { ...metadata, visibility: 'public', private: false } } });
    expect(await open.api.invite({ ...repo, visibility: 'public' }, target, 'read')).toMatchObject({
      status: 'existing', invitationId: null,
    });
    expect(open.writes).toEqual([]);
    const owned = service({ [base]: { status: 200, body: { ...metadata, owner: { type: 'User' } } } });
    const personal = { ...repo, ownerType: 'User' as const };
    await expect(owned.api.invite(personal, target, 'read')).rejects.toThrow(/Lesezugriff/);
    expect(owned.writes).toEqual([]);
    expect(await owned.api.invite(personal, target, 'write')).toEqual(tracked);
    expect(owned.writes).toEqual([{ method: 'PUT', path: member, body: {} }]);
  });

  it('never upgrades, downgrades or removes previously granted rights', async () => {
    const { api, writes } = service({
      [member]: { status: 204 },
      [member + '/permission']: { status: 200, body: { user, role_name: 'read', permission: 'read' } },
    });
    const existing = await api.invite(repo, target, 'read');
    expect(existing.status).toBe('existing');
    expect(await api.revoke(existing)).toBe('unchanged');
    await expect(api.invite(repo, target, 'write')).rejects.toThrow();
    expect(writes).toEqual([]);
    const powerful = service({
      [member]: { status: 204 },
      [member + '/permission']: { status: 200, body: { user, role_name: 'admin', permission: 'admin' } },
    });
    expect(await powerful.api.invite(repo, target, 'write')).toMatchObject({ status: 'existing' });
    expect(powerful.writes).toEqual([]);
  });

  it('finds an existing invitation on the second page and leaves its ownership and permissions alone', async () => {
    const { api, writes } = service({
      [pending]: { status: 200, body: Array(100).fill({ invitee: { id: 98, login: 'other' } }) },
      [pending.slice(0, -1) + '2']: { status: 200, body: [invitation] },
    });
    const result = await api.invite(repo, target, 'write');
    expect(result).toEqual({ ...tracked, status: 'untracked' });
    expect(await api.revoke(result)).toBe('unchanged');
    await expect(api.invite(repo, target, 'read')).rejects.toThrow();
    expect(writes).toEqual([]);
  });

  it('never claims unproven ownership even if GitHub applies access directly', async () => {
    const { api, writes } = service({ ['PUT ' + member]: { status: 204 } });
    const result = await api.invite(repo, target, 'write');
    expect(result).toEqual({ ...tracked, status: 'untracked', invitationId: null });
    expect(await api.revoke(result)).toBe('unchanged');
    expect(writes).toHaveLength(1);
  });

  it('does not retry mutations on ambiguous results and never performs a second concurrent PUT', async () => {
    const { api, writes } = service({
      ['PUT ' + member]: { status: 201, body: { ...invitation, permissions: 'admin' } },
    });
    const replies = await Promise.allSettled([api.invite(repo, target, 'write'), api.invite(repo, target, 'read')]);
    expect(replies.map(r => r.status)).toEqual(['rejected', 'rejected']);
    expect(writes).toHaveLength(1);
  });

  it('stops at failed preflight requests', async () => {
    for (const status of [401, 403, 429, 500]) {
      const { api, writes } = service({ [member]: { status, body: { secret: 'private error data' } } });
      await expect(api.invite(repo, target, 'write')).rejects.not.toThrow(/private error data/);
      expect(writes).toEqual([]);
    }
  });
});

describe('acceptance and revocation', () => {
  it('accepts just the selected invitation and verifies the updated repository, even on retry', async () => {
    const routes = { [userPending]: { status: 200, body: [{ ...invitation, id: 670 }, invitation] } };
    const { api, writes } = service(routes);
    expect(await api.accept(tracked)).toMatchObject({ id: '77', canWrite: true });
    routes[userPending]!.body = [];
    expect(await api.accept(tracked)).toMatchObject({ id: '77', canWrite: true });
    expect(writes).toEqual([{ method: 'PATCH', path: 'user/repository_invitations/500' }]);
  });

  it('rejects incorrect user, repository, role or expired invitation without patching', async () => {
    for (const change of [{ invitee: { ...user, id: 33 } }, { repository: { ...metadata, id: 22 } },
      { permissions: 'admin' }, { expired: true }]) {
      const { api, writes } = service({ [userPending]: { status: 200, body: [{ ...invitation, ...change }] } });
      await expect(api.accept(tracked)).rejects.toThrow();
      expect(writes).toEqual([]);
    }
    const { api, writes } = service({ user: { status: 200, body: { ...user, id: 999 } } });
    await expect(api.accept(tracked)).rejects.toThrow();
    expect(writes).toEqual([]);
  });

  it('does not report success for a pending invite that disappeared without granting access', async () => {
    const { api, writes } = service({
      [userPending]: { status: 200, body: [] },
      [base]: { status: 200, body: { ...metadata, permissions: { pull: true } } },
    });
    await expect(api.accept(tracked)).rejects.toThrow();
    expect(writes).toEqual([]);
  });

  it('cancels the exact tracked invitation only and refuses malformed receipts', async () => {
    const routes = { [pending]: { status: 200, body: [{ ...invitation, id: 123 }] } };
    const { api, writes } = service(routes);
    expect(await api.revoke(tracked)).toBe('manual');
    await expect(api.revoke({ ...tracked, invitationId: '999/../../5' })).rejects.toThrow();
    await expect(api.revoke({ ...tracked, invitationId: null })).rejects.toThrow();
    expect(writes).toEqual([]);
    routes[pending]!.body = [invitation];
    expect(await api.revoke(tracked)).toBe('cancelled');
    expect(writes).toEqual([{ method: 'DELETE', path: base + '/invitations/500' }]);
  });

  it('removes only a direct collaborator at the confirmed standard role', async () => {
    const routes: Record<string, Reply> = {
      [member]: { status: 204 },
      [direct]: { status: 200, body: [] },
      [member + '/permission']: { status: 200, body: { user, permission: 'write', role_name: 'maintain' } },
    };
    const { api, writes } = service(routes);
    expect(await api.revoke(tracked)).toBe('manual'); // inherited team membership
    routes[direct] = { status: 200, body: [{ ...user, role_name: 'write' }] };
    expect(await api.revoke(tracked)).toBe('manual'); // role changed outside Branchloom
    expect(writes).toEqual([]);
    routes[member + '/permission'] = { status: 200, body: { user, permission: 'write', role_name: 'write' } };
    expect(await api.revoke(tracked)).toBe('removed');
    expect(writes).toEqual([{ method: 'DELETE', path: member }]);
    routes[member] = { status: 404 };
    expect(await api.revoke(tracked)).toBe('unchanged');
    expect(writes).toHaveLength(1);
  });
});

describe('GitHub App transport', () => {
  it('sends an authenticated request to GitHub only and rejects redirects and private error details', async () => {
    const fetch = vi.fn(async () => new Response(JSON.stringify(user), { status: 200 }));
    vi.stubGlobal('fetch', fetch);
    const app = githubAppTransport(async () => 'synthetic-credential');
    const api = new ProjectGitHub(app);
    expect(await api.currentUser()).toEqual(target);
    expect(fetch).toHaveBeenCalledWith('https://api.github.com/user', expect.objectContaining({
      redirect: 'error', method: 'GET', headers: expect.objectContaining({ Authorization: 'Bearer synthetic-credential' }),
    }));
    await expect(app('GET', 'https://other.invalid/user')).rejects.toThrow();
    expect(fetch).toHaveBeenCalledTimes(1);
    fetch.mockRejectedValueOnce(new Error('private data'));
    await expect(api.currentUser()).rejects.toThrow('GitHub konnte nicht erreicht werden.');
  });
});

describe('actual access', () => {
  const role = (permission: string, person: unknown = user) => ({ [member + '/permission']: { status: 200, body: { permission, user: person } } });

  it.each([[{ pull: true, push: true, admin: true }, 'admin'], [{ pull: true, push: true, admin: false }, 'write'],
    [{ pull: true, push: false, admin: false }, 'read'], [{ pull: false, push: false, admin: false }, 'none']])(
    'reads the own rights from the repository (%j)', async (permissions, permission) => {
      const { api, writes } = service({ [base]: { status: 200, body: { ...metadata, permissions } }, [userPending]: { status: 200, body: [] } });
      expect(await api.access(repo, target, true)).toEqual({ permission, invited: false });
      expect(writes).toEqual([]);
    });

  it('tells an open invitation from missing access and ignores invitations to other or expired repositories', async () => {
    const other = { ...invitation, id: 501, repository: { ...metadata, id: 78, full_name: 'sample-team/other' } };
    const answers = async (rows: unknown[]) => service({ [base]: { status: 404 }, [userPending]: { status: 200, body: rows } }).api.access(repo, target, true);
    expect(await answers([other, invitation])).toEqual({ permission: 'none', invited: true });
    expect(await answers([other])).toEqual({ permission: 'none', invited: false });
    expect(await answers([{ ...invitation, expired: true }])).toEqual({ permission: 'none', invited: false });
  });

  it.each(['admin', 'write', 'read', 'none'])('asks GitHub for the %s right of another person and changes nothing', async permission => {
    const { api, writes, calls } = service(role(permission));
    expect(await api.access(repo, target, false)).toEqual({ permission, invited: false });
    expect(writes).toEqual([]);
    expect(calls).not.toContain('user');
  });

  it('finds the invitation of another person who has no or less access yet', async () => {
    const open = { [pending]: { status: 200, body: [invitation] } };
    expect(await service({ ...role('none'), ...open }).api.access(repo, target, false)).toEqual({ permission: 'none', invited: true });
    expect(await service({ ...role('read'), ...open }).api.access(repo, target, false)).toEqual({ permission: 'read', invited: true });
    expect(await service({ [member + '/permission']: { status: 404 }, ...open }).api.access(repo, target, false)).toEqual({ permission: 'none', invited: true });
    expect(await service(role('none')).api.access(repo, target, false)).toEqual({ permission: 'none', invited: false });
  });

  it('never reports an outage, a changed repository or another account as missing access', async () => {
    const foreign = { ...user, id: 45 };
    for (const [routes, own] of [
      [{ [base]: { status: 403 } }, true], [{ [base]: { status: 429 } }, true], [{ [base]: { status: 502 } }, true],
      [{ [base]: { status: 200, body: { ...metadata, id: 78 } } }, true], [{ [base]: { status: 404 }, [userPending]: { status: 502 } }, true],
      [{ [base]: { status: 404 } }, false], [{ [member + '/permission']: { status: 403 } }, false], [role('none', foreign), false],
      [role('triage'), false], [{ ...role('none'), [pending]: { status: 500 } }, false],
      // Without admin rights GitHub hides invitations. That is no proof that there is none.
      [{ ...role('none'), [base]: { status: 200, body: { ...metadata, permissions: { pull: true, push: true, admin: false } } } }, false],
    ] as const) await expect(service(routes as Record<string, Reply>).api.access(repo, target, own), JSON.stringify(routes)).rejects.toThrow();
  });
});
