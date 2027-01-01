import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { previewCardDiff } from '../../src/main/diff-review';
import { divergentIntegration, divergentIntegrationDiff, finishAttempts, joinDivergentIntegration } from '../../src/main/divergent-integration';
import { ensureCardWorktree, reviewCardWorktree } from '../../src/main/git-worktree';
import { attestIntegrationReview, integrationEvidence } from '../../src/main/integration-evidence';
import { approveIntegration, enqueueIntegration, integrationQueue, prepareIntegration } from '../../src/main/integration-queue';
import { openFiles, overlap, changesBetween } from '../../src/main/open-project-files';
import { removeFolder } from '../../src/main/remove-folder';
import { StudioStore } from '../../src/main/store';
import { lookAtTakeBack, takeBack } from '../../src/main/take-back';
import { untestedResult } from '../../src/main/untested-result';

/** What Git was asked. Every question starts a program and holds up the app for a moment, on Windows for much longer than here. */
const calls = vi.hoisted(() => ({ asked: [] as string[], before: undefined as ((args: readonly string[]) => void | 'timeout') | undefined }));
vi.mock('node:child_process', async original => {
  const real = await original<typeof import('node:child_process')>();
  return { ...real, spawnSync: (command: string, args: string[], options: object) => {
    if (command === 'git') {
      if (calls.before?.(args) === 'timeout') return {
        status: null, stdout: '', stderr: '', error: Object.assign(new Error('Git took too long'), { code: 'ETIMEDOUT' }),
      };
      calls.asked.push(args.join(' '));
    }
    return real.spawnSync(command, args, options);
  } };
});
function asked(work: () => unknown): number { calls.asked.length = 0; work(); return calls.asked.length; }

const open: Array<{ root: string; store: StudioStore }> = [];
afterEach(() => { vi.unstubAllEnvs(); calls.before = undefined; for (const { root, store } of open.splice(0)) { store.close(); removeFolder(root); } });

function git(cwd: string, ...args: string[]) {
  const result = spawnSync('git', args, { cwd, encoding: 'utf8', windowsHide: true });
  if (result.status !== 0) throw new Error(String(result.stderr));
  return result.stdout.trim();
}
function commit(cwd: string, files: Record<string, string>) {
  for (const [path, text] of Object.entries(files)) { mkdirSync(join(cwd, path, '..'), { recursive: true }); writeFileSync(join(cwd, path), text); }
  git(cwd, 'add', '-A'); git(cwd, '-c', 'user.name=Synthetic', '-c', 'user.email=synthetic@example.invalid', 'commit', '-qm', 'work');
  return git(cwd, 'rev-parse', 'HEAD');
}
/** A project without a test and cards whose agents all began on the same state. */
function project(...cards: Array<Record<string, string>>) {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-git-questions-')), repo = join(root, 'repo');
  mkdirSync(repo); mkdirSync(join(root, 'data'));
  const store = new StudioStore(join(root, 'data', 'studio.sqlite'));
  open.push({ root, store });
  git(repo, 'init', '-q', '--initial-branch=main'); git(repo, 'config', 'core.autocrlf', 'false');
  commit(repo, { 'shared.txt': 'base\n', 'other.txt': 'base\n' });
  const { id: projectId } = store.createProject({ name: 'Synthetic', path: repo }), columnId = store.snapshot(projectId).columns[0]!.id;
  const made = cards.map((files, index) => {
    const { id } = store.createCard({ projectId, columnId, title: `Card ${index}` }), { path } = ensureCardWorktree(store, id);
    const session = store.createSession({ cardId: id, agentId: store.agents()[0]!.id, worktreePath: path }), head = commit(path, files);
    store.finishSession(session.id, 'exited', 0);
    return { id, path, head };
  });
  const text = (path: string) => readFileSync(join(repo, path), 'utf8'), head = () => git(repo, 'rev-parse', 'HEAD');
  const state = (cardId: string) => integrationQueue(store, projectId).find(item => item.cardId === cardId)?.state;
  /** Everything up to the last click of a person. */
  const ready = (cardId: string) => {
    enqueueIntegration(store, cardId);
    if (prepareIntegration(store, cardId).state !== 'ready') { joinDivergentIntegration(store, cardId); expect(prepareIntegration(store, cardId)).toMatchObject({ state: 'ready', reason: null }); }
    attestIntegrationReview(store, { cardId, confirm: true });
  };
  const approve = (cardId: string) => approveIntegration(store, { cardId, confirm: true, withoutTest: true });
  return { root, repo, store, projectId, cards: made, text, head, state, ready, approve };
}

it('asks Git once for what it says about commits while a card goes into the project', async () => {
  const { store, cards: [one, two], approve, text } = project({ 'one.txt': 'one\n', 'shared.txt': 'one\n' }, { 'two.txt': 'two\n', 'other.txt': 'two\n' });
  const step = (cardId: string) => ({
    look: asked(() => reviewCardWorktree(store, cardId)), files: asked(() => previewCardDiff(store, cardId)), again: asked(() => reviewCardWorktree(store, cardId)),
    enqueue: asked(() => enqueueIntegration(store, cardId)), prepare: asked(() => prepareIntegration(store, cardId)),
  });
  const last = (cardId: string) => ({ evidence: asked(() => integrationEvidence(store, cardId)), attest: asked(() => attestIntegrationReview(store, { cardId, confirm: true })),
    approve: asked(() => approve(cardId)) });
  const most = (counts: Record<string, number>, limits: Record<string, number>) =>
    expect(Object.entries(counts).filter(([name, count]) => count > limits[name]!), JSON.stringify(counts)).toEqual([]);
  // It used to be 17, 22, 17, 18, 18, 2, 20 and 75 times. On Windows each of them takes about 50 ms.
  most({ ...step(one!.id), ...last(one!.id) }, { look: 8, files: 10, again: 5, enqueue: 5, prepare: 5, evidence: 2, attest: 7, approve: 16 });
  expect(text('one.txt')).toBe('one\n');
  // The project went on in the meantime, so both states are joined in a folder of their own. It used to be 67, 50, 35, 52 and 140 times.
  most(step(two!.id), { look: 8, files: 10, again: 5, enqueue: 5, prepare: 5 });
  most({ join: asked(() => joinDivergentIntegration(store, two!.id)), prepare: asked(() => prepareIntegration(store, two!.id)), diff: asked(() => divergentIntegrationDiff(store, two!.id)), ...last(two!.id) },
    { join: 32, prepare: 8, diff: 10, evidence: 2, attest: 10, approve: 22 });
  expect(text('one.txt') + text('two.txt')).toBe('one\ntwo\n');
  calls.asked.length = 0; await finishAttempts(store);
  expect(calls.asked.length).toBeLessThanOrEqual(8);
});

it.each(['check', 'commit', 'identity'])('keeps a staged merge for explicit retry when Git times out during %s', part => {
  const { root, repo, store, cards: [one, two], ready, approve, head } = project({ 'one.txt': 'one\n' }, { 'two.txt': 'two  \n' });
  ready(one!.id); approve(one!.id);
  const target = head();
  enqueueIntegration(store, two!.id);
  expect(prepareIntegration(store, two!.id).state).toBe('blocked');
  // Force the normal missing-identity path, regardless of the developer's global settings.
  vi.stubEnv('GIT_CONFIG_GLOBAL', join(root, 'absent'));
  git(repo, 'config', 'user.useConfigOnly', 'true');
  let commits = 0, timedOut = false;
  calls.before = args => {
    const saving = args.includes('commit') && args.includes('Merge card changes');
    if (saving) commits++;
    if (!timedOut && (part === 'check' ? args.includes('--check') && args.includes('--cached')
      : part === 'commit' ? saving : args.includes('GIT_AUTHOR_IDENT'))) {
      timedOut = true;
      return 'timeout';
    }
  };
  expect(() => joinDivergentIntegration(store, two!.id)).toThrow('Git hat zu lange gebraucht');
  expect(timedOut).toBe(true);
  expect(commits).toBe(part === 'check' ? 0 : 1);
  calls.before = undefined;
  const waiting = divergentIntegration(store, two!.id)!;
  expect(waiting.state).toBe('merging');
  expect(git(waiting.path, 'rev-parse', 'HEAD')).toBe(target);
  expect(git(waiting.path, 'diff', '--cached', '--name-only')).toBe('two.txt');
  const joined = joinDivergentIntegration(store, two!.id)!;
  expect(joined.state).toBe('ready');
  expect(readFileSync(join(joined.path, 'two.txt'), 'utf8')).toBe('two  \n');
  expect(head()).toBe(target);
  expect(existsSync(join(repo, 'two.txt'))).toBe(false);
});

it.each(['one card', 'two joined states'])('sees what happens until right before the branch moves, with %s', kind => {
  const { store, repo, root, cards, ready, approve, head, state, text } = project({ 'one.txt': 'one\n' }, { 'two.txt': 'two\n', 'shared.txt': 'two\n' });
  const card = cards[1]!;
  if (kind !== 'one card') { ready(cards[0]!.id); approve(cards[0]!.id); }
  const start = head();
  /** Every check has passed and the place in the project is reserved. What comes now is the last look before Git writes. */
  const meanwhile = (happens: () => void) => {
    ready(card.id);
    calls.before = () => {
      if (store.db.prepare("SELECT 1 FROM integration_items WHERE card_id = ? AND state = 'integrating'").get(card.id)) { calls.before = undefined; happens(); }
    };
    let answer = 'adopted';
    try { approve(card.id); } catch (error) { answer = (error as Error).message; }
    expect(calls.before).toBeUndefined();
    expect(state(card.id)).not.toBe('integrated');
    store.db.prepare('DELETE FROM integration_items WHERE card_id = ?').run(card.id);
    if (kind !== 'one card') { git(repo, 'worktree', 'prune'); for (const line of git(repo, 'worktree', 'list', '--porcelain').split('\n')) if (line.includes('integration-') && line.startsWith('worktree ')) git(repo, 'worktree', 'remove', '--force', line.slice(9)); }
    return answer;
  };
  expect(meanwhile(() => { git(repo, 'checkout', '-q', '-b', 'other'); })).not.toBe('adopted');
  expect(git(repo, 'rev-parse', 'main', 'other')).toBe(`${start}\n${start}`);
  git(repo, 'checkout', '-q', 'main');
  expect(meanwhile(() => { git(repo, 'checkout', '-q', '--detach'); })).not.toBe('adopted');
  expect(head()).toBe(start);
  git(repo, 'checkout', '-q', 'main');
  expect(meanwhile(() => { writeFileSync(join(repo, 'two.txt'), 'open work\n'); })).not.toBe('adopted');
  expect(text('two.txt')).toBe('open work\n'); expect(head()).toBe(start);
  git(repo, 'clean', '-fdq');
  expect(meanwhile(() => { writeFileSync(join(repo, 'shared.txt'), 'open work\n'); })).not.toBe('adopted');
  expect(text('shared.txt')).toBe('open work\n'); expect(head()).toBe(start);
  // Git was told to overlook this file, so its status says nothing about it.
  git(repo, 'checkout', '-q', '--', 'shared.txt');
  expect(meanwhile(() => { git(repo, 'update-index', '--assume-unchanged', 'shared.txt'); writeFileSync(join(repo, 'shared.txt'), 'hidden work\n'); })).not.toBe('adopted');
  expect(text('shared.txt')).toBe('hidden work\n'); expect(head()).toBe(start);
  git(repo, 'update-index', '--no-assume-unchanged', 'shared.txt'); git(repo, 'checkout', '-q', '--', 'shared.txt');
  expect(meanwhile(() => { writeFileSync(join(repo, '.git', 'MERGE_HEAD'), `${start}\n`); })).not.toBe('adopted');
  git(repo, 'merge', '--quit');
  expect(meanwhile(() => { writeFileSync(join(card.path, 'late.txt'), 'late\n'); })).not.toBe('adopted');
  git(card.path, 'clean', '-fdq');
  let mine = '';
  expect(meanwhile(() => { mine = commit(repo, { 'mine.txt': 'mine\n' }); })).not.toBe('adopted');
  expect(head()).toBe(mine); expect(existsSync(join(repo, 'two.txt'))).toBe(false); expect(existsSync(root)).toBe(true);
});

it.each(['on its own', 'packed with the other names'])('keeps nothing where the history of a commit can still change, noted %s', noted => {
  const { store, repo, cards: [card] } = project({ 'one.txt': 'one\n' });
  expect(reviewCardWorktree(store, card!.id)).toMatchObject({ ahead: 1, behind: 0 });
  const [base, tree] = git(repo, 'rev-parse', 'HEAD', 'HEAD^{tree}').split('\n') as [string, string];
  const other = git(repo, '-c', 'user.name=Synthetic', '-c', 'user.email=synthetic@example.invalid', 'commit-tree', tree, '-m', 'other start');
  // From now on Git takes another commit for the one that the card brought.
  git(repo, 'replace', card!.head, other);
  if (noted !== 'on its own') { git(repo, 'pack-refs', '--all'); removeFolder(join(repo, '.git', 'refs', 'replace')); }
  expect(reviewCardWorktree(store, card!.id)).toMatchObject({ behind: 1, canFastForward: false });
  git(repo, 'replace', '-d', card!.head);
  expect(reviewCardWorktree(store, card!.id)).toMatchObject({ ahead: 1, behind: 0, targetHead: base, canFastForward: true });
});

it('does not trust a replacement that still looks like a fast forward', () => {
  const { store, repo, cards: [card] } = project({ 'one.txt': 'one\n' });
  const tree = git(repo, 'rev-parse', card!.head + '^{tree}');
  const replacement = git(repo, '-c', 'user.name=Synthetic', '-c', 'user.email=synthetic@example.invalid',
    'commit-tree', tree, '-p', 'HEAD', '-m', 'a substitute with the same parent');
  git(repo, 'replace', card!.head, replacement);
  expect(reviewCardWorktree(store, card!.id)).toMatchObject({ ahead: 1, behind: 0, canFastForward: false,
    blockers: expect.arrayContaining([expect.stringContaining('Ersatzobjekte')]) });
});

it('looks at files that Git was told to overlook anew with every look', () => {
  const { repo } = project(), from = git(repo, 'rev-parse', 'HEAD'), to = commit(repo, { 'shared.txt': 'new\n' });
  git(repo, 'reset', '-q', '--hard', from);
  const look = () => overlap(repo, openFiles(repo), changesBetween(repo, from, to));
  expect(look()).toEqual([]);
  git(repo, 'update-index', '--assume-unchanged', 'shared.txt'); writeFileSync(join(repo, 'shared.txt'), 'mine\n');
  expect(look()).toEqual(['shared.txt']);
});

it('does not take a commit that Git cannot read for a project without a test', () => {
  const { store, projectId, repo, head } = project(), result = (sourceHead: string) => untestedResult(store, { itemId: 0, projectId, path: repo, sourceHead, targetHead: head(), member: true });
  expect(result(head())).toEqual({ script: null, others: false });
  expect(result(commit(repo, { 'package.json': '{ "scripts": { "test": "node check.cjs" } }' }))).toEqual({ script: 'test', others: false });
  expect(() => result('1'.repeat(40))).toThrow('Git target could not be verified.');
});

it('is not confused by a tag with the name of the branch', () => {
  const { store, projectId, repo, cards: [one, two], ready, approve, text } = project({ 'one.txt': 'one\n' }, { 'two.txt': 'two\n' });
  git(repo, 'tag', 'main');
  ready(one!.id); expect(approve(one!.id)).toMatchObject({ state: 'integrated', targetBranch: 'main' });
  ready(two!.id); expect(approve(two!.id).state).toBe('integrated');
  expect(divergentIntegration(store, two!.id)?.state).toBe('integrated');
  expect(text('one.txt') + text('two.txt')).toBe('one\ntwo\n');
  const look = lookAtTakeBack(store, { projectId, cardId: two!.id })!;
  expect(look.stop ?? null).toBeNull();
  takeBack(store, { projectId, cardId: two!.id, token: look.token, confirm: true, untested: true } as never);
  expect(existsSync(join(repo, 'two.txt'))).toBe(false);
});
