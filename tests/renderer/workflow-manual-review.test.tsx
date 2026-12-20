// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, onTestFinished, vi } from 'vitest';
import { WorkflowPlanLibrary } from '../../src/renderer/components/WorkflowPlanLibrary';
import type { ProjectSnapshot, Workflow } from '../../src/shared/types';

const projectId = 'local';
const time = '2026-03-01T10:00:00Z';
const card = (id: string) => ({ id, projectId, title: id, description: 'Read ' + id, columnId: 'todo', createdAt: time,
  updatedAt: time, archivedAt: null, priority: 'none' as const, labels: [], wireframeRequired: false, position: 0, assigneeMemberId: null });

function setup() {
  const snapshot: ProjectSnapshot = {
    project: { id: projectId, name: 'Local', path: 'example', createdAt: time }, agents: [],
    columns: [{ id: 'todo', name: 'To Do', projectId, position: 0, agentId: null, autoStart: false, model: null, effort: null }],
    queue: { projectId, state: 'off', templateWorkflowId: null, activeWorkflowId: null, pauseReason: null, completedCount: 0, updatedAt: null },
    runPause: { projectId, state: 'active', requestedAt: null, running: [] }, sessions: [], workflows: [], notes: [],
    cards: [card('First'), card('Next')],
  };
  const host = document.createElement('main');
  document.body.append(host);
  const root = createRoot(host);
  const api = {
    workflowPlans: vi.fn().mockResolvedValue([]), saveWorkflowPlan: vi.fn().mockImplementation(async ({ plan }) =>
      ({ ...plan, id: 'saved', projectId, revision: 1 })), applyWorkflowPlan: vi.fn().mockResolvedValue('run'),
    confirmManualPlanResult: vi.fn().mockResolvedValue(true), setWorkflowState: vi.fn(),
  };
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('studio', api);
  onTestFinished(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); });
  const render = () => act(async () => root.render(<WorkflowPlanLibrary language="en" snapshot={snapshot}
    mutate={fn => fn()} pauseCopy={() => ({ action: 'Allow', description: 'Confirm' })} />));
  const button = (text: string) => [...host.querySelectorAll('button')].find(item => item.textContent?.trim() === text)!;
  const click = (text: string) => act(async () => button(text).click());
  const choose = (css: string, value: string) => act(async () => {
    const field = host.querySelector<HTMLSelectElement>(css)!;
    field.value = value;
    field.dispatchEvent(new Event('change', { bubbles: true }));
  });
  return { snapshot, render, click, choose, host, button, api };
}

it('asks for consent on the exact existing link and clears it on a reselection or a new connection stamp', async () => {
  const f = setup();
  const edge = { firstId: 'First', nextId: 'Next', revision: 3, stamp: 'original' };
  f.snapshot.directLinks = [edge];
  await f.render();
  await f.click('Connect existing cards');
  await f.choose('.wf-link-order label:first-child select', 'First');
  await f.choose('.wf-link-order label:last-child select', 'Next');
  await f.click('Plan steps');
  await f.click('Save template and review');
  expect(f.host.textContent).toContain('Already linked cards');
  const box = () => f.host.querySelector<HTMLInputElement>('.wf-plan-review input[type=checkbox]')!;
  expect(f.button('Create drafts').disabled).toBe(true);
  await act(async () => box().click());
  expect(f.button('Create drafts').disabled).toBe(false);
  await f.choose('.wf-plan-binding select', '');
  await f.choose('.wf-plan-binding select', 'First');
  expect(box().checked).toBe(false);
  await act(async () => box().click());
  f.snapshot.directLinks = [{ ...edge, stamp: 'edited' }];
  await f.render();
  expect(f.button('Create drafts').disabled).toBe(true);
  expect(f.api.applyWorkflowPlan).not.toHaveBeenCalled();
  await act(async () => box().click());
  await f.click('Create drafts');
  expect(f.api.applyWorkflowPlan).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ reuseLinks: f.snapshot.directLinks, confirmReuse: true }));
  expect(f.api.setWorkflowState).not.toHaveBeenCalled();
});

it('shows an edited manual parent at the next task and invalidates a visible approval without starting anything', async () => {
  const f = setup();
  const route = (id: string, state: 'paused' | 'done', after: string[]): Workflow => ({
    id, projectId, name: id, state, createdAt: time, updatedAt: time, cardIds: [id], currentStep: after.length ? 0 : 1,
    plan: { runId: 'run', name: 'Example', task: id, after, instructions: ['Check this step'] },
    steps: [{ id: 'one', columnId: 'todo', agentId: null, requireApproval: false }],
  });
  f.snapshot.workflows = [route('First', 'done', []), route('Next', 'paused', ['First'])];
  const issue = { workflowId: 'First', cardId: 'First', runId: 'run', revision: 5, stamp: 'old', criteria: ['Check the links'] };
  f.snapshot.manualIssues = [issue];
  await f.render();
  expect(f.button('Allow').disabled).toBe(true);
  await f.click('Review current card');
  expect(f.host.textContent).toContain('Check the links');
  expect(f.host.textContent).toContain('Read First');
  f.snapshot.manualIssues = [{ ...issue, revision: 6, stamp: 'fresh' }];
  await f.render();
  expect(f.button('Confirm completion again')).toBeUndefined();
  expect(f.api.confirmManualPlanResult).not.toHaveBeenCalled();
  await f.click('Review current card');
  await f.click('Confirm completion again');
  expect(f.api.confirmManualPlanResult).toHaveBeenCalledExactlyOnceWith({ ...f.snapshot.manualIssues[0], projectId, confirmed: true });
  f.snapshot.manualIssues = [];
  await f.render();
  expect(f.button('Allow').disabled).toBe(false);
  expect(f.api.setWorkflowState).not.toHaveBeenCalled();
});
