import { randomBytes, randomUUID } from 'node:crypto';
import { prepareEmptyTeamCheckout } from '../../src/main/team-agent-checkout';
import { emptyTeamCommit } from '../../src/main/team-agent-seed';
import { runTeamMemberWorker } from '../../src/main/team-member-worker';
import { STEP_CHANGED, workerStepForCard } from '../../src/shared/team-worker-step';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished } from 'vitest';
import { changeTeamRunOrder } from '../../src/main/team-run-order';
import { cardRunGate, reserveCardSession, setCardRunDependencies } from '../../src/main/parallel-runs';
import { recordSessionGitResult, recordSessionLaunch } from '../../src/main/session-evidence';
import { recordGitCaptureSettled, recordProcessExited } from '../../src/main/session-finalization';
import { hasSupersededInput } from '../../src/main/team-run-handoff';
import { selectedWorkerStep } from '../../src/main/team-workflow-worker';
import { workflowStepDigest } from '../../src/main/workflow-step-digest';
import { cancelTeamMemberRun, changeTeamAgentBase, claimTeamMemberRun, reportTeamMemberRun, requestTeamMemberRunStop,
  reserveTeamMemberRun } from '../../src/main/team-workspace';
import { StudioStore } from '../../src/main/store';
import { WorkflowEngine } from '../../src/main/workflows';
import type { SessionRunner } from '../../src/main/cli';
import type { TeamConnectionStore } from '../../src/main/team-connection-store';
import { TeamCoordinatorHttp } from '../../src/main/team-coordinator-http';
import { bootstrapHostedWorkspace, claimHostedTeamInvite, requireHostedAccount } from '../../src/main/team-hosted-accounts';
import type { TeamJoinAttemptStore } from '../../src/main/team-join-attempt';
import { checkedBoard, TeamRemoteClient } from '../../src/main/team-remote-client';
import { TEAM_RUN_BLOCKED, teamRunGate, teamRunGates } from '../../src/main/team-run-gate';
import { readTeamMemberReviewRoute, saveTeamMemberReviewRoute } from '../../src/main/team-member-review-route';
import { setProjectRunPause } from '../../src/main/project-pause';
import { teamWorkflowPlans, workflowBoundCards } from '../../src/main/team-workflow-plan';
import { createTeamMemberInvite, setTeamCapabilityGrant, setTeamProjectAccess } from '../../src/main/team-workspace';
import { checkedPlanLibrary, checkedPlanRequest, type TeamPlanOperation } from '../../src/shared/team-workflow-plan';
import { TEAM_ORDER_CHANGED, TEAM_ORDER_CYCLE, TEAM_ORDER_DENIED, TEAM_ORDER_INVALID, TEAM_ORDER_LOCKED } from '../../src/shared/team-run-order';

const mutation = () => ({ mutationId: randomUUID(), confirmed: true as const });

function fixture() {
  const dataDirectory = mkdtempSync(join(tmpdir(), 'branchloom-plan-'));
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
  const scope = { projectId, workspaceId, expectedMemberId: memberId };
  const columns = store.snapshot(projectId).columns.filter(item => !item.autoStart);
  const columnId = columns[0]!.id, target = columns[1]!.id;
  const task = (title: string, ...after: string[]) => ({ id: randomUUID(), title, description: 'Shared brief', after,
    steps: [{ columnId: target, role: 'design' as const, requireApproval: true, instruction: 'Check the layout' }] });
  const first = task('Prepare'), left = task('Left', first.id), right = task('Right', first.id);
  const plan = { name: 'Release route', tasks: [first, left, right, task('Review', left.id, right.id)] };
  const save = { action: 'save' as const, previous: null, plan, ...mutation() };
  const run = (operation: TeamPlanOperation) => teamWorkflowPlans(store, credential, { ...scope, operation }, true);
  const apply = () => ({ action: 'apply' as const, ...mutation(), source: run(save).selected!, columnId,
    bindings: [null, null, null, null] });
  const bind = (cardId: string) => ({ cardId, revision: (store.db.prepare('SELECT content_revision AS revision FROM cards WHERE id = ?')
    .get(cardId) as { revision: number }).revision });
  const create = (title: string) => bind(store.createCard({ title, projectId, columnId }).id);
  function invite(role: 'admin' | 'developer') {
    const token = randomBytes(32).toString('base64url');
    const inviteSecret = createTeamMemberInvite(store.db, credential, workspaceId, role).secret;
    const { member } = claimHostedTeamInvite(store.db, { inviteSecret, requestId: randomUUID(), credential: token, displayName: role });
    return { token, id: member.id };
  }
  return { get store() { return store; }, scope, credential, save, apply, run, bind, create, target, invite, columnId,
    restart() { store.close(); store = new StudioStore(file); } };
}

it('shares a fork and join across authenticated clients, retains existing content, and retries without new tasks', async () => {
  const f = fixture();
  const { projectId, workspaceId, expectedMemberId: memberId } = f.scope;
  const developer = f.invite('developer');
  const existing = f.create('Existing title');
  const server = new TeamCoordinatorHttp(f.store, undefined, Date.now, undefined, null, true);
  try {
    const coordinatorUrl = await server.start();
    const client = (id: string, credential: string) => new TeamRemoteClient({
      get: async () => ({ workspaceId, projectId, memberId: id, credential, coordinatorUrl }),
    } as unknown as TeamConnectionStore, {} as TeamJoinAttemptStore);
    const owner = client(memberId, f.credential), reader = client(developer.id, developer.token);
    const shared = { ...f.scope, expectedMemberId: developer.id };
    const plan = (await owner.teamWorkflowPlans({ ...f.scope, operation: f.save })).selected!;
    const op = { ...f.apply(), bindings: [existing, null, null, null] };
    const preview = await reader.teamWorkflowPlans({ ...shared, operation: { action: 'read', select: plan.id } });
    // Tasks and steps are shared. The texts become card descriptions, which take the right to start agents.
    expect(preview.selected).toEqual({ ...plan, descriptionsWithheld: true,
      plan: { ...f.save.plan, tasks: f.save.plan.tasks.map(task => ({ ...task, description: '' })) } });
    await expect(reader.teamWorkflowPlans({ ...shared, operation: op })).rejects.toThrow();
    await expect(reader.teamWorkflowPlans({ ...f.scope, operation: op })).rejects.toThrow();
    const result = await owner.teamWorkflowPlans({ ...f.scope, operation: op });
    const retry = await owner.teamWorkflowPlans({ ...f.scope, operation: op });
    expect(retry.receipt?.repeated).toBe(true);
    expect(retry.selected).toEqual(result.selected);
    const active = result.selected!;
    const follow = async () => (await reader.teamWorkflowPlans({ ...shared, operation: { action: 'read', select: active.id } })).selected;
    expect(JSON.stringify(await follow())).not.toContain('Shared brief');
    setTeamCapabilityGrant(f.store.db, f.credential, projectId, developer.id, 'start_agent', true);
    expect(await follow()).toEqual(active);
    setTeamCapabilityGrant(f.store.db, f.credential, projectId, developer.id, 'start_agent', false);
    const board = await reader.board({ projectId, workspaceId });
    expect(board.supportsWorkflowPlans).toBe(true);
    expect(board.cards).toHaveLength(4);
    // Waiting cards have no selected step yet. Only the binding hint is shared.
    expect(board.cards.every(card => card.workflowBound === true && !card.workflowStep)).toBe(true);
    expect(JSON.stringify(board.cards)).not.toContain('Check the layout');
    expect(f.store.card(existing.cardId).title).toBe('Existing title');
    const last = board.cards.find(item => item.id === active.cards[3]!.cardId)!;
    expect(last.runGate?.canStart).toBe(false);
    expect(new Set(last.runGate?.dependencies.map(edge => edge.prerequisiteCardId)))
      .toEqual(new Set(active.cards.slice(1, 3).map(item => item.cardId)));
    const advance = (card: typeof existing) => owner.teamWorkflowPlans({ ...f.scope,
      operation: { action: 'advance', ...mutation(), card, step: 0, source: active } });
    await expect(advance(f.bind(last.id))).rejects.toThrow(TEAM_ORDER_LOCKED);
    expect((await advance(existing)).selected?.cards[0]?.step).toBe(1);
    expect(f.store.card(existing.cardId).columnId).toBe(f.target);
    await expect(advance(existing)).rejects.toThrow(TEAM_ORDER_CHANGED);
    expect(f.store.runningSessionsForProject(projectId)).toHaveLength(0);
    expect(teamRunGate(f.store, projectId, last.id, true).canStart).toBe(false);
  } finally { await server.close(); }
});

it('scopes workflow occupancy to requested project cards and rechecks it inside the apply transaction', () => {
  const f = fixture();
  const projectId = f.scope.projectId;
  const local = f.create('Local'), unused = f.create('Free'), known = f.create('Waiting');
  const operation = f.apply();
  const visible = [local.cardId, unused.cardId, known.cardId];
  const bound = () => workflowBoundCards(f.store.db, projectId, visible);
  expect(bound()).toEqual(new Set());
  const draft = f.store.createWorkflow({ projectId, name: 'Private route', cardIds: [local.cardId],
    steps: [{ id: randomUUID(), columnId: f.target, agentId: null, requireApproval: false }] });
  const active = f.run({ ...operation, bindings: [known, null, null, null] }).selected!;
  expect(bound()).toEqual(new Set([local.cardId, known.cardId]));
  expect(workflowBoundCards(f.store.db, randomUUID(), visible)).toEqual(new Set());
  expect(workflowBoundCards(f.store.db, projectId, [])).toEqual(new Set());
  for (const card of [local, known]) {
    expect(() => f.run({ ...operation, ...mutation(), bindings: [null, card, null, null] })).toThrow(TEAM_ORDER_LOCKED);
  }
  expect(f.store.snapshot(projectId).cards).toHaveLength(6);
  f.run({ action: 'archive', ...mutation(), source: active });
  expect(bound()).toEqual(new Set([local.cardId]));
  f.store.deleteDraftWorkflow(draft.id);
  expect(bound()).toEqual(new Set());
  expect(f.run({ ...operation, ...mutation(), bindings: [local, null, null, null] }).selected?.active).toBe(true);
});

it('keeps older board replies usable without trusting malformed occupancy data', () => {
  const columnId = randomUUID();
  const card = { id: randomUUID(), columnId, title: 'Review', priority: 'high', runningSince: null,
    revision: 1, assigneeMemberId: null };
  const board = { projectName: 'Synthetic', observedAt: new Date().toISOString(), queueState: 'off', projectPauseState: 'active',
    truncated: false, recentMemberRuns: [], columns: [{ id: columnId, name: 'To Do' }], cards: [card] };
  expect(checkedBoard(board).cards[0]).not.toHaveProperty('workflowBound');
  const read = (workflowBound: unknown) => checkedBoard({ ...board, cards: [{ ...card, workflowBound }] }).cards[0]!;
  expect(read(false).workflowBound).toBe(false);
  expect(read(true).workflowBound).toBe(true);
  for (const bad of [null, 1, 'false', {}]) expect(() => read(bad)).toThrow('invalid team board');
});

it('rolls back all new cards and edges on a stale binding or an existing reverse edge', () => {
  const f = fixture();
  const before = f.create('Before'), after = f.create('After');
  const op = f.apply();
  expect(() => f.run({ ...op, bindings: [null, null, null, { ...before, revision: 99 }] })).toThrow(TEAM_ORDER_CHANGED);
  expect(f.store.snapshot(f.scope.projectId).cards).toHaveLength(2);
  f.store.db.prepare('INSERT INTO card_run_dependencies VALUES (?, ?, ?)').run(after.cardId, before.cardId, new Date().toISOString());
  expect(() => f.run({ ...op, bindings: [after, null, null, before] })).toThrow(TEAM_ORDER_CYCLE);
  expect(f.store.snapshot(f.scope.projectId).cards).toHaveLength(2);
  expect(f.store.db.prepare('SELECT * FROM card_run_dependencies').all()).toHaveLength(1);
  expect(f.bind(before.cardId)).toEqual(before);
  expect(f.run({ ...op, bindings: [before, null, null, after] }).selected?.active).toBe(true);
});

it('retains the applied snapshot on template update and restart and preserves the gates on archive', () => {
  const f = fixture();
  const op = f.apply();
  const result = f.run(op);
  const instance = result.selected!;
  const update = { ...f.save, ...mutation(), previous: op.source, plan: { ...f.save.plan, name: 'New plan' } };
  expect(f.run(update).selected?.revision).toBe(2);
  f.restart();
  expect(f.run(op).selected).toEqual(instance);
  expect(() => f.run({ ...op, ...mutation() })).toThrow(TEAM_ORDER_CHANGED);
  expect(() => f.run({ ...op, bindings: [null, null] })).toThrow(TEAM_ORDER_CHANGED);
  expect(() => f.run({ ...update, ...mutation() })).toThrow(TEAM_ORDER_CHANGED);
  expect(() => f.run({ ...mutation(), action: 'remove', source: instance })).toThrow(TEAM_ORDER_CHANGED);
  expect(f.run({ ...mutation(), action: 'archive', source: instance }).entries).toHaveLength(1);
  expect(f.run(op).receipt?.repeated).toBe(true);
  expect(f.run(op).selected).toBeNull();
  expect(f.store.snapshot(f.scope.projectId).cards).toHaveLength(4);
  expect(teamRunGate(f.store, f.scope.projectId, instance.cards[1]!.cardId, true).canStart).toBe(false);
});

it('rechecks authorization before receipts and refuses active columns or paused projects', () => {
  const f = fixture();
  const admin = f.invite('admin');
  const input = { ...f.scope, operation: { ...f.save, ...mutation() }, expectedMemberId: admin.id };
  expect(teamWorkflowPlans(f.store, admin.token, input).receipt?.repeated).toBe(false);
  setTeamProjectAccess(f.store.db, f.credential, f.scope.projectId, admin.id, 'read');
  expect(() => teamWorkflowPlans(f.store, admin.token, input)).toThrow(TEAM_ORDER_DENIED);
  const op = f.apply();
  setProjectRunPause(f.store, { projectId: f.scope.projectId, paused: true });
  expect(() => f.run(op)).toThrow(TEAM_ORDER_LOCKED);
  setProjectRunPause(f.store, { projectId: f.scope.projectId, paused: false });
  f.store.db.prepare('UPDATE columns SET auto_start = 1 WHERE id = ?').run(f.columnId);
  expect(() => f.run(op)).toThrow(TEAM_ORDER_CHANGED);
});

it('rejects malformed or unconfirmed data, duplicate bindings and mismatched server replies', () => {
  const f = fixture();
  const save = { ...f.scope, operation: f.save };
  const op = f.apply(), card = f.create('Only one');
  const unsafe = { ...f.save.plan, tasks: [{ ...f.save.plan.tasks[0]!, steps: [{
    ...f.save.plan.tasks[0]!.steps[0]!, agentId: randomUUID(),
  }] }] };
  for (const operation of [{ ...f.save, confirmed: false }, { ...f.save, plan: unsafe },
    { ...op, bindings: [card, card] }, { ...op, mutationId: '../test' }]) {
    expect(() => checkedPlanRequest({ ...save, operation })).toThrow(TEAM_ORDER_INVALID);
  }
  const result = f.run(f.save);
  expect(() => checkedPlanLibrary({ ...result, memberId: randomUUID() }, save)).toThrow(TEAM_ORDER_INVALID);
  expect(() => checkedPlanLibrary({ ...result, entries: [] }, save)).toThrow(TEAM_ORDER_INVALID);
  expect(() => checkedPlanLibrary({ ...result, receipt: null }, save)).toThrow(TEAM_ORDER_INVALID);
});

it('holds team cards out of local draft edits and old conflicting routes until the team workflow is removed', () => {
  const f = fixture();
  const projectId = f.scope.projectId;
  const free = f.create('Another card').cardId;
  const draft = f.store.createWorkflow({ projectId, name: 'Local route', cardIds: [free],
    steps: [{ id: randomUUID(), columnId: f.target, agentId: null, requireApproval: false }] });
  const active = f.run(f.apply()).selected!;
  const bound = active.cards[0]!.cardId;
  const edit = { id: draft.id, name: 'New route', steps: draft.steps, cardIds: [bound] };
  expect(() => f.store.updateDraftWorkflow(edit)).toThrow('gemeinsamen Ablauf');
  expect(f.store.workflow(draft.id)).toEqual(draft);
  // A pre-upgrade client could save this conflict. Reopening must not let it move the shared card.
  f.store.db.prepare('UPDATE workflows SET card_ids_json=? WHERE id=?').run(JSON.stringify([bound]), draft.id);
  f.restart();
  const engine = new WorkflowEngine(f.store, {} as SessionRunner);
  const start = () => engine.setState({ id: draft.id, state: 'running' });
  expect(start).toThrow('gemeinsamen Ablauf');
  expect(f.store.workflow(draft.id).state).toBe('draft');
  expect(f.store.card(bound).columnId).toBe(f.columnId);
  f.run({ action: 'archive', ...mutation(), source: active });
  expect(f.store.updateDraftWorkflow(edit).cardIds).toEqual([bound]);
  expect(start().pauseReason).toBe('manual');
  expect(f.store.card(bound).columnId).toBe(f.target);
});

it('protects links and excludes active team tasks from local queue claiming until explicitly released', () => {
  const f = fixture();
  const active = f.run(f.apply()).selected!;
  const parent = active.cards[0]!.cardId, child = active.cards[1]!.cardId;
  const remove = () => changeTeamRunOrder(f.store, f.credential, { ...f.scope, ...mutation(),
    childCardId: child, prerequisiteCardId: parent, expectedChildRevision: f.bind(child).revision,
    expectedPrerequisiteRevision: f.bind(parent).revision, action: 'remove' });
  expect(f.store.queueCandidates(f.scope.projectId)).toHaveLength(0);
  expect(teamRunGate(f.store, f.scope.projectId, child, true)).toMatchObject({
    canStart: false, dependencies: [{ source: 'plan', status: 'blocked' }] });
  expect(remove).toThrow(TEAM_ORDER_CHANGED);
  expect(() => setCardRunDependencies(f.store, { cardId: child, prerequisiteCardIds: [] })).toThrow('Workflow-Vorlage');
  expect(() => f.store.createWorkflow({ projectId: f.scope.projectId, name: 'Another route', cardIds: [child],
    steps: [{ id: randomUUID(), columnId: f.columnId, agentId: null, requireApproval: false }] })).toThrow('gemeinsamen Ablauf');
  f.run({ action: 'archive', ...mutation(), source: active });
  expect(f.store.queueCandidates(f.scope.projectId)).toHaveLength(4);
  expect(teamRunGate(f.store, f.scope.projectId, child, true)).toMatchObject({
    canStart: false, dependencies: [{ source: 'manual', status: 'blocked' }] });
  expect(remove().repeated).toBe(false);
});

function route(f: ReturnType<typeof fixture>, roles: Array<'design' | 'coding' | 'review' | null>, reuse = false,
  stages: string[] = [], instruction = 'Review') {
  const [first, next] = f.save.plan.tasks;
  const steps = roles.map((role, i) => ({ columnId: stages[i] ?? f.columnId, role, requireApproval: !!role, instruction }));
  const plan = { name: 'Two cards', tasks: [{ ...first!, steps }, { ...next!, steps: [steps[0]!] }] };
  const draft = f.run({ ...f.save, ...mutation(), plan }).selected!;
  const parent = f.create('Parent'), child = f.create('Child');
  if (reuse) setCardRunDependencies(f.store, { cardId: child.cardId, prerequisiteCardIds: [parent.cardId] });
  const apply = () => f.run({ action: 'apply', ...mutation(), source: draft, columnId: f.columnId,
    bindings: [f.bind(parent.cardId), f.bind(child.cardId)] }).selected!;
  const gate = () => teamRunGate(f.store, f.scope.projectId, child.cardId, true);
  const command = (source: ReturnType<typeof apply>, action: 'advance' | 'confirm' | 'restart', index = 0) => {
    const item = source.cards[index]!;
    return { ...mutation(), action, source: { id: source.id, revision: source.revision },
      step: item.step, stepRevision: item.progress!.revision, card: f.bind(item.cardId) };
  };
  return { apply, command, gate, parent: parent.cardId, child: child.cardId };
}

function memberRun(f: ReturnType<typeof fixture>, cardId: string, changedPaths = ['result.txt']) {
  const { projectId } = f.scope;
  const deviceId = randomUUID();
  const step = selectedWorkerStep(f.store.db, f.scope.workspaceId, projectId, f.scope.expectedMemberId, cardId, f.bind(cardId).revision);
  const { run } = reserveTeamMemberRun(f.store, { credential: f.credential, projectId, cardId, deviceId,
    stepDigest: step && workflowStepDigest(step),
    mutationId: randomUUID(), expectedRevision: f.bind(cardId).revision, coordinationVersion: 1 }, new Date(), true);
  const input = { credential: f.credential, projectId, deviceId, runId: run.id };
  expect(claimTeamMemberRun(f.store, input, true).claimed).toBe(true);
  reportTeamMemberRun(f.store, { ...input, state: 'running' });
  reportTeamMemberRun(f.store, { ...input, state: 'succeeded', exitCode: 0, changedPaths });
  return run.id;
}

it('requires a new agent result after manual selection, cancellation and reopening', () => {
  const f = fixture(), { workspaceId, projectId, expectedMemberId } = f.scope;
  changeTeamAgentBase(f.store, f.credential, projectId, true, { kind: 'commit', expectedRevision: 0, commit: 'a'.repeat(40) });
  const r = route(f, [null, 'coding']);
  const id = r.apply().id;
  const read = () => f.run({ action: 'read', select: id }).selected!;
  const selectCoding = () => {
    for (const action of ['advance', 'confirm', 'advance'] as const) f.run(r.command(read(), action));
    expect(read().cards[0]!.progress?.needsRun).toBe(true);
    expect(r.gate().canStart).toBe(false);
  };
  selectCoding();
  const expectedRevision = f.bind(r.parent).revision;
  const step = selectedWorkerStep(f.store.db, workspaceId, projectId, expectedMemberId, r.parent, expectedRevision)!;
  const actor = { credential: f.credential, projectId, deviceId: randomUUID() };
  const { run } = reserveTeamMemberRun(f.store, { ...actor, mutationId: randomUUID(), cardId: r.parent,
    expectedRevision, stepDigest: workflowStepDigest(step) }, new Date(), true);
  expect(cancelTeamMemberRun(f.store, { ...actor, runId: run.id }).state).toBe('cancelled');
  expect(() => f.run(r.command(read(), 'confirm'))).toThrow(TEAM_ORDER_LOCKED);
  const old = r.command(read(), 'confirm');
  f.store.setCardCompleted({ id: r.parent, completed: true });
  expect(() => f.run(old)).toThrow(TEAM_ORDER_CHANGED);
  f.store.setCardCompleted({ id: r.parent, completed: false });
  f.restart();
  expect(f.bind(r.parent).revision).toBe(expectedRevision);
  expect(read().cards[0]!.progress?.state).toBe('stale');
  expect(() => f.run(old)).toThrow(TEAM_ORDER_CHANGED);
  expect(r.gate().canStart).toBe(false);
  f.run(r.command(read(), 'restart'));
  selectCoding();
  const fresh = memberRun(f, r.parent);
  f.run(r.command(read(), 'confirm'));
  expect(r.gate()).toMatchObject({ canStart: true, dependencies: [{ status: 'member', runId: fresh }] });
});

it('requires a current result for each selected role and holds a child even after an earlier successful run', () => {
  const f = fixture();
  changeTeamAgentBase(f.store, f.credential, f.scope.projectId, true, { kind: 'commit', expectedRevision: 0, commit: 'a'.repeat(40) });
  const r = route(f, ['design', 'design']);
  memberRun(f, r.parent);
  let plan = r.apply();
  expect(r.gate().canStart).toBe(false);
  expect(() => memberRun(f, r.child)).toThrow();
  for (let i = 0; i < 2; i++) {
    plan = f.run(r.command(plan, 'advance')).selected!;
    expect(plan.cards[0]?.progress?.needsRun).toBe(true);
    const stale = r.command(plan, 'confirm');
    expect(() => f.run(stale)).toThrow(TEAM_ORDER_LOCKED);
    memberRun(f, r.parent);
    expect(() => f.run(stale)).toThrow(TEAM_ORDER_CHANGED);
    expect(r.gate().canStart).toBe(false);
    plan = f.run({ action: 'read', select: plan.id }).selected!;
    expect(plan.cards[0]?.progress?.needsRun).toBe(false);
    plan = f.run(r.command(plan, 'confirm')).selected!;
    expect(r.gate().canStart).toBe(i === 1);
  }
  expect(r.gate().dependencies[0]).toMatchObject({ status: 'member', source: 'plan' });
  // A plan confirmation is not permission to run the next task on the unchanged base.
  expect(() => memberRun(f, r.child)).toThrow(TEAM_RUN_BLOCKED);
  changeTeamAgentBase(f.store, f.credential, f.scope.projectId, true, { kind: 'commit', expectedRevision: 1, commit: 'b'.repeat(40) });
  expect(r.gate().canStart).toBe(false);
});

it.each(['receipt', 'handoff', 'access', 'edit', 'base'])('proves each manual move after a member result only for the selected route, then rejects changed %s', invalid => {
  const f = fixture();
  const { projectId } = f.scope;
  const admin = f.invite('admin');
  changeTeamAgentBase(f.store, f.credential, projectId, true, { kind: 'commit', expectedRevision: 0, commit: 'a'.repeat(40) });
  const r = route(f, ['design', null, null, null], false, [f.columnId, f.target, f.target, f.columnId]);
  let plan = f.run(r.command(r.apply(), 'advance')).selected!;
  const source = memberRun(f, r.parent, []);
  plan = f.run({ action: 'read', select: plan.id }).selected!;
  plan = teamWorkflowPlans(f.store, admin.token, { ...f.scope, expectedMemberId: admin.id,
    operation: r.command(plan, 'confirm') }, true).selected!;
  const initialMove = r.command(plan, 'advance');
  for (let i = 0; i < 3; i++) {
    plan = f.run(i ? r.command(plan, 'advance') : initialMove).selected!;
    expect(r.gate().canStart).toBe(false);
    plan = f.run(r.command(plan, 'confirm')).selected!;
    expect(r.gate().canStart).toBe(i === 2);
  }
  const other = f.create('Independent dependency');
  setCardRunDependencies(f.store, { cardId: other.cardId, prerequisiteCardIds: [r.parent] });
  f.restart();
  for (const order of [[r.child, other.cardId], [other.cardId, r.child]]) {
    const gates = teamRunGates(f.store, projectId, order, true);
    expect(gates.get(r.child)).toMatchObject({ canStart: true, dependencies: [{ source: 'plan', runId: source }] });
    expect(gates.get(other.cardId)?.canStart).toBe(false);
  }
  plan = f.run(r.command(plan, 'advance', 1)).selected!;
  const consumer = memberRun(f, r.child);
  expect(hasSupersededInput(f.store.db, consumer)).toBe(false);
  if (invalid === 'handoff') {
    f.store.db.prepare('DELETE FROM team_workflow_handoffs WHERE run_id=?').run(consumer);
    expect(hasSupersededInput(f.store.db, consumer)).toBe(true);
    // Losing an old claim's handoff does not invalidate the actual board steps for a new claim.
    expect(r.gate().canStart).toBe(true);
    expect(hasSupersededInput(f.store.db, memberRun(f, r.child))).toBe(false);
    return;
  }
  if (invalid === 'receipt') f.store.db.prepare('DELETE FROM team_card_commands WHERE mutation_id=?').run(initialMove.mutationId);
  else if (invalid === 'access') setTeamProjectAccess(f.store.db, f.credential, projectId, admin.id, 'read');
  else if (invalid === 'base')
    changeTeamAgentBase(f.store, f.credential, projectId, true, { kind: 'commit', expectedRevision: 1, commit: 'b'.repeat(40) });
  else {
    f.store.updateCard({ id: r.parent, title: 'Edited' });
    f.store.updateCard({ id: r.parent, title: 'Parent' });
  }
  expect(r.gate().canStart).toBe(false);
  if (invalid !== 'base') expect(hasSupersededInput(f.store.db, consumer)).toBe(true);
});

it('uses only the run bound to a reopened agent step before a manual move', () => {
  const f = fixture();
  const { projectId } = f.scope;
  changeTeamAgentBase(f.store, f.credential, projectId, true, { kind: 'commit', expectedRevision: 0, commit: 'a'.repeat(40) });
  const r = route(f, ['design', null], false, [f.columnId, f.target]);
  let plan = f.run(r.command(r.apply(), 'advance')).selected!;
  const complete = () => {
    const runId = memberRun(f, r.parent);
    plan = f.run({ action: 'read', select: plan.id }).selected!;
    expect(r.gate().canStart).toBe(false);
    plan = f.run(r.command(plan, 'confirm')).selected!;
    return runId;
  };
  const first = complete();
  const latest = complete();
  expect(latest).not.toBe(first);
  plan = f.run(r.command(plan, 'advance')).selected!;
  f.run(r.command(plan, 'confirm'));
  expect(r.gate()).toMatchObject({ canStart: true, dependencies: [{ source: 'plan', runId: latest }] });
  f.store.db.prepare('DELETE FROM team_workflow_worker_steps WHERE run_id=?').run(latest);
  expect(r.gate().canStart).toBe(false);
});

it('leaves a selected team step in its column even when the owner enabled ordinary automatic review', () => {
  const f = fixture();
  const { projectId, workspaceId, expectedMemberId: memberId } = f.scope;
  changeTeamAgentBase(f.store, f.credential, projectId, true, { kind: 'commit', expectedRevision: 0, commit: 'a'.repeat(40) });
  const columns = readTeamMemberReviewRoute(f.store, f.credential, projectId).columns!;
  saveTeamMemberReviewRoute(f.store, f.credential, projectId, { workspaceId, memberId, expectedRevision: 0, enabled: true, columns });
  const r = route(f, ['design', null], false, [columns.sourceColumnId, columns.targetColumnId]);
  let plan = f.run(r.command(r.apply(), 'advance')).selected!;
  memberRun(f, r.parent);
  expect(f.store.card(r.parent).columnId).toBe(columns.sourceColumnId);
  plan = f.run({ action: 'read', select: plan.id }).selected!;
  expect(plan.cards[0]?.progress).toMatchObject({ state: 'selected', needsRun: false });
  plan = f.run(r.command(plan, 'confirm')).selected!;
  expect(r.gate().canStart).toBe(false);
  plan = f.run(r.command(plan, 'advance')).selected!;
  expect(f.store.card(r.parent).columnId).toBe(columns.targetColumnId);
  f.run(r.command(plan, 'confirm'));
  expect(r.gate().canStart).toBe(true);
  const unrelated = f.store.createCard({ projectId, title: 'Ordinary task', columnId: columns.sourceColumnId });
  memberRun(f, unrelated.id);
  expect(f.store.card(unrelated.id).columnId).toBe(columns.targetColumnId);
});

it('confirms an entirely manual route over the public gateway, rejects skips and binds the later handoff to that confirmation', async () => {
  const f = fixture();
  const { workspaceId, projectId, expectedMemberId: memberId } = f.scope;
  changeTeamAgentBase(f.store, f.credential, projectId, true, { kind: 'commit', expectedRevision: 0, commit: 'a'.repeat(40) });
  const r = route(f, [null, null]);
  const server = new TeamCoordinatorHttp(f.store, undefined, Date.now, undefined, null, true);
  try {
    const coordinatorUrl = await server.start();
    const client = new TeamRemoteClient({
      get: async () => ({ workspaceId, projectId, memberId, credential: f.credential, coordinatorUrl }),
    } as unknown as TeamConnectionStore, {} as TeamJoinAttemptStore);
    const send = async (operation: TeamPlanOperation) => (await client.teamWorkflowPlans({ ...f.scope, operation })).selected!;
    let plan = r.apply();
    const outside = f.create('Earlier prerequisite').cardId;
    setCardRunDependencies(f.store, { cardId: outside, prerequisiteCardIds: [r.parent] });
    const modern = await client.board({ projectId, workspaceId });
    expect(modern.supportsExternalWorkflowGates).toBe(true);
    expect(modern.cards.find(card => card.id === outside)?.runGate)
      .toMatchObject({ canStart: false, dependencies: [{ source: 'manual', status: 'blocked' }] });
    const legacy = checkedBoard(await (await fetch(coordinatorUrl + '/v1/projects/' + projectId + '/board',
      { headers: { Authorization: 'Bearer ' + f.credential } })).json());
    expect(legacy.supportsExternalWorkflowGates).toBeUndefined();
    expect(legacy.cards.find(card => card.id === outside)?.runGate)
      .toMatchObject({ canStart: false, dependencies: [{ source: 'plan', status: 'blocked' }] });
    expect(cardRunGate(f.store, r.child).canStart).toBe(false);
    for (let i = 0; i < 2; i++) {
      plan = await send(r.command(plan, 'advance'));
      expect(r.gate().canStart).toBe(false);
      await expect(send(r.command(plan, 'advance'))).rejects.toThrow(TEAM_ORDER_CHANGED);
      const confirmation = r.command(plan, 'confirm');
      const developer = f.invite('developer');
      expect(() => teamWorkflowPlans(f.store, developer.token, { ...f.scope,
        expectedMemberId: developer.id, operation: confirmation }, true)).toThrow(TEAM_ORDER_DENIED);
      plan = await send(confirmation);
      expect(await send(confirmation)).toEqual(plan);
      expect(r.gate().canStart).toBe(i === 1);
    }
    expect(teamRunGate(f.store, projectId, outside, true).canStart).toBe(false);
    expect(f.store.runningSessionsForProject(projectId)).toHaveLength(0);
    expect((await client.board({ projectId, workspaceId })).cards.find(c => c.id === r.child)?.runGate?.canStart).toBe(true);
    expect(cardRunGate(f.store, r.child).canStart).toBe(true);
    const consumer = memberRun(f, r.child);
    expect(hasSupersededInput(f.store.db, consumer)).toBe(false);
    const current = await send({ action: 'read', select: plan.id });
    const restarted = await send(r.command(current, 'restart'));
    expect(restarted.cards[0]?.step).toBe(0);
    expect(r.gate().canStart).toBe(false);
    expect(hasSupersededInput(f.store.db, consumer)).toBe(true);
  } finally { await server.close(); }
});

it('never upgrades a retained dependency into a manual release', () => {
  const f = fixture(), r = route(f, [null], true);
  const chosen = f.run(r.command(r.apply(), 'advance')).selected!;
  f.run(r.command(chosen, 'confirm'));
  expect(r.gate().canStart).toBe(false);
  expect(cardRunGate(f.store, r.child).canStart).toBe(false);
});

it('invalidates column ABA, requires a deliberate reset and never trusts a pre-upgrade cursor', () => {
  const f = fixture(), r = route(f, [null, null, null]);
  let plan = r.apply();
  for (const action of ['advance', 'confirm', 'advance'] as const) plan = f.run(r.command(plan, action)).selected!;
  const stale = r.command(plan, 'confirm');
  const move = f.store.db.prepare('UPDATE cards SET column_id=? WHERE id=?');
  move.run(f.target, r.parent);
  const read = () => f.run({ action: 'read', select: plan.id }).selected!;
  expect(read().cards[0]?.progress?.state).toBe('stale');
  expect(() => f.run(r.command(read(), 'advance'))).toThrow(TEAM_ORDER_CHANGED);
  move.run(f.columnId, r.parent);
  expect(() => f.run(stale)).toThrow(TEAM_ORDER_CHANGED);
  expect(() => f.run({ ...stale, stepRevision: undefined } as unknown as TeamPlanOperation)).toThrow(TEAM_ORDER_INVALID);
  f.store.db.prepare('DELETE FROM team_workflow_progress WHERE card_id=?').run(r.parent);
  f.restart();
  expect(read().cards[0]).toMatchObject({ step: 2, progress: { state: 'stale' } });
  expect(r.gate().canStart).toBe(false);
  const reset = f.run(r.command(read(), 'restart')).selected!;
  expect(reset.cards[0]).toMatchObject({ step: 0, progress: { state: 'waiting' } });
  expect(f.store.card(r.parent).columnId).toBe(f.columnId);
});

it('withdraws a manual plan receipt from both launch paths and the handoff when the confirmer loses access', () => {
  const f = fixture(), admin = f.invite('admin');
  const r = route(f, [null]);
  changeTeamAgentBase(f.store, f.credential, f.scope.projectId, true, { kind: 'commit', expectedRevision: 0, commit: 'a'.repeat(40) });
  const selected = f.run(r.command(r.apply(), 'advance')).selected!;
  const request = { ...f.scope, expectedMemberId: admin.id, operation: r.command(selected, 'confirm') };
  const signed = teamWorkflowPlans(f.store, admin.token, request, true).selected!;
  expect(r.gate().canStart).toBe(true);
  const run = memberRun(f, r.child);
  expect(hasSupersededInput(f.store.db, run)).toBe(false);
  setTeamProjectAccess(f.store.db, f.credential, f.scope.projectId, admin.id, 'read');
  expect(() => teamWorkflowPlans(f.store, admin.token, request, true)).toThrow(TEAM_ORDER_DENIED);
  expect(r.gate().canStart).toBe(false);
  expect(cardRunGate(f.store, r.child).canStart).toBe(false);
  expect(hasSupersededInput(f.store.db, run)).toBe(true);
  expect(f.run({ action: 'read', select: signed.id }).selected?.cards[0]?.progress?.state).toBe('stale');
});

it('withdraws downstream confirmations after changes to an earlier manual step, including a fork and join', () => {
  const f = fixture();
  const tasks = f.save.plan.tasks.map(task => ({ ...task, steps: [
    { columnId: f.columnId, role: null, requireApproval: false, instruction: 'Check' },
  ] }));
  const saved = f.run({ ...f.save, plan: { ...f.save.plan, tasks } }).selected!;
  let selected = f.run({ action: 'apply', ...mutation(), source: saved, columnId: f.columnId,
    bindings: tasks.map(() => null) }).selected!;
  for (let i = 0; i < tasks.length; i++) {
    for (const action of ['advance', 'confirm'] as const) {
      const current = selected.cards[i]!;
      selected = f.run({ action, ...mutation(), card: f.bind(current.cardId), source: selected, step: current.step,
        stepRevision: current.progress!.revision }).selected!;
    }
  }
  const last = selected.cards[3]!.cardId;
  expect(teamRunGate(f.store, f.scope.projectId, last, true).canStart).toBe(true);
  f.store.db.prepare('UPDATE cards SET planned_due_date=? WHERE id=?').run('2030-01-01', selected.cards[0]!.cardId);
  f.restart();
  expect(teamRunGate(f.store, f.scope.projectId, last, true).canStart).toBe(false);
  const current = f.run({ action: 'read', select: selected.id }).selected!;
  expect(current.cards.map(card => card.progress?.state)).toEqual(['stale', 'stale', 'stale', 'stale']);
});

it('sends only the approved step to a real local worker and binds its result through the coordinator', async () => {
  const f = fixture();
  const { workspaceId, projectId, expectedMemberId: memberId } = f.scope;
  const root = mkdtempSync(join(tmpdir(), 'branchloom-step-'));
  onTestFinished(() => rmSync(root, { recursive: true, force: true, maxRetries: 5 }));
  const checkoutPath = await prepareEmptyTeamCheckout(root, workspaceId, projectId, memberId);
  const target = { workspaceId, projectId };
  changeTeamAgentBase(f.store, f.credential, projectId, true,
    { kind: 'commit', expectedRevision: 0, commit: emptyTeamCommit(projectId) });
  const first = f.save.plan.tasks[0]!;
  first.steps.push({ ...first.steps[0]!, instruction: 'Future stage is private to the next dispatch' });
  const active = f.run(f.apply()).selected!;
  const cardId = active.cards[0]!.cardId;
  const progress = f.run({ ...mutation(), action: 'advance', source: active, step: 0, card: f.bind(cardId) }).selected!;
  const revision = f.bind(cardId).revision;
  const server = new TeamCoordinatorHttp(f.store, undefined, Date.now, undefined, null, true);
  try {
    const coordinatorUrl = await server.start();
    const remote = new TeamRemoteClient({ get: async () => ({ ...target, coordinatorUrl,
      memberId, credential: f.credential }) } as unknown as TeamConnectionStore, {} as TeamJoinAttemptStore);
    const card = (await remote.board(f.scope)).cards.find(item => item.id === cardId)!;
    expect(card.workflowStep).toMatchObject({ planId: active.id, step: 1 });
    expect(JSON.stringify(card)).not.toContain('Check the layout');
    const details = await remote.teamWorkflowPlans({ ...f.scope, operation: { action: 'read', select: active.id } });
    const workflowStep = workerStepForCard(details.selected, card.workflowStep!, cardId, revision);
    expect(workflowStep).toMatchObject({ role: 'design', instruction: 'Check the layout' });
    const input = { ...target, mutationId: randomUUID(), deviceId: randomUUID(), cardId, expectedRevision: revision };
    await expect(remote.reserveMemberRun(input)).rejects.toThrow(STEP_CHANGED);
    await expect(remote.reserveMemberRun({ ...input, stepDigest: workflowStepDigest({ ...workflowStep, instruction: 'Other' }) }))
      .rejects.toThrow(STEP_CHANGED);
    expect(f.store.db.prepare('SELECT COUNT(*) AS n FROM team_member_runs').get()).toEqual({ n: 0 });
    const script = join(root, 'test.cjs');
    writeFileSync(script, "require('node:fs').writeFileSync('prompt.txt', process.argv[2])");
    const result = await runTeamMemberWorker({ ...input, checkoutPath, worktreeBase: join(root, 'tasks'), remote, workflowStep,
      agent: { id: randomUUID(), name: 'Test', kind: 'custom', enabled: true, model: null, role: 'design',
        command: process.execPath, args: [script, '{prompt}'] } });
    expect(result, result.startError).toMatchObject({ state: 'succeeded', exitCode: 0, reportConfirmed: true });
    expect(await remote.memberRunForCard({ ...target, cardId })).toMatchObject({
      id: result.runId, actorId: memberId, deviceId: input.deviceId, mutationId: input.mutationId,
      cardId, cardRevision: revision, state: 'succeeded', exitCode: 0, stopRequestedAt: null, changedPaths: ['prompt.txt'],
    });
    const prompt = readFileSync(join(result.worktreePath, 'prompt.txt'), 'utf8');
    expect(prompt).toContain('Shared brief');
    expect(prompt.match(/Check the layout/g)).toHaveLength(1);
    expect(prompt).not.toContain('Future stage');
    const current = f.run({ action: 'read', select: active.id }).selected!;
    expect(current.cards[0]!.progress!.revision).toBe(progress.cards[0]!.progress!.revision + 1);
    const confirmed = f.run({ ...mutation(), action: 'confirm', source: current, card: f.bind(cardId), step: 1,
      stepRevision: current.cards[0]!.progress!.revision }).selected!;
    expect(confirmed.cards[0]!.progress?.state).toBe('confirmed');
    const reopened = (await remote.board(f.scope)).cards.find(item => item.id === cardId)!;
    expect(reopened.workflowStep?.reopen).toBe(true);
    await expect(remote.reserveMemberRun({ ...input, mutationId: randomUUID(), stepDigest: workflowStepDigest(workflowStep) }))
      .rejects.toThrow(STEP_CHANGED);
    const newStep = workerStepForCard(confirmed, reopened.workflowStep!, cardId, revision);
    const repeat = { ...input, mutationId: randomUUID(), stepDigest: workflowStepDigest(newStep) };
    const again = await remote.reserveMemberRun(repeat);
    expect((await remote.reserveMemberRun(repeat)).repeated).toBe(true);
    await expect(remote.reserveMemberRun({ ...repeat, stepDigest: undefined })).rejects.toThrow(STEP_CHANGED);
    expect(again.stepDigest).toBe(repeat.stepDigest);
    f.store.db.prepare('UPDATE team_workflow_plans SET revision=revision+1 WHERE id=?').run(active.id);
    await expect(remote.claimMemberRun({ ...target, runId: again.run.id, deviceId: input.deviceId })).rejects.toThrow(STEP_CHANGED);
    expect((await remote.memberRunForCard({ ...target, cardId }))?.state).toBe('reserved');
  } finally { await server.close(); }
}, 40_000);

it.each(['coding', 'review'] as const)('handles a verified %s turn without file changes on its own terms', role => {
  const f = fixture();
  changeTeamAgentBase(f.store, f.credential, f.scope.projectId, true,
    { kind: 'commit', expectedRevision: 0, commit: 'a'.repeat(40) });
  const r = route(f, [role]);
  const active = f.run(r.command(r.apply(), 'advance')).selected!;
  memberRun(f, r.parent, []);
  f.restart();
  const read = { ...f.scope, operation: { action: 'read' as const, select: active.id } };
  const current = checkedPlanLibrary(f.run(read.operation), read).selected!;
  expect(current.cards[0]!.progress?.unchanged).toBe(role === 'coding' ? true : undefined);
  const confirm = r.command(current, 'confirm');
  const accept = { ...confirm, acceptedUnchanged: true as const };
  expect(() => f.run(role === 'coding' ? confirm : accept)).toThrow(TEAM_ORDER_LOCKED);
  expect(r.gate().canStart).toBe(false);
  f.run(role === 'coding' ? accept : confirm);
  expect(r.gate().canStart).toBe(true);
});

it.each(['ordinary', 'manual move', 'archive', 'revoked', 'invalid receipt', 'reopened', 'damaged binding', 'removed edge'])(
  'keeps a no-change sign-off on its exact coding plan edge (%s)', mode => {
    const f = fixture();
    const { projectId } = f.scope;
    changeTeamAgentBase(f.store, f.credential, projectId, true,
      { kind: 'commit', expectedRevision: 0, commit: 'a'.repeat(40) });
    const admin = f.invite('admin');
    const r = mode === 'manual move' ? route(f, ['coding', null], false, [f.columnId, f.target]) : route(f, ['coding']);
    const extra = f.create('Separate use');
    setCardRunDependencies(f.store, { cardId: extra.cardId, prerequisiteCardIds: [r.parent] });
    let plan = f.run(r.command(r.apply(), 'advance')).selected!;
    const runId = memberRun(f, r.parent, []);
    const check = (eligible: boolean) => {
      for (const order of [[r.child, extra.cardId], [extra.cardId, r.child]]) {
        const gates = teamRunGates(f.store, projectId, order, true);
        expect(gates.get(r.child)?.canStart).toBe(eligible);
        expect(gates.get(extra.cardId)).toMatchObject({ canStart: false, dependencies: [{ source: 'manual', status: 'blocked' }] });
      }
      expect(() => memberRun(f, extra.cardId)).toThrow();
    };
    check(false);
    plan = f.run({ action: 'read', select: plan.id }).selected!;
    const accepted = { ...r.command(plan, 'confirm'), acceptedUnchanged: true as const };
    plan = teamWorkflowPlans(f.store, admin.token, { ...f.scope, expectedMemberId: admin.id, operation: accepted }, true).selected!;
    if (mode === 'manual move') {
      check(false);
      plan = f.run(r.command(plan, 'advance')).selected!;
      plan = f.run(r.command(plan, 'confirm')).selected!;
    }
    f.restart();
    check(true);
    if (mode === 'archive') {
      f.run({ ...mutation(), action: 'archive', source: plan });
      check(false);
      return;
    }
    if (mode === 'reopened') {
      memberRun(f, r.parent, []);
      check(false);
      return;
    }
    plan = f.run(r.command(plan, 'advance', 1)).selected!;
    const consumer = memberRun(f, r.child);
    expect(hasSupersededInput(f.store.db, consumer)).toBe(false);
    if (mode === 'ordinary' || mode === 'manual move') return;
    if (mode === 'revoked') setTeamProjectAccess(f.store.db, f.credential, projectId, admin.id, 'read');
    if (mode === 'invalid receipt')
      f.store.db.prepare("UPDATE team_workflow_commands SET digest='other' WHERE mutation_id=?").run(accepted.mutationId);
    if (mode === 'damaged binding') f.store.db.prepare('DELETE FROM team_workflow_worker_steps WHERE run_id=?').run(runId);
    if (mode === 'removed edge') f.store.db.prepare("UPDATE team_workflow_bindings SET after_json='[]' WHERE card_id=?").run(r.child);
    check(false);
    expect(hasSupersededInput(f.store.db, consumer)).toBe(true);
  });

it.each(['coding', 'review'] as const)('checks a separate workflow edge after the final %s decision', role => {
  const f = fixture();
  const { projectId } = f.scope;
  const admin = f.invite('admin');
  changeTeamAgentBase(f.store, f.credential, projectId, true, { kind: 'commit', expectedRevision: 0, commit: 'a'.repeat(40) });
  const r = route(f, [role, null]);
  const next = route(f, ['review']);
  const outside = next.parent;
  setCardRunDependencies(f.store, { cardId: outside, prerequisiteCardIds: [r.parent] });
  const gate = () => teamRunGate(f.store, projectId, outside, true);
  let plan = f.run(r.command(r.apply(), 'advance')).selected!;
  const source = memberRun(f, r.parent, role === 'coding' ? ['result.txt'] : []);
  const destination = next.apply();
  expect(gate()).toMatchObject({ canStart: false, dependencies: [{ source: 'manual', status: 'blocked', runId: null }] });
  expect(() => f.run(next.command(destination, 'advance'))).toThrow(TEAM_ORDER_LOCKED);
  plan = f.run(r.command(f.run({ action: 'read', select: plan.id }).selected!, 'confirm')).selected!;
  expect(gate().canStart).toBe(false);
  plan = f.run(r.command(plan, 'advance')).selected!;
  expect(gate().canStart).toBe(false);
  teamWorkflowPlans(f.store, admin.token, { ...f.scope, expectedMemberId: admin.id,
    operation: r.command(plan, 'confirm') }, true);
  expect(gate()).toMatchObject({ canStart: true, dependencies: [{ source: 'manual', status: 'member', runId: source }] });
  f.run(next.command(destination, 'advance'));
  if (role === 'coding') {
    expect(() => memberRun(f, outside)).toThrow(TEAM_RUN_BLOCKED);
    return;
  }
  const consumer = memberRun(f, outside);
  expect(hasSupersededInput(f.store.db, consumer)).toBe(false);
  setTeamProjectAccess(f.store.db, f.credential, projectId, admin.id, 'read');
  expect(gate().canStart).toBe(false);
  expect(hasSupersededInput(f.store.db, consumer)).toBe(true);
});

it.each(['reserved', 'dispatching', 'running', 'withdrawn'] as const)(
  'protects only the handoff in use by another workflow (%s)', phase => {
    const f = fixture(), admin = f.invite('admin');
    const { workspaceId, projectId, expectedMemberId } = f.scope;
    changeTeamAgentBase(f.store, f.credential, projectId, true, { kind: 'commit', expectedRevision: 0, commit: 'a'.repeat(40) });
    const first = route(f, ['review']), next = route(f, ['review']);
    setCardRunDependencies(f.store, { cardId: next.parent, prerequisiteCardIds: [first.parent] });
    const id = f.run(first.command(first.apply(), 'advance')).selected!.id;
    const read = () => f.run({ action: 'read', select: id }).selected!;
    const archive = () => f.run({ action: 'archive', ...mutation(), source: read() });
    memberRun(f, first.parent, []);
    teamWorkflowPlans(f.store, admin.token, { ...f.scope, expectedMemberId: admin.id,
      operation: first.command(read(), 'confirm') }, true);
    f.run(first.command(read(), 'advance', 1));
    f.run(next.command(next.apply(), 'advance'));
    const cardId = next.parent, expectedRevision = f.bind(cardId).revision;
    const step = selectedWorkerStep(f.store.db, workspaceId, projectId, expectedMemberId, cardId, expectedRevision)!;
    const actor = { credential: f.credential, projectId, deviceId: randomUUID() };
    const { run } = reserveTeamMemberRun(f.store, { ...actor, mutationId: randomUUID(), cardId, expectedRevision,
      stepDigest: workflowStepDigest(step) }, new Date(), true);
    const target = { ...actor, runId: run.id };
    if (phase === 'reserved') {
      expect(archive().selected).toBeNull();
      expect(cancelTeamMemberRun(f.store, target).state).toBe('cancelled');
      return;
    }
    expect(claimTeamMemberRun(f.store, target, true).claimed).toBe(true);
    if (phase !== 'dispatching') reportTeamMemberRun(f.store, { ...target, state: 'running' });
    if (phase === 'running') f.restart();
    expect(hasSupersededInput(f.store.db, run.id)).toBe(false);
    expect(() => f.run(first.command(read(), 'restart'))).toThrow(TEAM_ORDER_LOCKED);
    expect(archive).toThrow(TEAM_ORDER_LOCKED);
    // A selected sibling and an entirely different plan do not own this receipt.
    expect(f.run(first.command(read(), 'restart', 1)).selected!.cards[1]!.step).toBe(0);
    const other = route(f, ['review']).apply();
    expect(f.run({ action: 'archive', ...mutation(), source: other }).selected).toBeNull();
    expect(hasSupersededInput(f.store.db, run.id)).toBe(false);
    if (phase === 'running') {
      reportTeamMemberRun(f.store, { ...target, state: 'succeeded', exitCode: 0, changedPaths: [] });
    } else {
      if (phase === 'withdrawn') {
        setTeamProjectAccess(f.store.db, f.credential, projectId, admin.id, 'read');
        expect(hasSupersededInput(f.store.db, run.id)).toBe(true);
      }
      const stop = requestTeamMemberRunStop(f.store, { credential: f.credential, projectId, runId: run.id, mutationId: randomUUID() });
      expect(stop.run.stopRequestedAt).not.toBeNull();
      if (phase === 'dispatching') expect(archive).toThrow(TEAM_ORDER_LOCKED);
      reportTeamMemberRun(f.store, { ...target, state: 'failed', exitCode: null, changedPaths: [] });
    }
    if (phase === 'dispatching') expect(f.run(first.command(read(), 'restart')).selected!.cards[0]!.step).toBe(0);
    expect(archive().selected).toBeNull();
  });

it.each(['coding', 'review'] as const)('preserves ordinary external evidence for %s when no exception is used', role => {
  const f = fixture();
  const { projectId } = f.scope;
  changeTeamAgentBase(f.store, f.credential, projectId, true, { kind: 'commit', expectedRevision: 0, commit: 'a'.repeat(40) });
  const r = route(f, [role]);
  const extra = f.create('Independent');
  setCardRunDependencies(f.store, { cardId: extra.cardId, prerequisiteCardIds: [r.parent] });
  const plan = f.run(r.command(r.apply(), 'advance')).selected!;
  const runId = memberRun(f, r.parent, role === 'coding' ? ['result.txt'] : []);
  f.run(r.command(f.run({ action: 'read', select: plan.id }).selected!, 'confirm'));
  expect(teamRunGate(f.store, projectId, extra.cardId, true))
    .toMatchObject({ canStart: true, dependencies: [{ source: 'manual', status: 'member', runId }] });
});

it.each(['clean commit', 'observed edits', 'plain review', 'failed capture', 'missing receipt', 'stopped', 'dropped prompt',
  'separate instruction', 'overlap', 'preexisting', 'empty commit', 'no change', 'stale launch', 'wrong scope'])(
  'checks the actual local fallback session for a team step (%s)', async mode => {
    const f = fixture();
    const role = mode === 'plain review' ? 'review' as const : 'coding' as const;
    const r = route(f, [role], false, [], mode === 'separate instruction' ? 'Additional task' : '');
    const selected = f.run(r.command(r.apply(), 'advance')).selected!;
    const agent = f.store.agents()[0]!;
    const checkedAt = new Date().toISOString();
    const s = reserveCardSession(f.store, { cardId: r.parent, agentId: agent.id });
    recordSessionLaunch(f.store, { sessionId: s.id, mode: 'one-shot', agentName: agent.name, agentKind: agent.kind,
      profileArgumentCount: 0, sources: ['card-text'], promptDelivery: mode === 'dropped prompt' ? 'none' : 'argv',
      configuredEffort: null, configuredModel: null,
      git: { head: 'a'.repeat(40), scope: 'project', dirty: mode === 'preexisting', checkedAt } });
    if (mode === 'overlap') {
      f.store.createCommandTerminal({ projectId: f.scope.projectId, shell: 'powershell' });
      f.store.db.prepare("UPDATE command_terminals SET started_at='2000-01-01T00:00:00.000Z'").run();
    }
    recordProcessExited(f.store, s.id, 0);
    f.store.finishSession(s.id, 'exited', 0);
    const empty = ['plain review', 'empty commit', 'no change'].includes(mode);
    const changedHead = !['observed edits', 'no change', 'plain review'].includes(mode);
    const captured = await recordSessionGitResult(f.store, s.id, f.store.project(f.scope.projectId).path, {
      command: async (_cwd, args) => {
        if (args[0] === 'rev-parse') return (changedHead ? 'b' : 'a').repeat(40);
        if (args[0] === 'cat-file') return 'commit';
        if (args[0] === 'status') return mode === 'observed edits' ? ' M result.txt' : '';
        if (args[0] === 'diff') return empty ? '' : 'result.txt\0';
        return '';
      },
    });
    expect(captured).toBe(true);
    recordGitCaptureSettled(f.store, s.id, mode !== 'failed capture');
    const { db } = f.store;
    if (mode === 'missing receipt') db.prepare('DELETE FROM session_run_git_result WHERE session_id=?').run(s.id);
    if (mode === 'stopped') db.prepare('UPDATE session_finalizations SET stop_requested_at=process_exited_at WHERE session_id=?').run(s.id);
    if (mode === 'wrong scope') db.prepare("UPDATE session_run_git_result SET git_scope='card-worktree' WHERE session_id=?").run(s.id);
    if (mode === 'stale launch') db.prepare('UPDATE session_card_revisions SET content_revision=content_revision+1 WHERE session_id=?').run(s.id);
    const plan = f.run({ action: 'read', select: selected.id }).selected!;
    const accepted = ['clean commit', 'observed edits', 'plain review'].includes(mode);
    expect(plan.cards[0]!.progress).toMatchObject({ state: 'selected', needsRun: !accepted });
    expect(plan.cards[0]!.progress!.unchanged).toBeUndefined();
    const command = r.command(plan, 'confirm');
    if (accepted) expect(f.run(command).selected?.cards[0]?.progress?.state).toBe('confirmed');
    else {
      expect(() => f.run(command)).toThrow(TEAM_ORDER_LOCKED);
      expect(() => f.run({ ...command, acceptedUnchanged: true })).toThrow(TEAM_ORDER_LOCKED);
    }
  });

it('keeps texts that a planning admin cannot see when that admin changes a shared plan', async () => {
  const f = fixture();
  const { db } = f.store;
  const admin = f.invite('admin');
  db.prepare("INSERT INTO team_member_code_access(member_id,state) VALUES(?,'planning')").run(admin.id);
  const server = new TeamCoordinatorHttp(f.store, undefined, Date.now, undefined, null, true);
  try {
    const coordinatorUrl = await server.start();
    const { workspaceId, projectId } = f.scope;
    const client = new TeamRemoteClient({ get: async () => ({ workspaceId, projectId, memberId: admin.id, credential: admin.token, coordinatorUrl }),
    } as unknown as TeamConnectionStore, {} as TeamJoinAttemptStore);
    const as = (operation: TeamPlanOperation) => client.teamWorkflowPlans({ ...f.scope, expectedMemberId: admin.id, operation });
    const source = f.run(f.save).selected!;
    const seen = (await as({ action: 'read', select: source.id })).selected!;
    expect(seen.descriptionsWithheld).toBe(true);
    const plan = { ...seen.plan, name: 'New name', tasks: seen.plan.tasks.map((task, i) => i ? task : { ...task, description: 'Written now' }) };
    const command = { action: 'save' as const, ...mutation(), plan, previous: { id: seen.id, revision: seen.revision } };
    expect((await as(command)).selected).toMatchObject({ plan, descriptionsWithheld: true });
    expect(JSON.stringify((await as(command)).selected)).not.toMatch(/Shared brief|Written now/);
    const stored = f.run({ action: 'read', select: source.id }).selected!;
    expect(stored.plan.name).toBe('New name');
    expect(stored.plan.tasks.map(task => task.description)).toEqual(['Written now', 'Shared brief', 'Shared brief', 'Shared brief']);
    // The owner sees every text and can still remove one on purpose.
    const emptied = { ...stored.plan, tasks: stored.plan.tasks.map(task => ({ ...task, description: '' })) };
    expect(f.run({ action: 'save', ...mutation(), plan: emptied, previous: { id: stored.id, revision: stored.revision } }).selected?.plan).toEqual(emptied);
  } finally { await server.close(); }
});
