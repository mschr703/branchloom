import { execFileSync } from 'node:child_process';
import { lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { dropLinks, LINK_STAYS } from '../../src/main/linked-folders';

vi.mock('node:fs', async original => {
  const real = await original<typeof import('node:fs')>();
  return { ...real, unlinkSync: vi.fn(real.unlinkSync) };
});

// Only Windows needs this, but the links can be looked at everywhere.
const platform = 'win32';
let root: string, tree: string, outside: string;
const put = (folder: string, file: string, body = file) => { mkdirSync(dirname(join(folder, file)), { recursive: true }); writeFileSync(join(folder, file), body); };
const link = (name: string, target = outside) => { mkdirSync(dirname(join(tree, name)), { recursive: true }); symlinkSync(target, join(tree, name), 'junction'); };
const isLink = (name: string) => lstatSync(join(tree, name), { throwIfNoEntry: false })?.isSymbolicLink();
const git = (...args: string[]) => execFileSync('git', args, { cwd: tree, windowsHide: true });
const behind = () => ['tone.txt', 'deep/voice.txt'].map(file => readFileSync(join(outside, file), 'utf8'));

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'branchloom-links-')); tree = join(root, 'tree'); outside = join(root, 'outside');
  put(outside, 'tone.txt'); put(outside, 'deep/voice.txt'); put(tree, 'app.txt');
  git('init', '-q');
  // Git knows the files that are behind the links by now.
  for (const file of ['sounds/tone.txt', 'assets/shared sounds/deep/voice.txt', 'tools/tone.txt']) put(tree, file);
  git('add', '-A');
  for (const folder of ['sounds', 'assets/shared sounds', 'tools']) { rmSync(join(tree, folder), { recursive: true }); link(folder); }
});
afterEach(() => { vi.mocked(unlinkSync).mockClear(); rmSync(root, { recursive: true, force: true, maxRetries: 5 }); });

it('takes away the links that Git would walk through, and nothing behind them', () => {
  expect(dropLinks(tree, { platform }).sort()).toEqual(['assets/shared sounds', 'sounds', 'tools']);
  expect(['assets/shared sounds', 'sounds', 'tools'].map(isLink)).toEqual([undefined, undefined, undefined]);
  expect([behind(), readFileSync(join(tree, 'app.txt'), 'utf8')]).toEqual([['tone.txt', 'deep/voice.txt'], 'app.txt']);
  expect(dropLinks(tree, { platform })).toEqual([]);
});

it('leaves the links that belong there, and an ignored one unless Git is about to write into it', () => {
  put(tree, '.gitignore', 'cache/\ncache\n'); link('cache');
  expect(dropLinks(tree, { platform, keep: ['tools'] }).sort()).toEqual(['assets/shared sounds', 'sounds']);
  expect([isLink('tools'), isLink('cache')]).toEqual([true, true]);
  expect(dropLinks(tree, { platform, keep: ['tools'], coming: ['cache/new/tone.txt'] })).toEqual(['cache']);
  expect(behind()).toEqual(['tone.txt', 'deep/voice.txt']);
});

it('keeps every link when one of them cannot go', () => {
  const real = vi.mocked(unlinkSync).getMockImplementation()!;
  vi.mocked(unlinkSync).mockImplementation(path => { if (String(path).endsWith('tools')) throw Object.assign(new Error('busy'), { code: 'EBUSY' }); real(path); });
  try { expect(() => dropLinks(tree, { platform })).toThrow(LINK_STAYS); } finally { vi.mocked(unlinkSync).mockImplementation(real); }
  expect(['assets/shared sounds', 'sounds', 'tools'].map(isLink)).toEqual([true, true, true]);
  expect(readFileSync(join(tree, 'sounds', 'tone.txt'), 'utf8')).toBe('tone.txt');
  expect(behind()).toEqual(['tone.txt', 'deep/voice.txt']);
});

it.runIf(process.platform !== 'win32')('does nothing where Git keeps the link itself', () => {
  expect(dropLinks(tree)).toEqual([]);
  expect(isLink('sounds')).toBe(true);
});
