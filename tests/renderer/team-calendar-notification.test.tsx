// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { NotificationCenter } from '../../src/renderer/components/NotificationCenter';
import { saveTeamReminderPreferences, DEFAULT_TEAM_REMINDER_PREFERENCES } from '../../src/renderer/team-calendar-reminders';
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
