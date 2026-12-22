import { afterEach, describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { gitDefaults } from '../../src/main/git-defaults';
import { ensureCardWorktree, previewCardWorktreeCleanup } from '../../src/main/git-worktree';
import { StudioStore } from '../../src/main/store';
import { advanceCardBasis, reviewCardBasis } from '../../src/main/worktree-basis-update';
import { applyFolderExtras, folderExtras, LINK_LOCK, previewFolderExtra, saveFolderExtras } from '../../src/main/worktree-extras';
import type { FolderExtras } from '../../src/shared/worktree-extras';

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
const put = (root: string, path: string, text = 'synthetic\n') => { mkdirSync(dirname(join(root, path)), { recursive: true }); writeFileSync(join(root, path), text); };

/** A shop whose ignored files a new card folder would miss: settings, a small folder and shared packages. */
function fixture() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'branchloom-extras-')));
  roots.push(root);
  mkdirSync(join(root, 'app-data'));
  const path = join(root, 'shop');
  mkdirSync(path);
  git(path, 'init', '-q', '-b', 'main'); git(path, 'config', 'core.autocrlf', 'false');
  put(path, '.gitignore', '/packages\n/local\n.env.local\n*.log\n/outside\n');
  put(path, 'app.txt', 'main\n');
  git(path, 'add', '-A'); git(path, 'commit', '-qm', 'Initial');
  put(path, 'packages/tool/index.js', 'module.exports = 1;\n');
  put(path, 'local/settings.json', '{"port":1}\n'); put(path, 'local/deep/more.json', '{}\n');
  put(path, '.env.local', 'SYNTHETIC=1\n');
  put(path, 'notes.txt', 'not ignored\n');
  const file = join(root, 'app-data', 'studio.sqlite');
  const store = new StudioStore(file);
  stores.push(store);
  const project = store.createProject({ name: 'Synthetic', path });
  const card = () => store.createCard({ projectId: project.id, columnId: store.snapshot(project.id).columns[0]!.id, title: 'Task' });
  const save = (extras: Partial<FolderExtras>) => saveFolderExtras(store, { projectId: project.id, repositoryId: gitDefaults(store, project.id).repositoryId, extras: { copies: [], links: [], ...extras } });
  return { root, path, file, store, project, card, save };
}

describe('files a new card folder gets in addition to Git', () => {
  it('starts without any and offers only what Git ignores, with a warning for likely secrets', () => {
    const { store, project, card } = fixture();
    const view = folderExtras(store, project.id);
    expect(view.chosen).toEqual([]);
    expect(view.candidates).toEqual([
      { path: '.env.local', folder: false, sensitive: true }, { path: 'local', folder: true, sensitive: false }, { path: 'packages', folder: true, sensitive: false },
    ]);
    const tree = ensureCardWorktree(store, card().id);
    expect(['.env.local', 'local', 'packages'].filter(name => existsSync(join(tree.path, name)))).toEqual([]);
  });

  it('does not offer a folder that Git only names because nothing else is in it', () => {
    const { store, project, path } = fixture();
    writeFileSync(join(path, '.gitignore'), '/packages\n/local\n.env.local\n/config/local\n');
    put(path, 'config/local/ports.json');
    expect(folderExtras(store, project.id).candidates.map(item => item.path)).toEqual(['.env.local', 'config/local', 'local', 'packages']);
  });

  it('shows the real files of a choice before anything is saved or copied', () => {
    const { store, project, path } = fixture();
    put(path, 'local/key.pem');
    const preview = previewFolderExtra(store, { projectId: project.id, path: 'local' });
    expect(preview).toMatchObject({ path: 'local', folder: true, files: ['deep/more.json', 'key.pem', 'settings.json'], fileCount: 3, sensitive: ['key.pem'], copyProblem: null, linkProblem: null });
    expect(preview.bytes).toBe('{"port":1}\n'.length + '{}\n'.length + 'synthetic\n'.length);
    expect(folderExtras(store, project.id).chosen).toEqual([]);
    expect(previewFolderExtra(store, { projectId: project.id, path: '.env.local' })).toMatchObject({ folder: false, files: ['.env.local'], sensitive: ['.env.local'], copyProblem: null, linkProblem: 'file' });
  });

  it('copies chosen files as own copies and links a chosen folder to the one of the project', () => {
    const { store, path, card, save } = fixture();
    save({ copies: ['.env.local', 'local'], links: ['packages'] });
    const tree = ensureCardWorktree(store, card().id);
    expect(readFileSync(join(tree.path, '.env.local'), 'utf8')).toBe('SYNTHETIC=1\n');
    expect(readFileSync(join(tree.path, 'local/deep/more.json'), 'utf8')).toBe('{}\n');
    expect(lstatSync(join(tree.path, 'local')).isSymbolicLink()).toBe(false);
    expect(lstatSync(join(tree.path, 'packages')).isSymbolicLink()).toBe(true);
    // A copy belongs to the card alone. A link is one folder for everybody.
    writeFileSync(join(tree.path, 'local/settings.json'), 'card');
    writeFileSync(join(tree.path, 'packages/tool/index.js'), 'shared');
    expect(readFileSync(join(path, 'local/settings.json'), 'utf8')).toBe('{"port":1}\n');
    expect(readFileSync(join(path, 'packages/tool/index.js'), 'utf8')).toBe('shared');
    expect(git(tree.path, 'status', '--porcelain', '--untracked-files=all')).toBe('');
  });

  it('leaves folders that already exist alone, also after a restart', () => {
    const { store, project, file, card, save } = fixture(), first = card(), second = card();
    const before = ensureCardWorktree(store, first.id);
    save({ copies: ['.env.local'] });
    ensureCardWorktree(store, first.id);
    expect(existsSync(join(before.path, '.env.local'))).toBe(false);
    store.close();
    const again = new StudioStore(file); stores.push(again);
    expect(folderExtras(again, project.id).chosen).toMatchObject([{ kind: 'copy', path: '.env.local', problem: null }]);
    const tree = ensureCardWorktree(again, second.id);
    expect(existsSync(join(tree.path, '.env.local'))).toBe(true);
    // The card may change or delete its copy. Opening the folder again does not bring it back.
    rmSync(join(tree.path, '.env.local'));
    ensureCardWorktree(again, second.id);
    expect(existsSync(join(tree.path, '.env.local'))).toBe(false);
  });

  it('starts without something that is missing right now and says so in the settings', () => {
    const { store, project, path, card, save } = fixture();
    save({ copies: ['.env.local'], links: ['packages'] });
    rmSync(join(path, 'packages'), { recursive: true });
    expect(folderExtras(store, project.id).chosen).toMatchObject([{ path: '.env.local', problem: null }, { path: 'packages', kind: 'link', problem: 'missing' }]);
    const tree = ensureCardWorktree(store, card().id);
    expect([existsSync(join(tree.path, '.env.local')), existsSync(join(tree.path, 'packages'))]).toEqual([true, false]);
  });

  it('refuses what Git tracks or would see as new, paths outside, private Git data and links', () => {
    const { root, store, project, path, save } = fixture();
    put(root, 'elsewhere/private.txt');
    symlinkSync(join(root, 'elsewhere'), join(path, 'outside'), 'junction');
    for (const [name, message] of [
      ['app.txt', /ignoriert/], ['notes.txt', /ignoriert/], ['../elsewhere/private.txt', /Ordner des Repositories/], ['/etc/hostname', /Ordner des Repositories/], ['C:\\private', /Ordner des Repositories/],
      ['.git/config', /Ordner des Repositories/], ['local/../.git', /Ordner des Repositories/], ['', /Ordner des Repositories/], ['.', /Ordner des Repositories/], ['outside', /Verknüpfung/], ['outside/private.txt', /Verknüpfung/], ['gone.log', /nicht/],
    ] as const) {
      expect(() => save({ copies: [name] }), name).toThrow(message);
      expect(() => save({ links: [name] }), name).toThrow();
    }
    symlinkSync(join(root, 'elsewhere'), join(path, 'local/inner'), 'junction');
    expect(() => save({ copies: ['local'] })).toThrow(/Verknüpfung/);
    expect(() => save({ links: ['.env.local'] })).toThrow(/Ordner/);
    expect(folderExtras(store, project.id).chosen).toEqual([]);
  });

  it('does not take the same place twice or a folder inside another choice', () => {
    const { save } = fixture();
    expect(() => save({ copies: ['local'], links: ['local'] })).toThrow(/doppelt/);
    expect(() => save({ copies: ['local/deep'], links: ['local'] })).toThrow(/doppelt/);
  });

  it('limits copying to small selections and leaves linking as the way for large folders', () => {
    const { store, project, path, save } = fixture();
    for (let index = 0; index < 201; index++) put(path, `packages/many/${index}.js`, 'x');
    expect(previewFolderExtra(store, { projectId: project.id, path: 'packages' })).toMatchObject({ copyProblem: 'too-many', linkProblem: null });
    expect(() => save({ copies: ['packages'] })).toThrow(/200 Dateien/);
    expect(save({ links: ['packages'] }).chosen).toHaveLength(1);
  });

  it('stops before the first run if a choice became unsafe, and finishes the same folder once that is settled', () => {
    const { root, store, path, card, save } = fixture(), one = card();
    save({ copies: ['.env.local', 'local'] });
    put(root, 'elsewhere/private.txt', 'private');
    symlinkSync(join(root, 'elsewhere'), join(path, 'local/inner'), 'junction');
    expect(() => ensureCardWorktree(store, one.id)).toThrow(/local.*Verknüpfung.*Git-Vorgaben/s);
    expect(store.cardWorktree(one.id)).toBeNull();
    save({ copies: ['.env.local'] });
    const tree = ensureCardWorktree(store, one.id);
    expect(readFileSync(join(tree.path, '.env.local'), 'utf8')).toBe('SYNTHETIC=1\n');
    expect(existsSync(join(tree.path, 'local/inner'))).toBe(false);
  });

  it('does not link where Git would report the link as a new file', () => {
    const { store, project, path, card, save } = fixture();
    writeFileSync(join(path, '.gitignore'), 'packages/\n'); git(path, 'commit', '-qam', 'Only real folders');
    if (process.platform === 'win32') return; // Git for Windows treats a junction as a folder.
    expect(previewFolderExtra(store, { projectId: project.id, path: 'packages' })).toMatchObject({ copyProblem: null, linkProblem: 'folder-rule' });
    expect(() => save({ links: ['packages'] })).toThrow(/Schrägstrich/);
    writeFileSync(join(path, '.gitignore'), '/packages\n');
    save({ links: ['packages'] });
    // The new card folder starts from the last commit, where the old rule still applies.
    const one = card();
    expect(() => ensureCardWorktree(store, one.id)).toThrow(/packages/);
    expect(existsSync(join(store.worktreeBase, project.id, one.id, 'packages'))).toBe(false);
    git(path, 'commit', '-qam', 'Also links');
  });

  it('keeps an existing file of the card folder instead of writing over it', () => {
    const { store, path, card, save } = fixture();
    git(path, 'checkout', '-qb', 'develop'); git(path, 'add', '-f', '.env.local'); git(path, 'commit', '-qm', 'Tracked here');
    git(path, 'checkout', '-q', 'main'); put(path, '.env.local', 'LOCAL=1\n');
    save({ copies: ['.env.local'] });
    const { repositoryId, defaults } = gitDefaults(store, store.projects()[0]!.id);
    store.db.prepare("UPDATE settings SET value_json=? WHERE key=?").run(JSON.stringify({ ...defaults, baseRef: 'refs/heads/develop' }), `git_defaults:${repositoryId}`);
    if (!store.db.prepare('SELECT 1 FROM settings WHERE key=?').get(`git_defaults:${repositoryId}`))
      store.db.prepare('INSERT INTO settings(key,value_json) VALUES (?,?)').run(`git_defaults:${repositoryId}`, JSON.stringify({ ...defaults, baseRef: 'refs/heads/develop' }));
    expect(readFileSync(join(ensureCardWorktree(store, card().id).path, '.env.local'), 'utf8')).toBe('SYNTHETIC=1\n');
  });
});

/** Git for Windows takes a junction for a normal folder and walks into it. */
describe('removing a card folder with a link', () => {
  const lockOf = (path: string) => { const file = git(path, 'rev-parse', '--path-format=absolute', '--git-path', 'locked'); return existsSync(file) ? readFileSync(file, 'utf8').trim() : null; };

  it('never empties the folder of the project, also when Git is told to force it', () => {
    const { store, path, card, save } = fixture();
    save({ copies: ['.env.local'], links: ['packages'] });
    const tree = ensureCardWorktree(store, card().id);
    for (const force of [[], ['--force']]) {
      const { status, stderr } = spawnSync('git', ['worktree', 'remove', ...force, tree.path], { cwd: path, encoding: 'utf8', windowsHide: true });
      expect(readFileSync(join(path, 'packages/tool/index.js'), 'utf8')).toBe('module.exports = 1;\n');
      if (process.platform !== 'win32') return expect(status).toBe(0);
      expect(status).not.toBe(0);
      expect(stderr).toContain(LINK_LOCK);
    }
  });

  it('locks a card folder only where that is needed', () => {
    const { store, card, save } = fixture();
    save({ copies: ['.env.local'] });
    expect(lockOf(ensureCardWorktree(store, card().id).path)).toBeNull();
    save({ links: ['packages'] });
    expect(lockOf(ensureCardWorktree(store, card().id).path)).toBe(process.platform === 'win32' ? LINK_LOCK : null);
  });

  it.runIf(process.platform === 'win32')('keeps a lock that the person has set', () => {
    const { root, store, project, path, card, save } = fixture(), one = card();
    save({ copies: ['local'], links: ['packages'] });
    put(root, 'elsewhere/private.txt'); symlinkSync(join(root, 'elsewhere'), join(path, 'local/inner'), 'junction');
    expect(() => ensureCardWorktree(store, one.id)).toThrow(/Verknüpfung/);
    const tree = join(store.worktreeBase, project.id, one.id);
    git(path, 'worktree', 'lock', '--reason', 'My own reason', tree);
    save({ links: ['packages'] });
    ensureCardWorktree(store, one.id);
    expect(lstatSync(join(tree, 'packages')).isSymbolicLink()).toBe(true);
    expect(lockOf(tree)).toBe('My own reason');
  });

  it.runIf(process.platform === 'win32')('leaves no link behind when Git refuses the lock', () => {
    const { root, store, path, card, save } = fixture();
    save({ links: ['packages'] });
    // Git cannot lock a repository that is not a card folder.
    const plain = join(root, 'plain');
    git(root, 'clone', '-q', path, plain);
    const apply = () => applyFolderExtras(store, { cardId: card().id, sourceRoot: path, path: plain });
    expect(apply).toThrow(/sperren.*Git-Vorgaben/s);
    expect(existsSync(join(plain, 'packages'))).toBe(false);
    // The same for a link from an earlier start that was interrupted.
    symlinkSync(join(path, 'packages'), join(plain, 'packages'), 'junction');
    expect(apply).toThrow(/sperren.*Git-Vorgaben/s);
    expect(existsSync(join(plain, 'packages'))).toBe(false);
    expect(existsSync(join(path, 'packages/tool/index.js'))).toBe(true);
  });
});

describe('what the additional files mean for later checks', () => {
  it('does not count untouched copies and links as work, but does count a changed copy', () => {
    const { store, path, card, save } = fixture(), one = card();
    save({ copies: ['.env.local', 'local'], links: ['packages'] });
    const tree = ensureCardWorktree(store, one.id);
    git(path, 'add', 'notes.txt'); git(path, 'commit', '-qm', 'Clean target');
    expect(previewCardWorktreeCleanup(store, one.id)).toMatchObject({ ignoredFilesPresent: false, blockers: [] });
    writeFileSync(join(tree.path, 'packages/new.js'), 'shared, belongs to the project folder');
    expect(previewCardWorktreeCleanup(store, one.id)).toMatchObject({ ignoredFilesPresent: false });
    writeFileSync(join(tree.path, 'local/settings.json'), '{"port":2}\n');
    expect(previewCardWorktreeCleanup(store, one.id)).toMatchObject({ ignoredFilesPresent: true });
    writeFileSync(join(tree.path, 'local/settings.json'), '{"port":1}\n');
    put(tree.path, 'local/result.json');
    expect(previewCardWorktreeCleanup(store, one.id)).toMatchObject({ ignoredFilesPresent: true });
  });

  it('counts a replaced link as work', () => {
    const { store, card, save } = fixture(), one = card();
    save({ links: ['packages'] });
    const tree = ensureCardWorktree(store, one.id);
    unlinkSync(join(tree.path, 'packages'));
    put(tree.path, 'packages/own.js');
    expect(previewCardWorktreeCleanup(store, one.id)).toMatchObject({ ignoredFilesPresent: true });
  });

  it('still lets a card take over the new state of the project', async () => {
    const { store, project, path, card, save } = fixture(), one = card();
    save({ copies: ['.env.local'], links: ['packages'] });
    const tree = ensureCardWorktree(store, one.id);
    put(path, 'app.txt', 'newer\n'); git(path, 'add', 'app.txt', 'notes.txt'); git(path, 'commit', '-qm', 'Newer');
    const target = { projectId: project.id, cardId: one.id };
    const preview = await reviewCardBasis(store, target);
    // On Windows the lock of the card folder still leaves this step to the person.
    if (process.platform === 'win32') return expect(preview).toMatchObject({ relation: 'behind', blockedBy: 'manual' });
    expect(preview).toMatchObject({ relation: 'behind', blockedBy: null });
    expect(await advanceCardBasis(store, { ...target, confirmation: preview!.confirmation!, confirmed: true })).toBe('advanced');
    expect(readFileSync(join(tree.path, 'app.txt'), 'utf8')).toBe('newer\n');
    expect(lstatSync(join(tree.path, 'packages')).isSymbolicLink()).toBe(true);
  });

  it('leaves the update to the person if a new commit brings a file at the same place', async () => {
    const { store, project, path, card, save } = fixture(), one = card();
    save({ copies: ['.env.local'], links: ['packages'] });
    ensureCardWorktree(store, one.id);
    git(path, 'add', 'notes.txt'); git(path, 'add', '-f', 'packages/tool/index.js'); git(path, 'commit', '-qm', 'Packages are tracked now');
    expect(await reviewCardBasis(store, { projectId: project.id, cardId: one.id })).toMatchObject({ relation: 'behind', blockedBy: 'manual', confirmation: null });
    expect(readFileSync(join(path, 'packages/tool/index.js'), 'utf8')).toBe('module.exports = 1;\n');
  });
});
