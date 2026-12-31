import { spawnSync } from 'node:child_process';
import { requireCompleteGitPaths } from './git-long-paths';
import { existsSync, statfsSync, statSync } from 'node:fs';
import { freemem } from 'node:os';
import { dirname } from 'node:path';
import type { CheckoutSize } from '../shared/worktree-extras';
import { disabledHooks, localGitEnvironment } from './worktree-inspection';

const MIB = 1024 * 1024;
const RESERVE = 256 * MIB;
const OUTPUT_PER_RUN = 64 * MIB;
const FREE_MEMORY = 64 * MIB;
const ROOT_FILES = ['.gitignore', '.gitattributes', 'AGENTS.md'];
// Left to itself, Git writes one file after the other, and the whole app waits for most new folders.
const FOUR_AT_A_TIME = ['-c', 'checkout.workers=4'];
/** Creates a folder with every file of a commit, even in a project whose cards get only a selection. */
export const addFullCopy = ['-c', 'core.sparseCheckout=false', ...FOUR_AT_A_TIME, 'worktree', 'add'];

export function inCheckoutSelection(selected: readonly string[], path: string): boolean {
  return !selected.length || ROOT_FILES.includes(path) || selected.some(part => path === part || path.startsWith(part + '/'));
}

/** Literal repository paths only. Nobody can supply Git ignore expressions, flags or another working directory. */
export function checkoutPaths(paths: unknown): string[] {
  if (!Array.isArray(paths) || paths.length > 64 || paths.some(path => typeof path !== 'string' || path.length > 300
    || /[\p{Cc}\p{Bidi_Control}\ufffd\\:*?"<>|\[\]]/u.test(path)
    || path.split('/').some(part => !part || part !== part.trim() || part.endsWith('.') || /^\.git$/i.test(part))))
    throw new Error('Wähle bis zu 64 Dateien oder Ordner im Repository. Gib jeden Pfad ohne Platzhalter in einer eigenen Zeile an.');
  return [...new Set(paths)];
}

function git(cwd: string, args: string[], input?: string): string {
  const result = spawnSync('git', ['-c', 'core.fsmonitor=false', '-c', disabledHooks, '-c', 'core.longpaths=true',
    '-c', 'submodule.recurse=false', '-c', 'maintenance.auto=false', ...FOUR_AT_A_TIME, ...args], {
    cwd, input, env: localGitEnvironment(), encoding: 'utf8', windowsHide: true, timeout: 120_000, maxBuffer: 64 * MIB,
  });
  requireCompleteGitPaths(args, result.stderr);
  if (result.error || result.status !== 0 || result.stdout.includes('\ufffd'))
    throw new Error('Git konnte die Arbeitskopie nicht vollständig vorbereiten. Prüfe den lokalen Ausgangsstand und die Git-Vorgaben.');
  return result.stdout;
}

/** Logical Git sizes before the first file is checked out. No blob contents, network access or filesystem traversal. */
export function checkoutSize(root: string, commit: string, selection: string[] = []): CheckoutSize {
  const selected = checkoutPaths(selection), absent = new Set(selected);
  const sparse = selected.length > 0;
  let bytes = 0, fullBytes = 0, files = 0;
  for (const row of git(root, ['ls-tree', '-r', '-l', '-z', '--full-tree', '--end-of-options', commit]).split('\0')) {
    if (!row) continue;
    const [, mode, size, path] = /^(\d{6}) (?:blob|commit) [a-f0-9]+ +(\d+|-)\t([^]+)$/.exec(row) ?? [];
    if (!path || !size) throw new Error('Git konnte die Größe der Arbeitskopie nicht vollständig prüfen.');
    const length = size === '-' ? 0 : Number(size);
    fullBytes += length;
    let include = !sparse || ROOT_FILES.includes(path);
    for (const prefix of selected) if (path === prefix || path.startsWith(prefix + '/')) {
      absent.delete(prefix);
      include = true;
    }
    if (!include) continue;
    if (sparse && mode !== '100644' && mode !== '100755')
      throw new Error('In der Auswahl liegt eine Verknüpfung oder ein eingebettetes Repository. Wähle die Dateien einzeln.');
    bytes += length;
    files++;
  }
  if (absent.size) throw new Error('Ein gewählter Pfad fehlt im Ausgangsstand. Prüfe die Git-Vorgaben.');
  return { bytes, fullBytes, files };
}

const copying = new Map<number, number>();
export function resources(path: string) {
  while (!existsSync(path) && dirname(path) !== path) path = dirname(path);
  const disk = statfsSync(path);
  const reserved = copying.get(statSync(path).dev) ?? 0;
  return { freeBytes: Math.max(0, disk.bavail * disk.bsize - reserved), freeMemory: freemem() };
}

/** The active folders already consume disk. Allow extra output for each concurrent run, plus filesystem overhead
 * and a device reserve. Full tests are budgeted separately on their actual volume, when a test is requested. */
export function storageNeed(size: Pick<CheckoutSize, 'bytes' | 'files'>, running: number, extras = 0): number {
  return Math.ceil(size.bytes * 1.1) + size.files * 4096 + extras + (running + 1) * OUTPUT_PER_RUN + RESERVE;
}

export function requireSpace(available: ReturnType<typeof resources>, needed: number): void {
  if (!Number.isSafeInteger(needed) || needed < 0 || !Number.isFinite(available.freeBytes) || available.freeBytes < needed)
    throw new Error('Zu wenig freier Speicher für eine eigene Arbeitskopie mit Reserve. Gib Speicher frei oder wähle weniger Dateien.');
  if (available.freeMemory < FREE_MEMORY)
    throw new Error('Zu wenig freier Arbeitsspeicher für eine eigene Arbeitskopie. Warte, bis ein anderes Programm fertig ist.');
}

export function checkFullCopy(root: string, commit: string, destination: string, running = 0) {
  const size = checkoutSize(root, commit);
  requireSpace(resources(destination), storageNeed(size, running));
}

/** Git worktree creation runs synchronously. An asynchronous copy also has to hold its unspent space
 * between checks, including where cloning falls back to copying every byte. */
export function reserveCopy(destination: string, size: Pick<CheckoutSize, 'bytes' | 'files'>, running = 0) {
  const disk = statSync(destination).dev, needed = storageNeed(size, running);
  requireSpace(resources(destination), needed);
  const held = needed - RESERVE;
  copying.set(disk, (copying.get(disk) ?? 0) + held);
  return () => {
    const remaining = copying.get(disk)! - held;
    if (remaining > 0) copying.set(disk, remaining);
    else copying.delete(disk);
  };
}

export function requireFullCopy(path: string) {
  if (git(path, ['ls-files', '-t', '-z']).split('\0').some(file => file.startsWith('S ')))
    throw new Error('Die Prüfung braucht eine vollständige Arbeitskopie.');
}

/** Git makes the branch before the folder and leaves it behind when the folder fails, for example without a filter the project needs.
 * The next start could then never use the name again. A branch with work of its own or in another folder stays. */
export function dropUnusedBranch(root: string, path: string, branch: string, commit: string): boolean {
  if (existsSync(path)) return false;
  try {
    git(root, ['merge-base', '--is-ancestor', 'refs/heads/' + branch, commit]);
    git(root, ['branch', '--quiet', '-D', '--', branch]);
    return true;
  } catch { return false; }
}

/** The caller owns a new path and a card or run branch. The branch is never reset, including on recovery.
 * Git's sparse patterns must be installed before populating the index, or the largest files would still peak on disk. */
export function createCheckout(input: { root: string; path: string; commit: string; branch: string; kept?: boolean;
  selected: string[]; running: number; extras?: number }): CheckoutSize {
  const { root, path, branch, kept, selected, running, extras } = input;
  const commit = git(root, ['rev-parse', '--verify', '--end-of-options', (kept ? 'refs/heads/' + branch : input.commit) + '^{commit}']).trim();
  const size = checkoutSize(root, commit, selected);
  requireSpace(resources(path), storageNeed(size, running, extras));
  const sparse = selected.length > 0;
  try { git(root, ['worktree', 'add', ...(sparse ? ['--no-checkout'] : []), ...(kept ? ['--', path, branch] : ['-b', branch, '--', path, commit])]); }
  catch (error) {
    if (!kept) dropUnusedBranch(root, path, branch, commit);
    throw error;
  }
  if (sparse) {
    const paths = [...new Set([...selected, ...ROOT_FILES])];
    git(path, ['sparse-checkout', 'set', '--no-cone', '--no-sparse-index', '--stdin'], paths.map(name => '/' + name + '\n').join(''));
    git(path, ['read-tree', '-m', '-u', 'HEAD']);
    if (git(path, ['status', '--porcelain=v1', '-z', '--untracked-files=all']))
      throw new Error('Die Arbeitskopie ist unvollständig. Prüfe den Ordner vor dem Start.');
  }
  if (git(path, ['rev-parse', '--verify', 'HEAD']).trim() !== commit)
    throw new Error('Der Ausgangsstand hat sich während der Vorbereitung geändert. Prüfe den Arbeitsordner.');
  return size;
}
