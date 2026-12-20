import { spawnSync } from 'node:child_process';
import { realpathSync } from 'node:fs';
import type { TeamMemberRunSummary } from './team-workspace';
import type { TeamRemoteClient } from './team-remote-client';
import type { StudioAPI } from '../shared/types';
import { localMemberWorktreePath } from './team-member-device';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const HASH = /^[0-9a-f]{40,64}$/i;
const MAX_PATHS = 100;
const MAX_COMMITS = 20;

export interface TeamMemberResultPreview {
  runId: string;
  cardId: string;
  baseCommit: string;
  headCommit: string;
  branch: string | null;
  commitCount: number;
  commits: Array<{ hash: string; subject: string }>;
  commitsTruncated: boolean;
  changedPaths: string[];
  pathsTruncated: boolean;
  blockers: string[];
  /** Git shape only. Content scanning and explicit authorization are still required before transfer. */
  eligibleForContentReview: boolean;
}

function git(cwd: string, args: string[], allowNonzero = false): { status: number; output: string } {
  const result = spawnSync('git', ['-c', 'core.fsmonitor=false', ...args], {
    cwd, encoding: 'utf8', timeout: 30_000, maxBuffer: 1024 * 1024,
    windowsHide: true, env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_OPTIONAL_LOCKS: '0', GIT_NO_REPLACE_OBJECTS: '1' },
  });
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

/**
 * Inspect the exact local worktree for a coordinator run. This makes no Git writes
 * and does not send the result to the coordinator or certify its contents safe.
 */
export function previewTeamMemberResult(input: {
  run: TeamMemberRunSummary; worktreeBase: string;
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

  const headCommit = git(path, ['rev-parse', '--verify', 'HEAD']).output.trim();
  if (!HASH.test(headCommit)) throw new Error('Member result has no readable Git HEAD.');
  const blockers: string[] = [];
  const base = git(path, ['rev-parse', '--verify', `${run.baseCommit}^{commit}`], true);
  const baseAvailable = base.status === 0 && base.output.trim().toLowerCase() === run.baseCommit.toLowerCase();
  if (!baseAvailable) blockers.push('The reserved Git base is unavailable.');
  if (baseAvailable && git(path, ['merge-base', '--is-ancestor', run.baseCommit, headCommit], true).status !== 0) {
    blockers.push('The result does not descend from the reserved Git base.');
  }
  const branchResult = git(path, ['symbolic-ref', '--quiet', '--short', 'HEAD'], true);
  const branch = branchResult.status === 0 ? branchResult.output.trim() : null;
  if (branch !== `branchloom/member-${run.id}`) blockers.push('The worktree is no longer on its run branch.');
  if (git(path, ['status', '--porcelain=v1', '-z', '--untracked-files=all']).output.length > 0) {
    blockers.push('Commit or remove local staged, unstaged and untracked changes before sharing.');
  }
  const treeEntries = git(path, ['ls-tree', '-r', 'HEAD']).output.split('\n');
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
    const count = Number(git(path, ['rev-list', '--count', `${run.baseCommit}..${headCommit}`, '--']).output.trim());
    if (!Number.isSafeInteger(count) || count < 0) throw new Error('Could not count member commits.');
    commitCount = count;
    const lines = git(path, ['log', '--format=%H%x09%s', '-n', String(MAX_COMMITS),
      `${run.baseCommit}..${headCommit}`, '--']).output.trimEnd().split('\n').filter(Boolean);
    commits = lines.map((line) => {
      const split = line.indexOf('\t');
      const hash = line.slice(0, split);
      if (split < 0 || !HASH.test(hash)) throw new Error('Member commit list is invalid.');
      return { hash, subject: safeDisplay(line.slice(split + 1), 180) };
    });
    const rawPaths = git(path, ['diff', '--no-ext-diff', '--no-textconv', '--no-renames',
      '--name-only', '-z', run.baseCommit, headCommit, '--']).output.split('\0').filter(Boolean);
    pathsTruncated = rawPaths.length > MAX_PATHS;
    changedPaths = rawPaths.slice(0, MAX_PATHS).map((value) => value.replaceAll('\\', '/'));
    if (pathsTruncated) blockers.push('The result changes too many files for this preview.');
    if (changedPaths.some((value) => !value || value.length > 300 || value.startsWith('/') ||
      /^[a-z]:/i.test(value) || /[\x00-\x1f\x7f]/.test(value) ||
      value.split('/').some((part) => !part || part === '.' || part === '..'))) {
      blockers.push('The result contains an unsafe or oversized path.');
    }
    if (changedPaths.some(sensitivePath)) blockers.push('The result includes a file name that may contain credentials.');
  }
  if (commitCount === 0) blockers.push('The result has no commits after the reserved Git base.');
  else if (changedPaths.length === 0) blockers.push('The committed result does not change any files.');
  return { runId: run.id, cardId: run.cardId, baseCommit: run.baseCommit, headCommit, branch,
    commitCount, commits, commitsTruncated: commitCount > MAX_COMMITS,
    changedPaths, pathsTruncated, blockers, eligibleForContentReview: blockers.length === 0 };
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
    Promise<TeamMemberRunSummary | null>;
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
  return previewTeamMemberResult({ run, worktreeBase: input.worktreeBase });
}
