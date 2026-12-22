import type { GoogleCalendarIssue } from '../shared/google-calendar';

/** Only the local issue code is suitable for the renderer. */
export class GoogleCalendarError extends Error {
  constructor(readonly code: GoogleCalendarIssue) { super(code); }
}

const limit = 64 * 1024;

function permitted(url: string): boolean {
  if (url === 'https://oauth2.googleapis.com/token' || url === 'https://oauth2.googleapis.com/revoke' ||
      url === 'https://openidconnect.googleapis.com/v1/userinfo') return true;
  const target = new URL(url);
  return target.origin === 'https://www.googleapis.com' && !target.username && !target.password &&
    /^\/calendar\/v3\/calendars(?:\/|$)/.test(target.pathname);
}

/** Fixed providers only. Neither redirect targets nor error bodies may receive further processing. */
export async function googleRequest(request: typeof fetch, url: string, init: RequestInit, signal?: AbortSignal):
Promise<{ status: number; body: unknown }> {
  const deadline = AbortSignal.timeout(15_000);
  const stop = signal ? AbortSignal.any([signal, deadline]) : deadline;
  try {
    stop.throwIfAborted();
    if (!permitted(url)) throw new GoogleCalendarError('invalid');
    const response = await request(url, { ...init, signal: stop, redirect: 'error', credentials: 'omit', cache: 'no-store' });
    const status = response.status;
    if (!response.ok || !response.body) {
      await response.body?.cancel();
      return { status, body: null };
    }
    const reader = response.body.getReader();
    const chunks: Buffer[] = [];
    let size = 0;
    try {
      if (Number(response.headers.get('content-length')) > limit) throw new GoogleCalendarError('invalid');
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > limit) throw new GoogleCalendarError('invalid');
        chunks.push(Buffer.from(value));
      }
    } finally { await reader.cancel().catch(() => undefined); }
    stop.throwIfAborted();
    if (size === 0) return { status, body: null };
    try {
      const body: unknown = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)));
      return { status, body };
    } catch { throw new GoogleCalendarError('invalid'); }
  } catch (error) {
    if (signal?.aborted) throw new GoogleCalendarError('cancelled');
    if (error instanceof GoogleCalendarError) throw error;
    throw new GoogleCalendarError('offline');
  }
}
