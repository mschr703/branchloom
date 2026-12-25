import { createHash, randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { createReadStream, existsSync, lstatSync, mkdirSync, mkdtempSync, realpathSync, rmdirSync, statSync, unlinkSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, resolve } from 'node:path';
import type { TeamMemberRunSummary } from './team-workspace';
import { localMemberWorktreePath } from './team-member-device';
import { previewTeamMemberResult } from './team-member-result-preview';
import { containsKnownCredential, scanTeamMemberCommittedContent } from './team-member-content-scan';
import { contentRefusal } from './team-member-content-refusal';

const HASH = /^[0-9a-f]{40,64}$/i;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const MAX_BUNDLE_BYTES = 32 * 1024 * 1024;
const MAX_METADATA_BYTES = 512 * 1024;

export interface MemberTransferManifest {
  protocolVersion: 1;
  transferId: string;
  workspaceId: string;
  projectId: string;
  cardId: string;
  runId: string;
  memberId: string;
  deviceId: string;
  baseCommit: string;
  headCommit: string;
  bundleBytes: number;
  bundleSha256: string;
  changedPaths: string[];
  createdAt: string;
}

export interface PreparedMemberBundle {
  manifest: MemberTransferManifest;
  /** Private local app-data path. Never add this path to a coordinator request or UI response. */
  bundlePath: string;
}

function git(cwd: string, args: string[], maxBuffer = MAX_METADATA_BYTES): string {
  const result = spawnSync('git', ['-c', 'core.fsmonitor=false', ...args], {
    cwd, encoding: 'utf8', timeout: 60_000, maxBuffer, windowsHide: true,
    env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_OPTIONAL_LOCKS: '0',
      GIT_NO_REPLACE_OBJECTS: '1' },
  });
  if (result.error || result.status !== 0 || typeof result.stdout !== 'string') {
    throw new Error('Could not prepare the local member result.');
  }
  return result.stdout;
}

async function sha256(path: string): Promise<string> {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest('hex');
}

/**
 * Build an isolated, bounded bundle after a caller has explicitly requested
 * sharing and checked the member's current coordinator identity/permission.
 * This function does not upload, import, merge, push or authorize a transfer.
 */
export async function prepareTeamMemberBundle(input: {
  run: TeamMemberRunSummary;
  worktreeBase: string;
  appDataDirectory: string;
  /** The HEAD the member inspected before choosing to share. */
  confirmedHeadCommit: string;
}): Promise<PreparedMemberBundle> {
  if (!input || !input.run ||
      ![input.run.id, input.run.workspaceId, input.run.projectId, input.run.cardId,
        input.run.actorId, input.run.deviceId].every((id) => typeof id === 'string' && UUID.test(id)) ||
      !HASH.test(input.confirmedHeadCommit) ||
      !isAbsolute(input.appDataDirectory) || !isAbsolute(input.worktreeBase)) {
    throw new Error('Invalid member bundle target.');
  }
  // The package directory must be the same private app profile that owns worktreeBase.
  const appData = realpathSync.native(resolve(input.appDataDirectory));
  const worktreeParent = realpathSync.native(resolve(dirname(input.worktreeBase)));
  const compare = (path: string) => process.platform === 'win32' ? path.toLowerCase() : path;
  if (compare(appData) !== compare(worktreeParent)) throw new Error('Bundle output is outside the member app profile.');

  const before = previewTeamMemberResult({ run: input.run, worktreeBase: input.worktreeBase });
  if (!before.eligibleForContentReview || before.open || before.headCommit !== input.confirmedHeadCommit) {
    throw new Error('The local member result changed or is not ready to share.');
  }
  const worktreePath = localMemberWorktreePath(input.worktreeBase, input.run.projectId, input.run.id);
  if (!worktreePath) throw new Error('The member worktree is unavailable.');
  const scan = scanTeamMemberCommittedContent({
    worktreePath, baseCommit: before.baseCommit, headCommit: before.headCommit,
  });
  if (!scan.allowed) throw contentRefusal(scan.blockers);
  const commitMetadata = git(worktreePath, ['log', '--format=%B%x00%an%x00%ae%x00%cn%x00%ce%x00',
    `${before.baseCommit}..${before.headCommit}`, '--']);
  if (containsKnownCredential(commitMetadata)) {
    throw new Error('A commit message or identity contains a value that blocks sharing.');
  }

  const packageDirectory = join(appData, 'team-member-bundles');
  if (existsSync(packageDirectory) && !lstatSync(packageDirectory).isDirectory()) {
    throw new Error('The local bundle directory is unavailable.');
  }
  mkdirSync(packageDirectory, { recursive: true, mode: 0o700 });
  if (lstatSync(packageDirectory).isSymbolicLink() ||
      compare(realpathSync.native(packageDirectory)) !== compare(resolve(packageDirectory))) {
    throw new Error('The local bundle directory is unsafe.');
  }
  const temporaryDirectory = mkdtempSync(join(packageDirectory, 'bundle-'));
  const bundlePath = join(temporaryDirectory, 'result.bundle');
  const expectedRef = `refs/heads/branchloom/member-${input.run.id}`;
  try {
    git(worktreePath, ['bundle', 'create', bundlePath, expectedRef, `^${before.baseCommit}`]);
    const heads = git(worktreePath, ['bundle', 'list-heads', bundlePath]).trimEnd().split('\n').filter(Boolean);
    if (heads.length !== 1 || heads[0] !== `${before.headCommit} ${expectedRef}`) {
      throw new Error('The prepared bundle does not have the expected single head.');
    }
    git(worktreePath, ['bundle', 'verify', bundlePath]);
    const size = statSync(bundlePath).size;
    if (!Number.isSafeInteger(size) || size < 1 || size > MAX_BUNDLE_BYTES) {
      throw new Error('The member result bundle exceeds the transfer limit.');
    }
    const after = previewTeamMemberResult({ run: input.run, worktreeBase: input.worktreeBase });
    if (!after.eligibleForContentReview || after.open || after.headCommit !== before.headCommit ||
        after.baseCommit !== before.baseCommit) {
      throw new Error('The local member result changed while preparing the bundle.');
    }
    const manifest: MemberTransferManifest = {
      protocolVersion: 1, transferId: randomUUID(), workspaceId: input.run.workspaceId,
      projectId: input.run.projectId, cardId: input.run.cardId, runId: input.run.id,
      memberId: input.run.actorId, deviceId: input.run.deviceId,
      baseCommit: before.baseCommit, headCommit: before.headCommit, bundleBytes: size,
      bundleSha256: await sha256(bundlePath), changedPaths: before.changedPaths,
      createdAt: new Date().toISOString(),
    };
    return { manifest, bundlePath };
  } catch (error) {
    if (existsSync(bundlePath)) unlinkSync(bundlePath);
    rmdirSync(temporaryDirectory);
    throw error;
  }
}

/** Remove only one package created in this app profile, after cancel or a verified receipt. */
export function discardPreparedMemberBundle(input: { appDataDirectory: string; bundlePath: string }): void {
  if (!input || !isAbsolute(input.appDataDirectory) || !isAbsolute(input.bundlePath)) {
    throw new Error('Invalid member bundle cleanup target.');
  }
  const root = realpathSync.native(resolve(input.appDataDirectory));
  const packageDirectory = join(root, 'team-member-bundles');
  const temporaryDirectory = dirname(input.bundlePath);
  const compare = (path: string) => process.platform === 'win32' ? path.toLowerCase() : path;
  if (basename(input.bundlePath) !== 'result.bundle' ||
      !/^bundle-[A-Za-z0-9_-]+$/.test(basename(temporaryDirectory)) ||
      compare(resolve(dirname(temporaryDirectory))) !== compare(resolve(packageDirectory)) ||
      !existsSync(input.bundlePath) || lstatSync(input.bundlePath).isSymbolicLink() ||
      compare(realpathSync.native(temporaryDirectory)) !== compare(resolve(temporaryDirectory))) {
    throw new Error('Member bundle cleanup target is unavailable or unsafe.');
  }
  unlinkSync(input.bundlePath);
  rmdirSync(temporaryDirectory);
}
