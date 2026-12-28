import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TestApproval } from '../../src/shared/card-test';
import { CardTests, latestTest, testApproval } from '../../src/main/card-tests';
import { deviceRunCount, heldReviews, setDeviceRunLimit } from '../../src/main/device-runs';
import { finishedWork } from '../../src/main/finished-work';
import { setIntegrationTestScript } from '../../src/main/integration-evidence';
import { commit, finishedCard, git, lines, put } from './finished-card';

type Result = { exitCode: number | null; output: string; timedOut: boolean };
let card: ReturnType<typeof finishedCard>;
let runs: { folder: string; script: string; signal: AbortSignal; end: (result?: Partial<Result>) => void }[];
let tests: CardTests;
let free: string[];
const build = () => new CardTests(card.store, { every: 5, onFree: projectId => free.push(projectId),
  run: (folder, script, _time, signal) => new Promise(resolve => {
    const end = (result: Partial<Result> = {}) => resolve({ exitCode: 0, output: 'ok', timedOut: false, ...result });
    runs.push({ folder, script, signal: signal!, end });
    signal!.addEventListener('abort', () => end({ exitCode: null }), { once: true });
  }) });
const scripts = (change: Record<string, string>) => JSON.stringify({ name: 'shop', scripts: change });
const approval = (chosen: string | null = null): TestApproval => testApproval(card.store, card.projectId, chosen);
const fingerprint = () => approval().command!.fingerprint;
const start = (change: Partial<Parameters<CardTests['start']>[0]> = {}) => tests.start({ projectId: card.projectId, cardId: card.cardId, fingerprint: fingerprint(), ...change });
const latest = async () => {
  const work = await finishedWork(card.store, card.cardId);
  return latestTest(card.store.db, card.cardId, 'missing' in work ? null : work.fingerprint);
};
const begun = () => vi.waitFor(() => expect(runs).toHaveLength(1));
const over = () => vi.waitFor(() => expect(heldReviews(card.store.db)).toEqual([]));
const code = (cwd: string) => put(cwd, 'src/price.ts', lines(5, 'new'));

beforeEach(() => {
  card = finishedCard(); runs = []; free = []; tests = build();
  put(card.repo, 'package.json', scripts({ test: 'node check.js', pretest: 'node prepare.js', lint: 'node lint.js' })); commit(card.repo, 'package');
  setIntegrationTestScript(card.store, { projectId: card.projectId, scriptName: 'test' });
});
afterEach(() => { tests.dispose(); card.remove(); });

describe('the approval of the test command', () => {
  it('covers exactly the command with everything npm runs around it', () => {
    expect(approval()).toEqual({ state: 'off', script: 'test', command: { name: 'test', steps: ['node prepare.js', 'node check.js'], fingerprint: expect.stringMatching(/^[0-9a-f]{64}$/) }, scripts: ['test', 'pretest', 'lint'] });
    const approved = fingerprint();
    expect(approval(approved).state).toBe('on');
    expect(approval('off').state).toBe('off');
    put(card.repo, 'package.json', scripts({ test: 'node check.js', pretest: 'node other.js' }));
    expect(approval(approved).state).toBe('changed');
  });

  it('is given as well where the queue may already run this test, until somebody switches it off', () => {
    card.store.db.prepare("INSERT OR IGNORE INTO project_queues (project_id, state, updated_at) VALUES (?, 'off', '2026-12-23')").run(card.projectId);
    card.store.db.prepare('UPDATE project_queues SET auto_test = 1, auto_test_script_hash = ? WHERE project_id = ?').run(fingerprint(), card.projectId);
    expect(approval().state).toBe('on');
    expect(approval('off').state).toBe('off');
    put(card.repo, 'package.json', scripts({ test: 'node other.js' }));
    expect(approval().state).toBe('changed');
  });

  it('needs a script that is really there', () => {
    setIntegrationTestScript(card.store, { projectId: card.projectId, scriptName: 'gone' });
    expect(approval()).toMatchObject({ state: 'off', script: 'gone', command: null });
    setIntegrationTestScript(card.store, { projectId: card.projectId, scriptName: '' });
    expect(approval('a'.repeat(64))).toMatchObject({ state: 'off', script: null, command: null, scripts: ['test', 'pretest', 'lint'] });
    // Nobody chose a command yet, so the usual one can be offered. It still needs somebody's word.
    expect(approval()).toMatchObject({ command: null, offer: { name: 'test', steps: ['node prepare.js', 'node check.js'] } });
    put(card.repo, 'package.json', scripts({ test: 'echo "Error: no test specified" && exit 1' }));
    expect(approval()).not.toHaveProperty('offer');
    put(card.repo, 'package.json', '{ broken');
    expect(approval()).toEqual({ state: 'off', script: null, command: null, scripts: [] });
  });
});

describe('the test of a finished card', () => {
  it('runs in a copy of the work and counts like an agent as long as it takes', async () => {
    await card.run(code);
    expect(await start()).toBe(true);
    await begun();
    expect(runs[0]!.script).toBe('test');
    expect(runs[0]!.folder).not.toBe(card.folder());
    expect(existsSync(join(runs[0]!.folder, 'src/price.ts'))).toBe(true);
    expect(await latest()).toMatchObject({ state: 'running', origin: 'person', script: 'test', finishedAt: null, current: true });
    expect([deviceRunCount(card.store.db), heldReviews(card.store.db)]).toMatchObject([1, [{ cardId: card.cardId, agentName: 'npm run test' }]]);
    // A second click changes nothing.
    expect(await start()).toBe(false);
    runs[0]!.end({ output: 'all good' });
    await over();
    expect(await latest()).toMatchObject({ state: 'passed', exitCode: 0, output: 'all good', problem: null, timeout: false, current: true, finishedAt: expect.any(String) });
    expect(free).toEqual([card.projectId]);
  });

  it.each([['a test fails', { exitCode: 1, output: '1 failed' }, { state: 'failed', exitCode: 1, output: '1 failed', timeout: false }],
    ['it takes too long and still ends well', { exitCode: 0, output: 'late', timedOut: true }, { state: 'failed', exitCode: 0, timeout: true }],
    ['it takes too long', { exitCode: null, output: 'still there', timedOut: true }, { state: 'failed', exitCode: null, timeout: true }],
    ['npm does not start', { exitCode: null, output: 'no npm' }, { state: 'failed', exitCode: null, timeout: false }]] as const)('says so when %s', async (_, result, expected) => {
    await card.run(code);
    await start(); await begun();
    runs[0]!.end(result);
    await over();
    expect(await latest()).toMatchObject(expected);
  });

  it('is only true for the work it saw', async () => {
    await card.run(code);
    await start(); await begun(); runs[0]!.end(); await over();
    await card.run(cwd => put(cwd, 'src/price.ts', 'later\n'));
    expect((await latest())!.current).toBe(false);
  });

  it('does not run a command that the card itself has changed', async () => {
    await card.run(cwd => { code(cwd); put(cwd, 'package.json', scripts({ test: 'node something-else.js', pretest: 'node prepare.js' })); });
    await start(); await over();
    expect(runs).toEqual([]);
    expect(await latest()).toMatchObject({ state: 'none', problem: 'command' });
  });

  it('respects approval withdrawn while preparing an automatic check', async () => {
    await card.run(code);
    const stillApproved = vi.fn(() => false);
    await start({ wanted: () => true, stillApproved }); await over();
    expect(stillApproved).toHaveBeenCalledOnce();
    expect(runs).toEqual([]);
    expect(await latest()).toMatchObject({ state: 'none', problem: 'stopped' });
  });

  it('rechecks the selected test after the work was read and before starting npm', async () => {
    await card.run(code);
    await start({ wanted: () => {
      setIntegrationTestScript(card.store, { projectId: card.projectId, scriptName: 'lint' });
      return true;
    } });
    await over();
    expect(runs).toEqual([]);
    expect(await latest()).toMatchObject({ state: 'none', problem: 'command' });
  });

  it('refuses a command that is no longer the one that was shown', async () => {
    await card.run(code);
    const shown = fingerprint();
    put(card.repo, 'package.json', scripts({ test: 'node something-else.js' }));
    await expect(start({ fingerprint: shown })).rejects.toThrow('inzwischen geändert');
    expect(await latest()).toBeNull();
    expect(heldReviews(card.store.db)).toEqual([]);
  });

  it('can be stopped, and ends with its reason', async () => {
    await card.run(code);
    await start(); await begun();
    tests.stop(card.cardId); await over();
    expect(await latest()).toMatchObject({ state: 'none', problem: 'stopped' });
    runs.length = 0;
    await start(); await begun();
    const next = card.begin();
    await over();
    expect(card.store.db.prepare('SELECT state, problem FROM card_test_runs ORDER BY rowid DESC LIMIT 1').get()).toEqual({ state: 'none', problem: 'changed' });
    await card.finish(next, () => {});
    runs.length = 0;
    await start(); await begun();
    card.store.db.prepare('INSERT INTO project_run_pauses VALUES (?, ?)').run(card.projectId, new Date().toISOString());
    await over();
    expect(await latest()).toMatchObject({ state: 'none', problem: 'stopped' });
  });

  it('is marked as interrupted after a restart', async () => {
    await card.run(code);
    await start(); await begun();
    tests.dispose();
    await over();
    card.store.db.prepare("UPDATE card_test_runs SET state = 'running', problem = NULL, finished_at = NULL").run();
    const copy = mkdtempSync(join(tmpdir(), `branchloom-card-test-${spawnSync(process.execPath, ['-e', '']).pid}-`));
    tests = build();
    expect(await latest()).toMatchObject({ state: 'none', problem: 'interrupted', finishedAt: expect.any(String) });
    // Its copy could not be removed any more when Branchloom was closed.
    await vi.waitFor(() => expect(existsSync(copy)).toBe(false));
  });

  it('clears a copy that was still in use when its test had already ended', async () => {
    await card.run(code);
    await start(); await begun(); runs[0]!.end(); await over();
    const home = mkdtempSync(join(tmpdir(), `branchloom-card-test-${spawnSync(process.execPath, ['-e', '']).pid}-`));
    git(card.repo, 'worktree', 'add', '-q', '--detach', '--', join(home, 'copy'), 'HEAD');
    tests.dispose(); tests = build();
    await vi.waitFor(() => { expect(existsSync(home)).toBe(false); expect(git(card.repo, 'worktree', 'list', '--porcelain')).not.toContain('branchloom-card-test-'); });
    expect(await latest()).toMatchObject({ state: 'passed' });
  });

  it('asks what really changed when nobody clicked, and calls back while its place is free and nobody else has it', async () => {
    await card.run(code);
    const ended = vi.fn(() => { expect(heldReviews(card.store.db)).toEqual([]); expect(free).toEqual([]); });
    await start({ wanted: () => false, ended });
    await over();
    expect([ended.mock.calls, await latest()]).toEqual([[[null]], null]);
    free = [];
    const wanted = vi.fn(() => true);
    await start({ wanted, ended }); await begun();
    expect(wanted).toHaveBeenCalledWith(expect.objectContaining({ files: [expect.objectContaining({ path: 'src/price.ts' })] }));
    expect(await latest()).toMatchObject({ origin: 'auto' });
    runs[0]!.end({ exitCode: 1 });
    await over();
    expect(ended).toHaveBeenLastCalledWith(expect.objectContaining({ state: 'failed' }));
  });

  it('needs finished work and a free place on this device', async () => {
    await expect(start()).rejects.toThrow('noch kein Agent');
    await card.run(code);
    setDeviceRunLimit(card.store.db, 1);
    const other = card.store.createCard({ projectId: card.projectId, columnId: card.columnId, title: 'Second' }).id;
    card.begin({ card: other });
    await expect(start()).rejects.toThrow('Obergrenze');
    expect(runs).toEqual([]);
  });

  it('really runs npm', async () => {
    tests = new CardTests(card.store);
    await card.run(cwd => { put(cwd, 'prepare.js', ''); put(cwd, 'check.js', "console.log('seen ' + require('fs').existsSync('src/price.ts')); process.exitCode = 3;"); code(cwd); });
    await start();
    await vi.waitFor(() => expect(heldReviews(card.store.db)).toEqual([]), { timeout: 60_000 });
    const result = (await latest())!;
    expect(result).toMatchObject({ state: 'failed', exitCode: 3 });
    expect(result.output).toContain('seen true');
  });

  it('really ends npm and everything it started', async () => {
    tests = new CardTests(card.store);
    const beat = join(card.repo, 'beat.log'), beats = () => existsSync(beat) ? readFileSync(beat, 'utf8').length : 0;
    await card.run(cwd => { put(cwd, 'prepare.js', ''); put(cwd, 'check.js', `setInterval(() => require('fs').appendFileSync(${JSON.stringify(beat)}, 'x'), 50);`); code(cwd); });
    await start();
    await vi.waitFor(() => expect(beats()).toBeGreaterThan(0), { timeout: 30_000 });
    tests.stop(card.cardId);
    await vi.waitFor(() => expect(heldReviews(card.store.db)).toEqual([]), { timeout: 30_000 });
    expect(await latest()).toMatchObject({ state: 'none', problem: 'stopped' });
    const then = beats();
    await new Promise(resolve => setTimeout(resolve, 400));
    expect(beats()).toBe(then);
  });

  it('keeps the newest ten', async () => {
    await card.run(code);
    tests = new CardTests(card.store, { run: async () => ({ exitCode: 0, output: '', timedOut: false }) });
    for (let turn = 0; turn < 12; turn++) { await start(); await over(); }
    expect(card.store.db.prepare('SELECT count(*) FROM card_test_runs').pluck().get()).toBe(10);
  }, 60_000);
});
