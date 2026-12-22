import { afterEach, describe, expect, it, vi } from 'vitest';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gitDefaults, saveGitDefaults } from '../../src/main/git-defaults';
import { fetchProblem, fetchRemote, GitFetchSchedule } from '../../src/main/git-fetch';
import { StudioStore } from '../../src/main/store';
import type { GitDefaults } from '../../src/shared/git-defaults';

const roots: string[] = [], stores: StudioStore[] = [];
afterEach(() => {
  for (const store of stores.splice(0)) if (store.db.open) store.close();
  for (const root of roots.splice(0)) {
    try { rmSync(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 }); }
    catch (error) {
      if (process.platform !== 'win32' || !['EPERM', 'EBUSY', 'ENOTEMPTY'].includes((error as NodeJS.ErrnoException).code ?? '')) throw error;
    }
  }
});

function git(cwd: string, ...args: string[]) {
  const result = spawnSync('git', ['-c', 'user.name=Studio Test', '-c', 'user.email=studio-test@example.invalid', '-c', 'core.autocrlf=false', ...args],
    { cwd, encoding: 'utf8', windowsHide: true });
  if (result.status !== 0) throw new Error(String(result.stderr || result.error));
  return result.stdout.trim();
}

/** Somebody else pushes from their own clone. No network and no real account. */
function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-git-fetch-'));
  roots.push(root);
  const other = join(root, 'other'), remote = join(root, 'remote.git'), path = join(root, 'shop');
  mkdirSync(other); mkdirSync(join(root, 'app-data'));
  git(other, 'init', '-q', '-b', 'main');
  writeFileSync(join(other, 'app.txt'), 'one\n');
  git(other, 'add', '-A'); git(other, 'commit', '-qm', 'One');
  git(root, 'clone', '-q', '--bare', other, remote);
  git(root, 'clone', '-q', remote, path);
  git(other, 'remote', 'add', 'origin', remote);
  const push = (text: string, branch = 'main') => { writeFileSync(join(other, 'app.txt'), text); git(other, 'commit', '-qam', text); git(other, 'push', '-q', 'origin', `HEAD:${branch}`); return git(other, 'rev-parse', 'HEAD'); };
  const store = new StudioStore(join(root, 'app-data', 'studio.sqlite'));
  stores.push(store);
  const project = store.createProject({ name: 'Synthetic', path });
  const save = (change: Partial<GitDefaults>, projectId = project.id) => {
    const view = gitDefaults(store, projectId);
    return saveGitDefaults(store, { projectId, repositoryId: view.repositoryId, defaults: { ...view.defaults, ...change } });
  };
  return { root, other, remote, path, store, project, push, save };
}

/** Everything a person works with. Only refs/remotes may differ after a fetch. */
const work = (path: string) => [git(path, 'rev-parse', 'HEAD'), git(path, 'symbolic-ref', 'HEAD'), git(path, 'status', '--porcelain', '--ignored'),
  git(path, 'for-each-ref', '--format=%(refname) %(objectname)', 'refs/heads', 'refs/tags', 'refs/stash'), readFileSync(join(path, '.git', 'index')).toString('hex'),
  readFileSync(join(path, 'app.txt'), 'utf8'), existsSync(join(path, '.git', 'FETCH_HEAD')) ? readFileSync(join(path, '.git', 'FETCH_HEAD'), 'utf8') : null].join('\n--\n');

describe('fetching a repository', () => {
  it('updates the remote branches and nothing else', async () => {
    const { path, other, store, project, push } = fixture();
    writeFileSync(join(path, 'app.txt'), 'unsaved\n'); writeFileSync(join(path, 'note.txt'), 'mine\n');
    const before = work(path), commit = push('two\n');
    git(other, 'tag', 'v1'); git(other, 'push', '-q', 'origin', 'v1');
    const state = await fetchRemote(store, project.id, new Date('2026-03-01T10:00:00Z'));
    expect(state).toEqual({ remote: 'origin', lastSuccessAt: '2026-03-01T10:00:00.000Z', lastAttemptAt: '2026-03-01T10:00:00.000Z', problem: null, nextAt: null });
    expect(git(path, 'rev-parse', 'refs/remotes/origin/main')).toBe(commit);
    expect(work(path)).toBe(before);
    expect(gitDefaults(store, project.id).fetch).toEqual(state);
  });

  it('never writes local branches, even if the repository is configured that way', async () => {
    const { path, store, project, push } = fixture();
    git(path, 'config', 'remote.origin.fetch', '+refs/heads/*:refs/heads/*'); git(path, 'config', 'fetch.prune', 'true');
    git(path, 'update-ref', 'refs/remotes/origin/gone', 'HEAD'); git(path, 'branch', 'side');
    const before = work(path); push('two\n', 'side');
    expect((await fetchRemote(store, project.id)).problem).toBeNull();
    expect(work(path)).toBe(before);
    expect(git(path, 'rev-parse', '--verify', 'refs/remotes/origin/gone')).toBeTruthy();
  });

  it.skipIf(process.platform === 'win32')('runs no repository hook', async () => {
    const { root, path, store, project, push } = fixture();
    const hook = join(path, '.git', 'hooks', 'reference-transaction');
    writeFileSync(hook, `#!/bin/sh\necho ran >> "${join(root, 'hook.txt')}"\n`); chmodSync(hook, 0o755);
    push('two\n');
    await fetchRemote(store, project.id);
    expect(existsSync(join(root, 'hook.txt'))).toBe(false);
  });

  it('keeps the last successful fetch after a failure and recovers', async () => {
    const { root, remote, store, project, save } = fixture();
    save({ autoFetch: true, fetchMinutes: 5 });
    await fetchRemote(store, project.id, new Date('2026-03-01T10:00:00Z'));
    renameSync(remote, join(root, 'away'));
    const failed = await fetchRemote(store, project.id, new Date('2026-03-01T10:05:00Z'));
    expect(failed).toEqual({ remote: 'origin', lastSuccessAt: '2026-03-01T10:00:00.000Z', lastAttemptAt: '2026-03-01T10:05:00.000Z', problem: 'missing', nextAt: '2026-03-01T10:15:00.000Z' });
    // Waiting twice as long each time, but never longer than six hours.
    expect((await fetchRemote(store, project.id, new Date('2026-03-01T10:15:00Z'))).nextAt).toBe('2026-03-01T10:35:00.000Z');
    renameSync(join(root, 'away'), remote);
    expect(await fetchRemote(store, project.id, new Date('2026-03-01T10:35:00Z'))).toMatchObject({ lastSuccessAt: '2026-03-01T10:35:00.000Z', problem: null, nextAt: '2026-03-01T10:40:00.000Z' });
  });

  it('chooses the remote of the base branch and does not guess between several', async () => {
    const { root, path, remote, store, project, save } = fixture();
    git(path, 'remote', 'rename', 'origin', 'team/main'); git(root, 'clone', '-q', '--bare', remote, join(root, 'fork.git'));
    expect((await fetchRemote(store, project.id)).remote).toBe('team/main');
    git(path, 'branch', '--unset-upstream', 'main'); git(path, 'remote', 'add', 'fork', join(root, 'fork.git'));
    expect(await fetchRemote(store, project.id)).toMatchObject({ remote: null, problem: 'no-remote' });
    git(path, 'fetch', '-q', 'fork');
    save({ baseRef: 'refs/remotes/fork/main' });
    expect(await fetchRemote(store, project.id)).toMatchObject({ remote: 'fork', problem: null });
  });

  it('says so when there is no remote', async () => {
    const { path, store, project } = fixture();
    git(path, 'remote', 'remove', 'origin');
    expect(await fetchRemote(store, project.id)).toMatchObject({ remote: null, lastSuccessAt: null, problem: 'no-remote' });
  });

  it('starts only one fetch at a time for a repository', async () => {
    const { path, store, project } = fixture();
    mkdirSync(join(path, 'web'));
    const nested = store.createProject({ name: 'Nested', path: join(path, 'web') });
    const [first, second] = [fetchRemote(store, project.id), fetchRemote(store, nested.id)];
    expect(second).toBe(first);
    await first;
  });

  it('names the reason without repeating addresses or credentials', () => {
    expect(fetchProblem("fatal: could not read Username for 'https://token@example.invalid': terminal prompts disabled")).toBe('sign-in');
    expect(fetchProblem('git@example.invalid: Permission denied (publickey).')).toBe('sign-in');
    expect(fetchProblem('Host key verification failed.')).toBe('sign-in');
    expect(fetchProblem('fatal: unable to access: The requested URL returned error: 403')).toBe('sign-in');
    expect(fetchProblem('fatal: unable to access: Could not resolve host: example.invalid')).toBe('offline');
    expect(fetchProblem('ssh: connect to host example.invalid port 22: Connection timed out')).toBe('offline');
    expect(fetchProblem("fatal: '/x' does not appear to be a git repository")).toBe('missing');
    expect(fetchProblem('remote: Repository not found.')).toBe('missing');
    expect(fetchProblem('something else')).toBe('failed');
  });
});

describe('automatic fetching', () => {
  const at = (time: string) => new Date(`2026-03-01T${time}:00Z`);

  it('stays off until it is switched on and then waits for the interval', async () => {
    const { store, project, save } = fixture();
    const run = vi.fn(fetchRemote), schedule = new GitFetchSchedule(store, run);
    await schedule.tick(at('10:00'));
    expect(run).not.toHaveBeenCalled();
    save({ autoFetch: true, fetchMinutes: 15 });
    await schedule.tick(at('10:00')); await schedule.tick(at('10:14'));
    expect(run).toHaveBeenCalledTimes(1);
    await schedule.tick(at('10:15'));
    expect(run).toHaveBeenCalledTimes(2);
    save({ autoFetch: false });
    await schedule.tick(at('12:00'));
    expect(run).toHaveBeenCalledTimes(2);
    expect(gitDefaults(store, project.id).fetch).toMatchObject({ lastSuccessAt: at('10:15').toISOString(), nextAt: null });
  });

  it('fetches a repository once for all of its projects and skips a missing folder', async () => {
    const { root, path, store, save } = fixture();
    mkdirSync(join(path, 'web'));
    store.createProject({ name: 'Nested', path: join(path, 'web') });
    mkdirSync(join(root, 'gone')); store.createProject({ name: 'Gone', path: join(root, 'gone') }); rmSync(join(root, 'gone'), { recursive: true });
    save({ autoFetch: true });
    const run = vi.fn(fetchRemote);
    await new GitFetchSchedule(store, run).tick(at('10:00'));
    expect(run).toHaveBeenCalledTimes(1);
  });

  it('continues with the saved time after a restart', async () => {
    const { root, store, save } = fixture();
    save({ autoFetch: true, fetchMinutes: 60 });
    await new GitFetchSchedule(store).tick(at('10:00'));
    store.close();
    const again = new StudioStore(join(root, 'app-data', 'studio.sqlite')); stores.push(again);
    const run = vi.fn(fetchRemote), schedule = new GitFetchSchedule(again, run);
    await schedule.tick(at('10:30'));
    expect(run).not.toHaveBeenCalled();
    await schedule.tick(at('11:00'));
    expect(run).toHaveBeenCalledTimes(1);
  });

  it('does nothing after it was stopped', async () => {
    const { store, save } = fixture();
    save({ autoFetch: true });
    const run = vi.fn(fetchRemote), schedule = new GitFetchSchedule(store, run);
    schedule.start(); schedule.stop();
    await schedule.tick(at('10:00'));
    expect(run).not.toHaveBeenCalled();
  });
});
