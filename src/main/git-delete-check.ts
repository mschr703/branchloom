import { spawnSync } from 'node:child_process';
import { lstatSync } from 'node:fs';
import { join } from 'node:path';
import { gitPathOptions } from './git-long-paths';

const uncertain = 'Git meldet eine Löschung, die sich im Kartenordner nicht bestätigen lässt. Prüfe den Vergleich und den Speicherort.';

function assertUntracked(cwd: string, names: string[]): void {
  if (!names.length) return;
  // Only for the exceptional case of an ignored file kept on disk after
  // git rm --cached. check-ignore excludes files still in the index.
  const input = names.join('\0') + '\0';
  const git = spawnSync('git', [...gitPathOptions, '-c', 'core.fsmonitor=false', 'check-ignore', '--stdin', '-z'],
    { cwd, windowsHide: true, timeout: 15_000, encoding: 'utf8', input });
  if (git.status !== 0 || git.stderr || git.stdout !== input) throw new Error(uncertain);
}

/** Compare the staged snapshot with the last commit of this card, not the
 * project's older base. A false deletion can otherwise hide a file added by
 * a previous card run. Preserve whitespace in names and fail closed on errors. */
export function checkStagedPaths(cwd: string, rows: string): void {
  if (!rows) return;
  const fields = rows.split('\0');
  if (fields.pop() !== '' || fields.length % 2 !== 0) throw new Error(uncertain);
  const added = new Map<string, string>(), deleted: string[] = [], kept: string[] = [];
  for (let i = 0; i < fields.length; i += 2) {
    const status = fields[i]!, path = fields[i + 1]!;
    if (!/^[AMDT]$/.test(status) || !path || path.includes('\ufffd') ||
        /[\\:]/.test(path) || path.split('/').some(part => !part || part === '.' || part === '..')) throw new Error(uncertain);
    if (status === 'D') deleted.push(path);
    if (status === 'A') added.set(path.toLowerCase(), path);
  }
  for (const path of deleted) {
    const full = join(cwd, path);
    let entry;
    try { entry = lstatSync(full, { bigint: true }); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') continue;
      throw new Error(uncertain);
    }
    if (entry.isDirectory()) continue;
    // A case-only rename is emitted as D+A with --no-renames. Case folding
    // alone is insufficient on a case-sensitive Windows directory.
    const next = added.get(path.toLowerCase());
    if (next && next !== path && entry.ino) {
      const replacement = lstatSync(join(cwd, next), { bigint: true, throwIfNoEntry: false });
      if (replacement?.dev === entry.dev && replacement.ino === entry.ino) continue;
    }
    // Never use Git's own ignored-file classification as proof when Git
    // itself may have failed to read a long Windows path or its parent.
    if (!entry.isFile() || full.length >= 248) throw new Error(uncertain);
    kept.push(path);
  }
  assertUntracked(cwd, kept);
}

export const snapshotDiff = ['diff', '--name-status', '--no-renames', '--no-ext-diff', '--no-textconv', '-z'];
