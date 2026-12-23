import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { changeCardWait } from '../../src/main/card-waits';
import { reserveCardSession } from '../../src/main/parallel-runs';
import { missingPredecessorCode } from '../../src/main/predecessor-code';
import { editRunHandoff, recordAgentHandoff, recordFinalHandoff } from '../../src/main/run-handoff';
import { captureRunGit, recordSessionGitResult, recordSessionLaunch } from '../../src/main/session-evidence';
import { cardStartParts, composeStart } from '../../src/main/start-package';
import { saveTeamCoordination } from '../../src/main/team-coordination';
import { listTeamCardRunEvents, setTeamCapabilityGrant } from '../../src/main/team-workspace';
import type { HandoffNotes } from '../../src/shared/run-handoff';
import type { TeamRunNotes } from '../../src/shared/team-earlier-run';
import { teamCardFixture } from './team-card-fixture';

const notes: HandoffNotes = { new: 'Die Route zeigt Haltestellen.', use: 'stops.ts, höchstens 40 Einträge.', checked: 'npm test, grün.', open: 'Umlaute in Namen.' };

/** "Tarife" builds on "Route". Two members work on devices of their own, their agents are only simulated by reports. */
async function fixture() {
  const f = await teamCardFixture();
  for (const who of [f.editor, f.admin]) setTeamCapabilityGrant(f.store.db, f.owner.credential, f.projectId, who.member.id, 'start_agent', true);
  const path = f.store.project(f.projectId).path;
  const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', ...args], { cwd: path, encoding: 'utf8' }).trim();
  git('init', '-q', '-b', 'main');
  // The synthetic team server keeps its files in the same folder.
  writeFileSync(join(path, '.git', 'info', 'exclude'), 'team.sqlite*\n');
  git('commit', '-q', '--allow-empty', '-m', 'Start');
  const next = f.create('Tarife');
  const waits = (cardId: string, first: string) => changeCardWait(f.store, { cardId, prerequisiteCardId: first, waits: true });
  waits(next.id, f.card.id);
  type Who = typeof f.editor;
  const revision = (cardId: string) => f.store.db.prepare('SELECT content_revision FROM cards WHERE id = ?').pluck().get(cardId) as number;
  const target = (who: Who, cardId: string) => ({ ...f.scope, expectedMemberId: who.member.id, cardId, expectedRevision: revision(cardId) });
  const reserve = (who: Who, cardId = next.id) => f.client(who).reserveMemberRun({ ...target(who, cardId), deviceId: randomUUID(), mutationId: randomUUID(), coordinationVersion: 1 });
  const act = (run: { id: string; deviceId: string }) => ({ workspaceId: f.scope.workspaceId, projectId: f.projectId, runId: run.id, deviceId: run.deviceId });
  const run = async (who: Who, handoff?: TeamRunNotes, more: { cardId?: string; state?: 'failed'; changedPaths?: string[] } = {}) => {
    const { run } = await reserve(who, more.cardId ?? f.card.id);
    await f.client(who).claimMemberRun(act(run));
    await f.client(who).reportMemberRun({ ...act(run), state: 'running' });
    await f.client(who).reportMemberRun({ ...act(run), state: more.state ?? 'succeeded', exitCode: more.state ? 1 : 0, changedPaths: more.changedPaths ?? ['src/stops.ts'], ...(handoff && { handoff }) });
    return run;
  };
  const before = async (who: Who = f.admin, cardId = next.id) => (await f.client(who).cardBrief({ ...target(who, cardId), withTask: true }))!.task!.predecessors;
  /** Done by hand and released for the cards behind it. */
  const release = async () => {
    f.store.moveCard({ id: f.card.id, columnId: f.store.snapshot(f.projectId).columns.find((item) => item.name === 'Done')!.id });
    await f.client().releaseTeamCards({ ...f.scope, cardId: f.card.id, expectedRevision: revision(f.card.id), cardIds: [next.id], released: true });
  };
  const commit = (file: string) => { writeFileSync(join(path, file), file); git('add', file); git('commit', '-qm', file); return git('rev-parse', 'HEAD'); };
  /** A run on the device that holds the project. */
  const own = async (cardId: string, file: string, says: string | HandoffNotes = notes) => {
    const agent = f.store.saveAgent({ name: 'Simulated agent', kind: 'custom', command: process.execPath, args: [], model: null, enabled: true });
    const { id } = reserveCardSession(f.store, { cardId, agentId: agent.id });
    recordSessionLaunch(f.store, { sessionId: id, agentName: agent.name, agentKind: agent.kind, mode: 'one-shot', configuredModel: null, configuredEffort: null,
      profileArgumentCount: 0, sources: [], promptDelivery: 'none', git: captureRunGit(path, 'project') });
    if (typeof says !== 'string') recordAgentHandoff(f.store, id, says);
    const made = file && commit(file);
    const ended = f.store.finishSession(id, 'exited', 0);
    if (typeof says === 'string') recordFinalHandoff(f.store, ended, says);
    await recordSessionGitResult(f.store, id, path);
    f.store.db.prepare('DELETE FROM session_finalizations WHERE session_id = ?').run(id);
    return made;
  };
  return { ...f, get store() { return f.store; }, path, git, next, waits, run, reserve, act, target, before, release, commit, own, head: () => git('rev-parse', 'HEAD') };
}

it('gives the next card what the card before left, before the start and with it', async () => {
  const f = await fixture();
  expect(await f.before(f.admin, f.card.id)).toEqual([]);
  await f.run(f.editor, { notes, git: { head: f.head(), committed: false, dirty: true } });
  const [found, ...more] = (await f.before())!;
  expect(more).toEqual([]);
  expect(found).toEqual({ cardId: f.card.id, title: 'Route', done: 'run', at: expect.stringMatching(/^\d{4}-/), changed: false, corrected: false, notes,
    git: { head: f.head(), committed: false, dirty: true, files: ['src/stops.ts'], fileCount: 1 }, code: { commit: null, reason: 'apart' } });
  const { run } = await f.reserve(f.admin);
  expect(run.task!.predecessors).toEqual([found]);
  expect((await f.client(f.admin).claimMemberRun(f.act(run))).run.task!.predecessors).toEqual([found]);
});

it('says nothing about a card that is still open or only stands further back', async () => {
  const f = await fixture();
  expect(await f.before()).toEqual([]);
  const last = f.create('Fahrplan');
  f.waits(last.id, f.next.id);
  await f.run(f.editor, { notes, git: null });
  expect(await f.before(f.admin, last.id)).toEqual([]);
  await f.run(f.admin, { notes: { ...notes, new: 'Tarife je Zone.' }, git: null }, { cardId: f.next.id });
  expect((await f.before(f.admin, last.id))!.map(({ title, notes: left }) => [title, left!.new])).toEqual([['Tarife', 'Tarife je Zone.']]);
});

it('keeps it away from everybody who may not start agents', async () => {
  const f = await fixture();
  await f.run(f.editor, { notes, git: { head: f.head(), committed: false, dirty: true } });
  await expect(f.before(f.viewer)).rejects.toThrow('not permitted');
  const { run } = await f.reserve(f.admin);
  const claimed = await f.client(f.admin).claimMemberRun(f.act(run));
  expect(JSON.stringify(claimed)).toContain('Haltestellen');
  const key = { workspaceId: f.scope.workspaceId, projectId: f.projectId };
  const seen = JSON.stringify([await f.client(f.viewer).board({ ...key, expectedMemberId: f.viewer.member.id }), await f.client(f.viewer).memberRunForCard({ ...key, cardId: f.next.id }),
    listTeamCardRunEvents(f.store.db, f.viewer.credential, f.projectId, f.next.id), await f.client(f.admin).reportMemberRun({ ...f.act(run), state: 'running' })]);
  expect(seen).toContain(run.id);
  expect(seen).not.toMatch(/Haltestellen|höchstens 40|Umlaute/);
});

it('hands out no words that somebody deleted after the reservation', async () => {
  const f = await fixture();
  const first = await f.run(f.editor, { notes, git: null });
  const { run } = await f.reserve(f.admin);
  await f.client(f.editor).deleteMemberRunNotes({ ...f.scope, expectedMemberId: f.editor.member.id, runId: first.id });
  expect(run.task!.predecessors![0]!.notes).toEqual(notes);
  expect((await f.client(f.admin).claimMemberRun(f.act(run))).run.task!.predecessors).toMatchObject([{ title: 'Route', notes: null }]);
});

it('leaves the cards of one agreement to the agreement and still names one from outside', async () => {
  const f = await fixture();
  const outside = f.create('Zonen');
  f.waits(f.next.id, outside.id);
  await f.run(f.editor, { notes: { ...notes, new: 'Zonen A bis C.' }, git: null }, { cardId: outside.id });
  await f.release();
  expect((await f.before())!.map(({ title }) => title)).toEqual(['Zonen', 'Route']);
  saveTeamCoordination(f.store, { workspaceId: f.scope.workspaceId, projectId: f.projectId, credential: f.owner.credential, cardId: f.next.id, cardIds: [f.next.id, f.card.id],
    groupId: null, expectedRevision: 0, agreement: 'Gemeinsames Format' });
  expect((await f.before())!.map(({ title }) => title)).toEqual(['Zonen']);
});

it('names a card a person finished without a run and keeps the report of a failed one to itself', async () => {
  const f = await fixture();
  await f.release();
  const empty = { cardId: f.card.id, title: 'Route', done: 'user', at: '', changed: false, corrected: false, notes: null, git: null, code: null };
  expect(await f.before()).toEqual([empty]);
  const other = await fixture();
  await other.run(other.editor, { notes, git: { head: other.head(), committed: false, dirty: true } }, { state: 'failed' });
  await other.release();
  expect(await other.before()).toEqual([{ ...empty, cardId: other.card.id, at: expect.stringMatching(/^\d{4}-/), code: { commit: null, reason: 'apart' } }]);
});

it('hands on what a run on the device with the project left, and says whether its code is in the project', async () => {
  const f = await fixture();
  const made = await f.own(f.card.id, 'stops.ts');
  await f.release();
  const git = { head: made, committed: true, dirty: false, files: ['stops.ts'], fileCount: 1 };
  expect(await f.before()).toEqual([{ cardId: f.card.id, title: 'Route', done: 'run', at: expect.stringMatching(/^\d{4}-/), changed: false, corrected: false, notes, git,
    code: { commit: made, reason: null } }]);
  // The project went back to an older commit.
  f.git('reset', '-q', '--hard', 'HEAD~1');
  expect((await f.before())![0]!.code).toEqual({ commit: made, reason: 'apart' });
});

it('gives the next run of the same card the last report, wherever that run was', async () => {
  const f = await fixture();
  const previous = async () => (await f.client(f.admin).cardBrief({ ...f.target(f.admin, f.card.id), withTask: true }))!.task!.previous;
  await f.run(f.editor, { notes: { ...notes, new: 'Vom Mitglied.' }, git: null });
  const made = await f.own(f.card.id, 'stops.ts');
  expect(await previous()).toMatchObject({ onHost: true, finished: true, edited: false, notes, git: { head: made, committed: true, dirty: false, files: ['stops.ts'], fileCount: 1 } });
  await f.run(f.editor, { notes: { ...notes, new: 'Wieder vom Mitglied.' }, git: null });
  const again = await previous();
  expect(again!.notes!.new).toBe('Wieder vom Mitglied.');
  expect(again).not.toHaveProperty('onHost');
});

it('keeps an answer on its device that nobody wrote as a handoff, until the person makes it one', async () => {
  const f = await fixture();
  await f.own(f.card.id, 'stops.ts', 'Nein, das Budget reicht dafür nicht.');
  await f.release();
  expect(await f.before()).toMatchObject([{ notes: null, git: { files: ['stops.ts'] } }]);
  const session = f.store.db.prepare('SELECT id FROM sessions WHERE card_id = ?').pluck().get(f.card.id) as string;
  editRunHandoff(f.store, { projectId: f.projectId, sessionId: session, notes });
  expect(await f.before()).toMatchObject([{ notes, corrected: true }]);
});

it('hands on what the agent marked as a handoff in its last message, and nothing around it', async () => {
  const f = await fixture();
  await f.own(f.card.id, 'stops.ts', 'Fertig, das Budget reicht.\n\n## Handoff\nNew: Die Route zeigt Haltestellen.\nOpen: Umlaute in Namen.');
  await f.release();
  expect(await f.before()).toMatchObject([{ notes: { new: notes.new, use: '', checked: '', open: notes.open }, corrected: false }]);
});

it('names no file that may have nothing to do with the run or that is meant to stay secret', async () => {
  const f = await fixture();
  await f.own(f.card.id, '.env.local');
  await f.release();
  expect((await f.before())![0]!.git).toMatchObject({ committed: true, files: [], fileCount: 0 });
  const other = await fixture();
  for (let index = 1; index <= 9; index++) writeFileSync(join(other.path, `Notizen ${index}.txt`), 'x');
  await other.own(other.card.id, 'stops.ts');
  await other.release();
  expect((await other.before())![0]!.git).toMatchObject({ committed: true, dirty: true, files: [], fileCount: 0 });
  // Without a commit nobody can tell what of it the run did.
  await other.own(other.card.id, '');
  const last = (await other.client(other.admin).cardBrief({ ...other.target(other.admin, other.card.id), withTask: true }))!.task!.previous;
  expect(last).toMatchObject({ onHost: true, notes, git: null });
});

it('checks a stored text again before it leaves the device', async () => {
  const f = await fixture();
  const text = JSON.stringify({ ...notes, use: `Liegt in ${'/ho'}me/maria/stops.ts` });
  const { id } = await f.run(f.editor, { notes, git: null });
  await f.release();
  f.store.db.prepare("UPDATE team_member_runs SET handoff_json = json_set(handoff_json, '$.notes', json(?)) WHERE id = ?").run(text, id);
  expect(await f.before()).toMatchObject([{ notes: { ...notes, use: '' } }]);
  await f.own(f.card.id, 'stops.ts');
  f.store.db.prepare('UPDATE run_handoffs SET notes_json = ?').run(text);
  await f.release();
  expect(await f.before()).toMatchObject([{ notes: { ...notes, use: '' }, git: { files: ['stops.ts'] } }]);
});

it('puts the reports of both devices together when the last run changed nothing', async () => {
  const f = await fixture();
  await f.own(f.card.id, 'stops.ts');
  await f.run(f.editor, { notes: { new: '', use: '', checked: 'Alles noch einmal geprüft.', open: '' }, git: { head: f.head(), committed: false, dirty: false } }, { changedPaths: [] });
  await f.release();
  expect(await f.before()).toMatchObject([{ title: 'Route', done: 'run', notes: { ...notes, checked: 'Alles noch einmal geprüft.' }, git: { files: ['stops.ts'] } }]);
});

it('asks the last device that changed something where its code is', async () => {
  const f = await fixture();
  await f.run(f.editor, { notes, git: { head: f.head(), committed: false, dirty: true } });
  const made = await f.own(f.card.id, 'stops.ts');
  await f.release();
  expect(await f.before()).toMatchObject([{ notes, code: { commit: made, reason: null } }]);
});

it('does not call a commit complete that left changes behind', async () => {
  const f = await fixture();
  const head = f.commit('stops.ts');
  f.git('reset', '-q', '--hard', 'HEAD~1');
  await f.run(f.editor, { notes, git: { head, committed: true, dirty: true } });
  f.git('merge', '-q', head);
  await f.release();
  expect((await f.before())![0]!.code).toEqual({ commit: head, reason: 'unknown' });
});

it('hides a title that looks like a credential, as the board does', async () => {
  const f = await fixture();
  f.store.updateCard({ id: f.card.id, title: `Zugang ${'gh'}p_${'a1B2'.repeat(9)}` });
  await f.release();
  expect((await f.before())![0]!.title).toBe('[Sensitive title hidden]');
});

it('knows code that was taken over into the project and does not guess otherwise', async () => {
  const f = await fixture();
  const run = await f.run(f.editor, { notes, git: { head: f.head(), committed: false, dirty: true } });
  const taken = f.commit('stops.ts');
  await f.release();
  // The project moved on. Nobody knows yet whether that has to do with this run.
  expect((await f.before())![0]!.code).toEqual({ commit: null, reason: 'unknown' });
  f.store.db.exec('CREATE TABLE IF NOT EXISTS team_member_result_transfers (transfer_id TEXT PRIMARY KEY, manifest_json TEXT NOT NULL, manifest_hash TEXT NOT NULL, received_at TEXT NOT NULL)');
  const transfer = randomUUID();
  f.store.db.prepare('INSERT INTO team_member_result_transfers VALUES (?, ?, ?, ?)').run(transfer, JSON.stringify({ runId: randomUUID() }), 'x', new Date().toISOString());
  f.store.db.prepare(`INSERT INTO integration_items (project_id, card_id, source_kind, transfer_id, repository_key, target_branch, source_head, target_head, card_fingerprint, state, created_at, updated_at, integrated_head)
    VALUES (?, ?, 'member-transfer', ?, 'x', 'main', ?, ?, 'x', 'integrated', '', '', ?)`).run(f.projectId, f.card.id, transfer, taken, taken, taken);
  // The result of another run says nothing about this one.
  expect((await f.before())![0]!.code).toEqual({ commit: null, reason: 'unknown' });
  f.store.db.prepare('UPDATE team_member_result_transfers SET manifest_json = ?').run(JSON.stringify({ runId: run.id }));
  expect((await f.before())![0]!.code).toEqual({ commit: taken, reason: null });
  // The next run starts from an older commit than the one that took it over.
  f.git('reset', '-q', '--hard', 'HEAD~1');
  expect((await f.before())![0]!.code).toEqual({ commit: null, reason: 'apart' });
  f.git('reset', '-q', '--hard', taken);
  // Taking it over does not stop a start that was already reserved.
  f.store.db.prepare('DELETE FROM integration_items').run();
  const { run: reserved } = await f.reserve(f.admin);
  f.store.db.prepare(`INSERT INTO integration_items (project_id, card_id, source_kind, transfer_id, repository_key, target_branch, source_head, target_head, card_fingerprint, state, created_at, updated_at, integrated_head)
    VALUES (?, ?, 'member-transfer', ?, 'x', 'main', ?, ?, 'x', 'integrated', '', '', ?)`).run(f.projectId, f.card.id, transfer, taken, taken, taken);
  expect((await f.client(f.admin).claimMemberRun(f.act(reserved))).run.task!.predecessors![0]!.code).toEqual({ commit: taken, reason: null });
});

it('says when the task of the card changed after its run and when a person corrected the report', async () => {
  const f = await fixture();
  const run = await f.run(f.editor, { notes, git: null });
  f.store.db.prepare("UPDATE team_member_runs SET handoff_json = json_set(handoff_json, '$.editedAt', '2026-01-01T00:00:00.000Z') WHERE id = ?").run(run.id);
  f.store.updateCard({ id: f.card.id, description: 'Auch Nachtbusse.' });
  await f.release();
  expect((await f.before())![0]).toMatchObject({ changed: true, corrected: true, notes });
});

it('hands the result of a member to a card that starts on the device with the project', async () => {
  const f = await fixture();
  await f.run(f.editor, { notes, git: { head: f.head(), committed: false, dirty: true } });
  await f.release();
  const { text } = composeStart(cardStartParts(f.store, { cardId: f.next.id, checkout: { path: f.path, ownFolder: false } }));
  expect(text).toContain(`- Route: finished ${new Date().toISOString().slice(0, 10)}.\n  New: Die Route zeigt Haltestellen.\n`);
  expect(text).toContain('  Files: src/stops.ts');
  expect(text).toContain('- Route: not merged into the project yet');
  // The person decides before the start, as for a card of this device.
  expect(missingPredecessorCode(f.store, f.next.id, false)).toEqual([{ cardId: f.card.id, title: 'Route', reason: 'apart', accepted: false }]);
});
