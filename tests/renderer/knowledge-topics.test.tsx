// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { KnowledgeTopics } from '../../src/renderer/components/KnowledgeTopics';
import type { LanguagePreference } from '../../src/renderer/language';
import { knowledgeMapPageForCard } from '../../src/renderer/project-knowledge-map';
import { UiLanguageContext } from '../../src/renderer/ui-language';
import type { ProjectLabel } from '../../src/shared/project-labels';
import type { Card, ProjectSnapshot } from '../../src/shared/types';

const stamp = '2026-01-01T00:00:00Z';
const label: ProjectLabel = { id: 'label-id', name: 'Checkout', color: 'green', revision: 1, cards: 2, stored: 0, shared: false };
function card(id: string, fields: Partial<Card> = {}): Card {
  return { id, title: 'Review ' + id, projectId: 'shop', columnId: 'todo', description: '', priority: 'none', labels: [],
    position: 0, wireframeRequired: false, createdAt: stamp, updatedAt: stamp, archivedAt: null, assigneeMemberId: null, ...fields };
}
function project(cards: Card[]): ProjectSnapshot {
  return { project: { id: 'shop', name: 'Shop', path: 'sample', createdAt: stamp }, projectLabels: [label],
    cards, agents: [], columns: [], notes: [], sessions: [], workflows: [],
    queue: { projectId: 'shop', state: 'off', templateWorkflowId: null, activeWorkflowId: null, pauseReason: null, completedCount: 0, updatedAt: null },
    runPause: { projectId: 'shop', state: 'active', requestedAt: null, running: [] } };
}

let host: HTMLDivElement, root: ReturnType<typeof createRoot>;
const inspect = vi.fn();
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  inspect.mockClear();
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});
const render = (snapshot: ProjectSnapshot, cardId = 'a', language: LanguagePreference = 'de') => act(async () => {
  root.render(<UiLanguageContext.Provider value={language}>
    <KnowledgeTopics snapshot={snapshot} cardId={cardId} onInspect={inspect} />
  </UiLanguageContext.Provider>);
});

describe('topic suggestions in the knowledge inspector', () => {
  it('explains up to three suggestions, preferring both fields even on a later page', async () => {
    const snapshot = project([
      card('a', { labels: [' checkout '], planningArea: 'Payments' }),
      card('b', { labels: ['Checkout'] }), card('c', { planningArea: 'Payments' }), card('d', { labels: ['Checkout'] }),
      card('target-id', { title: 'Validate totals', labels: ['CHECKOUT'], planningArea: ' payments ' }),
    ]);
    const before = structuredClone(snapshot);
    expect(knowledgeMapPageForCard(snapshot, 'target-id')).toBe(1);
    await render(snapshot);
    const buttons = [...host.querySelectorAll('button')];
    expect(buttons).toHaveLength(3);
    const [target, byLabel, byArea] = buttons;
    expect(target!.textContent).toContain('Validate totals');
    expect(target!.textContent).toContain('Gleiches Label „Checkout“');
    expect(target!.textContent).toContain('Gleicher Planungsbereich „Payments“');
    expect(byLabel!.textContent).toContain('Review b');
    expect(byArea!.textContent).toContain('Review c');
    expect(host.textContent).not.toMatch(/label-id|target-id|Review a|Review d/);
    expect(host.textContent).toContain('ohne Karten zu verknüpfen');
    expect(host.querySelector('section')!.getAttribute('aria-labelledby')).toBe(host.querySelector('h4')!.id);
    expect(inspect).not.toHaveBeenCalled();
    target!.focus();
    expect(document.activeElement).toBe(target);
    await act(async () => target!.click());
    expect(inspect.mock.calls).toEqual([['target-id']]);
    expect(snapshot).toEqual(before);
  });

  it('checks the current catalog and limits team suggestions to shared labels', async () => {
    const snapshot = project([card('a', { labels: ['Checkout'] }), card('b', { labels: ['Checkout'] })]);
    await render({ ...snapshot, projectLabels: undefined });
    expect(host.childElementCount).toBe(0);
    await render({ ...snapshot, projectLabels: [{ ...label, id: ' ' }] });
    expect(host.childElementCount).toBe(0);
    const team = { ...snapshot, team: { workspaceId: 'team', revisions: {} } };
    await render(team);
    expect(host.childElementCount).toBe(0);
    await render({ ...team, projectLabels: [{ ...label, shared: true }] });
    expect(host.textContent).toContain('Review b');
    await render({ ...team, projectLabels: [] });
    expect(host.childElementCount).toBe(0);
  });

  it('ignores titles, descriptions, unresolved label values, blank areas and redaction markers', async () => {
    for (const planningArea of [undefined, '   ', '[Sensitive planning text hidden]']) {
      const fields = { title: 'Check totals', description: 'Same description', labels: ['label-id', 'Unknown'], planningArea };
      await render(project([card('a', fields), card('b', fields)]));
      expect(host.childElementCount).toBe(0);
    }
  });

  it('drops archived, removed and foreign cards on either side as the selection changes', async () => {
    const fields = { planningArea: 'Payments' };
    const source = card('a', fields), match = card('b', fields);
    const snapshot = project([source, match, card('foreign', { ...fields, projectId: 'other' }), card('old', { ...fields, archivedAt: stamp })]);
    await render(snapshot);
    expect(host.querySelectorAll('button')).toHaveLength(1);
    expect(host.textContent).toContain('Review b');
    for (const id of ['old', 'foreign', 'missing']) {
      await render(snapshot, id);
      expect(host.childElementCount).toBe(0);
    }
    await render(snapshot, 'b');
    expect(host.textContent).toContain('Review a');
    await render(project([match]), 'b');
    expect(host.childElementCount).toBe(0);
    await render({ ...snapshot, project: { ...snapshot.project, id: 'other' } });
    expect(host.childElementCount).toBe(0);
    expect(inspect).not.toHaveBeenCalled();
  });

  it.each([
    ['de', 'Themenhinweise', 'Gleiches Label', 'Gleicher Planungsbereich'],
    ['en', 'Topic suggestions', 'Same label', 'Same planning area'],
    ['fr', 'Suggestions par thème', 'Même étiquette', 'Même domaine de planification'],
    ['zh-CN', '主题建议', '相同标签', '相同规划领域'],
    ['ru', 'Подсказки по теме', 'Та же метка', 'Та же область планирования'],
  ] as const)('translates the heading and both reasons in %s, preserving user content', async (language, heading, byLabel, byArea) => {
    const fields = { labels: ['Checkout'], planningArea: 'Store {0} & UI' };
    await render(project([card('a', fields), card('b', fields)]), 'a', language);
    expect(host.querySelector('h4')!.textContent).toBe(heading);
    for (const text of [byLabel, byArea, fields.planningArea, label.name]) expect(host.querySelector('button')!.textContent).toContain(text);
  });
});
