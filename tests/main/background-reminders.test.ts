import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { BackgroundReminders, type ReminderAccount, type ReminderRead, type ReminderToast }
  from '../../src/main/background-reminders';
import { DEFAULT_TEAM_REMINDER_PREFERENCES, type TeamReminderPreferences } from '../../src/shared/team-reminder-rules';
import type { TeamCalendarEvent } from '../../src/shared/team-calendar';

const workspaceId = '11111111-1111-4111-8111-111111111111';
const projectId = '22222222-2222-4222-8222-222222222222';
const memberId = '33333333-3333-4333-8333-333333333333';
const eventId = '44444444-4444-4444-8444-444444444444';
const account: ReminderAccount = { workspaceId, memberId };
const daytime: TeamReminderPreferences = { ...DEFAULT_TEAM_REMINDER_PREFERENCES, quietStart: '00:00', quietEnd: '00:00' };

const meeting = (patch: Partial<TeamCalendarEvent> = {}): TeamCalendarEvent => ({
  id: eventId, projectId, kind: 'meeting', title: 'Synthetic planning', startsAt: '2026-12-22T10:00:00.000Z',
  endsAt: '2026-12-22T11:00:00.000Z', timeZone: 'Europe/Berlin', agenda: 'Synthetic private agenda',
  participantIds: [memberId], cardId: null, revision: 1, cancelledAt: null, createdBy: memberId,
  createdAt: '2026-12-21T10:00:00.000Z', updatedAt: '2026-12-21T10:00:00.000Z', ...patch,
});

const confirmed = (...events: TeamCalendarEvent[]): ReminderRead =>
  ({ state: 'confirmed', projects: [{ projectId, events }] });

const zone = process.env.TZ;
let directory = '';
beforeEach(() => { process.env.TZ = 'Europe/Berlin'; directory = mkdtempSync(join(tmpdir(), 'branchloom-reminders-')); });
afterEach(() => {
  rmSync(directory, { recursive: true, force: true });
  if (zone === undefined) delete process.env.TZ; else process.env.TZ = zone;
});

/** One device. `start()` models a fresh process on the same profile. */
function device() {
  const world = {
    now: '2026-12-22T08:00:00.000Z',
    accounts: [account] as ReminderAccount[] | Error,
    read: confirmed() as ReminderRead | ((reads: number) => ReminderRead),
    reads: 0, locked: false, waits: 0,
    delivery: 'shown' as 'shown' | 'failed' | 'unknown',
    scheduleFails: false,
    toasts: [] as ReminderToast[],
    scheduled: null as string[] | null,
    scheduleCalls: 0,
    file: join(directory, 'background-reminders.json'),
  };
  const start = () => new BackgroundReminders({
    file: world.file,
    accounts: async () => { if (world.accounts instanceof Error) throw world.accounts; return world.accounts; },
    read: async () => { world.reads++; return typeof world.read === 'function' ? world.read(world.reads) : world.read; },
    deliver: async (toast) => { world.toasts.push(toast); return world.delivery; },
    locked: () => world.locked,
    schedule: {
      apply: async (times, current, notBefore) => {
        if (world.scheduleFails) throw new Error('Denied');
        const token = JSON.stringify([times, notBefore]);
        if (token !== current) { world.scheduleCalls++; world.scheduled = times.map((time) => time.toISOString()); }
        return token;
      },
      remove: async () => { world.scheduleCalls++; world.scheduled = null; },
    },
    now: () => new Date(world.now),
    wait: async () => { world.waits++; },
  });
  return { world, start };
}

async function enabled(patch: Partial<TeamReminderPreferences> = {}) {
  const { world, start } = device();
  await start().save({ enabled: true, preferences: { ...daytime, ...patch }, language: 'de', dismissed: [], snoozed: {} });
  return { world, start, check: () => start().check() };
}

it('schedules the event lead across restarts without a second toast, and waits for confirmation when offline', async () => {
  const { world, check } = await enabled();
  world.read = confirmed(meeting({ managerLeadMinutes: 60 }));
  await check();
  expect(world.scheduled).toEqual(['2026-12-22T09:00:00.000Z']);
  expect(readFileSync(world.file, 'utf8')).not.toContain('Synthetic planning');
  world.now = '2026-12-22T09:00:00.000Z';
  world.read = { state: 'offline' };
  await check();
  expect(world.toasts).toEqual([]);
  world.read = confirmed(meeting({ managerLeadMinutes: 30, revision: 2 }));
  await check();
  expect(world.scheduled).toEqual(['2026-12-22T09:30:00.000Z']);
  world.now = '2026-12-22T09:30:00.000Z';
  await check(); await check();
  expect(world.toasts).toHaveLength(1);
  world.read = confirmed(meeting({ managerLeadMinutes: 0, revision: 3 }));
  world.now = '2026-12-22T10:00:00.000Z';
  await check();
  expect(world.toasts).toHaveLength(1);
});

it('withdraws a manager reminder when the appointment or attendee is removed', async () => {
  for (const patch of [{ cancelledAt: '2026-12-22T08:30:00.000Z' }, { participantIds: [] }]) {
    const { world, check } = await enabled();
    world.read = confirmed(meeting({ managerLeadMinutes: 60 }));
    await check();
    world.now = '2026-12-22T09:00:00.000Z';
    world.read = confirmed(meeting({ managerLeadMinutes: 60, revision: 2, ...patch }));
    await check();
    expect(world.scheduled).toEqual([]);
    expect(world.toasts).toEqual([]);
  }
});

describe('background reminders after Branchloom was closed', () => {
  it('stays off until the person turns it on and then schedules the next reminder', async () => {
    const { world, start } = device();
    world.read = confirmed(meeting());
    await start().save({ preferences: daytime, language: 'de', dismissed: [], snoozed: {} });
    await start().check();
    expect(world).toMatchObject({ reads: 0, scheduled: null, toasts: [] });
    expect(await start().status()).toMatchObject({ enabled: false, scheduled: false, startedByWindowsAt: null });

    await start().save({ enabled: true, preferences: daytime, language: 'de', dismissed: [], snoozed: {} });
    await start().check();
    expect(world.scheduled).toEqual(['2026-12-22T09:45:00.000Z']);
    expect(await start().status()).toMatchObject({ enabled: true, scheduled: true,
      lastCheck: { at: world.now, complete: true }, problem: null });
  });

  it('delivers one due reminder and never repeats it in a later process', async () => {
    const { world, check } = await enabled();
    world.read = confirmed(meeting());
    await check();
    expect(world.toasts).toEqual([]);
    world.now = '2026-12-22T09:45:00.000Z';
    await check();
    await check();
    world.now = '2026-12-22T10:20:00.000Z';
    await check();
    expect(world.toasts).toHaveLength(1);
    expect(world.toasts[0]).toMatchObject({ id: eventId, title: 'Synthetic planning', body: 'Meeting um 11:00 Uhr' });
    expect(world.scheduled).toEqual([]);
  });

  it('replaces the old time after a confirmed move and reminds once for the new time', async () => {
    const { world, check } = await enabled();
    world.read = confirmed(meeting());
    await check();
    world.read = confirmed(meeting({ startsAt: '2026-12-22T12:00:00.000Z', endsAt: '2026-12-22T13:00:00.000Z', revision: 2 }));
    world.now = '2026-12-22T09:45:00.000Z';
    await check();
    expect(world.toasts).toEqual([]);
    expect(world.scheduled).toEqual(['2026-12-22T11:45:00.000Z']);
    world.now = '2026-12-22T11:45:00.000Z';
    await check();
    await check();
    expect(world.toasts.map((toast) => toast.body)).toEqual(['Meeting um 13:00 Uhr']);
  });

  it('reminds again when a meeting moves after its first reminder', async () => {
    const { world, check } = await enabled();
    world.read = confirmed(meeting());
    world.now = '2026-12-22T09:45:00.000Z';
    await check();
    world.read = confirmed(meeting({ startsAt: '2026-12-22T14:00:00.000Z', endsAt: '2026-12-22T15:00:00.000Z', revision: 2 }));
    world.now = '2026-12-22T13:45:00.000Z';
    await check();
    // Windows replaces an older notification that has the same identity.
    expect(world.toasts.map((toast) => [toast.id, toast.body])).toEqual([
      [eventId, 'Meeting um 11:00 Uhr'], [eventId, 'Meeting um 15:00 Uhr']]);
  });

  it.each([
    ['cancelled', confirmed(meeting({ cancelledAt: '2026-12-22T09:00:00.000Z' }))],
    ['without this person', confirmed(meeting({ participantIds: [] }))],
    ['deleted', confirmed()],
    ['in a project without access', { state: 'confirmed', projects: [{ projectId, events: 'denied' }] } as ReminderRead],
    ['in a removed project', { state: 'confirmed', projects: [] } as ReminderRead],
    ['in a team without access', { state: 'denied' } as ReminderRead],
  ])('suppresses a reminder for an event that is now %s, even when the team is offline later', async (_label, read) => {
    const { world, check } = await enabled();
    world.read = confirmed(meeting());
    await check();
    expect(world.scheduled).toHaveLength(1);
    world.read = read;
    await check();
    expect(world.scheduled).toEqual([]);
    world.read = { state: 'offline' };
    world.now = '2026-12-22T09:45:00.000Z';
    await check();
    expect(world.toasts).toEqual([]);
  });

  it('drops reminders when the saved team or its account is no longer on this device', async () => {
    const { world, check } = await enabled();
    world.read = confirmed(meeting());
    await check();
    world.accounts = [{ workspaceId, memberId: '55555555-5555-4555-8555-555555555555' }];
    world.read = { state: 'offline' };
    world.now = '2026-12-22T09:45:00.000Z';
    await check();
    expect(world.toasts).toEqual([]);
    expect(readFileSync(world.file, 'utf8')).not.toContain(projectId);
  });

  it('shows an unverified reminder without a title when the team stays unreachable', async () => {
    const { world, check } = await enabled();
    world.read = confirmed(meeting());
    await check();
    world.read = { state: 'offline' };
    world.now = '2026-12-22T09:45:00.000Z';
    await check();
    await check();
    expect(world.waits).toBeGreaterThan(0);
    expect(world.toasts).toHaveLength(1);
    expect(world.toasts[0]!.title).toBe('Teamtermin um 11:00 Uhr');
    expect(world.toasts[0]!.body).toBe('Zuletzt bestätigt am 22. Dez., 09:00 Uhr. Der aktuelle Stand ließ sich nicht prüfen.');
    // The connection returns. The same time was already announced on this device.
    world.read = confirmed(meeting());
    await check();
    expect(world.toasts).toHaveLength(1);
  });

  it('uses the answer of a retry when the network needs a moment after waking up', async () => {
    const { world, check } = await enabled();
    world.read = confirmed(meeting());
    await check();
    world.reads = 0;
    world.read = (reads) => reads < 2 ? { state: 'offline' } : confirmed(meeting({ cancelledAt: '2026-12-22T09:30:00.000Z' }));
    world.now = '2026-12-22T09:45:00.000Z';
    await check();
    expect(world.toasts).toEqual([]);
    expect(world.waits).toBe(1);
  });

  it('keeps one unreachable project from hiding the others', async () => {
    const other = '66666666-6666-4666-8666-666666666666';
    const { world, start, check } = await enabled();
    world.read = { state: 'confirmed', projects: [{ projectId, events: [meeting()] },
      { projectId: other, events: [meeting({ id: '77777777-7777-4777-8777-777777777777', projectId: other, title: 'Other project' })] }] };
    await check();
    world.read = { state: 'confirmed', projects: [{ projectId, events: 'offline' },
      { projectId: other, events: [meeting({ id: '77777777-7777-4777-8777-777777777777', projectId: other, title: 'Other project' })] }] };
    world.now = '2026-12-22T09:45:00.000Z';
    await check();
    expect(world.toasts.map((toast) => toast.title).sort()).toEqual(['Other project', 'Teamtermin um 11:00 Uhr']);
    expect((await start().status()).lastCheck).toEqual({ at: world.now, complete: false });
  });

  it('catches up once while the event is still running and never afterwards', async () => {
    const running = await enabled();
    running.world.read = confirmed(meeting());
    running.world.now = '2026-12-22T10:40:00.000Z';
    await running.check();
    await running.check();
    expect(running.world.toasts.map((toast) => toast.body)).toEqual(['Meeting läuft seit 11:00 Uhr']);

    rmSync(running.world.file);
    const ended = await enabled();
    ended.world.read = confirmed(meeting());
    ended.world.now = '2026-12-22T11:00:00.000Z';
    await ended.check();
    expect(ended.world.toasts).toEqual([]);
  });

  it('holds a reminder until quiet hours end and drops it when the event is over by then', async () => {
    const { world, check } = await enabled({ quietStart: '22:00', quietEnd: '08:00' });
    // 06:00 to 07:00 ends during quiet hours. 07:45 to 09:00 still runs at 08:00 local time.
    world.now = '2026-12-22T20:00:00.000Z';
    world.read = confirmed(
      meeting({ startsAt: '2026-12-23T05:00:00.000Z', endsAt: '2026-12-23T06:00:00.000Z' }),
      meeting({ id: '77777777-7777-4777-8777-777777777777', title: 'Early review', kind: 'review',
        startsAt: '2026-12-23T06:45:00.000Z', endsAt: '2026-12-23T08:00:00.000Z' }));
    await check();
    expect(world.scheduled).toEqual(['2026-12-23T07:00:00.000Z']);
    world.now = '2026-12-23T06:30:00.000Z';
    await check();
    expect(world.toasts).toEqual([]);
    world.now = '2026-12-23T07:00:00.000Z';
    await check();
    expect(world.toasts.map((toast) => [toast.title, toast.body])).toEqual([['Early review', 'Review läuft seit 07:45 Uhr']]);
  });

  it('keeps the planned instant when the clock changes between planning and delivery', async () => {
    const { world, check } = await enabled({ leadMinutes: 1440 });
    world.now = '2027-03-26T12:00:00.000Z';
    // Sunday 09:00 summer time. One day earlier is still winter time.
    world.read = confirmed(meeting({ startsAt: '2027-03-28T07:00:00.000Z', endsAt: '2027-03-28T08:00:00.000Z' }));
    await check();
    expect(world.scheduled).toEqual(['2027-03-27T07:00:00.000Z']);
    world.now = '2027-03-27T07:00:00.000Z';
    await check();
    expect(world.toasts[0]!.body).toBe('Meeting am 28. März, 09:00 Uhr');
  });

  it('hides title and kind while Windows is locked', async () => {
    const { world, check } = await enabled();
    world.read = confirmed(meeting());
    world.locked = true;
    world.now = '2026-12-22T09:45:00.000Z';
    await check();
    expect(world.toasts[0]).toMatchObject({ title: 'Teamtermin um 11:00 Uhr', body: 'Einzelheiten stehen in Branchloom.' });
    expect(JSON.stringify(world.toasts)).not.toContain('Synthetic');
  });

  it('respects reminders that were finished or postponed inside Branchloom', async () => {
    const { world, start, check } = await enabled();
    world.read = confirmed(meeting());
    const key = `${eventId}@2026-12-22T10:00:00.000Z`;
    const choices = { preferences: daytime, language: 'de' as const, dismissed: [] as string[], snoozed: {} };
    await start().save({ ...choices, snoozed: { [key]: '2026-12-22T09:55:00.000Z' } });
    world.now = '2026-12-22T09:46:00.000Z';
    await check();
    expect(world.toasts).toEqual([]);
    expect(world.scheduled).toEqual(['2026-12-22T09:55:00.000Z']);
    await start().save({ ...choices, dismissed: [key] });
    world.now = '2026-12-22T09:55:00.000Z';
    await check();
    expect(world.toasts).toEqual([]);
    expect(world.scheduled).toEqual([]);
  });

  it('repeats a reminder only once after the person postponed it', async () => {
    const { world, start, check } = await enabled();
    world.read = confirmed(meeting());
    world.now = '2026-12-22T09:45:00.000Z';
    await check();
    await start().save({ preferences: daytime, language: 'de', dismissed: [],
      snoozed: { [`${eventId}@2026-12-22T10:00:00.000Z`]: '2026-12-22T09:55:00.000Z' } });
    await check();
    expect(world.toasts).toHaveLength(1);
    world.now = '2026-12-22T09:55:00.000Z';
    await check();
    await check();
    expect(world.toasts).toHaveLength(2);
  });

  it('tries again when Windows refused a notification and reports the problem', async () => {
    const { world, start, check } = await enabled();
    world.read = confirmed(meeting());
    world.delivery = 'failed';
    world.now = '2026-12-22T09:45:00.000Z';
    await check();
    expect((await start().status()).problem).toBe('notification');
    world.delivery = 'shown';
    await check();
    await check();
    expect(world.toasts).toHaveLength(2);
    expect((await start().status()).problem).toBeNull();
  });

  it('records a reminder before it is shown, so a crash cannot repeat it', async () => {
    const { world, check } = await enabled();
    world.read = confirmed(meeting());
    world.now = '2026-12-22T09:45:00.000Z';
    const saved = () => (JSON.parse(readFileSync(world.file, 'utf8')) as { delivered: string[] }).delivered;
    let duringDelivery: string[] = [];
    const push = world.toasts.push.bind(world.toasts);
    world.toasts.push = (toast) => { duringDelivery = saved(); return push(toast); };
    await check();
    expect(duringDelivery).toEqual([`${eventId}@2026-12-22T10:00:00.000Z`]);
  });

  it('does not guess when saved connections cannot be read', async () => {
    const { world, start, check } = await enabled();
    world.read = confirmed(meeting());
    await check();
    world.accounts = new Error('Saved team connections could not be decrypted.');
    world.now = '2026-12-22T09:45:00.000Z';
    await check();
    expect(world.toasts).toEqual([]);
    expect((await start().status()).problem).toBe('connections');
  });

  it('removes the Windows schedule and planned reminders when it is turned off', async () => {
    const { world, start, check } = await enabled();
    world.read = confirmed(meeting());
    await check();
    await start().save({ enabled: false, preferences: daytime, language: 'de', dismissed: [], snoozed: {} });
    expect(world.scheduled).toBeNull();
    expect(readFileSync(world.file, 'utf8')).not.toContain(projectId);
    world.now = '2026-12-22T09:45:00.000Z';
    await check();
    expect(world.toasts).toEqual([]);
  });

  it('pauses together with the general calendar reminder switch', async () => {
    const { world, start, check } = await enabled();
    world.read = confirmed(meeting());
    await start().save({ preferences: { ...daytime, enabled: false }, language: 'de', dismissed: [], snoozed: {} });
    world.now = '2026-12-22T09:45:00.000Z';
    await check();
    expect(world.toasts).toEqual([]);
    expect(world.scheduled).toBeNull();
    expect(await start().status()).toMatchObject({ enabled: true, scheduled: false });
  });

  it('reports a schedule that Windows refused instead of claiming success', async () => {
    const { world, start } = device();
    world.scheduleFails = true;
    const status = await start().save({ enabled: true, preferences: daytime, language: 'de', dismissed: [], snoozed: {} });
    expect(status).toMatchObject({ enabled: true, scheduled: false, problem: 'schedule' });
  });

  it('leaves the Windows schedule alone while nothing changed or the switch is off', async () => {
    const { world, start } = device();
    const choices = { preferences: daytime, language: 'de' as const, dismissed: [], snoozed: {} };
    await start().save(choices);
    expect(world.scheduleCalls).toBe(0);
    await start().save({ ...choices, enabled: true });
    world.read = confirmed(meeting());
    await start().check();
    expect(world.scheduleCalls).toBe(2);
    await start().check();
    await start().save(choices);
    expect(world.scheduleCalls).toBe(2);
    // The desktop registers again after its start, because the task may be gone or point to an old folder.
    await start().check(undefined, true);
    expect(world.scheduleCalls).toBe(3);
  });

  it('cleans up a leftover schedule when Windows starts a check that nobody asked for', async () => {
    const { world, start } = device();
    world.scheduled = ['2026-12-22T09:45:00.000Z'];
    await start().check();
    expect(world.scheduled).toBeNull();
  });

  it('keeps Windows from starting a check while an update replaces the program', async () => {
    const { world, start, check } = await enabled();
    world.read = confirmed(meeting(), meeting({ id: '77777777-7777-4777-8777-777777777777',
      startsAt: '2026-12-22T14:00:00.000Z', endsAt: '2026-12-22T15:00:00.000Z' }));
    world.now = '2026-12-22T09:40:00.000Z';
    await check();
    expect(world.scheduled).toEqual(['2026-12-22T09:45:00.000Z', '2026-12-22T13:45:00.000Z']);
    await start().pause(new Date('2026-12-22T09:55:00.000Z'));
    expect(world.scheduled).toEqual(['2026-12-22T09:55:00.000Z', '2026-12-22T13:45:00.000Z']);
  });

  it('starts switched off when its saved file is damaged', async () => {
    const { world, start } = device();
    writeFileSync(world.file, '{"version":1,"enabled":"yes"');
    expect(await start().status()).toMatchObject({ enabled: false, problem: null });
  });

  it('saves neither titles nor agendas', async () => {
    const { world, check } = await enabled();
    world.read = confirmed(meeting());
    world.now = '2026-12-22T09:45:00.000Z';
    await check();
    expect(readFileSync(world.file, 'utf8')).not.toContain('Synthetic');
  });

  it('stops before the next notification when the person opens Branchloom', async () => {
    const { world, start } = await enabled();
    world.read = confirmed(meeting(), meeting({ id: '77777777-7777-4777-8777-777777777777', title: 'Second' }));
    world.now = '2026-12-22T09:45:00.000Z';
    const abort = new AbortController();
    const push = world.toasts.push.bind(world.toasts);
    world.toasts.push = (toast) => { abort.abort(); return push(toast); };
    await start().check(abort.signal);
    expect(world.toasts).toHaveLength(1);
    world.toasts.push = push;
    await start().check();
    expect(world.toasts).toHaveLength(2);
  });

  it('knows the next reminder while Branchloom is open', async () => {
    const { world, start, check } = await enabled();
    expect(await start().next()).toBeNull();
    world.read = confirmed(meeting());
    await check();
    expect(await start().next()).toEqual(new Date('2026-12-22T09:45:00.000Z'));
  });

  it('returns the event of a delivered notification only by its known identity', async () => {
    const { world, start, check } = await enabled();
    world.read = confirmed(meeting());
    world.now = '2026-12-22T09:45:00.000Z';
    await check();
    const target = { workspaceId, projectId, memberId, eventId, startsAt: '2026-12-22T10:00:00.000Z' };
    expect(await start().target(`type=click&tag=${eventId}`)).toEqual(target);
    // Windows may hand over a changed tag. One delivered reminder is still unambiguous, two are not.
    expect(await start().target('type=click&tag=4711')).toEqual(target);
    world.read = confirmed(meeting(), meeting({ id: '77777777-7777-4777-8777-777777777777' }));
    await check();
    expect(await start().target('type=click&tag=4711')).toBeNull();
  });
});
