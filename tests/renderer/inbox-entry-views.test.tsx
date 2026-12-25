// @vitest-environment jsdom
import { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { GlobalInboxItem } from '../../src/shared/global-inbox';
import type { ReviewInboxItem } from '../../src/shared/review-inbox';
import type { ProjectSnapshot } from '../../src/shared/types';
import { CrossProjectInbox } from '../../src/renderer/components/CrossProjectInbox';
import { DecisionInbox, ReviewInboxList } from '../../src/renderer/components/DecisionInbox';
import { NotificationCenter } from '../../src/renderer/components/NotificationCenter';
import { decisionItems } from '../../src/renderer/decision-inbox';
import type { LanguagePreference } from '../../src/renderer/language';
import { DEFAULT_NOTIFICATION_PREFERENCES, showInboxNotification } from '../../src/renderer/notification-preferences';
import { shownFailure } from '../../src/renderer/phrase-book';
import { clearShown, press, show } from './shown-language';

afterEach(async () => { await clearShown(); localStorage.clear(); });

const others = ['en', 'fr', 'zh-CN', 'ru'] as const satisfies readonly LanguagePreference[];
const now = '2026-12-23T08:00:00.000Z';
const nothing = () => {};
const pause = 'Gerät meldete offline. Lauf und mögliche Änderungen prüfen; nach Rückkehr nur bewusst fortsetzen.';
const german = /[äöüßÄÖÜ„]|\b(?:von|auf|Karte|Gastfeedback|Planzeile|Warteschlange|Datenschutz)\b/;
const entry = (kind: GlobalInboxItem['kind'], title: string, detail: string): GlobalInboxItem =>
  ({ id: `${kind}:1`, kind, category: 'review', projectId: 'project', projectName: 'Garden', sourceId: 'card', title, detail, recordedAt: now });
const entries = [entry('queue', 'Automatik pausiert', pause), entry('guest', 'Tomatoes', 'Gastfeedback von Alex: Looks good.'),
  entry('plan', 'Tomatoes', 'Planzeile 3: Count first · Which rows?'), entry('disclosure', 'Tomatoes', 'Datenschutz · Git-Stand 1a2b3c4d · Ein Teil der Commits ließ sich nicht vollständig prüfen.'),
  entry('creation', 'Gate', 'Passt dieses 3D-Modell?'), entry('teamResult', 'Gate', 'Alex ist fertig. Sieh dir das Ergebnis an und übernimm es.')];
const reviews: ReviewInboxItem[] = [
  { id: 'guest', kind: 'guest', projectId: 'project', sourceId: 'card', sourceTitle: 'Tomatoes', location: 'Gastfeedback von Alex', body: 'Looks good.', createdAt: now },
  { id: 'design', kind: 'design', projectId: 'project', sourceId: 'card', sourceTitle: 'Tomatoes', location: 'Aufnahme · 390 × 844',
    body: 'Design prüfen? Du entscheidest, ob du das Bild an ein Modell sendest.', createdAt: now }];

describe.each(others)('the inbox in %s', language => {
  it('shows the entries of all projects', async () => {
    const host = await show(language, { globalInboxItems: vi.fn(async () => ({ items: entries, hasMore: false, limitReached: false })) }, <CrossProjectInbox onOpen={nothing} />);
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 20)); });
    const text = host.querySelector('.decision-list')!.textContent!;
    for (const words of ['Alex', 'Looks good.', 'Count first · Which rows?', '1a2b3c4d', shownFailure(language, pause)]) expect(text).toContain(words);
    expect(text).not.toMatch(german);
  });

  it('shows the reviews of a project', async () => {
    const host = await show(language, {}, <ReviewInboxList items={reviews} hasMore={false} busy={null} loadingMore={false} onOpenPlan={nothing} onOpenDiffComment={nothing}
      onOpenQaReport={nothing} onOpenCard={nothing} onAcknowledge={nothing} onLoadMore={nothing} />);
    expect(host.textContent).toContain('Alex');
    expect(host.textContent).toContain('390 × 844');
    expect(host.textContent).not.toMatch(german);
    expect([...host.querySelectorAll('[aria-label]')].map(element => element.getAttribute('aria-label')).join()).not.toMatch(german);
  });

  it('shows the same words behind the bell', async () => {
    const host = await show(language, { globalInboxItems: async () => ({ items: entries, hasMore: false, limitReached: false }),
      releaseUpdateState: async () => ({ phase: 'current' }), onReleaseUpdateState: () => nothing }, <NotificationCenter language={language} onOpenItem={nothing} onOpenInbox={nothing} />);
    await press(host, '.notification-trigger');
    const items = [...host.querySelectorAll('.notification-item')].map(element => element.textContent).join('\n');
    expect(items).toContain(shownFailure(language, pause));
    expect(items).toContain('Count first · Which rows?');
    expect(items).not.toMatch(german);
  });

  it('has no words of its own for a bell without anything in it', async () => {
    const host = await show(language, { globalInboxItems: async () => ({ items: [], hasMore: false, limitReached: false }),
      releaseUpdateState: async () => ({ phase: 'current' }), onReleaseUpdateState: () => nothing }, <NotificationCenter language={language} onOpenItem={nothing} onOpenInbox={nothing} />);
    await press(host, '.notification-trigger');
    expect(host.querySelector('.notification-empty')!.textContent).toBeTruthy();
    expect(host.querySelector('.notification-empty')!.textContent).not.toMatch(german);
  });

  it('says why the queue of a project stopped', () => {
    const snapshot = { project: { id: 'project' }, columns: [], cards: [], agents: [], workflows: [], sessions: [],
      queue: { projectId: 'project', state: 'paused', activeWorkflowId: null, pauseReason: pause, updatedAt: now } } as unknown as ProjectSnapshot;
    const reason = decisionItems(snapshot, language)[0]!.reason;
    expect(reason).toBe(shownFailure(language, pause));
    expect(reason).not.toMatch(german);
  });
});

it('opens what somebody brought in where it can be decided', async () => {
  const onOpen = vi.fn(), gate = entry('creation', 'Gate', 'Passt dieses 3D-Modell?');
  const host = await show('de', { globalInboxItems: async () => ({ items: [gate], hasMore: false, limitReached: false }) }, <CrossProjectInbox onOpen={onOpen} />);
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 20)); });
  const row = host.querySelector('[data-global-inbox-id="creation:1"]')!;
  expect(row.textContent).toContain('Garden · Zu prüfen');
  expect(row.textContent).toContain('Passt dieses 3D-Modell?');
  expect(row.querySelector('button')!.textContent!.trim()).toBe('Ansehen');
  await act(async () => row.querySelector<HTMLButtonElement>('button')!.click());
  expect(onOpen).toHaveBeenCalledExactlyOnceWith(gate);
});

it.each(['creation', 'teamResult', 'agentRequest'] as const)('belongs to the reviews in the settings of the bell: %s', kind => {
  const gate = entry(kind, 'Gate', 'Passt dieses 3D-Modell?'), preferences = DEFAULT_NOTIFICATION_PREFERENCES;
  expect([showInboxNotification(gate, { ...preferences, reviews: true }), showInboxNotification(gate, { ...preferences, reviews: false })]).toEqual([true, false]);
});

it('turns to the open project when the entry belongs there', async () => {
  const onOpen = vi.fn(), snapshot = { project: { id: 'project' }, columns: [], cards: [], agents: [], workflows: [], sessions: [], notes: [],
    queue: { projectId: 'project', state: 'off', activeWorkflowId: null, pauseReason: null, updatedAt: null } } as unknown as ProjectSnapshot;
  const host = await show('de', { globalInboxItems: async () => ({ items: [entry('creation', 'Gate', 'Passt dieses 3D-Modell?'), entry('queue', 'Page', 'Automatik pausiert'), entry('agentRequest', 'Nino', 'Möchte eigene Agenten starten. Du entscheidest, ob das geht.')], hasMore: false, limitReached: false }),
    agentQuestions: async () => [], requirementConflictBoard: () => new Promise(() => {}), reviewInboxItems: async () => ({ items: [], hasMore: false, limitReached: false }),
    teamConnections: async () => [], teamProjectLink: async () => null },
    <DecisionInbox snapshot={snapshot} onOpenWorkflow={nothing} onOpenQueue={nothing} onOpenGlobalItem={onOpen} />);
  const scope = () => host.querySelector('[aria-label="Projektumfang"] [aria-pressed="true"]')!.textContent;
  const open = async (id: string) => { await press(host, '[aria-label="Projektumfang"] button:last-child'); await act(async () => { await new Promise(resolve => setTimeout(resolve, 20)); });
    await press(host, `[data-global-inbox-id^="${id}:"] button`); };
  await open('queue');
  expect([scope(), onOpen.mock.calls.length]).toEqual(['Alle Projekte', 1]);
  await open('creation');
  expect([scope(), onOpen.mock.calls.length]).toEqual(['Dieses Projekt', 2]);
  await open('agentRequest');
  expect([scope(), onOpen.mock.calls.length]).toEqual(['Dieses Projekt', 3]);
});
