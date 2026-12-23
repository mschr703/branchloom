import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DesignCheckSettings } from '../../src/shared/design-check';
import type { ReviewAnswer } from '../../src/shared/design-review';
import { boardReviewData } from '../../src/main/board-reviews';
import type { CardStart } from '../../src/main/cli';
import { CardTests } from '../../src/main/card-tests';
import { DesignAutomation } from '../../src/main/design-automation';
import { DesignChecks } from '../../src/main/design-check';
import type { DesignReviewInput } from '../../src/main/design-review-cli';
import { DesignReviews } from '../../src/main/design-reviews';
import { deviceRunCount, setDeviceRunLimit } from '../../src/main/device-runs';
import { setIntegrationTestScript } from '../../src/main/integration-evidence';
import { ReviewFailure } from '../../src/main/isolated-claude-review';
import { pendingReview } from '../../src/main/pending-reviews';
import { commit, finishedCard, lines, put } from './finished-card';

vi.mock('../../src/main/cli', () => ({ resolveExecutable: (name: string) => '/trusted/bin/' + name, resolveAgentLauncher: () => null }));

const fits: ReviewAnswer = { verdict: 'fits', reason: 'Nothing to do here.', points: [] };
const repair: ReviewAnswer = { verdict: 'improve', reason: 'The tax is rounded too early.', points: [{ place: 'src/price.ts', text: 'Round at the end.' }] };
const cover: ReviewAnswer = { verdict: 'improve', reason: 'The empty cart has no test.', points: [{ place: null, text: 'An empty cart costs nothing.' }] };
const paint: ReviewAnswer = { verdict: 'improve', reason: 'Hard to read.', points: [{ place: 'one.css', text: 'Use the text color.' }] };
const code = (count = 5, text = 'new') => (cwd: string) => put(cwd, 'src/price.ts', lines(count, text));
const design = (text = 'new') => (cwd: string) => ['one.css', 'two.css', 'three.css'].forEach(name => put(cwd, name, lines(50, text)));
const both = (count = 60) => (cwd: string) => { code(count)(cwd); design()(cwd); };

let card: ReturnType<typeof finishedCard>;
let runs: { end: (exitCode?: number, output?: string) => void }[];
let asked: { input: DesignReviewInput; answer: (value: ReviewAnswer) => void; fail: (reason: unknown) => void }[];
let starts: CardStart[];
let tests: CardTests, reviews: DesignReviews, automation: DesignAutomation, checks: DesignChecks;
const view = () => checks.handle({ action: 'card', projectId: card.projectId, cardId: card.cardId });
const settings = async (change: Partial<DesignCheckSettings> = {}, agentId: string | null = card.agentId) => {
  const { revision, settings: saved, tests: { command } } = await checks.handle({ action: 'settings', projectId: card.projectId });
  return checks.handle({ action: 'save', projectId: card.projectId, revision, settings: { ...saved, tests: command!.fingerprint, ...change }, reviewer: agentId ? { agentId, model: null, effort: null } : null });
};
const act = (action: 'stop' | 'rework') => checks.handle({ action, projectId: card.projectId, cardId: card.cardId });
const pending = () => pendingReview(card.store.db, card.cardId);
const ended = (id: string) => { const session = card.store.session(id); automation.ending(session); automation.ended(session); };
const work = async (change: (cwd: string) => void, options: Parameters<typeof card.run>[1] = {}) => ended(await card.run(change, options));
/** The agent that got the points ends. */
const corrected = async (change: (cwd: string) => void) => ended(await card.finish(card.store.latestSession(card.cardId)!, change));
const testing = (count: number) => vi.waitFor(() => expect(runs).toHaveLength(count), { timeout: 5_000 });
const looking = (count: number) => vi.waitFor(() => expect(asked).toHaveLength(count), { timeout: 5_000 });
const correcting = (count: number) => vi.waitFor(() => expect(starts).toHaveLength(count), { timeout: 5_000 });
const quiet = () => vi.waitFor(() => { expect(pending()).toBeNull(); expect(deviceRunCount(card.store.db)).toBe(0); }, { timeout: 5_000 });
const aboutTests = (index: number) => asked[index]!.input.prompt.startsWith('You look at the');

beforeEach(async () => {
  card = finishedCard(); runs = []; asked = []; starts = [];
  put(card.repo, 'package.json', JSON.stringify({ scripts: { test: 'node check.js' } })); put(card.repo, 'tests/cart.test.ts', lines(3)); commit(card.repo, 'package');
  setIntegrationTestScript(card.store, { projectId: card.projectId, scriptName: 'test' });
  const onFree = () => automation.advance();
  tests = new CardTests(card.store, { every: 5, onFree, run: (_folder, _script, _time, signal) => new Promise(resolve => {
    const end = (exitCode: number | null = 0, output = '') => resolve({ exitCode, output, timedOut: false });
    runs.push({ end }); signal?.addEventListener('abort', () => end(null), { once: true });
  }) });
  reviews = new DesignReviews(card.store, { every: 5, onFree, run: input => new Promise((answer, fail) => {
    asked.push({ input, answer, fail }); input.signal.addEventListener('abort', () => fail(new ReviewFailure('stopped')), { once: true });
  }) });
  automation = new DesignAutomation(card.store, reviews, tests, input => { starts.push(input); return card.begin({ card: input.cardId, own: input.useWorktree === true }); });
  checks = new DesignChecks(card.store, reviews, automation, tests);
  await settings();
});
afterEach(() => { tests.dispose(); reviews.dispose(); card.remove(); });

describe('a failed test', () => {
  it('is read, corrected once, run again, and only then the design is looked at', async () => {
    await work(both(5)); await testing(1);
    runs[0]!.end(1, 'expected 3, got 4');
    await looking(1);
    expect(aboutTests(0)).toBe(true);
    expect(asked[0]!.input.prompt).toContain('expected 3, got 4');
    expect(pending()).toBe('test-review');
    expect(deviceRunCount(card.store.db)).toBe(1);
    expect(await view()).toMatchObject({ next: null, testReview: { state: 'running', origin: 'auto', test: { cause: 'failed' } } });
    asked[0]!.answer(repair); await correcting(1);
    expect(starts[0]).toMatchObject({ cardId: card.cardId, useWorktree: true, rework: [{ about: 'failed', command: 'npm run test', reason: repair.reason, points: repair.points }] });
    expect(pending()).toBe('rework');
    expect(await view()).toMatchObject({ next: 'rework', correctable: [], testReview: { answer: repair, rework: 'running' } });
    await corrected(code(5, 'better')); await testing(2);
    expect(asked).toHaveLength(1);
    runs[1]!.end(); await looking(2);
    expect(aboutTests(1)).toBe(false);
    asked[1]!.answer(paint); await quiet();
    // One round per finished work. What the design still needs waits for a person.
    expect(starts).toHaveLength(1);
    expect(await view()).toMatchObject({ next: null, correctable: ['design'], test: { state: 'passed' }, testReview: { rework: 'done' } });
  });

  it('stays with the person when the corrections did not help', async () => {
    await work(code()); await testing(1); runs[0]!.end(1); await looking(1);
    asked[0]!.answer(repair); await correcting(1);
    await corrected(code(5, 'worse')); await testing(2);
    runs[1]!.end(1); await quiet();
    expect([asked.length, starts.length]).toEqual([1, 1]);
    // New work of somebody starts over.
    await work(code(6, 'again')); await testing(3); runs[2]!.end(1); await looking(2);
  });

  it('stays with the person when it does not come from this work', async () => {
    await work(both()); await testing(1); runs[0]!.end(1); await looking(1);
    asked[0]!.answer(fits); await quiet();
    expect([asked.length, starts.length]).toEqual([1, 0]);
    expect(await view()).toMatchObject({ next: null, correctable: [], testReview: { answer: fits } });
  });

  it('waits for a person when nothing is to be corrected by itself, and then goes on by itself', async () => {
    await settings({ rework: 'ask' });
    await work(code()); await testing(1); runs[0]!.end(1); await looking(1);
    asked[0]!.answer(repair); await quiet();
    expect(starts).toEqual([]);
    expect(await view()).toMatchObject({ next: null, correctable: ['test'] });
    expect(await act('rework')).toMatchObject({ next: 'rework', correctable: [] });
    expect(starts).toMatchObject([{ rework: [{ about: 'failed' }] }]);
    await corrected(code(5, 'better')); await testing(2);
    runs[1]!.end(); await quiet();
    expect(asked).toHaveLength(1);
  });

  it('is only explained when others work in the same folder', async () => {
    const other = card.store.createCard({ projectId: card.projectId, columnId: card.columnId, title: 'Second' }).id;
    await card.run(cwd => put(cwd, 'src/other.ts', lines(3)), { card: other, own: false });
    await card.run(code(), { own: false }); put(card.repo, 'src/other.ts', lines(4));
    const session = card.store.latestSession(card.cardId)!;
    card.store.db.prepare('UPDATE session_run_git_lines SET mixed = 1 WHERE session_id = ?').run(session.id);
    ended(session.id); await testing(1); runs[0]!.end(1); await looking(1);
    asked[0]!.answer(repair); await quiet();
    expect(starts).toEqual([]);
    expect(await view()).toMatchObject({ mixed: true, correctable: ['test'] });
  });

  it('starts nothing else once a person has stopped the look at it', async () => {
    await work(both()); await testing(1); runs[0]!.end(1); await looking(1);
    await act('stop'); await quiet();
    expect([asked.length, starts.length]).toEqual([1, 0]);
    expect(await view()).toMatchObject({ next: null, testReview: { state: 'failed', problem: 'stopped' } });
  });
});

it('leaves the design alone when nobody wants to read the failed test any more that waits for a place', async () => {
  await work(both()); await testing(1);
  const other = card.begin({ card: card.store.createCard({ projectId: card.projectId, columnId: card.columnId, title: 'Second' }).id });
  setDeviceRunLimit(card.store.db, 1);
  runs[0]!.end(1);
  await vi.waitFor(() => expect(pending()).toBe('test-review'));
  await settings({ testReview: 'off' });
  card.store.finishSession(other.id, 'exited', 0);
  automation.advance(); await quiet();
  expect([asked.length, starts.length]).toEqual([0, 0]);
});

it.each([['tests', { testReview: 'off' }, 'design'], ['design', { mode: 'off' }, 'missing']] as const)('corrects only what is still wanted once the look at the %s is switched off', async (_, change, left) => {
  await work(both()); await testing(1); runs[0]!.end(); await looking(1);
  asked[0]!.answer(cover); await looking(2);
  const other = card.begin({ card: card.store.createCard({ projectId: card.projectId, columnId: card.columnId, title: 'Second' }).id });
  setDeviceRunLimit(card.store.db, 1);
  asked[1]!.answer(paint);
  await vi.waitFor(() => expect(pending()).toBe('rework'));
  await settings(change);
  card.store.finishSession(other.id, 'exited', 0);
  automation.advance(); await correcting(1);
  expect(starts[0]!.rework!.map(({ about }) => about)).toEqual([left]);
});

it('ends where it is when nobody wants the corrections any more that wait for a place', async () => {
  await work(both(5)); await testing(1); runs[0]!.end(); await looking(1);
  const other = card.begin({ card: card.store.createCard({ projectId: card.projectId, columnId: card.columnId, title: 'Second' }).id });
  setDeviceRunLimit(card.store.db, 1);
  asked[0]!.answer(paint);
  await vi.waitFor(() => expect(pending()).toBe('rework'));
  await settings({ rework: 'ask' });
  expect(pending()).toBeNull();
  card.store.finishSession(other.id, 'exited', 0);
  automation.advance();
  expect(pending()).toBeNull();
  expect([runs.length, asked.length, starts.length]).toEqual([1, 1, 0]);
});

describe('new code without a test', () => {
  it('is looked at before the design, and one run corrects both', async () => {
    await work(both()); await testing(1); runs[0]!.end(); await looking(1);
    expect(asked[0]!.input.prompt).toContain('60 new lines of code');
    expect(await view()).toMatchObject({ testReview: { test: { cause: 'missing', lines: 60 } } });
    asked[0]!.answer(cover); await looking(2);
    expect(aboutTests(1)).toBe(false);
    expect(starts).toEqual([]);
    asked[1]!.answer(paint); await correcting(1);
    expect(starts[0]!.rework).toMatchObject([{ about: 'missing', command: 'npm run test', points: cover.points }, { about: 'design', points: paint.points }]);
    expect(await view()).toMatchObject({ testReview: { rework: 'running' }, review: { rework: 'running' } });
    await corrected(cwd => { design('better')(cwd); put(cwd, 'tests/price.test.ts', lines(5)); }); await testing(2);
    runs[1]!.end(); await looking(3);
    // Whether the tests hold now is what the test itself says. Only the design gets a second look.
    expect(asked[2]!.input.prompt).toContain('Use the text color.');
    expect(asked[2]!.input.prompt).not.toContain('An empty cart costs nothing.');
    asked[2]!.answer(paint); await quiet();
    expect(starts).toHaveLength(1);
  });

  it.each([['tests', 0], ['design', 1]] as const)('starts nothing else once a person has stopped the look at the %s', async (_, index) => {
    await work(both()); await testing(1); runs[0]!.end(); await looking(1);
    if (index) { asked[0]!.answer(cover); await looking(2); }
    await act('stop'); await quiet();
    expect([asked.length, starts.length]).toEqual([index + 1, 0]);
    // What was found before the stop still has its button.
    expect((await view()).correctable).toEqual(index ? ['test'] : []);
  });

  it('is corrected without any design', async () => {
    await work(code(60)); await testing(1); runs[0]!.end(); await looking(1);
    asked[0]!.answer(cover); await correcting(1);
    await corrected(cwd => put(cwd, 'tests/price.test.ts', lines(5))); await testing(2);
    runs[1]!.end(); await quiet();
    expect([asked.length, starts.length]).toEqual([1, 1]);
  });

  it.each<[string, (cwd: string) => void, Partial<DesignCheckSettings>]>([
    ['a little new code', code(39), {}],
    ['a card that brought its own test', cwd => { code(90)(cwd); put(cwd, 'tests/price.test.ts', lines(2)); }, {}],
    ['a project that only wants to hear about failed tests', code(90), { testReview: 'failed' }],
    ['a project that wants nobody to look', code(90), { testReview: 'off' }],
  ])('is no reason to ask for %s', async (_, change, wanted) => {
    await settings(wanted);
    await work(change); await testing(1); runs[0]!.end(); await quiet();
    expect(asked).toEqual([]);
  });

  it('does not stop the design review when nobody could judge it', async () => {
    await work(both()); await testing(1); runs[0]!.end(); await looking(1);
    asked[0]!.fail(new ReviewFailure('timeout')); await looking(2);
    expect(aboutTests(1)).toBe(false);
  });

  it('does not stop the design review when it could not even begin', async () => {
    const { revision } = boardReviewData(card.store.db, card.projectId, { action: 'list' }, true, null);
    boardReviewData(card.store.db, card.projectId, { action: 'assign', revision, role: 'qa', cardIds: [card.cardId], required: false }, true, null);
    // Older than the check at the entry.
    card.store.db.prepare('UPDATE board_reviews SET instruction = ?').run('Use ghp_' + 'a1B2'.repeat(9));
    await work(both()); await testing(1); runs[0]!.end(); await looking(1);
    expect(aboutTests(0)).toBe(false);
  });

  it('counts for the number of reviews a day', async () => {
    await settings({ perDay: 1 });
    await work(both()); await testing(1); runs[0]!.end(); await looking(1);
    asked[0]!.answer(fits); await quiet();
    expect(asked).toHaveLength(1);
    expect((await view()).next).toBe('limit');
  });

  it('is left alone, even with a failed test, when that number is reached', async () => {
    await settings({ perDay: 1 });
    await work(code(60)); await testing(1); runs[0]!.end(); await looking(1);
    asked[0]!.answer(fits); await quiet();
    await work(code(5, 'later')); await testing(2); runs[1]!.end(1); await quiet();
    expect(asked).toHaveLength(1);
  });
});

describe('a card somebody put the reviewer for the function on', () => {
  const assign = () => {
    const { revision } = boardReviewData(card.store.db, card.projectId, { action: 'list' }, true, null);
    boardReviewData(card.store.db, card.projectId, { action: 'assign', revision, role: 'qa', cardIds: [card.cardId], required: false }, true, null);
  };
  it('is looked at after its work, however small, and once', async () => {
    assign();
    await work(code(2)); await testing(1); runs[0]!.end(); await looking(1);
    expect(await view()).toMatchObject({ testReview: { origin: 'auto', test: { cause: 'asked', state: 'passed' } } });
    asked[0]!.answer(fits); await quiet();
    await work(code(3, 'later')); await testing(2); runs[1]!.end(); await quiet();
    expect(asked).toHaveLength(1);
  });
  it('holds nobody up where there is no code to look at', async () => {
    assign();
    await settings({ mode: 'any', rules: { also: ['.txt'], except: [] } });
    await work(cwd => put(cwd, 'page.txt', lines(5))); await looking(1);
    expect(aboutTests(0)).toBe(false);
    asked[0]!.answer(fits); await quiet();
    expect([asked.length, runs.length]).toEqual([1, 0]);
  });
  it('is looked at without any test command, too', async () => {
    setIntegrationTestScript(card.store, { projectId: card.projectId, scriptName: '' }); assign();
    await work(code(2)); await looking(1);
    expect(asked[0]!.input.prompt).toContain('No test has run on this work.');
  });
  it('is left alone when the project wants nobody to look', async () => {
    await settings({ testReview: 'off' }); assign();
    await work(code(2)); await testing(1); runs[0]!.end(1); await quiet();
    expect(asked).toEqual([]);
  });
});

it('does nothing by itself as long as nobody is chosen', async () => {
  await settings({}, null);
  await work(code(90)); await testing(1); runs[0]!.end(1); await quiet();
  expect([asked, starts]).toEqual([[], []]);
});

it('keeps nobody waiting for a look that nobody will take', async () => {
  await settings({}, null);
  await work(code(90)); await testing(1);
  card.begin({ card: card.store.createCard({ projectId: card.projectId, columnId: card.columnId, title: 'Second' }).id });
  setDeviceRunLimit(card.store.db, 1);
  runs[0]!.end(1);
  await vi.waitFor(async () => expect((await view()).test?.state).toBe('failed'));
  expect(pending()).toBeNull();
});
