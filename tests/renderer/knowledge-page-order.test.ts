import { expect, it } from 'vitest';
import { knowledgeMapPageForCard, projectKnowledgeMapPage } from '../../src/renderer/project-knowledge-map';
import type { Card, ProjectSnapshot, Session } from '../../src/shared/types';

const date = '2026-01-02T00:00:00Z';
const project = { id: 'sample', name: 'Sample', path: 'synthetic', createdAt: date };
function card(id: string): Card {
  return { id, projectId: project.id, columnId: 'todo', title: id, description: '', priority: 'none', labels: [],
    position: 0, wireframeRequired: false, createdAt: date, updatedAt: date, archivedAt: null, assigneeMemberId: null };
}
function run(cardId: string, fields: Partial<Session> = {}): Session {
  return { id: 'run-' + cardId, projectId: project.id, cardId, agentId: 'agent', state: 'exited',
    startedAt: date, endedAt: date, exitCode: 0, output: 'Saved work', ...fields };
}

function expectPages(snapshot: Pick<ProjectSnapshot, 'project' | 'cards' | 'sessions'>, pages: string[][]) {
  expect(projectKnowledgeMapPage(snapshot).pages).toBe(pages.length);
  pages.forEach((ids, page) => {
    const { groups } = projectKnowledgeMapPage(snapshot, page);
    expect(groups.map(group => group.card.id)).toEqual(ids);
    for (const id of ids) expect(knowledgeMapPageForCard(snapshot, id)).toBe(page);
  });
}

it('breaks equal timestamps by ID and recomputes page boundaries after removal and an update', () => {
  const cards = ['e', 'i', 'b', 'c', 'd', 'a', 'f', 'h', 'g'].map(card);
  const snapshot = { project, cards, sessions: [] };
  expectPages(snapshot, [['a', 'b', 'c', 'd'], ['e', 'f', 'g', 'h'], ['i']]);
  const removed = { ...snapshot, cards: cards.filter(item => item.id !== 'a') };
  expectPages(removed, [['b', 'c', 'd', 'e'], ['f', 'g', 'h', 'i']]);
  expect(knowledgeMapPageForCard(removed, 'a')).toBeNull();
  const updated = removed.cards.map(item => item.id === 'i' ? { ...item, updatedAt: '2026-01-03T00:00:00Z' } : item);
  expectPages({ ...snapshot, cards: updated }, [['i', 'b', 'c', 'd'], ['e', 'f', 'g', 'h']]);
});

it('orders by the latest saved run, ignoring running, empty, orphaned and foreign runs', () => {
  const latest = '2026-01-04T00:00:00Z';
  const cards = [...['a', 'b', 'c', 'd', 'e', 'f', 'g'].map(card), { ...card('outside'), projectId: 'other' }];
  const sessions = [
    run('b', { state: 'running', endedAt: null }), run('c', { output: '   ' }), run('d', { projectId: 'other' }),
    run('missing'), run('outside', { projectId: 'other' }), run('e'), run('f', { startedAt: latest, endedAt: null }),
    run('g'), run('g', { id: 'older' }), run('g', { id: 'newest', endedAt: latest }),
  ];
  const snapshot = { project, cards, sessions };
  expectPages(snapshot, [['f', 'g', 'e', 'a'], ['b', 'c', 'd']]);
  expect(knowledgeMapPageForCard(snapshot, 'outside')).toBeNull();
  expect(knowledgeMapPageForCard(snapshot, 'missing')).toBeNull();
  const page = projectKnowledgeMapPage(snapshot);
  expect(page.totalSessions).toBe(5);
  expect(page.hiddenSessions).toBe(1);
  expect(page.groups[1]?.sessions.map(session => session.id)).toEqual(['newest', 'older']);
});

it('uses only the selected cards even when the full session list is retained', () => {
  const cards = ['a', 'b', 'c', 'd', 'e', 'f'].map(card);
  const snapshot = { project, cards, sessions: [run('a'), run('f')] };
  expectPages(snapshot, [['a', 'f', 'b', 'c'], ['d', 'e']]);
  const selected = { ...snapshot, cards: cards.filter(item => ['b', 'd', 'f'].includes(item.id)) };
  expectPages(selected, [['f', 'b', 'd']]);
  expect(knowledgeMapPageForCard(selected, 'a')).toBeNull();
  const empty = { ...snapshot, cards: [] };
  expectPages(empty, [[]]);
  expect(knowledgeMapPageForCard(empty, 'f')).toBeNull();
});

it('checks saved output only once per lookup, including the last page and missing IDs', () => {
  const cards = Array.from({ length: 81 }, (_, index) => card(String(index).padStart(3, '0')));
  let reads = 0;
  const session = { ...run('000'), get output() { reads++; return 'Saved work'; } };
  const snapshot = { project, cards, sessions: [session] };
  expect(knowledgeMapPageForCard(snapshot, '080')).toBe(20);
  expect(reads).toBe(1);
  expect(knowledgeMapPageForCard(snapshot, 'missing')).toBeNull();
  expect(reads).toBe(2);
});
