// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { App } from '../../src/renderer/App';
import type { ProjectSnapshot } from '../../src/shared/types';

const closeCard = vi.fn(), start = vi.fn<() => Promise<unknown>>();
let cardOpen: boolean;
vi.mock('../../src/renderer/components/BoardView', () => ({ BoardView: ({ mutate }: { mutate: (action: () => Promise<unknown>) => Promise<unknown> }) => <div data-testid="board-content">
  <div className={cardOpen ? 'drawer-backdrop' : 'board'} onKeyDown={event => { if (event.key === 'Escape') closeCard(); }}><button onClick={() => void mutate(start)}>Start</button></div></div> }));
vi.mock('../../src/renderer/components/TeamPresenceReporter', () => ({ TeamPresenceReporter: () => null }));
vi.mock('../../src/renderer/components/NotificationCenter', () => ({ NotificationCenter: () => null }));

const project = { id: 'project-a', name: 'Beispielprojekt', path: '/synthetic/project-a', createdAt: '' };
const snapshot = { project, columns: [], cards: [], agents: [], sessions: [], notes: [], workflows: [],
  queue: { projectId: project.id, state: 'off', templateWorkflowId: null, activeWorkflowId: null, pauseReason: null, completedCount: 0, updatedAt: null },
  runPause: { state: 'active', running: [] } } as unknown as ProjectSnapshot;
const show = vi.fn();
let mount: HTMLDivElement, root: ReturnType<typeof createRoot>;
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  closeCard.mockClear(); show.mockClear(); cardOpen = true;
  start.mockReset().mockRejectedValue(new Error("Error invoking remote method 'studio:startSession': Error: An agent is already running for this card"));
  Element.prototype.scrollIntoView = vi.fn();
  Object.assign(HTMLElement.prototype, { showPopover: show });
  vi.stubGlobal('studio', { projects: async () => [project], projectOrganization: async () => ({ groups: [], assignments: {}, sort: 'name' }), snapshot: async () => snapshot,
    reviewInboxItems: async () => ({ items: [], hasMore: false }), agentQuestionDecisionCount: async () => 0, hostedTeamProject: async () => null,
    onSessionEvent: () => () => undefined, onBrowserSearchShortcut: () => () => undefined });
  mount = document.body.appendChild(document.createElement('div')); root = createRoot(mount);
});
afterEach(async () => {
  await act(async () => root.unmount());
  Reflect.deleteProperty(Element.prototype, 'scrollIntoView'); Reflect.deleteProperty(HTMLElement.prototype, 'showPopover');
  localStorage.clear(); vi.unstubAllGlobals(); document.body.replaceChildren();
});

const begin = async () => {
  await act(async () => { root.render(<App />); });
  for (let i = 0; i < 8 && !mount.querySelector('[data-testid=board-content]'); i++) await act(async () => { await vi.dynamicImportSettled(); });
  await press();
};
const press = () => act(async () => { [...mount.querySelectorAll('button')].find(item => item.textContent === 'Start')!.click(); });
const banner = () => mount.querySelector<HTMLElement>('.app-failure');
const escape = () => act(async () => { [...mount.querySelectorAll('button')].find(item => item.textContent === 'Start')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })); });

it('shows a failed start above the open card, without the technical wrapper', async () => {
  await begin();
  expect(banner()!.getAttribute('role')).toBe('alert');
  expect(banner()!.querySelector('span')!.textContent).toBe('Der Agent ist nicht gestartet. An dieser Karte läuft schon ein Agent. Warte, bis er fertig ist, oder stoppe ihn zuerst.');
  expect(banner()!.getAttribute('popover')).toBe('manual');
  expect(show).toHaveBeenCalledTimes(1);
});

it('says in the language of the reader why a project does not open', async () => {
  Object.assign(window.studio, { snapshot: async () => { throw new Error("Error invoking remote method 'studio:snapshot': Error: Project not found"); } });
  await act(async () => { root.render(<App />); });
  expect(banner()!.querySelector('span')!.textContent).toBe('Dieses Projekt gibt es nicht mehr.');
});

it('takes the first Escape for itself and leaves the second one to the card', async () => {
  await begin();
  await escape();
  expect(banner()).toBeNull();
  expect(closeCard).not.toHaveBeenCalled();
  await escape();
  expect(closeCard).toHaveBeenCalledTimes(1);
});

it('comes to the front again when the same thing fails once more', async () => {
  await begin(); await press();
  expect(banner()).not.toBeNull();
  expect(show).toHaveBeenCalledTimes(2);
});

it('stays in its usual place on the page when nothing covers it', async () => {
  cardOpen = false;
  await begin();
  expect(banner()!.hasAttribute('popover')).toBe(false);
  expect(show).not.toHaveBeenCalled();
  await escape();
  expect(banner()).not.toBeNull();
  await act(async () => { banner()!.querySelector('button')!.click(); });
  expect(banner()).toBeNull();
});

it('says above every page of the project that adopted work could not be uploaded', async () => {
  const gitUpload = vi.fn(async () => ({ repositoryId: 'r1', on: true, target: { place: 'here', address: 'github.com/mara/shop', branch: 'main' }, busy: false, problem: 'offline', own: 0, waiting: true, lastSuccessAt: null, nextAt: null }));
  Object.assign(window.studio, { gitUpload, onGitUpload: () => () => undefined });
  await begin();
  expect(gitUpload).toHaveBeenCalledExactlyOnceWith({ projectId: project.id, notice: true });
  expect(mount.querySelector('.git-upload-notice')!.textContent).toContain('github.com/mara/shop ist gerade nicht erreichbar.');
});
