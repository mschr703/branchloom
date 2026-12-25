import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished, vi } from 'vitest';
import { StudioStore } from '../../src/main/store';
import { basisResumeRestrictions, reserveBasisAdvance, settleBasisAdvance } from '../../src/main/worktree-basis-receipts';
import { directSessionReviewGate, markDirectSessionForReview, recordGitCaptureSettled, recordProcessExited } from '../../src/main/session-finalization';
import { directAutoReviewOutcome, reserveDirectAutoReview, setDirectReviewRoute, settleDirectAutoReview } from '../../src/main/direct-auto-review';
import { recordSessionLaunch } from '../../src/main/session-evidence';
import { approveCardDependency, cardRunGate, reserveCardSession, setCardRunDependencies } from '../../src/main/parallel-runs';
import { applyWorkflowPlan, saveWorkflowPlan } from '../../src/main/workflow-plan';
import { WorkflowEngine } from '../../src/main/workflows';
import { SessionRunner } from '../../src/main/cli';
import { attestIntegrationReview, integrationEvidence } from '../../src/main/integration-evidence';
import { approveIntegration, currentPreparedIntegration, enqueueIntegration, prepareIntegration } from '../../src/main/integration-queue';
import { BASIS_PICKER_UNAVAILABLE, BASIS_RESUME_STALE, BASIS_RESUME_UNCERTAIN } from '../../src/shared/worktree-basis';

const calls = vi.hoisted(() => ({ spawn: vi.fn(() => ({
  onExit() {}, onData() {}, write() {}, resize() {}, kill() {}, cols: 100, rows: 30,
})), open: vi.fn(), review: vi.fn() }));
vi.mock('node-pty', () => ({ spawn: calls.spawn }));
vi.mock('../../src/main/git-worktree', async original => ({
  ...await original<typeof import('../../src/main/git-worktree')>(),
  ensureCardWorktree: calls.open, reviewCardWorktree: calls.review, repositoryKey: () => 'repo', worktreeRepositoryKey: () => 'repo',
  lookAtCard: () => ({ review: calls.review(), project: { commonDir: tmpdir() }, open: [] }),
  mergeCardWorktree: () => { throw Error('A stale receipt must not reach Git'); },
}));

const before = 'a'.repeat(40), after = 'b'.repeat(40);
function setup() {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-basis-gates-'));
  const store = new StudioStore(join(root, 'test.sqlite'));
  const projectId = store.createProject({ name: 'Local', path: root }).id;
  const [todo, working, review] = store.snapshot(projectId).columns;
  const card = store.createCard({ projectId, title: 'Source', columnId: todo!.id });
  const next = store.createCard({ projectId, title: 'Next', columnId: todo!.id });
  const agent = store.saveAgent({ name: 'Synthetic', kind: 'codex', command: process.execPath, args: [], model: null, enabled: true });
  const record = store.saveCardWorktree({ path: root, sourceRoot: root, branch: 'test', cardId: card.id, projectId });
  calls.open.mockReturnValue({ path: root, cwd: root, branch: 'test' });
  calls.review.mockReturnValue({ cardId: card.id, path: root, targetPath: root, sourceHead: after, targetHead: before,
    sourceStatus: [], targetStatus: [], overlap: [], ahead: 1, behind: 0, targetBranch: 'main', blockers: [], canFastForward: true,
    previewToken: 'c'.repeat(64) });
  const start = (codexThreadId?: string) => reserveCardSession(store, { cardId: card.id, agentId: agent.id,
    worktreePath: root, codexThreadId });
  const finish = (id: string) => {
    recordSessionLaunch(store, { sessionId: id, agentName: agent.name, agentKind: 'codex', mode: 'one-shot',
      configuredModel: null, configuredEffort: null, profileArgumentCount: 0, sources: [], promptDelivery: 'none',
      git: { scope: 'card-worktree', head: before, dirty: false, checkedAt: new Date().toISOString() } });
    store.finishSession(id, 'exited', 0);
    recordProcessExited(store, id, 0);
    recordGitCaptureSettled(store, id, true);
    return store.session(id);
  };
  const advance = (confirmed = true) => {
    const id = randomUUID();
    reserveBasisAdvance(store.db, record, before, after, id);
    if (confirmed) settleBasisAdvance(store.db, id, true);
    return id;
  };
  onTestFinished(() => {
    calls.spawn.mockClear(); calls.open.mockReset(); calls.review.mockReset();
    store.close();
    rmSync(root, { recursive: true, force: true, maxRetries: 3 });
  });
  return { store, card, next, agent, projectId, working: working!, review: review!, start, finish, advance };
}

it.each([true, false])('blocks both direct review paths for a superseded run, including incomplete receipts (%s)', confirmed => {
  const f = setup();
  setDirectReviewRoute(f.store, { projectId: f.projectId, enabled: true, targetColumnId: f.review.id, expectedRevision: 0 });
  const row = f.start();
  reserveDirectAutoReview(f.store, row.id);
  f.finish(row.id);
  const gate = directSessionReviewGate(f.store, row.id);
  expect(gate.eligible).toBe(true);
  f.advance(confirmed);
  const expected = confirmed ? BASIS_RESUME_STALE : BASIS_RESUME_UNCERTAIN;
  expect(directSessionReviewGate(f.store, row.id)).toMatchObject({ eligible: false, reason: expected });
  expect(() => markDirectSessionForReview(f.store, { sessionId: row.id, projectId: f.projectId, cardId: f.card.id,
    targetColumnId: f.review.id, expectedCardUpdatedAt: f.card.updatedAt, expectedColumnId: f.card.columnId })).toThrow(expected);
  expect(settleDirectAutoReview(f.store, row.id)).toBeNull();
  expect(directAutoReviewOutcome(f.store, row.id)).toMatchObject({ state: 'skipped', reason: 'git' });
  expect(f.store.card(f.card.id).columnId).toBe(f.card.columnId);
  expect(directSessionReviewGate(f.store, f.finish(f.start().id).id).eligible).toBe(true);
});

it.each([true, false])('allows only exact new Codex conversations in this checkout after an attempt (%s)', confirmed => {
  const f = setup();
  const old = f.finish(f.start(randomUUID()).id);
  f.advance(confirmed);
  const alias = f.finish(f.start(old.codexThreadId!).id);
  const unknown = f.finish(f.start().id);
  const fresh = f.finish(f.start(randomUUID()).id);
  const plain = f.finish(f.store.createSession({ cardId: f.card.id, agentId: f.agent.id }).id);
  const restrictions = basisResumeRestrictions(f.store, [old, alias, unknown, fresh, plain]);
  const stale = confirmed ? 'advanced' : 'inspect';
  expect(restrictions).toEqual({ [old.id]: stale, [alias.id]: stale, [unknown.id]: 'picker', [fresh.id]: 'picker' });
  const runner = new SessionRunner(f.store, () => undefined, () => undefined);
  try {
    expect(() => runner.resumeCodex({ sessionId: alias.id })).toThrow(confirmed ? BASIS_RESUME_STALE : BASIS_RESUME_UNCERTAIN);
    expect(() => runner.resumeCodex({ sessionId: unknown.id })).toThrow(BASIS_PICKER_UNAVAILABLE);
    expect(() => runner.resumeCodex({ sessionId: fresh.id, picker: true })).toThrow(BASIS_PICKER_UNAVAILABLE);
    expect(calls.spawn).not.toHaveBeenCalled();
    const result = runner.resumeCodex({ sessionId: fresh.id });
    expect(result.codexThreadId).toBe(fresh.codexThreadId);
    expect(calls.spawn).toHaveBeenCalledWith(process.execPath, ['resume', fresh.codexThreadId], expect.anything());
  } finally { runner.dispose(); }
});

it('checks the basis again inside the final session reservation and clears a known no-write attempt', () => {
  const f = setup();
  const session = f.finish(f.start(randomUUID()).id);
  const attempt = f.advance(false);
  settleBasisAdvance(f.store.db, attempt, false);
  expect(basisResumeRestrictions(f.store, [session])).toEqual({});
  calls.open.mockImplementationOnce(() => {
    f.advance();
    return { path: session.worktreePath, cwd: session.worktreePath, branch: 'test' };
  });
  const runner = new SessionRunner(f.store, () => undefined, () => undefined);
  try {
    expect(() => runner.resumeCodex({ sessionId: session.id })).toThrow(BASIS_RESUME_STALE);
    expect(calls.spawn).not.toHaveBeenCalled();
    expect(f.store.snapshot(f.projectId).sessions).toHaveLength(1);
  } finally { runner.dispose(); }
});

it('prevents an old integration, retaining its review as history after a fresh run on identical commits', () => {
  const f = setup();
  f.finish(f.start().id);
  enqueueIntegration(f.store, f.card.id);
  expect(prepareIntegration(f.store, f.card.id).state).toBe('ready');
  expect(attestIntegrationReview(f.store, { cardId: f.card.id, confirm: true }).review?.current).toBe(true);
  f.advance();
  expect(() => currentPreparedIntegration(f.store, f.card.id)).toThrow();
  expect(() => approveIntegration(f.store, { cardId: f.card.id, confirm: true })).toThrow('Card changed');
  expect(prepareIntegration(f.store, f.card.id).state).toBe('blocked');
  f.finish(f.start().id);
  expect(prepareIntegration(f.store, f.card.id).state).toBe('ready');
  expect(integrationEvidence(f.store, f.card.id).review?.current).toBe(false);
  expect(attestIntegrationReview(f.store, { cardId: f.card.id, confirm: true }).review?.current).toBe(true);
  // This folder has no repository, so nothing says whether two states were joined. The approval stops at that.
  expect(() => approveIntegration(f.store, { cardId: f.card.id, confirm: true })).toThrow('Git target could not be verified.');
});

it('does not release an ordinary card from a stale workflow result or its previous QA clearance', () => {
  const f = setup();
  setCardRunDependencies(f.store, { cardId: f.next.id, prerequisiteCardIds: [f.card.id] });
  const row = f.finish(f.start().id);
  const id = randomUUID();
  f.store.db.prepare(`INSERT INTO card_qa_reports
    (id,card_id,project_id,requested_url,final_url,started_at,ended_at,status,diagnostics_json,content_revision)
    VALUES (?,?,?,'local','local','2099-01-01','2099-01-01','passed','[]',0)`).run(id, f.card.id, f.projectId);
  const approval = { cardId: f.next.id, qaReportId: id, note: 'Verified in the previous checkout.' };
  expect(approveCardDependency(f.store, approval).canStart).toBe(true);
  const attempt = f.advance(false);
  expect(cardRunGate(f.store, f.next.id).dependency).toMatchObject({ status: 'blocked', reports: [] });
  expect(() => approveCardDependency(f.store, approval)).toThrow(BASIS_RESUME_UNCERTAIN);
  settleBasisAdvance(f.store.db, attempt, false);
  const flow = f.store.createWorkflow({ projectId: f.projectId, cardIds: [f.card.id], name: 'First',
    steps: [{ id: 'work', columnId: f.working.id, agentId: f.agent.id, useWorktree: true, requireApproval: false },
      { id: 'next', columnId: f.review.id, agentId: null, requireApproval: false }] });
  f.store.setWorkflowState(flow.id, 'running');
  f.store.ensureWorkflowProgress(flow.id, 0, [f.card.id]);
  f.store.beginWorkflowCard(flow.id, 0, f.card.id, row.id);
  f.store.finishWorkflowCard(row.id, true);
  f.store.advanceWorkflow(flow.id);
  f.store.setWorkflowState(flow.id, 'paused');
  expect(cardRunGate(f.store, f.next.id).dependency?.status).toBe('workflow');
  f.advance();
  expect(cardRunGate(f.store, f.next.id).canStart).toBe(false);
  const runner = { start: vi.fn() } as unknown as SessionRunner;
  expect(() => new WorkflowEngine(f.store, runner).setState({ id: flow.id, state: 'running' })).toThrow(BASIS_RESUME_STALE);
  expect(f.store.workflowProgress(flow.id, 0)[0]?.state).toBe('complete');
});

it('does not silently reuse worktree QA when an unrelated project conversation is newer', () => {
  const f = setup();
  setCardRunDependencies(f.store, { cardId: f.next.id, prerequisiteCardIds: [f.card.id] });
  f.finish(f.start().id);
  const local = f.finish(f.store.createSession({ cardId: f.card.id, agentId: f.agent.id }).id);
  f.store.db.prepare("UPDATE sessions SET ended_at='2025-01-01' WHERE id=?").run(local.id);
  const report = (when: string) => {
    const id = randomUUID();
    f.store.db.prepare(`INSERT INTO card_qa_reports
      (id,card_id,project_id,requested_url,final_url,started_at,ended_at,status,diagnostics_json,content_revision)
      VALUES (?,?,?,'local','local',?,?,'passed','[]',0)`).run(id, f.card.id, f.projectId, when, when);
    return { cardId: f.next.id, qaReportId: id, note: 'Verified in the selected checkout.' };
  };
  const old = report('2025-01-02');
  expect(approveCardDependency(f.store, old).canStart).toBe(true);
  f.advance();
  expect(cardRunGate(f.store, f.next.id).dependency).toMatchObject({ status: 'blocked', reports: [] });
  expect(() => approveCardDependency(f.store, old)).toThrow('QA-Bericht');
  expect(approveCardDependency(f.store, report('2099-01-01')).canStart).toBe(true);
});

it('preserves the historical plan result but blocks the following card before a new launch or column change', () => {
  const f = setup();
  const tasks = [f.card, f.next].map((item, index) => ({ id: item.id, title: item.title, after: index ? [f.card.id] : [],
    description: '', steps: [{ columnId: f.working.id, role: null, instruction: '', requireApproval: false,
      ...(!index && { agentId: f.agent.id, useWorktree: true }) }] }));
  const saved = saveWorkflowPlan(f.store, { projectId: f.projectId, previous: null, plan: { name: 'Review', tasks } });
  applyWorkflowPlan(f.store, { ...saved, requestId: 'run', bindings: [f.card, f.next].map(card => ({ taskId: card.id, card })) });
  const workflows = f.store.snapshot(f.projectId).workflows;
  const first = workflows.find(flow => flow.cardIds[0] === f.card.id)!;
  const next = workflows.find(flow => flow.cardIds[0] === f.next.id)!;
  f.store.setWorkflowState(first.id, 'running');
  f.store.ensureWorkflowProgress(first.id, 0, [f.card.id]);
  const session = f.start();
  f.store.beginWorkflowCard(first.id, 0, f.card.id, session.id);
  f.finish(session.id);
  f.store.finishWorkflowCard(session.id, true);
  f.store.advanceWorkflow(first.id);
  f.store.setWorkflowState(first.id, 'done');
  f.advance();
  expect(() => reserveCardSession(f.store, { cardId: f.next.id, agentId: f.agent.id })).toThrow(BASIS_RESUME_STALE);
  const engine = new WorkflowEngine(f.store, { start: vi.fn() } as unknown as SessionRunner);
  expect(cardRunGate(f.store, f.next.id).canStart).toBe(false);
  expect(() => engine.setState({ id: next.id, state: 'running' })).toThrow(BASIS_RESUME_STALE);
  expect(f.store.card(f.next.id).columnId).toBe(f.next.columnId);
  expect(f.store.workflow(first.id).state).toBe('done');
});
