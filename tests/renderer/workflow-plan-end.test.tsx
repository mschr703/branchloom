// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, onTestFinished, vi } from 'vitest';
import { WorkflowPlanLibrary } from '../../src/renderer/components/WorkflowPlanLibrary';
import type { ProjectSnapshot, Workflow } from '../../src/shared/types';
import type { WorkflowPlanEndRequest } from '../../src/shared/workflow-plan-end';

const projectId = 'local', runId = 'review', time = '2026-03-01T10:00:00Z';
function route(id: string, state: Workflow['state'], after: string[] = []): Workflow {
  return { id, state, projectId, name: id, currentStep: state === 'done' ? 1 : 0, cardIds: [id],
    plan: { runId, name: 'Release', task: id, instructions: ['Inspect'], after },
    steps: [{ id, columnId: 'work', agentId: null, requireApproval: false }], createdAt: time, updatedAt: time };
}

function fixture() {
  const snapshot: ProjectSnapshot = {
    project: { id: projectId, name: 'Local', path: 'example', createdAt: time },
    columns: [{ id: 'work', projectId, name: 'Review', position: 0, autoStart: false, agentId: null, model: null, effort: null }],
    queue: { projectId, state: 'off', templateWorkflowId: null, activeWorkflowId: null, pauseReason: null, completedCount: 0, updatedAt: null },
    runPause: { projectId, state: 'active', requestedAt: null, running: [] },
    cards: [], agents: [], sessions: [], notes: [], workflows: [route('First', 'done'), route('Last', 'paused', ['First'])],
  };
  const host = document.createElement('main');
  document.body.append(host);
  const root = createRoot(host);
  const api = vi.fn(async (request: WorkflowPlanEndRequest) => ({
    name: 'Release', projectId, runId, token: 'preview-ticket', completed: 1, endedAt: request.action === 'preview' ? null : time,
    releases: [{ cardId: 'Last', title: 'Send report', predecessors: ['First'], kept: 1, remaining: 1 }],
  }));
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('studio', { workflowPlans: async () => [], endWorkflowPlanRun: api });
  onTestFinished(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); });
  const render = () => act(async () => root.render(<WorkflowPlanLibrary language="en" snapshot={snapshot}
    mutate={fn => fn()} pauseCopy={() => ({ action: 'Allow', description: 'Confirm' })} />));
  const view = () => host.querySelector<HTMLElement>('.wf-plan-view')!;
  const click = (name: string) => act(async () => {
    const button = Array.from(view().querySelectorAll('button')).find(item => item.textContent?.trim() === name);
    if (!button) throw Error('Missing button ' + name);
    button.click();
  });
  return { view, render, click, api, snapshot };
}

it('previews the lost conditions, allows cancellation and keeps the history visible after ending a partially used plan', async () => {
  const f = fixture();
  await f.render();
  await f.click('End workflow…');
  expect(f.view().textContent).toContain('Prerequisites removed · First');
  expect(f.view().textContent).toContain('Other prerequisites kept · 1');
  expect(f.view().textContent).toContain('No agent starts');
  await f.click('Cancel');
  expect(f.api.mock.calls.map(([item]) => item.action)).toEqual(['preview']);
  await f.click('End workflow…');
  await f.click('Cancel remaining steps');
  expect(f.api).toHaveBeenLastCalledWith({ action: 'end', confirmed: true, token: 'preview-ticket', projectId, runId });
  f.snapshot.workflows[1] = route('Last', 'cancelled', ['First']);
  await f.render();
  expect(f.view().textContent).toContain('Cancelled');
  expect(f.view().textContent).toContain('View route and history');
  expect(f.view().textContent).not.toContain('Allow');
  expect(f.view().textContent).not.toContain('End workflow…');
  expect(f.view().textContent).not.toContain('Waiting for prerequisites');
});

it('requires a new review after a failed confirmation and forbids ending an active workflow', async () => {
  const f = fixture();
  await f.render();
  await f.click('End workflow…');
  f.api.mockRejectedValueOnce(Error('changed'));
  await f.click('Cancel remaining steps');
  expect(f.view().querySelector('[role=alert]')?.textContent).toContain('Review the effects');
  expect(f.view().textContent).not.toContain('Cancel remaining steps');
  f.snapshot.workflows[1] = route('Last', 'running', ['First']);
  await f.render();
  expect(f.view().textContent).not.toContain('End workflow…');
  expect(f.view().textContent).toContain('Finish active work');
});
