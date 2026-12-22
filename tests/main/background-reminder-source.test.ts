import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { reminderReader } from '../../src/main/background-reminder-source';
import { StudioStore } from '../../src/main/store';
import { saveTeamCalendarEvent } from '../../src/main/team-calendar';
import type { TeamConnectionSecret, TeamConnectionStore } from '../../src/main/team-connection-store';
import { TeamCoordinatorHttp } from '../../src/main/team-coordinator-http';
import type { TeamJoinAttemptStore } from '../../src/main/team-join-attempt';
import { TeamRemoteClient } from '../../src/main/team-remote-client';
import { acceptTeamMemberInvite, createTeamMemberInvite, createTeamWorkspace, revokeTeamMember, setTeamProjectAccess }
  from '../../src/main/team-workspace';

let root = '';
let store: StudioStore;
let coordinator: TeamCoordinatorHttp;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'branchloom-reminder-source-'));
  store = new StudioStore(join(root, 'studio.sqlite'));
  coordinator = new TeamCoordinatorHttp(store);
});
afterEach(async () => { await coordinator.close(); store.close(); rmSync(root, { recursive: true, force: true }); });

function team() {
  const project = store.createProject({ name: 'Synthetic project', path: root });
  const owner = createTeamWorkspace(store.db, { workspaceName: 'Synthetic team', projectId: project.id, ownerName: 'Owner' });
  const member = acceptTeamMemberInvite(store.db,
    createTeamMemberInvite(store.db, owner.credential, owner.workspaceId, 'editor').secret, 'Member');
  const { event } = saveTeamCalendarEvent(store, { credential: owner.credential, projectId: project.id, eventId: null,
    expectedRevision: 0, mutationId: randomUUID(), kind: 'meeting', title: 'Synthetic meeting',
    startsAt: '2026-12-22T10:00:00.000Z', endsAt: '2026-12-22T11:00:00.000Z', timeZone: 'Europe/Berlin', agenda: '',
    participantIds: [member.member.id], cardId: null, cancelled: false });
  return { project, owner, member, event };
}

function reader(connection: TeamConnectionSecret, database: () => Database.Database | null = () => null) {
  const connections = { get: async (id: string) => id === connection.workspaceId ? connection : null } as TeamConnectionStore;
  const remote = new TeamRemoteClient(connections, {} as TeamJoinAttemptStore);
  return { read: reminderReader(connections, remote, database), account: connection };
}

const saved = (workspaceId: string, member: { credential: string; member: { id: string } }, coordinatorUrl: string): TeamConnectionSecret =>
  ({ workspaceId, memberId: member.member.id, displayName: 'Member', role: 'editor', coordinatorUrl, credential: member.credential });

it('reads current events from the coordinator and reports lost access as an answer', async () => {
  const { project, owner, member, event } = team();
  const url = await coordinator.start();
  const { read, account } = reader(saved(owner.workspaceId, member, url));
  expect(await read(account)).toEqual({ state: 'confirmed', projects: [{ projectId: project.id, events: [event] }] });

  setTeamProjectAccess(store.db, owner.credential, project.id, member.member.id, 'none');
  expect(await read(account)).toEqual({ state: 'confirmed', projects: [] });

  revokeTeamMember(store.db, owner.credential, member.member.id);
  expect(await read(account)).toEqual({ state: 'denied' });
});

it('reports an unreachable coordinator without claiming anything about events', async () => {
  const { owner, member } = team();
  const url = await coordinator.start();
  await coordinator.close();
  const { read, account } = reader(saved(owner.workspaceId, member, url));
  expect(await read(account)).toEqual({ state: 'offline' });
});

it('treats a connection that left this device as lost access', async () => {
  const { owner, member } = team();
  const { read } = reader(saved(owner.workspaceId, member, 'http://127.0.0.1:9'));
  expect(await read({ workspaceId: randomUUID(), memberId: member.member.id })).toEqual({ state: 'denied' });
  expect(await read({ workspaceId: owner.workspaceId, memberId: randomUUID() })).toEqual({ state: 'denied' });
});

it('reads a team hosted on this device from its own database while the host is closed', async () => {
  const { project, owner, member, event } = team();
  const file = join(root, 'studio.sqlite');
  store.close();
  let requests = 0;
  const probe = new Database(file, { readonly: true, fileMustExist: true });
  const { read, account } = reader(saved(owner.workspaceId, member, 'http://127.0.0.1:9'), () => { requests++; return probe; });
  expect(await read(account)).toEqual({ state: 'confirmed', projects: [{ projectId: project.id, events: [event] }] });
  expect(requests).toBe(1);
  probe.close();

  store = new StudioStore(file);
  revokeTeamMember(store.db, owner.credential, member.member.id);
  const live = reader(saved(owner.workspaceId, member, 'http://127.0.0.1:9'), () => store.db);
  expect(await live.read(account)).toEqual({ state: 'denied' });
});

it('does not mistake an unreadable local calendar for lost access', async () => {
  const { project, owner, member } = team();
  store.db.exec('ALTER TABLE team_calendar_events RENAME TO moved_events');
  const { read, account } = reader(saved(owner.workspaceId, member, 'http://127.0.0.1:9'), () => store.db);
  expect(await read(account)).toEqual({ state: 'confirmed', projects: [{ projectId: project.id, events: 'offline' }] });
  store.db.exec('ALTER TABLE team_members RENAME TO moved_members');
  expect(await read(account)).toEqual({ state: 'offline' });
});
