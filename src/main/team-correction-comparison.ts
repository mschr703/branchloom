import type { DiffGit } from './diff-review';

/**
 * A common filename can also mean that an earlier result was deleted or replaced.
 * Only a change to an ordinary file at the identical path in both immutable trees
 * can be presented as continuing that work. Never follow renames or checkout state.
 */
export function canContinueCorrection(diff: DiffGit, from: string, to: string, paths: readonly string[]): boolean {
  if (!paths.length || paths.length > 100) return false;
  const left = new Set(paths);
  if (left.size !== paths.length) return false;
  const entries = diff(['diff', '--raw', '--no-abbrev', '-z', '--no-ext-diff', '--no-textconv', '--no-renames',
    '--diff-filter=M', from, to, '--'], 1024 * 1024).split('\0');
  if (entries.pop() !== '' || entries.length % 2 !== 0) return false;
  for (let i = 0; i < entries.length; i += 2) {
    if (/^:100(?:644|755) 100(?:644|755) [a-f0-9]+ [a-f0-9]+ M$/.test(entries[i]!)) left.delete(entries[i + 1]!);
  }
  return !left.size;
}
