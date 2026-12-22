import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { CloudAccountClient } from '../../src/main/cloud-account-client';
import { PersonalAccountClient } from '../../src/main/personal-account';
import { TeamConnectionStore } from '../../src/main/team-connection-store';

const origin = 'https://accounts.example.test';
const token = () => randomBytes(32).toString('base64url');
const later = () => new Date(Date.now() + 900_000).toISOString();
const folders: string[] = [];
afterEach(() => { for (const dir of folders.splice(0)) rmSync(dir, { recursive: true, force: true }); });

type Reply = Response | object;
/** One signed-in account. Every GitHub route answers with the next queued reply. */
async function fixture() {
  const dir = mkdtempSync(join(tmpdir(), 'branchloom-github-'));
  folders.push(dir);
  const secure = {
    isAsyncEncryptionAvailable: async () => true,
    encryptStringAsync: async (value: string) => Buffer.from(Buffer.from(value).toString('base64')),
    decryptStringAsync: async (bytes: Buffer) => ({ result: Buffer.from(bytes.toString(), 'base64').toString(), shouldReEncrypt: false }),
  };
  const secret = token();
  const account = { id: randomUUID(), username: 'test_user', displayName: 'Sam', revision: 1, picture: null };
  const team = { workspaceId: randomUUID(), memberId: randomUUID(), displayName: 'Sam', role: 'developer', workspaceName: 'Studio',
    projects: [{ id: randomUUID(), name: 'Game' }] };
  const replies: Reply[] = [];
  const fetcher = vi.fn(async (url: string, options: RequestInit) => {
    const route = url.slice((origin + '/cloud/identity/').length);
    if (route === 'login') return Response.json({ account, teams: [team], expiresAt: later(), credential: secret });
    expect(new Headers(options.headers).get('authorization')).toBe('Bearer ' + secret);
    const reply = replies.shift();
    if (!reply) throw Error('Unexpected request: ' + route);
    return reply instanceof Response ? reply : Response.json(reply);
  });
  const request = fetcher as unknown as typeof fetch;
  const store = new TeamConnectionStore(dir, secure);
  const client = new PersonalAccountClient(dir, secure, origin, store, new CloudAccountClient(store, origin, request, () => false), request);
  await client.account({ action: 'login', username: account.username, password: token() });
  fetcher.mockClear();
  const sent = () => fetcher.mock.calls.map(([url, options]) => [options.method, url.slice((origin + '/cloud/identity/').length),
    options.body ? JSON.parse(String(options.body)) : null]);
  return { client, account, team, secret, fetcher, replies, sent, accountId: account.id };
}

const connection = { id: '583231', login: 'octo-sam', connectedAt: new Date(1_790_000_000_000).toISOString() };

it('shows the confirmed GitHub account and only its public fields', async () => {
  const { client, replies, sent, accountId } = await fixture();
  replies.push({ available: true, connection: null }, { available: true, connection: { ...connection, email: 'sam@example.test' }, note: 'x' });
  expect(await client.github({ action: 'status', accountId })).toEqual({ action: 'status', available: true, connection: null });
  expect(await client.github({ action: 'status', accountId })).toEqual({ action: 'status', available: true, connection });
  expect(sent()).toEqual([['GET', 'github', null], ['GET', 'github', null]]);
});

it('treats a service without this step as unavailable, not as an error', async () => {
  const { client, replies, accountId } = await fixture();
  replies.push(Response.json({}, { status: 404 }), { available: false, connection: null });
  for (let i = 0; i < 2; i++)
    expect(await client.github({ action: 'status', accountId })).toEqual({ action: 'status', available: false, connection: null });
});

it('rejects a status that does not describe one plausible GitHub account', async () => {
  const { client, replies, accountId, secret } = await fixture();
  for (const reply of [{}, { available: 'yes', connection: null }, { available: true }, { available: true, connection: [] },
    { available: true, connection: { ...connection, id: '0' } }, { available: true, connection: { ...connection, id: 583231 } },
    { available: true, connection: { ...connection, login: 'not a login' } }, { available: true, connection: { ...connection, login: '-sam' } },
    { available: true, connection: { ...connection, connectedAt: 'yesterday' } },
    { available: true, connection: { ...connection, login: secret.replace(/[^A-Za-z0-9]/g, 'a').slice(0, 45) } }]) {
    replies.push(reply);
    await expect(client.github({ action: 'status', accountId })).rejects.toThrow('CLOUD_UNAVAILABLE');
  }
});

it('hands out the short code for GitHub, never a link from the service', async () => {
  const { client, replies, sent, accountId } = await fixture();
  const attemptId = randomUUID(), expiresAt = later();
  const started = { attemptId, userCode: 'WDJB-MJHT', verificationUri: 'https://github.com/login/device', expiresAt, interval: 5 };
  replies.push({ ...started, deviceCode: 'never-forwarded' });
  expect(await client.github({ action: 'start', accountId })).toEqual({ action: 'start', attemptId, userCode: 'WDJB-MJHT', expiresAt, interval: 5 });
  expect(sent()).toEqual([['POST', 'github/start', {}]]);
  for (const change of [{ verificationUri: 'https://github.example.test/login/device' }, { userCode: 'wdjb-mjht' }, { userCode: 'WDJB MJHT' },
    { attemptId: 'first' }, { interval: 0 }, { interval: 1000 }, { interval: 5.5 }, { expiresAt: new Date(Date.now() - 1).toISOString() }]) {
    replies.push({ ...started, ...change });
    await expect(client.github({ action: 'start', accountId })).rejects.toThrow('CLOUD_UNAVAILABLE');
  }
});

it('follows an attempt until GitHub confirms, refuses or lets it expire', async () => {
  const { client, replies, sent, accountId } = await fixture();
  const attemptId = randomUUID();
  const check = () => client.github({ action: 'check', accountId, attemptId });
  replies.push({ state: 'pending', retryAfter: 4 }, { state: 'connected', connection }, { state: 'denied' }, { state: 'expired' });
  expect(await check()).toEqual({ action: 'check', state: 'pending', retryAfter: 4 });
  expect(await check()).toEqual({ action: 'check', state: 'connected', connection });
  expect(await check()).toEqual({ action: 'check', state: 'denied' });
  expect(await check()).toEqual({ action: 'check', state: 'expired' });
  expect(sent()).toEqual(Array(4).fill(['POST', 'github/check', { attemptId }]));
  for (const reply of [{}, { state: 'done' }, { state: 'pending' }, { state: 'pending', retryAfter: 0 }, { state: 'connected' }, { state: 'connected', connection: null }]) {
    replies.push(reply);
    await expect(check()).rejects.toThrow('CLOUD_UNAVAILABLE');
  }
});

it('cancels exactly one attempt and disconnects exactly the account that was shown', async () => {
  const { client, replies, sent, accountId } = await fixture();
  const attemptId = randomUUID();
  replies.push({ ok: true }, { available: true, connection: null });
  expect(await client.github({ action: 'cancel', accountId, attemptId })).toEqual({ action: 'cancel' });
  expect(await client.github({ action: 'disconnect', accountId, githubId: connection.id }))
    .toEqual({ action: 'disconnect', available: true, connection: null });
  expect(sent()).toEqual([['POST', 'github/cancel', { attemptId }], ['POST', 'github/disconnect', { githubId: connection.id }]]);
  // A different connection after the request means that somebody else changed it meanwhile.
  replies.push({ available: true, connection }, {});
  await expect(client.github({ action: 'disconnect', accountId, githubId: connection.id })).rejects.toThrow('CLOUD_UNAVAILABLE');
  await expect(client.github({ action: 'cancel', accountId, attemptId })).rejects.toThrow('CLOUD_UNAVAILABLE');
});

it('names the known conflicts and forwards nothing else from a refusal', async () => {
  const { client, replies, accountId } = await fixture();
  const refuse = (detail: object) => Response.json({ error: 'Access denied', ...detail }, { status: 409 });
  const attemptId = randomUUID();
  replies.push(refuse({ githubIssue: 'githubConnected' }), refuse({ githubIssue: 'githubInUse' }), refuse({ githubIssue: 'githubInUse', by: 'Mia' }),
    refuse({ githubIssue: 'other' }), refuse({}));
  await expect(client.github({ action: 'start', accountId })).rejects.toThrow(/^CLOUD_GITHUB_CONNECTED$/);
  await expect(client.github({ action: 'check', accountId, attemptId })).rejects.toThrow(/^CLOUD_GITHUB_TAKEN$/);
  for (let i = 0; i < 3; i++) await expect(client.github({ action: 'check', accountId, attemptId })).rejects.toThrow(/^CLOUD_CONFLICT$/);
  replies.push(Response.json({}, { status: 404 }), Response.json({}, { status: 429 }), Response.json({}, { status: 503 }), Response.json({}, { status: 401 }));
  await expect(client.github({ action: 'start', accountId })).rejects.toThrow('CLOUD_UPDATE');
  await expect(client.github({ action: 'start', accountId })).rejects.toThrow('CLOUD_LIMIT');
  await expect(client.github({ action: 'start', accountId })).rejects.toThrow('CLOUD_UNAVAILABLE');
  await expect(client.github({ action: 'start', accountId })).rejects.toThrow('CLOUD_EXPIRED');
});

it('sends nothing for another account or an invalid request', async () => {
  const { client, fetcher, accountId } = await fixture();
  await expect(client.github({ action: 'status', accountId: randomUUID() })).rejects.toThrow('CLOUD_CONFLICT');
  for (const input of [{ action: 'check', accountId, attemptId: 'x' }, { action: 'cancel', accountId }, { action: 'disconnect', accountId, githubId: '007' },
    { action: 'transfer', accountId }]) await expect(client.github(input as never)).rejects.toThrow('CLOUD_INVALID');
  await expect(client.github(undefined as never)).rejects.toThrow('CLOUD_CONFLICT');
  expect(fetcher).not.toHaveBeenCalled();
});

it('keeps planning only and paused code access apart in the team directory', async () => {
  const { client, account, team, replies } = await fixture();
  const current = (change: object) => {
    replies.push({ account, teams: [{ ...team, ...change }] });
    return client.account({ action: 'current' });
  };
  expect((await current({}))!.teams).toEqual([team]);
  expect((await current({ planningOnly: true }))!.teams).toEqual([{ ...team, planningOnly: true }]);
  expect((await current({ codePaused: true }))!.teams).toEqual([{ ...team, codePaused: true }]);
  expect((await current({ role: 'admin', codePaused: true }))!.teams).toEqual([{ ...team, role: 'admin', codePaused: true }]);
  for (const change of [{ planningOnly: false }, { codePaused: 'yes' }, { planningOnly: true, codePaused: true }, { role: 'admin', planningOnly: true },
    { role: 'owner', codePaused: true }]) await expect(current(change)).rejects.toThrow('CLOUD_UNAVAILABLE');
});

it('shows the role and the GitHub condition of an invitation before joining', async () => {
  const { client, team, replies, accountId } = await fixture();
  const code = 'WXYZ-0123-4567-89AB';
  const preview = { workspaceId: team.workspaceId, workspaceName: 'Studio', projectName: 'Game', role: 'developer', expiresAt: later(), previewToken: token() };
  const inspect = (change: object) => { replies.push({ ...preview, ...change }); return client.inspect(accountId, code); };
  expect(await inspect({})).not.toHaveProperty('githubRequired');
  expect(await inspect({ githubRequired: true })).toMatchObject({ role: 'developer', githubRequired: true });
  expect(await inspect({ planningOnly: true, githubRequired: false })).toMatchObject({ role: 'developer', planningOnly: true, githubRequired: false });
  for (const change of [{ planningOnly: false }, { role: 'admin', planningOnly: true }, { githubRequired: 'no' }])
    await expect(inspect(change)).rejects.toThrow('CLOUD_INVALID');
});

it('explains a missing GitHub account and never accepts a wider role than shown', async () => {
  const { client, account, team, replies, accountId } = await fixture();
  const code = 'WXYZ-0123-4567-89AB';
  const invite = async () => {
    replies.push({ workspaceId: team.workspaceId, workspaceName: 'Studio', projectName: 'Game', role: 'developer', planningOnly: true,
      githubRequired: true, expiresAt: later(), previewToken: token() });
    const { previewId } = await client.inspect(accountId, code) as { previewId: string };
    return client.account({ action: 'accept', accountId, previewId, displayName: 'Sam', sharePicture: false });
  };
  replies.length = 0;
  const denied = Response.json({ error: 'Access denied', inviteIssue: 'githubRequired' }, { status: 409 });
  const other = Response.json({ error: 'Access denied', inviteIssue: 'full' }, { status: 409 });
  const queue = (reply: Reply) => { const push = invite(); replies.push(reply); return push; };
  await expect(queue(denied)).rejects.toThrow(/^CLOUD_INVITE_GITHUB$/);
  await expect(queue(other)).rejects.toThrow(/^CLOUD_CONFLICT$/);
  await expect(queue({ account, teams: [team] })).rejects.toThrow('CLOUD_UNAVAILABLE');
  expect((await queue({ account, teams: [{ ...team, planningOnly: true }] }))!.teams[0]).toMatchObject({ planningOnly: true });
});
