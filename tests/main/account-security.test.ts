import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { PersonalAccountClient } from '../../src/main/personal-account';
import { CloudAccountClient } from '../../src/main/cloud-account-client';
import { TeamConnectionStore } from '../../src/main/team-connection-store';

const folders: string[] = [];
const random = () => randomBytes(32).toString('base64url');
const origin = 'https://identity.example.test';
const url = origin + '/cloud/identity/';
afterEach(() => {
  for (const dir of folders.splice(0)) rmSync(dir, { recursive: true, force: true });
});

async function setup() {
  const folder = mkdtempSync(join(tmpdir(), 'branchloom-sessions-'));
  folders.push(folder);
  const secure = {
    isAsyncEncryptionAvailable: async () => true,
    encryptStringAsync: vi.fn(async (value: string) => Buffer.from(Buffer.from(value).toString('base64'))),
    decryptStringAsync: async (bytes: Buffer) => ({ result: Buffer.from(bytes.toString(), 'base64').toString(), shouldReEncrypt: false }),
  };
  const id = randomUUID(), credential = random();
  const account = { username: 'test_user', displayName: 'Sample', id, revision: 1, picture: null };
  const lastUsedAt = new Date().toISOString();
  const expiresAt = new Date(Date.now() + 60 * 60 * 1000).toISOString();
  const current = { id: randomUUID(), current: true, createdAt: null, lastUsedAt, expiresAt };
  const other = { ...current, id: randomUUID(), current: false, createdAt: lastUsedAt };
  const fetcher = vi.fn(async (_url: string, _args: RequestInit) => Response.json({ ok: true }));
  fetcher.mockResolvedValueOnce(Response.json({ account, teams: [], credential, expiresAt }));
  const request = fetcher as unknown as typeof fetch;
  const store = new TeamConnectionStore(folder, secure);
  const accounts = new CloudAccountClient(store, origin, request);
  const open = (address = origin) => new PersonalAccountClient(folder, secure, address, store, accounts, request);
  const client = open();
  const currentPassword = random(), newPassword = random();
  await client.account({ action: 'login', username: account.username, password: currentPassword });
  fetcher.mockClear();
  return { client, id, credential, current, other, fetcher, open, store, secure,
    update: { accountId: id, currentPassword, newPassword } };
}

it('uses the pinned identity origin, returns only public handles, and never saves passwords or team sessions', async () => {
  const { client, id, credential, current, other, fetcher, secure, store, update } = await setup();
  fetcher.mockResolvedValueOnce(Response.json({ credential, sessions: [{ ...current, token: credential }, { ...other, private: random() }] }));
  expect(await client.sessions(id)).toEqual([current, other]);
  const extra = { ...update, origin: 'https://other.invalid', workspaceId: randomUUID(), sessionId: other.id };
  await client.revoke(extra);
  await client.password(extra);
  expect(fetcher.mock.calls.map(([endpoint, options]) => [endpoint, options.method, options.body && JSON.parse(String(options.body))])).toEqual([
    [url + 'sessions', 'GET', undefined],
    [url + 'sessions/revoke', 'POST', { sessionId: other.id }],
    [url + 'password', 'POST', { currentPassword: update.currentPassword, newPassword: update.newPassword }],
  ]);
  for (const [, options] of fetcher.mock.calls) {
    expect(options).toMatchObject({ credentials: 'omit', redirect: 'error' });
    expect(new Headers(options.headers).get('authorization')).toBe('Bearer ' + credential);
  }
  expect(secure.encryptStringAsync).toHaveBeenCalledOnce();
  const sealed = secure.encryptStringAsync.mock.calls[0]![0];
  expect(sealed).not.toContain(update.currentPassword);
  expect(sealed).not.toContain(update.newPassword);
  expect(await store.list()).toEqual([]);
});

it('checks the saved identity, handle, Unicode length and distinct password before any request', async () => {
  const { client, id, other, fetcher, open, update } = await setup();
  await expect(open('https://different.example.test').sessions(id)).rejects.toThrow('CLOUD_UNAVAILABLE');
  await expect(client.sessions(randomUUID())).rejects.toThrow('CLOUD_CONFLICT');
  await expect(client.revoke({ accountId: randomUUID(), sessionId: other.id })).rejects.toThrow('CLOUD_CONFLICT');
  await expect(client.password({ ...update, accountId: randomUUID() })).rejects.toThrow('CLOUD_CONFLICT');
  await expect(client.revoke({ accountId: id, sessionId: random() })).rejects.toThrow('CLOUD_INVALID');
  for (const newPassword of [update.currentPassword, '', ' '.repeat(24), '𐍈'.repeat(14), 'a'.repeat(129), random() + '\uD800']) {
    await expect(client.password({ ...update, newPassword })).rejects.toThrow('CLOUD_INVALID');
  }
  expect(fetcher).not.toHaveBeenCalled();
  await client.password({ ...update, newPassword: '𐍈'.repeat(128) });
  expect(fetcher).toHaveBeenCalledOnce();
});

it('refuses ambiguous handles, unverified confirmations and status failures without echoing private error data', async () => {
  const { client, id, current, other, fetcher, update, credential } = await setup();
  const revoke = () => client.revoke({ accountId: id, sessionId: other.id });
  for (const sessions of [[], [other], [current, { ...other, current: true }], [current, { ...other, id: current.id.toUpperCase() }],
    [{ ...current, current: 1 }], [{ ...current, lastUsedAt: 'never' }], [{ ...current, id: credential }],
    [current, ...Array.from({ length: 8 }, () => ({ ...other, id: randomUUID() }))]]) {
    fetcher.mockResolvedValueOnce(Response.json({ sessions }));
    await expect(client.sessions(id)).rejects.toThrow(/^CLOUD_UNAVAILABLE$/);
  }
  fetcher.mockResolvedValueOnce(Response.json({ ok: 1 }));
  await expect(revoke()).rejects.toThrow(/^CLOUD_UNAVAILABLE$/);
  fetcher.mockResolvedValueOnce(Response.json({ ok: false }));
  await expect(client.password(update)).rejects.toThrow(/^CLOUD_UNAVAILABLE$/);
  for (const [status, code, action] of [
    [401, 'CLOUD_EXPIRED', () => client.sessions(id)],
    [404, 'CLOUD_UPDATE', () => client.sessions(id)],
    [429, 'CLOUD_LIMIT', revoke],
    [404, 'CLOUD_DEVICE', revoke],
    [409, 'CLOUD_DEVICE', () => client.revoke({ accountId: id, sessionId: current.id })],
    [409, 'CLOUD_CONFLICT', () => client.password(update)],
    [422, 'CLOUD_PASSWORD', () => client.password(update)],
  ] as const) {
    fetcher.mockResolvedValueOnce(Response.json({ credential, ...update }, { status }));
    await expect(action()).rejects.toMatchObject({ message: code });
  }
  fetcher.mockRejectedValueOnce(new Error(credential));
  await expect(client.password(update)).rejects.toThrow(/^CLOUD_UNAVAILABLE$/);
});

it('serializes account changes and blocks queued operations after sign-out', async () => {
  const { client, id, current, fetcher, update } = await setup();
  let resolve!: (response: Response) => void;
  fetcher.mockImplementationOnce(() => new Promise<Response>(done => { resolve = done; }));
  const list = client.sessions(id);
  const logout = client.account({ action: 'logout', accountId: id });
  const queued = expect(client.password(update)).rejects.toThrow('CLOUD_CONFLICT');
  await vi.waitFor(() => expect(fetcher).toHaveBeenCalledOnce());
  resolve(Response.json({ sessions: [current] }));
  await expect(list).resolves.toEqual([current]);
  await expect(logout).resolves.toBeNull();
  await queued;
  expect(fetcher.mock.calls.map(([endpoint]) => endpoint)).toEqual([url + 'sessions', url + 'logout']);
});

it('binds MFA changes to the signed-in account and projects only the required fields', async () => {
  const { client, id: accountId, credential, fetcher, secure, update } = await setup();
  const currentPassword = update.currentPassword, totp = '034567';
  const secret = 'BASE'.repeat(8), expiresAt = new Date(Date.now() + 300000).toISOString();
  const backupCode = 'BLM1.' + random();
  fetcher.mockResolvedValueOnce(Response.json({ enabled: false, setupAvailable: true, credential }));
  expect(await client.mfa({ action: 'status', accountId })).toEqual({ action: 'status', enabled: false, setupAvailable: true });
  const start = { action: 'setup' as const, accountId, currentPassword, credential: random(), extra: true };
  fetcher.mockResolvedValueOnce(Response.json({ secret, expiresAt, otpauthUri: credential }));
  expect(await client.mfa(start)).toEqual({ action: 'setup', secret, expiresAt });
  fetcher.mockResolvedValueOnce(Response.json({ ok: true, backupCode, credential }));
  expect(await client.mfa({ action: 'confirm', accountId, currentPassword, totp })).toEqual({ action: 'confirm', backupCode });
  await client.password({ ...update, totp });
  await client.mfa({ action: 'disable', accountId, currentPassword, totp });
  expect(fetcher.mock.calls.map(([endpoint, options]) => [endpoint.slice(url.length), options.method,
    options.body && JSON.parse(String(options.body))])).toEqual([
    ['mfa', 'GET', undefined], ['mfa/setup', 'POST', { currentPassword }],
    ['mfa/confirm', 'POST', { currentPassword, totp }],
    ['password', 'POST', { currentPassword, newPassword: update.newPassword, totp }],
    ['mfa/disable', 'POST', { currentPassword, totp }],
  ]);
  for (const [endpoint, options] of fetcher.mock.calls) {
    expect(endpoint.startsWith(url)).toBe(true);
    expect(options).toMatchObject({ credentials: 'omit', redirect: 'error' });
    expect(new Headers(options.headers).get('authorization')).toBe('Bearer ' + credential);
  }
  expect(secure.encryptStringAsync).toHaveBeenCalledOnce();
  for (const value of [secret, backupCode, totp, currentPassword]) expect(secure.encryptStringAsync.mock.calls[0]![0]).not.toContain(value);
});

it('rejects expired setup, invalid factor input and stale identities without exposing errors or clearing the session', async () => {
  const { client, id: accountId, fetcher, update, credential } = await setup();
  const currentPassword = update.currentPassword;
  const input = { accountId, action: 'confirm' as const, currentPassword, totp: '123456' };
  await expect(client.mfa({ ...input, accountId: randomUUID() })).rejects.toThrow('CLOUD_CONFLICT');
  await expect(client.mfa({ action: 'reset', username: 'test_user', password: currentPassword, backupCode: 'BLM1.' + random() })).rejects.toThrow('CLOUD_CONFLICT');
  for (const totp of ['00000', ' 00000', '0'.repeat(7), '123456\n', '00 123']) {
    await expect(client.mfa({ ...input, totp })).rejects.toThrow('CLOUD_INVALID');
    await expect(client.password({ ...update, totp })).rejects.toThrow('CLOUD_INVALID');
  }
  expect(fetcher).not.toHaveBeenCalled();
  for (const answer of [{ secret: credential }, { secret: 'A'.repeat(32), expiresAt: new Date(0).toISOString() }]) {
    fetcher.mockResolvedValueOnce(Response.json(answer));
    await expect(client.mfa({ ...input, action: 'setup' })).rejects.toThrow(/^CLOUD_UNAVAILABLE$/);
  }
  fetcher.mockResolvedValueOnce(Response.json({ ok: true, backupCode: credential }));
  await expect(client.mfa(input)).rejects.toThrow(/^CLOUD_UNAVAILABLE$/);
  fetcher.mockResolvedValueOnce(Response.json({ error: credential }, { status: 401 }));
  await expect(client.mfa(input)).rejects.toThrow(/^CLOUD_FACTOR$/);
  fetcher.mockResolvedValueOnce(Response.json({ mfaRequired: true }, { status: 401 }));
  await expect(client.password(update)).rejects.toThrow(/^CLOUD_MFA$/);
  await client.password({ ...update, totp: '123456' });
});

it('recognizes a bounded sign-in challenge, sends a recovery code without a session and demands fresh sign-in', async () => {
  const { client, id: accountId, fetcher, secure, credential, update } = await setup();
  await client.account({ action: 'logout', accountId });
  const input = { username: 'test_user', password: update.currentPassword };
  fetcher.mockClear();
  const login = { action: 'login' as const, ...input };
  for (const mfaRequired of ['true', true]) {
    fetcher.mockResolvedValueOnce(Response.json({ mfaRequired, message: credential }, { status: 401 }));
    await expect(client.account(login)).rejects.toThrow(mfaRequired === true ? /^CLOUD_MFA$/ : /^CLOUD_INVALID$/);
  }
  fetcher.mockResolvedValueOnce(Response.json({ mfaRequired: true, message: 'A'.repeat(4096) }, { status: 401 }));
  await expect(client.account(login)).rejects.toThrow(/^CLOUD_INVALID$/);
  const backupCode = 'BLM1.' + random();
  await expect(client.mfa({ action: 'reset', ...input, backupCode: 'wrong' })).rejects.toThrow('CLOUD_INVALID');
  await client.mfa({ action: 'reset', ...input, backupCode });
  expect(fetcher.mock.calls[3]![0]).toBe(url + 'mfa/reset');
  const options = fetcher.mock.calls[3]![1];
  expect(new Headers(options.headers).has('authorization')).toBe(false);
  expect(JSON.parse(String(options.body))).toEqual({ ...input, backupCode });
  expect(await client.account({ action: 'current' })).toBeNull();
  expect(secure.encryptStringAsync).toHaveBeenCalledOnce();
  fetcher.mockResolvedValueOnce(Response.json({ error: credential }, { status: 401 }));
  await expect(client.account({ ...login, totp: '021456' })).rejects.toThrow(/^CLOUD_INVALID$/);
  expect(JSON.parse(String(fetcher.mock.calls.at(-1)![1].body))).toEqual({ ...input, totp: '021456' });
});
