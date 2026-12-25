// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, onTestFinished, vi } from 'vitest';
import { App } from '../../src/renderer/App';
import type { EventNoticeTarget } from '../../src/shared/event-notices';
import type { ProjectSnapshot } from '../../src/shared/types';

let openItem: (item: EventNoticeTarget) => void;
vi.mock('../../src/renderer/components/BoardView', () => ({ BoardView: () => <div data-testid="board-content">Board</div> }));
vi.mock('../../src/renderer/components/TeamPresenceReporter', () => ({ TeamPresenceReporter: () => null }));
vi.mock('../../src/renderer/components/NotificationCenter', () => ({ NotificationCenter: (props: { onOpenItem: typeof openItem }) => { openItem = props.onOpenItem; return null; } }));

it('leads from the notification to what the manager says in the chat of that project', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  Element.prototype.scrollIntoView = vi.fn();
  const project = (id: string) => ({ id, name: id, path: `/synthetic/${id}`, createdAt: '' });
  const report = { id: 4, by: 'plan', startedAt: '2028-01-01T10:00:00.000Z', endedAt: '2028-01-01T10:01:00.000Z', state: 'done', hints: [], actions: [], kept: {}, note: '', left: 0, withheld: [], problem: null, seen: false,
    cards: [{ cardId: 'till', title: 'Till', state: 'gaps', reason: 'No button on the phone.', points: [], testFailed: false }] };
  vi.stubGlobal('studio', {
    projects: async () => [project('project-a'), project('project-b')], projectOrganization: async () => ({ groups: [], assignments: {}, sort: 'name' }),
    snapshot: async (id: string) => ({ project: project(id), columns: [], cards: [], agents: [], sessions: [], notes: [], workflows: [], queue: { projectId: id, state: 'off' }, runPause: { state: 'active', running: [] } }) as unknown as ProjectSnapshot,
    managerWatch: async (id: string) => ({ order: null, paused: false, shared: false, reports: id === 'project-b' ? [report] : [] }), readManagerWatch: async () => undefined,
    reviewInboxItems: async () => ({ items: [], hasMore: false }), agentQuestionDecisionCount: async () => 0,
    hostedTeamProject: async () => null, onSessionEvent: () => () => undefined, onBrowserSearchShortcut: () => () => undefined,
  });
  const mount = document.body.appendChild(document.createElement('div')), root = createRoot(mount);
  onTestFinished(async () => { await act(async () => root.unmount()); mount.remove(); vi.unstubAllGlobals(); localStorage.clear(); });
  await act(async () => root.render(<App />));
  const settle = async (selector: string) => { for (let i = 0; i < 12 && !mount.querySelector(selector); i++) await act(async () => { await vi.dynamicImportSettled(); }); return mount.querySelector(selector); };
  await settle('[data-testid=board-content]');
  await act(async () => openItem({ kind: 'manager', id: 'report:4', projectId: 'project-b', sourceId: 'project-b' }));
  expect((await settle('.manager-news'))!.textContent).toContain('No button on the phone.');
});
