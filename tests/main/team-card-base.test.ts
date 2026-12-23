import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { cardBase } from '../../src/main/git-defaults';
import { reserveCardSession, setCardRunDependencies } from '../../src/main/parallel-runs';
import { saveTeamCoordination } from '../../src/main/team-coordination';
import { claimTeamMemberRun, reportTeamMemberRun, reserveTeamMemberRun, setTeamCapabilityGrant } from '../../src/main/team-workspace';
import { teamRunGate } from '../../src/main/team-run-gate';
import { checkedTeamBase, TEAM_BASE_GROUPED, TEAM_BASE_UNKNOWN, type TeamBaseSetting } from '../../src/shared/team-card-base';
import { teamCardFixture } from './team-card-fixture';

async function fixture() {
  const f = await teamCardFixture();
  for (const capability of ['manage_task', 'start_agent'] as const)
    setTeamCapabilityGrant(f.store.db, f.owner.credential, f.projectId, f.editor.member.id, capability, true);
  const path = f.store.project(f.projectId).path;
  const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', ...args], { cwd: path, encoding: 'utf8' }).trim();
  git('init', '-q', '-b', 'main');
  let files = 0;
  const commit = () => {
    writeFileSync(join(path, `file-${++files}.txt`), String(files));
    git('add', `file-${files}.txt`);
    git('commit', '-q', '-m', `Step ${files}`);
    return git('rev-parse', 'HEAD');
  };
  const first = commit();
  git('branch', 'release/2');
  const head = commit();
  const release: TeamBaseSetting = { branch: 'release/2', commit: first };
  const revision = (cardId = f.card.id) => f.store.db.prepare('SELECT content_revision FROM cards WHERE id=?').pluck().get(cardId) as number;
  const change = (base: TeamBaseSetting | null, cardId = f.card.id, member = f.editor.member.id) =>
    ({ ...f.scope, expectedMemberId: member, cardId, expectedRevision: revision(cardId), mutationId: randomUUID(), base });
  const read = async (member: Parameters<typeof f.client>[0] = f.editor, cardId = f.card.id) =>
    (await f.client(member).board({ ...f.scope, expectedMemberId: member!.member.id })).cards.find(card => card.id === cardId)!;
  const reserve = (cardId = f.card.id) => reserveTeamMemberRun(f.store, { credential: f.editor.credential, projectId: f.projectId, cardId,
    deviceId: randomUUID(), mutationId: randomUUID(), expectedRevision: revision(cardId), coordinationVersion: 1 }).run;
  const claim = (run: ReturnType<typeof reserve>) => claimTeamMemberRun(f.store, { credential: f.editor.credential, projectId: f.projectId, runId: run.id, deviceId: run.deviceId });
  return { ...f, get store() { return f.store; }, git, commit, first, head, release, revision, change, read, reserve, claim };
}

it('shares the base of a card with everybody who can read the board and names who chose it', async () => {
  const f = await fixture();
  expect((await f.client(f.editor).board({ ...f.scope, expectedMemberId: f.editor.member.id })).supportsCardBases).toBe(true);
  expect((await f.read()).base).toBeUndefined();
  const input = f.change(f.release);
  expect(await f.client(f.editor).setCardBase(input)).toEqual({ cardId: f.card.id, revision: 1, base: f.release, repeated: false });
  for (const member of [f.editor, f.viewer, f.admin]) expect(await f.read(member)).toMatchObject({ revision: 1, base: { ...f.release, by: f.editor.member.id } });
  // A lost reply repeats the same request and changes nothing twice.
  expect(await f.client(f.editor).setCardBase(input)).toMatchObject({ revision: 1, repeated: true });
  await expect(f.client(f.editor).setCardBase({ ...input, base: null })).rejects.toThrow('Mutation ID');
  await f.restart();
  expect((await f.read()).base).toMatchObject(f.release);
  expect(await f.client(f.editor).setCardBase(f.change(null))).toMatchObject({ revision: 2, base: null });
  expect((await f.read()).base).toBeUndefined();
});

it('refuses a stale card, a reader, another account, an archived card and a commit the host does not have', async () => {
  const f = await fixture();
  const stale = f.change(null);
  await f.client(f.editor).setCardBase(f.change(f.release));
  await expect(f.client(f.editor).setCardBase(stale)).rejects.toThrow('Card changed');
  await expect(f.client(f.viewer).setCardBase(f.change(null, f.card.id, f.viewer.member.id))).rejects.toThrow('not permitted');
  expect((await f.raw(`/cards/${f.card.id}/base`, f.change(null))).status).toBe(403);
  await expect(f.client(f.editor).setCardBase(f.change(f.release))).rejects.toThrow('already starts from');
  await expect(f.client(f.editor).setCardBase(f.change({ branch: 'other', commit: 'b'.repeat(40) }))).rejects.toThrow(TEAM_BASE_UNKNOWN);
  f.store.setCardArchived({ id: f.card.id, archived: true });
  await expect(f.client(f.editor).setCardBase(f.change(null))).rejects.toThrow();
  expect(f.store.db.prepare('SELECT branch FROM team_card_bases').pluck().all()).toEqual(['release/2']);
});

it('never accepts a path, an option or something that is not a full commit', () => {
  const commit = 'a'.repeat(40);
  for (const value of [null, [], { branch: 'main' }, { branch: 'main', commit, path: '/x' }, { branch: '-f', commit }, { branch: 'a b', commit }, { branch: 'C:\\x', commit },
    { branch: '/etc', commit }, { branch: 'a..b', commit }, { branch: 'x.lock', commit }, { branch: 'a/', commit }, { branch: 'x'.repeat(201), commit },
    { branch: 'main', commit: 'HEAD' }, { branch: 'main', commit: commit.slice(1) }, { branch: 'main', commit: '0'.repeat(40) }])
    expect(() => checkedTeamBase(value), JSON.stringify(value)).toThrow('Invalid team card base');
  for (const branch of ['main', 'release/2', 'feature/über-uns', 'v1.2']) expect(checkedTeamBase({ branch, commit })).toEqual({ branch, commit });
});

it('refuses extra fields and a branch that looks like a key', async () => {
  const f = await fixture();
  const send = (input: object) => fetch(f.address() + `/v1/projects/${f.projectId}/cards/${f.card.id}/base`, { method: 'POST',
    headers: { Authorization: 'Bearer ' + f.editor.credential, 'Content-Type': 'application/json' }, body: JSON.stringify(input) });
  expect((await send({ ...f.change(f.release), path: 'x' })).status).toBe(400);
  expect((await send(f.change({ ...f.release, branch: 'sk-' + 'a1B2'.repeat(12) }))).status).toBe(400);
  expect(f.store.db.prepare('SELECT count(*) FROM team_card_bases').pluck().get()).toBe(0);
});

it('starts a run of a member from the base of the card, also after the project branch moved on', async () => {
  const f = await fixture();
  const free = f.create('Free');
  await f.client(f.editor).setCardBase(f.change(f.release));
  const run = f.reserve(), other = f.reserve(free.id);
  expect(run).toMatchObject({ baseCommit: f.first, baseBranch: 'release/2' });
  expect(other.baseCommit).toBe(f.head);
  expect(other.baseBranch).toBeUndefined();
  f.commit();
  expect(f.claim(run)).toMatchObject({ claimed: true, run: { baseCommit: f.first, baseBranch: 'release/2' } });
  expect(() => f.claim(other)).toThrow('Host Git base changed');
  // Nobody moves the base under a running agent.
  await expect(f.client(f.editor).setCardBase(f.change(null))).rejects.toThrow();
  expect((await f.read()).memberRun).toMatchObject({ baseBranch: 'release/2' });
});

it('refuses a reservation prepared for the earlier base', async () => {
  const f = await fixture();
  const prepared = f.revision();
  await f.client(f.editor).setCardBase(f.change(f.release));
  expect(() => reserveTeamMemberRun(f.store, { credential: f.editor.credential, projectId: f.projectId, cardId: f.card.id, deviceId: randomUUID(),
    mutationId: randomUUID(), expectedRevision: prepared, coordinationVersion: 1 })).toThrow('Card changed');
});

it('accepts the result of an earlier card only when both start from the same commit', async () => {
  const f = await fixture();
  const next = f.create('Next');
  setCardRunDependencies(f.store, { cardId: next.id, prerequisiteCardIds: [f.card.id] });
  await f.client(f.editor).setCardBase(f.change(f.release));
  const run = f.reserve();
  f.claim(run);
  const report = { credential: f.editor.credential, projectId: f.projectId, runId: run.id, deviceId: run.deviceId };
  reportTeamMemberRun(f.store, { ...report, state: 'running' });
  reportTeamMemberRun(f.store, { ...report, state: 'succeeded', exitCode: 0, changedPaths: ['a.txt'] });
  expect(teamRunGate(f.store, f.projectId, next.id)).toMatchObject({ canStart: false, dependencies: [{ detail: expect.stringContaining('Git-Ausgangsstand') }] });
  await f.client(f.editor).setCardBase(f.change(f.release, next.id));
  expect(teamRunGate(f.store, f.projectId, next.id)).toMatchObject({ canStart: true, dependencies: [{ status: 'member', runId: run.id }] });
  // The board asks for both cards at once and must not mix up their bases.
  expect((await f.read(f.editor, next.id)).runGate).toMatchObject({ canStart: true });
});

it('keeps cards of one agreement on the same base', async () => {
  const f = await fixture();
  const peer = f.create('Peer');
  const group = (cardIds: string[]) => saveTeamCoordination(f.store, { credential: f.owner.credential, workspaceId: f.owner.workspaceId, projectId: f.projectId,
    expectedMemberId: f.owner.owner.id, cardId: f.card.id, cardIds, agreement: 'Same names', groupId: null, expectedRevision: 0 });
  await f.client(f.editor).setCardBase(f.change(f.release));
  expect(() => group([f.card.id, peer.id])).toThrow(TEAM_BASE_GROUPED);
  await f.client(f.editor).setCardBase(f.change(null));
  group([f.card.id, peer.id]);
  await expect(f.client(f.editor).setCardBase(f.change(f.release))).rejects.toThrow(TEAM_BASE_GROUPED);
});

it('gives the runs of the owner the same commit and keeps a folder that exists', async () => {
  const f = await fixture();
  await f.client(f.editor).setCardBase(f.change(f.release));
  expect(cardBase(f.store, f.projectId, f.card.id)).toEqual({ ref: f.first, name: 'release/2', commit: f.first });
  // The branch moves on. The card keeps the commit everybody agreed on.
  f.git('branch', '-f', 'release/2', f.head);
  expect(cardBase(f.store, f.projectId, f.card.id)?.commit).toBe(f.first);
  const session = reserveCardSession(f.store, { cardId: f.card.id, agentId: f.store.agents()[0]!.id });
  await expect(f.client(f.editor).setCardBase(f.change(null))).rejects.toThrow('active agent run');
  f.store.finishSession(session.id, 'exited', 0);
  const path = f.store.project(f.projectId).path;
  f.store.db.prepare('INSERT INTO card_worktrees (card_id, project_id, source_root, path, branch, created_at) VALUES (?, ?, ?, ?, ?, ?)')
    .run(f.card.id, f.projectId, path, join(path, 'card'), 'branchloom/card', new Date().toISOString());
  await expect(f.client(f.editor).setCardBase(f.change(null))).rejects.toThrow('already has a work folder');
});

it('moves the finished run of a card with an own base to the review column like any other', async () => {
  const f = await fixture();
  const columns = f.store.snapshot(f.projectId).columns, column = (name: string) => columns.find(item => item.name === name)!.id;
  await f.client().saveTeamMemberReviewRoute({ workspaceId: f.scope.workspaceId, projectId: f.projectId, memberId: f.owner.owner.id, expectedRevision: 0, enabled: true,
    columns: { sourceColumnId: column('Executing'), targetColumnId: column('Review') } });
  const cardId = f.store.createCard({ projectId: f.projectId, columnId: column('Executing'), title: 'Fixed' }).id;
  await f.client(f.editor).setCardBase(f.change(f.release, cardId));
  const run = f.reserve(cardId), report = { credential: f.editor.credential, projectId: f.projectId, runId: run.id, deviceId: run.deviceId };
  f.claim(run);
  reportTeamMemberRun(f.store, { ...report, state: 'running' });
  reportTeamMemberRun(f.store, { ...report, state: 'succeeded', exitCode: 0, changedPaths: ['src/change.ts'] });
  expect(f.store.card(cardId).columnId).toBe(column('Review'));
});
