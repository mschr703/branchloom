import { execFile, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream, lstatSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { promisify } from 'node:util';
import type { ReworkPoints } from '../shared/design-review';
import { TEAM_REWORK_MESSAGES } from '../shared/team-card-check';
import { copyGitIndex } from './git-index-copy';
import { shareableTeamMemberPath } from './team-member-changes';
import { disabledHooks, gitOptions, localGitEnvironment, names } from './worktree-inspection';

const execFileAsync = promisify(execFile);
const DEADLINE_MS = 60_000;
export const REWORK_BASE_MOVED = TEAM_REWORK_MESSAGES.moved;

/** The folder of an earlier run on this device and the commit that run began with. A card with a base of its own does not depend on what is checked out. */
export interface EarlierWork { folder: string; base: string; ownBase: boolean }
export interface TeamAnswer { question: string; text: string }
/** Points of a review for the run that corrects them. Only the app itself supplies this, never a renderer or the team server. */
export interface MemberRework {
  points: ReworkPoints[]; runId: string; from: EarlierWork;
  /** The run stopped with a question. Then it goes on with its task instead of correcting points. */
  answer?: TeamAnswer;
  /** The commit the team server would begin with now. Work in an own repository begins with the one confirmed there. */
  now?: string;
  claimed?: (runId: string) => void;
}
/** `tree` also holds what was not committed. Only a clean start can prove new lines relative to HEAD. */
export interface PackedWork { head: string; tree: string; clean: boolean }

const git = async (cwd: string, args: string[], environment: Record<string, string> = {}) => (await execFileAsync('git', ['-c', disabledHooks, '-c', 'core.fsmonitor=false', ...(process.platform === 'win32' ? ['-c', 'core.longpaths=true'] : []), ...args], {
  cwd, encoding: 'utf8', timeout: DEADLINE_MS, maxBuffer: 8 * 1024 * 1024, windowsHide: true, env: { ...localGitEnvironment(), ...environment },
})).stdout.trim();
const repository = async (cwd: string) => realpath(await git(cwd, ['rev-parse', '--path-format=absolute', '--git-common-dir']));

/** Before anything is reserved, because a start that is called off would hide the review. The earlier folder is only read. */
export async function packEarlierWork(root: string, { folder, base, ownBase }: EarlierWork): Promise<PackedWork> {
  const home = await mkdtemp(join(tmpdir(), 'branchloom-rework-'));
  try {
    const head = await git(folder, ['rev-parse', '--verify', 'HEAD']);
    if (relative(await repository(root), await repository(folder)) || (!ownBase && await git(root, ['rev-parse', '--verify', 'HEAD']) !== base)) throw new Error(REWORK_BASE_MOVED);
    await git(folder, ['merge-base', '--is-ancestor', base, head]);
    // An index of its own, so nothing is staged in the earlier folder.
    const index = { GIT_INDEX_FILE: join(home, 'index') };
    copyGitIndex(await git(folder, ['rev-parse', '--path-format=absolute', '--git-path', 'index']), index.GIT_INDEX_FILE);
    await git(folder, ['add', '--sparse', '-A', '--', ':/'], index);
    const [tree, committed] = await Promise.all([git(folder, ['write-tree'], index),
      git(folder, ['rev-parse', '--verify', head + '^{tree}']).catch(() => null)]);
    return { head, tree, clean: tree === committed };
  } catch { throw new Error(REWORK_BASE_MOVED); } finally { await rm(home, { recursive: true, force: true, maxRetries: 5 }); }
}

/** Into the new, still untouched folder of this run. What was open there is open here. */
export async function unpackEarlierWork(folder: string, { head, tree }: PackedWork): Promise<void> {
  await git(folder, ['reset', '-q', '--hard', head]);
  await git(folder, ['read-tree', '-m', '-u', head, tree]);
  await git(folder, ['reset', '-q']);
}

export class MissingLfsObject extends Error {
  constructor(file: string) {
    super(shareableTeamMemberPath(file) === file && !/[\p{Cc}\p{Cf}„“]/u.test(file)
      ? `Für „${file}“ liegt nur der Git-LFS-Verweis vor. Lade die Datei im Projekt und versuche es erneut.`
      : 'Git LFS hat nur einen Verweis geliefert. Lade die fehlende Datei im Projekt und versuche es erneut.');
  }
}

type Materialized = Map<string, { blob: string; original: string; current: () => boolean }>;
const lfsPath = ':(attr:filter=lfs)';

/** With clean filters disabled Git can see a freshly expanded LFS object as modified.
 * Hash just those candidates, asynchronously before the claim. Only a canonical pointer
 * in the confirmed tree can authorize the exact bytes. Never invoke a filter to check it. */
export async function materializedWork(cwd: string, head: string, stop?: AbortSignal): Promise<Materialized> {
  const files: Materialized = new Map(), root = realpathSync.native(cwd);
  const deadline = AbortSignal.timeout(DEADLINE_MS), signal = stop ? AbortSignal.any([deadline, stop]) : deadline;
  const { stdout, stderr } = await execFileAsync('git', [...gitOptions, '-c', 'core.longpaths=true',
    'ls-files', '-z', '--cached', '--others', '--exclude-standard', '--', lfsPath], {
    cwd, signal, encoding: 'utf8', windowsHide: true, maxBuffer: 512 * 1024, env: localGitEnvironment(),
  });
  if (stderr.trim()) throw Error(REWORK_BASE_MOVED);
  const objectFormat = head.length === 64 ? 'sha256' : 'sha1';
  for (const name of new Set(names(stdout))) {
    if (name.includes('\\') || name.includes(':') || name.split('/').some(part => !part || part === '.' || part === '..')) throw Error(REWORK_BASE_MOVED);
    const path = join(root, name);
    const version = () => {
      const file = lstatSync(path, { bigint: true });
      if (!file.isFile() || file.nlink !== 1n || realpathSync.native(path) !== path) throw Error(REWORK_BASE_MOVED);
      return { size: file.size, stamp: [file.dev, file.ino, file.size, file.mtimeNs, file.ctimeNs].join('/') };
    };
    let before: ReturnType<typeof version>;
    try { before = version(); } catch (error) {
      // An absent entry must still be accounted for by sparse checkout or the packed tree.
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') continue;
      throw error;
    }
    const raw = createHash(objectFormat).update('blob ' + before.size + '\0');
    const hash = createHash('sha256');
    let size = 0, small = '';
    for await (const chunk of createReadStream(path, { signal })) {
      if (before.size < 1024n && size + chunk.length < 1024) small += chunk.toString('latin1');
      raw.update(chunk);
      hash.update(chunk);
      size += chunk.length;
    }
    if (BigInt(size) !== before.size) throw Error(REWORK_BASE_MOVED);
    // A clean checkout can still contain only a pointer if smudging was skipped.
    if (/^version https:\/\/(?:git-lfs|hawser)\.github\.com\/spec\/v1\r?\n/.test(small) &&
      /^oid sha256:[0-9a-f]{64}\r?$/m.test(small) && /^size [0-9]+\r?$/m.test(small)) throw new MissingLfsObject(name);
    const pointer = 'version https://git-lfs.github.com/spec/v1\noid sha256:' + hash.digest('hex') + '\nsize ' + size + '\n';
    const blob = createHash(objectFormat).update('blob ' + pointer.length + '\0' + pointer).digest('hex');
    files.set(name, { blob, original: raw.digest('hex'), current: () => version().stamp === before.stamp });
  }
  return files;
}

/** A file that Git reports as modified may only differ by LFS expansion. The
 * regular file mode and the complete index object name have to agree too. */
function expanded(line: string, files: Materialized): boolean {
  const match = /^1 [.AM]M N\.\.\. [0-7]{6} (100644|100755) \1 [a-f0-9]+ ([a-f0-9]{40}|[a-f0-9]{64}) (.+)$/s.exec(line);
  return !!match && files.get(match[3]!)?.blob === match[2];
}

/** Compare the new folder with the packed tree, including deliberately uncommitted changes.
 * Never add files to Git just to check them. Only the temporary index is populated. */
export function matchesEarlierWork(cwd: string, { head, tree }: { head: string; tree?: string }, files: Materialized = new Map()): boolean {
  const temp = mkdtempSync(join(tmpdir(), 'branchloom-rework-check-')), index = join(temp, 'index');
  const end = performance.now() + 3600;
  try {
    const env = localGitEnvironment();
    const read = (args: string[], staged = false) => {
      const timeout = Math.floor(end - performance.now());
      if (timeout <= 0) throw Error(REWORK_BASE_MOVED);
      const result = spawnSync('git', [...gitOptions, '-c', 'core.longpaths=true', '-c', 'core.splitIndex=false',
        '-c', 'core.sparseCheckout=false', '-c', 'core.ignoreStat=false', ...args], {
        cwd, encoding: 'utf8', timeout, maxBuffer: 512 * 1024, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
        env: staged ? { ...env, GIT_INDEX_FILE: index } : env,
      });
      if (result.error || result.status !== 0 || result.stderr.trim()) throw Error(REWORK_BASE_MOVED);
      return result.stdout;
    };
    // unpackEarlierWork resets the real index to HEAD. No new staging is authorized.
    if (tree) {
      read(['diff', '--cached', '--quiet', '--no-ext-diff', '--no-textconv', '--ignore-submodules=none', head, '--']);
      // Keep stat data from this checkout, including the age needed for same-size edits.
      // An empty index forces Git to open every file, even for a one-line correction.
      copyGitIndex(read(['rev-parse', '--path-format=absolute', '--git-path', 'index']).trim(), index);
      read(['read-tree', '-i', '-m', tree], true);
    }
    if (files.size) {
      // A filter can even leave an incorrect expansion with a clean stat cache.
      // Resolve the intended blobs in the comparison index, including reworked files.
      const objects = new Map<string, string>();
      for (const row of names(read(['ls-files', '--stage', '-z', '--', lfsPath], !!tree))) {
        const match = /^100(?:644|755) ([a-f0-9]+) 0\t(.+)$/s.exec(row);
        if (!match) return false;
        objects.set(match[2]!, match[1]!);
      }
      for (const [name, file] of files)
        if (objects.get(name) !== file.blob && objects.get(name) !== file.original) return false;
    }
    const rows = names(read(['status', '--porcelain=v2', '--branch', '--no-ahead-behind', '--no-renames',
      '--ignore-submodules=none', '--untracked-files=all', '--ignored', '-z'], !!tree));
    // Only staged differences between HEAD and the packed tree may appear. No changed,
    // missing, untracked or ignored file may differ from the packed tree on disk.
    return rows.includes('# branch.oid ' + head) && rows.every(line =>
      line.startsWith('# ') || (!!tree && /^1 [MADT]\. /.test(line)) ||
      ((!!tree || line.startsWith('1 .M ')) && expanded(line, files))) &&
      [...files.values()].every(file => file.current());
  } finally { rmSync(temp, { recursive: true, force: true, maxRetries: 2 }); }
}
