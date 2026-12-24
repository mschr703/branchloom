import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { TeamConnectionStore } from '../../src/main/team-connection-store';
import { PersonalAccountClient } from '../../src/main/personal-account';
import { CloudAccountClient } from '../../src/main/cloud-account-client';

const origin = 'https://accounts.example.test';
const token = () => randomBytes(32).toString('base64url');
const folders: string[] = [];
afterEach(() => { for (const dir of folders.splice(0)) rmSync(dir, { recursive: true, force: true }); });

function fixture() {
  const dir = mkdtempSync(join(tmpdir(), 'branchloom-account-'));
  folders.push(dir);
  const secure = {
    isAsyncEncryptionAvailable: vi.fn(async () => true),
    encryptStringAsync: vi.fn(async (value: string) => Buffer.from(Buffer.from(value).toString('base64'))),
    decryptStringAsync: async (bytes: Buffer) => ({ result: Buffer.from(bytes.toString(), 'base64').toString(), shouldReEncrypt: false }),
  };
  const secret = token();
  const account = { username: 'test_user', displayName: 'Sam', id: randomUUID(), revision: 1, picture: null as string | null };
  const expiresAt = new Date(Date.now() + 3600000).toISOString();
  const teams = ['owner','editor'].map((role, i) => ({ workspaceId: randomUUID(), memberId: randomUUID(), displayName: 'Sam',
    role, workspaceName: ['Studio','Community'][i]!, projects: [{ id: randomUUID(), name: i ? 'Site' : 'Game' }] }));
  const issued = teams.map(() => token());
  const previewToken = token();
  const invitation = 'WXYZ-0123-4567-89AB';
  const fetcher = vi.fn(async (url: string, opts: RequestInit) => {
    expect(url.startsWith(origin + '/cloud/identity/')).toBe(true);
    expect(opts.credentials).toBe('omit');
    expect(opts.redirect).toBe('error');
    const body = opts.body ? JSON.parse(String(opts.body)) : null;
    const route = url.split('/identity/')[1];
    if (route === 'info') return Response.json({ version: 1 });
    if (route === 'login' || route === 'register') return Response.json({ account, teams, expiresAt, credential: secret });
    if (new Headers(opts.headers).get('authorization') !== 'Bearer ' + secret) return Response.json({}, { status: 401 });
    if (route === 'preview') return Response.json({ ...teams[1], projectName: 'Site', previewToken, expiresAt });
    if (route === 'open') {
      const i = teams.findIndex(t => t.workspaceId === body.workspaceId);
      const team = teams[i]!;
      return Response.json({ credential: issued[i], accountId: randomUUID(), expiresAt,
        member: { ...team, id: team.memberId, revokedAt: null } });
    }
    if (route === 'logout') return Response.json({ ok: true });
    return Response.json({ account, teams, credential: secret });
  });
  const store = new TeamConnectionStore(dir, secure);
  const hasWorker = vi.fn(() => false);
  const request = fetcher as unknown as typeof fetch;
  const accounts = new CloudAccountClient(store, origin, request, hasWorker);
  const open = (address = origin) => new PersonalAccountClient(dir, secure, address, store, accounts, request);
  const input = (i: number) => ({ accountId: account.id, expectedMemberId: teams[i]!.memberId, workspaceId: teams[i]!.workspaceId });
  const login = { action: 'login' as const, username: account.username, password: token() };
  return { dir, secure, secret, account, teams, issued, invitation, previewToken, hasWorker, open, store,
    fetcher, client: open(), input, login };
}

it('does no networking without an account and uses a fixed service for explicit sign-in', async () => {
  const f = fixture();
  expect(await f.client.account({ action: 'current' })).toBeNull();
  expect(f.fetcher).not.toHaveBeenCalled();
  expect(await f.client.supported()).toBe(true);
  for (const status of [401,404,405]) {
    f.fetcher.mockResolvedValueOnce(Response.json({}, { status }));
    expect(await f.client.supported()).toBe(false);
  }
  for (const info of [{}, { version: 2 }]) {
    f.fetcher.mockResolvedValueOnce(Response.json(info));
    await expect(f.client.supported()).rejects.toThrow('CLOUD_VERSION');
  }
  f.fetcher.mockResolvedValueOnce(Response.json({}, { status: 503 }));
  await expect(f.client.supported()).rejects.toThrow('CLOUD_UNAVAILABLE');
  await expect(f.open('http://example.test').account(f.login)).rejects.toThrow('CLOUD_UNAVAILABLE');
  const data = await f.client.account({ ...f.login, action: 'register', displayName: 'Sam' });
  expect(data).toEqual({ account: f.account, teams: f.teams });
  expect(f.secure.encryptStringAsync).toHaveBeenCalledOnce();
  const sealed = readFileSync(join(f.dir, 'personal-account.bin'), 'utf8');
  expect(sealed).not.toContain(f.secret);
  expect(f.secure.encryptStringAsync.mock.calls[0]![0]).not.toContain(f.login.password);
  expect(await f.open().account({ action: 'current' })).toEqual(data);
  await expect(f.open('https://different.example.test').account({ action: 'current' })).rejects.toThrow('CLOUD_UNAVAILABLE');
  expect(await f.store.list()).toEqual([]);
});

it('validates role-specific team status and keeps inactive notices separate from membership', async () => {
  const f = fixture();
  const endsAt = new Date(Date.now() + 3600000).toISOString();
  const active = { status: 'active', endsAt };
  const owner = { ...active, seats: 5, used: 3, projectLimit: 3 };
  const teams = [{ ...f.teams[0]!, access: owner }, { ...f.teams[1]!, access: active }];
  const notice = { workspaceId: randomUUID(), workspaceName: 'South', status: 'suspended', endsAt };
  const directory = { account: f.account, teams, inactiveOwnedTeams: [notice] };
  f.fetcher.mockResolvedValueOnce(Response.json({ ...directory, expiresAt: endsAt, credential: f.secret }));
  expect(await f.client.account(f.login)).toEqual(directory);
  expect(new Headers(f.fetcher.mock.calls[0]![1].headers).get('x-branchloom-team-status')).toBe('1');
  for (const invalid of [
    { teams: [{ ...teams[1], access: owner }] },
    { teams: [{ ...teams[0], access: { ...owner, used: 6 } }] },
    { teams: [{ ...teams[0], access: { ...owner, projectLimit: 4 } }] },
    { teams: [{ ...teams[0], access: { ...owner, endsAt: 'tomorrow' } }] },
    { inactiveOwnedTeams: [{ ...notice, workspaceId: teams[0]!.workspaceId }] },
    { inactiveOwnedTeams: [{ ...notice, status: 'active' }] },
    { inactiveOwnedTeams: [{ ...notice, projects: [] }] },
    { inactiveOwnedTeams: [{ ...notice, workspaceName: f.secret }] },
  ]) {
    f.fetcher.mockResolvedValueOnce(Response.json({ ...directory, ...invalid }));
    await expect(f.client.account({ action: 'current' })).rejects.toThrow('CLOUD_UNAVAILABLE');
  }
  const revoked = { account: f.account, teams: [], inactiveOwnedTeams: [] };
  f.fetcher.mockResolvedValueOnce(Response.json(revoked));
  expect(await f.open().account({ action: 'current' })).toEqual(revoked);
});

it('uses only bounded, authenticated preview reasons and never forwards arbitrary error fields', async () => {
  const f = fixture();
  await f.client.account(f.login);
  const denied = { error: 'Access denied' };
  for (const [status, response, error] of [
    [409, { ...denied, inviteIssue: 'full' }, 'CLOUD_INVITE_FULL'],
    [409, { ...denied, inviteIssue: 'alreadyMember' }, 'CLOUD_INVITE_MEMBER'],
    [404, { ...denied, inviteIssue: 'alreadyMember' }, 'CLOUD_INVALID'],
    [409, { ...denied, inviteIssue: 'expired' }, 'CLOUD_CONFLICT'],
    [409, { ...denied, inviteIssue: 'full', detail: f.invitation }, 'CLOUD_CONFLICT'],
    [409, { ...denied, inviteIssue: 'a'.repeat(1024) }, 'CLOUD_CONFLICT'],
  ] as const) {
    f.fetcher.mockResolvedValueOnce(Response.json(response, { status }));
    await expect(f.client.inspect(f.account.id, f.invitation)).rejects.toThrow(new Error(error));
  }
  f.fetcher.mockResolvedValueOnce(Response.json({ ...denied, inviteIssue: 'full' }, { status: 409 }));
  await expect(f.client.account({ action: 'current' })).rejects.toThrow('CLOUD_CONFLICT');
});

it('allows two independent memberships, protects a running worker, and signs out only its own connections', async () => {
  const f = fixture();
  await f.client.account(f.login);
  const another = { workspaceId: randomUUID(), memberId: randomUUID(), displayName: 'Sam', role: 'editor' as const,
    coordinatorUrl: origin + '/cloud', credential: token() };
  await f.store.save(another);
  const rows = await Promise.all([f.client.open(f.input(1)), f.client.open(f.input(0))]);
  expect(rows.map(r => [r.role, r.personal])).toEqual([['editor', true], ['owner', true]]);
  expect(JSON.stringify(rows)).not.toContain(f.issued[0]);
  expect((await f.store.get(f.input(0).workspaceId))?.credential).toBe(f.issued[0]);
  expect((await f.store.get(f.input(1).workspaceId))?.credential).toBe(f.issued[1]);
  const out = { action: 'logout' as const, accountId: f.account.id };
  f.hasWorker.mockReturnValue(true);
  await expect(f.client.account(out)).rejects.toThrow('CLOUD_ACTIVE');
  expect(await f.store.list()).toHaveLength(3);
  f.hasWorker.mockReturnValue(false);
  await f.open().account(out);
  expect(await f.store.list()).toHaveLength(1);
  expect(await f.store.get(another.workspaceId)).toEqual(another);
  expect(await f.client.account({ action: 'current' })).toBeNull();
});

it('never merges a login by matching name and does not overwrite a different existing session', async () => {
  const f = fixture();
  await f.client.account(f.login);
  const { workspaceId, expectedMemberId } = f.input(0);
  const existing = { workspaceId, memberId: expectedMemberId, role: 'owner' as const, displayName: 'Sam',
    coordinatorUrl: origin + '/cloud', credential: token() };
  await f.store.save(existing);
  await expect(f.client.open(f.input(0))).rejects.toThrow('CLOUD_CONFLICT');
  await expect(f.client.open({ ...f.input(1), expectedMemberId })).rejects.toThrow('CLOUD_UNAVAILABLE');
  await expect(f.client.account(f.login)).rejects.toThrow('CLOUD_CONFLICT');
  await f.client.account({ action: 'logout', accountId: f.account.id });
  expect(await f.store.get(workspaceId)).toEqual(existing);
});

it('confirms a beta separately and keeps the same private receipt for a lost reply', async () => {
  const f = fixture();
  await f.client.account(f.login);
  const code = 'BLB1.' + token();
  const preview = { kind:'beta', workspaceId:randomUUID(), workspaceName:'New team', projectName:'Demo',
    days:30, seats:5, projectLimit:3, redeemBy:new Date(Date.now()+3600000).toISOString(), previewToken:token() };
  for (const bad of [{ kind:'invite' }, { days:31 }, { seats:6 }, { projectLimit:2 }, { cost:1 },
    { redeemBy:'2020-01-01T00:00:00.000Z' }]) {
    f.fetcher.mockResolvedValueOnce(Response.json({ ...preview, ...bad }));
    await expect(f.client.inspect(f.account.id, code)).rejects.toThrow('CLOUD_INVALID');
  }
  f.fetcher.mockResolvedValueOnce(Response.json({ ...preview, projectName:code }));
  await expect(f.client.inspect(f.account.id,code)).rejects.toThrow('CLOUD_UNAVAILABLE');
  f.fetcher.mockResolvedValueOnce(Response.json(preview));
  const shown = await f.client.inspect(f.account.id,code);
  expect(f.fetcher.mock.calls.at(-1)![0]).toBe(origin + '/cloud/identity/beta/preview');
  expect(shown.kind).toBe('beta');
  const activation = { action:'activateBeta' as const, accountId:f.account.id, previewId:shown.previewId, confirmed:true as const };
  const attempts = f.fetcher.mock.calls.length;
  await expect(f.client.account({ ...activation, accountId:randomUUID() })).rejects.toThrow('CLOUD_CONFLICT');
  await expect(f.client.account({ ...activation, previewId:randomUUID() })).rejects.toThrow('CLOUD_INVALID');
  await expect(f.client.account({ ...activation, action:'accept', displayName:'Sam', sharePicture:false })).rejects.toThrow('CLOUD_INVALID');
  expect(f.fetcher.mock.calls.length).toBe(attempts);
  f.fetcher.mockRejectedValueOnce(new Error('Lost response'));
  await expect(f.client.account(activation)).rejects.toThrow('CLOUD_UNAVAILABLE');
  const accepted = { account:f.account, teams:[...f.teams, { ...f.teams[0], workspaceId:preview.workspaceId,
    access:{ status:'active', kind:'beta', seats:5, used:1, projectLimit:3,
      endsAt:new Date(Date.now()+30*86400000).toISOString() } }] };
  f.fetcher.mockResolvedValueOnce(Response.json(accepted));
  expect(await f.client.account(activation)).toEqual(accepted);
  const submitted = f.fetcher.mock.calls.slice(-2);
  expect(submitted.every(([url,opts]) => url === origin + '/cloud/identity/beta/accept' &&
    String(opts.body) === JSON.stringify({ code, previewToken:preview.previewToken, confirmed:true }))).toBe(true);
  for (const secret of [preview.previewToken,code.slice(5)]) {
    expect(JSON.stringify(shown).includes(secret)).toBe(false);
    expect(f.secure.encryptStringAsync.mock.calls.some(([value]) => value.includes(secret))).toBe(false);
  }
  await expect(f.client.account(activation)).rejects.toThrow('CLOUD_INVALID');
  const normal = await f.client.inspect(f.account.id, f.invitation);
  await expect(f.client.account({ ...activation, previewId:normal.previewId })).rejects.toThrow('CLOUD_INVALID');
});

it('keeps the preview token in main, binds the chosen team and blocks replay and privilege changes', async () => {
  const f = fixture();
  await f.client.account(f.login);
  const inspect = () => f.client.inspect(f.account.id, f.invitation);
  const preview = await inspect();
  expect(preview.workspaceId).toBe(f.teams[1]!.workspaceId);
  expect(JSON.stringify(preview)).not.toContain(f.previewToken);
  const accept = { action: 'accept' as const, accountId: f.account.id, previewId: preview.previewId,
    displayName: 'Sam', sharePicture: false };
  await expect(f.client.account({ ...accept, accountId: randomUUID() })).rejects.toThrow('CLOUD_CONFLICT');
  await f.client.account(accept);
  expect(JSON.parse(String(f.fetcher.mock.calls.at(-1)![1].body))).toEqual({
    inviteCode: f.invitation, previewToken: f.previewToken, displayName: 'Sam', sharePicture: false });
  await expect(f.client.account(accept)).rejects.toThrow('CLOUD_INVALID');
  f.teams[1]!.role = 'owner';
  await expect(inspect()).rejects.toThrow('CLOUD_INVALID');
});

it('clears expired personal grants without deleting a replacement credential after a device switch', async () => {
  const f = fixture();
  await f.client.account(f.login);
  const current = await f.client.open(f.input(1));
  const other = { ...current, credential: token(), memberId: randomUUID() };
  await f.store.save(other);
  f.fetcher.mockResolvedValueOnce(Response.json({}, { status: 401 }));
  expect(await f.client.account({ action: 'current' })).toBeNull();
  expect(await f.store.get(other.workspaceId)).toEqual(other);
});

it('keeps a notice after a session that ended by itself until somebody signs in or puts it away', async () => {
  const f = fixture();
  const end = async () => {
    f.fetcher.mockResolvedValueOnce(Response.json({}, { status: 401 }));
    expect(await f.client.account({ action: 'current' })).toBeNull();
  };
  await f.client.account(f.login);
  expect(await f.client.ended()).toBeNull();
  await end();
  // The next start of the app reads the same notice.
  expect(await f.open().ended()).toEqual({ username: 'test_user' });
  expect(await f.client.account({ action: 'current' })).toBeNull();
  expect(readFileSync(join(f.dir, 'personal-account-ended.bin')).toString()).not.toContain('test_user');

  await f.client.account(f.login);
  expect(await f.client.ended()).toBeNull();
  await f.client.account({ action: 'logout', accountId: f.account.id });
  expect(await f.client.ended()).toBeNull();

  await f.client.account(f.login);
  await end();
  await f.client.dismissEnded();
  expect(await f.client.ended()).toBeNull();
});

it('rejects invalid large profile data and validates public fields before crossing IPC', async () => {
  const f = fixture();
  f.secure.isAsyncEncryptionAvailable.mockResolvedValueOnce(false);
  await expect(f.client.account(f.login)).rejects.toThrow('CLOUD_UNAVAILABLE');
  expect(f.fetcher).not.toHaveBeenCalled();
  await f.client.account(f.login);
  const action = { action: 'profile' as const, accountId: f.account.id, displayName: 'Liv', expectedRevision: 1 };
  await expect(f.client.account({ ...action, picture: 'https://example.test/' })).rejects.toThrow('CLOUD_INVALID');
  f.account.picture = 'a'.repeat(96 * 96 * 4);
  expect((await f.client.account({ ...action, picture: f.account.picture }))?.account.picture).toBe(f.account.picture);
  f.teams[0]!.projects[0]!.name = f.secret;
  await expect(f.client.account({ action: 'current' })).rejects.toThrow('CLOUD_UNAVAILABLE');
});

it('replaces its own revoked grant after re-invitation only when the server confirms the new member', async () => {
  const f = fixture();
  await f.client.account(f.login);
  const old = f.input(1);
  await f.client.open(old);
  f.teams[1]!.memberId = randomUUID();
  f.issued[1] = token();
  await expect(f.client.open(old)).rejects.toThrow('CLOUD_UNAVAILABLE');
  expect((await f.store.get(old.workspaceId))?.memberId).toBe(old.expectedMemberId);
  await f.client.open(f.input(1));
  expect((await f.store.get(old.workspaceId))?.memberId).toBe(f.input(1).expectedMemberId);
  await f.client.account({ action: 'logout', accountId: f.account.id });
  expect(await f.store.list()).toEqual([]);
});

it('reports every team connection that a sign-out, an expired session or a new membership takes away', async () => {
  const f = fixture();
  const changed = vi.fn();
  await f.client.account(f.login);
  await f.client.open(f.input(0));
  await f.client.open(f.input(1));
  f.store.watch(changed);
  f.teams[1]!.memberId = randomUUID();
  f.issued[1] = token();
  await f.client.open(f.input(1));
  expect(changed.mock.calls).toEqual([[f.teams[1]!.workspaceId]]);
  changed.mockClear();
  f.fetcher.mockResolvedValueOnce(Response.json({}, { status: 401 }));
  expect(await f.client.account({ action: 'current' })).toBeNull();
  expect(changed.mock.calls.flat().sort()).toEqual(f.teams.map(team => team.workspaceId).sort());
  changed.mockClear();
  await f.client.account(f.login);
  expect(changed).not.toHaveBeenCalled();
  await f.client.open(f.input(0));
  changed.mockClear();
  await f.client.account({ action: 'logout', accountId: f.account.id });
  expect(changed.mock.calls).toEqual([[f.teams[0]!.workspaceId]]);
});
