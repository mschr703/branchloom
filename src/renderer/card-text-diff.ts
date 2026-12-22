export type DiffPart = { text: string; changed: boolean };
export type DiffRow = { kind: 'same' | 'removed' | 'added'; parts: DiffPart[] } | { kind: 'gap'; lines: number };

const CONTEXT = 2;
const MAX_PAIRS = 1_500_000;

/** Pairs of positions with equal items, in order. Beyond the limit everything counts as changed, which stays correct. */
function common(a: string[], b: string[]): [number, number][] {
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let end = 0;
  while (end < a.length - start && end < b.length - start && a[a.length - 1 - end] === b[b.length - 1 - end]) end++;
  const pairs: [number, number][] = Array.from({ length: start }, (_, index) => [index, index]);
  const rows = a.length - start - end, columns = b.length - start - end;
  if (rows && columns && rows * columns <= MAX_PAIRS) {
    const width = columns + 1;
    const length = new Uint32Array((rows + 1) * width);
    for (let i = rows - 1; i >= 0; i--) for (let j = columns - 1; j >= 0; j--)
      length[i * width + j] = a[start + i] === b[start + j] ? length[(i + 1) * width + j + 1]! + 1 :
        Math.max(length[(i + 1) * width + j]!, length[i * width + j + 1]!);
    for (let i = 0, j = 0; i < rows && j < columns;) {
      if (a[start + i] === b[start + j]) pairs.push([start + i++, start + j++]);
      else if (length[(i + 1) * width + j]! >= length[i * width + j + 1]!) i++;
      else j++;
    }
  }
  for (let index = end; index > 0; index--) pairs.push([a.length - index, b.length - index]);
  return pairs;
}

function parts(words: string[], kept: Set<number>): DiffPart[] {
  const result: DiffPart[] = [];
  words.forEach((text, index) => {
    const changed = !kept.has(index), last = result.at(-1);
    if (last?.changed === changed) last.text += text;
    else result.push({ text, changed });
  });
  return result;
}

const whole = (kind: 'same' | 'removed' | 'added', text: string, changed = false): DiffRow => ({ kind, parts: text ? [{ text, changed }] : [] });

function changedLines(removed: string[], added: string[]): DiffRow[] {
  // Only lines that replace each other one to one are worth a comparison word by word.
  if (removed.length !== added.length) return [...removed.map(line => whole('removed', line)), ...added.map(line => whole('added', line))];
  const pairs = removed.map((line, index) => {
    const before = line.match(/\s+|[^\s]+/gu) ?? [], after = added[index]!.match(/\s+|[^\s]+/gu) ?? [];
    const same = common(before, after);
    // Shared blanks alone do not make two sentences alike.
    const alike = same.some(([position]) => before[position]!.trim());
    return [alike ? parts(before, new Set(same.map(([position]) => position))) : [{ text: line, changed: true }],
      alike ? parts(after, new Set(same.map(([, position]) => position))) : [{ text: added[index]!, changed: true }]] as const;
  });
  return [...pairs.map(([before]): DiffRow => ({ kind: 'removed', parts: before })), ...pairs.map(([, after]): DiffRow => ({ kind: 'added', parts: after }))];
}

/** Compares two card texts line by line. Nothing is dropped except long unchanged passages, which are counted. */
export function textDiff(before: string, after: string): DiffRow[] {
  const a = before ? before.split('\n') : [], b = after ? after.split('\n') : [];
  const rows: DiffRow[] = [];
  let i = 0, j = 0;
  for (const [x, y] of [...common(a, b), [a.length, b.length] as const]) {
    if (x > i || y > j) rows.push(...changedLines(a.slice(i, x), b.slice(j, y)));
    if (x < a.length) rows.push(whole('same', a[x]!));
    i = x + 1; j = y + 1;
  }
  const near = rows.map((_, index) => rows.slice(Math.max(0, index - CONTEXT), index + CONTEXT + 1).some(row => row.kind !== 'same'));
  if (!near.includes(true)) return rows;
  return rows.flatMap((row, index): DiffRow[] => {
    if (near[index]) return [row];
    if (index && !near[index - 1]) return [];
    const end = near.indexOf(true, index);
    return [{ kind: 'gap', lines: (end < 0 ? rows.length : end) - index }];
  });
}
