import { randomUUID } from 'node:crypto';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { GoogleCalendar } from '../../src/main/google-calendar';
import type { CalendarIndex } from '../../src/main/google-calendar-store';
import { removeFolder } from '../../src/main/remove-folder';
import { StudioStore } from '../../src/main/store';
import type { TeamConnectionStore } from '../../src/main/team-connection-store';
import { TeamCoordinatorHttp } from '../../src/main/team-coordinator-http';
import type { TeamJoinAttemptStore } from '../../src/main/team-join-attempt';
import { TeamRemoteAccessDeniedError, TeamRemoteClient } from '../../src/main/team-remote-client';
import { acceptTeamMemberInvite, createTeamMemberInvite, createTeamWorkspace } from '../../src/main/team-workspace';

it('lets a viewer publish only an assigned event and rechecks coordinator access before updating it', async () => {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-google-calendar-'));
  const store = new StudioStore(join(root, 'studio.sqlite'));
  const host = new TeamCoordinatorHttp(store);
  let calendar: GoogleCalendar | undefined;
  try {
    const project = store.createProject({ name: 'Synthetic project', path: root });
    const owner = createTeamWorkspace(store.db, { workspaceName: 'Synthetic team',
      projectId: project.id, ownerName: 'Owner' });
    const viewer = acceptTeamMemberInvite(store.db,
      createTeamMemberInvite(store.db, owner.credential, owner.workspaceId, 'viewer').secret, 'Viewer');
    const coordinatorUrl = await host.start();
    const client = (memberId: string, credential: string) => new TeamRemoteClient({
      get: async () => ({ coordinatorUrl, workspaceId: owner.workspaceId, memberId, credential }),
    } as unknown as TeamConnectionStore, {} as TeamJoinAttemptStore);
    const writer = client(owner.owner.id, owner.credential);
    const reader = client(viewer.member.id, viewer.credential);
    const scope = { workspaceId: owner.workspaceId, projectId: project.id, expectedMemberId: owner.owner.id };
    const tab = { ...scope, expectedMemberId: viewer.member.id, sessionId: randomUUID() };
    const meeting = {
      eventId: null, expectedRevision: 0, mutationId: randomUUID(), kind: 'review' as const,
      title: 'Prototype review', startsAt: '2026-12-10T09:00:00.000Z', endsAt: '2026-12-10T09:30:00.000Z',
      timeZone: 'Europe/Paris', agenda: 'Team notes', participantIds: [viewer.member.id], cardId: null, cancelled: false,
    };
    const { event } = await writer.saveCalendarEvent({ ...scope, ...meeting });
    const { event: other } = await writer.saveCalendarEvent({ ...scope, ...meeting, mutationId: randomUUID(),
      title: 'Owner review', participantIds: [owner.owner.id] });
    expect((await reader.calendarEvents(tab)).events).toContainEqual(other);
    await expect(reader.saveCalendarEvent({ ...tab, ...meeting, mutationId: randomUUID(), title: 'Viewer draft' }))
      .rejects.toBeInstanceOf(TeamRemoteAccessDeniedError);

    let index: CalendarIndex | undefined;
    const provider = vi.fn<typeof fetch>();
    calendar = new GoogleCalendar('demo.apps.googleusercontent.com', {
      connect: async () => ({ accessToken: 'test-access', subject: 'test-viewer', expiresAt: Date.now() + 60_000 }),
      revoke: async () => {},
    }, reader, async () => coordinatorUrl, {
      load: async account => structuredClone(index ?? { account, calendarId: null, creating: false, links: [] }),
      save: async data => { index = structuredClone(data); },
    }, provider);
    expect(await calendar.run({ ...tab, action: 'connect' })).toMatchObject({ ok: true });
    const publish = { ...tab, action: 'publish' as const, eventId: event.id, expectedRevision: event.revision };
    expect(await calendar.run({ ...publish, eventId: other.id, expectedRevision: other.revision }))
      .toEqual({ ok: false, issue: 'stale' });
    expect(provider).not.toHaveBeenCalled();

    let copy: Record<string, unknown> = {};
    provider.mockResolvedValueOnce(Response.json({ id: 'demo@group.calendar.google.com' }))
      .mockImplementationOnce(async (_url, init) => {
        copy = { ...JSON.parse(String(init?.body)), status: 'confirmed', etag: '"1"' };
        return Response.json(copy);
      });
    const draft = { ...publish, title: 'Viewer draft', startsAt: '2026-12-10T09:15:00.000Z' };
    expect(await calendar.run(draft)).toEqual({ ok: true, connection: { expiresAt: expect.any(Number), calendar: 'ready',
      links: [{ eventId: event.id, revision: event.revision, pending: false, version: expect.stringMatching(/^[0-9a-f]{64}$/) }] } });
    expect(copy).toMatchObject({ summary: event.title, start: { dateTime: event.startsAt }, visibility: 'private' });

    const { event: changed } = await writer.saveCalendarEvent({ ...scope, ...meeting, eventId: event.id,
      expectedRevision: event.revision, mutationId: randomUUID(), title: 'Updated review' });
    expect(await calendar.run(publish)).toEqual({ ok: false, issue: 'stale' });
    expect(provider).toHaveBeenCalledTimes(2);

    // Revoke while Google is returning the existing copy, after the initial permission check.
    provider.mockImplementationOnce(async () => {
      await writer.revokeHostedMember({ ...scope, memberId: viewer.member.id });
      return Response.json(copy);
    });
    expect(await calendar.run({ ...publish, expectedRevision: changed.revision })).toEqual({ ok: false, issue: 'access' });
    expect(provider.mock.calls.map(([, init]) => init?.method)).toEqual(['POST', 'POST', 'GET']);
    expect(await calendar.run({ ...tab, action: 'status' })).toEqual({ ok: true, connection: null });
    expect(await calendar.run(publish)).toEqual({ ok: false, issue: 'expired' });
  } finally {
    calendar?.close();
    await host.close();
    store.close();
    removeFolder(root);
  }
});
