import { execFile } from 'node:child_process';
import { mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { promisify } from 'node:util';
import type { ReworkPoints } from '../shared/design-review';
import { TEAM_REWORK_MESSAGES } from '../shared/team-card-check';
import { copyGitIndex } from './git-index-copy';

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

const git = async (cwd: string, args: string[], environment: Record<string, string> = {}) => (await execFileAsync('git', ['-c', 'core.fsmonitor=false', ...(process.platform === 'win32' ? ['-c', 'core.longpaths=true'] : []), ...args], {
  cwd, encoding: 'utf8', timeout: DEADLINE_MS, maxBuffer: 8 * 1024 * 1024, windowsHide: true, env: { ...process.env, GIT_TERMINAL_PROMPT: '0', ...environment },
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
