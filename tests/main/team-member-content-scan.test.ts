import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { scanTeamMemberCommittedContent } from '../../src/main/team-member-content-scan';

const calls = vi.hoisted(() => ({ git: 0 }));
vi.mock('node:child_process', async original => {
  const real = await original<typeof import('node:child_process')>();
  return { ...real, spawnSync: (...given: Parameters<typeof real.spawnSync>) => { calls.git++; return real.spawnSync(...given); } };
});

const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-member-content-'));
  roots.push(root);
  const git = (...args: string[]): string => {
    const result = spawnSync('git', args, { cwd: root, encoding: 'utf8', windowsHide: true });
    if (result.status !== 0) throw new Error(String(result.stderr));
    return result.stdout.trim();
  };
  const commit = (message: string): string => {
    git('add', '-A');
    git('-c', 'user.name=Synthetic', '-c', 'user.email=synthetic@example.invalid',
      'commit', '-qm', message);
    return git('rev-parse', 'HEAD');
  };
  git('init', '-q');
  writeFileSync(join(root, 'README.md'), 'Synthetic project.\n');
  const baseCommit = commit('base');
  const scan = (headCommit = git('rev-parse', 'HEAD')) =>
    scanTeamMemberCommittedContent({ worktreePath: root, baseCommit, headCommit });
  return { root, git, commit, baseCommit, scan };
}

it('allows a bounded text-only commit without modifying the repository', () => {
  const f = fixture();
  mkdirSync(join(f.root, 'src'));
  writeFileSync(join(f.root, 'src', 'app.ts'), 'export const answer = 42;\n');
  const headCommit = f.commit('safe change');
  const result = f.scan(headCommit);
  expect(result).toMatchObject({ allowed: true, blockers: [], scannedBlobs: 1 });
  expect(result.scannedBytes).toBeGreaterThan(0);
  expect(f.git('status', '--porcelain')).toBe('');
  expect(f.git('rev-parse', 'HEAD')).toBe(headCommit);
  expect(JSON.stringify(result)).not.toContain(f.root);
});

it('screens intermediate committed blobs even when the final diff is harmless', () => {
  const f = fixture();
  const sampleSecret = `ghp_${'X'.repeat(25)}`;
  writeFileSync(join(f.root, 'src.txt'), `token=${sampleSecret}\n`);
  f.commit('intermediate secret');
  writeFileSync(join(f.root, 'src.txt'), 'safe final content\n');
  f.commit('replace secret');
  const result = f.scan();
  expect(result.allowed).toBe(false);
  expect(result.blockers).toContainEqual({ path: 'src.txt', category: 'credential' });
  expect(JSON.stringify(result)).not.toContain(sampleSecret);
});

it('inspects original Git objects even when a local replace ref hides a credential', () => {
  const f = fixture();
  const originalBranch = f.git('symbolic-ref', '--short', 'HEAD');
  const sampleSecret = `ghp_${'X'.repeat(25)}`;
  writeFileSync(join(f.root, 'src.txt'), sampleSecret);
  const originalHead = f.commit('original result');
  f.git('checkout', '-q', '-b', 'alternative', f.baseCommit);
  writeFileSync(join(f.root, 'src.txt'), 'harmless replacement');
  const replacement = f.commit('replacement result');
  f.git('checkout', '-q', originalBranch);
  f.git('replace', originalHead, replacement);
  const result = f.scan(originalHead);
  expect(result.allowed).toBe(false);
  expect(result.blockers).toContainEqual({ path: 'src.txt', category: 'credential' });
  expect(JSON.stringify(result)).not.toContain(sampleSecret);
});

it('blocks sensitive paths, LFS pointers, binary and oversized blobs by exact path', () => {
  const f = fixture();
  writeFileSync(join(f.root, '.env.local'), 'SYNTHETIC=1\n');
  writeFileSync(join(f.root, 'large.txt'), 'a'.repeat(512 * 1024 + 1));
  writeFileSync(join(f.root, 'binary.dat'), Buffer.from([1, 2, 0, 3]));
  writeFileSync(join(f.root, 'asset.txt'),
    `version https://git-lfs.github.com/spec/v1\noid sha256:${'0'.repeat(64)}\nsize 4\n`);
  f.commit('unsafe payloads');
  const blockers = f.scan().blockers;
  expect(blockers).toContainEqual({ path: '.env.local', category: 'sensitive-path' });
  expect(blockers).toContainEqual({ path: 'large.txt', category: 'oversize' });
  expect(blockers).toContainEqual({ path: 'binary.dat', category: 'binary' });
  expect(blockers).toContainEqual({ path: 'asset.txt', category: 'lfs-pointer' });
});

it('reads ordinary words in a file name as words and still stops at a key', () => {
  const f = fixture();
  for (const name of ['task-dependency-graph-view.tsx', 'risk-assessment-for-2027-draft.md', 'laughs_FromTheSecondRowOfSeats.txt'])
    writeFileSync(join(f.root, name), 'Synthetic.\n');
  f.commit('ordinary names');
  expect(f.scan()).toMatchObject({ allowed: true, blockers: [] });
  writeFileSync(join(f.root, `sk-${'X'.repeat(25)}.txt`), 'Synthetic.\n');
  f.commit('key in a name');
  expect(f.scan().blockers).toEqual([{ path: '[unsafe path]', category: 'unsafe-path' }]);
});

it('blocks committed symlinks and gitlinks even if a later commit removes them', () => {
  const f = fixture();
  // Use the index directly so the fixture works on Windows without symlink privileges.
  const blob = f.git('hash-object', '-w', '--stdin');
  f.git('update-index', '--add', '--cacheinfo', `120000,${blob},linked-file`);
  f.git('update-index', '--add', '--cacheinfo', `160000,${f.baseCommit},vendor/module`);
  f.git('-c', 'user.name=Synthetic', '-c', 'user.email=synthetic@example.invalid',
    'commit', '-qm', 'temporary links');
  f.git('rm', '-q', '--cached', 'linked-file', 'vendor/module');
  f.git('-c', 'user.name=Synthetic', '-c', 'user.email=synthetic@example.invalid',
    'commit', '-qm', 'remove links');
  const blockers = f.scan().blockers;
  expect(blockers).toContainEqual({ path: 'linked-file', category: 'symlink' });
  expect(blockers).toContainEqual({ path: 'vendor/module', category: 'submodule' });
});

it('fails closed on unrelated history and excessive commit count', () => {
  const f = fixture();
  const unrelated = '0'.repeat(40);
  expect(f.scan(unrelated).allowed).toBe(false);
  writeFileSync(join(f.root, 'step.txt'), 'first');
  const staleHead = f.commit('first');
  writeFileSync(join(f.root, 'step.txt'), 'second');
  f.commit('second');
  expect(f.scan(staleHead).blockers).toContainEqual({ path: '[history]', category: 'invalid-history' });
  for (let index = 0; index < 31; index += 1) {
    writeFileSync(join(f.root, 'step.txt'), String(index));
    f.commit(`step ${index}`);
  }
  expect(f.scan().blockers).toContainEqual({ path: '[history]', category: 'inspection-limit' });
});

const png = (size: number) => Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0]), randomBytes(size - 10)]);

it('lets images, sounds and models of up to 10 MB through, also long ones in text form', () => {
  const f = fixture();
  mkdirSync(join(f.root, 'assets'));
  for (const name of ['train.png', 'bell.OGG', 'station.rbxl', 'wagon.glb']) writeFileSync(join(f.root, 'assets', name), png(2_000));
  writeFileSync(join(f.root, 'assets', 'sky.png'), png(10 * 1024 * 1024));
  writeFileSync(join(f.root, 'assets', 'hill.obj'), 'v 0.1 0.2 0.3\n'.repeat(60_000));
  f.commit('assets');
  expect(f.scan()).toMatchObject({ allowed: true, blockers: [], scannedBlobs: 6, unreadable: 5 });
});

it('blocks an asset over 10 MB and a result over 25 MB', () => {
  const f = fixture();
  writeFileSync(join(f.root, 'big.png'), png(10 * 1024 * 1024 + 1));
  f.commit('one big picture');
  expect(f.scan().blockers).toEqual([{ path: 'big.png', category: 'large-asset' }]);
  const g = fixture();
  for (const name of ['a.png', 'b.wav', 'c.fbx']) writeFileSync(join(g.root, name), png(9 * 1024 * 1024));
  g.commit('27 MB');
  expect(g.scan().blockers).toEqual([{ path: '[content]', category: 'inspection-limit' }]);
});

it('blocks programs by their name and by their first bytes, whatever they are called', () => {
  const f = fixture(), rest = Buffer.alloc(64);
  writeFileSync(join(f.root, 'setup.exe'), png(600 * 1024));
  writeFileSync(join(f.root, 'physics.dll'), 'not even a program');
  for (const [name, start] of [['win.png', [0x4d, 0x5a]], ['linux.ogg', [0x7f, 0x45, 0x4c, 0x46]], ['mac.glb', [0xcf, 0xfa, 0xed, 0xfe]], ['fat.fbx', [0xca, 0xfe, 0xba, 0xbe]], ['tool', [0x4d, 0x5a]]] as const)
    writeFileSync(join(f.root, name), Buffer.concat([Buffer.from(start), rest]));
  f.commit('programs');
  const { allowed, blockers } = f.scan();
  expect(allowed).toBe(false);
  for (const path of ['setup.exe', 'physics.dll', 'win.png', 'linux.ogg', 'mac.glb', 'fat.fbx', 'tool']) expect(blockers).toContainEqual({ path, category: 'program' });
  expect(blockers.every(({ category }) => category === 'program')).toBe(true);
});

it('still finds a key that lies readable in a picture or a long model', () => {
  const f = fixture(), secret = `ghp_${'X'.repeat(25)}`;
  writeFileSync(join(f.root, 'note.png'), Buffer.concat([png(500), Buffer.from(` ${secret} `), Buffer.alloc(4)]));
  writeFileSync(join(f.root, 'scene.gltf'), 'a'.repeat(600 * 1024) + ` ${secret} `);
  f.commit('keys');
  expect(f.scan().blockers).toEqual(expect.arrayContaining([{ path: 'note.png', category: 'credential' }, { path: 'scene.gltf', category: 'credential' }]));
});

it('is as strict as the strictest name when the same content lies in two places', () => {
  const f = fixture(), bytes = png(600 * 1024);
  writeFileSync(join(f.root, 'sky.png'), bytes); writeFileSync(join(f.root, 'sky.dat'), bytes);
  f.commit('twice');
  expect(f.scan().blockers).toEqual([{ path: 'sky.dat', category: 'oversize' }]);
});

it('starts Git as often for many files as for one', () => {
  const count = (files: number) => {
    const f = fixture();
    for (let index = 0; index < files; index++) writeFileSync(join(f.root, `${index}.txt`), `text ${index}\n`);
    const head = f.commit('files');
    calls.git = 0;
    expect(f.scan(head)).toMatchObject({ allowed: true, scannedBlobs: files });
    return calls.git;
  };
  expect(count(40)).toBe(count(1));
});

it('reads every kind of content whole, one after another', () => {
  const f = fixture(), key = `ghp_${'X'.repeat(25)}`;
  // Content that looks like what Git writes between two files, without a line end, empty and with other letters.
  const odd = ['', 'no line end', `${'a'.repeat(40)} blob 3\nabc\n`, 'Grüße 🚂\n', '\n\n'];
  odd.forEach((text, index) => writeFileSync(join(f.root, `${index}.txt`), text));
  writeFileSync(join(f.root, 'picture.png'), Buffer.from([0x89, 0x50, 0, 10, 0xff, 10]));
  writeFileSync(join(f.root, 'zz.txt'), `token ${key}\n`);
  const result = f.scan(f.commit('odd'));
  expect(result.blockers).toEqual([{ path: 'zz.txt', category: 'credential' }]);
  expect(result).toMatchObject({ scannedBlobs: 7, unreadable: 1, scannedBytes: [...odd, `token ${key}\n`].reduce((sum, text) => sum + Buffer.byteLength(text), 6) });
});
