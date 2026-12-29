import { randomUUID } from 'node:crypto';
import { expect, it, vi } from 'vitest';
import { DesignChecks } from '../../src/main/design-check';
import { reviewGuidance } from '../../src/main/review-guidance';
import { reviewMarks } from '../../src/main/review-marks';
import { setTeamCapabilityGrant, setTeamProjectAccess } from '../../src/main/team-workspace';
import type { TeamReviewReport } from '../../src/shared/team-card-review';
import { teamRunFixture, type TeamWho } from './team-run-fixture';

const answer = { verdict: 'improve' as const, reason: 'Die Liste der Haltestellen läuft aus dem Fenster.', points: [{ place: 'src/stops.css', text: 'Im kleinen Fenster umbrechen.' }, { place: null, text: 'Leeren Zustand zeigen.' }] };
const started = (more: Partial<TeamReviewReport> = {}): TeamReviewReport => ({ id: randomUUID(), kind: 'design', origin: 'person', follows: false, cause: null,
  reviewer: { kind: 'claude', model: 'synthetic' }, state: 'running', problem: null, answer: null, files: 2, images: 0, ...more });
const ended = (report: TeamReviewReport, more: Partial<TeamReviewReport> = {}): TeamReviewReport => ({ ...report, state: 'done', answer, ...more });

async function fixture() {
  const f = await teamRunFixture();
  type Run = { id: string; deviceId: string };
  const say = (who: TeamWho, run: Run, review: TeamReviewReport) => f.client(who).reportCardReview({ ...f.scoped(who), runId: run.id, deviceId: run.deviceId, review });
  const read = (who: TeamWho) => f.client(who).cardReviews({ ...f.scoped(who), cardId: f.card.id });
  const marks = async (who: TeamWho) => (await f.client(who).boardReviews(f.scoped(who), { action: 'list' })).marks;
  return { ...f, get store() { return f.store; }, say, read, marks };
}

it('tells the team about a review while it runs and when it has ended', async () => {
  const f = await fixture(), run = await f.finish(f.editor), report = started();
  await f.say(f.editor, run, report);
  expect(await f.marks(f.viewer)).toEqual([{ cardId: f.card.id, kind: 'design', state: 'running', verdict: null, points: 0, member: true }]);
  await f.say(f.editor, run, ended(report));
  expect(await f.marks(f.viewer)).toEqual([{ cardId: f.card.id, kind: 'design', state: 'done', verdict: 'improve', points: 2, member: true }]);
  expect(await f.read(f.admin)).toEqual([{ id: report.id, runId: run.id, memberId: f.editor.member.id, memberName: 'editor', kind: 'design', origin: 'person', follows: false, cause: null,
    reviewer: { kind: 'claude', model: 'synthetic' }, state: 'done', problem: null, verdict: 'improve', points: 2, answer, files: 2, images: 0,
    startedAt: expect.any(String), finishedAt: expect.any(String), current: true }]);
});

it('gives the words only to members who start agents and read the code', async () => {
  const f = await fixture(), run = await f.finish(f.editor), report = started();
  await f.say(f.editor, run, report);
  await f.say(f.editor, run, ended(report));
  expect(await f.read(f.viewer)).toEqual([expect.objectContaining({ verdict: 'improve', points: 2, answer: null })]);
  const seen = JSON.stringify([await f.read(f.viewer), await f.client(f.viewer).boardReviews(f.scoped(f.viewer), { action: 'list' }), await f.client(f.viewer).board(f.scoped(f.viewer))]);
  expect(seen).not.toMatch(/Haltestellen|umbrechen|stops\.css/);
  setTeamCapabilityGrant(f.store.db, f.owner.credential, f.projectId, f.editor.member.id, 'start_agent', false);
  expect((await f.read(f.editor))[0]!.answer).toBeNull();
  setTeamProjectAccess(f.store.db, f.owner.credential, f.projectId, f.viewer.member.id, 'none');
  await expect(f.read(f.viewer)).rejects.toThrow();
});

it('takes a review only from the device whose agent did the last work', async () => {
  const f = await fixture(), run = await f.finish(f.editor);
  await expect(f.say(f.editor, { ...run, deviceId: randomUUID() }, started())).rejects.toThrow();
  await expect(f.say(f.admin, run, started())).rejects.toThrow();
  await expect(f.say(f.viewer, run, started())).rejects.toThrow();
  const next = await f.start(f.admin);
  await expect(f.say(f.admin, next, started())).rejects.toThrow('inzwischen');
  await f.end(f.admin, next);
  await expect(f.say(f.editor, run, started())).rejects.toThrow('inzwischen');
  expect(await f.read(f.admin)).toEqual([]);
  await f.say(f.admin, next, started());
  expect(await f.read(f.admin)).toHaveLength(1);
});

it('keeps a review that ends after somebody went on, but shows it no longer as the state of the card', async () => {
  const f = await fixture(), run = await f.finish(f.editor), report = started();
  await f.say(f.editor, run, report);
  const next = await f.start(f.admin);
  await f.say(f.editor, run, ended(report));
  expect(await f.marks(f.viewer)).toEqual([]);
  expect(await f.read(f.admin)).toEqual([expect.objectContaining({ state: 'done', current: false })]);
  await f.end(f.admin, next);
  expect(await f.marks(f.viewer)).toEqual([]);
});

it('accepts the same report twice and never another end for the same review', async () => {
  const f = await fixture(), run = await f.finish(f.editor), report = started(), end = ended(report);
  await f.say(f.editor, run, end);
  const [first] = await f.read(f.editor);
  expect(first).toMatchObject({ id: report.id, state: 'done' });
  await new Promise(done => setTimeout(done, 5));
  await f.say(f.editor, run, end);
  // A late beginning does not reopen it, and nobody hears of a pause that came later.
  f.store.db.prepare("INSERT INTO project_run_pauses (project_id, requested_at) VALUES (?, '2028-01-01')").run(f.projectId);
  await f.say(f.editor, run, report);
  f.store.db.prepare('DELETE FROM project_run_pauses').run();
  expect(await f.read(f.editor)).toEqual([first]);
  await expect(f.say(f.editor, run, { ...end, answer: { ...answer, verdict: 'fits', points: [] } })).rejects.toThrow('inzwischen');
  const other = await f.finish(f.admin);
  await expect(f.say(f.admin, other, { ...end, id: report.id })).rejects.toThrow('inzwischen');
});

it('refuses words that look like credentials, private paths or anything it does not know', async () => {
  const f = await fixture(), run = await f.finish(f.editor);
  const raw = (review: unknown, search = '') => fetch(`${f.address()}/v1/projects/${f.projectId}/card-reviews${search}`, { method: 'POST', headers: { Authorization: 'Bearer ' + f.editor.credential, 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'report', runId: run.id, deviceId: run.deviceId, review }) });
  const end = ended(started());
  for (const wrong of [{ ...end, answer: { ...answer, reason: 'Schlüssel ' + 'ghp_' + 'a1B2'.repeat(9) } }, { ...end, answer: { ...answer, points: [{ place: '/' + ['home', 'someone', 'x.css'].join('/'), text: 'x' }] } },
    { ...end, answer: { ...answer, points: Array(6).fill(answer.points[0]) } }, { ...end, answer: { ...answer, points: [] } }, { ...end, answer: { ...answer, verdict: 'fits' } }, { ...end, answer: null }, { ...end, kind: 'ux' },
    { ...end, answer: { ...answer, reason: 'a'.repeat(801) } }, { ...end, answer: { ...answer, reason: 'Passt \u202enicht' } }, { ...end, state: 'failed' }, { ...end, reviewer: { kind: 'claude', model: 'x'.repeat(200) } }, { ...end, id: 'x' }, { ...end, files: -1 }, null])
    expect((await raw(wrong)).status, JSON.stringify(wrong)?.slice(0, 200)).toBe(400);
  expect((await raw(end, '?later=1')).status).toBe(400);
  expect((await raw(end)).status).toBe(200);
  expect((await raw({ ...ended(started()), output: 'Ausgabe des Tests' })).status).toBe(200);
  expect(JSON.stringify(f.store.db.prepare('SELECT * FROM team_card_reviews').all())).not.toContain('Ausgabe des Tests');
});

it('does not even send what the team server would refuse', async () => {
  const f = await fixture(), run = await f.finish(f.editor), sent: string[] = [];
  const client = f.client(f.editor, async (input, init) => { sent.push(String(input)); return fetch(input, init); });
  await expect(client.reportCardReview({ ...f.scoped(f.editor), runId: run.id, deviceId: run.deviceId, review: ended(started(), { answer: null }) })).rejects.toThrow('Invalid');
  expect(sent.filter(url => url.endsWith('/card-reviews'))).toEqual([]);
});

it('keeps only the verdict of work in an own repository, whose readers may be others', async () => {
  const f = await fixture(), run = await f.finish(f.editor), report = started();
  f.store.db.prepare('UPDATE team_member_runs SET base_revision = -1 WHERE id = ?').run(run.id);
  await f.say(f.editor, run, ended(report));
  expect(await f.read(f.admin)).toEqual([expect.objectContaining({ verdict: 'improve', points: 2, answer: null })]);
  expect(JSON.stringify(f.store.db.prepare('SELECT * FROM team_card_reviews').all())).not.toMatch(/Haltestellen|umbrechen/);
});

it('stops saying that a review runs once its device has been silent for too long', async () => {
  const f = await fixture(), run = await f.finish(f.editor), report = started();
  await f.say(f.editor, run, report);
  vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 2 * 60_000 });
  try {
    await f.say(f.editor, run, report);
    vi.setSystemTime(Date.now() + 2 * 60_000);
    expect(await f.marks(f.viewer)).toEqual([expect.objectContaining({ state: 'running' })]);
    vi.setSystemTime(Date.now() + 2 * 60_000);
    expect(await f.marks(f.viewer)).toEqual([expect.objectContaining({ state: 'failed', verdict: null })]);
    expect(await f.read(f.admin)).toEqual([expect.objectContaining({ state: 'failed', problem: 'interrupted' })]);
    // The device was only offline.
    await f.say(f.editor, run, ended(report));
    expect(await f.marks(f.viewer)).toEqual([expect.objectContaining({ state: 'done', verdict: 'improve' })]);
  } finally { vi.useRealTimers(); }
});

it('tells the device to stop once the project is paused, the card has gone on or the right is gone', async () => {
  const f = await fixture(), run = await f.finish(f.editor), report = started();
  await f.say(f.editor, run, report);
  f.store.db.prepare("INSERT INTO project_run_pauses (project_id, requested_at) VALUES (?, '2028-01-01')").run(f.projectId);
  await expect(f.say(f.editor, run, report)).rejects.toThrow('angehalten');
  await expect(f.say(f.editor, run, started())).rejects.toThrow('angehalten');
  // What has been found out still arrives.
  await f.say(f.editor, run, ended(report));
  f.store.db.prepare('DELETE FROM project_run_pauses').run();
  const other = started();
  await f.say(f.editor, run, other);
  await f.start(f.admin);
  await expect(f.say(f.editor, run, other)).rejects.toThrow('inzwischen');
  setTeamCapabilityGrant(f.store.db, f.owner.credential, f.projectId, f.editor.member.id, 'start_agent', false);
  await expect(f.say(f.editor, run, ended(other))).rejects.toThrow();
});

it('keeps the design and the tests apart and forgets old reviews of a card', async () => {
  const f = await fixture(), run = await f.finish(f.editor);
  for (let index = 0; index < 12; index++) await f.say(f.editor, run, ended(started()));
  await f.say(f.editor, run, ended(started({ kind: 'test', cause: 'failed', origin: 'auto' }), { answer: { ...answer, verdict: 'unclear', points: [] } }));
  expect(await f.marks(f.viewer)).toEqual([expect.objectContaining({ kind: 'design' }), { cardId: f.card.id, kind: 'test', state: 'done', verdict: 'unclear', points: 0, cause: 'failed', member: true }]);
  expect(await f.read(f.admin)).toHaveLength(2);
  expect(f.store.db.prepare("SELECT count(*) FROM team_card_reviews WHERE kind = 'design'").pluck().get()).toBe(10);
});

it('shows a review of the device that holds the project to the team, and one of a member there', async () => {
  const f = await fixture(), local = (at: string, cardId = f.card.id) => f.store.db.prepare(`INSERT INTO design_reviews (id, card_id, project_id, state, started_at, finished_at, reviewer_json, files_json, images_json, answer_json)
    VALUES (?, ?, ?, 'done', ?, ?, ?, '[{"path":"a.css","seen":"whole"}]', '[]', ?)`).run(randomUUID(), cardId, f.projectId, at, at, JSON.stringify({ id: 'x', name: 'Privater Name', kind: 'codex', model: 'synthetic', effort: null, basis: reviewGuidance(f.store.db, f.projectId, cardId).basis }), JSON.stringify(answer));
  local(new Date(Date.now() - 60_000).toISOString());
  expect(await f.marks(f.viewer)).toEqual([{ cardId: f.card.id, kind: 'design', state: 'done', verdict: 'improve', points: 2 }]);
  const [shown] = await f.read(f.admin);
  expect(shown).toMatchObject({ runId: null, memberId: f.owner.owner.id, reviewer: { kind: 'codex', model: 'synthetic' }, answer, files: 1, images: 0, current: true });
  expect(JSON.stringify(shown)).not.toContain('Privater Name');
  expect(JSON.stringify(shown)).not.toContain('digest');
  f.store.db.prepare("UPDATE design_reviews SET reviewer_json = json_remove(reviewer_json, '$.basis')").run();
  expect(await f.marks(f.viewer)).toEqual([]);
  expect(await f.read(f.admin)).toMatchObject([{ current: false, answer }]);
  expect((await f.read(f.viewer))[0]!.answer).toBeNull();
  // The work of a member came later.
  const run = await f.finish(f.editor);
  expect(await f.marks(f.viewer)).toEqual([]);
  expect(reviewMarks(f.store.db, f.projectId)).toEqual([]);
  await f.say(f.editor, run, ended(started(), { answer: { verdict: 'fits', reason: 'Alles lesbar.', points: [] } }));
  expect(reviewMarks(f.store.db, f.projectId)).toEqual([{ cardId: f.card.id, kind: 'design', state: 'done', verdict: 'fits', points: 0, member: true }]);
  expect(await f.read(f.admin)).toEqual([expect.objectContaining({ runId: run.id, verdict: 'fits' })]);
});

it('says what is missing when the team server is older', async () => {
  const f = await fixture(), run = await f.finish(f.editor);
  const old: typeof fetch = async (input, init) => {
    if (new URL(String(input)).pathname.endsWith('/card-reviews')) return Response.json({ error: 'Route is unavailable' }, { status: 404 });
    const response = await fetch(input, init);
    if (!new URL(String(input)).pathname.endsWith('/board-reviews')) return response;
    const { marks: _, ...data } = await response.json();
    return Response.json(data);
  };
  const client = f.client(f.editor, old), scope = f.scoped(f.editor);
  await expect(client.reportCardReview({ ...scope, runId: run.id, deviceId: run.deviceId, review: started() })).rejects.toThrow('Teamserver aktualisieren');
  await expect(client.cardReviews({ ...scope, cardId: f.card.id })).rejects.toThrow('Teamserver aktualisieren');
  expect((await client.boardReviews(scope, { action: 'list' })).marks).toBeUndefined();
});

it('goes with the card and survives a restart', async () => {
  const f = await fixture(), run = await f.finish(f.editor);
  await f.say(f.editor, run, ended(started()));
  await f.restart();
  expect(await f.read(f.admin)).toHaveLength(1);
  f.store.db.prepare('DELETE FROM cards WHERE id = ?').run(f.card.id);
  expect(f.store.db.prepare('SELECT count(*) FROM team_card_reviews').pluck().get()).toBe(0);
});

it('leaves a review alone when a later start was called off before anybody worked', async () => {
  const f = await fixture(), run = await f.finish(f.editor), report = started();
  await f.say(f.editor, run, report);
  await f.callOff(f.admin);
  await f.say(f.editor, run, report);
  await f.say(f.editor, run, ended(report));
  expect(await f.marks(f.viewer)).toHaveLength(1);
  expect(await f.read(f.admin)).toMatchObject([{ state: 'done', current: true }]);
});

it('shows whoever holds the project what the reviewer of a member said, right on the card', async () => {
  const f = await fixture(), checks = new DesignChecks(f.store), card = () => checks.handle({ action: 'card', projectId: f.projectId, cardId: f.card.id });
  expect(await card()).toMatchObject({ missing: 'no-run', team: [] });
  const run = await f.finish(f.editor);
  await f.say(f.editor, run, ended(started()));
  await f.say(f.editor, run, started({ kind: 'test', cause: 'asked' }));
  expect((await card()).team).toMatchObject([
    { kind: 'design', state: 'done', memberName: 'editor', answer, verdict: 'improve', points: 2, seen: { files: 2, images: 0 }, current: true, reviewer: { id: '', name: '' }, files: [], images: [] },
    { kind: 'test', state: 'running', memberName: 'editor', test: { cause: 'asked', script: null } }]);
  // Somebody looked at the design here since.
  const at = new Date(Date.now() + 1_000).toISOString();
  f.store.db.prepare(`INSERT INTO design_reviews (id, card_id, project_id, state, started_at, finished_at, reviewer_json, files_json, images_json, answer_json)
    VALUES (?, ?, ?, 'done', ?, ?, '{"id":"x","name":"Own","kind":"codex","model":null,"effort":null}', '[]', '[]', ?)`).run(randomUUID(), f.card.id, f.projectId, at, at, JSON.stringify(answer));
  expect(await card()).toMatchObject({ review: { reviewer: { name: 'Own' } }, team: [{ kind: 'test' }] });
});
