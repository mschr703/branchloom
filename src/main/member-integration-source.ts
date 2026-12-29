import { gitPathOptions } from './git-long-paths';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { existsSync, lstatSync, readFileSync, readdirSync, realpathSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import type { MemberTransferReceipt } from './team-member-transfer-store';
import { TeamMemberTransferStore } from './team-member-transfer-store';
import { previewImportedTeamMemberReviewDiff } from './team-member-review-diff';
import type { TeamMemberReviewDiff } from './team-member-review-diff';
import { worktreeRepositoryKey } from './git-worktree';
import { changesBetween, moveForward, openFiles, overlap, overlapReason, projectStamp, undecided } from './open-project-files';
import type { StudioStore } from './store';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const COMMIT = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/i;
const sha = (value: string | Buffer): string => createHash('sha256').update(value).digest('hex');
const canon = (path: string): string => process.platform === 'win32' ? path.toLowerCase() : path;

export interface MemberIntegrationSource {
  transferId: string;
  manifestSha256: string;
  projectId: string;
  cardId: string;
  baseCommit: string;
  sourceHead: string;
  targetHead: string;
  targetBranch: string;
  targetPath: string;
  reviewPath: string;
  repositoryKey: string;
  previewToken: string;
  stamp: string;
}

function git(cwd: string, hooks: string, args: string[], allowNonzero = false): { status: number; output: string } {
  const result = spawnSync('git', [...gitPathOptions, '-c', 'core.fsmonitor=false', '-c', 'core.quotePath=false',
    '-c', `core.attributesFile=${process.platform === 'win32' ? 'NUL' : '/dev/null'}`,
    '-c', `core.hooksPath=${hooks}`, ...args], {
    cwd, encoding: 'utf8', windowsHide: true, timeout: 60_000, maxBuffer: 1024 * 1024,
    env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_OPTIONAL_LOCKS: '0',
      GIT_NO_REPLACE_OBJECTS: '1', GIT_CONFIG_NOSYSTEM: '1',
      GIT_CONFIG_GLOBAL: process.platform === 'win32' ? 'NUL' : '/dev/null' },
  });
  if (result.error || result.status === null || !Number.isInteger(result.status) ||
      (!allowNonzero && result.status !== 0)) throw new Error('Member integration Git state could not be verified.');
  return { status: result.status, output: result.stdout };
}

function safeHooksPath(store: StudioStore): string {
  const path = join(store.appDataDirectory, 'team-member-reviews', '.disabled-hooks');
  if (!existsSync(path) || lstatSync(path).isSymbolicLink() || !lstatSync(path).isDirectory() ||
      readdirSync(path).length !== 0) {
    throw new Error('The isolated review hooks directory is unavailable.');
  }
  return realpathSync.native(path);
}

function markerPresent(checkout: string, hooks: string): boolean {
  const rawDirectory = git(checkout, hooks, ['rev-parse', '--path-format=absolute', '--git-dir']).output.trim();
  const directory = isAbsolute(rawDirectory) ? rawDirectory : join(checkout, rawDirectory);
  return ['MERGE_HEAD', 'CHERRY_PICK_HEAD', 'REVERT_HEAD', 'rebase-merge', 'rebase-apply', 'index.lock']
    .some((marker) => existsSync(join(directory, marker)));
}

function pathPresentOrLinked(root: string, relativePath: string): boolean {
  const parts = relativePath.split('/');
  let current = root;
  for (const part of parts) {
    current = join(current, part);
    try {
      if (lstatSync(current).isSymbolicLink()) return true;
    } catch (error) {
      if (['ENOENT', 'ENOTDIR'].includes((error as NodeJS.ErrnoException).code ?? '')) return false;
      throw error;
    }
  }
  return true;
}

function blockGitAttributes(checkout: string, hooks: string): void {
  // Git checkout can execute a locally configured smudge filter when a
  // tracked .gitattributes file selects it. The first member source path is
  // deliberately conservative until per-driver sandboxing is available.
  const paths = git(checkout, hooks, ['ls-files', '-z', '--cached', '--', '.gitattributes',
    ':(glob)**/.gitattributes']).output.split('\0').filter(Boolean);
  const executableDriver = /(?:^|\s)(?:filter|merge)\s*=/im;
  for (const path of paths) {
    const file = join(checkout, path);
    // The owner may have deleted it for now. The rules that Git still has are asked for each path below.
    if (!existsSync(file)) continue;
    if (lstatSync(file).isSymbolicLink() || readFileSync(file).length > 64 * 1024 ||
        executableDriver.test(readFileSync(file, 'utf8'))) {
      throw new Error('Member integration does not accept Git filter or merge drivers.');
    }
  }
  const rawInfo = git(checkout, hooks, ['rev-parse', '--git-path', 'info/attributes']).output.trim();
  const info = isAbsolute(rawInfo) ? rawInfo : join(checkout, rawInfo);
  if (existsSync(info) && (lstatSync(info).isSymbolicLink() || readFileSync(info).length > 64 * 1024 ||
      executableDriver.test(readFileSync(info, 'utf8')))) {
    throw new Error('Member integration does not accept Git info/attributes drivers.');
  }
}

function blockActiveAttributeDrivers(checkout: string, hooks: string, paths: string[]): void {
  if (!paths.length) return;
  // Git reads the rules on the disk or the ones it has saved, and the owner may be changing them right now.
  const fields = [[], ['--cached']].flatMap(saved => git(checkout, hooks, ['check-attr', '-z', ...saved, 'filter', 'merge', '--', ...paths]).output
    .split('\0').filter(Boolean));
  if (fields.length % 3 !== 0) throw new Error('Git attributes could not be verified for member paths.');
  for (let index = 0; index < fields.length; index += 3) {
    if (fields[index + 2] !== 'unspecified' && fields[index + 2] !== 'unset') {
      throw new Error('Member result paths select a Git filter or merge driver.');
    }
  }
}

export function memberTransferReceipt(store: StudioStore, transferId: string): MemberTransferReceipt {
  if (!UUID.test(transferId)) throw new Error('Invalid member integration transfer.');
  const transfer = new TeamMemberTransferStore(store.db, store.appDataDirectory).receipt(transferId);
  if (!transfer) throw new Error('The member result receipt is unavailable.');
  return transfer;
}

/** The checkout in which the owner looks at a member result and tests it. */
export const memberReviewPath = (store: StudioStore, transferId: string): string => join(store.appDataDirectory, 'team-member-reviews', transferId, 'checkout');

/** Read only. Never imports, fetches, runs code or changes a Git branch. */
export function memberIntegrationSource(store: StudioStore, transferId: string): MemberIntegrationSource {
  const receipt = memberTransferReceipt(store, transferId);
  const { manifest } = receipt;
  if (manifest.changedPaths.some((path) => ['.gitattributes', '.gitmodules', '.lfsconfig']
    .includes(path.split('/').at(-1) ?? ''))) {
    throw new Error('Member integration cannot apply changed Git attributes or module configuration in this preview.');
  }
  const card = store.card(manifest.cardId);
  if (card.projectId !== manifest.projectId || card.archivedAt) {
    throw new Error('The member result card is unavailable for integration.');
  }
  if (store.db.prepare(`SELECT 1 FROM team_member_runs WHERE card_id = ?
    AND state IN ('reserved','dispatching','running') LIMIT 1`).get(manifest.cardId)) {
    throw new Error('Another member run is active on this card.');
  }
  if (store.db.prepare(`SELECT 1 FROM team_agent_launches WHERE card_id = ?
    AND state IN ('pending','dispatching') LIMIT 1`).get(manifest.cardId)) {
    throw new Error('A host agent launch is pending on this card.');
  }
  const project = store.project(manifest.projectId);
  const targetPath = realpathSync.native(project.path);
  if (canon(realpathSync.native(git(targetPath, safeHooksPath(store), ['rev-parse', '--show-toplevel']).output.trim())) !== canon(targetPath)) {
    throw new Error('The host project must be its Git checkout root.');
  }
  let diff: TeamMemberReviewDiff;
  try {
    diff = previewImportedTeamMemberReviewDiff({ receipt, hostCheckoutPath: targetPath,
      appDataDirectory: store.appDataDirectory });
  } catch (error) {
    if (error instanceof Error && error.message.includes('256 KiB')) {
      throw new Error('Member result exceeds the 256 KiB in-app review limit; Branchloom integration is unavailable for this transfer.');
    }
    throw error;
  }
  if (diff.hostRelation !== 'at-base' || diff.hostHeadNow !== manifest.baseCommit) {
    throw new Error('The host branch advanced or diverged from the reserved member base.');
  }
  if (!COMMIT.test(manifest.headCommit) || !COMMIT.test(manifest.baseCommit)) {
    throw new Error('The member result commits are invalid.');
  }
  const hooks = safeHooksPath(store);
  blockGitAttributes(targetPath, hooks);
  const targetBranch = git(targetPath, hooks, ['symbolic-ref', '--quiet', 'HEAD']).output.trim().replace(/^refs\/heads\//, '');
  if (!targetBranch || !/^[a-zA-Z0-9._/-]{1,200}$/.test(targetBranch) || targetBranch.startsWith('-') ||
      targetBranch.split('/').some((part) => !part || part === '..')) {
    throw new Error('The host target branch is unavailable or unsafe.');
  }
  const open = openFiles(targetPath);
  if (undecided(open) || markerPresent(targetPath, hooks) || store.activeSessionForProject(manifest.projectId)) {
    throw new Error('The host checkout has an active operation.');
  }
  const reviewPath = memberReviewPath(store, transferId);
  blockGitAttributes(reviewPath, hooks);
  blockActiveAttributeDrivers(targetPath, hooks, manifest.changedPaths);
  blockActiveAttributeDrivers(reviewPath, hooks, manifest.changedPaths);
  const changes = changesBetween(reviewPath, manifest.baseCommit, manifest.headCommit), inTheWay = overlap(targetPath, open, changes);
  if (inTheWay.length) throw new Error(overlapReason(inTheWay));
  const added = git(reviewPath, hooks, ['diff', '--no-ext-diff', '--no-textconv', '--no-renames',
    '--name-only', '-z', '--diff-filter=A', manifest.baseCommit, manifest.headCommit, '--']).output
    .split('\0').filter(Boolean);
  if (added.some((path) => pathPresentOrLinked(targetPath, path))) {
    throw new Error('A member result path would overwrite a host-local file.');
  }
  const repositoryKey = worktreeRepositoryKey(targetPath);
  const manifestSha256 = sha(JSON.stringify(manifest));
  const stamp = projectStamp(targetPath, open);
  const previewToken = sha(JSON.stringify([stamp, manifest.transferId, manifestSha256, manifest.cardId,
    manifest.baseCommit, manifest.headCommit, diff.fingerprint, targetBranch, targetPath]));
  return { transferId, manifestSha256, projectId: manifest.projectId, cardId: manifest.cardId,
    baseCommit: manifest.baseCommit, sourceHead: manifest.headCommit, targetHead: manifest.baseCommit,
    targetBranch, targetPath, reviewPath, repositoryKey, previewToken, stamp };
}

/** Called only inside a durable integration reservation and SQLite target lock. */
export function mergeMemberIntegrationSource(store: StudioStore, source: MemberIntegrationSource): void {
  const fresh = memberIntegrationSource(store, source.transferId);
  if (fresh.previewToken !== source.previewToken || fresh.manifestSha256 !== source.manifestSha256 ||
      fresh.targetHead !== source.targetHead || fresh.targetBranch !== source.targetBranch) {
    throw new Error('The member result changed before the Git write.');
  }
  const transfer = new TeamMemberTransferStore(store.db, store.appDataDirectory).bundleForImport(source.transferId);
  if (!transfer || sha(readFileSync(transfer.path)) !== transfer.receipt.manifest.bundleSha256) {
    throw new Error('The member result package changed after import.');
  }
  const hooks = safeHooksPath(store);
  const ref = `refs/branchloom/member-imports/${source.transferId}`;
  const expectedRef = `refs/heads/branchloom/member-${transfer.receipt.manifest.runId}`;
  git(source.targetPath, hooks, ['fetch', '--no-tags', '--no-write-fetch-head', '--no-recurse-submodules',
    '--no-auto-maintenance', '--no-write-commit-graph',
    transfer.path, `${expectedRef}:${ref}`]);
  if (git(source.targetPath, hooks, ['rev-parse', '--verify', `${ref}^{commit}`]).output.trim() !== source.sourceHead) {
    throw new Error('Fetched member commit differs from the reviewed result.');
  }
  const before = memberIntegrationSource(store, source.transferId);
  if (before.previewToken !== source.previewToken) throw new Error('Host or member result changed after fetch.');
  moveForward(source.targetPath, source.targetHead, source.sourceHead, args => git(source.targetPath, hooks, args), undefined,
    { branch: source.targetBranch, stamp: source.stamp });
  if (git(source.targetPath, hooks, ['rev-parse', '--verify', 'HEAD^{commit}']).output.trim() !== source.sourceHead) {
    throw new Error('Git did not leave the host at the approved member commit.');
  }
}
