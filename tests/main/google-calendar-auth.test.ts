import { createHash } from 'node:crypto';
import { get } from 'node:http';
import { describe, expect, it, vi } from 'vitest';
import { GoogleCalendarAuth, isGoogleClientId } from '../../src/main/google-calendar-auth';

const clientId = '123-synthetic.apps.googleusercontent.com';
const calendar = 'https://www.googleapis.com/auth/calendar.app.created';
const token = { access_token: 'synthetic+/token=', token_type: 'Bearer', expires_in: 600, scope: calendar + ' openid' };

// Only the app's ephemeral loopback listener uses real HTTP. All provider requests are mocked.
function visit(target: URL, host = target.host) {
  return new Promise<{ status?: number; body: string; cache?: string }>((resolve, reject) => {
    get({ hostname: '127.0.0.1', port: target.port, path: target.pathname + target.search, headers: { Host: host }, agent: false },
      response => {
        let body = '';
        response.setEncoding('utf8');
        response.on('data', chunk => { body += chunk; });
        response.on('end', () => resolve({ status: response.statusCode, cache: response.headers['cache-control'], body }));
        response.on('error', reject);
      }).on('error', reject);
  });
}

function fixture(browser: (target: URL) => Promise<unknown> = visit) {
  const request = vi.fn<typeof fetch>();
  const open = vi.fn(async (url: string) => {
    const params = new URL(url).searchParams;
    const uri = params.get('redirect_uri')!;
    if (!/^http:\/\/127\.0\.0\.1:\d+\/$/.test(uri)) throw new Error('Expected loopback');
    const target = new URL(uri);
    target.searchParams.set('state', params.get('state')!);
    target.searchParams.set('code', 'synthetic/code');
    await browser(target);
  });
  const auth = new GoogleCalendarAuth(clientId, open, request);
  return { request, open, auth, connect: (signal = new AbortController().signal) => auth.connect(signal) };
}

describe('Google Calendar desktop authorization', () => {
  it('only accepts a bounded public client ID under the Google suffix', async () => {
    expect(isGoogleClientId(clientId)).toBe(true);
    for (const bad of [null, '', clientId + '.example', 'https://' + clientId, 'x&' + clientId, 'x'.repeat(200) + clientId])
      expect(isGoogleClientId(bad)).toBe(false);
    const { open, request } = fixture();
    await expect(new GoogleCalendarAuth('', open, request).connect(new AbortController().signal))
      .rejects.toMatchObject({ code: 'unavailable' });
    expect(open).not.toHaveBeenCalled();
    expect(request).not.toHaveBeenCalled();
  });

  it('binds the code to the local redirect and S256 verifier and returns only a short-lived session', async () => {
    const { open, request, connect } = fixture();
    request.mockResolvedValueOnce(Response.json({ ...token, refresh_token: 'discard-me', id_token: 'unused' }))
      .mockResolvedValueOnce(Response.json({ sub: 'synthetic-subject', email: 'unused@example.invalid' }));
    const before = Date.now();
    const session = await connect();
    expect(session).toEqual({ accessToken: token.access_token, subject: 'synthetic-subject', expiresAt: expect.any(Number) });
    expect(session.expiresAt).toBeGreaterThanOrEqual(before + 600_000);
    expect(session.expiresAt).toBeLessThanOrEqual(Date.now() + 600_000);
    const url = new URL(open.mock.calls[0]![0]);
    expect(url.origin + url.pathname).toBe('https://accounts.google.com/o/oauth2/v2/auth');
    expect(request.mock.calls.map(([url]) => url)).toEqual([
      'https://oauth2.googleapis.com/token', 'https://openidconnect.googleapis.com/v1/userinfo',
    ]);
    const exchange = request.mock.calls[0]![1]!;
    expect(exchange).toMatchObject({ method: 'POST', redirect: 'error', credentials: 'omit' });
    const form = exchange.body as URLSearchParams;
    const verifier = form.get('code_verifier')!;
    expect(verifier).toMatch(/^[a-zA-Z0-9_-]{43,128}$/);
    const redirect_uri = url.searchParams.get('redirect_uri');
    expect(Object.fromEntries(form)).toEqual({
      client_id: clientId, grant_type: 'authorization_code', code: 'synthetic/code', code_verifier: verifier, redirect_uri,
    });
    expect(Object.fromEntries(url.searchParams)).toEqual({
      client_id: clientId, redirect_uri, response_type: 'code', access_type: 'online', prompt: 'select_account',
      scope: 'openid ' + calendar, state: expect.stringMatching(/^[a-zA-Z0-9_-]{43}$/), code_challenge_method: 'S256',
      code_challenge: createHash('sha256').update(verifier).digest('base64url'),
    });
    expect(request.mock.calls[1]![1]).toMatchObject({
      method: 'GET', redirect: 'error', headers: { Authorization: 'Bearer ' + token.access_token },
    });
  });

  it('ignores callbacks with a foreign host, wrong path or mismatched or duplicate state', async () => {
    const replies: Awaited<ReturnType<typeof visit>>[] = [];
    const { request, connect, open } = fixture(async target => {
      replies.push(await visit(target, 'example.invalid'));
      replies.push(await visit(new URL('/other' + target.search, target)));
      replies.push(await visit(new URL('/?state=wrong&code=wrong', target)));
      replies.push(await visit(new URL(target.href + '&state=wrong')));
      replies.push(await visit(target));
    });
    request.mockResolvedValueOnce(Response.json(token)).mockResolvedValueOnce(Response.json({ sub: 'account' }));
    await connect();
    await open.mock.results[0]!.value;
    expect(replies.map(reply => reply.status)).toEqual([400, 400, 403, 403, 200]);
    for (const reply of replies) {
      expect(reply.cache).toBe('no-store');
      expect(reply.body).toContain('history.replaceState');
      expect(reply.body).not.toContain('synthetic');
      expect(reply.body).not.toContain(new URL(open.mock.calls[0]![0]).searchParams.get('state'));
    }
  });

  it.each([
    ['error=access_denied&error_description=private', 'denied'],
    ['code=first&code=second', 'invalid'],
    ['code=first&error=access_denied', 'invalid'],
    ['code=', 'invalid'],
  ])('does not exchange an unsuccessful callback (%s)', async (result, code) => {
    const { request, connect } = fixture(target => visit(new URL('/?state=' + target.searchParams.get('state') + '&' + result, target)));
    await expect(connect()).rejects.toMatchObject({ code, message: code });
    expect(request).not.toHaveBeenCalled();
  });

  it.each([
    [{ scope: 'openid' }, 'denied'], [{ scope: token.scope + ' email' }, 'denied'],
    [{ expires_in: 0 }, 'invalid'], [{ token_type: 'Basic' }, 'invalid'], [{ access_token: 'bad\r\nheader' }, 'invalid'],
  ])('rejects invalid token data before userinfo (%j)', async (change, code) => {
    const { request, connect } = fixture();
    request.mockResolvedValueOnce(Response.json({ ...token, ...change }));
    await expect(connect()).rejects.toMatchObject({ code, message: code });
    expect(request).toHaveBeenCalledTimes(1);
  });

  it('requires an opaque subject and never infers it from a profile', async () => {
    const { request, connect } = fixture();
    request.mockResolvedValueOnce(Response.json(token)).mockResolvedValueOnce(Response.json({ email: 'unused@example.invalid' }));
    await expect(connect()).rejects.toMatchObject({ code: 'invalid' });
  });

  it('sanitizes browser and provider failures', async () => {
    const { connect, open, request } = fixture();
    open.mockImplementationOnce(async url => { throw new Error(url); });
    await expect(connect()).rejects.toMatchObject({ code: 'unavailable', message: 'unavailable' });
    request.mockResolvedValueOnce(new Response('private response', { status: 400 }));
    await expect(connect()).rejects.toMatchObject({ code: 'denied', message: 'denied' });
    const states = open.mock.calls.map(([url]) => new URL(url).searchParams.get('state'));
    expect(states[0]).not.toBe(states[1]);
  });

  it('cancels a pending callback, closes the listener and skips already cancelled attempts', async () => {
    const controller = new AbortController();
    let callback: URL;
    const { connect, open, request } = fixture(async target => { callback = target; controller.abort(); });
    await expect(connect(controller.signal)).rejects.toMatchObject({ code: 'cancelled' });
    await expect(visit(callback!)).rejects.toThrow();
    await expect(connect(controller.signal)).rejects.toMatchObject({ code: 'cancelled' });
    expect(open).toHaveBeenCalledTimes(1);
    expect(request).not.toHaveBeenCalled();
  });

  it('limits the time to consent', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      const { connect, request } = fixture(async () => { vi.advanceTimersByTime(5 * 60_000); });
      await expect(connect()).rejects.toMatchObject({ code: 'cancelled' });
      expect(request).not.toHaveBeenCalled();
    } finally { vi.useRealTimers(); }
  });

  it('revokes only via the form body and reports failures without the provider message', async () => {
    const { auth, request } = fixture();
    request.mockResolvedValueOnce(new Response(null))
      .mockResolvedValueOnce(new Response(token.access_token, { status: 503 }))
      .mockResolvedValueOnce(Response.json({ error: token.access_token }));
    await auth.revoke(token.access_token);
    expect(request.mock.calls[0]![0]).toBe('https://oauth2.googleapis.com/revoke');
    const init = request.mock.calls[0]![1]!;
    expect(init).toMatchObject({ method: 'POST', redirect: 'error' });
    expect(Object.fromEntries(init.body as URLSearchParams)).toEqual({ token: token.access_token });
    await expect(auth.revoke(token.access_token)).rejects.toMatchObject({ code: 'offline', message: 'offline' });
    await expect(auth.revoke(token.access_token)).rejects.toMatchObject({ code: 'invalid', message: 'invalid' });
  });
});
