// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, onTestFinished, vi } from 'vitest';
import type { LocalCalendarEvent, LocalCalendarRequest, LocalCalendarSnapshot } from '../../src/shared/local-calendar';
import type { ProjectSnapshot } from '../../src/shared/types';
import { ProjectCalendarView } from '../../src/renderer/components/ProjectCalendarView';
import { localDateKey } from '../../src/renderer/calendar-model';

function fixture() {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  let events: LocalCalendarEvent[] = [];
  const localCalendar = vi.fn(async (request: LocalCalendarRequest): Promise<LocalCalendarSnapshot> => {
    if (request.action === 'save') {
      events = [{ ...request, id: 'local-event', revision: request.expectedRevision + 1 }];
    } else if (request.action === 'cancel') events = [];
    return { projectId: request.projectId, events: events.filter(event => event.projectId === request.projectId) };
  });
  const googleCalendar = vi.fn(), saveTeamCalendarEvent = vi.fn(), teamCalendarEvents = vi.fn(), openCard = vi.fn();
  vi.stubGlobal('studio', { localCalendar, googleCalendar, teamCalendarEvents, saveTeamCalendarEvent });
  const el = document.createElement('div');
  document.body.append(el);
  const root = createRoot(el);
  const registerLeaveGuard = vi.fn(() => () => undefined);
  const render = (id = 'project', shared = false) => act(async () => {
    const snapshot = { project: { id }, cards: [], ...(shared && { team: {} }) } as unknown as ProjectSnapshot;
    root.render(<ProjectCalendarView snapshot={snapshot} onOpenCard={openCard} registerLeaveGuard={registerLeaveGuard} />);
  });
  onTestFinished(async () => {
    await act(async () => { root.unmount(); });
    el.remove(); vi.unstubAllGlobals();
  });
  const click = (selector: string) => act(async () => { el.querySelector<HTMLButtonElement>(selector)!.click(); });
  const input = (selector: string, value: string) => act(async () => {
    const field = el.querySelector<HTMLInputElement>(selector)!;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, value);
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
  return { el, render, click, input, localCalendar, googleCalendar, saveTeamCalendarEvent, teamCalendarEvents, openCard, registerLeaveGuard };
}

it('opens a private appointment for the chosen day on an empty board, edits it and confirms cancellation', async () => {
  const { el, render, click, input, localCalendar, googleCalendar, saveTeamCalendarEvent, teamCalendarEvents, openCard } = fixture();
  await render();
  const day = new Date();
  day.setDate(day.getDate() === 13 ? 12 : 13);
  const selected = [...el.querySelectorAll<HTMLButtonElement>('.calendar-day:not(.adjacent) .calendar-day-pick')]
    .find(button => button.textContent === String(day.getDate()))!;
  await act(async () => { selected.click(); });
  const title = 'dialog input[maxlength="160"]';
  expect(document.activeElement).toBe(el.querySelector(title));
  expect(el.querySelector<HTMLInputElement>('dialog input[type="date"]')!.value).toBe(localDateKey(day));
  expect(el.querySelector<HTMLInputElement>('dialog input[type="time"]')!.value).toBe('09:00');
  expect(el.textContent).toContain('Privater Termin');
  expect(el.querySelector('dialog select')).toBeNull();
  await input(title, 'Private review');
  await input('dialog input[maxlength="500"]', 'Office');
  await click('dialog button[type="submit"]');
  expect(localCalendar).toHaveBeenLastCalledWith(expect.objectContaining({ action: 'save', projectId: 'project', title: 'Private review',
    location: 'Office', eventId: null, expectedRevision: 0, cardId: null }));
  expect(el.querySelector('dialog')).toBeNull();
  expect(el.querySelector('.calendar-day-entry.event')?.textContent).toContain('Private review');
  expect(el.querySelector('.project-calendar-agenda')?.textContent).toContain('Office');
  await click('.calendar-day-entry.event');
  await input(title, 'Moved appointment');
  await click('dialog button[type="submit"]');
  expect(localCalendar).toHaveBeenLastCalledWith(expect.objectContaining({ action: 'save', expectedRevision: 1, eventId: 'local-event' }));
  await click('.project-calendar-event.is-event button');
  await click('dialog .text-button');
  expect(el.textContent).toContain('Absage bestätigen');
  await click('dialog .text-button');
  expect(localCalendar).toHaveBeenLastCalledWith(expect.objectContaining({ action: 'cancel', expectedRevision: 2, eventId: 'local-event' }));
  expect(el.textContent).not.toContain('Moved appointment');
  for (const fn of [googleCalendar, saveTeamCalendarEvent, teamCalendarEvents, openCard]) expect(fn).not.toHaveBeenCalled();
});

it('keeps unsent input and command identity after a lost reply, protects the form and rejects time gaps', async () => {
  const { render, click, input, localCalendar, el, registerLeaveGuard } = fixture();
  const oldZone = process.env.TZ;
  process.env.TZ = 'Europe/Berlin';
  onTestFinished(() => { if (oldZone === undefined) delete process.env.TZ; else process.env.TZ = oldZone; });
  vi.stubGlobal('confirm', vi.fn(() => false));
  await render(); await click('.local-new');
  await input('dialog input[maxlength="160"]', 'Tentative');
  expect((registerLeaveGuard.mock.calls.at(-1) as unknown as [() => boolean])[0]()).toBe(false);
  await input('dialog input[type="date"]', '2026-03-29');
  await input('dialog input[type="time"]', '02:30');
  await click('dialog button[type="submit"]');
  expect(el.querySelector('[role=alert]')?.textContent).toContain('Ortszeit');
  expect(localCalendar).toHaveBeenCalledTimes(1);
  await input('dialog input[type="time"]', '09:00');
  localCalendar.mockRejectedValueOnce(Error('lost'));
  await click('dialog button[type="submit"]');
  expect(el.querySelector<HTMLInputElement>('dialog input[maxlength="160"]')!.value).toBe('Tentative');
  await click('dialog button[type="submit"]');
  expect(localCalendar.mock.calls[2]![0]).toEqual(localCalendar.mock.calls[1]![0]);
  expect(el.querySelectorAll('.calendar-day-entry.event')).toHaveLength(1);
});

it('preserves the original seconds and zone when editing only the title', async () => {
  const { render, click, input, localCalendar, el } = fixture();
  const oldZone = process.env.TZ;
  process.env.TZ = 'Europe/Berlin';
  onTestFinished(() => { if (oldZone === undefined) delete process.env.TZ; else process.env.TZ = oldZone; });
  const day = new Date();
  const date = localDateKey(new Date(day.getFullYear(), day.getMonth(), 14));
  const saved = { id: 'existing', projectId: 'project', revision: 1, title: 'Existing',
    startsAt: date + 'T09:00:25.123Z', endsAt: date + 'T09:00:45.456Z',
    timeZone: 'UTC', location: '', agenda: '', cardId: null };
  localCalendar.mockResolvedValueOnce({ projectId: 'project', events: [saved] });
  await render(); await click('.calendar-day-entry.event');
  await input('dialog input[maxlength="160"]', 'New title');
  await click('dialog button[type="submit"]');
  expect(el.querySelector('dialog')).toBeNull();
  expect(localCalendar).toHaveBeenLastCalledWith(expect.objectContaining({ action: 'save', title: 'New title',
    startsAt: saved.startsAt, endsAt: saved.endsAt, timeZone: saved.timeZone }));
});

it('names the limit of one day before it saves', async () => {
  const { render, click, input, localCalendar, el } = fixture();
  await render(); await click('.local-new');
  await input('dialog input[maxlength="160"]', 'Synthetic night train');
  await input('dialog [aria-label="Anfang – Datum"]', '2027-01-12');
  await input('dialog [aria-label="Ende – Datum"]', '2027-01-14');
  await click('dialog button[type="submit"]');
  expect(el.querySelector('[role=alert]')?.textContent).toBe('Ein Termin darf höchstens 24 Stunden dauern.');
  expect(localCalendar).toHaveBeenCalledTimes(1);
});

it('shows the same moments again instead of saving other ones when the device moves to another timezone', async () => {
  const { render, click, input, localCalendar, el } = fixture();
  const oldZone = process.env.TZ;
  process.env.TZ = 'Europe/Berlin';
  onTestFinished(() => { if (oldZone === undefined) delete process.env.TZ; else process.env.TZ = oldZone; });
  await render(); await click('.local-new');
  await input('dialog input[maxlength="160"]', 'Synthetic train ride');
  await input('dialog input[type="date"]', '2027-01-12');
  await input('dialog input[type="time"]', '03:00');
  const times = () => [...el.querySelectorAll<HTMLInputElement>('dialog input[type="date"], dialog input[type="time"]')].map((field) => field.value);
  const [, , , end] = times();
  const month = () => [el.querySelector('.project-calendar-month-controls strong'), el.querySelector('.calendar-day-pick')]
    .map((item) => item!.getAttribute('aria-label') ?? item!.textContent), before = month();
  process.env.TZ = 'America/New_York';
  await click('dialog button[type="submit"]');
  expect(month()).toEqual(before);
  expect(el.querySelector('[role=alert]')?.textContent).toContain('Die Zeitzone dieses Geräts hat sich geändert');
  expect(localCalendar).toHaveBeenCalledTimes(1);
  expect(times().slice(0, 2)).toEqual(['2027-01-11', '21:00']);
  // A time typed right after another move still belongs to the old zone. It is dropped and the moments stay.
  process.env.TZ = 'Europe/Berlin';
  await input('dialog input[type="time"]', '22:00');
  expect(times()).toEqual(['2027-01-12', '03:00', '2027-01-12', end]);
  expect(el.querySelector('[role=alert]')?.textContent).toContain('Die Zeitzone dieses Geräts hat sich geändert');
  await click('dialog button[type="submit"]');
  expect(localCalendar).toHaveBeenLastCalledWith(expect.objectContaining({ action: 'save', timeZone: 'Europe/Berlin',
    startsAt: '2027-01-12T02:00:00.000Z', endsAt: `2027-01-12T02:${end!.slice(3)}:00.000Z` }));
});

it('retains the unsent draft when another editor saved first and reloads the current event on close', async () => {
  const { render, click, input, localCalendar, el } = fixture();
  vi.stubGlobal('confirm', vi.fn(() => true));
  const title = 'dialog input[maxlength="160"]';
  await render(); await click('.local-new');
  await input(title, 'Initial');
  await click('dialog button[type="submit"]');
  const [created] = (await localCalendar.mock.results[1]!.value).events;
  await click('.calendar-day-entry.event');
  await input(title, 'My draft');
  localCalendar.mockRejectedValueOnce(Error('Local appointment changed.'));
  await click('dialog button[type="submit"]');
  expect(el.querySelector('[role=alert]')?.textContent).toContain('inzwischen geändert');
  expect(el.querySelector<HTMLInputElement>(title)?.value).toBe('My draft');
  localCalendar.mockResolvedValueOnce({ projectId: 'project', events: [{ ...created, title: 'Current', revision: 2 }] });
  await click('dialog .icon-button');
  expect(el.querySelector('.calendar-day-entry.event')?.textContent).toContain('Current');
});

it('never carries an open draft or delayed private response across a project or team switch', async () => {
  const { el, render, click, input, localCalendar } = fixture();
  await render();
  await click('.local-new');
  await input('dialog input[maxlength="160"]', 'Private text');
  let done!: (value: LocalCalendarSnapshot) => void;
  localCalendar.mockImplementationOnce(() => new Promise(resolve => { done = resolve; }));
  await click('dialog button[type="submit"]');
  expect(el.querySelector('dialog fieldset:disabled')).toBeTruthy();
  await render('second');
  await act(async () => { done({ projectId: 'project', events: [] }); });
  expect(el.querySelector('dialog')).toBeNull();
  expect(el.textContent).not.toContain('Private text');
  expect(el.textContent).not.toContain('Termin gespeichert');
  const count = localCalendar.mock.calls.length;
  await render('project', true);
  expect(localCalendar).toHaveBeenCalledTimes(count);
  expect(el.querySelector('.local-new')).toBeNull();
});

it('drops private appointments on transfer and refuses a different project in a response', async () => {
  const { render, localCalendar, el, click } = fixture();
  localCalendar.mockResolvedValueOnce({ projectId: 'foreign', events: [] });
  await render();
  expect(el.querySelector('.local-new')).toBeNull();
  await click('[role=alert] button');
  await click('.local-new');
  localCalendar.mockRejectedValueOnce(Error('Local calendar unavailable.'));
  await act(async () => { window.dispatchEvent(new Event('focus')); });
  expect(el.querySelector('dialog')).toBeNull();
  expect(el.querySelector('.local-new')).toBeNull();
});
