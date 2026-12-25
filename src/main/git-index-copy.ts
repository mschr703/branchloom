import { copyFileSync, statSync, utimesSync } from 'node:fs';

/**
 * Copies the index of a repository with its age. Git skips a file that looks like its entry in the index, and only an index that
 * is not newer than the file makes it read a change of the same length again. A copy that is new hides such a change.
 */
export function copyGitIndex(from: string, to: string): void {
  // The age first: Git may replace the index in between, and an age that is too old only means more reading.
  const second = Math.floor(statSync(from).mtimeMs / 1000);
  copyFileSync(from, to);
  utimesSync(to, second, second);
}
