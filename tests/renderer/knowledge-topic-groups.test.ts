import { expect, it } from 'vitest';
import { knowledgeTopicGroups, topicSuggestions } from '../../src/renderer/knowledge-topic-groups';
import { knowledgeMapPageForCard } from '../../src/renderer/project-knowledge-map';
import type { ProjectLabel } from '../../src/shared/project-labels';
import type { Card, ProjectSnapshot } from '../../src/shared/types';

const date = '2026-01-01T00:00:00Z';
const label: ProjectLabel = { id: 'billing', name: 'Billing', color: 'green', revision: 1, cards: 2, stored: 0, shared: false };
function card(id: string, fields: Partial<Card> = {}): Card {
  return { id, title: 'Review ' + id, projectId: 'shop', columnId: 'todo', description: '', priority: 'none', labels: [],
    position: 0, wireframeRequired: false, createdAt: date, updatedAt: date, archivedAt: null, assigneeMemberId: null, ...fields };
}
function project(cards: Card[], projectLabels = [label]): ProjectSnapshot {
  return { project: { id: 'shop', name: 'Shop', path: 'sample', createdAt: date }, projectLabels, cards,
    agents: [], columns: [], notes: [], sessions: [], workflows: [],
    queue: { projectId: 'shop', state: 'off', templateWorkflowId: null, activeWorkflowId: null, pauseReason: null, completedCount: 0, updatedAt: null },
    runPause: { projectId: 'shop', state: 'active', requestedAt: null, running: [] } };
}

it('groups distinct cards across pages and separates areas from equally named labels', () => {
  const snapshot = project([
    card('a', { planningArea: ' Billing ', labels: ['Billing', ' BILLING '] }),
    card('b', { planningArea: 'Accounts' }), card('c', { planningArea: 'Accounts' }), card('d', { planningArea: 'Single' }),
    card('e', { planningArea: 'billing', labels: ['billing'] }),
  ]);
  const before = structuredClone(snapshot);
  expect(knowledgeMapPageForCard(snapshot, 'e')).toBe(1);
  expect(knowledgeTopicGroups(snapshot)).toEqual([
    { id: 'area:accounts', kind: 'area', title: 'Accounts', cardIds: new Set(['b', 'c']) },
    { id: 'area:billing', kind: 'area', title: 'Billing', cardIds: new Set(['a', 'e']) },
    { id: 'label:billing', kind: 'label', title: 'Billing', cardIds: new Set(['a', 'e']) },
  ]);
  expect(snapshot).toEqual(before);
});

it('does not count duplicates, foreign, archived or redacted cards toward the second member', () => {
  const fields = { planningArea: 'Billing', labels: ['Billing', 'Billing'] };
  const snapshot = project([card('a', fields), card('a', fields),
    card('old', { ...fields, archivedAt: date }), card('foreign', { ...fields, projectId: 'other' }),
    card('hidden', { ...fields, title: '[Sensitive title hidden]' }), card('empty', { ...fields, title: ' ' })]);
  expect(knowledgeTopicGroups(snapshot)).toEqual([]);
  expect(topicSuggestions(snapshot, 'a')).toEqual([]);
});

it('keeps label IDs across renames and exposes only catalog labels shared with a team', () => {
  const cards = ['a', 'b'].map(id => card(id, { labels: ['Billing', 'Public', 'Unknown'] }));
  const shared = { ...label, id: 'shared', name: 'Public', shared: true };
  const snapshot = project(cards, [shared, label]);
  expect(knowledgeTopicGroups(snapshot).map(group => group.id)).toEqual(['label:billing', 'label:shared']);
  const team = { ...snapshot, team: { workspaceId: 'team', revisions: {} } };
  expect(knowledgeTopicGroups(team).map(group => group.id)).toEqual(['label:shared']);
  expect(knowledgeTopicGroups({ ...team, projectLabels: [] })).toEqual([]);
  expect(knowledgeTopicGroups({ ...team, projectLabels: [{ ...shared, name: 'Billing' }] })).toEqual([
    { id: 'label:shared', kind: 'label', title: 'Billing', cardIds: new Set(['a', 'b']) },
  ]);
});

it('ignores invalid and redacted metadata even on matching cards', () => {
  for (const planningArea of [' ', 'x'.repeat(81), 'bad\u0000area', '[Sensitive planning text hidden]', '[Inhalt ausgeblendet]']) {
    const cards = ['a', 'b'].map(id => card(id, { planningArea, labels: [planningArea] }));
    expect(knowledgeTopicGroups(project(cards, [{ ...label, name: planningArea }]))).toEqual([]);
  }
});

it('keeps inspector order, source area spelling and the first matching label on the suggested card', () => {
  const other = { ...label, id: 'totals', name: 'Totals' };
  const first = card('first', { planningArea: 'PAYMENTS' });
  const source = card('source', { planningArea: 'Payments', labels: ['Billing', 'Totals'] });
  const both = card('both', { planningArea: 'payments', labels: ['Totals', 'Billing'] });
  const last = card('last', { labels: ['Billing'] });
  expect(topicSuggestions(project([first, source, both, last], [label, other]), source.id)).toEqual([
    { card: both, area: 'Payments', label: 'Totals' },
    { card: first, area: 'Payments' },
    { card: last, label: 'Billing' },
  ]);
});
