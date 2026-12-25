import { afterEach, describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { previewCardDiff } from '../../src/main/diff-review';
import { cardBase, gitDefaults, saveGitDefaults, startsInOwnFolder } from '../../src/main/git-defaults';
import { reviewCardWorktreeConflicts } from '../../src/main/conflict-radar';
import { ensureCardWorktree } from '../../src/main/git-worktree';
import { advanceCardBasis, reviewCardBasis } from '../../src/main/worktree-basis-update';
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

function repository(path: string, text = 'main\n') {
  mkdirSync(path, { recursive: true });
  git(path, 'init', '-q', '-b', 'main');
  writeFileSync(join(path, 'app.txt'), text);
  git(path, 'add', '-A'); git(path, 'commit', '-qm', 'Initial');
  return path;
}

/** One project whose folder is on its own branch while main and develop exist next to it. */
function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-git-defaults-'));
  roots.push(root);
  mkdirSync(join(root, 'app-data'));
  const path = repository(join(root, 'shop'));
  git(path, 'checkout', '-qb', 'develop');
  writeFileSync(join(path, 'app.txt'), 'develop\n'); git(path, 'commit', '-qam', 'Develop');
  git(path, 'checkout', '-q', 'main');
  const file = join(root, 'app-data', 'studio.sqlite');
  const store = new StudioStore(file);
  stores.push(store);
  const project = store.createProject({ name: 'Synthetic', path });
  const card = (projectId = project.id) => store.createCard({ projectId, columnId: store.snapshot(projectId).columns[0]!.id, title: 'Task' });
  const save = (change: Partial<GitDefaults>, projectId = project.id) => {
    const view = gitDefaults(store, projectId);
    return saveGitDefaults(store, { projectId, repositoryId: view.repositoryId, defaults: { ...view.defaults, ...change } });
  };
  return { root, path, file, store, project, card, save };
}

describe('Git defaults of a repository', () => {
  it('changes nothing until somebody chooses', () => {
    const { store, project, path, card } = fixture();
    const view = gitDefaults(store, project.id);
    expect(view.defaults).toEqual({ baseRef: null, autoFetch: false, fetchMinutes: 15, ownFolder: false, autoCleanup: false, prRefresh: false, prException: false });
    expect(view).toMatchObject({ projectId: project.id, checkedOut: 'main', baseMissing: false });
    expect(view.branches).toEqual([{ ref: 'refs/heads/develop', name: 'develop', remote: false, commit: git(path, 'rev-parse', 'develop') }, { ref: 'refs/heads/main', name: 'main', remote: false, commit: git(path, 'rev-parse', 'main') }]);
    expect(git(ensureCardWorktree(store, card().id).path, 'rev-parse', 'HEAD')).toBe(git(path, 'rev-parse', 'main'));
  });

  it('starts new card folders at the chosen branch and compares with it', () => {
    const { store, path, card, save } = fixture();
    const before = card(), old = ensureCardWorktree(store, before.id);
    save({ baseRef: 'refs/heads/develop' });
    const next = card(), checkout = ensureCardWorktree(store, next.id);
    expect(git(checkout.path, 'rev-parse', 'HEAD')).toBe(git(path, 'rev-parse', 'develop'));
    // No upstream, otherwise a plain push could end up on the base branch.
    expect(git(path, 'for-each-ref', '--format=%(upstream)', `refs/heads/${checkout.branch}`)).toBe('');
    expect(previewCardDiff(store, next.id)).toMatchObject({ targetBranch: 'develop', baseHead: git(path, 'rev-parse', 'develop'), files: [] });
    // The project folder and existing card folders stay where they are.
    expect(git(path, 'symbolic-ref', '--short', 'HEAD')).toBe('main');
    expect(git(old.path, 'rev-parse', 'HEAD')).toBe(git(path, 'rev-parse', 'main'));
    expect(ensureCardWorktree(store, before.id).path).toBe(old.path);
  });

  it('keeps comments when only the base branch moves on', () => {
    const { store, path, card, save } = fixture();
    save({ baseRef: 'refs/heads/develop' });
    const { id } = card(), checkout = ensureCardWorktree(store, id).path;
    writeFileSync(join(checkout, 'app.txt'), 'card\n');
    const before = previewCardDiff(store, id)!.fingerprint;
    git(path, 'branch', '-f', 'develop', git(path, 'commit-tree', '-p', 'develop', '-m', 'Later', 'develop^{tree}'));
    expect(previewCardDiff(store, id)!.fingerprint).toBe(before);
  });

  it('does not report the base branch as an overlap between two cards', async () => {
    const { store, card, save } = fixture();
    save({ baseRef: 'refs/heads/develop' });
    const [first, second] = [card(), card()];
    writeFileSync(join(ensureCardWorktree(store, first.id).path, 'first.txt'), 'one\n');
    writeFileSync(join(ensureCardWorktree(store, second.id).path, 'second.txt'), 'two\n');
    expect(await reviewCardWorktreeConflicts(store, first.id)).toMatchObject({ state: 'clear', ownChangedCount: 1 });
    writeFileSync(join(store.cardWorktree(second.id)!.path, 'first.txt'), 'three\n');
    expect(await reviewCardWorktreeConflicts(store, first.id)).toMatchObject({ state: 'overlap', peers: [{ commonPaths: ['first.txt'] }] });
  });

  it('offers newer commits of the base branch, not those of the project folder', async () => {
    const { store, project, path, card, save } = fixture();
    save({ baseRef: 'refs/heads/develop' });
    const input = { projectId: project.id, cardId: card().id }, checkout = ensureCardWorktree(store, input.cardId).path;
    expect(await reviewCardBasis(store, input)).toMatchObject({ relation: 'current', confirmation: null });
    const move = () => { const next = git(path, 'commit-tree', '-p', 'develop', '-m', 'Later', 'main^{tree}'); git(path, 'branch', '-f', 'develop', next); return next; };
    move();
    const stale = (await reviewCardBasis(store, input))!;
    expect(stale).toMatchObject({ relation: 'behind', blockedBy: null });
    // Somebody fetches between the look and the click.
    const next = move();
    expect(await advanceCardBasis(store, { ...input, confirmation: stale.confirmation!, confirmed: true })).toBe('changed');
    const fresh = (await reviewCardBasis(store, input))!;
    expect(await advanceCardBasis(store, { ...input, confirmation: fresh.confirmation!, confirmed: true })).toBe('advanced');
    expect(git(checkout, 'rev-parse', 'HEAD')).toBe(next);
    expect(git(path, 'symbolic-ref', '--short', 'HEAD')).toBe('main');
    expect(readFileSync(join(path, 'app.txt'), 'utf8')).toBe('main\n');
  });

  it('survives a restart', () => {
    const { store, project, save, file } = fixture();
    save({ baseRef: 'refs/heads/develop', autoFetch: true, fetchMinutes: 60, ownFolder: false, autoCleanup: false, prRefresh: false, prException: false });
    store.close();
    const again = new StudioStore(file); stores.push(again);
    expect(gitDefaults(again, project.id).defaults).toEqual({ baseRef: 'refs/heads/develop', autoFetch: true, fetchMinutes: 60, ownFolder: false, autoCleanup: false, prRefresh: false, prException: false });
  });

  it('belongs to one repository, not to the project or the folder name', () => {
    const { root, store, project, path, save } = fixture();
    mkdirSync(join(path, 'packages', 'web'), { recursive: true });
    const second = store.createProject({ name: 'Second', path: repository(join(root, 'other')) });
    const nested = store.createProject({ name: 'Nested', path: join(path, 'packages', 'web') });
    save({ baseRef: 'refs/heads/develop' });
    expect(gitDefaults(store, nested.id).defaults.baseRef).toBe('refs/heads/develop');
    expect(gitDefaults(store, second.id).defaults.baseRef).toBeNull();
    // Another repository at the same place does not inherit the choice.
    const stale = gitDefaults(store, project.id);
    renameSync(path, `${path}-old`); repository(path, 'different\n');
    expect(gitDefaults(store, project.id).defaults.baseRef).toBeNull();
    expect(() => saveGitDefaults(store, { projectId: project.id, repositoryId: stale.repositoryId, defaults: stale.defaults })).toThrow('anderes Repository');
  });

  it('stops instead of silently using another branch', () => {
    const { store, project, path, card, save } = fixture();
    save({ baseRef: 'refs/heads/develop' });
    git(path, 'branch', '-qD', 'develop');
    const { id } = card();
    expect(gitDefaults(store, project.id).baseMissing).toBe(true);
    expect(() => ensureCardWorktree(store, id)).toThrow('Basisbranch „develop“');
    expect(store.cardWorktree(id)).toBeNull();
    expect(git(path, 'branch', '--list', 'jarvis/*')).toBe('');
    save({ baseRef: null });
    expect(git(ensureCardWorktree(store, id).path, 'rev-parse', 'HEAD')).toBe(git(path, 'rev-parse', 'main'));
  });

  it('accepts only branches that exist and known values', () => {
    const { path, save } = fixture();
    git(path, 'tag', 'v1');
    for (const baseRef of ['develop', 'refs/heads/none', 'refs/tags/v1', '--upload-pack=x', 'refs/heads/main~1', 'refs/heads/../main', '']) {
      expect(() => save({ baseRef }), baseRef).toThrow();
    }
    expect(() => save({ fetchMinutes: 1 as 5 })).toThrow();
    expect(() => save({ autoFetch: 'yes' as unknown as boolean })).toThrow();
  });

  it('keeps what was saved before newer switches existed', () => {
    const { store, project, save } = fixture();
    save({ ownFolder: true });
    store.db.prepare("UPDATE settings SET value_json = json_remove(value_json, '$.prRefresh', '$.prException') WHERE key LIKE 'git_defaults:%'").run();
    expect(gitDefaults(store, project.id).defaults).toMatchObject({ ownFolder: true, prRefresh: false, prException: false });
  });

  it('ignores unreadable saved values', () => {
    const { store, project, save } = fixture();
    save({ autoFetch: true });
    store.db.prepare("UPDATE settings SET value_json = '{\"autoFetch\":1,\"baseRef\":7}' WHERE key LIKE 'git_defaults:%'").run();
    expect(gitDefaults(store, project.id).defaults).toEqual({ baseRef: null, autoFetch: false, fetchMinutes: 15, ownFolder: false, autoCleanup: false, prRefresh: false, prException: false });
  });

  it('lists remote branches with their remote but not the remote default pointer', () => {
    const { root, store, project, path, save } = fixture();
    const remote = join(root, 'remote.git');
    git(root, 'clone', '-q', '--bare', path, remote);
    git(path, 'remote', 'add', 'origin', remote); git(path, 'fetch', '-q', 'origin'); git(path, 'remote', 'set-head', 'origin', 'main');
    expect(gitDefaults(store, project.id).branches.filter(item => item.remote)).toEqual([
      { ref: 'refs/remotes/origin/develop', name: 'origin/develop', remote: true, commit: git(path, 'rev-parse', 'develop') }, { ref: 'refs/remotes/origin/main', name: 'origin/main', remote: true, commit: git(path, 'rev-parse', 'main') }]);
    save({ baseRef: 'refs/remotes/origin/develop' });
    expect(cardBase(store, project.id)).toMatchObject({ name: 'origin/develop', commit: git(path, 'rev-parse', 'develop') });
  });

  it('suggests an own folder only where nothing was chosen before, and goes on where the work of a card is', () => {
    const { store, card, save } = fixture();
    const fresh = card(), inProject = card(), inFolder = card();
    const agentId = store.snapshot(fresh.projectId).agents[0]!.id;
    const run = (cardId: string, worktreePath: string | null) => { const session = store.createSession({ cardId, agentId, worktreePath }); store.finishSession(session.id, 'exited', 0); };
    run(inProject.id, null); run(inFolder.id, ensureCardWorktree(store, inFolder.id).path);
    expect([fresh, inProject, inFolder].map(item => startsInOwnFolder(store, item.id))).toEqual([false, false, true]);
    save({ ownFolder: true, autoCleanup: false });
    expect([fresh, inProject, inFolder].map(item => startsInOwnFolder(store, item.id))).toEqual([true, false, true]);
    expect(store.cardWorktree(fresh.id)).toBeNull();
  });

  it('explains a project folder without Git', () => {
    const { root, store } = fixture();
    mkdirSync(join(root, 'plain'));
    const plain = store.createProject({ name: 'Plain', path: join(root, 'plain') });
    expect(() => gitDefaults(store, plain.id)).toThrow('Git-Repository');
    expect(cardBase(store, plain.id)).toBeNull();
    expect(startsInOwnFolder(store, store.createCard({ projectId: plain.id, columnId: store.snapshot(plain.id).columns[0]!.id, title: 'Task' }).id)).toBe(false);
    expect(readFileSync(join(root, 'shop', 'app.txt'), 'utf8')).toBe('main\n');
  });
});
