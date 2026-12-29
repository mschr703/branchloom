import { afterEach, describe, expect, it, vi } from 'vitest';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { GitUploads, publicAddress, uploadProblem } from '../../src/main/git-upload';
import { worktreeRepositoryKey } from '../../src/main/git-worktree';
import { StudioStore } from '../../src/main/store';

vi.setConfig({ testTimeout: 120_000 });

/** What Git was asked while the app had to wait for it. On Windows every question takes a moment. */
const asked = vi.hoisted(() => [] as string[]);
vi.mock('node:child_process', async original => {
  const real = await original<typeof import('node:child_process')>();
  return { ...real, spawnSync: (...given: Parameters<typeof real.spawnSync>) => { if (given[0] === 'git') asked.push((given[1] ?? []).join(' ')); return real.spawnSync(...given); } };
});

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

/** The folder of the owner, a bare repository instead of GitHub and somebody else with a clone. No network and no real account. */
function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-git-upload-'));
  roots.push(root);
  const other = join(root, 'other'), remote = join(root, 'remote.git'), path = join(root, 'shop');
  mkdirSync(other); mkdirSync(join(root, 'app-data'));
  git(other, 'init', '-q', '-b', 'main');
  writeFileSync(join(other, 'app.txt'), 'one\n');
  git(other, 'add', '-A'); git(other, 'commit', '-qm', 'One');
  git(root, 'clone', '-q', '--bare', other, remote);
  git(root, 'clone', '-q', remote, path);
  git(other, 'remote', 'add', 'origin', remote);
  const store = new StudioStore(join(root, 'app-data', 'studio.sqlite'));
  stores.push(store);
  const changes: string[] = [];
  const uploads = new GitUploads(store, id => changes.push(id));
  let count = 0;
  const commit = (name = `file-${++count}.txt`, text = 'text\n') => { writeFileSync(join(path, name), text); git(path, 'add', '-A'); git(path, 'commit', '-qm', name); return git(path, 'rev-parse', 'HEAD'); };
  /** What „Übernehmen“ leaves behind: the branch went on, and the app knows from where to where. */
  const adopt = (name?: string) => { const before = git(path, 'rev-parse', 'HEAD'), after = commit(name); uploads.note(path, before, after); return after; };
  const on = async () => uploads.set(path, true, (await uploads.view(path)).target!.place);
  const there = (branch = 'main') => git(remote, 'rev-parse', branch);
  const elsewhere = (name = 'other.txt') => { git(other, 'pull', '-q', '--no-rebase', 'origin', 'main'); writeFileSync(join(other, name), 'other\n'); git(other, 'add', '-A'); git(other, 'commit', '-qm', name); git(other, 'push', '-q', 'origin', 'HEAD:main'); return git(other, 'rev-parse', 'HEAD'); };
  return { root, other, remote, path, store, uploads, changes, commit, adopt, on, there, elsewhere };
}

describe('uploading adopted work', () => {
  it('has no background upload news in a plain folder but keeps explicit Git commands strict', async () => {
    const folder = mkdtempSync(join(tmpdir(), 'branchloom-no-git-'));
    roots.push(folder);
    const store = new StudioStore(join(folder, 'studio.sqlite'));
    stores.push(store);
    const changed = vi.fn(), uploads = new GitUploads(store, changed);
    await expect(uploads.news(null)).resolves.toBeNull();
    await expect(uploads.news(folder)).resolves.toBeNull();
    await expect(uploads.view(folder)).rejects.toThrow('Git-Repository');
    await expect(uploads.set(folder, true)).rejects.toThrow('Git-Repository');
    expect(changed).not.toHaveBeenCalled();
  });

  it('uploads nothing until somebody switches it on, and then also what was adopted right before', async () => {
    const { path, uploads, adopt, on, there } = fixture(), start = there();
    const after = adopt();
    await uploads.tick();
    expect(there()).toBe(start);
    expect(await uploads.view(path)).toMatchObject({ on: false, busy: false, problem: null });
    expect(await on()).toMatchObject({ on: true, problem: null, waiting: false, lastSuccessAt: expect.any(String) });
    expect(there()).toBe(after);
  });

  it('uploads by itself after every adoption and tells the window', async () => {
    const { path, uploads, changes, adopt, on, there } = fixture();
    await on();
    changes.length = 0;
    const after = adopt();
    await uploads.settled(path);
    expect(there()).toBe(after);
    expect(changes.length).toBeGreaterThanOrEqual(2);
    expect(await uploads.view(path)).toMatchObject({ waiting: false, problem: null });
  });

  it('stops at once when it is switched off', async () => {
    const { path, uploads, adopt, on, there } = fixture(), start = there();
    await on();
    expect(await uploads.set(path, false)).toMatchObject({ on: false, problem: null });
    adopt();
    await uploads.settled(path);
    await uploads.tick();
    expect(there()).toBe(start);
  });

  it('never uploads commits that nobody adopted, until the person says so', async () => {
    const { path, uploads, commit, adopt, on, there } = fixture(), start = there();
    await on();
    commit('own-1.txt'); commit('own-2.txt');
    const after = adopt();
    await uploads.settled(path);
    expect(there()).toBe(start);
    expect(await uploads.view(path)).toMatchObject({ problem: 'own-commits', own: 2, waiting: true, nextAt: null });
    expect(await uploads.upload(path)).toMatchObject({ problem: 'own-commits' });
    expect(there()).toBe(start);
    expect(await uploads.upload(path, true)).toMatchObject({ problem: null, waiting: false });
    expect(there()).toBe(after);
  });

  it('leaves commits at home that came after the adoption', async () => {
    const { path, uploads, commit, adopt, on, there } = fixture();
    const after = adopt();
    commit('own.txt');
    await on();
    expect(there()).toBe(after);
    expect(await uploads.view(path)).toMatchObject({ problem: null, waiting: false });
  });

  it('asks the remote first when it only looks as if there were own commits', async () => {
    const { path, remote, uploads, commit, adopt, on, there } = fixture();
    await on();
    commit('own.txt');
    // Uploaded another way, so this folder does not know about it.
    git(path, 'push', '-q', remote, 'main');
    const after = adopt();
    await uploads.settled(path);
    expect(there()).toBe(after);
  });

  it('never overwrites something newer and goes on once the person has fetched it', async () => {
    const { path, uploads, adopt, on, there, elsewhere } = fixture();
    await on();
    const newer = elsewhere(), after = adopt();
    await uploads.settled(path);
    expect(there()).toBe(newer);
    expect(await uploads.view(path)).toMatchObject({ problem: 'behind', waiting: true, nextAt: null });
    expect(await uploads.upload(path)).toMatchObject({ problem: 'behind' });
    expect(there()).toBe(newer);
    git(path, 'pull', '-q', '--no-rebase', '--no-edit', 'origin', 'main');
    expect(await uploads.upload(path)).toMatchObject({ problem: null, waiting: false });
    expect(there()).toBe(git(path, 'rev-parse', 'HEAD'));
    expect(git(path, 'merge-base', '--is-ancestor', after, 'HEAD')).toBe('');
  });

  it('never forces, whatever the repository has configured', async () => {
    const { path, uploads, adopt, on, there, elsewhere } = fixture();
    git(path, 'config', 'remote.origin.push', '+refs/heads/*:refs/heads/*');
    git(path, 'config', 'remote.origin.mirror', 'true');
    git(path, 'config', 'push.followTags', 'true');
    await on();
    const newer = elsewhere();
    adopt();
    await uploads.settled(path);
    expect(there()).toBe(newer);
    expect(await uploads.view(path)).toMatchObject({ problem: 'behind' });
  });

  it('uploads only this branch and no tag', async () => {
    const { path, remote, uploads, adopt, on } = fixture();
    git(path, 'config', 'push.followTags', 'true');
    git(path, 'branch', 'private');
    await on();
    const before = git(path, 'rev-parse', 'HEAD');
    writeFileSync(join(path, 'tagged.txt'), 'text\n'); git(path, 'add', '-A'); git(path, 'commit', '-qm', 'tagged');
    git(path, 'tag', '-a', 'v1', '-m', 'v1');
    uploads.note(path, before, git(path, 'rev-parse', 'HEAD'));
    await uploads.settled(path);
    adopt();
    await uploads.settled(path);
    expect(git(remote, 'for-each-ref', '--format=%(refname)')).toBe('refs/heads/main');
  });

  it('asks again when the folder is on another branch or has another address', async () => {
    const { root, path, remote, uploads, adopt, on, there } = fixture(), start = there();
    await on();
    git(path, 'switch', '-q', '-c', 'test');
    expect(await uploads.view(path)).toMatchObject({ on: true, problem: 'moved', waiting: false });
    adopt();
    await uploads.settled(path);
    expect(await uploads.view(path)).toMatchObject({ problem: 'moved', target: { branch: 'test' } });
    expect(git(remote, 'for-each-ref', '--format=%(refname)')).toBe('refs/heads/main');
    git(path, 'switch', '-q', 'main');
    git(path, 'merge', '-q', '--ff-only', 'test');
    git(root, 'clone', '-q', '--bare', remote, join(root, 'second.git'));
    git(path, 'remote', 'set-url', 'origin', join(root, 'second.git'));
    expect(await uploads.upload(path)).toMatchObject({ problem: 'moved' });
    expect(there()).toBe(start);
    expect(await on()).toMatchObject({ problem: null, waiting: false });
    expect(git(join(root, 'second.git'), 'rev-parse', 'main')).toBe(git(path, 'rev-parse', 'HEAD'));
    expect(there()).toBe(start);
  });

  it('does not switch on for a place the person has not seen', async () => {
    const { path, uploads } = fixture(), seen = (await uploads.view(path)).target!.place;
    git(path, 'switch', '-q', '-c', 'test');
    await expect(uploads.set(path, true, seen)).rejects.toThrow('changed since it was shown');
    expect(await uploads.view(path)).toMatchObject({ on: false });
  });

  it('names no target without a branch, without a remote or with several addresses', async () => {
    const { root, path, uploads } = fixture(), target = async () => (await uploads.view(path)).target;
    expect(await target()).toMatchObject({ branch: 'main' });
    git(path, 'config', '--add', 'remote.origin.pushurl', join(root, 'a.git'));
    git(path, 'config', '--add', 'remote.origin.pushurl', join(root, 'b.git'));
    expect(await target()).toBeNull();
    git(path, 'config', '--unset-all', 'remote.origin.pushurl');
    git(path, 'switch', '-q', '--detach');
    expect(await target()).toBeNull();
    git(path, 'switch', '-q', 'main');
    git(path, 'remote', 'remove', 'origin');
    expect(await target()).toBeNull();
  });

  it('goes to the branch that this one follows', async () => {
    const { path, remote, other, uploads, adopt, on } = fixture();
    git(other, 'push', '-q', 'origin', 'HEAD:develop'); git(path, 'fetch', '-q');
    git(path, 'branch', '-q', '--set-upstream-to=origin/develop');
    expect((await uploads.view(path)).target).toMatchObject({ branch: 'develop' });
    await on();
    const after = adopt();
    await uploads.settled(path);
    expect(git(remote, 'rev-parse', 'develop')).toBe(after);
    expect(git(remote, 'rev-parse', 'main')).not.toBe(after);
  });

  it('goes where Git itself would go, however that was written down', async () => {
    const { root, path, uploads } = fixture(), target = async () => { const { target } = await uploads.view(path); return target && [target.address, target.branch]; };
    const set = (...args: string[]) => git(path, 'config', ...args), other = 'https://example.invalid/Team/Other', at = (name: string) => `example.invalid/${name}`;
    git(path, 'remote', 'add', 'Fork.One', `${other}.git`);
    git(path, 'switch', '-q', '-c', 'Feature/v1.2');
    // Without a word about this branch, it is the remote with the usual name.
    expect(await target()).toEqual([expect.stringContaining('remote.git'), 'Feature/v1.2']);
    set('remote.pushDefault', 'Fork.One');
    expect(await target()).toEqual([at('Team/Other'), 'Feature/v1.2']);
    // The branch goes first, and the last word counts.
    set('--add', 'branch.Feature/v1.2.pushRemote', 'Fork.One'); set('--add', 'branch.Feature/v1.2.pushRemote', 'origin');
    expect(await target()).toEqual([expect.stringContaining('remote.git'), 'Feature/v1.2']);
    // Another branch whose name only differs in upper and lower case says nothing about this one.
    set('--unset-all', 'branch.Feature/v1.2.pushRemote'); set('branch.feature/v1.2.pushRemote', 'origin');
    expect(await target()).toEqual([at('Team/Other'), 'Feature/v1.2']);
    // A file that the settings of the repository only point to.
    writeFileSync(join(root, 'more'), '[BRANCH "Feature/v1.2"]\n\tpushremote = Fork.One\n\tREMOTE = Fork.One\n\tmerge = refs/heads/next\n[remote]\n\tpushdefault = nobody\n');
    set('include.path', join(root, 'more'));
    expect(await target()).toEqual([at('Team/Other'), 'next']);
    set('remote.Fork.One.pushurl', 'https://example.invalid/Only/Push.git');
    expect(await target()).toEqual([at('Only/Push'), 'next']);
    set('url.https://example.invalid/Elsewhere/.pushInsteadOf', 'https://example.invalid/Team/'); set('--unset-all', 'remote.Fork.One.pushurl');
    expect(await target()).toEqual([at('Elsewhere/Other'), 'next']);
    set('--unset', 'url.https://example.invalid/Elsewhere/.pushInsteadOf'); set('--add', 'remote.Fork.One.url', 'https://example.invalid/Second.git');
    expect(await target()).toBeNull();
    // A name that no remote has.
    set('--unset-all', 'include.path'); set('--unset-all', 'remote.pushDefault'); set('branch.Feature/v1.2.pushRemote', 'https://example.invalid/Direct.git');
    expect(await target()).toBeNull();
  });

  it('asks Git three times for a look, and once to say that something was adopted', async () => {
    const { path, uploads, commit, on } = fixture();
    await on();
    const count = async (work: () => unknown) => { asked.length = 0; await work(); return asked.length; };
    expect(await count(() => uploads.view(path))).toBeLessThanOrEqual(3);
    expect(await count(() => uploads.news(path))).toBeLessThanOrEqual(3);
    const before = git(path, 'rev-parse', 'HEAD'), after = commit();
    expect(await count(() => uploads.note(path, before, after))).toBeLessThanOrEqual(1);
    // The target, what is missing there, the check of the project and the sign-in, all of it right before it leaves.
    expect(await count(() => uploads.settled(path))).toBeLessThanOrEqual(8);
    expect(await uploads.view(path)).toMatchObject({ problem: null, waiting: false });
  });

  it('looks again for the target right before something leaves the device', async () => {
    const { path, uploads, commit, on, there } = fixture(), start = there();
    await on();
    const before = git(path, 'rev-parse', 'HEAD'), after = commit();
    uploads.note(path, before, after);
    git(path, 'config', 'remote.origin.pushurl', 'https://example.invalid/Elsewhere.git');
    await uploads.settled(path);
    expect(await uploads.view(path)).toMatchObject({ problem: 'moved' });
    expect(there()).toBe(start);
  });

  it('tries again by itself when the remote was away, longer apart each time, also after a restart', async () => {
    const { path, remote, store, uploads, on, there } = fixture();
    await on();
    renameSync(remote, remote + '-away');
    // A broken connection, without waiting for a real one.
    const offline = new GitUploads(store, () => undefined, { push: async () => 'offline' });
    uploads.stop();
    const before = git(path, 'rev-parse', 'HEAD');
    writeFileSync(join(path, 'late.txt'), 'late\n'); git(path, 'add', '-A'); git(path, 'commit', '-qm', 'late');
    const after = git(path, 'rev-parse', 'HEAD');
    offline.note(path, before, after);
    await offline.settled(path);
    const first = await offline.view(path);
    expect(first).toMatchObject({ problem: 'offline', waiting: true, nextAt: expect.any(String) });
    const wait = Date.parse(first.nextAt!) - Date.now();
    expect(wait).toBeGreaterThan(0);
    await offline.tick(new Date(Date.parse(first.nextAt!) - 1_000));
    expect((await offline.view(path)).nextAt).toBe(first.nextAt);
    const later = new Date(Date.parse(first.nextAt!) + 1_000);
    await offline.tick(later);
    const second = await offline.view(path);
    expect(Date.parse(second.nextAt!) - later.getTime()).toBeGreaterThan(wait);
    offline.stop();
    renameSync(remote + '-away', remote);
    const restarted = new GitUploads(store, () => undefined);
    await restarted.tick(new Date(Date.parse(second.nextAt!) + 1_000));
    expect(there()).toBe(after);
    expect(await restarted.view(path)).toMatchObject({ problem: null, waiting: false, nextAt: null });
  });

  it('goes on after the app ended in the middle of an upload', async () => {
    const { path, store, uploads, on, there } = fixture();
    await on();
    uploads.stop();
    let stopped!: () => void;
    const hanging = new GitUploads(store, () => undefined, { push: () => new Promise(resolve => { stopped = () => resolve('ended'); }) });
    const before = git(path, 'rev-parse', 'HEAD');
    writeFileSync(join(path, 'cut.txt'), 'cut\n'); git(path, 'add', '-A'); git(path, 'commit', '-qm', 'cut');
    const after = git(path, 'rev-parse', 'HEAD');
    hanging.note(path, before, after);
    await vi.waitFor(() => expect(stopped).toBeTypeOf('function'), { timeout: 30_000 });
    expect(await hanging.view(path)).toMatchObject({ busy: true });
    hanging.stop(); stopped();
    await hanging.settled(path);
    const restarted = new GitUploads(store, () => undefined);
    await restarted.tick();
    expect(there()).toBe(after);
  });

  it('uploads what was adopted while an upload was running', async () => {
    const { path, uploads, adopt, on, there } = fixture();
    await on();
    adopt(); adopt();
    const last = adopt();
    await uploads.settled(path);
    expect(there()).toBe(last);
  });

  it('does not forget what was adopted right after the commit was on its way', async () => {
    const { path, store, uploads, commit, on } = fixture(), sent: string[] = [];
    await on();
    uploads.stop();
    let second = '';
    const slow: GitUploads = new GitUploads(store, () => undefined, { push: async (_repository, _target, after) => {
      sent.push(after);
      if (!second) { const before = git(path, 'rev-parse', 'HEAD'); second = commit(); slow.note(path, before, second); }
      return null;
    } });
    const before = git(path, 'rev-parse', 'HEAD'), first = commit();
    slow.note(path, before, first);
    await slow.settled(path);
    expect(sent).toEqual([first, second]);
  });

  it('does not run a check of the project by itself, but with the click of a person', async () => {
    if (process.platform === 'win32') return;
    const { root, path, uploads, adopt, on, there } = fixture(), start = there();
    await on();
    const hook = join(path, '.git', 'hooks', 'pre-push'), mark = join(root, 'ran');
    writeFileSync(hook, `#!/bin/sh\necho ran >> '${mark}'\nexit 1\n`); chmodSync(hook, 0o755);
    const after = adopt();
    await uploads.settled(path);
    expect(await uploads.view(path)).toMatchObject({ problem: 'check', nextAt: null });
    expect(existsSync(mark)).toBe(false);
    expect(await uploads.upload(path)).toMatchObject({ problem: 'check-failed' });
    expect(readFileSync(mark, 'utf8')).toBe('ran\n');
    expect(there()).toBe(start);
    writeFileSync(hook, `#!/bin/sh\nexit 0\n`);
    expect(await uploads.upload(path)).toMatchObject({ problem: null });
    expect(there()).toBe(after);
  });

  it('finds the check where the project keeps it', async () => {
    if (process.platform === 'win32') return;
    const { path, uploads, adopt, on } = fixture();
    mkdirSync(join(path, '.husky'));
    writeFileSync(join(path, '.husky', 'pre-push'), '#!/bin/sh\nexit 0\n'); chmodSync(join(path, '.husky', 'pre-push'), 0o755);
    git(path, 'config', 'core.hooksPath', '.husky');
    git(path, 'add', '-A');
    await on();
    adopt();
    await uploads.settled(path);
    expect(await uploads.view(path)).toMatchObject({ problem: 'check' });
  });

  it('lets Git LFS upload its files along', async () => {
    if (process.platform === 'win32') return;
    const { root, path, uploads, adopt, on, there } = fixture(), hook = join(path, '.git', 'hooks', 'pre-push'), mark = join(root, 'lfs');
    // What `git lfs install` writes. The program itself is a stand-in.
    writeFileSync(hook, `#!/bin/sh\ncommand -v git-lfs >/dev/null 2>&1 || { printf >&2 "\\n%s\\n\\n" "This repository is configured for Git LFS but 'git-lfs' was not found on your path."; exit 2; }\ngit lfs pre-push "$@"\n`);
    chmodSync(hook, 0o755);
    const bin = join(root, 'bin');
    mkdirSync(bin); writeFileSync(join(bin, 'git-lfs'), `#!/bin/sh\necho "$1" >> '${mark}'\n`); chmodSync(join(bin, 'git-lfs'), 0o755);
    const path0 = process.env.PATH;
    process.env.PATH = `${bin}:${path0}`;
    try {
      await on();
      const after = adopt();
      await uploads.settled(path);
      expect(there()).toBe(after);
      expect(readFileSync(mark, 'utf8')).toContain('pre-push');
    } finally { process.env.PATH = path0; }
  });

  it('finds what was adopted in a project of this device by itself', async () => {
    const { path, store, uploads, commit, on, there } = fixture();
    const project = store.createProject({ name: 'Synthetic', path }), column = store.snapshot(project.id).columns[0]!.id;
    await on();
    const adoptCard = (title: string) => {
      const card = store.createCard({ projectId: project.id, columnId: column, title }), before = git(path, 'rev-parse', 'HEAD'), after = commit();
      store.db.prepare(`INSERT INTO integration_items(project_id,card_id,repository_key,target_branch,source_head,target_head,card_fingerprint,state,created_at,updated_at,integrated_head)
        VALUES (?,?,?,'main',?,?,'x','integrated',?,?,?)`).run(project.id, card.id, worktreeRepositoryKey(path), after, before, new Date().toISOString(), new Date().toISOString(), after);
      return after;
    };
    const first = adoptCard('One');
    await uploads.tick();
    expect(there()).toBe(first);
    const second = adoptCard('Two');
    // Looking at it must not take it for done.
    expect(await uploads.view(path)).toMatchObject({ waiting: true, problem: null });
    await uploads.tick();
    expect(there()).toBe(second);
    commit('own.txt'); adoptCard('Three');
    await uploads.tick();
    expect(await uploads.view(path)).toMatchObject({ problem: 'own-commits', own: 1 });
    expect(there()).toBe(second);
  });

  it('does nothing over and over again when there is nothing to do', async () => {
    const { uploads, changes, on } = fixture();
    await on();
    changes.length = 0;
    await uploads.tick(); await uploads.tick();
    expect(changes).toEqual([]);
  });

  it('has no news about a project without the switch and does not look into its folder for that', async () => {
    const { path, uploads, store, adopt, on } = fixture(), look = vi.spyOn(uploads, 'view');
    adopt();
    expect(await uploads.news(path)).toBeNull();
    expect(look).not.toHaveBeenCalled();
    await on();
    expect(await uploads.news(path)).toMatchObject({ on: true, problem: null });
    await uploads.set(path, false);
    expect(await uploads.news(path)).toBeNull();
    expect(store.db.open).toBe(true);
  });

  it('says for a public repository that everybody can read it', async () => {
    const { path, store, uploads } = fixture(), asked: string[] = [];
    git(path, 'remote', 'set-url', 'origin', 'https://mara:secret@github.com/mara/shop.git');
    const looking = (status: number) => new GitUploads(store, () => undefined, { ask: async url => { asked.push(url); return status; } });
    expect(await looking(200).view(path, true)).toMatchObject({ open: true, target: { address: 'github.com/mara/shop', branch: 'main' } });
    expect(asked).toEqual(['https://github.com/mara/shop.git/info/refs?service=git-upload-pack']);
    expect(await looking(401).view(path, true)).toMatchObject({ open: false });
    expect(await looking(500).view(path, true)).toMatchObject({ open: null });
    expect(await uploads.view(path)).not.toHaveProperty('open');
    expect(JSON.stringify(await uploads.view(path))).not.toContain('secret');
  });
});

describe('the address', () => {
  it.each([
    ['https://github.com/mara/shop.git', 'github.com/mara/shop', 'https://github.com/mara/shop.git'],
    ['https://mara:secret@github.com/mara/shop', 'github.com/mara/shop', 'https://github.com/mara/shop'],
    ['git@github.com:mara/shop.git', 'github.com/mara/shop', 'https://github.com/mara/shop.git'],
    ['ssh://git@github.com/mara/shop.git', 'github.com/mara/shop', 'https://github.com/mara/shop.git'],
    ['ssh://git@git.example.org:2222/shop.git', 'git.example.org:2222/shop', null],
    ['work:mara/shop.git', 'work/mara/shop', null],
    ['http://git.example.org/shop.git', 'git.example.org/shop', null],
    ['C:\\Projekte\\shop.git', 'C:\\Projekte\\shop.git', null],
    ['/srv/git/shop.git', '/srv/git/shop.git', null],
  ])('%s', (url, address, web) => { expect(publicAddress(url)).toEqual({ address, web }); });
});

describe('what the remote said', () => {
  it.each([
    ['behind', ' ! [rejected]        main -> main (fetch first)'],
    ['behind', ' ! [rejected]        main -> main (non-fast-forward)'],
    ['refused', "remote: error: GH013: Repository rule violations found for refs/heads/main.\n ! [remote rejected] main -> main (push declined due to repository rule violations)"],
    ['refused', 'remote: error: GH006: Protected branch update failed for refs/heads/main.\n ! [remote rejected] main -> main (protected branch hook declined)'],
    ['large', 'remote: error: File scene.fbx is 143.00 MB; this exceeds GitHub\'s file size limit of 100.00 MB\nremote: error: GH001: Large files detected.\n ! [remote rejected] main -> main (pre-receive hook declined)'],
    ['denied', "remote: Permission to mara/shop.git denied to nino.\nfatal: unable to access 'https://github.com/mara/shop.git/': The requested URL returned error: 403"],
    ['denied', 'ERROR: Permission to mara/shop.git denied to nino.\nfatal: Could not read from remote repository.'],
    ['denied', 'remote: Write access to repository not granted.\nfatal: unable to access: The requested URL returned error: 403'],
    ['sign-in', "fatal: could not read Username for 'https://github.com': terminal prompts disabled"],
    ['sign-in', 'git@github.com: Permission denied (publickey).\nfatal: Could not read from remote repository.'],
    ['missing', "remote: Repository not found.\nfatal: repository 'https://github.com/mara/shop.git/' not found"],
    ['offline', "fatal: unable to access 'https://github.com/mara/shop.git/': Could not resolve host: github.com"],
    ['failed', 'fatal: something else'],
  ])('%s', (problem, message) => { expect(uploadProblem(message)).toBe(problem); });
});
