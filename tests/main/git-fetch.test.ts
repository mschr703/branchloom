import { afterEach, describe, expect, it, vi } from 'vitest';
import { spawnSync } from 'node:child_process';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gitDefaults, saveGitDefaults } from '../../src/main/git-defaults';
import { fetchProblem, fetchRemote, GitFetchSchedule } from '../../src/main/git-fetch';
import { fetchEnvironment } from '../../src/main/git-fetch-environment';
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
    // What newer versions of Git say as soon as they must not ask.
    expect(fetchProblem('fatal: unable to get password from user')).toBe('sign-in');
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

describe('fetching without a window', () => {
  const quote = (path: string) => `'${path.replaceAll('\\', '/')}'`;
  /** Stands in for ssh. It notes its arguments and then runs the server's side right here. */
  function program(root: string, name: string, body: string) {
    const file = join(root, 'tools', name);
    mkdirSync(join(root, 'tools'), { recursive: true });
    writeFileSync(file, `#!/bin/sh\n${body}\n`); chmodSync(file, 0o755);
    return file;
  }
  const answering = (log: string) => `printf '%s\\n' "$*" >> ${quote(log)}\nfor last; do :; done\neval "$last"`;
  /** Takes back the helpers of this computer, so that only the ones of the test count. */
  const ownHelpersOnly = (path: string) => git(path, 'config', '--add', 'credential.helper', '');
  afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });

  it.each([
    ['the setting core.sshCommand', (path: string, tool: string) => git(path, 'config', 'core.sshCommand', `${quote(tool)} -i synthetic`), 'ssh', '-i synthetic -oBatchMode=yes'],
    ['GIT_SSH', (_: string, tool: string) => vi.stubEnv('GIT_SSH', tool), 'ssh', '-oBatchMode=yes'],
    ['GIT_SSH_COMMAND', (_: string, tool: string) => vi.stubEnv('GIT_SSH_COMMAND', quote(tool)), 'ssh', '-oBatchMode=yes'],
    ['plink', (path: string, tool: string) => git(path, 'config', 'core.sshCommand', quote(tool)), 'plink', '-batch'],
  ])('keeps the own program from %s and forbids it to ask', async (_, use, name, start) => {
    const { root, path, remote, store, project, push } = fixture(), log = join(root, 'ssh.log');
    use(path, program(root, name, answering(log)));
    git(path, 'remote', 'set-url', 'origin', `ssh://synthetic.invalid${remote.startsWith('/') ? '' : '/'}${remote.replaceAll('\\', '/')}`);
    const commit = push('two\n');
    expect(await fetchRemote(store, project.id, new Date(), true)).toMatchObject({ problem: null });
    expect(git(path, 'rev-parse', 'refs/remotes/origin/main')).toBe(commit);
    expect(readFileSync(log, 'utf8')).toMatch(new RegExp(`^${start} `));
  });

  it('does not start an unknown SSH program by itself, only when the person fetches', async () => {
    const { root, path, remote, store, project } = fixture(), log = join(root, 'ssh.log');
    git(path, 'config', 'core.sshCommand', quote(program(root, 'company-login', answering(log))));
    git(path, 'remote', 'set-url', 'origin', `ssh://synthetic.invalid${remote.startsWith('/') ? '' : '/'}${remote.replaceAll('\\', '/')}`);
    expect(await fetchRemote(store, project.id, new Date(), true)).toMatchObject({ problem: 'program' });
    expect(existsSync(log)).toBe(false);
    expect(await fetchRemote(store, project.id)).toMatchObject({ problem: null });
    expect(existsSync(log)).toBe(true);
  });

  it('reads the program out of a command the way Git does', () => {
    const { path } = fixture();
    const command = (value: string, variant = '') => {
      vi.stubEnv('GIT_SSH_COMMAND', value); vi.stubEnv('GIT_SSH_VARIANT', variant);
      const { env } = fetchEnvironment(path, true);
      return env.GIT_ALLOW_PROTOCOL!.includes('ssh') ? env.GIT_SSH_COMMAND : null;
    };
    expect(command('"C:/Program Files/OpenSSH/ssh.exe" -i key')).toBe('"C:/Program Files/OpenSSH/ssh.exe" -i key -oBatchMode=yes');
    expect(command('C:\\\\Windows\\\\System32\\\\OpenSSH\\\\ssh.exe')).toBe('C:\\\\Windows\\\\System32\\\\OpenSSH\\\\ssh.exe -oBatchMode=yes');
    expect(command('/opt/my\\ tools/ssh')).toBe('/opt/my\\ tools/ssh -oBatchMode=yes');
    expect(command("'C:\\PuTTY\\TortoisePlink.exe'")).toBe("'C:\\PuTTY\\TortoisePlink.exe' -batch");
    for (const other of ['putty.exe', 'KEY=1 ssh', '/opt/ssh/wrapper', "'unfinished", '']) if (other) expect(command(other), other).toBeNull();
    expect(command('/opt/ssh/wrapper', 'ssh')).toBe('/opt/ssh/wrapper -oBatchMode=yes');
    expect(command('ssh', 'simple')).toBeNull();
  });

  /** A server that always asks for a sign-in and notes what it got. */
  async function guarded(path: string) {
    const seen: (string | undefined)[] = [];
    const server = createServer((request, response) => {
      seen.push(request.headers.authorization);
      response.writeHead(request.headers.authorization ? 404 : 401, { 'www-authenticate': 'Basic realm="synthetic"' }).end();
    });
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    git(path, 'remote', 'set-url', 'origin', `http://127.0.0.1:${(server.address() as AddressInfo).port}/shop.git`);
    ownHelpersOnly(path);
    return { seen, close: () => new Promise(resolve => { server.close(resolve); server.closeAllConnections(); }) };
  }

  it('never starts the helper of portable Git that opens a window, but keeps the others', async () => {
    const { root, path, store, project } = fixture(), marker = join(root, 'window'), login = join(root, 'login');
    const selector = program(root, 'git-credential-helper-selector', `echo open >> ${quote(marker)}`), server = await guarded(path);
    try {
      git(path, 'config', '--add', 'credential.helper', selector.replaceAll('\\', '/'));
      for (const automatic of [true, false]) expect(await fetchRemote(store, project.id, new Date(), automatic)).toMatchObject({ problem: 'program' });
      expect(existsSync(marker)).toBe(false);
      writeFileSync(login, git(path, 'remote', 'get-url', 'origin').replace('http://', 'http://name:synthetic@').replace('/shop.git', '\n'));
      git(path, 'config', '--add', 'credential.helper', `store --file=${quote(login)}`);
      expect(await fetchRemote(store, project.id, new Date(), true)).toMatchObject({ problem: 'missing' });
      expect(server.seen.at(-1)).toBe(`Basic ${Buffer.from('name:synthetic').toString('base64')}`);
      expect(existsSync(marker)).toBe(false);
    } finally { await server.close(); }
  });

  it('starts an unknown helper only when the person fetches, also if it is set for one address', async () => {
    const { root, path, store, project } = fixture(), marker = join(root, 'window'), server = await guarded(path);
    try {
      git(path, 'config', `credential.${git(path, 'remote', 'get-url', 'origin').replace('/shop.git', '')}.helper`, `!f() { echo open >> ${quote(marker)}; }; f`);
      expect(await fetchRemote(store, project.id, new Date(), true)).toMatchObject({ problem: 'program' });
      expect(existsSync(marker)).toBe(false);
      expect(await fetchRemote(store, project.id)).toMatchObject({ problem: 'sign-in' });
      expect(existsSync(marker)).toBe(true);
    } finally { await server.close(); }
  });

  it('leaves the usual helpers alone', () => {
    const { path } = fixture(); ownHelpersOnly(path);
    for (const helper of ['manager', 'manager-core', 'wincred', 'store', 'cache --timeout=60', 'osxkeychain', '!/usr/bin/gh auth git-credential', "!'C:\\Program Files\\GitHub CLI\\gh.exe' auth git-credential",
      'C:/Program\\ Files/Git/mingw64/bin/git-credential-manager.exe']) {
      git(path, 'config', '--replace-all', 'credential.helper', helper, '.');
      const { env, withheld } = fetchEnvironment(path, true);
      expect([withheld, Object.values(env).includes('credential.helper')], helper).toEqual([false, false]);
    }
  });

  it('does not count a helper that the settings have taken back', () => {
    const { path } = fixture();
    git(path, 'config', '--add', 'credential.helper', 'helper-selector'); ownHelpersOnly(path); git(path, 'config', '--add', 'credential.helper', 'store');
    expect(fetchEnvironment(path, true).withheld).toBe(false);
    git(path, 'config', '--add', 'credential.helper', 'helper-selector');
    expect(fetchEnvironment(path, true).withheld).toBe(true);
    // Taken back for one address only, it still counts for the others.
    git(path, 'config', '--add', 'credential.https://example.invalid.helper', '');
    expect(fetchEnvironment(path, true).withheld).toBe(true);
  });

  /** Its helper writes a sign of life. The process number in a shell is not the one that Windows knows. */
  async function hanging() {
    const all = fixture(), note = join(all.root, 'alive'), size = () => existsSync(note) ? statSync(note).size : 0;
    git(all.path, 'config', 'core.sshCommand', quote(program(all.root, 'ssh', `(while :; do echo . >> ${quote(note)}; sleep 0.1; done) & wait`)));
    git(all.path, 'remote', 'set-url', 'origin', 'ssh://synthetic.invalid/shop.git');
    const goesOn = async (wait = 2_000) => { const before = size(); await new Promise(resolve => setTimeout(resolve, wait)); return size() > before; };
    return { ...all, goesOn, started: () => vi.waitFor(() => expect(size()).toBeGreaterThan(2), { timeout: 20_000 }) };
  }

  it('ends every process of a fetch that takes too long', async () => {
    const { store, project, started, goesOn } = await hanging();
    const timers = vi.spyOn(globalThis, 'setTimeout'), attempt = fetchRemote(store, project.id);
    await started();
    const limit = timers.mock.calls.find(([, wait]) => wait === 90_000)![0];
    timers.mockRestore();
    expect(await goesOn()).toBe(true);
    limit();
    expect(await attempt).toMatchObject({ problem: 'offline' });
    expect(await goesOn()).toBe(false);
  });

  it('does not wait for something that outlives Git and still holds its output', async () => {
    const { root, store, project, path, started } = await hanging(), over = join(root, 'over');
    // Its own shell is gone, so Windows no longer knows that it belongs to Git. It ends by itself when the test is over.
    const outlives = `( (for i in 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15 16 17 18 19 20 21 22 23 24 25 26 27 28 29 30; do [ -e ${quote(over)} ] && exit; sleep 1; done) & )`;
    const alive = `while :; do echo . >> ${quote(join(root, 'alive'))}; sleep 0.1; done`;
    git(path, 'config', 'core.sshCommand', quote(program(root, 'ssh', `${outlives}\n${alive}`)));
    const timers = vi.spyOn(globalThis, 'setTimeout'), attempt = fetchRemote(store, project.id);
    await started();
    const limit = timers.mock.calls.find(([, wait]) => wait === 90_000)![0];
    timers.mockRestore();
    limit();
    try { expect(await Promise.race([attempt, new Promise(resolve => setTimeout(resolve, 10_000, 'still waiting'))])).toMatchObject({ problem: 'offline' }); }
    finally { writeFileSync(over, ''); await attempt; }
  });

  it('ends a running fetch when the app closes and does not call that a failure', async () => {
    const { store, project, save, started, goesOn } = await hanging();
    save({ autoFetch: true });
    const schedule = new GitFetchSchedule(store), attempt = schedule.tick();
    await started();
    schedule.stop();
    await attempt;
    expect(await goesOn()).toBe(false);
    expect(gitDefaults(store, project.id).fetch).toMatchObject({ problem: null, lastAttemptAt: null });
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
