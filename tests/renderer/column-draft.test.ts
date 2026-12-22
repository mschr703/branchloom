// @vitest-environment jsdom
import { beforeEach, expect, it } from 'vitest';
import { columnChanges, columnProblems, copySetup, insertSetup, moveColumn, rebaseColumns, storedSetup, type DraftColumn } from '../../src/renderer/column-draft';

const column = (key: string, extra: Partial<DraftColumn> = {}): DraftColumn =>
  ({ key, id: key.startsWith('new') ? null : key, name: key.toUpperCase(), purpose: '', symbol: 'default', tint: 'default', ...extra });
const base = ['a', 'b', 'c', 'd'].map(key => column(key));
const keys = (columns: DraftColumn[]) => columns.map(item => item.key).join('');

it('names only what differs and only the column that really moved', () => {
  expect(columnChanges(base, base.map(item => ({ ...item })))).toEqual([]);
  expect(columnChanges(base, moveColumn(base, 'a', 3))).toEqual([{ key: 'a', kind: 'moved', from: 1, to: 4 }]);
  expect(columnChanges(base, moveColumn(base, 'b', 0), new Set(['b']))).toEqual([{ key: 'b', kind: 'moved', from: 2, to: 1 }]);
  expect(columnChanges(base, moveColumn(base, 'a', 1), new Set(['a']))).toEqual([{ key: 'a', kind: 'moved', from: 1, to: 2 }]);
  const draft = moveColumn(base, 'd', 0).map(item => item.key === 'b' ? { ...item, name: 'Build', tint: 'blue' as const } : item);
  expect(columnChanges(base, [...draft, column('new-1', { name: 'Waiting' })])).toEqual([
    { key: 'd', kind: 'moved', from: 4, to: 1 },
    { key: 'b', kind: 'changed', field: 'name', from: 'B', to: 'Build' },
    { key: 'b', kind: 'changed', field: 'tint', from: 'default', to: 'blue' },
    { key: 'new-1', kind: 'added', to: 5 },
  ]);
});

it('keeps own changes and takes over what somebody else saved in the meantime', () => {
  const draft = moveColumn(base, 'a', 1).map(item => item.key === 'b' ? { ...item, purpose: 'Mine' } : item).concat(column('new-1'));
  const next = [column('x'), base[0]!, column('b', { tint: 'sand' }), base[3]!];
  const merged = rebaseColumns(base, draft, next);
  expect(keys(merged)).toBe('xbadnew-1');
  expect(merged[1]).toMatchObject({ purpose: 'Mine', tint: 'sand' });
  expect(columnChanges(next, merged)).toEqual([
    { key: 'b', kind: 'changed', field: 'purpose', from: '', to: 'Mine' },
    { key: 'a', kind: 'moved', from: 2, to: 3 },
    { key: 'new-1', kind: 'added', to: 5 },
  ]);
  // Two people sort at the same time: both moves count.
  expect(keys(rebaseColumns(base, moveColumn(base, 'c', 0), moveColumn(base, 'a', 3), new Set(['c'])))).toBe('cbda');
  // Without an own order the new one simply applies.
  expect(keys(rebaseColumns(base, [...base, column('new-1')], moveColumn(base, 'd', 0)))).toBe('dabcnew-1');
});

it('finds names that cannot be saved and respects a running queue', () => {
  const draft = [column('a', { name: ' ' }), column('b', { name: 'c' }), base[2]!, column('d', { name: 'x'.repeat(81) })];
  expect(columnProblems(base, draft, 'off')).toEqual({ a: 'empty', b: 'taken', c: 'taken', d: 'long' });
  // Two protected names look the same from another device. That alone blocks nothing.
  const hidden = [column('a', { name: 'Hidden' }), column('b', { name: 'Hidden' })];
  expect(columnProblems(hidden, [...hidden].reverse(), 'off')).toEqual({});
  const todo = [column('a', { name: 'To Do' }), column('b')];
  expect(columnProblems(todo, [column('a', { name: 'Inbox' }), column('b')], 'paused')).toEqual({ a: 'queue' });
  expect(columnProblems(todo, [column('a', { name: 'Inbox' }), column('b')], 'off')).toEqual({});
  expect(columnProblems(todo, [column('b'), column('a', { name: 'To Do' })], 'running')).toEqual({});
});

beforeEach(() => localStorage.clear());

it('copies a setup to another board as a draft without cards, agents or IDs', () => {
  expect(storedSetup()).toBeNull();
  copySetup('Vending', [column('a', { name: 'Ideas', symbol: 'idea', purpose: 'Raw thoughts' }), column('b', { name: 'Doing', tint: 'blue' })]);
  const setup = storedSetup()!;
  expect(setup.source).toBe('Vending');
  expect(JSON.stringify(setup)).not.toContain('"a"');
  let count = 0;
  const target = [column('p', { name: 'Archive' }), column('q', { name: 'doing' })];
  const draft = insertSetup(target, setup, () => 'new-' + ++count);
  expect(draft).toEqual([
    column('new-1', { name: 'Ideas', symbol: 'idea', purpose: 'Raw thoughts' }),
    column('q', { name: 'doing', tint: 'blue' }),
    column('p', { name: 'Archive' }),
  ]);
});

it('ignores a damaged stored setup', () => {
  localStorage.setItem('branchloom:column-setup:v1', '{"source":"x","columns":[{"name":"A","symbol":"rocket"}]}');
  expect(storedSetup()).toBeNull();
  localStorage.setItem('branchloom:column-setup:v1', 'nope');
  expect(storedSetup()).toBeNull();
});
