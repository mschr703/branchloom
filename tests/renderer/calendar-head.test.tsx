// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, onTestFinished, vi } from 'vitest';
import { localDateKey } from '../../src/renderer/calendar-model';
import { ProjectCalendarView } from '../../src/renderer/components/ProjectCalendarView';
import { TeamCalendarView } from '../../src/renderer/components/TeamCalendarView';
import { UiLanguageContext } from '../../src/renderer/ui-language';
import type { LanguagePreference } from '../../src/renderer/language';
import type { Card, ProjectSnapshot, Session } from '../../src/shared/types';

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);

async function mount(node: React.ReactNode, language: LanguagePreference = 'de') {
  const host = document.createElement('div'), root = createRoot(host);
  document.body.append(host);
  onTestFinished(async () => { await act(async () => root.unmount()); host.remove(); });
  await act(async () => root.render(<UiLanguageContext.Provider value={language}>{node}</UiLanguageContext.Provider>));
  return host;
}
const now = new Date(), day = (date: number) => localDateKey(new Date(now.getFullYear(), now.getMonth(), date));
const card = (id: string, more: Partial<Card>): Card => ({ id, projectId: 'p', columnId: 'c', title: `Karte ${id}`, description: '', priority: 'none',
  labels: [], position: 0, createdAt: now.toISOString(), updatedAt: now.toISOString(), archivedAt: null, plannedDueDate: null, completedAt: null, ...more });
const local = (cards: Card[], sessions: Session[] = []) =>
  <ProjectCalendarView snapshot={{ project: { id: 'p' }, cards, sessions, agents: [] } as unknown as ProjectSnapshot} onOpenCard={() => undefined} />;
const legend = (host: ParentNode) => [...host.querySelectorAll('.calendar-legend > span')].map(item => item.textContent);

async function team(events: object[] = [], cards: { id: string; title: string; plannedDueDate: string | null; completedAt: string | null }[] = []) {
  vi.stubGlobal('studio', { teamCalendarEvents: async () => ({ projectId: 'p', events, observedAt: now.toISOString(), truncated: false }) });
  return mount(<TeamCalendarView workspaceId="ws" projectId="p" currentMemberId="me" canManage members={[]} cards={cards} onOpenCard={() => undefined} />);
}
const meeting = { id: 'e', projectId: 'p', kind: 'meeting', title: 'Kurze Abstimmung', agenda: '', startsAt: new Date(day(12) + 'T09:00').toISOString(),
  endsAt: new Date(day(12) + 'T09:30').toISOString(), participantIds: [], revision: 1, timeZone: 'Europe/Berlin', cancelledAt: null, cardId: null };

it('heads the project and the team calendar in the same way: the month, one group to move it, and what can be done', async () => {
  const pages = [[await mount(local([])), 'Projektkalender'], [await team(), 'Teamkalender']] as const;
  for (const [host, name] of pages) {
    const head = host.querySelector<HTMLElement>('header.calendar-head')!, title = head.querySelector('.calendar-head-month')!;
    const month = () => head.querySelector('.calendar-head-month')!.textContent;
    const move = [...head.querySelectorAll<HTMLButtonElement>('[role=group] button')];
    expect(title.tagName).toMatch(/^H[23]$/);
    expect(title.getAttribute('aria-label')).toBe(`${name}: ${now.toLocaleDateString('de-DE', { month: 'long', year: 'numeric' })}`);
    expect(move.map(button => button.getAttribute('aria-label') ?? button.textContent)).toEqual(['Vorheriger Monat', 'Heute', 'Nächster Monat']);
    const start = month(), next = new Date(now.getFullYear(), now.getMonth() + 1, 1).toLocaleDateString('de-DE', { month: 'long', year: 'numeric' });
    await act(async () => move[2]!.click());
    expect(month()).toBe(next);
    await act(async () => move[1]!.click());
    expect(month()).toBe(start);
  }
});

it('keeps the order of month and year that a language uses', async () => {
  for (const [language, locale] of [['zh-CN', 'zh-CN'], ['ru', 'ru-RU'], ['en', 'en-US']] as const) {
    const host = await mount(local([]), language);
    expect(host.querySelector('.calendar-head-month')!.textContent!.replace(/\s/g, ' ')).toBe(now.toLocaleDateString(locale, { month: 'long', year: 'numeric' }).replace(/\s/g, ' '));
  }
});

it('explains only the colours that stand in the shown month, and none for a single one', async () => {
  const run = { id: 's', projectId: 'p', cardId: null, agentId: 'a', state: 'running', startedAt: new Date(day(9) + 'T10:00').toISOString(), endedAt: null, exitCode: null, output: '' } as unknown as Session;
  expect(legend(await mount(local([])))).toEqual([]);
  expect(legend(await mount(local([card('a', { plannedDueDate: day(10) })])))).toEqual([]);
  expect(legend(await mount(local([card('a', { plannedDueDate: day(10) }), card('b', { completedAt: new Date(day(11) + 'T12:00').toISOString() })])))).toEqual(['Geplant', 'Erledigt']);
  expect(legend(await mount(local([card('a', { plannedDueDate: day(10) })], [run])))).toEqual(['Geplant', 'Agentenlauf']);
  expect(legend(await team([meeting], [{ id: 'a', title: 'Karte', plannedDueDate: day(10), completedAt: null }]))).toEqual(['Termin', 'Geplant']);
});

it('offers the whole month next to the list that a chosen day has shortened', async () => {
  const host = await team([meeting]);
  const whole = () => host.querySelector<HTMLButtonElement>('.team-calendar-agenda-head .team-calendar-month-all');
  expect(whole()).toBeNull();
  await act(async () => [...host.querySelectorAll<HTMLButtonElement>('.calendar-head [role=group] button')][1]!.click());
  expect(host.querySelector('.calendar-head .team-calendar-month-all')).toBeNull();
  expect(whole()!.textContent).toBe('Ganzer Monat');
  await act(async () => whole()!.click());
  expect([whole(), host.querySelector('.calendar-day.selected')]).toEqual([null, null]);
});
