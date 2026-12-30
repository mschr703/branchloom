import { execFile } from 'node:child_process';
import { lstatSync, readFileSync, realpathSync } from 'node:fs';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join, relative } from 'node:path';
import { removeFolderLater } from './remove-folder';
import type { CorrectionReplay } from './team-correction-replay';
import { COMMIT, disjointPaths, JOINT_LIMIT, JOINT_MAX_FILES, jointPath, portableTreePath, SHA } from './team-joint-files';
import { isGitBlob, safeJointText } from './team-joint-project-base';
import { matchesEarlierWork, materializedWork, REWORK_BASE_MOVED, type PackedWork } from './team-rework';
import { gitOptions, localGitEnvironment } from './worktree-inspection';

type Ready = Extract<CorrectionReplay, { status: 'ready' }>;
function moved(): never { throw Error(REWORK_BASE_MOVED); }

function stamp(path: string, directory = false) {
  const stat = lstatSync(path, { bigint: true });
  if ((directory ? !stat.isDirectory() : !stat.isFile() || stat.nlink !== 1n) ||
      path !== realpathSync.native(path)) moved();
  return [stat.dev, stat.ino, stat.birthtimeNs, directory ? '' : stat.ctimeNs].join('/');
}

/** The caller has just created a linked worktree for this run. Only materialize the reviewed
 * delta there. Even the checkout operation uses a private index, so the real index stays at B. */
export async function applyCorrectionReplay(folder: string, head: string, replay: Ready, signal?: AbortSignal): Promise<PackedWork> {
  const limit = AbortSignal.timeout(60_000), stop = signal ? AbortSignal.any([signal, limit]) : limit;
  const home = await mkdtemp(join(tmpdir(), 'branchloom-replay-index-'));
  try {
    if (!isAbsolute(folder) || !COMMIT.test(head) || replay.status !== 'ready' || !SHA.test(replay.token) ||
        !replay.files.length || replay.files.length > JOINT_MAX_FILES) moved();
    const root = realpathSync.native(folder), link = join(root, '.git');
    if (relative(folder, root)) moved();
    const identity = stamp(root, true), pointer = stamp(link);
    const files = replay.files.map(file => ({ ...file })), paths = files.map(file => file.path);
    if (!paths.every(jointPath) || !disjointPaths(paths)) moved();
    const env = localGitEnvironment(), index = join(home, 'index');
    const git = (args: string[], staged = false, input = '') => {
      stop.throwIfAborted();
      if (stamp(root, true) !== identity || stamp(link) !== pointer) moved();
      return new Promise<string>((resolve, reject) => {
        const child = execFile('git', [...gitOptions, '-c', 'core.splitIndex=false', '-c', 'core.ignoreStat=false',
          '-c', 'core.untrackedCache=false', ...args], { cwd: root, signal: stop, windowsHide: true,
          env: staged ? { ...env, GIT_INDEX_FILE: index } : env, maxBuffer: 8 * 1024 * 1024, encoding: 'utf8' },
        (error, stdout, stderr) => {
          if (error || stderr.trim() || stdout.includes('\uFFFD')) reject(Error(REWORK_BASE_MOVED));
          else resolve(stdout);
        });
        child.stdin?.on('error', () => {}).end(input);
      });
    };
    const config = (await git(['config', '--list', '--name-only', '-z'])).split('\0');
    if (config.some(key => /^filter\.(?!lfs\.)|^core\.worktree$/.test(key)) ||
        (config.includes('core.sparsecheckout') && (await git(['config', '--type=bool', '--get', 'core.sparseCheckout'])).trim() !== 'false')) moved();
    const [top, gitDir, common, current, extra] = (await git(['rev-parse', '--path-format=absolute',
      '--show-toplevel', '--absolute-git-dir', '--git-common-dir', '--verify', 'HEAD^{commit}'])).trimEnd().split(/\r?\n/);
    if (!top || !gitDir || !common || ![top, gitDir, common].every(isAbsolute) || relative(root, top) ||
        relative(join(common, 'worktrees'), dirname(gitDir)) || current !== head || extra !== undefined ||
        relative(link, readFileSync(join(gitDir, 'gitdir'), 'utf8').trimEnd())) moved();
    const indexPath = join(gitDir, 'index'), branch = join(gitDir, 'HEAD');
    const branchName = readFileSync(branch, 'utf8').trim();
    if (!/^ref: refs\/heads\/branchloom\/member-[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(branchName)) moved();
    const original = stamp(indexPath);
    const unchanged = () => {
      if (stamp(indexPath) !== original || readFileSync(branch, 'utf8').trim() !== branchName ||
          stamp(root, true) !== identity || stamp(link) !== pointer) moved();
    };

    await git(['read-tree', head], true);
    const list = ['ls-files', '-v', '--stage', '--sparse', '-z'];
    const rows = (await git(list, true)).split('\0');
    if (rows.join('\0') !== await git(list) || rows.pop() !== '') moved();
    const base = new Map<string, { mode: string; oid: string }>();
    for (const row of rows) {
      const item = /^H (100644|100755) ([0-9a-f]+) 0\t(.+)$/u.exec(row);
      if (!item || item[2]!.length !== head.length || !portableTreePath(item[3]!) || base.has(item[3]!)) moved();
      base.set(item[3]!, { mode: item[1]!, oid: item[2]! });
    }
    const added = files.filter(f => f.before === null).map(f => f.path);
    if (!disjointPaths([...base.keys(), ...added])) moved();
    let total = 0;
    for (const { path, before, after, mode } of files) {
      const old = base.get(path), bytes = Buffer.from(after, 'utf8');
      total += bytes.length;
      if (total > JOINT_LIMIT || after === before || bytes.toString('utf8') !== after || !safeJointText(path, bytes) ||
          (before === null ? old || mode !== '100644' : !old || mode !== old.mode ||
            !safeJointText(path, Buffer.from(before)) || !isGitBlob(old.oid, Buffer.from(before)))) moved();
    }
    const next = new Map<string, string>();
    for (const { path, after } of files) {
      const id = (await git(['hash-object', '-w', '--no-filters', '--stdin'], true, after)).trim();
      if (!isGitBlob(id, Buffer.from(after))) moved();
      next.set(path, id);
    }
    await git(['update-index', '-z', '--index-info'], true, files.map(f => f.mode + ' ' + next.get(f.path) + '\t' + f.path + '\0').join(''));
    const tree = (await git(['write-tree'], true)).trim();
    if (!COMMIT.test(tree) || tree.length !== head.length) moved();
    if (added.length && (await git(['ls-files', '--cached', '--ignored', '--exclude-standard', '-z'], true))
      .split('\0').some(path => added.includes(path))) moved();

    // Return the temporary index to B before the two-tree merge. Local work must stop it, even for an addition.
    await git(['read-tree', head], true);
    // A cold index has no file timestamps. Populate its metadata from disk without staging contents.
    await git(['update-index', '-q', '--refresh'], true);
    const verify = async (names: string[], ids: string[]) => {
      if (!names.length) return;
      for (const name of names) stamp(join(root, name));
      const hashes = await git(['hash-object', '--stdin-paths'], true, names.join('\n') + '\n');
      if (hashes.trim().split(/\r?\n/).join('\n') !== ids.join('\n')) moved();
    };
    const expanded = await materializedWork(root, head, stop);
    if (!await matchesEarlierWork(root, { head, clean: true }, expanded, undefined, stop)) moved();
    const existing = paths.filter(path => base.has(path));
    await verify(existing, existing.map(path => base.get(path)!.oid));
    for (const name of added) {
      let directory = root;
      for (const part of name.split('/')) {
        directory = join(directory, part);
        try {
          if (directory === join(root, name)) { lstatSync(directory); moved(); }
          stamp(directory, true);
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code === 'ENOENT') break;
          throw error;
        }
      }
    }
    unchanged();
    await git(['read-tree', '-m', '-u', head, tree], true);
    await verify(paths, paths.map(path => next.get(path)!));
    if ((await git(['rev-parse', '--verify', 'HEAD^{commit}'])).trim() !== head) moved();
    unchanged();
    stop.throwIfAborted();
    return { head, tree, clean: false };
  } catch {
    if (signal?.aborted) throw Error('Member run was stopped before claim.');
    throw Error(REWORK_BASE_MOVED);
  } finally { await removeFolderLater(home); }
}
