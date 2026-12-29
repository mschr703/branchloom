// @vitest-environment jsdom
import './native-dialog';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, onTestFinished, vi } from 'vitest';
import { App } from '../../src/renderer/App';
import type { ProjectSnapshot, Workflow } from '../../src/shared/types';

vi.mock('../../src/renderer/components/TeamPresenceReporter', () => ({ TeamPresenceReporter: () => null }));
vi.mock('../../src/renderer/components/NotificationCenter', () => ({ NotificationCenter: () => null }));
vi.mock('../../src/renderer/components/LazySessionTerminal', () => ({ SessionTerminal: () => null }));

async function openWorkflow(example: 'review' | 'revision' | 'profile' | 'cached', check?: Promise<void>) {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  Element.prototype.scrollIntoView = vi.fn();
  const at = '2026-12-25T10:00:00.000Z', projectId = 'cafe';
  const project = { id: projectId, name: 'Café', path: '/synthetic/cafe', createdAt: at };
  const flow: Workflow = {
    id: 'target', projectId, name: 'Tageskarte', cardIds: ['choices', 'total'], state: 'paused', currentStep: 0,
    createdAt: at, updatedAt: at, startError: { at, message: 'Save the earlier work first.' },
    steps: [{ id: 'do', columnId: 'build', agentId: 'agent', useWorktree: true, parallel: true, requireApproval: false }],
    stepCards: [{ cardId: 'choices', state: 'complete', sessionId: 'source' }, { cardId: 'total', state: 'needs_review', sessionId: 'paused-run' }],
  };
  const card = { id: 'choices', title: 'Auswahl', projectId, columnId: 'build', description: '', priority: 'none' as const,
    labels: [], wireframeRequired: false, assigneeMemberId: null, position: 0, createdAt: at, updatedAt: at, archivedAt: null };
  const snapshot: ProjectSnapshot = {
    project, columns: [{ id: 'build', projectId, name: 'Executing', position: 0, autoStart: false, agentId: null, model: null, effort: null }],
    cards: [card, { ...card, id: 'total', title: 'Summe' }], notes: [],
    agents: [{ id: 'agent', name: 'Test agent', kind: 'codex', command: 'codex', args: [], model: null, enabled: true }],
    sessions: [{ id: 'source', projectId, cardId: 'choices', agentId: 'agent', state: 'exited', exitCode: 0,
      startedAt: at, endedAt: at, output: '', worktreePath: '/synthetic/own' },
      { id: 'paused-run', projectId, cardId: 'total', agentId: 'agent', state: 'stopped', exitCode: null,
        startedAt: at, endedAt: at, output: 'Paused example', worktreePath: '/synthetic/total' }],
    workflows: [{ ...flow, id: 'other', name: 'Other', cardIds: ['total'], stepCards: undefined }, flow],
    runPause: { projectId, state: 'active', requestedAt: null, running: [] },
    queue: { projectId, state: 'off', templateWorkflowId: null, activeWorkflowId: null, pauseReason: null, completedCount: 0, updatedAt: null },
  };
  const change = vi.fn(), start = vi.fn(), empty = async () => [], idle = async () => null;
  const studio: Record<string, unknown> = {
    projects: async () => [project], projectOrganization: async () => ({ groups: [], assignments: {}, sort: 'name' }),
    snapshot: async () => snapshot, reviewInboxItems: async () => ({ items: [], hasMore: false }),
    agentQuestionDecisionCount: async () => 0, hostedTeamProject: idle, starterCards: async () => ({ cards: [] }),
    projectGitSetup: async () => ({ path: project.path, root: project.path, status: 'connected' }),
    workflowAgentSettings: async () => ({ agentId: '', model: '', effort: '' }),
    queueOutlook: idle, queueResults: idle, reviewedPlans: empty, reviewRules: empty, taskTransfer: idle,
    cardRunGate: async () => ({ cardId: card.id, canStart: true, dependencies: [], blockers: [], running: [], runningCount: 0, capacity: 2 }),
    teamProjectLink: idle, hostedTeamMemberRunForCard: idle, listReviewComments: empty, bugScenarios: empty, teamBoardCardComments: empty,
    previewCardDeletion: async () => ({ canDelete: false }),
    sessionForProject: async ({ sessionId }: { sessionId: string }) => snapshot.sessions.find(item => item.id === sessionId),
    workflowRunEvidence: async () => ({ projectId, workflowId: 'target', moreAvailable: false, rows: [
      { stepIndex: 0, cardId: 'total', cardTitle: 'Summe', state: 'needs_review', missingSession: false,
        session: { ...snapshot.sessions[1]!, agentName: 'Test agent', stopConfirmed: true } },
    ] }),
    setWorkflowState: change, startSession: start,
  };
  let installed = false;
  const save = vi.fn().mockResolvedValue({ id: 'alternate' }), detect = vi.fn();
  let visible = false;
  const refresh = vi.fn(async (_ids: string[]) => { await check; visible = installed; });
  if (example === 'revision') {
    snapshot.cardWaits = { total: [{ cardId: 'choices', title: 'Auswahl', source: 'plan', state: 'done', revision: 1 }] };
    studio.taskRevisionHistory = async () => ({ contentRevision: 1, total: 0, revisions: [] });
  } else if (example !== 'review') {
    // The card overrides its column. The route itself names a different agent.
    const extra = { ...snapshot.agents[0]!, id: 'alternate', name: 'Local writer', kind: 'custom' as const, command: 'my-writer', args: ['{prompt}'] };
    if (example === 'cached') extra.command = 'claude';
    snapshot.agents.push(extra);
    snapshot.columns[0]!.agentId = 'agent';
    snapshot.cardAgents = { choices: { agentId: 'alternate', model: null, effort: null } };
    flow.stepCards = undefined;
    flow.startError = { at, message: 'Das Programm für „Local writer“ fehlt. Prüfe unter „Agenten“ den Programmpfad und versuche es erneut.' };
    Object.assign(studio, {
      saveAgent: save, detectAgents: detect, agentCapabilityEvidence: empty,
      locateAgents: async ({ profileIds, refresh: force }: { profileIds?: string[]; refresh?: boolean } = {}) => {
        if (force && profileIds?.includes('alternate')) await refresh(profileIds);
        return snapshot.agents.map(({ id, kind, command }) => {
          const available = id !== 'alternate' || (example === 'cached' ? visible : installed);
          return { profileId: id, kind, command, status: available ? 'found' : 'missing', available };
        });
      },
    });
  }
  const loading = () => new Promise<never>(() => {});
  vi.stubGlobal('studio', new Proxy(studio, { get: (known, key: string) => known[key] ?? (key.startsWith('on') ? () => () => {} : loading) }));
  const mount = document.body.appendChild(document.createElement('div')), root = createRoot(mount);
  onTestFinished(async () => { await act(async () => root.unmount()); mount.remove(); vi.unstubAllGlobals(); localStorage.clear(); });
  const element = async (selector: string) => {
    for (let i = 0; i < 10 && !mount.querySelector(selector); i++) await act(async () => { await vi.dynamicImportSettled(); });
    const target = mount.querySelector<HTMLElement>(selector);
    expect(target, selector).toBeTruthy();
    return target!;
  };
  const click = async (selector: string) => { const item = await element(selector); await act(async () => item.click()); };
  await act(async () => root.render(<App />));
  await element('#board-card-choices');
  const workflows = [...mount.querySelectorAll('nav button')].find(item => (item.getAttribute('aria-label') ?? item.textContent)?.trim() === 'Workflows');
  await act(async () => (workflows as HTMLButtonElement).click());
  return { mount, click, element, change, start, save, detect, refresh, fixed: () => { installed = true; } };
}

it('refreshes only the blocked standard command on return after an external repair', async () => {
  const { click, element, fixed, refresh, change, start, save, detect } = await openWorkflow('cached');
  await click('#workflow-target .wf-profile-help');
  expect(refresh).not.toHaveBeenCalled();
  fixed();
  await click('.agent-overview .return-to-workflow');
  expect(refresh).toHaveBeenCalledExactlyOnceWith(['alternate']);
  expect((await element('#workflow-target')).textContent).toContain('Programm für „Local writer“ gefunden');
  expect(save).not.toHaveBeenCalled();
  expect(detect).not.toHaveBeenCalled();
  expect(change).not.toHaveBeenCalled();
  expect(start).not.toHaveBeenCalled();
});

it('ignores a delayed profile return after leaving the agent view', async () => {
  let finish!: () => void;
  const check = new Promise<void>(resolve => { finish = resolve; });
  const { click, element, mount, refresh, start, change } = await openWorkflow('cached', check);
  await click('#workflow-target .wf-profile-help');
  await click('.agent-overview .return-to-workflow');
  expect(refresh).toHaveBeenCalledExactlyOnceWith(['alternate']);
  const board = [...mount.querySelectorAll<HTMLButtonElement>('nav button')].find(item =>
    (item.getAttribute('aria-label') ?? item.textContent)?.trim() === 'Board')!;
  await act(async () => board.click());
  await element('#board-card-choices');
  await act(async () => finish());
  expect(mount.querySelector('#board-card-choices')).toBeTruthy();
  expect(mount.querySelector('#workflow-target')).toBeNull();
  expect(change).not.toHaveBeenCalled();
  expect(start).not.toHaveBeenCalled();
});

it('opens the actual blocked card profile and returns to a fresh check, never to an automatic retry', async () => {
  const { click, element, change, start, mount, fixed, save, detect } = await openWorkflow('profile');
  await click('#workflow-target .wf-profile-help');
  const back = await element('.agent-overview .return-to-workflow');
  expect(back.textContent).toContain('Zurück zum Workflow');
  const profile = back.closest('li')!.querySelector('.preset-item');
  expect(profile?.getAttribute('aria-label')).toContain('Local writer');
  expect(document.activeElement).toBe(profile);
  expect(mount.querySelector('.agent-overview .dialog')).toBeNull();
  expect(save).not.toHaveBeenCalled();
  await click('.agent-profile-list li:has(.return-to-workflow) .preset-item');
  await click('.agent-overview .dialog .dialog-actions .secondary-button');
  expect(document.activeElement).toBe(profile);
  await click('.agent-profile-list li:has(.return-to-workflow) .preset-item');
  fixed();
  await click('.agent-overview .dialog .dialog-actions .primary-button');
  expect(save).toHaveBeenCalledOnce();
  expect(document.activeElement).toBe(back);
  await click('.agent-overview .return-to-workflow');
  const flow = await element('#workflow-target');
  expect(document.activeElement).toBe(flow);
  expect(flow.textContent).toContain('Programm für „Local writer“ gefunden');
  expect(flow.textContent).not.toContain('fehlt');
  expect(flow.querySelector('.wf-profile-help')).toBeNull();
  await click('.header-tools summary');
  await click('.header-tools button[aria-label="Agenten"]');
  await element('.agent-overview');
  expect(mount.querySelector('.agent-overview .return-to-workflow')).toBeNull();
  expect(save).toHaveBeenCalledOnce();
  expect(detect).not.toHaveBeenCalled();
  expect(change).not.toHaveBeenCalled();
  expect(start).not.toHaveBeenCalled();
});

async function editRevision() {
  const app = await openWorkflow('revision');
  await app.click('#workflow-target .wf-step-review');
  await app.element('.card-drawer .card-changes');
  const agent = '.card-drawer .card-tabs-bar [role=tab][id$=agent]';
  await app.click(agent);
  expect((await app.element(agent)).getAttribute('aria-selected')).toBe('true');
  const shown = '.card-drawer [role=tabpanel]:not([hidden]) .task-revisions';
  const summary = await app.element(shown + ' > summary');
  await act(async () => { summary.click(); await new Promise(resolve => setTimeout(resolve, 0)); });
  const field = await app.element(shown + '[open] textarea');
  if (!(field instanceof HTMLTextAreaElement)) throw new Error('Expected the task scope field');
  expect(field.disabled).toBe(false);
  expect(field.readOnly).toBe(false);
  await act(async () => {
    field.focus();
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(field, 'Keep these changes');
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
  expect(document.activeElement).toBe(field);
  expect(field.value).toBe('Keep these changes');
  const discard = vi.fn(() => false);
  vi.stubGlobal('confirm', discard);
  return { ...app, field, discard };
}

it('keeps the active revision on cancellation and asks once when returning to its paused workflow', async () => {
  const { click, element, field, discard, change, start, mount } = await editRevision();
  const back = '.card-drawer .return-to-workflow';
  await act(async () => { field.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Escape' })); });
  expect(discard).toHaveBeenCalledExactlyOnceWith('Ungespeicherte Änderungen am Auftrag verwerfen?');
  const backdrop = await element('.drawer-backdrop');
  await act(async () => { backdrop.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true })); });
  expect(discard).toHaveBeenCalledTimes(2);
  (await element(back)).focus();
  await click(back);
  expect(discard).toHaveBeenCalledTimes(3);
  expect(document.activeElement).toBe(field);
  expect(field.value).toBe('Keep these changes');
  expect((await element('.card-drawer')).getAttribute('aria-labelledby')).toBe('card-dialog-title-choices');
  discard.mockReturnValueOnce(true);
  await click(back);
  expect(await element('#workflow-target')).toBe(document.activeElement);
  expect(discard).toHaveBeenCalledTimes(4);
  expect(mount.querySelector('.card-drawer')).toBeNull();
  expect(change).not.toHaveBeenCalled();
  expect(start).not.toHaveBeenCalled();
});

it('keeps a hidden revision on tab changes and guards both view changes and a linked card', async () => {
  const { click, element, field, discard, mount } = await editRevision();
  await click('.card-tabs-bar [role=tab][id$=details]');
  expect(discard).not.toHaveBeenCalled();
  const workflows = [...mount.querySelectorAll('nav button')].find(item =>
    (item.getAttribute('aria-label') ?? item.textContent)?.trim() === 'Workflows')!;
  await act(async () => (workflows as HTMLButtonElement).click());
  expect(discard).toHaveBeenCalledTimes(1);
  const linked = '.card-drawer [role=tabpanel]:not([hidden]) .card-waits-next .text-button';
  expect((await element(linked)).textContent).toBe('Summe');
  await click(linked);
  expect(discard).toHaveBeenCalledTimes(2);
  expect((await element('.card-drawer')).getAttribute('aria-labelledby')).toBe('card-dialog-title-choices');
  expect(field.isConnected && field.value).toBe('Keep these changes');
  discard.mockReturnValueOnce(true);
  await click(linked);
  expect((await element('.card-drawer')).getAttribute('aria-labelledby')).toBe('card-dialog-title-total');
  expect(field.isConnected).toBe(false);
  await click('.card-drawer button[aria-label="Karte schließen"]');
  expect(mount.querySelector('.card-drawer')).toBeNull();
  expect(discard).toHaveBeenCalledTimes(3);
});

it('returns from a card review to the exact paused workflow, without restarting it or changing a later board visit', async () => {
  const { click, element, change, start, mount } = await openWorkflow('review');
  await click('#workflow-target .wf-step-review');
  await element('.card-drawer .card-changes');
  const back = '.card-drawer .return-to-workflow';
  expect((await element(back)).textContent).toContain('Zurück zum Workflow');
  await click(back);
  expect(await element('#workflow-target')).toBe(document.activeElement);
  expect(mount.querySelector('.card-drawer')).toBeNull();
  const scroll = vi.mocked(Element.prototype.scrollIntoView);
  const actions = (await element('#workflow-target')).querySelector(':scope > .workflow-actions');
  expect(scroll.mock.contexts.some((node, i) => node === actions &&
    (scroll.mock.calls[i]?.[0] as ScrollIntoViewOptions | undefined)?.block === 'nearest')).toBe(true);

  await click('#workflow-target .wf-step-run');
  const returnFromRun = '.activity-transcript-dialog .return-to-workflow';
  expect((await element('#activity-transcript-title')).textContent).toContain('Summe');
  expect((await element(returnFromRun)).textContent).toContain('Zurück zum Workflow');
  await click(returnFromRun);
  expect(await element('#workflow-target')).toBe(document.activeElement);

  await click('#workflow-target .workflow-evidence button');
  await click('#workflow-target .workflow-evidence-links button:last-child');
  await click(returnFromRun);
  expect(await element('#workflow-target')).toBe(document.activeElement);

  await click('#workflow-target .workflow-evidence button');
  await click('#workflow-target .workflow-evidence-links button:first-child');
  await click(back);
  expect(await element('#workflow-target')).toBe(document.activeElement);

  await click('#workflow-target .wf-step-title');
  await element(back);
  await click('.card-drawer button[aria-label="Karte schließen"]');
  await click('#board-card-choices');
  await element('.card-drawer');
  expect(mount.querySelector(back)).toBeNull();
  expect(change).not.toHaveBeenCalled();
  expect(start).not.toHaveBeenCalled();
});
