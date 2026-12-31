import { closeSync, mkdtempSync, openSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { readFile, rename } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BackgroundReminders, type ReminderAccount, type ReminderRead, type ReminderToast }
  from '../../src/main/background-reminders';
import { DEFAULT_TEAM_REMINDER_PREFERENCES, type TeamReminderPreferences } from '../../src/shared/team-reminder-rules';
import type { TeamCalendarEvent } from '../../src/shared/team-calendar';

vi.mock('node:fs/promises', async (original) => {
  const fs = await original<typeof import('node:fs/promises')>();
  return { ...fs, readFile: vi.fn(fs.readFile), rename: vi.fn(fs.rename) };
});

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
    seen: undefined as (() => Promise<boolean>) | undefined,
    /** A number stands for so many attempts that Windows does not accept. */
    scheduleFails: false as boolean | number,
    registering: undefined as (() => void) | undefined,
    waiting: undefined as (() => Promise<void>) | undefined,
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
    seen: world.seen,
    schedule: {
      apply: async (times, current, notBefore) => {
        world.registering?.();
        if (typeof world.scheduleFails === 'number' ? world.scheduleFails-- > 0 : world.scheduleFails) throw new Error('Denied');
        const token = JSON.stringify([times, notBefore]);
        if (token !== current) { world.scheduleCalls++; world.scheduled = times.map((time) => time.toISOString()); }
        return token;
      },
      remove: async () => { world.scheduleCalls++; world.scheduled = null; },
    },
    now: () => new Date(world.now),
    wait: async () => { world.waits++; await world.waiting?.(); },
  });
  return { world, start };
}

async function enabled(patch: Partial<TeamReminderPreferences> = {}) {
  const { world, start } = device();
  await start().save({ enabled: true, preferences: { ...daytime, ...patch }, language: 'de', dismissed: [], snoozed: {}, heard: [] });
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
  for (const [patch, told] of [[{ cancelledAt: '2026-12-22T08:30:00.000Z' }, ['Abgesagt: Meeting, heute, 11:00 Uhr']], [{ participantIds: [] }, []]] as const) {
    const { world, check } = await enabled();
    world.read = confirmed(meeting({ managerLeadMinutes: 60 }));
    await check();
    world.now = '2026-12-22T09:00:00.000Z';
    world.read = confirmed(meeting({ managerLeadMinutes: 60, revision: 2, ...patch }));
    await check();
    expect(world.scheduled).toEqual([]);
    expect(world.toasts.map((toast) => toast.body)).toEqual(told);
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
    expect(world.toasts.splice(0).map((toast) => toast.body)).toEqual(['Verschoben: Meeting, heute, 13:00 Uhr statt 11:00 Uhr']);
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
    // Windows replaces an older notification that has the same identity. The move names the time that is due, so it is the reminder as well.
    expect(world.toasts.map((toast) => [toast.id, toast.body])).toEqual([
      [eventId, 'Meeting um 11:00 Uhr'], [eventId, 'Verschoben: Meeting, heute, 15:00 Uhr statt 11:00 Uhr']]);
    await check();
    expect(world.toasts).toHaveLength(2);
  });

  it.each([
    ['cancelled', confirmed(meeting({ revision: 2, cancelledAt: '2026-12-22T09:00:00.000Z' })), ['Abgesagt: Meeting, heute, 11:00 Uhr']],
    ['without this person', confirmed(meeting({ participantIds: [] }))],
    ['deleted', confirmed()],
    ['in a project without access', { state: 'confirmed', projects: [{ projectId, events: 'denied' }] } as ReminderRead],
    ['in a removed project', { state: 'confirmed', projects: [] } as ReminderRead],
    ['in a team without access', { state: 'denied' } as ReminderRead],
  ])('suppresses a reminder for an event that is now %s, even when the team is offline later', async (_label, read, told = []) => {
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
    expect(world.toasts.map((toast) => toast.body)).toEqual(told);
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
    world.read = (reads) => reads < 2 ? { state: 'offline' } : confirmed(meeting({ revision: 2, cancelledAt: '2026-12-22T09:30:00.000Z' }));
    world.now = '2026-12-22T09:45:00.000Z';
    await check();
    expect(world.toasts.map((toast) => toast.body)).toEqual(['Abgesagt: Meeting, heute, 11:00 Uhr']);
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

  it('never repeats a notification that Windows only left unconfirmed', async () => {
    const { world, check } = await enabled();
    world.delivery = 'unknown';
    world.read = confirmed(meeting());
    world.now = '2026-12-22T09:45:00.000Z';
    await check(); await check();
    expect(world.toasts).toHaveLength(1);
    world.read = confirmed(meeting({ startsAt: '2026-12-22T14:00:00.000Z', endsAt: '2026-12-22T15:00:00.000Z', revision: 2 }));
    await check(); await check();
    expect(world.toasts).toHaveLength(2);
  });

  it('keeps its promises when the clock of this device was wrong for a moment', async () => {
    const { world, start } = device(), check = () => start().check();
    world.read = confirmed(meeting());
    world.now = '2027-01-22T08:00:00.000Z';
    await start().save({ enabled: true, preferences: daytime, language: 'de', dismissed: [], snoozed: {}, heard: [] });
    world.now = '2026-12-22T08:00:00.000Z';
    await check();
    expect(world.scheduled).toEqual(['2026-12-22T09:45:00.000Z']);
    for (const now of ['2026-12-22T09:45:00.000Z', '2026-12-25T09:46:00.000Z', '2026-12-22T09:47:00.000Z']) {
      world.now = now;
      await check();
    }
    expect(world.toasts.map((toast) => toast.body)).toEqual(['Meeting um 11:00 Uhr']);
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

  it('registers a moved time again when Windows does not accept it at once', async () => {
    const { world, start, check } = await enabled();
    world.read = confirmed(meeting());
    await check();
    world.read = confirmed(meeting({ startsAt: '2026-12-22T14:00:00.000Z', endsAt: '2026-12-22T15:00:00.000Z', revision: 2 }));
    world.scheduleFails = 1;
    await check();
    expect(world.scheduled).toEqual(['2026-12-22T13:45:00.000Z']);
    expect(world.waits).toBe(1);
    expect(await start().status()).toMatchObject({ scheduled: true, problem: null });
  });

  it('reminds of a time that passed while Windows was still registering it', async () => {
    const { world, check } = await enabled();
    const soon = '55555555-5555-4555-8555-555555555555';
    world.read = confirmed(meeting(), meeting({ id: soon, startsAt: '2026-12-22T10:00:10.000Z' }));
    await check();
    world.now = '2026-12-22T09:45:00.000Z';
    world.registering = () => { world.now = '2026-12-22T09:45:15.000Z'; };
    await check();
    expect(world.toasts.map((toast) => toast.id)).toEqual([eventId, soon]);
    expect(world.scheduled).toEqual([]);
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

  it('keeps that pause when a check was about to register its times again', async () => {
    const { world, start } = await enabled();
    world.read = confirmed(meeting());
    world.scheduleFails = 1;
    const reminders = start();
    world.waiting = () => reminders.pause(new Date('2026-12-22T09:55:00.000Z'));
    await reminders.check();
    expect(world.scheduled).toEqual(['2026-12-22T09:55:00.000Z']);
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

describe('a saved file that another program uses just then', () => {
  const busy = (code: string) => Object.assign(new Error('Another program has this file open.'), { code });
  const fs = vi.importActual<typeof import('node:fs/promises')>('node:fs/promises');
  afterEach(async () => {
    vi.mocked(rename).mockImplementation((await fs).rename);
    vi.mocked(readFile).mockImplementation((await fs).readFile);
  });

  /** One meeting is due now, the next one in the afternoon. */
  async function due() {
    const { world, start, check } = await enabled();
    const afternoon = meeting({ id: '55555555-5555-4555-8555-555555555555', startsAt: '2026-12-22T14:00:00.000Z', endsAt: '2026-12-22T15:00:00.000Z' });
    world.read = confirmed(meeting(), afternoon);
    await check();
    world.now = '2026-12-22T09:45:00.000Z';
    return { world, start, check };
  }

  it.each(['EPERM', 'EACCES', 'EBUSY'])('still plans the next reminder after a moment (%s)', async (code) => {
    const { world, check } = await due();
    const { rename: replace } = await fs;
    let attempts = 0;
    vi.mocked(rename).mockImplementation(async (from, to) => { if (attempts++ % 2 === 0) throw busy(code); await replace(from, to); });
    await check(); await check();
    expect(world.toasts.map((toast) => toast.id)).toEqual([eventId]);
    expect(world.scheduled).toEqual(['2026-12-22T13:45:00.000Z']);
    expect(readdirSync(directory)).toEqual(['background-reminders.json']);
  });

  it.runIf(process.platform === 'win32')('still plans the next reminder when Windows itself refuses to replace it', async () => {
    const { world, check } = await due();
    const reader = openSync(world.file, 'r');
    setTimeout(() => closeSync(reader), 60);
    await check();
    expect(world.toasts.map((toast) => toast.id)).toEqual([eventId]);
    expect(world.scheduled).toEqual(['2026-12-22T13:45:00.000Z']);
  });

  it('shows nothing that it could not note, and keeps the schedule for another try', async () => {
    const { world, check } = await due();
    const before = readFileSync(world.file, 'utf8');
    vi.mocked(rename).mockRejectedValue(busy('EPERM'));
    await expect(check()).rejects.toThrow('Another program');
    expect(world.toasts).toEqual([]);
    expect(world.scheduled).toEqual(['2026-12-22T09:45:00.000Z', '2026-12-22T13:45:00.000Z']);
    expect(readFileSync(world.file, 'utf8')).toBe(before);
    expect(readdirSync(directory)).toEqual(['background-reminders.json']);
  });

  it.each(['EPERM', 'EACCES', 'EBUSY'])('is read again after a moment (%s)', async (code) => {
    const { start } = await due();
    vi.mocked(readFile).mockRejectedValueOnce(busy(code));
    expect(await start().status()).toMatchObject({ enabled: true, scheduled: true });
  });

  it('is not mistaken for a switch that is off when it stays busy', async () => {
    const { world, check } = await due();
    vi.mocked(readFile).mockRejectedValue(busy('EBUSY'));
    await expect(check()).rejects.toThrow('Another program');
    expect(world.scheduled).toEqual(['2026-12-22T09:45:00.000Z', '2026-12-22T13:45:00.000Z']);
    vi.mocked(readFile).mockImplementation((await fs).readFile);
    await check();
    expect(world.toasts.map((toast) => toast.id)).toEqual([eventId]);
  });
});

describe('what the person already saw in Windows', () => {
  const key = `${eventId}@2026-12-22T10:00:00.000Z`;
  const moved = { startsAt: '2026-12-22T14:00:00.000Z', endsAt: '2026-12-22T15:00:00.000Z', revision: 2 };
  const choices = { preferences: daytime, language: 'de' as const, dismissed: [], snoozed: {}, heard: [] };

  it('is reported to every later process, also after the switch was turned off', async () => {
    const { world, start, check } = await enabled();
    const seen = async () => (await start().status()).seen?.[memberId];
    world.seen = async () => true;
    world.read = confirmed(meeting());
    await check();
    expect(await seen()).toBeUndefined();
    world.now = '2026-12-22T09:45:00.000Z';
    await check();
    expect(await seen()).toEqual({ reminders: [key], changes: [] });
    await start().save({ ...choices, snoozed: { [key]: '2026-12-22T09:55:00.000Z' } });
    world.now = '2026-12-22T09:55:00.000Z';
    await check();
    world.read = confirmed(meeting(moved));
    await check();
    const all = { reminders: [key, `${key}#2026-12-22T09:55:00.000Z`], changes: [{ id: eventId, ...moved }] };
    expect(await seen()).toEqual(all);
    await start().save({ ...choices, enabled: false });
    expect(await seen()).toEqual(all);
    expect(readFileSync(world.file, 'utf8')).not.toContain('Synthetic');
  });

  it('belongs to one person and is forgotten when somebody else signs in on this device', async () => {
    const { world, start, check } = await enabled();
    world.seen = async () => true;
    world.read = confirmed(meeting());
    world.now = '2026-12-22T09:45:00.000Z';
    await check();
    expect(Object.keys((await start().status()).seen!)).toEqual([memberId]);
    world.accounts = [{ workspaceId, memberId: '99999999-9999-4999-8999-999999999999' }];
    await check();
    expect((await start().status()).seen).toBeUndefined();
  });

  it('starts again with the reminder when another lead time is still to come', async () => {
    const { world, start, check } = await enabled({ leadMinutes: 60 }), long = '2026-12-22T14:00:00.000Z';
    world.seen = async () => true;
    // The organizer chose one hour for the second meeting.
    const second = (managerLeadMinutes: 15 | 60) => meeting({ id: '77777777-7777-4777-8777-777777777777', startsAt: long, endsAt: '2026-12-22T15:00:00.000Z', managerLeadMinutes });
    world.read = confirmed(meeting(), second(60));
    world.now = '2026-12-22T09:00:00.000Z';
    await check();
    expect(world.toasts).toHaveLength(1);
    const lead = async (leadMinutes: 15 | 60) => { await start().save({ ...choices, preferences: { ...daytime, leadMinutes } }); await check(); };
    await lead(15);
    expect((await start().status()).seen?.[memberId]?.reminders).toEqual([]);
    expect(world.scheduled).toEqual(['2026-12-22T09:45:00.000Z', '2026-12-22T13:00:00.000Z']);
    world.now = '2026-12-22T09:45:00.000Z';
    await check(); await check();
    expect(world.toasts).toHaveLength(2);
    // A longer lead time has already passed. That is no reason to remind again.
    await lead(60);
    expect(world.toasts).toHaveLength(2);
    world.now = '2026-12-22T13:00:00.000Z';
    await check();
    expect(world.toasts).toHaveLength(3);
    world.read = confirmed({ ...second(15), revision: 2 });
    await check();
    expect(world.scheduled).toEqual(['2026-12-22T13:45:00.000Z']);
    world.now = '2026-12-22T13:45:00.000Z';
    await check(); await check();
    expect(world.toasts).toHaveLength(4);
  });

  it('includes a reminder that a change made superfluous', async () => {
    const { world, start, check } = await enabled();
    world.seen = async () => true;
    world.read = confirmed(meeting(moved));
    await check();
    world.now = '2026-12-22T09:45:00.000Z';
    world.read = confirmed(meeting({ revision: 3 }));
    await check(); await check();
    expect(world.toasts).toHaveLength(1);
    expect((await start().status()).seen).toEqual({ [memberId]: { reminders: [key],
      changes: [{ id: eventId, startsAt: '2026-12-22T10:00:00.000Z', endsAt: '2026-12-22T11:00:00.000Z', revision: 3 }] } });
  });

  it.each([
    ['nobody used this device', 'shown', async () => false],
    ['nobody knows whether somebody used it', 'shown', () => Promise.reject(new Error('Unknown'))],
    ['this system cannot tell', 'shown', undefined],
    ['Windows did not confirm the notification', 'unknown', async () => true],
    ['Windows refused the notification', 'failed', async () => true],
  ] as const)('stays empty when %s', async (_reason, delivery, seen) => {
    const { world, start, check } = await enabled();
    Object.assign(world, { seen, delivery });
    world.read = confirmed(meeting());
    world.now = '2026-12-22T09:45:00.000Z';
    await check();
    world.read = confirmed(meeting(moved));
    await check();
    expect(world.toasts.map((toast) => toast.body)).toEqual(['Meeting um 11:00 Uhr', 'Verschoben: Meeting, heute, 15:00 Uhr statt 11:00 Uhr']);
    expect((await start().status()).seen).toBeUndefined();
  });
});

describe('moved and cancelled events', () => {
  const at = (start: string, end: string) => ({ startsAt: `2026-12-22T${start}:00.000Z`, endsAt: `2026-12-22T${end}:00.000Z` });
  const later = at('14:00', '15:00'), cancelledAt = '2026-12-22T08:30:00.000Z';
  /** A person who knows the meeting at 11:00 local time. */
  async function invited(patch: Partial<TeamReminderPreferences> = {}) {
    const all = await enabled(patch);
    all.world.read = confirmed(meeting());
    await all.check();
    expect(all.world.toasts).toEqual([]);
    return { ...all, bodies: () => all.world.toasts.map((toast) => toast.body),
      /** What the team answers from now on. */
      now: async (...events: TeamCalendarEvent[]) => { all.world.read = confirmed(...events); await all.check(); } };
  }

  it('tells a participant once about a move and reminds once for the new time', async () => {
    const { world, check, now } = await invited();
    await now(meeting({ ...later, revision: 2 }));
    await check();
    expect(world.toasts).toEqual([{ id: eventId, title: 'Synthetic planning', body: 'Verschoben: Meeting, heute, 15:00 Uhr statt 11:00 Uhr' }]);
    expect(world.scheduled).toEqual(['2026-12-22T13:45:00.000Z']);
    // The old time passes without a word.
    world.now = '2026-12-22T09:50:00.000Z';
    await check();
    expect(world.toasts).toHaveLength(1);
    world.now = '2026-12-22T13:45:00.000Z';
    await check(); await check();
    expect(world.toasts.slice(1)).toEqual([{ id: eventId, title: 'Synthetic planning', body: 'Meeting um 15:00 Uhr' }]);
  });

  it('puts a cancellation once in the place of the reminder that Windows still shows', async () => {
    const { world, check, now, bodies } = await invited();
    world.now = '2026-12-22T09:45:00.000Z';
    await check();
    await now(meeting({ revision: 2, cancelledAt: '2026-12-22T09:50:00.000Z' }));
    await check();
    expect(bodies()).toEqual(['Meeting um 11:00 Uhr', 'Abgesagt: Meeting, heute, 11:00 Uhr']);
    expect(new Set(world.toasts.map((toast) => toast.id))).toEqual(new Set([eventId]));
    expect(world.scheduled).toEqual([]);
  });

  it('says nothing about what this person never knew or what changes nothing for them', async () => {
    const { world, now } = await invited();
    const other = '77777777-7777-4777-8777-777777777777';
    // A new invitation, one that was cancelled before anybody here saw it, another title, a later end, a meeting without this person.
    await now(meeting({ title: 'Synthetic retitled', endsAt: '2026-12-22T12:00:00.000Z', revision: 2 }), meeting({ id: other, ...later }),
      meeting({ id: '88888888-8888-4888-8888-888888888888', ...later, revision: 2, cancelledAt }));
    await now(meeting({ participantIds: [], ...later, revision: 3 }), meeting({ id: other, ...later }));
    expect(world.toasts).toEqual([]);
    expect(world.scheduled).toEqual(['2026-12-22T13:45:00.000Z']);
  });

  it('counts two moves as one, a move back as none and tells about every change that somebody could have heard', async () => {
    const { world, now, bodies } = await invited();
    world.read = { state: 'offline' };
    await now(meeting({ ...at('16:00', '17:00'), revision: 3 }));
    expect(bodies()).toEqual(['Verschoben: Meeting, heute, 17:00 Uhr statt 11:00 Uhr']);
    // Moved away and back between two checks.
    await now(meeting({ ...at('16:00', '17:00'), revision: 5 }));
    expect(world.toasts).toHaveLength(1);
    await now(meeting({ revision: 6 }));
    await now(meeting({ ...at('16:00', '17:00'), revision: 7 }));
    expect(bodies().slice(1)).toEqual(['Verschoben: Meeting, heute, 11:00 Uhr statt 17:00 Uhr', 'Verschoben: Meeting, heute, 17:00 Uhr statt 11:00 Uhr']);
  });

  it('waits for the end of quiet hours and drops what would be over by then', async () => {
    const { world, check } = await enabled({ quietStart: '22:00', quietEnd: '08:00' });
    const early = '77777777-7777-4777-8777-777777777777';
    // 07:00 and 11:00 local time on the next day.
    const known = [meeting({ id: early, startsAt: '2026-12-23T06:00:00.000Z', endsAt: '2026-12-23T06:30:00.000Z' }),
      meeting({ startsAt: '2026-12-23T10:00:00.000Z', endsAt: '2026-12-23T11:00:00.000Z' })];
    world.now = '2026-12-22T20:00:00.000Z';
    world.read = confirmed(...known);
    await check();
    world.read = confirmed(...known.map((event) => ({ ...event, revision: 2, cancelledAt: '2026-12-22T21:30:00.000Z' })));
    world.now = '2026-12-22T22:00:00.000Z';
    await check();
    expect(world.toasts).toEqual([]);
    world.now = '2026-12-23T07:00:00.000Z';
    await check(); await check();
    expect(world.toasts.map((toast) => [toast.id, toast.body])).toEqual([[eventId, 'Abgesagt: Meeting, heute, 11:00 Uhr']]);
  });

  it('never concludes a change from a missing answer or a missing event', async () => {
    const { world, check, now, bodies } = await invited();
    world.read = { state: 'offline' };
    await check();
    // A long list can leave an event out.
    await now();
    expect(world.toasts).toEqual([]);
    await now(meeting({ revision: 2, cancelledAt }));
    expect(bodies()).toEqual(['Abgesagt: Meeting, heute, 11:00 Uhr']);
  });

  it('does not tell a person about their own change, only about the next one of somebody else', async () => {
    const { world, start, now, bodies } = await invited();
    await start().saved(meeting({ ...later, revision: 2 }));
    // Somebody else only changed the title before the next check.
    await now(meeting({ ...later, revision: 3, title: 'Synthetic review' }));
    expect(world.toasts).toEqual([]);
    expect(world.scheduled).toEqual(['2026-12-22T13:45:00.000Z']);
    await now(meeting({ ...later, revision: 4, cancelledAt }));
    expect(bodies()).toEqual(['Abgesagt: Meeting, heute, 15:00 Uhr']);
  });

  it('follows the own change of a person even when the team stops answering right after it', async () => {
    const { world, start, check } = await invited();
    await start().saved(meeting({ ...later, revision: 2 }));
    world.read = { state: 'offline' };
    world.now = '2026-12-22T09:45:00.000Z';
    await check();
    expect(world.toasts).toEqual([]);
    expect(world.scheduled).toEqual(['2026-12-22T13:45:00.000Z']);
    world.now = '2026-12-22T13:45:00.000Z';
    await check();
    expect(world.toasts.map((toast) => toast.title)).toEqual(['Teamtermin um 15:00 Uhr']);
    // An own appointment that the same person cancels again before the team answers.
    await start().saved(meeting({ ...later, revision: 3, id: '77777777-7777-4777-8777-777777777777' }));
    await start().saved(meeting({ ...later, revision: 4, id: '77777777-7777-4777-8777-777777777777', cancelledAt }));
    await check();
    expect(world.toasts).toHaveLength(1);
  });

  it('does not take what one member heard for the knowledge of the next member on this device', async () => {
    const { world, start, now, bodies } = await invited();
    const participantIds = [memberId, '55555555-5555-4555-8555-555555555555'];
    await start().saved(meeting({ ...later, revision: 2, participantIds }));
    world.accounts = [{ workspaceId, memberId: participantIds[1]! }];
    await now(meeting({ ...at('16:00', '17:00'), revision: 3, participantIds }));
    expect(world.toasts).toEqual([]);
    await now(meeting({ ...later, revision: 4, participantIds }));
    expect(bodies()).toEqual(['Verschoben: Meeting, heute, 15:00 Uhr statt 17:00 Uhr']);
  });

  it('still reminds of the new time when Windows refuses the notification about the move', async () => {
    const { world, check, now, bodies } = await invited(), push = world.toasts.push.bind(world.toasts);
    world.delivery = 'failed';
    world.toasts.push = (toast) => { if (world.toasts.length) world.delivery = 'shown'; return push(toast); };
    await now(meeting({ ...at('08:10', '08:40'), revision: 2 }));
    const moved = 'Verschoben: Meeting, heute, 09:10 Uhr statt 11:00 Uhr';
    expect(bodies()).toEqual([moved, 'Meeting um 09:10 Uhr']);
    await check(); await check();
    expect(bodies().slice(2)).toEqual([moved]);
  });

  it('stops before the next change when the person opens Branchloom', async () => {
    const { world, start } = await enabled(), second = '77777777-7777-4777-8777-777777777777';
    world.read = confirmed(meeting(), meeting({ id: second }));
    await start().check();
    world.read = confirmed(meeting({ revision: 2, cancelledAt }), meeting({ id: second, revision: 2, cancelledAt }));
    const opened = new AbortController(), push = world.toasts.push.bind(world.toasts);
    world.toasts.push = (toast) => { opened.abort(); return push(toast); };
    await start().check(opened.signal);
    expect(world.toasts).toHaveLength(1);
    await start().check();
    expect(new Set(world.toasts.map((toast) => toast.id)).size).toBe(2);
    expect(world.toasts).toHaveLength(2);
  });

  it('does not repeat the reminder for a time to which a meeting returns', async () => {
    const { world, check, now, bodies } = await invited();
    world.now = '2026-12-22T09:45:00.000Z';
    await check();
    await now(meeting({ ...later, revision: 2 }));
    await now(meeting({ revision: 3 }));
    await check();
    expect(bodies()).toEqual(['Meeting um 11:00 Uhr', 'Verschoben: Meeting, heute, 15:00 Uhr statt 11:00 Uhr',
      'Verschoben: Meeting, heute, 11:00 Uhr statt 15:00 Uhr']);
  });

  it('stays quiet about a change that the person already saw in the bell', async () => {
    const { world, start, now } = await invited();
    await start().save({ preferences: daytime, language: 'de', dismissed: [], snoozed: {}, heard: [meeting({ ...later, revision: 2 })] });
    // A window that knows less does not bring it back.
    await start().save({ preferences: daytime, language: 'de', dismissed: [], snoozed: {}, heard: [] });
    await now(meeting({ ...later, revision: 2 }));
    expect(world.toasts).toEqual([]);
  });

  it('is saved before it is shown, and comes again only if Windows refused it', async () => {
    const { world, start, check, now, bodies } = await invited();
    const saved = () => (JSON.parse(readFileSync(world.file, 'utf8')) as { scopes: Array<{ known: Array<{ startsAt: string }> }> }).scopes[0]!.known.map(({ startsAt }) => startsAt);
    const during: string[][] = [], push = world.toasts.push.bind(world.toasts);
    world.toasts.push = (toast) => { during.push(saved()); return push(toast); };
    world.delivery = 'failed';
    await now(meeting({ ...later, revision: 2 }));
    expect(during).toEqual([[later.startsAt]]);
    expect(saved()).toEqual(['2026-12-22T10:00:00.000Z']);
    expect((await start().status()).problem).toBe('notification');
    world.delivery = 'shown';
    await check(); await check();
    expect(bodies()).toHaveLength(2);
    expect((await start().status()).problem).toBeNull();
    expect(readFileSync(world.file, 'utf8')).not.toContain('Synthetic');
  });

  it('names no title while Windows is locked', async () => {
    const { world, now } = await invited();
    world.locked = true;
    await now(meeting({ revision: 2, startsAt: '2026-12-23T10:00:00.000Z', endsAt: '2026-12-23T11:00:00.000Z' }));
    expect(world.toasts).toEqual([{ id: eventId, title: 'Verschoben: Teamtermin, 23. Dez., 11:00 Uhr statt heute, 11:00 Uhr', body: 'Einzelheiten stehen in Branchloom.' }]);
  });

  it('notices a change that happened while an older version was installed', async () => {
    const { world, now, bodies } = await invited();
    const file = JSON.parse(readFileSync(world.file, 'utf8')) as { heard?: unknown; scopes: Array<{ known?: unknown }> };
    delete file.heard;
    for (const scope of file.scopes) delete scope.known;
    writeFileSync(world.file, JSON.stringify(file));
    await now(meeting({ ...later, revision: 2 }));
    expect(bodies()).toEqual(['Verschoben: Meeting, heute, 15:00 Uhr statt 11:00 Uhr']);
  });

  it('spreads many changes over several checks without holding back a reminder', async () => {
    const { world, check } = await enabled();
    const id = (index: number) => `77777777-7777-4777-8777-77777777777${index}`;
    const many = Array.from({ length: 7 }, (_, index) => meeting({ id: id(index), ...later }));
    world.read = confirmed(meeting(), ...many);
    await check();
    world.read = confirmed(meeting(), ...many.map((event) => ({ ...event, revision: 2, cancelledAt })));
    world.now = '2026-12-22T09:45:00.000Z';
    await check();
    expect(world.toasts.filter((toast) => toast.body.startsWith('Abgesagt'))).toHaveLength(5);
    expect(world.toasts.at(-1)).toMatchObject({ id: eventId, body: 'Meeting um 11:00 Uhr' });
    await check(); await check();
    expect(new Set(world.toasts.map((toast) => toast.id)).size).toBe(8);
    expect(world.toasts).toHaveLength(8);
  });

  it('starts with the change that somebody can be wrong about first, whatever project it belongs to', async () => {
    const { world, check } = await enabled();
    const other = '66666666-6666-4666-8666-666666666666', review = '77777777-7777-4777-8777-777777777777', call = '88888888-8888-4888-8888-888888888888';
    const read = (here: TeamCalendarEvent[], there: TeamCalendarEvent) => ({ state: 'confirmed' as const,
      projects: [{ projectId, events: here }, { projectId: other, events: [{ ...there, projectId: other }] }] });
    world.read = read([meeting({ id: review, ...at('11:00', '12:00') }), meeting()], meeting({ id: call, ...later }));
    await check();
    // The review does not take place at 11:00, the meeting not at 10:00, and the call is as early as 09:30 now.
    world.read = read([meeting({ id: review, ...at('11:00', '12:00'), revision: 2, cancelledAt }), meeting({ ...later, revision: 2 })],
      meeting({ id: call, ...at('09:30', '10:00'), revision: 2 }));
    await check();
    expect(world.toasts.map((toast) => toast.id)).toEqual([call, eventId, review]);
  });

  it('starts anew without a word after access was lost', async () => {
    const { world, check, now } = await invited();
    world.read = { state: 'denied' };
    await check();
    await now(meeting({ ...later, revision: 2 }));
    expect(world.toasts).toEqual([]);
    expect(world.scheduled).toEqual(['2026-12-22T13:45:00.000Z']);
  });
});
