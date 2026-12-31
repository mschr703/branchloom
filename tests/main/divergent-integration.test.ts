import { afterEach, describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join, relative } from 'node:path';
import { StudioStore } from '../../src/main/store';
import { ensureCardWorktree } from '../../src/main/git-worktree';
import { advanceAutomaticIntegrations, approveIntegration, enqueueIntegration, prepareIntegration, setIntegrationPolicy, withdrawIntegration } from '../../src/main/integration-queue';
import { divergentIntegration, divergentIntegrationDiff, finishAttempts, joinDivergentIntegration, sweepAttempts } from '../../src/main/divergent-integration';
import { leftIntegrationPath, leftIntegrations, removeLeftIntegration } from '../../src/main/left-integration';
import { attestIntegrationReview, integrationEvidence, runIntegrationTest, setIntegrationTestScript, stopIntegrationTest } from '../../src/main/integration-evidence';
import { createCardCriterion } from '../../src/main/card-acceptance';
import { addStarterRules } from '../../src/main/review-rules';
import { checkoutHelpers } from './checkout-helpers';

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
  mkdirSync(dirname(join(cwd, file)), { recursive: true });
  writeFileSync(join(cwd, file), body);
  git(cwd, ['add', '--', file]);
  git(cwd, ['-c', 'user.name=Branchloom Test', '-c', 'user.email=branchloom-test@example.invalid', 'commit', '-qm', 'Synthetic change']);
  return git(cwd, ['rev-parse', 'HEAD']);
}
const tested = JSON.stringify({ private: true, scripts: { test: 'node -e "process.exit(0)"' } });
function fixture(packageJson: string | null = tested, deep = false) {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-divergent-'));
  roots.push(root);
  // Deep enough that the folder of a card just fits for Git on Windows, and the longer name of the joined one does not.
  const repo = join(root, 'repo'), data = join(root, deep ? 'd'.repeat(209 - join(root, 'worktrees', 'x'.repeat(73)).length) : 'data');
  mkdirSync(repo); mkdirSync(data);
  git(repo, ['init', '-q']);
  if (packageJson !== null) commit(repo, 'package.json', packageJson);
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
function diverged(files: { first?: [string, string]; second?: [string, string]; packageJson?: string | null; deep?: boolean } = {}) {
  const world = fixture(files.packageJson, files.deep);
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
  it('joins parallel results prepared under the same starter rule', () => {
    const world = fixture(), { repo, store, project, card, finish } = world;
    try {
      addStarterRules(store, { projectId: project.id, rules: ['Keep both route files independent.'] });
      const first = card('First'), second = card('Second');
      const { head } = finish(first.id, 'first.txt', 'first');
      finish(second.id, 'second.txt', 'second');
      adopt(world, first.id);
      enqueueIntegration(store, second.id);
      expect(prepareIntegration(store, second.id).state).toBe('blocked');
      expect(joinDivergentIntegration(store, second.id)).toMatchObject({ state: 'ready', conflicts: [] });
      expect(prepareIntegration(store, second.id).state).toBe('ready');
      expect(git(repo, ['rev-parse', 'HEAD'])).toBe(head);
      expect(existsSync(join(repo, 'second.txt'))).toBe(false);
    } finally { store.close(); }
  }, 240_000);

  it('refuses to join parallel results if a starter rule was added after preparation', () => {
    const world = diverged(), { repo, store, project, second, a, b } = world;
    try {
      addStarterRules(store, { projectId: project.id, rules: ['Use one shared route file.'] });
      expect(() => joinDivergentIntegration(store, second.id)).toThrow('Card changed since preparation. Prepare again.');
      expect(folders(world)).toEqual([]);
      expect(git(repo, ['rev-parse', 'HEAD'])).toBe(a.head);
      expect(git(b.tree.path, ['rev-parse', 'HEAD'])).toBe(b.head);
    } finally { store.close(); }
  }, 240_000);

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

  it('lets Git write four files at a time into the folder where a card meets the project', () => {
    const world = fixture(), { root, repo, store, card, finish } = world;
    try {
      mkdirSync(join(repo, 'many'));
      for (let i = 0; i < 120; i++) writeFileSync(join(repo, 'many', `${i}.txt`), `${i}\n`);
      git(repo, ['add', '--', 'many']); commit(repo, 'note.txt', 'many files');
      const first = card('First'), second = card('Second');
      finish(first.id, 'first.txt', 'first'); finish(second.id, 'second.txt', 'second');
      adopt(world, first.id);
      enqueueIntegration(store, second.id); prepareIntegration(store, second.id);
      const helpers = checkoutHelpers(root);
      expect(joinDivergentIntegration(store, second.id)).toMatchObject({ state: 'ready', conflicts: [] });
      expect(helpers()).toBe(4);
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

  it('leaves nothing behind where Git could not make the folder, so the next click begins anew', () => {
    // The project needs a program for its text files, and this device does not have it.
    const world = diverged({ first: ['.gitattributes', '*.txt filter=missing\n'] }), { store, repo, second } = world;
    try {
      const filter = (name: string, value: string) => git(repo, ['config', `filter.missing.${name}`, value]);
      filter('clean', 'cat'); filter('smudge', 'branchloom-no-such-program'); filter('required', 'true');
      expect(() => joinDivergentIntegration(store, second.id)).toThrow(/filter/);
      expect([divergentIntegration(store, second.id), folders(world), git(repo, ['branch', '--list', 'branchloom/*'])]).toEqual([null, [], '']);
      filter('smudge', 'cat');
      expect(joinDivergentIntegration(store, second.id)?.state).toBe('ready');
    } finally { store.close(); }
  }, 60_000);

  it.runIf(process.platform === 'win32')('says in plain words when the folder lies too deep for Git', () => {
    const world = diverged({ deep: true }), { store, repo, second } = world;
    try {
      expect(() => joinDivergentIntegration(store, second.id)).toThrow('Der Pfad der Arbeitskopie ist für Git unter Windows zu lang. Branchloom braucht einen kürzeren Speicherort.');
      expect([divergentIntegration(store, second.id), folders(world), git(repo, ['branch', '--list', 'branchloom/*'])]).toEqual([null, [], '']);
    } finally { store.close(); }
  }, 60_000);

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

  // Elsewhere Git keeps the link itself and never looks behind it.
  describe.runIf(process.platform === 'win32')('with a folder that somebody linked in there', () => {
    const outside = (root: string, body = 'tone') => {
      const folder = join(root, 'outside');
      mkdirSync(folder); writeFileSync(join(folder, 'tone.txt'), body); writeFileSync(join(folder, 'voice.txt'), 'voice');
      return folder;
    };
    const behind = (folder: string) => ['tone.txt', 'voice.txt'].map(name => existsSync(join(folder, name)) && readFileSync(join(folder, name), 'utf8'));

    it.each([false, true])('joins the next change of the project into real files (ignored folder: %s)', ignored => {
      const { root, repo, store, second } = diverged(conflict);
      try {
        const { path } = joinDivergentIntegration(store, second.id)!, folder = outside(root), sounds = join(path, 'sounds');
        if (ignored) writeFileSync(join(repo, '.git', 'info', 'exclude'), 'sounds/\n');
        symlinkSync(folder, sounds, 'junction');
        if (!ignored) git(path, ['add', '--', 'sounds']);
        commit(path, 'shared.txt', 'both');
        mkdirSync(join(repo, 'sounds')); writeFileSync(join(repo, 'sounds', 'tone.txt'), 'another tone');
        git(repo, ['add', '-f', '--', 'sounds']); commit(repo, 'later.txt', 'later');
        prepareIntegration(store, second.id);
        expect(joinDivergentIntegration(store, second.id)).toMatchObject(ignored ? { state: 'ready' } : { state: 'merging', conflicts: ['sounds/tone.txt'] });
        expect(behind(folder)).toEqual(['tone', 'voice']);
        expect([lstatSync(sounds).isSymbolicLink(), existsSync(join(sounds, 'voice.txt'))]).toEqual([false, !ignored]);
        expect(readFileSync(join(sounds, 'tone.txt'), 'utf8')).toContain('another tone');
      } finally { store.close(); }
    }, 360_000);

    it('begins again with real files when the linked ones were the same', () => {
      const { root, repo, store, second } = diverged({ second: ['sounds/tone.txt', 'tone'] });
      try {
        const { path } = joinDivergentIntegration(store, second.id)!, folder = outside(root), sounds = join(path, 'sounds');
        rmSync(join(folder, 'voice.txt')); rmSync(sounds, { recursive: true }); symlinkSync(folder, sounds, 'junction');
        commit(repo, 'later.txt', 'later');
        prepareIntegration(store, second.id);
        expect(joinDivergentIntegration(store, second.id)).toMatchObject({ state: 'ready' });
        expect(behind(folder)).toEqual(['tone', false]);
        expect([lstatSync(sounds).isSymbolicLink(), readFileSync(join(sounds, 'tone.txt'), 'utf8'), git(path, ['status', '--porcelain'])]).toEqual([false, 'tone', '']);
      } finally { store.close(); }
    }, 360_000);
  });

  it('says first what the person has to do, such as open files in the project', () => {
    const { repo, store, second } = diverged();
    try {
      joinDivergentIntegration(store, second.id);
      writeFileSync(join(repo, 'open.txt'), 'open');
      expect(prepareIntegration(store, second.id).state).toBe('ready');
      writeFileSync(join(repo, 'second.txt'), 'open');
      expect(prepareIntegration(store, second.id)).toMatchObject({ state: 'blocked', reason: 'Das Ergebnis würde eigene Änderungen im Projektordner überschreiben: second.txt.' });
      rmSync(join(repo, 'second.txt'));
      expect(prepareIntegration(store, second.id).state).toBe('ready');
      // Git would overwrite an ignored file without a word.
      writeFileSync(join(repo, '.git', 'info', 'exclude'), '\n second.txt\nsecond.txt\n');
      writeFileSync(join(repo, 'second.txt'), 'private local file');
      expect(prepareIntegration(store, second.id)).toMatchObject({ state: 'blocked', reason: expect.stringContaining('überschreiben: second.txt.') });
      expect(divergentIntegration(store, second.id)).toMatchObject({ state: 'stale', overlap: ['second.txt'] });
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

describe('a folder that stays behind', () => {
  /** Somebody tried the joined state out, which leaves files that Git ignores. */
  function tried(world: World & { second: { id: string } }) {
    const { repo, root, store, second } = world, { path, branch } = joinDivergentIntegration(store, second.id)!, elsewhere = join(root, 'elsewhere');
    writeFileSync(join(repo, '.git', 'info', 'exclude'), 'node_modules\n.env\n');
    mkdirSync(join(path, 'node_modules', 'some'), { recursive: true }); writeFileSync(join(path, 'node_modules', 'some', 'index.js'), 'x');
    mkdirSync(elsewhere); writeFileSync(join(elsewhere, 'kept.txt'), 'kept');
    symlinkSync(elsewhere, join(path, 'node_modules', 'link'), 'junction');
    writeFileSync(join(path, '.env'), 'SYNTHETIC=1');
    return { path, branch, name: path.split(/[\\/]/u).at(-1)!, elsewhere };
  }

  it('is shown after stepping back and goes with what the person saw, but never beyond a link', async () => {
    for (const files of [{}, conflict]) {
      const world = diverged(files), { repo, store, second, card, a } = world;
      try {
        const { path, branch, name, elsewhere } = tried(world);
        // Still needed for the answer.
        expect(leftIntegrations(store, second.id)).toEqual([]);
        withdrawIntegration(store, second.id); await sweepAttempts(store);
        expect(existsSync(path)).toBe(true);
        const [left] = leftIntegrations(store, second.id);
        expect(left).toMatchObject({ name, ownWork: false, files: ['.env', 'node_modules/'] });
        expect(leftIntegrationPath(store, { cardId: second.id, name })).toBe(path);
        expect(leftIntegrations(store, card('Other').id)).toEqual([]);
        // A file that came later was not part of the answer.
        writeFileSync(join(repo, '.git', 'info', 'exclude'), 'node_modules\n.env\nnotes.txt\n'); writeFileSync(join(path, 'notes.txt'), 'later');
        expect(removeLeftIntegration(store, { cardId: second.id, name, seen: left!.seen })).toBe(false);
        expect(existsSync(join(path, '.env'))).toBe(true);
        const [now] = leftIntegrations(store, second.id);
        expect(now!.files).toEqual(['.env', 'node_modules/', 'notes.txt']);
        expect(removeLeftIntegration(store, { cardId: second.id, name, seen: now!.seen })).toBe(true);
        await sweepAttempts(store);
        expect([folders(world), leftIntegrations(store, second.id), git(repo, ['branch', '--list', branch])]).toEqual([[], [], '']);
        expect(git(repo, ['worktree', 'list'])).not.toContain('integration-');
        expect(readFileSync(join(elsewhere, 'kept.txt'), 'utf8')).toBe('kept');
        expect([git(repo, ['rev-parse', 'HEAD']), git(repo, ['status', '--porcelain'])]).toEqual([a.head, '']);
        for (const wrong of ['../repo', 'integration-1-other', '']) {
          expect(removeLeftIntegration(store, { cardId: second.id, name: wrong, seen: now!.seen })).toBe(false);
          expect(() => leftIntegrationPath(store, { cardId: second.id, name: wrong })).toThrow('unavailable');
        }
      } finally { store.close(); }
    }
  }, 480_000);

  it('is shown after an adoption too, also after a restart, and its record goes with it', async () => {
    const world = diverged({ packageJson: null }), { repo, dbPath, store, second } = world;
    let open = store;
    try {
      const { path, name } = tried(world);
      prepareIntegration(store, second.id);
      attestIntegrationReview(store, { cardId: second.id, confirm: true });
      expect(approveIntegration(store, { cardId: second.id, confirm: true, withoutTest: true }).state).toBe('integrated');
      open.close(); open = new StudioStore(dbPath);
      await finishAttempts(open);
      const [left] = leftIntegrations(open, second.id);
      expect(left).toMatchObject({ name, ownWork: false, files: ['.env', 'node_modules/'] });
      expect(removeLeftIntegration(open, { cardId: second.id, name, seen: left!.seen })).toBe(true);
      await finishAttempts(open);
      expect([existsSync(path), folders(world), divergentIntegration(open, second.id)]).toEqual([false, [], null]);
      expect(readFileSync(join(repo, 'second.txt'), 'utf8')).toBe('second');
    } finally { open.close(); }
  }, 360_000);

  it('is only shown, never deleted, when somebody worked in it', () => {
    const edits: ((path: string) => void)[] = [path => writeFileSync(join(path, 'shared.txt'), 'half of a solution'), path => writeFileSync(join(path, 'idea.txt'), 'new'),
      path => { writeFileSync(join(path, 'shared.txt'), 'both'); git(path, ['add', '-A']); git(path, ['-c', 'user.name=T', '-c', 'user.email=t@example.invalid', 'commit', '-qm', 'Resolved']); },
      path => rmSync(join(path, '.git'))];
    for (const edit of edits) {
      const world = diverged(conflict), { store, second } = world;
      try {
        const { path, name } = tried(world);
        edit(path);
        withdrawIntegration(store, second.id);
        expect(leftIntegrations(store, second.id)).toEqual([{ name, files: [], ownWork: true, seen: '' }]);
        expect(removeLeftIntegration(store, { cardId: second.id, name, seen: '' })).toBe(false);
        expect(existsSync(join(path, '.env'))).toBe(true);
      } finally { store.close(); }
    }
  }, 480_000);

  it('goes by itself later when only a program kept it, and a link in its place is left alone', async () => {
    const world = diverged(conflict), { root, store, second } = world;
    try {
      const { path } = joinDivergentIntegration(store, second.id)!, note = join(path, 'note.txt');
      writeFileSync(note, 'open in an editor'); withdrawIntegration(store, second.id); rmSync(note);
      expect(leftIntegrations(store, second.id)).toEqual([]);
      await sweepAttempts(store);
      expect(folders(world)).toEqual([]);
      const other = join(root, 'other'); mkdirSync(other); writeFileSync(join(other, 'kept.txt'), 'kept');
      symlinkSync(other, path, 'junction');
      expect(leftIntegrations(store, second.id)).toEqual([]);
      expect(readFileSync(join(other, 'kept.txt'), 'utf8')).toBe('kept');
      unlinkSync(path);
    } finally { store.close(); }
  }, 240_000);
});

describe('a joined result in a project without a test', () => {
  const ready = (world: ReturnType<typeof diverged>, store = world.store) => {
    joinDivergentIntegration(store, world.second.id); prepareIntegration(store, world.second.id);
    attestIntegrationReview(store, { cardId: world.second.id, confirm: true });
    return integrationEvidence(store, world.second.id).untested;
  };

  it('goes in with the separate answer of a person, which is never kept for later', () => {
    const world = diverged({ packageJson: null }), { repo, dbPath, second, a } = world, input = { cardId: second.id, confirm: true };
    let { store } = world;
    try {
      expect(ready(world)).toEqual({ script: null, others: false });
      expect(() => approveIntegration(store, input)).toThrow('Configure and run');
      store.close(); store = new StudioStore(dbPath);
      expect(integrationEvidence(store, second.id).untested).toEqual({ script: null, others: false });
      expect(() => approveIntegration(store, input)).toThrow('Configure and run');
      expect(git(repo, ['rev-parse', 'HEAD'])).toBe(a.head);
      expect(approveIntegration(store, { ...input, withoutTest: true }).state).toBe('integrated');
      expect(['first.txt', 'second.txt'].map(file => existsSync(join(repo, file)))).toEqual([true, true]);
      expect(integrationEvidence(store, second.id)).toMatchObject({ test: null, review: expect.anything() });
    } finally { store.close(); }
  }, 240_000);

  it.each([
    ['what npm writes for a new project', JSON.stringify({ scripts: { test: 'echo "Error: no test specified" && exit 1' } }), { script: null, others: false }],
    ['other scripts', JSON.stringify({ scripts: { build: 'rojo build' } }), { script: null, others: true }],
    ['a file that npm cannot read', '{', { script: null, others: false }],
    ['a test that nobody chose yet', tested, { script: 'test', others: false }],
  ])('knows %s', (_name, packageJson, untested) => {
    const world = diverged({ packageJson }), { store, second } = world;
    try {
      expect(ready(world)).toEqual(untested);
      const approve = () => approveIntegration(store, { cardId: second.id, confirm: true, withoutTest: true });
      // An existing test is not left out, only because nobody entered it.
      if (untested.script) expect(approve).toThrow('Configure and run'); else expect(approve().state).toBe('integrated');
    } finally { store.close(); }
  }, 240_000);

  it('stays closed after a failed test, also when somebody takes the test out of the project settings', async () => {
    const world = diverged({ packageJson: JSON.stringify({ scripts: { check: 'node -e "process.exit(1)"' } }) }), { store, project, second } = world;
    const approve = () => approveIntegration(store, { cardId: second.id, confirm: true, withoutTest: true });
    try {
      expect(ready(world)).toEqual({ script: null, others: true });
      setIntegrationTestScript(store, { projectId: project.id, scriptName: 'check' });
      expect(approve).toThrow('Run the configured test');
      expect((await runIntegrationTest(store, second.id, 30_000)).state).toBe('failed');
      expect(approve).toThrow('Run the configured test');
      setIntegrationTestScript(store, { projectId: project.id, scriptName: '' });
      expect(integrationEvidence(store, second.id).untested).toEqual({ script: 'check', others: true });
      expect(approve).toThrow('Configure and run');
    } finally { store.close(); }
  }, 240_000);

  it('asks nothing for a card that goes in as it is', () => {
    const { store, card, finish } = fixture(null);
    try {
      const only = card('Only'); finish(only.id, 'only.txt', 'only');
      enqueueIntegration(store, only.id); prepareIntegration(store, only.id);
      expect(integrationEvidence(store, only.id)).toEqual({ configuredScript: null, test: null, review: null });
      attestIntegrationReview(store, { cardId: only.id, confirm: true });
      expect(approveIntegration(store, { cardId: only.id, confirm: true }).state).toBe('integrated');
    } finally { store.close(); }
  }, 240_000);
});
