import type { CardDiffFile, DiffLine } from '../shared/diff-review';

/** Unchanged lines around a change that always stay visible. Matches the short preview from Git. */
const CONTEXT = 3;

export type DiffLineRow = { kind: 'line'; line: DiffLine; noEnd?: true };
/** `id` is the first hidden line of the new side. It stays the same once the whole file is known. An unknown rest has no count. */
export type DiffFoldRow = { kind: 'fold'; id: string; count: number | null; heading: string };
export type DiffRow = DiffLineRow | DiffFoldRow;
export type DiffPair = { left: DiffLineRow | null; right: DiffLineRow | null } | DiffFoldRow;

const isChange = (line: DiffLine) => line.kind === 'added' || line.kind === 'removed';

/** The missing final line break belongs to the line above it, not between two lines that replace each other. */
function textRows(lines: DiffLine[]): DiffLineRow[] {
  const rows: DiffLineRow[] = [];
  for (const line of lines) {
    if (line.kind === 'meta' && line.text.startsWith('\\') && rows.length) rows[rows.length - 1] = { ...rows.at(-1)!, noEnd: true };
    else if (line.kind === 'context' || isChange(line)) rows.push({ kind: 'line', line });
  }
  return rows;
}

function shortRows(lines: DiffLine[]): DiffRow[] {
  const rows: DiffRow[] = [];
  let next = 1, block: DiffLine[] = [];
  const flush = () => {
    rows.push(...textRows(block));
    for (const line of block) if (line.newLine !== null) next = line.newLine + 1;
  };
  for (const line of lines) {
    if (line.kind !== 'hunk') { block.push(line); continue; }
    flush(); block = [];
    const [, start = '1', count, heading = ''] = /\+(\d+)(?:,(\d+))? @@ ?(.*)$/.exec(line.text) ?? [];
    // Git names the line before an empty side.
    const first = Number(start) + (count === '0' ? 1 : 0);
    if (first > next) rows.push({ kind: 'fold', id: String(next), count: first - next, heading: heading.trim() });
    next = first;
  }
  flush();
  const last = block.filter(line => line.kind === 'context' || isChange(line)).slice(-CONTEXT);
  if (last.length === CONTEXT && last.every(line => line.kind === 'context') && block.some(isChange)) rows.push({ kind: 'fold', id: String(next), count: null, heading: '' });
  return rows;
}

/** Rows of one file. Without `full` the lines between the changes are unknown, so they stay marked even when nothing should be folded. */
export function diffRows(short: DiffLine[], full: DiffLine[] | null, fold: boolean, open: ReadonlySet<string>): DiffRow[] {
  if (!full) return shortRows(short);
  const all = textRows(full);
  if (!fold) return all;
  const near = all.map(() => false);
  all.forEach((row, index) => {
    if (isChange(row.line)) near.fill(true, Math.max(0, index - CONTEXT), index + CONTEXT + 1);
  });
  const rows: DiffRow[] = [];
  for (let index = 0; index < all.length;) {
    if (near[index]) { rows.push(all[index++]!); continue; }
    let end = near.indexOf(true, index);
    if (end < 0) end = all.length;
    const id = String(all[index]!.line.newLine);
    if (open.has(id)) rows.push(...all.slice(index, end));
    else rows.push({ kind: 'fold', id, count: end - index, heading: '' });
    index = end;
  }
  return rows;
}

/** Pairs removed with added lines of the same change for two columns. */
export function splitRows(rows: DiffRow[]): DiffPair[] {
  const pairs: DiffPair[] = [];
  let removed: DiffLineRow[] = [], added: DiffLineRow[] = [];
  const flush = () => {
    for (let index = 0; index < Math.max(removed.length, added.length); index++) pairs.push({ left: removed[index] ?? null, right: added[index] ?? null });
    removed = []; added = [];
  };
  for (const row of rows) {
    if (row.kind === 'line' && row.line.kind === 'removed') { if (added.length) flush(); removed.push(row); }
    else if (row.kind === 'line' && row.line.kind === 'added') added.push(row);
    else { flush(); pairs.push(row.kind === 'line' ? { left: row, right: row } : row); }
  }
  flush();
  return pairs;
}

/** Width of a line in a monospaced font, for the shared horizontal scrollbar. */
export function textColumns(text: string): number {
  let columns = 0;
  for (const letter of text) columns += letter === '\t' ? 4 - columns % 4 : letter.codePointAt(0)! >= 0x1100 ? 2 : 1;
  return columns;
}

export const DIFF_SORTS = ['name', 'status', 'size', 'extension'] as const;
export type DiffSort = typeof DIFF_SORTS[number];

const statusOrder: CardDiffFile['status'][] = ['conflict', 'added', 'modified', 'mode', 'deleted'];
const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
const baseName = (path: string) => path.slice(path.lastIndexOf('/') + 1);
const size = (file: CardDiffFile) => file.added + file.removed;
function extension(path: string): string {
  const name = baseName(path), dot = name.lastIndexOf('.');
  return dot > 0 ? name.slice(dot + 1) : '';
}

export function orderFiles(files: CardDiffFile[], sort: DiffSort): CardDiffFile[] {
  return [...files].sort((a, b) => (sort === 'status' ? statusOrder.indexOf(a.status) - statusOrder.indexOf(b.status)
    : sort === 'size' ? size(b) - size(a) : sort === 'extension' ? collator.compare(extension(a.path), extension(b.path)) : 0) || collator.compare(a.path, b.path));
}

export interface DiffFolder { name: string; path: string; folders: DiffFolder[]; files: CardDiffFile[] }

/** Folders holding nothing but one other folder share a line with it. */
export function fileTree(files: CardDiffFile[], sort: DiffSort): DiffFolder {
  const root: DiffFolder = { name: '', path: '', folders: [], files: [] };
  for (const file of orderFiles(files, sort)) {
    let folder = root;
    for (const name of file.path.split('/').slice(0, -1)) {
      let next = folder.folders.find(item => item.name === name);
      if (!next) folder.folders.push(next = { name, path: folder.path ? `${folder.path}/${name}` : name, folders: [], files: [] });
      folder = next;
    }
    folder.files.push(file);
  }
  const total = (folder: DiffFolder): number => folder.files.reduce((sum, file) => sum + size(file), 0) + folder.folders.reduce((sum, item) => sum + total(item), 0);
  const join = (folder: DiffFolder): DiffFolder => {
    const only = folder.folders.length === 1 && !folder.files.length ? folder.folders[0]! : null;
    if (only && folder !== root) return join({ ...only, name: `${folder.name}/${only.name}` });
    const folders = folder.folders.map(join).sort((a, b) => (sort === 'size' ? total(b) - total(a) : 0) || collator.compare(a.name, b.name));
    return { ...folder, folders };
  };
  return join(root);
}

export const treeOrder = (folder: DiffFolder): CardDiffFile[] => [...folder.folders.flatMap(treeOrder), ...folder.files];

/** How this device shows changes. The compared commits are chosen anew for each card. */
export interface DiffPreferences {
  layout: 'split' | 'unified';
  ignoreWhitespace: boolean;
  fold: boolean;
  wrap: boolean;
  list: 'flat' | 'tree';
  sort: DiffSort;
}

export const DEFAULT_DIFF_PREFERENCES: DiffPreferences = { layout: 'split', ignoreWhitespace: false, fold: true, wrap: false, list: 'flat', sort: 'name' };
const allowed: { [K in keyof DiffPreferences]: readonly DiffPreferences[K][] } = {
  layout: ['split', 'unified'], ignoreWhitespace: [true, false], fold: [true, false], wrap: [true, false], list: ['flat', 'tree'], sort: DIFF_SORTS,
};
const storageKey = 'branchloom:diff-view:v1';

export function readDiffPreferences(storage: Pick<Storage, 'getItem'> | null): DiffPreferences {
  let saved: Record<string, unknown> = {};
  try { saved = JSON.parse(storage?.getItem(storageKey) ?? '{}') ?? {}; } catch { /* Start with the defaults. */ }
  return Object.fromEntries(Object.entries(DEFAULT_DIFF_PREFERENCES).map(([key, fallback]) =>
    [key, (allowed[key as keyof DiffPreferences] as readonly unknown[]).includes(saved[key]) ? saved[key] : fallback])) as unknown as DiffPreferences;
}

export function saveDiffPreferences(storage: Pick<Storage, 'setItem'> | null, preferences: DiffPreferences): void {
  try { storage?.setItem(storageKey, JSON.stringify(preferences)); } catch { /* The open view still keeps the choice. */ }
}
