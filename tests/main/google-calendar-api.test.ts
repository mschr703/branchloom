import { expect, it, vi } from 'vitest';
import { GoogleCalendarApi, GoogleCalendarWriteConflict, isGoogleCalendarId } from '../../src/main/google-calendar-api';

const calendarId = 'c_' + '1'.repeat(64) + '@group.calendar.google.com';
const id = 'a'.repeat(32);
const etag = '"version-2"';
const timeZone = 'Europe/Berlin';
const change = { title: 'Prototype review', startsAt: '2026-10-25T00:30:00.000Z',
  endsAt: '2026-10-25T01:30:00.000Z', timeZone, marker: 'b'.repeat(32) };
const payload = {
  summary: change.title, visibility: 'private', extendedProperties: { private: { branchloomWrite: change.marker } },
  start: { timeZone, dateTime: change.startsAt }, end: { timeZone, dateTime: change.endsAt },
};
const event = {
  ...payload, id, etag, status: 'confirmed', eventType: 'default', organizer: { self: true },
  // These are two different instants during the same local hour.
  start: { timeZone: 'europe/berlin', dateTime: '2026-10-25T02:30:00+02:00' },
  end: { timeZone, dateTime: '2026-10-25T02:30:00+01:00' },
};
const calendars = 'https://www.googleapis.com/calendar/v3/calendars';
const events = calendars + '/' + encodeURIComponent(calendarId) + '/events';

function fixture(body: unknown, status = 200, signal?: AbortSignal) {
  const request = vi.fn<typeof fetch>(async () =>
    new Response(status === 204 ? null : JSON.stringify(body), { status }));
  const api = new GoogleCalendarApi('synthetic', request, signal);
  function call() {
    expect(request).toHaveBeenCalledTimes(1);
    const [target, init] = request.mock.calls[0]!;
    const url = new URL(String(target));
    const headers = new Headers(init?.headers);
    expect(headers.get('Authorization')).toBe('Bearer synthetic');
    expect(init).toMatchObject({ redirect: 'error', credentials: 'omit' });
    return { path: url.origin + url.pathname, query: Object.fromEntries(url.searchParams), headers,
      method: init?.method, data: init?.body && JSON.parse(String(init.body)) };
  }
  return { api, request, call };
}

it('creates only a Branchloom calendar and accepts only secondary calendar IDs', async () => {
  const { api, call } = fixture({ id: calendarId });
  expect(await api.createCalendar()).toBe(calendarId);
  expect(call()).toMatchObject({ method: 'POST', path: calendars, query: { fields: 'id' }, data: { summary: 'Branchloom' } });
  for (const id of [null, 'primary', 'personal@example.invalid', '../' + calendarId, calendarId + '?fields=*']) {
    expect(isGoogleCalendarId(id)).toBe(false);
    await expect(fixture({ id }).api.createCalendar()).rejects.toMatchObject({ code: 'invalid' });
  }
});

it('reads one bounded event and normalizes both offsets of the autumn DST transition', async () => {
  const { api, call } = fixture(event);
  expect(await api.read(calendarId, id)).toEqual({ ...change, etag });
  const result = call();
  expect(result.path).toBe(events + '/' + id);
  expect(result.method).toBe('GET');
  expect(result.data).toBeUndefined();
  expect(result.query).toEqual({ fields: expect.stringContaining('extendedProperties/private') });
  expect(result.query.fields).toContain('attendees(responseStatus)');
  expect(result.query.fields).not.toMatch(/email|description|creator|\*/i);
  expect(result.query.fields).not.toContain('extendedProperties/shared');
});

it('requests both private and shared properties when recovering a lost write response', async () => {
  const { api, call } = fixture(event);
  expect(await api.read(calendarId, id, true)).toEqual({ ...change, etag });
  const result = call();
  expect(result).toMatchObject({ method: 'GET', path: events + '/' + id });
  expect(result.query.fields?.split(',')).toEqual(expect.arrayContaining([
    'extendedProperties/private', 'extendedProperties/shared',
  ]));
});

it.each([
  ['private', { private: { ...event.extendedProperties.private, note: 'Added elsewhere' } }],
  ['shared', { ...event.extendedProperties, shared: { note: 'Added elsewhere' } }],
] as const)('rejects extra %s properties during recovery even when the write marker matches',
  async (_, extendedProperties) => {
    const { api } = fixture({ ...event, extendedProperties });
    expect(await api.read(calendarId, id, true)).toBe('conflict');
  });

it.each(['POST', 'PATCH'])('sends only the selected fields by %s with no invitations', async (method) => {
  const { api, call } = fixture(event, method === 'POST' ? 201 : 200);
  const local = { ...change, agenda: 'Internal', participantIds: ['member'], projectId: 'project', cardId: 'card' };
  const insert = method === 'POST';
  expect(await (insert ? api.insert(calendarId, id, local) : api.update(calendarId, id, '"previous"', local)))
    .toEqual({ ...change, etag });
  const result = call();
  expect(result.method).toBe(method);
  expect(result.path).toBe(insert ? events : events + '/' + id);
  expect(result.query).toEqual({ sendUpdates: 'none', fields: expect.stringContaining('recurringEventId') });
  expect(result.headers.get('If-Match')).toBe(insert ? null : '"previous"');
  expect(result.headers.get('Content-Type')).toBe('application/json');
  expect(result.data).toEqual(insert ? { ...payload, id } : payload);
});

it.each([['POST', 409, 201], ['PATCH', 412, 200]] as const)(
  'distinguishes a rejected %s (HTTP %i) from a mismatched success response (HTTP %i)', async (method, rejection, success) => {
    const write = (api: GoogleCalendarApi) => method === 'POST'
      ? api.insert(calendarId, id, change) : api.update(calendarId, id, '"previous"', change);
    const rejected = write(fixture(null, rejection).api);
    await expect(rejected).rejects.toMatchObject({ code: 'conflict' });
    await expect(rejected).rejects.toBeInstanceOf(GoogleCalendarWriteConflict);

    const mismatched = write(fixture({ ...event, summary: 'Another meeting' }, success).api);
    await expect(mismatched).rejects.toMatchObject({ code: 'conflict' });
    await expect(mismatched).rejects.not.toBeInstanceOf(GoogleCalendarWriteConflict);
  });

it('deletes only the selected version of one event', async () => {
  const { api, call } = fixture(null, 204);
  await api.remove(calendarId, id, etag);
  const result = call();
  expect(result).toMatchObject({ method: 'DELETE', path: events + '/' + id, data: undefined });
  expect(result.query).toEqual({ sendUpdates: 'none' });
  expect(result.headers.get('If-Match')).toBe(etag);
  await expect(fixture(event).api.remove(calendarId, id, etag)).rejects.toMatchObject({ code: 'invalid' });
});

it('rejects unsafe paths, weak validators and invalid writes before making a request', async () => {
  const { api, request } = fixture(event);
  for (const key of [id.toUpperCase(), id + '/extra', '../', '0'.repeat(31)]) {
    await expect(api.read(calendarId, key)).rejects.toMatchObject({ code: 'invalid' });
    await expect(api.insert(calendarId, id, { ...change, marker: key })).rejects.toMatchObject({ code: 'invalid' });
  }
  for (const tag of ['*', '', 'W/"weak"', '"one","two"', '"bad\r\nheader"']) {
    await expect(api.remove(calendarId, id, tag)).rejects.toMatchObject({ code: 'invalid' });
    await expect(api.update(calendarId, id, tag, change)).rejects.toMatchObject({ code: 'invalid' });
  }
  await expect(api.insert('primary', id, change)).rejects.toMatchObject({ code: 'invalid' });
  for (const invalid of [{ timeZone: 'Moon/Base' }, { startsAt: '2026-10-25T02:30:00' }, { endsAt: change.startsAt }])
    await expect(api.insert(calendarId, id, { ...change, ...invalid })).rejects.toMatchObject({ code: 'invalid' });
  expect(request).not.toHaveBeenCalled();
});

it('distinguishes absence, tombstones and writes against a vanished event', async () => {
  expect(await fixture(null, 404).api.read(calendarId, id)).toBe('missing');
  expect(await fixture(null, 410).api.read(calendarId, id)).toBe('deleted');
  expect(await fixture({ id, status: 'cancelled' }).api.read(calendarId, id)).toBe('deleted');
  await expect(fixture(null, 404).api.update(calendarId, id, etag, change)).rejects.toMatchObject({ code: 'conflict' });
  await expect(fixture(null, 410).api.remove(calendarId, id, etag)).rejects.toMatchObject({ code: 'conflict' });
});

it('treats unrelated, shared and recurring events as conflicts', async () => {
  for (const altered of [{ extendedProperties: {} }, { extendedProperties: { private: { branchloomWrite: 'invalid' } } },
    { visibility: 'public' }, { status: 'tentative' }, { organizer: { self: false } }, { locked: true },
    { attendees: [{ responseStatus: 'accepted' }] }, { attendeesOmitted: true }, { eventType: 'outOfOffice' },
    { recurrence: ['RRULE:FREQ=DAILY'] }, { recurringEventId: 'series' }, { start: { date: '2026-10-25' } }]) {
    expect(await fixture({ ...event, ...altered }).api.read(calendarId, id)).toBe('conflict');
  }
});

it('does not acknowledge malformed or mismatched copies', async () => {
  for (const altered of [{ id: 'foreign', status: 'cancelled' }, { etag: '*' }, { start: {} },
    { end: { timeZone, dateTime: '2026-11-31T02:30:00Z' } }, { status: 'unknown' }])
    await expect(fixture({ ...event, ...altered }).api.read(calendarId, id)).rejects.toMatchObject({ code: 'invalid' });
  for (const altered of [{ summary: 'Another meeting' }, { start: { ...event.start, dateTime: '2026-10-25T00:00:00Z' } },
    { end: { ...event.end, dateTime: '2026-10-25T02:00:00Z' } }, { end: { ...event.end, timeZone: 'UTC' } },
    { extendedProperties: { private: { branchloomWrite: 'c'.repeat(32) } } }])
    await expect(fixture({ ...event, ...altered }).api.insert(calendarId, id, change)).rejects.toMatchObject({ code: 'conflict' });
});

it.each([[401, 'expired'], [403, 'denied'], [409, 'conflict'], [412, 'conflict'], [503, 'unavailable']] as const)(
  'maps HTTP %s to a local error without provider details', async (status, code) => {
    const { api } = fixture({ error: 'private provider details' }, status);
    await expect(api.update(calendarId, id, etag, change)).rejects.toMatchObject({ code, message: code });
  });

it('propagates cancellation before sending a write', async () => {
  const { api, request } = fixture(event, 200, AbortSignal.abort());
  await expect(api.insert(calendarId, id, change)).rejects.toMatchObject({ code: 'cancelled' });
  expect(request).not.toHaveBeenCalled();
});
