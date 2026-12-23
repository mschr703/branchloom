// @vitest-environment jsdom
import { act, useRef } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { CardPanel } from '../../src/renderer/components/CardPanel';
import { useKeptFocus } from '../../src/renderer/use-kept-focus';
import type { ProjectSnapshot } from '../../src/shared/types';

const close = vi.fn();
function Card({ busy, gone = false }: { busy: boolean; gone?: boolean }) {
  const card = useRef<HTMLElement>(null);
  useKeptFocus(card);
  return <><aside ref={card} tabIndex={-1} onKeyDown={event => { if (event.key === 'Escape') close(); }}>{!gone && <button id="start" disabled={busy}>Start</button>}<input id="title" /></aside><button id="outside">Outside</button></>;
}
let mount: HTMLDivElement, root: ReturnType<typeof createRoot>;
beforeEach(() => { vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true); close.mockClear(); mount = document.body.appendChild(document.createElement('div')); root = createRoot(mount); });
afterEach(async () => { await act(async () => root.unmount()); vi.unstubAllGlobals(); vi.restoreAllMocks(); document.body.replaceChildren(); });
const render = (busy: boolean, gone?: boolean) => act(async () => { root.render(<Card busy={busy} gone={gone} />); });
const node = (id: string) => document.getElementById(id)!;
const escape = () => document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));

it('keeps the keyboard in the card while its button is locked, and gives it back afterwards', async () => {
  await render(false); node('start').focus();
  await render(true);
  expect(document.activeElement).toBe(mount.querySelector('aside'));
  escape(); expect(close).toHaveBeenCalledTimes(1);
  await render(false);
  expect(document.activeElement).toBe(node('start'));
});

it('leaves the focus alone once the person has moved on', async () => {
  await render(false); node('start').focus(); await render(true);
  node('title').focus(); await render(false);
  expect(document.activeElement).toBe(node('title'));
  node('outside').focus(); await render(true); await render(false);
  expect(document.activeElement).toBe(node('outside'));
});

it('stays in the card when the button is gone for good', async () => {
  await render(false); node('start').focus(); await render(true); await render(true, true);
  expect(document.activeElement).toBe(mount.querySelector('aside'));
});

it('keeps Shift and Tab inside the opened card while the card itself holds the focus', async () => {
  const at = '2026-01-01T00:00:00.000Z';
  const card = { id: 'synthetic-card', projectId: 'project', columnId: 'todo', title: 'Card', description: '', priority: 'none' as const, labels: [], position: 0, createdAt: at, updatedAt: at, archivedAt: null };
  const snapshot = { project: { id: 'project', name: 'Synthetic', path: '/synthetic', createdAt: at },
    columns: [{ id: 'todo', projectId: 'project', name: 'To Do', position: 0, autoStart: false, agentId: null, model: null, effort: null }],
    cards: [card], agents: [], sessions: [], workflows: [], notes: [],
    queue: { projectId: 'project', state: 'off', templateWorkflowId: null, activeWorkflowId: null, pauseReason: null, completedCount: 0, updatedAt: null } } as ProjectSnapshot;
  const forever = () => new Promise(() => undefined);
  vi.stubGlobal('studio', new Proxy({}, { get: (_target, name) => String(name).startsWith('on') ? () => () => undefined : forever }));
  vi.spyOn(HTMLElement.prototype, 'getClientRects').mockReturnValue([{}] as unknown as DOMRectList);
  await act(async () => { root.render(<CardPanel card={card} snapshot={snapshot} mutate={async <T,>(action: () => Promise<T>) => action()} onClose={close} onOpenCard={() => undefined} />); });
  const drawer = mount.querySelector<HTMLElement>('.card-drawer')!;
  drawer.focus(); expect(document.activeElement).toBe(drawer);
  const back = new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true, cancelable: true });
  drawer.dispatchEvent(back);
  expect(back.defaultPrevented).toBe(true);
  expect(drawer.contains(document.activeElement) && document.activeElement !== drawer).toBe(true);
});
