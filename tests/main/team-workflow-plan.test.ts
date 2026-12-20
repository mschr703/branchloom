import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished } from 'vitest';
import { changeTeamRunOrder } from '../../src/main/team-run-order';
import { cardRunGate, setCardRunDependencies } from '../../src/main/parallel-runs';
import { hasSupersededInput } from '../../src/main/team-run-handoff';
import { changeTeamAgentBase, claimTeamMemberRun, reportTeamMemberRun, reserveTeamMemberRun } from '../../src/main/team-workspace';
import { StudioStore } from '../../src/main/store';
import { WorkflowEngine } from '../../src/main/workflows';
import type { SessionRunner } from '../../src/main/cli';
import type { TeamConnectionStore } from '../../src/main/team-connection-store';
import { TeamCoordinatorHttp } from '../../src/main/team-coordinator-http';
import { bootstrapHostedWorkspace, claimHostedTeamInvite, requireHostedAccount } from '../../src/main/team-hosted-accounts';
import type { TeamJoinAttemptStore } from '../../src/main/team-join-attempt';
import { TeamRemoteClient } from '../../src/main/team-remote-client';
import { teamRunGate } from '../../src/main/team-run-gate';
import { setProjectRunPause } from '../../src/main/project-pause';
import { teamWorkflowPlans } from '../../src/main/team-workflow-plan';
import { createTeamMemberInvite, setTeamProjectAccess } from '../../src/main/team-workspace';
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
    expect(preview.selected?.plan).toEqual(f.save.plan);
    await expect(reader.teamWorkflowPlans({ ...shared, operation: op })).rejects.toThrow();
    await expect(reader.teamWorkflowPlans({ ...f.scope, operation: op })).rejects.toThrow();
    const result = await owner.teamWorkflowPlans({ ...f.scope, operation: op });
    const retry = await owner.teamWorkflowPlans({ ...f.scope, operation: op });
    expect(retry.receipt?.repeated).toBe(true);
    expect(retry.selected).toEqual(result.selected);
    const active = result.selected!;
    expect((await reader.teamWorkflowPlans({ ...shared, operation: { action: 'read', select: active.id } })).selected).toEqual(active);
    const board = await reader.board({ projectId, workspaceId });
    expect(board.supportsWorkflowPlans).toBe(true);
    expect(board.cards).toHaveLength(4);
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

function route(f: ReturnType<typeof fixture>, roles: Array<'design' | null>, reuse = false) {
  const [first, next] = f.save.plan.tasks;
  const steps = roles.map(role => ({ columnId: f.columnId, role, requireApproval: !!role, instruction: 'Review' }));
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

function memberRun(f: ReturnType<typeof fixture>, cardId: string) {
  const { projectId } = f.scope;
  const deviceId = randomUUID();
  const { run } = reserveTeamMemberRun(f.store, { credential: f.credential, projectId, cardId, deviceId,
    mutationId: randomUUID(), expectedRevision: f.bind(cardId).revision, coordinationVersion: 1 }, new Date(), true);
  const input = { credential: f.credential, projectId, deviceId, runId: run.id };
  expect(claimTeamMemberRun(f.store, input, true).claimed).toBe(true);
  reportTeamMemberRun(f.store, { ...input, state: 'running' });
  reportTeamMemberRun(f.store, { ...input, state: 'succeeded', exitCode: 0, changedPaths: ['result.txt'] });
  return run.id;
}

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
  changeTeamAgentBase(f.store, f.credential, f.scope.projectId, true, { kind: 'commit', expectedRevision: 1, commit: 'b'.repeat(40) });
  expect(r.gate().canStart).toBe(false);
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
