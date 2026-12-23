// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NotificationCenter } from '../../src/renderer/components/NotificationCenter';
import type { LanguagePreference } from '../../src/renderer/language';
import type { BackgroundReminderChoices, BackgroundReminderStatus, TeamReminderTarget } from '../../src/shared/background-reminders';

const workspaceId = '11111111-1111-4111-8111-111111111111';
const projectId = '22222222-2222-4222-8222-222222222222';
const memberId = '33333333-3333-4333-8333-333333333333';
const eventId = '44444444-4444-4444-8444-444444444444';
const startsAt = '2026-12-22T10:00:00.000Z';
const target: TeamReminderTarget = { workspaceId, projectId, memberId, eventId, startsAt };
const off: BackgroundReminderStatus = { supported: true, enabled: false, scheduled: false, startedByWindowsAt: null,
  lastCheck: null, problem: null };

let host: HTMLDivElement;
let root: Root;
let current: BackgroundReminderStatus;
let saved: BackgroundReminderChoices[];
let openReminder: ((value: TeamReminderTarget) => void) | undefined;
let events: Array<Record<string, unknown>>;
const onOpenTeamCalendar = vi.fn();

beforeEach(() => {
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  current = off; saved = []; openReminder = undefined;
  events = [{ id: eventId, projectId, startsAt, cancelledAt: null, participantIds: [memberId] }];
  onOpenTeamCalendar.mockReset();
  Object.defineProperty(window, 'studio', { configurable: true, value: {
    teamConnections: async () => [], agents: async () => [],
    globalInboxItems: async () => ({ items: [], hasMore: false, limitReached: false }),
    teamWorkspace: async () => ({ member: { id: memberId }, projects: [{ id: projectId, name: 'Synthetic project' }] }),
    teamCalendarEvents: async () => ({ projectId, events, truncated: false }),
    backgroundReminders: async () => current,
    saveBackgroundReminders: async (input: BackgroundReminderChoices) => {
      saved.push(input);
      if (input.enabled !== undefined) current = { ...current, enabled: input.enabled, scheduled: input.enabled };
      return current;
    },
    onOpenTeamReminder: (callback: (value: TeamReminderTarget) => void) => { openReminder = callback; return () => { openReminder = undefined; }; },
  } });
  host = document.createElement('div'); document.body.append(host); root = createRoot(host);
});
afterEach(async () => {
  await act(async () => { root.unmount(); });
  vi.useRealTimers();
  document.body.replaceChildren(); window.localStorage.clear(); Reflect.deleteProperty(window, 'studio');
  Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
});

const render = (language: LanguagePreference = 'de', teamsReady = true) => act(async () => {
  root.render(<NotificationCenter language={language} activeProjectId={null} teamsReady={teamsReady}
    onOpenItem={() => undefined} onOpenInbox={() => undefined} onOpenTeamCalendar={onOpenTeamCalendar} />);
});
async function settings(language: LanguagePreference = 'de') {
  await render(language);
  await act(async () => { host.querySelector<HTMLButtonElement>('.notification-trigger')!.click(); });
  await act(async () => { host.querySelector<HTMLButtonElement>('.notification-heading-actions button')!.click(); });
  return host.querySelector<HTMLInputElement>('.notification-background input')!;
}
const text = () => host.querySelector('.notification-background')!.textContent;

describe('reminders after closing Branchloom', () => {
  it('is off at first, explains what Windows does and saves the choice', async () => {
    const box = await settings();
    expect(box.checked).toBe(false);
    expect(text()).toContain('Auch erinnern, wenn Branchloom beendet ist');
    expect(text()).toContain('alle 15 Minuten');
    expect(text()).toContain('ausgeschaltet');
    expect(saved).toEqual([]);
    await act(async () => { box.click(); });
    expect(saved.at(-1)).toMatchObject({ enabled: true, language: 'de', dismissed: [], snoozed: {} });
    expect(box.checked).toBe(true);
  });

  it('claims success only after Windows really started a check', async () => {
    current = { ...off, enabled: true, scheduled: true };
    await settings();
    expect(text()).toContain('noch nicht gestartet');
    current = { ...current, startedByWindowsAt: '2026-12-22T09:00:00.000Z', lastCheck: { at: '2026-12-22T09:00:00.000Z', complete: true } };
    await act(async () => { host.querySelector<HTMLButtonElement>('.notification-heading-actions button')!.click(); });
    await act(async () => { host.querySelector<HTMLButtonElement>('.notification-heading-actions button')!.click(); });
    expect(text()).toContain('Windows startet die Prüfung');
    expect(text()).toContain('Zuletzt geprüft');
    expect(text()).not.toContain('nicht erreichbar');
  });

  it.each([
    [{ problem: 'schedule', scheduled: false }, 'Windows hat die regelmäßige Prüfung nicht eingerichtet'],
    [{ problem: 'notification' }, 'Windows hat den letzten Hinweis nicht angezeigt'],
    [{ problem: 'connections' }, 'Teamzugänge'],
    [{ startedByWindowsAt: startsAt, lastCheck: { at: startsAt, complete: false } }, 'nicht erreichbar'],
  ] as const)('names the problem %o', async (patch, expected) => {
    current = { ...off, enabled: true, scheduled: true, ...patch };
    await settings();
    expect(text()).toContain(expected);
  });

  it('says that Do Not Disturb hides reminders, and claims that it is on only when Windows says so', async () => {
    current = { ...off, enabled: true, scheduled: true, startedByWindowsAt: startsAt };
    await settings();
    expect(text()).toContain('Ist in Windows „Nicht stören“ an');
    expect(host.querySelector('.notification-background-quiet')).toBeNull();
    current = { ...current, quiet: true };
    await act(async () => { host.querySelector<HTMLButtonElement>('.notification-heading-actions button')!.click(); });
    await act(async () => { host.querySelector<HTMLButtonElement>('.notification-heading-actions button')!.click(); });
    expect(host.querySelector('.notification-background-quiet')!.textContent).toContain('In Windows ist „Nicht stören“ an');
    expect(host.querySelector('.notification-background-quiet')!.closest('[role=status]')).not.toBeNull();
    expect(text()).not.toContain('Ist in Windows „Nicht stören“ an');
    expect(text()).toContain('Windows startet die Prüfung');
  });

  it('is not offered as working outside the installed Windows app', async () => {
    current = { ...off, supported: false };
    const box = await settings();
    expect(box.disabled).toBe(true);
    expect(text()).toContain('installierten Windows-App');
  });

  it('keeps the switch usable and says so when saving fails', async () => {
    const box = await settings();
    window.studio.saveBackgroundReminders = async () => { throw new Error('disk'); };
    await act(async () => { box.click(); });
    expect(box.checked).toBe(false);
    expect(box.disabled).toBe(false);
    expect(text()).toContain('nicht gespeichert');
  });

  it('passes on finished and postponed reminders without event text', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    current = { ...off, enabled: true, scheduled: true };
    await render();
    const key = `${eventId}@${startsAt}`;
    window.localStorage.setItem(`branchloom:team-calendar-reminders:v1:${workspaceId}:${projectId}:${memberId}`,
      JSON.stringify({ activatedAt: '2026-12-22T08:00:00.000Z', dismissed: [key], snoozed: {} }));
    window.localStorage.setItem(`branchloom:team-calendar-reminders:v1:${workspaceId}:${eventId}:${memberId}`,
      JSON.stringify({ activatedAt: '2026-12-22T08:00:00.000Z', dismissed: [], snoozed: { [key]: '2026-12-22T09:55:00.000Z' } }));
    await act(async () => { window.dispatchEvent(new Event('branchloom:calendar-reminders-changed')); vi.advanceTimersByTime(1_000); });
    expect(saved.at(-1)).toMatchObject({ dismissed: [key], snoozed: { [key]: '2026-12-22T09:55:00.000Z' } });
    expect(saved.at(-1)).not.toHaveProperty('enabled');
  });

  it.each(['en', 'fr', 'zh-CN', 'ru'] as const)('is translated to %s', async (language) => {
    await settings(language);
    expect(text()).not.toContain('Branchloom beendet');
    expect(text()!.length).toBeGreaterThan(30);
  });
});

describe('opening a clicked reminder', () => {
  it('waits for the teams, checks access and opens the current time of the event', async () => {
    events = [{ ...events[0], startsAt: '2026-12-22T14:00:00.000Z' }];
    await render('de', false);
    await act(async () => { openReminder!(target); });
    expect(onOpenTeamCalendar).not.toHaveBeenCalled();
    await render('de', true);
    expect(onOpenTeamCalendar).toHaveBeenCalledExactlyOnceWith({ workspaceId, projectId, eventId, startsAt: '2026-12-22T14:00:00.000Z' });
  });

  it.each([
    ['cancelled', { cancelledAt: startsAt }],
    ['no longer for this person', { participantIds: [] }],
  ])('does not open an event that is %s', async (_label, patch) => {
    events = [{ ...events[0], ...patch }];
    await render();
    await act(async () => { openReminder!(target); });
    expect(onOpenTeamCalendar).not.toHaveBeenCalled();
    expect(host.querySelector('.notification-panel')!.textContent).toContain('Dieser Termin ist nicht mehr aktuell.');
  });

  it('explains when access cannot be confirmed', async () => {
    window.studio.teamWorkspace = async () => { throw new Error('Team access was revoked or is unavailable.'); };
    await render();
    await act(async () => { openReminder!(target); });
    expect(onOpenTeamCalendar).not.toHaveBeenCalled();
    expect(host.querySelector('.notification-panel')!.textContent).toContain('Teamzugriff konnte nicht bestätigt werden.');
  });

  it('waits for a team that this device hosts itself', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const workspace = window.studio.teamWorkspace;
    window.studio.teamWorkspace = async () => { throw new Error('Coordinator is unavailable.'); };
    await render();
    await act(async () => { openReminder!(target); });
    window.studio.teamWorkspace = workspace;
    await act(async () => { await vi.advanceTimersByTimeAsync(1_500); });
    expect(onOpenTeamCalendar).toHaveBeenCalledTimes(1);
  });
});
