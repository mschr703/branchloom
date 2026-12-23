// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { App } from '../../src/renderer/App';
import type { DeviceRunOverview } from '../../src/shared/device-runs';
import type { ProjectSnapshot } from '../../src/shared/types';

vi.mock('../../src/renderer/components/BoardView', () => ({ BoardView: () => <div data-testid="board-content">Board</div> }));
vi.mock('../../src/renderer/components/TeamPresenceReporter', () => ({ TeamPresenceReporter: () => null }));
vi.mock('../../src/renderer/components/NotificationCenter', () => ({ NotificationCenter: () => null }));
vi.mock('../../src/renderer/components/WorkflowView', () => ({ WorkflowView: ({ snapshot, openWorkflow }: { snapshot: ProjectSnapshot; openWorkflow?: { id: string } }) =>
  <div data-testid="workflow-content">{snapshot.project.id}:{openWorkflow?.id}</div> }));
vi.mock('../../src/renderer/components/DecisionInbox', () => ({ DecisionInbox: ({ snapshot, focusQuestion }: { snapshot: ProjectSnapshot; focusQuestion?: string }) =>
  <div data-testid="decision-content">{snapshot.project.id}:{focusQuestion}</div> }));

const at = '2026-01-01T10:00:00.000Z';
const project = (id: string) => ({ id, name: id === 'project-a' ? 'Project A' : 'Project B', path: `/synthetic/${id}`, createdAt: '' });
const snapshot = (id: string) => ({
  project: project(id), columns: [], cards: [], agents: [], sessions: [], notes: [],
  workflows: [{ id: `flow-${id}`, projectId: id, name: 'Route', cardIds: [], steps: [], state: 'running', currentStep: 0, createdAt: at, updatedAt: at }],
  queue: { projectId: id, state: 'off', templateWorkflowId: null, activeWorkflowId: null, pauseReason: null, completedCount: 0, updatedAt: null },
  runPause: { state: 'active', running: [] },
} as unknown as ProjectSnapshot);
const overview: DeviceRunOverview = {
  observedAt: at, limit: 1, occupied: 1, leftovers: [], morePaused: 0, paused: [], projects: [],
  running: [{ id: 's', kind: 'session', projectId: 'project-b', projectName: 'Project B', cardId: 'c', title: 'Asks something', agentName: 'Codex',
    startedAt: at, stopping: false, lastOutputAt: null, question: { id: 'question-b', askedAt: at } }],
  waiting: [{ id: 'w', kind: 'workflow', projectId: 'project-b', projectName: 'Project B', workflowId: 'flow-project-b', cardId: 'c2', title: 'Waits',
    reason: 'device', detail: null, position: 1, since: at, behind: 0 }],
};
let root: ReturnType<typeof createRoot>;
let mount: HTMLDivElement;
beforeEach(async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  Element.prototype.scrollIntoView = vi.fn();
  for (const method of ['showModal', 'close'] as const) Object.defineProperty(HTMLDialogElement.prototype, method, { configurable: true, value() {} });
  vi.stubGlobal('studio', {
    projects: async () => [project('project-a'), project('project-b')],
    projectOrganization: async () => ({ groups: [], assignments: {}, sort: 'name' }),
    snapshot: async (id: string) => snapshot(id), deviceRuns: async () => overview,
    reviewInboxItems: async () => ({ items: [], hasMore: false }), agentQuestionDecisionCount: async () => 0,
    hostedTeamProject: async () => null, onSessionEvent: () => () => undefined, onBrowserSearchShortcut: () => () => undefined,
  });
  mount = document.createElement('div'); document.body.append(mount); root = createRoot(mount);
  await act(async () => { root.render(<App />); });
});
afterEach(async () => {
  await act(async () => root.unmount());
  Reflect.deleteProperty(HTMLDialogElement.prototype, 'showModal'); Reflect.deleteProperty(HTMLDialogElement.prototype, 'close');
  Reflect.deleteProperty(Element.prototype, 'scrollIntoView');
  vi.unstubAllGlobals(); document.body.replaceChildren();
});
const settle = async (id: string) => {
  for (let i = 0; i < 6 && !mount.querySelector(`[data-testid=${id}]`); i++) await act(async () => { await vi.dynamicImportSettled(); });
  return mount.querySelector(`[data-testid=${id}]`)!.textContent;
};
const openDialog = async () => {
  const entry = mount.querySelector<HTMLButtonElement>('.device-runs-link')!;
  expect(entry.textContent).toContain('Gerät: 1 läuft, 1 wartet');
  await act(async () => entry.click());
  return mount.querySelector('dialog.device-runs')!;
};

it('leads from the sidebar to the question of an agent in another project', async () => {
  const dialog = await openDialog();
  await act(async () => dialog.querySelector<HTMLButtonElement>('button[aria-label="Antworten: Asks something"]')!.click());
  expect(await settle('decision-content')).toBe('project-b:question-b');
  expect(mount.querySelector('dialog.device-runs')).toBeNull();
});

it('leads to the waiting route of another project', async () => {
  const dialog = await openDialog();
  await act(async () => dialog.querySelector<HTMLButtonElement>('button[aria-label="Öffnen: Waits"]')!.click());
  expect(await settle('workflow-content')).toBe('project-b:flow-project-b');
});

it('offers the same view in the compact menu', async () => {
  const entry = [...mount.querySelectorAll<HTMLButtonElement>('.header-tools-list .mobile-extensions')]
    .find(item => item.textContent === 'Läufe auf diesem Gerät')!;
  await act(async () => entry.click());
  expect(mount.querySelector('dialog.device-runs')).not.toBeNull();
});
