import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished } from 'vitest';
import { cardLinks } from '../../src/main/card-links';
import { composeStart } from '../../src/main/start-package';
import { memberStartParts } from '../../src/main/team-start-package';
import { addTeamProject } from '../../src/main/team-workspace';
import { AGENT_CONTEXT_UNSUPPORTED, checkedAgentContext, type AgentContext } from '../../src/shared/team-agent-context';
import { hostedProject, notes, ownerRun } from './agent-context-fixture';
import { teamCardFixture } from './team-card-fixture';

const given = (cardId: string, more: Partial<AgentContext> = {}): AgentContext => ({ rules: ['Preise immer in Cent.', 'Tests zuerst.'],
  paths: [{ cardId, entries: ['docs/karte.md', 'src/'] }], runs: [ownerRun(cardId)], ...more });

it('hands what the owner knew before the move to the agent of a member, also after a restart', async () => {
  const f = await hostedProject();
  expect(await f.task()).toMatchObject({ previous: null });
  expect(await f.task()).not.toHaveProperty('rules');
  const run = ownerRun(f.card);
  expect(await f.client().giveAgentContext(f.scope(), given(f.card, { runs: [run] }))).toMatchObject({ rules: 2, paths: 2, runs: 1, skipped: 0, repeated: false });
  await f.restart();
  const task = await f.task();
  expect(task.rules).toEqual({ entries: ['Preise immer in Cent.', 'Tests zuerst.'], total: 2 });
  expect(task.references).toEqual({ entries: ['docs/karte.md', 'src/'], total: 2 });
  expect(task.previous).toEqual({ runId: run.runId, moved: true, startedAt: run.startedAt, endedAt: run.endedAt, finished: true, edited: false, notes, git: run.git });
});

it('takes it once, so that a repeated request brings nothing back', async () => {
  const f = await hostedProject();
  const first = await f.client().giveAgentContext(f.scope(), given(f.card));
  f.store.db.prepare('DELETE FROM team_moved_runs').run();
  expect(await f.client().giveAgentContext(f.scope(), given(f.card, { rules: ['Etwas anderes.'] }))).toEqual({ ...first, repeated: true });
  expect(await f.task()).toMatchObject({ rules: { total: 2 }, previous: null });
});

it('keeps what the team wrote here before the owner handed it over', async () => {
  const f = await hostedProject(), own = Array.from({ length: 29 }, (_, i) => ({ body: `Regel ${i}.`, enabled: i > 0 }));
  await f.client().setAgentRules({ ...f.scope(), expectedRevision: 0, rules: own });
  await f.client().setCardPaths({ ...f.target(f.owner), mutationId: randomUUID(), paths: ['docs/team.md'] });
  expect(await f.client().giveAgentContext(f.scope(), given(f.card, { rules: ['Regel 0.', 'Tests zuerst.', 'Zu viel.'] }))).toMatchObject({ rules: 1, paths: 0, runs: 1, skipped: 4 });
  expect(await f.client().agentRules(f.scope())).toEqual({ revision: 2, rules: [...own, { body: 'Tests zuerst.', enabled: true }] });
  expect((await f.task()).references).toEqual({ entries: ['docs/team.md'], total: 1 });
});

it('takes it from the owner only and shows it only to people who may start agents', async () => {
  const f = await hostedProject();
  for (const member of [f.admin, f.developer, f.viewer]) await expect(f.client(member).giveAgentContext(f.scope(member), given(f.card))).rejects.toThrow('not permitted');
  await f.client().giveAgentContext(f.scope(), given(f.card));
  await expect(f.task(f.viewer)).rejects.toThrow('not permitted');
  const { cardId, expectedRevision: _, ...project } = f.target(f.viewer);
  const seen = JSON.stringify([await f.client(f.viewer).board(project), await f.client(f.viewer).memberRunForCard({ ...project, cardId }), await f.client(f.viewer).workspace(f.workspaceId)]);
  for (const secret of ['Cent', 'karte.md', 'Haltestellen']) expect(seen).not.toContain(secret);
});

it('keeps out what may name credentials or private paths, whatever a device sends', async () => {
  const f = await hostedProject(), token = `${'gh'}p_${'a1B2'.repeat(9)}`;
  const receipt = await f.client().giveAgentContext(f.scope(), given(f.card, { rules: [`Anmelden mit ${token}`, 'Tests zuerst.'],
    paths: [{ cardId: f.card, entries: ['.env.test', `docs/${token}.md`, 'docs/karte.md'] }],
    runs: [ownerRun(f.card, { notes: { ...notes, use: `Schlüssel ${token}` }, git: { ...ownerRun(f.card).git!, files: ['.env.test', 'src/stops.ts'], fileCount: 2 } })] }));
  expect(receipt).toMatchObject({ rules: 1, paths: 1, runs: 1, skipped: 3 });
  const kept = JSON.stringify(f.store.db.prepare('SELECT * FROM team_moved_runs').all());
  for (const secret of [token, '.env.test']) expect(kept).not.toContain(secret);
  const task = await f.task();
  expect(task).toMatchObject({ rules: { entries: ['Tests zuerst.'] }, references: { entries: ['docs/karte.md'] }, previous: { notes: { ...notes, use: '' }, git: { files: ['src/stops.ts'], fileCount: 1 } } });
});

it('leaves out cards the project does not have and counts them', async () => {
  const f = await hostedProject(), other = randomUUID();
  expect(await f.client().giveAgentContext(f.scope(), given(f.card, { rules: [], paths: [{ cardId: other, entries: ['src/', 'docs/'] }, { cardId: f.card, entries: ['src/'] }],
    runs: [ownerRun(other), ownerRun(f.card)] }))).toMatchObject({ rules: 0, paths: 1, runs: 1, skipped: 3 });
});

it('goes on with the runs of the team, and with the last one of the owner until then', async () => {
  const f = await hostedProject();
  const last = ownerRun(f.card, { startedAt: '2026-12-02T10:00:00.000Z', endedAt: '2026-12-02T10:10:00.000Z', notes: { ...notes, new: 'Später.' } });
  await f.client().giveAgentContext(f.scope(), given(f.card, { runs: [ownerRun(f.card), last] }));
  expect((await f.task()).previous).toMatchObject({ runId: last.runId, notes: { new: 'Später.' } });
  const deviceId = randomUUID(), member = f.client(f.developer);
  const { run } = await member.reserveMemberRun({ ...f.target(), deviceId, mutationId: randomUUID(), coordinationVersion: 1 });
  const act = { workspaceId: f.workspaceId, projectId: f.projectId, runId: run.id, deviceId };
  expect((await member.claimMemberRun(act)).run.task).toMatchObject({ previous: { runId: last.runId }, rules: { total: 2 }, references: { total: 2 } });
  await member.reportMemberRun({ ...act, state: 'running' });
  await member.reportMemberRun({ ...act, state: 'succeeded', exitCode: 0, changedPaths: ['src/stops.ts'], handoff: { notes: { ...notes, new: 'Vom Team.' }, git: null } });
  expect((await f.task()).previous).toMatchObject({ runId: run.id, notes: { new: 'Vom Team.' } });
  expect((await f.task()).previous).not.toHaveProperty('moved');
});

it('tells the next card what a finished one left, and that its task changed after the move', async () => {
  const f = await hostedProject(), next = f.create('Tarife');
  await f.client().changeTeamRunOrder({ ...f.scope(), childCardId: next, prerequisiteCardId: f.card, action: 'add', confirmed: true, expectedChildRevision: f.revision(next), expectedPrerequisiteRevision: f.revision(f.card), mutationId: randomUUID() });
  // The latest one only looked at the work. It was stopped by the person who worked with it.
  await f.client().giveAgentContext(f.scope(), given(f.card, { runs: [ownerRun(f.card), ownerRun(f.card, { startedAt: '2026-12-02T10:00:00.000Z', endedAt: '2026-12-02T10:10:00.000Z', finished: false, stopped: true, notes: null, git: null })] }));
  f.store.moveCard({ id: f.card, columnId: f.store.snapshot(f.projectId).columns.find((item) => item.name === 'Done')!.id });
  const release = () => f.client().releaseTeamCards({ ...f.scope(), cardId: f.card, expectedRevision: f.revision(f.card), cardIds: [next], released: true });
  await release();
  expect((await f.task(f.developer, next)).predecessors).toMatchObject([{ cardId: f.card, done: 'confirmed', at: '2026-12-02T10:10:00.000Z', changed: false, notes, git: { files: ['src/stops.ts'] } }]);
  f.store.updateCard({ id: f.card, description: 'Etwas anderes.' });
  await release();
  expect((await f.task(f.developer, next)).predecessors).toMatchObject([{ changed: true }]);
});

it('says that the task was a different one before the move already', async () => {
  const f = await hostedProject(), next = f.create('Tarife');
  await f.client().changeTeamRunOrder({ ...f.scope(), childCardId: next, prerequisiteCardId: f.card, action: 'add', confirmed: true, expectedChildRevision: f.revision(next), expectedPrerequisiteRevision: f.revision(f.card), mutationId: randomUUID() });
  await f.client().giveAgentContext(f.scope(), given(f.card, { runs: [ownerRun(f.card, { changed: true })] }));
  f.store.moveCard({ id: f.card, columnId: f.store.snapshot(f.projectId).columns.find((item) => item.name === 'Done')!.id });
  await f.client().releaseTeamCards({ ...f.scope(), cardId: f.card, expectedRevision: f.revision(f.card), cardIds: [next], released: true });
  expect((await f.task(f.developer, next)).predecessors).toMatchObject([{ cardId: f.card, changed: true }]);
});

it('lets the people who manage the project delete a report, and nobody else', async () => {
  const f = await hostedProject(), run = ownerRun(f.card);
  await f.client().giveAgentContext(f.scope(), given(f.card, { runs: [run] }));
  const remove = (member: typeof f.owner) => f.client(member).deleteMemberRunNotes({ ...f.scope(member), runId: run.runId });
  for (const member of [f.developer, f.viewer]) await expect(remove(member)).rejects.toThrow();
  expect((await f.task()).previous!.notes).toEqual(notes);
  // Another project does not reach it.
  const folder = join(f.store.project(f.projectId).path, 'anderes');
  mkdirSync(folder);
  const other = f.store.createProject({ name: 'Anderes', path: folder }).id;
  addTeamProject(f.store.db, f.owner.credential, other);
  await expect(f.client().deleteMemberRunNotes({ ...f.scope(), projectId: other, runId: run.runId })).rejects.toThrow();
  expect((await f.task()).previous!.notes).toEqual(notes);
  await remove(f.admin);
  expect((await f.task()).previous).toMatchObject({ runId: run.runId, notes: null, git: run.git });
  expect(JSON.stringify(f.store.db.prepare('SELECT * FROM team_moved_runs').all())).not.toContain('Haltestellen');
});

it('goes with its card and keeps no card from being deleted', async () => {
  const f = await hostedProject();
  await f.client().giveAgentContext(f.scope(), given(f.card));
  expect(cardLinks(f.store.db, f.projectId, f.card).other).toBe(false);
  f.store.db.prepare('DELETE FROM cards WHERE id = ?').run(f.card);
  for (const table of ['team_card_paths', 'team_moved_runs']) expect(f.store.db.prepare(`SELECT count(*) FROM ${table}`).pluck().get(), table).toBe(0);
});

it('takes nothing but complete, bounded lists', async () => {
  const f = await hostedProject(), good = given(f.card), [run] = good.runs;
  expect(checkedAgentContext(good)).toEqual(good);
  const wrong: unknown[] = [null, [], {}, { ...good, more: 1 }, { ...good, rules: ['x'.repeat(2_001)] }, { ...good, rules: Array(31).fill('x') }, { ...good, rules: [' '] },
    ...[['/etc/x'], ['../x'], ['a/../b'], ['a\\b'], ['C:/x'], [''], ['/'], ['a\nb'], ['x'.repeat(302)], Array.from({ length: 21 }, (_, index) => `a${index}`), ['a', 'a']].map((entries) => ({ ...good, paths: [{ cardId: f.card, entries }] })),
    { ...good, paths: [...good.paths, ...good.paths] }, { ...good, paths: [{ cardId: 'x', entries: ['a'] }] },
    { ...good, runs: [run, run] }, { ...good, runs: [{ ...run, cardId: 'x' }] }, { ...good, runs: [{ ...run, stopped: 1 }] }, { ...good, runs: [{ ...run, changed: undefined }] }, { ...good, runs: [{ ...run, notes: { new: 'x' } }] }];
  for (const value of wrong) {
    expect(() => checkedAgentContext(value), JSON.stringify(value)?.slice(0, 160)).toThrow('Invalid');
    expect((await f.raw('/agent-context', value)).status, JSON.stringify(value)?.slice(0, 160)).toBe(400);
  }
  expect((await f.raw('/agent-context?x=1', good)).status).toBe(400);
  expect(await f.task()).toMatchObject({ previous: null });
});

it('is not offered by a team server on the device that holds the project, because everything is there already', async () => {
  const f = await teamCardFixture();
  await expect(f.client().giveAgentContext(f.scope, given(f.card.id))).rejects.toThrow(AGENT_CONTEXT_UNSUPPORTED);
  expect((await f.raw('/agent-context', given(f.card.id))).status).toBe(404);
});

it('names on the device of a member only what the commit there holds, because the hosted team server has no files', async () => {
  const path = mkdtempSync(join(tmpdir(), 'branchloom-agent-paths-'));
  onTestFinished(() => rmSync(path, { recursive: true, force: true, maxRetries: 5 }));
  const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', ...args], { cwd: path, encoding: 'utf8' }).trim();
  const file = (name: string) => { mkdirSync(join(path, name, '..'), { recursive: true }); writeFileSync(join(path, name), name); };
  git('init', '-q', '-b', 'main');
  for (const name of ['docs/karte.md', 'src/route.ts']) file(name);
  git('add', '.'); git('commit', '-qm', 'Start');
  const base = git('rev-parse', 'HEAD');
  file('neu.ts'); git('add', '.'); git('commit', '-qm', 'Neu'); file('lose.ts');
  const f = await hostedProject(base);
  await f.client().giveAgentContext(f.scope(), given(f.card, { rules: [], runs: [], paths: [{ cardId: f.card, entries: ['docs/karte.md', 'src/', 'neu.ts', 'lose.ts', 'weg/', 'src', 'docs/karte.md/'] }] }));
  const task = await f.task();
  expect(task.references!.total).toBe(7);
  const said = (folder?: { path: string; at?: string }) => composeStart(memberStartParts({ title: 'Route', description: '', task, ...(folder && { folder }) }));
  expect(said({ path, at: base }).text).toContain('Read first if needed:\n- docs/karte.md\n- src/');
  expect(said({ path, at: base }).text).not.toMatch(/neu|lose|weg|more/);
  expect(said({ path, at: base }).parts.find(({ id }) => id === 'references')).toMatchObject({ count: 2 });
  expect(said({ path }).text).toContain('- neu.ts');
  // Without Git nobody knows, and an agent would only look for files that may not be there.
  expect(said({ path: join(path, 'fehlt') }).text).not.toContain('Read first');
});
