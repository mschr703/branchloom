// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, onTestFinished, vi } from 'vitest';
import { WorkflowPlanEditor } from '../../src/renderer/components/WorkflowPlanEditor';
import { WorkflowPlanLibrary } from '../../src/renderer/components/WorkflowPlanLibrary';
import type { ProjectSnapshot, Workflow } from '../../src/shared/types';
import type { SavedWorkflowPlan } from '../../src/shared/workflow-plan';

const time = '2026-03-01T10:00:00Z';
const projectId = 'local';
const columns = ['To Do', 'Build', 'Test'].map((name, position) => ({ id: 'step' + position, projectId, name,
  position, autoStart: false, agentId: null, model: null, effort: null }));
const agents = [{ id: 'builder', role: 'coding' as const, name: 'Alex', kind: 'custom' as const, enabled: true, model: null, command: 'sample', args: ['{prompt}'] }];

function setup() {
  const snapshot: ProjectSnapshot = {
    project: { id: projectId, name: 'Atlas', path: 'example', createdAt: time }, columns, agents,
    cards: [{ id: 'existing', projectId, title: 'Board card', description: 'Original', columnId: 'step0', createdAt: time,
      updatedAt: time, archivedAt: null, priority: 'none', labels: [], wireframeRequired: false, position: 0, assigneeMemberId: null }],
    queue: { projectId, state: 'off', templateWorkflowId: null, activeWorkflowId: null, pauseReason: null, completedCount: 0, updatedAt: null },
    runPause: { projectId, state: 'active', requestedAt: null, running: [] }, sessions: [], workflows: [], notes: [],
  };
  const host = document.createElement('main');
  document.body.append(host);
  const root = createRoot(host);
  const api = {
    workflowPlans: vi.fn().mockResolvedValue([]), saveWorkflowPlan: vi.fn().mockImplementation(async ({ plan }) =>
      ({ ...plan, id: 'saved', projectId, revision: 1 })), applyWorkflowPlan: vi.fn().mockResolvedValue('run'),
    setWorkflowState: vi.fn().mockResolvedValue({}),
  };
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('studio', api);
  onTestFinished(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); });
  let leave: (() => boolean) | undefined;
  const registerLeaveGuard = (guard: () => boolean) => { leave = guard; return () => { leave = undefined; }; };
  const render = () => act(async () => root.render(<WorkflowPlanLibrary language="en" snapshot={snapshot}
    mutate={fn => fn()} pauseCopy={() => ({ action: 'Allow', description: 'Confirm' })} registerLeaveGuard={registerLeaveGuard} />));
  const click = (name: string) => act(async () => {
    const button = Array.from(host.querySelectorAll('button')).find(item =>
      item.textContent?.trim() === name || item.getAttribute('aria-label') === name || item.querySelector('strong')?.textContent === name);
    if (!button) throw new Error('Missing button ' + name);
    button.click();
  });
  const change = (css: string, value: string) => act(async () => {
    const field = host.querySelector<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>(css)!;
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), 'value')!.set!.call(field, value);
    field.dispatchEvent(new Event(field instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true }));
  });
  return { host, api, render, click, change, snapshot, leave: () => leave?.() };
}


it.each(['builder', ''])('keeps an imported step unassigned until the user explicitly chooses "%s"', async choice => {
  const f = setup();
  const task = { id: 'apply', title: 'Review the change', description: '', after: [],
    steps: [{ unassigned: true, role: null, columnId: 'step1', instruction: 'Check the title', requireApproval: false }] };
  f.api.workflowPlans.mockResolvedValue([{ id: 'imported', name: 'Copy', revision: 1, projectId,
    profileReviewRequired: true, tasks: [task] }]);
  await f.render();
  await f.click('Assign cards');
  expect(f.host.querySelector('.wf-plan-review')).toBeNull();
  await f.click('Edit');
  const select = '.wf-plan-step label:nth-of-type(2) select';
  expect(f.host.querySelector<HTMLSelectElement>(select)?.value).toBe('unassigned');
  expect(f.host.querySelector('.wf-plan-node')?.textContent).toContain('Choose a profile or manual step');
  await f.click('Save template');
  expect(f.api.saveWorkflowPlan).not.toHaveBeenCalled();
  await f.change(select, choice);
  await f.click('Save template');
  const step = f.api.saveWorkflowPlan.mock.calls[0]![0].plan.tasks[0].steps[0];
  expect(step).toMatchObject({ instruction: 'Check the title', role: choice ? 'coding' : null, requireApproval: !!choice });
  expect(step.agentId).toBe(choice || undefined);
  expect(step.unassigned).toBeUndefined();
  expect(f.api.applyWorkflowPlan).not.toHaveBeenCalled();
  expect(f.api.setWorkflowState).not.toHaveBeenCalled();
});

it('preselects remapped cards without silently creating replacements or approving a link', async () => {
  const f = setup();
  f.snapshot.cards.push({ ...f.snapshot.cards[0]!, id: 'other', title: 'Later' });
  f.snapshot.directLinks = [{ firstId: 'existing', nextId: 'other', revision: 1, stamp: 'fresh' }];
  const task = { id: 'a', title: 'First task', description: '', after: [],
    steps: [{ columnId: 'step1', role: null, instruction: 'Check the title', requireApproval: false }] };
  const draft = { id: 'copy', name: 'Review', revision: 1, projectId,
    importedCards: [{ taskId: 'a', cardId: 'existing' }, { taskId: 'b', cardId: 'other' }],
    tasks: [task, { ...task, id: 'b', title: 'Second task', after: ['a'] }] };
  f.api.workflowPlans.mockResolvedValue([draft]);
  await f.render();
  await f.click('Assign cards');
  const values = () => [...f.host.querySelectorAll<HTMLSelectElement>('.wf-plan-binding select')].map(item => item.value);
  expect(values()).toEqual(['existing', 'other']);
  const apply = () => f.host.querySelector<HTMLButtonElement>('.wf-plan-review .primary-button')!;
  expect(apply().disabled).toBe(true);
  await act(async () => f.host.querySelector<HTMLInputElement>('.wf-plan-review input[type=checkbox]')!.click());
  expect(apply().disabled).toBe(false);
  await f.click('Cancel');
  f.snapshot.cards.pop();
  f.snapshot.directLinks = [];
  await f.render();
  await f.click('Assign cards');
  expect(values()).toEqual(['existing', 'other']);
  expect(apply().disabled).toBe(true);
  expect(f.api.applyWorkflowPlan).not.toHaveBeenCalled();
  await f.change('.wf-plan-binding + .wf-plan-binding select', '');
  expect(values()).toEqual(['existing', '']);
  expect(apply().disabled).toBe(false);
  await f.click('Create drafts');
  expect(f.api.applyWorkflowPlan).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
    bindings: [{ taskId: 'a', card: { id: 'existing', updatedAt: time } }, { taskId: 'b', card: null }] }));
  expect(f.api.setWorkflowState).not.toHaveBeenCalled();
});

function goalSuggestion() {
  const step = { columnId: 'step1', role: null, requireApproval: false, instruction: 'Review the result' };
  const task = { id: 'api', title: 'API', description: 'Serve the list', after: [], steps: [step] };
  return { status: 'ready', plan: { name: 'Search', tasks: [
    task, { ...task, id: 'page', title: 'Page' }, { ...task, id: 'check', title: 'Inspect', after: ['api', 'page'] },
  ] } };
}

it('keeps the sentence proposal private and editable until an explicit template save', async () => {
  const f = setup();
  const suggest = vi.fn().mockResolvedValue({ ...goalSuggestion(), unassigned: ['api', 'page'].map(taskId =>
    ({ role: 'coding', step: 0, taskId })), usage: { name: 'Planning only', role: 'planning',
      tokens: { inputTokens: 840, cachedInputTokens: 120, outputTokens: 92 } } });
  Object.assign(f.api, { suggestWorkflowPlan: suggest });
  await f.render();
  await f.click('Create template');
  await f.click('Plan from a sentence');
  await f.change('.wf-plan-editor textarea', 'Find products by name');
  expect(suggest).not.toHaveBeenCalled();
  await f.click('Suggest a plan');
  expect(suggest).toHaveBeenCalledWith({ projectId, requestId: expect.any(String), language: 'en', request: 'Find products by name' });
  expect(f.host.querySelector('.advisory-receipt')?.textContent).toContain('932');
  expect(f.host.querySelector('.advisory-receipt')?.textContent).toContain('Planning only');
  await f.change('.wf-plan-assignment select', 'builder');
  await f.click('Inspect');
  expect(f.host.querySelector('.wf-plan-inspector')?.textContent).toContain('API · Page');
  expect(f.host.querySelector('.wf-plan-inspector')?.textContent).toContain('Review the result');
  await f.click('Use in draft');
  expect(f.api.saveWorkflowPlan).not.toHaveBeenCalled();
  expect(f.host.textContent).not.toContain('Plan from a sentence');
  expect(f.host.querySelectorAll('.wf-plan-node')).toHaveLength(3);
  expect(f.host.querySelector<HTMLSelectElement>('.wf-plan-step label:nth-of-type(2) select')?.value).toBe('builder');
  await f.change('.wf-plan-inspector input', 'API for product search');
  await f.click('Save template');
  expect(f.api.saveWorkflowPlan).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
    previous: null, plan: expect.objectContaining({ tasks: expect.arrayContaining([expect.objectContaining({ title: 'API for product search' })]) }),
  }));
  expect(f.api.applyWorkflowPlan).not.toHaveBeenCalled();
  expect(f.api.setWorkflowState).not.toHaveBeenCalled();
});

it('cancels the isolated review, ignores late proposals and retains manual planning without a CLI', async () => {
  const f = setup();
  let resolve!: (value: unknown) => void;
  const suggest = vi.fn().mockImplementationOnce(() => new Promise(done => { resolve = done; })).mockResolvedValue({ status: 'profile' });
  const cancel = vi.fn().mockResolvedValue(undefined);
  Object.assign(f.api, { suggestWorkflowPlan: suggest, cancelWorkflowPlanSuggestion: cancel });
  await f.render();
  await f.click('Create template');
  await f.click('Plan from a sentence');
  await f.change('.wf-plan-editor textarea', 'Add search');
  await f.click('Suggest a plan');
  await f.click('Cancel');
  expect(cancel).toHaveBeenCalledWith(suggest.mock.calls[0]![0].requestId);
  await act(async () => resolve(goalSuggestion()));
  expect(f.host.querySelector<HTMLTextAreaElement>('.wf-plan-editor textarea')?.value).toBe('Add search');
  await f.click('Suggest a plan');
  expect(f.host.querySelector('[role=alert]')?.textContent).toContain('Codex');
  await f.click('Cancel');
  await f.change('.wf-plan-inspector input', 'Manual task');
  expect(f.host.textContent).not.toContain('Plan from a sentence');
  expect(f.api.saveWorkflowPlan).not.toHaveBeenCalled();
});

it('edits routes, branches and joins, protects dirty work and keeps preview separate from launch', async () => {
  const f = setup();
  await f.render();
  await f.click('Create template');
  const title = '.wf-plan-inspector input';
  await f.change('.wf-plan-editor > .wf-plan-tools input', 'Build and test');
  await f.change(title, 'Prepare');
  vi.stubGlobal('confirm', vi.fn(() => false));
  expect(f.leave()).toBe(false);
  await f.click('Cancel');
  await f.click('Add step');
  await f.click('Move step up 2');
  await f.change('.wf-plan-step label:nth-child(3) select', 'builder');
  await f.change('.wf-plan-step textarea', 'Check the settings');
  await f.click('Follow-up task');
  await f.change(title, 'Frontend');
  await f.click('Prepare');
  await f.click('Follow-up task');
  await f.change(title, 'Backend');
  await f.click('Follow-up task');
  await f.change(title, 'Verify');
  const link = Array.from(f.host.querySelectorAll('.wf-plan-links label')).find(label => label.textContent?.includes('Frontend'))!;
  await act(async () => link.querySelector('input')!.click());
  await f.click('Independent task');
  await f.change(title, 'Docs');
  expect(f.host.querySelectorAll('.wf-plan-graph svg path[data-selected]')).toHaveLength(4);
  await f.click('Save template');
  expect(f.api.saveWorkflowPlan).toHaveBeenCalledTimes(1);
  const plan = f.api.saveWorkflowPlan.mock.calls[0]![0].plan as SavedWorkflowPlan;
  expect(plan.tasks[0]!.steps.map(step => step.columnId)).toEqual(['step1', 'step0']);
  expect(plan.tasks[0]!.steps[0]).toMatchObject({ role: 'coding', agentId: 'builder', requireApproval: true, instruction: 'Check the settings' });
  expect(plan.tasks[3]!.after).toEqual([plan.tasks[2]!.id, plan.tasks[1]!.id]);
  expect(plan.tasks[4]!.after).toEqual([]);
  await f.click('Edit');
  expect(f.host.querySelectorAll('.wf-plan-graph .wf-plan-node')).toHaveLength(5);
  expect(f.leave()).toBe(true);
  f.api.workflowPlans.mockResolvedValue([{ ...plan, projectId, id: 'saved', revision: 1 }]);
  await f.click('Cancel');
  await f.click('Assign cards');
  await f.change('.wf-plan-binding select', 'existing');
  expect(f.host.textContent).toContain('Original');
  expect(f.api.applyWorkflowPlan).not.toHaveBeenCalled();
  await f.click('Create drafts');
  expect(f.api.applyWorkflowPlan).toHaveBeenCalledWith(expect.objectContaining({ id: 'saved', revision: 1, projectId,
    bindings: plan.tasks.map((task, index) => ({ taskId: task.id, card: index === 0 ? { id: 'existing', updatedAt: time } : null })) }));
  expect(f.api.setWorkflowState).not.toHaveBeenCalled();
});

const flow = (id: string, after: string[]): Workflow => ({
  id, projectId, name: 'Tasks · ' + id, state: 'draft', currentStep: 0, createdAt: time, updatedAt: time,
  cardIds: [id], steps: [{ id: 'step', columnId: 'step0', requireApproval: true, agentId: 'builder' }],
  plan: { runId: 'run', name: 'Tasks', task: id, after, instructions: ['Read inputs'] },
});

it('requires a separate start, blocks a waiting branch and passes the reviewed workflow state', async () => {
  const f = setup();
  f.snapshot.workflows = [flow('Prepare', []), flow('Verify', ['Prepare'])];
  await f.render();
  await f.click('Verify');
  expect(f.host.querySelector<HTMLButtonElement>('.wf-plan-view .primary-button')!.disabled).toBe(true);
  await f.click('Start');
  expect(f.api.setWorkflowState).not.toHaveBeenCalled();
  f.snapshot.workflows[0] = { ...f.snapshot.workflows[0]!, state: 'done', currentStep: 1 };
  await f.render();
  expect(f.api.setWorkflowState).not.toHaveBeenCalled();
  await f.click('Start');
  expect(f.api.setWorkflowState).toHaveBeenCalledWith({ id: 'Verify', state: 'running',
    expected: { state: 'draft', currentStep: 0, updatedAt: time, pauseReason: undefined } });
});

it.each([['de', 'Vorlage speichern', 'Aus einem Satz planen'], ['en', 'Save template', 'Plan from a sentence'],
  ['fr', 'Enregistrer le modèle', 'Partir d’une phrase'], ['zh-CN', '保存模板', '用一句话规划'],
  ['ru', 'Сохранить шаблон', 'План по описанию']] as const)('shows localized controls and portable roles in %s', (language, save, suggest) => {
  const markup = renderToStaticMarkup(<WorkflowPlanEditor suggestionScope={{ projectId }} columns={columns}
    language={language} onSave={vi.fn()} onCancel={vi.fn()} />);
  expect(markup).toContain(save);
  expect(markup).toContain(suggest);
  expect(markup).toContain('value="coding"');
  expect(markup).not.toContain('value="builder"');
});

it('connects tasks directly in the diagram, offers cancellation and blocks cycles and duplicate links', async () => {
  const f = setup();
  await f.render();
  await f.click('Create template');
  const title = '.wf-plan-inspector input';
  await f.change('.wf-plan-editor > .wf-plan-tools input', 'Paired checks');
  await f.change(title, 'Prepare');
  await f.click('Independent task');
  await f.change(title, 'Build');
  await f.click('Independent task');
  await f.change(title, 'Verify');
  const links = () => f.host.querySelectorAll('.wf-plan-graph path[data-selected]').length;
  const node = (label: string) => Array.from(f.host.querySelectorAll<HTMLButtonElement>('.wf-plan-node'))
    .find(el => el.querySelector('strong')?.textContent === label)!;
  await f.click('Link a follow-up · Prepare');
  expect(node('Build').dataset.link).toBe('target');
  await act(async () => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); });
  expect(node('Build').dataset.link).toBeUndefined();
  expect(links()).toBe(0);
  await f.click('Link a follow-up · Prepare');
  await f.click('Build');
  await f.click('Link a follow-up · Build');
  expect(node('Prepare').disabled).toBe(true);
  await f.click('Verify');
  expect(links()).toBe(2);
  await f.click('Link a follow-up · Prepare');
  expect(node('Build').disabled).toBe(true);
  await f.click('Verify');
  expect(links()).toBe(3);
  await f.click('Save template');
  const tasks = f.api.saveWorkflowPlan.mock.calls[0]![0].plan.tasks;
  expect(tasks[2].after).toEqual([tasks[1].id, tasks[0].id]);
  expect(f.api.applyWorkflowPlan).not.toHaveBeenCalled();
});

it('previews the game example with a shared contract, independent tasks and a joint play test', async () => {
  const f = setup();
  await f.render();
  await f.change('.wf-plan-start select', 'game');
  await f.click('Create template');
  expect(f.host.querySelectorAll('.wf-plan-node')).toHaveLength(4);
  expect(f.host.querySelectorAll('[data-selected]')).toHaveLength(4);
  const builder = f.host.querySelector('.wf-plan-node .agent-identity[data-kind="custom"][data-role="coding"]');
  expect(builder?.querySelector('.agent-identity__name')?.textContent).toBe('Alex');
  expect(builder?.querySelector('.agent-identity__role')).toBeTruthy();
  expect(f.api.saveWorkflowPlan).not.toHaveBeenCalled();
  await f.click('Save template');
  const tasks = f.api.saveWorkflowPlan.mock.calls[0]![0].plan.tasks;
  expect(tasks[1].steps[0]).toMatchObject({ agentId: 'builder', role: 'coding', requireApproval: true });
  expect(tasks[2].steps[0]).toMatchObject({ role: null, requireApproval: false });
  expect(tasks[3].after).toEqual([tasks[1].id, tasks[2].id]);
  expect(f.api.applyWorkflowPlan).not.toHaveBeenCalled();
  expect(f.api.setWorkflowState).not.toHaveBeenCalled();
});

it('omits custom commands without a prompt from examples and prevents saving stale selections', async () => {
  const f = setup();
  const unsupported = { ...agents[0]!, args: ['--batch'] };
  f.snapshot.agents = [unsupported];
  await f.render();
  await f.change('.wf-plan-start select', 'game');
  await f.click('Create template');
  expect(f.host.querySelector('.wf-plan-step option[value="builder"]')).toBeNull();
  await f.click('Save template');
  const saved = f.api.saveWorkflowPlan.mock.calls[0]![0].plan as SavedWorkflowPlan;
  expect(saved.tasks[1]!.steps[0]).toEqual(expect.objectContaining({ role: null, requireApproval: false }));
  expect(saved.tasks[1]!.steps[0]).not.toHaveProperty('agentId');
  f.snapshot.agents = [...agents];
  await f.render();
  await f.click('Edit');
  await f.change('.wf-plan-step label:nth-child(3) select', 'builder');
  f.snapshot.agents = [unsupported];
  await f.render();
  expect(f.host.querySelector<HTMLSelectElement>('.wf-plan-step label:nth-child(3) select')!.selectedOptions[0]!.disabled).toBe(true);
  await f.click('Save template');
  expect(f.api.saveWorkflowPlan).toHaveBeenCalledTimes(1);
  expect(f.host.querySelector('[role=alert]')?.textContent).toContain('Check the name');
});

it('shows only a private profile check and requires a separate click for resuming', async () => {
  const f = setup();
  const flow: Workflow = { id: 'step-profile', projectId, name: 'Route', state: 'paused', currentStep: 0,
    createdAt: time, updatedAt: time, cardIds: ['existing'], pauseReason: 'approval',
    steps: [{ id: 'step', columnId: 'step0', requireApproval: true, agentId: 'builder' }],
    plan: { runId: 'run', name: 'Build', task: 'Review', after: [], instructions: ['Check contract'] } };
  f.snapshot.workflows = [flow];
  const digest = 'bc'.repeat(32);
  const preview = { digest, name: 'Alex', kind: 'codex', model: 'sample', effort: 'low', role: 'review',
    argumentCount: 2, access: 'full', editMetadata: true, browserOrigin: 'http://127.0.0.1:5000' };
  const confirm = vi.fn().mockResolvedValueOnce(preview).mockResolvedValue(null);
  Object.assign(f.api, { confirmWorkflowPlanProfile: confirm });
  f.api.workflowPlans.mockResolvedValue([{ id: 'old', name: 'Legacy', profileReviewRequired: true }]);
  await f.render();
  const scope = { projectId, workflowId: flow.id, stepIndex: 0, updatedAt: time };
  expect(confirm).toHaveBeenCalledExactlyOnceWith({ ...scope, action: 'preview' });
  expect(f.host.textContent).toContain('save the template again');
  expect(f.host.textContent).toContain('Full access');
  expect(f.host.textContent).toContain('Edit priority and labels');
  expect(f.host.textContent).toContain(preview.browserOrigin);
  expect(f.host.textContent).toContain(digest);
  expect(f.host.textContent).not.toContain('{prompt}');
  await f.click('Confirm profile for this step');
  expect(confirm).toHaveBeenCalledWith({ ...scope, action: 'confirm', digest, confirmed: true });
  expect(f.api.setWorkflowState).not.toHaveBeenCalled();
  await f.click('Allow');
  expect(f.api.setWorkflowState).toHaveBeenCalledTimes(1);
});

async function startPair() {
  const f = setup();
  const link = vi.fn().mockResolvedValue({ canStart: false });
  Object.assign(f.api, { linkWorkflowCards: link });
  f.snapshot.cards.push({ ...f.snapshot.cards[0]!, id: 'later', title: 'Board card', description: 'Private detail' });
  await f.render();
  await f.click('Connect existing cards');
  await f.change('.wf-link-order label:first-child select', 'existing');
  expect(f.host.querySelector<HTMLOptionElement>('.wf-link-order label:last-child [value="existing"]')?.disabled).toBe(true);
  await f.change('.wf-link-order label:last-child select', 'later');
  return { ...f, link };
}

it('links distinct IDs with matching titles in the chosen direction without a template or launch', async () => {
  const f = await startPair();
  await f.click('Reverse order');
  expect(f.link).not.toHaveBeenCalled();
  await f.click('Connect');
  expect(f.link).toHaveBeenCalledExactlyOnceWith({ projectId, first: { id: 'later', updatedAt: time },
    next: { id: 'existing', updatedAt: time }, confirmed: true });
  expect(f.host.textContent).toContain('Cards connected');
  expect(f.api.saveWorkflowPlan).not.toHaveBeenCalled();
  expect(f.api.applyWorkflowPlan).not.toHaveBeenCalled();
  expect(f.api.setWorkflowState).not.toHaveBeenCalled();
});

it('does not silently refresh the selected card version or reuse a preview after editing', async () => {
  const f = await startPair();
  f.snapshot.cards[0] = { ...f.snapshot.cards[0]!, updatedAt: '2026-03-01T10:01:00Z' };
  await f.render();
  expect(f.host.querySelector('[role="alert"]')?.textContent).toContain('selection changed');
  await f.click('Connect');
  await f.click('Plan steps');
  expect(f.link).not.toHaveBeenCalled();
  expect(f.host.querySelector('.wf-plan-editor')).toBeNull();
});

it('carries the exact two cards through a graph edit and creates only explicitly added work', async () => {
  const f = await startPair();
  await f.click('Plan steps');
  expect(f.host.querySelectorAll('.wf-plan-graph .wf-plan-node')).toHaveLength(2);
  expect(f.host.querySelector('.wf-link-identity')?.textContent).toContain('#existi');
  expect(f.host.querySelector('.wf-plan-inspector > label textarea')).toBeNull();
  await f.change('.wf-plan-step textarea', 'Check the restocking rule');
  await f.click('Save template and review');
  const { plan } = f.api.saveWorkflowPlan.mock.calls[0]![0];
  expect(plan.tasks[1].after).toEqual([plan.tasks[0].id]);
  expect(plan.tasks[0].steps[0].instruction).toBe('Check the restocking rule');
  expect(JSON.stringify(plan)).not.toContain('Private detail');
  expect(f.host.querySelector('.wf-card-total')?.textContent).toContain('New cards 0');
  expect(f.link).not.toHaveBeenCalled();
  expect(f.api.applyWorkflowPlan).not.toHaveBeenCalled();
  await f.click('Create drafts');
  expect(f.api.applyWorkflowPlan).toHaveBeenCalledWith(expect.objectContaining({ bindings: [
    { taskId: plan.tasks[0].id, card: { id: 'existing', updatedAt: time } },
    { taskId: plan.tasks[1].id, card: { id: 'later', updatedAt: time } },
  ] }));
});

it('reviews the exact direct link and requires a fresh decision after either card changes', async () => {
  const f = setup();
  const link = vi.fn().mockResolvedValue({});
  Object.assign(f.api, { linkWorkflowCards: link });
  f.snapshot.cards.push({ ...f.snapshot.cards[0]!, id: 'later', title: 'Preview' });
  f.snapshot.directLinks = [{ firstId: 'existing', nextId: 'later', revision: 3 }];
  await f.render();
  expect(f.host.querySelector('.wf-order')?.textContent).toContain('#later');
  await f.click('Remove link · Board card → Preview');
  await f.click('Cancel');
  expect(link).not.toHaveBeenCalled();
  await f.click('Remove link · Board card → Preview');
  f.snapshot.directLinks = [{ firstId: 'existing', nextId: 'later', revision: 4 }];
  await f.render();
  expect(f.host.querySelector('.wf-order [role="alert"]')?.textContent).toContain('selection changed');
  await f.click('Remove link');
  expect(link).not.toHaveBeenCalled();
  await f.click('Cancel');
  await f.click('Remove link · Board card → Preview');
  await f.click('Remove link');
  expect(link).toHaveBeenCalledExactlyOnceWith({ projectId, first: { id: 'existing', updatedAt: time },
    next: { id: 'later', updatedAt: time }, confirmed: true, remove: { revision: 4 } });
});

it.each([
  ['empty', 'Game logic and HUD', 4],
  ['game', 'Game logic and HUD', 4],
  ['website', 'Website launch', 5],
  ['fix', 'Bug fix', 4],
] as const)('opens a matching %s example without saving cards or starting agents', async (value, label, count) => {
  const f = setup();
  await f.render();
  await f.change('.wf-plan-start select', value);
  const section = f.host.querySelector('.wf-sample')!;
  expect(section.querySelector('h3')?.textContent).toBe(label);
  const preview = [...section.querySelectorAll('.wf-sample-level span')].map(node => node.textContent);
  expect(preview).toHaveLength(count);
  await f.click('Edit example');
  const nodes = [...f.host.querySelectorAll('.wf-plan-node')];
  expect(nodes).toHaveLength(count);
  for (const title of preview) expect(nodes.some(node => node.textContent?.includes(title!))).toBe(true);
  expect(f.api.saveWorkflowPlan).not.toHaveBeenCalled();
  expect(f.api.applyWorkflowPlan).not.toHaveBeenCalled();
  expect(f.api.setWorkflowState).not.toHaveBeenCalled();
});

it('hides the example while the library cannot be verified or an active plan exists', async () => {
  const f = setup();
  f.api.workflowPlans.mockRejectedValueOnce(new Error('Unavailable'));
  await f.render();
  expect(f.host.querySelector('.wf-sample')).toBeNull();
  expect(f.host.querySelector('[role=alert]')).toBeTruthy();
  f.snapshot.workflows = [flow('Prepare', [])];
  await act(async () => f.host.querySelector<HTMLButtonElement>('[role=alert] button')!.click());
  expect(f.host.querySelector('[role=alert]')).toBeNull();
  expect(f.host.querySelector('.wf-sample')).toBeNull();
});
