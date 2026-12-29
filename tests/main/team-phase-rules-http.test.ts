import { randomBytes, randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished } from 'vitest';
import { phaseRules, setPhaseRules } from '../../src/main/phase-rules';
import { StudioStore } from '../../src/main/store';
import { emptyTeamCommit } from '../../src/main/team-agent-seed';
import type { TeamConnectionStore } from '../../src/main/team-connection-store';
import { TeamCoordinatorHttp } from '../../src/main/team-coordinator-http';
import { bootstrapHostedWorkspace, claimHostedTeamInvite } from '../../src/main/team-hosted-accounts';
import type { TeamJoinAttemptStore } from '../../src/main/team-join-attempt';
import { TeamRemoteClient } from '../../src/main/team-remote-client';
import { authenticateTeamMember, cancelTeamMemberRun, createTeamMemberInvite, setTeamCapabilityGrant } from '../../src/main/team-workspace';
import type { PhaseRules } from '../../src/shared/phase-rules';
import { TEAM_PHASE_APPROVAL, TEAM_READ_ONLY, TEAM_RULE_REFUSED, TEAM_RULES_UNSUPPORTED } from '../../src/shared/team-phase-rules';
import type { Column } from '../../src/shared/types';
import { teamCardFixture } from './team-card-fixture';

const plain: PhaseRules = { start: 'none', access: 'profile', next: 'project', nextColumnId: null };

/** Two devices and the coordinator between them, over real requests. */
async function fixture() {
  const f = await teamCardFixture();
  for (const capability of ['manage_task', 'start_agent'] as const)
    setTeamCapabilityGrant(f.store.db, f.owner.credential, f.projectId, f.editor.member.id, capability, true);
  execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: f.store.project(f.projectId).path });
  execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', 'commit', '-q', '--allow-empty', '-m', 'Start'], { cwd: f.store.project(f.projectId).path });
  const [, plan, build] = f.store.snapshot(f.projectId).columns as [Column, Column, Column];
  const agent = f.store.saveAgent({ name: 'Private profile', kind: 'codex', command: process.execPath, args: [], model: null, enabled: true });
  f.store.updateColumn({ id: plan.id, agentId: agent.id });
  const scope = (who: typeof f.editor) => ({ ...f.scope, expectedMemberId: who.member.id });
  const board = (who: typeof f.editor = f.editor) => f.client(who).board(scope(who));
  const column = async (who?: typeof f.editor) => (await board(who)).columns.find(item => item.id === plan.id)!;
  const card = async () => (await board()).cards.find(item => item.id === f.card.id)!;
  const change = async (rules: Partial<PhaseRules>, who: typeof f.editor = f.admin, more: object = {}) => f.client(who).changePhaseRules({ ...scope(who), columnId: plan.id,
    expectedRevision: (await column()).revision!, rules: { ...plain, ...rules }, ...more });
  const move = async (columnId: string, approval?: { runId: string | null }) => f.client(f.editor).moveCard({ ...scope(f.editor), cardId: f.card.id, columnId,
    expectedRevision: (await card()).revision, mutationId: randomUUID(), ...(approval && { approval }) });
  const reserve = async (access?: 'read-only') => f.client(f.editor).reserveMemberRun({ ...scope(f.editor), cardId: f.card.id, deviceId: randomUUID(),
    expectedRevision: (await card()).revision, mutationId: randomUUID(), coordinationVersion: 1, ...(access && { access }) });
  return { ...f, get store() { return f.store; }, plan, build, scopeOf: scope, board, column, cardView: card, changeRules: change, move, reserve };
}

it('shows the rules to everybody who can read the board, and takes a change from an admin', async () => {
  const f = await fixture();
  expect((await f.board(f.viewer)).supportsPhaseRules).toBe(true);
  // A column without rules says so, and an automatic start is a rule like any other.
  expect((await f.column(f.viewer)).rules).toEqual(plain);
  f.store.updateColumn({ id: f.plan.id, autoStart: true });
  expect((await f.column(f.viewer)).rules).toEqual({ ...plain, start: 'auto' });
  const saved = await f.changeRules({ start: 'ask', next: 'approval', nextColumnId: f.build.id });
  expect(saved).toMatchObject({ columnId: f.plan.id, rules: { start: 'ask', next: 'approval', nextColumnId: f.build.id } });
  for (const who of [f.viewer, f.editor, f.admin]) expect(await f.column(who)).toMatchObject({ revision: saved.revision, rules: { ...saved.rules, by: 'admin' } });
  expect(JSON.stringify(await f.column(f.viewer))).not.toContain('Private profile');
  await f.restart();
  expect((await f.column()).rules).toMatchObject({ start: 'ask', next: 'approval' });
});

it('passes on why a rule was refused', async () => {
  const f = await fixture();
  await expect(f.changeRules({ start: 'auto' })).rejects.toThrow(TEAM_RULE_REFUSED.host);
  await expect(f.changeRules({ next: 'approval', nextColumnId: f.store.snapshot(f.projectId).columns[0]!.id })).rejects.toThrow(TEAM_RULE_REFUSED.next);
  await expect(f.changeRules({ next: 'stay' }, f.editor)).rejects.toThrow('not permitted');
  await expect(f.client(f.admin).changePhaseRules({ ...f.scopeOf(f.admin), columnId: f.plan.id, expectedRevision: 99, rules: { ...plain, next: 'stay' } })).rejects.toThrow('Reload');
  const raw = await f.raw('/board/columns/rules', { ...f.scope, columnId: f.plan.id, expectedRevision: 0, rules: { ...plain, note: 'private' } });
  expect(raw.status).toBe(400);
  expect(phaseRules(f.store, f.plan.id)).toEqual(plain);
});

it('shows what waits for a person and lets one approval move the card once', async () => {
  const f = await fixture();
  await f.changeRules({ start: 'ask', next: 'approval', nextColumnId: f.build.id });
  expect((await f.cardView()).phase).toBeUndefined();
  await f.move(f.plan.id);
  expect((await f.cardView()).phase).toMatchObject({ wait: 'start', runId: null });
  await expect(f.move(f.build.id)).rejects.toThrow(TEAM_PHASE_APPROVAL);
  const { revision } = await f.cardView();
  await expect(f.client(f.editor).changeBoard({ ...f.scopeOf(f.editor), mutationId: randomUUID(), action: 'move', columnId: f.build.id,
    cards: [{ cardId: f.card.id, from: f.plan.id, revision }] })).rejects.toThrow(TEAM_PHASE_APPROVAL);
  const { run } = await f.reserve();
  expect((await f.cardView()).phase).toEqual({ runId: run.id });
  cancelTeamMemberRun(f.store, { credential: f.editor.credential, projectId: f.projectId, runId: run.id, deviceId: run.deviceId });
  // Without a run somebody may still decide that the card goes on.
  await f.move(f.build.id, { runId: (await f.cardView()).phase!.runId });
  expect(f.store.card(f.card.id).columnId).toBe(f.build.id);
  expect((await f.cardView()).phase).toBeUndefined();
});

it('tells a device that a column only allows reading before anything starts', async () => {
  const f = await fixture();
  await f.changeRules({ access: 'read-only' });
  await f.move(f.plan.id);
  await expect(f.reserve()).rejects.toThrow(TEAM_READ_ONLY);
  expect((await f.reserve('read-only')).run).toMatchObject({ readOnly: true });
});

it('leaves the rules away with a coordinator that does not know them, and refuses broken ones', async () => {
  const f = await fixture();
  const expected = phaseRules(f.store, f.plan.id);
  setPhaseRules(f.store, { projectId: f.projectId, columnId: f.plan.id, rules: { ...plain, next: 'stay' }, expected });
  const through = (edit: (board: Record<string, unknown> & { columns: Array<Record<string, unknown>>; cards: Array<Record<string, unknown>> }) => void): typeof fetch => async (url, init) => {
    const answer = await fetch(url, init);
    if (!String(url).endsWith('/board') || !answer.ok) return String(url).endsWith('/rules') ? Response.json({ error: 'Route is unavailable' }, { status: 404 }) : answer;
    const board = await answer.json() as Parameters<typeof edit>[0];
    edit(board);
    return Response.json(board);
  };
  const old = f.client(f.admin, through(board => { delete board.supportsPhaseRules; }));
  const seen = await old.board(f.scopeOf(f.admin));
  expect(seen.supportsPhaseRules).toBeUndefined();
  expect(seen.columns.some(item => item.rules)).toBe(false);
  await expect(old.changePhaseRules({ ...f.scopeOf(f.admin), columnId: f.plan.id, expectedRevision: 1, rules: plain })).rejects.toThrow(TEAM_RULES_UNSUPPORTED);
  for (const edit of [(rules: Record<string, unknown>) => { rules.start = 'later'; }, (rules: Record<string, unknown>) => { rules.nextColumnId = 'C:\\private'; }, (rules: Record<string, unknown>) => { rules.by = 'x'.repeat(500); }]) {
    const broken = f.client(f.admin, through(board => edit(board.columns.find(item => item.id === f.plan.id)!.rules as Record<string, unknown>)));
    await expect(broken.board(f.scopeOf(f.admin))).rejects.toThrow();
  }
});

it('lets the team name the agent of a column where no device runs the project', async () => {
  const dataDirectory = mkdtempSync(join(tmpdir(), 'branchloom-shared-rules-'));
  const store = new StudioStore(join(dataDirectory, 'team.sqlite')), server = new TeamCoordinatorHttp(store, undefined, Date.now, undefined, null, true);
  onTestFinished(async () => { await server.close(); store.close(); rmSync(dataDirectory, { recursive: true, force: true, maxRetries: 3 }); });
  const { workspaceId, projectId, credentialFile } = bootstrapHostedWorkspace(store, { dataDirectory, workspaceName: 'Synthetic', projectName: 'Example', ownerName: 'Owner' });
  const credential = readFileSync(credentialFile, 'utf8').trim(), ownerId = authenticateTeamMember(store.db, credential).id;
  const coordinatorUrl = await server.start();
  const client = (memberId: string, token: string) => new TeamRemoteClient({ get: async () => ({ workspaceId, memberId, credential: token, coordinatorUrl }) } as unknown as TeamConnectionStore, {} as TeamJoinAttemptStore);
  const token = randomBytes(32).toString('base64url');
  const { member } = claimHostedTeamInvite(store.db, { inviteSecret: createTeamMemberInvite(store.db, credential, workspaceId, 'developer').secret, requestId: randomUUID(), credential: token, displayName: 'Mira' });
  const owner = client(ownerId, credential), mira = client(member.id, token);
  await owner.saveTeamAgentBase({ workspaceId, projectId, kind: 'empty', commit: emptyTeamCommit(projectId), expectedRevision: 0 });
  await owner.setTeamAgentStart({ workspaceId, projectId, memberId: member.id, grant: true, expectedRoleRevision: 0, expectedCanStartAgent: false });
  setTeamCapabilityGrant(store.db, credential, projectId, member.id, 'manage_task', true);
  const [first, plan, build, , test] = store.snapshot(projectId).columns as [Column, Column, Column, Column, Column];
  const card = store.createCard({ projectId, columnId: first.id, title: 'Route', description: 'Draw it' });
  const board = () => mira.board({ workspaceId, projectId, expectedMemberId: member.id });
  const rule = async (columnId: string, rules: Partial<PhaseRules>, agent?: { kind: 'codex' | 'gemini'; model: string | null; effort: null } | null) => owner.changePhaseRules({ workspaceId, projectId, expectedMemberId: ownerId, columnId,
    expectedRevision: (await board()).columns.find(item => item.id === columnId)!.revision!, rules: { ...plain, ...rules }, ...(agent !== undefined && { agent }) });
  expect(await board()).toMatchObject({ supportsPhaseRules: true, teamColumnAgents: true });
  await expect(rule(plan.id, { start: 'ask' })).rejects.toThrow(TEAM_RULE_REFUSED.agent);
  await expect(rule(plan.id, { start: 'auto' }, { kind: 'codex', model: null, effort: null })).rejects.toThrow(TEAM_RULE_REFUSED.device);
  await expect(rule(plan.id, { access: 'read-only' }, { kind: 'gemini', model: null, effort: null })).rejects.toThrow(TEAM_RULE_REFUSED.reader);
  const saved = await rule(plan.id, { start: 'ask', access: 'read-only', next: 'approval', nextColumnId: build.id }, { kind: 'codex', model: 'gpt-5.5', effort: null });
  expect(saved.agent).toEqual({ kind: 'codex', model: 'gpt-5.5', effort: null });
  await rule(build.id, { next: 'move', nextColumnId: test.id });
  const column = (await board()).columns.find(item => item.id === plan.id)!;
  expect(column).toMatchObject({ revision: saved.revision, agent: saved.agent, rules: { start: 'ask', access: 'read-only', by: 'Owner' } });

  const move = async (columnId: string, approval?: { runId: string | null }) => mira.moveCard({ workspaceId, projectId, expectedMemberId: member.id, cardId: card.id, columnId, mutationId: randomUUID(),
    expectedRevision: (await board()).cards[0]!.revision, ...(approval && { approval }) });
  const run = async (changedPaths: string[], access?: 'read-only') => {
    const target = { workspaceId, projectId, deviceId: randomUUID() };
    const { run } = await mira.reserveMemberRun({ ...target, cardId: card.id, mutationId: randomUUID(), coordinationVersion: 1, expectedRevision: (await board()).cards[0]!.revision, ...(access && { access }) });
    await mira.claimMemberRun({ ...target, runId: run.id });
    await mira.reportMemberRun({ ...target, runId: run.id, state: 'running' });
    await mira.reportMemberRun({ ...target, runId: run.id, state: 'succeeded', exitCode: 0, changedPaths });
    return run.id;
  };
  await move(plan.id);
  expect((await board()).cards[0]!.phase).toMatchObject({ wait: 'start' });
  const planned = await run([], 'read-only');
  expect((await board()).cards[0]!).toMatchObject({ columnId: plan.id, phase: { wait: 'leave', runId: planned } });
  await move(build.id, { runId: planned });
  await run(['src/route.ts']);
  // The proven change takes the card on, and only one column far.
  expect((await board()).cards[0]!.columnId).toBe(test.id);
  const seen = await mira.memberRunForCard({ workspaceId, projectId, cardId: card.id });
  expect(seen).toMatchObject({ phaseMove: { column: 'Testing', committedRevision: seen!.cardRevision + 1 } });
  expect(seen).not.toHaveProperty('reviewMove');

  store.db.prepare('UPDATE hosted_accounts SET disabled_at = ? WHERE id = (SELECT hosted_account_id FROM team_members WHERE id = ?)').run(new Date().toISOString(), ownerId);
  await expect(owner.changePhaseRules({ workspaceId, projectId, expectedMemberId: ownerId, columnId: build.id, expectedRevision: store.db.prepare('SELECT team_revision FROM columns WHERE id = ?').pluck().get(build.id) as number, rules: plain })).rejects.toThrow();
  expect(phaseRules(store, build.id).next).toBe('move');
});
