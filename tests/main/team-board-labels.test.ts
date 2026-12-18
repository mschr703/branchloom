import { randomUUID } from 'node:crypto';
import { expect, it } from 'vitest';
import { checkedTeamLabels } from '../../src/main/team-board-labels';
import { checkedBoard } from '../../src/main/team-remote-client';

const columnId = randomUUID();
const card = { id: randomUUID(), columnId, title: 'Review', priority: 'high', runningSince: null,
  revision: 1, assigneeMemberId: null };
const board = { projectName: 'Synthetic project', observedAt: '2026-11-29T10:30:01.000Z',
  queueState: 'off', projectPauseState: 'active', truncated: false, recentMemberRuns: [],
  columns: [{ id: columnId, name: 'To Do' }], cards: [card] };

it('keeps bounded authenticated labels without inferring any from other board fields', () => {
  expect(checkedBoard(board).cards[0]).not.toHaveProperty('labels');
  const labels = ['Überprüfung', '测试', 'Обзор', 'x'.repeat(32), ...Array.from({ length: 8 }, (_, i) => String(i))];
  const result = checkedBoard({ ...board, cards: [{ ...card, labels, privateLabels: ['Local only'] }] });
  expect(result.cards[0]?.labels).toEqual(labels);
  expect(result.cards[0]?.labels).not.toBe(labels);
  expect(result.cards[0]).not.toHaveProperty('privateLabels');
  expect(checkedTeamLabels([])).toEqual([]);
});

it('drops the entire unsafe list but preserves other cards and their metadata', () => {
  for (const labels of [null, 'UI', {}, [false], [' '], [' UI'], ['UI', 'ui'], ['x'.repeat(33)],
    Array.from({ length: 13 }, (_, i) => String(i)), ['A,B'], ['A\nB'], ['A\u202eB'], ['A\ud800'],
    ['UI', 'token=synthetic'], ['C:\\Users\\demo\\sample'], ['%2Fhome%2Fdemo'], ['BLM1.synthetic']]) {
    const result = checkedBoard({ ...board, cards: [{ ...card, labels }, { ...card, id: randomUUID(), labels: ['UI'] }] });
    expect(result.cards[0]).not.toHaveProperty('labels');
    expect(result.cards[0]).toMatchObject({ title: 'Review', priority: 'high' });
    expect(result.cards[1]?.labels).toEqual(['UI']);
  }
});
