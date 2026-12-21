import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { inspectProjectRepository, isProjectGitPathTooLong, previewPublicPush, provisionProjectRepository,
  type ProjectCloneTransport, type ProjectGitSource } from '../../src/main/project-git-local';

const scratch: string[] = [];
const remote = 'https://github.com/sample-studio/game.git';
const empty = process.platform === 'win32' ? 'NUL' : '/dev/null';
const env = { ...Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^GIT_/i.test(name))),
  GIT_CONFIG_GLOBAL: empty, GIT_CONFIG_NOSYSTEM: '1', GIT_ALLOW_PROTOCOL: 'file', GIT_TERMINAL_PROMPT: '0' };
function git(cwd: string, ...args: string[]) {
  return execFileSync('git', ['-c', 'user.name=Tester', '-c', 'user.email=test@example.invalid',
    '-c', 'core.hooksPath=' + empty, '-c', 'core.autocrlf=false', ...args],
    { cwd, env, encoding: 'utf8', windowsHide: true, timeout: 10_000 }).trim();
}
function write(root: string, file: string, content: string | Buffer) {
  const path = join(root, file);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content);
}
function commit(root: string, message = 'Commit') {
  git(root, 'add', '-A');
  git(root, 'commit', '-qm', message);
  return git(root, 'rev-parse', 'HEAD');
}
function fixture() {
  // Windows can expose TEMP through an 8.3 alias. Compare and measure the actual
  // filesystem path returned by fs.promises.realpath in the checkout service.
  const tmp = realpathSync.native(mkdtempSync(join(tmpdir(), 'bl-local-')));
  scratch.push(tmp);
  const root = join(tmp, 'original'), parent = join(tmp, 'Project space');
  mkdirSync(root);
  mkdirSync(parent);
  git(root, 'init', '-q', '--template=', '-b', 'main');
  git(root, 'remote', 'add', 'origin', remote);
  write(root, 'info.txt', 'Starting point');
  const source = { fullName: 'sample-studio/game', branch: 'main', commit: commit(root, 'Start') };
  const clone: ProjectCloneTransport = async (target, url, branch) => {
    git(parent, 'clone', '-q', '--template=', '--no-local', '--no-checkout', '--single-branch', '--branch', branch, '--', root, target);
    git(target, 'remote', 'set-url', 'origin', url);
  };
  return { root, parent, source, clone };
}
afterEach(() => {
  vi.unstubAllEnvs();
  for (const root of scratch.splice(0)) rmSync(root, { recursive: true, force: true, maxRetries: 3 });
});

it('prepares two independent, real Git copies, reuses only the verified one and preserves local work', async () => {
  const { root, parent, source, clone } = fixture();
  vi.stubEnv('GIT_DIR', join(root, '.git'));
  vi.stubEnv('GIT_WORK_TREE', root);
  vi.stubEnv('GIT_CONFIG_COUNT', '1');
  vi.stubEnv('GIT_CONFIG_KEY_0', 'remote.origin.url');
  vi.stubEnv('GIT_CONFIG_VALUE_0', 'https://invalid.invalid/example/bad.git');
  const transport = vi.fn(clone);
  const first = await provisionProjectRepository(parent, source, transport);
  expect(first).toEqual({ path: join(parent, 'sample-studio--game'), commit: source.commit });
  expect(transport).toHaveBeenCalledWith(first.path, remote, 'main');
  expect(readFileSync(join(first.path, 'info.txt'), 'utf8')).toBe('Starting point');
  expect(await provisionProjectRepository(parent, source, transport)).toEqual(first);
  expect(transport).toHaveBeenCalledTimes(1);
  const api = { ...source, fullName: 'sample-studio/api' };
  const second = await provisionProjectRepository(parent, api, transport);
  expect(second.path).not.toBe(first.path);
  expect(git(second.path, 'remote', 'get-url', 'origin')).toBe('https://github.com/sample-studio/api.git');
  await expect(inspectProjectRepository(first.path, api)).rejects.toThrow();
  write(first.path, 'info.txt', 'My unfinished work');
  await expect(provisionProjectRepository(parent, source, transport)).rejects.toThrow();
  expect(readFileSync(join(first.path, 'info.txt'), 'utf8')).toBe('My unfinished work');
  expect(transport).toHaveBeenCalledTimes(2);
}, 30_000);

it('checks existing local roots, branches and exact tips without changing files or switching branches', async () => {
  const { root, parent, source } = fixture();
  git(root, 'remote', 'set-url', 'origin', 'git@github.com:Sample-Studio/Game.git');
  expect(await inspectProjectRepository(root, source)).toEqual({ path: root, commit: source.commit });
  await expect(inspectProjectRepository(root, { ...source, commit: 'a'.repeat(40) })).rejects.toThrow();
  await expect(inspectProjectRepository(root, { ...source, branch: 'release' })).rejects.toThrow();
  expect(git(root, 'branch', '--show-current')).toBe('main');
  git(root, 'switch', '-q', '--detach');
  await expect(inspectProjectRepository(root, source)).rejects.toThrow();
  await expect(inspectProjectRepository(parent, source)).rejects.toThrow();
}, 30_000);

it('rejects invalid names, nested checkouts, other files, linked parents and wrong tips before materializing files', async () => {
  const { root, parent, source, clone } = fixture();
  const transport = vi.fn(clone);
  const invalid: ProjectGitSource[] = [
    { ...source, fullName: 'user:token@github.com/org/project' }, { ...source, fullName: 'org/..' },
    { ...source, fullName: 'org/project.git' }, { ...source, fullName: '../other' },
    { ...source, branch: 'main^' }, { ...source, branch: '--upload-pack' }, { ...source, commit: 'short' },
  ];
  for (const bad of invalid) await expect(provisionProjectRepository(parent, bad, transport)).rejects.toThrow();
  const link = join(parent, 'linked');
  symlinkSync(root, link, process.platform === 'win32' ? 'junction' : 'dir');
  await expect(provisionProjectRepository(link, source, transport)).rejects.toThrow();
  await expect(provisionProjectRepository(root, source, transport)).rejects.toThrow();
  write(parent, 'sample-studio--game/existing.txt', 'preserve');
  await expect(provisionProjectRepository(parent, source, transport)).rejects.toThrow();
  expect(readFileSync(join(parent, 'sample-studio--game', 'existing.txt'), 'utf8')).toBe('preserve');
  expect(transport).not.toHaveBeenCalled();
  await expect(provisionProjectRepository(parent, { ...source, fullName: 'sample-studio/next', commit: 'c'.repeat(40) },
    transport)).rejects.toThrow();
  expect(existsSync(join(parent, 'sample-studio--next', 'info.txt'))).toBe(false);
}, 30_000);

it('refuses redirects, filters, duplicate URLs and untrusted transports and never echoes diagnostics', async () => {
  const { root, source, parent } = fixture();
  for (const [key, value] of [['url.https://elsewhere.invalid/.insteadOf', 'https://github.com/'],
    ['remote.origin.pushurl', 'https://example.invalid/another/repo'], ['filter.test.clean', 'unused'],
    ['include.path', 'unrelated'], ['remote.origin.url', remote]] as const) {
    git(root, 'config', '--add', key, value);
    await expect(inspectProjectRepository(root, source)).rejects.toThrow();
    git(root, 'config', '--unset-all', key);
  }
  git(root, 'config', 'remote.origin.url', 'file:///local-only');
  await expect(inspectProjectRepository(root, source)).rejects.toThrow();
  await expect(provisionProjectRepository(parent, source, async () => { throw Error('private diagnostic'); }))
    .rejects.not.toThrow('private diagnostic');
  const target = join(parent, 'sample-studio--game');
  expect(existsSync(target)).toBe(false);
  await expect(provisionProjectRepository(parent, source, async directory => {
    write(directory, 'pending.txt', 'keep');
    throw Error('interrupted');
  })).rejects.toThrow();
  expect(readFileSync(join(target, 'pending.txt'), 'utf8')).toBe('keep');
}, 30_000);

it('allows outgoing commits only on verified lineage and refuses hidden or redirected work', async () => {
  const { root, source } = fixture();
  write(root, 'info.txt', 'Local feature');
  const next = commit(root);
  await expect(inspectProjectRepository(root, source)).rejects.toThrow();
  expect(await inspectProjectRepository(root, source, { allowAhead: true })).toEqual({ path: root, commit: next });
  git(root, 'update-index', '--assume-unchanged', 'info.txt');
  write(root, 'info.txt', 'Unsaved');
  expect(git(root, 'status', '--porcelain')).toBe('');
  await expect(inspectProjectRepository(root, source, { allowAhead: true })).rejects.toThrow();
  git(root, 'update-index', '--no-assume-unchanged', 'info.txt');
  write(root, 'info.txt', 'Local feature');
  git(root, 'config', 'branch.main.remote', 'elsewhere');
  await expect(inspectProjectRepository(root, source, { allowAhead: true })).rejects.toThrow();
}, 30_000);

it('never overwrites a same-name file created during setup and refuses linked tree entries before checkout', async () => {
  const { root, parent, source, clone } = fixture();
  await expect(provisionProjectRepository(parent, source, async (...args) => {
    await clone(...args);
    write(args[0], 'info.txt', 'My new file');
  })).rejects.toThrow();
  expect(readFileSync(join(parent, 'sample-studio--game', 'info.txt'), 'utf8')).toBe('My new file');
  const blob = git(root, 'rev-parse', 'HEAD:info.txt');
  git(root, 'update-index', '--add', '--cacheinfo', '120000,' + blob + ',link');
  git(root, 'commit', '-qm', 'Link');
  const other = { ...source, fullName: 'sample-studio/next', commit: git(root, 'rev-parse', 'HEAD') };
  await expect(provisionProjectRepository(parent, other, clone)).rejects.toThrow();
  expect(existsSync(join(parent, 'sample-studio--next', 'link'))).toBe(false);
}, 30_000);

it('previews committed files at the exact authorized base, including intermediate versions, without pushing', async () => {
  const { root, source } = fixture();
  expect(await previewPublicPush(root, source, [])).toMatchObject({ allowed: false, reason: 'unchanged' });
  write(root, 'source/file.ts', 'const one = 1;');
  commit(root, 'Source file');
  write(root, 'source/file.ts', 'const one = 2;');
  write(root, 'docs/manual.md', 'Manual');
  const tip = commit(root, 'Manual');
  expect(await previewPublicPush(root, source, ['private/', 'docs/**/draft*.md'])).toEqual({
    allowed: true, reason: 'ready', base: source.commit, commit: tip, commits: 2, files: ['docs/manual.md', 'source/file.ts'],
  });
  expect(git(root, 'branch', '-r')).toBe('');
  expect(await previewPublicPush(root, { ...source, commit: undefined }, [])).toMatchObject({ allowed: false, reason: 'unverified' });
  expect(await previewPublicPush(root, source, ['../malformed'])).toMatchObject({ allowed: false, reason: 'unverified' });
  expect(await previewPublicPush(root, source, ['*.MD'])).toMatchObject({ allowed: false, reason: 'private', files: [] });
  write(root, 'local.txt', 'work in progress');
  expect(await previewPublicPush(root, source, [])).toMatchObject({ allowed: false, reason: 'unverified' });
}, 30_000);

it('finds removed paths, directory rules, hidden paths and partial wildcards across a merge', async () => {
  const { root, source } = fixture();
  git(root, 'switch', '-qc', 'feature');
  write(root, 'docs/.private/Draft-3.md', 'draft');
  commit(root);
  rmSync(join(root, 'docs/.private/Draft-3.md'));
  commit(root, 'Revert draft');
  git(root, 'switch', '-q', 'main');
  git(root, 'merge', '-q', '--no-ff', 'feature', '-m', 'Merge');
  for (const rule of ['docs/', 'docs/**/draft-?.md', '.private', '**/*.md']) {
    expect(await previewPublicPush(root, source, [rule])).toMatchObject({ allowed: false, reason: 'private', files: [] });
  }
}, 30_000);

it('blocks binary data, credential-shaped material in intermediate blobs and commit messages', async () => {
  const { root, source } = fixture();
  const fake = 'ghp' + '_' + 'x'.repeat(32);
  write(root, 'payload.txt', fake);
  commit(root);
  write(root, 'payload.txt', 'fixed');
  const clean = commit(root);
  const rejected = await previewPublicPush(root, source, []);
  expect(rejected).toMatchObject({ allowed: false, reason: 'sensitive', files: [] });
  expect(JSON.stringify(rejected)).not.toContain(fake);
  write(root, 'payload.txt', Buffer.from([0, 1, 2]));
  const binary = commit(root);
  expect(await previewPublicPush(root, { ...source, commit: clean }, [])).toMatchObject({ allowed: false, reason: 'unsafe' });
  write(root, 'payload.txt', 'ok');
  commit(root, fake);
  expect(await previewPublicPush(root, { ...source, commit: binary }, [])).toMatchObject({ allowed: false, reason: 'sensitive' });
}, 30_000);

it('refuses divergent history and cannot be convinced by a forced remote override', async () => {
  const { root, source } = fixture();
  git(root, 'switch', '-qc', 'other');
  write(root, 'work.txt', 'parallel work');
  const other = commit(root);
  git(root, 'switch', '-q', 'main');
  write(root, 'local.txt', 'local work');
  commit(root);
  await expect(inspectProjectRepository(root, { ...source, commit: other }, { allowAhead: true })).rejects.toThrow();
  expect(await previewPublicPush(root, { ...source, commit: other }, [])).toMatchObject({ allowed: false, reason: 'unverified' });
  git(root, 'remote', 'set-url', '--push', 'origin', 'https://github.com/sample-studio/elsewhere');
  expect(await previewPublicPush(root, source, [])).toMatchObject({ allowed: false, reason: 'unverified' });
}, 30_000);

it('screens home paths and sensitive filenames without returning them in the preview', async () => {
  const { root, source } = fixture();
  write(root, 'sample.txt', ['C:', 'Users', 'Example', 'Notes'].join('/'));
  const first = commit(root);
  expect(await previewPublicPush(root, source, [])).toMatchObject({ allowed: false, reason: 'sensitive', files: [] });
  write(root, '.env.local', 'synthetic');
  commit(root);
  expect(await previewPublicPush(root, { ...source, commit: first }, []))
    .toMatchObject({ allowed: false, reason: 'sensitive', files: [] });
}, 30_000);

it.skipIf(process.platform !== 'win32')('checks out paths beyond MAX_PATH at a 193-byte destination without changing Git settings', async () => {
  const { root, parent, source } = fixture();
  const file = 'module/' + 's'.repeat(96) + '/file.txt';
  write(root, file, 'Deep file');
  const current = { ...source, commit: commit(root) };
  const suffix = 'sample-studio--game';
  const folder = join(parent, 't'.repeat(193 - Buffer.byteLength(join(parent, suffix)) - 1));
  mkdirSync(folder);
  const local = await provisionProjectRepository(folder, current, async (target, url, branch) => {
    git(parent, '-c', 'core.longpaths=true', 'clone', '-q', '--template=', '--no-local', '--no-checkout',
      '--single-branch', '--branch', branch, '--', root, target);
    git(target, '-c', 'core.longpaths=true', 'remote', 'set-url', 'origin', url);
  });
  expect(Buffer.byteLength(local.path)).toBe(193);
  expect(readFileSync(join(local.path, file), 'utf8')).toBe('Deep file');
  expect(git(local.path, 'config', '--local', '--list')).not.toContain('core.longpaths');
  expect(await inspectProjectRepository(local.path, current)).toEqual(local);
}, 30_000);

it.skipIf(process.platform !== 'win32')('detects the Windows GIT_DIR byte limit before creating a partial checkout', async () => {
  const { parent, source, clone } = fixture();
  const suffix = 'sample-studio--game';
  const folder = join(parent, 'ü' + 't'.repeat(216 - Buffer.byteLength(join(parent, suffix)) - 3));
  const target = join(folder, suffix);
  expect(Buffer.byteLength(target)).toBe(216);
  mkdirSync(folder);
  const transport = vi.fn(clone);
  const issue = await provisionProjectRepository(folder, source, transport).catch(error => error);
  expect(isProjectGitPathTooLong(issue)).toBe(true);
  expect(issue).toMatchObject({ code: 'GIT_PATH_TOO_LONG' });
  expect(transport).not.toHaveBeenCalled();
  expect(existsSync(target)).toBe(false);
}, 30_000);
