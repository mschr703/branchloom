// @vitest-environment jsdom
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { act, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { BackgroundReminders } from '../../src/main/background-reminders';
import { NotificationCenter } from '../../src/renderer/components/NotificationCenter';
import { TeamCalendarView } from '../../src/renderer/components/TeamCalendarView';
import { allTeamReminderMarks, saveTeamReminderPreferences, DEFAULT_TEAM_REMINDER_PREFERENCES } from '../../src/renderer/team-calendar-reminders';
import type { BackgroundReminderStatus, TeamReminderTarget } from '../../src/shared/background-reminders';
import type { TeamCalendarEvent } from '../../src/shared/team-calendar';

const workspaceId = '11111111-1111-4111-8111-111111111111';
const projectId = '22222222-2222-4222-8222-222222222222';
const memberId = '33333333-3333-4333-8333-333333333333';

function event(): TeamCalendarEvent {
  const startsAt = new Date(Date.now() + 10 * 60_000).toISOString();
  return { id: '44444444-4444-4444-8444-444444444444', projectId, kind: 'review',
    title: 'Synthetic team review', startsAt, endsAt: new Date(Date.now() + 40 * 60_000).toISOString(),
    timeZone: 'UTC', agenda: 'Synthetic agenda', participantIds: [memberId], cardId: null,
    revision: 1, cancelledAt: null, createdBy: memberId,
    createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() };
}

afterEach(() => { document.body.replaceChildren(); window.localStorage.clear(); Reflect.deleteProperty(window, 'studio'); });

describe('team calendar in-app reminders', () => {
  it('catches up once before a meeting on reopen and keeps a ten-minute snooze after remount', async () => {
    saveTeamReminderPreferences(window.localStorage,
      { ...DEFAULT_TEAM_REMINDER_PREFERENCES, quietStart: '00:00', quietEnd: '00:00' });
    const appointment = event();
    const teamCalendarEvents = vi.fn(async () => ({ projectId, observedAt: new Date().toISOString(),
      events: [appointment], truncated: false }));
    Object.defineProperty(window, 'studio', { configurable: true, value: {
      teamConnections: vi.fn().mockResolvedValue([{ workspaceId, memberId }]),
      teamWorkspace: vi.fn().mockResolvedValue({ member: { id: memberId },
        projects: [{ id: projectId, name: 'Synthetic project' }] }),
      teamCalendarEvents,
      globalInboxItems: vi.fn().mockResolvedValue({ items: [], hasMore: false, limitReached: false }),
      releaseUpdateState: vi.fn().mockResolvedValue({ phase: 'current', currentVersion: '0.1.19',
        availableVersion: null, percent: null, message: null }),
      onReleaseUpdateState: vi.fn().mockReturnValue(() => undefined),
    } });
    const host = document.createElement('div'); document.body.append(host);
    let root = createRoot(host);
    const previousAct = Object.getOwnPropertyDescriptor(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
    (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      const render = (active: string | null = projectId) => act(async () => {
        root.render(<NotificationCenter activeProjectId={active} reminderAccount={{ workspaceId, memberId }}
          onOpenItem={() => undefined} onOpenInbox={() => undefined}
          onOpenTeamCalendar={() => undefined} />);
      });
      vi.setSystemTime(Date.parse(appointment.startsAt) - 20 * 60_000);
      await render();
      expect(host.querySelector('.notification-count')).toBeNull();
      await act(async () => { root.unmount(); });
      vi.setSystemTime(Date.parse(appointment.startsAt) - 5 * 60_000);
      root = createRoot(host);
      await render();
      expect(host.querySelector('.notification-count')?.textContent).toBe('1');
      await render(null);
      expect(host.querySelector('.notification-count')).toBeNull();
      await render();
      await act(async () => { host.querySelector<HTMLButtonElement>('.notification-trigger')!.click(); });
      expect(host.querySelectorAll('.notification-reminder')).toHaveLength(1);
      expect(host.textContent).toContain('Synthetic team review');
      await act(async () => { [...host.querySelectorAll<HTMLButtonElement>('.notification-reminder-actions button')]
        .find((button) => button.textContent?.includes('Später'))!.click(); });
      expect(host.querySelector('.notification-count')).toBeNull();
      await act(async () => { root.unmount(); });
      root = createRoot(host);
      await render();
      expect(host.querySelector('.notification-count')).toBeNull();
      expect(teamCalendarEvents).toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
      await act(async () => { root.unmount(); });
      if (previousAct) Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', previousAct);
      else Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
      host.remove();
    }
  });

  it('rechecks the source and refuses to open a cancelled event', async () => {
    saveTeamReminderPreferences(window.localStorage,
      { ...DEFAULT_TEAM_REMINDER_PREFERENCES, quietStart: '00:00', quietEnd: '00:00' });
    const appointment = event();
    const onOpenTeamCalendar = vi.fn();
    Object.defineProperty(window, 'studio', { configurable: true, value: {
      teamConnections: vi.fn().mockResolvedValue([{ workspaceId, memberId }]),
      teamWorkspace: vi.fn().mockResolvedValue({ member: { id: memberId },
        projects: [{ id: projectId, name: 'Synthetic project' }] }),
      teamCalendarEvents: vi.fn()
        .mockResolvedValueOnce({ projectId, events: [appointment], truncated: false })
        .mockResolvedValueOnce({ projectId, events: [appointment], truncated: false })
        .mockResolvedValue({ projectId, events: [{ ...appointment, cancelledAt: new Date().toISOString() }], truncated: false }),
      globalInboxItems: vi.fn().mockResolvedValue({ items: [], hasMore: false, limitReached: false }),
      releaseUpdateState: vi.fn().mockResolvedValue({ phase: 'current', currentVersion: '0.1.19',
        availableVersion: null, percent: null, message: null }),
      onReleaseUpdateState: vi.fn().mockReturnValue(() => undefined),
    } });
    const host = document.createElement('div'); document.body.append(host);
    const root = createRoot(host);
    const previousAct = Object.getOwnPropertyDescriptor(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
    (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    try {
      await act(async () => { root.render(<NotificationCenter activeProjectId={projectId}
        onOpenItem={() => undefined} onOpenInbox={() => undefined}
        onOpenTeamCalendar={onOpenTeamCalendar} />); });
      await act(async () => { host.querySelector<HTMLButtonElement>('.notification-trigger')!.click(); });
      await act(async () => { host.querySelector<HTMLButtonElement>('.notification-reminder-open')!.click(); });
      expect(onOpenTeamCalendar).not.toHaveBeenCalled();
      expect(host.textContent).toContain('nicht mehr aktuell');
    } finally {
      await act(async () => { root.unmount(); });
      if (previousAct) Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', previousAct);
      else Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
      host.remove();
    }
  });

  it.each([false, true])('navigates only while the account remains active during a source check (sign out: %s)', async signOut => {
    saveTeamReminderPreferences(window.localStorage,
      { ...DEFAULT_TEAM_REMINDER_PREFERENCES, quietStart: '00:00', quietEnd: '00:00' });
    const appointment = event();
    const onOpenTeamCalendar = vi.fn();
    const snapshot = { projectId, events: [appointment], truncated: false };
    const teamCalendarEvents = vi.fn().mockResolvedValue(snapshot);
    Object.defineProperty(window, 'studio', { configurable: true, value: {
      teamConnections: vi.fn().mockResolvedValue([{ workspaceId, memberId }]),
      teamWorkspace: vi.fn().mockResolvedValue({ member: { id: memberId },
        projects: [{ id: projectId, name: 'Synthetic project' }] }),
      teamCalendarEvents,
      globalInboxItems: vi.fn().mockResolvedValue({ items: [], hasMore: false, limitReached: false }),
      releaseUpdateState: vi.fn().mockResolvedValue({ phase: 'current', currentVersion: '0.1.19',
        availableVersion: null, percent: null, message: null }),
      onReleaseUpdateState: vi.fn().mockReturnValue(() => undefined),
    } });
    const host = document.createElement('div'); document.body.append(host);
    const root = createRoot(host);
    const previousAct = Object.getOwnPropertyDescriptor(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
    (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    try {
      const render = (signedIn: boolean) => act(async () => { root.render(<NotificationCenter activeProjectId={projectId}
        reminderAccount={signedIn ? { workspaceId, memberId } : null}
        onOpenItem={() => undefined} onOpenInbox={() => undefined}
        onOpenTeamCalendar={onOpenTeamCalendar} />); });
      await render(true);
      await act(async () => { host.querySelector<HTMLButtonElement>('.notification-trigger')!.click(); });
      const pending = Promise.withResolvers<typeof snapshot>();
      teamCalendarEvents.mockReturnValueOnce(pending.promise);
      await act(async () => { host.querySelector<HTMLButtonElement>('.notification-reminder-open')!.click(); });
      if (signOut) await render(false);
      await act(async () => { pending.resolve(snapshot); });
      // Initial load, bell refresh, and the click-time source recheck.
      expect(teamCalendarEvents).toHaveBeenCalledTimes(3);
      expect(teamCalendarEvents).toHaveBeenLastCalledWith({ workspaceId, projectId, expectedMemberId: memberId });
      if (signOut) {
        expect(host.textContent).not.toContain(appointment.title);
        expect(host.querySelector('.notification-count')).toBeNull();
        expect(onOpenTeamCalendar).not.toHaveBeenCalled();
      } else expect(onOpenTeamCalendar).toHaveBeenCalledWith({ workspaceId, projectId,
        eventId: appointment.id, startsAt: appointment.startsAt });
    } finally {
      await act(async () => { root.unmount(); });
      if (previousAct) Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', previousAct);
      else Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
      host.remove();
    }
  });
});

describe('the bell after Windows reminded for the closed app', () => {
  const flags = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }, before = flags.IS_REACT_ACT_ENVIRONMENT;
  const preferences = { ...DEFAULT_TEAM_REMINDER_PREFERENCES, quietStart: '00:00', quietEnd: '00:00' };
  const account = { workspaceId, memberId }, day = '2026-12-22T';
  let directory: string, host: HTMLElement, root: ReturnType<typeof createRoot> | null, events: TeamCalendarEvent[], seen: boolean,
    status: BackgroundReminderStatus, open: ReturnType<typeof vi.fn>, activate: (target: TeamReminderTarget) => void;
  /** Every call is a new process on the same device. */
  const reminders = () => new BackgroundReminders({ file: join(directory, 'background-reminders.json'), accounts: async () => [account],
    read: async () => ({ state: 'confirmed', projects: [{ projectId, events }] }), deliver: async () => 'shown', locked: () => false, seen: async () => seen,
    schedule: { apply: async (times) => JSON.stringify(times), remove: async () => undefined }, wait: async () => undefined });
  const at = (time: string) => { vi.setSystemTime(new Date(day + time + ':00.000Z')); };
  async function check(time: string) { at(time); await reminders().check(); status = await reminders().status(); }
  /** The bell beside the calendar that it opens. */
  function Desk() {
    const [focus, setFocus] = useState<{ id: string; startsAt: string; token: number } | null>(null);
    return <><NotificationCenter activeProjectId={projectId} reminderAccount={account} onOpenItem={() => undefined} onOpenInbox={() => undefined}
      onOpenTeamCalendar={(target) => { open(target); setFocus((last) => ({ id: target.eventId, startsAt: target.startsAt, token: (last?.token ?? 0) + 1 })); }} />
    <TeamCalendarView workspaceId={workspaceId} projectId={projectId} currentMemberId={memberId} canManage members={[]} cards={[]}
      onOpenCard={() => undefined} focusEvent={focus} /></>;
  }
  const trigger = () => act(async () => { host.querySelector<HTMLButtonElement>('.notification-trigger')!.click(); });
  async function openWindow(time: string) {
    at(time);
    root = createRoot(host);
    await act(async () => { root!.render(<Desk />); });
    await trigger();
  }
  const closeWindow = async () => { await act(async () => { root?.unmount(); }); root = null; };
  const refresh = () => act(async () => { window.dispatchEvent(new Event('branchloom:calendar-changed')); });
  const bell = () => ({ count: host.querySelector('.notification-count')?.textContent,
    rows: [...host.querySelectorAll('.notification-reminder .notification-item-meta > :last-child')].map((label) => label.textContent) });

  /** The person knows a meeting from 10:00 to 11:00, turns the reminders on and quits Branchloom. */
  beforeEach(async () => {
    flags.IS_REACT_ACT_ENVIRONMENT = true;
    directory = mkdtempSync(join(tmpdir(), 'branchloom-bell-'));
    vi.useFakeTimers({ toFake: ['Date'] });
    saveTeamReminderPreferences(window.localStorage, preferences);
    events = [{ ...event(), kind: 'meeting', startsAt: day + '10:00:00.000Z', endsAt: day + '11:00:00.000Z' }];
    seen = true; open = vi.fn();
    status = await reminders().status();
    Object.defineProperty(window, 'studio', { configurable: true, value: {
      teamConnections: vi.fn(async () => [account]),
      teamWorkspace: vi.fn(async () => ({ member: { id: memberId }, projects: [{ id: projectId, name: 'Synthetic project' }] })),
      teamCalendarEvents: vi.fn(async () => ({ projectId, observedAt: new Date().toISOString(), events, truncated: false })),
      backgroundReminders: vi.fn(async () => status), saveBackgroundReminders: vi.fn(async () => status),
      onOpenTeamReminder: (callback: typeof activate) => { activate = callback; return () => undefined; },
      globalInboxItems: vi.fn(async () => ({ items: [], hasMore: false, limitReached: false })),
      releaseUpdateState: vi.fn(async () => ({ phase: 'current', currentVersion: '0.1.19', availableVersion: null, percent: null, message: null })),
      onReleaseUpdateState: vi.fn(() => () => undefined),
    } });
    host = document.body.appendChild(document.createElement('div'));
    await openWindow('08:00');
    await reminders().save({ enabled: true, preferences, language: 'de', dismissed: [], snoozed: {}, heard: [] });
    await check('08:00');
    await closeWindow();
  });
  afterEach(async () => {
    await closeWindow(); vi.useRealTimers(); vi.restoreAllMocks();
    rmSync(directory, { recursive: true, force: true }); flags.IS_REACT_ACT_ENVIRONMENT = before;
  });

  it.each([
    ['seen', 'while the meeting runs', '10:30', undefined, ['Schon erinnert']], ['seen', 'after its end', '14:00', undefined, []],
    ['not seen', 'while the meeting runs', '10:30', '1', ['Verpasst']], ['not seen', 'after its end', '14:00', '1', ['Verpasst']],
  ] as const)('counts a reminder only when nobody saw it: %s, opened %s', async (how, _when, time, count, rows) => {
    seen = how === 'seen';
    await check('09:45');
    await openWindow(time);
    expect(bell()).toEqual({ count, rows });
  });

  it('can postpone what Windows showed and counts it when its time has come again', async () => {
    await check('09:45');
    await openWindow('09:46');
    expect(bell()).toEqual({ count: undefined, rows: ['Schon erinnert'] });
    expect(host.querySelector('.notification-list-heading')!.textContent).toBe('Teamkalender');
    await act(async () => { [...host.querySelectorAll('button')].find((button) => button.textContent === 'Später (10 Min.)')!.click(); });
    expect(bell().rows).toEqual([]);
    at('09:56');
    await refresh();
    expect(bell()).toEqual({ count: '1', rows: ['Fällig'] });
  });

  it.each(['bell', 'Windows'] as const)('is done with a reminder from the %s once its event is open, not when the person stays with a draft', async (from) => {
    seen = false;
    await check('09:45');
    await openWindow('09:46');
    expect(bell()).toEqual({ count: '1', rows: ['Fällig'] });
    const [{ id: eventId, startsAt }] = events as [TeamCalendarEvent], title = () => host.querySelector<HTMLInputElement>('.team-calendar-detail input[maxlength="160"]')!;
    const go = () => act(async () => {
      if (from === 'bell') host.querySelector<HTMLButtonElement>('.notification-reminder-open')!.click(); else activate({ ...account, projectId, eventId, startsAt });
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    await act(async () => { host.querySelector<HTMLButtonElement>('.team-calendar-top-actions .primary-button')!.click(); });
    await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(title(), 'Synthetic draft');
      title().dispatchEvent(new Event('input', { bubbles: true })); });
    const leave = vi.spyOn(window, 'confirm').mockReturnValue(false);
    await go();
    expect(open).toHaveBeenCalledExactlyOnceWith({ workspaceId, projectId, eventId, startsAt });
    expect([leave.mock.calls.length, title().value, bell().count]).toEqual([1, 'Synthetic draft', '1']);
    leave.mockReturnValue(true);
    if (from === 'bell') await trigger();
    await go();
    expect([title().value, bell().count]).toEqual(['Synthetic team review', undefined]);
    if (from === 'bell') await trigger();
    await refresh();
    expect(bell()).toEqual({ count: undefined, rows: [] });
  });

  it.each([['seen', undefined, ['Verschoben']], ['not seen', '1', ['Verschoben']]] as const)('counts a move unless it was %s in Windows, and keeps it to read', async (how, count, rows) => {
    seen = how === 'seen';
    events = [{ ...events[0]!, startsAt: day + '14:00:00.000Z', endsAt: day + '15:00:00.000Z', revision: 2 }];
    await check('09:00');
    await openWindow('09:05');
    expect(bell()).toEqual({ count, rows });
    events = [{ ...events[0]!, revision: 3, cancelledAt: day + '09:06:00.000Z' }];
    await refresh();
    expect(bell()).toEqual({ count: '1', rows: ['Abgesagt'] });
  });

  it('is done with a move at once when its event opens from Windows', async () => {
    seen = false;
    events = [{ ...events[0]!, startsAt: day + '14:00:00.000Z', endsAt: day + '15:00:00.000Z', revision: 2 }];
    await check('09:00');
    await openWindow('09:05');
    expect(bell()).toEqual({ count: '1', rows: ['Verschoben'] });
    await act(async () => {
      activate({ ...account, projectId, eventId: events[0]!.id, startsAt: events[0]!.startsAt });
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    expect(bell()).toEqual({ count: undefined, rows: [] });
  });

  it('does not take back what it counted before the person left the window', async () => {
    await openWindow('09:45');
    await check('09:45');
    await refresh();
    expect(bell()).toEqual({ count: '1', rows: ['Fällig'] });
    const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
    const look = () => act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    await look();
    expect(bell()).toEqual({ count: undefined, rows: [] });
    hidden.mockReturnValue(false);
    await look();
    expect(bell()).toEqual({ count: undefined, rows: ['Schon erinnert'] });
  });

  it('tells everything itself when the reminders of this device give no answer', async () => {
    await check('09:45');
    vi.mocked(window.studio.backgroundReminders!).mockRejectedValue(new Error('Unavailable'));
    await openWindow('10:30');
    expect(bell()).toEqual({ count: '1', rows: ['Verpasst'] });
  });
});

describe('moved and cancelled events in the bell', () => {
  const flags = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }, before = flags.IS_REACT_ACT_ENVIRONMENT;
  let host: HTMLElement, root: ReturnType<typeof createRoot>, events: TeamCalendarEvent[], open: ReturnType<typeof vi.fn>;
  const changed = () => act(async () => { window.dispatchEvent(new Event('branchloom:calendar-changed')); });
  const press = (label: string) => act(async () => { [...host.querySelectorAll('button')].find((button) => button.textContent === label)!.click(); });
  const trigger = () => act(async () => { host.querySelector<HTMLButtonElement>('.notification-trigger')!.click(); });
  const entries = () => [...host.querySelectorAll('.notification-reminder')];
  const count = () => host.querySelector('.notification-count')?.textContent;
  /** An event in five hours that this window has already seen, and the bell is open. */
  beforeEach(async () => {
    flags.IS_REACT_ACT_ENVIRONMENT = true;
    saveTeamReminderPreferences(window.localStorage, { ...DEFAULT_TEAM_REMINDER_PREFERENCES, quietStart: '00:00', quietEnd: '00:00' });
    const at = (hours: number) => new Date(Date.now() + hours * 3_600_000).toISOString();
    events = [{ ...event(), startsAt: at(5), endsAt: at(6) }];
    open = vi.fn();
    Object.defineProperty(window, 'studio', { configurable: true, value: {
      teamConnections: vi.fn().mockResolvedValue([{ workspaceId, memberId }]),
      teamWorkspace: vi.fn().mockResolvedValue({ member: { id: memberId }, projects: [{ id: projectId, name: 'Synthetic project' }] }),
      teamCalendarEvents: vi.fn(async () => ({ projectId, observedAt: at(0), events, truncated: false })),
      globalInboxItems: vi.fn().mockResolvedValue({ items: [], hasMore: false, limitReached: false }),
      releaseUpdateState: vi.fn().mockResolvedValue({ phase: 'current', currentVersion: '0.1.19', availableVersion: null, percent: null, message: null }),
      onReleaseUpdateState: vi.fn().mockReturnValue(() => undefined),
    } });
    host = document.body.appendChild(document.createElement('div'));
    root = createRoot(host);
    await act(async () => { root.render(<NotificationCenter activeProjectId={projectId} reminderAccount={{ workspaceId, memberId }}
      onOpenItem={() => undefined} onOpenInbox={() => undefined} onOpenTeamCalendar={open} />); });
    await act(async () => { host.querySelector<HTMLButtonElement>('.notification-trigger')!.click(); });
    expect(entries()).toHaveLength(0);
  });
  afterEach(async () => { await act(async () => { root.unmount(); }); flags.IS_REACT_ACT_ENVIRONMENT = before; });

  it('names both times, opens the new one and stays without a number until the person settles it', async () => {
    const [first] = events, startsAt = new Date(Date.parse(first!.startsAt) + 3_600_000).toISOString();
    events = [{ ...first!, startsAt, endsAt: new Date(Date.parse(startsAt) + 3_600_000).toISOString(), revision: 2 }];
    await changed();
    const clock = (at: string) => new Date(at).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });
    expect(count()).toBe('1');
    expect(entries()[0]!.querySelector('.notification-new')!.textContent).toBe('Verschoben');
    expect(entries()[0]!.querySelector('.notification-item-meta')!.textContent).toContain(clock(startsAt));
    expect(entries()[0]!.querySelector('.notification-item-detail')!.textContent).toMatch(new RegExp(`^Vorher: .*${clock(first!.startsAt)}`));
    // Nothing is due, and a change is nothing for later.
    expect(host.querySelector('.notification-list-heading')!.textContent).toBe('Teamkalender');
    expect(entries()[0]!.textContent).not.toContain('Später');
    await act(async () => { host.querySelector<HTMLButtonElement>('.notification-reminder-open')!.click(); });
    expect(open).toHaveBeenCalledWith({ workspaceId, projectId, eventId: first!.id, startsAt });
    // It stood in the open bell. Nobody knows whether the calendar really opened.
    expect(count()).toBeUndefined();
    await trigger();
    expect([count(), entries().map((entry) => entry.querySelector('.notification-item-meta > :last-child')!.textContent)]).toEqual([undefined, ['Verschoben']]);
    expect(host.querySelector('.notification-new')).toBeNull();
    // Windows does not have to tell it either.
    expect(allTeamReminderMarks(window.localStorage).heard).toMatchObject([{ id: first!.id, revision: 2 }]);
    // Whoever has read the move also has to hear that everything is as before.
    events = [{ ...first!, revision: 3 }];
    await changed();
    expect(count()).toBe('1');
    expect(entries()[0]!.querySelector('.notification-item-detail')!.textContent).toContain(clock(startsAt));
    await press('Hinweis erledigen');
    await changed();
    expect(entries()).toHaveLength(0);
  });

  it('keeps reminders and changes in sight next to each other, also when there are many', async () => {
    const at = (minutes: number) => new Date(Date.now() + minutes * 60_000).toISOString();
    const some = (kind: number, digit: number, minutes: number) => ({ ...event(), id: `77777777-7777-4777-8777-7777777777${kind}${digit}`,
      title: `Synthetic ${kind}${digit}`, startsAt: at(minutes), endsAt: at(minutes + 30) });
    const soon = [1, 2, 3, 4, 5, 6].map((digit) => some(1, digit, digit)), later = [1, 2, 3, 4, 5, 6].map((digit) => some(2, digit, 300 + digit));
    events = [...soon, ...later];
    await changed();
    expect([count(), entries().length]).toEqual(['6', 5]);
    events = [...soon, ...later.map((item) => ({ ...item, revision: 2, cancelledAt: at(0) }))];
    await changed();
    const labels = entries().map((entry) => entry.querySelector('.notification-new')!.textContent);
    expect([count(), labels.filter((label) => label === 'Fällig').length, labels.filter((label) => label === 'Abgesagt').length]).toEqual(['12', 5, 5]);
    expect(host.querySelector('.notification-more')!.textContent).toBe('Weitere Hinweise warten.');
    // The sixth cancellation was not in sight, so it still counts.
    await trigger();
    expect(count()).toBe('7');
  });

  it('names the year when a meeting moves to the same day of another year', async () => {
    const [first] = events, year = (at: string) => new Date(at).getFullYear();
    const next = (at: string) => { const date = new Date(at); date.setFullYear(date.getFullYear() + 1); return date.toISOString(); };
    events = [{ ...first!, startsAt: next(first!.startsAt), endsAt: next(first!.endsAt), revision: 2 }];
    await changed();
    expect(entries()[0]!.querySelector('.notification-item-meta')!.textContent).toContain(String(year(events[0]!.startsAt)));
    expect(entries()[0]!.querySelector('.notification-item-detail')!.textContent).toContain(String(year(first!.startsAt)));
  });

  it('counts the reminder for a new time that is already due until it is postponed, also after the move was read', async () => {
    const soon = (minutes: number) => new Date(Date.now() + minutes * 60_000).toISOString();
    events = [{ ...events[0]!, startsAt: soon(5), endsAt: soon(35), revision: 2 }];
    await changed();
    expect(entries()).toHaveLength(1);
    expect(entries()[0]!.querySelector('.notification-new')!.textContent).toBe('Verschoben');
    expect(host.querySelector('.notification-list-heading')!.textContent).toContain('1 fällig');
    await trigger();
    expect(count()).toBe('1');
    await trigger();
    expect(entries()[0]!.querySelector('.notification-new')!.textContent).toBe('Fällig');
    await press('Später (10 Min.)');
    await changed();
    expect(entries()).toHaveLength(0);
  });

  it('has told what stood in the open bell when the person leaves the window', async () => {
    events = [{ ...events[0]!, revision: 2, cancelledAt: new Date().toISOString() }];
    await changed();
    expect(count()).toBe('1');
    const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
    onTestFinished(() => hidden.mockRestore());
    const look = () => act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    await look();
    expect(allTeamReminderMarks(window.localStorage).heard).toMatchObject([{ id: events[0]!.id, revision: 2 }]);
    hidden.mockReturnValue(false);
    await look();
    expect([count(), entries().length]).toEqual([undefined, 1]);
  });

  it('shows a cancellation without a way to open it until the person settles it', async () => {
    events = [{ ...events[0]!, revision: 2, cancelledAt: new Date().toISOString() }];
    await changed();
    expect(entries()[0]!.textContent).toContain('Abgesagt');
    expect(entries()[0]!.textContent).toContain('Synthetic team review');
    expect(host.querySelector('.notification-reminder-open')).toBeNull();
    const [button] = entries()[0]!.querySelectorAll('button');
    expect(document.getElementById(button!.getAttribute('aria-describedby')!)!.textContent).toBe('Synthetic team review');
    await press('Hinweis erledigen');
    expect(entries()).toHaveLength(0);
    await changed();
    expect(entries()).toHaveLength(0);
  });
});
