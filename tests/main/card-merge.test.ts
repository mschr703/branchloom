import { execFileSync } from 'node:child_process';
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, symlinkSync, unlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { recoverCardMerges, startCardMerge, stopCardMerge } from '../../src/main/card-merge-steps';
import { saveCardWork } from '../../src/main/card-work-commit';
import { previewCardDiff } from '../../src/main/diff-review';
import { divergentIntegration, joinDivergentIntegration } from '../../src/main/divergent-integration';
import { finishedWork } from '../../src/main/finished-work';
import { writeSetting } from '../../src/main/git-defaults';
import { ensureCardWorktree } from '../../src/main/git-worktree';
import { attestIntegrationReview, integrationEvidence } from '../../src/main/integration-evidence';
import { approveIntegration, enqueueIntegration, prepareIntegration } from '../../src/main/integration-queue';
import { reserveCardSession } from '../../src/main/parallel-runs';
import { setProjectRunPause } from '../../src/main/project-pause';
import { removeFolder } from '../../src/main/remove-folder';
import { captureRunGit, recordSessionGitResult, recordSessionLaunch } from '../../src/main/session-evidence';
import { StudioStore } from '../../src/main/store';
import { readUsageSessions } from '../../src/main/usage-sessions';

describe('merging the project into a card', () => {
  let root: string, repo: string, store: StudioStore, projectId: string, cardId: string, path: string;
  const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  const put = (cwd: string, name: string, text: string | Buffer) => { mkdirSync(dirname(join(cwd, name)), { recursive: true }); writeFileSync(join(cwd, name), text); };
  const text = (name: string) => readFileSync(join(path, name), 'utf8');
  const commit = (cwd: string, files: Record<string, string | Buffer>, message = 'more') => {
    for (const [name, content] of Object.entries(files)) put(cwd, name, content);
    git(cwd, 'add', '-A'); git(cwd, 'commit', '-qm', message);
  };
  /** One run of a simulated agent that only edits files, as Claude Code does without the right to use Git. */
  const run = async (files: Record<string, string>, exitCode = 0) => {
    const { path: folder } = ensureCardWorktree(store, cardId);
    const session = reserveCardSession(store, { cardId, agentId: store.agents()[0]!.id, worktreePath: folder });
    recordSessionLaunch(store, { sessionId: session.id, agentName: 'Synthetic', agentKind: 'claude', mode: 'one-shot', configuredModel: null,
      configuredEffort: null, profileArgumentCount: 0, sources: ['card-text'], promptDelivery: 'argv', git: captureRunGit(folder, 'card-worktree') });
    for (const [name, content] of Object.entries(files)) put(folder, name, content);
    store.finishSession(session.id, exitCode ? 'failed' : 'exited', exitCode);
    await recordSessionGitResult(store, session.id, folder);
    const at = new Date().toISOString();
    store.db.prepare(`INSERT OR REPLACE INTO session_finalizations(session_id, process_exited_at, process_exit_code, git_capture_state, git_capture_finished_at)
      VALUES (?, ?, ?, 'captured', ?)`).run(session.id, at, exitCode, at);
    path = folder;
    return session.id;
  };
  const shown = () => previewCardDiff(store, cardId)!;
  const row = () => store.db.prepare('SELECT * FROM card_merges WHERE card_id = ?').get(cardId) as { begun: number } | undefined;
  const kept = () => { try { return git(repo, 'rev-parse', '--verify', `refs/branchloom/stopped-merges/${cardId}`); } catch { return null; } };
  const merging = () => existsSync(git(path, 'rev-parse', '--path-format=absolute', '--git-path', 'MERGE_HEAD'));
  const status = () => git(path, 'status', '--porcelain');

  beforeEach(async () => {
    root = mkdtempSync(join(realpathSync.native(tmpdir()), 'branchloom-card-merge-'));
    repo = join(root, 'repo');
    mkdirSync(repo); mkdirSync(join(root, 'data'));
    git(repo, 'init', '-q', '-b', 'main');
    for (const [name, value] of [['core.autocrlf', 'false'], ['user.name', 'Synthetic Person'], ['user.email', 'person@example.invalid']]) git(repo, 'config', name!, value!);
    commit(repo, { 'prices.txt': 'a\nboat 100\nc\n', 'readme.md': 'Shop\n=======\n\ntext\n', '.gitignore': 'node_modules/\n' }, 'base');
    store = new StudioStore(join(root, 'data', 'studio.sqlite'));
    projectId = store.createProject({ name: 'Synthetic', path: repo }).id;
    cardId = store.createCard({ projectId, columnId: store.snapshot(projectId).columns[0]!.id, title: 'Cheaper\nboats' }).id;
    await run({ 'prices.txt': 'a\nboat 50\nc\n', 'sale.txt': 'sale\n' });
    saveCardWork(store, { cardId });
    commit(repo, { 'prices.txt': 'a\nboat 100, crab 5\nc\n', 'news.txt': 'news\n' }, 'the project went on');
  });
  afterEach(() => { store.close(); removeFolder(root); });

  it('leaves only the files to the agent and makes the commit itself', async () => {
    // What a person sees first: both cannot be joined on their own.
    enqueueIntegration(store, cardId); prepareIntegration(store, cardId);
    expect(joinDivergentIntegration(store, cardId).conflicts).toEqual(['prices.txt']);
    const folder = divergentIntegration(store, cardId)!.path, target = git(repo, 'rev-parse', 'HEAD'), before = git(path, 'rev-parse', 'HEAD');
    for (const hook of ['pre-merge-commit', 'pre-commit', 'commit-msg', 'post-merge', 'post-commit']) writeFileSync(join(repo, '.git', 'hooks', hook), '#!/bin/sh\nprintf hook > hook-called\nexit 1\n', { mode: 0o755 });

    startCardMerge(store, { cardId });
    expect(existsSync(folder)).toBe(false);
    expect(text('prices.txt')).toBe(`a\n<<<<<<< HEAD\nboat 50\n||||||| ${git(repo, 'rev-parse', '--short', 'HEAD~1')}\nboat 100\n=======\nboat 100, crab 5\n>>>>>>> ${process.platform === 'win32' ? target : 'refs/heads/main'}\nc\n`);
    expect(shown()).toMatchObject({ open: true, merge: { branch: 'main', open: ['prices.txt'], whole: [], worked: false } });
    // The news came with the project. They are not the work of this card.
    expect(shown().files.map(file => [file.path, file.status])).toEqual([['prices.txt', 'conflict'], ['sale.txt', 'added']]);
    expect(() => saveCardWork(store, { cardId, fingerprint: shown().fingerprint })).toThrow('noch ein Git-Konflikt offen');
    expect(git(path, 'rev-parse', 'HEAD')).toBe(before);

    const session = await run({ 'prices.txt': 'a\nboat 50, crab 5\nc\n' });
    expect(git(path, 'ls-files', '-v', '--', 'prices.txt')).toMatch(/^M prices\.txt/m);
    expect(captureRunGit(path, 'card-worktree')).toMatchObject({ head: before, dirty: true });
    const solved = shown();
    expect(solved).toMatchObject({ open: true, merge: { open: [], whole: [], worked: true } });
    expect(solved.files.map(file => [file.path, file.status])).toEqual([['prices.txt', 'modified'], ['sale.txt', 'added']]);
    const seen = await finishedWork(store, cardId);
    const saved = saveCardWork(store, { cardId, fingerprint: solved.fingerprint });
    expect(saved).toMatchObject({ saved: true, same: true });
    expect(git(path, 'log', '-1', '--format=%P|%s|%an')).toBe(`${before} ${target}|Merge main into Cheaper boats|Synthetic Person`);
    expect([status(), merging(), row(), shown().merge]).toEqual(['', false, undefined, undefined]);
    expect(existsSync(join(path, 'hook-called'))).toBe(false);
    // Checks of the solved state stay valid, and nobody claims that the run wrote what the project brought along.
    expect(await finishedWork(store, cardId)).toMatchObject({ fingerprint: (seen as { fingerprint: string }).fingerprint, open: false });
    expect(readUsageSessions(store, { projectId, since: new Date(Date.now() - 86_400_000).toISOString() }).sessions.find(item => item.id === session)!.changes)
      .toMatchObject({ head: before, open: true });

    enqueueIntegration(store, cardId);
    expect(prepareIntegration(store, cardId).state).toBe('ready');
    attestIntegrationReview(store, { cardId, confirm: true });
    // Both states met in the folder of the card, so it needs the same answer as a result that Branchloom joined.
    expect(integrationEvidence(store, cardId).untested).toEqual({ script: null, others: false });
    expect(() => approveIntegration(store, { cardId, confirm: true })).toThrow('Configure and run');
    expect(approveIntegration(store, { cardId, confirm: true, withoutTest: true }).state).toBe('integrated');
    expect(readFileSync(join(repo, 'prices.txt'), 'utf8')).toBe('a\nboat 50, crab 5\nc\n');
    expect(existsSync(join(repo, 'news.txt'))).toBe(true);
  });

  it('does not save as long as a single mark is left, also after someone told Git that it is solved', async () => {
    startCardMerge(store, { cardId });
    const [, ours] = /<<<<<<< HEAD\n([^]*?)\n\|/.exec(text('prices.txt'))!;
    await run({ 'prices.txt': `a\n${ours}\n>>>>>>> refs/heads/main\nc\n` });
    for (const add of [false, true]) {
      if (add) git(path, 'add', 'prices.txt');
      expect(shown().merge).toMatchObject({ open: ['prices.txt'] });
      expect(() => saveCardWork(store, { cardId })).toThrow('noch ein Git-Konflikt offen');
    }
    for (const left of ['=======', '||||||| 1234567', '<<<<<<< HEAD', '=======\r']) {
      put(path, 'prices.txt', `a\n${left}\nc\n`);
      expect(shown().merge!.open).toEqual(['prices.txt']);
    }
    put(path, 'prices.txt', 'a\nboat 50, crab 5\nc\n');
    expect(saveCardWork(store, { cardId, fingerprint: shown().fingerprint }).saved).toBe(true);
  });

  it('finds the marks again when an agent committed the merge with them', async () => {
    startCardMerge(store, { cardId });
    put(path, 'prices.txt', 'a\n<<<<<<< HEAD\nboat 50\n>>>>>>> main\nc\n'); git(path, 'add', '-A'); git(path, 'commit', '-qm', 'Merged');
    await run({ 'note.txt': 'and more\n' });
    recoverCardMerges(store);
    expect(shown()).toMatchObject({ open: true, merge: { branch: 'main', open: ['prices.txt'], worked: true, committed: true } });
    expect(shown().files.find(file => file.path === 'prices.txt')!.status).toBe('conflict');
    expect(() => saveCardWork(store, { cardId })).toThrow('Git-Konflikt');
    git(path, 'add', '-A'); git(path, 'commit', '-qm', 'More');
    enqueueIntegration(store, cardId);
    expect(prepareIntegration(store, cardId)).toMatchObject({ state: 'blocked', reason: 'In dieser Karte ist noch ein Git-Konflikt offen.' });
    // Stopping would throw away a commit of somebody else.
    const head = git(path, 'rev-parse', 'HEAD');
    stopCardMerge(store, { cardId });
    expect(git(path, 'rev-parse', 'HEAD')).toBe(head);
    expect(startCardMerge(store, { cardId })).toMatchObject({ open: ['prices.txt'] });
    await run({ 'prices.txt': 'a\nboat 50, crab 5\nc\n' });
    expect(shown().merge).toBeUndefined();
    expect(saveCardWork(store, { cardId, fingerprint: shown().fingerprint }).saved).toBe(true);
    expect([row(), git(path, 'log', '-1', '--format=%s')]).toEqual([undefined, 'Cheaper boats']);
  });

  it('takes a merge that an agent solved and committed itself', async () => {
    startCardMerge(store, { cardId });
    put(path, 'prices.txt', 'a\nboat 50, crab 5\nc\n'); git(path, 'add', '-A'); git(path, 'commit', '-qm', 'Merged');
    await run({});
    expect(shown().open).toBe(false);
    expect(saveCardWork(store, { cardId }).saved).toBe(false);
    expect(row()).toBeUndefined();
  });

  it('knows a mark from an underlined title that was there before', async () => {
    commit(repo, { 'readme.md': 'Shop\n=======\n\nother text\n' });
    await run({ 'readme.md': 'Shop\n=======\n\nmy text\n', 'prices.txt': 'a\nboat 100, crab 5\nc\n' });
    saveCardWork(store, { cardId });
    startCardMerge(store, { cardId });
    expect(shown().merge!.open).toEqual(['readme.md']);
    await run({ 'readme.md': 'Shop\n=======\n\nmy other text\n' });
    expect(shown().merge!.open).toEqual([]);
    expect(saveCardWork(store, { cardId, fingerprint: shown().fingerprint })).toMatchObject({ saved: true, same: true });
  });

  it('names files that cannot be joined line by line, and whose version is there', async () => {
    const picture = (value: number) => Buffer.from([0, 1, 2, value]);
    commit(repo, { 'logo.png': picture(1), 'old.txt': 'old\n', 'rules.txt': 'rules\n' });
    git(path, 'merge', '-q', '-X', 'theirs', '--no-edit', 'main');
    await run({ 'rules.txt': 'my rules\n' });
    put(path, 'logo.png', picture(2)); unlinkSync(join(path, 'old.txt'));
    saveCardWork(store, { cardId });
    put(repo, 'logo.png', picture(3)); unlinkSync(join(repo, 'rules.txt')); commit(repo, { 'old.txt': 'new\n' });
    startCardMerge(store, { cardId });
    expect(shown().merge).toEqual({ branch: 'main', open: [], worked: false,
      whole: [{ path: 'logo.png', from: 'card' }, { path: 'old.txt', from: 'project' }, { path: 'rules.txt', from: 'card' }] });
    unlinkSync(join(path, 'old.txt'));
    expect(saveCardWork(store, { cardId, fingerprint: shown().fingerprint })).toMatchObject({ saved: true, same: true });
    expect(git(path, 'ls-tree', '--name-only', 'HEAD').split('\n')).toEqual(['.gitignore', 'logo.png', 'news.txt', 'prices.txt', 'readme.md', 'rules.txt', 'sale.txt']);
  });

  it('can be stopped before anybody worked on it and leaves no trace', () => {
    const head = git(path, 'rev-parse', 'HEAD');
    startCardMerge(store, { cardId }); startCardMerge(store, { cardId });
    stopCardMerge(store, { cardId }); stopCardMerge(store, { cardId });
    expect([git(path, 'rev-parse', 'HEAD'), status(), merging(), row(), kept()]).toEqual([head, '', false, undefined, null]);
    expect(shown()).toMatchObject({ open: false }); expect(shown().merge).toBeUndefined();
    startCardMerge(store, { cardId });
    expect(shown().merge!.open).toEqual(['prices.txt']);
  });

  it('keeps what an agent did in a merge that is stopped, and never stops it under a running agent', async () => {
    startCardMerge(store, { cardId });
    await run({ 'prices.txt': 'a\nboat 50, crab 5\nc\n', 'note.txt': 'how I solved it\n' });
    const session = reserveCardSession(store, { cardId, agentId: store.agents()[0]!.id, worktreePath: path });
    expect(() => stopCardMerge(store, { cardId })).toThrow('läuft noch ein Agent');
    expect(() => saveCardWork(store, { cardId })).toThrow('läuft noch ein Agent');
    store.finishSession(session.id, 'exited', 0);
    stopCardMerge(store, { cardId });
    expect([status(), existsSync(join(path, 'note.txt')), text('prices.txt')]).toEqual(['', false, 'a\nboat 50\nc\n']);
    expect(git(repo, 'show', `${kept()}:prices.txt`)).toBe('a\nboat 50, crab 5\nc');
    expect(git(repo, 'show', `${kept()}:note.txt`)).toBe('how I solved it');
    // It is no branch, so nobody finds it in a list or pushes it by accident.
    expect(git(repo, 'branch', '--list').split('\n')).toHaveLength(2);
  });

  it('goes on after a restart at any moment', async () => {
    const restart = () => { store.close(); store = new StudioStore(join(root, 'data', 'studio.sqlite')); recoverCardMerges(store); };
    const head = git(path, 'rev-parse', 'HEAD');
    const note = (created = new Date()) => store.db.prepare("INSERT INTO card_merges VALUES (?, ?, 'main', '[]', 0, ?)").run(cardId, head, created.toISOString());
    // Noted, but Git never began.
    note(); restart();
    expect([row(), status()]).toEqual([undefined, '']);
    // Git was cut off while it wrote the files.
    note(); put(path, 'prices.txt', 'a\n<<<<<<<'); put(path, 'news.txt', 'ne'); restart();
    expect([row(), status(), text('prices.txt')]).toEqual([undefined, '', 'a\nboat 50\nc\n']);
    // Its lock is still there. It may be at work until its time is over.
    const lock = git(path, 'rev-parse', '--path-format=absolute', '--git-path', 'index.lock');
    note(); put(path, 'prices.txt', 'half'); writeFileSync(lock, ''); restart();
    expect([row()?.begun, existsSync(lock), text('prices.txt')]).toEqual([0, true, 'half']);
    const earlier = new Date(Date.now() - 600_000);
    store.db.prepare('UPDATE card_merges SET created_at = ?').run(earlier.toISOString()); utimesSync(lock, earlier, earlier); restart();
    expect([row(), existsSync(lock), status(), text('prices.txt')]).toEqual([undefined, false, '', 'a\nboat 50\nc\n']);
    // Git was done, but the app did not note it any more.
    startCardMerge(store, { cardId });
    store.db.prepare("UPDATE card_merges SET begun = 0, files_json = '[]'").run(); restart();
    expect(row()).toMatchObject({ begun: 1 });
    expect(shown().merge).toMatchObject({ open: ['prices.txt'], worked: false });
    // An agent is done with it.
    await run({ 'prices.txt': 'a\nboat 50, crab 5\nc\n' }); restart();
    const { fingerprint } = shown();
    expect(saveCardWork(store, { cardId, fingerprint }).saved).toBe(true);
    // The commit is there, but the note was not taken away any more.
    store.db.prepare("INSERT INTO card_merges VALUES (?, ?, 'main', '[]', 1, ?)").run(cardId, head, new Date().toISOString()); restart();
    expect([row(), status()]).toEqual([undefined, '']);
    expect(shown()).toMatchObject({ open: false, fingerprint });
  });

  it('leaves files alone that somebody goes on with after ending the merge in Git', () => {
    startCardMerge(store, { cardId });
    git(path, 'merge', '--quit'); put(path, 'prices.txt', 'mine\n');
    recoverCardMerges(store);
    expect([row(), text('prices.txt')]).toEqual([undefined, 'mine\n']);
    git(path, 'reset', '-q', '--hard');
    startCardMerge(store, { cardId }); git(path, 'merge', '--abort');
    expect(shown().merge).toBeUndefined();
    startCardMerge(store, { cardId });
    expect(shown().merge!.open).toEqual(['prices.txt']);
  });

  it('can be stopped in a card that got an ignored file of the project along, and keeps that file to itself', () => {
    put(repo, '.git/info/exclude', 'local.env\n'); put(path, 'local.env', 'mine\n');
    writeSetting(store, `card_extras:${cardId}`, { copies: [{ path: 'local.env', hash: 'synthetic' }], links: [] });
    for (const ignored of [true, false]) {
      startCardMerge(store, { cardId });
      put(path, 'prices.txt', 'solved\n');
      if (!ignored) put(repo, '.git/info/exclude', '');
      stopCardMerge(store, { cardId });
      expect([merging(), text('prices.txt'), text('local.env')]).toEqual([false, 'a\nboat 50\nc\n', 'mine\n']);
      expect(git(repo, 'show', `${kept()}:prices.txt`)).toBe('solved');
      expect(git(repo, 'ls-tree', '-r', '--name-only', kept()!).split('\n')).not.toContain('local.env');
    }
  });

  describe('with a linked folder in it', () => {
    let outside: string;
    const behind = () => ['tone.txt', 'deep/voice.txt'].map(name => { try { return readFileSync(join(outside, name), 'utf8'); } catch { return null; } });
    const isLink = (name: string) => lstatSync(join(path, name), { throwIfNoEntry: false })?.isSymbolicLink();
    beforeEach(() => { outside = join(root, 'outside'); put(outside, 'tone.txt', 'tone\n'); put(outside, 'deep/voice.txt', 'voice\n'); });

    it('takes only the link away when the merge is stopped', async () => {
      startCardMerge(store, { cardId });
      symlinkSync(outside, join(path, 'sounds'), 'junction');
      await run({ 'prices.txt': 'a\nboat 50, crab 5\nc\n' });
      stopCardMerge(store, { cardId });
      expect(behind()).toEqual(['tone\n', 'voice\n']);
      expect([status(), isLink('sounds'), text('prices.txt')]).toEqual(['', undefined, 'a\nboat 50\nc\n']);
      expect(git(repo, 'show', `${kept()}:prices.txt`)).toBe('a\nboat 50, crab 5\nc');
    });

    // Elsewhere Git keeps the link itself and never looks behind it.
    it.runIf(process.platform === 'win32')('merges into real files where a run saved copies of the ones behind the link', async () => {
      symlinkSync(outside, join(path, 'sounds'), 'junction');
      await run({}); saveCardWork(store, { cardId });
      commit(repo, { 'sounds/tone.txt': 'another tone\n' });
      startCardMerge(store, { cardId });
      expect(behind()).toEqual(['tone\n', 'voice\n']);
      expect(shown().merge!.open).toEqual(['prices.txt', 'sounds/tone.txt']);
      expect([isLink('sounds'), text('sounds/deep/voice.txt')]).toEqual([false, 'voice\n']);
      put(path, 'sounds/tone.txt', 'both tones\n'); stopCardMerge(store, { cardId });
      expect(behind()).toEqual(['tone\n', 'voice\n']);
      expect([status(), text('sounds/tone.txt')]).toEqual(['', 'tone\n']);
    });

    it.runIf(process.platform === 'win32')('does not merge through an ignored junction into unsaved project work', () => {
      const file = 'node_modules/tool.js';
      put(repo, file, 'tracked\n');
      symlinkSync(join(repo, 'node_modules'), join(path, 'node_modules'), 'junction');
      writeSetting(store, `card_extras:${cardId}`, { copies: [], links: [{ path: 'node_modules', target: join(repo, 'node_modules') }] });
      git(repo, 'add', '-f', file); git(repo, 'commit', '-qm', 'the project keeps its tools');
      put(repo, file, 'unsaved in the original\n');
      const before = git(path, 'rev-parse', 'HEAD');
      let failure: unknown;
      try { startCardMerge(store, { cardId }); } catch (error) { failure = error; }
      expect(readFileSync(join(repo, file), 'utf8')).toBe('unsaved in the original\n');
      expect(failure).toBeInstanceOf(Error);
      expect(String(failure)).toMatch(/Verknüpfung/);
      expect([isLink('node_modules'), merging(), row(), git(path, 'rev-parse', 'HEAD')]).toEqual([true, false, undefined, before]);
    });

    it.runIf(process.platform === 'win32')('does not reset through an ignored junction over a staged deletion', () => {
      commit(path, { 'sounds/tone.txt': 'card only\n' });
      startCardMerge(store, { cardId });
      git(path, 'rm', '-q', '-r', '--', 'sounds');
      put(repo, '.git/info/exclude', 'sounds/\n');
      put(repo, 'sounds/keep.txt', 'project only\n');
      symlinkSync(join(repo, 'sounds'), join(path, 'sounds'), 'junction');
      let failure: unknown;
      try { stopCardMerge(store, { cardId }); } catch (error) { failure = error; }
      expect(readFileSync(join(repo, 'sounds/keep.txt'), 'utf8')).toBe('project only\n');
      expect(existsSync(join(repo, 'sounds/tone.txt'))).toBe(false);
      expect(failure).toBeInstanceOf(Error);
      expect(String(failure)).toMatch(/Verknüpfung/);
      expect([isLink('sounds'), merging()]).toEqual([true, true]);
      unlinkSync(join(path, 'sounds'));
      stopCardMerge(store, { cardId });
      expect([text('sounds/tone.txt'), merging()]).toEqual(['card only\n', false]);
    });

    it.runIf(process.platform === 'win32')('keeps recovery pending when an ignored folder or another link occupies the shared path', () => {
      const place = 'node_modules', link = join(path, place), target = join(repo, place);
      const head = git(path, 'rev-parse', 'HEAD'), created = new Date().toISOString();
      const key = `card_merge_links:${cardId}`;
      put(target, 'tool.js', 'original\n');
      writeSetting(store, `card_extras:${cardId}`, { copies: [], links: [{ path: place, target }] });
      // Interrupted between detaching the link and recording the merge in Git.
      store.db.prepare("INSERT INTO card_merges VALUES (?, ?, 'main', '[]', 0, ?)").run(cardId, head, created);
      writeSetting(store, key, { head, created, paths: [place] });
      const pending = () => store.db.prepare('SELECT 1 FROM settings WHERE key = ?').get(key);
      put(link, 'draft.js', 'keep\n');
      expect(status()).toBe('');
      recoverCardMerges(store);
      expect([isLink(place), text(place + '/draft.js'), row()?.begun]).toEqual([false, 'keep\n', 0]);
      expect(pending()).toBeDefined();
      const held = join(root, 'held');
      renameSync(link, held);
      symlinkSync(outside, link, 'junction');
      recoverCardMerges(store);
      expect([text(place + '/tone.txt'), row()?.begun]).toEqual(['tone\n', 0]);
      expect(pending()).toBeDefined();
      unlinkSync(link);
      recoverCardMerges(store);
      expect([isLink(place), text(place + '/tool.js'), row(), pending()]).toEqual([true, 'original\n', undefined, undefined]);
      expect(readFileSync(join(held, 'draft.js'), 'utf8')).toBe('keep\n');
    });

    it.runIf(process.platform === 'win32')('gives the card its shared folder back when the project now holds files in it', () => {
      put(repo, 'node_modules/tool.js', 'tool\n');
      symlinkSync(join(repo, 'node_modules'), join(path, 'node_modules'), 'junction');
      writeSetting(store, `card_extras:${cardId}`, { copies: [], links: [{ path: 'node_modules', target: join(repo, 'node_modules') }] });
      git(repo, 'add', '-f', 'node_modules/tool.js'); git(repo, 'commit', '-qm', 'the project keeps its tools');
      startCardMerge(store, { cardId });
      expect(isLink('node_modules')).toBe(false);
      put(path, 'node_modules/tool.js', 'card draft\n');
      expect(readFileSync(join(repo, 'node_modules/tool.js'), 'utf8')).toBe('tool\n');
      store.close(); store = new StudioStore(join(root, 'data', 'studio.sqlite')); recoverCardMerges(store);
      stopCardMerge(store, { cardId });
      expect(git(repo, 'show', `${kept()}:node_modules/tool.js`)).toBe('card draft');
      expect(store.db.prepare('SELECT 1 FROM settings WHERE key = ?').get(`card_merge_links:${cardId}`)).toBeUndefined();
      expect(readFileSync(join(repo, 'node_modules', 'tool.js'), 'utf8')).toBe('tool\n');
      expect([git(repo, 'status', '--porcelain'), status(), isLink('node_modules')]).toEqual(['', '', true]);
    });
  });

  it('refuses to begin where work could get lost', async () => {
    put(path, 'open.txt', 'open');
    expect(() => startCardMerge(store, { cardId })).toThrow('nicht committete');
    unlinkSync(join(path, 'open.txt'));
    const session = reserveCardSession(store, { cardId, agentId: store.agents()[0]!.id, worktreePath: path });
    expect(() => startCardMerge(store, { cardId })).toThrow('läuft noch ein Agent');
    store.finishSession(session.id, 'exited', 0);
    setProjectRunPause(store, { projectId, paused: true });
    expect(() => startCardMerge(store, { cardId })).toThrow();
    setProjectRunPause(store, { projectId, paused: false });
    expect([row(), status(), merging()]).toEqual([undefined, '', false]);
    // Files in the way that Git does not know. It says so and changes nothing.
    git(path, 'config', 'core.excludesFile', join(root, 'ignored')); put(root, 'ignored', '');
    git(repo, 'reset', '-q', '--hard', 'HEAD~1');
    startCardMerge(store, { cardId });
    expect([row(), merging()]).toEqual([undefined, false]);
  });

  it('does not take over a merge with something else', () => {
    git(path, 'branch', 'aside', 'HEAD~1'); git(path, 'checkout', '-q', 'aside'); commit(path, { 'prices.txt': 'a\nboat 7\nc\n' });
    git(path, 'checkout', '-q', '-');
    try { git(path, 'merge', '-q', 'aside'); } catch { /* Both changed the same line. */ }
    expect(merging()).toBe(true);
    expect(shown().merge).toBeUndefined();
    put(path, 'prices.txt', 'solved\n');
    expect(() => saveCardWork(store, { cardId })).toThrow('Git-Vorgang');
    stopCardMerge(store, { cardId });
    expect([merging(), text('prices.txt')]).toEqual([true, 'solved\n']);
  });

  it('works without a name in Git', async () => {
    git(repo, 'config', '--unset', 'user.name'); git(repo, 'config', '--unset', 'user.email');
    const names = ['GIT_CONFIG_GLOBAL', 'GIT_CONFIG_SYSTEM', 'EMAIL'].map(name => [name, process.env[name]] as const);
    put(root, 'empty', '[user]\n\tuseConfigOnly = true\n');
    process.env.GIT_CONFIG_GLOBAL = join(root, 'empty'); process.env.GIT_CONFIG_SYSTEM = join(root, 'empty'); delete process.env.EMAIL;
    try {
      startCardMerge(store, { cardId });
      put(path, 'prices.txt', 'a\nboat 50, crab 5\nc\n');
      stopCardMerge(store, { cardId });
      expect(kept()).not.toBeNull();
      startCardMerge(store, { cardId });
      put(path, 'prices.txt', 'a\nboat 50, crab 5\nc\n');
      expect(saveCardWork(store, { cardId }).saved).toBe(true);
      expect(git(path, 'log', '-1', '--format=%an')).toBe('Branchloom');
    } finally { for (const [name, value] of names) if (value === undefined) delete process.env[name]; else process.env[name] = value; }
  });
});
