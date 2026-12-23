// @vitest-environment jsdom
import { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { GlobalInboxItem } from '../../src/shared/global-inbox';
import type { ReviewInboxItem } from '../../src/shared/review-inbox';
import type { ProjectSnapshot } from '../../src/shared/types';
import { CrossProjectInbox } from '../../src/renderer/components/CrossProjectInbox';
import { ReviewInboxList } from '../../src/renderer/components/DecisionInbox';
import { NotificationCenter } from '../../src/renderer/components/NotificationCenter';
import { decisionItems } from '../../src/renderer/decision-inbox';
import type { LanguagePreference } from '../../src/renderer/language';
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
const entries = [entry('queue', 'Warteschlange pausiert', pause), entry('guest', 'Tomatoes', 'Gastfeedback von Alex: Looks good.'),
  entry('plan', 'Tomatoes', 'Planzeile 3: Count first · Which rows?'), entry('disclosure', 'Tomatoes', 'Datenschutz · Git-Stand 1a2b3c4d · Ein Teil der Commits ließ sich nicht vollständig prüfen.')];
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

  it('says why the queue of a project stopped', () => {
    const snapshot = { project: { id: 'project' }, columns: [], cards: [], agents: [], workflows: [], sessions: [],
      queue: { projectId: 'project', state: 'paused', activeWorkflowId: null, pauseReason: pause, updatedAt: now } } as unknown as ProjectSnapshot;
    const reason = decisionItems(snapshot, language)[0]!.reason;
    expect(reason).toBe(shownFailure(language, pause));
    expect(reason).not.toMatch(german);
  });
});
