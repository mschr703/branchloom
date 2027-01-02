import { createHash, randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync,
  renameSync, statSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { removeFolder } from './remove-folder';
import type { TeamMemberTransferStore, MemberTransferManifest } from './team-member-transfer-store';
import { containsKnownCredential, memberGitEnvironment, scanTeamMemberCommittedContent } from './team-member-content-scan';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const HASH = /^[0-9a-f]{40,64}$/i;
const MAX_OUTPUT = 1024 * 1024;

export interface TeamMemberReviewImport {
  transferId: string;
  runId: string;
  cardId: string;
  baseCommit: string;
  headCommit: string;
  /** A trusted host-local path, never a coordinator response. */
  reviewPath: string;
  hostHeadAtImport: string;
  hostHeadNow: string;
  hostAdvancedSinceBase: boolean;
  importedAt: string;
}

interface SavedImport {
  transferId: string;
  manifestSha256: string;
  baseCommit: string;
  headCommit: string;
  hostHeadAtImport: string;
  importedAt: string;
}

const hash = (value: Buffer | string): string => createHash('sha256').update(value).digest('hex');
const canon = (path: string): string => process.platform === 'win32' ? path.toLowerCase() : path;
function git(cwd: string, args: string[], hooksPath: string,
  allowNonzero = false): { status: number; output: string } {
  const result = spawnSync('git', ['-c', 'core.fsmonitor=false', '-c', 'core.autocrlf=false', '-c', 'core.longpaths=true',
    '-c', `core.hooksPath=${hooksPath}`, ...args], {
    cwd, encoding: 'utf8', timeout: 60_000, maxBuffer: MAX_OUTPUT, windowsHide: true,
    env: memberGitEnvironment(args[0] === 'fetch' || args[0] === 'clone'),
  });
  if (result.error || result.status === null || !Number.isInteger(result.status) ||
    (!allowNonzero && result.status !== 0)) throw new Error('Could not verify the member result Git bundle.');
  return { status: result.status, output: result.stdout };
}

function checkedRoot(path: string): string {
  if (!isAbsolute(path)) throw new Error('Review import needs an absolute app-data directory.');
  const root = resolve(path);
  mkdirSync(root, { recursive: true, mode: 0o700 });
  if (lstatSync(root).isSymbolicLink()) throw new Error('Review import directory cannot be a symlink.');
  return realpathSync.native(root);
}

function within(parent: string, child: string): boolean {
  const part = relative(parent, child);
  return part !== '' && !part.startsWith('..') && !isAbsolute(part);
}

/** The owner may already be using a private checkout created by the team
 * setup or by switching to a shared result. Only these layouts are siblings
 * of the import area. The caller still verifies the owner and selected path. */
function separateTeamCheckout(appData: string, hostRoot: string, workspaceId: string): boolean {
  const parts = relative(appData, hostRoot).split(sep);
  const [area, name, key] = parts;
  if (area === 'review-bases') return parts.length === 2 && /^base-[a-zA-Z0-9]{6}$/.test(name!);
  if (area === 'blgit') return parts.length === 2 && /^[a-f0-9]{24}$/.test(name!);
  return area === 'team-agent-checkouts' && parts.length === 3 && name === workspaceId && UUID.test(name)
    && /^[a-f0-9]{24}$/.test(key!);
}

function safeReviewRoot(appDataDirectory: string, hostRoot: string, workspaceId: string): string {
  const appData = checkedRoot(appDataDirectory);
  if (within(hostRoot, appData) || canon(hostRoot) === canon(appData) ||
      (within(appData, hostRoot) && !separateTeamCheckout(appData, hostRoot, workspaceId))) {
    throw new Error('Review import must stay outside the project checkout.');
  }
  const reviews = join(appData, 'team-member-reviews');
  mkdirSync(reviews, { recursive: true, mode: 0o700 });
  if (lstatSync(reviews).isSymbolicLink() || !within(appData, realpathSync.native(reviews))) {
    throw new Error('Review import directory is unsafe.');
  }
  return reviews;
}

/** Git may execute post-checkout hooks after materializing member-controlled files.
 * Keep hooks in an absolute, empty app-owned directory outside any checkout. */
function safeHooksRoot(reviewsRoot: string): string {
  const hooks = join(reviewsRoot, '.disabled-hooks');
  mkdirSync(hooks, { recursive: true, mode: 0o700 });
  if (lstatSync(hooks).isSymbolicLink() || !lstatSync(hooks).isDirectory() ||
    !within(reviewsRoot, realpathSync.native(hooks)) || readdirSync(hooks).length !== 0) {
    throw new Error('Review import Git hooks directory is unsafe.');
  }
  return realpathSync.native(hooks);
}

/** The host is asked for its root, its HEAD and the base together. Only a refusal is looked at more closely, because it needs its reason. */
function hostHead(hostRoot: string, baseCommit: string, hooksPath: string): string {
  if (!HASH.test(baseCommit)) throw new Error('The reserved base is unavailable in the host project.');
  const together = git(hostRoot, ['rev-parse', '--show-toplevel', 'HEAD^{commit}', `${baseCommit}^{commit}`], hooksPath, true);
  const [root, now = '', known] = together.output.split(/\r?\n/);
  if (together.status === 0 && HASH.test(now) && now.length === baseCommit.length && known?.toLowerCase() === baseCommit.toLowerCase()) {
    if (canon(realpathSync.native(root!)) !== canon(hostRoot)) throw new Error('Host project path is not the Git checkout root.');
    return now;
  }
  const gitRoot = realpathSync.native(git(hostRoot, ['rev-parse', '--show-toplevel'], hooksPath).output.trim());
  if (canon(gitRoot) !== canon(hostRoot)) throw new Error('Host project path is not the Git checkout root.');
  const head = git(hostRoot, ['rev-parse', '--verify', 'HEAD^{commit}'], hooksPath).output.trim();
  if (!HASH.test(head) || head.length !== baseCommit.length) throw new Error('Host Git HEAD is invalid.');
  const base = git(hostRoot, ['rev-parse', '--verify', `${baseCommit}^{commit}`], hooksPath, true);
  if (base.status !== 0 || base.output.trim().toLowerCase() !== baseCommit.toLowerCase()) {
    throw new Error('The reserved base is unavailable in the host project.');
  }
  return head;
}

function manifestDigest(manifest: MemberTransferManifest): string {
  return hash(JSON.stringify(manifest));
}

function displayImport(saved: SavedImport, manifest: MemberTransferManifest, reviewPath: string,
  hostHeadNow: string): TeamMemberReviewImport {
  return { transferId: manifest.transferId, runId: manifest.runId, cardId: manifest.cardId,
    baseCommit: manifest.baseCommit, headCommit: manifest.headCommit, reviewPath,
    hostHeadAtImport: saved.hostHeadAtImport, hostHeadNow,
    hostAdvancedSinceBase: hostHeadNow !== manifest.baseCommit, importedAt: saved.importedAt };
}

function existingImport(finalDirectory: string, manifest: MemberTransferManifest, hostHeadNow: string,
  hooksPath: string):
  TeamMemberReviewImport {
  if (lstatSync(finalDirectory).isSymbolicLink() || !lstatSync(finalDirectory).isDirectory()) {
    throw new Error('Existing review import is unsafe.');
  }
  const receiptPath = join(finalDirectory, 'receipt.json');
  const checkout = join(finalDirectory, 'checkout');
  if (!existsSync(receiptPath) || !lstatSync(receiptPath).isFile() || lstatSync(receiptPath).isSymbolicLink() ||
    !existsSync(checkout) || lstatSync(checkout).isSymbolicLink()) {
    throw new Error('Existing review import is incomplete.');
  }
  const raw = readFileSync(receiptPath, 'utf8');
  if (raw.length > 4096) throw new Error('Existing review receipt is invalid.');
  const saved = JSON.parse(raw) as SavedImport;
  if (saved.transferId !== manifest.transferId || saved.manifestSha256 !== manifestDigest(manifest) ||
    saved.baseCommit !== manifest.baseCommit || saved.headCommit !== manifest.headCommit ||
    !HASH.test(saved.hostHeadAtImport) || !Number.isFinite(Date.parse(saved.importedAt))) {
    throw new Error('Existing review import belongs to another result.');
  }
  // The lines with a number sign say where the checkout stands, everything else is a file that is not as it was imported.
  const status = git(checkout, ['status', '--porcelain=v2', '--branch', '-z', '--untracked-files=all'], hooksPath).output.split('\0').filter(Boolean);
  if (status[0] !== `# branch.oid ${manifest.headCommit}`) throw new Error('Existing review checkout changed its Git HEAD.');
  if (status.some((entry) => !entry.startsWith('# '))) throw new Error('Existing review checkout has local changes.');
  return displayImport(saved, manifest, checkout, hostHeadNow);
}

function* inspectReceivedBundle(verificationRepo: string, bundlePath: string,
  manifest: MemberTransferManifest, hostRoot: string, hooksPath: string): Generator<void, void> {
  const format = manifest.baseCommit.length === 64 ? 'sha256' : 'sha1';
  git(dirname(verificationRepo), ['init', '--bare', `--object-format=${format}`, '-q', verificationRepo], hooksPath);
  // The trusted local base can itself be a shallow working copy. Git may return success
  // while refusing its ref. Only this empty verifier may adopt the local history boundary.
  git(verificationRepo, ['fetch', '--no-tags', '--no-write-fetch-head', '--no-recurse-submodules',
    '--update-shallow', '--', hostRoot, `${manifest.baseCommit}:refs/heads/host-base`], hooksPath);
  if (git(verificationRepo, ['rev-parse', '--verify', 'refs/heads/host-base^{commit}'], hooksPath).output.trim() !== manifest.baseCommit)
    throw Error('The reserved base is unavailable in the host project.');
  yield;
  git(verificationRepo, ['bundle', 'verify', bundlePath], hooksPath);
  const expectedRef = `refs/heads/branchloom/member-${manifest.runId}`;
  const heads = git(verificationRepo, ['bundle', 'list-heads', bundlePath], hooksPath).output.trimEnd().split('\n').filter(Boolean);
  if (heads.length !== 1 || heads[0] !== `${manifest.headCommit} ${expectedRef}`) {
    throw new Error('Member result bundle has an unexpected Git ref or HEAD.');
  }
  yield;
  git(verificationRepo, ['fetch', '--no-tags', '--no-write-fetch-head', bundlePath,
    `${expectedRef}:refs/heads/member-review`], hooksPath);
  const actualHead = git(verificationRepo, ['rev-parse', '--verify', 'refs/heads/member-review^{commit}'], hooksPath).output.trim();
  if (actualHead !== manifest.headCommit || git(verificationRepo,
    ['merge-base', '--is-ancestor', manifest.baseCommit, actualHead], hooksPath, true).status !== 0) {
    throw new Error('Member result does not descend from the reserved base.');
  }
  git(verificationRepo, ['symbolic-ref', 'HEAD', 'refs/heads/member-review'], hooksPath);
  const diff = git(verificationRepo, ['diff', '--no-ext-diff', '--no-textconv', '--no-renames',
    '--name-only', '-z', manifest.baseCommit, manifest.headCommit, '--'], hooksPath).output.split('\0').filter(Boolean);
  if (diff.length !== manifest.changedPaths.length ||
    diff.some((path, index) => path !== manifest.changedPaths[index])) {
    throw new Error('Member result changed paths do not match its manifest.');
  }
  yield;
  const scan = scanTeamMemberCommittedContent({ worktreePath: verificationRepo,
    baseCommit: manifest.baseCommit, headCommit: manifest.headCommit });
  if (!scan.allowed) throw new Error('Member result failed the host content screen.');
  yield;
  const metadata = git(verificationRepo, ['log', '--format=%B%x00%an%x00%ae%x00%cn%x00%ce%x00',
    `${manifest.baseCommit}..${manifest.headCommit}`, '--'], hooksPath).output;
  if (containsKnownCredential(metadata)) {
    throw new Error('Member result commit metadata failed the host content screen.');
  }
  const fsck = git(verificationRepo, ['fsck', '--full', '--strict', '--unreachable', '--no-reflogs', '--no-progress'], hooksPath);
  if (fsck.output.trim()) throw new Error('Member result bundle contains unexpected Git objects.');
}

interface ReviewImportInput {
  transferStore: Pick<TeamMemberTransferStore, 'bundleForImport'>;
  transferId: string;
  hostCheckoutPath: string;
  appDataDirectory: string;
  /** A verified switch may have left only the new commit in a shallow project copy. */
  viewingAdopted?: true;
}
/**
 * Explicit host-only import. Authorization and owner intent are checked by the
 * caller. This method never changes the canonical checkout or integrates code.
 */
export function importTeamMemberResultForReview(input: ReviewImportInput): TeamMemberReviewImport {
  const steps = importSteps(input);
  for (;;) { const { done, value } = steps.next(); if (done) return value; }
}
/** The same checks in the same order, but the app gets a turn between them. A second import of one result waits for the first and then checks what that left. */
export function importTeamMemberResultInTurns(input: ReviewImportInput): Promise<TeamMemberReviewImport> {
  const key = String(input?.transferId), before = importing.get(key);
  const work = (async () => {
    await before?.catch(() => undefined);
    const steps = importSteps(input);
    for (;;) {
      const { done, value } = steps.next();
      if (done) return value;
      await new Promise<void>((resolve) => setImmediate(resolve));
    }
  })().finally(() => { if (importing.get(key) === work) importing.delete(key); });
  importing.set(key, work);
  return work;
}
const importing = new Map<string, Promise<TeamMemberReviewImport>>();

/** Between two steps nothing is finished yet: all of it happens in a folder of its own, which gets its name last. */
function* importSteps(input: ReviewImportInput): Generator<void, TeamMemberReviewImport> {
  if (!input || !UUID.test(input.transferId) || !isAbsolute(input.hostCheckoutPath)) {
    throw new Error('Invalid member result review target.');
  }
  const transfer = input.transferStore.bundleForImport(input.transferId);
  if (!transfer || transfer.receipt.state !== 'quarantined' ||
    transfer.receipt.manifest.transferId !== input.transferId) throw new Error('Member result is unavailable for review.');
  const { manifest } = transfer.receipt;
  const bundlePath = realpathSync.native(transfer.path);
  if (!lstatSync(bundlePath).isFile() || statSync(bundlePath).size !== manifest.bundleBytes ||
    hash(readFileSync(bundlePath)) !== manifest.bundleSha256) {
    throw new Error('Member result bundle changed after receipt.');
  }
  const hostRoot = realpathSync.native(input.hostCheckoutPath);
  const reviewsRoot = safeReviewRoot(input.appDataDirectory, hostRoot, manifest.workspaceId);
  const hooksPath = safeHooksRoot(reviewsRoot);
  const finalDirectory = join(reviewsRoot, manifest.transferId);
  if (existsSync(finalDirectory)) {
    // Reopen only a verified import. A first import still requires the original base.
    const expected = input.viewingAdopted ? manifest.headCommit : manifest.baseCommit;
    const now = hostHead(hostRoot, expected, hooksPath);
    if (input.viewingAdopted && now !== manifest.headCommit) throw Error('The adopted checkout changed.');
    return existingImport(finalDirectory, manifest, now, hooksPath);
  }
  const hostHeadBefore = hostHead(hostRoot, manifest.baseCommit, hooksPath);

  const temporary = mkdtempSync(join(reviewsRoot, `.${manifest.transferId}.`));
  const verificationRepo = join(temporary, 'verification.git');
  const checkout = join(temporary, 'checkout');
  try {
    yield* inspectReceivedBundle(verificationRepo, bundlePath, manifest, hostRoot, hooksPath);
    yield;
    git(temporary, ['clone', '--no-local', '--no-checkout', '-q', verificationRepo, checkout], hooksPath);
    yield;
    git(checkout, ['remote', 'remove', 'origin'], hooksPath);
    git(checkout, ['checkout', '-q', '--detach', manifest.headCommit], hooksPath);
    if (git(checkout, ['rev-parse', '--verify', 'HEAD^{commit}'], hooksPath).output.trim() !== manifest.headCommit) {
      throw new Error('Review checkout does not match the transferred Git head.');
    }
    // A concurrent host edit is shown as divergence, never rebased into this review.
    const hostHeadAtImport = hostHead(hostRoot, manifest.baseCommit, hooksPath);
    const saved: SavedImport = { transferId: manifest.transferId, manifestSha256: manifestDigest(manifest),
      baseCommit: manifest.baseCommit, headCommit: manifest.headCommit,
      hostHeadAtImport, importedAt: new Date().toISOString() };
    writeFileSync(join(temporary, 'receipt.json'), JSON.stringify(saved), { flag: 'wx', mode: 0o600 });
    if (existsSync(finalDirectory)) throw new Error('Review import already exists.');
    renameSync(temporary, finalDirectory);
    return displayImport(saved, manifest, join(finalDirectory, 'checkout'), hostHeadAtImport);
  } catch (error) {
    removeFolder(temporary);
    throw error;
  }
}
