// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { TeamCalendarView, localTimeInstants } from '../../src/renderer/components/TeamCalendarView';
import { ProjectCalendarView } from '../../src/renderer/components/ProjectCalendarView';
import { localDateKey } from '../../src/renderer/calendar-model';
import { loadTeamReminderState, newTeamEventChanges } from '../../src/renderer/team-calendar-reminders';
import type { TeamCalendarEvent, TeamCalendarSnapshot } from '../../src/shared/team-calendar';
import type { ProjectSnapshot } from '../../src/shared/types';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const projectId = '207ade91-4598-4ed1-b81e-d8d40bff0078';
const workspaceId = '8fc01e96-7038-4844-95d2-8b2f3dd6837a';
const calendarProps = { workspaceId, projectId, currentMemberId: 'reader' };
const event: TeamCalendarEvent = {
  id: '39aef13e-b110-4e27-a824-218952aa2ef0', projectId, kind: 'review', title: 'Review the prototype',
  startsAt: new Date(new Date().getFullYear(), new Date().getMonth(), 14, 11).toISOString(),
  endsAt: new Date(new Date().getFullYear(), new Date().getMonth(), 14, 12).toISOString(),
  timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC', agenda: 'Check the navigation',
  participantIds: [], cardId: null, revision: 1, cancelledAt: null,
  createdBy: 'b6eb00b9-cd0f-40c3-91ad-0701dc5079ce',
  createdAt: '2026-12-01T10:00:00.000Z', updatedAt: '2026-12-01T10:00:00.000Z',
};
const snapshot: TeamCalendarSnapshot = { projectId, observedAt: new Date().toISOString(), events: [event], truncated: false };

let mount: HTMLDivElement | null = null;
let root: ReturnType<typeof createRoot> | null = null;
// Without a value Node stays in the zone that was set last, and with it on that zone's date. So the real one is put back by name.
const originalTimeZone = process.env.TZ ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
/** A new appointment starts with the next full hour, so late in the evening it ends on the next day. At noon another zone has the same date. */
const setClock = (hour: number, minute = 0) => vi.useFakeTimers({ toFake: ['Date'], now: new Date().setHours(hour, minute, 0, 0) });
afterEach(async () => {
  await act(async () => { root?.unmount(); });
  vi.useRealTimers();
  mount?.remove(); mount = null; root = null;
  Reflect.deleteProperty(window, 'studio');
  window.localStorage.clear();
  process.env.TZ = originalTimeZone;
});

it('distinguishes a spring gap from both real instants in an autumn overlap', () => {
  process.env.TZ = 'Europe/Berlin';
  expect(localTimeInstants('2026-03-29T02:30')).toEqual([]);
  expect(localTimeInstants('2026-10-25T02:30')).toEqual([
    '2026-10-25T00:30:00.000Z', '2026-10-25T01:30:00.000Z',
  ]);
  expect(localTimeInstants('2026-10-25T03:30')).toEqual(['2026-10-25T02:30:00.000Z']);
  expect(localTimeInstants('2026-02-31T12:00')).toEqual([]);
});

it('requires an explicit overlap choice and saves the selected UTC instants', async () => {
  process.env.TZ = 'Europe/Berlin';
  const { saveTeamCalendarEvent } = setup(true, { ...snapshot, events: [] });
  await act(async () => { root!.render(<TeamCalendarView {...calendarProps}
    canManage members={[]} cards={[]} onOpenCard={() => undefined} />); });
  await openForm();
  const setInput = (input: HTMLInputElement, value: string) => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  };
  const inputs = mount!.querySelectorAll('.team-calendar-time input');
  await act(async () => {
    setInput(mount!.querySelector('input[maxlength="160"]')!, 'Clock change review');
    setInput(inputs[0] as HTMLInputElement, '2026-10-25');
    setInput(inputs[1] as HTMLInputElement, '02:15');
    setInput(inputs[2] as HTMLInputElement, '2026-10-25');
    setInput(inputs[3] as HTMLInputElement, '02:45');
  });
  expect(mount!.querySelectorAll('select[aria-label*="doppelter Stunde"]')).toHaveLength(2);
  const save = [...mount!.querySelectorAll('button')].find((button) => button.textContent === 'Termin anlegen')!;
  await act(async () => { save.click(); });
  expect(mount!.textContent).toContain('Diese Uhrzeit kommt zweimal vor');
  expect(saveTeamCalendarEvent).not.toHaveBeenCalled();
  const selects = mount!.querySelectorAll<HTMLSelectElement>('select[aria-label*="doppelter Stunde"]');
  await act(async () => {
    selects[0].value = '2026-10-25T00:15:00.000Z';
    selects[0].dispatchEvent(new Event('change', { bubbles: true }));
    selects[1].value = '2026-10-25T01:45:00.000Z';
    selects[1].dispatchEvent(new Event('change', { bubbles: true }));
  });
  await act(async () => { save.click(); });
  expect(saveTeamCalendarEvent).toHaveBeenCalledWith(expect.objectContaining({
    startsAt: '2026-10-25T00:15:00.000Z', endsAt: '2026-10-25T01:45:00.000Z', timeZone: 'Europe/Berlin',
  }));
});

it('keeps the later occurrence when an existing overlap event is edited', async () => {
  process.env.TZ = 'Europe/Berlin';
  const saved = { ...event, startsAt: '2026-10-25T01:15:25.123Z', endsAt: '2026-10-25T01:45:40.456Z' };
  const { saveTeamCalendarEvent } = setup(true, { ...snapshot, events: [saved] });
  await act(async () => { root!.render(<TeamCalendarView {...calendarProps}
    canManage members={[]} cards={[]} onOpenCard={() => undefined}
    focusEvent={{ id: saved.id, startsAt: saved.startsAt, token: 3 }} />); });
  const startChoice = mount!.querySelector<HTMLSelectElement>('select[aria-label="Anfang bei doppelter Stunde"]');
  expect(startChoice?.value).toBe('2026-10-25T01:15:00.000Z');
  expect(startChoice?.selectedOptions[0].textContent).toContain('Zweite Stunde');
  await act(async () => {
    const input = mount!.querySelector('input[maxlength="160"]') as HTMLInputElement;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'Review after clock change');
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  const save = [...mount!.querySelectorAll('button')].find((button) => button.textContent === 'Änderungen speichern')!;
  await act(async () => { save.click(); });
  expect(saveTeamCalendarEvent).toHaveBeenCalledWith(expect.objectContaining({
    startsAt: saved.startsAt, endsAt: saved.endsAt, title: 'Review after clock change',
  }));
});

const write = (selector: string, value: string) => act(async () => {
  const field = mount!.querySelector<HTMLInputElement>(selector)!;
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, value);
  field.dispatchEvent(new Event('input', { bubbles: true }));
});
const submitForm = () => act(async () => { mount!.querySelector<HTMLButtonElement>('.team-calendar-actions .primary-button')!.click(); });
const alertText = () => mount!.querySelector('[role=alert]')?.textContent;
/** Everybody who can come along stands in the list of the line “Dabei”. */
const guestList = async () => {
  await act(async () => { const field = mount!.querySelector<HTMLInputElement>('.appointment-people input')!; field.focus(); field.click(); });
  return [...mount!.querySelectorAll<HTMLElement>('.appointment-people [role=option]')];
};
const choose = (option: HTMLElement) => act(async () => { option.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true })); });
/** The form stays away until someone plans an appointment. */
const openForm = () => act(async () => { mount!.querySelector<HTMLButtonElement>('[aria-label="Neuer Termin"]')!.click(); });

function setup(canManage: boolean, source = snapshot) {
  const teamCalendarEvents = vi.fn(async () => source);
  const saveTeamCalendarEvent = vi.fn(async () => ({ event, repeated: false }));
  Object.defineProperty(window, 'studio', { configurable: true, value: {
    teamCalendarEvents, saveTeamCalendarEvent,
  } });
  mount = document.createElement('div'); document.body.append(mount); root = createRoot(mount);
  return { teamCalendarEvents, saveTeamCalendarEvent };
}

it('offers one manager reminder to the selected invitees and submits its exact lead with the existing save', async () => {
  setClock(12);
  process.env.TZ = 'UTC';
  const selected = { ...event, participantIds: [calendarProps.currentMemberId], timeZone: 'Europe/Berlin',
    startsAt: event.startsAt.slice(0, 17) + '25.300Z', endsAt: event.startsAt.slice(0, 17) + '45.300Z' };
  const { saveTeamCalendarEvent } = setup(true, { ...snapshot, supportsManagerLead: true, events: [selected] });
  await act(async () => { root!.render(<TeamCalendarView {...calendarProps}
    canManage members={[]} cards={[]} onOpenCard={() => undefined} />); });
  await act(async () => { mount!.querySelector<HTMLButtonElement>('.calendar-day-entry.event')!.click(); });
  expect(mount!.querySelector('.appointment-manager')).toBeNull();
  await choose((await guestList()).find(item => item.textContent!.includes('Manager'))!);
  const select = mount!.querySelector<HTMLSelectElement>('.appointment-manager select')!;
  expect(select.value).toBe('15');
  await act(async () => { select.value = '0'; select.dispatchEvent(new Event('change', { bubbles: true })); });
  await act(async () => { mount!.querySelector<HTMLButtonElement>('.team-calendar-actions .primary-button')!.click(); });
  expect(saveTeamCalendarEvent).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
    eventId: selected.id, managerLeadMinutes: 0, participantIds: [calendarProps.currentMemberId],
    startsAt: selected.startsAt, endsAt: selected.endsAt, timeZone: 'Europe/Berlin',
  }));
});

it.each(['moved', 'cancelled'] as const)('has no news in the bell for the person who %s an event here', async (how) => {
  const hours = (count: number) => new Date(Date.now() + count * 3_600_000).toISOString();
  const memberId = event.createdBy, invited = { ...event, participantIds: [memberId], startsAt: hours(24), endsAt: hours(25) };
  const changed = { ...invited, revision: 2, ...(how === 'moved' ? { startsAt: hours(26), endsAt: hours(27) } : { cancelledAt: hours(0) }) };
  const scope = { workspaceId, projectId, memberId }, storage = window.localStorage, told = vi.fn();
  const news = (events: TeamCalendarEvent[]) => newTeamEventChanges(storage, scope, loadTeamReminderState(storage, scope), events, new Date());
  const { saveTeamCalendarEvent } = setup(true, { ...snapshot, events: [invited] });
  saveTeamCalendarEvent.mockResolvedValue({ event: changed, repeated: false });
  expect(news([invited])).toEqual([]);
  await act(async () => { root!.render(<TeamCalendarView {...calendarProps} currentMemberId={memberId}
    canManage members={[]} cards={[]} onOpenCard={() => undefined}
    focusEvent={{ id: invited.id, startsAt: invited.startsAt, token: 4 }} />); });
  window.addEventListener('branchloom:calendar-reminders-changed', told, { once: true });
  const press = (text: string) => act(async () => { [...mount!.querySelectorAll('button')].find((item) => item.textContent === text)!.click(); });
  if (how === 'moved') await press('Änderungen speichern');
  else { await press('Absagen'); await press('Absage bestätigen'); }
  expect(saveTeamCalendarEvent).toHaveBeenCalledOnce();
  expect(told).toHaveBeenCalledOnce();
  expect(news([changed])).toEqual([]);
  // What a colleague does after that is news again.
  expect(news([{ ...invited, revision: 3, startsAt: hours(30), endsAt: hours(31) }])).toHaveLength(1);
});

it('keeps the existing event workflow for older servers without advertising an unsupported reminder', async () => {
  setup(true);
  await act(async () => { root!.render(<TeamCalendarView {...calendarProps}
    canManage members={[]} cards={[]} onOpenCard={() => undefined} />); });
  await openForm();
  expect(await guestList()).toEqual([]);
  expect(mount?.textContent).not.toContain('Manager');
  expect(mount?.textContent).toContain('Termin anlegen');
});

it('shows a shared event read-only to a member and opens its agenda detail', async () => {
  setup(false);
  await act(async () => { root!.render(<TeamCalendarView {...calendarProps}
    canManage={false} members={[]} cards={[]} onOpenCard={() => undefined} />); });
  expect(mount?.textContent).toContain('Review the prototype');
  expect(mount?.querySelector('button')?.textContent).not.toContain('Termin anlegen');
  const title = [...mount!.querySelectorAll('button')].find((button) => button.textContent === event.title)!;
  await act(async () => { title.click(); });
  expect((mount?.querySelector('input[value="Review the prototype"]') as HTMLInputElement).matches(':disabled')).toBe(true);
  expect(mount?.textContent).toContain('Check the navigation');
});

it('drops private fields and a pending cancellation when editing rights are removed', async () => {
  const { teamCalendarEvents, saveTeamCalendarEvent } = setup(true);
  const render = (canManage: boolean) => act(async () => { root!.render(<TeamCalendarView {...calendarProps}
    canManage={canManage} members={[]} cards={[]} onOpenCard={() => undefined} />); });
  const button = (text: string) => [...mount!.querySelectorAll('button')].find((item) => (item.getAttribute('aria-label') ?? item.textContent) === text);
  const title = () => mount!.querySelector<HTMLInputElement>('input[maxlength="160"]')!;
  const agenda = () => mount!.querySelector<HTMLTextAreaElement>('.team-calendar-detail textarea')!;
  await render(true);
  await act(async () => { button(event.title)!.click(); });
  await act(async () => {
    for (const field of [title(), agenda()]) {
      Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), 'value')!.set!.call(field, 'Unsent input');
      field.dispatchEvent(new Event('input', { bubbles: true }));
    }
  });
  await act(async () => { button('Absagen')!.click(); });
  expect(button('Absage bestätigen')).toBeDefined();
  teamCalendarEvents.mockResolvedValueOnce({ ...snapshot, events: [{ ...event, title: 'Updated appointment', revision: 2 }] });
  await act(async () => { button('Aktualisieren')!.click(); });
  expect(title().value).toBe('Unsent input');
  expect(agenda().value).toBe('Unsent input');
  await render(false);
  expect(title().value).toBe('Updated appointment');
  expect(title().matches(':disabled')).toBe(true);
  expect(agenda().value).toBe(event.agenda);
  expect(button('Änderungen speichern')).toBeUndefined();
  await render(true);
  expect(title().value).toBe('Updated appointment');
  expect(button('Absage bestätigen')).toBeUndefined();
  expect(saveTeamCalendarEvent).not.toHaveBeenCalled();
});

it('ignores a delayed save from before a role change and clears an unsaved new appointment on downgrade', async () => {
  const { saveTeamCalendarEvent } = setup(true);
  const render = (canManage: boolean) => act(async () => { root!.render(<TeamCalendarView {...calendarProps}
    canManage={canManage} members={[]} cards={[]} onOpenCard={() => undefined} />); });
  const button = (text: string) => [...mount!.querySelectorAll('button')].find((item) => item.textContent === text)!;
  const title = () => mount!.querySelector<HTMLInputElement>('input[maxlength="160"]')!;
  let finish!: (value: { event: TeamCalendarEvent; repeated: boolean }) => void;
  saveTeamCalendarEvent.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  await render(true);
  await act(async () => { button(event.title).click(); });
  await act(async () => { button('Änderungen speichern').click(); });
  await render(false);
  await act(async () => { finish({ event: { ...event, title: 'Late save' }, repeated: false }); });
  expect(title().value).toBe(event.title);
  expect(mount?.textContent).not.toContain('Termin gespeichert.');
  await render(true);
  await act(async () => { button('Neuer Termin').click(); });
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(title(), 'Unsent title');
    title().dispatchEvent(new Event('input', { bubbles: true }));
  });
  expect(title().value).toBe('Unsent title');
  await render(false);
  await render(true);
  expect(title().value).toBe('');
});

it('shows only explicit team-card completions for the selected period and opens their board source', async () => {
  setup(false, { ...snapshot, events: [] });
  const completed = new Date(new Date().getFullYear(), new Date().getMonth(), 12, 15, 20).toISOString();
  const outside = new Date(new Date().getFullYear(), new Date().getMonth() - 1, 12, 9).toISOString();
  const onOpenCard = vi.fn();
  await act(async () => { root!.render(<TeamCalendarView {...calendarProps}
    canManage={false} members={[]} cards={[
      { id: 'done', title: 'Reviewed navigation', completedAt: completed },
      { id: 'old', title: 'Old completion', completedAt: outside },
      { id: 'open', title: 'Not completed', completedAt: null },
      { id: 'bad', title: 'Invalid timestamp', completedAt: 'tomorrow' },
    ]} boardTruncated onOpenCard={onOpenCard} />); });
  expect(mount?.textContent).toContain('1 Abschluss');
  expect(mount?.textContent).toContain('Reviewed navigation');
  expect(mount?.textContent).not.toContain('Old completion');
  expect(mount?.textContent).not.toContain('Not completed');
  expect(mount?.textContent).toContain('nur die ersten Karten');
  const completedDay = new Date(completed);
  const completedDate = `${completedDay.getFullYear()}-${String(completedDay.getMonth() + 1).padStart(2, '0')}-12`;
  expect(mount!.querySelector(`button[aria-label^="${completedDate}"]`)?.getAttribute('aria-label'))
    .toContain('1 Kartenabschlüsse');
  await act(async () => { [...mount!.querySelectorAll('button')].find((button) => button.textContent === 'Reviewed navigation')!.click(); });
  expect(onOpenCard).toHaveBeenCalledWith('done');
  const otherDay = new Date(new Date().getFullYear(), new Date().getMonth(), 13);
  const otherDate = `${otherDay.getFullYear()}-${String(otherDay.getMonth() + 1).padStart(2, '0')}-13`;
  await act(async () => { mount!.querySelector<HTMLButtonElement>(`button[aria-label^="${otherDate}"]`)!.click(); });
  expect(mount?.textContent).toContain('0 Abschlüsse');
  expect(mount?.querySelector('.team-calendar-agenda')?.textContent).not.toContain('Reviewed navigation');
});

it('opens a reminder source event in another month instead of only opening the calendar', async () => {
  const start = new Date(new Date().getFullYear(), new Date().getMonth() + 1, 14, 11);
  const later = { ...event, startsAt: start.toISOString(), endsAt: new Date(start.getTime() + 60 * 60_000).toISOString() };
  setup(false, { ...snapshot, events: [later] });
  await act(async () => { root!.render(<TeamCalendarView {...calendarProps}
    canManage={false} members={[]} cards={[]} onOpenCard={() => undefined}
    focusEvent={{ id: later.id, startsAt: later.startsAt, token: 1 }} />); });
  expect(mount?.textContent).toContain(start.toLocaleDateString('de-DE', { month: 'long', year: 'numeric' }));
  expect(mount?.querySelector<HTMLInputElement>('input[maxlength="160"]')?.value).toBe(later.title);
  expect(mount?.textContent).toContain('Verknüpften Termin geöffnet');
});

it('refreshes an older calendar snapshot before focusing a newly created reminder event', async () => {
  const { teamCalendarEvents } = setup(false, { ...snapshot, events: [] });
  teamCalendarEvents.mockResolvedValueOnce({ ...snapshot, events: [] });
  teamCalendarEvents.mockResolvedValue({ ...snapshot, events: [event] });
  await act(async () => { root!.render(<TeamCalendarView {...calendarProps}
    canManage={false} members={[]} cards={[]} onOpenCard={() => undefined}
    focusEvent={{ id: event.id, startsAt: event.startsAt, token: 2 }} />); });
  expect(teamCalendarEvents).toHaveBeenCalledTimes(2);
  expect(teamCalendarEvents).toHaveBeenNthCalledWith(1, { workspaceId, projectId, expectedMemberId: calendarProps.currentMemberId });
  expect(teamCalendarEvents).toHaveBeenNthCalledWith(2, { workspaceId, projectId, expectedMemberId: calendarProps.currentMemberId });
  expect(mount?.querySelector<HTMLInputElement>('input[maxlength="160"]')?.value).toBe(event.title);
});

it('rejects a manager link when the calendar event has changed', async () => {
  const { teamCalendarEvents } = setup(false);
  teamCalendarEvents.mockResolvedValueOnce(snapshot)
    .mockResolvedValueOnce({ ...snapshot, events: [{ ...event, startsAt: new Date(Date.parse(event.startsAt) + 60_000).toISOString() }] });
  await act(async () => { root!.render(<TeamCalendarView {...calendarProps}
    canManage={false} members={[]} cards={[]} onOpenCard={() => undefined}
    focusEvent={{ id: event.id, startsAt: new Date(Date.parse(event.startsAt) - 60_000).toISOString(), token: 'manager:1' }} />); });
  expect(mount?.textContent).toContain('Der verknüpfte Termin wurde geändert');
  expect(mount?.textContent).not.toContain('Verknüpften Termin geöffnet');
  await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
  expect(mount?.textContent).toContain('Der verknüpfte Termin wurde geändert');
});

it.each([
  ['changed', [{ ...event, startsAt: new Date(Date.parse(event.startsAt) + 60_000).toISOString() }]],
  ['deleted', []],
])('revalidates a %s manager source even when the old event is cached', async (_label, events) => {
  const { teamCalendarEvents } = setup(false);
  await act(async () => { root!.render(<TeamCalendarView {...calendarProps}
    canManage={false} members={[]} cards={[]} onOpenCard={() => undefined} />); });
  expect(mount?.textContent).toContain(event.title);
  let resolveSource!: (value: TeamCalendarSnapshot) => void;
  teamCalendarEvents.mockImplementationOnce(() => new Promise((resolve) => { resolveSource = resolve; }));
  await act(async () => { root!.render(<TeamCalendarView {...calendarProps}
    canManage={false} members={[]} cards={[]} onOpenCard={() => undefined}
    focusEvent={{ id: event.id, startsAt: event.startsAt, token: 'manager:cached' }} />); });
  expect(teamCalendarEvents).toHaveBeenCalledTimes(2);
  expect(mount?.querySelector<HTMLInputElement>('input[maxlength="160"]')?.value).not.toBe(event.title);
  expect(mount?.textContent).not.toContain('Verknüpften Termin geöffnet');
  await act(async () => { resolveSource({ ...snapshot, events }); });
  expect(mount?.textContent).toContain('Der verknüpfte Termin wurde geändert');
  expect(mount?.querySelector<HTMLInputElement>('input[maxlength="160"]')?.value).not.toBe(event.title);
  expect(mount?.textContent).not.toContain('Verknüpften Termin geöffnet');
});

it('does not restore an older calendar response after a focused source was deleted', async () => {
  const { teamCalendarEvents } = setup(false);
  let resolveInitial!: (value: TeamCalendarSnapshot) => void;
  teamCalendarEvents.mockImplementationOnce(() => new Promise((resolve) => { resolveInitial = resolve; }))
    .mockResolvedValueOnce({ ...snapshot, events: [] });
  await act(async () => { root!.render(<TeamCalendarView {...calendarProps}
    canManage={false} members={[]} cards={[]} onOpenCard={() => undefined}
    focusEvent={{ id: event.id, startsAt: event.startsAt, token: 'manager:race' }} />); });
  expect(teamCalendarEvents).toHaveBeenCalledTimes(2);
  expect(mount?.textContent).toContain('Der verknüpfte Termin wurde geändert');
  expect(mount?.textContent).not.toContain(event.title);
  await act(async () => { resolveInitial(snapshot); });
  expect(mount?.textContent).toContain('Der verknüpfte Termin wurde geändert');
  expect(mount?.textContent).not.toContain(event.title);
});

it('does not restore an older calendar response after focused access was revoked', async () => {
  const { teamCalendarEvents } = setup(false);
  let resolveInitial!: (value: TeamCalendarSnapshot) => void;
  teamCalendarEvents.mockImplementationOnce(() => new Promise((resolve) => { resolveInitial = resolve; }))
    .mockRejectedValueOnce(new Error('Access was revoked'));
  await act(async () => { root!.render(<TeamCalendarView {...calendarProps}
    canManage={false} members={[]} cards={[]} onOpenCard={() => undefined}
    focusEvent={{ id: event.id, startsAt: event.startsAt, token: 'manager:revoked-race' }} />); });
  expect(mount?.textContent).toContain('Access was revoked');
  await act(async () => { resolveInitial(snapshot); });
  expect(mount?.textContent).toContain('Kalender derzeit nicht zugänglich');
  expect(mount?.textContent).not.toContain(event.title);
});

it('clears calendar data when a manager source refresh loses access', async () => {
  const { teamCalendarEvents } = setup(false);
  teamCalendarEvents.mockResolvedValueOnce(snapshot).mockRejectedValueOnce(new Error('Access was revoked'));
  await act(async () => { root!.render(<TeamCalendarView key="revoked" {...calendarProps}
    canManage={false} members={[]} cards={[]} onOpenCard={() => undefined}
    focusEvent={{ id: 'missing', startsAt: event.startsAt, token: 'manager:2' }} />); });
  expect(mount?.textContent).toContain('Access was revoked');
  expect(mount?.textContent).not.toContain('Review the prototype');
  expect(mount?.textContent).toContain('Kalender derzeit nicht zugänglich');
});

it('lets an admin explicitly save a new event through the team API', async () => {
  const { saveTeamCalendarEvent } = setup(true, { ...snapshot, events: [] });
  await act(async () => { root!.render(<TeamCalendarView {...calendarProps}
    canManage members={[]} cards={[]} onOpenCard={() => undefined} />); });
  await openForm();
  const title = mount!.querySelector('input[maxlength="160"]') as HTMLInputElement;
  const times = mount!.querySelectorAll('.team-calendar-time input');
  await act(async () => {
    const change = (input: HTMLInputElement, value: string) => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
      setter!.call(input, value); input.dispatchEvent(new Event('input', { bubbles: true }));
    };
    change(title, 'Team review');
    change(times[0] as HTMLInputElement, '2026-12-10');
    change(times[1] as HTMLInputElement, '10:00');
    change(times[2] as HTMLInputElement, '2026-12-10');
    change(times[3] as HTMLInputElement, '11:00');
  });
  const save = [...mount!.querySelectorAll('button')].find((button) => button.textContent === 'Termin anlegen')!;
  await act(async () => { save.click(); });
  expect(saveTeamCalendarEvent).toHaveBeenCalledWith(expect.objectContaining({ workspaceId, projectId,
    expectedMemberId: calendarProps.currentMemberId, eventId: null, expectedRevision: 0,
    title: 'Team review', kind: 'meeting', cancelled: false }));
});

it('clears the draft if a different account is saved on the device before the next calendar poll', async () => {
  const { teamCalendarEvents, saveTeamCalendarEvent } = setup(true);
  await act(async () => root!.render(<TeamCalendarView {...calendarProps}
    canManage members={[]} cards={[]} onOpenCard={vi.fn()} />));
  await act(async () => mount!.querySelector<HTMLButtonElement>('.team-calendar-grid button:not(.outside)')!.click());
  await act(async () => {
    for (const [selector, value] of [['input[maxlength="160"]', 'First account draft'],
      ['[aria-label="Anfang – Uhrzeit"]', '11:30'], ['[aria-label="Ende – Uhrzeit"]', '12:00']] as const) {
      const field = mount!.querySelector<HTMLInputElement>(selector)!;
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, value);
      field.dispatchEvent(new Event('input', { bubbles: true }));
    }
  });
  saveTeamCalendarEvent.mockRejectedValueOnce(new Error('Team action is not permitted for this project.'));
  await act(async () => mount!.querySelector<HTMLButtonElement>('.team-calendar-actions .primary-button')!.click());
  expect(saveTeamCalendarEvent).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
    workspaceId, projectId, expectedMemberId: calendarProps.currentMemberId, eventId: null, title: 'First account draft',
  }));
  expect(teamCalendarEvents).toHaveBeenCalledOnce();
  expect(mount!.querySelector('.team-calendar-detail')).toBeNull();
  expect(mount!.textContent).not.toContain(event.title);
  expect(mount!.textContent).toContain('Kalender derzeit nicht zugänglich');
});

it('never carries an open form or its late cancellation across accounts with identical calendar rights', async () => {
  const { teamCalendarEvents, saveTeamCalendarEvent } = setup(true);
  const render = (currentMemberId: string) => act(async () => root!.render(<TeamCalendarView {...calendarProps}
    currentMemberId={currentMemberId} canManage members={[]} cards={[]} onOpenCard={vi.fn()} />));
  const click = (label: string) => act(async () => {
    [...mount!.querySelectorAll('button')].find(button => button.textContent === label)!.click();
  });
  await render('');
  expect(teamCalendarEvents).not.toHaveBeenCalled();
  await render('first');
  await click(event.title);
  const title = () => mount!.querySelector<HTMLInputElement>('input[maxlength="160"]')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(title(), 'Unsent edit');
    title().dispatchEvent(new Event('input', { bubbles: true }));
  });
  await render('second');
  expect(title()).toBeNull();
  await click(event.title);
  await click('Absagen');
  let finish!: (value: { event: TeamCalendarEvent; repeated: boolean }) => void;
  saveTeamCalendarEvent.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  await click('Absage bestätigen');
  expect(saveTeamCalendarEvent).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
    expectedMemberId: 'second', eventId: event.id, cancelled: true,
  }));
  await render('third');
  await act(async () => finish({ event: { ...event, title: 'Delayed response' }, repeated: false }));
  expect(teamCalendarEvents).toHaveBeenCalledTimes(3);
  expect(teamCalendarEvents).toHaveBeenLastCalledWith({ workspaceId, projectId, expectedMemberId: 'third' });
  expect(title()).toBeNull();
  expect(mount!.textContent).not.toMatch(/Termin abgesagt|Delayed response|Unsent edit/);
});

it('prefills the chosen day, identifies the signed-in account and saves only explicitly checked IDs', async () => {
  const { saveTeamCalendarEvent } = setup(true, { ...snapshot, events: [] });
  const account = { displayName: 'Demo Team', role: 'editor' as const, roleRevision: 1, projectAccess: 'edit' as const,
    canEditDraft: true, canManageTask: false, canStartAgent: false };
  await act(async () => { root!.render(<TeamCalendarView workspaceId={workspaceId} projectId={projectId}
    currentMemberId="local" canManage members={[{ ...account, id: 'local' }, { ...account, displayName: 'Demo Team Tablet', id: 'other' },
      { ...account, displayName: 'Demo Planner', id: 'plan', role: 'developer', planningOnly: true }]}
    cards={[]} onOpenCard={() => undefined} />); });
  expect(mount!.querySelector('.team-calendar-detail')).toBeNull();
  const day = mount!.querySelector<HTMLButtonElement>('.team-calendar-grid button:not(.outside)')!;
  const date = day.getAttribute('aria-label')!.split(',')[0]!;
  await act(async () => day.click());
  const people = await guestList();
  expect(people[0]!.textContent).toContain('Du auf diesem Gerät');
  expect(people[1]!.textContent).not.toContain('Du auf diesem Gerät');
  expect(people[2]!.textContent).toContain('Nur Planung');
  expect(people[2]!.textContent).not.toContain('Entwicklung');
  expect([...mount!.querySelectorAll<HTMLInputElement>('.team-calendar-time input[type="date"]')].map((field) => field.value)).toEqual([date, date]);
  const enter = (selector: string, value: string) => {
    const field = mount!.querySelector<HTMLInputElement>(selector)!;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, value);
    field.dispatchEvent(new Event('input', { bubbles: true }));
  };
  await act(async () => {
    enter('input[maxlength="160"]', 'Team review');
    enter('[aria-label="Anfang – Uhrzeit"]', '11:30');
    enter('[aria-label="Ende – Uhrzeit"]', '12:00');
  });
  await choose(people[1]!);
  expect(mount!.querySelector('.appointment-people-box > ul')!.textContent).toBe('DTDemo Team Tablet');
  await act(async () => mount!.querySelector<HTMLButtonElement>('.team-calendar-actions .primary-button')!.click());
  expect(saveTeamCalendarEvent).toHaveBeenCalledWith(expect.objectContaining({
    startsAt: new Date(date + 'T11:30').toISOString(), endsAt: new Date(date + 'T12:00').toISOString(), participantIds: ['other'],
  }));
});

it('proposes the last half hour of today late in the evening', async () => {
  setClock(23, 10);
  setup(true);
  await act(async () => { root!.render(<TeamCalendarView {...calendarProps}
    canManage members={[]} cards={[]} onOpenCard={() => undefined} />); });
  await act(async () => { mount!.querySelector<HTMLButtonElement>('.calendar-head-today')!.click(); });
  await openForm();
  const today = new Date(), tomorrow = new Date(today.getFullYear(), today.getMonth(), today.getDate() + 1);
  expect([...mount!.querySelectorAll<HTMLInputElement>('.team-calendar-time input')].map(field => field.value))
    .toEqual([localDateKey(today), '23:30', localDateKey(tomorrow), '00:00']);
});

it('replaces an untouched day with today but keeps dates and times once the user edits them', async () => {
  setClock(12);
  setup(true);
  await act(async () => { root!.render(<TeamCalendarView {...calendarProps}
    canManage members={[]} cards={[]} onOpenCard={() => undefined} />); });
  const click = (selector: string) => act(async () => { mount!.querySelector<HTMLButtonElement>(selector)!.click(); });
  const dates = () => [...mount!.querySelectorAll<HTMLInputElement>('.team-calendar-time input[type="date"]')].map(field => field.value);
  const today = mount!.querySelector('[aria-current="date"]')!.getAttribute('aria-label')!.split(',')[0]!;
  await click('[aria-label="Nächster Monat"]');
  await click('.team-calendar-grid button:not(.outside)');
  expect(dates()[0]).not.toBe(today);
  await click('.calendar-head-today');
  await click('[aria-label="Neuer Termin"]');
  expect(dates()).toEqual([today, today]);
  await click('.team-calendar-grid button:not(.outside):not([aria-current])');
  const selected = dates()[0]!;
  expect(selected).not.toBe(today);
  const time = mount!.querySelector<HTMLInputElement>('[aria-label="Anfang – Uhrzeit"]')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(time, '12:15');
    time.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await click('.calendar-head-today');
  await click('[aria-label="Neuer Termin"]');
  expect(dates()).toEqual([selected, selected]);
  expect(time.value).toBe('12:15');
});

it('protects unsaved new appointments and edits when switching agenda entries', async () => {
  const other = { ...event, id: 'other', title: 'Review the next step' };
  const { saveTeamCalendarEvent } = setup(true, { ...snapshot, events: [event, other] });
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
  try {
    await act(async () => { root!.render(<TeamCalendarView {...calendarProps}
      canManage members={[]} cards={[]} onOpenCard={() => undefined} />); });
    const select = (name: string) => act(async () => { [...mount!.querySelectorAll('button')].find(item => item.textContent === name)!.click(); });
    const title = () => mount!.querySelector<HTMLInputElement>('input[maxlength="160"]')!;
    const edit = (value: string) => act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(title(), value);
      title().dispatchEvent(new Event('input', { bubbles: true }));
    });
    await select('Neuer Termin');
    await edit('New draft');
    await select(event.title);
    expect(title().value).toBe('New draft');
    confirm.mockReturnValueOnce(true);
    await select(event.title);
    expect(title().value).toBe(event.title);
    await edit('Updated draft');
    await select(event.title);
    expect(confirm).toHaveBeenCalledTimes(2);
    expect(title().value).toBe('Updated draft');
    await select(other.title);
    await select('Neuer Termin');
    expect(confirm).toHaveBeenCalledTimes(4);
    expect(title().value).toBe('Updated draft');
    confirm.mockReturnValueOnce(true);
    await select(other.title);
    expect(title().value).toBe(other.title);
    expect(saveTeamCalendarEvent).not.toHaveBeenCalled();
  } finally { confirm.mockRestore(); }
});

it('guards tab changes and checks the current draft once before opening a verified search result', async () => {
  const { teamCalendarEvents, saveTeamCalendarEvent } = setup(true);
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
  let guard: (() => boolean) | undefined;
  const registerLeaveGuard = (next: () => boolean) => {
    guard = next;
    return () => { if (next === guard) guard = undefined; };
  };
  const render = (token?: number) => act(async () => { root!.render(<TeamCalendarView {...calendarProps}
    canManage members={[]} cards={[]} onOpenCard={vi.fn()} registerLeaveGuard={registerLeaveGuard}
    focusEvent={token ? { id: event.id, startsAt: event.startsAt, token } : null} />); });
  const title = () => mount!.querySelector<HTMLInputElement>('input[maxlength="160"]')!;
  try {
    await render();
    await openForm();
    expect(guard?.()).toBe(true);
    let respond!: (result: TeamCalendarSnapshot) => void;
    teamCalendarEvents.mockImplementationOnce(() => new Promise(resolve => { respond = resolve; }));
    await render(1);
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(title(), 'Unsent draft');
      title().dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => respond(snapshot));
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(title().value).toBe('Unsent draft');
    expect(guard?.()).toBe(false);
    expect(confirm).toHaveBeenCalledTimes(2);
    teamCalendarEvents.mockResolvedValueOnce({ ...snapshot, events: [] });
    await render(2);
    expect(confirm).toHaveBeenCalledTimes(2);
    expect(title().value).toBe('Unsent draft');
    confirm.mockReturnValueOnce(true);
    await render(3);
    expect(title().value).toBe(event.title);
    expect(guard?.()).toBe(true);
    expect(confirm).toHaveBeenCalledTimes(3);
    expect(saveTeamCalendarEvent).not.toHaveBeenCalled();
    await act(async () => { root!.render(null); });
    expect(guard).toBeUndefined();
  } finally { confirm.mockRestore(); }
});

it('links a locally hosted project calendar to its matching team calendar', async () => {
  const onOpenTeamCalendar = vi.fn();
  const hostedTeamProject = vi.fn(async () => ({ workspaceId }));
  Object.defineProperty(window, 'studio', { configurable: true, value: {
    hostedTeamProject,
  } });
  mount = document.createElement('div'); document.body.append(mount); root = createRoot(mount);
  await act(async () => { root!.render(<ProjectCalendarView snapshot={{ project: { id: projectId },
    cards: [], agents: [], sessions: [] } as ProjectSnapshot} onOpenCard={() => undefined}
    onOpenTeamCalendar={onOpenTeamCalendar} />); });
  const link = [...mount!.querySelectorAll('button')].find((button) => button.textContent === 'Teamtermine öffnen');
  expect(link).toBeTruthy();
  await act(async () => { link!.click(); });
  expect(onOpenTeamCalendar).toHaveBeenCalledWith(workspaceId);
  await act(async () => { root!.render(<ProjectCalendarView snapshot={{ project: { id: projectId },
    cards: [], agents: [], sessions: [] } as ProjectSnapshot} onOpenCard={() => undefined}
    onOpenTeamCalendar={onOpenTeamCalendar} />); });
  expect(hostedTeamProject).toHaveBeenCalledTimes(1);
});

it('keeps the last confirmed agenda visible but blocks writes during a fetch outage', async () => {
  const { teamCalendarEvents } = setup(true);
  await act(async () => { root!.render(<TeamCalendarView {...calendarProps}
    canManage members={[]} cards={[]} onOpenCard={() => undefined} />); });
  await openForm();
  teamCalendarEvents.mockRejectedValueOnce(new Error('Coordinator is unavailable.'));
  const refresh = [...mount!.querySelectorAll('button')].find((button) => button.getAttribute('aria-label') === 'Aktualisieren')!;
  await act(async () => { refresh.click(); });
  expect(mount?.textContent).toContain('Review the prototype');
  expect(mount?.textContent).toContain('Zuletzt bestätigter Stand');
  expect((mount?.querySelector('button') as HTMLButtonElement).disabled).toBe(false);
  const save = [...mount!.querySelectorAll('button')].find((button) => button.textContent === 'Termin anlegen')!;
  expect(save.disabled).toBe(true);
});

it('clears confirmed calendar details when team access is revoked', async () => {
  const { teamCalendarEvents } = setup(false);
  await act(async () => { root!.render(<TeamCalendarView {...calendarProps}
    canManage={false} members={[]} cards={[]} onOpenCard={() => undefined} />); });
  const title = [...mount!.querySelectorAll('button')].find((button) => button.textContent === event.title)!;
  await act(async () => { title.click(); });
  teamCalendarEvents.mockRejectedValueOnce(new Error('Team access was revoked or is unavailable.'));
  const refresh = [...mount!.querySelectorAll('button')].find((button) => button.getAttribute('aria-label') === 'Aktualisieren')!;
  await act(async () => { refresh.click(); });
  expect(mount?.textContent).not.toContain('Review the prototype');
  expect(mount?.textContent).not.toContain('Check the navigation');
  expect(mount?.textContent).toContain('Kalender derzeit nicht zugänglich');
});

it('does not repopulate calendar details from a manual refresh that predates an access denial', async () => {
  const { teamCalendarEvents } = setup(true);
  await act(async () => { root!.render(<TeamCalendarView {...calendarProps}
    canManage members={[]} cards={[]} onOpenCard={() => undefined} />); });
  const refresh = [...mount!.querySelectorAll('button')].find((item) => item.getAttribute('aria-label') === 'Aktualisieren')!;
  let finish!: (value: TeamCalendarSnapshot) => void;
  teamCalendarEvents.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }))
    .mockRejectedValueOnce(new Error('Team access was revoked or is unavailable.'));
  await act(async () => { refresh.click(); });
  await act(async () => { refresh.click(); });
  await act(async () => { finish(snapshot); });
  expect(mount?.textContent).not.toContain(event.title);
  expect(mount?.textContent).toContain('Kalender derzeit nicht zugänglich');
  expect(mount?.querySelector('.team-calendar-detail')).toBeNull();
});

it('removes the saved event when the confirmation reload reports revoked access', async () => {
  const { teamCalendarEvents } = setup(true);
  await act(async () => { root!.render(<TeamCalendarView {...calendarProps}
    canManage members={[]} cards={[]} onOpenCard={() => undefined} />); });
  const button = (text: string) => [...mount!.querySelectorAll('button')].find((item) => item.textContent === text)!;
  await act(async () => { button(event.title).click(); });
  teamCalendarEvents.mockRejectedValueOnce(new Error('Team access was revoked or is unavailable.'));
  await act(async () => { button('Änderungen speichern').click(); });
  expect(mount?.textContent).not.toContain(event.title);
  expect(mount?.textContent).not.toContain('Termin gespeichert.');
  expect(mount?.querySelector('.team-calendar-detail')).toBeNull();
  expect(mount?.textContent).toContain('Kalender derzeit nicht zugänglich');
});

it('preserves an unsent edit after a stale revision and requires a second click to cancel', async () => {
  const { saveTeamCalendarEvent } = setup(true);
  await act(async () => { root!.render(<TeamCalendarView {...calendarProps}
    canManage members={[]} cards={[]} onOpenCard={() => undefined} />); });
  const title = [...mount!.querySelectorAll('button')].find((button) => button.textContent === event.title)!;
  await act(async () => { title.click(); });
  const field = mount!.querySelector('input[maxlength="160"]') as HTMLInputElement;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(field, 'Edited review');
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
  saveTeamCalendarEvent.mockRejectedValueOnce(new Error('Team data changed. Reload before retrying.'));
  const save = [...mount!.querySelectorAll('button')].find((button) => button.textContent === 'Änderungen speichern')!;
  await act(async () => { save.click(); });
  expect(field.value).toBe('Edited review');
  expect(mount?.textContent).toContain('nicht gesendeten Eingaben bleiben');
  const cancel = [...mount!.querySelectorAll('button')].find((button) => button.textContent === 'Absagen')!;
  await act(async () => { cancel.click(); });
  expect(saveTeamCalendarEvent).toHaveBeenCalledTimes(1);
  const confirm = [...mount!.querySelectorAll('button')].find((button) => button.textContent === 'Absage bestätigen')!;
  await act(async () => { confirm.click(); });
  expect(saveTeamCalendarEvent).toHaveBeenLastCalledWith(expect.objectContaining({ eventId: event.id,
    expectedRevision: 1, title: 'Edited review', cancelled: true }));
});

it('explains an invalid participant without discarding the unsent event form', async () => {
  const { saveTeamCalendarEvent } = setup(true);
  await act(async () => { root!.render(<TeamCalendarView {...calendarProps}
    canManage members={[]} cards={[]} onOpenCard={() => undefined} />); });
  const title = [...mount!.querySelectorAll('button')].find((button) => button.textContent === event.title)!;
  await act(async () => { title.click(); });
  const field = mount!.querySelector('input[maxlength="160"]') as HTMLInputElement;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(field, 'Review with a colleague');
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
  saveTeamCalendarEvent.mockRejectedValueOnce(new Error(
    'Calendar details or participants are invalid. Refresh the team roster and try again.'));
  const save = [...mount!.querySelectorAll('button')].find((button) => button.textContent === 'Änderungen speichern')!;
  await act(async () => { save.click(); });
  expect(field.value).toBe('Review with a colleague');
  expect(mount?.textContent).toContain('Mitglieder aktualisieren und den Termin erneut auswählen');
});

it('names the limits for length and people before it sends anything', async () => {
  setClock(12);
  const { saveTeamCalendarEvent } = setup(true, { ...snapshot, events: [] });
  const members = Array.from({ length: 21 }, (_, index) => ({ id: `member-${index}`, displayName: `Member ${index}`, role: 'editor' as const,
    roleRevision: 1, projectAccess: 'edit' as const, canEditDraft: true, canManageTask: false, canStartAgent: false }));
  await act(async () => { root!.render(<TeamCalendarView {...calendarProps} canManage members={members} cards={[]} onOpenCard={() => undefined} />); });
  await openForm();
  await write('input[maxlength="160"]', 'Synthetic workshop');
  await write('[aria-label="Anfang – Datum"]', '2027-01-12');
  await write('[aria-label="Ende – Datum"]', '2027-01-13');
  await write('[aria-label="Ende – Uhrzeit"]', '23:30');
  await submitForm();
  // In a small window the top of the page is out of sight here.
  expect(mount!.querySelector('.team-calendar-actions [role=alert]')?.textContent).toBe('Ein Termin darf höchstens 24 Stunden dauern.');
  expect(mount!.querySelectorAll('[role=alert]')).toHaveLength(1);
  await write('[aria-label="Ende – Datum"]', '2027-01-12');
  const people = await guestList();
  for (const person of people) await choose(person);
  await submitForm();
  expect(alertText()).toBe('Ein Teamtermin darf höchstens 20 Personen haben.');
  expect(saveTeamCalendarEvent).not.toHaveBeenCalled();
  await choose(people[0]!);
  await submitForm();
  expect(saveTeamCalendarEvent).toHaveBeenCalledOnce();
});

it('shows the same moments again instead of saving other ones when the device moves to another timezone', async () => {
  process.env.TZ = 'Europe/Berlin';
  const saved = { ...event, startsAt: '2027-01-12T09:00:25.000Z', endsAt: '2027-01-12T10:00:25.000Z', timeZone: 'Europe/Berlin' };
  const { saveTeamCalendarEvent } = setup(true, { ...snapshot, events: [saved] });
  await act(async () => { root!.render(<TeamCalendarView {...calendarProps} canManage members={[]} cards={[]} onOpenCard={() => undefined}
    focusEvent={{ id: saved.id, startsAt: saved.startsAt, token: 5 }} />); });
  const fields = () => [...mount!.querySelectorAll<HTMLInputElement>('.team-calendar-time input')].map((field) => field.value);
  const month = () => [mount!.querySelector('.calendar-head-month')!.textContent,
    ...[...mount!.querySelectorAll('.calendar-day-pick')].map((day) => day.getAttribute('aria-label'))], before = month();
  await write('[aria-label="Ende – Uhrzeit"]', '12:00');
  process.env.TZ = 'America/New_York';
  await submitForm();
  expect(month()).toEqual(before);
  expect(saveTeamCalendarEvent).not.toHaveBeenCalled();
  expect(alertText()).toContain('Die Zeitzone dieses Geräts hat sich geändert');
  expect(fields()).toEqual(['2027-01-12', '04:00', '2027-01-12', '06:00']);
  expect(mount!.querySelector('.team-calendar-detail')!.textContent).toContain('America/New_York');
  // What somebody types right after another move still belongs to the old zone. It is dropped and the moments stay.
  process.env.TZ = 'Europe/Berlin';
  await write('[aria-label="Ende – Uhrzeit"]', '07:00');
  expect(fields()).toEqual(['2027-01-12', '10:00', '2027-01-12', '12:00']);
  expect(alertText()).toContain('Die Zeitzone dieses Geräts hat sich geändert');
  await write('[aria-label="Ende – Uhrzeit"]', '12:30');
  expect(alertText()).toBeUndefined();
  await submitForm();
  expect(saveTeamCalendarEvent).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
    startsAt: saved.startsAt, endsAt: '2027-01-12T11:30:00.000Z', timeZone: 'Europe/Berlin' }));
});

it('names appointments, planned and finished cards on their days and closes the panel again', async () => {
  const now = new Date();
  const day = (date: number) => `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(date).padStart(2, '0')}`;
  const at = (date: number, hour: number) => new Date(now.getFullYear(), now.getMonth(), date, hour).toISOString();
  const talk = { ...event, startsAt: at(9, 10), endsAt: at(9, 11) };
  setup(true, { ...snapshot, events: [talk, { ...talk, id: 'off', title: 'Called off', cancelledAt: at(8, 9) }] });
  const onOpenCard = vi.fn();
  await act(async () => { root!.render(<TeamCalendarView {...calendarProps} canManage members={[]} onOpenCard={onOpenCard} cards={[
    { id: 'plan', title: 'Paint the boat', plannedDueDate: day(9) },
    { id: 'late', title: 'Plan already finished', plannedDueDate: day(9), completedAt: at(10, 12) },
    { id: 'more-1', title: 'Second plan', plannedDueDate: day(9) }, { id: 'more-2', title: 'Third plan', plannedDueDate: day(9) },
  ]} />); });
  const cell = (date: number) => mount!.querySelector(`button[aria-label^="${day(date)}"]`)!.parentElement!;
  const entries = (date: number) => [...cell(date).querySelectorAll('.calendar-day-entry span')].map(item => item.textContent);
  expect(entries(9)).toEqual([event.title, 'Paint the boat']);
  expect(cell(9).textContent).toContain('noch 2');
  expect(entries(10)).toEqual(['Plan already finished']);
  await act(async () => { cell(9).querySelector<HTMLButtonElement>('.calendar-day-entry.planned')!.click(); });
  expect(onOpenCard).toHaveBeenCalledExactlyOnceWith('plan');
  expect(mount!.querySelector('.team-calendar-detail')).toBeNull();
  const opener = cell(9).querySelector<HTMLButtonElement>('.calendar-day-entry.event')!;
  opener.focus();
  await act(async () => { opener.click(); });
  expect(mount!.querySelector<HTMLInputElement>('input[maxlength="160"]')!.value).toBe(event.title);
  await act(async () => { mount!.querySelector('input[maxlength="160"]')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); });
  expect(mount!.querySelector('.team-calendar-detail')).toBeNull();
  expect(document.activeElement).toBe(opener);
});

it('lists a full day beside the month without opening a new appointment', async () => {
  const now = new Date();
  const day = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-09`;
  setup(true);
  await act(async () => { root!.render(<TeamCalendarView {...calendarProps} canManage members={[]} onOpenCard={vi.fn()}
    cards={['One', 'Two', 'Three', 'Four'].map(title => ({ id: title, title, plannedDueDate: day }))} />); });
  const agenda = () => mount!.querySelector('.team-calendar-agenda')!.textContent!;
  expect(agenda()).toContain(event.title);
  await act(async () => { mount!.querySelector<HTMLButtonElement>('.calendar-day-more')!.click(); });
  expect(mount!.querySelector('.team-calendar-detail')).toBeNull();
  for (const title of ['One', 'Two', 'Three', 'Four']) expect(agenda()).toContain(title);
  expect(agenda()).not.toContain(event.title);
});

it('returns the focus only once the agenda stands in its place again', async () => {
  setup(true);
  await act(async () => { root!.render(<TeamCalendarView {...calendarProps} canManage members={[]} onOpenCard={vi.fn()} cards={[]} />); });
  const opener = mount!.querySelector<HTMLButtonElement>('.team-calendar-agenda li button')!;
  opener.focus();
  await act(async () => { opener.click(); });
  mount!.querySelector<HTMLInputElement>('input[maxlength="160"]')!.focus();
  let covered: boolean | null = null;
  opener.addEventListener('focus', () => { covered = Boolean(mount!.querySelector('.team-calendar-detail')); });
  await act(async () => { mount!.querySelector<HTMLButtonElement>('.team-calendar-detail-head button')!.click(); });
  expect(document.activeElement).toBe(opener);
  expect(covered).toBe(false);
});
