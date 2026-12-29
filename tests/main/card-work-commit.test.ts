import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { boardReviewData, pendingReview } from '../../src/main/board-reviews';
import { saveCardWork } from '../../src/main/card-work-commit';
import { previewCardDiff } from '../../src/main/diff-review';
import { joinDivergentIntegration, reviewedCommit } from '../../src/main/divergent-integration';
import { finishedWork } from '../../src/main/finished-work';
import { repositoryOf, writeSetting } from '../../src/main/git-defaults';
import { checkStagedPaths } from '../../src/main/git-delete-check';
import { ensureCardWorktree } from '../../src/main/git-worktree';
import { attestIntegrationReview, runIntegrationTest, setIntegrationTestScript } from '../../src/main/integration-evidence';
import { approveIntegration, enqueueIntegration, prepareIntegration } from '../../src/main/integration-queue';
import { reserveCardSession } from '../../src/main/parallel-runs';
import { setProjectRunPause } from '../../src/main/project-pause';
import { removeFolder } from '../../src/main/remove-folder';
import { previewResultBatch, resultBatchCandidates } from '../../src/main/result-batch';
import { previewRunDiff } from '../../src/main/run-results';
import { captureRunGit, recordSessionGitResult, recordSessionLaunch } from '../../src/main/session-evidence';
import { StudioStore } from '../../src/main/store';
import { readUsageSessions } from '../../src/main/usage-sessions';
import { cardFolders, removeCardFolder } from '../../src/main/worktree-removal';

describe('saving the open work of a card', () => {
  let root: string, repo: string, store: StudioStore, projectId: string, cardId: string;
  const saved = { ...process.env };
  const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8', windowsHide: true }).trim();
  const put = (cwd: string, name: string, text: string) => { mkdirSync(dirname(join(cwd, name)), { recursive: true }); writeFileSync(join(cwd, name), text); };
  const newCard = (title: string) => store.createCard({ projectId, columnId: store.snapshot(projectId).columns[0]!.id, title }).id;
  /** One run of a simulated agent that changes files and stops there, as Claude Code does without the right to commit. */
  const run = async (card: string, files: Record<string, string>) => {
    const { path } = ensureCardWorktree(store, card);
    const session = reserveCardSession(store, { cardId: card, agentId: store.agents()[0]!.id, worktreePath: path });
    recordSessionLaunch(store, { sessionId: session.id, agentName: 'Synthetic', agentKind: 'claude', mode: 'one-shot', configuredModel: null,
      configuredEffort: null, profileArgumentCount: 0, sources: ['card-text'], promptDelivery: 'argv', git: captureRunGit(path, 'card-worktree') });
    for (const [name, text] of Object.entries(files)) put(path, name, text);
    store.finishSession(session.id, 'exited', 0);
    await recordSessionGitResult(store, session.id, path);
    const at = new Date().toISOString();
    store.db.prepare(`INSERT OR REPLACE INTO session_finalizations(session_id, process_exited_at, process_exit_code, git_capture_state, git_capture_finished_at)
      VALUES (?, ?, 0, 'captured', ?)`).run(session.id, at, at);
    return { path, session: session.id };
  };
  const seen = (card = cardId) => previewCardDiff(store, card)!.fingerprint;
  const changesOf = (session: string) => readUsageSessions(store, { projectId, since: new Date(Date.now() - 86_400_000).toISOString() })
    .sessions.find(row => row.id === session)!.changes;
  const work = async () => {
    const found = await finishedWork(store, cardId);
    if ('missing' in found) throw new Error(found.missing);
    return found;
  };

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'branchloom-card-work-'));
    repo = join(root, 'repo');
    mkdirSync(repo); mkdirSync(join(root, 'data'));
    git(repo, 'init', '-q', '-b', 'main');
    for (const [name, value] of [['core.autocrlf', 'false'], ['user.name', 'Synthetic Person'], ['user.email', 'person@example.invalid']]) git(repo, 'config', name!, value!);
    put(repo, 'page.css', 'one\ntwo\n'); put(repo, '.gitignore', 'node_modules/\n'); put(repo, 'package.json', JSON.stringify({ scripts: { test: 'node -v' } }));
    git(repo, 'add', '-A'); git(repo, 'commit', '-qm', 'base');
    store = new StudioStore(join(root, 'data', 'studio.sqlite'));
    projectId = store.createProject({ name: 'Synthetic', path: repo }).id;
    cardId = newCard('Shop\u0007 page\nwith prices');
  });
  afterEach(() => {
    for (const name of Object.keys(process.env)) if (!(name in saved)) delete process.env[name];
    Object.assign(process.env, saved);
    store.close(); removeFolder(root);
  });

  it.runIf(process.platform === 'win32')('protects a long path from a previous card commit in a sparse checkout and permits a real deletion', async () => {
    const folder = 'routes/' + 's'.repeat(75) + '/' + 'a'.repeat(70);
    const file = folder + '/late.txt';
    put(repo, 'routes/index.txt', 'one\n');
    git(repo, 'add', 'routes/index.txt');
    git(repo, 'commit', '-qm', 'route');
    writeSetting(store, `git_checkout:${repositoryOf(repo).id}`, ['routes']);
    const path = ensureCardWorktree(store, cardId).path;
    expect(existsSync(join(path, 'page.css'))).toBe(false);
    expect(join(path, file).length).toBeGreaterThan(260);
    put(path, file, 'kept\n');
    const longGit = (...args: string[]) => git(path, '-c', 'core.longpaths=true', ...args);
    expect(existsSync(join(path, file))).toBe(true);
    longGit('add', '--sparse', '--all', '--', '.');
    longGit('commit', '-qm', 'agent added a station');
    const before = longGit('rev-parse', 'HEAD');
    await run(cardId, { 'routes/index.txt': 'two\n' });
    expect(saveCardWork(store, { cardId })).toMatchObject({ saved: true });
    expect(longGit('diff', '--name-only', before, 'HEAD')).toBe('routes/index.txt');
    expect(longGit('cat-file', 'blob', 'HEAD:' + file)).toBe('kept');
    expect(longGit('cat-file', 'blob', 'HEAD:page.css')).toBe('one\ntwo');
    unlinkSync(join(path, file));
    expect(saveCardWork(store, { cardId, fingerprint: seen() })).toMatchObject({ saved: true });
    expect(longGit('diff', '--name-status', 'HEAD^', 'HEAD')).toBe('D\t' + file);
  }, 120_000);

  it.runIf(process.platform === 'win32')('never saves just the short neighbour if Git skips a deep folder with a warning', async () => {
    const folder = 'routes/' + 's'.repeat(75) + '/' + 'a'.repeat(70);
    const file = folder + '/late.txt';
    put(repo, 'routes/index.txt', 'one\n');
    git(repo, 'add', 'routes/index.txt');
    git(repo, 'commit', '-qm', 'route');
    git(repo, 'config', 'core.longpaths', 'false');
    writeSetting(store, `git_checkout:${repositoryOf(repo).id}`, ['routes']);
    const { path } = await run(cardId, { 'routes/index.txt': 'two\n', [file]: 'new\n' });
    expect(join(path, folder).length).toBeGreaterThan(260);
    const head = git(path, 'rev-parse', 'HEAD');
    const index = git(path, 'rev-parse', '--path-format=absolute', '--git-path', 'index');
    const previous = readFileSync(index);
    // Some releases read the repo setting before the command-line option when
    // opening config.worktree. Both full visibility and safe refusal are valid.
    const probe = spawnSync('git', ['-c', 'core.longpaths=true', 'status', '--porcelain=v1', '-uall'],
      { cwd: path, windowsHide: true, encoding: 'utf8', env: { ...process.env, GIT_OPTIONAL_LOCKS: '0' } });
    if (probe.status || probe.stderr || !probe.stdout.includes(file)) {
      expect(() => saveCardWork(store, { cardId })).toThrow();
      expect(git(path, 'rev-parse', 'HEAD')).toBe(head);
      expect(readFileSync(index).equals(previous)).toBe(true);
    } else {
      expect(saveCardWork(store, { cardId })).toMatchObject({ saved: true });
      expect(git(path, 'diff', '--name-only', head, 'HEAD').split('\n').sort()).toEqual(['routes/index.txt', file].sort());
    }
    expect(readFileSync(join(path, file), 'utf8')).toBe('new\n');
    expect(readFileSync(join(path, 'routes/index.txt'), 'utf8')).toBe('two\n');
    expect(git(repo, 'config', '--local', 'core.longpaths')).toBe('false');
  }, 120_000);

  it.runIf(process.platform === 'win32')('accepts a former file replaced with a directory on a card', async () => {
    const { path } = await run(cardId, {});
    unlinkSync(join(path, 'page.css'));
    put(path, 'page.css/main.css', 'layout\n');
    const before = seen();
    expect(saveCardWork(store, { cardId, fingerprint: before })).toMatchObject({ saved: true });
    expect(git(path, 'show', 'HEAD:page.css/main.css')).toBe('layout');
  }, 60_000);

  it.runIf(process.platform === 'win32')('accepts a case-only rename in the same card worktree', async () => {
    const { path } = await run(cardId, {});
    git(path, 'mv', 'page.css', 'Page.css');
    expect(saveCardWork(store, { cardId, fingerprint: seen() })).toMatchObject({ saved: true });
    const files = git(path, 'ls-tree', '--name-only', 'HEAD').split('\n');
    expect(files).toContain('Page.css');
    expect(files).not.toContain('page.css');
    expect(git(path, 'show', 'HEAD:Page.css')).toBe('one\ntwo');
  }, 60_000);

  it.runIf(process.platform === 'win32')('accepts an explicitly untracked and ignored file and keeps its working copy', async () => {
    const { path } = await run(cardId, { '.gitignore': 'node_modules/\npage.css\n' });
    git(path, 'rm', '--cached', '--', 'page.css');
    expect(saveCardWork(store, { cardId, fingerprint: seen() })).toMatchObject({ saved: true });
    expect(git(path, 'ls-tree', '--name-only', 'HEAD').split('\n')).not.toContain('page.css');
    expect(readFileSync(join(path, 'page.css'), 'utf8')).toBe('one\ntwo\n');
  }, 60_000);

  it('only accepts genuine staged deletions, including names with spaces', () => {
    put(repo, ' station.txt', 'kept');
    expect(() => checkStagedPaths(repo, 'D\0 station.txt\0')).toThrow('Löschung');
    expect(() => checkStagedPaths(repo, 'M\0page.css\0D\0gone.txt\0')).not.toThrow();
    for (const rows of ['D\0../escape\0', 'D\0bad\ufffd\0', 'D\0cut', 'D\0', 'D\0\0', 'R100\0name\0'])
      expect(() => checkStagedPaths(repo, rows)).toThrow('Löschung');
  });

  it.runIf(process.platform === 'win32')('keeps an untouched long path through a Windows card save and integration', async () => {
    const filename = 'routes/' + 'p'.repeat(69) + '/' + 's'.repeat(70) + '/station.txt';
    // The same file is short enough in the project and beyond MAX_PATH on the card.
    expect(join(repo, filename).length).toBeLessThan(260);
    git(repo, 'config', 'core.longpaths', 'false');
    put(repo, filename, 'kept\n');
    git(repo, 'add', '--', filename);
    git(repo, 'commit', '-qm', 'route');
    const before = git(repo, 'rev-parse', 'HEAD');
    const folder = ensureCardWorktree(store, cardId).path;
    expect(join(folder, filename).length).toBeGreaterThan(260);
    expect(existsSync(join(folder, filename))).toBe(true);
    // Reuse the same checkout, including one made before this version.
    const { path } = await run(cardId, { 'page.css': 'three\n' });
    expect(path).toBe(folder);
    const diff = previewCardDiff(store, cardId)!;
    expect(diff.files.map(file => file.path)).toEqual(['page.css']);
    const result = saveCardWork(store, { cardId });
    expect(result).toMatchObject({ saved: true, same: true });
    expect(git(path, 'diff', '--name-only', before, 'HEAD')).toBe('page.css');
    expect(git(path, '-c', 'core.longpaths=true', 'cat-file', 'blob', 'HEAD:' + filename)).toBe('kept');
    expect(captureRunGit(path, 'card-worktree')).toMatchObject({ head: result.head, dirty: false });
    enqueueIntegration(store, cardId);
    expect(prepareIntegration(store, cardId)).toMatchObject({ state: 'ready' });
    attestIntegrationReview(store, { cardId, confirm: true });
    expect(approveIntegration(store, { cardId, confirm: true })).toMatchObject({ state: 'integrated', integratedHead: result.head });
    expect(git(repo, 'show', 'HEAD:' + filename)).toBe('kept');
    expect(existsSync(join(repo, filename))).toBe(true);
    expect(git(repo, 'config', '--local', 'core.longpaths')).toBe('false');
  }, 120_000);

  it('makes a commit of its own out of it, so that the card can go into the project', async () => {
    for (const hook of ['pre-commit', 'commit-msg', 'post-commit']) writeFileSync(join(repo, '.git', 'hooks', hook), '#!/bin/sh\nprintf hook > hook-called\nexit 1\n', { mode: 0o755 });
    const base = git(repo, 'rev-parse', 'HEAD');
    const { path } = await run(cardId, { 'page.css': 'one\nthree\n', 'src/price list.ts': 'export {};\n', 'node_modules/a.js': 'ignored' });
    expect(() => enqueueIntegration(store, cardId)).toThrow('new commits');

    const result = saveCardWork(store, { cardId, fingerprint: seen() });
    expect(result).toEqual({ saved: true, same: true, head: git(path, 'rev-parse', 'HEAD') });
    expect(git(path, 'log', '-1', '--format=%P|%s|%an|%ce|%b')).toBe(`${base}|Shop page with prices|Synthetic Person|person@example.invalid|`);
    expect(git(path, 'show', '--name-status', '--format=', 'HEAD').split('\n')).toEqual(['M\tpage.css', 'A\tsrc/price list.ts']);
    expect(git(path, 'status', '--porcelain')).toBe('');
    expect(existsSync(join(path, 'hook-called'))).toBe(false);
    expect([git(repo, 'rev-parse', 'HEAD'), git(repo, 'status', '--porcelain')]).toEqual([base, '']);

    // A second look changes nothing, and the way into the project is the usual one.
    expect(saveCardWork(store, { cardId, fingerprint: seen() })).toEqual({ saved: false, same: true, head: result.head });
    enqueueIntegration(store, cardId);
    expect(prepareIntegration(store, cardId)).toMatchObject({ state: 'ready', sourceHead: result.head });
    attestIntegrationReview(store, { cardId, confirm: true });
    expect(approveIntegration(store, { cardId, confirm: true })).toMatchObject({ state: 'integrated', integratedHead: result.head });
    expect(git(repo, 'show', 'HEAD:src/price list.ts')).toBe('export {};');
  });

  /** A review that has to be done before the card goes on. */
  const required = () => {
    const change = (input: Parameters<typeof boardReviewData>[2]) => boardReviewData(store.db, projectId, input, true, 'person');
    const all = () => change({ action: 'list' }), status = () => all().reviews[0]!.status;
    change({ action: 'assign', role: 'design', cardIds: [cardId], required: true, revision: all().revision });
    return { status, approve: () => { const { id, version } = all().reviews[0]!; change({ action: 'sign', id, version, confirmed: true, revision: all().revision }); } };
  };
  const integrate = () => { attestIntegrationReview(store, { cardId, confirm: true }); return approveIntegration(store, { cardId, confirm: true, withoutTest: true }); };
  const unclear = 'Für die Übernahme fehlt ein geprüfter, sauberer Stand der Karten-Arbeitskopie.';

  it('takes a card with a required review once somebody approved the commit that Branchloom made', async () => {
    const review = required(), { path } = await run(cardId, { 'page.css': 'one\nthree\n' });
    review.approve();
    expect(review.status()).toBe('approved');
    // Nobody knows what lay in the folder back then. From now on there is a commit to approve.
    const { head } = saveCardWork(store, { cardId });
    expect(review.status()).toBe('stale');
    enqueueIntegration(store, cardId); prepareIntegration(store, cardId);
    expect(integrate).toThrow(pendingReview);
    // Older versions of the app did not note the commit. What somebody approved after it was made stays approved.
    store.db.prepare('UPDATE board_reviews SET signed_at = ?').run(new Date(Date.now() + 60_000).toISOString());
    expect(review.status()).toBe('approved');
    store.db.prepare("UPDATE board_reviews SET signed_at = '2020-01-01T00:00:00.000Z'").run();
    review.approve();
    // Work that somebody commits later is not what was approved.
    git(path, 'commit', '-q', '--allow-empty', '-m', 'later'); prepareIntegration(store, cardId);
    expect(integrate).toThrow(unclear);
    git(path, 'reset', '-q', '--hard', head); prepareIntegration(store, cardId);
    expect(integrate()).toMatchObject({ state: 'integrated', integratedHead: head });
  });

  it('takes an approved card after the project moved on, as long as Git alone joins both', async () => {
    const review = required(); await run(cardId, { 'page.css': 'one\nthree\n' });
    saveCardWork(store, { cardId }); review.approve();
    put(repo, 'other.css', 'mine\n'); git(repo, 'add', '-A'); git(repo, 'commit', '-qm', 'more');
    enqueueIntegration(store, cardId); prepareIntegration(store, cardId);
    const joined = joinDivergentIntegration(store, cardId)!;
    expect(joined.state).toBe('ready');
    // Somebody changed the joined result. The approval does not know that.
    const { resultHead, path, originalSourceHead } = joined;
    expect([resultHead!, joined.targetHead].map(head => reviewedCommit(store.db, cardId, head))).toEqual([originalSourceHead, joined.targetHead]);
    put(path, 'page.css', 'one\nfour\n'); git(path, 'commit', '-qam', 'more', '--amend'); prepareIntegration(store, cardId);
    expect(integrate).toThrow(unclear);
    git(path, 'reset', '-q', '--hard', resultHead!); prepareIntegration(store, cardId);
    // The approval does not stand in for the test of the joined result.
    expect(integrate).toThrow('Configure and run an npm integration test');
    setIntegrationTestScript(store, { projectId, scriptName: 'test' }); prepareIntegration(store, cardId);
    await runIntegrationTest(store, cardId);
    expect(integrate()).toMatchObject({ state: 'integrated', integratedHead: resultHead });
    expect(git(repo, 'show', 'HEAD:page.css')).toBe('one\nthree');
  });

  it('saves nothing else than what somebody looked at', async () => {
    const { path } = await run(cardId, { 'page.css': 'one\nthree\n' });
    const before = seen(), head = git(path, 'rev-parse', 'HEAD');
    put(path, 'later.ts', 'export {};\n');
    expect(saveCardWork(store, { cardId, fingerprint: before })).toEqual({ saved: false, same: false, head });
    expect([git(path, 'rev-parse', 'HEAD'), git(path, 'status', '--porcelain', '-uall').split('\n').length]).toEqual([head, 2]);
    expect(saveCardWork(store, { cardId, fingerprint: seen() })).toMatchObject({ saved: true, same: true });
  });

  it('leaves files alone that hardly belong into the project', async () => {
    const { path } = await run(cardId, { 'page.css': 'one\nthree\n', '.env': 'SYNTHETIC=1\n' });
    const head = git(path, 'rev-parse', 'HEAD'), status = git(path, 'status', '--porcelain', '-uall');
    const untouched = () => expect([git(path, 'rev-parse', 'HEAD'), git(path, 'status', '--porcelain', '-uall')]).toEqual([head, status]);
    // Nobody looked at it yet.
    expect(() => saveCardWork(store, { cardId })).toThrow('„.env“ kann Zugangsdaten enthalten');
    untouched();
    // Branchloom put it there for this device alone, and the card took it out of .gitignore.
    writeSetting(store, `card_extras:${cardId}`, { copies: [{ path: '.env', hash: 'x' }], links: [] });
    expect(() => saveCardWork(store, { cardId, fingerprint: seen() })).toThrow('„.env“ gehört nur auf dieses Gerät');
    untouched();
    writeSetting(store, `card_extras:${cardId}`, { copies: [], links: [] });
    // Somebody saw the file in the comparison and wants it.
    expect(saveCardWork(store, { cardId, fingerprint: seen() })).toMatchObject({ saved: true, same: true });
  });

  it('names a repository inside the folder and a forgotten entry in .gitignore', async () => {
    const { path } = await run(cardId, { 'page.css': 'one\nthree\n' });
    mkdirSync(join(path, 'inner')); git(join(path, 'inner'), 'init', '-q'); put(path, 'inner/a.txt', 'a');
    expect(() => saveCardWork(store, { cardId, fingerprint: seen() })).toThrow('„inner/“ lässt sich nicht mit übernehmen');
    removeFolder(join(path, 'inner'));
    for (let index = 0; index < 501; index++) put(path, `vendor/${index}.js`, 'x');
    expect(() => saveCardWork(store, { cardId, fingerprint: seen() })).toThrow('501 neue Dateien. Meist fehlt dann ein Ordner wie node_modules in .gitignore');
    expect(git(path, 'diff', '--cached', '--name-only')).toBe('');
  });

  it('waits for the agent, for Git and for the pause of the project', async () => {
    const { path } = await run(cardId, { 'page.css': 'one\nthree\n' });
    const head = git(path, 'rev-parse', 'HEAD');
    setProjectRunPause(store, { projectId, paused: true });
    expect(() => saveCardWork(store, { cardId })).toThrow();
    setProjectRunPause(store, { projectId, paused: false });
    writeFileSync(join(git(path, 'rev-parse', '--path-format=absolute', '--git-dir'), 'MERGE_HEAD'), `${head}\n`);
    expect(() => saveCardWork(store, { cardId })).toThrow('Git-Vorgang');
    execFileSync('git', ['merge', '--quit'], { cwd: path });
    const session = reserveCardSession(store, { cardId, agentId: store.agents()[0]!.id, worktreePath: path });
    expect(() => saveCardWork(store, { cardId })).toThrow('läuft noch ein Agent');
    store.finishSession(session.id, 'failed', 1);
    expect(() => saveCardWork(store, { cardId })).toThrow('must finish successfully');
    expect(git(path, 'rev-parse', 'HEAD')).toBe(head);
  });

  it('works for a person without a name in Git', async () => {
    const { path } = await run(cardId, { 'page.css': 'one\nthree\n' });
    const empty = join(root, 'empty-gitconfig'); writeFileSync(empty, '');
    Object.assign(process.env, { GIT_CONFIG_GLOBAL: empty, GIT_CONFIG_NOSYSTEM: '1' });
    for (const name of ['GIT_COMMITTER_NAME', 'GIT_COMMITTER_EMAIL', 'GIT_AUTHOR_NAME', 'GIT_AUTHOR_EMAIL', 'EMAIL']) delete process.env[name];
    git(repo, 'config', '--remove-section', 'user'); git(repo, 'config', 'user.useConfigOnly', 'true');
    expect(saveCardWork(store, { cardId }).saved).toBe(true);
    expect(git(path, 'log', '-1', '--format=%an <%ae>')).toBe('Branchloom <integration@branchloom.invalid>');
  });

  // Git for Windows suggests `true`. An agent writes plain line ends all the same, and Git changes them when it writes the files again.
  it.each(['false', 'true'])('keeps the result and every check of the run valid, because the files stay the same (autocrlf %s)', async autocrlf => {
    git(repo, 'config', 'core.autocrlf', autocrlf);
    const { path, session } = await run(cardId, { 'page.css': 'one\nthree\n', 'new.ts': 'export {};\n' });
    const before = await work(), base = git(repo, 'rev-parse', 'HEAD');
    expect(before.open).toBe(true);
    expect(changesOf(session)).toMatchObject({ base, head: base, open: true, files: 2 });
    expect(previewRunDiff(store, { projectId, sessionId: session, ignoreWhitespace: false })).toBeNull();

    const { head } = saveCardWork(store, { cardId });
    expect(await work()).toMatchObject({ open: false, head, fingerprint: before.fingerprint });
    expect(changesOf(session)).toMatchObject({ base, head, open: false, files: 2 });
    expect(previewRunDiff(store, { projectId, sessionId: session, ignoreWhitespace: false })!.files.map(file => file.path)).toEqual(['new.ts', 'page.css']);
    // The receipt of the run itself is not rewritten.
    expect(store.db.prepare('SELECT git_head, git_dirty FROM session_run_git_result WHERE session_id = ?').get(session)).toEqual({ git_head: base, git_dirty: 1 });

    // Other content is other work, also when it is saved in turn.
    put(path, 'new.ts', 'export const more = 1;\n');
    const changed = await work();
    expect(changed.fingerprint).not.toBe(before.fingerprint);
    saveCardWork(store, { cardId });
    expect((await work()).fingerprint).toBe(changed.fingerprint);
    put(path, 'new.ts', 'export {};\n');
    expect((await work()).fingerprint).toBe(before.fingerprint);
    git(path, 'checkout', '--', '.');
    expect((await work()).fingerprint).toBe(changed.fingerprint);

    git(repo, 'merge', '-q', '--ff-only', git(path, 'rev-parse', 'HEAD'));
    const { token } = (await cardFolders(store, projectId)).folders.find(entry => entry.cardId === cardId)!;
    expect(await removeCardFolder(store, { projectId, cardId, token: token!, confirmed: true })).toBe('removed');
    expect(existsSync(path)).toBe(false);
    expect((await work()).fingerprint).toBe(changed.fingerprint);
  });

  it('does not count a commit to a run when somebody committed in between', async () => {
    const { path, session } = await run(cardId, { 'page.css': 'one\nthree\n' });
    git(path, 'commit', '-qam', 'by hand'); put(path, 'more.ts', 'export {};\n');
    expect(saveCardWork(store, { cardId }).saved).toBe(true);
    expect(changesOf(session)).toMatchObject({ open: true });
  });

  it('keeps unsaved branch selection separate from personal approval of a sensitive patch', async () => {
    const { path } = await run(cardId, { '.env': 'synthetic\n' });
    const other = newCard('Second card');
    await run(other, { 'b.txt': 'b\n' });
    const heads = resultBatchCandidates(store, projectId);
    const cardIds = [cardId, other], saveOpenCards = cardIds.map(id => heads.find(row => row.cardId === id)!.openToken!);
    expect(() => previewResultBatch(store, { projectId, cardIds, saveOpenCards })).toThrow('Zugangsdaten');
    expect(git(path, 'log', '--format=%s')).toBe('base');
  });

  it('lets several finished cards be looked at together', async () => {
    const other = newCard('Second card');
    await run(cardId, { 'a.txt': 'a\n' }); await run(other, { 'b.txt': 'b\n' });
    const heads = resultBatchCandidates(store, projectId);
    expect(heads.map(row => row.cardId).sort()).toEqual([cardId, other].sort());
    expect(heads.every(row => row.openToken)).toBe(true);
    const selection = { projectId, cardIds: [cardId, other] };
    const saveOpenCards = selection.cardIds.map(id => heads.find(row => row.cardId === id)!.openToken!);
    expect(() => previewResultBatch(store, selection)).toThrow('geändert');
    expect(() => previewResultBatch(store, { ...selection, saveOpenCards: [other] })).toThrow('geändert');
    expect(resultBatchCandidates(store, projectId)).toEqual(heads);
    const path = store.cardWorktree(other)!.path;
    put(path, 'b.txt', 'revised\n');
    expect(() => previewResultBatch(store, { ...selection, saveOpenCards })).toThrow('geändert');
    expect(git(store.cardWorktree(cardId)!.path, 'log', '--format=%s')).toBe('base');
    put(path, 'b.txt', 'b\n');
    const preview = previewResultBatch(store, { ...selection, saveOpenCards });
    expect(preview.diff).toContain('+a'); expect(preview.diff).toContain('+b');
    expect(preview.cards.map(row => row.sourceHead)).toEqual([cardId, other].map(id => git(store.cardWorktree(id)!.path, 'rev-parse', 'HEAD')));
    expect(resultBatchCandidates(store, projectId).map(row => row.sourceHead).sort()).toEqual(preview.cards.map(row => row.sourceHead).sort());
    expect(git(repo, 'log', '--format=%s')).toBe('base');
  });
});
