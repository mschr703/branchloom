// @vitest-environment jsdom
import { act, useRef } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useBrowserViewport } from '../../src/renderer/use-browser-viewport';

const api = { browserSetVisible: vi.fn(async (_visible: boolean) => undefined), browserSetBounds: vi.fn(async (_bounds: object) => undefined) };
const failed = vi.fn();
let mount: HTMLDivElement, root: ReturnType<typeof createRoot>, place: { x: number; y: number; width: number; height: number }, above: Element | null;
function Page({ active }: { active: boolean }) {
  const viewport = useRef<HTMLDivElement>(null);
  useBrowserViewport(viewport, active, failed);
  return <div id="viewport" ref={viewport}><p>inside</p></div>;
}
const render = (active: boolean) => act(async () => { root.render(<Page active={active} />); vi.advanceTimersByTime(20); });
const wait = () => act(async () => { vi.advanceTimersByTime(250); });
beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  vi.stubGlobal('studio', api);
  for (const call of [...Object.values(api), failed]) call.mockClear();
  place = { x: 10, y: 20, width: 400, height: 300 }; above = null;
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(() => ({ ...place, left: place.x, top: place.y, right: place.x + place.width, bottom: place.y + place.height, toJSON: () => ({}) }) as DOMRect);
  document.elementFromPoint = () => above ?? document.querySelector('#viewport p');
  mount = document.body.appendChild(document.createElement('div')); root = createRoot(mount);
});
afterEach(async () => { await act(async () => root.unmount()); vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.useRealTimers(); document.body.replaceChildren(); });

it('puts the page over its place, follows it, and takes it away with the view', async () => {
  await render(true);
  expect(api.browserSetBounds.mock.calls).toEqual([[place]]);
  expect(api.browserSetVisible.mock.calls).toEqual([[true]]);
  await wait();
  expect(api.browserSetBounds).toHaveBeenCalledTimes(1);
  // A notice above pushes the page down without a resize.
  place = { ...place, y: 60 };
  await wait();
  expect(api.browserSetBounds).toHaveBeenLastCalledWith(place);
  await render(false);
  expect(api.browserSetVisible.mock.calls).toEqual([[true], [false]]);
  await wait();
  expect(api.browserSetVisible).toHaveBeenCalledTimes(2);
});

it('hides the page while the app shows something above it', async () => {
  await render(true);
  above = document.body.appendChild(document.createElement('dialog'));
  await wait();
  expect(api.browserSetVisible).toHaveBeenLastCalledWith(false);
  above = null;
  await wait();
  expect(api.browserSetVisible).toHaveBeenLastCalledWith(true);
  // A dialog takes the focus. That is noticed at once.
  above = document.body.appendChild(document.createElement('dialog'));
  await act(async () => { document.body.dispatchEvent(new FocusEvent('focusin', { bubbles: true })); });
  expect(api.browserSetVisible).toHaveBeenLastCalledWith(false);
});

it('starts hidden under something and never shows a page without a place', async () => {
  above = document.body.appendChild(document.createElement('dialog'));
  await render(true);
  expect(api.browserSetVisible.mock.calls).toEqual([[false]]);
  above = null; place = { ...place, width: 0 };
  await wait();
  expect(api.browserSetVisible).toHaveBeenLastCalledWith(false);
});

it('reports a refused place', async () => {
  const reason = new Error('Ungültige Browsergröße.');
  api.browserSetBounds.mockRejectedValueOnce(reason);
  await render(true);
  expect(failed).toHaveBeenCalledWith(reason);
});
