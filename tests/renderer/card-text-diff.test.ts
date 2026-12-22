import { expect, it } from 'vitest';
import { textDiff, type DiffRow } from '../../src/renderer/card-text-diff';

const plain = (rows: DiffRow[]) => rows.map(row => row.kind === 'gap' ? '~' + row.lines :
  ({ same: ' ', removed: '-', added: '+' })[row.kind] + row.parts.map(part => part.changed ? '[' + part.text + ']' : part.text).join(''));

it('marks only the words that differ inside a changed line', () => {
  expect(plain(textDiff('Show the price\nPrint it', 'Show the full price\nPrint it')))
    .toEqual(['-Show the price', '+Show the [full ]price', ' Print it']);
  expect(plain(textDiff('Open at eight', 'Closed on Sunday'))).toEqual(['-[Open at eight]', '+[Closed on Sunday]']);
});

it('keeps moved surroundings apart from real changes and folds long unchanged passages', () => {
  const lines = Array.from({ length: 12 }, (_, index) => 'Line ' + index);
  const next = [...lines, 'Last'];
  expect(plain(textDiff(lines.join('\n'), next.join('\n')))).toEqual(['~10', ' Line 10', ' Line 11', '+Last']);
  expect(plain(textDiff('A\nB\nC', 'A\nC'))).toEqual([' A', '-B', ' C']);
  expect(plain(textDiff('', 'New\nText'))).toEqual(['+New', '+Text']);
  expect(plain(textDiff('Same', 'Same'))).toEqual([' Same']);
});

it('stays exact for large texts without comparing every pair of lines', () => {
  const before = Array.from({ length: 9000 }, (_, index) => 'a' + index).join('\n');
  const after = Array.from({ length: 9000 }, (_, index) => 'b' + index).join('\n');
  const rows = textDiff(before, after);
  const text = (kind: 'removed' | 'added') => rows.flatMap(row => row.kind === kind ? [row.parts.map(part => part.text).join('')] : []).join('\n');
  expect(text('removed')).toBe(before);
  expect(text('added')).toBe(after);
});
