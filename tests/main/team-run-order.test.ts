import { randomBytes, randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished, vi } from 'vitest';
import { approveCardDependency, reserveCardSession, setCardRunDependencies } from '../../src/main/parallel-runs';
import { saveWorkflowPlan, applyWorkflowPlan } from '../../src/main/workflow-plan';
import { StudioStore } from '../../src/main/store';
import type { TeamConnectionStore } from '../../src/main/team-connection-store';
import { coordinationForCard, saveTeamCoordination } from '../../src/main/team-coordination';
import { TeamCoordinatorHttp } from '../../src/main/team-coordinator-http';
import { bootstrapHostedWorkspace, claimHostedTeamInvite, requireHostedAccount } from '../../src/main/team-hosted-accounts';
import type { TeamJoinAttemptStore } from '../../src/main/team-join-attempt';
import { managerGroupResult } from '../../src/main/team-manager-results';
import { readTeamMemberReviewRoute, saveTeamMemberReviewRoute } from '../../src/main/team-member-review-route';
import { TeamRemoteClient } from '../../src/main/team-remote-client';
import { TEAM_RUN_BLOCKED, teamRunGate } from '../../src/main/team-run-gate';
import { setProjectRunPause } from '../../src/main/project-pause';
import { linkPlannedTeamCards, type PlannedTeamOrder } from '../../src/main/team-card-order';
import { markCardReferences } from '../../src/main/card-reference';
import { changeTeamRunOrder, insertTeamCardBefore, saveOrderedTeamCoordination } from '../../src/main/team-run-order';
import { TeamCardCreateOutboxStore } from '../../src/main/team-card-create-outbox';
import { proposeTeamCardPlanning, decideTeamCardPlanning } from '../../src/main/team-card-planning-requests';
import { addTeamProject, changeTeamAgentBase, claimTeamMemberRun, createTeamMemberInvite, reportTeamMemberRun,
  reserveTeamMemberRun, setTeamCapabilityGrant, setTeamCardTitle, setTeamProjectAccess } from '../../src/main/team-workspace';
import { confirmWhiteboardEdgeDependency, createWhiteboardEdge, createWhiteboardNode,
  previewWhiteboardEdgeDependency } from '../../src/main/whiteboard';
import { checkedTeamRunOrderChange, checkedTeamRunOrderResult, TEAM_ORDER_CHANGED, TEAM_ORDER_CYCLE,
  TEAM_ORDER_DENIED, TEAM_ORDER_INVALID, TEAM_ORDER_LOCKED, type TeamRunOrderChange } from '../../src/shared/team-run-order';

function fixture() {
  const dataDirectory = mkdtempSync(join(tmpdir(), 'branchloom-confirmed-order-'));
  const file = join(dataDirectory, 'team.sqlite');
  let store = new StudioStore(file);
  onTestFinished(() => {
    store.close();
    rmSync(dataDirectory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });
  const { workspaceId, projectId, credentialFile } = bootstrapHostedWorkspace(store, {
    dataDirectory, workspaceName: 'Synthetic', projectName: 'Example', ownerName: 'Owner' });
  const credential = readFileSync(credentialFile, 'utf8').trim();
  const { memberId } = requireHostedAccount(store.db, credential);
  changeTeamAgentBase(store, credential, projectId, true, { kind: 'commit', commit: 'a'.repeat(40), expectedRevision: 0 });
  const columnId = store.snapshot(projectId).columns.find(c => c.name === 'Executing')!.id;
  const create = (title: string) => store.createCard({ title, projectId, columnId, description: 'Private synthetic brief' }).id;
  const child = create('Consumer'), parent = create('Producer');
  const revision = (id: string) => (store.db.prepare('SELECT content_revision AS revision FROM cards WHERE id = ?')
    .get(id) as { revision: number }).revision;
  const request = (action: 'add' | 'remove' = 'add', childCardId = child, prerequisiteCardId = parent): TeamRunOrderChange =>
    ({ workspaceId, projectId, expectedMemberId: memberId, childCardId, prerequisiteCardId, action, confirmed: true,
      expectedChildRevision: revision(childCardId), expectedPrerequisiteRevision: revision(prerequisiteCardId), mutationId: randomUUID() });
  const change = (input = request(), token = credential) => changeTeamRunOrder(store, token, input);
  const gate = (card = child) => teamRunGate(store, projectId, card, true);
  const reserve = (cardId: string) => {
    const { run, coordination } = reserveTeamMemberRun(store, { credential, projectId, cardId, deviceId: randomUUID(),
      mutationId: randomUUID(), expectedRevision: revision(cardId), coordinationVersion: 1 }, new Date(), true);
    return { credential, projectId, deviceId: run.deviceId, runId: run.id, coordination };
  };
  function invite(role: 'admin' | 'developer') {
    const token = randomBytes(32).toString('base64url');
    const inviteSecret = createTeamMemberInvite(store.db, credential, workspaceId, role).secret;
    const { member } = claimHostedTeamInvite(store.db, { inviteSecret, requestId: randomUUID(), credential: token, displayName: role });
    return { token, id: member.id };
  }
  return { get store() { return store; }, dataDirectory, projectId, workspaceId, credential, memberId, columnId,
    parent, child, create, revision, request, change, gate, reserve, invite,
    restart() { store.close(); store = new StudioStore(file); } };
}

it('accepts only a single explicitly confirmed direction and an exact receipt without private fields', () => {
  const f = fixture();
  const input = f.request();
  expect(checkedTeamRunOrderChange(input)).toEqual(input);
  for (const invalid of [null, [], Object.create(input), { ...input, confirmed: false }, { ...input, confirmed: 1 },
    { ...input, childCardId: input.prerequisiteCardId.toUpperCase() }, { ...input, expectedMemberId: 'private' },
    { ...input, action: 'replace' }, { ...input, mutationId: null }, { ...input, expectedChildRevision: Number.MAX_SAFE_INTEGER },
    { ...input, expectedPrerequisiteRevision: -1 }, { ...input, expectedChildRevision: 1.1 }, { ...input, approve: true }])
    expect(() => f.change(invalid)).toThrow(TEAM_ORDER_INVALID);
  const result = f.change(input);
  expect(checkedTeamRunOrderResult(result, input)).toEqual(result);
  for (const bad of [null, { ...result, childCardId: f.parent }, { ...result, prerequisiteCardId: randomUUID() },
    { ...result, action: 'remove' }, { ...result, revision: 0 }, { ...result, repeated: 1 }, { ...result, path: 'private' }])
    expect(() => checkedTeamRunOrderResult(bad, input)).toThrow(TEAM_ORDER_INVALID);
  const row = f.store.db.prepare('SELECT * FROM team_card_commands').get();
  expect(JSON.stringify({ row, result })).not.toMatch(/Private|Consumer|Producer|credential/i);
});

it('requires both capabilities and an owner or admin in this exact workspace, including on retries', () => {
  const f = fixture();
  const admin = f.invite('admin'), developer = f.invite('developer');
  for (const cap of ['accept_plan', 'manage_task'] as const)
    setTeamCapabilityGrant(f.store.db, f.credential, f.projectId, developer.id, cap, true);
  const input = f.request();
  expect(() => f.change({ ...input, expectedMemberId: developer.id }, developer.token)).toThrow(TEAM_ORDER_DENIED);
  expect(() => f.change(input, admin.token)).toThrow(TEAM_ORDER_DENIED);
  expect(() => f.change({ ...input, workspaceId: randomUUID() })).toThrow(TEAM_ORDER_DENIED);
  expect(() => f.change({ ...input, projectId: randomUUID() })).toThrow(TEAM_ORDER_DENIED);
  const confirmed = { ...input, expectedMemberId: admin.id };
  expect(f.change(confirmed, admin.token).revision).toBe(1);
  expect(() => f.change(input)).toThrow(TEAM_ORDER_CHANGED);
  setTeamProjectAccess(f.store.db, f.credential, f.projectId, admin.id, 'read');
  expect(() => f.change(confirmed, admin.token)).toThrow(TEAM_ORDER_DENIED);
  expect(() => f.change({ ...f.request('remove'), expectedMemberId: admin.id }, admin.token)).toThrow(TEAM_ORDER_DENIED);
  expect(f.gate().dependencies).toHaveLength(1);
});

it('binds retries to actor, command, both revisions and direction without reviving an edge after removal', () => {
  const f = fixture();
  const add = f.request(), competing = f.request('add', f.child, f.create('Sibling'));
  const receipt = f.change(add);
  expect(receipt).toEqual({ childCardId: f.child, prerequisiteCardId: f.parent, action: 'add', revision: 1, repeated: false });
  f.restart();
  expect(f.change(add)).toEqual({ ...receipt, repeated: true });
  for (const different of [competing, f.request(), { ...add, expectedPrerequisiteRevision: 1 },
    { ...add, expectedChildRevision: 1 }, { ...add, action: 'remove' as const }, { ...add, prerequisiteCardId: randomUUID() },
    { ...add, childCardId: f.parent, prerequisiteCardId: f.child }])
    expect(() => f.change(different)).toThrow(TEAM_ORDER_CHANGED);
  expect(() => setTeamCardTitle(f.store, { credential: f.credential, projectId: f.projectId, cardId: f.child,
    mutationId: add.mutationId, title: 'Unconfirmed edit', expectedRevision: 1 })).toThrow(/Mutation ID/);
  const remove = f.request('remove');
  expect(f.change(remove).revision).toBe(2);
  expect(f.change(remove).repeated).toBe(true);
  expect(f.change(add).repeated).toBe(true);
  expect(() => f.change(f.request('remove'))).toThrow(TEAM_ORDER_CHANGED);
  expect(f.gate().dependencies).toEqual([]);
  expect([f.revision(f.parent), f.revision(f.child)]).toEqual([0, 2]);
});

it('rechecks the producer at the server after the last client read and permits exact replay and removal', async () => {
  const f = await plannedOrder(), other = f.create('Already linked');
  const add = f.request('add', other, f.parent), earlier = f.change(add);
  const scope = { ...f.scope, newCardIds: [f.child], existing: new Map([[f.parent, 0]]) };
  const apply = () => linkPlannedTeamCards(f.remote, scope, [[f.child, f.parent]], f.read() ?? [], f.save);
  f.write.mockImplementationOnce(async command => {
    markCardReferences(f.store, [f.parent]);
    return f.send(command);
  });
  await expect(apply()).rejects.toThrow(TEAM_ORDER_CHANGED);
  expect(f.gate().dependencies).toEqual([]);
  expect(f.revision(f.child)).toBe(0);
  expect(f.change(add)).toEqual({ ...earlier, repeated: true });
  expect(f.change(f.request('remove', other, f.parent)).revision).toBe(2);
  await expect(apply()).rejects.toThrow(TEAM_ORDER_CHANGED);
  expect(f.write).toHaveBeenCalledOnce();
});

it('rejects a stale producer, archived endpoints and cards in a different project of the same workspace', () => {
  const f = fixture();
  const stale = f.request();
  f.store.updateCard({ id: f.parent, title: 'Changed' });
  expect(() => f.change(stale)).toThrow(TEAM_ORDER_CHANGED);
  const path = join(f.dataDirectory, 'second');
  mkdirSync(path);
  const projectId = f.store.createProject({ name: 'Other project', path }).id;
  addTeamProject(f.store.db, f.credential, projectId);
  const other = f.store.createCard({ projectId, columnId: f.store.snapshot(projectId).columns[0]!.id, title: 'Other' }).id;
  for (const input of [f.request('add', f.child, other), f.request('add', other, f.parent)])
    expect(() => f.change(input)).toThrow(TEAM_ORDER_CHANGED);
  for (const id of [f.parent, f.child]) {
    f.store.setCardArchived({ id, archived: true });
    expect(() => f.change()).toThrow(TEAM_ORDER_CHANGED);
    f.store.setCardArchived({ id, archived: false });
  }
  expect(f.gate().dependencies).toEqual([]);
  f.change();
  const staleRemoval = f.request('remove');
  f.store.updateCard({ id: f.parent, nextStep: 'Review again' });
  expect(() => f.change(staleRemoval)).toThrow(TEAM_ORDER_CHANGED);
  expect(f.gate().dependencies).toHaveLength(1);
});

it('keeps split and Whiteboard predecessors, rejects indirect cycles and counts all sources toward the limit', () => {
  const f = fixture();
  const { projectId, store } = f;
  const earlier = f.create('Earlier'), split = f.create('Earlier split');
  const box = (cardId: string, x: number) => createWhiteboardNode(store, { projectId, title: 'Task', x, y: 0,
    reference: { kind: 'card', cardId } }).id;
  const edgeId = createWhiteboardEdge(store, { projectId, sourceId: box(earlier, 0), targetId: box(f.child, 260), label: 'Order' }).id;
  const preview = previewWhiteboardEdgeDependency(store, { projectId, edgeId, direction: 'source-before-target' });
  confirmWhiteboardEdgeDependency(store, { projectId, edgeId, direction: preview.direction, previewToken: preview.previewToken });
  store.db.prepare('INSERT INTO card_splits VALUES (?, ?, ?, ?, ?, ?)').run(randomUUID(), split, f.child, split, 1, new Date().toISOString());
  f.change();
  for (const id of [earlier, split]) {
    expect(() => f.change(f.request('remove', f.child, id))).toThrow(TEAM_ORDER_CHANGED);
    expect(() => f.change(f.request('add', f.child, id))).toThrow(TEAM_ORDER_CHANGED);
    const ancestor = f.create('Ancestor');
    f.change(f.request('add', id, ancestor));
    expect(() => f.change(f.request('add', ancestor, f.child))).toThrow(TEAM_ORDER_CYCLE);
  }
  for (let i = 0; i < 5; i++) f.change(f.request('add', f.child, f.create('More ' + i)));
  expect(() => f.change(f.request('add', f.child, f.create('Too many')))).toThrow(TEAM_ORDER_CHANGED);
  f.change(f.request('remove'));
  const remaining = f.gate().dependencies;
  expect(remaining).toHaveLength(7);
  expect(remaining.map(d => d.source)).toEqual(expect.arrayContaining(['split', 'whiteboard', 'manual']));
  expect(remaining.some(d => d.prerequisiteCardId === f.parent)).toBe(false);
});

it('rolls back both the edge and revision if the receipt cannot be saved', () => {
  const f = fixture();
  f.store.db.exec(`CREATE TEMP TRIGGER fail_command BEFORE INSERT ON team_card_commands
    BEGIN SELECT RAISE(ABORT, 'Synthetic receipt failure'); END`);
  expect(() => f.change()).toThrow('Synthetic receipt failure');
  expect(f.gate().dependencies).toEqual([]);
  expect(f.revision(f.child)).toBe(0);
});

it.each(['parent', 'child'] as const)('locks a reserved, dispatching or running %s, including pending host launches', side => {
  const f = fixture();
  const cardId = f[side];
  const input = f.request();
  const assertLocked = () => expect(() => f.change(input)).toThrow(TEAM_ORDER_LOCKED);
  const agentId = f.store.agents()[0]!.id;
  const session = reserveCardSession(f.store, { cardId, agentId });
  assertLocked();
  f.store.finishSession(session.id, 'exited', 0);
  const launch = randomUUID();
  f.store.db.prepare(`INSERT INTO team_agent_launches (workspace_id, mutation_id, project_id, card_id, agent_id, state, created_at)
    VALUES (?, ?, ?, ?, ?, 'pending', ?)`).run(f.workspaceId, launch, f.projectId, cardId, agentId, new Date().toISOString());
  assertLocked();
  f.store.db.prepare("UPDATE team_agent_launches SET state = 'failed' WHERE mutation_id = ?").run(launch);
  const claim = f.reserve(cardId);
  assertLocked();
  claimTeamMemberRun(f.store, claim, true);
  assertLocked();
  reportTeamMemberRun(f.store, { ...claim, state: 'running' });
  assertLocked();
  reportTeamMemberRun(f.store, { ...claim, state: 'succeeded', exitCode: 0 });
  expect(f.change(input).revision).toBe(1);
  f.reserve(f.parent);
  expect(() => f.change(f.request('remove'))).toThrow(TEAM_ORDER_LOCKED);
  expect(f.gate().dependencies).toHaveLength(1);
});

it('respects active queues and workflows without changing their templates or approvals', () => {
  const f = fixture();
  const flow = f.store.createWorkflow({ projectId: f.projectId, name: 'Existing route', cardIds: [f.parent],
    steps: [{ id: randomUUID(), columnId: f.columnId, agentId: f.store.agents()[0]!.id, requireApproval: true }] });
  const queue = { projectId: f.projectId, templateWorkflowId: flow.id, activeWorkflowId: null, pauseReason: null };
  f.store.saveProjectQueue({ ...queue, state: 'running' });
  expect(() => f.change()).toThrow(TEAM_ORDER_LOCKED);
  f.store.saveProjectQueue({ ...queue, state: 'paused' });
  f.change();
  expect(f.store.workflow(flow.id)).toEqual(flow);
  expect(f.store.projectQueue(f.projectId)).toMatchObject({ ...queue, state: 'paused' });
  for (const state of ['running', 'paused'] as const) {
    f.store.setWorkflowState(flow.id, state);
    expect(() => f.change(f.request('remove'))).toThrow(TEAM_ORDER_LOCKED);
  }
  expect(f.gate().dependencies).toHaveLength(1);
});

it('keeps the approved group intact, rejects old child evidence and allows a fresh paired Auto-Review', () => {
  const f = fixture();
  const { store, workspaceId, projectId, credential, parent, child, memberId } = f;
  const { revision, columns } = readTeamMemberReviewRoute(store, credential, projectId);
  const route = saveTeamMemberReviewRoute(store, credential, projectId,
    { workspaceId, memberId, expectedRevision: revision, enabled: true, columns });
  const check = { kind: 'json-fields' as const, mappingCardId: parent, mappingFile: 'map.json',
    recordsCardId: child, recordsFile: 'records.json' };
  const { group } = saveTeamCoordination(store, { credential, workspaceId, projectId, cardId: parent,
    cardIds: [parent, child], groupId: null, agreement: 'Compare the two data files.', check,
    expectedRevision: 0, expectedCards: { [parent]: 0, [child]: 0 }, expectedMessages: 0 });
  const finish = (cardId: string) => {
    const claim = f.reserve(cardId);
    claimTeamMemberRun(store, claim, true);
    reportTeamMemberRun(store, { ...claim, state: 'running' });
    reportTeamMemberRun(store, { ...claim, state: 'succeeded', exitCode: 0,
      changedPaths: [cardId === parent ? check.mappingFile : check.recordsFile],
      managerProof: { role: cardId === parent ? 'mapping' : 'records', issue: null,
        digest: 'c'.repeat(64), keys: ['a'.repeat(64)] } });
    return claim.runId;
  };
  const stale = finish(child);
  f.change();
  expect(coordinationForCard(store, parent)).toMatchObject({ id: group!.id, revision: group!.revision,
    stale: false, agreement: group!.agreement, check });
  expect(() => f.reserve(child)).toThrow(TEAM_RUN_BLOCKED);
  const producer = finish(parent);
  const status = () => managerGroupResult(store.db, coordinationForCard(store, parent)!);
  expect(status().state).not.toBe('passed');
  expect(status().runs.some(run => run.runId === stale)).toBe(false);
  expect([store.card(parent).columnId, store.card(child).columnId]).toEqual([f.columnId, f.columnId]);
  expect(f.gate().dependencies[0]).toMatchObject({ status: 'member', runId: producer });
  finish(child);
  expect(status().state).toBe('passed');
  expect([store.card(parent).columnId, store.card(child).columnId]).toEqual([columns!.targetColumnId, columns!.targetColumnId]);
  expect(f.gate().canStart).toBe(true);
  f.change(f.request('remove'));
  expect(status().state).not.toBe('passed');
  expect(readTeamMemberReviewRoute(store, credential, projectId)).toEqual(route);
  expect(store.db.prepare('SELECT count(*) AS n FROM team_member_review_candidates WHERE moved_at IS NOT NULL').get())
    .toEqual({ n: 2 });
});

it('retains the QA record without reviving it after re-adding that edge, even in one millisecond', () => {
  const f = fixture();
  const { store, parent, child } = f;
  const sibling = f.create('Sibling');
  const now = Date.now();
  const clock = vi.spyOn(Date, 'now').mockReturnValue(now);
  onTestFinished(() => clock.mockRestore());
  f.change();
  const run = reserveCardSession(store, { cardId: parent, agentId: store.agents()[0]!.id });
  const ended = store.finishSession(run.id, 'exited', 0);
  const qaReportId = randomUUID();
  const at = new Date(Date.parse(ended.endedAt!) + 1000).toISOString();
  store.db.prepare(`INSERT INTO card_qa_reports
    (id, project_id, card_id, status, content_revision, started_at, ended_at, requested_url, diagnostics_json)
    VALUES (?, ?, ?, 'passed', ?, ?, ?, 'https://test.invalid', '[]')`)
    .run(qaReportId, f.projectId, parent, f.revision(parent), at, at);
  const approve = () => approveCardDependency(store, { cardId: child, prerequisiteCardId: parent, qaReportId, note: 'Private QA release' });
  const status = () => f.gate().dependencies.find(edge => edge.prerequisiteCardId === parent)?.status;
  const approval = () => store.db.prepare('SELECT * FROM card_dependency_approvals_v2 WHERE child_card_id = ?').get(child);
  approve();
  const original = approval();
  expect(status()).toBe('approved');
  clock.mockReturnValue(now + 100);
  const local = (prerequisiteCardIds: string[]) => setCardRunDependencies(store, { cardId: child, prerequisiteCardIds });
  local([parent, sibling]);
  expect(status()).toBe('approved');
  clock.mockReturnValue(now);
  f.change(f.request('remove'));
  expect(status()).toBeUndefined();
  f.change();
  expect(approval()).toEqual(original);
  expect(status()).toBe('blocked');
  approve();
  expect(status()).toBe('approved');
  local([sibling]);
  local([parent, sibling]);
  expect(status()).toBe('blocked');
  expect(JSON.stringify(f.gate())).not.toContain('Private');
});

it('round-trips an authenticated hosted command through the client, board and start gate', async () => {
  const f = fixture();
  const { store, workspaceId, projectId, memberId, credential, child, parent } = f;
  const server = new TeamCoordinatorHttp(store, undefined, Date.now, undefined, null, true);
  try {
    const coordinatorUrl = await server.start();
    const client = new TeamRemoteClient({
      get: async () => ({ workspaceId, projectId, memberId, credential, coordinatorUrl }),
    } as unknown as TeamConnectionStore, {} as TeamJoinAttemptStore);
    const post = (body: object, urlProject = projectId, token = credential, suffix = '') =>
      fetch(coordinatorUrl + '/v1/projects/' + urlProject + '/manager/order' + suffix, {
        method: 'POST', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
        body: JSON.stringify(body) });
    const gate = async () => (await client.board({ projectId, workspaceId })).cards.find(c => c.id === child)!.runGate;
    const input = f.request();
    const developer = f.invite('developer');
    const rejected = async (result: Promise<Response>, status: number, error: string) => {
      const response = await result;
      expect(response.status).toBe(status);
      expect(await response.json()).toEqual({ error });
    };
    await rejected(post({ ...input, confirmed: false }), 400, TEAM_ORDER_INVALID);
    await rejected(post(input, randomUUID()), 400, TEAM_ORDER_INVALID);
    await rejected(post(input, projectId, credential, '?approve=true'), 400, TEAM_ORDER_INVALID);
    await rejected(post({ ...input, expectedMemberId: developer.id }, projectId, developer.token), 403, TEAM_ORDER_DENIED);
    expect(await gate()).toBeUndefined();
    const applied = await client.changeTeamRunOrder(input);
    expect(applied).toEqual({ childCardId: child, prerequisiteCardId: parent, revision: 1, action: 'add', repeated: false });
    expect(await client.changeTeamRunOrder(input)).toEqual({ ...applied, repeated: true });
    expect(await gate()).toMatchObject({ canStart: false,
      dependencies: [{ source: 'manual', status: 'blocked', prerequisiteCardId: parent, runId: null }] });
    await rejected(fetch(coordinatorUrl + '/v1/projects/' + projectId + '/cards/' + child + '/member-runs', {
      method: 'POST', headers: { Authorization: 'Bearer ' + credential, 'Content-Type': 'application/json' },
      body: JSON.stringify({ expectedRevision: 1, mutationId: randomUUID(), deviceId: randomUUID() }) }), 409, TEAM_RUN_BLOCKED);
    expect(store.db.prepare('SELECT 1 FROM team_member_runs').get()).toBeUndefined();
    await rejected(post({ ...input, mutationId: randomUUID() }), 409, TEAM_ORDER_CHANGED);
    await expect(client.changeTeamRunOrder(f.request('add', parent, child))).rejects.toThrow(TEAM_ORDER_CYCLE);
    const removed = await client.changeTeamRunOrder(f.request('remove'));
    expect(removed).toMatchObject({ action: 'remove', revision: 2, repeated: false });
    expect(await gate()).toBeUndefined();
    await client.reserveMemberRun({ workspaceId, projectId, cardId: child, expectedRevision: 2,
      mutationId: randomUUID(), deviceId: randomUUID() });
    await rejected(post(f.request()), 423, TEAM_ORDER_LOCKED);
    expect(JSON.stringify({ applied, removed })).not.toMatch(/Private|Consumer|Producer|credential/i);

    // Two admins could confirm from the same board snapshot. Never merge those directions implicitly.
    const admin = f.invite('admin');
    const target = f.create('Another consumer'), alternative = f.create('Another producer');
    const one = f.request('add', target, parent);
    const two = { ...f.request('add', target, alternative), expectedMemberId: admin.id };
    const responses = await Promise.all([post(one), post(two, projectId, admin.token)]);
    expect(responses.map(response => response.status).sort()).toEqual([200, 409]);
    const winner = responses[0]!.ok ? one : two;
    expect(f.revision(target)).toBe(1);
    expect(f.gate(target).dependencies.map(item => item.prerequisiteCardId)).toEqual([winner.prerequisiteCardId]);
  } finally {
    await server.close();
  }
});

async function plannedOrder() {
  const f = fixture();
  const { workspaceId, projectId, memberId, credential, child, parent } = f;
  const server = new TeamCoordinatorHttp(f.store, undefined, Date.now, undefined, null, true);
  const coordinatorUrl = await server.start();
  onTestFinished(async () => { await server.close(); });
  const remote = new TeamRemoteClient({
    get: async () => ({ workspaceId, projectId, memberId, credential, coordinatorUrl }),
  } as unknown as TeamConnectionStore, {} as TeamJoinAttemptStore);
  const scope = { workspaceId, projectId, expectedMemberId: memberId };
  const send = remote.changeTeamRunOrder.bind(remote);
  const write = vi.spyOn(remote, 'changeTeamRunOrder');
  let saved: string | undefined;
  const save = vi.fn((commands: PlannedTeamOrder) => { saved = JSON.stringify(commands); });
  const read = () => saved === undefined ? undefined : JSON.parse(saved) as PlannedTeamOrder;
  const apply = (links: readonly (readonly [string, string])[] = [[child, parent]]) =>
    linkPlannedTeamCards(remote, scope, links, read() ?? [], save);
  return { ...f, remote, scope, send, write, read, save, apply };
}

it('journals a new plan before sending and resumes its exact remaining links across both kinds of lost reply', async () => {
  const f = await plannedOrder();
  const last = f.create('Last');
  const links = [[f.child, f.parent], [last, f.child], [last, f.parent]] as const;
  f.write.mockImplementationOnce(async command => {
    expect(f.read()?.[0]).toEqual(command);
    throw Error('Not sent');
  });
  await expect(f.apply(links)).rejects.toThrow('Not sent');
  const commands = f.read()!;
  expect(new Set(commands.map(c => c.mutationId)).size).toBe(3);
  expect(commands.map(c => [c.expectedChildRevision, c.expectedPrerequisiteRevision])).toEqual([[0, 0], [0, 1], [1, 0]]);
  f.write.mockImplementationOnce(async command => { await f.send(command); throw Error('Lost'); });
  await expect(f.apply(links)).rejects.toThrow('Lost');
  await f.apply(links);
  await f.apply(links);
  expect(f.save).toHaveBeenCalledTimes(1);
  expect(f.write.mock.calls.map(([command]) => command)).toEqual([commands[0], ...commands]);
  expect(f.gate(last).dependencies.map(d => d.prerequisiteCardId).sort()).toEqual([f.parent, f.child].sort());
  expect(f.store.snapshot(f.projectId).sessions).toEqual([]);
});

it('verifies a waiting card beyond the board limit and never substitutes another card for it', async () => {
  const f = await plannedOrder();
  const read = f.remote.board.bind(f.remote);
  const views = vi.spyOn(f.remote, 'board').mockImplementation(async input => {
    const board = await read(input);
    // Keep the real coordinator and receipts. Only shorten the unfiltered page.
    return input.focusCardId ? board : { ...board, truncated: true, cards: board.cards.filter(card => card.id !== f.child) };
  });
  await f.apply();
  expect(f.gate().dependencies.map(item => item.prerequisiteCardId)).toEqual([f.parent]);
  const focus = { ...f.scope, focusCardId: f.child };
  expect(views.mock.calls.filter(([input]) => input.focusCardId)).toEqual([[focus], [focus]]);
  f.store.setCardArchived({ id: f.child, archived: true });
  await expect(f.apply()).rejects.toThrow(TEAM_ORDER_CHANGED);
  expect(views).toHaveBeenLastCalledWith(focus);
  expect(f.write).toHaveBeenCalledTimes(1);
});

it('does not trust an old order receipt when the team removed the link before the response arrived', async () => {
  const f = await plannedOrder();
  const empty = await f.remote.board(f.scope);
  f.write.mockImplementationOnce(async command => {
    const receipt = await f.send(command);
    f.change(f.request('remove'));
    return receipt;
  });
  await expect(f.apply()).rejects.toThrow(TEAM_ORDER_CHANGED);
  // Even an out-of-date read cannot turn the retry into a new add.
  vi.spyOn(f.remote, 'board').mockResolvedValueOnce(empty);
  await expect(f.apply()).rejects.toThrow(TEAM_ORDER_CHANGED);
  expect(f.write.mock.calls[1]).toEqual(f.write.mock.calls[0]);
  expect(f.revision(f.child)).toBe(2);
  expect(f.gate().dependencies).toEqual([]);
});

it.each(['edit', 'archive', 'remove', 'done'] as const)(
  'rechecks earlier cards for every pending write on their child and never restores a lost link (%s)', async action => {
    const f = await plannedOrder(), another = f.create('Other new task');
    f.change(f.request('add', f.parent, f.create('First stage')));
    const scope = { ...f.scope, newCardIds: [f.child, another], existing: new Map([[f.parent, 1]]) };
    const links = [[f.child, f.parent], [f.child, another]] as const;
    const apply = () => linkPlannedTeamCards(f.remote, scope, links, f.read() ?? [], f.save);
    f.write.mockImplementationOnce(async command => {
      const result = await f.send(command);
      if (action === 'edit') f.store.updateCard({ id: f.parent, title: 'Revised' });
      if (action === 'archive') f.store.setCardArchived({ id: f.parent, archived: true });
      if (action === 'remove') { f.change(f.request('remove')); throw Error('Lost'); }
      return result;
    });
    if (action === 'done') {
      f.write.mockImplementationOnce(async command => { await f.send(command); throw Error('Lost'); });
      await expect(apply()).rejects.toThrow('Lost');
      f.store.updateCard({ id: f.parent, title: 'Revised after completion' });
      await apply();
      expect(f.write).toHaveBeenCalledTimes(2);
      expect(f.gate().dependencies.map(d => d.prerequisiteCardId).sort()).toEqual([f.parent, another].sort());
    } else {
      await expect(apply()).rejects.toThrow(action === 'remove' ? 'Lost' : TEAM_ORDER_CHANGED);
      await expect(apply()).rejects.toThrow(TEAM_ORDER_CHANGED);
      expect(f.write).toHaveBeenCalledTimes(1);
      if (action === 'remove') expect(f.gate().dependencies).toEqual([]);
    }
    expect(f.read()!.map(c => [c.expectedChildRevision, c.expectedPrerequisiteRevision])).toEqual([[0, 1], [1, 0]]);
    expect(f.save).toHaveBeenCalledTimes(1);
  });

it('refuses to turn an earlier card into a child or replace its selected revision in the journal', async () => {
  const f = await plannedOrder();
  const scope = { ...f.scope, newCardIds: [f.child], existing: new Map([[f.parent, 0]]) };
  const links = [[f.child, f.parent]] as const;
  const invalid = [
    linkPlannedTeamCards(f.remote, scope, [[f.parent, f.child]], [], f.save),
    linkPlannedTeamCards(f.remote, scope, [...links, ...links], [], f.save),
    linkPlannedTeamCards(f.remote, scope, links, undefined, f.save),
    linkPlannedTeamCards(f.remote, { ...scope, newCardIds: [f.child, f.parent] }, links, [], f.save),
    linkPlannedTeamCards(f.remote, scope, links, [{ ...f.request(), expectedPrerequisiteRevision: 1 }], f.save),
  ];
  await Promise.all(invalid.map(async request => { await expect(request).rejects.toThrow(TEAM_ORDER_CHANGED); }));
  expect(f.save).not.toHaveBeenCalled();
  expect(f.write).not.toHaveBeenCalled();
});

it('accepts a fully visible order after an edit without sending another command', async () => {
  const f = await plannedOrder();
  f.write.mockImplementationOnce(async command => { await f.send(command); throw Error('Lost'); });
  await expect(f.apply()).rejects.toThrow('Lost');
  f.store.updateCard({ id: f.parent, title: 'Revised' });
  await f.apply();
  expect(f.gate().dependencies.map(d => d.prerequisiteCardId)).toEqual([f.parent]);
  expect(f.write).toHaveBeenCalledTimes(1);
  expect(f.save).toHaveBeenCalledTimes(1);
  // No journal in an older version: the higher revision is not a proven starting point.
  await expect(linkPlannedTeamCards(f.remote, f.scope, [[f.child, f.parent]], undefined, f.save)).rejects.toThrow(TEAM_ORDER_CHANGED);
});

it.each(['unrelated', 'waiting', 'prerequisite'] as const)(
  'checks both ends of a pending link after a lost response but allows an unrelated edit (%s)', async edit => {
    const f = await plannedOrder(), last = f.create('Last'), extra = f.create('Independent');
    const scope = { ...f.scope, newCardIds: [f.parent, f.child, last, extra] };
    const links = [[f.child, f.parent], [last, f.child]] as const;
    const apply = () => linkPlannedTeamCards(f.remote, scope, links, f.read() ?? [], f.save);
    f.write.mockImplementationOnce(async command => { await f.send(command); throw Error('Lost'); });
    await expect(apply()).rejects.toThrow('Lost');
    const id = edit === 'unrelated' ? extra : edit === 'waiting' ? last : f.child;
    f.store.updateCard({ id, title: 'Revised' });
    if (edit === 'unrelated') {
      await apply();
      expect(f.write.mock.calls.map(([command]) => command)).toEqual(f.read());
      expect(f.gate(last).dependencies.map(d => d.prerequisiteCardId)).toEqual([f.child]);
    } else {
      await expect(apply()).rejects.toThrow(TEAM_ORDER_CHANGED);
      expect(f.write).toHaveBeenCalledTimes(1);
      expect(f.gate(last).dependencies).toEqual([]);
    }
    expect(f.save).toHaveBeenCalledTimes(1);
    expect(f.store.card(id).title).toBe('Revised');
  });

it('does not adopt an existing link as a fresh starting point or reset a legacy command after removal', async () => {
  const f = await plannedOrder();
  f.change();
  await expect(f.apply()).rejects.toThrow(TEAM_ORDER_CHANGED);
  f.change(f.request('remove'));
  await expect(linkPlannedTeamCards(f.remote, f.scope, [[f.child, f.parent]], undefined, f.save)).rejects.toThrow(TEAM_ORDER_CHANGED);
  expect(f.write).not.toHaveBeenCalled();
  expect(f.save).not.toHaveBeenCalled();
  expect(f.gate().dependencies).toEqual([]);
});

it.each(['remove', 'reverse', 'archive'] as const)('leaves a later team decision alone after a lost reply (%s)', async action => {
  const f = await plannedOrder();
  f.write.mockImplementationOnce(async command => { await f.send(command); throw Error('Lost'); });
  await expect(f.apply()).rejects.toThrow('Lost');
  if (action === 'archive') f.store.setCardArchived({ id: f.parent, archived: true });
  else {
    f.change(f.request('remove'));
    if (action === 'reverse') f.change(f.request('add', f.parent, f.child));
  }
  await expect(f.apply()).rejects.toThrow(TEAM_ORDER_CHANGED);
  // A pre-upgrade work item with no journal cannot revive a removed link either.
  await expect(linkPlannedTeamCards(f.remote, f.scope, [[f.child, f.parent]], undefined, f.save)).rejects.toThrow(TEAM_ORDER_CHANGED);
  expect(f.write).toHaveBeenCalledTimes(1);
  expect(f.save).toHaveBeenCalledTimes(1);
});

it('sends nothing if persistence fails or the saved scope or direction differs', async () => {
  const f = await plannedOrder();
  f.save.mockImplementationOnce(() => { throw Error('Disk full'); });
  await expect(f.apply()).rejects.toThrow('Disk full');
  const links = [[f.child, f.parent]] as const;
  for (const command of [{ ...f.request(), expectedMemberId: randomUUID() }, f.request('remove'), f.request('add', f.parent, f.child)]) {
    await expect(linkPlannedTeamCards(f.remote, f.scope, links, [command], f.save)).rejects.toThrow(TEAM_ORDER_CHANGED);
  }
  expect(f.write).not.toHaveBeenCalled();
});

function pair(f: ReturnType<typeof fixture>) {
  const { projectId, workspaceId, parent, child } = f;
  return { projectId, workspaceId, cardId: child, cardIds: [child, parent], expectedRevision: 0,
    expectedCards: { [child]: f.revision(child), [parent]: f.revision(parent) },
    expectedMessages: 0, groupId: null, order: f.request(), agreement: 'Share the shape of the inventory before using it.' };
}

it('commits only the confirmed pair and its agreement over the wire, for the current member', async () => {
  const f = fixture();
  const { store, workspaceId, projectId, memberId, credential, child, parent } = f;
  const server = new TeamCoordinatorHttp(store, undefined, Date.now, undefined, null, true);
  try {
    const coordinatorUrl = await server.start();
    const client = new TeamRemoteClient({
      get: async () => ({ workspaceId, projectId, memberId, credential, coordinatorUrl }),
    } as unknown as TeamConnectionStore, {} as TeamJoinAttemptStore);
    const input = pair(f);
    await expect(client.saveTeamCoordination({ ...input, order: { ...input.order, expectedMemberId: randomUUID() } }))
      .rejects.toThrow();
    expect(coordinationForCard(store, parent)).toBeNull();
    const snapshot = await client.saveTeamCoordination({ ...input,
      check: { kind: 'json-fields', mappingCardId: child, mappingFile: 'shop.json',
        recordsCardId: parent, recordsFile: 'inventory.json' } });
    expect(snapshot.group).toMatchObject({ stale: false, agreement: input.agreement, revision: 1,
      check: { recordsCardId: parent } });
    expect(snapshot.group?.cards.find(c => c.id === child)?.revision).toBe(1);
    expect(f.gate().canStart).toBe(false);
    expect(f.gate().dependencies.map(d => d.prerequisiteCardId)).toEqual([parent]);
    expect(f.revision(parent)).toBe(0);
    expect(store.db.prepare('SELECT 1 FROM team_member_runs').get()).toBeUndefined();
    await expect(client.saveTeamCoordination(input)).rejects.toThrow();
    expect(f.revision(child)).toBe(1);
  } finally { await server.close(); }
});

function before(f: ReturnType<typeof fixture>) {
  return { workspaceId: f.workspaceId, projectId: f.projectId, expectedMemberId: f.memberId, mutationId: randomUUID(),
    childCardId: f.child, expectedChildRevision: f.revision(f.child), columnId: f.columnId,
    title: 'Validate jump height before HUD integration', confirmed: true as const };
}

it('commits a new prerequisite and real run gate atomically, retaining both receipts across a lost HTTP response', async () => {
  const f = fixture();
  const { workspaceId, projectId, memberId, credential, child } = f;
  const server = new TeamCoordinatorHttp(f.store, undefined, Date.now, undefined, null, true);
  const command = before(f);
  try {
    const coordinatorUrl = await server.start();
    const sealed = { isAsyncEncryptionAvailable: async () => true,
      encryptStringAsync: async (value: string) => Buffer.from(Buffer.from(value).toString('base64')),
      decryptStringAsync: async (value: Buffer) => ({ result: Buffer.from(value.toString(), 'base64').toString(), shouldReEncrypt: false }) };
    let lose = true;
    const client = () => new TeamRemoteClient({
      get: async () => ({ workspaceId, projectId, memberId, credential, coordinatorUrl }),
    } as unknown as TeamConnectionStore, {} as TeamJoinAttemptStore,
    (async (url, init) => {
      const response = await fetch(url, init);
      if (lose && String(url).endsWith('/manager/predecessor')) {
        lose = false;
        await response.body?.cancel();
        throw Error('Lost reply');
      }
      return response;
    }) as typeof fetch, undefined, undefined, undefined, undefined, new TeamCardCreateOutboxStore(f.dataDirectory, sealed));
    await expect(client().insertCardBefore(command)).rejects.toThrow('Coordinator is unavailable');
    const second = client();
    const pending = await second.pendingCardCreate({ workspaceId, projectId });
    expect(pending).toMatchObject({ title: command.title, before: { childCardId: child, expectedChildRevision: 0 } });
    await expect(second.createCard({ workspaceId, projectId, columnId: command.columnId, title: command.title,
      mutationId: command.mutationId })).rejects.toThrow('Resolve the pending');
    const receipt = await second.insertCardBefore(command);
    expect(receipt).toMatchObject({ action: 'add', childCardId: child, revision: 1, repeated: true });
    expect(f.store.snapshot(projectId).cards.filter(item => item.title === command.title)).toHaveLength(1);
    expect(f.gate().canStart).toBe(false);
    expect(f.gate().dependencies.map(item => item.prerequisiteCardId)).toEqual([receipt.prerequisiteCardId]);
    expect(f.store.snapshot(projectId).sessions).toHaveLength(0);
    expect(f.store.db.prepare('SELECT 1 FROM team_member_runs').get()).toBeUndefined();
    await second.acknowledgeCardCreate({ workspaceId, projectId, mutationId: command.mutationId, cardId: receipt.prerequisiteCardId });
    expect(await second.pendingCardCreate({ workspaceId, projectId })).toBeNull();
    await expect(second.insertCardBefore({ ...before(f), expectedChildRevision: 0 })).rejects.toThrow(TEAM_ORDER_CHANGED);
    expect(await second.pendingCardCreate({ workspaceId, projectId })).toBeNull();
  } finally { await server.close(); }
});

it('does not leave an orphan task or a receipt after stale, forbidden, running or unconfirmed insertion', () => {
  const f = fixture();
  const identity = f.invite('developer');
  const input = before(f);
  const apply = (value: object, auth = f.credential) => insertTeamCardBefore(f.store, auth, value);
  expect(() => apply({ ...input, confirmed: false })).toThrow(TEAM_ORDER_INVALID);
  expect(() => apply({ ...input, autoStart: true })).toThrow(TEAM_ORDER_INVALID);
  expect(() => apply({ ...input, expectedMemberId: identity.id }, identity.token)).toThrow(TEAM_ORDER_DENIED);
  expect(() => apply({ ...input, expectedMemberId: identity.id })).toThrow(TEAM_ORDER_DENIED);
  expect(() => apply({ ...input, expectedChildRevision: 7 })).toThrow(TEAM_ORDER_CHANGED);
  expect(() => apply({ ...input, childCardId: randomUUID() })).toThrow(TEAM_ORDER_CHANGED);
  f.reserve(f.child);
  expect(() => apply(input)).toThrow(TEAM_ORDER_LOCKED);
  expect(f.store.snapshot(f.projectId).cards).toHaveLength(2);
  expect(f.store.db.prepare('SELECT 1 FROM team_card_creations').get()).toBeUndefined();
  expect(f.store.db.prepare('SELECT 1 FROM team_card_commands').get()).toBeUndefined();
  expect(f.revision(f.child)).toBe(0);
});

it('can propose an addition during a reserved team run without changing its input or simulating delivery', () => {
  const f = fixture();
  f.reserve(f.child);
  const input = { credential: f.credential, projectId: f.projectId, cardId: f.child, planningArea: null,
    nextStep: 'Check the controller UI', rationale: 'Support for another device', mutationId: randomUUID(), baseRevision: 0 };
  const { request } = proposeTeamCardPlanning(f.store, input);
  expect(request).toMatchObject({ status: 'pending', sourceMessageId: null, sourceManagerReplyId: null });
  expect(proposeTeamCardPlanning(f.store, input).repeated).toBe(true);
  expect(() => decideTeamCardPlanning(f.store, { ...input, requestId: request.id, decision: 'accept',
    expectedRevision: 0, reason: 'Reviewed', mutationId: randomUUID() })).toThrow();
  expect(f.revision(f.child)).toBe(0);
  expect(f.store.card(f.child).nextStep).toBeNull();
  expect(f.store.db.prepare('SELECT 1 FROM team_coordination_messages').get()).toBeUndefined();
});

it.each(['cycle', 'pause', 'existing', 'denied', 'different child', 'stale', 'remove', 'scope', 'wrong group', 'no order'] as const)(
  'rolls back the entire pair if the direction is not confirmed or cannot be applied (%s)', reason => {
    const f = fixture();
    const { store, child, parent, projectId } = f;
    if (reason === 'cycle') f.change(f.request('add', parent, child));
    if (reason === 'existing') f.change();
    if (reason === 'pause') setProjectRunPause(store, { projectId, paused: true });
    const input = { ...pair(f), credential: f.credential };
    const baseline = [f.revision(child), f.revision(parent)];
    if (reason === 'denied') {
      const guest = f.invite('developer');
      input.credential = guest.token;
      input.order.expectedMemberId = guest.id;
    }
    if (reason === 'different child') input.order.childCardId = f.create('Third card');
    if (reason === 'stale') input.order.expectedPrerequisiteRevision++;
    if (reason === 'remove') input.order.action = 'remove';
    if (reason === 'scope') input.order.projectId = randomUUID();
    if (reason === 'wrong group') input.cardIds = [child, parent, f.create('Third card')];
    if (reason === 'no order') Object.assign(input, { order: undefined });
    expect(() => saveOrderedTeamCoordination(store, input)).toThrow();
    expect(coordinationForCard(store, parent)).toBeNull();
    expect(coordinationForCard(store, child)).toBeNull();
    expect([f.revision(child), f.revision(parent)]).toEqual(baseline);
    expect(store.db.prepare('SELECT 1 FROM team_card_commands WHERE mutation_id = ?').get(input.order?.mutationId ?? 'none'))
      .toBeUndefined();
  });

it('enforces a local plan on member devices and rejects adding it while another device holds a reservation', () => {
  function prepare() {
    const f = fixture();
    const steps = [{ columnId: f.columnId, role: null, requireApproval: false, instruction: '' }];
    const plan = saveWorkflowPlan(f.store, { previous: null, projectId: f.projectId, plan: { name: 'Private route name',
      tasks: [{ id: 'later', description: '', title: 'Later', steps, after: ['first'] },
        { id: 'first', description: '', title: 'First', steps, after: [] }] } });
    return { ...f, attach: () => applyWorkflowPlan(f.store, { ...plan, requestId: 'route',
      bindings: [{ taskId: 'later', card: f.store.card(f.child) }, { taskId: 'first', card: f.store.card(f.parent) }] }) };
  }
  const f = prepare();
  f.attach();
  expect(f.gate()).toMatchObject({ canStart: false,
    dependencies: [{ source: 'plan', prerequisiteCardId: f.parent, status: 'blocked', runId: null }] });
  expect(JSON.stringify(f.gate())).not.toContain('Private route name');
  expect(() => f.reserve(f.child)).toThrow(TEAM_RUN_BLOCKED);
  const busy = prepare();
  busy.reserve(busy.child);
  expect(busy.attach).toThrow('Wait until the selected cards are free.');
  expect(busy.store.snapshot(busy.projectId).workflows).toHaveLength(0);
});
