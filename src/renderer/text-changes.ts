export type ChangedLine = { kind: 'same' | 'added' | 'removed'; text: string } | { kind: 'gap'; count: number };
const AROUND = 2, MOST = 1_500_000;

/** Line by line, with a little of what stands around each change. */
export function textChanges(before: string | null, after: string | null): ChangedLine[] {
  const old = before === null ? [] : before.replace(/\n$/, '').split('\n'), next = after === null ? [] : after.replace(/\n$/, '').split('\n');
  let start = 0, end = 0;
  while (start < old.length && start < next.length && old[start] === next[start]) start += 1;
  while (end < old.length - start && end < next.length - start && old[old.length - 1 - end] === next[next.length - 1 - end]) end += 1;
  const left = old.slice(start, old.length - end), right = next.slice(start, next.length - end), middle: ChangedLine[] = [];
  let row = 0, column = 0;
  if (left.length * right.length <= MOST) {
    const width = right.length + 1, common = new Uint16Array((left.length + 1) * width);
    for (let a = left.length - 1; a >= 0; a -= 1) for (let b = right.length - 1; b >= 0; b -= 1)
      common[a * width + b] = left[a] === right[b] ? common[(a + 1) * width + b + 1]! + 1 : Math.max(common[(a + 1) * width + b]!, common[a * width + b + 1]!);
    while (row < left.length && column < right.length) {
      if (left[row] === right[column]) { middle.push({ kind: 'same', text: left[row]! }); row += 1; column += 1; }
      else if (common[(row + 1) * width + column]! >= common[row * width + column + 1]!) middle.push({ kind: 'removed', text: left[row++]! });
      else middle.push({ kind: 'added', text: right[column++]! });
    }
  }
  const lines: ChangedLine[] = [...old.slice(0, start).map(text => ({ kind: 'same' as const, text })), ...middle, ...left.slice(row).map(text => ({ kind: 'removed' as const, text })),
    ...right.slice(column).map(text => ({ kind: 'added' as const, text })), ...old.slice(old.length - end).map(text => ({ kind: 'same' as const, text }))];
  const near = lines.map((_, index) => lines.slice(Math.max(0, index - AROUND), index + AROUND + 1).some(line => line.kind !== 'same')), shown: ChangedLine[] = [];
  for (const [index, line] of lines.entries()) {
    const last = shown.at(-1);
    if (near[index]) shown.push(line);
    else if (last?.kind === 'gap') last.count += 1;
    else shown.push({ kind: 'gap', count: 1 });
  }
  return shown;
}
