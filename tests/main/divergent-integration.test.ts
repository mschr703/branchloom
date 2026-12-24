import { afterEach, describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { isAbsolute, join, relative } from 'node:path';
import { StudioStore } from '../../src/main/store';
import { ensureCardWorktree } from '../../src/main/git-worktree';
import { advanceAutomaticIntegrations, approveIntegration, enqueueIntegration, prepareIntegration, setIntegrationPolicy, withdrawIntegration } from '../../src/main/integration-queue';
import { divergentIntegration, divergentIntegrationDiff, finishAttempts, joinDivergentIntegration, sweepAttempts } from '../../src/main/divergent-integration';
import { attestIntegrationReview, integrationEvidence, runIntegrationTest, setIntegrationTestScript, stopIntegrationTest } from '../../src/main/integration-evidence';
import { createCardCriterion } from '../../src/main/card-acceptance';

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) {
    const repo = join(root, 'repo');
    if (existsSync(repo)) {
      const list = spawnSync('git', ['worktree', 'list', '--porcelain'], { cwd: repo, encoding: 'utf8', windowsHide: true });
      for (const line of list.stdout?.split(/\r?\n/u) ?? []) {
        if (!line.startsWith('worktree ')) continue;
        const path = line.slice('worktree '.length);
        const part = relative(root, path);
        if (part && part !== 'repo' && part !== '..' && !part.startsWith('..\\') && !part.startsWith('../') && !isAbsolute(part))
          spawnSync('git', ['worktree', 'remove', '--force', '--', path], { cwd: repo, windowsHide: true, timeout: 30_000 });
      }
    }
    try { rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EPERM') throw error; /* Windows can retain a synthetic Git handle briefly. */ }
  }
});

function git(cwd: string, args: string[]): string {
  const result = spawnSync('git', args, { cwd, encoding: 'utf8', windowsHide: true, timeout: 30_000 });
  if (result.status !== 0) throw new Error(String(result.stderr || result.error));
  return result.stdout.trim();
}
function commit(cwd: string, file: string, body: string): string {
  writeFileSync(join(cwd, file), body);
  git(cwd, ['add', '--', file]);
  git(cwd, ['-c', 'user.name=Branchloom Test', '-c', 'user.email=branchloom-test@example.invalid', 'commit', '-qm', 'Synthetic change']);
  return git(cwd, ['rev-parse', 'HEAD']);
}
function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-divergent-'));
  roots.push(root);
  const repo = join(root, 'repo'); const data = join(root, 'data');
  mkdirSync(repo); mkdirSync(data);
  git(repo, ['init', '-q']);
  commit(repo, 'package.json', JSON.stringify({ private: true, scripts: { test: 'node -e "process.exit(0)"' } }));
  commit(repo, 'shared.txt', 'base');
  const dbPath = join(data, 'studio.sqlite');
  const store = new StudioStore(dbPath);
  const project = store.createProject({ name: 'Synthetic', path: repo });
  const columnId = store.snapshot(project.id).columns[0]!.id;
  const card = (title: string) => store.createCard({ projectId: project.id, columnId, title });
  const finish = (cardId: string, file: string, body: string) => {
    const tree = ensureCardWorktree(store, cardId);
    const session = store.createSession({ cardId, agentId: store.agents()[0]!.id, worktreePath: tree.path });
    const head = commit(tree.path, file, body);
    store.finishSession(session.id, 'exited', 0);
    return { tree, head };
  };
  return { root, repo, dbPath, store, project, card, finish };
}

type World = ReturnType<typeof fixture>;
/** Card by card, as a person would: both cards ran at the same time, and the first one is in the project already. */
function diverged(files: { first?: [string, string]; second?: [string, string] } = {}) {
  const world = fixture();
  const first = world.card('First'), second = world.card('Second');
  const a = world.finish(first.id, ...(files.first ?? ['first.txt', 'first'] as [string, string]));
  const b = world.finish(second.id, ...(files.second ?? ['second.txt', 'second'] as [string, string]));
  adopt(world, first.id);
  enqueueIntegration(world.store, second.id);
  expect(prepareIntegration(world.store, second.id).state).toBe('blocked');
  return { ...world, first, second, a, b };
}
function adopt({ store }: Pick<World, 'store'>, cardId: string) {
  enqueueIntegration(store, cardId); prepareIntegration(store, cardId);
  attestIntegrationReview(store, { cardId, confirm: true });
  return approveIntegration(store, { cardId, confirm: true });
}
const conflict = { first: ['shared.txt', 'first'] as [string, string], second: ['shared.txt', 'second'] as [string, string] };
const folders = ({ store, project }: World) => readdirSync(join(store.worktreeBase, project.id)).filter(name => name.includes('integration'));

describe('several cards that worked at the same time', () => {
  it('lets a finished card pass one that cannot go on', () => {
    const world = fixture(), { repo, store, card, finish } = world;
    try {
      const first = card('First'), second = card('Second');
      const firstRun = finish(first.id, 'first.txt', 'first'), { head } = finish(second.id, 'second.txt', 'second');
      enqueueIntegration(store, first.id);
      writeFileSync(join(firstRun.tree.path, 'uncommitted.txt'), 'user work');
      expect(prepareIntegration(store, first.id).state).toBe('blocked');
      expect(adopt(world, second.id)).toMatchObject({ state: 'integrated', integratedHead: head });
      expect(git(repo, ['rev-parse', 'HEAD'])).toBe(head);
      expect(readFileSync(join(firstRun.tree.path, 'uncommitted.txt'), 'utf8')).toBe('user work');
      // Only a card whose adoption is running right now keeps the others from the same branch.
      const third = card('Third'); finish(third.id, 'third.txt', 'third');
      store.db.prepare("UPDATE integration_items SET state = 'integrating', owner_pid = ? WHERE card_id = ?").run(process.pid, first.id);
      expect(() => adopt(world, third.id)).toThrow('Another card is going into this target branch right now.');
      expect(git(repo, ['rev-parse', 'HEAD'])).toBe(head);
    } finally { store.close(); }
  }, 240_000);

  it('brings three cards into the project one after the other, each with one confirmation for its tested result', async () => {
    const world = fixture(), { repo, dbPath, store, project, card, finish } = world;
    let open = store;
    try {
      setIntegrationTestScript(store, { projectId: project.id, scriptName: 'test' });
      const cards = ['one', 'two', 'three'].map(name => { const { id } = card(name); return { id, name, ...finish(id, `${name}.txt`, name) }; });
      for (const { id, name, head, tree } of cards) {
        const before = git(repo, ['rev-parse', 'HEAD']);
        enqueueIntegration(open, id);
        let row = prepareIntegration(open, id);
        if (name !== 'one') {
          expect(row.state).toBe('blocked');
          expect(joinDivergentIntegration(open, id)).toMatchObject({ state: 'ready', conflicts: [] });
          expect(git(repo, ['rev-parse', 'HEAD'])).toBe(before);
          // The result shows only what this card adds to the project.
          expect(divergentIntegrationDiff(open, id)).toMatchObject({ files: 1, hidden: [], diff: expect.stringContaining(`+${name}`) });
          row = prepareIntegration(open, id);
        }
        expect(row).toMatchObject({ state: 'ready', targetHead: before });
        expect(() => approveIntegration(open, { cardId: id, confirm: true })).toThrow('Review');
        expect((await runIntegrationTest(open, id, 30_000)).state).toBe('passed');
        attestIntegrationReview(open, { cardId: id, confirm: true });
        expect(approveIntegration(open, { cardId: id, confirm: true })).toMatchObject({ state: 'integrated', integratedHead: row.sourceHead });
        expect(git(repo, ['rev-parse', 'HEAD'])).toBe(row.sourceHead);
        expect(git(tree.path, ['rev-parse', 'HEAD'])).toBe(head);
        await finishAttempts(open, [id]);
        // The app is closed between two cards.
        open.close(); open = new StudioStore(dbPath);
      }
      expect(['one', 'two', 'three'].map(name => readFileSync(join(repo, `${name}.txt`), 'utf8'))).toEqual(['one', 'two', 'three']);
      expect(git(repo, ['status', '--porcelain'])).toBe('');
      // Nothing is left of the folders in between.
      expect(folders(world)).toEqual([]);
      expect(git(repo, ['branch', '--list', 'branchloom/integration-*'])).toBe('');
      expect(git(repo, ['worktree', 'list']).split('\n')).toHaveLength(4);
      expect(open.db.prepare('SELECT count(*) AS n FROM divergent_integration_attempts').get()).toEqual({ n: 0 });
    } finally { open.close(); }
  }, 480_000);

  it('adopts released cards by itself past one that is blocked, but never a result nobody has seen', async () => {
    const world = fixture(), { repo, store, project, card, finish } = world;
    try {
      const [stuck, first, second] = ['stuck', 'first', 'second'].map(name => { const { id } = card(name); return { id, ...finish(id, `${name}.txt`, name) }; }) as [{ id: string; tree: { path: string } }, { id: string; head: string }, { id: string }];
      writeFileSync(join(stuck.tree.path, 'open.txt'), 'open');
      setIntegrationTestScript(store, { projectId: project.id, scriptName: 'test' });
      setIntegrationPolicy(store, { projectId: project.id, mode: 'automatic', confirm: true });
      for (const { id } of [stuck, first, second]) {
        enqueueIntegration(store, id);
        if (prepareIntegration(store, id).state !== 'ready') continue;
        expect((await runIntegrationTest(store, id, 30_000)).state).toBe('passed');
        attestIntegrationReview(store, { cardId: id, confirm: true });
      }
      expect(advanceAutomaticIntegrations(store).map(item => item.cardId)).toEqual([first.id]);
      // The first one moved the project. What the second one would bring in now is a new result.
      expect(advanceAutomaticIntegrations(store)).toEqual([]);
      expect(git(repo, ['rev-parse', 'HEAD'])).toBe(first.head);
      expect(prepareIntegration(store, second.id).state).toBe('blocked');
      expect(joinDivergentIntegration(store, second.id)?.state).toBe('ready');
      expect(prepareIntegration(store, second.id).state).toBe('ready');
      expect(advanceAutomaticIntegrations(store)).toEqual([]);
      expect(git(repo, ['rev-parse', 'HEAD'])).toBe(first.head);
    } finally { store.close(); }
  }, 480_000);
});

describe('joining a card and the project in a folder of their own', () => {
  it('joins without a click in Git and still needs a review and a test for exactly this result', async () => {
    const world = diverged(), { root, repo, store, project, second, a, b } = world;
    const saved = { ...process.env };
    try {
      // A person without a name in Git, and hooks that belong to their own commits.
      const empty = join(root, 'empty-gitconfig'); writeFileSync(empty, '');
      Object.assign(process.env, { GIT_CONFIG_GLOBAL: empty, GIT_CONFIG_NOSYSTEM: '1' });
      for (const name of ['GIT_COMMITTER_NAME', 'GIT_COMMITTER_EMAIL', 'GIT_AUTHOR_NAME', 'GIT_AUTHOR_EMAIL', 'EMAIL']) delete process.env[name];
      git(repo, ['config', 'user.useConfigOnly', 'true']);
      for (const hook of ['post-checkout', 'pre-commit', 'pre-merge-commit', 'commit-msg']) writeFileSync(join(repo, '.git', 'hooks', hook), '#!/bin/sh\nprintf hook > hook-called\nexit 1\n', { mode: 0o755 });
      const joined = joinDivergentIntegration(store, second.id)!;
      expect(joined).toMatchObject({ state: 'ready', originalSourceHead: b.head, targetHead: a.head, conflicts: [], reason: null });
      expect(git(joined.path, ['log', '-1', '--format=%P %an'])).toBe(`${a.head} ${b.head} Branchloom`);
      expect(existsSync(join(joined.path, 'hook-called'))).toBe(false);
      expect(joinDivergentIntegration(store, second.id)).toEqual(joined);
      expect(git(repo, ['rev-parse', 'HEAD'])).toBe(a.head);
      expect(git(b.tree.path, ['rev-parse', 'HEAD'])).toBe(b.head);

      const approve = () => approveIntegration(store, { cardId: second.id, confirm: true });
      expect(approve).toThrow('Prepare');
      expect(prepareIntegration(store, second.id)).toMatchObject({ state: 'ready', sourceHead: joined.resultHead });
      expect(approve).toThrow('Review');
      attestIntegrationReview(store, { cardId: second.id, confirm: true });
      expect(approve).toThrow('Configure and run');
      setIntegrationTestScript(store, { projectId: project.id, scriptName: 'test' });
      expect(approve).toThrow('Run the configured test');
      expect((await runIntegrationTest(store, second.id, 30_000)).state).toBe('passed');
      createCardCriterion(store, { cardId: second.id, text: 'New requirement' });
      expect(approve).toThrow('Card changed');
      expect(git(repo, ['rev-parse', 'HEAD'])).toBe(a.head);
      expect(prepareIntegration(store, second.id).state).toBe('ready');
      expect((await runIntegrationTest(store, second.id, 30_000)).state).toBe('passed');
      attestIntegrationReview(store, { cardId: second.id, confirm: true });
      expect(approve()).toMatchObject({ state: 'integrated', integratedHead: joined.resultHead });
      expect(divergentIntegration(store, second.id)?.state).toBe('integrated');
      expect(git(repo, ['rev-parse', 'HEAD'])).toBe(joined.resultHead);
    } finally {
      for (const name of Object.keys(process.env)) if (!(name in saved)) delete process.env[name];
      Object.assign(process.env, saved);
      store.close();
    }
  }, 360_000);

  it('uses the name the person has in Git', () => {
    const { repo, store, second } = diverged();
    try {
      git(repo, ['config', 'user.name', 'Synthetic Person']); git(repo, ['config', 'user.email', 'person@example.invalid']);
      expect(git(joinDivergentIntegration(store, second.id)!.path, ['log', '-1', '--format=%an'])).toBe('Synthetic Person');
    } finally { store.close(); }
  }, 240_000);

  it('joins again by itself when the project or the card moves on, and drops the older test', async () => {
    const world = diverged(), { repo, store, project, second, b } = world;
    try {
      setIntegrationTestScript(store, { projectId: project.id, scriptName: 'test' });
      const before = joinDivergentIntegration(store, second.id)!;
      prepareIntegration(store, second.id);
      await runIntegrationTest(store, second.id, 30_000);
      attestIntegrationReview(store, { cardId: second.id, confirm: true });
      const moved = commit(repo, 'later.txt', 'later');
      expect(() => approveIntegration(store, { cardId: second.id, confirm: true })).toThrow('Git base');
      expect(git(repo, ['rev-parse', 'HEAD'])).toBe(moved);
      expect(prepareIntegration(store, second.id).state).toBe('blocked');
      const again = joinDivergentIntegration(store, second.id)!;
      expect(again).toMatchObject({ state: 'ready', targetHead: moved, path: before.path });
      expect(git(again.path, ['rev-list', '--parents', '-n', '1', 'HEAD']).split(' ').slice(1)).toEqual([moved, b.head]);
      expect(prepareIntegration(store, second.id).state).toBe('ready');
      expect(integrationEvidence(store, second.id)).toMatchObject({ test: { current: false }, review: { current: false } });

      // One more run on the card, and then the agent joins both states itself.
      const run = store.createSession({ cardId: second.id, agentId: store.agents()[0]!.id, worktreePath: b.tree.path });
      const more = commit(b.tree.path, 'more.txt', 'more');
      store.finishSession(run.id, 'exited', 0);
      expect(prepareIntegration(store, second.id).state).toBe('blocked');
      expect(joinDivergentIntegration(store, second.id)).toMatchObject({ state: 'ready', originalSourceHead: more });
      git(b.tree.path, ['-c', 'user.name=Branchloom Test', '-c', 'user.email=branchloom-test@example.invalid', 'merge', '-q', '--no-edit', moved]);
      expect(prepareIntegration(store, second.id).state).toBe('blocked');
      expect(joinDivergentIntegration(store, second.id)).toBeNull();
      expect(prepareIntegration(store, second.id)).toMatchObject({ state: 'ready', sourceHead: git(b.tree.path, ['rev-parse', 'HEAD']) });
      await sweepAttempts(store);
      expect(folders(world)).toEqual([]);
    } finally { store.close(); }
  }, 480_000);

  it('goes on after the app was closed at any point in between', () => {
    const { repo, dbPath, store, second, a, b } = diverged();
    let open = store;
    const restart = () => { open.close(); open = new StudioStore(dbPath); };
    try {
      const first = joinDivergentIntegration(open, second.id)!;
      const options = ['-c', 'user.name=Branchloom Test', '-c', 'user.email=branchloom-test@example.invalid'];
      // Before the commit.
      git(first.path, ['reset', '-q', '--hard', a.head]);
      git(first.path, [...options, 'merge', '-q', '--no-commit', '--no-ff', b.head]);
      restart();
      expect(divergentIntegration(open, second.id)).toMatchObject({ state: 'merging', conflicts: [] });
      expect(joinDivergentIntegration(open, second.id)).toMatchObject({ state: 'ready', path: first.path });
      // Before the merge.
      git(first.path, ['reset', '-q', '--hard', a.head]);
      restart();
      expect(joinDivergentIntegration(open, second.id)?.state).toBe('ready');
      // Before the folder.
      git(repo, ['worktree', 'remove', '--force', '--', first.path]); git(repo, ['branch', '-q', '-D', first.branch]);
      restart();
      expect(divergentIntegration(open, second.id)?.state).toBe('missing');
      expect(joinDivergentIntegration(open, second.id)).toMatchObject({ state: 'ready', path: first.path });
      // A branch without its folder may hold work, so it is not touched.
      git(repo, ['worktree', 'remove', '--force', '--', first.path]);
      expect(joinDivergentIntegration(open, second.id)?.state).toBe('missing');
      expect(git(repo, ['branch', '--list', first.branch])).toContain(first.branch);
      expect(git(repo, ['rev-parse', 'HEAD'])).toBe(a.head);
    } finally { open.close(); }
  }, 480_000);

  it('names the files both changed and stops there, without a change to the project or the card', () => {
    const world = diverged(conflict), { repo, dbPath, store, second, a, b } = world;
    let open = store;
    try {
      const attempt = joinDivergentIntegration(open, second.id)!;
      expect(attempt).toMatchObject({ state: 'merging', conflicts: ['shared.txt'] });
      open.close(); open = new StudioStore(dbPath);
      expect(joinDivergentIntegration(open, second.id)).toEqual(attempt);
      expect(prepareIntegration(open, second.id)).toMatchObject({ state: 'blocked', reason: attempt.reason });
      expect(() => approveIntegration(open, { cardId: second.id, confirm: true })).toThrow('Prepare');
      expect([git(repo, ['rev-parse', 'HEAD']), git(repo, ['status', '--porcelain']), git(b.tree.path, ['rev-parse', 'HEAD'])]).toEqual([a.head, '', b.head]);
      // Marks that were staged by mistake are not an answer.
      git(attempt.path, ['add', '--', 'shared.txt']);
      expect(() => joinDivergentIntegration(open, second.id)).toThrow('marks of a conflict');
      writeFileSync(join(attempt.path, 'shared.txt'), 'both');
      expect(() => joinDivergentIntegration(open, second.id)).toThrow('unstaged or untracked');
      git(attempt.path, ['add', '--', 'shared.txt']);
      expect(joinDivergentIntegration(open, second.id)).toMatchObject({ state: 'ready' });
      expect(divergentIntegrationDiff(open, second.id).diff).toContain('+both');
    } finally { open.close(); }
  }, 360_000);

  it('keeps what a person resolved when the project moves on', () => {
    const { repo, store, second } = diverged(conflict);
    try {
      const { path } = joinDivergentIntegration(store, second.id)!;
      const solved = commit(path, 'shared.txt', 'both');
      expect(prepareIntegration(store, second.id).state).toBe('ready');
      const moved = commit(repo, 'later.txt', 'later');
      prepareIntegration(store, second.id);
      const next = joinDivergentIntegration(store, second.id)!;
      expect(next).toMatchObject({ state: 'ready', path, targetHead: moved });
      expect(git(path, ['rev-list', '--parents', '-n', '1', 'HEAD']).split(' ').slice(1)).toEqual([solved, moved]);
      expect([readFileSync(join(path, 'shared.txt'), 'utf8'), readFileSync(join(path, 'later.txt'), 'utf8')]).toEqual(['both', 'later']);
      // A project that was set back must not get the removed commit again through this folder.
      git(repo, ['reset', '-q', '--hard', 'HEAD~1']); commit(repo, 'other.txt', 'other');
      prepareIntegration(store, second.id);
      expect(joinDivergentIntegration(store, second.id)).toMatchObject({ state: 'stale' });
      expect(prepareIntegration(store, second.id).state).toBe('blocked');
      expect(git(path, ['rev-parse', 'HEAD'])).toBe(next.resultHead);
    } finally { store.close(); }
  }, 480_000);

  it('says first what the person has to do, such as open files in the project', () => {
    const { repo, store, second } = diverged();
    try {
      joinDivergentIntegration(store, second.id);
      writeFileSync(join(repo, 'open.txt'), 'open');
      expect(prepareIntegration(store, second.id)).toMatchObject({ state: 'blocked', reason: 'Ziel-Checkout ist nicht sauber.' });
      rmSync(join(repo, 'open.txt'));
      expect(prepareIntegration(store, second.id).state).toBe('ready');
      // Git would overwrite an ignored file without a word.
      writeFileSync(join(repo, '.git', 'info', 'exclude'), '\n second.txt\nsecond.txt\n');
      writeFileSync(join(repo, 'second.txt'), 'private local file');
      expect(prepareIntegration(store, second.id)).toMatchObject({ state: 'blocked', reason: expect.stringContaining('lokale Zieldatei') });
      expect(divergentIntegration(store, second.id)).toMatchObject({ state: 'stale', reason: expect.stringContaining('lokale Zieldatei') });
      expect(readFileSync(join(repo, 'second.txt'), 'utf8')).toBe('private local file');
    } finally { store.close(); }
  }, 360_000);

  it('names a change that is too large to show instead of cutting it off', () => {
    const { store, second } = diverged({ second: ['large.txt', 'a line of text\n'.repeat(90_000)] });
    try {
      const { path } = joinDivergentIntegration(store, second.id)!;
      commit(path, 'small äö.txt', 'small');
      expect(divergentIntegrationDiff(store, second.id)).toMatchObject({ files: 2, hidden: ['large.txt'], diff: expect.stringMatching(/^diff --git [^]*\+small\n[^]*$/) });
    } finally { store.close(); }
  }, 240_000);
});

describe('stepping back', () => {
  it('takes an untouched folder along and leaves one with work in it', async () => {
    for (const work of [false, true]) {
      const world = diverged(conflict), { repo, store, second, a, b } = world;
      try {
        const { path, branch } = joinDivergentIntegration(store, second.id)!;
        if (work) writeFileSync(join(path, 'shared.txt'), 'half of a solution');
        withdrawIntegration(store, second.id);
        await sweepAttempts(store);
        expect(existsSync(path)).toBe(work);
        expect(folders(world)).toHaveLength(work ? 1 : 0);
        expect(git(repo, ['branch', '--list', branch]) !== '').toBe(work);
        expect([git(repo, ['rev-parse', 'HEAD']), git(repo, ['status', '--porcelain']), git(b.tree.path, ['rev-parse', 'HEAD'])]).toEqual([a.head, '', b.head]);
        // The next attempt has a folder of its own.
        enqueueIntegration(store, second.id); prepareIntegration(store, second.id);
        expect(joinDivergentIntegration(store, second.id)).toMatchObject({ state: 'merging', conflicts: ['shared.txt'] });
        if (work) expect(readFileSync(join(path, 'shared.txt'), 'utf8')).toBe('half of a solution');
      } finally { store.close(); }
    }
  }, 480_000);

  it('stops a test and changes nothing', async () => {
    const { repo, store, project, second, a, b } = diverged();
    try {
      const { path } = joinDivergentIntegration(store, second.id)!;
      commit(path, 'package.json', JSON.stringify({ private: true, scripts: { slow: 'node -e "setTimeout(() => {}, 120000)"' } }));
      prepareIntegration(store, second.id);
      setIntegrationTestScript(store, { projectId: project.id, scriptName: 'slow' });
      const running = runIntegrationTest(store, second.id);
      expect(() => withdrawIntegration(store, second.id)).toThrow('still running');
      stopIntegrationTest(second.id);
      expect(await running).toMatchObject({ state: 'failed', outputTail: expect.stringContaining('[Test stopped.]') });
      attestIntegrationReview(store, { cardId: second.id, confirm: true });
      expect(() => approveIntegration(store, { cardId: second.id, confirm: true })).toThrow('Run the configured test');
      withdrawIntegration(store, second.id);
      stopIntegrationTest(second.id);
      expect([git(repo, ['rev-parse', 'HEAD']), git(b.tree.path, ['rev-parse', 'HEAD'])]).toEqual([a.head, b.head]);
    } finally { store.close(); }
  }, 240_000);

  it('removes the folder of an adopted result later when a program still used it', async () => {
    const world = diverged(), { dbPath, repo, store, project, second } = world;
    let open = store;
    try {
      setIntegrationTestScript(store, { projectId: project.id, scriptName: 'test' });
      const { path } = joinDivergentIntegration(store, second.id)!;
      prepareIntegration(store, second.id);
      await runIntegrationTest(store, second.id, 30_000);
      attestIntegrationReview(store, { cardId: second.id, confirm: true });
      approveIntegration(store, { cardId: second.id, confirm: true });
      writeFileSync(join(path, 'note.txt'), 'open in an editor');
      await finishAttempts(store);
      expect(readFileSync(join(path, 'note.txt'), 'utf8')).toBe('open in an editor');
      expect(divergentIntegration(store, second.id)?.state).toBe('integrated');
      rmSync(join(path, 'note.txt'));
      // Half removed when the app was closed.
      open.close(); open = new StudioStore(dbPath);
      const place = join(open.worktreeBase, project.id, '.removing-integration-9-card');
      mkdirSync(place); writeFileSync(join(place, 'rest.txt'), 'rest');
      await finishAttempts(open);
      expect(folders(world)).toEqual([]);
      expect(divergentIntegration(open, second.id)).toBeNull();
      expect(git(repo, ['worktree', 'list'])).not.toContain('integration-');
      expect(readFileSync(join(repo, 'second.txt'), 'utf8')).toBe('second');
    } finally { open.close(); }
  }, 360_000);
});
