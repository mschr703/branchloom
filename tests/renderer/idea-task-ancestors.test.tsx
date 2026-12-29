// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { TaskAncestor } from '../../src/shared/idea-task-ancestors';
import type { TaskNode } from '../../src/shared/idea-task-plan';
import type { LanguagePreference } from '../../src/renderer/language';
import { UiLanguageContext } from '../../src/renderer/ui-language';
import { IdeaTaskAncestors, taskAncestors } from '../../src/renderer/components/IdeaTaskAncestors';

let root: ReturnType<typeof createRoot>, host: HTMLDivElement;
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); });
const show = (review: ReturnType<typeof taskAncestors>, language: LanguagePreference = 'de') =>
  act(async () => root.render(<UiLanguageContext.Provider value={language}><IdeaTaskAncestors review={review} /></UiLanguageContext.Provider>));

const task: TaskNode = { key: 'city', title: 'Einfahrt', test: 'Ankommen', result: 'Ankunft',
  after: [], later: false, role: 'code', priority: 'high' };
const other = { ...task, key: 'walk', title: 'Fußweg' };
const parent: TaskAncestor = { child: task.key, key: 'stop', title: 'Haltepunkt', transferId: crypto.randomUUID(),
  cardId: 'abc12340-0000-4000-8000-000000000001', revision: 0, currentTitle: 'Haltepunkt' };

it('shows earlier and current names and emits only exact active links at the displayed revisions', async () => {
  const renamed = { ...parent, child: other.key, key: 'bridge', title: 'Brücke',
    cardId: crypto.randomUUID(), revision: 7, currentTitle: 'Alte Brücke' };
  const shared = { ...parent, child: other.key };
  const hidden = { ...parent, child: 'later', currentTitle: 'Unsichtbar', revision: undefined };
  const review = taskAncestors([task, other, { ...task, key: 'later', later: true }], [shared, renamed, parent, hidden]);
  expect(review.valid).toBe(true);
  expect([...review.existing]).toEqual([
    [task.key, [{ cardId: parent.cardId, revision: 0 }]],
    [other.key, [{ cardId: parent.cardId, revision: 0 }, { cardId: renamed.cardId, revision: 7 }]],
  ]);
  await show(review);
  expect(host.querySelector('details')?.open).toBe(true);
  expect(host.querySelectorAll('dt')).toHaveLength(2);
  expect(host.querySelector('[role=region]')?.getAttribute('tabindex')).toBe('0');
  expect(host.querySelector('small')?.textContent).toContain('Früher · Brücke');
  expect(host.textContent).toContain('Alte Brücke');
  expect(host.textContent).not.toContain('Unsichtbar');
  expect(host.textContent).not.toContain(parent.cardId);
  await show(taskAncestors([task], [renamed]));
  expect(host.textContent).toBe('');
});

it('prevents partial submission and hides stale board titles for missing or unavailable cards', async () => {
  const absent = { ...parent, cardId: undefined, currentTitle: 'Private name' };
  const unavailable = { ...parent, child: other.key, revision: undefined, currentTitle: 'Old name' };
  const ready = { ...task, key: 'ready', title: 'Wiesen' };
  const review = taskAncestors([task, other, ready], [absent, unavailable, { ...parent, child: ready.key,
    key: 'path', cardId: crypto.randomUUID() }]);
  expect(review.valid).toBe(false);
  expect(review.existing.size).toBe(0);
  await show(review);
  expect(host.querySelector('[role=alert]')?.textContent).toContain('Übernahme gesperrt');
  expect(host.textContent).toContain('Ursprüngliche Karte nicht bestätigt');
  expect(host.textContent).toContain('Karte derzeit nicht verfügbar');
  expect(host.textContent).not.toMatch(/Private name|Old name/);
  const deferred = taskAncestors([{ ...task, later: true }], [absent]);
  expect(deferred.valid).toBe(true);
  expect(deferred.rows).toHaveLength(0);
});

it('rejects duplicates, contradictory receipts and more than eight prerequisites together', async () => {
  for (const second of [parent, { ...parent, child: other.key, revision: 2 },
    { ...parent, child: other.key, key: 'another' }, { ...parent, child: other.key, cardId: crypto.randomUUID() }]) {
    const review = taskAncestors([task, other], [parent, second]);
    expect(review.valid).toBe(false);
    expect(review.existing.size).toBe(0);
  }
  const eight = Array.from({ length: 8 }, (_, i) => 't' + i);
  const full = taskAncestors([{ ...task, after: eight }], [parent]);
  expect(full.valid).toBe(false);
  await show(full);
  expect(host.textContent).toContain('Höchstens acht');
  for (const revision of [-1, 0.5, Number.MAX_SAFE_INTEGER + 1])
    expect(taskAncestors([task], [{ ...parent, revision }]).valid).toBe(false);
});

it('distinguishes confirmed equal names even when the shortened IDs match in all five languages', async () => {
  const another = { ...parent, key: 'other', cardId: 'abc12340-0000-4000-8000-000000000002' };
  const review = taskAncestors([task], [parent, another]);
  expect(review.valid).toBe(true);
  const labels = new Set<string>();
  for (const language of ['de', 'en', 'fr', 'zh-CN', 'ru'] as const) {
    await show(review, language);
    labels.add(host.querySelector('summary')!.textContent!);
    expect(host.textContent).toContain(parent.cardId);
    expect(host.textContent).toContain(another.cardId);
  }
  expect(labels.size).toBe(5);
});
