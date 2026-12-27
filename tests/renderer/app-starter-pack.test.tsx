// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, onTestFinished, vi } from 'vitest';
import { App } from '../../src/renderer/App';
import type { ProjectSnapshot } from '../../src/shared/types';

vi.mock('../../src/renderer/components/TeamPresenceReporter', () => ({ TeamPresenceReporter: () => null }));
vi.mock('../../src/renderer/components/NotificationCenter', () => ({ NotificationCenter: () => null }));

async function app() {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  Element.prototype.scrollIntoView = vi.fn();
  Object.assign(HTMLDialogElement.prototype, { showModal(this: HTMLDialogElement) { this.open = true; }, close(this: HTMLDialogElement) { this.open = false; } });
  const project = (id: string, name: string) => ({ id, name, path: '/synthetic/' + id, createdAt: '2026-12-25T08:00:00.000Z' }), projects = [project('garden', 'Garden')];
  const column = { id: 'todo', name: 'To Do', position: 0, autoStart: false, agentId: null, model: null, effort: null };
  vi.stubGlobal('studio', {
    projects: async () => [...projects], projectOrganization: async () => ({ groups: [], assignments: {}, sort: 'name' }),
    createProject: vi.fn(async ({ name }: { name: string }) => { projects.push(project('cafe', name)); return projects.at(-1); }),
    snapshot: async (id: string) => ({ project: projects.find(item => item.id === id), columns: [{ ...column, projectId: id }], cards: [], agents: [], sessions: [], notes: [], workflows: [],
      queue: { projectId: id, state: 'off' }, runPause: { state: 'active', running: [] } } as unknown as ProjectSnapshot),
    reviewInboxItems: async () => ({ items: [], hasMore: false }), agentQuestionDecisionCount: async () => 0, hostedTeamProject: async () => null, onSessionEvent: () => () => undefined,
    onBrowserSearchShortcut: () => () => undefined, starterCards: vi.fn(async () => ({ cards: [] })), reviewRules: vi.fn(async () => []),
    ideas: vi.fn(async () => []),
    projectPlanning: vi.fn(async () => ({ status: 'idle', taskText: '', agents: [], ideaColumns: [column], canPlan: true, canApply: true })),
    gitDefaults: async () => { throw new Error('No Git'); }, designCheck: async () => { throw new Error('No package'); },
  });
  const mount = document.body.appendChild(document.createElement('div')), root = createRoot(mount);
  onTestFinished(async () => { await act(async () => root.unmount()); mount.remove(); vi.unstubAllGlobals(); localStorage.clear(); });
  await act(async () => root.render(<App />));
  const settle = async (selector: string) => { for (let i = 0; i < 12 && !mount.querySelector(selector); i++) await act(async () => { await vi.dynamicImportSettled(); }); return mount.querySelector<HTMLElement>(selector)!; };
  const button = (name: string) => [...mount.querySelectorAll('button')].find(item => (item.getAttribute('aria-label') ?? item.textContent) === name)!;
  await settle('.starter-offer');
  return { mount, settle, button };
}
const type = (field: HTMLInputElement, value: string) => act(async () => {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, value); field.dispatchEvent(new Event('input', { bubbles: true }));
});

it('offers the starter pack in the empty board and opens it only for a click', async () => {
  const { mount, settle, button } = await app();
  expect(mount.querySelector('.starter-pack')).toBeNull();
  expect(mount.querySelector('.board-first-plan button')?.textContent).toContain('Mit dem Manager planen');
  await act(async () => mount.querySelector<HTMLElement>('.starter-offer')!.click());
  expect((await settle('.starter-pack')).textContent).toContain('Was baust du?');
  await act(async () => button('Ohne Startpaket weiter').click());
  expect(mount.querySelector('.starter-pack')).toBeNull();
});

it('opens by itself for a new project and has changed nothing there yet', async () => {
  const { mount, settle, button } = await app();
  await act(async () => button('Codeordner hinzufügen').click());
  const form = mount.querySelector('form.dialog')!, [name, path] = form.querySelectorAll<HTMLInputElement>('input');
  await type(name!, 'Café'); await type(path!, '/synthetic/cafe');
  await act(async () => form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
  expect((await settle('.starter-pack')).textContent).toContain('Nichts davon gilt, bevor du es übernimmst.');
  await act(async () => mount.querySelector<HTMLButtonElement>('.starter-kinds button')!.click());
  await type(mount.querySelector<HTMLInputElement>('.starter-goal input')!, 'Speisekarte für das Café');
  await act(async () => button('Mit dem Teammanager planen').click());
  expect(mount.querySelector('.starter-pack')).toBeNull();
  expect(await settle('.ideas-page')).toBeTruthy();
  expect(document.querySelector<HTMLTextAreaElement>('.itp-talk textarea')?.value).toBe('Webseite\nSpeisekarte für das Café');
  expect(window.studio.projectPlanning).toHaveBeenCalledExactlyOnceWith({ action: 'prepareTasks', projectId: 'cafe', ideaIds: [], source: 'ideas' });
  expect(window.studio.createProject).toHaveBeenCalledExactlyOnceWith({ name: 'Café', path: '/synthetic/cafe' });
  expect(window.studio.starterCards).toHaveBeenCalledWith({ projectId: 'cafe', action: 'read' });
  expect(vi.mocked(window.studio.starterCards).mock.calls.every(([call]) => call.action === 'read')).toBe(true);
});
