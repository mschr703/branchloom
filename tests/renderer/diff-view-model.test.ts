import { describe, expect, it } from 'vitest';
import type { CardDiffFile, DiffLine } from '../../src/shared/diff-review';
import { DEFAULT_DIFF_PREFERENCES, diffRows, fileTree, orderFiles, readDiffPreferences, saveDiffPreferences, splitRows, textColumns, treeOrder, type DiffRow } from '../../src/renderer/diff-view-model';

const context = (oldLine: number, newLine = oldLine): DiffLine => ({ kind: 'context', text: `line ${oldLine}`, oldLine, newLine });
const removed = (oldLine: number, text = 'old'): DiffLine => ({ kind: 'removed', text, oldLine, newLine: null });
const added = (newLine: number, text = 'new'): DiffLine => ({ kind: 'added', text, oldLine: null, newLine });
const hunk = (text: string): DiffLine => ({ kind: 'hunk', text, oldLine: null, newLine: null });
const range = (from: number, to: number, shift = 0) => Array.from({ length: to - from + 1 }, (_, index) => context(from + index, from + index + shift));

/** Line 10 changed and line 30 replaced in a file of 40 lines. */
const short = [
  hunk('@@ -7,7 +7,7 @@ function first()'), ...range(7, 9), removed(10), added(10), ...range(11, 13),
  hunk('@@ -27,7 +27,7 @@'), ...range(27, 29), removed(30), added(30), ...range(31, 33),
];
const full = [hunk('@@ -1,40 +1,40 @@'), ...range(1, 9), removed(10), added(10), ...range(11, 29), removed(30), added(30), ...range(31, 40)];
const folds = (rows: DiffRow[]) => rows.flatMap(row => row.kind === 'fold' ? [[row.id, row.count, row.heading]] : []);
const none = new Set<string>();

describe('folded unchanged passages', () => {
  it('counts what is left out between the changes and marks a possible rest', () => {
    expect(folds(diffRows(short, null, true, none))).toEqual([['1', 6, 'function first()'], ['14', 13, ''], ['34', null, '']]);
  });

  it('keeps the same passages under the same name once the whole file is known', () => {
    expect(folds(diffRows(short, full, true, none))).toEqual([['1', 6, ''], ['14', 13, ''], ['34', 7, '']]);
  });

  it('opens one passage and leaves the others folded', () => {
    const rows = diffRows(short, full, true, new Set(['14']));
    expect(folds(rows).map(([id]) => id)).toEqual(['1', '34']);
    expect(rows.some(row => row.kind === 'line' && row.line.newLine === 20)).toBe(true);
    expect(rows.some(row => row.kind === 'line' && row.line.newLine === 2)).toBe(false);
  });

  it('shows everything without folding and still says what is missing while the file is unknown', () => {
    expect(diffRows(short, full, false, none)).toHaveLength(42);
    expect(folds(diffRows(short, null, false, none))).toHaveLength(3);
  });

  it('does not invent a rest for new, deleted or completely shown files', () => {
    expect(folds(diffRows([hunk('@@ -0,0 +1,2 @@'), added(1), added(2)], null, true, none))).toEqual([]);
    expect(folds(diffRows([hunk('@@ -1,2 +0,0 @@'), removed(1), removed(2)], null, true, none))).toEqual([]);
    expect(folds(diffRows([hunk('@@ -1,2 +1,2 @@'), removed(1), added(1), context(2)], null, true, none))).toEqual([]);
  });

  it('counts correctly after a passage that was only removed', () => {
    const lines = [hunk('@@ -4,2 +3,0 @@'), removed(4), removed(5), hunk('@@ -20 +18 @@'), removed(20), added(18)];
    expect(folds(diffRows(lines, null, true, none))).toEqual([['1', 3, ''], ['4', 14, '']]);
  });

  it('attaches the missing line break to its line', () => {
    const rows = diffRows([hunk('@@ -1 +1 @@'), removed(1), { kind: 'meta', text: '\\ No newline at end of file', oldLine: null, newLine: null }, added(1)], null, true, none);
    expect(rows).toEqual([{ kind: 'line', line: removed(1), noEnd: true }, { kind: 'line', line: added(1) }]);
  });
});

describe('two columns', () => {
  it('puts replaced lines side by side and leaves the longer side alone', () => {
    const rows = diffRows([hunk('@@ -1,3 +1,4 @@'), context(1), removed(2, 'a'), added(2, 'b'), added(3, 'c'), context(3, 4)], null, true, none);
    expect(splitRows(rows).map(pair => 'left' in pair ? [pair.left?.line.text ?? null, pair.right?.line.text ?? null] : pair)).toEqual([
      ['line 1', 'line 1'], ['a', 'b'], [null, 'c'], ['line 3', 'line 3'],
    ]);
  });

  it('keeps folded passages across both columns', () => {
    expect(splitRows(diffRows(short, null, true, none)).filter(pair => 'kind' in pair)).toHaveLength(3);
  });
});

it('measures tabs and wide characters for the shared scrollbar', () => {
  expect(['', 'abc', '\tx', 'ab\tx', '价格'].map(textColumns)).toEqual([0, 3, 5, 5, 4]);
});

const file = (path: string, change: Partial<CardDiffFile> = {}): CardDiffFile => ({ path, lines: [], status: 'modified', added: 1, removed: 0, binary: false, hidden: 0, ...change });
const files = [
  file('src/app/main.ts', { added: 2 }), file('src/app/file10.css', { added: 30, removed: 12 }), file('src/app/file2.css', { status: 'deleted', added: 0, removed: 5 }),
  file('README', { status: 'added', added: 9 }), file('docs/guide/start.md', { status: 'conflict' }),
];
const names = (list: CardDiffFile[]) => list.map(item => item.path);

describe('file list', () => {
  it('sorts by name, status, size and file extension', () => {
    expect(names(orderFiles(files, 'name'))).toEqual(['docs/guide/start.md', 'README', 'src/app/file2.css', 'src/app/file10.css', 'src/app/main.ts']);
    expect(names(orderFiles(files, 'status'))).toEqual(['docs/guide/start.md', 'README', 'src/app/file10.css', 'src/app/main.ts', 'src/app/file2.css']);
    expect(names(orderFiles(files, 'size'))).toEqual(['src/app/file10.css', 'README', 'src/app/file2.css', 'src/app/main.ts', 'docs/guide/start.md']);
    expect(names(orderFiles(files, 'extension'))).toEqual(['README', 'src/app/file2.css', 'src/app/file10.css', 'docs/guide/start.md', 'src/app/main.ts']);
  });

  it('does not change the list it was given', () => {
    const before = names(files);
    orderFiles(files, 'size'); fileTree(files, 'size');
    expect(names(files)).toEqual(before);
  });

  it('groups by folder and joins folders without content of their own', () => {
    const tree = fileTree(files, 'name');
    expect(tree.folders.map(folder => [folder.name, folder.path])).toEqual([['docs/guide', 'docs/guide'], ['src/app', 'src/app']]);
    expect(names(tree.files)).toEqual(['README']);
    expect(names(treeOrder(tree))).toEqual(['docs/guide/start.md', 'src/app/file2.css', 'src/app/file10.css', 'src/app/main.ts', 'README']);
  });

  it('puts the folder with the most changes first when sorting by size', () => {
    expect(fileTree(files, 'size').folders.map(folder => folder.name)).toEqual(['src/app', 'docs/guide']);
  });
});

describe('view preferences on this device', () => {
  const storage = (value: string | null = null) => {
    let saved = value;
    return { getItem: () => saved, setItem: (_key: string, next: string) => { saved = next; } };
  };

  it('returns what was saved', () => {
    const local = storage();
    const chosen = { layout: 'unified', ignoreWhitespace: true, fold: false, wrap: true, list: 'tree', sort: 'size' } as const;
    saveDiffPreferences(local, chosen);
    expect(readDiffPreferences(local)).toEqual(chosen);
  });

  it('uses the defaults for missing, broken or unknown values', () => {
    expect(readDiffPreferences(null)).toEqual(DEFAULT_DIFF_PREFERENCES);
    expect(readDiffPreferences(storage('{'))).toEqual(DEFAULT_DIFF_PREFERENCES);
    expect(readDiffPreferences(storage('null'))).toEqual(DEFAULT_DIFF_PREFERENCES);
    expect(readDiffPreferences(storage(JSON.stringify({ layout: 'x', sort: 'constructor', wrap: 'yes', fold: false }))))
      .toEqual({ ...DEFAULT_DIFF_PREFERENCES, fold: false });
    expect(() => saveDiffPreferences({ setItem: () => { throw new Error('blocked'); } }, DEFAULT_DIFF_PREFERENCES)).not.toThrow();
  });
});
