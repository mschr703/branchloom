import { createHash, randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { expandImportedTeamMemberReviewDiff, picturesOfImportedTeamMemberReview, previewImportedTeamMemberReviewDiff, previewTeamMemberReviewDiff } from '../../src/main/team-member-review-diff';
import type { CardDiffView } from '../../src/shared/diff-review';
import type { TeamMemberReviewImport } from '../../src/main/team-member-review-import';
import type { MemberTransferReceipt } from '../../src/main/team-member-transfer-store';

const all: CardDiffView = { scope: 'base', ignoreWhitespace: false };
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
    // A command line under Windows ends at 32,767 characters, a file does not.
    const file = join(root, 'message.txt');
    writeFileSync(file, message);
    git(cwd, '-c', 'user.name=Synthetic', '-c', 'user.email=synthetic@example.invalid',
      'commit', '-qF', file);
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
  const importedPreview = (view?: CardDiffView) => previewImportedTeamMemberReviewDiff({ receipt,
    hostCheckoutPath: host, appDataDirectory: appData, view });
  const expand = (paths: string[], view: CardDiffView = all, fingerprint = importedPreview(view).fingerprint) =>
    expandImportedTeamMemberReviewDiff({ receipt, hostCheckoutPath: host, appDataDirectory: appData, ...view, fingerprint, paths });
  /** Adds one more commit of the member to the received result. */
  const add = (message: string, files: Record<string, string | Buffer | null>) => {
    for (const [path, text] of Object.entries(files)) {
      if (text === null) rmSync(join(reviewPath, path)); else writeFileSync(join(reviewPath, path), text);
    }
    const commitId = commit(reviewPath, message);
    git(reviewPath, 'checkout', '-q', '--detach', commitId);
    receipt.manifest.headCommit = imported.headCommit = commitId;
    saveImport();
    return commitId;
  };
  const pictures = (paths: string[], fingerprint = importedPreview().fingerprint) =>
    picturesOfImportedTeamMemberReview({ receipt, hostCheckoutPath: host, appDataDirectory: appData, ...all, fingerprint, paths });
  return { root, host, appData, reviewPath, savedReceiptPath, pictures, receipt, imported,
    git, commit, preview, importedPreview, expand, add, saveImport, baseCommit, headCommit };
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

describe('the same comparisons as on a card', () => {
  const lines = (count: number, change: Record<number, string> = {}) =>
    Array.from({ length: count }, (_, index) => `${change[index + 1] ?? `line ${index + 1}`}\n`).join('');

  it('names what happened to every file and how much of the result is shown', () => {
    const f = fixture();
    const head = f.add('Plant the second bed', { 'page.txt': null, 'beds.txt': 'one\ntwo\n', 'photo.bin': '\0\u0001\0' });
    const result = f.importedPreview();
    expect(result).toMatchObject({ ...all, commits: 2, complete: true, from: f.baseCommit, head: { commit: head, subject: 'Plant the second bed' } });
    expect(Date.parse(result.head.at)).toBeGreaterThan(0);
    expect(result.files.map(({ path, status, added, removed, binary, hidden }) => ({ path, status, added, removed, binary, hidden }))).toEqual([
      { path: 'beds.txt', status: 'added', added: 2, removed: 0, binary: false, hidden: 0 },
      { path: 'page.txt', status: 'deleted', added: 0, removed: 1, binary: false, hidden: 0 },
      { path: 'photo.bin', status: 'added', added: 0, removed: 0, binary: true, hidden: 0 },
    ]);
  });

  it('keeps the fingerprint of the whole result, so that prepared integrations stay valid', () => {
    const f = fixture();
    const raw = spawnSync('git', ['diff', '--no-ext-diff', '--no-textconv', '--no-color', '--no-renames', '--unified=3', f.baseCommit, f.headCommit, '--'],
      { cwd: f.reviewPath, encoding: 'utf8', windowsHide: true, env: { ...process.env, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: process.platform === 'win32' ? 'NUL' : '/dev/null' } }).stdout;
    expect(raw).toContain('+after');
    expect(f.importedPreview().fingerprint).toBe(createHash('sha256').update(JSON.stringify([
      f.receipt.manifest.transferId, f.baseCommit, f.headCommit, f.baseCommit, raw])).digest('hex'));
  });

  it('shows only the last commit on request and says that this is not everything', () => {
    const f = fixture();
    f.add('Add a note', { 'note.txt': 'water the beds\n' });
    const last = f.importedPreview({ scope: 'commit', ignoreWhitespace: false });
    expect(last).toMatchObject({ scope: 'commit', from: f.headCommit, baseCommit: f.baseCommit, commits: 2, complete: false });
    expect(last.files.map((file) => file.path)).toEqual(['note.txt']);
    expect(last.fingerprint).not.toBe(f.importedPreview().fingerprint);
  });

  it('knows that the last commit is everything when there is no other', () => {
    expect(fixture().importedPreview({ scope: 'commit', ignoreWhitespace: false })).toMatchObject({ commits: 1, complete: true });
  });

  it('leaves out white space on request, counts what is missing and keeps the fingerprint', () => {
    const f = fixture();
    const space = { scope: 'base', ignoreWhitespace: true } as const;
    expect(f.importedPreview(space)).toMatchObject({ ignoreWhitespace: true, complete: true });
    f.git(f.reviewPath, 'checkout', '-q', '--detach', f.baseCommit);
    f.add('Only indent', { 'page.txt': '  before\n' });
    const result = f.importedPreview(space);
    expect(result.files).toMatchObject([{ path: 'page.txt', status: 'modified', added: 1, removed: 1, hidden: 2 }]);
    expect(result.complete).toBe(false);
    expect(result.fingerprint).toBe(f.importedPreview().fingerprint);
  });

  it('reads the unchanged lines around a change on request', () => {
    const f = fixture();
    f.add('Long file', { 'long.txt': lines(40) });
    f.add('Change one line', { 'long.txt': lines(40, { 20: 'changed' }) });
    const view = { scope: 'commit', ignoreWhitespace: false } as const;
    expect(f.importedPreview(view).files[0]!.lines.filter((line) => line.kind === 'context')).toHaveLength(6);
    const { files, tooLarge } = f.expand(['long.txt'], view);
    expect(tooLarge).toEqual([]);
    expect(files.map((file) => [file.path, file.lines.filter((line) => line.kind === 'context').length])).toEqual([['long.txt', 39]]);
  });

  it('names a file that is too long to open completely', () => {
    const f = fixture();
    f.add('Long file', { 'long.txt': lines(6_000) });
    f.receipt.manifest.baseCommit = f.imported.baseCommit = f.imported.headCommit;
    f.add('Change one line', { 'long.txt': lines(6_000, { 20: 'changed' }), 'page.txt': 'again\n' });
    f.git(f.host, 'fetch', '-q', f.reviewPath, f.receipt.manifest.baseCommit);
    expect(f.expand(['long.txt', 'page.txt'])).toMatchObject({ files: [{ path: 'page.txt' }], tooLarge: ['long.txt'] });
  });

  it('opens nothing for a stale comparison, a foreign file, an unknown view or a changed folder', () => {
    const f = fixture();
    const { fingerprint } = f.importedPreview();
    expect(() => f.expand(['other.txt'])).toThrow('nicht Teil des Vergleichs');
    expect(() => f.expand([])).toThrow('unbekannt');
    for (const view of [{ scope: 'working', ignoreWhitespace: false }, { scope: 'x', ignoreWhitespace: false }, { scope: 'base' }] as CardDiffView[]) {
      expect(() => f.importedPreview(view)).toThrow('unbekannt');
      expect(() => f.expand(['page.txt'], view, fingerprint)).toThrow('unbekannt');
    }
    writeFileSync(join(f.host, 'host.txt'), 'host changed\n');
    f.commit(f.host, 'host advance');
    expect(() => f.expand(['page.txt'], all, fingerprint)).toThrow('seit der Vorschau geändert');
    writeFileSync(join(f.reviewPath, 'page.txt'), 'edited\n');
    expect(() => f.expand(['page.txt'], all, fingerprint)).toThrow('changed after review import');
  });

  it('still opens a result whose commit message is one endless line', () => {
    const f = fixture();
    f.add('x'.repeat(40_000), { 'page.txt': 'once more\n' });
    const { head, complete } = f.importedPreview();
    expect(head.subject.length).toBeLessThanOrEqual(200);
    expect(complete).toBe(true);
  });

  it('does not run a program the member result asks for', () => {
    const f = fixture();
    const marker = join(f.root, 'ran.txt');
    f.git(f.reviewPath, 'config', 'diff.evil.textconv', `echo ran > "${marker}"; cat`);
    f.git(f.reviewPath, 'config', 'diff.evil.command', `echo ran > "${marker}"`);
    f.add('Ask for a program', { '.gitattributes': '*.txt diff=evil\n', 'page.txt': 'after all\n' });
    f.expand(['page.txt']);
    f.expand(['page.txt'], { scope: 'commit', ignoreWhitespace: true });
    expect(existsSync(marker)).toBe(false);
  });
});

it('names the size of files without lines and hands over the pictures among them', () => {
  const f = fixture(), head = Buffer.alloc(60);
  Buffer.from('89504e470d0a1a0a0000000d494844520000000400000004', 'hex').copy(head);
  f.add('assets', { 'train.png': head, 'bell.ogg': Buffer.concat([Buffer.from('OggS'), Buffer.alloc(96)]) });
  const { files, fingerprint } = f.importedPreview();
  expect(files.map(({ path, size }) => ({ path, size }))).toEqual([{ path: 'bell.ogg', size: { before: null, after: 100 } }, { path: 'page.txt', size: undefined }, { path: 'train.png', size: { before: null, after: 60 } }]);
  expect(f.pictures(files.map(({ path }) => path), fingerprint)).toEqual([{ path: 'train.png', before: null, after: { type: 'image/png', bytes: new Uint8Array(head) } }]);
  expect(() => f.pictures(['other.png'], fingerprint)).toThrow('nicht Teil des Vergleichs');
  writeFileSync(join(f.reviewPath, 'train.png'), 'changed');
  expect(() => f.pictures(['train.png'], fingerprint)).toThrow('changed after review import');
});
