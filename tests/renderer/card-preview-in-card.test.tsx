// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { CardDevEnvironmentPanel } from '../../src/renderer/components/CardDevEnvironmentPanel';
import { CardPanel } from '../../src/renderer/components/CardPanel';
import type { ProjectSnapshot } from '../../src/shared/types';

const at = '2026-01-01T00:00:00.000Z';
const card = { id: 'synthetic-card', projectId: 'project', columnId: 'todo', title: 'Kasse prüfen', description: '', priority: 'none' as const, labels: [], position: 0, createdAt: at, updatedAt: at, archivedAt: null };
const snapshot = { project: { id: 'project', name: 'Beispielprojekt', path: '/synthetic', createdAt: at },
  columns: [{ id: 'todo', projectId: 'project', name: 'To Do', position: 0, autoStart: false, agentId: null, model: null, effort: null }],
  cards: [card], agents: [], sessions: [], workflows: [], notes: [],
  queue: { projectId: 'project', state: 'off', templateWorkflowId: null, activeWorkflowId: null, pauseReason: null, completedCount: 0, updatedAt: null } } as ProjectSnapshot;
const url = 'http://127.0.0.1:4310/';
const run = { id: 'run-1', cardId: card.id, state: 'ready', managed: true, url, port: 4310, error: null, output: '' };
const browser = { tabs: [{ id: 'tab', url, title: 'Kasse', loading: false, canGoBack: false, canGoForward: false, error: null, card: { id: card.id, title: card.title } }], activeTabId: 'tab', url, title: 'Kasse', loading: false, canGoBack: false, canGoForward: false, error: null, diagnostics: [], space: { key: 'project:project', showsEarlier: false, earlier: null } };
const close = vi.fn(), openBrowser = vi.fn(), cardRun = vi.fn();
let mount: HTMLDivElement, root: ReturnType<typeof createRoot>;
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  for (const call of [close, openBrowser, cardRun]) call.mockReset();
  cardRun.mockResolvedValue(null);
  const known: Record<string, unknown> = { cardPage: async () => ({ next: { source: 'preview', url }, run, canStart: false, home: null }), browserState: async () => browser, cardDevEnvironment: cardRun,
    devEnvironmentProfile: async () => null, devEnvironmentAudit: async () => [] };
  vi.stubGlobal('studio', new Proxy({}, { get: (_target, name) => known[String(name)] ?? (String(name).startsWith('on') ? () => () => undefined : () => new Promise(() => undefined)) }));
  document.elementFromPoint = () => null;
  mount = document.body.appendChild(document.createElement('div')); root = createRoot(mount);
});
afterEach(async () => { await act(async () => root.unmount()); vi.unstubAllGlobals(); document.body.replaceChildren(); });
const button = (name: string) => [...mount.querySelectorAll('button')].find(item => (item.getAttribute('aria-label') ?? item.textContent!.trim()) === name)!;
const click = (name: string) => act(async () => { button(name).click(); });

it('shows the page next to the open card, reachable for keyboard and screen reader, and leads to the full web preview', async () => {
  await act(async () => { root.render(<CardPanel card={card} snapshot={snapshot} mutate={async <T,>(action: () => Promise<T>) => action()} onClose={close} onOpenCard={() => undefined} onOpenBrowser={openBrowser} />); });
  const drawer = mount.querySelector<HTMLElement>('.card-drawer')!;
  expect(drawer.getAttribute('aria-modal')).toBe('true');
  expect(button('Vorschau').closest('.drawer-header')).not.toBeNull();
  await click('Vorschau');
  expect(mount.querySelector('.drawer-backdrop')!.firstElementChild).toBe(mount.querySelector('.card-preview-pane'));
  expect(mount.querySelector('.card-preview-pane')!.nextElementSibling).toBe(drawer);
  expect(drawer.hasAttribute('aria-modal')).toBe(false);
  expect(close).not.toHaveBeenCalled();
  await click('In der Webvorschau öffnen');
  expect(close).toHaveBeenCalledOnce(); expect(openBrowser).toHaveBeenCalledOnce();
});

it('notices a preview that was started next to the card', async () => {
  const render = (startedRunId: string | null) => act(async () => { root.render(<CardDevEnvironmentPanel cardId={card.id} projectId="project" archived={false} startedRunId={startedRunId} />); });
  await render(null);
  expect(cardRun).toHaveBeenCalledTimes(1); expect(mount.textContent).not.toContain('4310');
  cardRun.mockResolvedValue(run);
  await render('run-1');
  expect(cardRun).toHaveBeenCalledTimes(2); expect(mount.querySelector('.card-dev-env-state')).not.toBeNull();
});
