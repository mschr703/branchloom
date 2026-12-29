import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { StudioStore } from '../../src/main/store';
import { listTeamCalendarEvents, saveTeamCalendarEvent } from '../../src/main/team-calendar';
import { TeamCoordinatorHttp } from '../../src/main/team-coordinator-http';
import { TeamRemoteAccessDeniedError, TeamRemoteClient } from '../../src/main/team-remote-client';
import type { TeamConnectionStore } from '../../src/main/team-connection-store';
import type { TeamJoinAttemptStore } from '../../src/main/team-join-attempt';
import { acceptTeamMemberInvite, createTeamMemberInvite, createTeamWorkspace,
  revokeTeamMember, setTeamProjectAccess } from '../../src/main/team-workspace';
import type { TeamCalendarMutationInput } from '../../src/shared/team-calendar';

const sample = (participantIds: string[], cardId: string | null = null): TeamCalendarMutationInput => ({
  eventId: null, expectedRevision: 0, mutationId: randomUUID(), kind: 'meeting',
  title: 'Review the prototype', startsAt: '2026-12-10T09:00:00.000Z',
  endsAt: '2026-12-10T09:30:00.000Z', timeZone: 'Europe/Paris',
  agenda: 'Look at the current design and agree on the next step.', participantIds,
  cardId, cancelled: false,
});

it('keeps shared meetings across restart with guarded revisions and idempotent commands', () => {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-team-calendar-'));
  const database = join(root, 'studio.sqlite');
  let store = new StudioStore(database);
  try {
    const project = store.createProject({ name: 'Synthetic project', path: root });
    const card = store.createCard({ projectId: project.id,
      columnId: store.snapshot(project.id).columns[0]!.id, title: 'Prototype', description: '' });
    const owner = createTeamWorkspace(store.db, { workspaceName: 'Synthetic team',
      projectId: project.id, ownerName: 'Owner' });
    const admin = acceptTeamMemberInvite(store.db,
      createTeamMemberInvite(store.db, owner.credential, owner.workspaceId, 'admin').secret, 'Admin');
    const editor = acceptTeamMemberInvite(store.db,
      createTeamMemberInvite(store.db, owner.credential, owner.workspaceId, 'editor').secret, 'Editor');
    const payload = { ...sample([admin.member.id, editor.member.id], card.id), managerLeadMinutes: 30 as const };
    const scope = { projectId: project.id, credential: owner.credential };
    const created = saveTeamCalendarEvent(store, { ...scope, ...payload });
    expect(created).toMatchObject({ repeated: false, event: { revision: 1,
      kind: 'meeting', cardId: card.id, participantIds: [admin.member.id, editor.member.id].sort() } });
    expect(saveTeamCalendarEvent(store, { ...scope, ...payload })).toEqual({ event: created.event, repeated: true });
    expect(created.event.managerLeadMinutes).toBe(30);
    expect(() => saveTeamCalendarEvent(store, { ...scope, ...payload, managerLeadMinutes: 5 })).toThrow(/mutation already used/);
    expect(() => saveTeamCalendarEvent(store, { ...scope, ...payload,
      title: 'Different command' })).toThrow(/mutation already used/);
    expect(() => saveTeamCalendarEvent(store, { projectId: project.id, credential: editor.credential,
      ...sample([]) })).toThrow(/not permitted/);
    expect(listTeamCalendarEvents(store, { projectId: project.id, credential: editor.credential }).events)
      .toEqual([created.event]);
    const change = { ...payload, managerLeadMinutes: undefined, eventId: created.event.id, expectedRevision: 1,
      mutationId: randomUUID(), startsAt: '2026-12-10T10:00:00.000Z',
      endsAt: '2026-12-10T10:30:00.000Z', kind: 'review' as const };
    const updated = saveTeamCalendarEvent(store, { projectId: project.id,
      credential: admin.credential, ...change });
    expect(updated.event).toMatchObject({ revision: 2, kind: 'review', startsAt: change.startsAt });
    expect(updated.event.managerLeadMinutes).toBe(30);
    expect(() => saveTeamCalendarEvent(store, { ...scope, ...change,
      mutationId: randomUUID() })).toThrow(/changed/);
    store.close(); store = new StudioStore(database);
    expect(listTeamCalendarEvents(store, { projectId: project.id, credential: owner.credential }).events)
      .toEqual([updated.event]);
    revokeTeamMember(store.db, owner.credential, editor.member.id);
    expect(listTeamCalendarEvents(store, { projectId: project.id, credential: owner.credential })
      .events[0]?.participantIds).toEqual([admin.member.id]);
    expect(() => listTeamCalendarEvents(store, { projectId: project.id,
      credential: editor.credential })).toThrow();
    const cancel = saveTeamCalendarEvent(store, { projectId: project.id, credential: owner.credential,
      ...change, participantIds: [admin.member.id], eventId: updated.event.id,
      expectedRevision: 2, mutationId: randomUUID(), cancelled: true });
    expect(cancel.event.cancelledAt).not.toBeNull();
    expect(() => saveTeamCalendarEvent(store, { ...scope, ...change, eventId: updated.event.id,
      expectedRevision: 3, mutationId: randomUUID() })).toThrow(/changed/);
  } finally { store.close(); rmSync(root, { recursive: true, force: true }); }
});

it('rejects foreign cards, inaccessible participants, invalid times, and project read removal', () => {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-team-calendar-invalid-'));
  const store = new StudioStore(join(root, 'studio.sqlite'));
  try {
    const project = store.createProject({ name: 'Synthetic project', path: root });
    const otherPath = join(root, 'other'); mkdirSync(otherPath);
    const other = store.createProject({ name: 'Other project', path: otherPath });
    const foreign = store.createCard({ projectId: other.id,
      columnId: store.snapshot(other.id).columns[0]!.id, title: 'Foreign', description: '' });
    const owner = createTeamWorkspace(store.db, { workspaceName: 'Synthetic team',
      projectId: project.id, ownerName: 'Owner' });
    const member = acceptTeamMemberInvite(store.db,
      createTeamMemberInvite(store.db, owner.credential, owner.workspaceId, 'viewer').secret, 'Viewer');
    const save = (data: TeamCalendarMutationInput) => saveTeamCalendarEvent(store,
      { credential: owner.credential, projectId: project.id, ...data });
    expect(() => save(sample([], foreign.id))).toThrow(/Invalid team calendar card/);
    expect(() => save({ ...sample([]), participantIds: [randomUUID()] })).toThrow(/participant/);
    expect(() => save({ ...sample([]), endsAt: '2026-12-10T08:00:00.000Z' })).toThrow(/Invalid/);
    expect(() => save({ ...sample([]), timeZone: 'Moon/Base' })).toThrow(/Invalid/);
    expect(() => save({ ...sample([member.member.id]), managerLeadMinutes: 123 as 15 })).toThrow(/Invalid/);
    expect(() => save({ ...sample([]), managerLeadMinutes: 0 })).toThrow(/Invalid/);
    expect(() => save({ ...sample([]), title: 'bad\u0000title' })).toThrow(/Invalid/);
    setTeamProjectAccess(store.db, owner.credential, project.id, member.member.id, 'none');
    expect(() => listTeamCalendarEvents(store, { projectId: project.id,
      credential: member.credential })).toThrow(/not permitted/);
  } finally { store.close(); rmSync(root, { recursive: true, force: true }); }
});

it('can still edit and cancel an event after an invited person has left, but never invites them again', () => {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-team-calendar-left-'));
  const store = new StudioStore(join(root, 'studio.sqlite'));
  try {
    const project = store.createProject({ name: 'Synthetic project', path: root });
    const owner = createTeamWorkspace(store.db, { workspaceName: 'Synthetic team', projectId: project.id, ownerName: 'Owner' });
    const enter = (name: string) => acceptTeamMemberInvite(store.db,
      createTeamMemberInvite(store.db, owner.credential, owner.workspaceId, 'editor').secret, name).member.id;
    const gone = enter('Left the team'), closed = enter('Lost the project'), everyone = [owner.owner.id, gone, closed];
    const save = (input: TeamCalendarMutationInput) => saveTeamCalendarEvent(store, { projectId: project.id, credential: owner.credential, ...input }).event;
    const first = save(sample(everyone)), second = save(sample(everyone));
    revokeTeamMember(store.db, owner.credential, gone);
    setTeamProjectAccess(store.db, owner.credential, project.id, closed, 'none');
    // Both forms were open before that and still name everybody.
    const change = (eventId: string, expectedRevision: number, patch: Partial<TeamCalendarMutationInput> = {}) =>
      save({ ...sample(everyone), eventId, expectedRevision, ...patch });
    const participantIds = [owner.owner.id];
    expect(change(first.id, 1, { cancelled: true })).toMatchObject({ revision: 2, cancelledAt: expect.any(String), participantIds });
    expect(change(second.id, 1, { title: 'Synthetic retitled' })).toMatchObject({ revision: 2, title: 'Synthetic retitled', participantIds });
    expect(listTeamCalendarEvents(store, { projectId: project.id, credential: owner.credential }).events.map(({ participantIds }) => participantIds))
      .toEqual([participantIds, participantIds]);
    for (const id of [gone, closed]) {
      expect(() => save(sample([id]))).toThrow(/participant/);
      expect(() => change(second.id, 2, { participantIds: [id] })).toThrow(/participant/);
    }
  } finally { store.close(); rmSync(root, { recursive: true, force: true }); }
});

it('reads a large calendar with the longest agendas over HTTP', async () => {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-team-calendar-large-'));
  const store = new StudioStore(join(root, 'studio.sqlite')), host = new TeamCoordinatorHttp(store);
  try {
    const project = store.createProject({ name: 'Synthetic project', path: root });
    const owner = createTeamWorkspace(store.db, { workspaceName: 'Synthetic team', projectId: project.id, ownerName: 'Owner' });
    const { credential, workspaceId } = owner, memberId = owner.owner.id, agenda = '会'.repeat(4_000);
    store.db.transaction(() => {
      for (let index = 0; index < 250; index++) saveTeamCalendarEvent(store, { projectId: project.id, credential, ...sample([memberId]), agenda });
    })();
    const coordinatorUrl = await host.start();
    const client = new TeamRemoteClient({ get: async () => ({ coordinatorUrl, workspaceId, credential, memberId }) } as unknown as TeamConnectionStore, {} as TeamJoinAttemptStore);
    const { events, truncated } = await client.calendarEvents({ workspaceId, projectId: project.id, expectedMemberId: memberId });
    expect([events.length, events.every((event) => event.agenda === agenda), truncated]).toEqual([250, true, false]);
  } finally { await host.close(); store.close(); rmSync(root, { recursive: true, force: true }); }
});

it('serves the same checked event to two clients and denies member writes over HTTP', async () => {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-team-calendar-http-'));
  const store = new StudioStore(join(root, 'studio.sqlite'));
  const host = new TeamCoordinatorHttp(store);
  try {
    const project = store.createProject({ name: 'Synthetic project', path: root });
    const owner = createTeamWorkspace(store.db, { workspaceName: 'Synthetic team',
      projectId: project.id, ownerName: 'Owner' });
    const viewer = acceptTeamMemberInvite(store.db,
      createTeamMemberInvite(store.db, owner.credential, owner.workspaceId, 'viewer').secret, 'Viewer');
    const base = await host.start();
    const client = (credential: string, memberId: string) => new TeamRemoteClient({
      get: async () => ({ coordinatorUrl: base, workspaceId: owner.workspaceId, credential, memberId }),
    } as unknown as TeamConnectionStore, {} as TeamJoinAttemptStore);
    const admin = client(owner.credential, owner.owner.id);
    const reader = client(viewer.credential, viewer.member.id);
    const scope = { workspaceId: owner.workspaceId, projectId: project.id, expectedMemberId: owner.owner.id };
    const readerScope = { ...scope, expectedMemberId: viewer.member.id };
    expect((await admin.calendarEvents(scope)).supportsManagerLead).toBe(true);
    const created = await admin.saveCalendarEvent({ ...scope, ...sample([viewer.member.id]), managerLeadMinutes: 0 });
    expect(created.event.managerLeadMinutes).toBe(0);
    expect(created.event.title).toBe('Review the prototype');
    expect((await reader.calendarEvents(readerScope)).events).toEqual([created.event]);
    await expect(reader.saveCalendarEvent({ ...readerScope, ...sample([viewer.member.id]), managerLeadMinutes: 60 }))
      .rejects.toThrow('not permitted');
    const cleared = await admin.saveCalendarEvent({ ...scope, ...sample([viewer.member.id]),
      eventId: created.event.id, expectedRevision: 1, managerLeadMinutes: null });
    expect(cleared.event.managerLeadMinutes).toBeUndefined();
    expect((await reader.calendarEvents(readerScope)).events).toEqual([cleared.event]);
    const second = await admin.saveCalendarEvent({ ...scope, ...sample([]) });
    expect((await reader.calendarEvents(readerScope)).events).toHaveLength(2);
    expect(second.event.id).not.toBe(created.event.id);
    const alternate = acceptTeamMemberInvite(store.db,
      createTeamMemberInvite(store.db, owner.credential, owner.workspaceId, 'admin').secret, 'Admin');
    const replacement = client(alternate.credential, alternate.member.id);
    await expect(replacement.saveCalendarEvent({ ...scope, ...sample([]) })).rejects.toBeInstanceOf(TeamRemoteAccessDeniedError);
    const ownScope = { ...scope, expectedMemberId: alternate.member.id };
    expect((await replacement.calendarEvents(ownScope)).events).toHaveLength(2);
    expect((await replacement.saveCalendarEvent({ ...ownScope, ...sample([]) })).event.createdBy).toBe(alternate.member.id);
  } finally { await host.close(); store.close(); rmSync(root, { recursive: true, force: true }); }
});

it.each(['read', 'save'] as const)('pins a calendar %s before dispatch and rejects responses from replaced sessions', async (action) => {
  const memberId = randomUUID();
  const workspaceId = randomUUID();
  const projectId = randomUUID();
  const connection = { workspaceId, memberId, coordinatorUrl: 'https://test.invalid', credential: randomUUID() };
  const get = vi.fn(async () => ({ ...connection }));
  const request = vi.fn<typeof fetch>();
  const client = new TeamRemoteClient({ get } as unknown as TeamConnectionStore, {} as TeamJoinAttemptStore, request);
  const command = sample([]);
  const run = (expectedMemberId: string) => {
    const scope = { workspaceId, projectId, expectedMemberId };
    return action === 'read' ? client.calendarEvents(scope) : client.saveCalendarEvent({ ...scope, ...command });
  };
  for (const id of [undefined, '', randomUUID()]) {
    await expect(run(id as string)).rejects.toBeInstanceOf(TeamRemoteAccessDeniedError);
  }
  // The account can also change between checking the selected member and obtaining the request credentials.
  get.mockResolvedValueOnce({ ...connection }).mockResolvedValueOnce({ ...connection, memberId: randomUUID() });
  await expect(run(memberId)).rejects.toBeInstanceOf(TeamRemoteAccessDeniedError);
  expect(request).not.toHaveBeenCalled();

  const now = new Date().toISOString();
  const event = { ...command, id: randomUUID(), projectId, revision: 1, createdBy: memberId,
    createdAt: now, updatedAt: now, cancelledAt: null };
  for (const change of [{ credential: randomUUID() }, { memberId: randomUUID() }]) {
    request.mockImplementationOnce(async () => {
      Object.assign(connection, change);
      return Response.json(action === 'read' ? { projectId, events: [event], observedAt: now, truncated: false }
        : { event, repeated: false });
    });
    await expect(run(memberId)).rejects.toBeInstanceOf(TeamRemoteAccessDeniedError);
  }
  expect(request).toHaveBeenCalledTimes(2);
  const [url, init] = request.mock.calls[0]!;
  expect(url).toBe(connection.coordinatorUrl + '/v1/projects/' + projectId + '/calendar/events');
  if (action === 'read') {
    expect(init?.method).toBe('GET');
    expect(init?.body).toBeUndefined();
  } else {
    expect(init?.method).toBe('POST');
    expect(JSON.parse(String(init?.body))).toStrictEqual(command);
  }
});

it('does not silently write a reminder as a regular event to an older server or trust a changed reply', async () => {
  const memberId = randomUUID(), workspaceId = randomUUID(), projectId = randomUUID();
  const scope = { projectId, workspaceId, expectedMemberId: memberId };
  const connection = { workspaceId, memberId, coordinatorUrl: 'https://test.invalid', credential: randomUUID() };
  const get = async () => connection;
  const request = vi.fn<typeof fetch>();
  const client = new TeamRemoteClient({ get } as unknown as TeamConnectionStore, {} as TeamJoinAttemptStore, request);
  const now = new Date().toISOString();
  request.mockResolvedValueOnce(Response.json({ projectId, events: [], observedAt: now, truncated: false }));
  expect((await client.calendarEvents(scope)).supportsManagerLead).toBeUndefined();
  const payload = { ...sample([memberId]), managerLeadMinutes: 5 as const };
  const event = { ...payload, id: randomUUID(), projectId, createdBy: memberId, revision: 1, cancelledAt: null, createdAt: now, updatedAt: now };
  request.mockResolvedValueOnce(Response.json({ event: { ...event, managerLeadMinutes: 15 }, repeated: false }));
  await expect(client.saveCalendarEvent({ ...scope, ...payload })).rejects.toThrow(/invalid/);
  const body = JSON.parse(String(request.mock.calls[1]![1]?.body));
  expect(body).toMatchObject({ reminderKind: 'meeting', managerLeadMinutes: 5 });
  expect(body).not.toHaveProperty('kind');
  request.mockResolvedValueOnce(Response.json({ projectId, events: [{ ...event, managerLeadMinutes: 999 }],
    observedAt: now, truncated: false }));
  await expect(client.calendarEvents(scope)).rejects.toThrow(/invalid/);
});

it('rejects events beyond the complete visible 500-event project calendar', () => {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-team-calendar-limit-'));
  const store = new StudioStore(join(root, 'studio.sqlite'));
  try {
    const project = store.createProject({ name: 'Synthetic project', path: root });
    const owner = createTeamWorkspace(store.db, { workspaceName: 'Synthetic team',
      projectId: project.id, ownerName: 'Owner' });
    for (let index = 0; index < 500; index++) saveTeamCalendarEvent(store, {
      credential: owner.credential, projectId: project.id, ...sample([]),
    });
    expect(listTeamCalendarEvents(store, { credential: owner.credential,
      projectId: project.id })).toMatchObject({ truncated: false, events: expect.any(Array) });
    expect(listTeamCalendarEvents(store, { credential: owner.credential,
      projectId: project.id }).events).toHaveLength(500);
    expect(() => saveTeamCalendarEvent(store, { credential: owner.credential,
      projectId: project.id, ...sample([]) })).toThrow(/full/);
  } finally { store.close(); rmSync(root, { recursive: true, force: true }); }
});

it('keeps an existing archived card link editable and cancellable but rejects a new link', () => {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-team-calendar-archived-'));
  const store = new StudioStore(join(root, 'studio.sqlite'));
  try {
    const project = store.createProject({ name: 'Synthetic project', path: root });
    const card = store.createCard({ projectId: project.id,
      columnId: store.snapshot(project.id).columns[0]!.id, title: 'Archived task', description: '' });
    const owner = createTeamWorkspace(store.db, { workspaceName: 'Synthetic team',
      projectId: project.id, ownerName: 'Owner' });
    const scope = { credential: owner.credential, projectId: project.id };
    const linked = saveTeamCalendarEvent(store, { ...scope, ...sample([], card.id) }).event;
    store.setCardArchived({ id: card.id, archived: true });
    const edited = saveTeamCalendarEvent(store, { ...scope, ...sample([], card.id),
      eventId: linked.id, expectedRevision: linked.revision,
      title: 'Review the archived task' }).event;
    expect(edited).toMatchObject({ cardId: card.id, revision: 2, title: 'Review the archived task' });
    expect(() => saveTeamCalendarEvent(store, { ...scope, ...sample([], card.id) }))
      .toThrow(/Invalid team calendar card/);
    const cancelled = saveTeamCalendarEvent(store, { ...scope, ...sample([], card.id),
      eventId: edited.id, expectedRevision: edited.revision, cancelled: true }).event;
    expect(cancelled).toMatchObject({ cardId: card.id, revision: 3 });
    expect(cancelled.cancelledAt).not.toBeNull();
  } finally { store.close(); rmSync(root, { recursive: true, force: true }); }
});
