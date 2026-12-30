import { randomUUID } from 'node:crypto';
import { expect, it } from 'vitest';
import { insertManualRunDependency } from '../../src/main/parallel-runs';
import { withdrawnInput } from './input-renewal-fixture';
import { hasSupersededInput } from '../../src/main/team-run-handoff';
import { teamWorkflowPlans } from '../../src/main/team-workflow-plan';
import { changeTeamAgentBase, setTeamProjectAccess } from '../../src/main/team-workspace';
import type { TeamPlanOperation } from '../../src/shared/team-workflow-plan';
import { hostedProject } from './agent-context-fixture';

const mutation = () => ({ mutationId: randomUUID(), confirmed: true as const });

/** An applied plan, a worker selected by its step digest, then the actual shared
 * receipt. The HTTP coordinator, like the hosted service, never opens a Git repo. */
async function applied(move: boolean, options: { reviewer?: 'admin'; secondStep?: boolean; manualFirst?: boolean; keepGrant?: boolean } = {}) {
  const f = await hostedProject('a'.repeat(40), undefined, 'corrections');
  const { projectId, owner } = f;
  const cols = f.store.snapshot(projectId).columns.filter(item => !item.autoStart);
  const columnId = cols[0]!.id, target = cols[move ? 1 : 0]!.id;
  const task = (title: string, ...after: string[]) => ({ id: randomUUID(), title, description: 'Shared brief', after,
    steps: [{ columnId: after.length ? target : columnId, role: 'coding' as 'coding' | null, requireApproval: true, instruction: 'Check the route' }] });
  const first = task('Prepare'), left = task('Left', first.id);
  if (options.secondStep) left.steps.push({ ...left.steps[0]!, instruction: 'Check the map' });
  if (options.manualFirst) left.steps[0] = { ...left.steps[0]!, role: null, requireApproval: false };
  const operate = (operation: TeamPlanOperation) =>
    teamWorkflowPlans(f.store, owner.credential, { ...f.scope(), operation }, true).selected!;
  const source = operate({ action: 'save', ...mutation(), previous: null, plan: { name: 'Release route',
    tasks: [first, left, task('Right', first.id)] } });
  const plan = operate({ action: 'apply', ...mutation(), source, columnId, bindings: [null, null, null] });
  const parent = plan.cards[0]!.cardId, child = plan.cards[1]!.cardId, sibling = plan.cards[2]!.cardId;
  const read = () => operate({ action: 'read', select: plan.id });
  const step = (index: number, action: 'advance' | 'confirm' | 'restart', actor = owner) => {
    const source = read(), item = source.cards[index]!;
    return teamWorkflowPlans(f.store, actor.credential, { ...f.scope(actor), operation: {
      action, ...mutation(), source: { id: source.id, revision: source.revision },
      step: item.step, stepRevision: item.progress!.revision, card: { cardId: item.cardId, revision: f.revision(item.cardId) } } }, true).selected!;
  };
  step(0, 'advance');
  const input = await withdrawnInput(f, parent, child, () => step(0, 'confirm', options.reviewer ? f.admin : owner), options.keepGrant);
  return { ...input, f, read, step, parent, child, sibling, target };
}

it.each([true, false])('keeps renewed QA only for the chosen workflow step, move=%s', async move => {
  const { f, child, parent, sibling, gate, board, grant, inspect, approve, review, release, reserve, finish, step, target } = await applied(move);
  expect(gate().dependencies[0]).toMatchObject({ status: 'blocked', source: 'plan', withdrawn: true });
  await expect(inspect()).rejects.toThrow();
  await review();
  const proof = await inspect();
  expect(proof).toMatchObject({ revision: 2, paths: ['src/route.ts'] });
  await expect(approve(proof.token, sibling)).rejects.toThrow();
  await expect(f.client().releaseTeamCards(release())).rejects.toThrow();
  expect(() => step(1, 'advance')).toThrow();
  await expect(approve(proof.token)).resolves.toMatchObject({ free: [] });
  await f.restart('project');
  expect(board().dependencies[0]).toMatchObject({ source: 'plan', status: 'approved', runId: null });
  expect(board().canStart).toBe(true);
  expect(gate().canStart).toBe(false);
  await expect(reserve(child)).rejects.toThrow();
  expect(step(1, 'advance').cards[1]?.progress).toMatchObject({ state: 'selected', columnId: target });
  expect(gate().canStart).toBe(true);
  expect(gate(sibling).canStart).toBe(false);
  const { run } = await finish(child);
  expect(run.task?.predecessors?.find(p => p.cardId === parent)).toMatchObject({ done: 'confirmed', git: null,
    reviewed: { revision: 2, paths: ['src/route.ts'] } });
  expect(hasSupersededInput(f.store.db, run.id)).toBe(false);
  step(1, 'confirm');
  grant(false);
  grant(true);
  expect(gate().canStart).toBe(false);
  expect(hasSupersededInput(f.store.db, run.id)).toBe(true);
  await expect(approve(proof.token)).rejects.toThrow();
});

it('does not reuse a preview after access changes, a restarted step or removal of the source workflow', async () => {
  const { f, read, step, grant, inspect, approve, review, gate, board } = await applied(true);
  await review();
  const first = await inspect();
  grant(false);
  grant(true);
  await expect(approve(first.token)).rejects.toThrow();
  await review();
  const next = await inspect();
  await approve(next.token);
  step(1, 'advance');
  step(1, 'restart');
  expect(board().canStart).toBe(false);
  await expect(approve(next.token)).rejects.toThrow();
  const latest = await inspect();
  await approve(latest.token);
  expect(board().canStart).toBe(true);
  const source = read();
  teamWorkflowPlans(f.store, f.owner.credential, { ...f.scope(), operation: {
    action: 'archive', ...mutation(), source: { id: source.id, revision: source.revision } } }, true);
  expect(gate().canStart).toBe(false);
  await expect(inspect()).rejects.toThrow();
  await expect(approve(latest.token)).rejects.toThrow();
});

it('cannot carry the first approval to a second step in the same column', async () => {
  const { child, gate, inspect, approve, review, finish, reserve, step } = await applied(false, { secondStep: true });
  await review();
  const first = await inspect();
  await approve(first.token);
  step(1, 'advance');
  await finish(child);
  step(1, 'confirm');
  step(1, 'advance');
  expect(gate().canStart).toBe(false);
  await expect(reserve(child)).rejects.toThrow();
  await expect(approve(first.token)).rejects.toThrow();
  const next = await inspect();
  await expect(approve(next.token)).resolves.toMatchObject({ free: [child] });
  await finish(child);
});

it('expires fresh QA when the person who confirmed the prior step loses and regains access', async () => {
  const { f, review, inspect, approve, board } = await applied(false, { reviewer: 'admin' });
  await review();
  const proof = await inspect();
  await approve(proof.token);
  expect(board().canStart).toBe(true);
  const access = (value: 'read' | 'edit') =>
    setTeamProjectAccess(f.store.db, f.owner.credential, f.projectId, f.admin.id, value);
  access('read');
  expect(board().canStart).toBe(false);
  access('edit');
  expect(board().canStart).toBe(false);
  await expect(approve(proof.token)).rejects.toThrow();
  await expect(inspect()).rejects.toThrow();
  await review();
  await approve((await inspect()).token);
  expect(board().canStart).toBe(true);
});

it('cannot advance on a new announcement of the exact same commit', async () => {
  const { f, review, inspect, approve, board, step } = await applied(true);
  await review();
  const proof = await inspect();
  await approve(proof.token);
  expect(board().canStart).toBe(true);
  changeTeamAgentBase(f.store, f.owner.credential, f.projectId, true,
    { kind: 'commit', expectedRevision: proof.revision, commit: proof.commit });
  expect(board().canStart).toBe(false);
  await expect(approve(proof.token)).rejects.toThrow();
  expect(() => step(1, 'advance')).toThrow();
});

it.each([true, false])('requires a new first step run after reapproval, confirmed=%s', async confirmed => {
  const { f, child, read, inspect, approve, review, finish, step, grant } = await applied(false, { secondStep: true });
  await review();
  const first = await inspect();
  await approve(first.token);
  step(1, 'advance');
  const { run } = await finish(child);
  if (confirmed) step(1, 'confirm');
  grant(false);
  grant(true);
  await expect(approve(first.token)).rejects.toThrow();
  await review();
  await approve((await inspect()).token);
  await f.restart('project');
  expect(hasSupersededInput(f.store.db, run.id)).toBe(true);
  expect(read().cards[1]).toMatchObject({ step: 1, progress: { state: 'selected', needsRun: true } });
  expect(() => step(1, 'advance')).toThrow();
  expect(() => step(1, 'confirm')).toThrow();
  const next = await finish(child);
  expect(hasSupersededInput(f.store.db, next.run.id)).toBe(false);
  step(1, 'confirm');
  expect(step(1, 'advance').cards[1]).toMatchObject({ step: 2, progress: { state: 'selected', needsRun: true } });
});

it.each([false, true])('accepts a reviewed input for a human first step only, move=%s', async move => {
  const { f, child, gate, board, inspect, approve, review, finish, reserve, step, read, grant } =
    await applied(move, { secondStep: true, manualFirst: true });
  await review();
  const first = await inspect();
  await expect(approve(first.token)).resolves.toMatchObject({ free: [] });
  expect(board().canStart).toBe(true);
  await expect(reserve(child)).rejects.toThrow();
  step(1, 'advance');
  expect(gate().canStart).toBe(false);
  await expect(reserve(child)).rejects.toThrow();
  step(1, 'confirm');
  grant(false);
  grant(true);
  await f.restart('project');
  await expect(approve(first.token)).rejects.toThrow();
  await review();
  const fresh = await inspect();
  await expect(approve(fresh.token)).resolves.toMatchObject({ free: [] });
  expect(read().cards[1]).toMatchObject({ step: 1, progress: { state: 'selected', needsRun: false } });
  expect(() => step(1, 'advance')).toThrow();
  step(1, 'confirm');
  await expect(reserve(child)).rejects.toThrow();
  step(1, 'advance');
  await expect(approve(fresh.token)).rejects.toThrow();
  await expect(reserve(child)).rejects.toThrow();
  await expect(approve((await inspect()).token)).resolves.toMatchObject({ free: [child] });
  const result = await finish(child);
  expect(hasSupersededInput(f.store.db, result.run.id)).toBe(false);
  step(1, 'confirm');
});

it.each(['project', 'account'] as const)('does not restore a human confirmation after the confirming admin regains %s access', async reason => {
  const { f, review, inspect, approve, read, step, reserve, child } =
    await applied(false, { secondStep: true, manualFirst: true });
  const access = (enabled: boolean) => {
    if (reason === 'project') setTeamProjectAccess(f.store.db, f.owner.credential, f.projectId, f.admin.id, enabled ? 'edit' : 'read');
    else expect(f.store.db.prepare('UPDATE hosted_accounts SET disabled_at=? WHERE id=(SELECT hosted_account_id FROM team_members WHERE id=?)')
      .run(enabled ? null : new Date().toISOString(), f.admin.id).changes).toBe(1);
  };
  // The owner confirmed the producer, signed the QA and approved the input.
  // A different person signed only the human step of the consumer.
  await review();
  await approve((await inspect()).token);
  step(1, 'advance');
  step(1, 'confirm', f.admin);
  access(true); // An explicit grant with the same effective access is harmless.
  expect(read().cards[1]?.progress?.state).toBe('confirmed');
  access(false);
  access(true);
  await f.restart('project');
  expect(() => step(1, 'advance')).toThrow();
  expect(read().cards[1]?.progress?.state).toBe('selected');
  await expect(reserve(child)).rejects.toThrow();
  // Do not discard the owner's independent QA or the replacement confirmation.
  step(1, 'confirm');
  access(false);
  access(true);
  expect(step(1, 'advance').cards[1]).toMatchObject({ step: 2, progress: { state: 'selected', needsRun: true } });
  await expect(reserve(child)).rejects.toThrow();
});

it.each([
  { manual: false, confirmed: false }, { manual: false, confirmed: true }, { manual: true, confirmed: true },
])('requires the current step again after the first withdrawal, manual=$manual confirmed=$confirmed', async ({ manual, confirmed }) => {
  const { f, child, gate, inspect, approve, review, finish, step, grant, read } =
    await applied(false, { secondStep: true, manualFirst: manual, keepGrant: true });
  step(1, 'advance');
  const previous = !manual ? await finish(child) : undefined;
  if (confirmed) step(1, 'confirm');
  grant(false);
  grant(true);
  await f.restart('project');
  expect(gate().canStart).toBe(false);
  await review();
  await approve((await inspect()).token);
  if (previous) expect(hasSupersededInput(f.store.db, previous.run.id)).toBe(true);
  expect(read().cards[1]).toMatchObject({ step: 1, progress: { state: 'selected', needsRun: !manual } });
  expect(read().cards[2]).toMatchObject({ step: 0, progress: { state: 'waiting' } });
  expect(() => step(1, 'advance')).toThrow();
  if (!manual) {
    expect(() => step(1, 'confirm')).toThrow();
    await finish(child);
  }
  step(1, 'confirm');
  expect(step(1, 'advance').cards[1]).toMatchObject({ step: 2, progress: { state: 'selected', needsRun: true } });
  expect(gate().canStart).toBe(false);
});

it.each(['project', 'account', 'default'] as const)('does not restore the original human step when an admin regains %s access', async reason => {
  const { f, read, step } = await applied(false, { secondStep: true, manualFirst: true, keepGrant: true });
  if (reason === 'default') {
    setTeamProjectAccess(f.store.db, f.owner.credential, f.projectId, f.developer.id, 'edit');
    setTeamProjectAccess(f.store.db, f.owner.credential, f.projectId, f.admin.id, null);
  }
  const access = (enabled: boolean) => {
    if (reason === 'default') {
      f.store.db.prepare(`INSERT INTO team_project_defaults(project_id,access) VALUES (?,?)
        ON CONFLICT(project_id) DO UPDATE SET access=excluded.access`).run(f.projectId, enabled ? 'edit' : 'read');
      return;
    }
    if (reason === 'project') setTeamProjectAccess(f.store.db, f.owner.credential, f.projectId, f.admin.id, enabled ? 'edit' : 'read');
    else expect(f.store.db.prepare('UPDATE hosted_accounts SET disabled_at=? WHERE id=(SELECT hosted_account_id FROM team_members WHERE id=?)')
      .run(enabled ? null : new Date().toISOString(), f.admin.id).changes).toBe(1);
  };
  step(1, 'advance');
  step(1, 'confirm', f.admin);
  access(false);
  access(true);
  await f.restart('project');
  expect(() => step(1, 'advance')).toThrow();
  expect(read().cards[1]?.progress?.state).toBe('selected');
  step(1, 'confirm');
  expect(step(1, 'advance').cards[1]?.step).toBe(2);
});

it('does not advertise a start through an unrelated hand approval before step selection', async () => {
  const { f, review, inspect, approve, board, gate, child, step } = await applied(false);
  const other = f.create('Check the timetable');
  f.store.setCardCompleted({ id: other, completed: true });
  insertManualRunDependency(f.store, child, other);
  await review();
  await approve((await inspect()).token);
  expect(board().canStart).toBe(false);
  await expect(f.client().releaseTeamCards({ ...f.target(f.owner, other), cardIds: [child], released: true }))
    .resolves.toMatchObject({ free: [] });
  expect(board().canStart).toBe(true);
  expect(gate().canStart).toBe(false);
  step(1, 'advance');
  expect(gate().canStart).toBe(true);
});
