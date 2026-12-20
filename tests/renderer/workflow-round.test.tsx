// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, onTestFinished, vi } from 'vitest';
import { WorkflowPlanLibrary } from '../../src/renderer/components/WorkflowPlanLibrary';
import type { ProjectSnapshot, Workflow } from '../../src/shared/types';
import type { WorkflowRoundLimits } from '../../src/shared/workflow-round';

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
          profile: { name: 'Dev', kind: 'codex', role: 'coding', argumentCount: 1, access: 'full', editMetadata: true } }] : [] },
    ] } : null);
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('studio', { workflowPlans: vi.fn().mockResolvedValue([]), workflowRound });
  onTestFinished(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); });
  const render = () => act(async () => root.render(<WorkflowPlanLibrary language="en" snapshot={snapshot}
    mutate={fn => fn()} pauseCopy={() => ({ action: 'Allow', description: 'Confirm' })} />));
  const button = (name: string) => Array.from(host.querySelectorAll('button')).find(item => item.textContent?.trim() === name);
  const click = (name: string) => act(async () => button(name)!.click());
  return { host, snapshot, workflowRound, render, click, button };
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
