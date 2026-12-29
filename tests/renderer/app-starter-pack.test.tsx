// @vitest-environment jsdom
import './native-dialog';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, onTestFinished, vi } from 'vitest';
import { App } from '../../src/renderer/App';
import type { ProjectSnapshot } from '../../src/shared/types';

vi.mock('../../src/renderer/components/TeamPresenceReporter', () => ({ TeamPresenceReporter: () => null }));
vi.mock('../../src/renderer/components/NotificationCenter', () => ({ NotificationCenter: () => null }));

async function app(empty = false, createdId = 'cafe') {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  Element.prototype.scrollIntoView = vi.fn();
  const project = (id: string, name: string) => ({ id, name, path: '/synthetic/' + id, createdAt: '2026-12-25T08:00:00.000Z' }), projects = empty ? [] : [project('garden', 'Garden')];
  const column = { id: 'todo', name: 'To Do', position: 0, autoStart: false, agentId: null, model: null, effort: null };
  vi.stubGlobal('studio', {
    projects: async () => [...projects], projectOrganization: async () => ({ groups: [], assignments: {}, sort: 'name' }),
    createProject: vi.fn(async ({ name }: { name: string }) => { projects.push(project(createdId, name)); return projects.at(-1); }),
    snapshot: async (id: string) => ({ project: projects.find(item => item.id === id), columns: [{ ...column, projectId: id }], cards: [], agents: [], sessions: [], notes: [], workflows: [],
      queue: { projectId: id, state: 'off' }, runPause: { state: 'active', running: [] } } as unknown as ProjectSnapshot),
    reviewInboxItems: async () => ({ items: [], hasMore: false }), agentQuestionDecisionCount: async () => 0, hostedTeamProject: async () => null, onSessionEvent: () => () => undefined,
    onBrowserSearchShortcut: () => () => undefined, starterCards: vi.fn(async () => ({ cards: [] })), reviewRules: vi.fn(async () => []),
    ideas: vi.fn(async () => []), taskTransfer: vi.fn(async () => null),
    projectPlanning: vi.fn(async () => ({ status: 'idle', taskText: '', agents: [], ideaColumns: [column], canPlan: true, canApply: true })),
    chooseProjectFolder: vi.fn(async () => '/synthetic/cafe'), projectGitSetup: vi.fn(async () => ({ status: 'unavailable' })),
    gitDefaults: async () => { throw new Error('No Git'); }, designCheck: async () => { throw new Error('No package'); },
  });
  const mount = document.body.appendChild(document.createElement('div')), root = createRoot(mount);
  onTestFinished(async () => { await act(async () => root.unmount()); mount.remove(); vi.unstubAllGlobals(); localStorage.clear(); });
  await act(async () => root.render(<App />));
  const settle = async (selector: string) => { for (let i = 0; i < 12 && !mount.querySelector(selector); i++) await act(async () => { await vi.dynamicImportSettled(); }); return mount.querySelector<HTMLElement>(selector)!; };
  const button = (name: string) => [...mount.querySelectorAll('button')].find(item => (item.getAttribute('aria-label') ?? item.textContent) === name)!;
  await settle(empty ? '.welcome-idea' : '.starter-offer');
  return { mount, settle, button };
}
const type = (field: HTMLInputElement | HTMLTextAreaElement, value: string) => act(async () => {
  Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), 'value')!.set!.call(field, value); field.dispatchEvent(new Event('input', { bubbles: true }));
});

it('offers the starter pack in the empty board and opens it only for a click', async () => {
  const { mount, settle, button } = await app();
  expect(mount.querySelector('.starter-pack')).toBeNull();
  expect(mount.querySelector('.board-first-plan button')?.textContent).toContain('Mit dem Teammanager planen');
  await act(async () => mount.querySelector<HTMLElement>('.starter-offer')!.click());
  expect((await settle('.starter-pack')).textContent).toContain('Was baust du?');
  await act(async () => button('Ohne Startpaket weiter').click());
  expect(mount.querySelector('.starter-pack')).toBeNull();
});

it('opens an editable plan from an empty board without sending a message or creating cards', async () => {
  const { mount, settle } = await app();
  await act(async () => mount.querySelector<HTMLButtonElement>('.board-first-plan button')!.click());
  expect(await settle('.ideas-page')).toBeTruthy();
  await vi.waitFor(() => expect(document.querySelector<HTMLTextAreaElement>('.itp-talk textarea')?.value).toBe(''));
  expect(window.studio.projectPlanning).toHaveBeenCalledExactlyOnceWith({
    action: 'prepareTasks', projectId: 'garden', ideaIds: [], source: 'ideas',
  });
  expect(window.studio.starterCards).not.toHaveBeenCalled();
});

it.each(['.sidebar-projects', '.mobile-workspace'])('plans another local project from %s without writing into the current one', async selector => {
  const projectId = crypto.randomUUID();
  const { mount, settle, button } = await app(false, projectId);
  const switcher = mount.querySelector<HTMLButtonElement>(selector + ' .project-switcher-trigger')!;
  const start = async () => {
    await act(async () => switcher.click());
    await act(async () => document.querySelector<HTMLButtonElement>('.project-switcher-new')!.click());
    expect(document.querySelector('.project-switcher-panel')).toBeNull();
    expect(document.activeElement).toBe(mount.querySelector('form.dialog textarea'));
    expect(button('Entwurf öffnen').disabled).toBe(true);
    return mount.querySelector<HTMLTextAreaElement>('form.dialog textarea')!;
  };
  await type(await start(), 'Nicht in ein zweites Projekt übertragen');
  await act(async () => { mount.querySelector('dialog.project-folder-modal')!.dispatchEvent(new Event('cancel', { cancelable: true })); });
  expect(mount.querySelector('form.dialog')).toBeNull();
  const goal = await start();
  expect(goal.value).toBe('');
  await type(goal, ' Eine lokale Karte mit Tagespreisen ');
  await type(mount.querySelector<HTMLInputElement>('form.dialog input')!, 'Tageskarte');
  const folder = mount.querySelector<HTMLInputElement>('#new-project-folder')!;
  await type(folder, '/synthetic/garden');
  await act(async () => button('Entwurf öffnen').click());
  expect(mount.querySelector('form.dialog [role=alert]')?.textContent).toContain('anderen Ordner');
  expect(goal.value).toContain('Tagespreisen');
  expect(window.studio.createProject).not.toHaveBeenCalled();
  expect(window.studio.projectPlanning).not.toHaveBeenCalled();
  await act(async () => button('Ordner auswählen').click());
  expect(mount.querySelector('form.dialog [role=alert]')).toBeNull();
  await act(async () => button('Entwurf öffnen').click());
  expect(window.studio.createProject).toHaveBeenCalledExactlyOnceWith({ name: 'Tageskarte', path: '/synthetic/cafe' });
  await settle('.ideas-page');
  await vi.waitFor(() => expect(document.querySelector<HTMLTextAreaElement>('.itp-talk textarea')?.value).toBe('Eine lokale Karte mit Tagespreisen'));
  expect(window.studio.projectPlanning).toHaveBeenCalledExactlyOnceWith({ action: 'prepareTasks', projectId, ideaIds: [], source: 'ideas' });
  expect(window.studio.starterCards).not.toHaveBeenCalled();
});

it('opens a folder without forced setup and still allows planning from an optional starter pack', async () => {
  const { mount, settle, button } = await app();
  await act(async () => button('Codeordner hinzufügen').click());
  const form = mount.querySelector('form.dialog')!, [name, path] = form.querySelectorAll<HTMLInputElement>('input');
  await type(name!, 'Café'); await type(path!, '/synthetic/cafe');
  await act(async () => form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
  expect(mount.querySelector('.starter-pack')).toBeNull();
  await act(async () => mount.querySelector<HTMLElement>('.starter-offer')!.click());
  expect((await settle('.starter-pack')).textContent).toContain('Nichts davon gilt, bevor du es übernimmst.');
  await act(async () => mount.querySelector<HTMLButtonElement>('.starter-kinds button')!.click());
  await type(mount.querySelector<HTMLInputElement>('.starter-goal input')!, 'Speisekarte für das Café');
  await act(async () => button('Mit dem Teammanager planen').click());
  expect(mount.querySelector('.starter-pack')).toBeNull();
  expect(await settle('.ideas-page')).toBeTruthy();
  // The dialog mounts in a portal and waits for both receipt and inventory after the room opens.
  await act(async () => { await vi.dynamicImportSettled(); });
  await vi.waitFor(() => expect(document.querySelector<HTMLTextAreaElement>('.itp-talk textarea')?.value)
    .toBe('Webseite\nSpeisekarte für das Café'));
  expect(window.studio.projectPlanning).toHaveBeenCalledExactlyOnceWith({ action: 'prepareTasks', projectId: 'cafe', ideaIds: [], source: 'ideas' });
  expect(window.studio.createProject).toHaveBeenCalledExactlyOnceWith({ name: 'Café', path: '/synthetic/cafe' });
  expect(window.studio.starterCards).toHaveBeenCalledWith({ projectId: 'cafe', action: 'read' });
  expect(vi.mocked(window.studio.starterCards).mock.calls.every(([call]) => call.action === 'read')).toBe(true);
});

it('carries one local sentence into an editable, unsent plan that can be reopened in the same project', async () => {
  const { mount, settle, button } = await app(true), idea = 'Eine Speisekarte mit Tagesangeboten für unser Café';
  await type(mount.querySelector<HTMLTextAreaElement>('.welcome-idea textarea')!, idea);
  expect(window.studio.createProject).not.toHaveBeenCalled();
  expect(window.studio.chooseProjectFolder).not.toHaveBeenCalled();
  await act(async () => button('Lokal starten').click());
  expect(mount.querySelector('form.dialog')?.textContent).toContain('Ordner für dein Projekt');
  expect(mount.querySelector('form.dialog')?.textContent).not.toContain('Git');
  expect(mount.querySelector('label[for="new-project-folder"]')?.textContent).toBe('Projektordner');
  await act(async () => button('Ordner auswählen').click());
  await act(async () => button('Entwurf öffnen').click());
  expect(window.studio.createProject).toHaveBeenCalledExactlyOnceWith({ name: 'cafe', path: '/synthetic/cafe' });
  expect(await settle('.ideas-page')).toBeTruthy();
  const draft = () => document.querySelector<HTMLTextAreaElement>('.itp-talk textarea')!;
  expect(draft().value).toBe(idea);
  expect(window.studio.taskTransfer).toHaveBeenCalledExactlyOnceWith({ action: 'read', projectId: 'cafe' });
  expect(mount.querySelector('.starter-pack')).toBeNull();
  expect(window.studio.projectPlanning).toHaveBeenCalledExactlyOnceWith({ action: 'prepareTasks', projectId: 'cafe', ideaIds: [], source: 'ideas' });
  await type(draft(), idea + ' und Preisen');
  await act(async () => document.querySelector<HTMLButtonElement>('.itp-dialog header button')!.click());
  expect(document.querySelector('.itp-dialog')).toBeNull();
  await act(async () => button('Mit dem Teammanager planen').click());
  expect(draft().value).toBe(idea + ' und Preisen');
  await act(async () => document.querySelector<HTMLButtonElement>('.itp-dialog header button')!.click());
  await act(async () => button('Board').click());
  await settle('.board-first-plan button');
  await act(async () => mount.querySelector<HTMLButtonElement>('.board-first-plan button')!.click());
  await settle('.ideas-page');
  await vi.waitFor(() => expect(draft()?.value).toBe(idea + ' und Preisen'));
  expect(window.studio.projectGitSetup).not.toHaveBeenCalled();
  expect(window.studio.starterCards).not.toHaveBeenCalled();
  expect(vi.mocked(window.studio.projectPlanning).mock.calls.every(([call]) => call.action === 'prepareTasks')).toBe(true);
});

it('drops a delayed selection from a cancelled idea and opens an existing project without the private sentence', async () => {
  const { mount, settle, button } = await app(true), chosen = Promise.withResolvers<string | null>();
  const field = () => mount.querySelector<HTMLInputElement>('#new-project-folder')!;
  const idea = mount.querySelector<HTMLTextAreaElement>('.welcome-idea textarea')!;
  await type(idea, 'Entwurf nur für das erste Projekt');
  await act(async () => button('Lokal starten').click());
  vi.mocked(window.studio.chooseProjectFolder).mockReturnValueOnce(chosen.promise);
  await act(async () => button('Ordner auswählen').click());
  await act(async () => button('Abbrechen').click());
  expect(idea.value).toBe('Entwurf nur für das erste Projekt');
  await act(async () => button('Vorhandenes Projekt öffnen').click());
  await act(async () => chosen.resolve('/synthetic/wrong'));
  expect(field().value).toBe('');
  await act(async () => button('Ordner auswählen').click());
  const create = Promise.withResolvers<Awaited<ReturnType<typeof window.studio.createProject>>>();
  const original = vi.mocked(window.studio.createProject).getMockImplementation()!;
  vi.mocked(window.studio.createProject).mockReturnValueOnce(create.promise);
  const form = mount.querySelector<HTMLFormElement>('form.dialog')!;
  await act(async () => { form.requestSubmit(); form.requestSubmit(); });
  expect(field().matches(':disabled')).toBe(true);
  expect(window.studio.createProject).toHaveBeenCalledExactlyOnceWith({ name: 'cafe', path: '/synthetic/cafe' });
  await act(async () => create.resolve(await original({ name: 'cafe', path: '/synthetic/cafe' })));
  expect(await settle('.starter-offer')).toBeTruthy();
  expect(mount.querySelector('.starter-pack, .ideas-page, form.dialog')).toBeNull();
  expect(window.studio.projectPlanning).not.toHaveBeenCalled();
  expect(window.studio.projectGitSetup).not.toHaveBeenCalled();
  expect(window.studio.starterCards).not.toHaveBeenCalled();
});

it('keeps the form after an unavailable folder, and opens an already connected path without a duplicate', async () => {
  const { mount, button } = await app();
  await act(async () => button('Codeordner hinzufügen').click());
  await act(async () => button('Ordner auswählen').click());
  const form = mount.querySelector<HTMLFormElement>('form.dialog')!;
  vi.mocked(window.studio.createProject).mockRejectedValueOnce(Error('Project path must be a folder'));
  await act(async () => form.requestSubmit());
  expect(form.querySelector('[role=alert]')).not.toBeNull();
  const folder = form.querySelector<HTMLInputElement>('#new-project-folder')!;
  expect(folder.value).toBe('/synthetic/cafe');
  expect(folder.matches(':disabled')).toBe(false);
  await type(folder, '/synthetic/garden');
  await act(async () => form.requestSubmit());
  expect(window.studio.createProject).toHaveBeenCalledTimes(1);
  expect(mount.querySelector('form.dialog, .starter-pack')).toBeNull();
  expect(window.studio.projectPlanning).not.toHaveBeenCalled();
});
