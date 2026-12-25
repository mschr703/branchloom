import { randomUUID } from 'node:crypto';
import { rmSync } from 'node:fs';
import { expect, it, vi } from 'vitest';
import { deviceRunCount, holdMemberRun, setDeviceRunLimit } from '../../src/main/device-runs';
import { setTeamCapabilityGrant } from '../../src/main/team-workspace';
import type { ReviewAnswer } from '../../src/shared/design-review';
import { lines, png, put } from './finished-card';
import { teamReviewFixture as fixture } from './team-review-fixture';
import type { TeamWho } from './team-run-fixture';

vi.mock('../../src/main/cli', () => ({ resolveExecutable: (name: string) => '/trusted/bin/' + name, resolveAgentLauncher: () => null }));

const improve: ReviewAnswer = { verdict: 'improve', reason: 'The stops are hard to read.', points: [{ place: 'src/stops.css', text: 'Use the text color.' }] };

it('lets a reviewer of this device look at the work of its own agent and tells the team', async () => {
  const f = await fixture();
  const run = await f.work();
  expect(await f.read()).toMatchObject({ cardId: f.card.id, missing: null, mixed: false, reviews: [], surface: { files: 1, paths: ['src/stops.css'] }, code: { files: 1, untested: null }, reviewer: null, reviewers: expect.arrayContaining([{ id: f.agent.id, name: 'Own reviewer', kind: 'claude', model: null }]) });
  const begun = await f.review({ agentId: f.agent.id });
  expect(begun.reviews).toMatchObject([{ kind: 'design', state: 'running', memberName: null, answer: null, files: [{ path: 'src/stops.css', seen: 'whole' }], reviewer: { id: f.agent.id, name: 'Own reviewer' } }]);
  expect(begun.reviewer).toMatchObject({ id: f.agent.id });
  expect(deviceRunCount(f.own().db)).toBe(1);
  const { input } = f.calls[0]!;
  expect(input.prompt).toContain('+new');
  expect(input.prompt).toContain('private brief');
  expect(input.prompt).toContain('in English');
  expect(input.places).toEqual(['src/stops.css']);
  const seen = async () => (await f.client(f.viewer).boardReviews(f.scoped(f.viewer), { action: 'list' })).marks;
  expect(await seen()).toEqual([{ cardId: f.card.id, kind: 'design', state: 'running', verdict: null, points: 0, member: true }]);
  f.calls[0]!.answer(improve);
  expect(await f.settled()).toMatchObject({ state: 'done', answer: improve, verdict: 'improve', points: 1, memberName: null, current: true, origin: 'person' });
  expect(await seen()).toEqual([{ cardId: f.card.id, kind: 'design', state: 'done', verdict: 'improve', points: 1, member: true }]);
  expect(await f.client(f.admin).cardReviews({ ...f.scoped(f.admin), cardId: f.card.id })).toMatchObject([{ runId: run.id, memberId: f.editor.member.id, answer: improve, reviewer: { kind: 'claude', model: null }, files: 1, images: 0 }]);
  expect(deviceRunCount(f.own().db)).toBe(0);
  expect(f.free()).toBe(1);
  // The team learns neither the name of the private profile nor anything from the code.
  expect(JSON.stringify(f.sent)).not.toMatch(/Own reviewer|\+new|private brief/);
});

it('gives the reviewer what the agent said and pictured, what the team asked for and the approved rules', async () => {
  const f = await fixture();
  const owner = f.scoped({ member: f.owner.owner } as TeamWho), board = await f.client().boardReviews(owner, { action: 'list' });
  await f.client().boardReviews(owner, { action: 'assign', revision: board.revision, role: 'design', cardIds: [f.card.id], required: false, instruction: 'Look at the empty timetable.' });
  await f.client().teamStyle(owner, { ...owner, action: 'useStyle', expectedRevision: 0, card: { summary: 'Old railway posters', colours: [], shapes: '', detail: '', avoid: '', examples: [] } });
  const run = await f.begin();
  await f.client(f.editor).reportMemberRun({ ...f.act(run), state: 'succeeded', exitCode: 0, changedPaths: ['src/stops.css'], handoff: { notes: { new: 'The stops are blue now.', use: '', checked: '', open: '' }, git: null } });
  f.own().db.prepare(`INSERT INTO design_card_proofs (project_id, workspace_id, member_id, card_id, run_id, card_title, captured_at, revision, source, png) VALUES (?, ?, ?, ?, ?, 'Route', ?, 1, 'agent', ?)`)
    .run(f.projectId, f.scope.team.workspaceId, f.editor.member.id, f.card.id, run.id, new Date().toISOString(), png(800, 600));
  await f.review({ agentId: f.agent.id });
  const { input } = f.calls[0]!;
  expect(input.prompt).toContain('Look at the empty timetable.');
  expect(input.prompt).toContain('The stops are blue now.');
  expect(input.prompt).toContain('Old railway posters');
  expect(input.images.map(image => image.name)).toEqual(['agent-800x600.png']);
  f.calls[0]!.answer({ ...improve, points: [{ place: 'agent-800x600.png', text: 'Too dark.' }] });
  expect(await f.settled()).toMatchObject({ images: [{ name: 'agent-800x600.png', width: 800 }], seen: { files: 1, images: 1 }, answer: { points: [{ place: 'agent-800x600.png' }] } });
});

it('looks at the tests of the same work', async () => {
  const f = await fixture();
  await f.work(cwd => { put(cwd, 'src/credentials.ts', lines(200, 'export const stop = 1;')); });
  const begun = await f.review({ kind: 'test', agentId: f.agent.id });
  expect(begun).toMatchObject({ code: { files: 1, untested: 200 }, reviewer: null, testReviewer: { id: f.agent.id }, reviews: [{ kind: 'test', test: { cause: 'missing', lines: 200, script: null } }] });
  expect(f.calls[0]!.input.prompt).toContain('touches no test file');
  expect(f.calls[0]!.input.prompt).toContain('tests/route.test.ts');
  f.calls[0]!.answer({ verdict: 'improve', reason: 'Nothing proves the stops.', points: [{ place: 'src/credentials.ts', text: 'Add a test.' }] });
  expect(await f.settled('test')).toMatchObject({ answer: { points: [{ place: 'src/credentials.ts' }] } });
  // The name of such a file stays on this device, the point itself does not.
  expect(await f.client(f.admin).cardReviews({ ...f.scoped(f.admin), cardId: f.card.id })).toMatchObject([{ kind: 'test', cause: 'missing', answer: { points: [{ place: null, text: 'Add a test.' }] } }]);
  // Whoever looks at the design also looks at the tests, but not the other way round.
  await f.review({ agentId: f.agent.id }).catch(() => undefined);
  expect((await f.read()).reviewer).toMatchObject({ id: f.agent.id });
});

it.each<[string, string, string | null, (f: Awaited<ReturnType<typeof fixture>>) => Promise<unknown>]>([
  ['nobody has worked', 'noch kein Agent gearbeitet', 'no-run', async () => {}],
  ['the agent still works', 'arbeitet gerade ein Agent', 'running', f => f.begin()],
  ['the last start was called off', 'wurde abgebrochen', 'cancelled', async f => { await f.work(); await f.callOff(f.editor, f.deviceId); }],
  ['somebody else did the last work', 'Prüfen kann nur das Gerät', 'elsewhere', async f => { await f.work(); await f.finish(f.admin); }],
  ['another computer of the same member did it', 'Prüfen kann nur das Gerät', 'elsewhere', async f => { await f.work(); await f.finish(f.editor); }],
  ['the folder is gone', 'Arbeitsordner dieses Laufs', 'gone', async f => { const run = await f.work(); rmSync(f.tree(run.id), { recursive: true, force: true }); }],
  ['nothing visible changed', 'fehlt etwas Sichtbares', null, f => f.work(cwd => put(cwd, 'src/route.ts', lines(3)))],
  ['the project is paused', 'Projekt ist sicher angehalten', null, async f => { await f.work(); f.store.db.prepare('INSERT INTO project_run_pauses VALUES (?, ?)').run(f.projectId, new Date().toISOString()); }],
  ['this device is full', 'Plätzen belegt', null, async f => { await f.work(); setDeviceRunLimit(f.own().db, 1); holdMemberRun(f.own().db, { workspaceId: randomUUID(), projectId: randomUUID(), cardId: randomUUID() }); }],
])('starts nobody when %s', async (_name, message, missing, prepare) => {
  const f = await fixture();
  await prepare(f);
  const held = deviceRunCount(f.own().db);
  await expect(f.review({ agentId: f.agent.id })).rejects.toThrow(message);
  expect(f.calls).toHaveLength(0);
  expect(deviceRunCount(f.own().db)).toBe(held);
  expect(await f.read()).toMatchObject({ missing, reviews: [] });
  expect(await f.client(f.admin).cardReviews({ ...f.scoped(f.admin), cardId: f.card.id })).toEqual([]);
});

it('asks for a reviewer and refuses one that cannot be limited to reading', async () => {
  const f = await fixture();
  await f.work();
  await expect(f.review()).rejects.toThrow('wer das Design prüft');
  const free = f.own().saveAgent({ name: 'Free', kind: 'custom', command: 'free', args: ['{prompt}'], model: null, enabled: true });
  await expect(f.review({ agentId: free.id })).rejects.toThrow('nicht auf reines Lesen begrenzen');
  await expect(f.review({ agentId: f.agent.id, revision: f.revision() + 1 })).rejects.toThrow();
  expect(f.calls).toHaveLength(0);
});

it.each<[string, string, (f: Awaited<ReturnType<typeof fixture>>) => unknown]>([
  ['the description is protected', 'geschützt', f => f.store.db.prepare('UPDATE cards SET description = ? WHERE id = ?').run('Schlüssel ' + 'ghp_' + 'a1B2'.repeat(9), f.card.id)],
  ['the instruction looks like a credential', 'Prüfauftrag', async f => {
    const owner = f.scoped({ member: f.owner.owner } as TeamWho), board = await f.client().boardReviews(owner, { action: 'list' });
    await f.client().boardReviews(owner, { action: 'assign', revision: board.revision, role: 'design', cardIds: [f.card.id], required: false, instruction: 'Look.' });
    f.store.db.prepare('UPDATE board_reviews SET instruction = ?').run('Schlüssel ' + 'ghp_' + 'a1B2'.repeat(9));
  }],
])('gives a reviewer nothing when %s', async (_name, message, prepare) => {
  const f = await fixture();
  await f.work();
  await prepare(f);
  await expect(f.review({ agentId: f.agent.id })).rejects.toThrow(message);
  expect(f.calls).toHaveLength(0);
});

it('does not take the report of an earlier run for the one of this work', async () => {
  const f = await fixture(), said = (notes: string) => ({ notes: { new: notes, use: '', checked: '', open: '' }, git: null });
  await f.client(f.editor).reportMemberRun({ ...f.act(await f.begin()), state: 'succeeded', exitCode: 0, changedPaths: ['src/stops.css'], handoff: said('The first try was red.') });
  await f.work();
  await f.review({ agentId: f.agent.id });
  expect(f.calls[0]!.input.prompt).not.toContain('The first try was red.');
});

it('starts once, even when somebody clicks twice', async () => {
  const f = await fixture();
  await f.work();
  await f.review({ agentId: f.agent.id });
  await f.review();
  expect(f.calls).toHaveLength(1);
  expect(deviceRunCount(f.own().db)).toBe(1);
});

it.each<[string, 'stopped' | 'changed', (f: Awaited<ReturnType<typeof fixture>>) => unknown]>([
  ['the person stops it', 'stopped', f => f.ask({ action: 'stop' })],
  ['its profile is removed', 'stopped', f => f.reviews().cancelReviewer(f.agent.id)],
  ['the team pauses the project', 'stopped', f => f.store.db.prepare('INSERT INTO project_run_pauses VALUES (?, ?)').run(f.projectId, new Date().toISOString())],
  ['the right to start agents is taken away', 'stopped', f => setTeamCapabilityGrant(f.store.db, f.owner.credential, f.projectId, f.editor.member.id, 'start_agent', false)],
  ['somebody else starts on the card', 'changed', f => f.start(f.admin)],
  ['this device starts on the card', 'changed', f => holdMemberRun(f.own().db, { workspaceId: f.scope.team.workspaceId, projectId: f.projectId, cardId: f.card.id })],
])('ends the review when %s', async (_name, problem, happens) => {
  const f = await fixture();
  await f.work();
  await f.review({ agentId: f.agent.id });
  await happens(f);
  await vi.waitFor(() => expect(f.calls[0]!.input.signal.aborted).toBe(true));
  const ended = () => f.own().db.prepare('SELECT state, problem FROM team_run_reviews').all();
  await vi.waitFor(() => expect(ended()).toEqual([{ state: 'failed', problem }]));
});

it('goes on without the team server and tells it the end later', async () => {
  const f = await fixture();
  await f.work();
  await f.review({ agentId: f.agent.id });
  f.offline(true);
  await new Promise(done => setTimeout(done, 80));
  expect(f.calls[0]!.input.signal.aborted).toBe(false);
  f.calls[0]!.answer(improve);
  await vi.waitFor(() => expect(f.own().db.prepare('SELECT state, sent FROM team_run_reviews').all()).toEqual([{ state: 'done', sent: 0 }]));
  // Both repeated attempts fail as well. The next look at the card brings it.
  await vi.waitFor(() => expect(f.missed()).toBe(3));
  f.offline(false);
  const before = f.sent.length;
  await new Promise(done => setTimeout(done, 80));
  expect(f.sent).toHaveLength(before);
  expect((await f.read()).reviews).toMatchObject([{ state: 'done', answer: improve, unsent: true }]);
  expect(await f.settled()).toMatchObject({ unsent: false });
  expect(await f.client(f.admin).cardReviews({ ...f.scoped(f.admin), cardId: f.card.id })).toMatchObject([{ state: 'done', answer: improve }]);
});

it('tells the team the end by itself, also when the connection only comes back afterwards', async () => {
  const f = await fixture(), known = async () => (await f.client(f.admin).cardReviews({ ...f.scoped(f.admin), cardId: f.card.id }))[0]?.state;
  await f.work();
  await f.review({ agentId: f.agent.id });
  f.calls[0]!.answer(improve);
  // Nobody opens the card on this device.
  await vi.waitFor(async () => expect(await known()).toBe('done'));
  await f.review();
  f.offline(true);
  // On a busy computer the two short pauses can be over before the connection is back.
  f.again.push(500, 5_000);
  f.calls[1]!.answer(improve);
  await vi.waitFor(() => expect(f.own().db.prepare('SELECT state, sent FROM team_run_reviews ORDER BY rowid DESC LIMIT 1').get()).toEqual({ state: 'done', sent: 0 }), { interval: 1 });
  expect(await known()).toBe('running');
  f.offline(false);
  await vi.waitFor(async () => expect(await known()).toBe('done'));
});

it('says after a restart that the review was interrupted', async () => {
  const f = await fixture();
  await f.work();
  await f.review({ agentId: f.agent.id });
  f.restart();
  expect(await f.settled()).toMatchObject({ state: 'failed', problem: 'interrupted', answer: null });
  expect(await f.client(f.admin).cardReviews({ ...f.scoped(f.admin), cardId: f.card.id })).toMatchObject([{ state: 'failed', problem: 'interrupted' }]);
});

it('shows a member the review of somebody else, and its own one as old once that person has worked', async () => {
  const f = await fixture();
  await f.work();
  await f.review({ agentId: f.agent.id });
  f.calls[0]!.answer(improve);
  await f.settled();
  const next = await f.finish(f.admin);
  expect((await f.read()).reviews).toMatchObject([{ memberName: null, current: false }]);
  await f.client(f.admin).reportCardReview({ ...f.scoped(f.admin), runId: next.id, deviceId: next.deviceId, review: { id: randomUUID(), kind: 'design', origin: 'person', follows: false, cause: null,
    reviewer: { kind: 'codex', model: 'gpt-synthetic' }, state: 'running', problem: null, answer: null, files: 3, images: 1 } });
  expect(await f.read()).toMatchObject({ missing: 'elsewhere', surface: null, reviews: [{ memberName: 'admin', state: 'running', files: [], seen: { files: 3, images: 1 }, reviewer: { kind: 'codex', model: 'gpt-synthetic' } }] });
});

it('sees that a file was changed by hand after the review', async () => {
  const f = await fixture(), run = await f.work();
  await f.review({ agentId: f.agent.id });
  f.calls[0]!.answer(improve);
  expect(await f.settled()).toMatchObject({ current: true });
  put(f.tree(run.id), 'src/stops.css', lines(12, 'by hand'));
  expect((await f.read()).reviews).toMatchObject([{ current: false }]);
});
