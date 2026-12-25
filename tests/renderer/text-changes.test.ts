import { expect, it } from 'vitest';
import { textChanges } from '../../src/renderer/text-changes';

const lines = (before: string | null, after: string | null) => textChanges(before, after).map(line => line.kind === 'gap' ? `~${line.count}` : { same: ' ', added: '+', removed: '-' }[line.kind] + line.text);

it('shows every changed line with a little of what stands around it', () => {
  const text = Array.from({ length: 12 }, (_, index) => 'line ' + index);
  expect(lines(text.join('\n') + '\n', text.map(line => line === 'line 6' ? 'better 6' : line).join('\n') + '\n'))
    .toEqual(['~4', ' line 4', ' line 5', '-line 6', '+better 6', ' line 7', ' line 8', '~3']);
});

it('keeps lines that only moved further down', () => {
  expect(lines('a\nb\nc', 'a\nnew\nb\nc\nlast')).toEqual([' a', '+new', ' b', ' c', '+last']);
  expect(lines('a\nb', 'a\nb')).toEqual(['~2']);
});

it('shows a new or dropped file as a whole and never leaves out a changed line of a long text', () => {
  expect(lines(null, 'a\nb')).toEqual(['+a', '+b']);
  expect(lines('a\nb', null)).toEqual(['-a', '-b']);
  const old = Array.from({ length: 1500 }, (_, index) => 'old ' + index), next = Array.from({ length: 1500 }, (_, index) => 'new ' + index);
  const shown = lines(old.join('\n'), next.join('\n'));
  expect(shown.filter(line => line.startsWith('-'))).toHaveLength(1500);
  expect(shown.filter(line => line.startsWith('+'))).toHaveLength(1500);
});
