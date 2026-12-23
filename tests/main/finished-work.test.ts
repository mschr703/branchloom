import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { finishedWork, type FinishedWork } from '../../src/main/finished-work';
import { ensureCardWorktree } from '../../src/main/git-worktree';
import { captureRunGit, recordSessionGitResult, recordSessionLaunch } from '../../src/main/session-evidence';
import { StudioStore } from '../../src/main/store';
import { cardFolders, removeCardFolder } from '../../src/main/worktree-removal';

describe('what a card really changed', () => {
  let root: string, repo: string, store: StudioStore, projectId: string, cardId: string, otherId: string;
  const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-c', 'user.name=Synthetic', '-c', 'user.email=synthetic@example.invalid', '-c', 'core.autocrlf=false', ...args],
    { cwd, encoding: 'utf8', windowsHide: true }).trim();
  const commit = (cwd: string, message = 'change') => { git(cwd, 'add', '-A'); git(cwd, 'commit', '-qm', message); };
  const lines = (count: number, text = 'line') => `${text}\n`.repeat(count);
  const put = (cwd: string, name: string, text: string | Buffer) => { mkdirSync(join(cwd, name, '..'), { recursive: true }); writeFileSync(join(cwd, name), text); };
  /** One run of a simulated agent, with the same receipts as a real one. */
  const run = async (card: string, cwd: string, work: () => void, scope: 'project' | 'card-worktree' = 'project') => {
    const session = store.createSession({ cardId: card, agentId: store.agents()[0]!.id, worktreePath: scope === 'project' ? null : cwd });
    recordSessionLaunch(store, { sessionId: session.id, agentName: 'Synthetic', agentKind: 'codex', mode: 'one-shot', configuredModel: null,
      configuredEffort: null, profileArgumentCount: 0, sources: ['card-text'], promptDelivery: 'argv', git: captureRunGit(cwd, scope) });
    work();
    store.finishSession(session.id, 'exited', 0);
    await recordSessionGitResult(store, session.id, cwd);
    const at = new Date().toISOString();
    store.db.prepare(`INSERT OR REPLACE INTO session_finalizations(session_id, process_exited_at, process_exit_code, git_capture_state, git_capture_finished_at)
      VALUES (?, ?, 0, 'captured', ?)`).run(session.id, at, at);
    return session.id;
  };
  const read = async (card = cardId) => {
    const found = await finishedWork(store, card);
    if ('missing' in found) throw new Error('missing: ' + found.missing);
    return found;
  };
  const short = (work: FinishedWork) => work.files.map(file => [file.path, file.status, file.added, file.removed]);

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'branchloom-finished-work-'));
    repo = join(root, 'repo');
    mkdirSync(repo); mkdirSync(join(root, 'data'));
    git(repo, 'init', '-q', '-b', 'main');
    git(repo, 'config', 'core.autocrlf', 'false');
    put(repo, 'page.css', lines(10)); put(repo, 'old.css', lines(4)); put(repo, 'moved.tsx', lines(30, 'the same long line'));
    commit(repo, 'base');
    store = new StudioStore(join(root, 'data', 'studio.sqlite'));
    projectId = store.createProject({ name: 'Synthetic', path: repo }).id;
    const columnId = store.snapshot(projectId).columns[0]!.id;
    cardId = store.createCard({ projectId, columnId, title: 'Shop page' }).id;
    otherId = store.createCard({ projectId, columnId, title: 'Other task' }).id;
  });
  afterEach(() => { store.close(); rmSync(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 }); });

  it('reads committed, open and new files of a card with its own folder', async () => {
    const { path } = ensureCardWorktree(store, cardId);
    const base = git(repo, 'rev-parse', 'HEAD');
    put(path, 'page.css', lines(12)); git(path, 'rm', '-q', 'old.css'); commit(path);
    git(path, 'mv', 'moved.tsx', 'renamed.tsx');
    // Git names both paths of a rename, so whatever comes after it is easily read wrong.
    put(path, 'zone.css', lines(1)); git(path, 'add', 'zone.css');
    put(path, 'new/view.html', 'one\ntwo'); put(path, 'logo.png', Buffer.from([137, 0, 1, 2]));
    const work = await read();
    expect(work).toMatchObject({ scope: 'card-worktree', base, head: git(path, 'rev-parse', 'HEAD'), open: true, mixed: false });
    expect(short(work)).toEqual([['logo.png', 'added', 0, 0], ['new/view.html', 'added', 2, 0], ['old.css', 'deleted', 0, 4],
      ['page.css', 'modified', 2, 0], ['renamed.tsx', 'modified', 0, 0], ['zone.css', 'added', 1, 0]]);
  });

  it('ignores what the base branch got in the meantime', async () => {
    const { path } = ensureCardWorktree(store, cardId);
    put(path, 'page.css', lines(11)); commit(path);
    put(repo, 'main-only.css', lines(50)); commit(repo);
    expect(short(await read())).toEqual([['page.css', 'modified', 1, 0]]);
  });

  it('still knows the change after the branch was taken over', async () => {
    const { path } = ensureCardWorktree(store, cardId);
    await run(cardId, path, () => { put(path, 'page.css', lines(15)); commit(path); }, 'card-worktree');
    git(repo, 'merge', '-q', '--ff-only', git(path, 'rev-parse', 'HEAD'));
    expect(short(await read())).toEqual([['page.css', 'modified', 5, 0]]);
  });

  it('leaves out what the card only took in from the base branch', async () => {
    const { path } = ensureCardWorktree(store, cardId);
    await run(cardId, path, () => { put(path, 'page.css', lines(15)); commit(path); }, 'card-worktree');
    put(repo, 'main-only.css', lines(50)); commit(repo);
    git(path, 'merge', '-q', '--no-edit', 'main');
    const work = await read();
    expect(short(work)).toEqual([['page.css', 'modified', 5, 0]]);
    expect(work.mixed).toBe(false);
    git(repo, 'merge', '-q', '--ff-only', git(path, 'rev-parse', 'HEAD'));
    // Both branches are the same now, so only the start of the run is left and the merge belongs to others.
    expect((await read()).mixed).toBe(true);
  });

  it('reads the commits of a card whose folder was tidied up', async () => {
    const { path } = ensureCardWorktree(store, cardId);
    await run(cardId, path, () => { put(path, 'page.css', lines(15)); commit(path); }, 'card-worktree');
    git(repo, 'merge', '-q', '--ff-only', git(path, 'rev-parse', 'HEAD'));
    const offer = (await cardFolders(store, projectId)).folders.find(folder => folder.cardId === cardId)!;
    expect(await removeCardFolder(store, { projectId, cardId, token: offer.token!, confirmed: true })).toBe('removed');
    expect(existsSync(path)).toBe(false);
    const work = await read();
    expect(short(work)).toEqual([['page.css', 'modified', 5, 0]]);
    expect(work).toMatchObject({ scope: 'card-worktree', open: false, mixed: false });
  });

  it('takes all runs of the card in a row when it works in the project folder', async () => {
    await run(cardId, repo, () => { put(repo, 'page.css', lines(14)); commit(repo); });
    await run(cardId, repo, () => put(repo, 'extra.css', lines(3)));
    const work = await read();
    expect(work).toMatchObject({ scope: 'project', open: true, mixed: false });
    expect(short(work)).toEqual([['extra.css', 'added', 3, 0], ['page.css', 'modified', 4, 0]]);
  });

  it('keeps the work of an earlier card out', async () => {
    await run(otherId, repo, () => { put(repo, 'other.css', lines(40)); commit(repo); });
    await run(cardId, repo, () => { put(repo, 'page.css', lines(11)); commit(repo); });
    const work = await read();
    expect(short(work)).toEqual([['page.css', 'modified', 1, 0]]);
    expect(work.mixed).toBe(false);
  });

  it('counts only its last runs in a row, and says that earlier ones are missing', async () => {
    await run(cardId, repo, () => { put(repo, 'first.css', lines(9)); commit(repo); });
    expect((await read()).earlier).toBe(false);
    await run(otherId, repo, () => { put(repo, 'other.css', lines(40)); commit(repo); });
    await run(cardId, repo, () => { put(repo, 'page.css', lines(11)); commit(repo); });
    const work = await read();
    expect(short(work)).toEqual([['page.css', 'modified', 1, 0]]);
    expect(work.earlier).toBe(true);
  });

  it('stops at its own last commit when another card continued in the same folder', async () => {
    await run(cardId, repo, () => { put(repo, 'page.css', lines(11)); commit(repo); });
    await run(otherId, repo, () => { put(repo, 'other.css', lines(40)); commit(repo); put(repo, 'open.css', 'x\n'); });
    const work = await read();
    expect(short(work)).toEqual([['page.css', 'modified', 1, 0]]);
    expect(work).toMatchObject({ mixed: false, open: false });
  });

  it('says when foreign changes cannot be told apart', async () => {
    put(repo, 'page.css', lines(20));
    await run(cardId, repo, () => put(repo, 'mine.css', lines(2)));
    expect((await read()).mixed).toBe(true);
    // The open work of this card is no longer separable once another card continues on top of it.
    await run(otherId, repo, () => put(repo, 'other.css', lines(2)));
    expect((await read()).mixed).toBe(true);
  });

  it('changes its fingerprint with every content, also of open files', async () => {
    const { path } = ensureCardWorktree(store, cardId);
    put(path, 'page.css', lines(11));
    const seen = [(await read()).fingerprint];
    expect((await read()).fingerprint).toBe(seen[0]);
    put(path, 'page.css', lines(10) + 'lime\n'); seen.push((await read()).fingerprint);
    put(path, 'new.css', 'a\n'); seen.push((await read()).fingerprint);
    put(path, 'new.css', 'b\n'); seen.push((await read()).fingerprint);
    commit(path); seen.push((await read()).fingerprint);
    expect(new Set(seen).size).toBe(5);
  });

  it('never follows a link out of the folder', async () => {
    const { path } = ensureCardWorktree(store, cardId);
    const secret = join(root, 'secret.css');
    writeFileSync(secret, lines(500));
    try { symlinkSync(secret, join(path, 'link.css')); } catch { return; /* Windows without the right to create links. */ }
    const before = await read();
    expect(short(before)).toEqual([['link.css', 'added', 1, 0]]);
    writeFileSync(secret, lines(600));
    expect((await read()).fingerprint).toBe(before.fingerprint);
  });

  it('names files from the project folder when the project is one part of a repository', async () => {
    put(repo, 'apps/shop/src/page.css', lines(5)); commit(repo);
    const id = store.createProject({ name: 'Part', path: join(repo, 'apps', 'shop') }).id;
    const card = store.createCard({ projectId: id, columnId: store.snapshot(id).columns[0]!.id, title: 'Part task' }).id;
    const { path } = ensureCardWorktree(store, card);
    put(path, 'apps/shop/src/page.css', lines(6)); put(path, 'apps/shop/src/new.css', lines(1)); put(path, 'packages/kit/a.css', lines(1));
    const work = await read(card);
    expect(work.files.map(file => [file.path, file.gitPath])).toEqual([
      ['packages/kit/a.css', 'packages/kit/a.css'], ['src/new.css', 'apps/shop/src/new.css'], ['src/page.css', 'apps/shop/src/page.css']]);
  });

  it('reads an unusual file name as it is', async () => {
    const { path } = ensureCardWorktree(store, cardId);
    put(path, 'Über uns & mehr.css', lines(2)); commit(path); put(path, 'neu ä.css', lines(1));
    expect((await read()).files.map(file => file.path)).toEqual(['neu ä.css', 'Über uns & mehr.css']);
  });

  it('gives the reason when there is nothing to read', async () => {
    expect(await finishedWork(store, cardId)).toEqual({ missing: 'no-run' });
    const session = store.createSession({ cardId, agentId: store.agents()[0]!.id });
    expect(await finishedWork(store, cardId)).toEqual({ missing: 'running' });
    store.finishSession(session.id, 'exited', 0);
    expect(await finishedWork(store, cardId)).toEqual({ missing: 'unreadable' });
  });

  it('gives up instead of blocking when Git is gone', async () => {
    ensureCardWorktree(store, cardId);
    rmSync(join(repo, '.git'), { recursive: true, force: true });
    expect(await finishedWork(store, cardId)).toEqual({ missing: 'unreadable' });
  });

  it('writes nothing into the repository', async () => {
    const { path } = ensureCardWorktree(store, cardId);
    put(path, 'page.css', lines(11)); put(path, 'new.css', 'a\n');
    const before = git(path, 'status', '--porcelain') + readFileSync(join(repo, '.git', 'HEAD'), 'utf8') + git(repo, 'count-objects');
    await read();
    expect(git(path, 'status', '--porcelain') + readFileSync(join(repo, '.git', 'HEAD'), 'utf8') + git(repo, 'count-objects')).toBe(before);
  });
});
