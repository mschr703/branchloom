import { gitPathOptions, requireCompleteGitPaths } from './git-long-paths';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { existsSync, realpathSync } from 'node:fs';
import { basename, isAbsolute } from 'node:path';
import type { TeamMemberRunSummary } from './team-workspace';
import type { TeamRemoteClient } from './team-remote-client';
import type { StudioAPI } from '../shared/types';
import { MAX_NEW_FILES } from './diff-review';
import { withFolderTree } from './folder-tree';
import { memberGitEnvironment } from './team-member-content-scan';
import { disabledHooks, localGitEnvironment } from './worktree-inspection';
import { localMemberWorktreePath } from './team-member-device';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const HASH = /^[0-9a-f]{40,64}$/i;
const MAX_PATHS = 100;
const MAX_COMMITS = 20;

export interface TeamMemberResultPreview {
  ownerCorrection?: TeamMemberRunSummary['ownerCorrection'];
  earlierCorrection?: true;
  runId: string;
  cardId: string;
  baseCommit: string;
  headCommit: string;
  branch: string | null;
  commitCount: number;
  commits: Array<{ hash: string; subject: string }>;
  commitsTruncated: boolean;
  /** With the open files. */
  changedPaths: string[];
  pathsTruncated: boolean;
  /** Files without a commit, because many agents may not make one. Branchloom saves them before sharing. `seen` names exactly this state. */
  open?: { paths: string[]; more: boolean; seen: string };
  blockers: string[];
  /** Git shape only. Content scanning and explicit authorization are still required before transfer. */
  eligibleForContentReview: boolean;
  /** Local review only. Never replace the run's original report or put this in the bundle. */
  fileReview?: { state: 'hidden' | 'none' | 'empty' }
    | { state: 'changed'; before: number; added: string[]; removed: string[]; token: string };
}

/** A file-set confirmation travels alongside the exact HEAD/tree or the exact saved transfer ID. */
type LocalResult = Pick<TeamMemberRunSummary, 'id' | 'workspaceId' | 'projectId' | 'cardId' | 'deviceId' | 'actorId' |
  'baseCommit' | 'changedPaths' | 'codeHidden' | 'state' | 'exitCode' | 'earlierCorrection' | 'ownerCorrection'>;

export function memberFileReview(run: LocalResult, paths: string[]): TeamMemberResultPreview['fileReview'] {
  if (run.codeHidden || !Array.isArray(run.changedPaths)) return { state: 'hidden' };
  if (!run.changedPaths.length) return { state: 'none' };
  if (!paths.length) return { state: 'empty' };
  const before = [...run.changedPaths].sort(), after = [...paths].sort();
  const added = after.filter(path => !before.includes(path)), removed = before.filter(path => !after.includes(path));
  if (!added.length && !removed.length) return;
  const token = createHash('sha256').update(JSON.stringify([run.workspaceId, run.projectId, run.cardId,
    run.id, run.actorId, run.deviceId, run.baseCommit, before, after])).digest('hex');
  return { state: 'changed', before: before.length, added, removed, token };
}

function git(cwd: string, args: string[], allowNonzero = false): { status: number; output: string } {
  // Worktree reads need the same conversion and exclude rules as checkout.
  // Committed content and the transfer itself stay isolated from user settings.
  const workingFiles = args[0] === 'status' || args[0] === 'ls-files';
  const result = spawnSync('git', [...gitPathOptions, '-c', 'core.fsmonitor=false', '-c', disabledHooks, ...args], {
    cwd, encoding: 'utf8', timeout: 30_000, maxBuffer: 1024 * 1024,
    windowsHide: true, env: workingFiles ? localGitEnvironment() : memberGitEnvironment(),
  });
  requireCompleteGitPaths(args, result.stderr);
  if (result.error || result.status === null || (!allowNonzero && result.status !== 0)) {
    throw new Error('Could not inspect the local member result.');
  }
  return { status: result.status, output: result.stdout };
}

function safeDisplay(value: string, maxLength: number): string {
  return value.replace(/[\x00-\x1f\x7f]/g, ' ').trim().slice(0, maxLength);
}

function sensitivePath(path: string): boolean {
  return path.split('/').some((part) =>
    /^(?:\.env(?:\..*)?|.*\.(?:pem|key|p12|pfx)|credentials(?:\..*)?)$/i.test(part));
}

const TOO_MANY_FILES = 'The result changes too many files for this preview.';
const CHANGED_PATHS = ['diff', '--no-ext-diff', '--no-textconv', '--no-renames', '--name-only', '-z'];
const GIT_OPERATIONS = ['MERGE_HEAD', 'CHERRY_PICK_HEAD', 'REVERT_HEAD', 'rebase-merge', 'rebase-apply', 'index.lock'];
const OPERATION_PATHS = ['rev-parse', '--path-format=absolute', ...GIT_OPERATIONS.flatMap(name => ['--git-path', name])];

/** Everything in the folder as one tree. Saving the open files makes a commit with exactly this one. */
interface FolderState { tree: string; entries: string; changed: string[]; open: string[] }
/** Otherwise the reason why a person has to look at the folder first. */
function folderState(path: string, base: string | null): FolderState | string {
  // Resolve the markers in this worktree, keeping spaces intact. Reject ambiguous line breaks or missing paths.
  const operations = git(path, OPERATION_PATHS).output.split(/\r?\n/);
  if (operations.pop() !== '' || operations.length !== GIT_OPERATIONS.length ||
    operations.some((file, i) => !isAbsolute(file) || /[\0\r]/.test(file) || basename(file) !== GIT_OPERATIONS[i])) {
    throw new Error('Could not inspect the local member result.');
  }
  if (operations.some(file => existsSync(file))) {
    return 'A merge or another Git operation is still open in this folder. Finish or cancel it before sharing.';
  }
  const added = git(path, ['ls-files', '--others', '--exclude-standard', '-z'], true);
  // The final NUL terminates the last name. It isn't another file.
  const untracked = added.output.split('\0', MAX_NEW_FILES + 2);
  if (added.status !== 0 || untracked.pop() !== '' || untracked.length > MAX_NEW_FILES) return TOO_MANY_FILES;
  try {
    return withFolderTree(path, (tree, read) => {
      const names = (from: string) => read([...CHANGED_PATHS, from, tree, '--'], 1024 * 1024).split('\0').filter(Boolean);
      return { tree, entries: read(['ls-tree', '-r', tree], 8 * 1024 * 1024), changed: base ? names(base) : [], open: names('HEAD') };
    });
  } catch { return 'Commit or remove local staged, unstaged and untracked changes before sharing.'; }
}

/**
 * Inspect the exact local worktree for a coordinator run. This makes no Git writes
 * and does not send the result to the coordinator or certify its contents safe.
 */
export function previewTeamMemberResult(input: {
  run: LocalResult; worktreeBase: string;
}): TeamMemberResultPreview {
  const { run } = input;
  if (!run || ![run.id, run.projectId, run.cardId].every((id) => typeof id === 'string' && UUID.test(id)) ||
    typeof run.baseCommit !== 'string' || !HASH.test(run.baseCommit)) {
    throw new Error('Invalid member run for local preview.');
  }
  const path = localMemberWorktreePath(input.worktreeBase, run.projectId, run.id);
  if (!path) throw new Error('The member run worktree is unavailable on this device.');
  const root = realpathSync.native(git(path, ['rev-parse', '--show-toplevel']).output.trim());
  const actualRoot = process.platform === 'win32' ? root.toLowerCase() : root;
  const expectedRoot = process.platform === 'win32' ? path.toLowerCase() : path;
  if (actualRoot !== expectedRoot) throw new Error('Member result path is not its Git worktree root.');

  // One status snapshot supplies both the branch and its exact commit. Read headers only
  // before the first path record, as either side of a rename may look like a header.
  const status = git(path, ['status', '--porcelain=v2', '--branch', '--no-ahead-behind', '-z', '--untracked-files=all']);
  let headCommit = '', branch: string | null = null, dirty = false;
  for (const line of status.output.split('\0')) {
    if (!line.startsWith('# ')) { dirty = !!line; break; }
    if (line.startsWith('# branch.oid ')) headCommit = line.slice('# branch.oid '.length);
    if (line.startsWith('# branch.head ')) branch = line.slice('# branch.head '.length);
  }
  if (branch === '(detached)') branch = null;
  if (!HASH.test(headCommit)) throw new Error('Member result has no readable Git HEAD.');
  const blockers: string[] = [];
  const base = git(path, ['rev-parse', '--verify', `${run.baseCommit}^{commit}`], true);
  const baseAvailable = base.status === 0 && base.output.trim().toLowerCase() === run.baseCommit.toLowerCase();
  if (!baseAvailable) blockers.push('The reserved Git base is unavailable.');
  if (baseAvailable && git(path, ['merge-base', '--is-ancestor', run.baseCommit, headCommit], true).status !== 0) {
    blockers.push('The result does not descend from the reserved Git base.');
  }
  if (branch !== `branchloom/member-${run.id}`) blockers.push('The worktree is no longer on its run branch.');
  let folder: FolderState | null = null;
  if (dirty) {
    const state = folderState(path, baseAvailable ? run.baseCommit : null);
    if (typeof state === 'string') blockers.push(state);
    // Only the notes of Git are behind. The last commit already holds the same files.
    else if (state.open.length) folder = state;
  }
  // The last commit travels along, even if the open files already replace what it holds.
  const treeEntries = `${git(path, ['ls-tree', '-r', headCommit]).output}\n${folder?.entries ?? ''}`.split('\n');
  if (treeEntries.some((line) => line.startsWith('160000 '))) {
    blockers.push('Submodules are not supported for member result transfer.');
  }
  if (treeEntries.some((line) => line.startsWith('120000 '))) {
    blockers.push('Symbolic links are not supported for member result transfer.');
  }
  if (run.state !== 'succeeded' || run.exitCode !== 0) {
    blockers.push('The coordinator has not confirmed a successful member run.');
  }

  let commitCount = 0;
  let commits: TeamMemberResultPreview['commits'] = [];
  let changedPaths: string[] = [];
  let pathsTruncated = false;
  if (baseAvailable && !blockers.some((item) => item.startsWith('The result does not descend'))) {
    const range = `${run.baseCommit}..${headCommit}`;
    const lines = git(path, ['log', '--format=%H%x09%s', '-n', String(MAX_COMMITS + 1), range, '--'])
      .output.split(/\r?\n/).filter(Boolean); // A final tab separates the hash from an empty subject.
    commitCount = lines.length <= MAX_COMMITS ? lines.length :
      Number(git(path, ['rev-list', '--count', range, '--']).output.trim());
    if (!Number.isSafeInteger(commitCount) || commitCount < lines.length) throw new Error('Could not count member commits.');
    commits = lines.slice(0, MAX_COMMITS).map((line) => {
      const split = line.indexOf('\t');
      const hash = line.slice(0, split);
      if (split < 0 || !HASH.test(hash)) throw new Error('Member commit list is invalid.');
      return { hash, subject: safeDisplay(line.slice(split + 1), 180) };
    });
    const rawPaths = folder?.changed ?? git(path, [...CHANGED_PATHS, run.baseCommit, headCommit, '--']).output.split('\0').filter(Boolean);
    pathsTruncated = rawPaths.length > MAX_PATHS;
    changedPaths = rawPaths.slice(0, MAX_PATHS).map((value) => value.replaceAll('\\', '/'));
    if (pathsTruncated && !blockers.includes(TOO_MANY_FILES)) blockers.push(TOO_MANY_FILES);
    if (changedPaths.some((value) => !value || value.length > 300 || value.startsWith('/') ||
      /^[a-z]:/i.test(value) || /[\x00-\x1f\x7f]/.test(value) ||
      value.split('/').some((part) => !part || part === '.' || part === '..'))) {
      blockers.push('The result contains an unsafe or oversized path.');
    }
    if (changedPaths.some(sensitivePath)) blockers.push('The result includes a file name that may contain credentials.');
  }
  if (commitCount === 0 && !folder) blockers.push('The result has no commits after the reserved Git base.');
  else if (changedPaths.length === 0) blockers.push('The committed result does not change any files.');
  return { runId: run.id, cardId: run.cardId, baseCommit: run.baseCommit, headCommit, branch,
    commitCount, commits, commitsTruncated: commitCount > MAX_COMMITS,
    changedPaths, pathsTruncated, ...(folder && { open: { paths: folder.open.slice(0, MAX_PATHS), more: folder.open.length > MAX_PATHS, seen: folder.tree } }), blockers, eligibleForContentReview: blockers.length === 0 };
}

/** Pin the connected profile across the coordinator read. The renderer never supplies a device or a path. */
export async function previewConnectedTeamResult(remote: Pick<TeamRemoteClient, 'checkoutSession' | 'memberRunForCard'>,
  deviceId: string, worktreeBase: string, input: Parameters<StudioAPI['previewTeamMemberResult']>[0]) {
  if (!input || typeof input !== 'object') throw new Error('Invalid member result preview target.');
  const { workspaceId, projectId, cardId, runId, expectedMemberId } = input;
  const session = await remote.checkoutSession(workspaceId);
  if (expectedMemberId !== undefined && session.memberId !== expectedMemberId)
    throw new Error('Team account changed before the request was sent.');
  return previewOwnTeamMemberResult({ workspaceId, projectId, cardId, runId, memberId: session.memberId, deviceId, worktreeBase,
    readRun: async target => {
      const run = await remote.memberRunForCard(target, session);
      await remote.checkoutSession(workspaceId, session);
      return run;
    } });
}

/** Resolve a coordinator-confirmed run before inspecting this member's local worktree. */
export async function previewOwnTeamMemberResult(input: {
  workspaceId: string; projectId: string; cardId: string; runId: string;
  memberId: string; deviceId: string; worktreeBase: string;
  readRun: (target: { workspaceId: string; projectId: string; cardId: string }) =>
    Promise<LocalResult | null>;
}): Promise<TeamMemberResultPreview> {
  if (![input.workspaceId, input.projectId, input.cardId, input.runId,
    input.memberId, input.deviceId].every((id) => typeof id === 'string' && UUID.test(id))) {
    throw new Error('Invalid member result preview target.');
  }
  const run = await input.readRun({ workspaceId: input.workspaceId, projectId: input.projectId,
    cardId: input.cardId });
  if (!run || run.id !== input.runId || run.workspaceId !== input.workspaceId ||
    run.projectId !== input.projectId || run.cardId !== input.cardId ||
    run.actorId !== input.memberId || run.deviceId !== input.deviceId) {
    throw new Error('This member result is unavailable on this device.');
  }
  if (run.state !== 'succeeded' || run.exitCode !== 0) {
    throw new Error('The coordinator has not confirmed a successful member run.');
  }
  const preview = previewTeamMemberResult({ run, worktreeBase: input.worktreeBase });
  const review = memberFileReview(run, preview.changedPaths);
  return { ...preview, ...(review && { fileReview: review }), ...(run.ownerCorrection && { ownerCorrection: run.ownerCorrection }),
    ...(run.earlierCorrection && { earlierCorrection: true as const }) };
}
