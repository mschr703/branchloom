import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { constants, lstatSync, readdirSync, realpathSync, renameSync } from 'node:fs';
import { access, lstat, mkdir, mkdtemp, open, readdir, realpath, rm, writeFile } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import type { GitSetupProblem } from '../shared/project-git-setup';
import { resolveExecutable, reviewerEnvironment } from './agent-launcher';
import { containsKnownCredential, PROGRAM, sensitivePath } from './team-member-content-scan';
import { gitEnvironment, gitOptions } from './worktree-inspection';

export class SetupError extends Error {
  constructor(readonly problem: GitSetupProblem) { super(problem); }
}

export const gitProgram = () => resolveExecutable(process.platform === 'win32' ? 'git.exe' : 'git', reviewerEnvironment([]));

function run(cwd: string, args: string[], input?: Buffer) {
  const git = gitProgram();
  if (!git) throw new SetupError('access');
  const env = { ...gitEnvironment(reviewerEnvironment([])), GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_GLOBAL: process.platform === 'win32' ? 'NUL' : '/dev/null' };
  return new Promise<string>((resolve, reject) => {
    // The temporary repository adds several path components below the chosen folder.
    const options = process.platform === 'win32' ? ['-c', 'core.longpaths=true'] : [];
    const child = execFile(git, [...gitOptions, ...options, ...args], { cwd, env, windowsHide: true, timeout: 30_000, maxBuffer: 4 * 1024 * 1024 },
      (error, stdout) => error && !(error.code === 1 && args.includes('check-ignore')) ? reject(error) : resolve(stdout));
    child.stdin?.on('error', () => { /* execFile reports a failed command */ }).end(input);
  });
}

const skip = /^(?:node_modules|\.venv|venv|vendor|\.cache|\.next|\.nuxt|dist|build|out|target|coverage|\.idea|\.vs|\.ssh|\.aws|\.gnupg|\.config|\.gitconfig|\.netrc|\.DS_Store|.*\.(?:log|db|sqlite3?|bak|zip|7z|gz|tar))$/i;
const maxFile = 5 * 1024 * 1024;
type Entry = { name: string; bytes: Buffer; mode: string };

async function inspect(root: string, scratch: string) {
  const names: string[] = [], excluded: string[] = [], files: Entry[] = [];
  let count = 0, size = 0;
  async function visit(folder: string, prefix: string) {
    if (relative(folder, await realpath(folder))) throw new SetupError('changed');
    const entries = (await readdir(folder)).sort();
    if (entries.some(name => /^\.git[. ]*$/i.test(name)) || entries.includes('HEAD') && entries.includes('objects')) throw new SetupError('nested');
    for (const leaf of entries) {
      if (join(folder, leaf) === scratch) continue;
      if (++count > 5_000) throw new SetupError('tooLarge');
      if (/[\\\u0000-\u001f\u007f\ufffd]/.test(leaf)) throw new SetupError('access');
      const name = prefix + leaf, path = join(folder, leaf), info = await lstat(path);
      if (skip.test(leaf) || PROGRAM.test(leaf) || sensitivePath(name) || info.isSymbolicLink()) excluded.push(name + (info.isDirectory() ? '/' : ''));
      else if (info.isDirectory()) await visit(path, name + '/');
      else if (!info.isFile() || info.nlink !== 1 || info.size > maxFile) excluded.push(name);
      else names.push(name);
    }
  }
  await visit(root, '');
  // Git limits the length of an explicit GIT_DIR even when long paths are enabled.
  const metadata = join(scratch, '.git');
  const gitDir = dirname(scratch) === root ? relative(root, metadata) : metadata;
  const ignores = names.length ? await run(root, ['--git-dir=' + gitDir, '--work-tree=.',
    'check-ignore', '--no-index', '-z', '--stdin'], Buffer.from(names.join('\0') + '\0')) : '';
  const ignored = new Set(ignores.split('\0'));
  const hash = createHash('sha256');
  for (const name of names) {
    if (ignored.has(name)) { excluded.push(name); continue; }
    const path = join(root, name);
    if (relative(path, await realpath(path))) throw new SetupError('changed');
    const file = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
    try {
      const info = await file.stat();
      if (!info.isFile() || info.nlink !== 1 || info.size > maxFile) throw new SetupError('changed');
      size += info.size;
      if (size > 50 * 1024 * 1024) throw new SetupError('tooLarge');
      const bytes = await file.readFile();
      if (bytes.length !== info.size) throw new SetupError('changed');
      if (bytes.includes(0) || containsKnownCredential(bytes.toString('utf8'))) { excluded.push(name); continue; }
      const mode = info.mode & 0o111 ? '100755' : '100644';
      hash.update(JSON.stringify([name, mode, bytes.length])).update(bytes);
      files.push({ name, mode, bytes });
    } finally { await file.close(); }
  }
  // Keep the user's .gitignore authoritative if they change its rules later.
  return { files, excluded, local: excluded.filter(name => !ignored.has(name)), digest: hash.update(JSON.stringify(excluded)).digest('hex') };
}

// Import exactly the bytes reviewed in memory. No staging of the live directory,
// filters, hooks, external remotes or dependency on a configured author.
async function firstCommit(scratch: string, files: Entry[], excluded: string[]) {
  const message = 'Initial local snapshot';
  const lines: Buffer[] = [Buffer.from('commit refs/heads/main\ncommitter Branchloom <local@branchloom.invalid> '
    + Math.floor(Date.now() / 1000) + ' +0000\ndata ' + message.length + '\n' + message + '\n')];
  for (const { name, mode, bytes } of files) {
    lines.push(Buffer.from('M ' + mode + ' inline ' + JSON.stringify(name) + '\ndata ' + bytes.length + '\n'), bytes, Buffer.from('\n'));
  }
  lines.push(Buffer.from('\ndone\n'));
  await run(scratch, ['fast-import', '--quiet', '--done'], Buffer.concat(lines));
  await run(scratch, ['read-tree', 'HEAD']);
  if (excluded.length) {
    const info = join(scratch, '.git', 'info');
    await mkdir(info, { recursive: true });
    const patterns = excluded.map(name => '/' + name.replace(/[[\]*?\\ ]/g, '\\$&'));
    await writeFile(join(info, 'exclude'), patterns.join('\n') + '\n', { flag: 'wx' });
  }
}

/** The one existing repository we can prepare without deciding which of a person's
 * files to commit. Use only its own root and a fresh, unborn branch. An index,
 * history, a linked checkout or a checkout in progress needs a person's review. */
export async function emptyProjectBranch(root: string): Promise<string | undefined> {
  const meta = join(root, '.git');
  try {
    if (!directoryIdentity(meta) || readdirSync(root).length !== 1 ||
        readdirSync(meta, { withFileTypes: true }).some(entry => entry.isSymbolicLink() ||
          !['HEAD', 'config', 'description', 'hooks', 'info', 'objects', 'refs', 'packed-refs'].includes(entry.name)) ||
        !directoryIdentity(join(meta, 'objects')) || !directoryIdentity(join(meta, 'refs')) ||
        !directoryIdentity(join(meta, 'refs', 'heads')) || readdirSync(join(meta, 'refs', 'heads')).length ||
        readdirSync(join(meta, 'objects'), { withFileTypes: true }).some(entry => entry.isSymbolicLink())) return;
    const prefix = 'refs/heads/';
    const ref = (await run(root, ['symbolic-ref', '--no-recurse', 'HEAD'])).trim();
    if (!ref.startsWith(prefix) || /[\p{Cc}\p{Cf}]/u.test(ref) ||
        (await run(root, ['for-each-ref', '--count=1', '--format=%(refname)'])).trim()) return;
    return ref.slice(prefix.length) || undefined;
  } catch { return; }
}

/** No add, checkout, signing, hook, or remote. Publish only by creating the exact
 * reviewed ref. If somebody has written it in the meantime, Git refuses. */
export async function saveEmptyProject(root: string, branch: string, check: () => void) {
  async function verify() {
    if (await emptyProjectBranch(root) !== branch) throw new SetupError('changed');
    check();
  }
  await verify();
  const identity = ['-c', 'user.name=Branchloom', '-c', 'user.email=local@branchloom.invalid'];
  const tree = (await run(root, ['hash-object', '-t', 'tree', '-w', '--stdin'], Buffer.alloc(0))).trim();
  const commit = (await run(root, [...identity, 'commit-tree', '--no-gpg-sign', tree, '-m', 'Initial local snapshot'])).trim();
  await verify();
  await run(root, [...identity, 'update-ref', '--no-deref', 'refs/heads/' + branch, commit, '0'.repeat(commit.length)]);
  if ((await run(root, ['rev-parse', '--verify', 'HEAD^{commit}'])).trim() !== commit) throw new SetupError('changed');
}

function directoryIdentity(path: string): string | null {
  try {
    const stat = lstatSync(path, { bigint: true });
    if (!stat.isDirectory() || relative(path, realpathSync.native(path))) return null;
    return [stat.dev, stat.ino, stat.birthtimeNs].join('.');
  } catch { return null; }
}

export async function localSnapshot(root: string, apply?: { digest: string; check: () => void }) {
  if (dirname(root) === root || !relative(homedir(), root)) throw new SetupError('access');
  await access(root, constants.R_OK | constants.W_OK);
  // A preview never writes to the project. Publication needs a rename on its own volume.
  // Keep the prefix short. Git for Windows opens .git/config before applying core.longpaths.
  const scratch = await mkdtemp(join(apply ? root : realpathSync.native(tmpdir()), '.bl-git-'));
  const identity = directoryIdentity(scratch), metadata = join(scratch, '.git');
  if (!identity) throw new SetupError('changed');
  let gitIdentity: string | null = null, published = false;
  const checkScratch = () => {
    if (directoryIdentity(scratch) !== identity || !gitIdentity || directoryIdentity(metadata) !== gitIdentity) throw new SetupError('changed');
  };
  try {
    await mkdir(metadata);
    gitIdentity = directoryIdentity(metadata);
    checkScratch();
    await run(scratch, ['init', '-q', '--template=', '-b', 'main']);
    checkScratch();
    const { files, excluded, local, digest } = await inspect(root, scratch);
    if (apply) {
      if (apply.digest !== digest) throw new SetupError('changed');
      checkScratch();
      await firstCommit(scratch, files, local);
      apply.check();
      checkScratch();
      if (lstatSync(join(root, '.git'), { throwIfNoEntry: false })) throw new SetupError('changed');
      renameSync(metadata, join(root, '.git'));
      published = true;
    }
    return { included: files.map(file => file.name), excluded, digest };
  } finally {
    // A replacement is neither ours to publish nor ours to delete.
    if (directoryIdentity(scratch) === identity && (published ? !lstatSync(metadata, { throwIfNoEntry: false }) : gitIdentity && directoryIdentity(metadata) === gitIdentity)) {
      await rm(scratch, { recursive: true, force: true, maxRetries: 3 });
    }
  }
}
