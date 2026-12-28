import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const known = new Map<string, unknown>();
const MAX_KNOWN = 200, MAX_LIST = 5_000;

/** A copy without its older commits, or with commits that somebody replaced. Git may note a replaced one in a folder or together with its other names. */
export function historyMayChange(commonDir: string): boolean {
  if (['shallow', 'info/grafts', 'refs/replace', 'reftable'].some(place => existsSync(join(commonDir, place)))) return true;
  try { return readFileSync(join(commonDir, 'packed-refs'), 'latin1').includes(' refs/replace/'); }
  catch (error) { return (error as NodeJS.ErrnoException).code !== 'ENOENT'; }
}

/**
 * What Git says about commits stays true, because a commit never changes. So whatever depends on nothing but `commits` is asked once for each of them.
 * Not for a branch, HEAD, files, settings or rules: they can be different a moment later. Right before Git writes, everything is asked anew.
 * Where the history of a commit can still change, nothing is kept.
 */
export function remembered<T>(commonDir: string, question: string, commits: readonly string[], ask: () => T): T {
  if (!commits.every(commit => /^[0-9a-f]{40,64}$/.test(commit))) return ask();
  if (historyMayChange(commonDir)) {
    for (const key of known.keys()) if (key.startsWith(`${commonDir}\0`)) known.delete(key);
    return ask();
  }
  const key = [commonDir, question, ...commits].join('\0');
  if (known.has(key)) return known.get(key) as T;
  const answer = ask();
  if (Array.isArray(answer) && answer.length > MAX_LIST) return answer;
  if (known.size >= MAX_KNOWN) known.delete(known.keys().next().value!);
  known.set(key, answer);
  return answer;
}
