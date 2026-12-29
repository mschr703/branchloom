import { lstatSync } from 'node:fs';
import { join } from 'node:path';

const uncertain = 'Git meldet eine Löschung, die sich im Kartenordner nicht bestätigen lässt. Prüfe den Vergleich und den Speicherort.';

/** Compare the staged snapshot with the last commit of this card, not the
 * project's older base. A false deletion can otherwise hide a file added by
 * a previous card run. Preserve whitespace in names and fail closed on errors. */
export function checkStagedPaths(cwd: string, rows: string): void {
  if (!rows) return;
  const fields = rows.split('\0');
  if (fields.pop() !== '' || fields.length % 2 !== 0) throw new Error(uncertain);
  for (let i = 0; i < fields.length; i += 2) {
    const status = fields[i]!, path = fields[i + 1]!;
    if (!/^[AMDT]$/.test(status) || !path || path.includes('\ufffd')) throw new Error(uncertain);
    if (status !== 'D') continue;
    if (/[\\:]/.test(path) || path.split('/').some(part => !part || part === '.' || part === '..')) throw new Error(uncertain);
    try { lstatSync(join(cwd, path)); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') continue;
    }
    throw new Error(uncertain);
  }
}

export const snapshotDiff = ['diff', '--name-status', '--no-renames', '--no-ext-diff', '--no-textconv', '-z'];
