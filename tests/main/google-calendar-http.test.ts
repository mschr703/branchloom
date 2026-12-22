import { expect, it, vi } from 'vitest';
import { googleRequest } from '../../src/main/google-calendar-http';

const url = 'https://www.googleapis.com/calendar/v3/calendars';

it('allows only documented Calendar and account destinations and refuses redirects', async () => {
  const request = vi.fn<typeof fetch>(async () => Response.json({ id: 1 }));
  for (const other of ['http://www.googleapis.com/calendar/v3/calendars', url + '/../other',
    'https://example.test/other', 'https://auth@www.googleapis.com/calendar/v3/calendars',
    'https://oauth2.googleapis.com/token?code=test', url + 'Extra']) {
    await expect(googleRequest(request, other, {})).rejects.toMatchObject({ code: 'invalid' });
  }
  expect(request).not.toHaveBeenCalled();
  await expect(googleRequest(request, url, { redirect: 'follow' })).resolves.toEqual({ status: 200, body: { id: 1 } });
  expect(request).toHaveBeenCalledWith(url, expect.objectContaining({ redirect: 'error', credentials: 'omit',
    cache: 'no-store', signal: expect.any(AbortSignal) }));
});

it('bounds compressed or chunked replies and rejects broken JSON and UTF-8', async () => {
  for (const make of [
    () => new Response('{}', { headers: { 'content-length': '90000' } }),
    () => new Response(JSON.stringify('a'.repeat(65_535))),
    () => new Response('{"incomplete":'),
    () => new Response(new Uint8Array([34, 255, 34])),
  ]) {
    await expect(googleRequest(async () => make(), url, {})).rejects.toMatchObject({ code: 'invalid' });
  }
});

it('does not disclose remote diagnostics or local transport errors', async () => {
  const result = await googleRequest(async () => new Response('provider detail', { status: 403 }), url, {});
  expect(result).toEqual({ status: 403, body: null });
  await expect(googleRequest(async () => { throw Error('provider detail'); }, url, {}))
    .rejects.toMatchObject({ code: 'offline', message: 'offline' });
  const request = vi.fn<typeof fetch>();
  await expect(googleRequest(request, url, {}, AbortSignal.abort())).rejects.toMatchObject({ code: 'cancelled' });
  expect(request).not.toHaveBeenCalled();
});
