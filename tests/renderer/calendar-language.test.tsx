// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, expect, it, vi } from 'vitest';
import { UiLanguageContext } from '../../src/renderer/ui-language';
import { languageLocale, type LanguagePreference } from '../../src/renderer/language';
import { localDateKey } from '../../src/renderer/calendar-model';
import { ProjectCalendarView } from '../../src/renderer/components/ProjectCalendarView';
import { TeamCalendarView } from '../../src/renderer/components/TeamCalendarView';
import { agendaDetail, calendarFormat } from '../../src/renderer/components/calendar-language';
import type { ProjectSnapshot } from '../../src/shared/types';

const now = new Date();
const at = new Date(now.getFullYear(), now.getMonth(), 14, 14, 25);
const date = localDateKey(at);
const stamp = at.toISOString();

afterEach(() => { vi.unstubAllGlobals(); });

it.each([
  ['de', 'Projektkalender', 'Geplanter Kartentermin', 'Abschluss ausdrücklich markiert', 'Teamkalender', 'Termin anlegen'],
  ['en', 'Project calendar', 'Planned card date', 'Explicitly marked complete', 'Team calendar', 'Create event'],
  ['fr', 'Calendrier du projet', 'Date prévue de la carte', 'Achèvement explicitement indiqué', 'Calendrier d’équipe', 'Créer l’événement'],
  ['zh-CN', '项目日历', '卡片计划日期', '已明确标为完成', '团队日历', '创建日程'],
  ['ru', 'Календарь проекта', 'Плановый срок карточки', 'Выполнение отмечено вручную', 'Календарь команды', 'Создать событие'],
] as const)('shows localized calendars in %s without changing machine dates or saved text', async (language, name, plan, done, team, create) => {
  const snapshot = {
    project: { id: 'p', name: 'Sample', path: 'fixture', createdAt: stamp },
    columns: [], cards: [{ id: 'c', projectId: 'p', columnId: 'col', title: 'Geplanter Kartentermin',
      description: '', plannedDueDate: date, completedAt: stamp, priority: 'none', labels: [], position: 0,
      createdAt: stamp, updatedAt: stamp, archivedAt: null }],
    agents: [], sessions: [], workflows: [], notes: [],
    queue: { projectId: 'p', state: 'off', templateWorkflowId: null, activeWorkflowId: null, pauseReason: null, completedCount: 0, updatedAt: null },
  } satisfies ProjectSnapshot;
  const host = document.createElement('div');
  host.innerHTML = renderToStaticMarkup(<UiLanguageContext.Provider value={language}>
    <ProjectCalendarView snapshot={snapshot} onOpenCard={vi.fn()} />
  </UiLanguageContext.Provider>);
  expect(host.querySelector('.project-calendar')?.getAttribute('aria-label')).toBe(name);
  expect(host.querySelector('.calendar-head-month')?.textContent?.replace(/\s/g, ' '))
    .toBe(at.toLocaleDateString(languageLocale(language), { month: 'long', year: 'numeric' }).replace(/\s/g, ' '));
  const time = at.toLocaleTimeString(languageLocale(language), { hour: '2-digit', minute: '2-digit' });
  expect(host.querySelector('.is-planned time')?.getAttribute('datetime')).toBe(date);
  expect(host.querySelector('.is-completed time')?.getAttribute('datetime')).toBe(date + 'T14:25');
  expect(host.querySelector('.is-completed time small')?.textContent?.replace(/\s/g, ' ')).toBe(time.replace(/\s/g, ' '));
  expect(host.querySelector('.is-planned div small')?.textContent).toBe(plan);
  expect(host.querySelector('.is-completed div small')?.textContent).toBe(done);
  expect(host.querySelector('.is-completed button')?.textContent).toBe('Geplanter Kartentermin');

  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const event = { id: 'e', projectId: 'p', kind: 'review', title: 'Neuer Termin', agenda: 'Teilnehmende',
    startsAt: stamp, endsAt: new Date(+at + 3600000).toISOString(), participantIds: [], revision: 1,
    timeZone: 'Pacific/Auckland', cancelledAt: null, cardId: null };
  const teamCalendarEvents = vi.fn(async () => ({ projectId: 'p', events: [event], observedAt: stamp, truncated: false }));
  const saveTeamCalendarEvent = vi.fn();
  vi.stubGlobal('studio', { teamCalendarEvents, saveTeamCalendarEvent });
  const root = createRoot(host);
  const render = (value: LanguagePreference) => act(async () => root.render(<UiLanguageContext.Provider value={value}>
    <TeamCalendarView workspaceId="ws" projectId="p" currentMemberId="member" canManage members={[]} cards={[]} onOpenCard={vi.fn()} />
  </UiLanguageContext.Provider>));
  try {
    await render(language);
    expect(host.querySelector('.calendar-head-month')?.getAttribute('aria-label')?.startsWith(team + ': ')).toBe(true);
    expect(host.querySelector('.team-calendar-actions')).toBeNull();
    await act(async () => host.querySelector<HTMLButtonElement>('.calendar-head-actions .primary-button')!.click());
    expect(host.querySelector('.team-calendar-actions button')?.textContent).toBe(create);
    expect(host.querySelector('.team-calendar-agenda time')?.getAttribute('datetime')).toBe(stamp);
    expect(host.querySelector('.team-calendar-agenda time')?.textContent).toContain(time);
    await act(async () => host.querySelector<HTMLButtonElement>('.team-calendar-agenda li button')!.click());
    const title = host.querySelector<HTMLInputElement>('.calendar-title-row input')!;
    expect(title.value).toBe(event.title);
    expect(host.querySelector('textarea')?.value).toBe(event.agenda);
    expect(host.querySelector<HTMLInputElement>('input[type="date"]')?.value).toBe(date);
    expect(host.querySelector<HTMLInputElement>('input[type="time"]')?.value).toBe('14:25');
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    await act(async () => { set.call(title, 'Unsent · 予定'); title.dispatchEvent(new Event('input', { bubbles: true })); });
    await render(language === 'de' ? 'fr' : 'de');
    expect(host.querySelector<HTMLInputElement>('.calendar-title-row input')?.value).toBe('Unsent · 予定');
    expect(teamCalendarEvents).toHaveBeenCalledOnce();
    expect(saveTeamCalendarEvent).not.toHaveBeenCalled();
  } finally { await act(async () => root.unmount()); }
});

it('preserves actor names and distinguishes the Russian plural forms', () => {
  expect(agendaDetail({ id: 'team-run:1', kind: 'run-ended', cardId: 'c', title: 'Sample', date, time: '14:25',
    detail: 'Agent · Agent fehlgeschlagen · Agent fertig' }, 'en', true)).toBe('Agent · Agent fehlgeschlagen · Agent finished');
  const ru = calendarFormat('ru');
  expect([1, 2, 5, 21].map(n => ru.count('events', n))).toEqual(['1 событие', '2 события', '5 событий', '21 событие']);
});
