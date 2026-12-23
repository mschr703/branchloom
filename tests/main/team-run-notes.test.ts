import { randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { deleteRunHandoff, editRunHandoff, previousRunText, runHandoffs } from '../../src/main/run-handoff';
import { saveTeamCoordination } from '../../src/main/team-coordination';
import { listTeamCardRunEvents, setTeamCapabilityGrant } from '../../src/main/team-workspace';
import type { HandoffNotes } from '../../src/shared/run-handoff';
import type { TeamRunNotes } from '../../src/shared/team-earlier-run';
import { teamCardFixture } from './team-card-fixture';

const notes: HandoffNotes = { new: 'Die Route zeigt Haltestellen.', use: 'stops.ts, höchstens 40 Einträge.', checked: 'npm test, grün.', open: 'Umlaute in Namen.' };

/** Two members with their own devices on a real local coordinator. Agents are only simulated by their reports. */
async function fixture() {
  const f = await teamCardFixture();
  for (const who of [f.editor, f.admin]) setTeamCapabilityGrant(f.store.db, f.owner.credential, f.projectId, who.member.id, 'start_agent', true);
  const path = f.store.project(f.projectId).path;
  const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', ...args], { cwd: path, encoding: 'utf8' }).trim();
  git('init', '-q', '-b', 'main');
  git('commit', '-q', '--allow-empty', '-m', 'Start');
  const head = git('rev-parse', 'HEAD');
  type Who = typeof f.editor;
  const revision = () => f.store.db.prepare('SELECT content_revision FROM cards WHERE id = ?').pluck().get(f.card.id) as number;
  const target = (who: Who) => ({ ...f.scope, expectedMemberId: who.member.id, cardId: f.card.id, expectedRevision: revision() });
  const reserve = (who: Who, deviceId = randomUUID()) => f.client(who).reserveMemberRun({ ...target(who), deviceId, mutationId: randomUUID(), coordinationVersion: 1 });
  const act = (run: { id: string; deviceId: string }) => ({ workspaceId: f.scope.workspaceId, projectId: f.projectId, runId: run.id, deviceId: run.deviceId });
  const run = async (who: Who, handoff?: unknown, more: { state?: 'succeeded' | 'failed'; changedPaths?: string[] } = {}) => {
    const { run } = await reserve(who);
    expect((await f.client(who).claimMemberRun(act(run))).claimed).toBe(true);
    const report = { ...act(run), state: more.state ?? 'succeeded' as const, exitCode: more.state === 'failed' ? 1 : 0, changedPaths: more.changedPaths ?? ['src/stops.ts'],
      ...(handoff !== undefined && { handoff: handoff as TeamRunNotes }) };
    await f.client(who).reportMemberRun(report);
    return { run, report };
  };
  const previous = async (who: Who) => (await f.client(who).cardBrief({ ...target(who), withTask: true }))!.task!.previous;
  return { ...f, get store() { return f.store; }, path, head, git, run, reserve, act, previous, target };
}

it('gives the next run of the card what the last one left, before the start and with it', async () => {
  const f = await fixture();
  expect(await f.previous(f.editor)).toBeNull();
  const { run } = await f.run(f.editor, { notes, git: { head: f.head, committed: true, dirty: false } }, { changedPaths: ['src/stops.ts', 'src/route.ts'] });
  const left = await f.previous(f.admin);
  expect(left).toEqual({ runId: run.id, startedAt: expect.any(String), endedAt: expect.any(String), finished: true, edited: false, notes,
    git: { head: f.head, committed: true, dirty: false, files: ['src/stops.ts', 'src/route.ts'], fileCount: 2 } });
  const next = await f.reserve(f.admin);
  expect(next.run.task!.previous).toEqual(left);
  expect((await f.client(f.admin).claimMemberRun(f.act(next.run))).run.task!.previous).toEqual(left);
});

it('takes the newest run that left something, also one that failed', async () => {
  const f = await fixture();
  await f.run(f.editor, { notes, git: null });
  await f.run(f.admin, { notes: { ...notes, new: 'Nur der Anfang.' }, git: null }, { state: 'failed' });
  expect(await f.previous(f.editor)).toMatchObject({ finished: false, notes: { new: 'Nur der Anfang.' }, git: null });
  // A run that changed nothing and says nothing does not hide it.
  await f.run(f.editor, undefined, { changedPaths: [] });
  expect(await f.previous(f.editor)).toMatchObject({ notes: { new: 'Nur der Anfang.' } });
  // One without a report did work on the card, so the older report is no longer the last word.
  await f.run(f.editor);
  expect(await f.previous(f.editor)).toMatchObject({ finished: true, notes: null, git: null });
});

it('keeps the report away from everybody who may not start agents', async () => {
  const f = await fixture();
  const { run, report } = await f.run(f.editor, { notes, git: { head: f.head, committed: false, dirty: true } });
  await expect(f.previous(f.viewer)).rejects.toThrow('not permitted');
  const seen = JSON.stringify([await f.client(f.viewer).board({ ...f.scope, expectedMemberId: f.viewer.member.id }), await f.client(f.owner as never).board(f.scope).catch(() => null),
    listTeamCardRunEvents(f.store.db, f.owner.credential, f.projectId, f.card.id), await f.client(f.editor).reportMemberRun(report),
    await f.client(f.viewer).memberRunForCard({ workspaceId: f.scope.workspaceId, projectId: f.projectId, cardId: f.card.id })]);
  expect(seen).toContain(run.id);
  expect(seen).not.toMatch(/Haltestellen|stops\.ts, höchstens|Umlaute/);
});

it('leaves out words that look like credentials or private paths and keeps the report of the run', async () => {
  const f = await fixture();
  await f.run(f.editor, { notes: { ...notes, use: `Schlüssel ${'ghp_' + 'a1B2'.repeat(9)} nehmen.`, open: 'Siehe C:\\Users\\Synthetic\\plan.txt' }, git: null });
  expect(await f.previous(f.editor)).toMatchObject({ finished: true, notes: { new: notes.new, checked: notes.checked, use: '', open: '' } });
  await f.run(f.editor, { notes: { new: 3 }, git: 'x' });
  expect(await f.previous(f.editor)).toMatchObject({ finished: true, notes: null, git: null });
});

it('lets the member of the run and admins delete the words for good', async () => {
  const f = await fixture();
  const { run, report } = await f.run(f.editor, { notes, git: { head: f.head, committed: false, dirty: true } });
  const remove = (who: typeof f.editor) => f.client(who).deleteMemberRunNotes({ ...f.scope, expectedMemberId: who.member.id, runId: run.id });
  const other = await f.run(f.admin, undefined, { changedPaths: [] });
  await expect(f.client(f.editor).deleteMemberRunNotes({ ...f.scope, expectedMemberId: f.editor.member.id, runId: other.run.id })).rejects.toThrow('HTTP 400');
  await expect(remove(f.viewer)).rejects.toThrow();
  await remove(f.editor);
  expect(await f.previous(f.editor)).toMatchObject({ notes: null, git: { dirty: true, files: ['src/stops.ts'] } });
  // A device that repeats its report after a lost answer does not bring them back.
  await f.client(f.editor).reportMemberRun(report);
  expect((await f.previous(f.editor))!.notes).toBeNull();
  const again = await f.run(f.editor, { notes, git: null });
  await f.client(f.admin).deleteMemberRunNotes({ ...f.scope, expectedMemberId: f.admin.member.id, runId: again.run.id });
  expect((await f.previous(f.editor))!.notes).toBeNull();
});

it('refuses a start once the words are gone that were reserved with it', async () => {
  const f = await fixture();
  const { run } = await f.run(f.editor, { notes, git: null });
  const next = await f.reserve(f.admin);
  await f.client(f.editor).deleteMemberRunNotes({ ...f.scope, expectedMemberId: f.editor.member.id, runId: run.id });
  await expect(f.client(f.admin).claimMemberRun(f.act(next.run))).rejects.toThrow('Reload');
});

it('shows the run of a member on the device that holds the project and hands it to the next run there', async () => {
  const f = await fixture();
  const { run } = await f.run(f.editor, { notes, git: { head: f.head, committed: true, dirty: false } });
  const key = { projectId: f.projectId, cardId: f.card.id };
  expect(runHandoffs(f.store, key)).toEqual([expect.objectContaining({ sessionId: run.id, finished: true, state: 'exited', notes, editedAt: null, agentName: 'editor' })]);
  const text = previousRunText(f.store, f.card.id, f.path, 1500);
  expect(text).toContain('Unverified report of an agent');
  expect(text).toContain('Its changes are only in this folder if someone took them over.');
  expect(text).toContain('- New: Die Route zeigt Haltestellen.');
  expect(text).not.toContain('editor');
  const edited = editRunHandoff(f.store, { projectId: f.projectId, sessionId: run.id, notes: { ...notes, open: '' } });
  expect(edited[0]).toMatchObject({ notes: { open: '' }, editedAt: expect.any(String) });
  expect(await f.previous(f.admin)).toMatchObject({ edited: true, notes: { open: '' } });
  expect(deleteRunHandoff(f.store, { projectId: f.projectId, sessionId: run.id })[0]).toMatchObject({ notes: null, git: { fileCount: 1 } });
});

it('keeps nothing of a run in an own repository, whose readers may be others', async () => {
  const f = await fixture();
  const { run } = await f.reserve(f.editor);
  await f.client(f.editor).claimMemberRun(f.act(run));
  const own = f.store.db.prepare('UPDATE team_member_runs SET base_revision = -1 WHERE id = ?');
  own.run(run.id);
  await f.client(f.editor).reportMemberRun({ ...f.act(run), state: 'failed', exitCode: 1, changedPaths: [], handoff: { notes, git: null } });
  expect(f.store.db.prepare('SELECT state, handoff_json FROM team_member_runs WHERE id = ?').get(run.id)).toEqual({ state: 'failed', handoff_json: null });
  // Not even the names of its files.
  own.run((await f.run(f.editor)).run.id);
  expect(await f.previous(f.editor)).toBeNull();
});

it('leaves cards of a team agreement to the agreement', async () => {
  const f = await fixture();
  await f.run(f.editor, { notes, git: null });
  const other = f.create('Tarife');
  saveTeamCoordination(f.store, { workspaceId: f.scope.workspaceId, projectId: f.projectId, credential: f.owner.credential, cardId: f.card.id, cardIds: [f.card.id, other.id],
    groupId: null, expectedRevision: 0, agreement: 'Gemeinsames Format' });
  expect(await f.previous(f.editor)).toBeUndefined();
  const { run, coordination } = await f.reserve(f.editor);
  expect(run.task).not.toHaveProperty('previous');
  await f.client(f.editor).claimMemberRun({ ...f.act(run), coordination });
  await f.client(f.editor).reportMemberRun({ ...f.act(run), state: 'failed', exitCode: 1, changedPaths: [], handoff: { notes, git: null } });
  expect(f.store.db.prepare('SELECT state, handoff_json FROM team_member_runs WHERE id = ?').get(run.id)).toEqual({ state: 'failed', handoff_json: null });
});

it('deletes nothing without the right to start agents and nothing of another project', async () => {
  const f = await fixture();
  const { run } = await f.run(f.editor, { notes, git: null });
  const folder = join(f.path, 'elsewhere');
  mkdirSync(folder);
  const elsewhere = f.store.createProject({ name: 'Anderes', path: folder }).id;
  expect(() => deleteRunHandoff(f.store, { projectId: elsewhere, sessionId: run.id })).toThrow();
  setTeamCapabilityGrant(f.store.db, f.owner.credential, f.projectId, f.editor.member.id, 'start_agent', false);
  await expect(f.client(f.editor).deleteMemberRunNotes({ ...f.scope, expectedMemberId: f.editor.member.id, runId: run.id })).rejects.toThrow('not permitted');
  expect(await f.previous(f.admin)).toMatchObject({ notes });
});
