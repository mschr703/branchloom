import { gitPathOptions } from './git-long-paths';
import type { TransferGit } from '../shared/team-plan-transfer';
import { createHash } from 'node:crypto';
import { execFile, execFileSync } from 'node:child_process';
import { lstatSync, realpathSync } from 'node:fs';
import { agentProbeEnvironment } from './agent-run-environment';
import { lstat, mkdir, mkdtemp, readFile, realpath, rename, writeFile } from 'node:fs/promises';
import { isAbsolute, join, parse, relative, resolve, sep } from 'node:path';
import { emptyTeamCommit, emptyTeamCommitBody } from './team-agent-seed';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const pending = new Map<string, Promise<string>>();
const emptyConfig = process.platform === 'win32' ? 'NUL' : '/dev/null';
const setupError = 'Die lokale Arbeitskopie konnte nicht eingerichtet werden. Bitte prüfe Git und die Schreibrechte.';
class CheckoutError extends Error {}

function gitCommand(directory: string, args: string[]) {
  return {
    args: [...gitPathOptions, '-C', directory, '-c', 'core.fsmonitor=false', '-c', 'core.hooksPath=' + emptyConfig,
      '-c', 'core.logAllRefUpdates=false', ...args],
    options: {
      windowsHide: true, timeout: 10_000, maxBuffer: 64 * 1024, encoding: 'utf8' as const,
      env: { ...agentProbeEnvironment('custom'), GIT_CONFIG_GLOBAL: emptyConfig, GIT_CONFIG_NOSYSTEM: '1', GIT_NO_REPLACE_OBJECTS: '1',
        GIT_OPTIONAL_LOCKS: '0', GIT_TERMINAL_PROMPT: '0', GIT_ALLOW_PROTOCOL: '', GIT_NO_LAZY_FETCH: '1' },
    },
  };
}

/** Final local check directly before linking, with the same isolated Git configuration as preparation. */
export function stillAtTeamCheckout(directory: string, expected: string): boolean {
  try {
    // Resolve Windows short names without accepting a junction swapped in during the last request.
    const path = resolve(directory);
    let current = parse(path).root;
    for (const part of path.slice(current.length).split(sep)) {
      current = join(current, part);
      if (lstatSync(current).isSymbolicLink()) return false;
    }
    const root = realpathSync.native(path);
    if (lstatSync(join(root, '.git')).isSymbolicLink()) return false;
    const cmd = gitCommand(root, ['rev-parse', '--show-toplevel', '--verify', 'HEAD^{commit}']);
    const [top, head, extra] = execFileSync('git', cmd.args, { ...cmd.options, stdio: ['ignore', 'pipe', 'ignore'] })
      .replace(/\r?\n$/, '').split(/\r?\n/);
    return !!top && isAbsolute(top) && !relative(root, top) && head === expected && extra === undefined;
  } catch { return false; }
}

function git(directory: string, args: string[], failure = setupError, input = ''): Promise<string> {
  const cmd = gitCommand(directory, args);
  return new Promise((accept, reject) => {
    const child = execFile('git', cmd.args, cmd.options, (error, stdout) => {
      if (error) reject(new CheckoutError(error.code === 'ENOENT'
        ? 'Git wurde nicht gefunden. Bitte installiere Git und starte Branchloom neu.' : failure));
      else accept(stdout.replace(/\r?\n$/, ''));
    });
    // A missing executable can close the pipe before execFile reports ENOENT.
    child.stdin?.on('error', () => {}).end(input);
  });
}

async function entry(path: string) {
  try { return await lstat(path); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
}

async function realDirectory(path: string): Promise<string> {
  if (typeof path !== 'string' || !isAbsolute(path) || /[\0\r\n]/.test(path) || path.split(/[\\/]/).includes('..') ||
      (process.platform === 'win32' && !/^[a-z]:[\\/]/i.test(path))) {
    throw new CheckoutError('Bitte wähle einen absoluten lokalen Ordnerpfad.');
  }
  const directory = resolve(path);
  // Windows can expand an 8.3 alias without following a link. Check each segment
  // before resolving the canonical name used by Git and concurrent setup calls.
  let current = parse(directory).root;
  for (const part of directory.slice(current.length).split(sep)) {
    current = join(current, part);
    const info = await entry(current);
    if (!info) throw new CheckoutError('Der lokale Ordner wurde nicht gefunden.');
    if (!info.isDirectory() || info.isSymbolicLink()) {
      throw new CheckoutError('Bitte wähle einen echten lokalen Ordner ohne Verknüpfungen.');
    }
  }
  return realpath(directory);
}

/** Local observations only. Never fetch, push, include a remote URL or upload filenames. */
export async function transferGitStatus(directory: string): Promise<TransferGit> {
  const head = await readTeamCheckoutHead(directory).catch(() => null);
  if (!head) return { head, remote: false, ahead: null, changes: null, files: [] };
  const [remotes, status, count] = await Promise.all([
    git(directory, ['remote']).catch(() => ''),
    git(directory, ['status', '--porcelain=v1', '-z', '--no-renames', '--ignore-submodules=all', '--untracked-files=normal']).catch(() => null),
    git(directory, ['rev-list', '--count', '@{upstream}..HEAD', '--']).catch(() => ''),
  ]);
  const files = status?.split('\0').filter(Boolean) ?? [];
  return { head, remote: !!remotes.trim(), ahead: /^\d+$/.test(count) ? Number(count) : null,
    changes: status === null ? null : files.length,
    files: files.slice(0, 40).map(row => row.slice(3, 243).replace(/[\p{Cc}\p{Bidi_Control}]/gu, '�')) };
}

/** Read only the local Git root and commit. Do not fetch objects, inspect files or return Git diagnostics. */
export async function readTeamCheckoutHead(directory: string): Promise<string> {
  try {
    const root = await realDirectory(directory);
    if ((await entry(join(root, '.git')))?.isSymbolicLink()) {
      throw new CheckoutError('Der Git-Ordner darf keine Verknüpfung sein.');
    }
    // Read the root and commit together. With an unborn branch rev-parse fails,
    // so recover just the root then to distinguish a subdirectory from a missing HEAD.
    const unreadable = 'Der Ordner ist keine lesbare Git-Arbeitskopie.';
    const [top, head, extra] = await git(root, ['rev-parse', '--show-toplevel', '--verify', 'HEAD^{commit}'], unreadable)
      .then(info => info.split(/\r?\n/))
      .catch(async () => [await git(root, ['rev-parse', '--show-toplevel'], unreadable)]);
    if (!top || !isAbsolute(top) || relative(root, await realDirectory(top))) {
      throw new CheckoutError('Bitte wähle den Stammordner der Git-Arbeitskopie statt eines Unterordners.');
    }
    const missing = 'Die Git-Arbeitskopie hat noch keinen lesbaren Commit (HEAD).';
    if (!head || extra !== undefined || !/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(head)) throw new CheckoutError(missing);
    return head;
  } catch (error) {
    if (error instanceof CheckoutError) throw error;
    throw new CheckoutError('Der lokale Ordner konnte nicht gelesen werden.');
  }
}

async function privateChild(parent: string, name: string): Promise<string> {
  const child = join(parent, name);
  try { await mkdir(child, { mode: 0o700 }); }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error; }
  const directory = await realDirectory(child);
  if (process.platform !== 'win32') {
    const info = await lstat(directory);
    if ((info.mode & 0o077) || info.uid !== process.getuid?.()) {
      throw new CheckoutError('Der lokale Teamordner muss privat sein.');
    }
  }
  return directory;
}

// Git for Windows creates extra lock and worktree metadata under .git. Passing
// core.longpaths alone cannot protect its child processes from MAX_PATH.
const useShortName = (root: string) => process.platform === 'win32' && root.length > 75;

export function needsShortCheckout(root: string, path: string, workspaceId: string, projectId: string): boolean {
  return useShortName(root) && relative(join(root, 'team-agent-checkouts', workspaceId, projectId), path) === '';
}

async function prepare(parent: string, projectId: string, target: string): Promise<string> {
  const expected = emptyTeamCommit(projectId);
  const marker = join('.git', 'branchloom-team');
  if (!await entry(target)) {
    // Never run a writing Git command in an existing checkout. Publish a complete sibling atomically.
    const staging = await realDirectory(await mkdtemp(join(parent, '.setup-')));
    await git(staging, ['init', '--quiet', '--template=', '--initial-branch=main', '--object-format=sha1']);
    await git(staging, ['hash-object', '-t', 'tree', '-w', '--stdin']);
    const commit = await git(staging, ['hash-object', '-t', 'commit', '-w', '--stdin'], setupError,
      emptyTeamCommitBody(projectId));
    if (commit !== expected) throw new CheckoutError(setupError);
    await git(staging, ['update-ref', 'refs/heads/main', expected, '0'.repeat(40)]);
    await writeFile(join(staging, marker), expected, { flag: 'wx', mode: 0o600 });
    try { if (!await entry(target)) await rename(staging, target); }
    catch (error) {
      // Another app process may already have published its checkout. Verify it below.
      if (!await entry(target)) throw error;
    }
  }
  await realDirectory(target);
  await realDirectory(join(target, '.git'));
  const file = join(target, marker);
  const info = await entry(file);
  if (!info?.isFile() || info.size !== expected.length || await readFile(file, 'utf8') !== expected ||
      await readTeamCheckoutHead(target) !== expected) {
    throw new CheckoutError('Die vorhandene Arbeitskopie passt nicht zum Projektstart. Sie bleibt unverändert.');
  }
  return target;
}

export async function prepareEmptyTeamCheckout(userDataDirectory: string, workspaceId: string,
  projectId: string, memberId: string): Promise<string> {
  if (![workspaceId, projectId, memberId].every((id) => typeof id === 'string' && UUID.test(id))) {
    throw new CheckoutError('Ungültiger Teamarbeitsbereich oder ungültiges Teamprojekt.');
  }
  try {
    const root = await realDirectory(userDataDirectory);
    const short = useShortName(root);
    const workspace = workspaceId.toLowerCase();
    const project = projectId.toLowerCase();
    const base = await privateChild(root, short ? 'blgit' : 'team-agent-checkouts');
    const parent = short ? base : await privateChild(base, workspace);
    // The shared commit must match across members. The Git repository and
    // any uncommitted content on this computer belong to one membership only.
    const folder = createHash('sha256').update([workspace, project, memberId.toLowerCase()].join('/')).digest('hex');
    const key = join(parent, folder.slice(0, 24));
    const active = pending.get(key);
    if (active) return await active;
    const promise = prepare(parent, project, key);
    pending.set(key, promise);
    try { return await promise; }
    finally { pending.delete(key); }
  } catch (error) {
    if (error instanceof CheckoutError) throw error;
    throw new CheckoutError(setupError);
  }
}
