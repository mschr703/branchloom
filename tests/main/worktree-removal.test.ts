import { afterEach, describe, expect, it, vi } from 'vitest';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { basename, delimiter, dirname, join, relative } from 'node:path';
import { tmpdir } from 'node:os';
import { startCardMerge, stopCardMerge } from '../../src/main/card-merge-steps';
import { changeCardWait, releaseCardWaits } from '../../src/main/card-waits';
import { saveCardWork } from '../../src/main/card-work-commit';
import { previewCardDiff } from '../../src/main/diff-review';
import { gitDefaults, saveGitDefaults } from '../../src/main/git-defaults';
import { ensureCardWorktree, previewCardWorktreeCleanup, reviewCardWorktree, verifiedCardWorktreePath } from '../../src/main/git-worktree';
import { assertPredecessorCode, predecessorCode } from '../../src/main/predecessor-code';
import { pastRuns, recordFinalHandoff } from '../../src/main/run-handoff';
import { captureRunGit, recordSessionGitResult, recordSessionLaunch } from '../../src/main/session-evidence';
import { StudioStore } from '../../src/main/store';
import { reviewCardBasis } from '../../src/main/worktree-basis-update';
import { appliedExtras, LINK_LOCK, saveFolderExtras } from '../../src/main/worktree-extras';
import { cardFolders, finishRemoval, FolderCleanupSchedule, removeCardFolder, takeAway } from '../../src/main/worktree-removal';
import type { GitDefaults } from '../../src/shared/git-defaults';

/** Stands for a link that Windows does not let go of, or for a file that another program holds. */
const stuck = vi.hoisted(() => ({ name: '', check(path: string) { if (this.name && path.endsWith(this.name)) throw Object.assign(new Error('EPERM: synthetic'), { code: 'EPERM', path }); } }));
vi.mock('node:fs', async original => {
  const fs = await original<typeof import('node:fs')>();
  return { ...fs, unlinkSync: (path: string) => { stuck.check(path); fs.unlinkSync(path); } };
});
vi.mock('node:fs/promises', async original => {
  const fs = await original<typeof import('node:fs/promises')>();
  return { ...fs, rm: async (path: string, options: object) => { stuck.check(path); await fs.rm(path, options); } };
});

const roots: string[] = [], stores: StudioStore[] = [];
afterEach(() => {
  stuck.name = '';
  for (const store of stores.splice(0)) if (store.db.open) store.close();
  for (const root of roots.splice(0)) {
    try { rmSync(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 }); }
    catch (error) {
      if (process.platform !== 'win32' || !['EPERM', 'EBUSY', 'ENOTEMPTY'].includes((error as NodeJS.ErrnoException).code ?? '')) throw error;
    }
  }
});

function git(cwd: string, ...args: string[]) {
  const result = spawnSync('git', ['-c', 'user.name=Studio Test', '-c', 'user.email=studio-test@example.invalid', '-c', 'core.autocrlf=false', '-c', 'commit.gpgsign=false', ...args],
    { cwd, encoding: 'utf8', windowsHide: true });
  if (result.status !== 0) throw new Error(String(result.stderr || result.error));
  return result.stdout.trim();
}
const put = (root: string, path: string, text = 'synthetic\n') => { mkdirSync(dirname(join(root, path)), { recursive: true }); writeFileSync(join(root, path), text); };
const commit = (cwd: string, path: string, text: string) => { put(cwd, path, text); git(cwd, 'add', '--', path); git(cwd, 'commit', '-qm', `Change ${path}`); return git(cwd, 'rev-parse', 'HEAD'); };

function fixture() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'branchloom-removal-')));
  roots.push(root);
  mkdirSync(join(root, 'app-data'));
  const path = join(root, 'shop');
  mkdirSync(path);
  git(path, 'init', '-q', '-b', 'main');
  put(path, '.gitignore', '/packages\n.env.local\n*.log\n'); put(path, 'app.txt', 'main\n');
  git(path, 'add', '-A'); git(path, 'commit', '-qm', 'Initial');
  put(path, 'packages/tool/index.js', 'shared\n'); put(path, '.env.local', 'SYNTHETIC=1\n');
  const file = join(root, 'app-data', 'studio.sqlite');
  const store = new StudioStore(file);
  stores.push(store);
  const project = store.createProject({ name: 'Synthetic', path });
  const agent = store.saveAgent({ name: 'Synthetic', kind: 'custom', command: 'synthetic', args: [], enabled: true });
  const card = (title = 'Task') => store.createCard({ projectId: project.id, columnId: store.snapshot(project.id).columns[0]!.id, title });
  const extras = () => saveFolderExtras(store, { projectId: project.id, repositoryId: gitDefaults(store, project.id).repositoryId, extras: { copies: ['.env.local'], links: ['packages'] } });
  const save = (change: Partial<GitDefaults>) => { const view = gitDefaults(store, project.id); return saveGitDefaults(store, { projectId: project.id, repositoryId: view.repositoryId, defaults: { ...view.defaults, ...change } }); };
  /** A run that Branchloom observed from start to end. */
  const run = (cardId: string, worktreePath: string, endedAt: string | null = new Date().toISOString()) => {
    const session = store.createSession({ projectId: project.id, cardId, agentId: agent.id, worktreePath });
    if (endedAt) {
      store.db.prepare("UPDATE sessions SET state='exited', exit_code=0, started_at=?, ended_at=? WHERE id=?").run(endedAt, endedAt, session.id);
      store.db.prepare(`INSERT INTO session_finalizations(session_id, process_exited_at, process_exit_code, git_capture_state, git_capture_finished_at) VALUES (?,?,0,'captured',?)
        ON CONFLICT(session_id) DO UPDATE SET process_exited_at=excluded.process_exited_at, process_exit_code=0, git_capture_state='captured', git_capture_finished_at=excluded.git_capture_finished_at`).run(session.id, endedAt, endedAt);
    }
    return session;
  };
  return { root, path, file, store, project, card, extras, save, run };
}
const waiting = (path: string) => join(dirname(path), `.removing-${basename(path)}`);
/** A junction under Windows, a symbolic link elsewhere. */
const link = (target: string, place: string) => { mkdirSync(dirname(place), { recursive: true }); symlinkSync(target, place, 'junction'); };
const lockOf = (path: string) => { const file = join(git(path, 'rev-parse', '--absolute-git-dir'), 'locked'); return existsSync(file) ? readFileSync(file, 'utf8').trim() : null; };
/** Under Windows a folder with links has this lock from the start. */
const lock = (path: string) => { if (!lockOf(path)) git(path, 'worktree', 'lock', '--reason', LINK_LOCK, path); expect(lockOf(path)).toBe(LINK_LOCK); };
const only = async (store: StudioStore, projectId: string) => { const list = (await cardFolders(store, projectId)).folders; expect(list).toHaveLength(1); return list[0]!; };

describe('which card folders are no longer needed', () => {
  it('names one reason for each folder that must stay and changes nothing by looking', async () => {
    const { store, project, card, path, run } = fixture();
    const trees = Object.fromEntries(['clean', 'changes', 'new', 'ignored', 'unmerged', 'running'].map(name => { const one = card(name); return [name, { id: one.id, ...ensureCardWorktree(store, one.id) }]; }));
    put(trees.changes!.path, 'app.txt', 'changed\n'); put(trees.new!.path, 'new.txt'); put(trees.ignored!.path, 'result.log');
    commit(trees.unmerged!.path, 'feature.txt', 'feature\n');
    run(trees.running!.id, trees.running!.path, null);
    const before = git(path, 'worktree', 'list', '--porcelain');
    const { folders } = await cardFolders(store, project.id);
    expect(Object.fromEntries(folders.map(item => [item.title, item.keep]))).toEqual({ clean: null, changes: 'changes', new: 'changes', ignored: 'ignored', unmerged: 'unmerged', running: 'busy' });
    expect(folders.find(item => item.title === 'clean')).toMatchObject({ path: trees.clean!.path, branch: trees.clean!.branch, token: expect.stringMatching(/^[a-f0-9]{64}$/) });
    // Only ignored files can go along, and only if the person agrees to exactly the named ones.
    expect(folders.filter(item => item.keep && item.token).map(item => [item.title, item.ignored])).toEqual([['ignored', ['result.log']]]);
    expect(git(path, 'worktree', 'list', '--porcelain')).toBe(before);
  });

  it('accepts work that arrived in the project folder or in the chosen base branch', async () => {
    const { store, project, card, path, save } = fixture(), one = card(), tree = ensureCardWorktree(store, one.id);
    const head = commit(tree.path, 'feature.txt', 'feature\n');
    expect((await only(store, project.id)).keep).toBe('unmerged');
    git(path, 'branch', 'develop', head);
    expect((await only(store, project.id)).keep).toBe('unmerged');
    save({ baseRef: 'refs/heads/develop' });
    expect((await only(store, project.id)).keep).toBeNull();
  });

  it('keeps a folder with an unfinished Git step, a lock or a changed copy', async () => {
    const { store, project, card, extras } = fixture();
    extras();
    const one = card(), tree = ensureCardWorktree(store, one.id);
    expect((await only(store, project.id)).keep).toBeNull();
    const admin = git(tree.path, 'rev-parse', '--absolute-git-dir');
    writeFileSync(join(admin, 'MERGE_HEAD'), git(tree.path, 'rev-parse', 'HEAD') + '\n');
    expect((await only(store, project.id)).keep).toBe('git');
    rmSync(join(admin, 'MERGE_HEAD')); writeFileSync(join(admin, 'locked'), '');
    expect((await only(store, project.id)).keep).toBe('git');
    rmSync(join(admin, 'locked')); writeFileSync(join(tree.path, '.env.local'), 'CHANGED=1\n');
    expect((await only(store, project.id)).keep).toBe('ignored');
  });

  it.each(['--assume-unchanged', '--skip-worktree'])('keeps a folder with a file that Git was told to overlook (%s)', async flag => {
    const { store, project, card } = fixture(), one = card(), tree = ensureCardWorktree(store, one.id), record = store.cardWorktree(one.id)!;
    expect((await only(store, project.id)).keep).toBeNull();
    git(tree.path, 'update-index', flag, 'app.txt'); put(tree.path, 'app.txt', 'only here\n');
    expect(git(tree.path, 'status', '--porcelain')).not.toContain('app.txt');
    expect(await only(store, project.id)).toMatchObject({ keep: 'unreadable', token: null });
    takeAway(store, record, false);
    expect(finishRemoval(store, record)).toBe('changed');
    expect(readFileSync(join(tree.path, 'app.txt'), 'utf8')).toBe('only here\n');
  });

  it('does not judge a folder with a repository inside', async () => {
    const { store, project, card, path } = fixture();
    git(path, 'update-index', '--add', '--cacheinfo', `160000,${git(path, 'rev-parse', 'HEAD')},vendor`); mkdirSync(join(path, 'vendor')); git(path, 'commit', '-qm', 'Nested');
    ensureCardWorktree(store, card().id);
    expect(await only(store, project.id)).toMatchObject({ keep: 'unreadable', token: null });
  });

  it('says whether every commit is on a server', async () => {
    const { root, store, project, card, path } = fixture(), one = card(), tree = ensureCardWorktree(store, one.id);
    expect(await only(store, project.id)).toMatchObject({ keep: null, uploaded: false });
    git(root, 'init', '-q', '--bare', 'server.git'); git(path, 'remote', 'add', 'origin', join(root, 'server.git')); git(path, 'push', '-q', 'origin', 'main');
    expect(await only(store, project.id)).toMatchObject({ keep: null, uploaded: true });
    commit(tree.path, 'feature.txt', 'feature\n'); git(path, 'merge', '-q', '--ff-only', tree.branch);
    expect(await only(store, project.id)).toMatchObject({ keep: null, uploaded: false });
  });

  it('does not judge a folder that is gone or was replaced', async () => {
    const { store, project, card } = fixture(), one = card(), tree = ensureCardWorktree(store, one.id);
    renameSync(tree.path, `${tree.path}-away`);
    expect(await only(store, project.id)).toMatchObject({ keep: 'unreadable', token: null });
    mkdirSync(tree.path); writeFileSync(join(tree.path, 'private.txt'), 'someone else');
    expect(await only(store, project.id)).toMatchObject({ keep: 'unreadable', token: null });
  });
});

describe('removing a card folder', () => {
  it('removes only the folder and keeps the branch, the runs and the shared files of the project', async () => {
    const { store, project, card, path, extras, run } = fixture();
    extras();
    const one = card(), tree = ensureCardWorktree(store, one.id), session = run(one.id, tree.path);
    const head = commit(tree.path, 'feature.txt', 'feature\n');
    git(path, 'merge', '-q', '--ff-only', tree.branch);
    const offer = await only(store, project.id);
    expect(await removeCardFolder(store, { projectId: project.id, cardId: one.id, token: offer.token!, confirmed: true })).toBe('removed');
    expect(existsSync(tree.path)).toBe(false);
    expect(readFileSync(join(path, 'packages/tool/index.js'), 'utf8')).toBe('shared\n');
    expect(readFileSync(join(path, '.env.local'), 'utf8')).toBe('SYNTHETIC=1\n');
    expect(git(path, 'rev-parse', `refs/heads/${tree.branch}`)).toBe(head);
    expect(git(path, 'worktree', 'list', '--porcelain')).not.toContain(one.id);
    expect(store.session(session.id)).toMatchObject({ state: 'exited', worktreePath: tree.path });
    const view = await cardFolders(store, project.id);
    expect(view.folders).toEqual([]);
    expect(view.removed).toMatchObject([{ cardId: one.id, title: 'Task', branch: tree.branch, automatic: false }]);
  });

  it.each(['commit', 'save', 'no files', 'save with final note'])('checks the direct prerequisite after cleanup (%s)', async mode => {
    const { store, project, card, path, run } = fixture(), first = card('Tickets'), next = card('Gate');
    changeCardWait(store, { cardId: next.id, prerequisiteCardId: first.id, waits: true });
    git(path, 'branch', 'before');
    // A check without changes must not require even this unrelated new baseline.
    commit(path, 'seed.txt', 'project only\n');
    const tree = ensureCardWorktree(store, first.id);
    const start = () => {
      const session = run(first.id, tree.path);
      recordSessionLaunch(store, { sessionId: session.id, agentName: 'Synthetic', agentKind: 'custom', mode: 'one-shot',
        configuredModel: null, configuredEffort: null, profileArgumentCount: 0, sources: [], promptDelivery: 'none',
        git: captureRunGit(tree.path, 'card-worktree') });
      return session.id;
    };
    let expected: string | null = null;
    if (mode !== 'no files') {
      const session = start();
      if (mode === 'commit') expected = commit(tree.path, 'ticket.txt', 'used\n');
      else put(tree.path, 'ticket.txt', 'used\n');
      expect(await recordSessionGitResult(store, session, tree.path)).toBe(true);
      if (mode !== 'commit') {
        const saved = saveCardWork(store, { cardId: first.id });
        expect(saved.saved).toBe(true);
        expected = saved.head;
      }
      // Later maintenance is not a result of this card's check.
      if (mode !== 'save with final note') commit(tree.path, 'maintenance.txt', 'separate work\n');
      git(path, 'merge', '-q', '--ff-only', tree.branch);
    }
    // A successful final check writes nothing. It cannot replace an earlier file result.
    const checkId = start();
    expect(await recordSessionGitResult(store, checkId, tree.path)).toBe(true);
    if (mode === 'save with final note') {
      recordFinalHandoff(store, store.session(checkId), 'Checked the ticket without editing.');
      expect(pastRuns(store, first.id, 1)[0]).toMatchObject({ sessionId: checkId, git: { head: expected, committed: false, fileCount: 0 } });
    }
    store.moveCard({ id: first.id, columnId: store.snapshot(project.id).columns.at(-1)!.id });
    const revision = store.db.prepare('SELECT content_revision FROM cards WHERE id=?').pluck().get(first.id) as number;
    releaseCardWaits(store, { prerequisiteCardId: first.id, revision, cardIds: [next.id], released: true });
    const code = () => predecessorCode(store, next.id, false).get(first.id);
    if (mode === 'save with final note') expect(code()).toEqual({ commit: expected, reason: null });
    const offer = await only(store, project.id);
    expect(await removeCardFolder(store, { projectId: project.id, cardId: first.id, token: offer.token!, confirmed: true })).toBe('removed');
    if (mode !== 'save with final note') git(path, 'branch', '-d', tree.branch);
    expect(code()).toEqual({ commit: expected, reason: null });
    git(path, 'switch', '-q', 'before');
    expect(code()).toEqual({ commit: expected, reason: expected ? 'apart' : null });
    const check = () => assertPredecessorCode(store, next.id, false);
    if (expected) expect(check).toThrow(/Vorgängerkarte/);
    else expect(check).not.toThrow();
  });

  it('reads like a card without a folder afterwards, also after a restart, and comes back with the same branch', async () => {
    const { store, project, file, card, path, extras } = fixture();
    extras();
    const one = card(), tree = ensureCardWorktree(store, one.id);
    const head = commit(tree.path, 'feature.txt', 'feature\n');
    git(path, 'merge', '-q', '--ff-only', tree.branch);
    await removeCardFolder(store, { projectId: project.id, cardId: one.id, token: (await only(store, project.id)).token!, confirmed: true });
    store.close();
    const again = new StudioStore(file); stores.push(again);
    expect(reviewCardWorktree(again, one.id)).toBeNull();
    expect(previewCardWorktreeCleanup(again, one.id)).toBeNull();
    expect(verifiedCardWorktreePath(again, { projectId: project.id, cardId: one.id })).toBeNull();
    expect(await reviewCardBasis(again, { projectId: project.id, cardId: one.id })).toBeNull();
    expect(previewCardDiff(again, one.id)).toBeNull();
    const back = ensureCardWorktree(again, one.id);
    expect(back).toEqual(tree);
    expect(git(back.path, 'rev-parse', 'HEAD')).toBe(head);
    expect(readFileSync(join(back.path, '.env.local'), 'utf8')).toBe('SYNTHETIC=1\n');
    expect(lstatSync(join(back.path, 'packages')).isSymbolicLink()).toBe(true);
    expect(reviewCardWorktree(again, one.id)).toMatchObject({ cardId: one.id });
    expect((await cardFolders(again, project.id)).removed).toEqual([]);
  });

  it.runIf(process.platform === 'win32' && /^[a-z]:/i.test(tmpdir()))('restores a rebuilt link after a merge stops even when the drive spelling changed', async () => {
    const { store, path, project, card, extras } = fixture(), cardId = card().id;
    ensureCardWorktree(store, cardId);
    expect(await removeCardFolder(store, { projectId: project.id, cardId, token: (await only(store, project.id)).token!, confirmed: true })).toBe('removed');
    // Simulate an earlier spelling without requiring 8.3 names or a case-insensitive directory.
    const { sourceRoot } = store.cardWorktree(cardId)!;
    const former = sourceRoot.replace(/^[a-z](?=:)/i, drive => drive === drive.toLowerCase() ? drive.toUpperCase() : drive.toLowerCase());
    expect(relative(former, sourceRoot)).toBe('');
    expect(join(former, 'packages')).not.toBe(join(sourceRoot, 'packages'));
    store.db.prepare('UPDATE card_worktrees SET source_root = ? WHERE card_id = ?').run(former, cardId);

    extras();
    const back = ensureCardWorktree(store, cardId), shared = join(back.path, 'packages');
    expect(lstatSync(shared).isSymbolicLink()).toBe(true);
    git(path, 'add', '-f', '--', 'packages/tool/index.js');
    git(path, 'commit', '-qm', 'Track the shared tool in the project');
    expect(startCardMerge(store, { cardId })).not.toBeNull();
    expect(lstatSync(shared).isDirectory()).toBe(true);
    stopCardMerge(store, { cardId });
    expect(lstatSync(shared).isSymbolicLink()).toBe(true);
    expect(readFileSync(join(shared, 'tool/index.js'), 'utf8')).toBe('shared\n');
    expect(appliedExtras(store, cardId).links).toEqual([{ path: 'packages', target: join(store.cardWorktree(cardId)!.sourceRoot, 'packages') }]);
  });

  it('refuses without a confirmation, with an old look and for another project', async () => {
    const { root, store, project, card } = fixture(), one = card(), tree = ensureCardWorktree(store, one.id);
    const token = (await only(store, project.id)).token!, target = { projectId: project.id, cardId: one.id, token };
    expect(await removeCardFolder(store, { ...target, confirmed: false as true })).toBe('changed');
    expect(await removeCardFolder(store, { ...target, token: 'f'.repeat(64), confirmed: true })).toBe('changed');
    mkdirSync(join(root, 'other'));
    const other = store.createProject({ name: 'Other', path: join(root, 'other') });
    expect(await removeCardFolder(store, { ...target, projectId: other.id, confirmed: true })).toBe('changed');
    commit(tree.path, 'late.txt', 'late work\n');
    expect(await removeCardFolder(store, { ...target, confirmed: true })).toBe('changed');
    expect(readFileSync(join(tree.path, 'late.txt'), 'utf8')).toBe('late work\n');
  });

  it('puts everything back if a file appears at the last moment', async () => {
    const { store, project, card, extras } = fixture();
    extras();
    const one = card(), tree = ensureCardWorktree(store, one.id), record = store.cardWorktree(one.id)!;
    expect((await only(store, project.id)).keep).toBeNull();
    takeAway(store, record, false);
    put(waiting(tree.path), 'result.log', 'late\n');
    expect(finishRemoval(store, record)).toBe('changed');
    expect(readFileSync(join(tree.path, 'result.log'), 'utf8')).toBe('late\n');
    expect(lstatSync(join(tree.path, 'packages')).isSymbolicLink()).toBe(true);
    expect(reviewCardWorktree(store, one.id)).toMatchObject({ cardId: one.id });
    expect(await only(store, project.id)).toMatchObject({ keep: 'ignored' });
  });

  it('finishes a removal that was interrupted, before the folder comes back', () => {
    const { store, card, path, extras } = fixture();
    extras();
    const one = card(), tree = ensureCardWorktree(store, one.id);
    takeAway(store, store.cardWorktree(one.id)!, false);
    expect(existsSync(tree.path)).toBe(false);
    expect(reviewCardWorktree(store, one.id)).toBeNull();
    // The app ended before it could note the removal. The waiting folder alone is enough.
    store.db.prepare("DELETE FROM settings WHERE key LIKE 'card_folder_removed:%'").run();
    expect(ensureCardWorktree(store, one.id).path).toBe(tree.path);
    expect(existsSync(waiting(tree.path))).toBe(false);
    expect(readFileSync(join(path, 'packages/tool/index.js'), 'utf8')).toBe('shared\n');
    expect(git(path, 'worktree', 'list', '--porcelain').match(/^worktree /gm)).toHaveLength(2);
  });

  it('finishes a half deleted folder, but not if something new lies in it', async () => {
    const { store, project, card, path } = fixture(), one = card(), tree = ensureCardWorktree(store, one.id), record = store.cardWorktree(one.id)!;
    takeAway(store, record, true);
    store.db.prepare("UPDATE settings SET value_json=json_set(value_json, '$.begun', json('true')) WHERE key=?").run(`card_folder_removed:${one.id}`);
    rmSync(join(waiting(tree.path), 'app.txt')); put(waiting(tree.path), 'late.txt');
    expect(() => finishRemoval(store, record)).toThrow('neue Dateien');
    expect(existsSync(join(waiting(tree.path), 'late.txt'))).toBe(true);
    expect(await only(store, project.id)).toMatchObject({ keep: 'unfinished', path: waiting(tree.path), token: null });
    rmSync(join(waiting(tree.path), 'late.txt'));
    await new FolderCleanupSchedule(store).tick();
    expect(existsSync(waiting(tree.path))).toBe(false);
    expect((await cardFolders(store, project.id)).removed).toMatchObject([{ cardId: one.id, automatic: true }]);
    expect(git(path, 'worktree', 'list', '--porcelain')).not.toContain(one.id);
  });

  it.each(['app.txt', 'zone.log'])('goes on later if a program held %s', async file => {
    const { store, project, card, path } = fixture();
    put(path, 'zone.log');
    saveFolderExtras(store, { projectId: project.id, repositoryId: gitDefaults(store, project.id).repositoryId, extras: { copies: ['zone.log'], links: ['packages'] } });
    const one = card(), tree = ensureCardWorktree(store, one.id), token = (await only(store, project.id)).token!;
    stuck.name = file;
    await expect(removeCardFolder(store, { projectId: project.id, cardId: one.id, token, confirmed: true })).rejects.toThrow('Programm');
    expect(existsSync(join(waiting(tree.path), file))).toBe(true);
    expect((await only(store, project.id)).keep).toBe('unfinished');
    stuck.name = '';
    await new FolderCleanupSchedule(store).tick();
    expect(existsSync(waiting(tree.path))).toBe(false);
    expect(git(path, 'worktree', 'list', '--porcelain')).not.toContain(one.id);
    expect(readFileSync(join(path, 'packages/tool/index.js'), 'utf8')).toBe('shared\n');
  });
  it('makes Git forget the folder later if only that step was missing', async () => {
    const { store, project, card, path } = fixture(), one = card(), tree = ensureCardWorktree(store, one.id), record = store.cardWorktree(one.id)!;
    takeAway(store, record, true);
    store.db.prepare("UPDATE settings SET value_json=json_set(value_json, '$.begun', json('true')) WHERE key=?").run(`card_folder_removed:${one.id}`);
    rmSync(waiting(tree.path), { recursive: true });
    expect(git(path, 'worktree', 'list', '--porcelain')).toContain(one.id);
    await new FolderCleanupSchedule(store).tick();
    expect(git(path, 'worktree', 'list', '--porcelain')).not.toContain(one.id);
    expect(existsSync(ensureCardWorktree(store, one.id).path)).toBe(true);
    expect((await only(store, project.id)).keep).toBeNull();
  });
  it('starts the card anew if its kept branch was deleted meanwhile', async () => {
    const { store, project, card, path } = fixture(), one = card(), tree = ensureCardWorktree(store, one.id);
    await removeCardFolder(store, { projectId: project.id, cardId: one.id, token: (await only(store, project.id)).token!, confirmed: true });
    git(path, 'branch', '-D', tree.branch);
    const next = commit(path, 'app.txt', 'newer\n');
    expect(git(ensureCardWorktree(store, one.id).path, 'rev-parse', 'HEAD')).toBe(next);
  });
});

describe('ignored files of a card folder', () => {
  async function withFiles() {
    const all = fixture(), { root, path, store, project, card } = all;
    put(path, '.gitignore', '/packages\n/node_modules\n.env.local\n*.log\n'); git(path, 'add', '-A'); git(path, 'commit', '-qm', 'Rules');
    const one = card(), tree = ensureCardWorktree(store, one.id);
    put(tree.path, 'node_modules/tool/index.js'); put(tree.path, 'result.log'); put(root, 'elsewhere/kept.txt', 'elsewhere\n');
    // npm links the packages of a workspace this way.
    link(join(root, 'elsewhere'), join(tree.path, 'node_modules/own-package'));
    const target = async (change = {}) => ({ projectId: project.id, cardId: one.id, token: (await only(store, project.id)).token!, confirmed: true as const, ...change });
    return { ...all, one, tree, target };
  }

  it('names them and removes them only if the person agreed to exactly these', async () => {
    const { root, store, project, tree, target } = await withFiles();
    expect(await only(store, project.id)).toMatchObject({ keep: 'ignored', ignored: ['node_modules/', 'result.log'], token: expect.stringMatching(/^[a-f0-9]{64}$/) });
    expect(await removeCardFolder(store, await target())).toBe('changed');
    const old = await target({ ignored: true });
    put(tree.path, 'later.log');
    expect(await removeCardFolder(store, old)).toBe('changed');
    expect(readFileSync(join(tree.path, 'later.log'), 'utf8')).toBe('synthetic\n');
    expect(await removeCardFolder(store, await target({ ignored: true }))).toBe('removed');
    expect([existsSync(tree.path), existsSync(waiting(tree.path))]).toEqual([false, false]);
    expect(readFileSync(join(root, 'elsewhere/kept.txt'), 'utf8')).toBe('elsewhere\n');
  });

  it('brings the folder back if another ignored file appears at the last moment', async () => {
    const { store, one, tree } = await withFiles(), record = store.cardWorktree(one.id)!;
    takeAway(store, record, false, ['node_modules/']);
    expect(finishRemoval(store, record)).toBe('changed');
    expect(existsSync(join(tree.path, 'result.log'))).toBe(true);
    expect(existsSync(join(tree.path, 'node_modules/own-package/kept.txt'))).toBe(true);
  });

  it('names any other reason first and does not offer it then', async () => {
    const { store, project, tree } = await withFiles();
    commit(tree.path, 'feature.txt', 'feature\n');
    expect(await only(store, project.id)).toMatchObject({ keep: 'unmerged', token: null, ignored: [] });
  });

  it('does not offer a list that nobody can read through', async () => {
    const { store, project, tree } = await withFiles();
    for (let index = 0; index < 60; index++) put(tree.path, `many-${index}.log`);
    expect(await only(store, project.id)).toMatchObject({ keep: 'ignored', token: null });
  });
});

describe('links in a card folder', () => {
  it('removes only the link, not what it leads to, also with links behind it', async () => {
    const { root, store, project, card, path, extras } = fixture();
    put(root, 'elsewhere/kept.txt', 'elsewhere\n'); mkdirSync(join(root, 'elsewhere/empty'));
    link(join(root, 'elsewhere'), join(path, 'packages/nested'));
    extras();
    const one = card(), tree = ensureCardWorktree(store, one.id);
    expect(readFileSync(join(tree.path, 'packages/nested/kept.txt'), 'utf8')).toBe('elsewhere\n');
    expect(await removeCardFolder(store, { projectId: project.id, cardId: one.id, token: (await only(store, project.id)).token!, confirmed: true })).toBe('removed');
    expect([existsSync(tree.path), existsSync(waiting(tree.path))]).toEqual([false, false]);
    expect(readFileSync(join(root, 'elsewhere/kept.txt'), 'utf8')).toBe('elsewhere\n');
    expect(existsSync(join(root, 'elsewhere/empty'))).toBe(true);
    expect(lstatSync(join(path, 'packages/nested')).isSymbolicLink()).toBe(true);
    expect(readFileSync(join(path, 'packages/tool/index.js'), 'utf8')).toBe('shared\n');
  });

  it('touches nothing behind a link that leads back to itself', async () => {
    const { root, store, project, card, path, extras } = fixture(), windows = process.platform === 'win32';
    put(root, 'elsewhere/kept.txt', 'elsewhere\n');
    link(join(root, 'elsewhere'), join(path, 'packages/nested')); link(join(path, 'packages'), join(root, 'elsewhere/round'));
    extras();
    const one = card(), tree = ensureCardWorktree(store, one.id), offer = await only(store, project.id);
    // Git for Windows reads through junctions and never gets to the end of such a circle. The folder stays then.
    if (windows) expect(offer).toMatchObject({ keep: 'unreadable', token: null });
    else expect(await removeCardFolder(store, { projectId: project.id, cardId: one.id, token: offer.token!, confirmed: true })).toBe('removed');
    expect(existsSync(tree.path)).toBe(windows);
    expect(readFileSync(join(root, 'elsewhere/kept.txt'), 'utf8')).toBe('elsewhere\n');
    expect(lstatSync(join(path, 'packages/nested')).isSymbolicLink()).toBe(true);
    expect(readFileSync(join(path, 'packages/tool/index.js'), 'utf8')).toBe('shared\n');
  });

  it('keeps a folder with a link of its own, wherever it leads', async () => {
    const { root, store, project, card, path } = fixture();
    put(path, 'docs/guide.md', 'guide\n'); put(path, 'settings/local.env', 'SYNTHETIC=1\n'); put(path, '.gitignore', '/packages\n/settings\n.env.local\n*.log\n');
    git(path, 'add', '-A'); git(path, 'commit', '-qm', 'Docs');
    saveFolderExtras(store, { projectId: project.id, repositoryId: gitDefaults(store, project.id).repositoryId, extras: { copies: ['settings'], links: [] } });
    put(root, 'elsewhere/guide.md', 'guide\n'); mkdirSync(join(root, 'empty'));
    const places = { ignored: ['packages', 'elsewhere'], empty: ['packages', 'empty'], copied: ['settings/more', 'empty'], tracked: ['docs', 'elsewhere'] } as const;
    for (const [title, [place, target]] of Object.entries(places)) {
      const tree = ensureCardWorktree(store, card(title).id);
      if (title === 'tracked') rmSync(join(tree.path, 'docs'), { recursive: true });
      link(join(root, target), join(tree.path, place));
    }
    const { folders } = await cardFolders(store, project.id);
    expect(folders).toHaveLength(4);
    for (const item of folders) expect([item.title, ['ignored', 'changes'].includes(item.keep!)]).toEqual([item.title, true]);
    // A link can go along only like any other ignored file: named, so that the person agrees to exactly that.
    expect(folders.find(item => item.title === 'tracked')!.token).toBeNull();
    for (const item of folders.filter(one => one.token)) expect([item.title, item.ignored.map(name => name.replace(/\/$/, ''))]).toEqual([item.title, [places[item.title as keyof typeof places][0]]]);
    for (const record of store.cardWorktreesForProject(project.id)) { takeAway(store, record, false); expect(finishRemoval(store, record)).toBe('changed'); }
    expect(readFileSync(join(root, 'elsewhere/guide.md'), 'utf8')).toBe('guide\n');
    expect(existsSync(join(root, 'empty'))).toBe(true);
  });

  // Git for Windows reads files behind a junction as if they were in the folder itself.
  it.skipIf(process.platform === 'win32')('does not rely on Git to notice a link', async () => {
    const { root, store, project, card, path } = fixture();
    commit(path, 'docs/guide.md', 'guide\n'); put(root, 'elsewhere/guide.md', 'guide\n');
    const one = card(), tree = ensureCardWorktree(store, one.id), record = store.cardWorktree(one.id)!;
    rmSync(join(tree.path, 'docs'), { recursive: true }); link(join(root, 'elsewhere'), join(tree.path, 'docs'));
    put(root, 'bin/git', `#!/bin/sh\ncase " $* " in *" status "*) exit 0;; esac\nPATH='${process.env.PATH}' exec git "$@"\n`); chmodSync(join(root, 'bin/git'), 0o755);
    const before = process.env.PATH;
    process.env.PATH = join(root, 'bin') + delimiter + before;
    try {
      expect(await only(store, project.id)).toMatchObject({ keep: 'changes', token: null });
      takeAway(store, record, false);
      expect(finishRemoval(store, record)).toBe('changed');
    } finally { process.env.PATH = before; }
    expect(lstatSync(join(tree.path, 'docs')).isSymbolicLink()).toBe(true);
    expect(readFileSync(join(root, 'elsewhere/guide.md'), 'utf8')).toBe('guide\n');
  });

  it('opens its own lock only after every link is gone', async () => {
    const { store, project, card, path, extras } = fixture();
    extras();
    const one = card(), tree = ensureCardWorktree(store, one.id);
    lock(tree.path);
    const target = { projectId: project.id, cardId: one.id, token: (await only(store, project.id)).token!, confirmed: true } as const;
    stuck.name = 'packages';
    await expect(removeCardFolder(store, target)).rejects.toThrow('Programm');
    expect(lockOf(tree.path)).toBe(LINK_LOCK);
    expect(readFileSync(join(tree.path, 'packages/tool/index.js'), 'utf8')).toBe('shared\n');
    expect([existsSync(waiting(tree.path)), (await only(store, project.id)).keep]).toEqual([false, null]);
    stuck.name = '';
    expect(await removeCardFolder(store, target)).toBe('removed');
    expect([existsSync(tree.path), existsSync(waiting(tree.path))]).toEqual([false, false]);
    expect(git(path, 'worktree', 'list', '--porcelain')).not.toContain(one.id);
    expect(readFileSync(join(path, 'packages/tool/index.js'), 'utf8')).toBe('shared\n');
  });

  it.skipIf(process.platform === 'win32')('lets Git forget the entry only when no folder is left', async () => {
    const { root, store, project, card } = fixture(), one = card(), calls = join(root, 'calls');
    ensureCardWorktree(store, one.id);
    const token = (await only(store, project.id)).token!;
    put(root, 'bin/git', `#!/bin/sh\ncase " $* " in *" worktree remove "*) for last; do :; done; if [ -e "$last" ]; then echo folder; else echo entry; fi >> '${calls}';; esac\nPATH='${process.env.PATH}' exec git "$@"\n`); chmodSync(join(root, 'bin/git'), 0o755);
    const before = process.env.PATH;
    process.env.PATH = join(root, 'bin') + delimiter + before;
    try { expect(await removeCardFolder(store, { projectId: project.id, cardId: one.id, token, confirmed: true })).toBe('removed'); } finally { process.env.PATH = before; }
    expect(readFileSync(calls, 'utf8')).toBe('entry\n');
  });

  it('brings a folder back with its links and its lock', () => {
    const { store, card, extras } = fixture();
    extras();
    const one = card(), tree = ensureCardWorktree(store, one.id), record = store.cardWorktree(one.id)!;
    lock(tree.path);
    takeAway(store, record, false);
    put(waiting(tree.path), 'late.txt');
    // An earlier attempt may have ended between two links.
    unlinkSync(join(waiting(tree.path), 'packages'));
    expect(finishRemoval(store, record)).toBe('changed');
    expect(lockOf(tree.path)).toBe(LINK_LOCK);
    expect(readFileSync(join(tree.path, 'packages/tool/index.js'), 'utf8')).toBe('shared\n');
    expect(existsSync(join(tree.path, 'late.txt'))).toBe(true);
  });

  it('respects the lock of a person', async () => {
    const { store, project, card } = fixture(), one = card(), tree = ensureCardWorktree(store, one.id), record = store.cardWorktree(one.id)!;
    git(tree.path, 'worktree', 'lock', '--reason', 'Mine', tree.path);
    expect((await only(store, project.id)).keep).toBe('git');
    expect(() => takeAway(store, record, false)).toThrow();
    expect([existsSync(join(tree.path, 'app.txt')), lockOf(tree.path)]).toEqual([true, 'Mine']);
  });

  it('removes a link that belongs to the repository without touching its target', async () => {
    const { root, store, project, card, path } = fixture();
    commit(path, 'docs/guide.md', 'guide\n'); put(root, 'target', 'app.txt');
    // Only Git writes the link here. Windows allows links to files not to everyone, and Git then leaves a small text file.
    git(path, 'update-index', '--add', '--cacheinfo', `120000,${git(path, 'hash-object', '-w', join(root, 'target'))},current`);
    git(path, 'commit', '-qm', 'Link'); git(path, 'checkout', '--', 'current');
    const one = card(), tree = ensureCardWorktree(store, one.id);
    expect(await removeCardFolder(store, { projectId: project.id, cardId: one.id, token: (await only(store, project.id)).token!, confirmed: true })).toBe('removed');
    expect(existsSync(tree.path)).toBe(false);
    expect(readFileSync(join(path, 'app.txt'), 'utf8')).toBe('main\n');
  });

  it('deletes nothing itself while Git cannot confirm the folder', () => {
    const { root, store, card, path } = fixture(), one = card(), tree = ensureCardWorktree(store, one.id), record = store.cardWorktree(one.id)!;
    takeAway(store, record, false);
    const place = waiting(tree.path);
    put(place, 'result.log', 'late\n'); put(root, 'elsewhere/kept.txt', 'elsewhere\n'); link(join(root, 'elsewhere'), join(place, 'docs'));
    rmSync(join(place, '.git'));
    expect(() => finishRemoval(store, record)).toThrow(place);
    git(path, 'worktree', 'prune');
    expect(() => finishRemoval(store, record)).toThrow(place);
    expect(readFileSync(join(place, 'result.log'), 'utf8')).toBe('late\n');
    expect(readFileSync(join(root, 'elsewhere/kept.txt'), 'utf8')).toBe('elsewhere\n');
  });
});

describe('automatic cleanup', () => {
  const old = '2026-01-01T10:00:00.000Z', now = new Date('2026-01-03T10:00:00.000Z');

  /** A project whose main branch is on a server, with finished cards that rested long enough. */
  function finished(titles: string[]) {
    const all = fixture(), { root, path, store, card } = all;
    git(root, 'init', '-q', '--bare', 'server.git'); git(path, 'remote', 'add', 'origin', join(root, 'server.git')); git(path, 'push', '-q', 'origin', 'main');
    const cards = new Map(titles.map(title => { const id = card(title).id; return [title, { id, ...ensureCardWorktree(store, id) }]; }));
    store.db.prepare('UPDATE cards SET completed_at=?').run(old);
    store.db.prepare('UPDATE card_worktrees SET created_at=?').run(old);
    return { ...all, get: (title: string) => cards.get(title)!, standing: () => titles.filter(title => existsSync(cards.get(title)!.path)) };
  }

  it('is off by default and then takes only finished cards that rested for a day', async () => {
    const { store, project, get, standing, save, run } = finished(['open', 'finished', 'archived', 'recent']);
    store.db.prepare('UPDATE cards SET completed_at=NULL WHERE id IN (?,?)').run(get('open').id, get('archived').id);
    store.db.prepare('UPDATE cards SET archived_at=? WHERE id=?').run(old, get('archived').id);
    run(get('recent').id, get('recent').path, '2026-01-03T09:00:00.000Z');
    const schedule = new FolderCleanupSchedule(store);
    await schedule.tick(now);
    expect(standing()).toHaveLength(4);
    save({ autoCleanup: true });
    await schedule.tick(now);
    expect(standing()).toEqual(['open', 'recent']);
    expect((await cardFolders(store, project.id)).removed.map(item => [item.title, item.automatic]).sort()).toEqual([['archived', true], ['finished', true]]);
  });

  it('never takes a folder with a running agent or with work that exists nowhere else', async () => {
    const { root, path, store, get, standing, save, run } = finished(['free', 'changed', 'staged', 'new', 'ignored', 'overlooked', 'linked', 'unmerged', 'local', 'unproven', 'running']);
    put(get('changed').path, 'app.txt', 'changed\n');
    put(get('staged').path, 'app.txt', 'staged\n'); git(get('staged').path, 'add', 'app.txt');
    put(get('new').path, 'new.txt'); put(get('ignored').path, 'result.log');
    git(get('overlooked').path, 'update-index', '--assume-unchanged', 'app.txt'); put(get('overlooked').path, 'app.txt', 'only here\n');
    mkdirSync(join(root, 'elsewhere')); link(join(root, 'elsewhere'), join(get('linked').path, 'packages'));
    commit(get('unmerged').path, 'feature.txt', 'feature\n'); git(get('unmerged').path, 'push', '-q', 'origin', 'HEAD');
    // Merged into the project folder, but on no server yet.
    commit(get('local').path, 'local.txt', 'local\n'); git(path, 'merge', '-q', '--ff-only', get('local').branch);
    store.db.prepare("UPDATE sessions SET state='exited', exit_code=0, started_at=?, ended_at=? WHERE id=?").run(old, old, run(get('unproven').id, get('unproven').path, null).id);
    store.db.prepare('UPDATE sessions SET started_at=? WHERE id=?').run(old, run(get('running').id, get('running').path, null).id);
    save({ autoCleanup: true });
    const schedule = new FolderCleanupSchedule(store);
    await schedule.tick(now);
    const kept = ['changed', 'staged', 'new', 'ignored', 'overlooked', 'linked', 'unmerged', 'local', 'unproven', 'running'];
    expect(standing()).toEqual(kept);
    git(path, 'push', '-q', 'origin', 'main');
    await schedule.tick(now);
    expect(standing()).toEqual(kept.filter(title => title !== 'local'));
    expect(readFileSync(join(get('overlooked').path, 'app.txt'), 'utf8')).toBe('only here\n');
  });

  it('does nothing after it was stopped and never runs twice at once', async () => {
    const { store, get, save } = finished(['free']), tree = get('free');
    save({ autoCleanup: true });
    const schedule = new FolderCleanupSchedule(store);
    schedule.stop();
    await schedule.tick(now);
    expect(existsSync(tree.path)).toBe(true);
    const next = new FolderCleanupSchedule(store);
    await Promise.all([next.tick(now), next.tick(now)]);
    expect(existsSync(tree.path)).toBe(false);
  });
});
