// @vitest-environment jsdom
import './native-dialog';
import { STUDIO_REPOSITORY_REQUIRED, WORKTREE_REPOSITORY_REQUIRED } from '../../src/shared/project-git-setup';
import { act, useState } from 'react';
import { IdeaTaskPlan } from '../../src/renderer/components/IdeaTaskPlan';
import { WorkflowView } from '../../src/renderer/components/WorkflowView';
import { createRoot } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, onTestFinished, vi } from 'vitest';
import { WorkflowPlanEditor } from '../../src/renderer/components/WorkflowPlanEditor';
import { WorkflowPlanLibrary } from '../../src/renderer/components/WorkflowPlanLibrary';
import { ConversationPlanButton, ConversationPlanProvider } from '../../src/renderer/components/ConversationPlan';
import { UiLanguageContext } from '../../src/renderer/ui-language';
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
  return { host, root, api, render, click, change, snapshot, leave: () => leave?.() };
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

it.each(['local', 'team', 'append', 'missing', 'denied', 'replaced', 'cancel', 'single', 'parallel', 'earlier', 'mine', 'allMine', 'manual', 'ambiguous', 'disabled', 'configured'] as const)(
  'hands only confirmed local cards to the existing workflow form (%s)', async mode => {
    const f = setup();
    if (mode === 'single') f.snapshot.workflowLimits = { project: 4, device: 2 };
    const card = f.snapshot.cards[0]!;
    if (['single', 'parallel', 'earlier', 'mine', 'allMine', 'manual', 'ambiguous', 'disabled', 'configured', 'missing'].includes(mode)) {
      f.snapshot.columns = columns.map((col, index) => index === 1 || (mode === 'ambiguous' && index === 2)
        ? { ...col, name: 'Executing', agentId: mode === 'configured' ? 'builder' : null } : col);
      f.snapshot.agents = [{ ...agents[0]!, enabled: mode !== 'disabled' }, { ...agents[0]!, id: 'hidden', enabled: false }];
    }
    if (mode !== 'missing') f.snapshot.cards.push({ ...card, id: 'later', title: 'Preview' });
    f.snapshot.cards.push({ ...card, id: 'else', title: 'Other work' });
    const personal = mode === 'mine' || mode === 'allMine';
    if (personal) {
      // The English UI can reopen cards originally created in German.
      const phrase = 'Ich erledige und bestätige den Schritt selbst';
      const marked = 'Check the menu\r\n\r\n' + phrase;
      card.description = mode === 'mine' ? marked + '\n\nReassigned' : marked;
      f.snapshot.cards[1]!.description = mode === 'mine' ? 'Suggest a test using ' + phrase : marked;
      f.snapshot.cards.push({ ...card, id: 'phone', title: 'Phone check', description: marked });
    }
    if (mode === 'earlier') {
      f.snapshot.cards.push({ ...card, id: 'menu', title: 'Menu' }, { ...card, id: 'prices', title: 'Prices' });
      f.snapshot.cardWaits = {
        existing: [{ cardId: 'prices', title: 'Prices', source: 'manual', state: 'open', revision: 1 }],
        later: [{ cardId: 'existing', title: 'Board card', source: 'manual', state: 'open', revision: 1 }],
        prices: [{ cardId: 'menu', title: 'Menu', source: 'manual', state: 'open', revision: 1 }],
      };
    }
    const team = mode === 'team' ? { workspaceId: 'w', expectedMemberId: 'm' } : undefined;
    const receipt = { state: 'complete', planId: 'receipt', cardIds: ['existing', 'later', ...(personal ? ['phone'] : [])], appended: mode === 'append' };
    if (mode === 'single') {
      for (let i = 1; i <= 27; i++) {
        const id = 'task-' + i;
        f.snapshot.cards.push({ ...card, id, title: 'Task ' + i });
        receipt.cardIds.push(id);
      }
    }
    const transfer = vi.fn().mockResolvedValueOnce(receipt);
    if (mode === 'denied') transfer.mockRejectedValueOnce(Error('Changed scope'));
    else transfer.mockResolvedValueOnce(mode === 'replaced' ? { ...receipt, cardIds: ['existing', 'else'] } : receipt);
    const pending = Promise.withResolvers<{ id: string }>();
    const create = vi.fn(() => pending.promise);
    const git = vi.fn(async () => ({ status: 'plain', path: 'example', root: null }));
    const starterCards = vi.fn();
    Object.assign(f.api, {
      projectPlanning: vi.fn(), starterCards, taskTransfer: transfer, createWorkflow: create, projectGitSetup: git,
      workflowAgentSettings: vi.fn().mockResolvedValue({ agentId: '', model: '', effort: '' }),
      reviewedPlans: vi.fn().mockResolvedValue([]), reviewRules: vi.fn().mockResolvedValue([]),
      queueOutlook: vi.fn().mockResolvedValue(null), queueResults: vi.fn().mockResolvedValue(null),
    });
    const open = vi.fn();
    function Handoff() {
      const [inWorkflows, show] = useState(false);
      return <UiLanguageContext.Provider value="en">
        <ConversationPlanProvider pageKey={team ? JSON.stringify(['w', projectId, 'm']) : projectId}
          workflows={inWorkflows} open={() => { open(); show(true); return true; }}>
          {inWorkflows ? <WorkflowView snapshot={f.snapshot} mutate={fn => fn()} /> :
            <IdeaTaskPlan scope={{ projectId, ...(team && { team }) }} />}
        </ConversationPlanProvider>
      </UiLanguageContext.Provider>;
    }
    await act(async () => f.root.render(<Handoff />));
    await f.click('Plan with the team manager');
    const go = Array.from(document.querySelectorAll<HTMLButtonElement>('.itp-receipt button')).find(b => b.textContent === 'Plan a workflow');
    if (team || mode === 'append') {
      expect(go).toBeUndefined();
      expect(transfer).toHaveBeenCalledOnce();
      expect(open).not.toHaveBeenCalled();
      return;
    }
    await act(async () => go!.click());
    expect(transfer).toHaveBeenCalledTimes(2);
    expect(transfer).toHaveBeenLastCalledWith({ projectId, action: 'read' });
    if (mode === 'denied' || mode === 'replaced') {
      expect(open).not.toHaveBeenCalled();
      expect(document.querySelector('.itp-dialog [role=alert]')).toBeTruthy();
      return;
    }
    expect(open).toHaveBeenCalledOnce();
    expect(starterCards).not.toHaveBeenCalled();
    expect(create).not.toHaveBeenCalled();
    expect(f.api.setWorkflowState).not.toHaveBeenCalled();
    const form = f.host.querySelector<HTMLFormElement>('.workflow-draft-modal form')!;
    const submit = form.querySelector<HTMLButtonElement>('button[type=submit]')!;
    expect(submit.disabled).toBe(true);
    expect(git).not.toHaveBeenCalled();
    expect(form.querySelectorAll('.step-main :checked')).toHaveLength(0);
    const quick = () => form.querySelector<HTMLSelectElement>('.wf-parallel-setup select');
    const prepare = () => form.querySelector<HTMLButtonElement>('.wf-parallel-setup button');
    if (mode === 'single') {
      const row = (title: string) => Array.from(form.querySelectorAll<HTMLInputElement>('.option-grid input'))
        .find(el => el.parentElement!.textContent === title)!;
      const count = () => form.querySelectorAll('.option-grid input:checked').length;
      const toggle = () => form.querySelector<HTMLButtonElement>('.wf-card-selection button')!;
      expect(form.textContent).toContain('Concurrent runs in this project · up to 4.');
      expect(form.textContent).toContain('Across this device · up to 2.');
      expect(count()).toBe(29);
      await f.change('.wf-parallel-setup select', 'builder');
      expect(toggle()?.textContent).toBe('Deselect all');
      toggle().focus();
      await act(async () => toggle().click());
      expect(document.activeElement).toBe(toggle());
      expect(form.textContent).not.toContain('Concurrent runs');
      expect(count()).toBe(0);
      expect(submit.disabled).toBe(true);
      expect(prepare()?.disabled).toBe(true);
      expect(toggle().textContent).toBe('Select all plan cards');
      await act(async () => toggle().click());
      expect(count()).toBe(29);
      expect(row('Other work').checked).toBe(false);
      await act(async () => toggle().click());
      await act(async () => row('Preview').click());
      expect(count()).toBe(1);
      expect(quick()?.value).toBe('builder');
      expect(prepare()?.textContent).toBe('Set up the step');
      await act(async () => row('Board card').click());
      expect(prepare()?.textContent).toBe('Set up parallel work');
      await act(async () => row('Board card').click());
      expect(quick()?.value).toBe('builder');
      expect(form.querySelector('.dialog-actions small')!.textContent).toContain('“Set up the step”');
      expect(git).not.toHaveBeenCalled();
      await act(async () => prepare()!.click());
      expect(git).toHaveBeenCalledExactlyOnceWith({ action: 'inspect', projectId });
      expect(create).not.toHaveBeenCalled();
      await act(async () => submit.click());
      expect(create).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
        cardIds: ['later'], taskPlanId: receipt.planId,
        steps: [expect.objectContaining({ agentId: 'builder', useWorktree: true, parallel: false })],
      }));
      expect(f.api.setWorkflowState).not.toHaveBeenCalled();
      return;
    }
    if (personal) {
      const row = (name: string) => Array.from(form.querySelectorAll<HTMLInputElement>('.option-grid input'))
        .find(el => el.parentElement!.textContent?.startsWith(name))!;
      const skip = () => form.querySelector<HTMLButtonElement>('.wf-own-cards button');
      expect(form.querySelectorAll('.wf-own-task')).toHaveLength(mode === 'mine' ? 1 : 3);
      expect(row('Phone check').checked).toBe(true);
      expect(form.querySelector('.wf-own-cards')?.textContent).toContain('every selected card');
      expect(quick()?.value).toBe('');
      if (mode === 'allMine') {
        expect(skip()).toBeNull();
        expect(create).not.toHaveBeenCalled();
        return;
      }
      skip()!.focus();
      await act(async () => skip()!.click());
      expect(document.activeElement).toBe(skip());
      expect(row('Phone check').checked).toBe(false);
      expect(row('Other work').checked).toBe(false);
      expect(form.querySelector('.wf-own-cards')?.textContent).toContain('stay on the board');
      expect(quick()?.value).toBe('');
      await act(async () => skip()!.click());
      expect(row('Phone check').checked).toBe(true);
      expect(document.activeElement).toBe(skip());
      await act(async () => row('Phone check').click());
      expect(quick()?.value).toBe('');
      await act(async () => row('Other work').click());
      expect(quick()).toBeNull();
      await act(async () => row('Other work').click());
      await act(async () => row('Preview').click());
      expect(quick()?.value).toBe('');
      await act(async () => row('Preview').click());
      expect(quick()?.value).toBe('');
      await f.change('.wf-parallel-setup select', 'builder');
      await act(async () => prepare()!.click());
      expect(create).not.toHaveBeenCalled();
      await act(async () => submit.click());
      expect(create).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
        cardIds: ['existing', 'later'], taskPlanId: receipt.planId,
        steps: [expect.objectContaining({ agentId: 'builder', parallel: true, useWorktree: true })],
      }));
      expect(starterCards).not.toHaveBeenCalled();
      expect(f.api.setWorkflowState).not.toHaveBeenCalled();
      return;
    }
    if (mode === 'earlier') {
      const earlier = () => form.querySelector<HTMLButtonElement>('.wf-prerequisites button')!;
      const chosen = () => Array.from(form.querySelectorAll('.option-grid input:checked'), el => el.parentElement!.textContent);
      const firstCard = form.querySelector<HTMLInputElement>('.option-grid input')!;
      await f.change('.wf-parallel-setup select', 'builder');
      await act(async () => firstCard.click());
      expect(chosen()).toEqual(['Preview']);
      expect(earlier().textContent).toContain('(3)');
      expect(quick()?.value).toBe('builder');
      await act(async () => earlier().click());
      expect(chosen()).toEqual(['Board card', 'Preview', 'Menu', 'Prices']);
      await act(async () => earlier().click());
      expect(chosen()).toEqual(['Preview']);
      expect(quick()?.value).toBe('builder');
      expect(prepare()?.textContent).toBe('Set up the step');
      const selection = form.querySelector<HTMLButtonElement>('.wf-card-selection button')!;
      await act(async () => selection.click());
      await act(async () => selection.click());
      expect(quick()?.value).toBe('builder');
      await f.change('.wf-parallel-setup select', '');
      expect(chosen()).toEqual(['Board card', 'Preview']);
      expect(earlier().textContent).toContain('(2)');
      expect(form.querySelector('.wf-prerequisites')?.textContent).toContain('Menu');
      expect(form.querySelector('.wf-prerequisites')?.textContent).toContain('Prices');
      earlier().focus();
      await act(async () => earlier().click());
      expect(document.activeElement).toBe(earlier());
      expect(chosen()).toEqual(['Board card', 'Preview', 'Menu', 'Prices']);
      expect(earlier().textContent).toContain('Undo');
      await act(async () => earlier().click());
      expect(chosen()).toEqual(['Board card', 'Preview']);
      expect(document.activeElement).toBe(earlier());
      expect(create).not.toHaveBeenCalled();
      expect(git).not.toHaveBeenCalled();
      await act(async () => earlier().click());
      expect(quick()?.value).toBe('');
      // Four cards in one line never run together. The step says so and does not promise more.
      expect(form.querySelector('.wf-parallel-setup')!.textContent).toContain('run one after another');
      expect(prepare()!.textContent).toBe('Set up the step');
      expect(form.querySelector('.dialog-actions small')!.textContent).toContain('“Set up the step”');
      await f.change('.wf-parallel-setup select', 'builder');
      await act(async () => prepare()!.click());
      expect(form.querySelector('.project-git-setup')).toBeTruthy();
      expect(form.textContent).not.toMatch(/parallel work/i);
      expect(create).not.toHaveBeenCalled();
      await act(async () => submit.click());
      expect(create).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
        cardIds: ['menu', 'prices', 'existing', 'later'], taskPlanId: receipt.planId,
        steps: [expect.objectContaining({ agentId: 'builder', parallel: false, useWorktree: true })],
      }));
      expect(starterCards).not.toHaveBeenCalled();
      expect(f.api.setWorkflowState).not.toHaveBeenCalled();
      return;
    }
    if (mode === 'parallel' || mode === 'manual') {
      expect(quick()?.value).toBe('');
      expect(prepare()?.disabled).toBe(true);
      expect(prepare()!.textContent).toBe('Set up parallel work');
      expect(Array.from(quick()!.options, option => option.value)).toEqual(['', 'builder']);
      const extra = form.querySelectorAll<HTMLInputElement>('.option-grid input')[2]!;
      await act(async () => extra.click());
      expect(quick()).toBeNull();
      await act(async () => extra.click());
      await f.change('.wf-parallel-setup select', 'builder');
      expect(git).not.toHaveBeenCalled();
      expect(submit.disabled).toBe(true);
      expect(prepare()?.disabled).toBe(false);
      await act(async () => prepare()!.click());
      const chosen = form.querySelector<HTMLElement>('.workflow-step-row[data-selected]')!;
      expect(quick()).toBeNull();
      expect(chosen.textContent).toContain('Executing');
      expect(chosen.querySelector('select')?.value).toBe('builder');
      expect(document.activeElement).toBe(chosen.querySelector('select'));
      expect(chosen.querySelectorAll('input:checked')).toHaveLength(3);
      expect(git).toHaveBeenCalledExactlyOnceWith({ action: 'inspect', projectId });
      expect(create).not.toHaveBeenCalled();
      expect(f.api.setWorkflowState).not.toHaveBeenCalled();
      if (mode === 'manual') {
        await f.change('.workflow-step-row[data-selected] select', '');
        expect(chosen.querySelectorAll('input:checked')).toHaveLength(1);
        expect(form.querySelector('.project-git-setup')).toBeNull();
        await act(async () => submit.click());
        expect(create).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ steps: [
          expect.objectContaining({ columnId: 'step1', agentId: null, parallel: false, useWorktree: false })] }));
        expect(f.api.setWorkflowState).not.toHaveBeenCalled();
        return;
      }
    } else {
      expect(quick()).toBeNull();
    }
    if (mode === 'cancel' || mode === 'disabled' || mode === 'ambiguous' || mode === 'configured') {
      await act(async () => form.querySelector<HTMLButtonElement>('.dialog-actions .secondary-button')!.click());
      expect(f.host.querySelector('form.dialog')).toBeNull();
      expect(create).not.toHaveBeenCalled();
      return;
    }
    if (mode !== 'parallel') await act(async () => form.querySelectorAll<HTMLInputElement>('.step-main input')[1]!.click());
    if (mode === 'missing') {
      expect(form.querySelector('[role=alert]')?.textContent).toContain('card selection has changed');
      expect(submit.disabled).toBe(true);
      expect(create).not.toHaveBeenCalled();
      return;
    }
    expect([...form.querySelectorAll('.option-grid input:checked')].map(e => e.parentElement!.textContent)).toEqual(['Board card', 'Preview']);
    if (mode !== 'parallel') {
      await f.change('.workflow-step-row[data-selected] select', 'builder');
      await act(async () => form.querySelector<HTMLInputElement>('.workflow-step-row[data-selected] .approval-check:nth-child(3) input')!.click());
    }
    expect(git).toHaveBeenCalledExactlyOnceWith({ action: 'inspect', projectId });
    expect([...form.querySelectorAll('.project-git-setup button')].map(button => button.textContent)).toEqual(['Set up Git here', 'Check again']);
    expect(submit.disabled).toBe(false);
    await act(async () => { submit.click(); submit.click(); });
    expect(create).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ name: 'Atlas', projectId, taskPlanId: receipt.planId, cardIds: ['existing', 'later'],
      steps: [expect.objectContaining({ columnId: 'step1', agentId: 'builder', useWorktree: true, parallel: mode === 'parallel', requireApproval: false })] }));
    expect(submit.disabled).toBe(true);
    f.snapshot.workflows.push({ id: 'draft', projectId, name: 'Atlas', cardIds: ['existing', 'later'], state: 'draft',
      currentStep: 0, createdAt: time, updatedAt: time, steps: [{ id: 'build-step', columnId: 'step1',
        agentId: 'builder', requireApproval: false, useWorktree: true, parallel: mode === 'parallel' }] });
    await act(async () => { pending.resolve({ id: 'draft' }); });
    expect(f.host.querySelector('.workflow-draft-modal')).toBeNull();
    expect(document.activeElement?.id).toBe('workflow-draft');
    expect(f.host.querySelector<HTMLButtonElement>('#workflow-draft .workflow-actions .primary-button')?.disabled).toBe(true);
    expect(f.api.setWorkflowState).not.toHaveBeenCalled();
    expect(starterCards).not.toHaveBeenCalled();
  });


it.each(['draft', 'disabled', 'fixed', 'fixed duplicate', 'fixed removed', 'override', 'duplicate', 'legacy', 'unrelated'] as const)(
  'offers a safe path to profile settings for a %s workflow', async kind => {
    const f = setup(), help = vi.fn();
    const fixed = kind.startsWith('fixed');
    const available = { ...agents[0]!, id: 'second', name: 'Bee', command: 'bee', enabled: !fixed };
    f.snapshot.agents = [{ ...agents[0]!, enabled: kind !== 'disabled' }, available];
    const draft = kind === 'draft' || kind === 'override';
    const message = kind === 'legacy' ? 'Agent executable or supported Node shim not found: /fixture/location'
      : kind === 'unrelated' ? 'Review is open'
      : fixed ? 'Der fest gewählte Agent „Bee“ ist abgeschaltet. Schalte ihn ein oder wähle an der Karte einen anderen oder „Nach Spalte“.'
      : kind === 'disabled' ? 'Das Profil „Alex“ ist deaktiviert. Prüfe die Auswahl unter „Agenten“.'
      : 'Das Programm für „Alex“ fehlt. Prüfe unter „Agenten“ den Programmpfad und versuche es erneut.';
    if (kind === 'duplicate') f.snapshot.agents.push({ ...agents[0]!, id: 'duplicate' });
    if (kind === 'fixed duplicate') f.snapshot.agents.push({ ...available, id: 'another' });
    if (kind === 'override' || kind === 'fixed' || kind === 'fixed duplicate')
      f.snapshot.cardAgents = { existing: { agentId: 'second', model: null, effort: null } };
    f.snapshot.workflows = [{ id: 'flow', projectId, name: 'Build', cardIds: ['existing'], state: draft ? 'draft' : 'paused',
      currentStep: 0, createdAt: time, updatedAt: time,
      ...(!draft && { startError: { at: time, message } }),
      steps: [{ id: 'step', columnId: 'step1', agentId: kind === 'fixed removed' ? 'second' : 'builder', cardAgentFirst: true, requireApproval: false }] }];
    const locateAgents = vi.fn(async () => f.snapshot.agents.map(({ id, kind: type, command }) => ({
      profileId: id, kind: type, command, status: id === 'second' ? 'found' : 'missing', available: id === 'second',
    })));
    Object.assign(f.api, {
      workflowAgentSettings: vi.fn().mockResolvedValue({ agentId: '', model: '', effort: '' }),
      reviewedPlans: vi.fn().mockResolvedValue([]), reviewRules: vi.fn().mockResolvedValue([]),
      queueOutlook: vi.fn().mockResolvedValue(null), queueResults: vi.fn().mockResolvedValue(null), locateAgents,
    });
    await act(async () => f.root.render(<WorkflowView language="en" snapshot={f.snapshot} mutate={fn => fn()} onOpenProfile={help} />));
    const flow = f.host.querySelector('#workflow-flow')!;
    const link = flow.querySelector<HTMLButtonElement>('.wf-profile-help');
    expect(flow.textContent).not.toContain('/fixture/location');
    if (kind === 'unrelated' || kind === 'override') {
      expect(link).toBeNull();
    } else {
      expect(link?.textContent?.trim()).toBe('Check profile');
      expect(flow.textContent).not.toContain('Ready for the first run.');
      await act(async () => link!.click());
      const expected = kind === 'fixed' ? 'second' : fixed || kind === 'duplicate' || kind === 'legacy' ? undefined : 'builder';
      expect(help).toHaveBeenCalledWith('flow', expected);
    }
    expect(f.api.setWorkflowState).not.toHaveBeenCalled();
  });

it.each(['free', 'done', 'chain', 'one card', 'manual', 'team', 'game', 'unknown'] as const)('says that a step takes free cards one after another (%s)', async mode => {
  const f = setup(), create = vi.fn(async () => ({ id: 'draft' }));
  const card = f.snapshot.cards[0]!;
  f.snapshot.cards.push({ ...card, id: 'menu', title: 'Menu' }, { ...card, id: 'prices', title: 'Prices' });
  const wait = (cardId: string, state: 'open' | 'done') => [{ cardId, title: cardId, source: 'manual' as const, state, revision: 1 }];
  if (mode === 'chain') f.snapshot.cardWaits = { menu: wait('existing', 'open'), prices: wait('menu', 'open') };
  if (mode === 'done') f.snapshot.cardWaits = { menu: wait('existing', 'done'), prices: wait('menu', 'open') };
  if (mode === 'team') f.snapshot.team = { workspaceId: 'w', revisions: {} };
  Object.assign(f.api, {
    workflowAgentSettings: vi.fn().mockResolvedValue({ agentId: '', model: '', effort: '' }),
    projectGitSetup: vi.fn().mockResolvedValue({ path: 'example', status: 'connected' }),
    reviewedPlans: vi.fn().mockResolvedValue([]), reviewRules: vi.fn().mockResolvedValue([]),
    queueOutlook: vi.fn().mockResolvedValue(null), queueResults: vi.fn().mockResolvedValue(null), createWorkflow: create,
    ...(mode !== 'free' && { projectStudio: mode === 'unknown' ? vi.fn().mockRejectedValue(new Error('example'))
      : vi.fn().mockResolvedValue({ place: mode === 'game' ? { key: 'example', name: 'Example game' } : null }) }),
  });
  await act(async () => f.root.render(<UiLanguageContext.Provider value="en">
    <WorkflowView snapshot={f.snapshot} mutate={fn => fn()} />
  </UiLanguageContext.Provider>));
  await f.click('Workflow for existing cards');
  const modal = f.host.querySelector<HTMLDialogElement>('.workflow-draft-modal')!;
  const click = (item: Element) => act(async () => (item as HTMLElement).click());
  const hint = () => modal.querySelector('.wf-side-by-side');
  await f.change('.wf-draft-body > label input', 'Shop');
  const boxes = [...modal.querySelectorAll('.option-grid input')];
  for (const box of mode === 'one card' ? boxes.slice(0, 1) : boxes) await click(box);
  const [, build, test] = modal.querySelectorAll('.step-main input');
  await click(build!);
  await click(test!);
  expect(hint()).toBeNull();
  if (mode !== 'manual') for (const row of modal.querySelectorAll('.workflow-step-row[data-selected] select')) await act(async () => {
    (row as HTMLSelectElement).value = 'builder';
    row.dispatchEvent(new Event('change', { bubbles: true }));
  });
  if (mode !== 'free' && mode !== 'done') { expect(hint()).toBeNull(); return; }
  // One hint for the form, at the step where the cards begin.
  expect(modal.querySelectorAll('.wf-side-by-side')).toHaveLength(1);
  expect(hint()!.closest('.workflow-step-row')!.textContent).toContain('Build');
  expect(hint()!.textContent).toContain(mode === 'free' ? '3 cards could start' : '2 cards could start');
  await click(hint()!.querySelector('button')!);
  expect(hint()).toBeNull();
  const chosen = [...modal.querySelectorAll<HTMLInputElement>('.workflow-step-row[data-selected] .approval-check input')];
  expect(chosen.map(box => box.checked)).toEqual([false, true, true, false, false, false, false, false]);
  expect(document.activeElement).toBe(chosen[1]);
  await click(modal.querySelector('button[type=submit]')!);
  expect(create).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ steps: [
    expect.objectContaining({ columnId: 'step1', useWorktree: true, parallel: true }),
    expect.objectContaining({ columnId: 'step2', useWorktree: false, parallel: false })] }));
  expect(f.api.setWorkflowState).not.toHaveBeenCalled();
});

it.each(['working folder', 'missing', 'review'] as const)('protects the %s choice when a draft profile changes', async mode => {
  const f = setup();
  const codex = { ...agents[0]!, id: 'editor', kind: 'codex' as const, name: 'Edit', command: 'codex' };
  const claude = { ...codex, name: 'Third', id: 'third', kind: 'claude' as const, command: 'claude' };
  const enabled = [codex, { ...codex, name: 'Second', id: 'second' }, claude, agents[0]!];
  f.snapshot.agents = enabled;
  const locateAgents = vi.fn(async () => enabled.map(({ id, kind, command }) => ({
    profileId: id, kind, command, status: id === 'builder' ? 'missing' : 'found', available: id !== 'builder',
  })));
  const create = vi.fn(async () => ({ id: 'draft' }));
  Object.assign(f.api, {
    workflowAgentSettings: vi.fn().mockResolvedValue({ agentId: '', model: '', effort: '' }),
    projectGitSetup: vi.fn().mockResolvedValue({ path: 'example', status: 'connected' }),
    reviewedPlans: vi.fn().mockResolvedValue([]), reviewRules: vi.fn().mockResolvedValue([]),
    queueOutlook: vi.fn().mockResolvedValue(null), queueResults: vi.fn().mockResolvedValue(null),
    locateAgents, createWorkflow: create,
  });
  await act(async () => f.root.render(<UiLanguageContext.Provider value="en">
    <WorkflowView snapshot={f.snapshot} mutate={fn => fn()} />
  </UiLanguageContext.Provider>));
  // The planner outside this form can already have asked for its own Codex profiles.
  locateAgents.mockClear();
  await f.click('Workflow for existing cards');
  const modal = f.host.querySelector<HTMLDialogElement>('.workflow-draft-modal')!;
  expect(modal.querySelector('.wf-parallel-setup')).toBeNull();
  const row = '.workflow-step-row[data-selected]';
  const agent = row + ' select';
  const click = (selector: string) => act(async () => modal.querySelector<HTMLInputElement>(selector)!.click());
  await f.change('.wf-draft-body > label input', 'Build');
  await click('.option-grid input');
  await click('.step-main input');
  await f.change(agent, 'editor');
  const choices = [...modal.querySelectorAll<HTMLInputElement>(row + ' .approval-check input')];
  const [, copies, parallel, review] = choices;
  await act(async () => copies!.click());
  if (mode === 'review') {
    await act(async () => review!.click());
    expect(copies!.disabled).toBe(true);
    expect(parallel!.disabled).toBe(true);
    expect(modal.querySelector<HTMLOptionElement>(agent + ' option[value="builder"]')?.disabled).toBe(true);
    // Codex and Claude Code can be held to reading, a program of one's own cannot.
    for (const id of ['second', 'third']) {
      expect(modal.querySelector<HTMLOptionElement>(`${agent} option[value="${id}"]`)?.disabled).toBe(false);
      await f.change(agent, id);
      expect(modal.querySelector<HTMLSelectElement>(agent)!.value).toBe(id);
      expect(review!.checked).toBe(true);
      expect(review!.disabled).toBe(false);
      expect(copies!.checked).toBe(true);
    }
    await act(async () => review!.click());
    expect(copies!.disabled).toBe(false);
    expect(parallel!.disabled).toBe(false);
    return;
  }
  await act(async () => parallel!.click());
  await f.change(agent, mode === 'missing' ? 'builder' : 'second');
  if (mode === 'missing') {
    expect(locateAgents).toHaveBeenCalledExactlyOnceWith({ profileIds: ['editor', 'second', 'third', 'builder'], refresh: false });
    expect(modal.querySelector(row + ' .agent-availability')?.textContent).toContain('Program missing');
    expect(modal.querySelector('.dialog-actions small')?.textContent).toContain('Alex');
    expect(modal.querySelector<HTMLButtonElement>('button[type=submit]')?.disabled).toBe(false);
    expect(create).not.toHaveBeenCalled();
    await f.change(agent, 'second');
    expect(modal.querySelector(row + ' .agent-availability')).toBeNull();
    expect(modal.querySelector('.dialog-actions small')?.textContent).not.toContain('Alex');
  }
  expect(copies!.checked).toBe(true);
  expect(parallel!.checked).toBe(true);
  await click('button[type=submit]');
  expect(create).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ steps: [
    expect.objectContaining({ agentId: 'second', useWorktree: true, parallel: true, qualityReview: false })] }));
  expect(f.api.setWorkflowState).not.toHaveBeenCalled();
});

it('explains an invalid review before saving and keeps any save error inside the draft', async () => {
  const f = setup();
  f.snapshot.agents = ['Writer', 'Reviewer'].map(name => ({
    ...agents[0]!, id: name, name, kind: name === 'Writer' ? 'codex' as const : 'claude' as const, command: 'sample',
  }));
  const create = vi.fn()
    .mockRejectedValueOnce(new Error("Error invoking remote method 'studio:createWorkflow': Error: Example card was moved"))
    .mockResolvedValueOnce({ id: 'draft' });
  Object.assign(f.api, {
    workflowAgentSettings: vi.fn().mockResolvedValue({ agentId: '', model: '', effort: '' }),
    projectGitSetup: vi.fn().mockResolvedValue({ path: 'example', status: 'connected' }),
    reviewedPlans: vi.fn().mockResolvedValue([]), reviewRules: vi.fn().mockResolvedValue([]),
    queueOutlook: vi.fn().mockResolvedValue(null), queueResults: vi.fn().mockResolvedValue(null), createWorkflow: create,
  });
  const globalError = vi.fn();
  await act(async () => f.root.render(<UiLanguageContext.Provider value="en">
    <WorkflowView snapshot={f.snapshot} mutate={fn => fn().catch(error => { globalError(error); return null; })} />
  </UiLanguageContext.Provider>));
  await f.click('Workflow for existing cards');
  const dialog = f.host.querySelector<HTMLDialogElement>('.workflow-draft-modal')!;
  const submit = dialog.querySelector<HTMLButtonElement>('button[type=submit]')!;
  const feedback = () => dialog.querySelector<HTMLElement>('.dialog-actions small')!;
  const click = (selector: string) => act(async () => dialog.querySelector<HTMLInputElement>(selector)!.click());
  const first = '.workflow-step-row:nth-child(1)', second = '.workflow-step-row:nth-child(2)', third = '.workflow-step-row:nth-child(3)';
  await f.change('.wf-draft-body > label input', 'Build');
  await click('.option-grid input');
  await click(second + ' .step-main input');
  await f.change(second + ' select', 'Reviewer');
  await click(second + ' .approval-check:nth-child(3) input');
  await click(second + ' .approval-check:nth-child(5) input');
  expect(submit.disabled).toBe(true);
  expect(feedback().textContent).toContain('earlier agent step');
  await click(first + ' .step-main input');
  await f.change(first + ' select', 'Reviewer');
  expect(submit.disabled).toBe(true);
  expect(feedback().textContent).toContain('different profile for the review');
  await f.change(first + ' select', 'Writer');
  expect(submit.disabled).toBe(false);
  await click(third + ' .step-main input');
  expect(submit.disabled).toBe(true);
  expect(feedback().textContent).toContain('last step');
  await click(third + ' .step-main input');
  expect(create).not.toHaveBeenCalled();
  await click('button[type=submit]');
  expect(create).toHaveBeenCalledOnce();
  expect(globalError).not.toHaveBeenCalled();
  expect(feedback().textContent).toBe('Example card was moved');
  expect(feedback().getAttribute('role')).toBe('alert');
  expect(document.activeElement).toBe(feedback());
  expect(dialog.querySelectorAll('.workflow-step-row[data-selected]')).toHaveLength(2);
  await f.change('.wf-draft-body > label input', 'Try again');
  expect(feedback().textContent).not.toContain('Example card was moved');
  expect(submit.disabled).toBe(false);
  await click('button[type=submit]');
  expect(create).toHaveBeenCalledTimes(2);
  expect(f.host.querySelector('.workflow-draft-modal')).toBeNull();
  expect(f.api.setWorkflowState).not.toHaveBeenCalled();
});

it('shows real cards and open prerequisites in a saved local draft without offering a run as complete', async () => {
  const f = setup();
  Object.assign(f.api, {
    workflowAgentSettings: vi.fn().mockResolvedValue({ agentId: '', model: '', effort: '' }),
    projectGitSetup: vi.fn(async () => ({ status: 'plain', path: 'example', root: null })),
    reviewedPlans: vi.fn().mockResolvedValue([]), reviewRules: vi.fn().mockResolvedValue([]),
    queueOutlook: vi.fn().mockResolvedValue(null), queueResults: vi.fn().mockResolvedValue(null),
  });
  const first = f.snapshot.cards[0]!;
  const titles = ['Meals', 'Drinks', 'Total', 'Check the menu', 'Preview', 'Review', 'Publish'];
  f.snapshot.cards = titles.map((title, i) => ({ ...first, title, id: 'm' + i }));
  const ids = f.snapshot.cards.map(card => card.id);
  f.snapshot.workflows = [{ id: 'draft', projectId, name: 'Cafe', cardIds: ids, state: 'draft',
    currentStep: 0, createdAt: time, updatedAt: time, steps: [{ id: 'step', columnId: 'step1',
      agentId: 'builder', requireApproval: false, useWorktree: true, parallel: true }] }];
  f.snapshot.cardWaits = { m2: [
    { cardId: 'm0', title: 'Former title', source: 'manual', state: 'open', revision: 1 },
    { cardId: 'm1', title: 'Drinks', source: 'manual', state: 'open', revision: 1 },
  ], m3: [{ cardId: 'm2', title: 'Total', source: 'manual', state: 'confirm', revision: 1 }] };
  const open = vi.fn();
  const render = (fromCardId?: string) => act(async () => f.root.render(<WorkflowView language="en" snapshot={{ ...f.snapshot }}
    openWorkflow={fromCardId ? { id: 'draft', token: 1, fromCardId } : null}
    mutate={fn => fn()} onOpenStepCard={open} />));
  await render();
  const overview = () => f.host.querySelector<HTMLElement>('#workflow-draft .wf-draft-cards')!;
  expect(overview().querySelectorAll(':scope > ul > li')).toHaveLength(5);
  expect(overview().querySelector('details summary')?.textContent).toContain('(2)');
  expect(overview().textContent).toContain('Waiting for Meals · Drinks');
  expect(overview().textContent).toContain('Awaiting approval for Total');
  expect(overview().textContent).not.toContain('Former title');
  expect(overview().textContent).not.toContain('processed');
  expect(f.host.querySelector<HTMLButtonElement>('#workflow-draft .workflow-actions .primary-button')?.disabled).toBe(true);
  await act(async () => overview().querySelector<HTMLButtonElement>('.wf-step-title')!.click());
  expect(open).toHaveBeenCalledExactlyOnceWith('m0', 'draft');
  expect(f.api.setWorkflowState).not.toHaveBeenCalled();
  expect(overview().querySelector('details')?.open).toBe(false);
  await render('m6');
  expect(overview().querySelector('details')?.open).toBe(true);
  expect(document.activeElement).toBe(overview().querySelector('[data-card-id="m6"]'));
  expect(f.api.setWorkflowState).not.toHaveBeenCalled();
  f.snapshot.cardWaits.m2![0]!.state = 'done';
  await render();
  expect(overview().textContent).not.toContain('Waiting for Meals');
  expect(overview().textContent).toContain('Waiting for Drinks');
  f.snapshot.cards = f.snapshot.cards.map(row => row.id === 'm1' ? { ...row, archivedAt: time } : row);
  await render();
  expect(overview()).toBeNull();
  expect(f.host.querySelector('#workflow-draft .inline-note')?.textContent).toContain('card selection has changed');
  expect(f.host.querySelector('#workflow-draft')?.textContent).not.toContain('Drinks');
  expect(f.api.setWorkflowState).not.toHaveBeenCalled();
});

it('can include an earlier card in a reopened draft without creating another workflow', async () => {
  const f = setup();
  const update = vi.fn(async () => ({ id: 'rollout' }));
  Object.assign(f.api, {
    workflowAgentSettings: vi.fn().mockResolvedValue({ agentId: '', model: '', effort: '' }),
    reviewedPlans: vi.fn().mockResolvedValue([]), reviewRules: vi.fn().mockResolvedValue([]),
    queueOutlook: vi.fn().mockResolvedValue(null), queueResults: vi.fn().mockResolvedValue(null),
    updateDraftWorkflow: update, createWorkflow: vi.fn(),
  });
  const first = f.snapshot.cards[0]!;
  f.snapshot.cards.push({ ...first, id: 'earlier', title: 'Foundation' }, { ...first, id: 'later', title: 'Last step' });
  f.snapshot.cardWaits = { existing: [{ cardId: 'earlier', title: 'Foundation', source: 'manual', state: 'open', revision: 1 }] };
  f.snapshot.workflows = [{ id: 'rollout', projectId, name: 'Review', cardIds: ['existing', 'later'], state: 'draft',
    currentStep: 0, createdAt: time, updatedAt: time, steps: [{ id: 'test', columnId: 'step1',
      agentId: null, requireApproval: false }] }];
  await act(async () => f.root.render(<WorkflowView language="en" snapshot={f.snapshot} mutate={fn => fn()} />));
  expect(f.host.querySelector('.wf-draft-cards')?.textContent).toContain('Waiting for Foundation');
  await f.click('Edit draft');
  expect(f.host.querySelector('.wf-prerequisites')?.textContent).toContain('Foundation');
  await f.click('Include pending cards (1)');
  expect(f.host.querySelector('.wf-parallel-setup')).toBeNull();
  expect(update).not.toHaveBeenCalled();
  await act(async () => f.host.querySelector<HTMLButtonElement>('.workflow-draft-modal button[type=submit]')!.click());
  expect(update).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ id: 'rollout', cardIds: ['earlier', 'existing', 'later'] }));
  expect(window.studio.createWorkflow).not.toHaveBeenCalled();
  expect(f.api.setWorkflowState).not.toHaveBeenCalled();
});

it.each(['running', 'paused', 'done', 'stale', 'archived', 'team', 'other-project'] as const)(
  'shows the real multi-card step and opens only a matching session or its review (%s)', async mode => {
    const f = setup();
    const inspection = Promise.withResolvers<unknown>();
    Object.assign(f.api, {
      workflowAgentSettings: vi.fn().mockResolvedValue({ agentId: '', model: '', effort: '' }),
      projectGitSetup: vi.fn(() => mode === 'paused' ? inspection.promise : Promise.resolve({ path: 'example', root: 'example', status: 'connected' })),
      reviewedPlans: vi.fn().mockResolvedValue([]), reviewRules: vi.fn().mockResolvedValue([]),
      queueOutlook: vi.fn().mockResolvedValue(null), queueResults: vi.fn().mockResolvedValue(null),
    });
    const first = f.snapshot.cards[0]!;
    f.snapshot.cards = [{ ...first, archivedAt: mode === 'archived' ? time : null }, { ...first, id: 'later', title: 'Show prices' }];
    if (mode === 'team') f.snapshot.team = { workspaceId: 'w' } as NonNullable<ProjectSnapshot['team']>;
    const running = mode === 'running';
    const done = mode === 'done';
    const flow: Workflow = { id: 'case', projectId, name: 'Checkout', cardIds: [first.id, 'later'],
      state: done ? 'done' : running ? 'running' : 'paused', currentStep: done ? 1 : 0, createdAt: time, updatedAt: time,
      steps: [{ id: 'do', columnId: 'step1', agentId: 'builder', useWorktree: true, parallel: true, requireApproval: false }],
      stepCards: [{ cardId: first.id, state: running ? 'running' : 'complete', sessionId: 'real' },
        { cardId: 'later', state: done ? 'complete' : 'pending', sessionId: null }],
      ...(!done && !running && { startError: { at: time, message: 'Karte „Show prices“: Übernimm zuerst das Ergebnis.' } }) };
    f.snapshot.workflows = [flow];
    f.snapshot.cardWaits = { later: [{ cardId: first.id, title: 'Board card', revision: 1, source: 'manual', state: running ? 'open' : 'done' }] };
    f.snapshot.sessions = [{ id: 'real', projectId: mode === 'other-project' ? 'other' : projectId,
      cardId: mode === 'stale' ? 'other' : first.id, agentId: 'builder', state: running ? 'running' : 'exited',
      startedAt: time, endedAt: running ? null : time, exitCode: running ? null : 0, output: '', worktreePath: 'private-folder' }];
    const onOpenCard = vi.fn(), onOpenSession = vi.fn(), onOpenWorktree = vi.fn();
    const render = (openWorkflow?: { id: string; token: number }) => act(async () => f.root.render(<UiLanguageContext.Provider value="en">
      <WorkflowView snapshot={{ ...f.snapshot }} openWorkflow={openWorkflow} mutate={fn => fn()} onOpenCard={onOpenCard}
        onOpenSession={onOpenSession} onOpenWorktree={onOpenWorktree} />
    </UiLanguageContext.Provider>));
    await render();
    const rows = () => f.host.querySelector<HTMLElement>('.workflow-list .wf-step-cards');
    if (mode === 'team' || mode === 'archived') {
      expect(rows()?.textContent ?? '').not.toContain('Board card');
      return;
    }
    expect(rows()?.textContent).toContain((running ? '0' : done ? '2' : '1') + ' of 2 cards processed');
    expect(rows()?.textContent).not.toContain('private-folder');
    const review = () => rows()!.querySelector<HTMLButtonElement>('.wf-step-review');
    if (mode === 'stale' || mode === 'other-project') {
      expect(review()).toBeNull();
      expect(rows()?.textContent).not.toContain('View run');
      return;
    }
    if (running) {
      expect(review()).toBeNull();
      expect(rows()?.textContent).toContain('Waiting for Board card');
      await act(async () => rows()!.querySelector<HTMLButtonElement>('.wf-step-run')!.click());
      expect(onOpenSession).toHaveBeenCalledExactlyOnceWith('real');
      expect(onOpenWorktree).not.toHaveBeenCalled();
    } else {
      expect(rows()?.textContent).not.toContain('Waiting for Board card');
      await act(async () => review()!.click());
      expect(onOpenWorktree).toHaveBeenCalledExactlyOnceWith(first.id, 'integration');
      expect(onOpenSession).not.toHaveBeenCalled();
    }
    await act(async () => rows()!.querySelector<HTMLButtonElement>('.wf-step-title')!.click());
    expect(onOpenCard).toHaveBeenCalledExactlyOnceWith(first.id);
    expect(f.api.setWorkflowState).not.toHaveBeenCalled();
    if (mode === 'paused') {
      const row = review()!.closest('li')!;
      const scroll = vi.fn();
      row.scrollIntoView = scroll;
      await render({ id: flow.id, token: 1 });
      expect(scroll).toHaveBeenCalledWith({ block: 'center' });
      const article = row.closest('article')!;
      expect(document.activeElement).toBe(article);
      article.scrollIntoView = vi.fn();
      await act(async () => inspection.resolve({ path: 'example', root: 'example', status: 'connected' }));
      expect(article.scrollIntoView).not.toHaveBeenCalled();
      expect(document.activeElement).toBe(article);
      expect(f.api.setWorkflowState).not.toHaveBeenCalled();
    }
    f.snapshot.workflows = [{ ...flow, stepCards: flow.stepCards!.slice(0, 1) }];
    await render();
    expect(rows()).toBeNull();
  },
);

it.each(['plain', 'missing', 'connected', 'direct', 'paused'] as const)('checks the project once before showing a runnable checkout (%s)', async mode => {
  const f = setup();
  const gate = Promise.withResolvers<unknown>();
  const check = vi.fn().mockReturnValueOnce(gate.promise).mockResolvedValue({ path: 'example', root: 'example', status: 'connected' });
  Object.assign(f.api, {
    workflowAgentSettings: vi.fn().mockResolvedValue({ agentId: '', model: '', effort: '' }),
    projectGitSetup: check, reviewedPlans: vi.fn().mockResolvedValue([]), reviewRules: vi.fn().mockResolvedValue([]),
    queueOutlook: vi.fn().mockResolvedValue(null), queueResults: vi.fn().mockResolvedValue(null),
  });
  const draft: Workflow = { id: 'one', projectId, name: 'Checkout', cardIds: ['existing'], state: mode === 'paused' ? 'paused' : 'draft',
    ...(mode === 'paused' && { startError: { at: time, message: WORKTREE_REPOSITORY_REQUIRED } }),
    currentStep: 0, createdAt: time, updatedAt: time, steps: [{ id: 'do', columnId: 'step1', agentId: 'builder',
      useWorktree: mode !== 'direct', requireApproval: false }] };
  f.snapshot.workflows = [draft, { ...draft, id: 'two',
    ...(mode === 'paused' && { startError: { at: time, message: 'A different start problem' } }) }];
  const render = () => act(async () => f.root.render(<UiLanguageContext.Provider value="en">
    <WorkflowView snapshot={{ ...f.snapshot }} mutate={fn => fn()} />
  </UiLanguageContext.Provider>));
  const buttons = () => [...f.host.querySelectorAll<HTMLButtonElement>('.workflow-list .workflow-actions button.primary-button')];
  await render();
  if (mode === 'direct') {
    expect(check).not.toHaveBeenCalled();
    expect(buttons().every(button => !button.disabled)).toBe(true);
    return;
  }
  expect(check).toHaveBeenCalledExactlyOnceWith({ projectId, action: 'inspect' });
  expect(buttons().every(button => button.disabled)).toBe(true);
  await act(async () => gate.resolve({ path: 'example', root: null, status: mode === 'plain' || mode === 'paused' ? 'plain' : 'connected',
    ...(mode === 'missing' && { missingCommit: true }) }));
  await render();
  expect(check).toHaveBeenCalledOnce();
  expect(buttons()).toHaveLength(2);
  if (mode !== 'connected') {
    expect(f.host.querySelector('.workflow-list')?.textContent).not.toContain('Ready for the first run');
    expect(buttons().every(button => button.disabled)).toBe(true);
    expect(f.host.querySelectorAll('.workflow-list .project-git-setup')).toHaveLength(1);
    const article = f.host.querySelector<HTMLElement>('#workflow-one')!;
    const scroll = vi.fn();
    article.scrollIntoView = scroll;
    f.host.querySelector<HTMLButtonElement>('.workflow-list .project-git-setup button:last-child')?.focus();
    await f.click('Check again');
    expect(check).toHaveBeenCalledTimes(2);
    expect(document.activeElement).toBe(article);
    expect(scroll).toHaveBeenCalledWith({ block: 'nearest' });
  }
  expect(buttons().every(button => !button.disabled)).toBe(true);
  if (mode === 'paused') {
    expect(f.host.querySelector('#workflow-one')?.textContent).toContain('Git starting point found');
    expect(f.host.querySelector('#workflow-one')?.textContent).not.toContain(WORKTREE_REPOSITORY_REQUIRED);
    expect(f.host.querySelector('#workflow-two')?.textContent).toContain('A different start problem');
    expect(draft.startError?.message).toBe(WORKTREE_REPOSITORY_REQUIRED);
  }
  expect(f.api.setWorkflowState).not.toHaveBeenCalled();
});

function studioGitSetup(withCopy = false) {
  const f = setup();
  const inspect = vi.fn();
  Object.assign(f.api, {
    workflowAgentSettings: vi.fn().mockResolvedValue({ agentId: '', model: '', effort: '' }),
    projectGitSetup: inspect, reviewedPlans: vi.fn().mockResolvedValue([]), reviewRules: vi.fn().mockResolvedValue([]),
    queueOutlook: vi.fn().mockResolvedValue(null), queueResults: vi.fn().mockResolvedValue(null),
  });
  const step = { id: 'build', columnId: 'step1', agentId: 'builder', requireApproval: false };
  const flow: Workflow = { id: 'studio', projectId, name: 'Scene', cardIds: ['existing'], state: 'paused', pauseReason: 'user', currentStep: 0,
    createdAt: time, updatedAt: time, steps: [step], startError: { at: time, message: STUDIO_REPOSITORY_REQUIRED } };
  f.snapshot.workflows = [flow];
  if (withCopy) f.snapshot.workflows.push({ ...flow, id: 'copy', name: 'Separate', state: 'draft', pauseReason: undefined, startError: undefined,
    steps: [{ ...step, useWorktree: true }] });
  const render = () => act(async () => f.root.render(<UiLanguageContext.Provider value="en">
    <WorkflowView snapshot={{ ...f.snapshot }} mutate={fn => fn()} />
  </UiLanguageContext.Provider>));
  const start = (id: string) => f.host.querySelector<HTMLButtonElement>('#workflow-' + id + ' .workflow-actions button.primary-button')!;
  return { ...f, inspect, flow, render, start };
}

it('offers a local Git preview after a Studio refusal and waits for an explicit resume after setup', async () => {
  const f = studioGitSetup();
  const plain = { status: 'plain', path: 'example', root: null };
  f.inspect.mockResolvedValueOnce(plain)
    .mockResolvedValueOnce({ ...plain, preview: { kind: 'create', token: 'seen', included: [], excluded: ['Scene.rbxl'] } })
    .mockResolvedValueOnce({ status: 'connected', path: 'example', root: 'example' });
  vi.stubGlobal('confirm', vi.fn().mockReturnValueOnce(false).mockReturnValueOnce(true));
  await f.render();
  expect(f.inspect).toHaveBeenCalledExactlyOnceWith({ projectId, action: 'inspect' });
  const scene = f.host.querySelector('#workflow-studio')!;
  expect(scene.textContent).toContain('Roblox Studio');
  expect(scene.textContent).not.toContain('Working copies need');
  expect(scene.textContent).not.toContain('Choose existing repository');
  await f.click('Set up Git here');
  expect(scene.textContent).toContain('Scene.rbxl');
  await f.click('Save first snapshot');
  expect(f.inspect).toHaveBeenLastCalledWith({ projectId, action: 'preview' });
  await f.click('Save first snapshot');
  expect(f.inspect).toHaveBeenLastCalledWith({ projectId, action: 'apply', token: 'seen' });
  expect(scene.querySelector('.workflow-actions')?.textContent).toContain('Git repository found');
  expect(f.api.setWorkflowState).not.toHaveBeenCalled();
  expect(f.flow.startError?.message).toBe(STUDIO_REPOSITORY_REQUIRED);
  await f.click('Resume');
  expect(f.api.setWorkflowState).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ id: 'studio', state: 'running' }));
});

it('accepts a Studio repository without a first commit and clears the hint for a different error', async () => {
  const f = studioGitSetup();
  f.inspect.mockResolvedValue({ path: 'example', root: 'example', status: 'connected', missingCommit: true, emptyBranch: 'main' });
  await f.render();
  expect(f.host.querySelector('#workflow-studio .workflow-actions')?.textContent).toContain('Git repository found');
  expect(f.host.querySelector('.workflow-list .project-git-setup')).toBeNull();
  expect(f.start('studio').disabled).toBe(false);
  f.snapshot.workflows = [{ ...f.flow, startError: { at: time, message: 'Different problem' } }];
  await f.render();
  expect(f.host.querySelector('#workflow-studio')?.textContent).toContain('Different problem');
  expect(f.inspect).toHaveBeenCalledOnce();
  expect(f.api.setWorkflowState).not.toHaveBeenCalled();
});

it.each(['plain', 'unborn', 'ready'])('keeps a previous Studio refusal separate from a worktree requirement (%s)', async mode => {
  const f = studioGitSetup(true);
  f.inspect.mockResolvedValue({ path: 'example', root: mode === 'plain' ? null : 'example',
    status: mode === 'plain' ? 'plain' : 'connected', ...(mode === 'unborn' && { missingCommit: true }) });
  await f.render();
  expect(f.inspect).toHaveBeenCalledExactlyOnceWith({ projectId, action: 'inspect' });
  expect(f.start('copy').disabled).toBe(mode !== 'ready');
  expect(f.start('studio').disabled).toBe(false);
  expect(f.host.querySelector('#workflow-studio .workflow-actions')?.textContent)
    .toContain(mode === 'plain' ? 'Roblox Studio' : 'Git repository found');
  expect(f.api.setWorkflowState).not.toHaveBeenCalled();
  // A changed profile or deselected Studio target can be checked by the next deliberate attempt.
  await f.click('Resume');
  expect(f.api.setWorkflowState).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ id: 'studio', state: 'running' }));
});

it('edits a conversation before sending and requires a deliberate match before creating any draft', async () => {
  const f = setup();
  const goal = 'Search by name. Private discussion for the owner.';
  const suggest = vi.fn().mockResolvedValue({ ...goalSuggestion(), board: { count: 1, partial: false,
    matches: [{ taskId: 'api', cardId: 'existing', title: 'Board card' }] } });
  Object.assign(f.api, { suggestWorkflowPlan: suggest });
  function Conversation() {
    const [workflows, show] = useState(false);
    return <UiLanguageContext.Provider value="en">
      <ConversationPlanProvider pageKey={projectId} workflows={workflows} open={() => { show(true); return true; }}>
        {workflows ? <WorkflowPlanLibrary language="en" snapshot={f.snapshot} mutate={fn => fn()}
          pauseCopy={() => ({ action: 'Allow', description: 'Confirm' })} /> :
          <ConversationPlanButton scope={{ projectId }} goal={goal} />}
      </ConversationPlanProvider>
    </UiLanguageContext.Provider>;
  }
  await act(async () => f.root.render(<Conversation />));
  await f.click('Plan from this conversation');
  expect(f.host.querySelector<HTMLTextAreaElement>('.wf-plan-editor textarea')?.value).toBe(goal);
  expect(suggest).not.toHaveBeenCalled();
  const checkbox = f.host.querySelector<HTMLInputElement>('.wf-plan-editor input[type=checkbox]')!;
  expect(checkbox.checked).toBe(false);
  await act(async () => checkbox.click());
  await f.change('.wf-plan-editor textarea', 'Search by name.');
  await f.click('Suggest a plan');
  expect(suggest).toHaveBeenCalledExactlyOnceWith({ projectId, requestId: expect.any(String), language: 'en',
    request: 'Search by name.', includeTitles: true });
  expect(f.host.textContent).toContain('Board card');
  await f.click('Use in draft');
  expect(f.api.saveWorkflowPlan).not.toHaveBeenCalled();
  await f.click('Save template');
  expect(JSON.stringify(f.api.saveWorkflowPlan.mock.calls)).not.toMatch(/Private discussion|existing/);
  const apply = () => f.host.querySelector<HTMLButtonElement>('.wf-plan-review .primary-button')!;
  expect(apply().disabled).toBe(true);
  expect(f.api.applyWorkflowPlan).not.toHaveBeenCalled();
  await f.change('.wf-plan-binding select', 'existing');
  expect(apply().disabled).toBe(false);
  await f.click('Create drafts');
  expect(f.api.applyWorkflowPlan).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
    bindings: [{ taskId: 'api', card: { id: 'existing', updatedAt: time } }, { taskId: 'page', card: null },
      { taskId: 'check', card: null }] }));
  expect(f.api.setWorkflowState).not.toHaveBeenCalled();
});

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

it('derives an independent fork and join from the displayed run without importing card or agent state', async () => {
  const f = setup();
  const original = flow('A', []);
  original.cardIds = ['existing'];
  original.steps[0] = { ...original.steps[0]!, useWorktree: true, requireApproval: false };
  original.state = 'done';
  original.currentStep = 1;
  const manual = (id: string, after: string[]) => ({ ...flow(id, after),
    steps: [{ id: 'hidden-step', columnId: 'step1', agentId: null, requireApproval: false }] });
  f.snapshot.workflows = [original, manual('B', ['A']), manual('C', ['A']), manual('D', ['B', 'C'])];
  await f.render();
  await f.click('Copy as template');
  const editor = () => f.host.querySelector('.wf-plan-editor')!;
  expect(editor().textContent).toContain('no linked cards or approvals');
  expect(editor().textContent).not.toContain('Board card');
  expect(editor().querySelector<HTMLInputElement>('input')!.value).toBe('Copy · Tasks');
  expect(editor().querySelectorAll('[data-plan-node]')).toHaveLength(4);
  expect(f.api.saveWorkflowPlan).not.toHaveBeenCalled();
  await f.click('Save template');
  expect(f.api.saveWorkflowPlan).not.toHaveBeenCalled();
  expect(editor().querySelector<HTMLSelectElement>('.wf-plan-step label:nth-of-type(2) select')!.value).toBe('unassigned');
  await f.change('.wf-plan-step label:nth-of-type(2) select', 'builder');
  // A later poll must neither edit the source nor silently replace the user's copy.
  f.snapshot.workflows = [];
  await f.render();
  await f.click('Save template');
  const sent = f.api.saveWorkflowPlan.mock.calls[0]![0];
  expect(sent.previous).toBeNull();
  const tasks = sent.plan.tasks as SavedWorkflowPlan['tasks'];
  expect(new Set(tasks.map(item => item.id)).size).toBe(4);
  for (const task of tasks) expect(task.id).toMatch(/^[a-f0-9-]{36}$/);
  expect(tasks.map(task => task.after)).toEqual([[], [tasks[0]!.id], [tasks[0]!.id], [tasks[1]!.id, tasks[2]!.id]]);
  expect(tasks[0]!.steps).toEqual([{ columnId: 'step0', role: 'coding', agentId: 'builder', instruction: 'Read inputs', requireApproval: true }]);
  expect(JSON.stringify(sent.plan)).not.toMatch(/hidden-step|existing|Board card|Original|useWorktree|currentStep|runId|approvals/);
  expect(original.steps[0]?.requireApproval).toBe(false);
  expect(f.api.applyWorkflowPlan).not.toHaveBeenCalled();
  expect(f.api.setWorkflowState).not.toHaveBeenCalled();
});

function draftFixture(n = 3) {
  const f = setup();
  const draft: SavedWorkflowPlan = { name: 'Release', projectId, id: 'source', revision: 3,
    importedCards: [{ taskId: 'A', cardId: 'existing' }],
    tasks: Array.from({ length: n }, (_, index) => {
      const id = index < 26 ? String.fromCharCode(65 + index) : 'item-' + index;
      return { id, title: 'Task ' + id, description: 'Visible text', after: index === 2 ? ['A', 'B'] : [],
        steps: [{ columnId: 'step1', role: null, requireApproval: false, instruction: 'Check the result' }] };
    }) };
  f.api.workflowPlans.mockResolvedValue([draft]);
  return { ...f, draft };
}

it('never carries an imported card suggestion into a copy and requires a removed column to be replaced', async () => {
  const f = draftFixture();
  f.draft.tasks[0]!.steps[0]!.columnId = 'removed';
  await f.render();
  await f.click('Copy as template');
  await f.click('Save template');
  expect(f.api.saveWorkflowPlan).not.toHaveBeenCalled();
  await f.change('.wf-plan-step select', 'step0');
  await f.click('Save template');
  const sent = f.api.saveWorkflowPlan.mock.calls[0]![0];
  expect(sent).toMatchObject({ previous: null, plan: { name: 'Copy · Release' } });
  expect(sent.plan.tasks[0].description).toBe('Visible text');
  expect(sent.plan).not.toHaveProperty('importedCards');
  expect(f.draft.tasks[0]?.steps[0]?.columnId).toBe('removed');
  expect(f.api.applyWorkflowPlan).not.toHaveBeenCalled();
});

it('inserts on just one edge of a join and can undo separation and removal without touching the source', async () => {
  const f = draftFixture();
  await f.render();
  await f.click('Edit');
  const wires = f.host.querySelectorAll('.wf-draft-wire');
  await act(async () => { wires[1]!.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
  const selected = () => f.host.querySelector<HTMLSelectElement>('.wf-draft-links select')!;
  expect(selected().value).toBe(JSON.stringify(['B', 'C']));
  expect(f.host.querySelector('.wf-draft-links p')?.textContent).toContain('Task C · Waits for · Task A · Task B');
  await f.click('Insert task between');
  const input = f.host.querySelector<HTMLInputElement>('.wf-plan-inspector input')!;
  expect(document.activeElement).toBe(input);
  await f.change('.wf-plan-inspector input', 'Extra');
  const inserted = f.host.querySelector<HTMLButtonElement>('.wf-plan-node[aria-pressed=true]')!.dataset.planNode;
  await f.click('Task C');
  await f.change('.wf-draft-links select', JSON.stringify([inserted, 'C']));
  expect(f.host.querySelector('.wf-draft-links small')?.textContent).toContain('Waits for · Task A');
  await f.click('Disconnect in draft');
  expect(selected().options).toHaveLength(1);
  await f.click('Undo');
  expect(selected().options).toHaveLength(2);
  await f.click('Extra');
  const confirm = vi.fn(() => true);
  vi.stubGlobal('confirm', confirm);
  await f.click('Remove task');
  expect(confirm).toHaveBeenCalledWith(expect.stringContaining('Task C · Waits for · Task A'));
  expect(f.host.querySelectorAll('[data-plan-node]')).toHaveLength(3);
  await f.click('Undo');
  await f.click('Save template');
  const sent = f.api.saveWorkflowPlan.mock.calls[0]![0];
  expect(sent.previous).toEqual({ id: 'source', revision: 3 });
  expect(sent.plan.tasks.map((item: { after: string[] }) => item.after)).toEqual([[], [], ['B'], ['A', inserted]]);
  expect(f.draft.tasks[2]?.after).toEqual(['A', 'B']);
  expect(f.api.applyWorkflowPlan).not.toHaveBeenCalled();
});

it('fits two parallel nodes in 350px without hiding a branch behind the scrollbar', async () => {
  const f = draftFixture();
  vi.stubGlobal('ResizeObserver', class {
    constructor(private callback: () => void) {}
    observe(view: HTMLElement) {
      Object.defineProperty(view, 'clientWidth', { configurable: true, value: 350 });
      this.callback();
    }
    disconnect() {}
  });
  await f.render();
  await f.click('Edit');
  const graph = f.host.querySelector<HTMLElement>('.wf-plan-graph')!;
  expect(graph.querySelectorAll('.wf-plan-node')).toHaveLength(3);
  expect(parseFloat(graph.querySelector<HTMLElement>(':scope > div')!.style.width)).toBeLessThanOrEqual(graph.clientWidth);
  expect(parseFloat(graph.querySelector<HTMLElement>('.wf-plan-node')!.style.width)).toBeGreaterThanOrEqual(144);
});

it('keeps equal long names distinguishable and the selected connection stable in a narrow canvas', async () => {
  const f = draftFixture();
  const title = 'Long label '.repeat(9).trim();
  f.draft.tasks[0]!.title = title;
  f.draft.tasks[1]!.title = title;
  vi.stubGlobal('ResizeObserver', class {
    constructor(private callback: () => void) {}
    observe(view: HTMLElement) {
      Object.defineProperty(view, 'clientWidth', { configurable: true, value: 280 });
      this.callback();
    }
    disconnect() {}
  });
  await f.render();
  await f.click('Edit');
  await f.click('Task C');
  expect(f.host.querySelector<HTMLElement>('.wf-plan-graph .wf-plan-node')!.style.width).toBe('144px');
  const select = f.host.querySelector<HTMLSelectElement>('.wf-draft-links select')!;
  expect(select.options[0]?.textContent).toContain('Task 1 · ' + title);
  expect(select.options[1]?.textContent).toContain('Task 2 · ' + title);
  await f.change('.wf-draft-links select', JSON.stringify(['B', 'C']));
  await f.change('.wf-plan-inspector input', 'Reviewed');
  expect(select.title).toBe('Task 2 · ' + title + ' → Reviewed');
  expect(select.value).toBe(JSON.stringify(['B', 'C']));
});

it('groups typing, handles keyboard undo and redo in the editor only and clears obsolete redo', async () => {
  const f = draftFixture();
  await f.render();
  await f.click('Edit');
  const selector = '.wf-plan-inspector input';
  const field = f.host.querySelector<HTMLInputElement>(selector)!;
  const key = async (target: EventTarget, code: string, extra?: KeyboardEventInit) => {
    const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ctrlKey: true, key: code, ...extra });
    await act(async () => { target.dispatchEvent(event); });
    return event.defaultPrevented;
  };
  await f.change(selector, 'O');
  await f.change(selector, 'On');
  await f.change(selector, 'One');
  expect(await key(document, 'z')).toBe(false);
  expect(await key(field, 'z', { isComposing: true })).toBe(false);
  expect(field.value).toBe('One');
  expect(await key(field, 'z')).toBe(true);
  expect(field.value).toBe('Task A');
  expect(f.leave()).toBe(true);
  await key(field, 'z', { shiftKey: true });
  expect(field.value).toBe('One');
  await f.click('Link a follow-up · One');
  await key(field, 'z', { ctrlKey: false, metaKey: true });
  expect(f.host.querySelector('[data-link]')).toBeNull();
  await key(field, 'y');
  expect(field.value).toBe('One');
  await f.click('Undo');
  await f.change(selector, 'Other');
  await f.click('Redo');
  expect(field.value).toBe('Other');
  expect(f.api.saveWorkflowPlan).not.toHaveBeenCalled();
});

it('keeps task and predecessor limits and the cycle guard intact after an undo', async () => {
  const f = draftFixture(30);
  f.draft.tasks[2]!.after = ['A', 'B', 'D', 'E', 'F', 'G', 'H', 'I'];
  await f.render();
  await f.click('Edit');
  const node = (id: string) => f.host.querySelector<HTMLButtonElement>('[data-plan-node="' + id + '"]')!;
  await f.click('Insert task between');
  expect(f.host.querySelectorAll('[data-plan-node]')).toHaveLength(30);
  await f.click('Disconnect in draft');
  await f.click('Undo');
  await f.click('Link a follow-up · Task C');
  expect(node('A').disabled).toBe(true);
  await act(async () => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); });
  await f.click('Link a follow-up · Task J');
  expect(node('C').disabled).toBe(true);
  expect(f.api.saveWorkflowPlan).not.toHaveBeenCalled();
});

it('shows card context and forwards only the displayed stamp for a plan confirmation', async () => {
  const f = setup();
  const task = { ...flow('existing', []), state: 'paused' as const, pauseReason: 'approval' as const,
    cardReview: { stamp: 'displayed', revision: 3, cardId: 'existing', criteria: ['Check this version'] } };
  f.snapshot.workflows = [task];
  await f.render();
  expect(f.host.querySelector('.wf-card-review')?.textContent).toContain('Check this version');
  expect(f.host.querySelector('.wf-card-review')?.textContent).toContain('Original');
  await f.click('Allow');
  expect(f.api.setWorkflowState).toHaveBeenCalledWith({ id: task.id, state: 'running', expected: {
    state: 'paused', pauseReason: 'approval', currentStep: 0, updatedAt: time, cardStamp: 'displayed',
  } });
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
  const preview = { digest, name: 'Alex', kind: 'codex', model: 'sample', effort: 'xhigh', role: 'review',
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
  expect(f.host.textContent).toContain('Reasoning level · Extra high');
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

it('counts distinct linked cards and their connections separately when expanding the order', async () => {
  const f = setup();
  const ids = ['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'unrelated'];
  f.snapshot.cards = ids.map(id => ({ ...f.snapshot.cards[0]!, id, title: id }));
  const prerequisites = [[], [1], [2], [2], [2], [3], [3, 4, 5, 6], [7]];
  f.snapshot.directLinks = prerequisites.flatMap((parents, i) => parents.map(first => ({
    firstId: ids[first - 1]!, nextId: ids[i]!, revision: 1,
  })));
  await f.render();
  const group = f.host.querySelector('.wf-order')!;
  expect(group.querySelector('h3')?.textContent).toContain('Cards 8 · Links 10');
  expect(group.querySelectorAll('li')).toHaveLength(5);
  const toggle = group.querySelector<HTMLButtonElement>('button[aria-expanded]')!;
  expect(toggle.getAttribute('aria-expanded')).toBe('false');
  expect(toggle.getAttribute('aria-controls')).toBe(group.querySelector('ul')!.id);
  await f.click('Show all 10 links');
  expect(toggle.getAttribute('aria-expanded')).toBe('true');
  expect(group.querySelectorAll('li')).toHaveLength(10);
  expect(group.textContent).not.toContain('unrelated');
  await act(async () => toggle.click());
  expect(group.querySelectorAll('li')).toHaveLength(5);
  expect(group.querySelector('h3')?.textContent).toContain('Cards 8 · Links 10');
});

it('shows the roots of a branched plan before the joined result, even with newest links first', async () => {
  const f = setup();
  const ids = ['menu', 'filter', 'select', 'total', 'finish'];
  f.snapshot.cards = ids.map(id => ({ ...f.snapshot.cards[0]!, id, title: id }));
  const edges = [['total', 'finish'], ['filter', 'finish'], ['select', 'total'], ['menu', 'select'], ['menu', 'filter']];
  f.snapshot.directLinks = edges.map(([firstId, nextId], revision) => ({ firstId: firstId!, nextId: nextId!, revision }));
  await f.render();
  const shown = () => [...f.host.querySelectorAll('.wf-order-line')].map(row =>
    [...row.querySelectorAll('bdi')].map(name => name.textContent));
  expect(shown()).toEqual([['menu', 'filter'], ['menu', 'select'], ['select', 'total'], ['filter', 'finish'], ['total', 'finish']]);
  expect(f.snapshot.directLinks.map(row => [row.firstId, row.nextId])).toEqual(edges);
  f.snapshot.directLinks = [{ firstId: 'menu', nextId: 'filter', revision: 1 }, { firstId: 'filter', nextId: 'menu', revision: 2 }];
  await f.render();
  expect(shown()).toHaveLength(2);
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
