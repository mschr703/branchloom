import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DesignCheckRequest } from '../../src/shared/design-check';
import type { ReviewAnswer } from '../../src/shared/design-review';
import { boardReviewData } from '../../src/main/board-reviews';
import { chooseBoardReviewer } from '../../src/main/board-review-service';
import { CardTests } from '../../src/main/card-tests';
import { DesignChecks } from '../../src/main/design-check';
import type { DesignReviewInput } from '../../src/main/design-review-cli';
import { DesignReviews } from '../../src/main/design-reviews';
import { heldReviews } from '../../src/main/device-runs';
import { setIntegrationTestScript } from '../../src/main/integration-evidence';
import { ReviewFailure } from '../../src/main/isolated-claude-review';
import { commit, finishedCard, lines, put } from './finished-card';

vi.mock('../../src/main/cli', () => ({ resolveExecutable: (name: string) => '/trusted/bin/' + name, resolveAgentLauncher: () => null }));

const improve: ReviewAnswer = { verdict: 'improve', reason: 'The tax is rounded too early.', points: [{ place: 'src/price.ts', text: 'Round at the end.' }] };
const fits: ReviewAnswer = { verdict: 'fits', reason: 'Everything is covered.', points: [] };
let card: ReturnType<typeof finishedCard>;
let calls: { input: DesignReviewInput; answer: (value: ReviewAnswer) => void }[];
let result: { exitCode: number; output: string };
let reviews: DesignReviews, tests: CardTests, checks: DesignChecks;
const build = () => {
  reviews = new DesignReviews(card.store, { every: 5, run: input => new Promise((answer, refuse) => {
    calls.push({ input, answer }); input.signal.addEventListener('abort', () => refuse(new ReviewFailure('stopped')), { once: true });
  }) });
  tests = new CardTests(card.store, { every: 5, run: async () => ({ ...result, timedOut: false }) });
  checks = new DesignChecks(card.store, reviews, undefined, tests);
};
type Asked = Extract<DesignCheckRequest, { action: 'review' }>;
const ask = (more: Partial<Asked> = {}) => checks.handle({ action: 'review', kind: 'test', projectId: card.projectId, cardId: card.cardId, language: 'en', ...more });
const read = () => checks.handle({ action: 'card', projectId: card.projectId, cardId: card.cardId });
const over = () => vi.waitFor(() => expect(heldReviews(card.store.db)).toEqual([]));
const test = async (exitCode: number, output = '') => { result = { exitCode, output }; await tests.start({ projectId: card.projectId, cardId: card.cardId, fingerprint: (await read()).testable!.fingerprint }); await over(); };
async function choose(agentId: string | null) {
  const { revision, settings } = await checks.handle({ action: 'settings', projectId: card.projectId });
  return checks.handle({ action: 'save', projectId: card.projectId, revision, settings, reviewer: agentId ? { agentId, model: 'gpt-design', effort: 'high' } : null });
}
const code = (cwd: string) => put(cwd, 'src/price.ts', lines(5, 'new'));

beforeEach(async () => {
  card = finishedCard(); calls = []; build();
  put(card.repo, 'package.json', JSON.stringify({ scripts: { test: 'node check.js' } })); commit(card.repo, 'package');
  setIntegrationTestScript(card.store, { projectId: card.projectId, scriptName: 'test' });
  await choose(card.agentId);
});
afterEach(() => { reviews.dispose(); tests.dispose(); card.remove(); });

describe('somebody who looks at the tests of a card', () => {
  it('gets the failed test and the change, and the answer stays with the card', async () => {
    await card.run(code); await test(1, 'expected 3, got 4');
    const started = await ask();
    expect(started.testReview).toMatchObject({ kind: 'test', state: 'running', origin: 'person', files: [{ path: 'src/price.ts', seen: 'whole' }], images: [],
      test: { cause: 'failed', script: 'test', state: 'failed', lines: null, output: 'whole' } });
    expect(started.review).toBeNull();
    expect(heldReviews(card.store.db)).toMatchObject([{ look: 'test' }]);
    const { input } = calls[0]!;
    expect(input).toMatchObject({ places: ['src/price.ts'], images: [], effort: 'high', agent: { model: 'gpt-design' } });
    expect(input.prompt).toContain('expected 3, got 4');
    expect(input.prompt).toContain('in English');
    calls[0]!.answer(improve); await over();
    expect((await read()).testReview).toMatchObject({ state: 'done', answer: improve, current: true });
    expect(JSON.stringify(card.store.db.prepare('SELECT * FROM design_reviews').all())).not.toContain('expected 3');
    card.reopen(); build();
    expect((await read()).testReview).toMatchObject({ state: 'done', answer: improve, current: true });
    await card.run(cwd => put(cwd, 'src/price.ts', lines(6, 'newer')));
    expect((await read()).testReview).toMatchObject({ current: false });
  });

  it('never mixes with the design review of the same card', async () => {
    await card.run(cwd => { code(cwd); put(cwd, 'page.css', lines(12, 'new')); }); await test(0);
    await ask({ kind: 'design' });
    // One look at a time.
    await ask();
    expect(calls).toHaveLength(1);
    calls[0]!.answer({ verdict: 'fits', reason: 'It looks right.', points: [] }); await over();
    await ask(); calls[1]!.answer(improve); await over();
    expect(await read()).toMatchObject({ review: { kind: 'design', test: null, answer: { verdict: 'fits' } }, testReview: { kind: 'test', answer: { verdict: 'improve' } } });
    const marks = await checks.handle({ action: 'reviews', projectId: card.projectId });
    expect(marks.map(({ kind, verdict, points, cause }) => [kind, verdict, points, cause]).sort()).toEqual([['design', 'fits', 0, undefined], ['test', 'improve', 1, 'asked']]);
  });

  it('keeps the last design review, however often the tests were looked at', async () => {
    await card.run(cwd => { code(cwd); put(cwd, 'page.css', lines(12, 'new')); });
    await ask({ kind: 'design' }); calls[0]!.answer(fits); await over();
    for (let count = 1; count <= 11; count++) { await ask(); calls[count]!.answer(fits); await over(); }
    expect((await read()).review).toMatchObject({ answer: fits });
    expect(card.store.db.prepare("SELECT kind, count(*) count FROM design_reviews GROUP BY kind ORDER BY kind").all()).toEqual([{ kind: 'design', count: 1 }, { kind: 'test', count: 10 }]);
  });

  it('stands on the card as the reviewer for the function and never approves anything', async () => {
    await card.run(code);
    await ask(); calls[0]!.answer(fits); await over();
    expect(boardReviewData(card.store.db, card.projectId, { action: 'list' }, true, null).reviews).toMatchObject([{ role: 'qa', required: false, status: 'ready' }]);
  });

  it('says what it is about: no test for much new code, or just a question', async () => {
    put(card.repo, 'tests/cart.test.ts', lines(3)); commit(card.repo, 'tests');
    await card.run(cwd => put(cwd, 'src/more.ts', lines(60))); await test(0);
    expect((await ask()).testReview).toMatchObject({ test: { cause: 'missing', lines: 60, state: 'passed' } });
    calls[0]!.answer(fits); await over();
    await card.run(cwd => put(cwd, 'tests/more.test.ts', lines(3)));
    // The test before the new work says nothing about it.
    expect((await ask()).testReview).toMatchObject({ test: { cause: 'asked', lines: null, state: null, script: null, output: null } });
  });

  it('keeps individual role levels even for one profile, checks inputs atomically and can return to inheritance', async () => {
    const { projectId, agentId } = card;
    const before = await checks.handle({ action: 'settings', projectId });
    const settings = { action: 'save' as const, projectId, revision: before.revision, settings: before.settings,
      reviewer: { agentId, model: 'gpt-design', effort: 'high' as const }, testReviewer: agentId };
    await expect(checks.handle({ ...settings, testLevel: { model: null, effort: 'invalid' as never } })).rejects.toThrow('Denkstufe');
    expect(await checks.handle({ action: 'settings', projectId })).toEqual(before);
    const saved = await checks.handle({ ...settings, testLevel: { model: 'gpt-code', effort: 'low' } });
    expect(saved).toMatchObject({ ownTestReviewer: true, reviewer: { model: 'gpt-design', effort: 'high' },
      testReviewer: { id: agentId, model: 'gpt-code', effort: 'low' } });
    await card.run(code);
    expect((await ask()).testReview!.reviewer).toMatchObject({ id: agentId, model: 'gpt-code', effort: 'low' });
    calls[0]!.answer(fits); await over();
    const linked = await checks.handle({ action: 'save', projectId, revision: saved.revision, settings: saved.settings, testReviewer: null });
    expect(linked.ownTestReviewer).toBe(false);
    expect(linked.testReviewer).toEqual(saved.reviewer);
  });

  it('may be somebody else than the design reviewer', async () => {
    const own = card.store.saveAgent({ name: 'Test reviewer', kind: 'codex', command: 'codex', args: [], model: 'gpt-own', enabled: true });
    chooseBoardReviewer(card.store, { projectId: card.projectId }, 'qa', own.id);
    expect((await checks.handle({ action: 'settings', projectId: card.projectId }))).toMatchObject({ reviewer: { id: card.agentId }, testReviewer: { id: own.id, model: null, effort: null } });
    await card.run(code);
    expect((await ask()).testReview!.reviewer).toMatchObject({ id: own.id, model: 'gpt-own' });
  });

  it('is not made up: without a reviewer or without anything to look at the reason is said', async () => {
    await card.run(cwd => put(cwd, 'README.md', 'text\n'));
    await expect(ask()).rejects.toThrow('Für eine Testprüfung fehlt etwas: kein geänderter Code und kein fehlgeschlagener Test.');
    // A test that passed says nothing about a text either. One that failed does.
    await test(0);
    await expect(ask()).rejects.toThrow('Für eine Testprüfung fehlt etwas: kein geänderter Code und kein fehlgeschlagener Test.');
    await test(1, 'README.md is too short');
    expect(await ask()).toMatchObject({ testReview: { state: 'running', files: [{ path: 'README.md' }] } });
    calls.at(-1)!.answer(fits); await over();
    expect(await read()).toMatchObject({ testReview: { state: 'done' } });
    await choose(null);
    await expect(ask()).rejects.toThrow('Wähle in den Projekteinstellungen, wer die Tests prüft.');
    await card.run(code);
    expect((await ask({ agentId: card.agentId })).testReview).toMatchObject({ state: 'running' });
    expect((await checks.handle({ action: 'settings', projectId: card.projectId }))).toMatchObject({ reviewer: null, testReviewer: { id: card.agentId } });
  });

  it('reads a failed test of a card that changed nothing', async () => {
    await card.run(() => {});
    await test(1, 'the server did not answer');
    expect(await ask()).toMatchObject({ testReview: { state: 'running', files: [], test: { cause: 'failed' } } });
    calls[0]!.answer(fits); await over();
    expect(await read()).toMatchObject({ testReview: { state: 'done', answer: fits } });
  });

  it('is nobody who could change something', async () => {
    const writer = card.store.saveAgent({ name: 'Builder', kind: 'custom', command: 'build', args: [], model: null, enabled: true });
    const { revision, settings } = await checks.handle({ action: 'settings', projectId: card.projectId });
    const refused = 'Dieser Agent lässt sich nicht auf reines Lesen begrenzen.';
    await expect(checks.handle({ action: 'save', projectId: card.projectId, revision, settings, testReviewer: writer.id })).rejects.toThrow(refused);
    await card.run(code);
    await expect(ask({ agentId: writer.id })).rejects.toThrow(refused);
    expect(await checks.handle({ action: 'settings', projectId: card.projectId })).toMatchObject({ revision, ownTestReviewer: false });
  });

  it('is stopped like any other review', async () => {
    await card.run(code); await ask();
    await checks.handle({ action: 'stop', projectId: card.projectId, cardId: card.cardId }); await over();
    expect((await read()).testReview).toMatchObject({ state: 'failed', problem: 'stopped' });
  });
});
