import { gitPathOptions } from './git-long-paths';
import { execFile } from 'node:child_process';
import { lstat, readFile, realpath, stat } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import type { Session } from '../shared/types';
import type { CardWorktree, StudioStore } from './store';
import { agentProbeEnvironment } from './agent-run-environment';

const MAX_PATHS = 5_000;
const MAX_OUTPUT = 2 * 1024 * 1024;
export const CHECK_BUDGET_MS = 20_000;

// An inherited Git checkout, alternate index or injected config must never retarget a card.
export function gitEnvironment(source: NodeJS.ProcessEnv = process.env) {
  const clean = Object.fromEntries(Object.entries(source).filter(([key]) => !/^GIT_/i.test(key)));
  return { ...clean, GIT_TERMINAL_PROMPT: '0', GIT_OPTIONAL_LOCKS: '0', GIT_NO_LAZY_FETCH: '1',
    GIT_ALLOW_PROTOCOL: '', GIT_NO_REPLACE_OBJECTS: '1' };
}

/** Local checkout and test operations need no provider credentials or parent process flags. */
export const localGitEnvironment = () => gitEnvironment(agentProbeEnvironment('custom'));

// Git LFS installs hooks at core.hooksPath during clean/smudge. On Windows it treats
// /dev/null as a directory inside the checkout. Even a temporary empty folder is writable.
export const disabledHooks = 'core.hooksPath=' + (process.platform === 'win32' ? 'NUL' : '/dev/null');
export const gitOptions = [...gitPathOptions, '-c', 'core.fsmonitor=false', '-c', disabledHooks,
  '-c', 'submodule.recurse=false', '-c', 'maintenance.auto=false', '-c', 'gc.auto=0',
  '-c', 'filter.lfs.clean=', '-c', 'filter.lfs.smudge=', '-c', 'filter.lfs.process=', '-c', 'filter.lfs.required=false'];

export function git(cwd: string, args: string[], deadline: number, maxBuffer = MAX_OUTPUT): Promise<string> {
  const remaining = deadline - Date.now();
  if (remaining <= 0) return Promise.reject(new Error('Zeitlimit für die Konfliktprüfung erreicht.'));
  return new Promise<string>((resolveResult, reject) => {
    execFile('git', [...gitOptions, ...args], {
      cwd,
      encoding: 'utf8',
      timeout: Math.min(4_000, remaining),
      maxBuffer,
      windowsHide: true,
      env: localGitEnvironment(),
    }, (error, stdout, stderr) => {
      if (error || (args[0] === 'status' && stderr.trim())) { reject(new Error('Git-Status konnte nicht vollständig gelesen werden.', { cause: error })); return; }
      if (stdout.includes('\uFFFD')) { reject(new Error('Git-Pfadkodierung ist nicht eindeutig.')); return; }
      resolveResult(stdout);
    });
  });
}

export function names(output: string): string[] {
  if (!output) return [];
  if (!output.endsWith('\0')) throw new Error('Git-Pfadausgabe ist unvollständig.');
  const paths = output.slice(0, -1).split('\0');
  if (paths.length > MAX_PATHS || paths.some((path) => !path || path.includes('\uFFFD'))) throw new Error('Zu viele oder unlesbare Git-Pfade.');
  return paths;
}

export function normalize(path: string): string {
  const value = process.platform === 'win32' ? path.replaceAll('\\', '/') : path;
  if (!value || value.startsWith('/') || value.split('/').some((piece) => piece === '..' || piece === '.')) throw new Error('Git lieferte einen ungültigen Pfad.');
  return process.platform === 'win32' ? value.toLowerCase() : value;
}

export function worktreePaths(output: string): string[] {
  return names(output).map((line) => {
    if (!/^[ MADRCU?!]{2} /.test(line) || line.length < 4) throw new Error('Git-Status hat ein unbekanntes Format.');
    return line.slice(3);
  });
}

export const oid = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/;

export async function head(path: string, deadline: number) {
  const value = (await git(path, ['rev-parse', '--verify', 'HEAD'], deadline)).trim();
  if (!oid.test(value)) throw new Error('Ungültiger Commit.');
  return value;
}

export async function diffPaths(path: string, from: string, to: string, deadline: number) {
  return names(await git(path, ['diff', '--no-ext-diff', '--no-textconv', '--no-renames', '--name-only', '-z', from, to, '--'], deadline));
}

// Even a status check can invoke a clean filter. LFS is disabled above, other drivers
// require a manual check. Never include config values or stderr in the renderer.
export async function checkDrivers(path: string, deadline: number) {
  const keys = names(await git(path, ['config', '--list', '--name-only', '-z'], deadline));
  if (keys.some(key => /^filter\.(?!lfs\.)|^core\.worktree$/u.test(key))) throw new Error('Git-Arbeitsordner oder Filter manuell prüfen.');
  return keys;
}

export async function observePaths(worktreePath: string, targetHead: string, deadline: number) {
  const sourceHead = await head(worktreePath, deadline);
  const common = (await git(worktreePath, ['merge-base', '--all', sourceHead, targetHead], deadline)).trim();
  if (!oid.test(common)) throw new Error('Gemeinsamer Git-Stand fehlt oder ist nicht eindeutig.');
  const [, modes] = await Promise.all([
    checkDrivers(worktreePath, deadline),
    git(worktreePath, ['ls-files', '--format=%(objectmode)'], deadline),
  ]);
  // Don't recurse into someone else's checkout or quietly report a complete
  // comparison while ignoring an embedded repository's local changes.
  if (/^160000$/m.test(modes)) throw new Error('Git-Submodule manuell prüfen.');
  const [committed, status] = await Promise.all([
    diffPaths(worktreePath, common, sourceHead, deadline),
    git(worktreePath, ['status', '--porcelain=v1', '-z', '--untracked-files=all', '--no-renames', '--ignore-submodules=all'], deadline),
  ]);
  const paths = new Set([...committed, ...worktreePaths(status)].map(normalize));
  if (paths.size > MAX_PATHS) throw new Error('Zu viele geänderte Git-Pfade.');
  return { paths, sourceHead, common };
}

/** All observed working and committed changes since the worktree split from its base, by default the target checkout. */
export async function changedPaths(worktreePath: string, targetPath: string, deadline = Date.now() + CHECK_BUDGET_MS, base?: string): Promise<Set<string>> {
  return (await observePaths(worktreePath, base ?? await head(targetPath, deadline), deadline)).paths;
}

export async function samePath(left: string, right: string): Promise<boolean> {
  const [leftStat, rightStat] = await Promise.all([stat(left, { bigint: true }), stat(right, { bigint: true })]);
  if (leftStat.ino !== 0n && rightStat.ino !== 0n) return leftStat.ino === rightStat.ino && leftStat.dev === rightStat.dev;
  const [a, b] = await Promise.all([realpath(left), realpath(right)]);
  return process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b;
}

async function gitPointer(file: string) {
  const info = await lstat(file);
  if (!info.isFile() || info.size > 4096) throw new Error('Git-Verweis ist ungültig.');
  const value = (await readFile(file, 'utf8')).trimEnd();
  if (!value || /[\u0000\r\n\uFFFD]/.test(value)) throw new Error('Git-Verweis ist ungültig.');
  return value;
}

export async function verifiedCardWorktree(store: StudioStore, record: CardWorktree, targetRoot: string, targetCommon: string, deadline: number, sessionPath?: string): Promise<string> {
  const expected = join(store.worktreeBase, record.projectId, record.cardId);
  if (record.path !== expected || (sessionPath && sessionPath !== expected)
    || ![record.projectId, record.cardId].every(value => /^[a-zA-Z0-9_-]+$/.test(value))
    || record.branch !== 'jarvis/card-' + record.cardId || store.card(record.cardId).projectId !== record.projectId
    || !(await lstat(store.worktreeBase)).isDirectory() || !(await lstat(dirname(expected))).isDirectory() || !(await lstat(expected)).isDirectory()
    || !await samePath(record.sourceRoot, targetRoot)) throw new Error('Sitzungs-Worktree ist nicht mehr eindeutig zugeordnet.');
  // Verify both Git links before starting any command inside a replacement directory.
  const marker = join(expected, '.git');
  const link = await gitPointer(marker);
  const admin = resolve(expected, link.slice(8));
  if (!link.startsWith('gitdir: ') || !(await lstat(join(targetCommon, 'worktrees'))).isDirectory()
    || !await samePath(dirname(admin), join(targetCommon, 'worktrees')) || !(await lstat(admin)).isDirectory()
    || !await samePath(resolve(admin, await gitPointer(join(admin, 'gitdir'))), marker)
    || !await samePath(resolve(admin, await gitPointer(join(admin, 'commondir'))), targetCommon))
    throw new Error('Git-Verknüpfungen des Worktrees sind nicht eindeutig.');
  // One start of Git answers all three. The radar asks this for every card folder again and again.
  const answers = (await git(record.path, ['rev-parse', '--show-toplevel', '--path-format=absolute', '--git-common-dir', '--symbolic-full-name', 'HEAD'], deadline)).trim().split(/\r?\n/);
  const [actualRoot = '', actualCommon = '', branch] = answers;
  if (answers.length !== 3 || !await samePath(actualRoot, record.path) || !await samePath(actualCommon, targetCommon)
    || branch !== `refs/heads/${record.branch}`) throw new Error('Worktree gehört nicht mehr zum erwarteten Projekt und Branch.');
  return record.path;
}

export async function verifiedWorktree(store: StudioStore, session: Session, targetRoot: string, targetCommon: string, deadline: number): Promise<string> {
  if (!session.worktreePath) throw new Error('Sitzung verwendet keinen isolierten Worktree.');
  const record = store.cardWorktree(session.cardId);
  if (!record || record.projectId !== session.projectId) throw new Error('Gespeicherter Karten-Worktree fehlt.');
  return verifiedCardWorktree(store, record, targetRoot, targetCommon, deadline, session.worktreePath);
}

export function overlap(left: Set<string>, right: Set<string>): string[] {
  const common: string[] = [];
  const sortedRight = [...right].sort();
  for (const item of left) {
    let shared = right.has(item);
    for (let slash = item.indexOf('/'); !shared && slash >= 0; slash = item.indexOf('/', slash + 1)) shared = right.has(item.slice(0, slash));
    if (!shared) {
      const prefix = `${item}/`;
      let low = 0;
      let high = sortedRight.length;
      while (low < high) {
        const middle = (low + high) >>> 1;
        if (sortedRight[middle]! < prefix) low = middle + 1;
        else high = middle;
      }
      shared = sortedRight[low]?.startsWith(prefix) ?? false;
    }
    if (shared) common.push(item);
  }
  return common.sort();
}
