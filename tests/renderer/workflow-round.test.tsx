// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, onTestFinished, vi } from 'vitest';
import { BoardView } from '../../src/renderer/components/BoardView';
import { WorkflowPlanLibrary } from '../../src/renderer/components/WorkflowPlanLibrary';
import type { ProjectSnapshot, Workflow } from '../../src/shared/types';
import type { WorkflowRoundResults } from '../../src/shared/workflow-round-results';
import type { WorkflowRoundLimits } from '../../src/shared/workflow-round';

vi.mock('../../src/renderer/components/CardPanel', () => ({
  CardPanel: ({ card, focusWorktree, onClose }: {
    card: { id: string }; focusWorktree?: { target: string; token: number }; onClose(): void;
  }) => <button className="fixture-drawer" onClick={onClose}>{card.id}/{focusWorktree?.target}/{focusWorktree?.token}</button>,
}));

function setup() {
  const projectId = 'local';
  const time = '2026-03-01T10:00:00Z';
  const columns = [{ projectId, id: 'todo', name: 'To Do', autoStart: false, position: 0, agentId: null, model: null, effort: null }];
  const agent = { id: 'dev', role: 'coding' as const, name: 'Dev', kind: 'codex' as const, enabled: true, model: null,
    command: 'sample', args: ['private-arg'] };
  const flow = (id: string): Workflow => ({
    id, projectId, name: 'Example', cardIds: [id], state: 'draft', currentStep: 0, updatedAt: time, createdAt: time,
    steps: [{ id: 'first', columnId: 'todo', agentId: agent.id, requireApproval: true }],
    plan: { runId: 'run', after: [], instructions: ['Build'], task: id, name: 'Game' },
  });
  const snapshot: ProjectSnapshot = {
    project: { id: projectId, name: 'Atlas', path: 'example', createdAt: time }, columns, agents: [agent],
    cards: [], queue: { projectId, state: 'off', templateWorkflowId: null, activeWorkflowId: null, pauseReason: null, completedCount: 0, updatedAt: null },
    runPause: { projectId, state: 'active', requestedAt: null, running: [] }, sessions: [], workflows: [flow('logic'), flow('hud')], notes: [],
  };
  const host = document.createElement('main');
  document.body.append(host);
  const root = createRoot(host);
  const workflowRound = vi.fn(async (request: { action: string; limits: WorkflowRoundLimits }) =>
    request.action === 'preview' ? { token: 'proof', path: 'project', name: 'Game', limits: request.limits, tasks: [
      { workflowId: 'logic', cardId: 'logic', title: 'Game logic', description: 'Validate jump', after: [],
        boundary: request.limits.approveSteps ? null : 'approval',
        steps: request.limits.approveSteps ? [{ stage: 'Build', instruction: 'Check the collision', useWorktree: true, requireApproval: true,
          profile: { name: 'Dev', kind: 'codex', role: 'coding', effort: 'xhigh', argumentCount: 1, access: 'full', editMetadata: true } }] : [] },
    ] } : null);
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('studio', { workflowPlans: vi.fn().mockResolvedValue([]), workflowRound });
  onTestFinished(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); });
  const openCard = vi.fn(), openSession = vi.fn(), openWorktree = vi.fn(), onQuestion = vi.fn();
  const render = () => act(async () => root.render(<WorkflowPlanLibrary language="en" snapshot={snapshot}
    onOpenCard={openCard} onQuestion={onQuestion} onOpenSession={openSession} onOpenWorktree={openWorktree}
    mutate={fn => fn()} pauseCopy={() => ({ action: 'Allow', description: 'Confirm' })} />));
  const button = (name: string) => Array.from(host.querySelectorAll('button')).find(item => item.textContent?.trim() === name);
  const click = (name: string) => act(async () => button(name)!.click());
  const board = (token: number, worktree: 'basis' | 'integration' | 'adopt') => act(async () => root.render(
    <BoardView snapshot={snapshot} mutate={action => action()} openCard={{ id: 'logic', token, worktree }} />));
  return { host, snapshot, workflowRound, render, click, button, openCard, onQuestion, openSession, openWorktree, board };
}

it('keeps approval off, reviews rights explicitly, and invalidates confirmation on every scope change', async () => {
  const f = setup();
  await f.render();
  await f.click('Plan a round');
  expect(f.workflowRound).not.toHaveBeenCalled();
  await f.click('Review scope');
  expect(f.workflowRound.mock.calls[0]![0].limits).toMatchObject({ approveSteps: false, continueIndependent: false });
  expect(f.button('Start this round')?.disabled).toBe(true);
  const checkboxes = f.host.querySelectorAll<HTMLInputElement>('.wf-round input[type="checkbox"]');
  await act(async () => checkboxes[0]!.click());
  expect(f.button('Start this round')).toBeUndefined();
  await f.click('Review scope');
  expect(f.host.textContent).toContain('Full access');
  expect(f.host.textContent).toContain('Extra high');
  expect(f.host.textContent).toContain('Check the collision');
  expect(f.host.textContent).not.toContain('private-arg');
  await act(async () => checkboxes[1]!.click());
  expect(f.button('Start this round')).toBeUndefined();
  await f.click('Review scope');
  await f.click('Start this round');
  expect(f.workflowRound).toHaveBeenLastCalledWith({
    action: 'start', token: 'proof', projectId: 'local', runId: 'run', confirmed: true,
  });
});

it('reviews only the interrupted activation and requires an explicit confirmation with fixed limits', async () => {
  const f = setup();
  const at = new Date().toISOString();
  const limits = { maxStarts: 4, approveSteps: true, continueIndependent: true, endAt: new Date(Date.now() + 60_000).toISOString() };
  f.snapshot.workflowRound = {
    id: 'interrupted', runId: 'run', startedAt: at, endedAt: at, reason: 'restart', limits, canReviewRemaining: true,
    attempts: [{ workflowId: 'hud', stepIndex: 0, startedAt: at, sessionId: 'previous', approved: true, completed: null }],
  };
  f.snapshot.workflows[1]!.state = 'paused';
  const preview = await f.workflowRound({ action: 'preview', limits: { ...limits, maxStarts: 3 } });
  f.workflowRound.mockClear().mockResolvedValueOnce(preview);
  await f.render();
  expect(f.workflowRound).not.toHaveBeenCalled();
  await f.click('Review remaining work');
  expect(f.workflowRound).toHaveBeenCalledTimes(1);
  expect(f.workflowRound).toHaveBeenCalledWith({ action: 'remaining', projectId: 'local', runId: 'run', activationId: 'interrupted' });
  expect(f.host.querySelector('.wf-round input')).toBeNull();
  expect(f.host.textContent).toContain('Launch attempts ≤ 3');
  expect(f.host.textContent).toContain('Full access');
  expect(f.host.textContent).toContain('Approve marked agent steps');
  expect(f.host.textContent).toContain('Continue independent branches');
  await f.click('Approve and start remaining work');
  expect(f.workflowRound).toHaveBeenLastCalledWith({
    action: 'start', token: 'proof', projectId: 'local', runId: 'run', confirmed: true,
  });
  f.snapshot.workflowRound = { ...f.snapshot.workflowRound, id: 'new', canReviewRemaining: undefined };
  await f.render();
  expect(f.button('Review remaining work')).toBeUndefined();
  expect(f.button('Plan a round')).toBeDefined();
});

it('shows actual receipts and sends a scoped stop without allowing a competing manual launch', async () => {
  const f = setup();
  f.snapshot.workflowRound = {
    id: 'activation', runId: 'run', startedAt: new Date().toISOString(), endedAt: null, reason: null,
    limits: { maxStarts: 4, approveSteps: true, continueIndependent: false, endAt: new Date(Date.now() + 60_000).toISOString() },
    attempts: [{ workflowId: 'logic', stepIndex: 0, startedAt: new Date().toISOString(), sessionId: 'session-code', approved: true, completed: true }],
  };
  await f.render();
  expect(f.host.textContent).toContain('1 / 4');
  expect(f.host.textContent).toContain('#session-');
  expect(f.button('Start')?.disabled).toBe(true);
  expect(f.button('Plan a round')).toBeUndefined();
  await f.click('Stop further launches');
  expect(f.workflowRound).toHaveBeenCalledWith({ action: 'stop', projectId: 'local', runId: 'run', activationId: 'activation' });
});

function ended() {
  const f = setup();
  const [logic, hud] = f.snapshot.workflows;
  logic!.state = 'done';
  logic!.currentStep = 1;
  hud!.state = 'paused';
  hud!.plan!.after = ['logic'];
  hud!.startError = { message: 'Inspect the logic checkout', at: hud!.createdAt };
  f.snapshot.cards = f.snapshot.workflows.map((flow, position) => ({
    id: flow.id, title: 'Card ' + flow.id, projectId: 'local', columnId: 'todo', description: '', priority: 'none',
    labels: [], wireframeRequired: false, position, createdAt: flow.createdAt, updatedAt: flow.updatedAt, archivedAt: null, assigneeMemberId: null,
  }));
  f.snapshot.workflows.unshift({ ...logic!, id: 'alternate', plan: { ...logic!.plan!, runId: 'other', task: 'other task' } });
  const activated = { id: 'recent', startedAt: logic!.createdAt, endedAt: hud!.updatedAt, runId: 'run', reason: 'blocked' as const };
  const attempt = { stepIndex: 0, sessionId: 'older-session', startedAt: logic!.createdAt, approved: true };
  f.snapshot.workflowRound = { ...activated, limits: null, attempts: [{ ...attempt, workflowId: 'logic', completed: true }] };
  const report: WorkflowRoundResults = {
    projectId: 'local', ...activated, newerId: null, olderId: 'previous',
    tasks: [
      { workflowId: 'logic', cardId: 'logic', currentIssue: null, hasWorktree: true, savedIntegration: 'review',
        attempts: [{ ...attempt, outcome: 'completed' }] },
      { workflowId: 'hud', cardId: 'hud', currentIssue: null, hasWorktree: false, savedIntegration: null, attempts: [] },
    ],
  };
  const read = vi.fn().mockResolvedValue(report);
  const review = vi.fn().mockResolvedValue({ cardId: 'logic', sourceStatus: [], targetStatus: [], overlap: [], targetBranch: 'main',
    ahead: 1, behind: 0, path: 'private-path', previewToken: 'private-proof' });
  vi.stubGlobal('studio', { ...window.studio, workflowRoundResults: read, reviewCardWorktree: review });
  return { ...f, report, read, review, logic: logic!, hud: hud! };
}

it('restores the latest round, inspects the actual attempt or blocked join and only reads Git on request', async () => {
  const f = ended();
  await f.render();
  expect(f.host.querySelector<HTMLSelectElement>('.wf-plan-view select')?.value).toBe('run');
  expect(f.read).not.toHaveBeenCalled();
  await f.click('Round results');
  await f.render();
  expect(f.read).toHaveBeenCalledTimes(1);
  expect(f.read).toHaveBeenCalledWith({ projectId: 'local', runId: 'run' });
  const panel = f.host.querySelector('.wf-round-results')!;
  expect(panel.textContent).toContain('No launch attempted in this round');
  expect(panel.textContent).toContain('Inspect the logic checkout');
  expect(panel.textContent).toContain('Saved card integration · Review diff');
  expect(f.review).not.toHaveBeenCalled();
  await f.click('Open session · #older-se');
  expect(f.openSession).toHaveBeenCalledWith('older-session');
  await f.click('Card logic');
  expect(f.openCard).toHaveBeenCalledWith('logic');
  await f.click('Inspect task');
  expect(f.host.querySelector('.wf-plan-split > .wf-plan-inspector > strong')?.textContent).toBe('logic');
  await f.click('Check Git status');
  expect(f.review).toHaveBeenCalledWith('logic');
  expect(panel.textContent).toContain('Commits are missing from the project.');
  expect(panel.textContent).not.toContain('private-');
  await f.click('Open integration');
  await f.click('Open checkout review');
  expect(f.openWorktree.mock.calls).toEqual([['logic', 'integration'], ['logic', 'basis']]);
  expect(f.workflowRound).not.toHaveBeenCalled();
});

it('distinguishes the tested copy from current progress and rejects out-of-plan report cards', async () => {
  const f = ended();
  f.report.limits = { endAt: f.report.endedAt, maxStarts: 3, approveSteps: false, continueIndependent: true };
  f.report.unanswered = 2;
  f.report.trial = { resultHead: 'b'.repeat(40), testedAt: f.report.endedAt, cardIds: ['logic'] };
  await f.render();
  await f.click('Round results');
  const panel = f.host.querySelector('.wf-round-results')!;
  expect(panel.textContent).toContain('Launch attempts 1 / 3');
  expect(panel.textContent).toContain('Questions with no confirmed answer · 2');
  expect(panel.textContent).toContain('Independent branches may continue');
  expect(panel.textContent).toContain('#bbbbbbbbbb');
  expect(panel.textContent).toContain('The current project may differ');
  f.read.mockResolvedValueOnce({ ...f.report, trial: { ...f.report.trial, cardIds: ['other'] } });
  await f.click('Refresh');
  expect(panel.querySelector('[role=alert]')).toBeTruthy();
  expect(panel.textContent).not.toContain('#bbbbbbbbbb');
  expect(f.review).not.toHaveBeenCalled();
  expect(f.workflowRound).not.toHaveBeenCalled();
});

it('opens the exact question, keeps the handoff tied to its step and distinguishes older and undelivered questions', async () => {
  const f = ended();
  const row = f.report.tasks[0]!;
  row.hasWorktree = false;
  row.savedIntegration = null;
  const attempt = row.attempts[0]!;
  attempt.questions = [
    { id: 'door', text: 'Door width?', inbox: true, answered: false },
    { id: 'old', text: 'Use centimeters?', inbox: false, answered: true },
  ];
  attempt.assumptions = ['Two platforms.'];
  f.report.unanswered = 2;
  await f.render();
  await f.click('Round results');
  const panel = f.host.querySelector('.wf-round-results')!;
  await act(async () => panel.querySelector('input')!.click());
  const step = panel.querySelector('li')!;
  expect(step.textContent).toContain('Card logic');
  expect(step.textContent).toContain('Door width?');
  expect(step.textContent).toContain('Use centimeters? · Reply delivery unconfirmed');
  expect(step.textContent).toContain('Assumption from the handoff · Two platforms.');
  expect(step.querySelectorAll('button[aria-label^="Open question"]')).toHaveLength(1);
  expect(f.button('Open question')!.getAttribute('aria-label')).toContain('Door width?');
  expect(f.onQuestion).not.toHaveBeenCalled();
  await f.click('Open question');
  expect(f.onQuestion).toHaveBeenCalledExactlyOnceWith('door');
  expect(f.openSession).not.toHaveBeenCalled();
  await f.click('Open session · #older-se');
  expect(f.openSession).toHaveBeenCalledExactlyOnceWith('older-session');
  f.read.mockResolvedValueOnce({ ...f.report, id: 'previous', tasks: [{ ...row, attempts: [] }, f.report.tasks[1]], unanswered: 0 });
  await f.click('Previous round');
  expect(panel.textContent).not.toMatch(/Door width|Two platforms|Assumption from the handoff/);
  expect(f.button('Open question')).toBeUndefined();
  expect(f.workflowRound).not.toHaveBeenCalled();
});

it('navigates older rounds and filters current tasks without manufacturing an integration proof', async () => {
  const f = ended();
  f.report.tasks[0]!.hasWorktree = false;
  f.report.tasks[0]!.savedIntegration = null;
  await f.render();
  await f.click('Round results');
  const panel = f.host.querySelector('.wf-round-results')!;
  expect(panel.querySelectorAll('li')).toHaveLength(2);
  await act(async () => panel.querySelector('input')!.click());
  expect(panel.querySelectorAll('li')).toHaveLength(1);
  expect(panel.textContent).not.toContain('Card logic');
  expect(panel.textContent).toContain('Card hud');
  f.read.mockResolvedValueOnce({ ...f.report, id: 'previous', reason: 'restart', olderId: null, newerId: 'recent' });
  await f.click('Previous round');
  expect(f.read).toHaveBeenLastCalledWith({ projectId: 'local', runId: 'run', activationId: 'previous' });
  expect(panel.textContent).toContain('Ended on restart');
  expect(panel.textContent).not.toContain('Saved card integration');
  await f.click('Next round');
  expect(f.read).toHaveBeenLastCalledWith({ projectId: 'local', runId: 'run', activationId: 'recent' });
  expect(f.workflowRound).not.toHaveBeenCalled();
});

it('focuses the requested checkout panel only once and carries nothing but an adoption into team mode', async () => {
  const f = ended();
  vi.stubGlobal('studio', { ...window.studio, hostedTeamMemberActivity: async () => null });
  await f.board(1, 'basis');
  await f.click('logic/basis/1');
  await act(async () => f.host.querySelector<HTMLButtonElement>('#board-card-logic')!.click());
  expect(f.host.querySelector('.fixture-drawer')?.textContent).toBe('logic//');
  await f.board(2, 'integration');
  expect(f.host.querySelector('.fixture-drawer')?.textContent).toBe('logic/integration/2');
  f.snapshot.team = { workspaceId: 'w', revisions: {} };
  await f.board(3, 'integration');
  expect(f.host.querySelector('.fixture-drawer')?.textContent).toBe('logic//');
  // Results adopt in a hosted project as well, and go on at the card.
  await f.board(4, 'adopt');
  expect(f.host.querySelector('.fixture-drawer')?.textContent).toBe('logic/adopt/4');
  expect(f.workflowRound).not.toHaveBeenCalled();
  expect(f.review).not.toHaveBeenCalled();
});

it('ignores a late Git response after switching to a different round', async () => {
  const f = ended();
  let resolve!: (value: unknown) => void;
  f.review.mockImplementationOnce(() => new Promise(done => { resolve = done; }));
  await f.render();
  await f.click('Round results');
  await f.click('Check Git status');
  f.read.mockResolvedValueOnce({ ...f.report, id: 'previous', reason: 'restart', olderId: null, newerId: 'recent' });
  await f.click('Previous round');
  await act(async () => resolve({ cardId: 'logic', targetBranch: 'main', sourceStatus: [], targetStatus: [], overlap: [], ahead: 1, behind: 0 }));
  expect(f.host.textContent).not.toContain('Commits are missing from the project.');
  expect(f.host.textContent).toContain('Checkout not checked yet');
  expect(f.review).toHaveBeenCalledTimes(1);
});

it('discards an open report and late response when an external reference is edited or withdrawn', async () => {
  const f = ended();
  const external = { ...f.snapshot.cards[0]!, id: 'outside' };
  f.snapshot.cards.push(external);
  f.snapshot.references = [external.id];
  f.report.tasks[0]!.attempts[0]!.assumptions = ['Two platforms.'];
  await f.render();
  await f.click('Round results');
  expect(f.host.textContent).toContain('Two platforms.');
  external.updatedAt = '2026-03-08T17:00:00Z';
  await f.render();
  expect(f.host.textContent).not.toContain('Two platforms.');
  let resolve!: (value: WorkflowRoundResults) => void;
  f.read.mockImplementationOnce(() => new Promise<WorkflowRoundResults>(done => { resolve = done; }));
  await f.click('Round results');
  f.snapshot.references = [];
  await f.render();
  await act(async () => resolve(f.report));
  expect(f.host.textContent).not.toContain('Two platforms.');
  expect(f.button('Open integration')).toBeUndefined();
});

it('drops stale data on a task or team change and rejects mismatched card links', async () => {
  const f = ended();
  let resolve!: (value: WorkflowRoundResults) => void;
  f.read.mockImplementationOnce(() => new Promise<WorkflowRoundResults>(done => { resolve = done; }));
  await f.render();
  await f.click('Round results');
  f.logic.updatedAt = '2026-03-04T10:00:00Z';
  await f.render();
  await act(async () => resolve(f.report));
  expect(f.button('Open integration')).toBeUndefined();
  f.read.mockResolvedValueOnce({ ...f.report, tasks: f.report.tasks.map(row => ({ ...row, cardId: 'wrong' })) });
  await f.click('Round results');
  expect(f.host.querySelector('.wf-round-results [role=alert]')).toBeTruthy();
  expect(f.button('Open session · #older-se')).toBeUndefined();
  await f.click('Refresh');
  expect(f.button('Open integration')).toBeTruthy();
  f.snapshot.team = { workspaceId: 'team', revisions: {} };
  await f.render();
  expect(f.button('Round results')).toBeUndefined();
  expect(f.button('Open integration')).toBeUndefined();
  expect(f.review).not.toHaveBeenCalled();
  expect(f.workflowRound).not.toHaveBeenCalled();
});
