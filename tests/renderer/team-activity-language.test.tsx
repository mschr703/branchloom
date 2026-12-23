// @vitest-environment jsdom
import { act } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import type { TeamMemberRunEvent } from '../../src/main/team-workspace';
import type { TeamCoordinationGroup, TeamCoordinationMessage } from '../../src/shared/team-coordination';
import { activityText } from '../../src/renderer/components/team-activity-language';
import { TeamActiveMemberRuns } from '../../src/renderer/components/TeamActiveMemberRuns';
import { TeamManagerActivity } from '../../src/renderer/components/TeamManagerActivity';
import { teamRunMessages } from '../../src/renderer/components/team-run-message-language';
import { languageLocale } from '../../src/renderer/language';
import { activityTimeline } from '../../src/renderer/team-activity-timeline';
import { teamFailure } from '../../src/renderer/team-failure';
import { clearShown, leftInGerman, press, show } from './shown-language';

const languages = ['en', 'fr', 'zh-CN', 'ru'] as const;
type Language = typeof languages[number];
const members = ['Jörg', 'Größen zuordnen', 'Übersicht der Beete', 'Müssen die Beete sortiert sein?', 'Ja, nach Größe.', 'Blütezeit im März'];
const now = Date.parse('2026-03-10T09:07:00.000Z');
const ago = (minutes: number) => new Date(now - minutes * 60_000).toISOString();
const cards = ['one', 'two', 'three', 'four', 'five', 'six'].map(id => ({ id, coordination: { id: 'group-' + id, openQuestions: id === 'five' || id === 'six' ? 0 : 1 },
  // Only this run is known to belong to a member; the other questions come from an unnamed agent.
  ...(id === 'one' ? { memberRun: { runId: 'talk-one', actorId: 'member', actorName: 'Jörg', state: 'running' as const } } : {}) }));
const event = (sequence: number, kind: TeamMemberRunEvent['kind'], minutes: number, more: Partial<TeamMemberRunEvent> = {}): TeamMemberRunEvent => ({
  sequence, projectId: 'project', cardId: 'one', cardTitle: 'Größen zuordnen', runId: 'run-0000' + sequence, actorId: 'member', actorName: 'Jörg', kind, occurredAt: ago(minutes), ...more });
const events = [event(1, 'reserved', 60), event(2, 'dispatching', 58), event(3, 'running', 56), event(4, 'cancelled', 50), event(5, 'expired', 48), event(6, 'stop_requested', 46),
  event(7, 'owner_resolved', 44), event(8, 'failed', 42),
  event(9, 'succeeded', 40, { reviewMove: { movedAt: ago(39), committedRevision: 4, afterGroupCheck: true } as TeamMemberRunEvent['reviewMove'] }),
  event(10, 'succeeded', 38, { reviewMove: { movedAt: ago(37), committedRevision: 5, afterGroupCheck: false } as TeamMemberRunEvent['reviewMove'] })];
const message = (card: string, kind: 'question' | 'answer', more: Partial<TeamCoordinationMessage> = {}): TeamCoordinationMessage => ({ id: kind + card, runId: 'talk-' + card, cardId: card,
  kind, replyTo: kind === 'answer' ? 'question' + card : null, text: members[kind === 'answer' ? 4 : 3]!, createdAt: ago(20), ...more });
const group = (card: string, messages: TeamCoordinationMessage[], more: Partial<TeamCoordinationGroup> = {}): TeamCoordinationGroup => ({ id: 'group-' + card, agreement: 'Übersicht der Beete', revision: 1,
  updatedAt: ago(90), stale: false, cards: [{ id: card, title: 'Übersicht der Beete', changed: false, active: true }], messages, ...more });
const groups = [group('one', [message('one', 'question')]), group('two', [message('two', 'question'), message('two', 'answer', { fetchedAt: ago(10) })]),
  group('three', [message('three', 'question'), message('three', 'answer', { fetchedAt: null })]),
  group('four', [message('four', 'question', { askingRunEnded: true }), message('four', 'answer', { fetchedAt: null })]), group('five', [message('five', 'question')], { stale: true })];
const run = (index: number, state: string, minutes: number, stopRequestedAt: string | null = null) => ({ runId: 'open-000' + index, cardId: index % 2 ? 'one' : 'hidden', cardTitle: 'Größen zuordnen',
  actorId: 'member', actorName: 'Jörg', state, updatedAt: ago(minutes), stopRequestedAt });
const active = { observedAt: ago(0), truncated: true, checkpointsTruncated: true,
  runs: [run(1, 'running', 0.1), run(2, 'running', 9), run(3, 'dispatching', 0.1), run(4, 'reserved', 1), run(5, 'running', 1, ago(0.5)), run(6, 'running', 9), run(7, 'running', 0.1)],
  checkpoints: [{ sourceId: 12, projectId: 'project', cardId: 'one', cardTitle: 'Größen zuordnen', runId: 'open-0001', actorId: 'member', actorName: 'Jörg', reportedAt: ago(15) }] };
const meeting = (index: number) => ({ id: 'event-' + index, projectId: 'project', kind: index % 2 ? 'meeting' : 'review', title: 'Blütezeit im März', startsAt: ago(-60 * index), endsAt: ago(-60 * index - 30),
  timeZone: 'Europe/Berlin', agenda: '', participantIds: [], cardId: null, revision: 1, cancelledAt: null, createdBy: 'member', createdAt: ago(99), updatedAt: ago(99) });
const settings = { workspaceId: 'workspace', agentId: 'agent', agentName: 'Codex', model: null, effort: null, initiative: 'attentive', repliesSupported: true, revision: 1, updatedAt: ago(99) };
const refused = (text: string) => vi.fn().mockRejectedValue(Error(`Error invoking remote method 'studio:x': Error: ${text}`));

const studio = (more: object = {}) => ({
  teamManagerSettings: vi.fn().mockResolvedValue(settings),
  teamMemberRunEvents: vi.fn(async (input: { beforeSequence?: number }) => ({ events: input.beforeSequence ? [event(-3, 'failed', 2000)] : events, hasMore: true })),
  teamActiveMemberRuns: vi.fn().mockResolvedValue(active),
  teamCoordination: vi.fn(async ({ cardId }: { cardId: string }) => ({ workspaceId: 'workspace', projectId: 'project', cardId, canManage: true, group: groups.find(item => item.id === 'group-' + cardId) ?? null })),
  teamManagerBrief: vi.fn().mockResolvedValue({ projectId: 'project', generated: true, summary: 'Two runs have ended.', language: 'en', observedAt: ago(0), sources: events.slice(0, 9) }),
  teamCalendarEvents: vi.fn().mockResolvedValue({ projectId: 'project', observedAt: ago(0), truncated: true, events: [1, 2, 3, 4, 5, 6, 7].map(meeting) }), ...more });
const view = (more: Partial<Parameters<typeof TeamManagerActivity>[0]> = {}) => <TeamManagerActivity workspaceId="workspace" projectId="project" expectedMemberId="member" isOwner
  visibleCards={cards.map(card => card.id)} coordinationCards={cards} onOpenCard={() => {}} onOpenRun={() => {}} onOpenCalendar={() => {}} onOpenCalendarEvent={() => {}} {...more} />;
const clock = () => { vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval', 'performance'] }); vi.setSystemTime(now); };
const poll = () => act(async () => { await vi.advanceTimersByTimeAsync(5_000); });
const rest = (host: HTMLElement, language: Language) => leftInGerman(host, language, activityText, members);
const calendar = '.team-manager-calendar .text-button', brief = '.team-manager-brief-action', older = '.team-manager-event-history .secondary-button';
const alerts = (host: HTMLElement) => [...host.querySelectorAll('[role=alert]')].map(item => item.textContent).join('\n');

afterEach(async () => { await clearShown(); vi.useRealTimers(); });

it.each(languages)('shows runs, questions, the summary and the calendar of the team in %s', async language => {
  clock();
  const host = await show(language, studio(), view());
  const t = activityText.speak(language);
  expect(rest(host, language)).toEqual([]);
  for (const selector of [calendar, brief, older]) await press(host, selector);
  expect(rest(host, language)).toEqual([]);
  const text = host.textContent!;
  expect([...host.querySelectorAll('.team-activity-person strong')].map(item => item.textContent)).toContain(t('Agent'));
  for (const wanted of [t('Agent von {0}', 'Jörg'), t('Offene Frage'), t('Vom fragenden Lauf abgerufen'), t('Abruf durch den fragenden Lauf offen'), t('Fragender Lauf beendet · Abruf nicht belegt'),
    t('Nach Gruppenprüfung automatisch nach „Review“ verschoben'), t('Automatisch nach „Review“ verschoben'), t('Kartenversion {0}', 4), t('Weitere {0} {0|Meldung|Meldungen}', 2), t('{0} prüfen', 1),
    t('Im Teamkalender {0|steht|stehen} {0} {0|weiterer Termin|weitere Termine} in diesem Zeitraum.', 2), t('Belege ({0})', 9), t('Gerät meldete lokalen Lauf · Quelle {0}', 'G#12'),
    t('Fragen und Antworten aus {0} von {1} Absprachen. Weitere stehen bei den Karten.', 4, 6), t('{0} fehlgeschlagen', 1), 'Two runs have ended.', 'Größen zuordnen', 'Ja, nach Größe.'])
    expect(text).toContain(wanted);
  // Every kind of event is named in the list of sources.
  expect(host.querySelectorAll('.team-manager-brief li')).toHaveLength(9);
  const locale = languageLocale(language);
  expect([...host.querySelectorAll('time')].map(item => item.title).filter(Boolean)).toContain(new Date(events[7]!.occurredAt).toLocaleString(locale));
  expect(host.querySelector('.team-manager-brief time')?.textContent).toBe(new Date(ago(0)).toLocaleString(locale, { dateStyle: 'short', timeStyle: 'short' }));
});

it.each(languages)('shows an incomplete, a changed and a newer state in %s', async language => {
  clock();
  const api = studio();
  api.teamCoordination.mockResolvedValue({ workspaceId: 'other' } as never);
  const host = await show(language, api, view());
  const t = activityText.speak(language);
  expect(host.textContent).toContain(t('Einige Agentenfragen und Antworten sind nicht erreichbar.'));
  await press(host, brief);
  api.teamMemberRunEvents.mockResolvedValue({ events: [...events, event(11, 'failed', -0.01)], hasMore: false });
  await poll();
  expect(host.textContent).toContain(t('Seit dieser Zusammenfassung wurden weitere bestätigte Laufereignisse gemeldet. Für den aktuellen Stand erneut zusammenfassen.'));
  expect(rest(host, language)).toEqual([]);
  api.teamMemberRunEvents.mockResolvedValue({ events: events.map(item => ({ ...item, actorName: 'Jörg 2' })), hasMore: false });
  await poll();
  expect(host.textContent).toContain(t('Quellen der letzten Manager-Zusammenfassung haben sich geändert oder sind im aktuellen Ereignisausschnitt nicht mehr prüfbar. Bitte erneut zusammenfassen.'));
  expect(rest(host, language)).toEqual([]);
});

it.each(languages)('hides questions of an outdated agreement and says so in %s', async language => {
  clock();
  const host = await show(language, studio(), view({ coordinationCards: cards.slice(4, 5) }));
  expect(host.textContent).toContain(activityText.text(language, 'Fragen aus veralteten Absprachen sind ausgeblendet. Prüfe die betroffenen Karten.'));
  expect(rest(host, language)).toEqual([]);
});

it.each(languages)('shows an empty team, its calendar and an outage in %s', async language => {
  clock();
  const none = { teamMemberRunEvents: vi.fn().mockResolvedValue({ events: [], hasMore: false }), teamActiveMemberRuns: vi.fn().mockResolvedValue({ observedAt: ago(0), truncated: false, runs: [] }),
    teamCalendarEvents: vi.fn().mockResolvedValue({ projectId: 'project', observedAt: ago(0), truncated: false, events: [] }),
    teamManagerBrief: vi.fn().mockResolvedValue({ projectId: 'project', generated: false, summary: 'Nothing new.', language: 'en', observedAt: ago(0), sources: [] }) };
  const empty = await show(language, studio(none), view({ coordinationCards: [] }));
  for (const selector of [calendar, brief]) await press(empty, selector);
  expect(empty.textContent).toContain(activityText.text(language, 'Keine aktiven Mitgliederläufe gemeldet.'));
  expect(empty.textContent).toContain(activityText.text(language, 'Keine laufenden oder bevorstehenden Teamtermine in diesem Zeitraum.'));
  expect(rest(empty, language)).toEqual([]);
  await clearShown();
  const outage = await show(language, studio({ teamActiveMemberRuns: refused('offline') }), view());
  expect(outage.textContent).toContain(activityText.text(language, 'Aktuelle Host-Meldungen nicht erreichbar.'));
  expect(rest(outage, language)).toEqual([]);
});

it.each(languages)('explains a quieter manager in %s', async language => {
  clock();
  for (const initiative of ['quiet', 'balanced', 'attentive'] as const) {
    const host = await show(language, studio(), <TeamActiveMemberRuns workspaceId="workspace" projectId="project" expectedMemberId="member" visibleCards={['one']} onOpenCard={() => {}} initiative={initiative} />);
    expect(rest(host, language)).toEqual([]);
    await clearShown();
  }
});

it.each(['de', ...languages] as const)('says in plain words in %s why the team, the summary or the calendar did not answer', async language => {
  clock();
  const down = await show(language, studio({ teamMemberRunEvents: refused('Coordinator is unavailable.') }), view());
  expect(alerts(down)).not.toMatch(/Coordinator|Error/);
  expect(alerts(down)).toContain(activityText.text(language, 'Aktivität nicht erreichbar: {0}', teamFailure('Coordinator is unavailable.', language)));
  await clearShown();
  const host = await show(language, studio({ teamManagerBrief: refused('Selected team manager CLI is unavailable or failed. Check its login and model.'), teamCalendarEvents: refused('Coordinator request failed (HTTP 503).') }), view());
  for (const selector of [calendar, brief]) await press(host, selector);
  expect(host.querySelectorAll('[role=alert]')).toHaveLength(2);
  if (language !== 'en') expect(alerts(host)).not.toMatch(/Selected team manager|Coordinator|Error/);
  if (language !== 'de') expect(rest(host, language)).toEqual([]);
  await clearShown();
  const foreign = await show(language, studio({ teamCalendarEvents: vi.fn().mockResolvedValue({ projectId: 'other', events: [] }) }), view());
  await press(foreign, calendar);
  expect(alerts(foreign)).toContain(activityText.message(language, 'Teamkalender nicht verfügbar.'));
  if (language !== 'de') expect(rest(foreign, language)).toEqual([]);
});

it.each(['de', ...languages] as const)('tells a person who lost access what to do in %s and keeps the technical reason', async language => {
  clock();
  const host = await show(language, studio({ teamMemberRunEvents: refused('Team access was revoked or is unavailable.') }), view());
  const alert = host.querySelector('[role=alert]')!;
  expect(alert.textContent).toContain(activityText.text(language, 'Die Teamaktivität ist für diesen Zugang nicht verfügbar.'));
  expect(alert.querySelector('details')!.textContent).toContain('Team access was revoked or is unavailable.');
  const reason = [...alert.querySelectorAll('p')].map(item => item.textContent).join(' ');
  expect(reason).toMatch({ de: /Einladung/, en: /new invitation/, fr: /invitation/, 'zh-CN': /邀请/, ru: /приглашение/ }[language]);
  if (language !== 'de') expect(rest(host, language)).toEqual([]);
});

it('builds the timeline in the language it is asked for and in German without one', () => {
  const linked = cards.slice(0, 4);
  const german = activityTimeline(events, 'attentive', linked, groups, now);
  for (const language of languages) {
    const t = activityText.speak(language), rows = activityTimeline(events, 'attentive', linked, groups, now, t);
    expect(rows.map(row => row.id)).toEqual(german.map(row => row.id));
    expect(rows.map(row => row.action)).toEqual(german.map(row => activityText.message(language, row.action)));
    rows.forEach((row, index) => {
      expect(row.action).not.toBe(german[index]!.action);
      expect(row.source).not.toBe(language === 'fr' ? undefined : german[index]!.source);
      if (row.receipt) expect(row.receipt).toBe(activityText.message(language, german[index]!.receipt));
    });
  }
  expect(new Set(german.map(row => row.action))).toEqual(new Set(['Lauf reserviert', 'Start übergeben', 'Lauf als aktiv gemeldet', 'Abbruch gemeldet', 'Reservierung abgelaufen', 'Stopp angefordert',
    'Vom Owner geklärt', 'Fehler gemeldet', 'Erfolg gemeldet', 'Offene Frage', 'Antwort']));
});

it('names the state of a run in the words the card uses for it', () => {
  const shared = Object.keys(activityText.book).filter(key => Object.hasOwn(teamRunMessages, key));
  expect(shared).toEqual(expect.arrayContaining(['Lauf reserviert', 'Start übergeben', 'Lauf als aktiv gemeldet', 'Abbruch gemeldet', 'Vom Owner geklärt']));
  for (const key of shared) expect(activityText.book).toHaveProperty([key], teamRunMessages[key as keyof typeof teamRunMessages]);
});
