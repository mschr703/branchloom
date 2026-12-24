import { randomUUID } from 'node:crypto';
import { expect, it, vi } from 'vitest';
import { GoogleCalendar } from '../../src/main/google-calendar';
import type { CalendarIndex } from '../../src/main/google-calendar-store';
import type { TeamCalendarEvent, TeamCalendarSnapshot } from '../../src/shared/team-calendar';

const client = 'demo.apps.googleusercontent.com';
const scope = { projectId: randomUUID(), workspaceId: randomUUID(), expectedMemberId: randomUUID() };
const tab = { ...scope, sessionId: randomUUID() };
const calendarId = 'c_demo@group.calendar.google.com';
const versionPattern = /^[0-9a-f]{64}$/;
const synthetic = () => ({ accessToken: 'test-access', subject: 'test-subject', expiresAt: Date.now() + 60_000 });

function fixture() {
  const startsAt = '2026-03-29T00:30:00.000Z';
  const event: TeamCalendarEvent = {
    id: randomUUID(), projectId: scope.projectId, kind: 'review', title: 'Review a new design',
    startsAt, endsAt: '2026-03-29T01:30:00.000Z', timeZone: 'Europe/Berlin',
    revision: 1, cancelledAt: null, createdAt: startsAt, updatedAt: startsAt, createdBy: randomUUID(),
    agenda: 'Keep this off the calendar', cardId: randomUUID(), participantIds: [scope.expectedMemberId],
  };
  const page: TeamCalendarSnapshot = { projectId: scope.projectId, observedAt: startsAt, events: [event], truncated: false };
  const session = { memberId: scope.expectedMemberId, fingerprint: 'local-session' };
  const workspace = { member: { workspaceId: scope.workspaceId, id: session.memberId, revokedAt: null },
    projects: [{ id: scope.projectId }] };
  const team = {
    checkoutSession: vi.fn(async () => ({ ...session })),
    workspace: vi.fn(async () => workspace),
    calendarEvents: vi.fn(async () => structuredClone(page)),
  };
  const auth = { connect: vi.fn(async (_: AbortSignal) => synthetic()), revoke: vi.fn(async () => {}) };
  const endpoint = vi.fn(async () => 'https://service.example.test/cloud');
  const disk = new Map<string, CalendarIndex>();
  const store = {
    load: vi.fn(async (account: string): Promise<CalendarIndex> =>
      structuredClone(disk.get(account) ?? { account, calendarId: null, creating: false, links: [] })),
    save: vi.fn(async (data: CalendarIndex) => { disk.set(data.account, structuredClone(data)); }),
  };
  const copies = new Map<string, Record<string, unknown>>();
  const requests: { method: string; path: string; body: Record<string, unknown> | null; match: string | null }[] = [];
  let version = 0;
  let drop = '';
  let rejection: 401 | 403 | undefined;
  const provider = vi.fn<typeof fetch>(async (url, init) => {
    const path = new URL(String(url)).pathname;
    const method = init!.method!;
    const body = init?.body ? JSON.parse(String(init.body)) : null;
    const match = new Headers(init?.headers).get('if-match');
    requests.push({ method, path, body, match });
    const create = path.endsWith('/calendars');
    const id = body?.id ?? path.split('/').at(-1);
    const previous = copies.get(id);
    if (method === 'GET' && !path.includes('/events/')) return Response.json({ id: calendarId });
    if (method === 'GET') return previous ? Response.json(previous) : new Response(null, { status: 404 });
    if (method === 'POST' && previous) return new Response(null, { status: 409 });
    if (method !== 'POST' && (!previous || previous.etag !== match)) return new Response(null, { status: 412 });
    if (rejection && !create && (method === 'POST' || method === 'PATCH')) {
      const status = rejection;
      rejection = undefined;
      return new Response(null, { status });
    }
    const next = { ...body, id, status: 'confirmed', etag: '"' + (create ? 0 : ++version) + '"' };
    if (!create) copies.set(id, method === 'DELETE' ? { id, status: 'cancelled' } : next);
    if (drop === (create ? 'calendar' : method)) {
      drop = '';
      throw Error('lost response');
    }
    return method === 'DELETE' ? new Response(null, { status: 204 }) : Response.json(create ? { id: calendarId } : next);
  });
  const start = () => new GoogleCalendar(client, auth, team, endpoint, store, provider);
  let service = start();
  const restart = () => { service.close(); service = start(); };
  const connect = () => service.run({ ...tab, action: 'connect' });
  const status = () => service.run({ ...tab, action: 'status' });
  const linkVersion = async (selected = event) => {
    const result = await status();
    const link = result.ok && result.connection?.links.find(item => item.eventId === selected.id);
    if (!link) throw Error('Expected a linked event');
    expect(link.version).toMatch(versionPattern);
    return link.version;
  };
  const send = async (action: 'publish' | 'remove' | 'forget' = 'publish', selected = event) => {
    const input = { ...tab, eventId: selected.id, expectedRevision: selected.revision };
    if (action === 'publish') return service.run({ ...input, action });
    return service.run({ ...input, action, expectedLink: await linkVersion(selected) });
  };
  const copy = () => [...copies.values()][0]!;
  return { event, page, session, workspace, team, auth, endpoint, disk, store, copies, copy, provider, requests, connect,
    restart, send, status, linkVersion, run: (input: Parameters<typeof service.run>[0]) => service.run(input),
    rejectWrite: (status: 401 | 403) => { rejection = status; },
    lose: (method: string) => { drop = method; } };
}

it('transfers only an explicitly selected confirmed event and keeps identifiers out of the renderer', async () => {
  const { connect, send, status, requests, event, disk, page } = fixture();
  page.events.push({ ...event, id: randomUUID() });
  expect(await connect()).toEqual({ ok: true, connection: { expiresAt: expect.any(Number), calendar: 'new', links: [] } });
  await status();
  expect(requests).toEqual([]);
  const result = await send();
  expect(result).toEqual({ ok: true, connection: { expiresAt: expect.any(Number), calendar: 'ready',
    links: [{ eventId: event.id, revision: 1, pending: false, version: expect.stringMatching(versionPattern) }] } });
  expect(requests.map(r => r.method)).toEqual(['POST', 'POST']);
  expect(JSON.stringify(result)).not.toContain(calendarId);
  expect(JSON.stringify(result)).not.toContain(requests[1]!.body!.id);
  expect(requests[1]!.body).toMatchObject({ summary: event.title,
    start: { dateTime: event.startsAt, timeZone: event.timeZone },
    end: { dateTime: event.endsAt, timeZone: event.timeZone } });
  for (const hidden of [event.agenda, event.cardId!, event.id, event.createdBy, ...event.participantIds, scope.projectId])
    expect(JSON.stringify(requests)).not.toContain(hidden);
  for (const hidden of [synthetic().accessToken, synthetic().subject, event.title, event.agenda, 'local-session'])
    expect(JSON.stringify([...disk])).not.toContain(hidden);
  expect(await send('publish', page.events[1]!)).toMatchObject({ ok: true });
  expect(requests[2]!.body?.id).not.toBe(requests[1]!.body?.id);
});

it.each(['remove', 'forget'] as const)('requires a valid link version for %s', async action => {
  const f = fixture();
  await f.connect(); await f.send();
  const version = await f.linkVersion();
  for (const expectedLink of [undefined, [version], 'A'.repeat(64), version.slice(1)]) {
    const request = { ...tab, action, eventId: f.event.id, expectedRevision: f.event.revision, expectedLink };
    expect(await f.run(request as Parameters<typeof f.run>[0])).toEqual({ ok: false, issue: 'invalid' });
  }
  expect(await f.linkVersion()).toBe(version);
  expect(f.provider).toHaveBeenCalledTimes(2);
});

it.each(['remove', 'forget'] as const)('rejects a replayed %s after republishing the same revision', async action => {
  const f = fixture();
  await f.connect(); await f.send();
  const request = { ...tab, action, eventId: f.event.id, expectedRevision: f.event.revision,
    expectedLink: await f.linkVersion() };
  expect(await f.run(request)).toMatchObject({ ok: true, connection: { links: [] } });
  expect(f.requests.slice(2).map(r => r.method)).toEqual(action === 'remove' ? ['GET', 'DELETE'] : []);
  expect(await f.send()).toMatchObject({ ok: true, connection: {
    links: [{ eventId: request.eventId, revision: request.expectedRevision, pending: false }] } });
  expect(f.requests.at(-1)).toMatchObject({ method: 'POST', body: { id: expect.any(String) } });
  expect(f.requests.at(-1)?.body?.id).not.toBe(f.requests[1]!.body!.id);
  expect(await f.linkVersion()).not.toBe(request.expectedLink);
  const replacement = structuredClone([...f.disk]);
  const calls = f.provider.mock.calls.length;
  expect(await f.run(request)).toEqual({ ok: false, issue: 'stale' });
  expect(f.provider).toHaveBeenCalledTimes(calls);
  expect([...f.disk]).toEqual(replacement);
});

it.each([
  ['publish', false], ['remove', false], ['forget', false],
  ['publish', true], ['remove', true], ['forget', true],
] as const)('rejects %s from a team snapshot older than the linked revision (pending %s)', async (action, pending) => {
  const f = fixture();
  await f.connect(); await f.send();
  const earlier = structuredClone(f.event);
  const original = f.copy();
  f.event.revision++; f.event.title = 'Updated review';
  if (pending) {
    f.lose('PATCH');
    expect(await f.send()).toEqual({ ok: false, issue: 'offline' });
    // The update might have reached Google but is not yet visible to a reader.
    f.copies.set(String(original.id), original);
  } else expect(await f.send()).toMatchObject({ connection: { links: [{ revision: 2, pending: false }] } });

  f.page.events = [earlier];
  const receipt = structuredClone([...f.disk]);
  const copies = structuredClone([...f.copies]);
  const count = f.requests.length;
  expect(await f.send(action, earlier)).toEqual({ ok: false, issue: 'stale' });
  expect(f.requests.slice(count).every(r => r.method === 'GET')).toBe(true);
  expect([...f.disk]).toEqual(receipt);
  expect([...f.copies]).toEqual(copies);
});

it.each(['POST', 'PATCH'] as const)('recovers a lost %s reply after restart without another write', async method => {
  const f = fixture();
  await f.connect();
  if (method === 'PATCH') {
    await f.send();
    f.event.title = 'Updated review'; f.event.revision++;
  }
  f.lose(method);
  expect(await f.send()).toEqual({ ok: false, issue: 'offline' });
  f.restart();
  expect(await f.connect()).toMatchObject({ connection: { links: [{ pending: true }] } });
  const count = f.requests.length;
  expect(await f.send()).toMatchObject({ ok: true, connection: { links: [{ revision: f.event.revision, pending: false }] } });
  expect(f.requests.slice(count).map(r => r.method)).toEqual(['GET']);
  expect(f.copies.size).toBe(1);
});

it.each([['POST', 401], ['POST', 403], ['PATCH', 401], ['PATCH', 403]] as const)(
  'preserves the last confirmed state when Google rejects an event %s with %i', async (method, status) => {
    const f = fixture();
    await f.connect(); await f.send();
    const version = await f.linkVersion();
    const original = structuredClone([...f.disk]);
    const copies = structuredClone([...f.copies]);
    const selected = method === 'POST' ? { ...f.event, id: randomUUID() } : f.event;
    if (method === 'POST') f.page.events.push(selected);
    else selected.revision++;
    selected.title = 'New agenda item';
    f.rejectWrite(status);
    expect(await f.send('publish', selected)).toEqual({ ok: false, issue: status === 401 ? 'expired' : 'denied' });
    expect(f.requests.slice(2).map(r => r.method)).toEqual(method === 'POST' ? ['POST'] : ['GET', 'PATCH']);
    expect(f.requests.at(-1)?.body?.summary).toBe(selected.title);
    expect([...f.disk]).toEqual(original);
    expect([...f.copies]).toEqual(copies);
    if (status === 401) {
      expect(await f.status()).toEqual({ ok: true, connection: null });
      expect(await f.connect()).toMatchObject({ ok: true });
      expect(f.auth.connect).toHaveBeenCalledTimes(2);
    }
    expect(await f.status()).toEqual({ ok: true, connection: { expiresAt: expect.any(Number), calendar: 'ready',
      links: [{ eventId: f.event.id, revision: 1, pending: false, version }] } });
  });

it('retains the original lost POST receipt when Google denies a retry with new contents', async () => {
  const f = fixture();
  await f.connect(); f.lose('POST');
  expect(await f.send()).toEqual({ ok: false, issue: 'offline' });
  const receipt = structuredClone([...f.disk]);
  const original = f.copy();
  f.copies.clear();
  f.event.title = 'Rescheduled review'; f.event.revision++;
  f.rejectWrite(403);
  expect(await f.send()).toEqual({ ok: false, issue: 'denied' });
  expect(f.requests.slice(2).map(r => r.method)).toEqual(['GET', 'POST']);
  expect(f.requests.at(-1)?.body).toMatchObject({ id: original.id, summary: f.event.title });
  expect([...f.disk]).toEqual(receipt);

  // The original insert finally becomes visible after the failed retry.
  f.copies.set(String(original.id), original);
  f.restart();
  expect(await f.connect()).toMatchObject({ connection: { links: [{ pending: true, revision: null }] } });
  expect(await f.send()).toMatchObject({ ok: true, connection: { links: [{ pending: false, revision: 2 }] } });
  expect(f.requests.slice(4).map(r => r.method)).toEqual(['GET', 'PATCH']);
  expect(f.requests.at(-1)?.match).toBe(original.etag);
  expect(f.copy().summary).toBe(f.event.title);
});

it('recovers the original lost POST after a transient 404 and a duplicate insert conflict', async () => {
  const f = fixture();
  await f.connect(); f.lose('POST');
  expect(await f.send()).toEqual({ ok: false, issue: 'offline' });
  const receipt = structuredClone([...f.disk]);
  const original = f.copy();
  f.event.title = 'Rescheduled review'; f.event.revision++;
  f.provider.mockResolvedValueOnce(new Response(null, { status: 404 }));
  expect(await f.send()).toEqual({ ok: false, issue: 'conflict' });
  expect(f.provider.mock.calls.slice(2).map(([, init]) => init?.method)).toEqual(['GET', 'POST']);
  expect(f.requests.at(-1)?.body).toMatchObject({ id: original.id, summary: f.event.title });
  expect([...f.disk]).toEqual(receipt);

  f.restart(); await f.connect();
  const count = f.requests.length;
  expect(await f.send()).toMatchObject({ connection: { links: [{ revision: 2, pending: false }] } });
  expect(f.requests.slice(count).map(r => r.method)).toEqual(['GET', 'PATCH']);
  expect(f.requests.at(-1)?.match).toBe(original.etag);
  expect(f.copy()).toMatchObject({ id: original.id, summary: f.event.title });
});

it('keeps the original target when the insert never arrived and sends only the latest confirmed version', async () => {
  const f = fixture();
  await f.connect();
  f.lose('POST');
  await f.send();
  f.copies.clear();
  f.event.title = 'Moved'; f.event.revision++;
  expect(await f.send()).toMatchObject({ ok: true });
  expect(f.requests[3]!.body?.id).toBe(f.requests[1]!.body?.id);
  expect(f.copy().summary).toBe('Moved');
  f.event.revision++; f.event.agenda = 'Other notes';
  expect(await f.send()).toMatchObject({ connection: { links: [{ revision: 3 }] } });
  expect(f.requests.at(-1)?.method).toBe('GET');
});

it('prevents a second calendar after an ambiguous creation until a person resets it', async () => {
  const f = fixture();
  await f.connect();
  f.lose('calendar');
  expect(await f.send()).toEqual({ ok: false, issue: 'uncertain' });
  f.restart();
  expect(await f.connect()).toMatchObject({ connection: { calendar: 'creating' } });
  expect(await f.send()).toEqual({ ok: false, issue: 'uncertain' });
  expect(f.requests).toHaveLength(1);
  expect(await f.run({ ...tab, action: 'resetCreation' })).toMatchObject({ connection: { calendar: 'new' } });
  expect(await f.send()).toMatchObject({ ok: true });
  expect(await f.run({ ...tab, action: 'resetCreation' })).toEqual({ ok: false, issue: 'invalid' });
});

it('does not overwrite a concurrent Google change or delete a remote series', async () => {
  const f = fixture();
  await f.connect(); await f.send();
  f.event.title = 'Local change'; f.event.revision++;
  f.copy().etag = '"external"';
  expect(await f.send()).toEqual({ ok: false, issue: 'conflict' });
  f.copy().etag = '"1"'; f.copy().summary = 'Another change';
  expect(await f.send()).toEqual({ ok: false, issue: 'conflict' });
  f.copy().recurrence = ['RRULE:FREQ=WEEKLY'];
  expect(await f.send('remove')).toEqual({ ok: false, issue: 'conflict' });
  expect(f.requests.slice(2).every(r => r.method === 'GET')).toBe(true);
  expect(await f.send('forget')).toMatchObject({ connection: { links: [] } });
  expect(f.requests).toHaveLength(5);
  expect(f.copies.size).toBe(1);
});

it('does not recreate a removed copy or infer deletion from a missing response', async () => {
  const f = fixture();
  await f.connect(); await f.send();
  f.copy().status = 'cancelled';
  expect(await f.send()).toEqual({ ok: false, issue: 'missing' });
  f.copies.clear();
  expect(await f.send()).toEqual({ ok: false, issue: 'missing' });
  expect(await f.send('remove')).toEqual({ ok: false, issue: 'missing' });
  expect(f.requests.slice(2).every(r => r.method === 'GET')).toBe(true);
  expect(await f.status()).toMatchObject({ connection: { links: [{ eventId: f.event.id }] } });
});

it('requires explicit removal for cancelled events and recovers a lost deletion reply', async () => {
  const f = fixture();
  await f.connect(); await f.send();
  f.event.cancelledAt = f.event.createdAt; f.event.revision++;
  expect(await f.send()).toEqual({ ok: false, issue: 'stale' });
  expect(f.requests).toHaveLength(2);
  f.lose('DELETE');
  expect(await f.send('remove')).toEqual({ ok: false, issue: 'offline' });
  expect(f.requests.at(-1)).toMatchObject({ method: 'DELETE', match: '"1"' });
  f.restart(); await f.connect();
  expect(await f.send('remove')).toMatchObject({ connection: { links: [] } });
  expect(f.requests.filter(r => r.method === 'DELETE')).toHaveLength(1);
});

it('checks current project, member and revision again before each write', async () => {
  const f = fixture();
  await f.connect();
  f.event.participantIds = [];
  expect(await f.send()).toEqual({ ok: false, issue: 'stale' });
  f.event.participantIds = [scope.expectedMemberId]; f.page.truncated = true;
  expect(await f.send()).toEqual({ ok: false, issue: 'stale' });
  f.page.truncated = false;
  expect(await f.send('publish', { ...f.event, revision: 3 })).toEqual({ ok: false, issue: 'stale' });
  f.team.calendarEvents.mockResolvedValueOnce(structuredClone(f.page))
    .mockResolvedValueOnce({ ...f.page, events: [{ ...f.event, revision: 2 }] });
  expect(await f.send()).toEqual({ ok: false, issue: 'stale' });
  expect(f.requests).toHaveLength(0);
  expect(await f.send()).toMatchObject({ ok: true });
  f.event.title = 'Next'; f.event.revision++;
  f.team.calendarEvents.mockResolvedValueOnce(structuredClone(f.page)).mockResolvedValueOnce({ ...f.page, events: [] });
  expect(await f.send()).toEqual({ ok: false, issue: 'stale' });
  expect(f.requests.at(-1)?.method).toBe('GET');
  f.workspace.projects = [];
  expect(await f.send()).toEqual({ ok: false, issue: 'access' });
  expect(await f.status()).toEqual({ ok: true, connection: null });
});

it('isolates coordinators, Google accounts, windows and changed team credentials', async () => {
  const f = fixture();
  await f.connect(); await f.send();
  expect(await f.run({ ...tab, sessionId: randomUUID(), action: 'status' })).toEqual({ ok: false, issue: 'expired' });
  expect(await f.status()).toMatchObject({ connection: { links: [{ eventId: f.event.id }] } });
  f.session.fingerprint = 'replacement';
  expect(await f.send()).toEqual({ ok: false, issue: 'access' });
  f.auth.connect.mockResolvedValueOnce({ ...synthetic(), subject: 'second-person' });
  expect(await f.connect()).toMatchObject({ connection: { calendar: 'new', links: [] } });
  f.restart();
  f.endpoint.mockResolvedValueOnce('https://service.example.test');
  expect(await f.connect()).toMatchObject({ connection: { calendar: 'ready', links: [] } });
  f.restart();
  expect(await f.connect()).toMatchObject({ connection: { links: [{ eventId: f.event.id }] } });
  expect(f.requests).toHaveLength(2);
});

it('does not bind a late authorization after a close or a changed team account', async () => {
  const f = fixture();
  let resolve!: (session: ReturnType<typeof synthetic>) => void;
  f.auth.connect.mockImplementationOnce(() => new Promise(done => { resolve = done; }));
  const first = f.connect();
  await vi.waitFor(() => expect(f.auth.connect).toHaveBeenCalledOnce());
  expect(await f.connect()).toEqual({ ok: false, issue: 'busy' });
  await f.run({ ...tab, action: 'close' });
  resolve(synthetic());
  expect(await first).toEqual({ ok: false, issue: 'cancelled' });
  f.auth.connect.mockImplementationOnce(async () => { f.session.fingerprint = 'other'; return synthetic(); });
  expect(await f.connect()).toEqual({ ok: false, issue: 'access' });
  expect(f.store.load).not.toHaveBeenCalled();
  expect(f.provider).not.toHaveBeenCalled();
});

it('separates closing a view from explicit revocation without deleting copies', async () => {
  const f = fixture();
  await f.connect(); await f.send();
  await f.run({ ...tab, action: 'close' });
  expect(f.auth.revoke).not.toHaveBeenCalled();
  await f.connect();
  expect(await f.run({ ...tab, action: 'revoke' })).toEqual({ ok: true, connection: null });
  expect(f.auth.revoke).toHaveBeenCalledOnce();
  expect(await f.send()).toEqual({ ok: false, issue: 'expired' });
  expect(f.copies.size).toBe(1);
});

it('rejects invalid IPC actions and never lets a draft payload supply the event contents', async () => {
  const f = fixture();
  for (const action of ['deleteAll', 'publish', 'remove', 'forget']) {
    expect(await f.run({ ...tab, action } as Parameters<typeof f.run>[0])).toEqual({ ok: false, issue: 'invalid' });
  }
  expect(f.auth.connect).not.toHaveBeenCalled();
  await f.connect();
  const draft = { ...tab, action: 'publish' as const, eventId: f.event.id, expectedRevision: 1, title: 'Unconfirmed' };
  expect(await f.run(draft)).toMatchObject({ ok: true });
  expect(f.copy().summary).toBe(f.event.title);
});

it('does not strand the entire account if the view closes during the final coordinator check', async () => {
  const f = fixture();
  await f.connect();
  let resolve!: (value: TeamCalendarSnapshot) => void;
  f.team.calendarEvents.mockResolvedValueOnce(structuredClone(f.page))
    .mockImplementationOnce(() => new Promise(done => { resolve = done; }));
  const first = f.send();
  await vi.waitFor(() => expect(f.team.calendarEvents).toHaveBeenCalledTimes(2));
  await f.run({ ...tab, action: 'close' });
  expect(await first).toEqual({ ok: false, issue: 'cancelled' });
  expect(f.requests).toHaveLength(0);
  expect(await f.connect()).toMatchObject({ connection: { calendar: 'new' } });
  resolve(f.page);
  expect(await f.send()).toMatchObject({ ok: true });
  expect(f.requests).toHaveLength(2);
});

it('blocks changes if the project is archived while the copy is being checked', async () => {
  const f = fixture();
  await f.connect(); await f.send();
  f.event.revision++; f.event.title = 'New title';
  f.provider.mockImplementationOnce(async () => {
    Object.assign(f.workspace.projects[0]!, { archived: true });
    return Response.json(f.copy());
  });
  expect(await f.send()).toEqual({ ok: false, issue: 'access' });
  expect(f.requests).toHaveLength(2);
  expect(f.copy().summary).toBe('Review a new design');
});

it('allows a later update when a precondition prevented a deletion', async () => {
  const f = fixture();
  await f.connect(); await f.send();
  f.team.calendarEvents.mockResolvedValueOnce(structuredClone(f.page))
    .mockResolvedValueOnce({ ...f.page, events: [{ ...f.event, revision: 2 }] });
  expect(await f.send('remove')).toEqual({ ok: false, issue: 'stale' });
  expect(f.requests.at(-1)?.method).toBe('GET');
  expect(await f.status()).toMatchObject({ connection: { links: [{ pending: false }] } });
  f.event.revision++; f.event.title = 'New title';
  expect(await f.send()).toMatchObject({ ok: true });
  expect(f.requests.at(-1)).toMatchObject({ method: 'PATCH', match: '"1"' });
});

it.each(['location', 'description'])('protects an added %s after the write acknowledgement was lost', async field => {
  const f = fixture();
  await f.connect(); f.lose('POST');
  expect(await f.send()).toEqual({ ok: false, issue: 'offline' });
  f.copy()[field] = 'Added in Google Calendar';
  f.copy().etag = '"after"';
  expect(await f.send('remove')).toEqual({ ok: false, issue: 'conflict' });
  const url = new URL(String(f.provider.mock.calls.at(-1)![0]));
  expect(url.searchParams.get('fields')).toContain(field);
  expect(f.requests.at(-1)?.method).toBe('GET');
});

it('protects private properties added by another application after a lost POST reply', async () => {
  const f = fixture();
  await f.connect(); f.lose('POST');
  expect(await f.send()).toEqual({ ok: false, issue: 'offline' });
  const receipt = structuredClone([...f.disk]);
  const properties = f.copy().extendedProperties as { private: Record<string, string> };
  properties.private.otherApp = 'Added in Google Calendar';
  f.copy().etag = '"after"';
  const annotated = structuredClone(f.copy());
  expect(await f.send('remove')).toEqual({ ok: false, issue: 'conflict' });
  expect(f.requests.slice(2).map(r => r.method)).toEqual(['GET']);
  const url = new URL(String(f.provider.mock.calls.at(-1)![0]));
  expect(url.searchParams.get('fields')).toContain('extendedProperties/private');
  expect(f.copy()).toEqual(annotated);
  expect([...f.disk]).toEqual(receipt);
});

it('requires explicit reset and verifies that the secondary calendar is still missing', async () => {
  const f = fixture();
  const reset = () => f.run({ ...tab, action: 'resetCalendar' });
  await f.connect(); await f.send();
  expect(await reset()).toEqual({ ok: false, issue: 'invalid' });
  const missing = () => new Response(null, { status: 404 });
  f.provider.mockResolvedValueOnce(missing()).mockResolvedValueOnce(missing());
  expect(await f.send()).toEqual({ ok: false, issue: 'missingCalendar' });
  expect(await reset()).toEqual({ ok: false, issue: 'conflict' });
  const calls = f.provider.mock.calls.length;
  expect(await reset()).toEqual({ ok: false, issue: 'invalid' });
  expect(f.provider).toHaveBeenCalledTimes(calls);
  expect(await f.status()).toMatchObject({ connection: { links: [{ eventId: f.event.id }] } });
  f.provider.mockResolvedValueOnce(missing()).mockResolvedValueOnce(missing());
  expect(await f.send()).toEqual({ ok: false, issue: 'missingCalendar' });
  f.provider.mockResolvedValueOnce(missing());
  expect(await reset()).toMatchObject({ connection: { links: [], calendar: 'new' } });
  expect(f.requests.filter(r => r.method !== 'GET')).toHaveLength(2);
});

it.each([false, true])('leaves no uncertain receipt after a blocked write (existing copy %s)', async existing => {
  const f = fixture();
  await f.connect(); await f.send();
  const original = structuredClone([...f.disk]);
  if (!existing) f.event.id = randomUUID();
  f.event.revision++; f.event.title = 'New agenda item';
  f.team.calendarEvents.mockResolvedValueOnce(structuredClone(f.page))
    .mockResolvedValueOnce({ ...f.page, events: [{ ...f.event, revision: 3 }] });
  expect(await f.send()).toEqual({ ok: false, issue: 'stale' });
  expect(f.requests.slice(2).map(item => item.method)).toEqual(existing ? ['GET'] : []);
  expect([...f.disk]).toEqual(original);
});

it('keeps an interrupted DELETE pending when a second removal fails its final team check', async () => {
  const f = fixture();
  await f.connect(); await f.send();
  const original = f.copy();
  f.lose('DELETE');
  expect(await f.send('remove')).toEqual({ ok: false, issue: 'offline' });
  f.copies.set(String(original.id), original);
  f.team.calendarEvents.mockResolvedValueOnce(structuredClone(f.page))
    .mockResolvedValueOnce({ ...f.page, events: [{ ...f.event, revision: 2 }] });
  expect(await f.send('remove')).toEqual({ ok: false, issue: 'stale' });
  expect(await f.status()).toMatchObject({ connection: { links: [{ pending: true }] } });
  expect(f.requests.slice(2).map(r => r.method)).toEqual(['GET', 'DELETE', 'GET']);

  expect(await f.send()).toMatchObject({ connection: { links: [{ pending: false }] } });
  expect(f.requests.slice(-2).map(r => r.method)).toEqual(['GET', 'PATCH']);
  expect(f.requests.at(-1)?.match).toBe(original.etag);
});

it('resolves an interrupted removal when recovering the subsequent conditional update', async () => {
  const f = fixture();
  await f.connect(); await f.send();
  const original = structuredClone(f.copy());
  f.lose('DELETE');
  expect(await f.send('remove')).toEqual({ ok: false, issue: 'offline' });
  f.copies.set(String(original.id), original);
  f.lose('PATCH');
  expect(await f.send()).toEqual({ ok: false, issue: 'offline' });
  f.restart();
  await f.connect();
  const count = f.requests.length;
  expect(await f.send()).toMatchObject({ connection: { links: [{ pending: false }] } });
  expect(f.requests.slice(count).map(item => item.method)).toEqual(['GET']);
});
