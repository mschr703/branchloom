import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DesignCheckSettings } from '../../src/shared/design-check';
import type { ReviewAnswer } from '../../src/shared/design-review';
import type { CardStart } from '../../src/main/cli';
import { CardTests } from '../../src/main/card-tests';
import { DesignAutomation } from '../../src/main/design-automation';
import { DesignChecks } from '../../src/main/design-check';
import type { DesignReviewInput } from '../../src/main/design-review-cli';
import { DesignReviews } from '../../src/main/design-reviews';
import { deviceRunCount, setDeviceRunLimit } from '../../src/main/device-runs';
import { setIntegrationTestScript } from '../../src/main/integration-evidence';
import { pendingReview } from '../../src/main/pending-reviews';
import { commit, finishedCard, lines, put } from './finished-card';

vi.mock('../../src/main/cli', () => ({ resolveExecutable: (name: string) => '/trusted/bin/' + name, resolveAgentLauncher: () => null }));

const fits: ReviewAnswer = { verdict: 'fits', reason: 'Everything matches.', points: [] };
const improve: ReviewAnswer = { verdict: 'improve', reason: 'Hard to read.', points: [{ place: 'one.css', text: 'Use the text color.' }] };
const larger = (text = 'new') => (cwd: string) => ['one.css', 'two.css', 'three.css'].forEach(name => put(cwd, name, lines(50, text)));
const code = (cwd: string) => put(cwd, 'src/price.ts', lines(5, 'new'));

let card: ReturnType<typeof finishedCard>;
let runs: { end: (exitCode?: number, output?: string) => void }[];
let asked: { input: DesignReviewInput; answer: (value: ReviewAnswer) => void }[];
let starts: CardStart[];
let tests: CardTests, reviews: DesignReviews, automation: DesignAutomation, checks: DesignChecks;
const view = (cardId = card.cardId) => checks.handle({ action: 'card', projectId: card.projectId, cardId });
const settings = async (change: Partial<DesignCheckSettings> = {}, agentId: string | null = card.agentId) => {
  const { revision, settings: saved } = await checks.handle({ action: 'settings', projectId: card.projectId });
  return checks.handle({ action: 'save', projectId: card.projectId, revision, settings: { ...saved, ...change }, reviewer: agentId ? { agentId, model: null, effort: null } : null });
};
const command = async () => (await checks.handle({ action: 'settings', projectId: card.projectId })).tests.command!;
/** Nobody reads the results here. That is in test-review-automation.test.ts. */
const approve = async (agentId?: string | null) => settings({ tests: (await command()).fingerprint, testReview: 'off' }, agentId);
const pending = (cardId = card.cardId) => pendingReview(card.store.db, cardId);
const ended = (id: string) => { const session = card.store.session(id); automation.ending(session); automation.ended(session); };
const work = async (change: (cwd: string) => void, options: Parameters<typeof card.run>[1] = {}) => ended(await card.run(change, options));
const testing = (count: number) => vi.waitFor(() => expect(runs).toHaveLength(count));
const reviewing = (count: number) => vi.waitFor(() => expect(asked).toHaveLength(count));
const quiet = (cardId = card.cardId) => vi.waitFor(() => { expect(pending(cardId)).toBeNull(); expect(deviceRunCount(card.store.db)).toBe(0); });

beforeEach(() => {
  card = finishedCard(); runs = []; asked = []; starts = [];
  put(card.repo, 'package.json', JSON.stringify({ scripts: { test: 'node check.js', other: 'node other.js' } })); commit(card.repo, 'package');
  setIntegrationTestScript(card.store, { projectId: card.projectId, scriptName: 'test' });
  const onFree = () => automation.advance();
  tests = new CardTests(card.store, { every: 5, onFree, run: (_folder, _script, _time, signal) => new Promise(resolve => {
    const end = (exitCode: number | null = 0, output = '') => resolve({ exitCode, output, timedOut: false });
    runs.push({ end }); signal?.addEventListener('abort', () => end(null), { once: true });
  }) });
  reviews = new DesignReviews(card.store, { every: 5, onFree, run: input => new Promise(answer => { asked.push({ input, answer }); }) });
  automation = new DesignAutomation(card.store, reviews, tests, input => { starts.push(input); return card.begin({ card: input.cardId, own: input.useWorktree === true }); });
  checks = new DesignChecks(card.store, reviews, automation, tests);
});
afterEach(() => { tests.dispose(); reviews.dispose(); card.remove(); });

describe('the test after the work', () => {
  it('runs by itself once its command is approved, and the design is only looked at after it has passed', async () => {
    await approve();
    await work(larger());
    expect(pending()).toBe('test');
    await testing(1);
    expect(deviceRunCount(card.store.db)).toBe(1);
    expect((await view()).test).toMatchObject({ state: 'running', origin: 'auto', script: 'test' });
    expect(asked).toEqual([]);
    runs[0]!.end();
    await reviewing(1);
    expect(pending()).toBe('review');
    expect((await view())).toMatchObject({ test: { state: 'passed', current: true }, review: { state: 'running' } });
    asked[0]!.answer(fits);
    await quiet();
    expect(runs).toHaveLength(1);
  });

  it('keeps the design review waiting when it fails, and says what it wrote', async () => {
    await approve();
    await work(larger()); await testing(1);
    runs[0]!.end(1, 'price: expected 3');
    await quiet();
    expect(asked).toEqual([]);
    expect(automation.testFailed(card.cardId)).toBe(true);
    expect((await view())).toMatchObject({ next: null, review: null, test: { state: 'failed', output: 'price: expected 3' } });
    // The next work of this card starts over.
    await work(larger('again')); await testing(2);
    expect(automation.testFailed(card.cardId)).toBe(false);
    runs[1]!.end();
    await reviewing(1);
  });

  it('stands on the board as long as the test of the latest work has failed, also after the corrections', async () => {
    const marks = () => checks.handle({ action: 'reviews', projectId: card.projectId });
    const red = { cardId: card.cardId, kind: 'test', state: 'failed', verdict: null, points: 0, testFailed: true };
    await settings({ tests: (await command()).fingerprint });
    await work(code); await testing(1);
    expect(await marks()).toEqual([]);
    runs[0]!.end(1);
    await reviewing(1);
    expect(await marks()).toEqual([{ ...red, state: 'running', cause: 'failed' }]);
    asked[0]!.answer(improve);
    await vi.waitFor(() => expect(starts).toHaveLength(1));
    // The agent works on the points, so the test says nothing about the card any more.
    expect(await marks()).toEqual([]);
    ended(await card.finish(card.store.latestSession(card.cardId)!, cwd => put(cwd, 'src/price.ts', lines(6, 'newer'))));
    await testing(2);
    runs[1]!.end(1);
    await quiet();
    expect(asked).toHaveLength(1);
    expect(await marks()).toEqual([red]);
    // Whoever finishes the card anyway has decided.
    card.store.setCardCompleted({ id: card.cardId, completed: true });
    expect(await marks()).toEqual([]);
    card.store.setCardCompleted({ id: card.cardId, completed: false });
    await checks.handle({ action: 'test', projectId: card.projectId, cardId: card.cardId, fingerprint: (await command()).fingerprint });
    await testing(3);
    runs[2]!.end();
    await quiet();
    expect(await marks()).toEqual([]);
  });

  it('says nothing about later work that got no test', async () => {
    await approve();
    await work(code); await testing(1);
    runs[0]!.end(1); await quiet();
    await settings({ tests: 'off' });
    await work(cwd => put(cwd, 'src/more.ts', lines(4)));
    await quiet();
    expect(runs).toHaveLength(1);
    expect(automation.testFailed(card.cardId)).toBe(false);
    expect((await view()).test).toMatchObject({ state: 'failed', current: false });
  });

  it('needs no reviewer', async () => {
    await settings({ mode: 'off' }, null);
    await approve(null);
    await work(code); await testing(1);
    runs[0]!.end();
    await quiet();
    expect((await view()).test).toMatchObject({ state: 'passed' });
    expect(card.store.db.prepare('SELECT 1 FROM design_reviews').all()).toEqual([]);
  });

  it.each<[string, () => Promise<unknown>, number]>([
    ['nobody approved the command', () => settings(), 1],
    ['it was switched off', () => settings({ tests: 'off' }), 1],
    ['the command was changed since', async () => { await approve(); put(card.repo, 'package.json', JSON.stringify({ scripts: { test: 'node new.js' } })); }, 1],
  ])('stays away when %s, and the design is reviewed as before', async (_, prepare) => {
    await prepare();
    await work(larger());
    await reviewing(1);
    expect(runs).toEqual([]);
    expect((await view()).test).toBeNull();
  });

  it('does not run for texts and pictures', async () => {
    await approve();
    await work(cwd => { put(cwd, 'README.md', lines(90)); put(cwd, 'art/tree.png', 'x'); put(cwd, 'art/bush.png', 'x'); });
    await reviewing(0); await quiet();
    expect([runs, (await view()).test]).toEqual([[], null]);
  });

  it('says why it could not run, and the design is reviewed all the same', async () => {
    await approve();
    await work(cwd => { larger()(cwd); put(cwd, 'package.json', JSON.stringify({ scripts: { test: 'node mine.js' } })); });
    await reviewing(1);
    expect(runs).toEqual([]);
    expect((await view()).test).toMatchObject({ state: 'none', problem: 'command' });
  });

  it('starts nothing else once a person has stopped it', async () => {
    await approve();
    await work(larger()); await testing(1);
    await checks.handle({ action: 'stop-test', projectId: card.projectId, cardId: card.cardId });
    await quiet();
    expect((await view())).toMatchObject({ next: null, test: { state: 'none', problem: 'stopped' } });
    expect(asked).toEqual([]);
  });

  it('runs again after corrections, and before the second look', async () => {
    await approve();
    await work(larger()); await testing(1); runs[0]!.end(); await reviewing(1);
    asked[0]!.answer(improve);
    await vi.waitFor(() => expect(starts).toHaveLength(1));
    expect(pending()).toBe('rework');
    ended(await card.finish(card.store.latestSession(card.cardId)!, larger('better')));
    await testing(2);
    expect([pending(), asked.length]).toEqual(['test', 1]);
    runs[1]!.end();
    await reviewing(2);
    expect(asked[1]!.input.prompt).toContain('1. one.css: Use the text color.');
    asked[1]!.answer(improve);
    await quiet();
    expect([starts.length, runs.length]).toEqual([1, 2]);
  });

  it('leaves the points unchecked when the corrections break the test', async () => {
    await approve();
    await work(larger()); await testing(1); runs[0]!.end(); await reviewing(1); asked[0]!.answer(improve);
    await vi.waitFor(() => expect(starts).toHaveLength(1));
    ended(await card.finish(card.store.latestSession(card.cardId)!, larger('worse')));
    await testing(2); runs[1]!.end(1);
    await quiet();
    expect(asked).toHaveLength(1);
    expect(await view()).toMatchObject({ review: { rework: 'done' }, test: { state: 'failed' } });
  });

  it('waits for a free place, and the design takes its turn when the test is switched off meanwhile', async () => {
    await approve();
    setDeviceRunLimit(card.store.db, 1);
    const second = card.store.createCard({ projectId: card.projectId, columnId: card.columnId, title: 'Second' }).id;
    const busy = card.begin({ card: second });
    await work(larger());
    expect([pending(), runs.length, (await view()).next]).toEqual(['test', 0, 'test']);
    await settings({ tests: 'off' });
    expect([pending(), (await view()).next]).toEqual(['review', 'review']);
    await settings({ tests: (await command()).fingerprint });
    ended(await card.finish(busy, () => {}));
    await reviewing(1);
    expect(runs).toEqual([]);
  });

  it('does not count as one of the reviews of the day', async () => {
    await approve(); await settings({ perDay: 1 });
    await work(larger()); await testing(1);
    expect(automation.usedUp(card.projectId)).toBe(false);
    runs[0]!.end();
    await reviewing(1);
    expect(automation.usedUp(card.projectId)).toBe(true);
  });
});

describe('a test somebody asks for', () => {
  const ask = async (fingerprint?: string) => checks.handle({ action: 'test', projectId: card.projectId, cardId: card.cardId, fingerprint: fingerprint ?? (await view()).testable!.fingerprint });

  it('needs no approval for later, only the command that was shown', async () => {
    expect((await view()).testable).toBeNull();
    await work(code);
    expect((await view()).testable).toMatchObject({ name: 'test', steps: ['node check.js'] });
    await expect(ask('a'.repeat(64))).rejects.toThrow('inzwischen geändert');
    expect((await ask()).test).toMatchObject({ state: 'running', origin: 'person' });
    await testing(1); runs[0]!.end(1);
    await vi.waitFor(async () => expect((await view()).test).toMatchObject({ state: 'failed' }));
    // Nothing follows a click.
    expect([asked, pending()]).toEqual([[], null]);
    expect((await checks.handle({ action: 'settings', projectId: card.projectId })).tests.state).toBe('off');
  });

  it('is not offered without a chosen script', async () => {
    setIntegrationTestScript(card.store, { projectId: card.projectId, scriptName: '' });
    await work(code);
    expect((await view()).testable).toBeNull();
  });
});

describe('the setting', () => {
  it('only takes the command somebody has just seen', async () => {
    const { fingerprint } = await command();
    put(card.repo, 'package.json', JSON.stringify({ scripts: { test: 'node new.js' } }));
    await expect(settings({ tests: fingerprint })).rejects.toThrow('inzwischen geändert');
    await expect(settings({ tests: 'on' })).rejects.toThrow('inzwischen geändert');
    const saved = await approve();
    expect(saved.tests).toMatchObject({ state: 'on', command: { steps: ['node new.js'] } });
    put(card.repo, 'package.json', JSON.stringify({ scripts: { test: 'node newer.js' } }));
    // An older approval does not get in the way of other changes.
    expect((await settings({ perDay: 3 })).tests.state).toBe('changed');
    expect((await settings({ tests: 'off' })).tests.state).toBe('off');
  });
});
