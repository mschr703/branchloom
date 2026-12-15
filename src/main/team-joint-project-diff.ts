import type { DiffLine } from '../shared/diff-review';
import type { JointProjectDiff } from '../shared/team-joint-project';

const MAX_FILE_ROWS = 400;
const MAX_LINE = 2_000;

/** Keep the same overall limits as the card review, including for a many-card selection. */
export function projectDiffBudget() {
  return { rows: 1_200, bytes: 256 * 1024, cells: 2_000_000 };
}

function split(bytes: Buffer | null) {
  if (!bytes?.length) return [];
  // Keep the terminator in the comparison so a missing final newline is a real change.
  return bytes.toString('utf8').match(/[^\n]*\n|[^\n]+$/g) ?? [];
}

/** A bounded line comparison without invoking external diff drivers in a reopened checkout. */
export function projectDiff(path: string, cardId: string, before: Buffer | null | undefined,
  after: Buffer | null, budget: ReturnType<typeof projectDiffBudget>, legacy: boolean): JointProjectDiff {
  const change = !after ? 'deleted' : before === null ? 'added' : before ? 'modified' : 'unknown';
  const file: JointProjectDiff = { path, cardId, change, lines: [], state: 'complete' };
  if (before === undefined) return { ...file, state: legacy ? 'legacy' : 'unavailable' };
  if (!budget.rows || budget.bytes <= 0) return { ...file, state: 'truncated' };
  const a = split(before), b = split(after);
  let start = 0, endA = a.length, endB = b.length;
  while (start < endA && start < endB && a[start] === b[start]) start++;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) { endA--; endB--; }

  // Align small edits via their longest common subsequence. For large rewrites display the
  // differing block as one replacement, keeping both sides visible within the same budget.
  const rows = endA - start + 1, cols = endB - start + 1;
  const grid = rows > 1 && cols > 1 && rows * cols <= Math.min(500_000, budget.cells)
    ? new Uint32Array(rows * cols) : null;
  if (grid) {
    budget.cells -= grid.length;
    for (let i = rows - 2; i >= 0; i--) {
      for (let j = cols - 2; j >= 0; j--) {
        const k = i * cols + j;
        grid[k] = a[i + start] === b[j + start] ? 1 + grid[k + cols + 1]!
          : Math.max(grid[k + cols]!, grid[k + 1]!);
      }
    }
  }
  let old = start, next = start;
  function push(kind: DiffLine['kind'], x: number | null, y: number | null) {
    const raw = x !== null ? a[x]! : b[y!]!;
    const visible = raw.endsWith('\n') ? raw.slice(0, -1) : raw + '  ⟨ohne Zeilenumbruch⟩';
    const line = visible.replace(/\r/g, '␍').replace(/^\uFEFF/, '⟨BOM⟩');
    let text = line;
    if (text.length > MAX_LINE) { text = text.slice(0, MAX_LINE) + ' …'; file.state = 'truncated'; }
    const size = Buffer.byteLength(text);
    if (!budget.rows || budget.bytes < size || file.lines.length >= MAX_FILE_ROWS) {
      file.state = 'truncated';
      return false;
    }
    file.lines.push({ kind, text, oldLine: x === null ? null : x + 1, newLine: y === null ? null : y + 1 });
    budget.rows--; budget.bytes -= size;
    return true;
  }
  for (let i = Math.max(0, start - 2); i < start; i++) push('context', i, i);
  while (old < endA || next < endB) {
    const k = (old - start) * cols + next - start;
    if (old < endA && next < endB && a[old] === b[next]) {
      if (!push('context', old++, next++)) break;
    } else if (old < endA && (next === endB || (grid ? grid[k + cols]! >= grid[k + 1]! : old - start < 180))) {
      if (!push('removed', old++, null)) break;
    } else if (!push('added', null, next++)) break;
  }
  if (old === endA && next === endB)
    for (let i = 0; i < Math.min(2, a.length - endA); i++) push('context', old + i, next + i);
  return file;
}
