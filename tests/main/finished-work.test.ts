import { execFileSync } from 'node:child_process';
import { recordUnstartedSession } from '../../src/main/local-launch-observations';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { startCardMerge } from '../../src/main/card-merge-steps';
import { saveCardWork } from '../../src/main/card-work-commit';
import { addedLineContains } from '../../src/main/design-review-material';
import { finishedWork, folderWork, type FinishedWork } from '../../src/main/finished-work';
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
    const captured = await recordSessionGitResult(store, session.id, cwd);
    const at = new Date().toISOString();
    store.db.prepare(`INSERT OR REPLACE INTO session_finalizations(session_id, process_exited_at, process_exit_code, git_capture_state, git_capture_finished_at)
      VALUES (?, ?, 0, ?, ?)`).run(session.id, at, captured ? 'captured' : 'failed', at);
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

  it('finds only new lines when a file moves', async () => {
    const { path } = ensureCardWorktree(store, cardId);
    git(path, 'mv', 'moved.tsx', 'renamed.tsx');
    const before = await read();
    expect(await addedLineContains(before, before.files[0]!, 'the same long line')).toBe(false);
    put(path, 'renamed.tsx', lines(30, 'the same long line') + 'a new last line\n');
    const after = await read(), file = after.files[0]!;
    expect(file).toMatchObject({ previousGitPath: 'moved.tsx', added: 1 });
    expect(await addedLineContains(after, file, 'the same long line')).toBe(false);
    expect(await addedLineContains(after, file, 'a new last line')).toBe(true);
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

  it('starts a new project range after a person commits between runs of the same card', async () => {
    await run(cardId, repo, () => put(repo, 'first.css', lines(4)));
    put(repo, 'other-work.css', lines(2));
    commit(repo, 'saved by a person');
    const base = git(repo, 'rev-parse', 'HEAD');
    const latest = await run(cardId, repo, () => put(repo, 'next.css', lines(3)));
    const work = await read();
    expect(work).toMatchObject({ scope: 'project', base, mixed: false, earlier: true, open: true });
    expect(short(work)).toEqual([['next.css', 'added', 3, 0]]);
    // A clean launch by itself is insufficient if that new scan failed.
    store.db.prepare("UPDATE session_finalizations SET git_capture_state='failed' WHERE session_id=?").run(latest);
    expect((await read()).mixed).toBe(true);
  }, 45_000);

  it('keeps interrupted project work mixed across a dirty restart until a verified clean run', async () => {
    const session = store.createSession({ cardId, agentId: store.agents()[0]!.id, worktreePath: null });
    recordSessionLaunch(store, { sessionId: session.id, agentName: 'Synthetic', agentKind: 'codex', mode: 'one-shot',
      configuredModel: null, configuredEffort: null, profileArgumentCount: 0, sources: ['card-text'],
      promptDelivery: 'argv', git: captureRunGit(repo, 'project') });
    put(repo, 'unfinished.css', lines(2));
    store.close();
    store = new StudioStore(join(root, 'data', 'studio.sqlite'));
    expect(store.session(session.id).state).toBe('failed');
    await run(cardId, repo, () => put(repo, 'second.css', lines(3)));
    const dirty = await read();
    expect(dirty.mixed).toBe(true);
    expect(dirty.files.map(file => file.path)).toEqual(['second.css', 'unfinished.css']);
    commit(repo);
    const base = git(repo, 'rev-parse', 'HEAD');
    await run(cardId, repo, () => put(repo, 'last.css', lines(4)));
    const work = await read();
    expect(work).toMatchObject({ scope: 'project', base, mixed: false, earlier: true });
    expect(short(work)).toEqual([['last.css', 'added', 4, 0]]);
  }, 60_000);

  it.each(['clean', 'dirty', 'branch-change'] as const)('keeps both card runs across a saved project merge with a %s restart', async state => {
    git(repo, 'config', 'commit.gpgSign', 'false');
    const other = await run(otherId, repo, () => {});
    const { path } = ensureCardWorktree(store, cardId);
    const first = await run(cardId, path, () => put(path, 'first.css', lines(2)), 'card-worktree');
    const saved = saveCardWork(store, { cardId });
    expect(saved.saved).toBe(true);
    if (state === 'branch-change') {
      put(repo, 'first-on-main.css', lines(1));
      commit(repo, 'different base');
      git(repo, 'branch', 'other-project-base');
    }
    put(repo, 'main-only.css', lines(5));
    commit(repo, 'project changes');
    const target = git(repo, 'rev-parse', 'HEAD');
    expect(startCardMerge(store, { cardId })).toMatchObject({ open: [] });
    const merged = saveCardWork(store, { cardId });
    expect(merged.saved).toBe(true);
    expect(store.db.prepare('SELECT parent, session_id, follows_run FROM session_run_saves WHERE head=?').get(merged.head))
      .toEqual({ parent: saved.head, session_id: first, follows_run: 0 });
    put(repo, 'later-on-main.css', lines(2));
    commit(repo, 'project advanced again');
    put(repo, 'not-in-the-card.css', lines(1));
    if (state === 'dirty') put(path, 'between.css', lines(1));
    await run(cardId, path, () => put(path, 'next.css', lines(3)), 'card-worktree');
    const work = await read();
    expect(work).toMatchObject({ scope: 'card-worktree', base: target, mixed: state === 'dirty', earlier: false });
    expect(work.files.map(file => file.path)).toEqual(state === 'dirty'
      ? ['between.css', 'first.css', 'next.css'] : ['first.css', 'next.css']);
    if (state === 'dirty') return;
    if (state === 'branch-change') {
      git(repo, 'switch', '-q', 'other-project-base');
      const earlier = await read();
      expect(earlier.files.map(f => f.path)).toContain('main-only.css');
      expect(earlier.mixed).toBe(true);
      return;
    }
    // The same parent alone does not establish a merge by this card's previous run.
    store.db.prepare('UPDATE session_run_saves SET session_id=? WHERE head=?').run(other, merged.head);
    const separate = await read();
    expect(separate).toMatchObject({ base: merged.head, mixed: false, earlier: true });
    expect(short(separate)).toEqual([['next.css', 'added', 3, 0]]);
  }, 90_000);

  it.each(['moved', 'moved with git mv'] as const)('is the same work after saving a file that was %s', async how => {
    git(repo, 'config', 'commit.gpgSign', 'false');
    const { path } = ensureCardWorktree(store, cardId);
    await run(cardId, path, () => how === 'moved' ? renameSync(join(path, 'moved.tsx'), join(path, 'shop.tsx'))
      : git(path, 'mv', 'moved.tsx', 'shop.tsx'), 'card-worktree');
    const before = await read();
    expect(saveCardWork(store, { cardId }).saved).toBe(true);
    const saved = await read();
    expect(saved).toMatchObject({ open: false, fingerprint: before.fingerprint });
    put(path, 'shop.tsx', lines(30, 'another long line'));
    expect((await read()).fingerprint).not.toBe(before.fingerprint);
  }, 60_000);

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

  it('keeps the file list mixed if the starting revision is known but its index is not', async () => {
    const id = await run(cardId, repo, () => put(repo, 'extra.css', lines(4)));
    store.db.prepare('UPDATE session_run_evidence SET git_dirty=NULL WHERE session_id=?').run(id);
    const work = await read();
    expect(work).toMatchObject({ mixed: true, open: true });
    expect(short(work)).toEqual([['extra.css', 'added', 4, 0]]);
  }, 45_000);

  it('keeps an isolated card visible but marks missing, contradictory or failed Git evidence as mixed', async () => {
    const { path } = ensureCardWorktree(store, cardId);
    const id = await run(cardId, path, () => put(path, 'new.css', lines(4)), 'card-worktree');
    const initial = await read();
    expect(initial).toMatchObject({ scope: 'card-worktree', mixed: false, open: true });
    for (const change of [
      'UPDATE session_run_evidence SET git_head=NULL, git_dirty=NULL',
      'UPDATE session_run_evidence SET git_dirty=NULL',
      "UPDATE session_run_evidence SET git_scope='project'",
      "UPDATE session_run_git_result SET git_scope='project'",
      'UPDATE session_run_git_result SET preexisting_changes=1',
      'UPDATE session_run_git_lines SET mixed=1',
      "UPDATE session_finalizations SET git_capture_state='failed'",
      "UPDATE session_finalizations SET git_capture_state='pending'",
      'DELETE FROM session_run_evidence',
      'DELETE FROM session_run_git_result',
    ]) {
      store.db.exec('SAVEPOINT incomplete');
      try {
        expect(store.db.prepare(change + ' WHERE session_id=?').run(id).changes).toBe(1);
        const work = await read();
        expect(work.mixed, change).toBe(true);
        expect(work.files).toEqual(initial.files);
      } finally { store.db.exec('ROLLBACK TO incomplete; RELEASE incomplete'); }
    }
    // A pair of consistent Git receipts is enough for older sessions without a finalization row.
    store.db.prepare('DELETE FROM session_finalizations WHERE session_id=?').run(id);
    expect((await read()).mixed).toBe(false);
    await run(cardId, path, () => put(path, 'new.css', lines(6)), 'card-worktree');
    expect((await read()).mixed).toBe(false);
  }, 45_000);

  it.each(['card-worktree', 'project'] as const)('does not attribute changes between runs to the next agent in %s', async scope => {
    const folder = scope === 'project' ? repo : ensureCardWorktree(store, cardId).path;
    await run(cardId, folder, () => { put(folder, 'first.css', lines(6)); commit(folder); }, scope);
    expect((await read()).mixed).toBe(false);
    put(folder, 'between.css', lines(4));
    await run(cardId, folder, () => put(folder, 'mine.css', lines(5)), scope);
    const work = await read();
    expect(work.mixed).toBe(true);
    expect(work.files.map(file => file.path)).toEqual(expect.arrayContaining(['between.css', 'first.css', 'mine.css']));
  }, 45_000);

  it('recognises a different clean commit between two runs', async () => {
    const { path } = ensureCardWorktree(store, cardId);
    await run(cardId, path, () => { put(path, 'first.css', lines(6)); commit(path); }, 'card-worktree');
    put(path, 'between.css', lines(4)); commit(path);
    const base = git(path, 'rev-parse', 'HEAD');
    await run(cardId, path, () => put(path, 'mine.css', lines(5)), 'card-worktree');
    const work = await read();
    expect(work).toMatchObject({ base, mixed: false, earlier: true });
    expect(short(work)).toEqual([['mine.css', 'added', 5, 0]]);
  }, 45_000);

  it('begins again after an incomplete scan only from a new verified clean start', async () => {
    const { path } = ensureCardWorktree(store, cardId);
    const id = await run(cardId, path, () => { put(path, 'earlier.css', lines(6)); commit(path); }, 'card-worktree');
    store.db.prepare("UPDATE session_finalizations SET git_capture_state='failed' WHERE session_id=?").run(id);
    expect((await read()).mixed).toBe(true);
    await run(cardId, path, () => put(path, 'mine.css', lines(4)), 'card-worktree');
    const work = await read();
    expect(work).toMatchObject({ base: git(path, 'rev-parse', 'HEAD'), mixed: false, earlier: true });
    expect(short(work)).toEqual([['mine.css', 'added', 4, 0]]);
    const blocked = store.createSession({ cardId, agentId: store.agents()[0]!.id, worktreePath: null });
    recordUnstartedSession(store, blocked.id);
    expect(await read()).toEqual(work);
  }, 45_000);

  it('does not attribute open work to the first agent in an isolated folder', async () => {
    const { path } = ensureCardWorktree(store, cardId);
    put(path, 'before.css', lines(4));
    await run(cardId, path, () => put(path, 'mine.css', lines(5)), 'card-worktree');
    const work = await read();
    expect(work.mixed).toBe(true);
    expect(work.files.map(file => file.path)).toEqual(['before.css', 'mine.css']);
  }, 45_000);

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

describe('what the run of a member changed in its own folder', () => {
  let root: string, repo: string, folder: string, base: string;
  const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-c', 'user.name=Synthetic', '-c', 'user.email=synthetic@example.invalid', '-c', 'core.autocrlf=false', ...args],
    { cwd, encoding: 'utf8', windowsHide: true }).trim();
  const commit = (cwd: string) => { git(cwd, 'add', '-A'); git(cwd, 'commit', '-qm', 'change'); };
  const read = async () => {
    const found = await folderWork('card', folder, base);
    if ('missing' in found) throw new Error('missing: ' + found.missing);
    return found;
  };

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'branchloom-folder-work-'));
    repo = join(root, 'repo'); folder = join(root, 'run');
    mkdirSync(repo);
    git(repo, 'init', '-q', '-b', 'main');
    git(repo, 'config', 'core.autocrlf', 'false');
    writeFileSync(join(repo, 'page.css'), 'line\n'.repeat(5)); writeFileSync(join(repo, 'old.css'), 'line\n');
    commit(repo);
    base = git(repo, 'rev-parse', 'HEAD');
    git(repo, 'worktree', 'add', '-q', '-b', 'member', folder, base);
  });
  afterEach(() => { rmSync(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 }); });

  it('reads committed, open and new files since the reserved commit', async () => {
    const untouched = await read();
    expect(untouched).toMatchObject({ cardId: 'card', scope: 'card-worktree', base, head: base, open: false, mixed: false, earlier: false, files: [] });
    writeFileSync(join(folder, 'page.css'), 'line\n'.repeat(7)); commit(folder);
    writeFileSync(join(folder, 'old.css'), 'other\n'); writeFileSync(join(folder, 'new.css'), 'a\nb\n');
    const work = await read();
    expect(work.files.map(file => [file.path, file.status, file.added, file.removed])).toEqual([['new.css', 'added', 2, 0], ['old.css', 'modified', 1, 1], ['page.css', 'modified', 2, 0]]);
    expect(work).toMatchObject({ base, head: git(folder, 'rev-parse', 'HEAD'), open: true });
    expect(work.fingerprint).not.toBe(untouched.fingerprint);
    writeFileSync(join(folder, 'new.css'), 'a\nc\n');
    expect((await read()).fingerprint).not.toBe(work.fingerprint);
  });

  it('says when a merge brought in the work of others', async () => {
    writeFileSync(join(repo, 'theirs.css'), 'line\n'); commit(repo);
    writeFileSync(join(folder, 'mine.css'), 'line\n'); commit(folder);
    git(folder, 'merge', '-q', '--no-edit', 'main');
    expect((await read()).mixed).toBe(true);
  });

  it('reads nothing when the folder no longer comes from the reserved commit, is a part of another one or leads elsewhere', async () => {
    git(folder, 'checkout', '-q', '--orphan', 'fresh'); writeFileSync(join(folder, 'other.css'), 'line\n'); commit(folder);
    expect(await folderWork('card', folder, base)).toEqual({ missing: 'unreadable' });
    mkdirSync(join(repo, 'part'));
    expect(await folderWork('card', join(repo, 'part'), base)).toEqual({ missing: 'unreadable' });
    expect(await folderWork('card', join(root, 'gone'), base)).toEqual({ missing: 'unreadable' });
    expect(await folderWork('card', repo, base, 0)).toEqual({ missing: 'unreadable' });
    expect(await folderWork('card', repo, base)).toMatchObject({ files: [] });
  });
});
