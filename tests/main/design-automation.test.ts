import { closeWorkflowRound } from '../../src/main/workflow-round-ledger';
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import type { DesignCheckSettings } from '../../src/shared/design-check';
import type { PageProblem, ReviewAnswer } from '../../src/shared/design-review';
import { CardTests } from '../../src/main/card-tests';
import type { CardStart } from '../../src/main/cli';
import { boardReviewData } from '../../src/main/board-reviews';
import { DesignAutomation, POINTS_GONE } from '../../src/main/design-automation';
import { DesignChecks } from '../../src/main/design-check';
import { saveDevEnvironmentProfile } from '../../src/main/dev-environment';
import type { DesignReviewInput } from '../../src/main/design-review-cli';
import { decideDesignGuide } from '../../src/main/design-guide';
import { DesignReviews } from '../../src/main/design-reviews';
import { deviceRunCount, setDeviceRunLimit } from '../../src/main/device-runs';
import { ReviewFailure } from '../../src/main/isolated-claude-review';
import { setProjectRunCapacity } from '../../src/main/parallel-runs';
import { pendingReview } from '../../src/main/pending-reviews';
import { phaseRules, setPhaseRules } from '../../src/main/phase-rules';
import { RobloxStudio, setProjectStudio } from '../../src/main/roblox-studio';
import { finishedCard, lines, put } from './finished-card';
import { studioStandIn } from './roblox-studio-stand-in';

vi.mock('../../src/main/cli', () => ({ resolveExecutable: (name: string) => '/trusted/bin/' + name, resolveAgentLauncher: () => null }));

const fits: ReviewAnswer = { verdict: 'fits', reason: 'Everything matches.', points: [] };
const improve: ReviewAnswer = { verdict: 'improve', reason: 'The price is hard to read.', points: [{ place: 'one.css', text: 'Use the text color.' }, { place: null, text: 'Show an empty state.' }] };
/** Three design files and more than 120 lines. */
const larger = (text = 'new') => (cwd: string) => ['one.css', 'two.css', 'three.css'].forEach(name => put(cwd, name, lines(50, text)));
const small = (cwd: string) => put(cwd, 'page.css', lines(12, 'new'));

let card: ReturnType<typeof finishedCard>;
let calls: { input: DesignReviewInput; answer: (value: ReviewAnswer) => void; fail: (reason: unknown) => void }[];
let starts: CardStart[];
let refuses: string;
/** Cards whose page was called, and when the calls end. */
let pages: string[];
let paged: Promise<PageProblem | null | void> | undefined;
let reviews: DesignReviews;
let automation: DesignAutomation;
let checks: DesignChecks;
const build = () => {
  const run = (input: DesignReviewInput) => new Promise<ReviewAnswer>((answer, reject) => {
    calls.push({ input, answer, fail: reject });
    input.signal.addEventListener('abort', () => reject(new ReviewFailure('stopped')), { once: true });
  });
  reviews = new DesignReviews(card.store, { run, every: 5, onFree: () => automation.advance(), pages: { wanted: (_project, approved) => approved !== null,
    take: async work => { pages.push(work.cardId); return await paged ?? null; } } });
  automation = new DesignAutomation(card.store, reviews, new CardTests(card.store), input => {
    if (refuses) throw new Error(refuses);
    starts.push(input);
    return card.begin({ card: input.cardId, own: input.useWorktree === true });
  });
  checks = new DesignChecks(card.store, reviews, automation);
};
const settings = async (change: Partial<DesignCheckSettings> = {}, agentId: string | null = card.agentId) => {
  const view = await checks.handle({ action: 'settings', projectId: card.projectId });
  return checks.handle({ action: 'save', projectId: card.projectId, revision: view.revision, settings: { ...view.settings, ...change }, reviewer: agentId ? { agentId, model: null, effort: null } : null });
};
const view = (cardId = card.cardId) => checks.handle({ action: 'card', projectId: card.projectId, cardId });
const pending = (cardId = card.cardId) => pendingReview(card.store.db, cardId);
/** The same two calls as in the app: before and after the routes hear about the end. */
const ended = (id: string) => { const session = card.store.session(id); automation.ending(session); automation.ended(session); };
const work = async (change: (cwd: string) => void, options: Parameters<typeof card.run>[1] = {}) => ended(await card.run(change, options));
const started = (count: number) => vi.waitFor(() => expect(calls).toHaveLength(count));
const quiet = (cardId = card.cardId) => vi.waitFor(() => expect(pending(cardId)).toBeNull());
const answered = async (value: ReviewAnswer) => { calls.at(-1)!.answer(value); await vi.waitFor(() => expect(card.store.db.prepare("SELECT 1 FROM design_reviews WHERE state = 'running'").get()).toBeUndefined()); };
const another = (title = 'Second') => card.store.createCard({ projectId: card.projectId, columnId: card.columnId, title }).id;
const assign = () => {
  const { revision } = boardReviewData(card.store.db, card.projectId, { action: 'list' }, true, null);
  boardReviewData(card.store.db, card.projectId, { action: 'assign', revision, role: 'design', cardIds: [card.cardId], required: false }, true, null);
};

beforeEach(async () => { card = finishedCard(); calls = []; starts = []; refuses = ''; pages = []; paged = undefined; build(); await settings(); });
afterEach(() => { reviews.dispose(); card.remove(); });

describe('a design review that starts by itself', () => {
  it('follows larger work and holds back whoever builds on the card until it has ended', async () => {
    await work(larger());
    expect(pending()).toBe('review');
    await started(1);
    expect(calls[0]!.input.agent.id).toBe(card.agentId);
    // Nobody clicked, so no language of the interface is known.
    expect(calls[0]!.input.prompt).toContain('in the language of the task');
    expect((await view()).review).toMatchObject({ state: 'running', origin: 'auto' });
    expect(pending()).toBe('review');
    await answered(fits);
    expect(pending()).toBeNull();
    expect((await view()).review).toMatchObject({ state: 'done', answer: fits, origin: 'auto' });
  });

  it.each<[string, () => Promise<unknown>]>([
    ['nobody was chosen as reviewer', async () => { await settings({}, null); await work(larger()); }],
    ['it is switched off', async () => { await settings({ mode: 'off' }); await work(larger()); }],
    ['the project only wants suggestions', async () => { await settings({ mode: 'suggest' }); await work(larger()); }],
    ['the change is small', () => work(small)],
    ['nothing visible changed', () => work(cwd => put(cwd, 'server.ts', lines(400)))],
    ['the person does not want it for this card', async () => { await checks.handle({ action: 'decline', projectId: card.projectId, cardId: card.cardId, declined: true }); await work(larger()); }],
    ['the run failed', () => work(larger(), { exit: 1 })],
    ['the project was paused', async () => { const id = await card.run(larger()); card.store.db.prepare('INSERT INTO project_run_pauses VALUES (?, ?)').run(card.projectId, new Date().toISOString()); ended(id); }],
    ['the card is archived', async () => { const id = await card.run(larger()); card.store.db.prepare('UPDATE cards SET archived_at = ? WHERE id = ?').run(new Date().toISOString(), card.cardId); ended(id); }],
    ['a work round allows only its own starts', async () => { card.store.db.prepare("INSERT INTO workflow_rounds (id, project_id, run_id, started_at, limits_json) VALUES ('r', ?, 'x', '2026-12-23', '{}')").run(card.projectId); await work(larger()); }],
    ['the folder also holds work of others', async () => { put(card.repo, 'one.css', 'someone else\n'); await work(larger(), { own: false }); }],
  ])('stays away when %s', async (_, prepare) => {
    await prepare();
    await quiet();
    expect(calls).toEqual([]);
    expect(card.store.db.prepare('SELECT 1 FROM design_reviews').all()).toEqual([]);
  });

  it('holds nobody back and takes no place where no review can follow', async () => {
    await settings({ mode: 'off' });
    await work(larger());
    expect([pending(), deviceRunCount(card.store.db)]).toEqual([null, 0]);
    await settings({ mode: null });
    const second = another();
    await checks.handle({ action: 'decline', projectId: card.projectId, cardId: second, declined: true });
    await work(larger(), { card: second });
    expect([pending(second), deviceRunCount(card.store.db)]).toEqual([null, 0]);
  });

  it.each<[string, () => Promise<unknown>]>([
    ['every change of the surface counts', () => settings({ mode: 'any' })],
    ['a person put the reviewer on the card', async () => assign()],
    ['the reviewer is on the card, although the project only wants suggestions', async () => { await settings({ mode: 'suggest' }); assign(); }],
    ['the card has the label for design', async () => { card.store.updateCard({ id: card.cardId, labels: ['Design'] }); }],
  ])('also follows small work when %s', async (_, prepare) => {
    await prepare();
    await work(small);
    await started(1);
  });

  it('only calls the page after small work, and asks no agent about it', async () => {
    const { fingerprint } = saveDevEnvironmentProfile(card.store, { projectId: card.projectId, executable: 'node', args: ['server.js', '--host=127.0.0.1', '--port={port}'], healthPath: '/', healthMarker: 'Shop ready' });
    await settings({ pages: fingerprint });
    let done!: () => void;
    paged = new Promise(resolve => { done = resolve; });
    await work(small);
    await vi.waitFor(() => expect(pages).toEqual([card.cardId]));
    expect(await view()).toMatchObject({ pages: 'running', review: null });
    expect(pending()).toBe('review');
    done();
    await quiet();
    expect(await view()).toMatchObject({ pages: null, review: null, next: null });
    // Nobody gets a review that could name the reason, so the card does.
    paged = Promise.resolve('preview');
    await work(cwd => put(cwd, 'page.css', lines(7)));
    await vi.waitFor(async () => expect(await view()).toMatchObject({ pages: 'preview', review: null }));
    paged = Promise.resolve(null);
    await work(cwd => put(cwd, 'page.css', lines(9)));
    await vi.waitFor(async () => expect(await view()).toMatchObject({ pages: null, review: null, next: null }));
    expect(pages).toHaveLength(3);
    // Work without anything visible needs no picture either.
    const second = another();
    await work(cwd => put(cwd, 'notes.txt', lines(3)), { card: second });
    await quiet(second);
    expect(pages).toHaveLength(3);
    expect(calls).toHaveLength(0);
  });

  it('checks a card once by itself, and again only where every change counts', async () => {
    await work(larger()); await started(1); await answered(fits);
    await settings({ mode: 'any' });
    await work(cwd => put(cwd, 'server.ts', lines(3))); await quiet();
    expect(calls).toHaveLength(1);
    await settings({ mode: 'larger' });
    await work(larger('newer')); await quiet();
    expect(calls).toHaveLength(1);
    await settings({ mode: 'any' });
    await work(cwd => put(cwd, 'server.ts', lines(6))); await started(2);
  });

  it('tries again after the next run when the first review had no answer', async () => {
    await work(larger()); await started(1);
    calls[0]!.fail(new ReviewFailure('timeout')); await quiet();
    await work(larger('newer')); await started(2);
  });

  it('ends without an answer when somebody goes on with the card, and looks at the newer work', async () => {
    await work(larger()); await started(1);
    const next = card.begin();
    await vi.waitFor(async () => expect((await view()).review).toMatchObject({ state: 'failed', problem: 'changed' }));
    ended(await card.finish(next, larger('newer')));
    await started(2);
    expect(pending()).toBe('review');
  });

  it('stops for the day at the limit of the project and says so', async () => {
    await settings({ perDay: 1 });
    const second = another(), third = another('Third');
    await work(larger()); await started(1); await answered(fits);
    await work(larger(), { card: second }); await quiet(second);
    expect(calls).toHaveLength(1);
    expect(await view(second)).toMatchObject({ next: 'limit', decision: { action: 'review' }, review: null });
    // A click still works and does not count.
    await checks.handle({ action: 'review', projectId: card.projectId, cardId: second, language: 'en' });
    await answered(fits);
    card.store.db.prepare("UPDATE design_reviews SET started_at = ? WHERE origin = 'auto'").run(new Date(Date.now() - 86_400_000).toISOString());
    await work(larger(), { card: third }); await started(3);
  });

  it('counts cards for the day, not the second look at one of them', async () => {
    await settings({ perDay: 2 });
    const second = another();
    await work(larger()); await started(1); await answered(improve);
    ended(await card.finish(card.store.latestSession(card.cardId)!, larger('better'), 0)); await started(2); await answered(fits);
    await work(larger(), { card: second }); await started(3);
  });

  it.each<[string, () => void]>([
    ['this device', () => { setDeviceRunLimit(card.store.db, 1); }],
    ['the project', () => { setProjectRunCapacity(card.store, { projectId: card.projectId, capacity: 1 }); }],
  ])('waits for a free place of %s and takes it before anybody else', async (_, limit) => {
    const other = card.begin({ card: another() });
    limit();
    await work(larger());
    expect(deviceRunCount(card.store.db)).toBe(1);
    expect(calls).toEqual([]);
    expect(await view()).toMatchObject({ next: 'review', review: null });
    expect(pending()).toBe('review');
    card.store.finishSession(other.id, 'exited', 0);
    automation.advance();
    await started(1);
    expect((await view()).next).toBeNull();
  });

  it('forgets what was waiting when the app closes', async () => {
    const other = card.begin({ card: another() });
    setDeviceRunLimit(card.store.db, 1);
    await work(larger());
    card.store.finishSession(other.id, 'exited', 0);
    reviews.dispose(); card.reopen(); build();
    automation.advance();
    expect(pending()).toBeNull();
    expect(await view()).toMatchObject({ next: null, decision: { action: 'review' } });
    expect(calls).toEqual([]);
  });

  it('leaves followers alone when a person started the review', async () => {
    await card.run(larger());
    await checks.handle({ action: 'review', projectId: card.projectId, cardId: card.cardId, language: 'en' });
    expect(pending()).toBeNull();
    expect((await view()).review).toMatchObject({ origin: 'person' });
  });
});

describe('points that the manager found', () => {
  const missing = [{ about: 'manager' as const, command: null, reason: 'Der Filter fehlt.', points: [{ place: null, text: 'Es gibt einen Filter.' }] }];
  it('go to the agent that built the card, and the design is looked at afterwards', async () => {
    await work(small);
    await quiet();
    expect(automation.takesPoints(card.cardId)).toBe(true);
    const run = automation.complete(card.cardId, missing);
    expect(starts).toEqual([{ cardId: card.cardId, agentId: run.agentId, mode: 'one-shot', useWorktree: true, rework: missing }]);
    expect(pending()).toBe('rework');
    expect(automation.takesPoints(card.cardId)).toBe(false);
    ended(await card.finish(run, larger(), 0)); await started(1);
    expect(pending()).toBe('review');
  });

  it('are refused while something else is due on the card or the queue takes results over unseen', async () => {
    await work(larger()); await started(1);
    expect(() => automation.complete(card.cardId, missing)).toThrow(POINTS_GONE);
    await answered(fits);
    refuses = 'Agent executable not found';
    expect(() => automation.complete(card.cardId, missing)).toThrow(refuses);
    // Nothing stays behind that would keep others waiting.
    expect(pending()).toBeNull();
    expect(automation.takesPoints(card.cardId)).toBe(true);
  });
});

describe('one round of corrections', () => {
  const checked = async (value: ReviewAnswer) => { await work(larger()); await started(1); await answered(value); };
  const corrected = async (change: (cwd: string) => void = larger('better'), exit = 0) => ended(await card.finish(card.store.latestSession(card.cardId)!, change, exit));

  it('does not recheck just earlier points when guidance changes during corrections', async () => {
    const { store, projectId } = card, key = { projectId, workspaceId: null };
    decideDesignGuide(store, { ...key, action: 'save', expectedRevision: 0, draft: { text: 'Square buttons only.', requestScreenshot: false } });
    decideDesignGuide(store, { ...key, action: 'approve', expectedRevision: 1 });
    await checked(improve);
    expect(pending()).toBe('rework');
    decideDesignGuide(store, { ...key, action: 'save', expectedRevision: 2, draft: { text: 'Round buttons only.', requestScreenshot: false } });
    decideDesignGuide(store, { ...key, action: 'approve', expectedRevision: 3 });
    await corrected();
    await quiet();
    expect(calls).toHaveLength(1);
    expect(await view()).toMatchObject({ next: null, correctable: [], review: { current: false, guidance: { rules: 2, current: false } } });
  });

  it('hands the points to the agent that built the card and then has only them looked at', async () => {
    card.store.updateCard({ id: card.cardId, nextStep: 'Add the filter' });
    await checked(improve);
    const [first] = card.store.db.prepare('SELECT agent_id FROM sessions WHERE card_id = ? ORDER BY rowid').pluck().all(card.cardId);
    expect(starts).toEqual([{ cardId: card.cardId, agentId: first, mode: 'one-shot', useWorktree: true, rework: [{ about: 'design', command: null, reason: improve.reason, points: improve.points }] }]);
    expect(pending()).toBe('rework');
    expect(await view()).toMatchObject({ next: 'rework', correctable: [], missing: 'running', review: { answer: improve, rework: 'running' } });
    await corrected(); await started(2);
    expect(pending()).toBe('review');
    const { prompt } = calls[1]!.input;
    expect(prompt).toContain('1. one.css: Use the text color.\n2. Show an empty state.');
    expect(prompt).toContain('Add nothing new');
    expect(prompt).not.toContain('Is it easy to read and to operate');
    await answered({ ...improve, points: improve.points.slice(1) });
    // One round, however it ends.
    expect(starts).toHaveLength(1);
    expect(pending()).toBeNull();
    expect((await view()).review).toMatchObject({ origin: 'auto', follows: true, rework: null, state: 'done' });
  });

  it.each<[string, ReviewAnswer, () => unknown]>([
    ['nothing was found', fits, () => {}],
    ['the reviewer could not tell', { verdict: 'unclear', reason: 'No picture.', points: [] }, () => {}],
    ['the person wants to be asked', improve, () => settings({ rework: 'ask' })],
    ['the column of the card only allows reading', improve, () => {
      const { projectId, columnId } = card, expected = phaseRules(card.store, columnId);
      setPhaseRules(card.store, { projectId, columnId, expected, rules: { ...expected, access: 'read-only' } });
    }],
    ['the queue takes over without a review of its own', improve, () => card.store.db.prepare("INSERT INTO project_queues (project_id, state, updated_at, auto_integrate_unreviewed) VALUES (?, 'off', '2026-12-23', 1)").run(card.projectId)],
    ['the project was paused meanwhile', improve, () => card.store.db.prepare('INSERT INTO project_run_pauses VALUES (?, ?)').run(card.projectId, new Date().toISOString())],
  ])('does not start when %s', async (_, value, prepare) => {
    await work(larger()); await started(1);
    await prepare();
    calls[0]!.answer(value);
    await quiet();
    expect(starts).toEqual([]);
  });

  it('does not touch a folder that also holds work of others', async () => {
    assign();
    put(card.repo, 'one.css', 'someone else\n');
    await work(larger(), { own: false }); await started(1); await answered(improve);
    expect(starts).toEqual([]);
    expect(pending()).toBeNull();
    // A person who knows the folder can still decide it.
    expect((await view()).correctable).toEqual(['design']);
  });

  it('starts on a click, and the second look follows by itself', async () => {
    await settings({ rework: 'ask' });
    await checked(improve);
    expect(await view()).toMatchObject({ next: null, correctable: ['design'] });
    const after = await checks.handle({ action: 'rework', projectId: card.projectId, cardId: card.cardId });
    expect(after).toMatchObject({ next: 'rework', correctable: [], review: { rework: 'running' } });
    await expect(checks.handle({ action: 'rework', projectId: card.projectId, cardId: card.cardId })).rejects.toThrow(POINTS_GONE);
    expect(starts).toHaveLength(1);
    await corrected(); await started(2);
    await answered(improve);
    // The person may ask for another round. Branchloom does not.
    expect(starts).toHaveLength(1);
    expect((await view()).correctable).toEqual(['design']);
  });

  it('cannot spend a new review or rework start when a bounded round closes between exit callbacks', async () => {
    const { store, cardId, projectId, columnId } = card;
    const flow = store.createWorkflow({ projectId, name: 'One step', cardIds: [cardId], steps: [
      { id: 'build', columnId, agentId: store.agents()[0]!.id, requireApproval: false, useWorktree: true }] });
    store.setWorkflowState(flow.id, 'running');
    const running = card.begin();
    store.ensureWorkflowProgress(flow.id, 0, [cardId]);
    store.beginWorkflowCard(flow.id, 0, cardId, running.id);
    store.db.prepare("INSERT INTO workflow_rounds (id, project_id, run_id, started_at, limits_json) VALUES ('r', ?, 'x', ?, ?)")
      .run(projectId, running.startedAt, JSON.stringify({ maxStarts: 1 }));
    store.db.prepare(`INSERT INTO workflow_round_attempts
      (activation_id, workflow_id, step_index, approved, started_at, session_id) VALUES ('r', ?, 0, 0, ?, ?)`)
      .run(flow.id, running.startedAt, running.id);
    await card.finish(running, larger());
    const session = store.session(running.id);
    automation.ending(session);
    store.finishWorkflowCard(session.id, true);
    store.advanceWorkflow(flow.id);
    closeWorkflowRound(store.db, 'r', 'complete');
    automation.ended(session);
    expect(pending()).toBeNull();
    expect(calls).toEqual([]);
    expect(starts).toEqual([]);
    await checks.handle({ action: 'review', projectId, cardId, language: 'en' });
    await answered(improve);
    expect(starts).toEqual([]);
    await checks.handle({ action: 'rework', projectId, cardId });
    expect(starts).toHaveLength(1);
  });

  it('also takes the points of a review a person started, but never by itself', async () => {
    await settings({ mode: 'suggest' });
    await work(larger());
    await checks.handle({ action: 'review', projectId: card.projectId, cardId: card.cardId, language: 'en' });
    await answered(improve);
    expect(starts).toEqual([]);
    await checks.handle({ action: 'rework', projectId: card.projectId, cardId: card.cardId });
    expect(starts).toHaveLength(1);
  });

  it('keeps the points and offers them again when the corrections fail', async () => {
    await checked(improve);
    await corrected(cwd => put(cwd, 'server.ts', lines(3)), 1);
    expect(pending()).toBeNull();
    expect(await view()).toMatchObject({ correctable: ['design'], review: { answer: improve, rework: 'failed' } });
    expect(calls).toHaveLength(1);
  });

  it('asks nobody again when the corrections changed nothing visible', async () => {
    await checked(improve);
    await corrected(cwd => put(cwd, 'server.ts', lines(3)));
    await quiet();
    expect(calls).toHaveLength(1);
    expect(await view()).toMatchObject({ correctable: [], review: { rework: 'done', current: true } });
  });

  it('keeps the points when the start is refused, and tells the reason after a click', async () => {
    refuses = 'Synthetic refusal';
    await checked(improve);
    expect(pending()).toBeNull();
    expect(await view()).toMatchObject({ next: null, correctable: ['design'], review: { rework: null } });
    await expect(checks.handle({ action: 'rework', projectId: card.projectId, cardId: card.cardId })).rejects.toThrow('Synthetic refusal');
    expect(pending()).toBeNull();
    expect((await view()).correctable).toEqual(['design']);
  });

  it('gives points up that no longer fit the card', async () => {
    await settings({ rework: 'ask' });
    await checked(improve);
    await work(larger('someone went on'));
    expect((await view()).correctable).toEqual([]);
    await expect(checks.handle({ action: 'rework', projectId: card.projectId, cardId: card.cardId })).rejects.toThrow(POINTS_GONE);
  });

  it('does not change work any more that was already taken over', async () => {
    await settings({ rework: 'ask' });
    await checked(improve);
    expect((await view()).correctable).toEqual(['design']);
    card.store.db.prepare(`INSERT INTO integration_items (project_id, card_id, repository_key, target_branch, source_head, target_head, card_fingerprint, state, created_at, updated_at)
      VALUES (?, ?, 'r', 'main', 'a', 'b', 'c', 'integrated', '2026-12-23', '2026-12-23')`).run(card.projectId, card.cardId);
    expect((await view()).correctable).toEqual([]);
  });

  it('waits for a place with the corrections too', async () => {
    await work(larger()); await started(1);
    const other = card.begin({ card: another() });
    setDeviceRunLimit(card.store.db, 1);
    await answered(improve);
    expect(starts).toEqual([]);
    expect(await view()).toMatchObject({ next: 'rework', review: { rework: null } });
    card.store.finishSession(other.id, 'exited', 0);
    automation.advance();
    expect(starts).toHaveLength(1);
  });

  it('waits with the corrections until Roblox Studio is free', async () => {
    const { db } = card.store, outside = studioStandIn([{ id: 'studio-1', name: 'Synthetic Garden', placeId: 4711, mode: 'Edit' }]);
    const studio = new RobloxStudio(db, { find: () => outside.command, onChange: () => automation.advance(), wanted: () => automation.waitsForStudio(), backups: '', settle: 0, pause: 20 });
    onTestFinished(() => studio.dispose());
    card.store.saveAgent({ ...card.store.agents()[0]!, kind: 'claude', command: 'claude', args: [] });
    setProjectStudio(db, { projectId: card.projectId, shared: false, place: { key: 'place:4711', name: 'Synthetic Garden' } });
    outside.change({ studios: [] });
    await work(larger()); await started(1);
    expect(automation.waitsForStudio()).toBe(false);
    await answered(improve);
    expect(starts).toEqual([]);
    expect(await view()).toMatchObject({ next: 'rework', review: { rework: null } });
    expect(automation.waitsForStudio()).toBe(true);
    outside.change({ studios: [{ id: 'studio-1', name: 'Synthetic Garden', placeId: 4711, mode: 'Edit' }] });
    await vi.waitFor(() => expect(starts).toHaveLength(1), { interval: 20 });
  });

  it('skips a run that only judged the code and starts like the step of the route did', async () => {
    const other = card.store.saveAgent({ name: 'Other', kind: 'codex', command: 'codex', args: [], model: null, enabled: true }).id;
    const flow = card.store.createWorkflow({ projectId: card.projectId, name: 'Route', cardIds: [card.cardId], steps: [
      { id: 'build', columnId: card.columnId, agentId: card.store.agents()[0]!.id, requireApproval: false, useWorktree: true, model: 'gpt-step', effort: 'high' },
      { id: 'judge', columnId: card.columnId, agentId: other, requireApproval: false, useWorktree: true, qualityReview: true }] });
    card.store.setWorkflowState(flow.id, 'running');
    const step = async (index: number, change: (cwd: string) => void) => {
      const id = await card.run(change);
      card.store.ensureWorkflowProgress(flow.id, index, [card.cardId]);
      card.store.db.prepare("UPDATE workflow_progress SET session_id = ?, state = 'complete' WHERE workflow_id = ? AND step_index = ?").run(id, flow.id, index);
      return id;
    };
    ended(await step(0, larger()));
    // Another agent of the route is still to come.
    expect(pending()).toBeNull();
    card.store.advanceWorkflow(flow.id);
    const last = await step(1, () => {});
    card.store.setWorkflowState(flow.id, 'done');
    ended(last); await started(1); await answered(improve);
    expect(starts).toMatchObject([{ agentId: card.store.agents()[0]!.id, overrides: { model: 'gpt-step', effort: 'high' } }]);
  });
});
