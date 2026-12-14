import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync,
  rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, sep } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { prepareEmptyTeamCheckout, readTeamCheckoutHead } from '../../src/main/team-agent-checkout';
import { emptyTeamCommit, emptyTeamCommitBody } from '../../src/main/team-agent-seed';

const temp = realpathSync.native(tmpdir());
const member = randomUUID();
const roots: string[] = [];
function sandbox() {
  const root = mkdtempSync(join(temp, 'bl-checkout-'));
  roots.push(root);
  return root;
}
afterEach(() => {
  vi.unstubAllEnvs();
  for (const root of roots.splice(0)) {
    if (dirname(root) !== temp || !basename(root).startsWith('bl-checkout-')) throw new Error('Invalid test directory');
    rmSync(root, { recursive: true, force: true, maxRetries: 3 });
  }
});

function git(directory: string, args: string[], input = '') {
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^GIT_/i.test(key)));
  return execFileSync('git', ['-C', directory, ...args], { windowsHide: true, encoding: 'utf8', input,
    env: { ...env, GIT_CONFIG_GLOBAL: process.platform === 'win32' ? 'NUL' : '/dev/null', GIT_CONFIG_NOSYSTEM: '1',
      GIT_TERMINAL_PROMPT: '0', GIT_ALLOW_PROTOCOL: '' }, stdio: 'pipe' }).trim();
}

it('prepares a single empty main branch concurrently and supports the member worker’s worktree command', async () => {
  const root = sandbox(); const workspace = randomUUID(); const project = randomUUID();
  const paths = await Promise.all(Array.from({ length: 5 }, () => prepareEmptyTeamCheckout(root, workspace, project, member)));
  const checkout = paths[0]!;
  expect(new Set(paths).size).toBe(1);
  expect(readdirSync(dirname(checkout))).toEqual([basename(checkout)]);
  expect(readdirSync(checkout)).toEqual(['.git']);
  if (process.platform !== 'win32') expect(statSync(checkout).mode & 0o077).toBe(0);
  expect(git(checkout, ['symbolic-ref', 'HEAD'])).toBe('refs/heads/main');
  expect(git(checkout, ['cat-file', 'commit', 'HEAD'])).toBe(emptyTeamCommitBody(project).trim());
  expect(git(checkout, ['ls-tree', '-r', 'HEAD'])).toBe('');
  expect(git(checkout, ['status', '--porcelain'])).toBe('');
  const run = randomUUID(); const worktree = join(root, 'runs', project, run);
  git(checkout, ['worktree', 'add', '-b', 'branchloom/member-' + run, worktree, emptyTeamCommit(project)]);
  expect(await readTeamCheckoutHead(worktree)).toBe(emptyTeamCommit(project));
  writeFileSync(join(worktree, 'work.txt'), 'draft');
  expect(existsSync(join(checkout, 'work.txt'))).toBe(false);
  expect(await prepareEmptyTeamCheckout(root, workspace, project.toUpperCase(), member)).toBe(checkout);
  expect(readFileSync(join(worktree, 'work.txt'), 'utf8')).toBe('draft');
});

it('uses a project-specific commit across devices and isolates workspaces', async () => {
  const first = sandbox(); const second = sandbox(); const workspace = randomUUID(); const project = randomUUID();
  const [a, b, c, d] = await Promise.all([
    prepareEmptyTeamCheckout(first, workspace, project, member), prepareEmptyTeamCheckout(second, workspace, project, member),
    prepareEmptyTeamCheckout(first, randomUUID(), project, member), prepareEmptyTeamCheckout(first, workspace, randomUUID(), member),
  ]);
  expect(new Set([a, b, c, d]).size).toBe(4);
  const heads = await Promise.all([a, b, c, d].map(readTeamCheckoutHead));
  expect(heads.slice(0, 3)).toEqual(Array(3).fill(emptyTeamCommit(project)));
  expect(heads[3]).not.toBe(heads[0]);
});

it('ignores inherited Git paths, identity, templates and hooks', async () => {
  const root = sandbox(); const template = join(root, 'template'); const hooks = join(root, 'hooks');
  mkdirSync(template); mkdirSync(hooks);
  writeFileSync(join(template, 'unexpected'), 'unexpected');
  writeFileSync(join(hooks, 'reference-transaction'), '#!/bin/sh\nexit 1\n', { mode: 0o700 });
  writeFileSync(join(root, '.gitconfig'), '[init]\n\ttemplateDir = "' + template.replaceAll('\\', '/') +
    '"\n[core]\n\thooksPath = "' + hooks.replaceAll('\\', '/') + '"\n[user]\n\tuseConfigOnly = true\n');
  vi.stubEnv('HOME', root);
  vi.stubEnv('GIT_DIR', join(root, 'wrong-git'));
  vi.stubEnv('GIT_WORK_TREE', root);
  vi.stubEnv('GIT_OBJECT_DIRECTORY', join(root, 'wrong-objects'));
  vi.stubEnv('GIT_TEMPLATE_DIR', template);
  vi.stubEnv('GIT_CONFIG_COUNT', '1');
  vi.stubEnv('GIT_CONFIG_KEY_0', 'core.hooksPath');
  vi.stubEnv('GIT_CONFIG_VALUE_0', hooks);
  vi.stubEnv('GIT_DEFAULT_HASH', 'sha256');
  vi.stubEnv('GIT_COMMITTER_NAME', 'Synthetic');
  const project = randomUUID();
  const checkout = await prepareEmptyTeamCheckout(root, randomUUID(), project, member);
  expect(await readTeamCheckoutHead(checkout)).toBe(emptyTeamCommit(project));
  expect(existsSync(join(root, 'wrong-git'))).toBe(false);
  expect(existsSync(join(root, 'wrong-objects'))).toBe(false);
  expect(existsSync(join(checkout, '.git', 'unexpected'))).toBe(false);
  expect(existsSync(join(checkout, '.git', 'logs'))).toBe(false);
  expect(readFileSync(join(checkout, '.git', 'config'), 'utf8')).not.toMatch(/user|Synthetic|hooksPath/i);
});

it('reports missing paths, non-repositories, unborn branches, subdirectories and unavailable Git without paths', async () => {
  const root = sandbox(); const folder = join(root, 'unterordner');
  await expect(readTeamCheckoutHead('relative')).rejects.toThrow(/absolut/);
  await expect(readTeamCheckoutHead(folder)).rejects.toThrow('Der lokale Ordner wurde nicht gefunden.');
  await expect(readTeamCheckoutHead(root)).rejects.toThrow(/Git-Arbeitskopie/);
  git(root, ['init', '--template=', '--quiet']);
  await expect(readTeamCheckoutHead(root)).rejects.toThrow(/Commit/);
  mkdirSync(folder);
  await expect(readTeamCheckoutHead(folder)).rejects.toThrow(/Unterordner/);
  for (const key of Object.keys(process.env)) if (/^path$/i.test(key)) vi.stubEnv(key, folder);
  await expect(readTeamCheckoutHead(root)).rejects.toThrow(/Git wurde nicht gefunden/);
});

it('never reinitializes existing folders or resets a changed HEAD or user files', async () => {
  const root = sandbox(); const workspace = randomUUID(); const project = randomUUID();
  const prepare = () => prepareEmptyTeamCheckout(root, workspace, project, member);
  const checkout = await prepare();
  const file = join(checkout, 'local.txt');
  writeFileSync(file, 'local draft');
  expect(await prepare()).toBe(checkout);
  const head = git(checkout, ['hash-object', '-t', 'commit', '-w', '--stdin'], emptyTeamCommitBody(randomUUID()));
  git(checkout, ['update-ref', 'refs/heads/main', head]);
  await expect(prepare()).rejects.toThrow(/unverändert/);
  expect(await readTeamCheckoutHead(checkout)).toBe(head);
  expect(readFileSync(file, 'utf8')).toBe('local draft');
  renameSync(checkout, join(root, 'moved'));
  mkdirSync(checkout);
  writeFileSync(file, 'outside project');
  await expect(prepare()).rejects.toThrow();
  expect(readdirSync(checkout)).toEqual(['local.txt']);
  expect(readFileSync(file, 'utf8')).toBe('outside project');
});

it('rejects invalid IDs, path redirects and junctions before writing', async () => {
  const root = sandbox(); const workspace = randomUUID(); const project = randomUUID();
  await expect(prepareEmptyTeamCheckout(root, '../elsewhere', project, member)).rejects.toThrow(/Ungültig/);
  await expect(prepareEmptyTeamCheckout(root, workspace, project + '/..', member)).rejects.toThrow(/Ungültig/);
  await expect(prepareEmptyTeamCheckout('relative', workspace, project, member)).rejects.toThrow(/absolut/);
  await expect(prepareEmptyTeamCheckout(root + sep + 'nested' + sep + '..', workspace, project, member)).rejects.toThrow(/absolut/);
  expect(readdirSync(root)).toEqual([]);
  const outside = sandbox();
  const redirect = join(root, 'redirect');
  symlinkSync(outside, redirect, 'junction');
  await expect(prepareEmptyTeamCheckout(redirect, workspace, project, member)).rejects.toThrow(/Verknüpfung/);
  const checkout = await prepareEmptyTeamCheckout(root, workspace, project, member);
  const linkedParent = join(root, 'linked-parent');
  symlinkSync(dirname(checkout), linkedParent, 'junction');
  await expect(readTeamCheckoutHead(join(linkedParent, basename(checkout)))).rejects.toThrow(/Verknüpfung/);
  const moved = join(root, 'moved');
  renameSync(checkout, moved);
  symlinkSync(moved, checkout, 'junction');
  await expect(readTeamCheckoutHead(checkout)).rejects.toThrow(/Verknüpfung/);
  await expect(prepareEmptyTeamCheckout(root, workspace, project, member)).rejects.toThrow(/Verknüpfung/);
  const redirectedWorkspace = randomUUID();
  if (basename(checkout) === project) symlinkSync(outside, join(dirname(dirname(checkout)), redirectedWorkspace), 'junction');
  else {
    const target = await prepareEmptyTeamCheckout(root, redirectedWorkspace, project, member);
    renameSync(target, join(root, 'displaced'));
    symlinkSync(outside, target, 'junction');
  }
  await expect(prepareEmptyTeamCheckout(root, redirectedWorkspace, project, member)).rejects.toThrow(/Verknüpfung/);
  expect(readdirSync(outside)).toEqual([]);
});

it('declines an unmarked repository even if its HEAD still matches the seed', async () => {
  const root = sandbox(); const workspace = randomUUID(); const project = randomUUID();
  const checkout = await prepareEmptyTeamCheckout(root, workspace, project, member);
  const marker = join(checkout, '.git', 'branchloom-team');
  renameSync(marker, join(root, 'marker'));
  await expect(prepareEmptyTeamCheckout(root, workspace, project, member)).rejects.toThrow(/unverändert/);
  expect(existsSync(marker)).toBe(false);
  expect(await readTeamCheckoutHead(checkout)).toBe(emptyTeamCommit(project));
});
