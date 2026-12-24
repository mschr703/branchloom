// @vitest-environment jsdom
import { act, useRef } from 'react';
import { createRoot } from 'react-dom/client';
import type { Node, ReactFlowInstance } from '@xyflow/react';
import { afterEach, beforeEach, expect, it, onTestFinished, vi } from 'vitest';
import { WhiteboardFullHandle, WhiteboardFullToggle } from '../../src/renderer/components/WhiteboardFull';
import { WhiteboardShortcuts } from '../../src/renderer/components/WhiteboardShortcuts';
import type { LanguagePreference } from '../../src/renderer/language';
import { setReduceMotion } from '../../src/renderer/motion';
import { resetAllShortcuts, saveShortcut, shortcutKeys } from '../../src/renderer/shortcuts';
import { UiLanguageContext } from '../../src/renderer/ui-language';
import { useWhiteboardFull } from '../../src/renderer/whiteboard-full';

beforeEach(() => { localStorage.clear(); resetAllShortcuts(); vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true); });
afterEach(() => { setReduceMotion(false); vi.unstubAllGlobals(); });

const view = { x: 10, y: 20, zoom: 1 };
function Board({ setViewport }: { setViewport: (next: typeof view) => void }) {
  const canvas = useRef<HTMLDivElement>(null);
  const flow = useRef({ getViewport: () => view, setViewport } as unknown as ReactFlowInstance<Node>);
  const full = useWhiteboardFull(canvas, flow);
  return <section className="wb-view">
    <header className="wb-heading"><h2>Whiteboard</h2><p>Hinweis</p><WhiteboardShortcuts actions={{ full: full.toggle }} /><WhiteboardFullToggle full={full} /></header>
    <div className="wb-workspace"><div ref={canvas} className="wb-canvas" tabIndex={0}>
      <div className="react-flow__node" tabIndex={0} /></div><WhiteboardFullHandle full={full} /></div>
    <textarea />
  </section>;
}

/** The app around the whiteboard. The canvas grows by the space that the navigation gives free. */
async function open(language: LanguagePreference = 'de') {
  const host = document.createElement('div');
  host.innerHTML = '<div class="app-shell"><aside class="sidebar"></aside><main class="main-area"><header class="topbar"></header><div class="view-area"></div></main></div>';
  document.body.append(host);
  const shell = host.firstElementChild as HTMLElement, setViewport = vi.fn();
  const isFull = () => shell.dataset.wbFull === 'on';
  const root = createRoot(host.querySelector('.view-area')!);
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(() => isFull() ? 1400 : 1000);
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockImplementation(() => isFull() ? 800 : 700);
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    return new DOMRect(0, this.matches('.wb-workspace') && !isFull() ? 150 : this.matches('.wb-workspace') ? 50 : 0, 100, 40);
  });
  let mounted = true;
  const close = async () => { if (mounted) await act(async () => root.unmount()); mounted = false; };
  onTestFinished(async () => { await close(); host.remove(); vi.restoreAllMocks(); });
  await act(async () => root.render(<UiLanguageContext.Provider value={language}><Board setViewport={setViewport} /></UiLanguageContext.Provider>));
  const find = <T extends HTMLElement>(selector: string) => host.querySelector<T>(selector)!;
  const press = async (selector: string, key: string, prevent = false) => {
    const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
    if (prevent) event.preventDefault();
    await act(async () => { find(selector).dispatchEvent(event); });
  };
  /** Holds the handle and moves it to each height. With one second between the steps none of them is a flick. */
  const pull = async (heights: number[], end: 'pointerup' | 'pointercancel' = 'pointerup', pace = 1000) => {
    const handle = find('.wb-full-handle');
    const send = (type: string, clientY: number, timeStamp: number) => act(async () => {
      const event = new MouseEvent(type, { bubbles: true, cancelable: true, clientY, button: 0 });
      Object.defineProperties(event, { pointerId: { value: 1 }, timeStamp: { value: timeStamp } });
      handle.dispatchEvent(event);
    });
    await send('pointerdown', heights[0]!, 0);
    for (const [index, height] of heights.entries()) if (index) await send('pointermove', height, index * pace);
    await send(end, heights.at(-1)!, heights.length * pace);
  };
  return { host, shell, isFull, find, press, pull, close, setViewport, toggle: () => act(async () => find('.wb-full-toggle').click()) };
}

it('fills the window from the button and says how to get back', async () => {
  const { shell, isFull, find, toggle } = await open();
  expect(find('.wb-full-toggle').getAttribute('aria-label')).toBe('Vollbild');
  expect(find('.wb-full-toggle').getAttribute('aria-pressed')).toBe('false');
  await toggle();
  expect(isFull()).toBe(true);
  expect(find('.wb-full-toggle').getAttribute('aria-pressed')).toBe('true');
  expect(find('.wb-full-toggle').title).toBe('Vollbild verlassen (Esc)');
  await toggle();
  expect(shell.dataset.wbFull).toBeUndefined();
  expect(shell.dataset.wbMoving).toBeUndefined();
});

it('keeps the middle of the canvas where the person was looking', async () => {
  const { toggle, setViewport } = await open();
  await toggle();
  // 400 wider and 100 higher.
  expect(setViewport).toHaveBeenLastCalledWith({ x: 210, y: 70, zoom: 1 });
  await toggle();
  expect(setViewport).toHaveBeenLastCalledWith({ x: -190, y: -30, zoom: 1 });
});

it('leaves with Escape only when nothing else needs that key', async () => {
  const { host, isFull, find, press, toggle } = await open();
  await toggle();
  await press('.wb-canvas', 'Escape', true);
  await press('textarea', 'Escape');
  const dialog = document.createElement('div');
  dialog.setAttribute('aria-modal', 'true');
  host.append(dialog);
  await press('.wb-canvas', 'Escape');
  dialog.remove();
  // React Flow takes the mark from a focused box.
  find('.react-flow__node').classList.add('selected');
  await press('.react-flow__node', 'Escape');
  find('.react-flow__node').classList.remove('selected');
  await press('.wb-canvas', 'a');
  expect(isFull()).toBe(true);
  await press('.wb-canvas', 'Escape');
  expect(isFull()).toBe(false);
});

it('follows a pull on the handle and settles on the nearer side', async () => {
  const { isFull, pull } = await open();
  await pull([150, 140, 135]);
  expect(isFull()).toBe(false);
  await pull([150, 120, 110]);
  expect(isFull()).toBe(true);
  await pull([50, 60, 62]);
  expect(isFull()).toBe(true);
  await pull([50, 80, 90]);
  expect(isFull()).toBe(false);
});

it('takes a short quick pull as a flick', async () => {
  const { isFull, pull } = await open();
  await pull([150, 140, 125], 'pointerup', 10);
  expect(isFull()).toBe(true);
  await pull([50, 60, 75], 'pointerup', 10);
  expect(isFull()).toBe(false);
});

it('goes back when a pull is cancelled and treats a press without a pull as a click', async () => {
  const { isFull, pull } = await open();
  await pull([150, 60], 'pointercancel');
  expect(isFull()).toBe(false);
  await pull([150, 149]);
  expect(isFull()).toBe(true);
});

it('gives the navigation back when the whiteboard closes', async () => {
  const { shell, toggle, close } = await open();
  await toggle();
  await close();
  expect(shell.dataset.wbFull).toBeUndefined();
});

it('moves the parts around the whiteboard together and leaves nothing behind', async () => {
  const running: { cancel: ReturnType<typeof vi.fn>; pause: () => void; currentTime: number }[] = [];
  const animate = vi.fn((..._frames: unknown[]) => { const one = { cancel: vi.fn(), pause: vi.fn(), currentTime: 0 }; running.push(one); return one; });
  Object.defineProperty(HTMLElement.prototype, 'animate', { configurable: true, value: animate });
  onTestFinished(() => { delete (HTMLElement.prototype as { animate?: unknown }).animate; });
  const frames: FrameRequestCallback[] = [];
  vi.stubGlobal('requestAnimationFrame', (run: FrameRequestCallback) => frames.push(run));
  vi.stubGlobal('cancelAnimationFrame', () => {});
  const { shell, toggle } = await open();
  await toggle();
  expect(shell.dataset.wbMoving).toBe('');
  expect(running.length).toBeGreaterThan(3);
  const step = (time: number) => act(async () => { frames.splice(0).forEach(run => run(time)); });
  await step(0); await step(100);
  const half = running[0]!.currentTime;
  expect(half).toBeGreaterThan(0);
  expect(half).toBeLessThan(1000);
  expect(new Set(running.map(one => one.currentTime)).size).toBe(1);
  // Never longer than a quarter of a second.
  await step(250);
  expect(shell.dataset.wbMoving).toBeUndefined();
  expect(shell.dataset.wbFull).toBe('on');
  expect(running.every(one => one.cancel.mock.calls.length === 1)).toBe(true);
  // Without motion the change is there at once.
  setReduceMotion(true);
  animate.mockClear();
  await toggle();
  expect(animate).not.toHaveBeenCalled();
  expect(shell.dataset.wbFull).toBeUndefined();
});

it('turns around while it is still moving', async () => {
  const running: { currentTime: number }[] = [];
  Object.defineProperty(HTMLElement.prototype, 'animate', { configurable: true, value() { const one = { cancel() {}, pause() {}, currentTime: 0 }; running.push(one); return one; } });
  onTestFinished(() => { delete (HTMLElement.prototype as { animate?: unknown }).animate; });
  const frames: FrameRequestCallback[] = [];
  vi.stubGlobal('requestAnimationFrame', (run: FrameRequestCallback) => frames.push(run));
  vi.stubGlobal('cancelAnimationFrame', () => { frames.length = 0; });
  const { shell, find, pull, toggle } = await open();
  const step = (time: number) => act(async () => { frames.splice(0).forEach(run => run(time)); });
  await toggle(); await step(0); await step(80);
  const parts = running.length, reached = running[0]!.currentTime;
  await toggle();
  expect(find('.wb-full-toggle').getAttribute('aria-pressed')).toBe('false');
  // It goes back from where it is, with the same parts.
  await step(90);
  expect(running.length).toBe(parts);
  expect(running[0]!.currentTime).toBeCloseTo(reached);
  await step(100); await step(400);
  expect(shell.dataset.wbFull).toBeUndefined();
  expect(shell.dataset.wbMoving).toBeUndefined();
  // A pull that is taken away leaves nothing half open either.
  await pull([150, 100], 'pointercancel');
  expect(shell.dataset.wbMoving).toBe('');
  await step(0); await step(400);
  expect(shell.dataset.wbFull).toBeUndefined();
  expect(shell.dataset.wbMoving).toBeUndefined();
});

it('is in the list of keys, without a key of its own', async () => {
  const { host, isFull, find } = await open('en');
  expect(shortcutKeys('wb:full')).toEqual([]);
  expect(saveShortcut('wb:full', ['Shift+F'])).toBeNull();
  await act(async () => find('.wb-key-trigger').click());
  const entry = [...host.querySelectorAll<HTMLButtonElement>('.wb-key-list button')].find(button => button.textContent!.includes('Full screen'))!;
  expect(entry.textContent).toContain('F');
  await act(async () => entry.click());
  expect(isFull()).toBe(true);
});
