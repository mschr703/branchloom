import { randomUUID } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { reminderReader } from '../../src/main/background-reminder-source';
import { BackgroundReminders, type ReminderToast } from '../../src/main/background-reminders';
import { StudioStore } from '../../src/main/store';
import { saveTeamCalendarEvent } from '../../src/main/team-calendar';
import type { TeamConnectionStore } from '../../src/main/team-connection-store';
import { TeamCoordinatorHttp } from '../../src/main/team-coordinator-http';
import type { TeamJoinAttemptStore } from '../../src/main/team-join-attempt';
import { TeamRemoteClient } from '../../src/main/team-remote-client';
import { acceptTeamMemberInvite, createTeamMemberInvite, createTeamWorkspace, setTeamProjectAccess }
  from '../../src/main/team-workspace';
import type { TeamCalendarMutationInput } from '../../src/shared/team-calendar';
import { DEFAULT_TEAM_REMINDER_PREFERENCES } from '../../src/shared/team-reminder-rules';

// From the team server to the notification: a real server, and for each device a real client and file.
// Only the clock and Windows are replaced.
const zone = process.env.TZ;
const choices = { preferences: { ...DEFAULT_TEAM_REMINDER_PREFERENCES, quietStart: '00:00', quietEnd: '00:00' },
  language: 'de' as const, dismissed: [], snoozed: {}, heard: [] };
let root = '';
let url = '';
let store: StudioStore;
let coordinator: TeamCoordinatorHttp;
beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), 'branchloom-reminder-team-'));
  store = new StudioStore(join(root, 'studio.sqlite'));
  coordinator = new TeamCoordinatorHttp(store);
  url = await coordinator.start();
});
afterEach(async () => {
  if (zone === undefined) delete process.env.TZ; else process.env.TZ = zone;
  await coordinator.close(); store.close(); rmSync(root, { recursive: true, force: true });
});

/** Every time in this file is Berlin time on the day of the meeting. */
const clock = (time: string) => new Date(`2026-12-22T${time}:00+01:00`);
const between = (start: string, end: string) => ({ startsAt: clock(start).toISOString(), endsAt: clock(end).toISOString() });

/** A meeting at 11:00 for a member and an admin. The organizer and a guest belong to the team but are not invited. */
function team() {
  const project = store.createProject({ name: 'Synthetic project', path: root });
  const { workspaceId, credential, owner } = createTeamWorkspace(store.db,
    { workspaceName: 'Synthetic team', projectId: project.id, ownerName: 'Organizer' });
  const joined = (role: 'admin' | 'editor' | 'viewer') => acceptTeamMemberInvite(store.db,
    createTeamMemberInvite(store.db, credential, workspaceId, role).secret, role);
  const member = joined('editor'), admin = joined('admin'), guest = joined('viewer');
  const { event } = saveTeamCalendarEvent(store, { credential, projectId: project.id, eventId: null, expectedRevision: 0,
    mutationId: randomUUID(), kind: 'meeting', title: 'Synthetic planning', ...between('11:00', '12:00'),
    timeZone: 'Europe/Berlin', agenda: 'Synthetic agenda', participantIds: [member.member.id, admin.member.id],
    cardId: null, cancelled: false });

  /** A device of this person. It has known the meeting since 09:00. */
  async function device(person: typeof member, timeZone = 'Europe/Berlin') {
    const { id: memberId, displayName, role } = person.member;
    const connections = { get: async (id: string) => id === workspaceId ? { workspaceId, memberId, displayName, role,
      coordinatorUrl: url, credential: person.credential } : null } as TeamConnectionStore;
    const remote = new TeamRemoteClient(connections, {} as TeamJoinAttemptStore);
    const file = join(root, `${randomUUID()}.json`), toasts: Array<ReminderToast & { time: string }> = [];
    let now = '09:00', planned: Date[] = [];
    /** Every step is a new process on the same file, and this file never contains a title. */
    const run = async (step: (reminders: BackgroundReminders) => Promise<unknown>) => {
      process.env.TZ = timeZone;
      await step(new BackgroundReminders({ file, accounts: async () => [{ workspaceId, memberId }],
        read: reminderReader(connections, remote, () => null), now: () => clock(now), wait: async () => undefined,
        deliver: async (toast) => { toasts.push({ time: now, ...toast }); return 'shown'; }, locked: () => false,
        schedule: { apply: async (times) => { planned = times; return 'planned'; }, remove: async () => undefined } }));
      expect(readFileSync(file, 'utf8')).not.toContain('Synthetic');
    };
    const check = () => run((reminders) => reminders.check());
    /** Windows checks more often than there is something to say. */
    const at = async (...times: string[]) => { for (const time of times) { now = time; await check(); await check(); } };
    const change = async (patch: Partial<TeamCalendarMutationInput>) => {
      const scope = { workspaceId, projectId: project.id, expectedMemberId: memberId };
      const current = (await remote.calendarEvents(scope)).events[0]!;
      return (await remote.saveCalendarEvent({ ...current, cancelled: false, ...patch, ...scope,
        eventId: current.id, expectedRevision: current.revision, mutationId: randomUUID() })).event;
    };
    await run((reminders) => reminders.save({ ...choices, enabled: true }));
    await check();
    expect(toasts).toEqual([]);
    return { run, at, change, toasts, said: () => toasts.map(({ time, body }) => `${time} ${body}`), planned: () => planned };
  }
  return { project, event, organizer: { credential, member: owner }, member, admin, guest, device };
}

it('tells every device of the invited people once about a move and reminds it once for the new time', async () => {
  const { event, organizer, member, admin, guest, device } = team();
  const calendar = await device(organizer), outsiders = [calendar, await device(guest)];
  const invited = [await device(member), await device(member), await device(admin)];
  await calendar.change(between('15:00', '16:00'));
  for (const { at, planned, toasts } of invited) {
    await at('09:15');
    expect(planned()).toEqual([clock('14:45')]);
    await at('10:45', '14:45');
    expect(toasts).toEqual([
      { time: '09:15', id: event.id, title: 'Synthetic planning', body: 'Verschoben: Meeting, heute, 15:00 Uhr statt 11:00 Uhr' },
      { time: '14:45', id: event.id, title: 'Synthetic planning', body: 'Meeting um 15:00 Uhr' }]);
  }
  for (const { at, toasts } of outsiders) {
    await at('09:15', '10:45', '14:45');
    expect(toasts).toEqual([]);
  }
});

it('puts a cancellation in the place of the reminder and never reminds again', async () => {
  const { event, organizer, member, admin, device } = team();
  // The second device was off when the reminder was due.
  const calendar = await device(organizer), reminded = await device(member), off = await device(admin);
  await reminded.at('10:45');
  await calendar.change({ cancelled: true });
  for (const { at, planned } of [reminded, off]) {
    await at('10:50', '11:30');
    expect(planned()).toEqual([]);
  }
  const cancelled = { time: '10:50', id: event.id, title: 'Synthetic planning', body: 'Abgesagt: Meeting, heute, 11:00 Uhr' };
  expect(reminded.toasts).toEqual([{ ...cancelled, time: '10:45', body: 'Meeting um 11:00 Uhr' }, cancelled]);
  expect(off.toasts).toEqual([cancelled]);
});

it('claims nothing while the team server is unreachable and then tells two moves as one', async () => {
  const { event, organizer, member, device } = team();
  const calendar = await device(organizer), laptop = await device(member);
  await calendar.change(between('13:00', '14:00'));
  await coordinator.close();
  await laptop.at('09:30', '10:45');
  url = await coordinator.start();
  await calendar.change(between('15:00', '16:00'));
  await laptop.at('10:50', '12:45', '14:45');
  expect(laptop.toasts).toEqual([
    // The reminder it knew became due while nobody answered.
    { time: '10:45', id: event.id, title: 'Teamtermin um 11:00 Uhr',
      body: 'Zuletzt bestätigt am 22. Dez., 09:00 Uhr. Der aktuelle Stand ließ sich nicht prüfen.' },
    { time: '10:50', id: event.id, title: 'Synthetic planning', body: 'Verschoben: Meeting, heute, 15:00 Uhr statt 11:00 Uhr' },
    { time: '14:45', id: event.id, title: 'Synthetic planning', body: 'Meeting um 15:00 Uhr' }]);
});

it('says nothing on the device where the person moved the meeting, and tells their other device once', async () => {
  const { organizer, admin, device } = team();
  const calendar = await device(organizer), here = await device(admin), other = await device(admin);
  const moved = await here.change(between('14:00', '15:00'));
  await here.run((reminders) => reminders.saved(moved));
  await here.at('09:15');
  // The same again, but somebody else changes only the title before the next check.
  const again = await here.change(between('15:00', '16:00'));
  await here.run((reminders) => reminders.saved(again));
  await calendar.change({ title: 'Synthetic retitled' });
  for (const { at } of [here, other]) await at('09:30', '10:45', '13:45', '14:45');
  expect(here.said()).toEqual(['14:45 Meeting um 15:00 Uhr']);
  expect(other.said()).toEqual(['09:30 Verschoben: Meeting, heute, 15:00 Uhr statt 11:00 Uhr', '14:45 Meeting um 15:00 Uhr']);
});

it('says nothing about a change that the person settled in the bell, only about the next one', async () => {
  const { organizer, member, device } = team();
  const calendar = await device(organizer), laptop = await device(member);
  const moved = await calendar.change(between('15:00', '16:00'));
  await laptop.run((reminders) => reminders.save({ ...choices, heard: [moved] }));
  await laptop.at('09:15', '10:45');
  await calendar.change({ cancelled: true });
  await laptop.at('11:00', '14:45');
  expect(laptop.said()).toEqual(['11:00 Abgesagt: Meeting, heute, 15:00 Uhr']);
});

it('says nothing to a person who lost access before the check', async () => {
  const { project, organizer, member, admin, device } = team();
  const calendar = await device(organizer), removed = await device(member), still = await device(admin);
  await calendar.change(between('15:00', '16:00'));
  setTeamProjectAccess(store.db, organizer.credential, project.id, member.member.id, 'none');
  for (const { at } of [removed, still]) await at('09:15', '10:45', '14:45');
  expect(removed.toasts).toEqual([]);
  expect(still.toasts).toHaveLength(2);
});

it('names the times of each person in their own time zone', async () => {
  const { organizer, member, admin, device } = team();
  const calendar = await device(organizer), berlin = await device(member), tokyo = await device(admin, 'Asia/Tokyo');
  await calendar.change(between('17:00', '18:00'));
  for (const { at } of [berlin, tokyo]) await at('09:15', '16:45');
  expect(berlin.said()).toEqual(['09:15 Verschoben: Meeting, heute, 17:00 Uhr statt 11:00 Uhr', '16:45 Meeting um 17:00 Uhr']);
  // Eight hours ahead, the new time is already on the next day.
  expect(tokyo.said()).toEqual([
    '09:15 Verschoben: Meeting, 23. Dez., 01:00 Uhr statt heute, 19:00 Uhr', '16:45 Meeting um 01:00 Uhr']);
});
