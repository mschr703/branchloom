import { expect, it } from 'vitest';
import type { Card } from '../../src/shared/types';
import { boardContext } from '../../src/main/project-board-context';
import { boardPrompt } from '../../src/main/manager-prompt';
import type { CardState } from '../../src/main/project-card-states';

const make = (id: string, title = 'Inventory ' + id) => ({ id, title, columnId: 'todo', priority: 'none', archivedAt: null, description: '' }) as Card;
const filler = Array.from({ length: 330 }, (_, i) => make(String(i)));
const columns = [{ id: 'todo', name: 'To Do' }];
const from = (board: ReturnType<typeof boardContext>, id: string) => board.rows.find(row => board.hits.get(row.id)?.cardId === id);
const needs = (cardId: string): CardState => ({ waits: [{ cardId, state: 'open' }] });

it.each(['Was blockiert uns?', 'What blocks us?', 'Qu’est-ce qui nous bloque ?', 'Что нам мешает?', '遇到了什么阻碍？'])(
  'keeps live evidence and its prerequisite within the same budget for %s', question => {
    const cards = [...filler, make('rail'), make('station'), make('runner'), make('decision'), make('failed'), make('result')];
    const states = new Map<string, CardState>([['rail', needs('station')], ['runner', { run: 'running' }],
      ['decision', { needs: ['approval of its start'] }], ['failed', { run: 'failed' }], ['result', { result: 'waiting' }]]);
    const board = boardContext(cards, columns, question, { states });
    expect(board.rows).toHaveLength(300);
    expect(board.total).toBe(cards.length);
    expect(from(board, 'station')).toBeDefined();
    expect(from(board, 'rail')?.waitsFor).toEqual([from(board, 'station')!.id]);
    expect(from(board, 'runner')?.run).toBe('running');
    expect(from(board, 'decision')?.needs).toEqual(['approval of its start']);
    expect(from(board, 'failed')?.run).toBe('failed');
    expect(from(board, 'result')?.result).toContain('adopt');
    expect(boardPrompt(board).join(' ')).toContain('"notSupplied":36');
  });

it('keeps both directions of a selected dependency in a busy project without following foreign IDs', () => {
  const states = new Map<string, CardState>(filler.map(card => [card.id, { run: 'failed' }]));
  states.set('stop', needs('map'));
  states.set('platform', needs('stop'));
  states.set('map', needs('outside'));
  states.set('outside', needs('private-peer-from-another-board'));
  const listed = [...filler, make('stop', 'Bahnhof'), make('map'), make('platform')];
  for (const [question, keep] of [['Was fehlt für Bahnhof?', []], ['Why?', ['stop']]] as const) {
    const board = boardContext(listed, columns, question, { states, keep });
    const target = from(board, 'stop')!;
    expect(from(board, 'platform')?.waitsFor).toEqual([target.id]);
    expect(target.waitsFor).toEqual([from(board, 'map')!.id]);
    expect(from(board, 'map')!.waitsFor).toEqual(['other']);
    expect(boardPrompt(board).join(' ')).not.toContain('private-peer-from-another-board');
  }
});

it('does not turn a partial board into a statement about every card', () => {
  const board = boardContext([make('a')], columns, 'What is blocked?', { missing: 'unknown', states: new Map() });
  const prompt = boardPrompt(board).join(' ');
  expect(prompt).not.toContain('Nobody recorded that a card waits for another one.');
  expect(prompt).toContain('listed cards');
});
