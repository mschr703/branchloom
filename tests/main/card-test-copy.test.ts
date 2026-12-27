import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearWorkCopies, withWorkCopy } from '../../src/main/card-test-copy';
import { finishedWork } from '../../src/main/finished-work';
import { removeFolder } from '../../src/main/remove-folder';
import { commit, finishedCard, git, lines, put } from './finished-card';

vi.mock('node:fs/promises', async original => { const real = await original<typeof import('node:fs/promises')>(); return { ...real, rm: vi.fn(real.rm) }; });

let card: ReturnType<typeof finishedCard>;
const read = (folder: string, name: string) => readFileSync(join(folder, name), 'utf8');
const work = async (change: (cwd: string) => void, own = true) => {
  await card.run(change, { own });
  const found = await finishedWork(card.store, card.cardId);
  if ('missing' in found) throw new Error(found.missing);
  return found;
};
const left = () => ({ folders: readdirSync(tmpdir()).filter(name => name.startsWith(`branchloom-card-test-${process.pid}-`)), known: git(card.repo, 'worktree', 'list', '--porcelain').match(/^worktree /gm)!.length });

beforeEach(() => { card = finishedCard(); });
afterEach(() => card.remove());

describe('the copy a test runs in', () => {
  it('holds exactly what the card holds, committed or not, and leaves the card and Git as they were', async () => {
    put(card.repo, 'gone.txt', 'old\n'); put(card.repo, '.gitignore', 'secret.env\n'); commit(card.repo, 'more');
    const found = await work(cwd => {
      put(cwd, 'committed.ts', 'one\n'); commit(cwd);
      put(cwd, 'page.css', 'open\n'); put(cwd, 'src/new.ts', 'two\n'); put(cwd, 'staged.ts', 'three\n'); git(cwd, 'add', 'staged.ts');
      put(cwd, 'secret.env', 'KEY=1\n'); rmSync(join(cwd, 'gone.txt'));
    });
    const before = { ...left(), status: git(found.root, 'status', '--porcelain') };
    const folder = await withWorkCopy(card.store, found, async copy => {
      expect(copy).not.toBe(found.root);
      expect([read(copy, 'committed.ts'), read(copy, 'page.css'), read(copy, 'src/new.ts'), read(copy, 'staged.ts')]).toEqual(['one\n', 'open\n', 'two\n', 'three\n']);
      expect([existsSync(join(copy, 'gone.txt')), existsSync(join(copy, 'secret.env'))]).toEqual([false, false]);
      // Tools that ask Git work here as well.
      expect(git(copy, 'rev-parse', 'HEAD')).toBe(found.head);
      put(copy, 'page.css', 'broken by the test\n');
      return copy;
    });
    expect(existsSync(folder)).toBe(false);
    expect({ ...left(), status: git(found.root, 'status', '--porcelain') }).toEqual(before);
    expect(read(found.root, 'page.css')).toBe('open\n');
  });

  it('takes the state this card left when others went on in the project folder', async () => {
    const found = await work(cwd => { put(cwd, 'mine.ts', 'mine\n'); commit(cwd); }, false);
    const other = card.store.createCard({ projectId: card.projectId, columnId: card.columnId, title: 'Second' }).id;
    await card.run(cwd => put(cwd, 'mine.ts', 'changed by somebody else\n'), { card: other, own: false });
    const now = await finishedWork(card.store, card.cardId);
    if ('missing' in now) throw new Error(now.missing);
    expect(now.head).toBe(found.head);
    await withWorkCopy(card.store, now, async copy => { expect(read(copy, 'mine.ts')).toBe('mine\n'); });
  });

  it('uses the installed packages without ever deleting them', async () => {
    put(card.repo, '.gitignore', 'node_modules/\nnode_modules\n'); commit(card.repo, 'ignore');
    put(card.repo, 'node_modules/tool/index.js', 'project\n');
    const found = await work(cwd => put(cwd, 'page.css', lines(3, 'new')));
    await withWorkCopy(card.store, found, async copy => {
      expect(read(copy, 'node_modules/tool/index.js')).toBe('project\n');
      put(copy, 'node_modules/tool/index.js', 'test output\n');
    });
    // What the card installed for itself counts more.
    put(found.root, 'node_modules/tool/index.js', 'card\n');
    await withWorkCopy(card.store, found, async copy => { expect(read(copy, 'node_modules/tool/index.js')).toBe('card\n'); });
    expect([read(card.repo, 'node_modules/tool/index.js'), read(found.root, 'node_modules/tool/index.js')]).toEqual(['project\n', 'card\n']);
  });

  it('starts in the project when that is only a part of the repository', async () => {
    const part = join(card.repo, 'apps', 'shop');
    mkdirSync(part, { recursive: true }); writeFileSync(join(part, 'package.json'), '{}\n'); commit(card.repo, 'part');
    card.store.db.prepare('UPDATE projects SET path = ? WHERE id = ?').run(part, card.projectId);
    const found = await work(cwd => put(cwd, 'apps/shop/new.ts', 'new\n'));
    await withWorkCopy(card.store, found, async copy => { expect(readdirSync(copy).sort()).toEqual(['new.ts', 'package.json']); });
    expect(left().folders).toEqual([]);
  });

  it('is gone as well when the test breaks', async () => {
    const found = await work(cwd => put(cwd, 'page.css', 'new\n')), before = left();
    let folder = '';
    await expect(withWorkCopy(card.store, found, async copy => { folder = copy; throw new Error('broken'); })).rejects.toThrow('broken');
    expect(existsSync(dirname(folder))).toBe(false);
    expect(left()).toEqual(before);
  });

  it.each<[string, () => void]>([
    ['a program of the test still holds a file', () => vi.mocked(rm).mockRejectedValueOnce(Object.assign(new Error('busy'), { code: 'EBUSY' }))],
    ['files stay without an error', () => vi.mocked(rm).mockResolvedValueOnce()],
  ])('never leaves the clearing to Git when %s, and keeps what the test said', async (_, hold) => {
    put(card.repo, '.gitignore', 'node_modules\n'); commit(card.repo, 'ignore'); put(card.repo, 'node_modules/tool/index.js', 'project\n');
    const found = await work(cwd => put(cwd, 'page.css', 'new\n'));
    hold();
    let folder = '';
    try {
      expect(await withWorkCopy(card.store, found, async copy => { folder = copy; return 'passed'; })).toBe('passed');
      // The copy of the packages is released first. Git is not asked to delete anything.
      expect([existsSync(join(folder, 'page.css')), existsSync(join(folder, 'node_modules'))]).toEqual([true, false]);
      expect(git(card.repo, 'worktree', 'list', '--porcelain')).toContain('branchloom-card-test-');
      expect(read(card.repo, 'node_modules/tool/index.js')).toBe('project\n');
    } finally { removeFolder(dirname(folder)); }
  });

  it.each<[string, (packages: string) => void]>([
    ['took away', packages => removeFolder(packages)],
    ['replaced', packages => { removeFolder(packages); put(packages, 'tool/index.js', 'installed by the test\n'); }],
  ])('is gone as well when the test %s the copy of the packages', async (_, change) => {
    put(card.repo, '.gitignore', 'node_modules\n'); commit(card.repo, 'ignore'); put(card.repo, 'node_modules/tool/index.js', 'project\n');
    const found = await work(cwd => put(cwd, 'page.css', 'new\n')), before = left();
    await withWorkCopy(card.store, found, async copy => change(join(copy, 'node_modules')));
    expect(left()).toEqual(before);
    expect(read(card.repo, 'node_modules/tool/index.js')).toBe('project\n');
  });

  it('is cleared at the next start when Branchloom had no time for it, but never while another one still uses it', async () => {
    put(card.repo, '.gitignore', 'node_modules\n'); commit(card.repo, 'ignore'); put(card.repo, 'node_modules/tool/index.js', 'project\n');
    const before = left(), gone = spawnSync(process.execPath, ['-e', '']).pid;
    const [old, live] = [gone, process.pid].map(pid => {
      const home = mkdtempSync(join(tmpdir(), `branchloom-card-test-${pid}-`)), copy = join(home, 'copy');
      git(card.repo, 'worktree', 'add', '--detach', '--', copy, 'HEAD');
      symlinkSync(join(card.repo, 'node_modules'), join(copy, 'node_modules'), 'junction');
      return copy;
    }) as [string, string];
    try {
      await clearWorkCopies([card.repo, join(card.repo, 'no such folder')]);
      expect([existsSync(dirname(old)), existsSync(live)]).toEqual([false, true]);
      expect(left().known).toBe(before.known + 1);
      expect(read(card.repo, 'node_modules/tool/index.js')).toBe('project\n');
    } finally { removeFolder(dirname(live)); }
  });
});
