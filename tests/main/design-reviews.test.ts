import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PageProblem, ReviewAnswer } from '../../src/shared/design-review';
import { cardLinks } from '../../src/main/card-links';
import { PagePictures } from '../../src/main/page-pictures';
import { saveDevEnvironmentProfile } from '../../src/main/dev-environment';
import { DesignChecks } from '../../src/main/design-check';
import type { DesignReviewInput } from '../../src/main/design-review-cli';
import { DesignReviews, latestReview } from '../../src/main/design-reviews';
import { reviewMarks } from '../../src/main/review-marks';
import { decideDesignGuide } from '../../src/main/design-guide';
import { decideProjectStyle, setCardStyle } from '../../src/main/project-style';
import { DEVICE_FULL, deviceRunCount, setDeviceRunLimit } from '../../src/main/device-runs';
import { deviceRunOverview } from '../../src/main/device-run-overview';
import { ReviewFailure } from '../../src/main/isolated-claude-review';
import { boardReviewData } from '../../src/main/board-reviews';
import { finishedCard, lines, put } from './finished-card';

vi.mock('../../src/main/cli', () => ({ resolveExecutable: (name: string) => '/trusted/bin/' + name, resolveAgentLauncher: () => null }));

const improve: ReviewAnswer = { verdict: 'improve', reason: 'The price is hard to read.', points: [{ place: 'page.css', text: 'Use the text color.' }] };
let card: ReturnType<typeof finishedCard>;
let calls: { input: DesignReviewInput; answer: (value: ReviewAnswer) => void; fail: (reason: unknown) => void }[];
const run = (input: DesignReviewInput) => new Promise<ReviewAnswer>((answer, reject) => {
  const fail = (reason: unknown) => reject(reason);
  calls.push({ input, answer, fail });
  input.signal.addEventListener('abort', () => fail(new ReviewFailure('stopped')), { once: true });
});
let reviews: DesignReviews;
let checks: DesignChecks;
let free: number[];
const build = () => { reviews = new DesignReviews(card.store, { run, every: 5, onFree: () => { free.push(deviceRunCount(card.store.db)); } }); checks = new DesignChecks(card.store, reviews); };
const start = () => checks.handle({ action: 'review', projectId: card.projectId, cardId: card.cardId, language: 'en' });
const read = () => checks.handle({ action: 'card', projectId: card.projectId, cardId: card.cardId });
const latest = async () => (await read()).review;
const settled = () => vi.waitFor(async () => { const review = await latest(); if (!review || review.state === 'running') throw new Error('running'); return review; });
async function choose(agentId: string | null, model: string | null = null, effort: 'high' | null = null) {
  const { revision, settings } = await checks.handle({ action: 'settings', projectId: card.projectId });
  return checks.handle({ action: 'save', projectId: card.projectId, revision, settings, reviewer: agentId ? { agentId, model, effort } : null });
}
const changed = (cwd: string) => put(cwd, 'page.css', lines(12, 'new'));

beforeEach(async () => { card = finishedCard(); calls = []; free = []; build(); await choose(card.agentId); });
afterEach(() => { reviews.dispose(); card.remove(); });

describe('a design review on a finished card', () => {
  it('gives the reviewer the change and shows the answer, also after a restart', async () => {
    await card.run(changed);
    card.page(1440, 900);
    expect((await read()).review).toBeNull();
    const started = await start();
    expect(started.review).toMatchObject({ state: 'running', answer: null, problem: null, finishedAt: null, reviewer: { id: card.agentId, name: 'Synthetic reviewer', kind: 'codex' },
      files: [{ path: 'page.css', seen: 'whole' }], images: [{ name: 'page-1440x900.png', from: 'page' }] });
    const { input } = calls[0]!;
    expect(input.prompt).toContain('+new');
    expect(input.prompt).toContain('in English');
    expect(input.images.map(image => image.name)).toEqual(['page-1440x900.png']);
    expect(input.places).toEqual(['page.css', 'page-1440x900.png']);
    calls[0]!.answer(improve);
    expect(await settled()).toMatchObject({ state: 'done', answer: improve, current: true });
    card.reopen(); build();
    expect(await latest()).toMatchObject({ state: 'done', answer: improve, current: true, finishedAt: expect.any(String) });
    // Neither the pictures nor the change itself are stored a second time.
    expect(JSON.stringify(card.store.db.prepare('SELECT * FROM design_reviews').all())).not.toContain('+new');
  });

  it('retires old marks without a snapshot even when the last confirmed guidance was revoked', async () => {
    const { projectId, cardId, store } = card, key = { projectId, workspaceId: null };
    await card.run(changed);
    decideDesignGuide(store, { ...key, action: 'save', expectedRevision: 0, draft: { text: 'Square buttons only.', requestScreenshot: false } });
    decideDesignGuide(store, { ...key, action: 'approve', expectedRevision: 1 });
    await start();
    calls[0]!.answer(improve);
    await settled();
    expect(reviewMarks(store.db, projectId)).toMatchObject([{ cardId, verdict: 'improve' }]);
    store.db.prepare("UPDATE design_reviews SET reviewer_json = json_remove(reviewer_json, '$.basis')").run();
    decideDesignGuide(store, { ...key, action: 'revoke', expectedRevision: 2 });
    expect((await latest())?.current).toBe(false);
    expect(reviewMarks(store.db, projectId)).toEqual([]);
  });

  it('binds a result only to approved guidance, including the style actually used on this card', async () => {
    const { projectId, cardId, store } = card, key = { projectId, workspaceId: null };
    await card.run(changed);
    decideDesignGuide(store, { ...key, action: 'save', expectedRevision: 0, draft: { text: 'Square buttons only.', requestScreenshot: false } });
    decideDesignGuide(store, { ...key, action: 'approve', expectedRevision: 1 });
    decideProjectStyle(store, { projectId, action: 'useStyle', expectedRevision: 0,
      card: { summary: 'Paper and ink', colours: [], shapes: '', detail: '', avoid: '', examples: [] } });
    await start();
    expect(calls[0]!.input.prompt).toContain('Square buttons only.');
    expect(calls[0]!.input.prompt).toContain('Paper and ink');
    decideDesignGuide(store, { ...key, action:'save', expectedRevision:2, draft:{ text:'Round buttons only.', requestScreenshot:false } });
    calls[0]!.answer(improve);
    expect(await settled()).toMatchObject({ current:true, guidance:{ rules:2, style:1, current:true } });
    setCardStyle(store, cardId, false);
    expect(latestReview(store.db, cardId, 'design')).toMatchObject({ current:false, guidance:{ style:1, current:false } });
    setCardStyle(store, cardId, true);
    expect((await latest())?.current).toBe(true);
    decideDesignGuide(store, { ...key, action:'approve', expectedRevision:3 });
    expect(latestReview(store.db, cardId, 'design')).toMatchObject({ current:false, guidance:{ rules:2, current:false } });
    reviews.dispose();
    card.reopen(); build();
    expect(await latest()).toMatchObject({ current:false, guidance:{ rules:2, current:false } });
    await start();
    expect(calls[1]!.input.prompt).toContain('Round buttons only.');
    decideDesignGuide(card.store, { ...key, action:'revoke', expectedRevision:4 });
    calls[1]!.answer(improve);
    expect(await settled()).toMatchObject({ current:false, guidance:{ rules:4, current:false } });
    expect(JSON.stringify(card.store.db.prepare('SELECT reviewer_json FROM design_reviews').all())).not.toContain('buttons only.');
  });

  it('keeps the model that really ran, also when it came from the profile and changes later', async () => {
    const own = card.store.saveAgent({ name: 'Second reviewer', kind: 'codex', command: 'codex', args: [], model: 'gpt-own', enabled: true });
    await choose(own.id);
    await card.run(changed);
    expect((await start()).review!.reviewer).toMatchObject({ id: own.id, model: 'gpt-own', effort: null });
    calls[0]!.answer(improve);
    await settled();
    card.store.saveAgent({ ...own, model: 'gpt-later' });
    expect((await latest())!.reviewer.model).toBe('gpt-own');
  });

  it('puts the reviewer on the card, passes on what the person asked for and never approves anything', async () => {
    await card.run(changed);
    const data = () => boardReviewData(card.store.db, card.projectId, { action: 'list' }, true, null);
    await checks.handle({ action: 'decline', projectId: card.projectId, cardId: card.cardId, declined: true });
    expect((await start()).declined).toBe(false);
    expect(data().reviews).toMatchObject([{ role: 'design', required: false, status: 'ready' }]);
    calls[0]!.answer({ verdict: 'fits', reason: 'Everything matches.', points: [] });
    await settled();
    expect(data().reviews).toMatchObject([{ status: 'ready' }]);
    const { revision, reviews: [row] } = data();
    boardReviewData(card.store.db, card.projectId, { action: 'update', revision, id: row!.id, instruction: 'Look at the empty cart.', required: false }, true, null);
    await start();
    expect(calls[1]!.input.prompt).toContain('Look at the empty cart.');
    expect(data().reviews).toHaveLength(1);
  });

  it('uses the model and level that were chosen for reviews', async () => {
    const view = await choose(card.agentId, 'gpt-review', 'high');
    expect(view.reviewer).toMatchObject({ id: card.agentId, model: 'gpt-review', effort: 'high' });
    await card.run(changed);
    expect((await start()).review!.reviewer).toMatchObject({ model: 'gpt-review', effort: 'high' });
    expect(calls[0]!.input).toMatchObject({ effort: 'high', agent: { id: card.agentId, model: 'gpt-review' } });
  });

  it('says that the design has changed since, but not because of a commit', async () => {
    await card.run(changed);
    await start(); calls[0]!.answer(improve); await settled();
    put(card.folder(), 'server.ts', lines(4));
    expect((await latest())!.current).toBe(true);
    put(card.folder(), 'page.css', lines(12, 'newer'));
    expect((await latest())!.current).toBe(false);
  });

  it('starts once, even when somebody clicks twice', async () => {
    await card.run(changed);
    await Promise.all([start(), start()]);
    await start();
    expect(calls).toHaveLength(1);
    expect(deviceRunCount(card.store.db)).toBe(1);
  });

  it.each<[string, string, () => Promise<unknown>]>([
    ['nobody was chosen', 'Wähle in den Projekteinstellungen, wer das Design prüft.', async () => { await card.run(changed); await choose(null); }],
    ['no agent has worked', 'Auf dieser Karte hat noch kein Agent gearbeitet.', async () => {}],
    ['nothing visible changed', 'Für eine Designprüfung fehlt etwas Sichtbares: keine Designdatei geändert, kein Bild vorhanden.', () => card.run(cwd => put(cwd, 'server.ts', lines(3)))],
    ['the project is paused', 'Projekt ist sicher angehalten.', async () => { await card.run(changed); card.store.db.prepare('INSERT INTO project_run_pauses VALUES (?, ?)').run(card.projectId, new Date().toISOString()); }],
    ['the card is archived', 'Archivierte Karte zuerst wiederherstellen.', async () => { await card.run(changed); card.store.db.prepare('UPDATE cards SET archived_at = ? WHERE id = ?').run(new Date().toISOString(), card.cardId); }],
    ['an agent works on the card', 'Auf dieser Karte arbeitet gerade ein Agent.', async () => { await card.run(changed); card.store.createSession({ cardId: card.cardId, agentId: card.agentId, worktreePath: card.folder() }); }],
    ['a key is in the text of the card', 'Modellübergabe gesperrt', async () => { await card.run(changed); card.store.updateCard({ id: card.cardId, description: 'ghp_' + 'a1B2'.repeat(9) }); }],
  ])('refuses when %s and leaves no trace', async (_, message, prepare) => {
    await prepare();
    await expect(start()).rejects.toThrow(message);
    expect(calls).toEqual([]);
    expect(deviceRunCount(card.store.db)).toBe(Number(message.startsWith('Auf dieser Karte arbeitet')));
    expect(card.store.db.prepare('SELECT 1 FROM design_reviews UNION SELECT 1 FROM board_reviews').all()).toEqual([]);
  });

  it('takes a place on this device, shows it there and gives it back', async () => {
    await card.run(changed);
    setDeviceRunLimit(card.store.db, 1);
    await start();
    expect(deviceRunCount(card.store.db)).toBe(1);
    expect(deviceRunOverview(card.store)).toMatchObject({ occupied: 1, running: [{ kind: 'review', cardId: card.cardId, title: 'Shop page', projectName: 'Synthetic', agentName: 'Synthetic reviewer', stopping: false }] });
    const second = card.store.createCard({ projectId: card.projectId, columnId: card.columnId, title: 'Second' }).id;
    await card.run(cwd => put(cwd, 'other.css', lines(3)), { card: second });
    await expect(checks.handle({ action: 'review', projectId: card.projectId, cardId: second, language: 'en' })).rejects.toThrow(DEVICE_FULL);
    calls[0]!.answer(improve); await settled();
    expect(deviceRunCount(card.store.db)).toBe(0);
    // Whatever waits for a place is told, and only then.
    expect(free).toEqual([0]);
    await checks.handle({ action: 'review', projectId: card.projectId, cardId: second, language: 'en' });
    expect(calls).toHaveLength(2);
  });

  it.each<[string, unknown, string]>([
    ['timeout', new ReviewFailure('timeout'), 'timeout'], ['an unusable answer', new ReviewFailure('answer'), 'answer'],
    ['an unexpected error', new Error('private path /home/somebody'), 'failed'],
  ])('keeps only the kind of the problem after %s', async (_, reason, problem) => {
    await card.run(changed);
    await start(); calls[0]!.fail(reason);
    expect(await settled()).toMatchObject({ state: 'failed', problem, answer: null });
    expect(JSON.stringify(card.store.db.prepare('SELECT * FROM design_reviews').all())).not.toContain('/home/somebody');
    expect(deviceRunCount(card.store.db)).toBe(0);
  });

  it('stops on request and can start again', async () => {
    await card.run(changed);
    await start();
    await checks.handle({ action: 'stop', projectId: card.projectId, cardId: card.cardId });
    expect(calls[0]!.input.signal.aborted).toBe(true);
    expect(await settled()).toMatchObject({ state: 'failed', problem: 'stopped' });
    await start(); calls[1]!.answer(improve);
    expect(await settled()).toMatchObject({ state: 'done' });
  });

  it.each<[string, string, () => unknown]>([
    ['another agent starts on the card', 'changed', () => card.store.createSession({ cardId: card.cardId, agentId: card.agentId, worktreePath: card.folder() })],
    ['the card is archived', 'stopped', () => card.store.db.prepare('UPDATE cards SET archived_at = ? WHERE id = ?').run(new Date().toISOString(), card.cardId)],
    ['the project is paused', 'stopped', () => card.store.db.prepare('INSERT INTO project_run_pauses VALUES (?, ?)').run(card.projectId, new Date().toISOString())],
    ['the profile changes', 'stopped', () => reviews.cancelReviewer(card.agentId)],
    ['the project is cancelled', 'stopped', () => reviews.cancelProject(card.projectId)],
  ])('stops by itself when %s', async (_, problem, event) => {
    await card.run(changed);
    await start();
    event();
    await vi.waitFor(() => expect(card.store.db.prepare('SELECT state, problem FROM design_reviews').get()).toEqual({ state: 'failed', problem }));
  });

  it('knows after a crash that the review was interrupted', async () => {
    await card.run(changed);
    await start();
    card.reopen(); build();
    expect(await latest()).toMatchObject({ state: 'failed', problem: 'interrupted' });
  });

  it('keeps no answer that arrives after the app was closed', async () => {
    await card.run(changed);
    await start();
    reviews.dispose();
    expect(calls[0]!.input.signal.aborted).toBe(true);
    await expect(start()).rejects.toThrow();
    expect(calls).toHaveLength(1);
  });

  it('names the state of every card for the board', async () => {
    const list = () => checks.handle({ action: 'reviews', projectId: card.projectId });
    await card.run(changed);
    expect(await list()).toEqual([]);
    await start();
    expect(await list()).toEqual([{ cardId: card.cardId, kind: 'design', state: 'running', verdict: null, points: 0 }]);
    calls[0]!.answer(improve); await settled();
    expect(await list()).toEqual([{ cardId: card.cardId, kind: 'design', state: 'done', verdict: 'improve', points: 1 }]);
    // The next run makes the answer old. The card itself still shows it.
    await card.run(cwd => put(cwd, 'page.css', lines(12, 'newer')));
    expect(await list()).toEqual([]);
    expect(await latest()).toMatchObject({ state: 'done', current: false });
  });

  it('keeps the last ten reviews', async () => {
    await card.run(changed);
    // Keep all twelve real starts. Wait for the writer instead of running another Git inspection
    // on every poll, and never reach into the next test's fixture if this one times out.
    const { projectId, cardId, store } = card, service = reviews, requests = calls;
    const { reviewer, settings } = await checks.handle({ action: 'settings', projectId });
    const ids: string[] = [];
    for (let index = 0; index < 12; index++) {
      const { promise, resolve } = Promise.withResolvers<string | null>();
      await service.start({ projectId, cardId, reviewer: reviewer!, rules: settings.rules, language: 'en', ended: resolve });
      requests[index]!.answer({ ...improve, reason: 'Round ' + index });
      const id = await promise;
      expect(id).toBeTruthy();
      ids.push(id!);
    }
    const kept = store.db.prepare("SELECT id FROM design_reviews WHERE card_id = ? AND state = 'done' ORDER BY rowid").pluck().all(cardId);
    expect(kept).toEqual(ids.slice(-10));
    expect(store.db.prepare('SELECT count(*) FROM design_reviews').pluck().get()).toBe(10);
    expect((await latest())!.answer!.reason).toBe('Round 11');
  }, 60_000);

  it('does not keep a card from being deleted for good', () => {
    const idle = card.store.createCard({ projectId: card.projectId, columnId: card.columnId, title: 'Idle' }).id;
    card.store.db.prepare("INSERT INTO design_reviews (id, card_id, project_id, state, started_at, reviewer_json, files_json, images_json) VALUES ('r', ?, ?, 'failed', '2026-12-23', '{}', '[]', '[]')").run(idle, card.projectId);
    expect(cardLinks(card.store.db, card.projectId, idle, true).other).toBe(false);
    card.store.db.prepare('DELETE FROM cards WHERE id = ?').run(idle);
    expect(card.store.db.prepare('SELECT count(*) FROM design_reviews').pluck().get()).toBe(0);
  });
});

describe('the page before a review', () => {
  const profile = (marker = 'Shop ready') => saveDevEnvironmentProfile(card.store, { projectId: card.projectId, executable: 'node', args: ['server.js', '--host=127.0.0.1', '--port={port}'], healthPath: '/', healthMarker: marker }).fingerprint;
  let taken: { done: (problem?: PageProblem | null) => void; signal: AbortSignal }[];
  const approve = async (pages: string | null) => {
    const { revision, settings } = await checks.handle({ action: 'settings', projectId: card.projectId });
    return checks.handle({ action: 'save', projectId: card.projectId, revision, settings: { ...settings, pages } });
  };
  const called = (count = 1) => vi.waitFor(() => expect(calls).toHaveLength(count));
  beforeEach(() => {
    taken = [];
    reviews.dispose();
    reviews = new DesignReviews(card.store, { run, every: 5, pages: { wanted: (projectId, approved) => new PagePictures(card.store, {} as never).wanted(projectId, approved),
      take: (_work, _approved, signal) => new Promise(resolve => {
        taken.push({ signal, done: (problem = null) => resolve(problem) });
        signal.addEventListener('abort', () => resolve(null), { once: true });
      }) } });
    checks = new DesignChecks(card.store, reviews);
  });

  it('calls it in three sizes, says so and shows the reviewer the new pictures', async () => {
    const view = await approve(profile());
    expect(view.pages).toMatchObject({ state: 'on', preview: { command: 'node server.js --host=127.0.0.1 --port={port}' } });
    await card.run(changed);
    const started = await start();
    expect(started).toMatchObject({ pages: 'running', images: [], review: { state: 'running', images: [] } });
    expect(calls).toHaveLength(0);
    expect(await checks.handle({ action: 'reviews', projectId: card.projectId })).toMatchObject([{ cardId: card.cardId, state: 'running', pages: true }]);
    card.page(1280, 800, { minutes: 0 }); card.page(390, 844, { minutes: 0 });
    taken[0]!.done();
    await called();
    expect(calls[0]!.input.images.map(image => image.name)).toEqual(['page-390x844.png', 'page-1280x800.png']);
    expect(calls[0]!.input.prompt).toContain('page-390x844.png');
    expect(calls[0]!.input.places).toEqual(['page.css', 'page-390x844.png', 'page-1280x800.png']);
    const now = await read();
    expect(now).toMatchObject({ pages: null, review: { page: null, images: [{ width: 390, report: expect.any(String) }, { width: 1280 }] } });
    expect(now.images).toEqual(now.review!.images);
    expect((await checks.handle({ action: 'reviews', projectId: card.projectId }))[0]).not.toHaveProperty('pages');
    calls[0]!.answer(improve);
    await settled();
    // Pictures from before the latest work would show something else than what is there now.
    await new Promise(resolve => setTimeout(resolve, 5));
    await card.run(cwd => put(cwd, 'page.css', lines(4)));
    expect(await read()).toMatchObject({ images: [], review: { images: [{ width: 390 }, { width: 1280 }] } });
  });

  it('goes on without a picture and keeps the reason', async () => {
    await approve(profile());
    await card.run(changed);
    await start();
    taken[0]!.done('preview');
    await called();
    expect(calls[0]!.input.prompt).toContain('There is no picture');
    calls[0]!.answer(improve);
    expect(await settled()).toMatchObject({ page: 'preview', images: [], answer: improve });
  });

  it('asks nobody when neither a file nor a picture is there', async () => {
    await approve(profile());
    await card.run(cwd => put(cwd, 'server.js', lines(5)));
    await start();
    taken[0]!.done('preview');
    expect(await settled()).toMatchObject({ state: 'failed', problem: 'nothing', page: 'preview' });
    expect(calls).toHaveLength(0);
  });

  it('can be stopped, and new work on the card ends it', async () => {
    await approve(profile());
    await card.run(changed);
    await start();
    await checks.handle({ action: 'stop', projectId: card.projectId, cardId: card.cardId });
    expect(await settled()).toMatchObject({ problem: 'stopped' });
    await start();
    card.begin();
    await vi.waitFor(() => expect(taken[1]!.signal.aborted).toBe(true));
    expect(calls).toHaveLength(0);
    expect(deviceRunCount(card.store.db)).toBe(1);
  });

  it('calls nothing without an approval of this preview', async () => {
    const first = profile();
    await approve(first);
    const other = profile('Other marker');
    expect((await checks.handle({ action: 'settings', projectId: card.projectId })).pages.state).toBe('changed');
    // An old approval may stay while something else is saved. A made up one is refused.
    expect((await approve(first)).pages.state).toBe('changed');
    await expect(approve('f'.repeat(64))).rejects.toThrow('Die Vorschau wurde inzwischen geändert.');
    expect((await approve(other)).pages.state).toBe('on');
    await approve(null);
    await card.run(changed);
    await start();
    await called();
    expect(taken).toHaveLength(0);
  });
});

describe('who may review', () => {
  it('offers Codex and Claude Code, and nobody whose limits are unknown', async () => {
    const add = (name: string, kind: 'claude' | 'gemini' | 'codex', args: string[] = []) => card.store.saveAgent({ name, kind, command: kind, args, model: null, enabled: true }).id;
    const claude = add('Claude Code review', 'claude');
    add('Gemini', 'gemini'); const free = add('Codex with options', 'codex', ['--full-auto']);
    const view = await choose(claude, 'claude-test');
    expect(view.reviewer).toMatchObject({ id: claude, kind: 'claude', model: 'claude-test' });
    expect(view.reviewers.map(item => item.id)).toEqual(expect.arrayContaining([card.agentId, claude]));
    expect(view.reviewers.map(item => item.name)).not.toEqual(expect.arrayContaining(['Gemini']));
    await expect(choose(free)).rejects.toThrow('Dieser Agent lässt sich nicht auf reines Lesen begrenzen.');
    await expect(choose(claude, '--tools')).rejects.toThrow();
    await card.run(changed);
    await start();
    expect(calls[0]!.input.agent).toMatchObject({ id: claude, kind: 'claude' });
  });

  it('makes the agent named with the start the reviewer of the project', async () => {
    await choose(null);
    await card.run(changed);
    expect(await read()).toMatchObject({ reviewer: null, reviewers: expect.arrayContaining([expect.objectContaining({ id: card.agentId })]) });
    await checks.handle({ action: 'review', projectId: card.projectId, cardId: card.cardId, language: 'de', agentId: card.agentId });
    expect(calls[0]!.input.prompt).toContain('in German');
    expect((await read()).reviewer).toMatchObject({ id: card.agentId });
    // The same name again keeps the chosen level.
    await choose(card.agentId, 'gpt-review', 'high');
    await checks.handle({ action: 'review', projectId: card.projectId, cardId: card.cardId, language: 'de', agentId: card.agentId });
    expect((await read()).reviewer).toMatchObject({ model: 'gpt-review', effort: 'high' });
  });

  it('forgets model and level when somebody else is chosen elsewhere', async () => {
    await choose(card.agentId, 'gpt-review', 'high');
    const other = card.store.saveAgent({ name: 'Second reviewer', kind: 'codex', command: 'codex', args: [], model: 'gpt-own', enabled: true }).id;
    card.store.db.prepare("UPDATE device_review_agents SET agent_id = ? WHERE role = 'design'").run(other);
    expect((await checks.handle({ action: 'settings', projectId: card.projectId })).reviewer).toMatchObject({ id: other, model: null, effort: null });
  });
});
