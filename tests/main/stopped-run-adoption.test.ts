import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { saveCardWork } from '../../src/main/card-work-commit';
import { cardWorkspaceView } from '../../src/main/card-workspace-view';
import { previewCardDiff } from '../../src/main/diff-review';
import { joinDivergentIntegration } from '../../src/main/divergent-integration';
import { ensureCardWorktree } from '../../src/main/git-worktree';
import { attestIntegrationReview, integrationEvidence, runIntegrationTest, setIntegrationTestScript } from '../../src/main/integration-evidence';
import { advanceAutomaticIntegrations, approveIntegration, enqueueIntegration, integrationQueue, prepareIntegration, setIntegrationPolicy } from '../../src/main/integration-queue';
import { removeFolder } from '../../src/main/remove-folder';
import { StudioStore } from '../../src/main/store';

const LOOK = 'The latest run of this card was stopped or worked elsewhere.';

describe('what a run left that did not come to its end', () => {
  let root: string, repo: string, store: StudioStore, projectId: string, cardId: string;
  const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', ...args],
    { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true }).trim();
  const commit = (cwd: string, name: string, text: string) => { writeFileSync(join(cwd, name), text); git(cwd, 'add', '--', name); git(cwd, 'commit', '-qm', 'Synthetic change'); return git(cwd, 'rev-parse', 'HEAD'); };
  const newCard = (title: string) => store.createCard({ projectId, columnId: store.snapshot(projectId).columns[0]!.id, title }).id;
  /** One run of a simulated agent in the folder of the card. */
  const run = (card: string, state: 'exited' | 'failed' | 'stopped', work: (path: string) => void = () => undefined, inProject = false) => {
    const { path } = ensureCardWorktree(store, card);
    const session = store.createSession({ cardId: card, agentId: store.agents()[0]!.id, worktreePath: inProject ? null : path });
    work(path);
    store.finishSession(session.id, state, state === 'stopped' ? null : state === 'exited' ? 0 : 1);
    return path;
  };
  const finish = (card: string, name: string, text = name) => run(card, 'exited', path => { commit(path, name, text); });
  const ready = (card = cardId) => {
    enqueueIntegration(store, card);
    const { state } = prepareIntegration(store, card);
    if (state === 'ready') attestIntegrationReview(store, { cardId: card, confirm: true });
    return state;
  };
  const head = () => git(repo, 'rev-parse', 'HEAD');

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'branchloom-stopped-run-'));
    repo = join(root, 'repo');
    mkdirSync(repo); mkdirSync(join(root, 'data'));
    git(repo, 'init', '-q', '-b', 'main');
    commit(repo, 'package.json', JSON.stringify({ name: 'synthetic', version: '1.0.0', scripts: { verify: 'node -e "process.exit(0)"' } }));
    store = new StudioStore(join(root, 'data', 'studio.sqlite'));
    projectId = store.createProject({ name: 'Synthetic', path: repo }).id;
    cardId = newCard('Shop page');
  });
  afterEach(() => { if (store.db.open) store.close(); removeFolder(root); });

  it('goes into the project once a person says so, also after a restart', () => {
    const before = head();
    finish(cardId, 'page.txt'); run(cardId, 'stopped');
    expect(ready()).toBe('ready');
    store.close(); store = new StudioStore(join(root, 'data', 'studio.sqlite'));
    expect(integrationEvidence(store, cardId).lastRun).toBe('stopped');
    // The usual confirmation says nothing about the stopped run.
    expect(() => approveIntegration(store, { cardId, confirm: true })).toThrow(LOOK);
    expect([head(), integrationQueue(store, projectId)[0]!.state]).toEqual([before, 'ready']);
    expect(approveIntegration(store, { cardId, confirm: true, lastRun: 'stopped' }).state).toBe('integrated');
    expect(git(repo, 'show', 'HEAD:page.txt')).toBe('page.txt');
  });

  it.each([['nothing', false], ['half a change', true]])('goes in when the second run in the folder of the card was stopped and left %s', (_, touched) => {
    // An agent that may not commit leaves its finished work open. Both runs work in the same folder.
    const path = run(cardId, 'exited', folder => writeFileSync(join(folder, 'page.txt'), 'the page\n'));
    run(cardId, 'stopped', folder => { if (touched) writeFileSync(join(folder, 'more.txt'), 'half\n'); });
    expect(store.db.prepare('SELECT state, worktree_path AS path FROM sessions WHERE card_id = ? ORDER BY rowid').all(cardId))
      .toEqual([{ state: 'exited', path }, { state: 'stopped', path }]);
    const seen = previewCardDiff(store, cardId)!;
    expect(seen.files.map(file => file.path).sort()).toEqual(touched ? ['more.txt', 'page.txt'] : ['page.txt']);
    expect(() => saveCardWork(store, { cardId })).toThrow('must finish successfully');
    expect(saveCardWork(store, { cardId, fingerprint: seen.fingerprint })).toMatchObject({ saved: true, same: true });
    expect(ready()).toBe('ready');
    expect(integrationEvidence(store, cardId).lastRun).toBe('stopped');
    expect(() => approveIntegration(store, { cardId, confirm: true })).toThrow(LOOK);
    expect(approveIntegration(store, { cardId, confirm: true, lastRun: 'stopped' }).state).toBe('integrated');
    expect(git(repo, 'show', 'HEAD:page.txt')).toBe('the page');
  });

  it('asks again when the run was started and stopped only after the look', () => {
    finish(cardId, 'page.txt');
    expect(ready()).toBe('ready');
    expect(integrationEvidence(store, cardId)).not.toHaveProperty('lastRun');
    run(cardId, 'stopped');
    expect(integrationEvidence(store, cardId).lastRun).toBe('stopped');
    expect(() => approveIntegration(store, { cardId, confirm: true })).toThrow(LOOK);
    // A run that comes to its end answers the question.
    run(cardId, 'exited');
    expect(integrationEvidence(store, cardId)).not.toHaveProperty('lastRun');
    expect(approveIntegration(store, { cardId, confirm: true }).state).toBe('integrated');
  });

  it('never goes in by itself, not even with a passed test and a review', async () => {
    const before = head();
    finish(cardId, 'page.txt'); run(cardId, 'stopped');
    expect(ready()).toBe('ready');
    setIntegrationTestScript(store, { projectId, scriptName: 'verify' });
    setIntegrationPolicy(store, { projectId, mode: 'automatic', confirm: true });
    expect(await runIntegrationTest(store, cardId)).toMatchObject({ state: 'passed', current: true });
    expect(advanceAutomaticIntegrations(store)).toEqual([]);
    expect(integrationQueue(store, projectId)[0]).toMatchObject({ state: 'ready', reason: expect.stringContaining(LOOK) });
    expect(head()).toBe(before);
    expect(approveIntegration(store, { cardId, confirm: true, lastRun: 'stopped' }).state).toBe('integrated');
  });

  it('is saved only for somebody who looked at it', () => {
    const path = run(cardId, 'stopped', folder => writeFileSync(join(folder, 'page.txt'), 'half a page\n'));
    const before = git(path, 'rev-parse', 'HEAD');
    expect(() => saveCardWork(store, { cardId })).toThrow('must finish successfully');
    expect(git(path, 'rev-parse', 'HEAD')).toBe(before);
    expect(saveCardWork(store, { cardId, fingerprint: previewCardDiff(store, cardId)!.fingerprint })).toMatchObject({ saved: true, same: true });
    expect(ready()).toBe('ready');
    expect(approveIntegration(store, { cardId, confirm: true, lastRun: 'stopped' }).state).toBe('integrated');
    expect(git(repo, 'show', 'HEAD:page.txt')).toBe('half a page');
  });

  it('is joined with a project that went on, and needs both answers when nobody can test it', () => {
    const other = newCard('Menu');
    finish(cardId, 'page.txt'); finish(other, 'menu.txt'); run(cardId, 'stopped');
    ready(other); approveIntegration(store, { cardId: other, confirm: true });
    expect(ready()).toBe('blocked');
    expect(joinDivergentIntegration(store, cardId).state).toBe('ready');
    expect(prepareIntegration(store, cardId).state).toBe('ready');
    attestIntegrationReview(store, { cardId, confirm: true });
    expect(integrationEvidence(store, cardId)).toMatchObject({ lastRun: 'stopped', untested: { script: null } });
    expect(() => approveIntegration(store, { cardId, confirm: true, withoutTest: true })).toThrow(LOOK);
    expect(() => approveIntegration(store, { cardId, confirm: true, lastRun: 'stopped' })).toThrow('integration test');
    expect(approveIntegration(store, { cardId, confirm: true, withoutTest: true, lastRun: 'stopped' }).state).toBe('integrated');
    expect([git(repo, 'show', 'HEAD:page.txt'), git(repo, 'show', 'HEAD:menu.txt')]).toEqual(['page.txt', 'menu.txt']);
  });

  it('is not lost when a further run worked in the project folder', () => {
    finish(cardId, 'page.txt');
    expect(cardWorkspaceView(store, cardId)).toMatchObject({ own: true, standardOwn: true, ranBefore: true });
    run(cardId, 'stopped', undefined, true);
    // The next one goes on where the work is.
    expect(cardWorkspaceView(store, cardId)).toMatchObject({ own: true, standardOwn: true, ranBefore: false });
    expect(ready()).toBe('ready');
    expect(integrationEvidence(store, cardId).lastRun).toBe('elsewhere');
    // What somebody said to another doubt does not count for this one.
    for (const answer of [{}, { lastRun: 'stopped' as const }]) expect(() => approveIntegration(store, { cardId, confirm: true, ...answer })).toThrow(LOOK);
    expect(approveIntegration(store, { cardId, confirm: true, lastRun: 'elsewhere' }).state).toBe('integrated');
    // What is in the project already keeps no run in the old folder.
    expect(cardWorkspaceView(store, cardId).own).toBe(false);
  });

  it('waits for an agent that works in the project folder', () => {
    finish(cardId, 'page.txt');
    store.createSession({ cardId, agentId: store.agents()[0]!.id, worktreePath: null });
    expect(() => enqueueIntegration(store, cardId)).toThrow('must finish successfully');
  });

  it('stays out as long as the last run failed', () => {
    finish(cardId, 'page.txt');
    expect(ready()).toBe('ready');
    run(cardId, 'failed');
    expect(() => approveIntegration(store, { cardId, confirm: true, lastRun: 'stopped' })).toThrow('Prepare again');
    expect(prepareIntegration(store, cardId)).toMatchObject({ state: 'blocked', reason: 'The latest card run is no longer a successful worktree run.' });
    const next = newCard('Menu');
    finish(next, 'menu.txt'); run(next, 'failed');
    expect(() => enqueueIntegration(store, next)).toThrow('must finish successfully');
  });
});
