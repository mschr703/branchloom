import { randomUUID } from 'node:crypto';
import { collectManagerProof } from '../../src/main/team-manager-check';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished } from 'vitest';
import { setCardRunDependencies } from '../../src/main/parallel-runs';
import { setProjectRunPause } from '../../src/main/project-pause';
import { StudioStore } from '../../src/main/store';
import { postTeamCoordination, readTeamRunCoordination, saveTeamCoordination } from '../../src/main/team-coordination';
import { checkTeamFollowStart, teamFollowStartRequest } from '../../src/main/team-follow-start';
import { teamWorkflowPlans } from '../../src/main/team-workflow-plan';
import { selectedWorkerStep } from '../../src/main/team-workflow-worker';
import { workflowStepDigest } from '../../src/main/workflow-step-digest';
import type { TeamPlanOperation } from '../../src/shared/team-workflow-plan';
import { acceptTeamMemberInvite, assignTeamCard, cancelTeamMemberRun, changeTeamAgentBase, changeTeamMemberRole, claimTeamMemberRun,
  createTeamMemberInvite, createTeamWorkspace, reportTeamMemberRun, requestTeamMemberRunStop, reserveTeamMemberRun,
  setTeamCapabilityGrant, setTeamProjectAccess } from '../../src/main/team-workspace';
import { checkedFollowStatus, type FollowRequest } from '../../src/shared/team-follow-start';

function setup(withPeer = false, point = false) {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-follow-'));
  const file = join(root, 'team.sqlite');
  let store = new StudioStore(file);
  onTestFinished(() => {
    store.close();
    rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });
  const path = join(root, 'project');
  mkdirSync(path);
  const projectId = store.createProject({ name: 'Synthetic', path }).id;
  const owner = createTeamWorkspace(store.db, { workspaceName: 'Synthetic', projectId, ownerName: 'Owner' });
  const { workspaceId, credential } = owner;
  const member = acceptTeamMemberInvite(store.db,
    createTeamMemberInvite(store.db, credential, workspaceId, 'developer').secret, 'Member');
  const grant = (yes: boolean) => setTeamCapabilityGrant(store.db, credential, projectId, member.member.id, 'start_agent', yes);
  grant(true);
  const base = (expectedRevision = 0) => changeTeamAgentBase(store, credential, projectId, true,
    { kind: 'commit', expectedRevision, commit: 'a'.repeat(40) });
  base();
  const columns = store.snapshot(projectId).columns;
  const columnId = columns.find(c => c.name === 'Executing')!.id;
  const create = (title: string) => store.createCard({ title, projectId, columnId, description: 'Private brief' }).id;
  const parent = create('Producer'), child = create('Consumer');
  setCardRunDependencies(store, { cardId: child, prerequisiteCardIds: [parent] });
  const peer = withPeer ? create('Integration') : null;
  const agreement = { credential, workspaceId, projectId, cardId: parent, cardIds: [parent, child, ...(peer ? [peer] : [])],
    groupId: null, expectedRevision: 0, agreement: 'Use JSON.' };
  const check = point ? { kind: 'join-point' as const, mappingFile: 'records.json', recordsFile: 'next.json',
    mappingCardId: parent, recordsCardId: child, point: { x: 0, y: 1, z: 2, heading: 90, height: 7, width: 9, unit: 'm' as const } } : undefined;
  const group = saveTeamCoordination(store, { ...agreement, ...(check ? { check, expectedMessages: 0,
    expectedCards: { [parent]: 0, [child]: 1 } } : {}) }).group!;
  const scope = { projectId, workspaceId, cardId: child, memberId: member.member.id, deviceId: randomUUID() };
  const admin = { ...scope, memberId: owner.owner.id, deviceId: randomUUID() };
  const call = (action: FollowRequest, auth = member.credential, now = new Date()) =>
    teamFollowStartRequest(store, auth, projectId, action, true, now, point);
  const inspect = (now = new Date()) => call({ ...scope, action: 'inspect' }, member.credential, now).status;
  const reserveNormal = (cardId: string, stepDigest?: string) => {
    const reservation = reserveTeamMemberRun(store, { credential, projectId, cardId, expectedRevision: cardId === parent ? 0 : 1,
      coordinationVersion: 1, joinPoint: point, deviceId: randomUUID(), mutationId: randomUUID(), stepDigest }, new Date(), true);
    return { credential, projectId, runId: reservation.run.id, deviceId: reservation.run.deviceId,
      coordination: reservation.coordination };
  };
  const begin = (stepDigest?: string) => {
    const source = reserveNormal(parent, stepDigest);
    claimTeamMemberRun(store, source, true);
    reportTeamMemberRun(store, { ...source, state: 'running' });
    return source;
  };
  const message = (source: ReturnType<typeof begin>, kind: 'note' | 'question' = 'note') =>
    postTeamCoordination(store, { ...source, workspaceId, cardId: parent, groupId: group.id, revision: group.revision,
      kind, text: kind === 'note' ? 'Field quantity is an integer.' : 'What is the key?', mutationId: randomUUID() });
  const finish = (source: ReturnType<typeof begin>, post = true) => {
    if (post) message(source);
    if (check) writeFileSync(join(root, 'records.json'), JSON.stringify(check.point));
    const managerProof = check ? collectManagerProof({ check, cardId: parent, groupId: group.id, revision: group.revision,
      changedPaths: ['records.json'], worktreePath: root })! : undefined;
    reportTeamMemberRun(store, { ...source, state: 'succeeded', exitCode: 0, changedPaths: ['records.json'], managerProof });
  };
  const permit = (status = inspect()!) => ({ ...scope, action: 'permit' as const, confirmed: true as const, minutes: 5,
    seal: status.seal, sourceId: status.sourceId });
  const arm = (stepDigest?: string) => {
    const source = begin(stepDigest);
    const status = call(permit()).status!;
    expect(status.phase).toBe('waiting');
    const permitId = status.permitId!;
    return { source, status, permitId, reserve: { ...scope, action: 'reserve' as const, permitId, mutationId: randomUUID() } };
  };
  const ready = () => {
    const pending = arm();
    finish(pending.source);
    expect(inspect()?.phase).toBe('ready');
    return pending;
  };
  const reserved = () => {
    const pending = ready();
    const { reservation, status } = call(pending.reserve);
    expect(status?.phase).toBe('reserved');
    const claim = { credential: member.credential, projectId, deviceId: scope.deviceId,
      runId: reservation!.run.id, coordination: reservation!.coordination };
    return { ...pending, claim };
  };
  return { get store() { return store; }, projectId, owner, member, scope, admin, agreement, group, columns, parent, child,
    peer, grant, base, create, call, inspect, reserveNormal, begin, message, finish, permit, arm, ready, reserved,
    restart: () => { store.close(); store = new StudioStore(file); } };
}

it('reserves an agreed follow-up only for clients able to read a measured connection', () => {
  const f = setup(false, true);
  const pending = f.ready();
  expect(() => teamFollowStartRequest(f.store, f.member.credential, f.projectId, pending.reserve, true)).toThrow();
  expect(f.inspect()?.phase).toBe('ready');
  expect(f.call(pending.reserve).status?.phase).toBe('reserved');
});

it('requires a current running claim and a deliberate short window tied to the exact device and account', () => {
  const f = setup();
  expect(f.inspect()).toBeNull();
  const source = f.reserveNormal(f.parent);
  expect(f.inspect()).toBeNull();
  claimTeamMemberRun(f.store, source, true);
  expect(f.inspect()).toBeNull();
  reportTeamMemberRun(f.store, { ...source, state: 'running' });
  const available = f.inspect()!;
  expect(available).toMatchObject({ phase: 'available', sourceId: source.runId, sourceCardId: f.parent,
    cardId: f.child, cardRevision: 1, sourceRevision: 0, mine: true });
  const input = f.permit(available);
  for (const patch of [{ confirmed: false }, { minutes: 60 }, { minutes: '15' }, { deviceId: randomUUID() },
    { memberId: f.admin.memberId }, { projectId: randomUUID() }, { workspaceId: randomUUID() },
    { sourceId: randomUUID() }, { seal: 'f'.repeat(64) }, { cardId: f.parent }])
    expect(() => f.call({ ...input, ...patch } as FollowRequest)).toThrow();
  f.grant(false);
  expect(() => f.call(input)).toThrow();
  expect(f.inspect()).toBeNull();
});

it('authorizes exactly one normal reservation. Restarts, duplicate mutations and retries cannot launch it twice', () => {
  const f = setup();
  const { reserve, claim, source } = f.reserved();
  f.restart();
  expect(f.inspect()?.phase).toBe('reserved');
  expect(() => f.call(reserve)).toThrow();
  expect(() => f.call({ ...reserve, mutationId: randomUUID() })).toThrow();
  expect(() => reserveTeamMemberRun(f.store, { ...reserve, credential: f.member.credential, coordinationVersion: 1,
    expectedRevision: 1 }, new Date(), true)).toThrow();
  const accepted = claimTeamMemberRun(f.store, claim, true);
  expect(accepted.claimed).toBe(true);
  expect(accepted.handoff?.predecessors).toEqual([{ cardId: f.parent, runId: source.runId }]);
  expect(claimTeamMemberRun(f.store, claim, true).claimed).toBe(false);
  reportTeamMemberRun(f.store, { ...claim, state: 'running' });
  reportTeamMemberRun(f.store, { ...claim, state: 'succeeded', exitCode: 0, changedPaths: ['table.json'] });
  expect(f.inspect()?.phase).toBe('spent');
  expect(f.store.db.prepare('SELECT id FROM team_member_runs WHERE card_id = ?').all(f.child)).toEqual([{ id: claim.runId }]);
});

it('keeps the active permit on the confirming device and permits a project admin to stop, never to take over', () => {
  const f = setup();
  const { reserve, permitId, status } = f.arm();
  expect(() => f.call({ ...f.scope, ...f.permit(status), minutes: 30 })).toThrow();
  expect(() => f.call({ ...reserve, deviceId: randomUUID() })).toThrow();
  expect(f.call({ ...f.scope, action: 'inspect', deviceId: randomUUID() }).status).toBeNull();
  const admin = f.call({ ...f.admin, action: 'inspect' }, f.owner.credential).status!;
  expect(admin).toMatchObject({ mine: false, permitId, canStop: true, phase: 'waiting' });
  expect(() => f.call({ ...reserve, ...f.admin }, f.owner.credential)).toThrow();
  expect(() => f.call({ ...f.scope, action: 'stop', permitId, deviceId: randomUUID() })).toThrow();
  f.call({ ...f.admin, action: 'stop', permitId }, f.owner.credential);
  expect(f.inspect()?.phase).toBe('stopped');
  expect(() => f.call(reserve)).toThrow();
});

it('matches only notes of the confirmed running source and never infers a handoff from an exit code', () => {
  const f = setup();
  f.finish(f.begin());
  const { source, reserve } = f.arm();
  f.finish(source, false);
  expect(f.inspect()?.phase).toBe('stale');
  expect(() => f.call(reserve)).toThrow();
  expect(() => f.call({ ...reserve, mutationId: randomUUID() })).toThrow();
});

it.each(['stop', 'failed', 'question', 'unconfirmed', 'stale heartbeat', 'missing start'] as const)(
  'cannot use a predecessor after %s', reason => {
    const f = setup();
    const { source, reserve } = f.arm();
    if (reason === 'stop') requestTeamMemberRunStop(f.store, { ...source, mutationId: randomUUID() });
    else if (reason === 'failed') reportTeamMemberRun(f.store, { ...source, state: 'failed', exitCode: 1 });
    else if (reason === 'question') { f.message(source, 'question'); f.finish(source); }
    else if (reason === 'unconfirmed') f.store.db.prepare('DELETE FROM team_member_start_scopes WHERE run_id = ?').run(source.runId);
    else if (reason === 'missing start') f.store.db.prepare("DELETE FROM team_member_run_events WHERE run_id = ? AND kind = 'running'").run(source.runId);
    else {
      const after = new Date(Date.now() + 65_000);
      expect(f.inspect(after)?.phase).toBe('stale');
      reportTeamMemberRun(f.store, { ...source, state: 'running' }, after);
    }
    expect(f.inspect()?.phase).not.toBe('waiting');
    expect(() => f.call(reserve)).toThrow();
  });

it('invalidates an old permit when the upstream run is repeated, including an identical new handoff', () => {
  const f = setup();
  const old = f.ready();
  const next = f.begin();
  const current = f.inspect()!;
  expect(current).toMatchObject({ phase: 'available', sourceId: next.runId });
  expect(() => f.call(f.permit(old.status))).toThrow();
  f.finish(next);
  expect(() => f.call(old.reserve)).toThrow();
});

it('lets a deliberate manual reservation win, even if it is cancelled before a claim', () => {
  const f = setup();
  const { reserve } = f.ready();
  const manual = f.reserveNormal(f.child);
  cancelTeamMemberRun(f.store, manual);
  expect(f.inspect()?.phase).toBe('stopped');
  expect(() => f.call(reserve)).toThrow();
});

it('consumes an unsuccessful request once, rolling back a partially attempted reservation', () => {
  const f = setup();
  const { reserve } = f.ready();
  f.store.db.exec(`CREATE TRIGGER reject_test_binding BEFORE UPDATE OF run_id ON team_follow_starts
    BEGIN SELECT RAISE(ABORT, 'synthetic write failure'); END`);
  expect(() => f.call(reserve)).toThrow();
  f.store.db.exec('DROP TRIGGER reject_test_binding');
  expect(() => f.call(reserve)).toThrow();
  expect(f.store.db.prepare('SELECT id FROM team_member_runs WHERE card_id = ?').all(f.child)).toEqual([]);
});

it.each(['grant', 'role', 'project', 'account', 'pause', 'base', 'agreement', 'plan', 'source plan', 'title'] as const)(
  'refuses a pending consent after a change of %s even if the previous permission is restored', change => {
    const f = setup();
    const { reserve } = f.ready();
    const { projectId, memberId } = f.scope;
    const { db } = f.store;
    switch (change) {
      case 'grant': f.grant(false); f.grant(true); break;
      case 'project':
        setTeamProjectAccess(db, f.owner.credential, projectId, memberId, 'read');
        setTeamProjectAccess(db, f.owner.credential, projectId, memberId, 'edit');
        break;
      case 'role':
        changeTeamMemberRole(db, { credential: f.owner.credential, memberId, expectedRevision: 0,
          role: 'admin', mutationId: randomUUID() });
        break;
      case 'account': {
        const accountId = randomUUID();
        db.prepare('INSERT INTO hosted_accounts(id, display_name, created_at) VALUES (?,?,?)')
          .run(accountId, 'Synthetic', new Date().toISOString());
        db.prepare('UPDATE team_members SET hosted_account_id = ? WHERE id = ?').run(accountId, memberId);
        break;
      }
      case 'pause':
        setProjectRunPause(f.store, { projectId, paused: true });
        setProjectRunPause(f.store, { projectId, paused: false });
        break;
      case 'base': f.base(1); break;
      case 'agreement': saveTeamCoordination(f.store, { ...f.agreement, expectedRevision: 1,
        expectedMessages: 1, groupId: f.group.id, agreement: 'Use JSON again.' }); break;
      case 'title': f.store.updateCard({ id: f.child, title: 'Revised' }); break;
      default: {
        const id = change === 'plan' ? f.child : f.parent;
        f.store.updateCard({ id, plannedDueDate: '2031-02-01' });
        f.store.updateCard({ id, plannedDueDate: null });
      }
    }
    expect(f.inspect()?.phase).not.toBe('ready');
    expect(() => f.call(reserve)).toThrow();
  });

it('does not expose a permit without the required single directed edge and current team agreement', () => {
  const f = setup();
  const extra = f.create('Another source');
  const select = (...prerequisiteCardIds: string[]) =>
    setCardRunDependencies(f.store, { cardId: f.child, prerequisiteCardIds });
  select();
  const source = f.begin();
  expect(f.inspect()).toBeNull();
  select(f.parent, extra);
  expect(f.inspect()).toBeNull();
  f.finish(source);
  select(f.parent);
  saveTeamCoordination(f.store, { ...f.agreement, expectedRevision: 1, expectedMessages: 1, groupId: f.group.id,
    agreement: '', remove: true, cardIds: [] });
  f.begin();
  expect(f.inspect()).toBeNull();
});

it('allows separate deliberate starts of two children of one source, never a second start of the same child', () => {
  const f = setup();
  const sibling = f.create('Sibling');
  setCardRunDependencies(f.store, { cardId: sibling, prerequisiteCardIds: [f.parent] });
  const group = saveTeamCoordination(f.store, { ...f.agreement, expectedRevision: 1, expectedMessages: 0,
    groupId: f.group.id, cardIds: [f.parent, f.child, sibling] }).group!;
  const source = f.begin();
  const second = { ...f.admin, cardId: sibling };
  const permit = f.call(f.permit()).status!;
  const admin = f.call({ ...second, action: 'inspect' }, f.owner.credential).status!;
  const other = f.call({ ...f.permit(admin), ...second }, f.owner.credential).status!;
  expect(other.permitId).not.toBe(permit.permitId);
  postTeamCoordination(f.store, { ...source, workspaceId: f.scope.workspaceId, cardId: f.parent, groupId: group.id,
    revision: group.revision, kind: 'note', text: 'Field is quantity.', mutationId: randomUUID() });
  f.finish(source, false);
  const a = { ...f.scope, action: 'reserve' as const, permitId: permit.permitId!, mutationId: randomUUID() };
  const b = { ...second, action: 'reserve' as const, permitId: other.permitId!, mutationId: randomUUID() };
  expect(f.call(a).reservation?.run.cardId).toBe(f.child);
  expect(f.call(b, f.owner.credential).reservation?.run.cardId).toBe(sibling);
  expect(() => f.call(a)).toThrow();
  expect(() => f.call(b, f.owner.credential)).toThrow();
});

it('limits assigned cards to their assignee and never transfers a pending authorization on reassignment', () => {
  const f = setup();
  const assign = (assigneeMemberId: string, expectedRevision: number) => assignTeamCard(f.store, {
    credential: f.owner.credential, projectId: f.projectId, cardId: f.child, mutationId: randomUUID(),
    assigneeMemberId, expectedRevision });
  assign(f.member.member.id, 1);
  const pending = f.arm();
  expect(f.call({ ...f.admin, action: 'inspect' }, f.owner.credential).status?.mine).toBe(false);
  expect(() => f.call({ ...f.permit(pending.status), ...f.admin }, f.owner.credential)).toThrow();
  assign(f.admin.memberId, 2);
  expect(() => f.call(pending.reserve)).toThrow();
  expect(f.inspect()?.phase).not.toBe('available');
  const current = f.call({ ...f.admin, action: 'inspect' }, f.owner.credential).status!;
  expect(current.phase).toBe('available');
  const fresh = f.call({ ...f.permit(current), ...f.admin }, f.owner.credential).status!;
  expect(fresh.permitId).not.toBe(pending.permitId);
  f.finish(pending.source);
  expect(f.call({ ...f.admin, action: 'reserve', permitId: fresh.permitId!, mutationId: randomUUID() },
    f.owner.credential).reservation?.run.actorId).toBe(f.admin.memberId);
});

it.each(['reserve', 'claim', 'running', 'succeeded'] as const)('checks the server deadline at %s', step => {
  const f = setup();
  if (step === 'reserve') {
    const { status, reserve } = f.ready();
    const expired = new Date(status.expiresAt!);
    expect(f.inspect(expired)?.phase).toBe('expired');
    expect(() => f.call(reserve, f.member.credential, expired)).toThrow();
    return;
  }
  const { claim, status } = f.reserved();
  const expired = new Date(status.expiresAt!);
  if (step === 'claim') {
    expect(() => checkTeamFollowStart(f.store, claim.runId, expired)).toThrow();
    f.store.db.prepare("UPDATE team_follow_starts SET expires_at = 'invalid'").run();
    expect(() => claimTeamMemberRun(f.store, claim, true)).toThrow();
  } else {
    claimTeamMemberRun(f.store, claim, true);
    if (step === 'succeeded') reportTeamMemberRun(f.store, { ...claim, state: 'running' });
    expect(() => reportTeamMemberRun(f.store, { ...claim, state: step,
      ...(step === 'succeeded' ? { exitCode: 0 } : {}) }, expired)).toThrow();
    expect(reportTeamMemberRun(f.store, { ...claim, state: 'failed' }, expired).state).toBe('failed');
  }
});

it.each(['reserved', 'dispatching', 'running'] as const)('stops during %s without allowing success or another start', state => {
  const f = setup();
  const { claim, permitId, reserve } = f.reserved();
  if (state !== 'reserved') claimTeamMemberRun(f.store, claim, true);
  if (state === 'running') reportTeamMemberRun(f.store, { ...claim, state: 'running' });
  const status = state === 'dispatching'
    ? f.call({ ...f.admin, action: 'stop', permitId }, f.owner.credential).status
    : f.call({ ...f.scope, action: 'stop', permitId }).status;
  expect(status?.phase).toBe('stopped');
  expect(() => f.call(reserve)).toThrow();
  if (state === 'reserved') expect(claimTeamMemberRun(f.store, claim, true).claimed).toBe(false);
  else {
    expect(() => reportTeamMemberRun(f.store, { ...claim, state: 'running' })).toThrow();
    expect(() => reportTeamMemberRun(f.store, { ...claim, state: 'succeeded', exitCode: 0 })).toThrow();
    reportTeamMemberRun(f.store, { ...claim, state: 'failed' });
  }
  expect(f.store.db.prepare(`SELECT kind FROM team_member_run_events WHERE run_id = ?
    AND kind IN ('cancelled', 'stop_requested')`).all(claim.runId))
    .toEqual([{ kind: state === 'reserved' ? 'cancelled' : 'stop_requested' }]);
});

it.each(['before claim', 'before running', 'before success'] as const)('rejects a new upstream run %s', step => {
  const f = setup();
  const { claim } = f.reserved();
  if (step !== 'before claim') claimTeamMemberRun(f.store, claim, true);
  if (step === 'before success') reportTeamMemberRun(f.store, { ...claim, state: 'running' });
  f.begin();
  if (step === 'before claim') expect(() => claimTeamMemberRun(f.store, claim, true)).toThrow();
  else if (step === 'before running') expect(() => reportTeamMemberRun(f.store, { ...claim, state: 'running' })).toThrow();
  else expect(() => reportTeamMemberRun(f.store, { ...claim, state: 'succeeded', exitCode: 0 })).toThrow();
});

it('accepts a source revision change only with a matching review receipt and the exact target column', () => {
  const f = setup();
  const { source, reserve } = f.ready();
  const { db } = f.store;
  const before = f.store.card(f.parent);
  const review = f.columns.find(c => c.name === 'Review')!;
  db.prepare('UPDATE cards SET column_id = ?, content_revision = content_revision + 1 WHERE id = ?').run(review.id, f.parent);
  expect(f.inspect()?.phase).toBe('stale');
  db.prepare(`INSERT INTO team_member_review_candidates(run_id, owner_id, route_revision, source_column_id, target_column_id,
    group_id, group_revision, role_revision, card_updated_at, reported, committed_revision, moved_at)
    VALUES (?,?,1,?,?,?,?,0,?,1,1,?)`).run(source.runId, f.admin.memberId, before.columnId, review.id,
      f.group.id, f.group.revision, before.updatedAt, new Date().toISOString());
  expect(f.inspect()?.phase).toBe('ready');
  expect(f.call(reserve).reservation?.run.cardId).toBe(f.child);
});

it('projects only checked public status fields and rejects mismatched scope, identifiers and timestamps', () => {
  const f = setup();
  const { status } = f.arm();
  const value = { ...status, credential: 'private', path: 'hidden', accountId: randomUUID(), note: 'hidden text' };
  const checked = checkedFollowStatus(value, f.scope);
  expect(checked).toEqual(status);
  expect(JSON.stringify(checked)).not.toMatch(/hidden|private|deviceId|accountId|quantity/i);
  expect(checkedFollowStatus(null, f.scope)).toBeNull();
  for (const patch of [{ workspaceId: randomUUID() }, { memberId: randomUUID() }, { cardId: randomUUID() },
    { baseCommit: 'private' }, { sourceId: 'private' }, { phase: 'proceed' }, { sourceCardId: f.child },
    { permitId: null }, { expiresAt: status.serverTime }, { canStop: 1 }, { seal: 'path' }, { revision: 0 }])
    expect(() => checkedFollowStatus({ ...value, ...patch }, f.scope)).toThrow();
});

it('never offers an expired or stale predecessor as the currently running source', () => {
  const f = setup();
  const expired = reserveTeamMemberRun(f.store, { credential: f.owner.credential, projectId: f.projectId,
    cardId: f.parent, expectedRevision: 0, deviceId: randomUUID(), mutationId: randomUUID(),
    coordinationVersion: 1 }, new Date(Date.now() - 11 * 60_000), true);
  expect(claimTeamMemberRun(f.store, { credential: f.owner.credential, projectId: f.projectId,
    runId: expired.run.id, deviceId: expired.run.deviceId, coordination: expired.coordination }, true).run.state).toBe('expired');
  expect(f.inspect()).toBeNull();
  f.begin();
  const permit = f.permit();
  const later = new Date(Date.now() + 61_000);
  expect(f.inspect(later)).toBeNull();
  expect(() => f.call(permit, f.member.credential, later)).toThrow();
});

it('bounds the underlying reservation itself by the shorter deadline after a lost response', () => {
  const f = setup();
  const { reserve, status } = f.ready();
  const reservation = f.call(reserve).reservation!;
  expect(reservation.run.expiresAt).toEqual(status.expiresAt);
  expect(f.store.db.prepare('SELECT expires_at FROM team_member_runs WHERE id = ?').get(reservation.run.id))
    .toEqual({ expires_at: status.expiresAt });
});

it('rejects a late handoff after a gap in server-confirmed liveness even when a new message arrives', () => {
  const f = setup();
  const { source, reserve } = f.arm();
  f.message(source);
  const later = new Date(Date.now() + 61_000);
  reportTeamMemberRun(f.store, { ...source, state: 'succeeded', exitCode: 0 }, later);
  expect(f.inspect(later)?.phase).toBe('stopped');
  expect(() => f.call(reserve, f.member.credential, later)).toThrow();
});

it('does not re-authorize on regrant and no longer reveals the local status after start access is removed', () => {
  const f = setup();
  const { claim } = f.reserved();
  f.grant(false);
  expect(f.inspect()).toBeNull();
  f.grant(true);
  expect(() => claimTeamMemberRun(f.store, claim, true)).toThrow();
});

it('requires a current technical note even after the consumer was claimed', () => {
  const f = setup();
  const { source, claim } = f.reserved();
  claimTeamMemberRun(f.store, claim, true);
  reportTeamMemberRun(f.store, { ...claim, state: 'running' });
  f.store.db.prepare("UPDATE team_coordination_messages SET text = 'Different field.' WHERE run_id = ?").run(source.runId);
  expect(f.inspect()?.phase).toBe('stale');
  expect(() => reportTeamMemberRun(f.store, { ...claim, state: 'succeeded', exitCode: 0 })).toThrow();
  reportTeamMemberRun(f.store, { ...claim, state: 'failed' });
});

it('never describes an unconfirmed dispatch as runnable after a lost connection', () => {
  const f = setup();
  const { claim } = f.reserved();
  claimTeamMemberRun(f.store, claim, true);
  const later = new Date(Date.now() + 61_000);
  expect(f.inspect(later)).toMatchObject({ phase: 'stale', canStop: true });
  expect(() => reportTeamMemberRun(f.store, { ...claim, state: 'running' }, later)).toThrow();
  expect(reportTeamMemberRun(f.store, { ...claim, state: 'failed' }, later).state).toBe('failed');
});

it.each(['consumer', 'peer'] as const)('keeps the channel live when the %s asks, and still requires resolved questions for success', asker => {
  const f = setup(true);
  const { claim } = f.reserved();
  const { store, scope, projectId, owner, child, peer } = f;
  claimTeamMemberRun(store, claim, true);
  reportTeamMemberRun(store, { ...claim, state: 'running' });
  const third = reserveTeamMemberRun(store, { credential: owner.credential, projectId, cardId: peer!, expectedRevision: 0,
    deviceId: randomUUID(), mutationId: randomUUID(), coordinationVersion: 1 }, new Date(), true);
  const common = { projectId, workspaceId: scope.workspaceId, revision: f.group.revision, groupId: f.group.id };
  const consumer = { ...common, ...claim, cardId: child };
  const remote = { ...common, cardId: peer!, credential: owner.credential, deviceId: third.run.deviceId,
    runId: third.run.id, coordination: third.coordination };
  claimTeamMemberRun(store, remote, true);
  reportTeamMemberRun(store, { ...remote, state: 'running' });
  const from = asker === 'consumer' ? consumer : remote;
  const to = asker === 'consumer' ? remote : consumer;
  const question = postTeamCoordination(store, { ...from, kind: 'question', text: 'Are quantities numeric?', mutationId: randomUUID() })
    .group!.messages.at(-1)!;
  const success = () => reportTeamMemberRun(store, { ...claim, state: 'succeeded', exitCode: 0, changedPaths: ['shop.json'] });
  expect(f.inspect()).toMatchObject({ phase: 'running', discussionPending: true });
  expect(checkedFollowStatus(f.inspect(), scope)?.discussionPending).toBe(true);
  expect(success).toThrow();
  expect(reportTeamMemberRun(store, { ...claim, state: 'running' }).state).toBe('running');
  expect(readTeamRunCoordination(store, to).group?.messages.at(-1)?.id).toBe(question.id);
  postTeamCoordination(store, { ...to, kind: 'answer', replyTo: question.id, text: 'Yes, use integers.', mutationId: randomUUID() });
  if (asker === 'consumer') {
    expect(success).toThrow();
    expect(f.inspect()?.discussionPending).toBe(true);
  }
  expect(readTeamRunCoordination(store, from).group?.messages.at(-1)?.replyTo).toBe(question.id);
  expect(f.inspect()?.discussionPending).toBeUndefined();
  expect(success().state).toBe('succeeded');
});

it('does not turn a technical note with zero reported changes into an automatic follow-up', () => {
  const f = setup();
  const { source, reserve } = f.arm();
  f.message(source);
  reportTeamMemberRun(f.store, { ...source, state: 'succeeded', exitCode: 0, changedPaths: [] });
  expect(f.inspect()?.phase).toBe('stale');
  expect(() => f.call(reserve)).toThrow();
  expect(f.store.db.prepare('SELECT 1 FROM team_member_runs WHERE card_id=?').get(f.child)).toBeUndefined();
});

it.each(['coding', 'review'] as const)('checks a zero-path %s handoff at the follow permit even after deliberate sign-off', role => {
  const f = setup();
  const { projectId, parent, owner, store } = f;
  const { workspaceId, credential } = owner;
  const expectedMemberId = owner.owner.id;
  const apply = (operation: TeamPlanOperation) =>
    teamWorkflowPlans(store, credential, { workspaceId, projectId, expectedMemberId, operation }, true).selected!;
  const mutation = () => ({ mutationId: randomUUID(), confirmed: true as const });
  const columnId = store.card(parent).columnId;
  const card = { cardId: parent, revision: 0 };
  const draft = apply({ ...mutation(), action: 'save', previous: null, plan: { name: 'Source route', tasks: [{
    id: randomUUID(), title: 'Source', description: 'Plan', after: [], steps: [{ columnId, role, instruction: 'Check the quantity', requireApproval: true }],
  }] } });
  const route = apply({ ...mutation(), action: 'apply', source: draft, bindings: [card], columnId });
  apply({ ...mutation(), action: 'advance', source: route, step: 0, card });
  const binding = selectedWorkerStep(store.db, workspaceId, projectId, expectedMemberId, parent, 0)!;
  const { source, reserve } = f.arm(workflowStepDigest(binding));
  f.message(source);
  reportTeamMemberRun(store, { ...source, state: 'succeeded', exitCode: 0, changedPaths: [] });
  const current = apply({ action: 'read', select: route.id });
  apply({ ...mutation(), action: 'confirm', source: current, card, step: 1, stepRevision: current.cards[0]!.progress!.revision,
    ...(role === 'coding' && { acceptedUnchanged: true as const }) });
  if (role === 'review') {
    expect(f.inspect()?.phase).toBe('ready');
    expect(f.call(reserve).status?.phase).toBe('reserved');
  } else {
    expect(f.inspect()?.phase).toBe('stale');
    expect(() => f.call(reserve)).toThrow();
  }
});
