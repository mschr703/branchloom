import { createHash, randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { createServer, type ServerResponse } from 'node:http';
import { GoogleCalendarError, googleRequest } from './google-calendar-http';

const scopes = ['openid', 'https://www.googleapis.com/auth/calendar.app.created'];

export function isGoogleClientId(value: unknown): value is string {
  return typeof value === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,127}\.apps\.googleusercontent\.com$/.test(value);
}

export interface GoogleSession {
  accessToken: string;
  subject: string;
  expiresAt: number;
}

function reply(response: ServerResponse, status: number): void {
  const nonce = randomBytes(16).toString('base64');
  response.writeHead(status, {
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'no-store',
    'Referrer-Policy': 'no-referrer',
    'Content-Security-Policy': `default-src 'none'; script-src 'nonce-${nonce}'; frame-ancestors 'none'; base-uri 'none'`,
    Connection: 'close',
  });
  response.end(`<!doctype html><meta charset="utf-8"><title>Branchloom</title>
    <script nonce="${nonce}">history.replaceState(null, '', '/')</script>
    You can close this tab and return to Branchloom.`);
}

function checkStatus(status: number): void {
  if (status === 429 || status >= 500) throw new GoogleCalendarError('offline');
  if (status === 400 || status === 401 || status === 403) throw new GoogleCalendarError('denied');
  if (status !== 200) throw new GoogleCalendarError('invalid');
}

function payload({ status, body }: { status: number; body: unknown }): Record<string, unknown> {
  checkStatus(status);
  if (!body || typeof body !== 'object' || Array.isArray(body) || 'error' in body) throw new GoogleCalendarError('invalid');
  return body as Record<string, unknown>;
}

/** Desktop authorization for one in-memory session. Never request or retain a refresh token. */
export class GoogleCalendarAuth {
  constructor(
    private readonly clientId: string,
    private readonly openBrowser: (url: string) => Promise<void>,
    private readonly request: typeof fetch = fetch,
  ) {}

  private async authorize(challenge: string, signal: AbortSignal) {
    const state = randomBytes(32).toString('base64url');
    const server = createServer({ headersTimeout: 5_000, requestTimeout: 10_000 });
    let cancel: (() => void) | undefined;
    let timer: NodeJS.Timeout | undefined;
    try {
      server.listen({ host: '127.0.0.1', port: 0, exclusive: true });
      await once(server, 'listening');
      if (signal.aborted) throw new GoogleCalendarError('cancelled');
      const address = server.address();
      if (!address || typeof address === 'string') throw new GoogleCalendarError('unavailable');
      const host = `127.0.0.1:${address.port}`;
      const redirect_uri = `http://${host}/`;
      const url = new URL('https://accounts.google.com/o/oauth2/v2/auth');
      url.search = new URLSearchParams({
        client_id: this.clientId, redirect_uri, response_type: 'code', scope: scopes.join(' '),
        access_type: 'online', prompt: 'select_account', state,
        code_challenge_method: 'S256', code_challenge: challenge,
      }).toString();

      const code = await new Promise<string>((resolve, reject) => {
        cancel = () => reject(new GoogleCalendarError('cancelled'));
        signal.addEventListener('abort', cancel, { once: true });
        timer = setTimeout(cancel, 5 * 60_000);
        const unavailable = () => reject(new GoogleCalendarError('unavailable'));
        server.once('error', unavailable);
        server.on('request', (request, response) => {
          if (request.method !== 'GET' || request.headers.host !== host || request.headersDistinct.host?.length !== 1 ||
              !request.url?.startsWith('/?') || request.url.includes('#')) return reply(response, 400);
          const query = new URLSearchParams(request.url.slice(2));
          if (query.getAll('state').length !== 1 || query.get('state') !== state) return reply(response, 403);
          const code = query.get('code');
          if (query.has('error') || query.getAll('code').length !== 1 || !code || !/^[\x21-\x7e]{1,2048}$/.test(code)) {
            reply(response, 400);
            reject(new GoogleCalendarError(!query.has('code') && query.get('error') === 'access_denied' ? 'denied' : 'invalid'));
            return;
          }
          reply(response, 200);
          resolve(code);
        });
        void this.openBrowser(url.href).catch(unavailable);
      });
      return { redirect_uri, code };
    } catch (error) {
      if (error instanceof GoogleCalendarError) throw error;
      throw new GoogleCalendarError('unavailable');
    } finally {
      clearTimeout(timer);
      if (cancel) signal.removeEventListener('abort', cancel);
      server.close();
      server.closeAllConnections();
    }
  }

  async connect(signal: AbortSignal): Promise<GoogleSession> {
    if (signal.aborted) throw new GoogleCalendarError('cancelled');
    if (!isGoogleClientId(this.clientId)) throw new GoogleCalendarError('unavailable');
    const verifier = randomBytes(32).toString('base64url');
    const challenge = createHash('sha256').update(verifier).digest('base64url');
    const grant = await this.authorize(challenge, signal);
    const started = Date.now();
    const token = payload(await googleRequest(this.request, 'https://oauth2.googleapis.com/token', {
      method: 'POST',
      body: new URLSearchParams({ ...grant, client_id: this.clientId, grant_type: 'authorization_code', code_verifier: verifier }),
    }, signal));
    const granted = typeof token.scope === 'string' ? token.scope.split(' ') : [];
    if (granted.length !== scopes.length || !scopes.every(scope => granted.includes(scope))) throw new GoogleCalendarError('denied');
    const { access_token: accessToken, expires_in: seconds } = token;
    if (typeof accessToken !== 'string' || accessToken.length > 4096 || !/^[a-zA-Z0-9._~+/-]+=*$/.test(accessToken) ||
        typeof token.token_type !== 'string' || token.token_type.toLowerCase() !== 'bearer' ||
        typeof seconds !== 'number' || !Number.isSafeInteger(seconds) || seconds <= 0) throw new GoogleCalendarError('invalid');
    const expiresAt = started + Math.min(seconds, 3600) * 1000;
    const { sub } = payload(await googleRequest(this.request, 'https://openidconnect.googleapis.com/v1/userinfo', {
      method: 'GET', headers: { Authorization: `Bearer ${accessToken}` },
    }, signal));
    if (typeof sub !== 'string' || !/^[a-zA-Z0-9._-]{1,255}$/.test(sub)) throw new GoogleCalendarError('invalid');
    if (signal.aborted) throw new GoogleCalendarError('cancelled');
    if (Date.now() >= expiresAt) throw new GoogleCalendarError('expired');
    return { accessToken, subject: sub, expiresAt };
  }

  async revoke(accessToken: string, signal?: AbortSignal): Promise<void> {
    const result = await googleRequest(this.request, 'https://oauth2.googleapis.com/revoke', {
      method: 'POST', body: new URLSearchParams({ token: accessToken }),
    }, signal);
    if (result.status === 204) return;
    if (result.body === null) checkStatus(result.status);
    else payload(result);
  }
}
