import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { divergentIntegration, joinDivergentIntegration } from '../../src/main/divergent-integration';
import { ensureCardWorktree, reviewCardWorktree } from '../../src/main/git-worktree';
import { attestIntegrationReview, integrationEvidence, runIntegrationTest, setIntegrationTestScript } from '../../src/main/integration-evidence';
import { advanceAutomaticIntegrations, approveIntegration, enqueueIntegration, prepareIntegration, setIntegrationPolicy } from '../../src/main/integration-queue';
import { moveForward, NOT_TAKEN_BACK, NOT_WRITTEN } from '../../src/main/open-project-files';
import { removeFolder } from '../../src/main/remove-folder';
import { StudioStore } from '../../src/main/store';
import { openWork } from './open-work';

const worlds: { root: string; store: StudioStore }[] = [];
afterEach(() => { for (const { root, store } of worlds.splice(0)) { if (store.db.open) store.close(); removeFolder(root); } });

function git(cwd: string, ...args: string[]): string {
  const result = spawnSync('git', ['-c', 'user.name=Synthetic', '-c', 'user.email=synthetic@example.invalid', '-c', 'core.quotePath=false', ...args], { cwd, encoding: 'utf8', windowsHide: true });
  if (result.status !== 0) throw new Error(String(result.stderr || result.error));
  return result.stdout.trim();
}
type Files = Record<string, string | null>;
function write(root: string, files: Files) {
  for (const [path, text] of Object.entries(files)) {
    if (text === null) rmSync(join(root, path), { recursive: true });
    else { mkdirSync(dirname(join(root, path)), { recursive: true }); writeFileSync(join(root, path), text); }
  }
}
function commit(cwd: string, files: Files): string {
  write(cwd, files); git(cwd, 'add', '--all', '--force'); git(cwd, 'commit', '-qm', 'Synthetic change');
  return git(cwd, 'rev-parse', 'HEAD');
}
/** A project whose test only passes with the result and without anything that is not in Git. */
const base = {
  'package.json': JSON.stringify({ private: true, scripts: { verify: 'node verify.cjs' } }),
  'verify.cjs': "const { existsSync } = require('node:fs'); if (!existsSync('result.txt') || existsSync('Entwürfe')) process.exit(1);\n",
  'game.txt': 'base\n', 'mine.txt': 'base\n', '.gitignore': 'local/\n*.secret\n',
};
function world(result: Files, more: Files = {}, lineEnds = 'false') {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-open-files-')), repo = join(root, 'project');
  mkdirSync(repo); git(repo, 'init', '-q', '--initial-branch=main'); git(repo, 'config', 'core.autocrlf', lineEnds);
  const start = commit(repo, { ...base, ...more });
  const store = new StudioStore(join(root, 'studio.sqlite'));
  worlds.push({ root, store });
  const project = store.createProject({ name: 'Synthetic', path: repo });
  const card = store.createCard({ projectId: project.id, columnId: store.snapshot(project.id).columns[0]!.id, title: 'Card' });
  const { path } = ensureCardWorktree(store, card.id);
  const session = store.createSession({ cardId: card.id, agentId: store.agents()[0]!.id, worktreePath: path });
  const head = commit(path, result);
  store.finishSession(session.id, 'exited', 0);
  return { store, repo, start, head, path, projectId: project.id, cardId: card.id };
}
type World = ReturnType<typeof world>;
const prepare = ({ store, cardId }: World) => { enqueueIntegration(store, cardId); return prepareIntegration(store, cardId); };
function adopt({ store, cardId }: World) {
  attestIntegrationReview(store, { cardId, confirm: true });
  return approveIntegration(store, { cardId, confirm: true });
}

describe('open files in the project that the result does not touch', () => {
  it('invalidates both receipts after another save or stage, even with identical status letters', async () => {
    const w = world({ 'result.txt': 'new\n' }), { store, repo, cardId, projectId } = w;
    setIntegrationTestScript(store, { projectId, scriptName: 'verify' });
    write(repo, { 'mine.txt': 'first draft\n' });
    git(repo, 'add', '--', 'mine.txt');
    write(repo, { 'mine.txt': 'second draft\n' });
    const token = prepare(w).previewToken;
    expect(await runIntegrationTest(store, cardId)).toMatchObject({ state: 'passed', current: true });
    attestIntegrationReview(store, { cardId, confirm: true });
    const before = git(repo, 'status', '--porcelain');
    write(repo, { 'mine.txt': 'edited draft\n' });
    expect(git(repo, 'status', '--porcelain')).toBe(before);
    expect(() => approveIntegration(store, { cardId, confirm: true })).toThrow(/changed since preparation/);
    const again = prepareIntegration(store, cardId);
    expect(again.previewToken).not.toBe(token);
    expect(integrationEvidence(store, cardId)).toMatchObject({ review: { current: false }, test: { current: false } });
    expect(() => approveIntegration(store, { cardId, confirm: true })).toThrow(/Review/);
    attestIntegrationReview(store, { cardId, confirm: true });
    expect(() => approveIntegration(store, { cardId, confirm: true })).toThrow(/test script/);
    // The disk version stays put. Only the index changes.
    git(repo, 'update-index', '--cacheinfo', '100644,' + git(repo, 'rev-parse', w.head + ':result.txt') + ',mine.txt');
    expect(git(repo, 'status', '--porcelain')).toBe(before);
    expect(prepareIntegration(store, cardId).previewToken).not.toBe(again.previewToken);
    expect(readFileSync(join(repo, 'mine.txt'), 'utf8')).toBe('edited draft\n');
    expect(git(repo, 'rev-parse', 'HEAD')).toBe(w.start);
  }, 240_000);
  it('stay exactly as they are while the card goes into the project', async () => {
    const w = world({ 'result.txt': 'new\n', 'game.txt': 'played\n', 'verify.cjs': `${base['verify.cjs']}// checked\n` }), { store, repo, cardId, projectId } = w;
    // Git would put them away and bring them back unstaged.
    git(repo, 'config', 'merge.autoStash', 'true'); git(repo, 'config', 'branch.main.mergeOptions', '--autostash');
    const work = openWork(repo, 'mine.txt'), before = work();
    setIntegrationTestScript(store, { projectId, scriptName: 'verify' });
    expect(prepare(w)).toMatchObject({ state: 'ready', reason: null });
    // The test sees the result alone, and whoever reads it gets to know that.
    expect(await runIntegrationTest(store, cardId)).toMatchObject({ state: 'passed', current: true });
    expect(integrationEvidence(store, cardId)).toMatchObject({ openFiles: true });
    expect(work()).toEqual(before);
    expect(adopt(w)).toMatchObject({ state: 'integrated', integratedHead: w.head });
    expect([git(repo, 'rev-parse', 'HEAD'), readFileSync(join(repo, 'result.txt'), 'utf8'), readFileSync(join(repo, 'game.txt'), 'utf8')]).toEqual([w.head, 'new\n', 'played\n']);
    expect(work()).toEqual(before);
    expect(integrationEvidence(store, cardId).openFiles).toBeUndefined();
  }, 240_000);

  it('stay exactly as they are when the project went on and both states are joined first', () => {
    const w = world({ 'result.txt': 'new\n' }), { store, repo, cardId } = w;
    // The person goes on with a file that only the project changed since then.
    const target = commit(repo, { 'mine.txt': 'later\n' }), work = openWork(repo, 'mine.txt'), before = work();
    expect(prepare(w)).toMatchObject({ state: 'blocked', reason: expect.stringMatching(/^Branches sind auseinander/) });
    expect(joinDivergentIntegration(store, cardId)).toMatchObject({ state: 'ready', targetHead: target });
    expect(prepareIntegration(store, cardId)).toMatchObject({ state: 'ready', reason: null });
    attestIntegrationReview(store, { cardId, confirm: true });
    const done = approveIntegration(store, { cardId, confirm: true, withoutTest: true });
    expect(done.state).toBe('integrated');
    expect([git(repo, 'rev-parse', 'HEAD'), readFileSync(join(repo, 'result.txt'), 'utf8')]).toEqual([done.integratedHead, 'new\n']);
    expect(work()).toEqual(before);
  }, 240_000);

  it('hold up neither the automatic adoption nor its test', async () => {
    const w = world({ 'result.txt': 'new\n' }), { store, repo, cardId, projectId } = w, work = openWork(repo, 'mine.txt'), before = work();
    setIntegrationTestScript(store, { projectId, scriptName: 'verify' });
    setIntegrationPolicy(store, { projectId, mode: 'automatic', confirm: true });
    prepare(w); await runIntegrationTest(store, cardId); attestIntegrationReview(store, { cardId, confirm: true });
    expect(advanceAutomaticIntegrations(store)).toMatchObject([{ state: 'integrated', approvalMode: 'automatic' }]);
    expect(work()).toEqual(before);
  }, 240_000);
});

describe('open files in the project that the result would overwrite', () => {
  const cases: [string, { result: Files; more?: Files; open: (repo: string) => void; named: string[] }][] = [
    ['a changed file', { result: { 'game.txt': 'played\n' }, open: repo => write(repo, { 'game.txt': 'mine\n' }), named: ['game.txt'] }],
    ['a staged file', { result: { 'game.txt': 'played\n' }, open: repo => { write(repo, { 'game.txt': 'mine\n' }); git(repo, 'add', 'game.txt'); }, named: ['game.txt'] }],
    ['a deleted file', { result: { 'game.txt': 'played\n' }, open: repo => write(repo, { 'game.txt': null }), named: ['game.txt'] }],
    ['a changed file that the result deletes', { result: { 'game.txt': null }, open: repo => write(repo, { 'game.txt': 'mine\n' }), named: ['game.txt'] }],
    ['a file that Git was told to overlook', { result: { 'game.txt': 'played\n' }, open: repo => { git(repo, 'update-index', '--skip-worktree', 'game.txt'); write(repo, { 'game.txt': 'mine\n' }); }, named: ['game.txt'] }],
    ['a staged new name', { result: { 'game.txt': 'played\n' }, open: repo => git(repo, 'mv', 'game.txt', 'other.txt'), named: ['game.txt'] }],
    ['a new file', { result: { 'sounds/äö.txt': 'tone\n' }, open: repo => write(repo, { 'sounds/äö.txt': 'mine\n' }), named: ['sounds/äö.txt'] }],
    ['a new file with the same letters in another case', { result: { 'Sounds/Tone.txt': 'tone\n' }, open: repo => write(repo, { 'sounds/tone.TXT': 'mine\n' }), named: ['sounds/tone.TXT'] }],
    ['a file with letters that are put together in another way', { result: { 'T\u00f6ne.txt': 'tone\n' }, open: repo => write(repo, { 'To\u0308ne.txt': 'mine\n' }), named: ['To\u0308ne.txt'] }],
    ['a file where the result needs a folder', { result: { 'sounds/tone.txt': 'tone\n' }, open: repo => write(repo, { sounds: 'mine\n' }), named: ['sounds'] }],
    ['a folder where the result needs a file', { result: { sounds: 'tone\n' }, open: repo => write(repo, { 'Sounds/a.txt': 'mine\n', 'Sounds/b.txt': 'mine\n' }), named: ['Sounds/a.txt', 'Sounds/b.txt'] }],
    ['a project of its own where the result needs a folder', { result: { 'tools/run.txt': 'run\n' }, open: repo => { mkdirSync(join(repo, 'tools')); git(join(repo, 'tools'), 'init', '-q'); }, named: ['tools/'] }],
    ['a file that Git ignores', { result: { 'key.secret': 'result\n' }, open: repo => write(repo, { 'key.secret': 'mine\n' }), named: ['key.secret'] }],
    ['an ignored file where the result needs a folder', { result: { 'key.secret/a.txt': 'result\n' }, open: repo => write(repo, { 'key.secret': 'mine\n' }), named: ['key.secret'] }],
    ['an ignored folder where the result needs a file', { result: { local: 'result\n' }, open: repo => write(repo, { 'local/deep/a.txt': 'mine\n' }), named: ['local/'] }],
  ];
  it.each(cases)('are named and keep it out: %s', (_name, { result, more, open, named }) => {
    const w = world(result, more), { store, repo, cardId } = w;
    open(repo);
    const before = git(repo, 'status', '--porcelain', '--ignored', '--untracked-files=all'), disk = () => git(repo, 'ls-files', '--stage') + named.map(path => existsSync(join(repo, path)) && !path.endsWith('/') && readFileSync(join(repo, path), 'utf8')).join();
    const seen = disk(), blocked = prepare(w);
    expect(reviewCardWorktree(store, cardId)).toMatchObject({ overlap: named, canFastForward: false });
    expect(blocked).toMatchObject({ state: 'blocked', reason: `Das Ergebnis würde eigene Änderungen im Projektordner überschreiben: ${named.join(', ')}.` });
    expect(() => approveIntegration(store, { cardId, confirm: true })).toThrow();
    expect([git(repo, 'rev-parse', 'HEAD'), git(repo, 'status', '--porcelain', '--ignored', '--untracked-files=all'), disk()]).toEqual([w.start, before, seen]);
  }, 240_000);

  it('do not mistake something that only stands beside it', () => {
    const w = world({ 'sounds/tone.txt': 'tone\n', 'local/kept.txt': 'kept\n', folder: null, 'folder/inner.txt': 'now a folder\n' }, { folder: 'a file\n' });
    write(w.repo, { 'sound': 'mine\n', 'sounds/tone.txt.bak': 'mine\n', 'local/own.txt': 'ignored\n' });
    expect(prepare(w)).toMatchObject({ state: 'ready', reason: null });
    expect(adopt(w).state).toBe('integrated');
    expect(['sound', 'sounds/tone.txt.bak', 'local/own.txt', 'folder/inner.txt'].map(path => readFileSync(join(w.repo, path), 'utf8'))).toEqual(['mine\n', 'mine\n', 'ignored\n', 'now a folder\n']);
  }, 240_000);

  it('are named when they came after the look, and when only the joined result touches them', () => {
    const w = world({ 'result.txt': 'new\n' }), { store, repo, cardId } = w;
    expect(prepare(w).state).toBe('ready');
    attestIntegrationReview(store, { cardId, confirm: true });
    write(repo, { 'result.txt': 'mine\n' });
    expect(() => approveIntegration(store, { cardId, confirm: true })).toThrow('eigene Änderungen im Projektordner überschreiben: result.txt.');
    expect([readFileSync(join(repo, 'result.txt'), 'utf8'), git(repo, 'rev-parse', 'HEAD')]).toEqual(['mine\n', w.start]);
    // Moved out of the way, it goes on.
    renameSync(join(repo, 'result.txt'), join(repo, 'mine too.txt'));
    expect(prepareIntegration(store, cardId).state).toBe('ready');
    expect(adopt(w).state).toBe('integrated');
    expect(readFileSync(join(repo, 'mine too.txt'), 'utf8')).toBe('mine\n');
  }, 240_000);

  it('are named for a joined result too', () => {
    const w = world({ 'result.txt': 'new\n', 'old/one.txt': null, 'old/two.txt': null, 'new/one.txt': 'one\none\none\n', 'new/two.txt': 'two\ntwo\ntwo\n' }, { 'old/one.txt': 'one\none\none\n', 'old/two.txt': 'two\ntwo\ntwo\n' });
    const { store, repo, cardId } = w;
    // The card renamed the folder, so Git brings a file along that only the project had, for people who set it that way.
    git(repo, 'config', 'merge.directoryRenames', 'true');
    commit(repo, { 'old/three.txt': 'three\n' });
    prepare(w); joinDivergentIntegration(store, cardId);
    expect(prepareIntegration(store, cardId)).toMatchObject({ state: 'ready', reason: null });
    write(repo, { 'new/three.txt': 'mine\n' });
    expect(reviewCardWorktree(store, cardId)!.overlap).toEqual([]);
    expect(prepareIntegration(store, cardId)).toMatchObject({ state: 'blocked', reason: expect.stringContaining('überschreiben: new/three.txt.') });
    expect(divergentIntegration(store, cardId)).toMatchObject({ state: 'stale', overlap: ['new/three.txt'] });
  }, 240_000);

  it('wait for a conflict that somebody left open', () => {
    const w = world({ 'result.txt': 'new\n' }), { repo } = w;
    write(repo, { 'mine.txt': 'stashed\n' }); git(repo, 'stash', '-q');
    const target = commit(repo, { 'mine.txt': 'later\n' });
    expect(() => git(repo, 'stash', 'pop', '-q')).toThrow();
    expect(prepare(w)).toMatchObject({ state: 'blocked', reason: expect.stringContaining('Im Ziel-Checkout läuft bereits ein Git-Vorgang.') });
    expect(git(repo, 'rev-parse', 'HEAD')).toBe(target);
  }, 240_000);
});

describe('a step that Git cannot finish', () => {
  it('does not undo a later staged edit or write through an outdated branch', () => {
    const { repo, start, head } = world({ 'game.txt': 'played\n' });
    expect(() => moveForward(repo, start, head, () => {
      write(repo, { 'game.txt': 'my staged draft\n' }); git(repo, 'add', 'game.txt');
      write(repo, { 'game.txt': 'played\n' });
      throw new Error('editor interrupted Git');
    })).toThrow(/game\.txt/);
    expect(git(repo, 'show', ':game.txt')).toBe('my staged draft');
    expect(readFileSync(join(repo, 'game.txt'), 'utf8')).toBe('played\n');
    const moved = commit(repo, { 'game.txt': 'base\n', 'newer.txt': 'my own change\n' });
    const merge = vi.fn();
    expect(() => moveForward(repo, start, head, merge)).toThrow(/Vorschau/);
    expect(merge).not.toHaveBeenCalled();
    expect(git(repo, 'rev-parse', 'HEAD')).toBe(moved);
  }, 240_000);
  const start = { 'folder/one.txt': 'one\n', 'folder/two.txt': 'two\n', place: 'a file\n' };
  const result = { 'game.txt': 'played\n', 'folder/one.txt': null, 'folder/two.txt': null, folder: null, 'fresh/deep/new.txt': 'new\n', place: null, 'place/inner.txt': 'inner\n', 'result.txt': 'new\n', 'zz.tool': 'tool\n' };
  const paths = ['game.txt', 'folder/one.txt', 'folder/two.txt', 'place', 'fresh', 'result.txt', 'zz.tool'];
  const disk = (repo: string) => paths.map(path => existsSync(join(repo, path)) && (path === 'fresh' || readFileSync(join(repo, path), 'utf8')));

  it('leaves the project and every open file as they were, and works once nothing holds it up', () => {
    const w = world(result, { ...start, '.gitattributes': '*.tool filter=synthetic\n' }), { repo, store, cardId } = w;
    const work = openWork(repo, 'mine.txt'), before = [work(), disk(repo)];
    expect(prepare(w).state).toBe('ready');
    // The last file is one that Git cannot write. Everything before it is on the disk by then.
    for (const [key, value] of [['clean', 'cat'], ['smudge', 'exit 1'], ['required', 'true']]) git(repo, 'config', `filter.synthetic.${key}`, value!);
    expect(() => adopt(w)).toThrow(NOT_WRITTEN);
    expect(git(repo, 'rev-parse', 'HEAD')).toBe(w.start);
    expect([work(), disk(repo)]).toEqual(before);

    git(repo, 'config', 'filter.synthetic.smudge', 'cat');
    expect(prepareIntegration(store, cardId)).toMatchObject({ state: 'ready', reason: null });
    expect(adopt(w).state).toBe('integrated');
    expect(readFileSync(join(repo, 'place/inner.txt'), 'utf8')).toBe('inner\n');
    expect(work()).toEqual(before[0]);
  }, 240_000);

  it('takes back only what is exactly as Git would leave it', () => {
    const { repo, start: from, head } = world(result, start), work = openWork(repo, 'mine.txt'), before = work();
    expect(() => moveForward(repo, from, head, () => {
      write(repo, { 'folder/one.txt': null, 'game.txt': 'played\n', 'fresh/deep/new.txt': 'new\n', 'result.txt': 'saved by an editor just now\n' });
      write(repo, { 'fresh/own.txt': 'mine\n' });
      throw new Error('synthetic stop');
    })).toThrow('Übernommen wurde nichts, aber diese Dateien im Projektordner sind jetzt anders als vorher: result.txt.');
    expect(disk(repo)).toEqual(['base\n', 'one\n', 'two\n', 'a file\n', true, 'saved by an editor just now\n', false]);
    expect([existsSync(join(repo, 'fresh/deep')), readFileSync(join(repo, 'fresh/own.txt'), 'utf8')]).toEqual([false, 'mine\n']);
    write(repo, { 'fresh/own.txt': null, 'result.txt': null });
    expect(work()).toEqual(before);
  }, 240_000);

  it('names a step that takes something out as what it is', () => {
    const { repo, start: from, head } = world(result, start), stop = (files: Record<string, string>) => () => { write(repo, files); throw new Error('synthetic stop'); };
    expect(() => moveForward(repo, from, head, stop({}), 'back')).toThrow(NOT_TAKEN_BACK);
    expect(() => moveForward(repo, from, head, stop({ 'result.txt': 'saved by an editor just now\n' }), 'back'))
      .toThrow('Zurückgenommen wurde nichts, aber diese Dateien im Projektordner sind jetzt anders als vorher: result.txt.');
  }, 240_000);

  it('leaves nothing marked as changed where Git turns line ends around, as Git for Windows does', () => {
    const w = world({ 'game.txt': 'played\n', 'mine.txt': null, 'zz.tool': 'tool\n' }, { '.gitattributes': '*.tool filter=synthetic\n' }, 'true'), { repo, store, cardId } = w;
    expect(prepare(w).state).toBe('ready');
    for (const [key, value] of [['clean', 'cat'], ['smudge', 'exit 1'], ['required', 'true']]) git(repo, 'config', `filter.synthetic.${key}`, value!);
    // The files were saved with plain line ends. Git writes them back with its own.
    expect(() => adopt(w)).toThrow(NOT_WRITTEN);
    expect([git(repo, 'rev-parse', 'HEAD'), git(repo, 'status', '--porcelain')]).toEqual([w.start, '']);
    git(repo, 'config', 'filter.synthetic.smudge', 'cat');
    expect(prepareIntegration(store, cardId)).toMatchObject({ state: 'ready', reason: null });
    expect(adopt(w).state).toBe('integrated');
  }, 240_000);

  it('touches nothing when something is in the way at the last moment, or when Git moved the branch after all', () => {
    const { repo, start: from, head } = world(result, start), merge = vi.fn();
    write(repo, { 'result.txt': 'mine\n' });
    expect(() => moveForward(repo, from, head, merge)).toThrow('überschreiben: result.txt.');
    expect(merge).not.toHaveBeenCalled();
    write(repo, { 'result.txt': null });
    expect(() => moveForward(repo, from, head, args => { git(repo, ...args); throw new Error('no answer'); })).toThrow('no answer');
    expect([git(repo, 'rev-parse', 'HEAD'), git(repo, 'status', '--porcelain')]).toEqual([head, '']);
  }, 240_000);
});
