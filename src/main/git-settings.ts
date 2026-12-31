import { git, unlessSlow } from './git-defaults';

/** What `git config` knows in one folder, asked once. Read it anew where something is about to happen, because a person can change it at any time. */
export interface GitSettings {
  /** The last value counts, as in Git. Empty when there is none. */
  get(key: string): string;
  /** Every value in the order in which Git found them. */
  all: readonly (readonly [key: string, value: string])[];
  /** The names that `git remote` lists. */
  remotes: readonly string[];
}
/** Git writes the part before the first and after the last dot in small letters. What stands in between, like the name of a branch, keeps its own. */
const spelled = (key: string) => {
  const [first, last] = [key.indexOf('.'), key.lastIndexOf('.')];
  return key.slice(0, first).toLowerCase() + key.slice(first, last) + key.slice(last).toLowerCase();
};
export function settingsOf(root: string): GitSettings {
  let output = '';
  try { output = git(root, 'config', '--list', '-z'); } catch (error) { unlessSlow(error, null); /* Without settings Git does what it does by itself. */ }
  const all = output.split('\0').filter(Boolean).map((entry): [string, string] => {
    const end = entry.indexOf('\n');
    return end < 0 ? [entry, ''] : [entry.slice(0, end), entry.slice(end + 1)];
  }), last = new Map(all);
  return { all, remotes: [...new Set(all.flatMap(([key]) => /^remote\.(.+)\.[^.]+$/s.exec(key)?.[1] ?? []))], get: key => (last.get(spelled(key)) ?? '').trimEnd() };
}
