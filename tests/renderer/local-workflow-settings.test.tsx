// @vitest-environment jsdom
import { act, type ComponentProps } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ProjectSettingsView } from '../../src/renderer/components/ProjectSettingsView';

const project = { id: 'p', name: 'Sample project', path: 'C:\\Samples\\project', createdAt: '' };
const agent = { id: 'a', name: 'Synthetic coder', kind: 'codex', command: 'codex', args: [], model: 'profile-model', enabled: true };
const column = (id: string, name: string, position: number, rule = {}) => ({ id, projectId: 'p', name, position,
  autoStart: false, agentId: null, model: null, effort: null, ...rule });
const queue = { projectId: 'p', state: 'paused', templateWorkflowId: null, activeWorkflowId: null, pauseReason: null,
  completedCount: 0, updatedAt: null, continueBlocked: true };
const snapshot = { project, agents: [agent], cards: [], sessions: [], notes: [], workflows: [{ id: 'one', cardIds: ['c'] }, { id: 'two', cardIds: ['d'] }, { id: 'automatic', cardIds: [] }], queue,
  columns: [column('b', 'Building', 1, { agentId: 'a', autoStart: true, model: 'column-model', effort: 'high' }),
    column('t', 'To Do', 0), column('r', 'Checking', 2, { agentId: 'a' }), column('g', 'Gone', 3, { agentId: 'missing', autoStart: true })] };
let host: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
const read = vi.fn();
const panel = () => host.querySelector<HTMLElement>('#settings-panel-workflows')!;
const open = () => act(async () => host.querySelector<HTMLButtonElement>('#settings-tab-workflows')!.click());
const row = (label: string) => [...panel().querySelectorAll('dt')].find(item => item.textContent === label)?.nextElementSibling;
const button = (name: string) => [...panel().querySelectorAll('button')].find(item => item.textContent?.includes(name));
const render = (props: ComponentProps<typeof ProjectSettingsView> = {}) =>
  act(async () => root.render(<ProjectSettingsView project={project} {...props} />));

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  read.mockReset().mockResolvedValue(snapshot);
  vi.stubGlobal('studio', new Proxy({}, {
    get: (_, key: string) => key === 'snapshot' ? read : () => new Promise(() => undefined) }));
  host = document.createElement('div'); document.body.append(host); root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove(); vi.unstubAllGlobals();
});

it('shows the rules the board already uses, in board order and with the origin of the model', async () => {
  await render(); await open();
  expect([...panel().querySelectorAll('dl.local-workflow-columns dt')].map(item => item.textContent)).toEqual(['To Do', 'Building', 'Checking', 'Gone']);
  expect(row('Automatik')?.textContent).toBe('Pausiert');
  expect(row('Gespeicherte Workflows')?.textContent).toBe('2');
  expect(row('To Do')?.textContent).toBe('Noch kein Agent zugewiesen.');
  expect(row('Building')?.textContent).toMatch(/Agent sofort starten.*column-model.*High.*Modell aus der Spalte/);
  expect(row('Checking')?.textContent).toMatch(/Nichts starten.*profile-model.*Modell aus dem Agentenprofil/);
  expect(row('Gone')?.textContent).toBe('Noch kein Agent zugewiesen.');
  expect(panel().textContent).toContain('Bei blockierten Karten mit anderen Aufgaben weitermachen');
  expect(panel().textContent).not.toContain('Ruhende Queue');
});

it('leads to the one place where each rule is changed and offers no second editor', async () => {
  const onNavigate = vi.fn();
  await render({ onNavigate }); await open();
  expect(panel().querySelectorAll('input, select, textarea')).toHaveLength(0);
  await act(async () => button('Workflows öffnen')!.click());
  await act(async () => button('Board öffnen')!.click());
  expect(onNavigate.mock.calls).toEqual([['workflows'], ['board']]);
});

it('reads the rules again whenever the section is opened', async () => {
  await render(); await open();
  read.mockResolvedValue({ ...snapshot, queue: { ...queue, state: 'off', continueBlocked: false } });
  await act(async () => host.querySelector<HTMLButtonElement>('#settings-tab-app')!.click());
  await open();
  expect(row('Automatik')?.textContent).toBe('Aus');
  expect(panel().textContent).not.toContain('Bei blockierten Karten');
});

it('says when the rules cannot be read and tries again on request', async () => {
  read.mockRejectedValue(new Error('synthetic'));
  await render(); await open();
  expect(panel().querySelector('[role="alert"]')?.textContent).toContain('konnten nicht geladen werden');
  expect(panel().querySelector('dl')).toBeNull();
  read.mockResolvedValue(snapshot);
  await act(async () => button('Erneut prüfen')!.click());
  expect(row('Gespeicherte Workflows')?.textContent).toBe('2');
});

it('never shows the rules of the previous project', async () => {
  let finish!: (value: unknown) => void;
  await render(); await open();
  read.mockReturnValue(new Promise(done => { finish = done; }));
  await render({ project: { ...project, id: 'q', name: 'Other' } });
  expect(panel().textContent).not.toContain('Building');
  await act(async () => finish({ ...snapshot, columns: [column('x', 'Elsewhere', 0)] }));
  expect(row('Elsewhere')).toBeTruthy();
});
