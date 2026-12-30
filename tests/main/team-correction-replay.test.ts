import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished } from 'vitest';
import type { DiffGit } from '../../src/main/diff-review';
import { withFolderTree } from '../../src/main/folder-tree';
import { removeFolder } from '../../src/main/remove-folder';
import { compareCorrectionReplay } from '../../src/main/team-correction-replay';
import { memberGitEnvironment } from '../../src/main/team-member-content-scan';

function folder() {
  const cwd = mkdtempSync(join(tmpdir(), 'replay-test-'));
  onTestFinished(() => removeFolder(cwd));
  const git: DiffGit = (args, maxBuffer) => execFileSync('git', args,
    { cwd, env: memberGitEnvironment(), encoding: 'utf8', windowsHide: true, maxBuffer });
  git(['init', '-q', '--template='], 1024);
  git(['config', 'core.autocrlf', 'false'], 1024);
  const tree = (name: string, value: string) => {
    writeFileSync(join(cwd, name), value);
    git(['add', '--', name], 1024);
    return git(['write-tree'], 1024).trim();
  };
  return { cwd, tree, git, index: () => readFileSync(join(cwd, '.git', 'index')) };
}

it('combines separate edits from two object stores, retaining BOM, CRLF, both indexes and open work', async () => {
  const own = folder(), team = folder(), path = 'Route über Land.txt';
  const a = '\uFEFFcity\r\nstation\r\nforest\r\nbridge\r\nmountain';
  const b = a.replace('city', 'village'), d = a.replace('mountain', 'lake');
  const baseCommit = own.tree(path, a), currentCommit = team.tree(path, b);
  const ownFile = join(own.cwd, path), theirFile = join(team.cwd, path);
  writeFileSync(ownFile, d);
  writeFileSync(theirFile, 'local unfinished work');
  const oldIndexes = [own.index(), team.index()];
  const compare = () => withFolderTree(own.cwd, (changedTree, earlier) =>
    compareCorrectionReplay({ baseCommit, currentCommit, changedTree, changedPaths: [path], earlier, current: team.git }));
  const proposal = await compare();
  expect(proposal).toEqual({ status: 'ready', token: expect.stringMatching(/^[a-f0-9]{64}$/),
    files: [{ path, mode: '100644', before: b, after: b.replace('mountain', 'lake'), combined: true }] });
  expect([own.index(), team.index()]).toEqual(oldIndexes);
  expect(readFileSync(ownFile, 'utf8')).toBe(d);
  expect(readFileSync(theirFile, 'utf8')).toBe('local unfinished work');
  writeFileSync(ownFile, d + ' shore');
  const updated = await compare();
  expect(updated.status).toBe('ready');
  if (updated.status === 'ready' && proposal.status === 'ready') expect(updated.token).not.toBe(proposal.token);
});

it('cannot substitute the earlier copy for a missing object in a partial target, even on a matching file ID', async () => {
  const own = folder(), path = 'map.txt';
  const baseCommit = own.tree(path, 'old'), changedTree = own.tree(path, 'new');
  const partial: DiffGit = (args, max) => {
    if (args[0] === 'cat-file') throw Error('missing object');
    return own.git(args, max);
  };
  for (const currentCommit of [baseCommit, changedTree]) {
    await expect(compareCorrectionReplay({ baseCommit, currentCommit, changedTree, changedPaths: [path],
      earlier: own.git, current: partial })).rejects.toThrow();
  }
});

// Exact object bytes let the same tests cover names and modes that cannot coexist on a Windows volume.
type Files = Record<string, string | Buffer | [string, string]>;
function replay(a: Files, b: Files, d: Files, changedPaths = ['map.txt']) {
  const baseCommit = 'a'.repeat(40), currentCommit = 'b'.repeat(40), changedTree = 'd'.repeat(40);
  const outputs = new Map<string, string>();
  for (const [tree, files] of [[baseCommit, a], [currentCommit, b], [changedTree, d]] as const) {
    let rows = '';
    for (const [path, entry] of Object.entries(files)) {
      const [mode, data] = Array.isArray(entry) ? entry : ['100644', entry] as const;
      const bytes = Buffer.from(data);
      const id = createHash('sha1').update('blob ' + bytes.length + '\0').update(bytes).digest('hex');
      rows += mode + ' blob ' + id + '\t' + path + '\0';
      outputs.set(id, bytes.toString('utf8'));
    }
    outputs.set(tree, rows);
  }
  const read: DiffGit = args => outputs.get(args[0] === 'ls-tree' ? args[3]! : args[2]!)!;
  return compareCorrectionReplay({ baseCommit, currentCommit, changedTree, changedPaths, earlier: read, current: read });
}

const a = { 'map.txt': 'town\n' }, b = { 'map.txt': 'park\n' }, d = { 'map.txt': 'station\n' };

it('returns no partial files if one line has competing edits, even with an independent addition', async () => {
  expect(await replay(a, b, { ...d, 'extra.txt': 'extra' }, ['extra.txt', 'map.txt']))
    .toEqual({ status: 'conflict', paths: ['map.txt'] });
});

it('proposes only the new delta and never resubmits an identical result', async () => {
  expect(await replay(a, b, b)).toEqual({ status: 'unchanged' });
  expect(await replay(a, b, { ...b, 'new.txt': 'green' }, ['map.txt', 'new.txt'])).toMatchObject({
    status: 'ready', files: [{ path: 'new.txt', before: null, after: 'green', combined: false }],
  });
  expect(await replay(a, a, d)).toMatchObject({ status: 'ready', files: [{ before: 'town\n', after: 'station\n' }] });
});

it('does not silently add over another addition, restore deleted files, delete, rename or change modes', async () => {
  for (const result of [await replay({}, b, d), await replay(a, {}, d), await replay(a, b, {}),
    await replay(a, a, { 'station.txt': 'town\n' }, ['map.txt', 'station.txt']),
    await replay(a, { 'map.txt': ['100755', 'park'] }, d)]) {
    expect(result).toEqual({ status: 'conflict', paths: ['map.txt'] });
  }
});

it('rejects Windows aliases, non-regular files, partial lists and undecodable, binary or sensitive text', async () => {
  for (const other of ['Map.txt', 'map.txt/inner.txt']) {
    await expect(replay({}, { [other]: 'occupied' }, d)).rejects.toThrow();
  }
  await expect(replay(a, a, { ...d, 'extra.txt': 'hidden' })).rejects.toThrow();
  await expect(replay(a, a, d, ['map.txt', 'map.txt'])).rejects.toThrow();
  for (const value of [Buffer.from([0xff, 0x80]), 'bad\0text', 'password=example-value', 'version https://git-lfs.github.com/spec/v1\n'])
    await expect(replay(a, a, { 'map.txt': value })).rejects.toThrow();
  await expect(replay(a, a, { 'map.txt': ['120000', 'target'] })).rejects.toThrow();
});
