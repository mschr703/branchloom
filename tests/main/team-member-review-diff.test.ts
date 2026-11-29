import { createHash, randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { previewImportedTeamMemberReviewDiff, previewTeamMemberReviewDiff } from '../../src/main/team-member-review-diff';
import type { TeamMemberReviewImport } from '../../src/main/team-member-review-import';
import type { MemberTransferReceipt } from '../../src/main/team-member-transfer-store';

const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-member-diff-'));
  roots.push(root);
  const host = join(root, 'host');
  const appData = join(root, 'app-data');
  mkdirSync(host); mkdirSync(appData);
  const git = (cwd: string, ...args: string[]) => {
    const result = spawnSync('git', args, { cwd, encoding: 'utf8', windowsHide: true });
    if (result.status !== 0) throw new Error(String(result.stderr));
    return result.stdout.trim();
  };
  const commit = (cwd: string, message: string) => {
    git(cwd, 'add', '-A');
    git(cwd, '-c', 'user.name=Synthetic', '-c', 'user.email=synthetic@example.invalid',
      'commit', '-qm', message);
    return git(cwd, 'rev-parse', 'HEAD');
  };
  git(host, 'init', '-q');
  writeFileSync(join(host, 'page.txt'), 'before\n');
  const baseCommit = commit(host, 'base');
  const transferId = randomUUID();
  const cardId = randomUUID();
  const runId = randomUUID();
  const reviews = join(appData, 'team-member-reviews');
  const reviewPath = join(reviews, transferId, 'checkout');
  mkdirSync(join(reviews, '.disabled-hooks'), { recursive: true });
  mkdirSync(join(reviews, transferId), { recursive: true });
  git(root, 'clone', '-q', host, reviewPath);
  writeFileSync(join(reviewPath, 'page.txt'), 'after\n');
  const headCommit = commit(reviewPath, 'member change');
  git(reviewPath, 'checkout', '-q', '--detach', headCommit);
  const receipt: MemberTransferReceipt = {
    state: 'quarantined', receivedAt: new Date().toISOString(),
    manifest: { protocolVersion: 1, transferId, cardId, runId,
      workspaceId: randomUUID(), projectId: randomUUID(), memberId: randomUUID(),
      deviceId: randomUUID(), baseCommit, headCommit, bundleBytes: 1,
      bundleSha256: 'a'.repeat(64), changedPaths: ['page.txt'],
      createdAt: new Date().toISOString() },
  };
  const imported: TeamMemberReviewImport = { transferId, cardId, runId, baseCommit, headCommit,
    reviewPath, hostHeadAtImport: baseCommit, hostHeadNow: baseCommit,
    hostAdvancedSinceBase: false, importedAt: new Date().toISOString() };
  const savedReceiptPath = join(reviews, transferId, 'receipt.json');
  const saveImport = () => writeFileSync(savedReceiptPath, JSON.stringify({ transferId,
    manifestSha256: createHash('sha256').update(JSON.stringify(receipt.manifest)).digest('hex'),
    baseCommit: receipt.manifest.baseCommit, headCommit: receipt.manifest.headCommit,
    hostHeadAtImport: baseCommit, importedAt: new Date().toISOString() }));
  saveImport();
  const preview = () => previewTeamMemberReviewDiff({ receipt, imported,
    hostCheckoutPath: host, appDataDirectory: appData });
  const importedPreview = () => previewImportedTeamMemberReviewDiff({ receipt,
    hostCheckoutPath: host, appDataDirectory: appData });
  return { root, host, appData, reviewPath, savedReceiptPath, receipt, imported,
    git, commit, preview, importedPreview, saveImport, baseCommit, headCommit };
}

it('reads an already imported review without importing or changing either checkout', () => {
  const f = fixture();
  const result = f.importedPreview();
  expect(result.files.map((file) => file.path)).toEqual(['page.txt']);
  expect(result.fingerprint).toBe(f.preview().fingerprint);
  expect(f.git(f.host, 'rev-parse', 'HEAD')).toBe(f.baseCommit);
  expect(f.git(f.reviewPath, 'rev-parse', 'HEAD')).toBe(f.headCommit);
});

it('refuses an absent or altered saved review import', () => {
  const f = fixture();
  rmSync(join(f.appData, 'team-member-reviews', f.receipt.manifest.transferId),
    { recursive: true, force: true });
  expect(f.importedPreview).toThrow('The imported member result is unavailable or unsafe.');
  try { f.importedPreview(); }
  catch (error) { expect(String(error)).not.toContain(f.appData); }
  expect(readFileSync(join(f.host, 'page.txt'), 'utf8')).toBe('before\n');
  const intact = fixture();
  rmSync(intact.savedReceiptPath);
  expect(intact.importedPreview).toThrow('The imported member result is unavailable or unsafe.');
  try { intact.importedPreview(); }
  catch (error) { expect(String(error)).not.toContain(intact.appData); }
  intact.saveImport();
  writeFileSync(intact.savedReceiptPath, JSON.stringify({ transferId: intact.receipt.manifest.transferId,
    manifestSha256: '0'.repeat(64), baseCommit: intact.baseCommit, headCommit: intact.headCommit,
    hostHeadAtImport: intact.baseCommit, importedAt: new Date().toISOString() }));
  expect(intact.importedPreview).toThrow('does not match its receipt');
});

it('previews only the exact imported commit range without changing the host checkout', () => {
  const f = fixture();
  const result = f.preview();
  expect(result).toMatchObject({ transferId: f.receipt.manifest.transferId,
    cardId: f.receipt.manifest.cardId, baseCommit: f.baseCommit,
    headCommit: f.headCommit, hostHeadNow: f.baseCommit, hostRelation: 'at-base' });
  expect(result.files).toHaveLength(1);
  expect(result.files[0].path).toBe('page.txt');
  expect(result.files[0].lines.map((line) => [line.kind, line.text]))
    .toEqual(expect.arrayContaining([['removed', 'before'], ['added', 'after']]));
  expect(result.fingerprint).toMatch(/^[a-f0-9]{64}$/);
  expect(readFileSync(join(f.host, 'page.txt'), 'utf8')).toBe('before\n');
  expect(f.git(f.host, 'rev-parse', 'HEAD')).toBe(f.baseCommit);
});

it('reports a host advance without rebasing the transferred result', () => {
  const f = fixture();
  writeFileSync(join(f.host, 'host.txt'), 'host changed\n');
  const advanced = f.commit(f.host, 'host advance');
  const result = f.preview();
  expect(result.hostHeadNow).toBe(advanced);
  expect(result.hostRelation).toBe('advanced');
  expect(result.headCommit).toBe(f.headCommit);
  expect(result.files.map((file) => file.path)).toEqual(['page.txt']);
});

it('shows a replaced host history as diverged instead of assuming a safe base', () => {
  const f = fixture();
  f.git(f.host, 'checkout', '-q', '--orphan', 'replacement');
  f.git(f.host, 'rm', '-q', '-rf', '.');
  writeFileSync(join(f.host, 'replacement.txt'), 'unrelated history\n');
  const replacement = f.commit(f.host, 'replacement root');
  const result = f.preview();
  expect(result.hostHeadNow).toBe(replacement);
  expect(result.hostRelation).toBe('diverged');
  expect(result.baseCommit).toBe(f.baseCommit);
});

it('rejects altered import identity, dirty review checkout and changed HEAD', () => {
  const f = fixture();
  f.imported.headCommit = f.baseCommit;
  expect(f.preview).toThrow('does not match its receipt');
  f.imported.headCommit = f.headCommit;
  writeFileSync(join(f.reviewPath, 'untracked.txt'), 'not in commit\n');
  expect(f.preview).toThrow('changed after review import');
  rmSync(join(f.reviewPath, 'untracked.txt'));
  f.git(f.reviewPath, 'checkout', '-q', '--detach', f.baseCommit);
  expect(f.preview).toThrow('changed after review import');
});

it('fails closed when the preview exceeds its byte limit', () => {
  const f = fixture();
  writeFileSync(join(f.reviewPath, 'large.txt'), Array.from({ length: 8000 }, (_, index) =>
    `${index.toString().padStart(5, '0')}: ${randomUUID()}`).join('\n'));
  const largeHead = f.commit(f.reviewPath, 'large change');
  f.git(f.reviewPath, 'checkout', '-q', '--detach', largeHead);
  f.receipt.manifest.headCommit = largeHead;
  f.imported.headCommit = largeHead;
  expect(f.preview).toThrow('256 KiB preview limit');
});
