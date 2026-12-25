// @vitest-environment jsdom
import { act, useLayoutEffect } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { App } from '../../src/renderer/App';
import type { ProjectSnapshot } from '../../src/shared/types';

let unsaved = false;
vi.mock('../../src/renderer/components/BoardView', () => ({ BoardView: ({ teamReviewFocus: at }: { teamReviewFocus?: { cardId: string; requestId: string } | null }) => <div data-testid="board-content">Board{at && `:${at.cardId}:${at.requestId}`}</div> }));
vi.mock('../../src/renderer/components/TeamPresenceReporter', () => ({ TeamPresenceReporter: () => null }));
let openCard: (target: { workspaceId: string; projectId: string; cardId: string }) => Promise<void>;
let openItem: (item: object) => void;
vi.mock('../../src/renderer/components/NotificationCenter', () => ({
  NotificationCenter: (props: { onOpenTeamCard: typeof openCard; onOpenItem: typeof openItem }) => { openCard = props.onOpenTeamCard; openItem = props.onOpenItem; return null; },
}));
vi.mock('../../src/renderer/components/MemoryView', () => ({ MemoryView: ({ registerLeaveGuard }: { registerLeaveGuard: (guard: () => boolean) => () => void }) => {
  useLayoutEffect(() => registerLeaveGuard(() => !unsaved || window.confirm('Discard?')));
  return <div data-testid="memory-content">Memory</div>;
} }));
vi.mock('../../src/renderer/components/DecisionInbox', () => ({ DecisionInbox: ({ snapshot, focusQuestion }: { snapshot: ProjectSnapshot; focusQuestion?: string }) =>
  <div data-testid="decision-content">{snapshot.project.id}:{focusQuestion}</div> }));

const at = '2026-01-01T10:00:00.000Z';
const project = (id: string) => ({ id, name: id, path: `/synthetic/${id}`, createdAt: '' });
const snapshot = (id: string) => ({ project: project(id), columns: [], cards: [], agents: [], sessions: [], notes: [], workflows: [],
  queue: { projectId: id, state: 'off', templateWorkflowId: null, activeWorkflowId: null, pauseReason: null, completedCount: 0, updatedAt: null },
  runPause: { state: 'active', running: [] } } as unknown as ProjectSnapshot);
let open: string[];
let root: ReturnType<typeof createRoot>;
let mount: HTMLDivElement;
const confirm = vi.fn(() => true);
const find = (id: string) => mount.querySelector(`[data-testid=${id}]`);
const settle = async (id: string) => { for (let i = 0; i < 8 && !find(id); i++) await act(async () => { await vi.dynamicImportSettled(); }); return find(id); };
const pass = async (seconds: number) => { await act(async () => { await vi.advanceTimersByTimeAsync(seconds * 1000); }); };

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] });
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('confirm', confirm.mockClear());
  localStorage.setItem('branchloom:jump-to-question', 'on');
  Element.prototype.scrollIntoView = vi.fn();
  open = []; unsaved = false;
  vi.stubGlobal('studio', {
    projects: async () => [project('project-a'), project('project-b')],
    projectOrganization: async () => ({ groups: [], assignments: {}, sort: 'name' }),
    snapshot: async (id: string) => snapshot(id),
    deviceRuns: async () => ({ observedAt: at, limit: null, answerPauseMinutes: null, occupied: open.length, waiting: [], paused: [], leftovers: [], morePaused: 0, projects: [],
      running: open.map(id => ({ id: `run-${id}`, kind: 'session', projectId: 'project-b', projectName: 'B', cardId: 'c', title: 'Speisekarte', agentName: 'Codex',
        startedAt: at, stopping: false, lastOutputAt: null, question: { id, askedAt: at }, wait: null })) }),
    reviewInboxItems: async () => ({ items: [], hasMore: false }), agentQuestionDecisionCount: async () => 0,
    hostedTeamProject: async () => null, onSessionEvent: () => () => undefined, onBrowserSearchShortcut: () => () => undefined,
  });
  mount = document.createElement('div'); document.body.append(mount); root = createRoot(mount);
  await act(async () => { root.render(<App />); });
  await settle('board-content');
  await pass(6);
});
afterEach(async () => {
  await act(async () => root.unmount());
  Reflect.deleteProperty(Element.prototype, 'scrollIntoView');
  localStorage.clear(); vi.useRealTimers(); vi.unstubAllGlobals(); document.body.replaceChildren();
});

it('opens the question in its own project and says why the view changed', async () => {
  open = ['question-b'];
  await pass(6);
  expect((await settle('decision-content'))!.textContent).toBe('project-b:question-b');
  expect(mount.querySelector('.package-notice')!.textContent).toContain('„Speisekarte“ wartet auf deine Antwort');
  expect(mount.querySelector('.package-notice')!.hasAttribute('data-tone')).toBe(false);
  expect(confirm).not.toHaveBeenCalled();
});

it('leads from the bell to the decisions of the project somebody brought something into', async () => {
  await act(async () => openItem({ id: 'creation:made', kind: 'creation', projectId: 'project-b', sourceId: 'made' }));
  expect((await settle('decision-content'))!.textContent).toBe('project-b:');
});

it('leads from the bell to the decision about a permission', async () => {
  await act(async () => openItem({ id: 'agent-request:project-b:nino', kind: 'agentRequest', projectId: 'project-b', sourceId: 'nino' }));
  expect((await settle('decision-content'))!.textContent).toBe('project-b:');
});

it('leads from the bell to the card of a colleague, at the result that waits', async () => {
  await act(async () => openItem({ id: 'result:transfer', kind: 'teamResult', projectId: 'project-b', sourceId: 'card' }));
  await settle('board-content'); await vi.waitFor(() => expect(find('board-content')!.textContent).toBe('Board:card:transfer'));
});

it('keeps unsaved work and does not interrupt with a question about it', async () => {
  const entry = mount.querySelector<HTMLButtonElement>('[aria-label="Memory"]')!;
  await act(async () => entry.click());
  await settle('memory-content');
  unsaved = true;
  open = ['question-b'];
  await pass(12);
  expect(find('memory-content')).not.toBeNull();
  expect(find('decision-content')).toBeNull();
  expect(confirm).not.toHaveBeenCalled();
  expect(window.confirm).toBe(confirm);
});

it('says calmly that a team project behind a notification is gone', async () => {
  await act(async () => openCard({ workspaceId: 'gone', projectId: 'elsewhere', cardId: 'c' }));
  const notice = mount.querySelector('.package-notice')!;
  expect(notice.textContent).toContain('Das Teamprojekt ist nicht verfügbar.');
  expect(notice.getAttribute('data-tone')).toBe('plain');
});
