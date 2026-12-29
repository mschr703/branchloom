import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished, vi } from 'vitest';
import { setProjectRunPause } from '../../src/main/project-pause';
import { StudioStore } from '../../src/main/store';
import * as agentBase from '../../src/main/team-agent-base';
import { emptyTeamCommit } from '../../src/main/team-agent-seed';
import type { TeamConnectionStore } from '../../src/main/team-connection-store';
import { TeamCoordinatorHttp } from '../../src/main/team-coordinator-http';
import { bootstrapHostedWorkspace, claimHostedTeamInvite } from '../../src/main/team-hosted-accounts';
import type { TeamJoinAttemptStore } from '../../src/main/team-join-attempt';
import { collectManagerProof, compareManagerProofs } from '../../src/main/team-manager-check';
import { joinTarget } from '../../src/shared/team-join-point';
import { readTeamMemberReviewRoute, saveTeamMemberReviewRoute } from '../../src/main/team-member-review-route';
import { checkedMemberRunEvents, TeamRemoteClient } from '../../src/main/team-remote-client';
import { authenticateTeamMember, changeTeamMemberRole, claimTeamMemberRun, createTeamMemberInvite, createTeamWorkspace,
  reportTeamMemberRun, reserveTeamMemberRun, setTeamCapabilityGrant, setTeamProjectAccess } from '../../src/main/team-workspace';
import type { TeamManagerProof } from '../../src/shared/team-manager-coordination';

async function fixture(secondTitle = 'Second') {
  const dataDirectory = mkdtempSync(join(tmpdir(), 'branchloom-review-route-'));
  const dbPath = join(dataDirectory, 'team.sqlite');
  let store = new StudioStore(dbPath);
  let server: TeamCoordinatorHttp;
  let coordinatorUrl: string;
  const open = async () => {
    server = new TeamCoordinatorHttp(store, undefined, Date.now, undefined, null, true);
    coordinatorUrl = await server.start();
  };
  onTestFinished(async () => {
    await server?.close();
    store.close();
    rmSync(dataDirectory, { recursive: true, force: true, maxRetries: 3 });
  });
  const restart = async () => {
    await server.close();
    store.close();
    store = new StudioStore(dbPath);
    await open();
  };
  const { workspaceId, projectId, credentialFile } = bootstrapHostedWorkspace(store, {
    dataDirectory, workspaceName: 'Synthetic', projectName: 'Example', ownerName: 'Owner' });
  const credential = readFileSync(credentialFile, 'utf8').trim();
  const scope = { workspaceId, projectId };
  const ownerId = authenticateTeamMember(store.db, credential).id;
  const settings = { ...scope, memberId: ownerId };
  const client = (memberId: string, token: string, request?: typeof fetch) => new TeamRemoteClient({
    get: async () => ({ workspaceId, memberId, credential: token, coordinatorUrl }),
  } as unknown as TeamConnectionStore, {} as TeamJoinAttemptStore, request);
  function member(role: 'developer' | 'admin') {
    const token = randomBytes(32).toString('base64url');
    const inviteSecret = createTeamMemberInvite(store.db, credential, workspaceId, role).secret;
    const { member } = claimHostedTeamInvite(store.db, { inviteSecret, requestId: randomUUID(), credential: token, displayName: role });
    return { memberId: member.id, client: client(member.id, token) };
  }
  const owner = client(ownerId, credential), developer = member('developer'), admin = member('admin');
  await open();
  await owner.saveTeamAgentBase({ ...scope, kind: 'empty', commit: emptyTeamCommit(projectId), expectedRevision: 0 });
  const grant = (grant: boolean) => owner.setTeamAgentStart({ ...scope, memberId: developer.memberId,
    grant, expectedRoleRevision: 0, expectedCanStartAgent: !grant });
  await grant(true);
  const board = store.snapshot(projectId);
  const column = (name: string) => board.columns.find(c => c.name === name)!.id;
  const columns = { sourceColumnId: column('Executing'), targetColumnId: column('Review') };
  const change = (enabled = true, expectedRevision = 0) => owner.saveTeamMemberReviewRoute({
    ...settings, expectedRevision, enabled, columns: enabled ? columns : null });
  const card = (title: string, columnId = columns.sourceColumnId) =>
    store.createCard({ projectId, columnId, title, description: 'Private synthetic prompt' }).id;
  const a = card('First'), b = card(secondTitle);
  const prepare = async (cardId: string, worker = owner, running = true) => {
    const target = { ...scope, deviceId: randomUUID() };
    const reserve = { ...target, cardId, mutationId: randomUUID(), coordinationVersion: 1, expectedRevision: 0 };
    const { run, coordination } = await worker.reserveMemberRun(reserve);
    const input = { ...target, runId: run.id };
    expect((await worker.claimMemberRun({ ...input, coordination })).claimed).toBe(true);
    if (running) await worker.reportMemberRun({ ...input, state: 'running' });
    const success = { ...input, state: 'succeeded' as const, exitCode: 0, changedPaths: ['src/change.ts'] };
    return { input, reserve, success, report: () => worker.reportMemberRun(success) };
  };
  const check = { kind: 'json-fields' as const, mappingFile: 'mapping.json', recordsFile: 'records.json',
    mappingCardId: a, recordsCardId: b };
  const approve = (approver = owner, withCheck = true) => approver.saveTeamCoordination({
    ...scope, cardId: a, cardIds: [a, b], groupId: null, agreement: 'Compare the two data files.',
    expectedRevision: 0, expectedCards: { [a]: 0, [b]: 0 }, expectedMessages: 0, check: withCheck ? check : undefined });
  const proof = (role: 'mapping' | 'records', key = 'a'): TeamManagerProof =>
    ({ role, issue: null, digest: 'c'.repeat(64), keys: [key.repeat(64)] });
  const pair = async (approver = owner) => {
    await change();
    const { group } = await approve(approver);
    const one = await prepare(a, developer.client), two = await prepare(b);
    const first = { ...one.success, changedPaths: [check.mappingFile], managerProof: proof('mapping') };
    const second = { ...two.success, changedPaths: [check.recordsFile], managerProof: proof('records') };
    return { group: group!, first, second, proof };
  };
  const stage = (cardId: string) => store.db.prepare(`SELECT column_id AS columnId, content_revision AS revision,
    completed_at AS completedAt FROM cards WHERE id = ?`).get(cardId);
  const executing = { columnId: columns.sourceColumnId, revision: 0, completedAt: null };
  const review = { columnId: columns.targetColumnId, revision: 1, completedAt: null };
  const assertNoLaunch = () => {
    for (const table of ['team_agent_launches', 'sessions', 'integration_items'])
      expect(store.db.prepare(`SELECT 1 FROM ${table}`).get()).toBeUndefined();
  };
  return { scope, credential, settings, owner, developer, admin, change, grant, columns, card, a, b, prepare, approve, pair,
    stage, executing, review, restart, assertNoLaunch, client, get store() { return store; } };
}

it.each(['single', 'pair'] as const)('binds a private specialist question to the actual hosted %s review receipt', async mode => {
  const { DeviceManagerService } = await import('../../src/main/device-manager');
  const { ReviewSkillsService } = await import('../../src/main/review-skills');
  const f = await fixture('Tastatur im Shop');
  const origin = 'https://synthetic.example';
  const { projectId, workspaceId, memberId } = f.settings;
  const local = new StudioStore(':memory:');
  const profile = local.agents().find(agent => agent.kind === 'codex')!;
  const specialist = local.saveAgent({ ...profile, id: undefined, role: 'design', name: 'Design' });
  const connection = { get: async () => ({ workspaceId, memberId, credential: f.credential,
    role: 'owner' as const, displayName: 'Owner', coordinatorUrl: origin + '/cloud' }) };
  const manager = vi.fn();
  const review = vi.fn<typeof import('../../src/main/team-manager-specialist-cli').runTeamSpecialist>()
    .mockResolvedValue({ role: 'design', observation: 'Die Abnahmekriterien sind noch offen.', question: 'Ist der Fokus sichtbar?' });
  const service = new DeviceManagerService(local, connection, f.owner, origin, manager, 'win32', review);
  onTestFinished(() => { service.dispose(); local.close(); });
  await service.save({ ...f.settings, expectedRevision: 0, agentId: profile.id });
  await service.save({ ...f.settings, expectedRevision: 1, agentId: profile.id, delegation: { confirmed: true, revision: 0,
    policy: { actions: ['handoff'], roles: ['design'], calls: 1, seconds: 60, repeats: 0 } } });
  const skills = new ReviewSkillsService(local, f.owner, () => service.cancelProject(projectId), fetch, scope => service.settings(scope));
  await skills.handle({ action: 'reviewer', role: 'design', projectId, team: { workspaceId, expectedMemberId: memberId },
    revision: 0, managerId: profile.id, managerRevision: 1, agentId: specialist.id });
  const scope = { ...f.settings, viewId: randomUUID() };
  const panel = await service.followup({ ...scope, action: 'inspect' }, () => true);
  const armed = await service.followup({ ...scope, action: 'arm', minutes: 15, role: 'design', attempts: 1,
    approval: panel!.approval!, confirmed: true }, () => true);
  let cardId: string;
  if (mode === 'single') {
    await f.change();
    cardId = f.card('Tastatur im Shop');
    await (await f.prepare(cardId)).report();
  } else {
    cardId = f.b;
    const { first, second } = await f.pair();
    await f.developer.client.reportMemberRun(first);
    await f.owner.reportMemberRun(second);
  }
  const proof = await f.owner.memberRunForCard({ ...f.scope, cardId });
  expect(proof?.reviewMove?.committedRevision).toBe(1);
  const response = await service.followup({ ...scope, action: 'poll', permit: armed!.window!.permit }, () => true);
  expect(response?.opinions).toMatchObject([{ cardId, runId: proof!.id, revision: 1, grouped: mode === 'pair', automatic: true }]);
  expect(response?.delegation).toMatchObject({ used: 1, recent: [{ action: 'handoff', role: 'design', status: 'answered' }] });
  expect(review).toHaveBeenCalledOnce();
  expect(JSON.stringify(review.mock.calls[0]![2])).not.toMatch(/Shop|src\/change|Owner|developer|records\.json/);
  const before = await f.owner.board(f.scope);
  expect(before.supportsReviewTasks).toBe(true);
  const column = before.columns.find(c => !c.startsAgent)!;
  const recipient = (await f.owner.projectMembers(f.scope)).find(m => m.id === f.developer.memberId)!;
  const fields = { title: 'Tastatur im Warenkorb prüfen', nextStep: 'Mit Tab bis zum Schließen gehen.',
    columnId: column.id, columnName: column.name, priority: 'high' as const, plannedDueDate: '2031-02-22',
    assigneeMemberId: recipient.id, assigneeName: recipient.displayName, roleRevision: recipient.roleRevision,
    profileRevision: recipient.profileRevision ?? 0 };
  const submit = vi.spyOn(f.owner, 'managerReviewTask');
  const prepare = { ...scope, action: 'prepare' as const, runId: proof!.id, fields };
  for (const invalid of [{ ...prepare, runId: randomUUID() }, { ...prepare, viewId: randomUUID() },
    { ...prepare, fields: { ...fields, observation: 'privat' } }, { ...prepare, fields: { ...fields, roleRevision: 11 } }])
    await expect(service.reviewTask(invalid)).rejects.toThrow();
  const preview = await service.reviewTask(prepare);
  if (preview?.action !== 'preview') throw Error('Expected review preview');
  const create = { ...scope, action: 'create' as const, confirmed: true as const, approval: preview.approval };
  await expect(service.reviewTask({ ...create, fields } as typeof create)).rejects.toThrow();
  expect(submit).not.toHaveBeenCalled();
  expect((await f.owner.board(f.scope)).cards).toHaveLength(before.cards.length);
  const result = await service.reviewTask(create);
  if (result?.action !== 'created') throw Error('Expected receipt');
  expect(result).toMatchObject({ repeated: false, mutationId: preview.mutationId, source: preview.source });
  await expect(service.reviewTask(create)).rejects.toThrow();
  expect(submit).toHaveBeenCalledTimes(1);
  const command = submit.mock.calls[0]![0];
  expect(JSON.stringify(command)).not.toMatch(/Abnahmekriterien|Fokus sichtbar|Codex|automatic|profileId|viewId|approval|observation|question/);
  const created = (await f.developer.client.board(f.scope)).cards.find(c => c.id === result.cardId);
  expect(created).toMatchObject({ title: fields.title, nextStep: fields.nextStep, priority: fields.priority, plannedDueDate: fields.plannedDueDate,
    assigneeMemberId: recipient.id, memberRun: null, reviewSource: preview.source, revision: result.revision, completedAt: null });
  expect(f.stage(cardId)).toEqual(f.review);
  if (mode === 'pair') expect(f.stage(f.a)).toEqual(f.review);
  const lookup = { ...scope, action: 'status' as const, mutationId: preview.mutationId };
  await expect(service.reviewTask(lookup)).resolves.toEqual({ ...result, repeated: true });
  await expect(service.reviewTask({ ...lookup, mutationId: randomUUID() })).rejects.toThrow();
  await f.restart();
  await expect(f.owner.managerReviewTask(command)).resolves.toEqual({ ...result, repeated: true });
  await expect(f.owner.managerReviewTask({ ...command, mutationId: randomUUID() })).rejects.toThrow();
  expect((await f.owner.board(f.scope)).cards).toHaveLength(before.cards.length + 1);
  expect(review).toHaveBeenCalledOnce();
  expect(manager).not.toHaveBeenCalled();
  f.assertNoLaunch();
});

it('keeps the project rule owner-only, off by default and bound to the exact board columns and revision', async () => {
  const f = await fixture();
  expect(await f.owner.teamMemberReviewRoute(f.settings)).toEqual({ ...f.settings, enabled: false, revision: 0, columns: f.columns });
  for (const actor of [f.developer, f.admin]) {
    const scope = { ...f.scope, memberId: actor.memberId };
    await expect(actor.client.teamMemberReviewRoute(scope)).rejects.toMatchObject({ status: 403 });
    await expect(actor.client.saveTeamMemberReviewRoute({ ...scope, enabled: true, expectedRevision: 0,
      columns: f.columns })).rejects.toMatchObject({ status: 403 });
  }
  await expect(f.owner.teamMemberReviewRoute({ ...f.settings, memberId: f.developer.memberId })).rejects.toThrow('account changed');
  await expect(f.owner.saveTeamMemberReviewRoute({ ...f.settings, enabled: true, expectedRevision: 0,
    columns: { ...f.columns, targetColumnId: randomUUID() } })).rejects.toThrow('changed');
  const old = await f.prepare(f.a);
  await f.change();
  await expect(f.change()).rejects.toThrow('changed');
  await f.restart();
  expect(await f.owner.teamMemberReviewRoute(f.settings)).toMatchObject({ enabled: true, revision: 1 });
  expect((await f.owner.reserveMemberRun(old.reserve)).repeated).toBe(true);
  await old.report();
  expect(f.stage(f.a)).toEqual(f.executing);
  const running = await f.prepare(f.b);
  await f.change(false, 1);
  await f.change(true, 2);
  await running.report();
  expect(f.stage(f.b)).toEqual(f.executing);
  f.assertNoLaunch();
});

it('keeps a successful report as a draft when the hosted rules have changed', async () => {
  const f = await fixture();
  await f.change();
  const running = await f.prepare(f.a);
  f.store.db.prepare('INSERT INTO team_agent_rules VALUES(?,?,?,?)')
    .run(f.scope.projectId, 1, JSON.stringify([{ enabled: true, body: 'Keep exported fields stable.' }]), new Date().toISOString());
  expect((await running.report()).state).toBe('succeeded');
  expect(f.stage(f.a)).toEqual(f.executing);
});

it('advances one exact task once and keeps the original run revision across restart and manual moves', async () => {
  const f = await fixture();
  await f.change();
  const r = await f.prepare(f.a, f.admin.client);
  await expect(f.owner.reportMemberRun(r.success)).rejects.toThrow();
  await expect(f.admin.client.reportMemberRun({ ...r.success, deviceId: randomUUID() })).rejects.toThrow();
  expect(f.stage(f.a)).toEqual(f.executing);
  await f.restart();
  expect(await r.report()).toMatchObject({ state: 'succeeded', cardRevision: 0 });
  expect(f.stage(f.a)).toEqual(f.review);
  const summary = await f.owner.memberRunForCard({ ...f.scope, cardId: f.a });
  expect(summary?.reviewMove).toEqual({ movedAt: expect.any(String), committedRevision: 1, afterGroupCheck: false });
  expect(Date.parse(summary!.reviewMove!.movedAt)).toBeGreaterThanOrEqual(Date.parse(summary!.updatedAt));
  expect(JSON.stringify(summary)).not.toContain('Private synthetic prompt');
  const events = (await f.owner.cardRunEvents({ ...f.scope, cardId: f.a, runId: r.input.runId })).events;
  expect(events.filter(e => e.reviewMove).map(e => e.kind)).toEqual(['succeeded']);
  expect(events.at(-1)?.reviewMove).toEqual(summary?.reviewMove);
  const move = { ...f.scope, expectedMemberId: f.settings.memberId, cardId: f.a, expectedRevision: 0, columnId: f.columns.sourceColumnId, mutationId: randomUUID() };
  await expect(f.owner.moveCard(move)).rejects.toThrow('changed');
  await f.owner.moveCard({ ...move, expectedRevision: 1 });
  await f.restart();
  await r.report();
  await expect(f.admin.client.reportMemberRun({ ...r.success, changedPaths: ['other.ts'] })).rejects.toThrow();
  expect(f.stage(f.a)).toEqual({ ...f.executing, revision: 2 });
  expect(f.store.db.prepare('SELECT COUNT(*) AS n FROM card_column_events').get()).toEqual({ n: 2 });
  f.assertNoLaunch();
});

it('requires a recorded running transition, bounded changes, task permission and the original source for individual moves', async () => {
  const f = await fixture();
  await f.change();
  const noStart = await f.prepare(f.a, f.owner, false);
  await noStart.report();
  const noTask = await f.prepare(f.b, f.developer.client);
  await noTask.report();
  expect(f.stage(f.a)).toEqual(f.executing);
  expect(f.stage(f.b)).toEqual(f.executing);
  const other = f.card('Different stage', f.columns.targetColumnId);
  await (await f.prepare(other)).report();
  expect(f.stage(other)).toEqual({ ...f.review, revision: 0 });
  for (const paths of [[], Array.from({ length: 100 }, (_, i) => `src/${i}.ts`)]) {
    const r = await f.prepare(f.a);
    await f.owner.reportMemberRun({ ...r.success, changedPaths: paths });
    expect(f.stage(f.a)).toEqual(f.executing);
  }
  setTeamCapabilityGrant(f.store.db, f.credential, f.scope.projectId, f.developer.memberId, 'manage_task', true);
  const revoked = await f.prepare(f.b, f.developer.client);
  setTeamCapabilityGrant(f.store.db, f.credential, f.scope.projectId, f.developer.memberId, 'manage_task', false);
  await revoked.report();
  expect(f.stage(f.b)).toEqual(f.executing);
  f.assertNoLaunch();
});

it('moves both current member cards together after the owner-approved check, retaining the group and all role boundaries', async () => {
  const f = await fixture();
  const { group, first, second } = await f.pair();
  await f.developer.client.reportMemberRun(first);
  expect(f.stage(f.a)).toEqual(f.executing);
  await f.restart();
  await f.owner.reportMemberRun(second);
  expect(f.stage(f.a)).toEqual(f.review);
  expect(f.stage(f.b)).toEqual(f.review);
  expect((await f.owner.teamManagerCoordination(f.scope)).groups).toMatchObject([{
    groupId: group.id, revision: group.revision, stale: false, locked: false, state: 'passed',
    expectedCards: { [f.a]: 1, [f.b]: 1 }, runs: [{ runId: first.runId }, { runId: second.runId }] }]);
  await f.developer.client.reportMemberRun(first);
  await f.owner.reportMemberRun(second);
  expect(f.store.db.prepare('SELECT COUNT(*) AS n FROM card_column_events').get()).toEqual({ n: 2 });
  const events = (await f.developer.client.memberRunEvents(f.scope)).events;
  const movedAt = events.at(-1)!.reviewMove!.movedAt;
  expect(Date.parse(movedAt)).toBeGreaterThanOrEqual(Date.parse(events.at(-1)!.occurredAt));
  expect(events.filter(e => e.reviewMove).map(e => e.reviewMove)).toEqual(Array(2).fill({
    movedAt, committedRevision: 1, afterGroupCheck: true }));
  expect(JSON.stringify(events)).not.toContain('mapping.json');
  await expect(f.developer.client.moveCard({ ...f.scope, expectedMemberId: f.developer.memberId, cardId: f.a, expectedRevision: 1,
    mutationId: randomUUID(), columnId: f.columns.sourceColumnId })).rejects.toMatchObject({ status: 403 });
  f.assertNoLaunch();
});

it('serializes competing terminal reports and retries into a single pair of revisioned moves', async () => {
  const f = await fixture();
  const { first, second } = await f.pair();
  const reports = await Promise.all([f.owner.reportMemberRun(second), f.developer.client.reportMemberRun(first),
    f.developer.client.reportMemberRun(first), f.owner.reportMemberRun(second)]);
  expect(reports.every(r => r.state === 'succeeded')).toBe(true);
  expect(f.stage(f.a)).toEqual(f.review);
  expect(f.stage(f.b)).toEqual(f.review);
  const events = (await f.owner.memberRunEvents(f.scope)).events.filter(e => e.kind === 'succeeded');
  expect(events).toHaveLength(2);
  expect(events.every(e => e.reviewMove?.afterGroupCheck && e.reviewMove.committedRevision === 1)).toBe(true);
  expect(f.store.db.prepare('SELECT COUNT(*) AS n FROM card_column_events').get()).toEqual({ n: 2 });
  f.assertNoLaunch();
});

it('keeps the terminal report but rolls both cards back if recording one move fails', async () => {
  const f = await fixture();
  const { first, second } = await f.pair();
  await f.developer.client.reportMemberRun(first);
  f.store.db.exec(`CREATE TRIGGER reject_second_move BEFORE UPDATE OF moved_at ON team_member_review_candidates
    WHEN EXISTS (SELECT 1 FROM team_member_review_candidates WHERE moved_at IS NOT NULL)
    BEGIN SELECT RAISE(ABORT, 'synthetic write failure'); END`);
  expect((await f.owner.reportMemberRun(second)).state).toBe('succeeded');
  f.store.db.exec('DROP TRIGGER reject_second_move');
  await f.restart();
  await f.owner.reportMemberRun(second);
  expect((await f.owner.teamManagerCoordination(f.scope)).groups[0]!.state).toBe('passed');
  expect(f.stage(f.a)).toEqual(f.executing);
  expect(f.stage(f.b)).toEqual(f.executing);
  expect(f.store.db.prepare('SELECT 1 FROM card_column_events').get()).toBeUndefined();
  expect((await f.owner.memberRunEvents(f.scope)).events.some(e => e.reviewMove)).toBe(false);
  f.assertNoLaunch();
});

it.each(['admin', 'withdrawn', 'restored', 'project access', 'role', 'mismatch', 'missing proof', 'open question', 'moved back', 'new reservation'])(
  'does not move the pair after an ambiguous or unauthorized result (%s)', async reason => {
    const f = await fixture();
    const { group, first, second, proof } = await f.pair(reason === 'admin' ? f.admin.client : f.owner);
    await f.developer.client.reportMemberRun(first);
    if (reason === 'withdrawn') await f.grant(false);
    if (reason === 'restored') { await f.grant(false); await f.grant(true); }
    if (reason === 'project access') {
      setTeamProjectAccess(f.store.db, f.credential, f.scope.projectId, f.developer.memberId, 'read');
      setTeamProjectAccess(f.store.db, f.credential, f.scope.projectId, f.developer.memberId, 'edit');
    }
    if (reason === 'role') changeTeamMemberRole(f.store.db, { credential: f.credential,
      memberId: f.developer.memberId, role: 'admin', expectedRevision: 0, mutationId: randomUUID() });
    if (reason === 'mismatch') second.managerProof = proof('records', 'b');
    if (reason === 'open question') await f.owner.postTeamCoordination({ ...second, cardId: f.b, groupId: group.id,
      revision: group.revision, mutationId: randomUUID(), kind: 'question', text: 'Which field is required?' });
    if (reason === 'moved back') {
      await f.owner.moveCard({ ...f.scope, expectedMemberId: f.settings.memberId, cardId: f.a, mutationId: randomUUID(),
        expectedRevision: 0, columnId: f.columns.targetColumnId });
      await f.owner.moveCard({ ...f.scope, expectedMemberId: f.settings.memberId, cardId: f.a, mutationId: randomUUID(),
        expectedRevision: 1, columnId: f.columns.sourceColumnId });
    }
    if (reason === 'new reservation') {
      const deviceId = randomUUID();
      const { run } = await f.owner.reserveMemberRun({ ...f.scope, deviceId, cardId: f.a,
        coordinationVersion: 1, mutationId: randomUUID(), expectedRevision: 0 });
      await f.owner.cancelMemberRun({ ...f.scope, deviceId, runId: run.id });
    }
    await f.owner.reportMemberRun(reason === 'missing proof' ? { ...second, managerProof: undefined } : second);
    expect(f.stage(f.a)).toEqual({ ...f.executing, revision: reason === 'moved back' ? 2 : 0 });
    expect(f.stage(f.b)).toEqual(f.executing);
    f.assertNoLaunch();
  });

it('rechecks the authorizing owner account even when the last authenticated report comes from the developer', async () => {
  const f = await fixture();
  const { first, second } = await f.pair();
  await f.owner.reportMemberRun(second);
  f.store.db.prepare('UPDATE hosted_accounts SET disabled_at = ? WHERE id = (SELECT hosted_account_id FROM team_members WHERE id = ?)')
    .run(new Date().toISOString(), f.settings.memberId);
  expect((await f.developer.client.reportMemberRun(first)).state).toBe('succeeded');
  expect(f.stage(f.a)).toEqual(f.executing);
  expect(f.stage(f.b)).toEqual(f.executing);
  f.assertNoLaunch();
});

it('keeps both cards in place even when the two measured join points match the approved location', async () => {
  const f = await fixture();
  await f.change();
  const check = { kind: 'join-point' as const, mappingFile: 'left.json', recordsFile: 'right.json', mappingCardId: f.a, recordsCardId: f.b,
    point: { unit: 'stud' as const, x: 4, y: 1, z: 6, heading: 90, width: 3, height: 5 } };
  const { group } = await f.owner.saveTeamCoordination({ ...f.scope, cardId: f.a, cardIds: [f.a, f.b], groupId: null,
    agreement: 'Connect the two rooms.', expectedRevision: 0, expectedCards: { [f.a]: 0, [f.b]: 0 }, expectedMessages: 0, check });
  const scope = { check, groupId: group!.id, revision: group!.revision };
  const worktreePath = mkdtempSync(join(tmpdir(), 'branchloom-joined-'));
  onTestFinished(() => rmSync(worktreePath, { recursive: true, force: true, maxRetries: 3 }));
  const proof = (cardId: string, file: string, role: 'mapping' | 'records') => {
    writeFileSync(join(worktreePath, file), JSON.stringify(joinTarget(check, role)));
    return collectManagerProof({ ...scope, cardId, worktreePath, changedPaths: [file] })!;
  };
  const left = proof(f.a, check.mappingFile, 'mapping'), right = proof(f.b, check.recordsFile, 'records');
  expect(compareManagerProofs(left, right, scope).passed).toBe(true);
  const a = await f.prepare(f.a, f.developer.client), b = await f.prepare(f.b);
  await f.developer.client.reportMemberRun({ ...a.success, changedPaths: [check.mappingFile], managerProof: left });
  await f.owner.reportMemberRun({ ...b.success, changedPaths: [check.recordsFile], managerProof: right });
  expect(f.stage(f.a)).toEqual(f.executing);
  expect(f.stage(f.b)).toEqual(f.executing);
  expect(f.store.db.prepare('SELECT 1 FROM team_member_review_candidates').get()).toBeUndefined();
});

it('does not silently downgrade an agreement without a field check to individual routing', async () => {
  const f = await fixture();
  await f.change();
  await f.approve(f.owner, false);
  const one = await f.prepare(f.a), two = await f.prepare(f.b, f.admin.client);
  await one.report();
  await f.admin.client.reportMemberRun({ ...two.success, changedPaths: ['other.ts'] });
  expect(f.stage(f.a)).toEqual(f.executing);
  expect(f.stage(f.b)).toEqual(f.executing);
  f.assertNoLaunch();
});

it.each(['pause', 'stop', 'queue', 'autostart', 'duplicate', 'last', 'plan', 'base'])(
  'leaves no review side effects after %s', async reason => {
    const f = await fixture();
    await f.change();
    const r = await f.prepare(f.a);
    const { projectId } = f.scope;
    if (reason === 'pause') setProjectRunPause(f.store, { projectId, paused: true });
    if (reason === 'queue') f.store.saveProjectQueue({ projectId, state: 'running', templateWorkflowId: null,
      activeWorkflowId: null, pauseReason: null });
    if (reason === 'autostart') f.store.db.prepare('UPDATE columns SET auto_start = 1 WHERE id = ?').run(f.columns.targetColumnId);
    if (reason === 'duplicate') f.store.db.prepare("UPDATE columns SET name = 'REVIEW' WHERE name = 'Testing'").run();
    if (reason === 'last') f.store.db.prepare('UPDATE columns SET position = 10 WHERE id = ?').run(f.columns.targetColumnId);
    if (reason === 'plan') f.store.db.prepare("UPDATE cards SET planned_due_date = '2027-01-02' WHERE id = ?").run(f.a);
    if (reason === 'base') f.store.db.prepare('UPDATE team_project_agent_bases SET revision = revision + 1').run();
    if (reason === 'stop') {
      await f.owner.requestMemberRunStop({ ...r.input, mutationId: randomUUID() });
      await expect(r.report()).rejects.toThrow();
      await f.owner.reportMemberRun({ ...r.input, state: 'failed', exitCode: 0, changedPaths: ['src/test.ts'] });
    } else await r.report();
    if (reason === 'pause') {
      setProjectRunPause(f.store, { projectId, paused: false });
      await r.report();
    }
    if (['autostart', 'duplicate', 'last'].includes(reason)) {
      expect(await f.owner.teamMemberReviewRoute(f.settings)).toMatchObject({ enabled: true, columns: null });
      await f.change(false, 1);
    }
    expect(f.stage(f.a)).toEqual(f.executing);
    f.assertNoLaunch();
  });

it('rejects fabricated move receipts on unfinished events, invalid dates and additional private data', () => {
  const projectId = randomUUID();
  const event = { projectId, cardId: randomUUID(), runId: randomUUID(), actorId: randomUUID(),
    sequence: 1, actorName: 'Member', cardTitle: 'Example', occurredAt: new Date().toISOString() };
  const check = (kind: string, reviewMove?: unknown) =>
    checkedMemberRunEvents({ events: [{ ...event, kind, reviewMove }], hasMore: false }, 0, projectId);
  const move = { movedAt: event.occurredAt, committedRevision: 1, afterGroupCheck: false };
  expect(check('running').events).toHaveLength(1);
  expect(() => check('running', move)).toThrow();
  for (const invalid of [{ movedAt: 'bad' }, { committedRevision: 0 }, { afterGroupCheck: 'yes' }, { secret: 'private' }])
    expect(() => check('succeeded', { ...move, ...invalid })).toThrow();
});

async function heldSupplement(f: Awaited<ReturnType<typeof fixture>>, pair: boolean) {
  const { newSupplementProof, RunSupplementChannels } = await import('../../src/main/team-run-supplement-channel');
  const deviceId = randomUUID(), requestId = randomUUID(), cardId = f.a;
  const proof = newSupplementProof();
  const worker = pair ? f.developer.client : f.owner;
  const { run, coordination } = await worker.reserveMemberRun({ ...f.scope, cardId, deviceId,
    expectedRevision: 0, mutationId: randomUUID(), coordinationVersion: 1 });
  const report = { ...f.scope, deviceId, runId: run.id };
  const target = { ...f.scope, cardId, runId: run.id, expectedMemberId: run.actorId };
  const manager = { ...target, expectedMemberId: f.settings.memberId };
  const channels = new RunSupplementChannels();
  await worker.claimMemberRun({ ...report, coordination, supplementDigest: proof.digest });
  const exchange = await channels.register(target, deviceId, proof.proof,
    command => worker.teamRunSupplementWorker(command), async () => {});
  await worker.reportMemberRun({ ...report, state: 'running' });
  await f.owner.teamRunSupplement({ ...manager, action: 'offer', requestId, revision: 0, actorId: run.actorId,
    text: 'Also check empty fields.', confirmed: true });
  await channels.member(worker, { ...target, action: 'release', requestId, confirmed: true });
  const response = await exchange();
  if (!('request' in response) || !response.request) throw Error('Missing request');
  await exchange({ requestId, receipt: response.request.receipt, outcome: 'considered', text: 'Checked empty fields.' });
  const finish = async () => {
    const result = await worker.reportMemberRun({ ...report, state: 'succeeded', exitCode: 0, changedPaths: ['mapping.json'],
      ...(pair && { managerProof: { role: 'mapping' as const, keys: ['a'.repeat(64)], issue: null, digest: 'c'.repeat(64) } }) });
    channels.close(run.id);
    const status = await f.owner.teamRunSupplement({ ...manager, action: 'status' });
    expect(status.state).toBe('review');
    expect(status.evidence).toBeTruthy();
    return { result, review: (accepted = true) => f.owner.teamRunSupplement({ ...manager, action: 'review', requestId,
      confirmed: true, accepted, evidence: status.evidence!, note: 'Checked manually against the task.' }) };
  };
  return { finish };
}

it.each(['single', 'review-first', 'review-last'])('checks the frozen review rule after the first accepted supplement (%s)', async mode => {
  const f = await fixture();
  await f.change();
  const pair = mode !== 'single';
  if (pair) await f.approve();
  const waiting = await heldSupplement(f, pair);
  const peer = pair ? await f.prepare(f.b) : null;
  const reportPeer = () => f.owner.reportMemberRun({ ...peer!.success, changedPaths: ['records.json'],
    managerProof: { role: 'records', keys: ['a'.repeat(64)], digest: 'c'.repeat(64), issue: null } });
  const { review, result } = await waiting.finish();
  if (mode === 'review-last') await reportPeer();
  expect(f.stage(f.a)).toEqual(f.executing);
  expect(f.stage(f.b)).toEqual(f.executing);
  await f.restart();
  expect((await review()).state).toBe('approved');
  if (mode === 'review-first') {
    expect(f.stage(f.a)).toEqual(f.executing);
    await reportPeer();
  }
  expect(f.stage(f.a)).toEqual(f.review);
  expect(f.stage(f.b)).toEqual(pair ? f.review : f.executing);
  const current = (await f.owner.board(f.scope)).cards.find(item => item.id === f.a);
  expect(current?.supplement).toEqual({ runId: result.id, state: 'approved' });
  const events = (await f.owner.memberRunEvents(f.scope)).events.filter(row => row.kind === 'succeeded');
  expect(events).toHaveLength(pair ? 2 : 1);
  expect(events.find(row => row.runId === result.id)?.occurredAt).toBe(result.updatedAt);
  expect(events.every(row => row.reviewMove?.afterGroupCheck === pair)).toBe(true);
  await review();
  expect(f.store.db.prepare('SELECT COUNT(*) AS n FROM card_column_events').get()).toEqual({ n: pair ? 2 : 1 });
  f.assertNoLaunch();
});

it.each(['decline', 'no-rule', 'replaced-rule', 'missing-event', 'newer-run', 'failed-pair', 'peer-busy'])(
  'keeps cards in place on a supplement decision without matching review evidence (%s)', async reason => {
    const f = await fixture();
    const pair = reason === 'failed-pair' || reason === 'peer-busy';
    if (reason !== 'no-rule') await f.change();
    if (pair) await f.approve();
    const waiting = await heldSupplement(f, pair);
    const { review, result } = await waiting.finish();
    if (pair) {
      const peer = await f.prepare(f.b);
      await f.owner.reportMemberRun({ ...peer.success, changedPaths: ['records.json'],
        managerProof: { role: 'records', keys: [(reason === 'failed-pair' ? 'b' : 'a').repeat(64)], digest: 'c'.repeat(64), issue: null } });
      if (reason === 'peer-busy') await f.prepare(f.b);
    }
    if (reason === 'no-rule') await f.change();
    if (reason === 'replaced-rule') { await f.change(false, 1); await f.change(true, 2); }
    if (reason === 'missing-event') f.store.db.prepare("DELETE FROM team_member_run_events WHERE run_id=? AND kind='running'").run(result.id);
    if (reason === 'newer-run') {
      const next = await f.prepare(f.a);
      await expect(review()).rejects.toThrow();
      expect(await f.owner.memberRunForCard({ ...f.scope, cardId: f.a })).toMatchObject({ id: next.input.runId, state: 'running' });
    } else {
      const approved = reason !== 'decline';
      expect((await review(approved)).state).toBe(approved ? 'approved' : 'rework');
      await review(approved);
    }
    expect(f.stage(f.a)).toEqual(f.executing);
    expect(f.stage(f.b)).toEqual(f.executing);
    expect(f.store.db.prepare('SELECT COUNT(*) AS n FROM card_column_events').get()).toEqual({ n: 0 });
    f.assertNoLaunch();
  });

it('supports a local team owner and rechecks the exact host HEAD before routing', () => {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-local-review-'));
  const store = new StudioStore(join(root, 'studio.sqlite'));
  let head = 'a'.repeat(40);
  const readBase = vi.spyOn(agentBase, 'resolveTeamAgentBase')
    .mockImplementation(() => ({ kind: 'host', revision: 0, canManage: false, commit: head }));
  onTestFinished(() => { readBase.mockRestore(); store.close(); rmSync(root, { recursive: true, force: true }); });
  const projectId = store.createProject({ name: 'Local project', path: root }).id;
  const { credential, workspaceId, owner } = createTeamWorkspace(store.db,
    { workspaceName: 'Local team', projectId, ownerName: 'Owner' });
  const columns = readTeamMemberReviewRoute(store, credential, projectId).columns!;
  saveTeamMemberReviewRoute(store, credential, projectId, { workspaceId, memberId: owner.id,
    expectedRevision: 0, enabled: true, columns });
  const card = store.createCard({ title: 'Local task', projectId, columnId: columns.sourceColumnId });
  const prepare = () => {
    const request = { credential, projectId, deviceId: randomUUID() };
    const { run } = reserveTeamMemberRun(store, { ...request, cardId: card.id, mutationId: randomUUID(), expectedRevision: 0 });
    const target = { ...request, runId: run.id };
    claimTeamMemberRun(store, target);
    reportTeamMemberRun(store, { ...target, state: 'running' });
    return () => reportTeamMemberRun(store, { ...target, state: 'succeeded', exitCode: 0, changedPaths: ['ui.ts'] });
  };
  const report = prepare();
  head = 'b'.repeat(40);
  report();
  expect(store.card(card.id).columnId).toBe(columns.sourceColumnId);
  prepare()();
  expect(store.card(card.id).columnId).toBe(columns.targetColumnId);
  expect(readBase).toHaveBeenLastCalledWith(store, projectId, false);
});

async function reviewTaskFixture(grouped = false) {
  const f = await fixture('Tastatur im Shop');
  if (grouped) {
    const { first, second } = await f.pair();
    await f.developer.client.reportMemberRun(first);
    await f.owner.reportMemberRun(second);
  } else {
    await f.change();
    await (await f.prepare(f.b)).report();
  }
  const event = (await f.owner.memberRunEvents(f.scope)).events.at(-1)!;
  const { cardId, sequence, runId, occurredAt } = event;
  const board = await f.owner.board(f.scope);
  const column = board.columns.find(c => !c.startsAgent)!;
  const target = (await f.owner.projectMembers(f.scope)).find(m => m.id === f.developer.memberId)!;
  const command: import('../../src/shared/manager-review-task').ReviewTaskCreate = {
    ...f.scope, action: 'create', expectedMemberId: f.settings.memberId, mutationId: randomUUID(), confirmed: true,
    assignmentId: null, assignmentRevision: null, source: { cardId, runId, sequence, occurredAt, grouped, revision: 1 },
    fields: { title: 'Tastatur prüfen', nextStep: 'Tab-Reihenfolge dokumentieren', priority: 'medium', plannedDueDate: null,
      columnId: column.id, columnName: column.name, assigneeMemberId: target.id, assigneeName: target.displayName,
      roleRevision: target.roleRevision, profileRevision: target.profileRevision ?? 0 },
  };
  return { ...f, command, board };
}

it.each(['source', 'event', 'run', 'renamed', 'autostart', 'team access', 'assignee', 'profile', 'peer', 'archived',
  'missing event', 'pause', 'base', 'expired', 'account', 'duplicate', 'rollback'])(
  'refuses a stale or unsafe review task without a partial creation (%s)', async mode => {
    const { createReviewTask } = await import('../../src/main/team-review-task');
    const f = await reviewTaskFixture(mode === 'peer');
    const { db } = f.store;
    const { command, scope } = f;
    const { projectId } = scope;
    if (mode === 'source') command.source.revision++;
    if (mode === 'event') command.source.sequence++;
    if (mode === 'run') command.source.runId = randomUUID();
    if (mode === 'renamed') command.fields.columnName = 'Veraltet';
    if (mode === 'autostart') db.prepare('UPDATE columns SET auto_start=1 WHERE id=?').run(command.fields.columnId);
    if (mode === 'team access') setTeamProjectAccess(db, f.credential, projectId, f.developer.memberId, 'read');
    if (mode === 'assignee') changeTeamMemberRole(db, { credential: f.credential, memberId: f.developer.memberId,
      role: 'admin', expectedRevision: 0, mutationId: randomUUID() });
    if (mode === 'profile') command.fields.profileRevision++;
    if (mode === 'peer') f.store.updateCard({ id: f.a, title: 'Revised' });
    if (mode === 'archived') db.prepare('UPDATE cards SET archived_at=? WHERE id=?').run(new Date().toISOString(), f.b);
    if (mode === 'missing event') db.prepare("DELETE FROM team_member_run_events WHERE kind='dispatching'").run();
    if (mode === 'pause') setProjectRunPause(f.store, { projectId, paused: true });
    if (mode === 'base') db.prepare('UPDATE team_project_agent_bases SET revision=revision+1').run();
    if (mode === 'account') command.expectedMemberId = f.admin.memberId;
    if (mode === 'duplicate') await f.owner.createCard({ ...f.scope, title: command.fields.title,
      columnId: command.fields.columnId, mutationId: command.mutationId });
    if (mode === 'rollback') db.exec(`CREATE TRIGGER fail_review_test BEFORE INSERT ON team_card_commands
      WHEN NEW.command = 'manager_review_task' BEGIN SELECT RAISE(ABORT, 'fixture'); END`);
    const count = () => db.prepare('SELECT (SELECT count(*) FROM cards) AS cards, (SELECT count(*) FROM team_card_creations) AS creations, ' +
      '(SELECT count(*) FROM team_card_commands) AS commands, (SELECT count(*) FROM card_schedule_events) AS dates').get();
    const before = count();
    if (mode === 'expired') expect(() => createReviewTask(f.store, f.credential, command, true, Date.now() + 901_000)).toThrow();
    else await expect(f.owner.managerReviewTask(command)).rejects.toThrow();
    expect(count()).toEqual(before);
    f.assertNoLaunch();
  });

it('limits creation and receipt lookups to an accepted, current manager appointment and the exact actor', async () => {
  const f = await reviewTaskFixture();
  const deputy = { ...f.scope, memberId: f.admin.memberId };
  const draft = { ...f.command, expectedMemberId: deputy.memberId };
  const client = f.admin.client;
  await expect(client.managerReviewTask(draft)).rejects.toMatchObject({ status: 403 });
  const grant = await f.owner.teamManagerDeputy(f.settings, { ...f.settings, expectedRevision: 0, action: 'offer',
    expectedRoleRevision: 0, deputyId: deputy.memberId, hours: 24 });
  const assignmentId = grant.assignment!.id;
  await expect(client.managerReviewTask({ ...draft, assignmentId, assignmentRevision: grant.revision })).rejects.toMatchObject({ status: 403 });
  const accepted = await client.teamManagerDeputy(deputy, { ...deputy, action: 'accept', assignmentId, expectedRevision: grant.revision });
  const command = { ...draft, assignmentId, assignmentRevision: accepted.revision };
  await expect(client.managerReviewTask({ ...command, assignmentRevision: grant.revision })).rejects.toMatchObject({ status: 403 });
  await expect(f.developer.client.managerReviewTask({ ...command, expectedMemberId: f.developer.memberId })).rejects.toMatchObject({ status: 403 });
  const receipt = await client.managerReviewTask(command);
  expect(receipt?.action).toBe('created');
  const status = { ...f.scope, expectedMemberId: deputy.memberId, mutationId: draft.mutationId,
    action: 'status' as const, assignmentId, assignmentRevision: accepted.revision };
  await expect(client.managerReviewTask(status)).resolves.toEqual({ ...receipt, repeated: true });
  await expect(f.owner.managerReviewTask({ ...status, expectedMemberId: f.settings.memberId, assignmentId: null, assignmentRevision: null }))
    .rejects.toThrow();
  await f.owner.teamManagerDeputy(f.settings, { ...f.settings, expectedRevision: accepted.revision, assignmentId, action: 'end' });
  await expect(client.managerReviewTask(command)).rejects.toMatchObject({ status: 403 });
  await expect(client.managerReviewTask(status)).rejects.toMatchObject({ status: 403 });
  f.assertNoLaunch();
});

it('does not silently resend a team review task when a reply is lost, and keeps private fields out of its ledger', async () => {
  const f = await reviewTaskFixture();
  const { command } = f;
  const requests: string[] = [];
  const remote = f.client(f.settings.memberId, f.credential, async (url, init) => {
    const response = await fetch(url, init);
    if (String(url).endsWith('/manager/review-task')) {
      const current = JSON.parse(String(init?.body));
      requests.push(current.action);
      if (current.action === 'create' && requests.length === 1) {
        await response.body?.cancel();
        throw Error('Lost response');
      }
    }
    return response;
  });
  const status = { ...f.scope, expectedMemberId: f.settings.memberId, mutationId: command.mutationId,
    action: 'status' as const, assignmentId: null, assignmentRevision: null };
  await expect(f.owner.managerReviewTask(status)).resolves.toBeNull();
  await expect(remote.managerReviewTask(command)).rejects.toThrow();
  const receipt = await remote.managerReviewTask(status);
  expect(receipt).toMatchObject({ repeated: true, source: command.source, mutationId: command.mutationId });
  expect(requests).toEqual(['create', 'status']);
  const payload = f.store.db.prepare("SELECT payload_json FROM team_card_commands WHERE command='manager_review_task'").pluck().get();
  expect(JSON.parse(String(payload))).toEqual({ source: command.source, digest: receipt!.digest });
  await expect(remote.managerReviewTask({ ...command, fields: { ...command.fields, nextStep: 'Etwas anderes' } })).rejects.toThrow();
  expect((await f.owner.board(f.scope)).cards).toHaveLength(f.board.cards.length + 1);
  f.assertNoLaunch();
});

it('does not expose manager review task writes on a non-device coordinator or downgrade to ordinary cards on older services', async () => {
  const f = await reviewTaskFixture();
  const server = new TeamCoordinatorHttp(f.store, undefined, Date.now, undefined, null, false);
  const coordinatorUrl = await server.start();
  onTestFinished(async () => { await server.close(); });
  const remote = new TeamRemoteClient({ get: async () => ({ workspaceId: f.scope.workspaceId, memberId: f.settings.memberId,
    credential: f.credential, coordinatorUrl }) } as unknown as TeamConnectionStore, {} as TeamJoinAttemptStore);
  expect((await remote.board(f.scope)).supportsReviewTasks).toBeUndefined();
  await expect(remote.managerReviewTask(f.command)).rejects.toMatchObject({ status: 403 });
  const old = vi.fn<typeof fetch>(async () => new Response(null, { status: 404 }));
  const legacy = f.client(f.settings.memberId, f.credential, old);
  await expect(legacy.managerReviewTask(f.command)).rejects.toThrow();
  expect(old).toHaveBeenCalledOnce();
  expect(String(old.mock.calls[0]![0])).toContain('/manager/review-task');
  expect((await f.owner.board(f.scope)).cards).toHaveLength(f.board.cards.length);
  f.assertNoLaunch();
});
