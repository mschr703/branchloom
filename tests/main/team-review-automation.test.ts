import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it, onTestFinished, vi } from 'vitest';
import { chooseBoardReviewer } from '../../src/main/board-review-service';
import { setClaudeCommands } from '../../src/main/claude-commands';
import { holdMemberRun, setDeviceRunLimit } from '../../src/main/device-runs';
import { RobloxStudio, setProjectStudio } from '../../src/main/roblox-studio';
import type { ReviewAnswer } from '../../src/shared/design-review';
import { commit, git, lines, put } from './finished-card';
import { studioStandIn } from './roblox-studio-stand-in';
import { teamReviewFixture } from './team-review-fixture';
import type { TeamWho } from './team-run-fixture';

vi.mock('../../src/main/cli', async original => ({ ...await original<typeof import('../../src/main/cli')>(), resolveExecutable: (name: string) => '/trusted/bin/' + name, resolveAgentLauncher: (executable: string) => ({ executable, prefixArgs: [] }) }));

const improve: ReviewAnswer = { verdict: 'improve', reason: 'The stops are hard to read.', points: [{ place: 'src/stops.css', text: 'Use the text color.' }] };
const untested: ReviewAnswer = { verdict: 'improve', reason: 'Nothing proves the route.', points: [{ place: 'src/route.ts', text: 'Add a test for an empty route.' }] };
const fits: ReviewAnswer = { verdict: 'fits', reason: 'Clear now.', points: [] };
const larger = (cwd: string) => { for (const name of ['stops', 'map', 'route']) put(cwd, `src/${name}.css`, lines(45, 'new')); };
const code = (cwd: string) => put(cwd, 'src/route.ts', lines(200, 'export const stop = 1;'));

type Fixture = Awaited<ReturnType<typeof teamReviewFixture>>;
async function fixture(reviewer: 'design' | 'qa' | null = 'design', later = 30) {
  const f = await teamReviewFixture('editor', { every: 10, later });
  if (reviewer) chooseBoardReviewer(f.own(), { projectId: f.projectId, team: f.scope.team }, reviewer, f.agent.id);
  return f;
}
const asked = (f: Fixture, count: number) => vi.waitFor(() => { if (f.calls.length !== count) throw new Error(`${f.calls.length} reviews`); return f.calls[count - 1]!; }, { interval: 10 });
const launched = (f: Fixture, count = 1) => vi.waitFor(() => { if (f.launches.length !== count) throw new Error(`${f.launches.length} corrections`); return f.launches[count - 1]!; }, { interval: 10 });
/** Nothing waits and nothing runs any more. */
const quiet = async (f: Fixture) => {
  await vi.waitFor(() => { if (f.automation().busy(f.card.id)) throw new Error('busy'); }, { interval: 10 });
  await new Promise(resolve => setTimeout(resolve, 60));
};
const owner = (f: Fixture) => f.scoped({ member: f.owner.owner } as TeamWho);
const plan = async (f: Fixture, role: 'design' | 'qa') => {
  const board = await f.client().boardReviews(owner(f), { action: 'list' });
  await f.client().boardReviews(owner(f), { action: 'assign', revision: board.revision, role, cardIds: [f.card.id], required: false, instruction: '' });
};

it('reviews larger design work by itself, hands the points over once and looks again', async () => {
  const f = await fixture(), run = await f.work(larger);
  f.ended(run, { model: 'large', effort: 'high' });
  const first = await asked(f, 1);
  expect(await f.read()).toMatchObject({ next: null, reviews: [{ kind: 'design', state: 'running', origin: 'auto', follows: false, rework: null }] });
  first.answer(improve);
  const { start, rework } = await launched(f);
  expect(start).toMatchObject({ agentId: f.builder.id, model: 'large', effort: 'high', cardId: f.card.id, expectedRevision: f.revision() });
  expect(rework.points).toEqual([{ about: 'design', command: null, reason: improve.reason, points: improve.points }]);
  const second = await asked(f, 2);
  // The reviewer only looks whether the points are settled, and the new run holds the whole work.
  expect(second.input.prompt).toContain('An earlier review named the points');
  expect(second.input.prompt).toContain('Use the text color.');
  expect(second.input.prompt).toContain('+corrected');
  expect([...second.input.places].sort()).toEqual(['src/map.css', 'src/route.css', 'src/stops.css']);
  second.answer(improve);
  await quiet(f);
  expect(f.launches).toHaveLength(1);
  expect(f.calls).toHaveLength(2);
  // There is never a second round by itself. A person can still ask for one.
  expect(await f.read()).toMatchObject({ next: null, correctable: ['design'], reviews: [{ origin: 'auto', follows: true, verdict: 'improve', current: true }] });
  expect(await f.client(f.admin).cardReviews({ ...f.scoped(f.admin), cardId: f.card.id })).toMatchObject([{ origin: 'auto', follows: true, answer: { verdict: 'improve' } }]);
});

it('says on the card that the agent works on the points', async () => {
  const f = await fixture(), run = await f.work(larger);
  f.agentDoes("while (!fs.existsSync(require('node:path').join(__dirname, 'go'))) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20);");
  f.ended(run);
  (await asked(f, 1)).answer(improve);
  await vi.waitFor(async () => expect(await f.read()).toMatchObject({ missing: 'running', next: null, correctable: [], reviews: [{ verdict: 'improve', rework: 'running' }] }), { interval: 30 });
  put(join(f.own().worktreeBase, '..'), '../go', '');
  await quiet(f);
  // The agent changed nothing, so a second look would only repeat the first one.
  expect(f.calls).toHaveLength(1);
  expect(await f.read()).toMatchObject({ correctable: [], reviews: [{ verdict: 'improve', rework: 'done', current: true }] });
});

it('lets one run correct what both reviewers found', async () => {
  const f = await fixture(), run = await f.work(cwd => { larger(cwd); code(cwd); });
  f.ended(run);
  const tests = await asked(f, 1);
  expect(tests.input.prompt).toContain('touches no test file');
  tests.answer(untested);
  (await asked(f, 2)).answer(improve);
  const { rework } = await launched(f);
  expect(rework.points.map(item => item.about)).toEqual(['missing', 'design']);
  (await asked(f, 3)).answer(fits);
  await quiet(f);
  expect(f.calls).toHaveLength(3);
  expect(f.launches).toHaveLength(1);
});

it('looks at much new code without tests, and leaves it at that when the tests are fine', async () => {
  const f = await fixture('qa'), run = await f.work(code);
  f.ended(run);
  (await asked(f, 1)).answer(fits);
  await quiet(f);
  expect(f.launches).toEqual([]);
  expect(await f.read()).toMatchObject({ reviews: [{ kind: 'test', origin: 'auto', test: { cause: 'missing', lines: 200 } }] });
});

it.each<[string, Parameters<Fixture['settle']>[0], ((f: Fixture) => unknown) | null, (cwd: string) => void]>([
  ['the work is small', {}, null, cwd => put(cwd, 'src/stops.css', lines(12, 'new'))],
  ['the design review is off, even for a card with a reviewer', { mode: 'off' }, f => plan(f, 'design'), larger],
  ['it is only suggested', { mode: 'suggest' }, null, larger],
  ['the look at the tests is off, even for a card with a reviewer', { testReview: 'off' }, f => plan(f, 'qa'), code],
  ['the project is paused', {}, f => f.store.db.prepare('INSERT INTO project_run_pauses VALUES (?, ?)').run(f.projectId, new Date().toISOString()), larger],
  ['the reviewer cannot be used any more', {}, f => f.own().saveAgent({ ...f.agent, enabled: false }), larger],
])('starts nothing by itself when %s', async (_name, settings, prepare, change) => {
  const f = await fixture(), run = await f.work(change);
  await f.settle(settings);
  await prepare?.(f);
  f.ended(run);
  await quiet(f);
  expect(f.calls).toEqual([]);
  expect(f.launches).toEqual([]);
});

it.each<[string, Parameters<Fixture['ended']>[1]]>([
  ['failed', { state: 'failed' }],
  ['is not confirmed by the team server', { reportConfirmed: false }],
  ['was one step of a workflow', { workflowStep: { planId: randomUUID(), planRevision: 1, step: 1, stepRevision: 1, cardId: randomUUID(), cardRevision: 0, role: null, instruction: '' } }],
])('does not follow a run that %s', async (_name, more) => {
  const f = await fixture(), run = await f.work(larger);
  f.ended(run, more);
  expect(f.automation().busy(f.card.id)).toBe(false);
});

it('starts nothing while nobody is chosen to review', async () => {
  const f = await fixture(null), run = await f.work(larger);
  f.ended(run);
  expect(f.automation().busy(f.card.id)).toBe(false);
  expect(await f.settle({})).toMatchObject({ mode: 'suggest', reviewer: null, settings: { mode: null, testReview: 'any', rework: 'once', perDay: 10 } });
});

it.each<[string, (f: Fixture) => unknown]>([
  ['a planned reviewer', f => plan(f, 'design')],
  ['the label Design', f => f.store.updateCard({ id: f.card.id, labels: ['Design'] })],
])('reviews small work of a card with %s, also when reviews are only suggested', async (_name, prepare) => {
  const f = await fixture();
  await prepare(f);
  await f.settle({ mode: 'suggest' });
  f.ended(await f.work());
  (await asked(f, 1)).answer(fits);
  await quiet(f);
});

it('reviews every change of the design once somebody wants that, but the same card only once otherwise', async () => {
  const f = await fixture();
  f.ended(await f.work(larger));
  (await asked(f, 1)).answer(fits);
  await quiet(f);
  f.ended(await f.work(cwd => { larger(cwd); put(cwd, 'src/more.css', lines(5)); }));
  await quiet(f);
  expect(f.calls).toHaveLength(1);
  await f.settle({ mode: 'any' });
  f.ended(await f.work());
  (await asked(f, 2)).answer(fits);
  await quiet(f);
});

it('stops at the number for the day and says so', async () => {
  const f = await fixture();
  await f.settle({ perDay: 1, mode: 'any' });
  f.ended(await f.work(larger));
  (await asked(f, 1)).answer(improve);
  // The second look belongs to the first one.
  (await asked(f, 2)).answer(fits);
  await quiet(f);
  f.ended(await f.work(cwd => { larger(cwd); put(cwd, 'src/more.css', lines(5)); }));
  await quiet(f);
  expect(f.calls).toHaveLength(2);
  expect(await f.read()).toMatchObject({ next: 'limit' });
  // A click always works.
  await f.review();
  expect(f.calls).toHaveLength(3);
});

it('reviews work that others are part of when a reviewer is planned, and leaves the points to a person', async () => {
  const f = await fixture();
  await plan(f, 'design');
  f.ended(await f.work(mixed));
  (await asked(f, 1)).answer(improve);
  await quiet(f);
  expect(f.launches).toEqual([]);
  expect(await f.read()).toMatchObject({ mixed: true, correctable: ['design'], reviews: [{ origin: 'auto', rework: null }] });
});

it('counts only what started by itself today, and a second look not at all', async () => {
  const f = await fixture();
  await f.settle({ perDay: 1, mode: 'any', testReview: 'off' });
  await f.work();
  await f.review();
  (await asked(f, 1)).answer(fits);
  await f.settled();
  f.ended(await f.work(larger));
  (await asked(f, 2)).answer(improve);
  (await asked(f, 3)).answer(fits);
  await quiet(f);
  await f.settle({ perDay: 2 });
  f.ended(await f.work());
  (await asked(f, 4)).answer(fits);
  await quiet(f);
  f.own().db.prepare('UPDATE team_run_reviews SET started_at = ?').run(new Date(Date.now() - 26 * 3_600_000).toISOString());
  await f.settle({ perDay: 1 });
  f.ended(await f.work(larger));
  (await asked(f, 5)).answer(fits);
  await quiet(f);
});

it('looks at missing tests once for each card, and only within the number for the day', async () => {
  const f = await fixture();
  await f.settle({ perDay: 1 });
  f.ended(await f.work(larger));
  (await asked(f, 1)).answer(fits);
  await quiet(f);
  f.ended(await f.work(code));
  await quiet(f);
  expect(f.calls).toHaveLength(1);
  await f.settle({ perDay: 9 });
  f.ended(await f.work(code));
  (await asked(f, 2)).answer(fits);
  await quiet(f);
  f.ended(await f.work(cwd => { code(cwd); put(cwd, 'src/more.ts', lines(90, 'export const more = 1;')); }));
  await quiet(f);
  expect(f.calls).toHaveLength(2);
});

it('reads the tests of every size of change on a card with the reviewer for the function', async () => {
  const f = await fixture('qa');
  await plan(f, 'qa');
  f.ended(await f.work(cwd => put(cwd, 'src/route.ts', lines(4, 'export const stop = 1;'))));
  (await asked(f, 1)).answer(fits);
  await quiet(f);
  expect(await f.read()).toMatchObject({ reviews: [{ kind: 'test', origin: 'auto', test: { cause: 'asked' } }] });
});

it('still hands over what the look at the tests found when the design cannot be reviewed', async () => {
  const f = await fixture(), run = await f.work(cwd => { larger(cwd); code(cwd); });
  f.ended(run);
  const tests = await asked(f, 1), start = vi.spyOn(f.reviews(), 'start').mockRejectedValueOnce(new Error('Die Beschreibung dieser Karte ist geschützt.'));
  tests.answer(untested);
  const { rework } = await launched(f);
  expect(start.mock.calls[0]![0]).toMatchObject({ kind: 'design' });
  expect(rework.points.map(item => item.about)).toEqual(['missing']);
  await quiet(f);
});

it('starts nothing more once somebody has stopped what started by itself', async () => {
  const f = await fixture(), run = await f.work(cwd => { larger(cwd); code(cwd); });
  f.ended(run);
  await asked(f, 1);
  await f.ask({ action: 'stop' });
  await quiet(f);
  expect(f.calls).toHaveLength(1);
  expect(f.launches).toEqual([]);
  expect(await f.read()).toMatchObject({ next: null, reviews: [{ kind: 'test', state: 'failed', problem: 'stopped' }] });
});

it('goes on with the next step when the one that waits is switched off', async () => {
  const f = await fixture(), run = await f.work(cwd => { larger(cwd); code(cwd); });
  setDeviceRunLimit(f.own().db, 1);
  const release = holdMemberRun(f.own().db, { workspaceId: randomUUID(), projectId: randomUUID(), cardId: randomUUID() });
  f.ended(run);
  expect(await f.read()).toMatchObject({ next: 'test-review' });
  await f.settle({ testReview: 'off' });
  await vi.waitFor(async () => expect(await f.read()).toMatchObject({ next: 'review' }), { interval: 20 });
  release();
  const { input } = await asked(f, 1);
  expect(input.prompt).not.toContain('touches no test file');
  f.calls[0]!.answer(fits);
  await quiet(f);
});

it('does not try the corrections before a place is free', async () => {
  const f = await fixture(), run = await f.work(larger);
  f.ended(run);
  const first = await asked(f, 1);
  const release = holdMemberRun(f.own().db, { workspaceId: randomUUID(), projectId: randomUUID(), cardId: randomUUID() });
  setDeviceRunLimit(f.own().db, 1);
  first.answer(improve);
  await vi.waitFor(async () => expect(await f.read()).toMatchObject({ next: 'rework' }), { interval: 20 });
  await new Promise(resolve => setTimeout(resolve, 60));
  expect(f.launches).toEqual([]);
  release();
  await launched(f);
  (await asked(f, 2)).answer(fits);
  await quiet(f);
});

it('waits with the corrections until Roblox Studio is free', async () => {
  const f = await fixture(), run = await f.work(larger), { db } = f.own(), outside = studioStandIn([{ id: 'studio-1', name: 'Synthetic Garden', placeId: 4711, mode: 'Edit' }]);
  const studio = new RobloxStudio(db, { find: () => outside.command, onChange: () => f.automation().advance(), wanted: () => false, backups: '', settle: 0 });
  onTestFinished(() => studio.dispose());
  f.own().saveAgent({ ...f.own().agent(f.builder.id), kind: 'claude', args: f.builder.args.slice(0, 1) });
  setClaudeCommands(db, { projectId: f.projectId, shared: true, allowed: true });
  setProjectStudio(db, { projectId: f.projectId, shared: true, place: { key: 'place:4711', name: 'Synthetic Garden' } });
  await studio.look();
  studio.begin({ id: 'other', projectId: f.projectId, title: 'Tische' });
  f.ended(run);
  (await asked(f, 1)).answer(improve);
  await vi.waitFor(async () => expect(await f.read()).toMatchObject({ next: 'rework' }), { interval: 20 });
  await new Promise(resolve => setTimeout(resolve, 60));
  expect(f.launches).toEqual([]);
  await studio.finish('other');
  await launched(f);
  (await asked(f, 2)).answer(fits);
  await quiet(f);
});

it('waits for a free place on this device', async () => {
  const f = await fixture(), run = await f.work(larger);
  await f.settle({ testReview: 'off' });
  setDeviceRunLimit(f.own().db, 1);
  const release = holdMemberRun(f.own().db, { workspaceId: randomUUID(), projectId: randomUUID(), cardId: randomUUID() });
  f.ended(run);
  await new Promise(resolve => setTimeout(resolve, 60));
  expect(f.calls).toEqual([]);
  expect(await f.read()).toMatchObject({ next: 'review' });
  release();
  (await asked(f, 1)).answer(improve);
  await launched(f);
  (await asked(f, 2)).answer(fits);
  await quiet(f);
});

it('forgets what waits when it is switched off, when a person starts an agent or when Branchloom restarts', async () => {
  const f = await fixture(), run = await f.work(larger);
  await f.settle({ testReview: 'off' });
  setDeviceRunLimit(f.own().db, 1);
  const release = holdMemberRun(f.own().db, { workspaceId: randomUUID(), projectId: randomUUID(), cardId: randomUUID() });
  f.ended(run);
  expect(f.automation().busy(f.card.id)).toBe(true);
  f.automation().begins(f.card.id);
  expect(f.automation().busy(f.card.id)).toBe(false);
  f.ended(run);
  await f.settle({ mode: 'off' });
  expect(await f.read()).toMatchObject({ next: null });
  await f.settle({ mode: 'larger' });
  f.ended(run);
  release();
  f.restart();
  await quiet(f);
  expect(f.calls).toEqual([]);
  // The choices stay.
  expect(await f.settle({})).toMatchObject({ mode: 'larger', reviewer: { id: f.agent.id } });
});

it('tries again when the team server cannot be reached for a moment', async () => {
  const f = await fixture('design', 400), run = await f.work(larger);
  f.offline(true);
  f.ended(run);
  // It is left alone for a while. Asking at every turn would use up all tries at once.
  await new Promise(resolve => setTimeout(resolve, 250));
  expect(f.automation().busy(f.card.id)).toBe(true);
  f.offline(false);
  (await asked(f, 1)).answer(fits);
  await quiet(f);
});

it('gives up when the team server stays away', async () => {
  const f = await fixture(), run = await f.work(larger);
  f.offline(true);
  f.ended(run);
  await quiet(f);
  f.offline(false);
  expect(f.calls).toEqual([]);
  expect(await f.read()).toMatchObject({ next: null, reviews: [] });
});

it.each<[string, (f: Fixture) => unknown]>([
  ['somebody finished the card meanwhile', f => f.store.setCardCompleted({ id: f.card.id, completed: true })],
  ['the card now belongs to somebody else', f => f.store.db.prepare('UPDATE cards SET assignee_member_id = ? WHERE id = ?').run(f.admin.member.id, f.card.id)],
  ['the project has moved on', f => { put(f.path, 'src/other.css', lines(2)); commit(f.path, 'next'); }],
  ['corrections need a click', f => f.settle({ rework: 'ask' })],
])('leaves the points on the card when %s', async (_name, change) => {
  const f = await fixture(), run = await f.work(larger);
  f.ended(run);
  const first = await asked(f, 1);
  await change(f);
  first.answer(improve);
  await quiet(f);
  expect(f.calls).toHaveLength(1);
  // Nothing was reserved, because a start that is called off would hide the review.
  expect(f.store.db.prepare('SELECT count(*) FROM team_member_runs').pluck().get()).toBe(1);
  expect(await f.read()).toMatchObject({ next: null, reviews: [{ verdict: 'improve', rework: null }] });
});

it('leaves the points on the card when the agent that built it is switched off', async () => {
  const f = await fixture(), run = await f.work(larger);
  f.ended(run);
  const first = await asked(f, 1);
  f.own().saveAgent({ ...f.builder, enabled: false });
  first.answer(improve);
  await quiet(f);
  expect(f.launches).toEqual([]);
  expect(await f.read()).toMatchObject({ next: null, correctable: [], reviews: [{ verdict: 'improve', rework: null }] });
});

const mixed = (cwd: string) => {
  larger(cwd); commit(cwd, 'Work');
  git(cwd, 'checkout', '-q', '-b', 'side', 'HEAD~1'); put(cwd, 'src/side.css', lines(2)); commit(cwd, 'Side');
  git(cwd, 'checkout', '-q', '-'); git(cwd, 'merge', '-q', '--no-edit', 'side');
};

it('never corrects by itself what a person asked to review, or work that others are part of', async () => {
  const f = await fixture();
  f.ended(await f.work(mixed));
  await quiet(f);
  expect(f.calls).toEqual([]);
  await f.review();
  (await asked(f, 1)).answer(improve);
  await quiet(f);
  expect(f.launches).toEqual([]);
  expect(await f.read()).toMatchObject({ mixed: true, correctable: ['design'] });
});

it('hands the points over by click, also after a restart, and then looks again by itself', async () => {
  const f = await fixture();
  await f.settle({ rework: 'ask' });
  const run = await f.work();
  f.ended(run);
  await quiet(f);
  await f.review();
  (await asked(f, 1)).answer(improve);
  await f.settled();
  f.restart();
  expect(await f.read()).toMatchObject({ correctable: ['design'] });
  expect(await f.ask({ action: 'rework' })).toMatchObject({ missing: 'running', correctable: [], reviews: [{ rework: 'running' }] });
  expect(f.launches[0]!.start.agentId).toBe(f.builder.id);
  (await asked(f, 2)).answer(fits);
  await quiet(f);
  expect(await f.read()).toMatchObject({ correctable: [], reviews: [{ follows: true, origin: 'auto', verdict: 'fits' }] });
  await expect(f.ask({ action: 'rework' })).rejects.toThrow('lassen sich nicht mehr übergeben');
});

it.each<[string, string, (f: Fixture) => unknown]>([
  ['the card is finished', 'Starte den Agenten direkt', f => f.store.setCardCompleted({ id: f.card.id, completed: true })],
  ['the project has moved on', 'Das Projekt ist seit diesem Lauf weiter', f => { put(f.path, 'src/other.css', lines(2)); commit(f.path, 'next'); }],
  ['this device is full', 'Plätzen belegt', f => { setDeviceRunLimit(f.own().db, 1); holdMemberRun(f.own().db, { workspaceId: randomUUID(), projectId: randomUUID(), cardId: randomUUID() }); }],
])('says why a click cannot hand the points over when %s', async (_name, message, change) => {
  const f = await fixture();
  f.ended(await f.work());
  await quiet(f);
  await f.review();
  (await asked(f, 1)).answer(improve);
  await f.settled();
  await change(f);
  await expect(f.ask({ action: 'rework' })).rejects.toThrow(message);
  expect(await f.read()).toMatchObject({ missing: null, correctable: ['design'], reviews: [{ rework: null }] });
});

it('offers the points again when the corrections failed, on what that run left', async () => {
  const f = await fixture(), run = await f.work(larger);
  f.agentDoes("fs.writeFileSync('half.txt', 'half'); process.exit(3);");
  f.ended(run);
  (await asked(f, 1)).answer(improve);
  await launched(f);
  await quiet(f);
  expect(f.calls).toHaveLength(1);
  expect(await f.read()).toMatchObject({ correctable: ['design'], reviews: [{ verdict: 'improve', rework: 'failed' }] });
  f.agentDoes("fs.appendFileSync('src/stops.css', fs.existsSync('half.txt') ? 'whole\\n' : 'lost\\n');");
  await f.ask({ action: 'rework' });
  const { input } = await asked(f, 2);
  expect(input.prompt).toContain('+whole');
  f.calls[1]!.answer(fits);
  await quiet(f);
});

it('offers the points again when Branchloom ended while an agent worked on them', async () => {
  const f = await fixture(), run = await f.work();
  f.ended(run);
  await quiet(f);
  await f.review();
  (await asked(f, 1)).answer(improve);
  await f.settled();
  // What is left in the database when the process ends in the middle.
  f.own().db.prepare("UPDATE team_run_reviews SET rework = 'running', rework_run = run_id").run();
  expect(await f.read()).toMatchObject({ correctable: [], reviews: [{ rework: 'running' }] });
  f.restart();
  expect(await f.read()).toMatchObject({ correctable: ['design'], reviews: [{ rework: 'failed' }] });
});

it('leaves the work of an earlier run alone once the card has a newer one', async () => {
  const f = await fixture(), earlier = await f.work(larger);
  await f.work(larger);
  f.ended(earlier);
  await quiet(f);
  expect(f.calls).toHaveLength(0);
});

it('asks for a new review when corrections failed after they had changed the design', async () => {
  const f = await fixture(), run = await f.work(larger);
  f.agentDoes("fs.appendFileSync('src/stops.css', 'half\\n'); process.exit(3);");
  f.ended(run);
  (await asked(f, 1)).answer(improve);
  await launched(f);
  await quiet(f);
  expect(await f.read()).toMatchObject({ missing: null, correctable: [], reviews: [{ rework: 'failed', current: false }] });
});

it('remembers for three months which agent did a run', async () => {
  const f = await fixture();
  f.ended({ id: 'old' }); f.ended({ id: 'new' });
  f.own().db.prepare("UPDATE team_run_agents SET ended_at = ? WHERE run_id = 'old'").run(new Date(Date.now() - 91 * 86_400_000).toISOString());
  f.restart();
  expect(f.own().db.prepare('SELECT run_id FROM team_run_agents').pluck().all()).toEqual(['new']);
});

it('sends the configured level to the reviewer only on this device and for this team member', async () => {
  const f = await fixture();
  const scope = { projectId: f.projectId, team: f.scope.team };
  chooseBoardReviewer(f.own(), scope, 'design', f.agent.id, { model: 'gpt-design', effort: 'high' });
  chooseBoardReviewer(f.own(), scope, 'qa', f.agent.id, { model: 'gpt-code', effort: 'low' });
  expect(await f.settle({ rework: 'ask' })).toMatchObject({ ownTestReviewer: true,
    reviewer: { model: 'gpt-design', effort: 'high' }, testReviewer: { model: 'gpt-code', effort: 'low' } });
  const other = { ...scope, team: { ...scope.team, expectedMemberId: randomUUID() }, action: 'settings' as const };
  expect(await f.automation().handle(other)).toMatchObject({ reviewer: null, testReviewer: null, ownTestReviewer: false });
  f.ended(await f.work(larger));
  const review = await asked(f, 1);
  expect(review.input).toMatchObject({ agent: { id: f.agent.id, model: 'gpt-design' }, effort: 'high' });
  review.answer(fits); await quiet(f);
  chooseBoardReviewer(f.own(), scope, 'qa', null);
  const view = await f.settle({});
  expect(view.testReviewer).toEqual(view.reviewer);
});

it('keeps the settings for this member and project on this device', async () => {
  const f = await fixture();
  expect(await f.settle({ mode: 'any', perDay: 3 })).toMatchObject({ mode: 'any', settings: { mode: 'any', perDay: 3, rework: 'once', testReview: 'any' }, reviewer: { id: f.agent.id }, testReviewer: { id: f.agent.id } });
  expect(await f.settle({ rework: 'ask' })).toMatchObject({ settings: { mode: 'any', perDay: 3, rework: 'ask' } });
  const other = { projectId: f.projectId, team: { ...f.scope.team, expectedMemberId: randomUUID() }, action: 'settings' as const };
  expect(await f.automation().handle(other)).toMatchObject({ mode: 'suggest', settings: { mode: null, perDay: 10 }, reviewer: null });
  for (const wrong of [{ perDay: 0 }, { perDay: 51 }, { mode: 'always' }, { rework: 'twice' }, { testReview: 'failed' }]) await expect(f.settle(wrong as object)).rejects.toThrow();
  expect(readFileSync(join(f.path, 'src/stops.css'), 'utf8')).toBe(lines(10));
});
