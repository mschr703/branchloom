import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { githubFromDevice } from '../../src/main/project-github-device';
import { githubCliWithConfig, type GitHubTransport } from '../../src/main/project-github-transport';
import { ProjectGitHub } from '../../src/main/project-github';

const wait = vi.hoisted(() => vi.fn(async (_ms: number) => undefined));
vi.mock('node:timers/promises', () => ({ setTimeout: wait }));

const clientId = 'Iv1.' + 'a'.repeat(16);
const challenge = {
  user_code: 'EXAM-PLE1', device_code: 'a'.repeat(40),
  verification_uri: 'https://github.com/login/device', interval: 5, expires_in: 900,
};
const success = { token_type: 'bearer', access_token: 'ghu_' + 't'.repeat(36), expires_in: 60 };
const actor = { login: 'sample-dev', id: 33, type: 'User' };
const result = { login: actor.login, id: '33' };

function setup(replies: unknown[]) {
  const showCode = vi.fn(async (_code: string) => true);
  const openDevice = vi.fn(async (_url: string) => undefined);
  const controller = new AbortController();
  const options = { clientId, showCode, openDevice, signal: controller.signal };
  const fetch = vi.fn(async (_url: string, _args: RequestInit) => {
    if (!replies.length) throw new Error('Unexpected request');
    return Response.json(replies.shift());
  });
  vi.stubGlobal('fetch', fetch);
  return { api: githubFromDevice(options), fetch, options, openDevice, showCode, controller };
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  wait.mockReset().mockImplementation(async ms => { vi.setSystemTime(Date.now() + ms); });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('device login', () => {
  it('only starts after a click, polls at the required interval and never stores or requests refresh permissions', async () => {
    const { api, showCode, openDevice, fetch, options } = setup([
      challenge, { error: 'authorization_pending' }, { error: 'slow_down' },
      { ...success, refresh_token: 'private value' }, actor,
    ]);
    await expect(api.currentUser()).rejects.toThrow();
    expect(fetch).not.toHaveBeenCalled();
    await api.login();
    expect(showCode).toHaveBeenCalledWith(challenge.user_code);
    expect(openDevice).toHaveBeenCalledWith('https://github.com/login/device');
    expect(wait.mock.calls.map(args => args[0])).toEqual([5000, 5000, 10000]);
    const [start, poll] = fetch.mock.calls;
    expect(start?.[0]).toBe('https://github.com/login/device/code');
    expect(start?.[1]).toMatchObject({ method: 'POST', redirect: 'error' });
    expect(Object.fromEntries(start?.[1].body as URLSearchParams)).toEqual({ client_id: clientId });
    expect(poll?.[0]).toBe('https://github.com/login/oauth/access_token');
    expect(Object.fromEntries(poll?.[1].body as URLSearchParams)).toEqual({
      client_id: clientId, device_code: challenge.device_code, grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
    });
    expect(await api.currentUser()).toEqual(result);
    expect(fetch.mock.calls[4]?.[1].headers).toMatchObject({ Authorization: 'Bearer ' + success.access_token });
    expect(JSON.stringify(api)).not.toContain('private value');
    expect(JSON.stringify(api)).not.toContain(success.access_token);
    await expect(githubFromDevice(options).currentUser()).rejects.toThrow();
    vi.setSystemTime(Date.now() + 61_000);
    await expect(api.currentUser()).rejects.toThrow();
    expect(fetch).toHaveBeenCalledTimes(5);
  });

  it('invalidates an in-memory credential when the local session ends', async () => {
    const { api, controller, fetch } = setup([challenge, success, actor]);
    await api.login();
    expect(await api.currentUser()).toEqual(result);
    controller.abort();
    await expect(api.currentUser()).rejects.toThrow();
    await expect(api.login()).rejects.toThrow();
    expect(fetch).toHaveBeenCalledTimes(3);
  });

  it('cancels without opening a browser on dismissal or late consent', async () => {
    const { api, showCode, openDevice, fetch } = setup([challenge, challenge]);
    showCode.mockResolvedValueOnce(false);
    await expect(api.login()).rejects.toThrow();
    showCode.mockImplementationOnce(async () => { vi.setSystemTime(Date.now() + 901_000); return true; });
    await expect(api.login()).rejects.toThrow();
    expect(openDevice).not.toHaveBeenCalled();
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('refuses redirects, invalid client identifiers and malformed verification challenges', async () => {
    const { api, options, openDevice, showCode, fetch } = setup([
      { ...challenge, verification_uri: 'https://github.com/login/device?other=1' },
      { ...challenge, user_code: 'secret' }, { ...challenge, interval: 0 },
    ]);
    expect(() => githubFromDevice({ ...options, clientId: 'invalid' })).toThrow();
    for (let i = 0; i < 3; i++) await expect(api.login()).rejects.toThrow();
    expect(showCode).not.toHaveBeenCalled();
    expect(openDevice).not.toHaveBeenCalled();
    expect(fetch).toHaveBeenCalledTimes(3);
  });

  it('denial, timeout or wrong token never causes a fallback to an unrelated CLI account', async () => {
    const { api, fetch } = setup([
      challenge, { error: 'access_denied', error_description: 'private error text' },
      { ...challenge, expires_in: 4 }, challenge, { ...success, access_token: 'unexpected' },
    ]);
    for (let i = 0; i < 3; i++) {
      await expect(api.login()).rejects.toThrow('GitHub-Anmeldung abgebrochen oder abgelaufen.');
      await expect(api.currentUser()).rejects.toThrow();
    }
    expect(fetch).toHaveBeenCalledTimes(5);
  });

  it('blocks duplicate login attempts and aborts polling on logout', async () => {
    const { api, controller, fetch } = setup([challenge]);
    wait.mockImplementationOnce(async () => { controller.abort(); });
    const first = api.login();
    await expect(api.login()).rejects.toThrow();
    await expect(first).rejects.toThrow();
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('requires the Git CLI to be signed in as the GitHub App user before checkout', async () => {
    const cli: GitHubTransport = async () => ({ status: 200, body: actor });
    const api = new ProjectGitHub(cli, cli);
    await api.verifyCheckoutIdentity(result);
    await expect(api.verifyCheckoutIdentity({ ...result, id: '77' })).rejects.toThrow();
    await expect(api.verifyCheckoutIdentity({ ...result, login: 'other' })).rejects.toThrow();
    expect(() => githubCliWithConfig('relative/path')).toThrow();
  });
});
