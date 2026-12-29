// @vitest-environment jsdom
import './native-dialog';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, onTestFinished, vi } from 'vitest';
import { App } from '../../src/renderer/App';
import type { ProjectSnapshot, Workflow } from '../../src/shared/types';

vi.mock('../../src/renderer/components/TeamPresenceReporter', () => ({ TeamPresenceReporter: () => null }));
vi.mock('../../src/renderer/components/NotificationCenter', () => ({ NotificationCenter: () => null }));
vi.mock('../../src/renderer/components/LazySessionTerminal', () => ({ LazySessionTerminal: () => null }));

it('returns from a card review to the exact paused workflow, without restarting it or changing a later board visit', async () => {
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
    labels: [], position: 0, createdAt: at, updatedAt: at, archivedAt: null };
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
