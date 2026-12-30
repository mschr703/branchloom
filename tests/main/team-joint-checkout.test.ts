import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished, vi } from 'vitest';
import { readRojoSelection } from '../../src/main/rojo-preview';
import { confirmedJointFolder, hasLocalReviewCommit, makeReviewCheckout, prepareJointCheckout,
  receiveCorrectionObjects, reviewCheckoutPath } from '../../src/main/team-joint-checkout';
import { jointDigest, jointFiles, jointHash, type JointContribution } from '../../src/main/team-joint-files';
import type { JointOverview } from '../../src/shared/team-joint-result';

const empty = process.platform === 'win32' ? 'NUL' : '/dev/null';
const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^GIT_/i.test(key)));
function git(cwd: string, ...args: string[]) {
  return execFileSync('git', ['-c', 'core.hooksPath=' + empty, '-c', 'core.autocrlf=false',
    '-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', ...args], {
    cwd, windowsHide: true, timeout: 15_000, encoding: 'utf8',
    env: { ...env, GIT_CONFIG_GLOBAL: empty, GIT_CONFIG_NOSYSTEM: '1', GIT_OPTIONAL_LOCKS: '0',
      GIT_ATTR_NOSYSTEM: '1', GIT_ALLOW_PROTOCOL: '', GIT_TERMINAL_PROMPT: '0' },
  });
}

function sourceState(root: string) {
  const files: Record<string, Buffer> = {};
  function visit(path: string) {
    for (const entry of readdirSync(join(root, path), { withFileTypes: true })) {
      if (entry.name === '.git') continue;
      const child = join(path, entry.name);
      if (entry.isDirectory()) visit(child);
      else files[child] = readFileSync(join(root, child));
    }
  }
  visit('');
  return { files, head: readFileSync(join(root, '.git', 'HEAD')), commit: git(root, 'rev-parse', 'HEAD'),
    index: readFileSync(join(root, '.git', 'index')), status: git(root, 'status', '--porcelain', '--ignored') };
}

const mapping = 'src/mapping.json', retired = 'legacy/old.txt', records = 'data/store/item list.json';
const mappingText = '\uFEFF{"count":"quantity"}\r\n';
const recordsText = '[{"name":"Käse","quantity":7},{"name":"Tee","quantity":0}]\r\n';
const file = (path: string, text: string) => ({ path, data: Buffer.from(text).toString('base64') });

function fixture(input: string | [ReturnType<typeof file>, ReturnType<typeof file>] = records) {
  const root = mkdtempSync(join(realpathSync.native(tmpdir()), 'bl-joint-tree-'));
  onTestFinished(() => rmSync(root, { force: true, recursive: true, maxRetries: 5 }));
  const checkout = join(root, 'owner checkout'), appData = join(root, 'profile');
  mkdirSync(appData, { mode: 0o700 });
  mkdirSync(join(checkout, 'src'), { recursive: true });
  mkdirSync(join(checkout, 'legacy'));
  git(checkout, 'init', '-q', '--template=', '--initial-branch=main', '--object-format=sha1');
  writeFileSync(join(checkout, '.gitignore'), 'ignored.txt\n');
  writeFileSync(join(checkout, mapping), '{"count":"old"}\n');
  writeFileSync(join(checkout, retired), 'retired\n');
  writeFileSync(join(checkout, 'notes.txt'), 'committed notes\n');
  git(checkout, 'add', '.');
  git(checkout, 'commit', '--no-gpg-sign', '-qm', 'Nonempty base');
  const baseCommit = git(checkout, 'rev-parse', 'HEAD').trim();

  // Neither version of notes.txt outside HEAD may appear in the preview.
  writeFileSync(join(checkout, 'notes.txt'), 'staged notes\n');
  writeFileSync(join(checkout, 'only-staged.txt'), 'index only\n');
  git(checkout, 'add', 'notes.txt', 'only-staged.txt');
  writeFileSync(join(checkout, 'notes.txt'), 'unstaged notes\n');
  writeFileSync(join(checkout, mapping), 'local draft\n');
  writeFileSync(join(checkout, 'untracked.txt'), 'local only\n');
  writeFileSync(join(checkout, 'ignored.txt'), 'ignored local file\n');

  const scope = { workspaceId: randomUUID(), projectId: randomUUID(), memberId: randomUUID(), groupId: randomUUID(), revision: 1 };
  const data: JointContribution[] = typeof input === 'string' ? [
    { runId: randomUUID(), files: jointFiles([file(mapping, mappingText), { path: retired, data: null }]) },
    { runId: randomUUID(), files: jointFiles([file(input, recordsText)]) },
  ] : input.map(module => ({ runId: randomUUID(), files: jointFiles([module]) }));
  const parts = data.map(({ runId, files }, index) => {
    const actorId = index ? randomUUID() : scope.memberId, cardId = randomUUID();
    return { runId, cardId, actorId, generation: 0, canShare: true, fileCount: files.length,
      digest: jointDigest(scope, baseCommit, cardId, runId, actorId, files), sharedAt: new Date().toISOString() };
  });
  const selection = jointHash([scope, baseCommit, parts.map(p => p.runId)]);
  const overview: JointOverview = { ...scope, selection, owner: true, baseCommit, parts,
    fingerprint: jointHash([selection, parts.map(p => [p.generation, p.digest])]),
    ...(input === records && { check: { kind: 'json-fields' as const, mappingFile: mapping, recordsFile: records,
      mappingCardId: parts[0]!.cardId, recordsCardId: parts[1]!.cardId } }) };
  return { checkout, appData, data, overview, revalidate: vi.fn(async () => {}) };
}

it('retains a branchless correction through normal Git cleanup so the next delta can use it', async () => {
  const { checkout, appData, overview, revalidate } = fixture();
  const a = overview.baseCommit;
  const review = await reviewCheckoutPath(appData, await makeReviewCheckout(appData, checkout, a));
  const prepare = (value: string) => {
    writeFileSync(join(review, value === 'B' ? mapping : retired), JSON.stringify({ count: value }));
    git(review, 'commit', '--no-gpg-sign', '-qam', 'Correction ' + value);
    return git(review, 'rev-parse', 'HEAD').trim();
  };
  const receive = (base: string, commit: string) => receiveCorrectionObjects({
    checkout, selectedHead: a, review, base, commit, revalidate,
  });

  // Keep the receiver's branch, private refs, FETCH_HEAD and unfinished edits at A.
  git(checkout, 'update-ref', 'refs/branchloom/test-bookmark', a);
  const fetchHead = join(checkout, '.git', 'FETCH_HEAD');
  writeFileSync(fetchHead, a + '\t\tlocal fixture\n');
  const state = () => ({ ...sourceState(checkout), fetch: readFileSync(fetchHead),
    refs: git(checkout, 'for-each-ref', '--format=%(refname) %(objectname) %(symref)') });
  const before = state();
  const b = prepare('B');
  expect(await hasLocalReviewCommit(checkout, b)).toBe(false);
  await receive(a, b);
  expect(state()).toEqual(before);

  const packs = join(checkout, '.git', 'objects', 'pack');
  const files = readdirSync(packs);
  expect(files.some(name => name.endsWith('.pack'))).toBe(true);
  const old = new Date(Date.now() - 15 * 24 * 60 * 60 * 1000);
  for (const name of files) utimesSync(join(packs, name), old, old);
  git(checkout, 'gc');
  expect(await hasLocalReviewCommit(checkout, b)).toBe(true);
  expect(git(checkout, 'show', b + ':' + mapping)).toBe('{"count":"B"}');
  expect(state()).toEqual(before);

  const c = prepare('C');
  expect(await hasLocalReviewCommit(checkout, c)).toBe(false);
  await receive(b, c);
  expect(git(checkout, 'rev-parse', c + '^').trim()).toBe(b);
  for (const name of readdirSync(packs)) utimesSync(join(packs, name), old, old);
  git(checkout, 'gc');
  expect(git(checkout, 'show', c + ':' + mapping)).toBe('{"count":"B"}');
  expect(git(checkout, 'show', c + ':' + retired)).toBe('{"count":"C"}');
  expect(revalidate).toHaveBeenCalledTimes(2);
  expect(state()).toEqual(before);
}, 60_000);

it('builds two independent parent commits on a nonempty base, excluding the dirty owner tree and index', async () => {
  const f = fixture();
  const before = sourceState(f.checkout);
  expect(before.status).toContain('MM notes.txt');
  const { receipt, result } = await prepareJointCheckout(f);
  const path = await confirmedJointFolder(f.appData, receipt);
  expect(f.revalidate).toHaveBeenCalledOnce();
  expect(sourceState(f.checkout)).toEqual(before);
  expect(receipt.outcome).toBe('fields-passed');
  expect(result.fieldTest).toMatchObject({ passed: true, rows: 2, fields: 1 });
  expect(result.baseCommit).toBe(f.overview.baseCommit);
  expect(result.contributions.map(({ cardId, runId }) => [cardId, runId]))
    .toEqual(f.overview.parts.map(part => [part.cardId, part.runId]));
  const [first, second] = result.contributions.map(row => row.commit);
  const parents = (commit: string) => git(path, 'show', '-s', '--format=%P', commit).trim().split(' ');
  expect(git(path, 'rev-parse', 'HEAD').trim()).toBe(result.commit);
  expect(parents(result.commit)).toEqual([first, second]);
  expect(parents(first!)).toEqual([result.baseCommit]);
  expect(parents(second!)).toEqual([result.baseCommit]);
  const changes = (commit: string) => git(path, 'diff-tree', '--no-commit-id', '-r',
    '--name-status', '--no-renames', result.baseCommit, commit, '--').trimEnd().split(/\r?\n/).sort();
  expect(changes(first!)).toEqual(['D\t' + retired, 'M\t' + mapping]);
  expect(changes(second!)).toEqual(['A\t' + records]);
  expect(changes(result.commit)).toEqual(['A\t' + records, 'D\t' + retired, 'M\t' + mapping]);
  expect(git(path, 'show', first + ':' + mapping)).toBe(mappingText);
  expect(git(path, 'show', second + ':' + mapping)).toBe('{"count":"old"}\n');
  expect(git(path, 'show', second + ':' + retired)).toBe('retired\n');
  expect(git(path, 'show', second + ':' + records)).toBe(recordsText);
  expect(readFileSync(join(path, mapping), 'utf8')).toBe(mappingText);
  expect(readFileSync(join(path, records), 'utf8')).toBe(recordsText);
  expect(readFileSync(join(path, 'notes.txt'), 'utf8')).toBe('committed notes\n');
  for (const absent of [retired, 'only-staged.txt', 'untracked.txt', 'ignored.txt'])
    expect(existsSync(join(path, absent))).toBe(false);
  expect(result.files.find(row => row.path === retired)).toMatchObject({
    deleted: true, bytes: 0, cardId: f.overview.parts[0]!.cardId });
  expect(git(path, 'status', '--porcelain', '--ignored')).toBe('');
  expect(git(path, 'remote')).toBe('');
}, 60_000);

it('reads two Luau modules from one verified Git copy and preserves a same-size edit without certifying it', async () => {
  const price = 'Shared/Price.luau', stock = 'Shared/Stock.luau';
  const priceText = 'return function(stock) return stock.units * 3 end\r\n', stockText = 'return { units = 7 }\n';
  const f = fixture([file(price, priceText), file(stock, stockText)]);
  mkdirSync(join(f.checkout, 'Shared'));
  writeFileSync(join(f.checkout, stock), 'return { units = 2 }\n');
  const before = sourceState(f.checkout);

  const { receipt, result } = await prepareJointCheckout(f);
  const folder = await confirmedJointFolder(f.appData, receipt);
  expect(receipt.outcome).toBe('assembled');
  expect(result.fieldTest).toBeNull();
  expect(result.files.map(row => [row.path, row.cardId])).toEqual([[price, f.overview.parts[0]!.cardId], [stock, f.overview.parts[1]!.cardId]]);
  const parents = git(folder, 'show', '-s', '--format=%P', result.commit).trim().split(' ');
  expect(parents).toEqual(result.contributions.map(row => row.commit));
  expect(parents.map(parent => git(folder, 'diff-tree', '--no-commit-id', '-r', '--name-only', result.baseCommit, parent).trim()))
    .toEqual([price, stock]);
  expect(git(folder, 'show', parents[0] + ':' + price)).toBe(priceText);
  expect(git(folder, 'show', parents[1] + ':' + stock)).toBe(stockText);
  // Only the selection reader is needed. No Rojo service, editor or script execution.
  const modules = await readRojoSelection(result.files.map(row => join(folder, row.path)));
  expect([...modules]).toEqual([['Price', priceText], ['Stock', stockText]]);
  const reopen = () => prepareJointCheckout({ ...f, previous: receipt, localOnly: true });
  expect((await reopen()).result.commit).toBe(result.commit);

  // The paths, sizes and Git HEAD still match. The actual content no longer does.
  const edited = stockText.replace('7', '9');
  writeFileSync(join(folder, stock), edited);
  expect(readFileSync(join(folder, '.git', 'HEAD'), 'utf8').trim()).toBe(result.commit);
  await expect(confirmedJointFolder(f.appData, receipt)).rejects.toThrow('verändert');
  await expect(reopen()).rejects.toThrow('verändert');
  expect(readdirSync(join(f.appData, 'joint-previews'))).toEqual([receipt.directory]);
  expect(readFileSync(join(folder, stock), 'utf8')).toBe(edited);
  expect(readFileSync(join(folder, price), 'utf8')).toBe(priceText);
  expect(sourceState(f.checkout)).toEqual(before);
}, 60_000);

it.each([mapping, 'SRC/mapping.json', 'notes.txt/nested.json'])(
  'rejects a conflicting contribution or base path %s and clears only its private staging folder', async other => {
    const f = fixture(other);
    const before = sourceState(f.checkout);
    await expect(prepareJointCheckout(f)).rejects.toThrow('denselben Pfad');
    expect(f.revalidate).not.toHaveBeenCalled();
    expect(readdirSync(join(f.appData, 'joint-previews'))).toEqual([]);
    expect(sourceState(f.checkout)).toEqual(before);
  }, 35_000);

it.each(['confirmed', 'offline', 'cancelled'])(
  'keeps manual edits during final validation and never certifies the altered tree (%s)', async outcome => {
    const f = fixture();
    const previews = join(f.appData, 'joint-previews');
    const before = sourceState(f.checkout);
    let edited = '';
    const stop = new AbortController();
    f.revalidate.mockImplementation(async () => {
      edited = join(previews, readdirSync(previews)[0]!, 'notes.txt');
      writeFileSync(edited, 'manual change\n');
      if (outcome === 'offline') throw Error('Coordinator unavailable');
      if (outcome === 'cancelled') stop.abort(new Error('Stopped by owner'));
    });
    const expected = outcome === 'offline' ? 'Coordinator unavailable' : outcome === 'cancelled' ? 'Stopped by owner' : 'verändert';
    await expect(prepareJointCheckout({ ...f, signal: stop.signal })).rejects.toThrow(expected);
    expect(f.revalidate).toHaveBeenCalledOnce();
    expect(existsSync(edited)).toBe(true);
    expect(readFileSync(edited, 'utf8')).toBe('manual change\n');
    expect(sourceState(f.checkout)).toEqual(before);
  }, 60_000);
