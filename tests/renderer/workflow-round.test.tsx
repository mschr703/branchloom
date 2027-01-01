// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, onTestFinished, vi } from 'vitest';
import { BoardView } from '../../src/renderer/components/BoardView';
import { WorkflowPlanLibrary } from '../../src/renderer/components/WorkflowPlanLibrary';
import { ProjectRoundResults } from '../../src/renderer/components/WorkflowRoundResults';
import type { ProjectSnapshot, Workflow } from '../../src/shared/types';
import type { WorkflowRoundResults } from '../../src/shared/workflow-round-results';
import type { WorkflowRoundLimits } from '../../src/shared/workflow-round';
import type { LanguagePreference } from '../../src/renderer/language';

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
  vi.stubGlobal('studio', { workflowPlans: vi.fn().mockResolvedValue([]), workflowRound,
    cardRunGate: async (cardId: string) => ({ projectId, cardId, dependencies: [] }) });
  onTestFinished(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); });
  const openCard = vi.fn(), openSession = vi.fn(), openWorktree = vi.fn(), onQuestion = vi.fn();
  const render = (language: LanguagePreference = 'en') => act(async () => root.render(<WorkflowPlanLibrary language={language} snapshot={snapshot}
    onOpenCard={openCard} onQuestion={onQuestion} onOpenSession={openSession} onOpenWorktree={openWorktree}
    mutate={fn => fn()} pauseCopy={() => ({ action: 'Allow', description: 'Confirm' })} />));
  const button = (name: string) => Array.from(host.querySelectorAll('button')).find(item => item.textContent?.trim() === name);
  const click = (name: string) => act(async () => button(name)!.click());
  const board = (token: number, worktree: 'basis' | 'integration' | 'adopt') => act(async () => root.render(
    <BoardView snapshot={snapshot} mutate={action => action()} openCard={{ id: 'logic', token, worktree }} />));
  return { root, host, snapshot, workflowRound, render, click, button, openCard, onQuestion, openSession, openWorktree, board };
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
  const draft = document.createElement('div');
  draft.dataset.feedbackDiscard = 'Discard my round note?';
  f.host.append(draft);
  const discard = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValue(true);
  onTestFinished(() => { discard.mockRestore(); });
  await f.click('Approve and start remaining work');
  expect(discard).toHaveBeenCalledWith('Discard my round note?');
  expect(f.workflowRound).toHaveBeenCalledTimes(1);
  draft.dataset.feedbackSaving = 'true';
  await f.click('Approve and start remaining work');
  expect(f.workflowRound).toHaveBeenCalledTimes(1);
  delete draft.dataset.feedbackSaving;
  await f.click('Approve and start remaining work');
  expect(discard).toHaveBeenCalledTimes(2);
  expect(f.workflowRound).toHaveBeenLastCalledWith({
    action: 'start', token: 'proof', projectId: 'local', runId: 'run', confirmed: true,
  });
  f.snapshot.workflowRound = { ...f.snapshot.workflowRound, id: 'new', canReviewRemaining: undefined };
  await f.render();
  expect(f.button('Review remaining work')).toBeUndefined();
  expect(f.button('Plan a round')).toBeDefined();
});

function limited(program: 'Codex' | 'Claude Code', resetsAt: string | null) {
  const f = setup();
  const at = new Date().toISOString();
  const limits = { maxStarts: 4, approveSteps: true, continueIndependent: true,
    endAt: new Date(Date.now() + 60 * 60_000).toISOString() };
  f.snapshot.workflowRound = {
    id: 'limited', runId: 'run', startedAt: at, endedAt: at, reason: 'usageLimit', usageLimit: { program, resetsAt },
    limits, canReviewRemaining: true,
    attempts: [{ workflowId: 'hud', stepIndex: 0, startedAt: at, sessionId: 'previous', approved: false, completed: false }],
  };
  f.snapshot.workflows[1]!.state = 'paused';
  return { ...f, limits };
}

it('only previews the remainder during the reported wait and requires another review and explicit start after it', async () => {
  const until = Date.now() + 300_000;
  const f = limited('Codex', new Date(until).toISOString());
  const remaining = (await f.workflowRound({ action: 'preview', limits: { ...f.limits, maxStarts: 3 } }))!;
  remaining.tasks.push({ ...remaining.tasks[0]!, title: 'Paused task', workflowId: 'hud', cardId: 'hud', boundary: 'paused', steps: [] });
  f.workflowRound.mockClear().mockResolvedValueOnce(remaining).mockResolvedValueOnce({ ...remaining, token: 'new-review' });
  await f.render();
  const round = f.host.querySelector('.wf-round')!;
  expect(round.textContent).toContain('Usage limit reached');
  expect(round.textContent).toContain('Codex · Reported reset');
  expect(round.textContent).toContain(new Date(until).toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'long' }));
  expect(round.textContent).toContain('Approval has expired. This round will not resume automatically.');
  expect(round.textContent).toContain('opens a preview only');
  expect(f.workflowRound).not.toHaveBeenCalled();
  await f.click('Review remaining work');
  const review = { action: 'remaining', projectId: 'local', runId: 'run', activationId: 'limited' };
  expect(f.workflowRound).toHaveBeenCalledExactlyOnceWith(review);
  expect(round.querySelector('.wf-round-review')?.textContent).toContain('Paused task');
  expect(round.textContent).toContain('Wait until the reported reset');
  expect(f.button('Approve and start remaining work')).toBeUndefined();
  const clock = vi.spyOn(Date, 'now').mockReturnValue(until + 1);
  try {
    await f.render();
    expect(f.workflowRound).toHaveBeenCalledTimes(1);
    expect(f.button('Approve and start remaining work')).toBeUndefined();
    await f.click('Review again');
    expect(f.workflowRound.mock.calls).toEqual([[review], [review]]);
    await f.click('Approve and start remaining work');
    expect(f.workflowRound).toHaveBeenLastCalledWith({
      action: 'start', token: 'new-review', projectId: 'local', runId: 'run', confirmed: true,
    });
  } finally { clock.mockRestore(); }
});

it('also holds a new round for the same provider and discards a preview if the receipt changes', async () => {
  const f = limited('Codex', new Date(Date.now() + 600_000).toISOString());
  await f.render();
  await f.click('Plan a round');
  await act(async () => f.host.querySelector<HTMLInputElement>('.wf-round input[type="checkbox"]')!.click());
  await f.click('Review scope');
  expect(f.button('Start this round')).toBeUndefined();
  expect(f.button('Review again')).toBeTruthy();
  f.snapshot.workflowRound!.usageLimit = { program: 'Claude Code', resetsAt: new Date(Date.now() + 600_000).toISOString() };
  await f.render();
  expect(f.button('Review again')).toBeUndefined();
  await f.click('Plan a round');
  await act(async () => f.host.querySelector<HTMLInputElement>('.wf-round input[type="checkbox"]')!.click());
  await f.click('Review scope');
  expect(f.button('Start this round')?.disabled).toBe(false);
  expect(f.workflowRound.mock.calls.map(([request]) => request.action)).toEqual(['preview', 'preview']);
});

it('holds a scoped preview when the latest project receipt belongs to a different plan', async () => {
  const f = limited('Claude Code', null);
  f.snapshot.workflowRound!.runId = 'other-run';
  const reset = Date.now() + 300_000;
  const draft = (await f.workflowRound({ action: 'preview', limits: f.limits }))!;
  const held = { ...draft, usageLimit: { program: 'Codex', resetsAt: new Date(reset).toISOString() } };
  f.workflowRound.mockClear().mockResolvedValueOnce(held).mockResolvedValueOnce({ ...draft, token: 'fresh' });
  await f.render();
  await f.click('Plan a round');
  await act(async () => f.host.querySelector<HTMLInputElement>('.wf-round input[type="checkbox"]')!.click());
  await f.click('Review scope');
  const round = f.host.querySelector('.wf-round')!;
  expect(round.textContent).toContain('Usage limit reached · Codex · Reported reset');
  expect(round.textContent).toContain(new Date(reset).toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'long' }));
  expect(round.textContent).not.toContain('Claude Code');
  expect(f.button('Start this round')).toBeUndefined();
  const clock = vi.spyOn(Date, 'now').mockReturnValue(reset + 1);
  try {
    await f.render();
    expect(f.button('Start this round')).toBeUndefined();
    expect(f.workflowRound).toHaveBeenCalledTimes(1);
    await f.click('Review again');
    expect(f.workflowRound.mock.calls.map(([request]) => request.action)).toEqual(['preview', 'preview']);
    await f.click('Start this round');
    expect(f.workflowRound).toHaveBeenLastCalledWith({
      action: 'start', token: 'fresh', projectId: 'local', runId: 'run', confirmed: true,
    });
  } finally { clock.mockRestore(); }
});

it('keeps the original offline stop, invalidates a preview on a late limit and shows the new blocker separately', async () => {
  const f = limited('Claude Code', null);
  const status = f.snapshot.workflowRound!;
  status.reason = 'offline';
  delete status.usageLimit;
  const draft = (await f.workflowRound({ action: 'preview', limits: f.limits }))!;
  const held = { ...draft, usageLimit: { program: 'Codex', resetsAt: null } };
  f.workflowRound.mockClear().mockResolvedValueOnce(draft).mockResolvedValueOnce(held);
  await f.render();
  await f.click('Review remaining work');
  expect(f.button('Approve and start remaining work')).toBeDefined();
  status.usageLimit = { program: 'Claude Code', resetsAt: new Date(Date.now() + 300_000).toISOString() };
  await f.render();
  const round = f.host.querySelector('.wf-round')!;
  expect(round.textContent).toContain('Connection lost');
  expect(round.textContent).toContain('Usage limit reached · Claude Code · Reported reset');
  expect(f.button('Approve and start remaining work')).toBeUndefined();
  await f.click('Review remaining work');
  expect(round.textContent).toContain('Usage limit reached · Codex · The reset time is unknown.');
  expect(round.textContent).toContain('Review the scope again before starting.');
  expect(round.textContent).not.toContain('Wait until the reported reset');
  expect(f.button('Review again')).toBeDefined();
  expect(f.button('Approve and start remaining work')).toBeUndefined();
  expect(f.workflowRound.mock.calls.map(([request]) => request.action)).toEqual(['remaining', 'remaining']);
});

it('uses only the selected round receipt and never estimates a missing reset or provider', async () => {
  const f = ended();
  f.report.reason = 'usageLimit';
  f.report.usageLimit = { program: 'Claude Code', resetsAt: null };
  await f.render();
  await f.click('Round results');
  const panel = f.host.querySelector('.wf-round-results')!;
  expect(panel.textContent).toContain('Claude Code · The reset time is unknown.');
  expect(panel.textContent).toContain('This round will not resume automatically.');
  f.read.mockResolvedValueOnce({ ...f.report, id: 'previous', usageLimit: { program: 'Codex', resetsAt: '2026-03-01T10:00:00Z' } });
  await f.click('Previous round');
  expect(panel.textContent).toContain('Codex · Reported reset');
  expect(panel.textContent).not.toContain('Claude Code');
  for (const usageLimit of [undefined, { program: 'Unconfirmed', resetsAt: '2026-03-01T10:00:00Z' },
    { program: 'Codex', resetsAt: 'tomorrow' }]) {
    f.read.mockResolvedValueOnce({ ...f.report, id: 'previous', usageLimit });
    await f.click('Refresh');
    expect(panel.textContent).toContain('The reset time is unknown.');
    expect(panel.textContent).not.toMatch(/Invalid Date|Unconfirmed|Reported reset|tomorrow/);
  }
  for (const [reason, label] of [['offline', 'Connection lost'], ['stopped', 'Stopped']] as const) {
    f.read.mockResolvedValueOnce({ ...f.report, id: 'previous', reason });
    await f.click('Refresh');
    expect(panel.textContent).toContain(label);
    expect(panel.textContent).toContain('Usage limit reached · Claude Code · The reset time is unknown.');
  }
  f.read.mockResolvedValueOnce({ ...f.report, id: 'previous', reason: 'budget', usageLimit: undefined });
  await f.click('Refresh');
  expect(panel.textContent).toContain('Launch limit reached');
  expect(panel.textContent).not.toMatch(/Claude Code|Usage limit reached|reset time/);
  expect(f.workflowRound).not.toHaveBeenCalled();
});

it('labels usage limits distinctly in every app language', async () => {
  const f = limited('Claude Code', null);
  for (const [language, heading] of [['de', 'Nutzungsgrenze erreicht'], ['en', 'Usage limit reached'],
    ['fr', 'Limite d’utilisation atteinte'], ['zh-CN', '已达到用量上限'], ['ru', 'Достигнут лимит использования']] as const) {
    await f.render(language);
    const status = f.host.querySelector('.wf-round [role=status]')!;
    expect(status.textContent).toContain(heading);
    expect(status.textContent).toContain('Claude Code');
    expect(status.textContent).not.toMatch(/undefined|Invalid Date/);
  }
  expect(f.workflowRound).not.toHaveBeenCalled();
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

const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
const image = { kind: 'image', image: png, width: 1, height: 1, incomplete: false, clipped: false, links: [] };

function withTrial() {
  const f = ended();
  const trial = { id: 'a'.repeat(64), resultHead: 'b'.repeat(40), testedAt: f.report.endedAt, cardIds: ['logic'],
    pages: ['help.html', 'index.html'] };
  f.report.trial = trial;
  const page = vi.fn().mockImplementation(async input => ({ ...input, frame: image }));
  const other = vi.fn();
  vi.stubGlobal('studio', { ...window.studio, workflowRoundTrialPage: page,
    resultTrialPage: other, openTrialApp: other, saveTrialFeedback: other });
  return { ...f, trial, page, other };
}

it('opens only the selected round’s static image on request and restores focus on Escape', async () => {
  const f = withTrial();
  await f.render();
  await f.click('Round results');
  f.read.mockResolvedValueOnce({ ...f.report, id: 'previous', trial: { ...f.trial, id: 'c'.repeat(64) } });
  await f.click('Previous round');
  expect(f.page).not.toHaveBeenCalled();
  const request = { projectId: 'local', runId: 'run', activationId: 'previous', id: 'c'.repeat(64),
    page: 'index.html', viewport: 'desktop' };
  const button = f.button('Open static preview')!;
  button.focus();
  await f.click('Open static preview');
  expect(f.page).toHaveBeenCalledExactlyOnceWith(request);
  const panel = f.host.querySelector('.wf-round-trial')!;
  expect(panel.querySelector('img')?.getAttribute('src')).toBe(png);
  expect(panel.querySelector('a, iframe, textarea')).toBeNull();
  const [page, viewport] = panel.querySelectorAll('select');
  await act(async () => { page!.value = 'help.html'; page!.dispatchEvent(new Event('change', { bubbles: true })); });
  expect(f.page).toHaveBeenLastCalledWith({ ...request, page: 'help.html' });
  viewport!.focus();
  await act(async () => { viewport!.value = 'mobile'; viewport!.dispatchEvent(new Event('change', { bubbles: true })); });
  expect(f.page).toHaveBeenLastCalledWith({ ...request, page: 'help.html', viewport: 'mobile' });
  expect(panel.querySelector('img')?.alt).toContain('help.html · Mobile');
  await act(async () => { viewport!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); });
  expect(document.activeElement).toBe(button);
  expect(button.getAttribute('aria-expanded')).toBe('false');
  expect(panel.querySelector('img')).toBeNull();
  expect(f.other).not.toHaveBeenCalled();
  expect(f.workflowRound).not.toHaveBeenCalled();
});

it('keeps test evidence without pages and distinguishes it from a round with no recorded trial', async () => {
  const f = withTrial();
  f.trial.pages = [];
  await f.render();
  await f.click('Round results');
  expect(f.host.textContent).toContain('Tested copy from this round · #bbbbbbbbbb');
  expect(f.host.textContent).toContain('No local preview is available for this copy.');
  expect(f.button('Open static preview')).toBeUndefined();
  f.read.mockResolvedValueOnce({ ...f.report, id: 'previous', trial: undefined });
  await f.click('Previous round');
  expect(f.host.textContent).toContain('No tested copy is recorded for this round.');
  expect(f.host.textContent).not.toContain('#bbbbbbbbbb');
  expect(f.page).not.toHaveBeenCalled();
});

it('explains why a disjoint test cannot be addressed from a past round', async () => {
  const f = withTrial();
  f.report.trial = { ...f.trial, feedback: 'unrelated' };
  await f.render();
  await f.click('Round results');
  expect(f.host.textContent).toContain('These tests share no cards.');
  expect(f.button('Comment on this earlier test')).toBeUndefined();
  expect(f.button('Give feedback on this test')).toBeUndefined();
  expect(f.button('Open static preview')).toBeDefined();
  expect(f.other).not.toHaveBeenCalled();
});

it.each(['project', 'workflow'])('keeps unsent round feedback on the selected plan until cancellation in %s', async area => {
  const f = withTrial();
  const round = { kind: 'historical' as const, id: f.trial.id, activationId: f.report.id, runId: f.report.runId,
    resultHead: f.trial.resultHead, testedAt: f.trial.testedAt };
  f.report.trial = { ...f.trial, feedback: { round, projectId: 'local', id: 'e'.repeat(64), resultHead: 'f'.repeat(40),
    testedAt: '2026-03-02T10:00:00Z', reportFeedbackId: 'grant',
    cards: [{ cardId: 'logic', title: 'Card logic', sourceHead: 'c'.repeat(40), roundHead: 'd'.repeat(40) }] } };
  f.report.tasks[0]!.attempts[0]!.questions = [{ id: 'fare', text: 'Which fare?', inbox: true, answered: false }];
  const render = () => area === 'project'
    ? act(async () => f.root.render(<ProjectRoundResults snapshot={f.snapshot} language="en" onOpenCard={f.openCard} onQuestion={f.onQuestion} />)) : f.render();
  await render();
  await f.click('Round results');
  const discard = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValue(true);
  onTestFinished(() => { discard.mockRestore(); });
  const plans = f.host.querySelector<HTMLSelectElement>(area === 'project'
    ? '.wf-round-results > label > select' : '.wf-plan-view select')!;
  expect(plans.value).toBe('run');
  await f.click('Comment on this earlier test');
  const target = f.host.querySelector<HTMLSelectElement>('.trial-feedback select')!;
  await act(async () => { target.value = 'logic'; target.dispatchEvent(new Event('change', { bubbles: true })); });
  const note = f.host.querySelector<HTMLTextAreaElement>('.trial-feedback textarea')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(note, 'Unsent ticket note');
    note.dispatchEvent(new Event('input', { bubbles: true }));
  });
  expect(plans.disabled).toBe(true);
  expect(f.button('Round results')!.disabled).toBe(true);
  // Following these links leaves the report. Inspecting its local state does not.
  const leaving = ['Card logic', 'Open question', ...(area === 'workflow'
    ? ['Open session · #older-se', 'Open checkout review', 'Open integration'] : [])];
  for (const label of leaving) {
    expect(f.button(label)?.disabled).toBe(true);
    await f.click(label);
  }
  if (area === 'workflow') expect(f.host.querySelector<HTMLButtonElement>('.wf-plan-inspector > button')?.disabled).toBe(true);
  expect(f.openCard).not.toHaveBeenCalled();
  expect(f.onQuestion).not.toHaveBeenCalled();
  expect(f.openSession).not.toHaveBeenCalled();
  expect(f.openWorktree).not.toHaveBeenCalled();
  expect(f.button('Check Git status')?.disabled).toBe(false);
  await f.click('Round results');
  await render();
  expect(f.host.querySelector<HTMLTextAreaElement>('.trial-feedback textarea')?.value).toBe('Unsent ticket note');
  const cancel = Array.from(f.host.querySelectorAll<HTMLButtonElement>('.trial-feedback button'))
    .find(button => button.textContent === 'Cancel')!;
  expect(cancel.disabled).toBe(false);
  await act(async () => cancel.click());
  expect(discard).toHaveBeenCalledTimes(1);
  expect(note.value).toBe('Unsent ticket note');
  expect(plans.disabled).toBe(true);
  await act(async () => cancel.click());
  expect(discard).toHaveBeenCalledTimes(2);
  expect(plans.disabled).toBe(false);
  expect(f.button('Round results')!.disabled).toBe(false);
  for (const label of leaving) expect(f.button(label)?.disabled).toBe(false);
  await f.click('Card logic');
  expect(f.openCard).toHaveBeenCalledExactlyOnceWith('logic');
  await f.click('Comment on this earlier test');
  expect(f.host.querySelector<HTMLSelectElement>('.trial-feedback select')?.value).toBe('');
  f.snapshot.references = ['withdrawn'];
  f.read.mockResolvedValue(null);
  await render();
  expect(f.host.querySelector('.trial-feedback')).toBeNull();
  expect(plans.disabled).toBe(false);
  expect(f.other).not.toHaveBeenCalled();
});

it.each([true, false])('confirms only the intended copy and current card, without a historical image (matching receipt %s)', async matches => {
  const f = withTrial();
  const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValue(true);
  onTestFinished(() => { confirm.mockRestore(); });
  const round = { kind: 'historical' as const, id: f.trial.id, activationId: f.report.id, runId: f.report.runId,
    resultHead: f.trial.resultHead, testedAt: f.trial.testedAt };
  const card = { cardId: 'logic', title: 'Card logic', sourceHead: 'c'.repeat(40), roundHead: 'd'.repeat(40) };
  const target = { round, projectId: 'local', id: 'e'.repeat(64), resultHead: 'f'.repeat(40),
    testedAt: '2026-03-02T10:00:00Z', cards: [card], reportFeedbackId: 'current-grant' };
  f.report.trial = { ...f.trial, feedback: target };
  const receipt = { projectId: 'local', id: target.id, testedAt: target.testedAt, recordedAt: target.testedAt,
    source: 'report', cardId: 'logic', sourceHead: card.sourceHead, resultHead: target.resultHead, revision: 1,
    round: { ...round, sourceHead: card.roundHead }, withPicture: false };
  f.other.mockResolvedValue(matches ? receipt : { ...receipt, round: { ...receipt.round, id: 'wrong' } });
  await f.render();
  await f.click('Round results');
  await f.click('Open static preview');
  await f.click('Comment on this earlier test');
  const select = f.host.querySelector<HTMLSelectElement>('.trial-feedback select')!;
  expect(select.value).toBe('');
  expect(document.activeElement).toBe(select);
  expect(f.button('Previous round')?.disabled).toBe(true);
  await act(async () => { select.value = 'logic'; select.dispatchEvent(new Event('change', { bubbles: true })); });
  const note = f.host.querySelector<HTMLTextAreaElement>('.trial-feedback textarea')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(note, 'Use the earlier ticket.');
    note.dispatchEvent(new Event('input', { bubbles: true }));
  });
  expect(f.host.querySelector('.trial-feedback input[type="checkbox"]')).toBeNull();
  expect(f.host.querySelector('.wf-round-trial img')).toBeTruthy();
  await f.click('Update card');
  expect(f.other).not.toHaveBeenCalled();
  const prompt = confirm.mock.calls[0]![0];
  for (const value of ['Earlier test', 'Feedback destination', '#logic', round.resultHead.slice(0, 12), target.resultHead.slice(0, 12)])
    expect(prompt).toContain(value);
  await f.click('Update card');
  expect(f.other).toHaveBeenCalledExactlyOnceWith({ source: 'report', round, projectId: 'local', id: target.id,
    feedbackId: target.reportFeedbackId, cardId: 'logic', text: note.value, language: 'en', confirm: true, withPicture: false });
  if (!matches) {
    expect(f.host.querySelector('.trial-feedback [role=alert]')).toBeTruthy();
    expect(f.host.querySelector('.trial-record')).toBeNull();
    expect(note.value).toBe('Use the earlier ticket.');
    return;
  }
  const record = f.host.querySelector('.trial-record')!;
  expect(record.textContent).toContain(round.id);
  expect(record.textContent).toContain(target.id);
  // Saving the revision changes the board before the next refresh. Read the
  // same activation again; do not carry the draft or reuse its grant.
  const destination = f.snapshot.cards.find(row => row.id === card.cardId)!;
  destination.updatedAt = '2026-03-03T10:00:00Z';
  f.report.trial = { ...f.trial, feedback: { ...target, reportFeedbackId: 'fresh' } };
  await f.render();
  expect(f.read).toHaveBeenLastCalledWith({ projectId: 'local', runId: 'run', activationId: round.activationId });
  expect(f.host.querySelector('.trial-record')?.textContent).toContain(round.id);
  expect(f.host.querySelector('.trial-record')?.textContent).toContain(target.id);
  expect(f.host.querySelector('.trial-feedback textarea')).toBeNull();
  expect(f.other).toHaveBeenCalledOnce();
  await f.click('Open card');
  expect(f.openCard).toHaveBeenCalledExactlyOnceWith('logic');
  expect(f.workflowRound).not.toHaveBeenCalled();
  destination.updatedAt = '2026-03-04T10:00:00Z';
  f.report.trial = { ...f.trial, feedback: { ...target, id: 'a'.repeat(64), reportFeedbackId: 'different' } };
  await f.render();
  expect(f.host.querySelector('.trial-record')).toBeNull();
});

it('rejects mismatched receipts, network addresses, malformed PNGs, unbounded sizes and missing images', async () => {
  const f = withTrial();
  await f.render();
  await f.click('Round results');
  const panel = f.host.querySelector('.wf-round-trial')!;
  for (const change of [{ id: 'other' }, { projectId: 'other' }, { runId: 'other' }, { activationId: 'other' },
    { page: 'help.html' }, { viewport: 'mobile' }, { frame: { kind: 'missing' } },
    { frame: { ...image, image: 'https://example.invalid/image.png' } }, { frame: { ...image, width: 2 } },
    { frame: { ...image, height: 2801 } }, { frame: { ...image, image: 'data:image/png;base64,QQ==' } }]) {
    f.page.mockImplementationOnce(async input => ({ ...input, frame: image, ...change }));
    await f.click('Open static preview');
    expect(panel.querySelector('img')).toBeNull();
    expect(panel.querySelector('[role=alert]')?.textContent).toContain('This page of the tested copy is unavailable.');
    await f.click('Close preview');
  }
  f.page.mockRejectedValueOnce(Error('private-path'));
  await f.click('Open static preview');
  expect(panel.querySelector('[role=alert]')).toBeTruthy();
  expect(panel.textContent).not.toContain('private-path');
  expect(f.other).not.toHaveBeenCalled();
});

it('drops delayed local images after closing the preview or moving to a different round', async () => {
  const f = withTrial();
  let resolve!: () => void;
  f.page.mockImplementation(input => new Promise(done => { resolve = () => done({ ...input, frame: image }); }));
  await f.render();
  await f.click('Round results');
  await f.click('Open static preview');
  const first = resolve;
  await f.click('Close preview');
  await f.click('Open static preview');
  await act(async () => first());
  expect(f.host.querySelector('.wf-round-trial img')).toBeNull();
  expect(f.host.textContent).toContain('Loading preview');
  f.read.mockResolvedValueOnce({ ...f.report, id: 'previous', trial: { ...f.trial, id: 'd'.repeat(64) } });
  await f.click('Previous round');
  const trigger = f.button('Open static preview')!;
  trigger.focus();
  await act(async () => resolve());
  expect(f.host.querySelector('.wf-round-trial img')).toBeNull();
  expect(document.activeElement).toBe(trigger);
  expect(f.page).toHaveBeenCalledTimes(2);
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
  f.button('Next round')!.focus();
  await f.click('Next round');
  expect(document.activeElement).toBe(f.button('Round results'));
  const refresh = Array.from(panel.querySelectorAll('button')).find(button => button.textContent === 'Refresh')!;
  refresh.focus();
  await act(async () => refresh.click());
  expect(document.activeElement).toBe(f.button('Round results'));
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

it('distinguishes an integrated card from the optional current checkout comparison', async () => {
  const f = ended();
  f.report.tasks[0]!.savedIntegration = 'integrated';
  f.review.mockResolvedValueOnce({ cardId: 'logic', sourceStatus: [], targetStatus: [], overlap: [],
    targetBranch: 'main', ahead: 0, behind: 1 });
  await f.render('de');
  await f.click('Rundenergebnisse');
  const panel = f.host.querySelector('.wf-round-results')!;
  const receipt = 'Gespeicherte Kartenintegration · Übernommen';
  const hint = 'Vergleiche bei Bedarf die Arbeitskopie mit dem aktuellen Projektstand.';
  expect(panel.textContent).toContain(receipt);
  expect(panel.textContent).toContain(hint);
  expect(panel.textContent).not.toContain('Arbeitskopie noch nicht geprüft');
  expect(f.review).not.toHaveBeenCalled();
  await f.click('Git-Stand prüfen');
  expect(f.review).toHaveBeenCalledTimes(1);
  expect(f.review).toHaveBeenCalledWith('logic');
  expect(panel.textContent).toContain(receipt);
  expect(panel.textContent).not.toContain(hint);
  expect(panel.textContent).toContain('Arbeitskopie liegt zurück.');
  expect(f.workflowRound).not.toHaveBeenCalled();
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
  expect(f.host.textContent).toContain('You can compare the working copy with the current project.');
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
