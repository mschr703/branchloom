import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { isAbsolute, join, relative, resolve } from 'node:path';
import { lstatSync, readFileSync, readdirSync, realpathSync } from 'node:fs';
import type { DiffFile } from '../shared/diff-review';
import { parseCardDiff } from './diff-review';
import type { TeamMemberReviewImport } from './team-member-review-import';
import type { MemberTransferReceipt } from './team-member-transfer-store';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const COMMIT = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/i;
const MAX_DIFF_BYTES = 256 * 1024;
const REVIEW_UNAVAILABLE = 'The imported member result is unavailable or unsafe.';

function checkedReviewFile<T>(read: () => T): T {
  try { return read(); }
  catch (error) {
    if (error instanceof Error && 'code' in error &&
      ['ENOENT', 'ENOTDIR', 'EACCES', 'EPERM'].includes(String(error.code))) {
      throw new Error(REVIEW_UNAVAILABLE);
    }
    throw error;
  }
}

export interface TeamMemberReviewDiff {
  transferId: string;
  cardId: string;
  baseCommit: string;
  headCommit: string;
  hostHeadNow: string;
  hostRelation: 'at-base' | 'advanced' | 'diverged';
  fingerprint: string;
  files: DiffFile[];
}

interface SavedReviewImport {
  transferId: string;
  manifestSha256: string;
  baseCommit: string;
  headCommit: string;
  hostHeadAtImport: string;
  importedAt: string;
}

/** Reading the saved import never creates a checkout or fetches a bundle. */
export function previewImportedTeamMemberReviewDiff(input: {
  receipt: MemberTransferReceipt;
  hostCheckoutPath: string;
  appDataDirectory: string;
}): TeamMemberReviewDiff {
  const transferId = input?.receipt?.manifest?.transferId;
  if (typeof transferId !== 'string' || !UUID.test(transferId) ||
    !isAbsolute(input.appDataDirectory) || !isAbsolute(input.hostCheckoutPath)) {
    throw new Error('Invalid imported member result diff target.');
  }
  const appData = resolve(input.appDataDirectory);
  if (checkedReviewFile(() => lstatSync(appData)).isSymbolicLink() ||
    !checkedReviewFile(() => lstatSync(appData)).isDirectory()) {
    throw new Error('The review import directory is unsafe.');
  }
  const reviews = join(appData, 'team-member-reviews');
  const folder = join(reviews, transferId);
  const receiptPath = join(folder, 'receipt.json');
  if ([reviews, folder, receiptPath].some((path) => checkedReviewFile(() => lstatSync(path)).isSymbolicLink()) ||
    !checkedReviewFile(() => lstatSync(reviews)).isDirectory() ||
    !checkedReviewFile(() => lstatSync(folder)).isDirectory() ||
    !checkedReviewFile(() => lstatSync(receiptPath)).isFile()) {
    throw new Error(REVIEW_UNAVAILABLE);
  }
  const raw = checkedReviewFile(() => readFileSync(receiptPath, 'utf8'));
  if (Buffer.byteLength(raw, 'utf8') > 4096) throw new Error('The saved review receipt is invalid.');
  let saved: SavedReviewImport;
  try { saved = JSON.parse(raw) as SavedReviewImport; }
  catch { throw new Error('The saved review receipt is invalid.'); }
  const manifest = input.receipt.manifest;
  const digest = createHash('sha256').update(JSON.stringify(manifest)).digest('hex');
  if (!saved || saved.transferId !== transferId || saved.manifestSha256 !== digest ||
    saved.baseCommit !== manifest.baseCommit || saved.headCommit !== manifest.headCommit ||
    !COMMIT.test(saved.hostHeadAtImport) ||
    saved.hostHeadAtImport.length !== manifest.baseCommit.length ||
    !Number.isFinite(Date.parse(saved.importedAt))) {
    throw new Error('The saved review import does not match its receipt.');
  }
  const imported: TeamMemberReviewImport = {
    transferId, cardId: manifest.cardId, runId: manifest.runId,
    baseCommit: manifest.baseCommit, headCommit: manifest.headCommit,
    reviewPath: join(folder, 'checkout'), hostHeadAtImport: saved.hostHeadAtImport,
    hostHeadNow: saved.hostHeadAtImport,
    hostAdvancedSinceBase: saved.hostHeadAtImport !== manifest.baseCommit,
    importedAt: saved.importedAt,
  };
  return checkedReviewFile(() => previewTeamMemberReviewDiff({ ...input, imported }));
}

const canonical = (path: string): string => process.platform === 'win32' ? path.toLowerCase() : path;

function git(cwd: string, hooks: string, args: string[], maxBuffer = 4096,
  allowNonzero = false): { output: string; status: number } {
  const result = spawnSync('git', ['-c', 'core.fsmonitor=false', '-c', 'core.quotePath=false',
    '-c', `core.hooksPath=${hooks}`, ...args], {
    cwd, encoding: 'utf8', windowsHide: true, timeout: 30_000, maxBuffer,
    env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_OPTIONAL_LOCKS: '0',
      GIT_NO_REPLACE_OBJECTS: '1', GIT_CONFIG_NOSYSTEM: '1',
      GIT_CONFIG_GLOBAL: process.platform === 'win32' ? 'NUL' : '/dev/null' },
  });
  if (result.error && (result.error as NodeJS.ErrnoException).code === 'ENOBUFS') {
    throw new Error(maxBuffer > 4096
      ? 'Member result diff exceeds the 256 KiB preview limit. Open its review checkout directly.'
      : 'The imported member result has too much Git metadata to preview.');
  }
  if (result.error || result.status === null || !Number.isInteger(result.status) ||
    (!allowNonzero && result.status !== 0)) {
    throw new Error('Could not verify the imported member result Git state.');
  }
  return { output: result.stdout, status: result.status };
}

/**
 * Read only an already explicitly imported member result. The caller must
 * authorize the local owner and fetch the exact receipt before invoking this.
 * No bundle is imported, branch changed, test run or merge started here.
 */
export function previewTeamMemberReviewDiff(input: {
  receipt: MemberTransferReceipt;
  imported: TeamMemberReviewImport;
  hostCheckoutPath: string;
  appDataDirectory: string;
}): TeamMemberReviewDiff {
  if (!input || !input.receipt || !input.imported ||
    !isAbsolute(input.hostCheckoutPath) || !isAbsolute(input.appDataDirectory)) {
    throw new Error('Invalid imported member result diff target.');
  }
  const { manifest } = input.receipt;
  if (input.receipt.state !== 'quarantined' || !UUID.test(manifest.transferId) ||
    !COMMIT.test(manifest.baseCommit) || !COMMIT.test(manifest.headCommit) ||
    manifest.baseCommit.length !== manifest.headCommit.length ||
    input.imported.transferId !== manifest.transferId || input.imported.cardId !== manifest.cardId ||
    input.imported.runId !== manifest.runId || input.imported.baseCommit !== manifest.baseCommit ||
    input.imported.headCommit !== manifest.headCommit) {
    throw new Error('The imported member result does not match its receipt.');
  }

  const appData = realpathSync.native(resolve(input.appDataDirectory));
  const reviews = join(appData, 'team-member-reviews');
  const reviewFolder = join(reviews, manifest.transferId);
  const expectedCheckout = join(reviewFolder, 'checkout');
  const hooks = join(reviews, '.disabled-hooks');
  if ([reviews, reviewFolder, expectedCheckout, hooks].some((path) => lstatSync(path).isSymbolicLink()) ||
    !lstatSync(hooks).isDirectory() || readdirSync(hooks).length !== 0 ||
    !lstatSync(expectedCheckout).isDirectory() ||
    canonical(realpathSync.native(expectedCheckout)) !== canonical(realpathSync.native(input.imported.reviewPath)) ||
    canonical(resolve(input.imported.reviewPath)) !== canonical(resolve(expectedCheckout))) {
    throw new Error('The imported member result checkout is unavailable or unsafe.');
  }
  const checkout = realpathSync.native(expectedCheckout);
  const host = realpathSync.native(input.hostCheckoutPath);
  const contains = (parent: string, child: string): boolean => {
    const part = relative(parent, child);
    return part === '' || (part !== '..' && !part.startsWith(`..${process.platform === 'win32' ? '\\' : '/'}`)
      && !isAbsolute(part));
  };
  if (contains(host, checkout) || contains(checkout, host)) {
    throw new Error('The review checkout must remain separate from the host project.');
  }

  const checkoutRoot = git(checkout, hooks, ['rev-parse', '--show-toplevel']).output.trim();
  if (canonical(realpathSync.native(checkoutRoot)) !== canonical(checkout) ||
    git(checkout, hooks, ['rev-parse', '--verify', 'HEAD^{commit}']).output.trim() !== manifest.headCommit ||
    git(checkout, hooks, ['rev-parse', '--verify', `${manifest.baseCommit}^{commit}`]).output.trim() !== manifest.baseCommit ||
    git(checkout, hooks, ['merge-base', '--is-ancestor', manifest.baseCommit, manifest.headCommit], 4096, true).status !== 0 ||
    git(checkout, hooks, ['status', '--porcelain=v1', '-z', '--untracked-files=all']).output) {
    throw new Error('The imported member result changed after review import. Import and inspect it again.');
  }
  const hostRoot = git(host, hooks, ['rev-parse', '--show-toplevel']).output.trim();
  if (canonical(realpathSync.native(hostRoot)) !== canonical(host)) {
    throw new Error('The host project is not its Git checkout root.');
  }
  const hostHeadNow = git(host, hooks, ['rev-parse', '--verify', 'HEAD^{commit}']).output.trim();
  if (!COMMIT.test(hostHeadNow) || hostHeadNow.length !== manifest.baseCommit.length) {
    throw new Error('The host Git HEAD is unavailable.');
  }
  const hostRelation = hostHeadNow === manifest.baseCommit ? 'at-base'
    : git(host, hooks, ['merge-base', '--is-ancestor', manifest.baseCommit, hostHeadNow], 4096, true).status === 0
      ? 'advanced' : 'diverged';
  const raw = git(checkout, hooks, ['diff', '--no-ext-diff', '--no-textconv', '--no-color',
    '--no-renames', '--unified=3', manifest.baseCommit, manifest.headCommit, '--'], MAX_DIFF_BYTES + 1).output;
  if (Buffer.byteLength(raw, 'utf8') > MAX_DIFF_BYTES) {
    throw new Error('Member result diff exceeds the 256 KiB preview limit. Open its review checkout directly.');
  }
  const files = parseCardDiff(raw);
  const fingerprint = createHash('sha256').update(JSON.stringify([
    manifest.transferId, manifest.baseCommit, manifest.headCommit, hostHeadNow, raw,
  ])).digest('hex');
  return { transferId: manifest.transferId, cardId: manifest.cardId,
    baseCommit: manifest.baseCommit, headCommit: manifest.headCommit, hostHeadNow,
    hostRelation, fingerprint, files };
}
