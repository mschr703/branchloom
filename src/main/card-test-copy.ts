import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, realpathSync, symlinkSync } from 'node:fs';
import { lstat, readdir, rm, unlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import type { FinishedWork } from './finished-work';
import type { StudioStore } from './store';

const execFileAsync = promisify(execFile);
const DEADLINE_MS = 60_000;
/** The process it belongs to stands in the name. */
const PREFIX = 'branchloom-card-test-', named = new RegExp(`^${PREFIX}(\\d+)-`), listed = new RegExp(`^worktree (.*[/\\\\]${PREFIX}\\d+-[^/\\\\]+[/\\\\]copy)$`, 'gm');
/** Without blocking the app, and never through a link into the packages of the project. */
const clear = (folder: string) => rm(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });

const git = async (cwd: string, args: string[], environment: Record<string, string> = {}) => (await execFileAsync('git', ['-c', 'core.fsmonitor=false', ...args], {
  cwd, encoding: 'utf8', timeout: DEADLINE_MS, maxBuffer: 8 * 1024 * 1024, windowsHide: true, env: { ...process.env, GIT_TERMINAL_PROMPT: '0', ...environment },
})).stdout.trim();

function alive(pid: number): boolean {
  try { process.kill(pid, 0); return true; } catch (error) { return (error as NodeJS.ErrnoException).code !== 'ESRCH'; }
}

/** Copies stay behind when Branchloom is closed during a test, or when a program of the test still holds a file. `projects` are the folders whose repositories may list one. */
export async function clearWorkCopies(projects: string[]): Promise<void> {
  const old = (await readdir(tmpdir())).filter(name => { const owner = named.exec(name)?.[1]; return owner && !alive(Number(owner)); });
  for (const name of old) await clear(join(tmpdir(), name)).catch(() => {});
  if (old.length) for (const project of projects) {
    const known = await git(project, ['worktree', 'list', '--porcelain']).catch(() => '');
    for (const [, copy] of known.matchAll(listed)) if (!existsSync(copy!)) await git(project, ['worktree', 'remove', '--force', '--', copy!]).catch(() => {});
  }
}

/** Git for Windows deletes what is behind a junction. So our own links go first, then the files, and Git only forgets a copy that is really gone. */
async function remove({ home, copy, links, root }: { home: string; copy: string; links: string[]; root: string }): Promise<void> {
  try {
    for (const link of links) if ((await lstat(link).catch(() => null))?.isSymbolicLink()) await unlink(link);
    await clear(home);
    if (!existsSync(copy)) await git(root, ['worktree', 'remove', '--force', '--', copy]);
  } catch { /* What is still held is cleared at the next start. The result of the test stays. */ }
}

/**
 * Runs `job` in a copy of the finished work, with everything that is not committed yet. Whatever a test writes there never
 * reaches the card. The copy is a detached checkout, so tools that ask Git work in it too.
 */
export async function withWorkCopy<T>(store: StudioStore, work: FinishedWork, job: (folder: string) => Promise<T>): Promise<T> {
  const project = store.project(store.card(work.cardId).projectId).path;
  // Windows may hand out a shortened name for the temporary folder. Git only finds a copy that is already gone by its full name.
  const home = realpathSync.native(mkdtempSync(join(tmpdir(), `${PREFIX}${process.pid}-`))), hooks = join(home, 'hooks'), copy = join(home, 'copy'), links: string[] = [];
  mkdirSync(hooks);
  try {
    await git(work.root, ['-c', `core.hooksPath=${hooks}`, 'worktree', 'add', '--detach', '--', copy, work.head]);
    if (work.open) {
      // An index of its own, so nothing is staged in the folder of the card.
      const index = { GIT_INDEX_FILE: join(home, 'index') };
      await git(work.root, ['read-tree', work.head], index);
      await git(work.root, ['add', '-A', '--', ':/'], index);
      await git(copy, ['read-tree', '-m', '-u', work.head, await git(work.root, ['write-tree'], index)]);
    }
    const part = await git(project, ['rev-parse', '--show-prefix']), top = await git(project, ['rev-parse', '--show-toplevel']);
    for (const inside of new Set(['', part])) {
      const installed = [work.root, top].map(from => join(from, inside, 'node_modules')).find(path => existsSync(path)), link = join(copy, inside, 'node_modules');
      if (!installed || !existsSync(join(copy, inside)) || existsSync(link)) continue;
      symlinkSync(installed, link, process.platform === 'win32' ? 'junction' : 'dir');
      links.push(link);
    }
    return await job(join(copy, part));
  } finally { await remove({ home, copy, links, root: work.root }); }
}
