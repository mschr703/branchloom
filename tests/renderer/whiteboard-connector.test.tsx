// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, onTestFinished, vi } from 'vitest';
import { useWhiteboardConnector } from '../../src/renderer/components/WhiteboardConnector';

async function setup() {
  const host = document.createElement('main');
  document.body.appendChild(host);
  const root = createRoot(host);
  const ready = vi.fn();
  const clicked = vi.fn();
  const hit = vi.fn();
  const originalHit = Object.getOwnPropertyDescriptor(document, 'elementFromPoint');
  Object.defineProperty(document, 'elementFromPoint', { configurable: true, value: hit });
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  onTestFinished(() => {
    act(() => root.unmount());
    host.remove();
    if (originalHit) Object.defineProperty(document, 'elementFromPoint', originalHit);
    else Reflect.deleteProperty(document, 'elementFromPoint');
    vi.unstubAllGlobals();
  });
  const ids = ['one', 'two', 'existing', 'protected'];
  function Canvas({ enabled }: { enabled: boolean }) {
    const connector = useWhiteboardConnector({ projectId: 'p', enabled, draft: null, focusLabel: vi.fn(),
      nodes: ids.slice(0, 3).map(id => ({ id, title: id })), edges: [{ sourceId: 'one', targetId: 'existing' }],
      flowApi: { current: null }, onReady: ready });
    return <div data-canvas {...connector.canvasProps}>
      <button data-start onClick={() => connector.begin()}>Start</button>
      {connector.preview}{connector.chooser}
      <div className="react-flow" style={{ transform: 'translate(42px, 30px) scale(0.35)' }}>
        {ids.map(id => <div key={id} role="button" className="react-flow__node" data-id={id}
          onClick={() => { if (!connector.pick(id)) clicked(); }}>
          <strong>{id}</strong><input /><button>Action</button><span className="react-flow__handle target" data-nodeid={id} />
        </div>)}
      </div>
    </div>;
  }
  const render = (enabled = true) => act(async () => root.render(<Canvas enabled={enabled} />));
  await render();
  const find = (css: string) => host.querySelector<HTMLElement>(css)!;
  const canvas = find('[data-canvas]');
  canvas.getBoundingClientRect = () => new DOMRect(135, 80, 980, 600);
  const source = find('[data-id=one]');
  const target = find('[data-id=two]');
  let captured: number | null = null;
  source.setPointerCapture = vi.fn(id => { captured = id; });
  source.hasPointerCapture = id => captured === id;
  source.releasePointerCapture = vi.fn(() => { captured = null; });
  const click = (node: Element) => act(async () => {
    node.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 }));
  });
  const pointer = (kind: string, node = source, pointerType = 'mouse', pointerId = 4) => act(async () => {
    const start = kind === 'pointerdown';
    const event = new MouseEvent(kind, { bubbles: true, cancelable: true, clientX: start ? 195 : 392, clientY: start ? 108 : 180 });
    Object.assign(event, { pointerId, isPrimary: true, pointerType });
    node.dispatchEvent(event);
  });
  hit.mockReturnValue(target.querySelector('strong'));
  return { render, find, pointer, click, source, target, ready, clicked, hit };
}

it.each(['mouse', 'pen'])('drags a box face with %s in viewport coordinates, ignoring the following click', async type => {
  const { pointer, click, source, target, find, ready, clicked } = await setup();
  const body = source.querySelector('strong')!;
  await pointer('pointerdown', body, type);
  expect(source.setPointerCapture).not.toHaveBeenCalled();
  await click(find('[data-start]'));
  await pointer('pointerdown', body, type);
  await pointer('pointermove', source, type);
  const line = find('line');
  expect(['x1', 'y1', 'x2', 'y2'].map(key => line.getAttribute(key))).toEqual(['60', '28', '257', '100']);
  expect(source.dataset.wbEndpoint).toBe('source');
  expect(target.dataset.wbEndpoint).toBe('target');
  await pointer('pointerup', source, type, 5);
  expect(ready).not.toHaveBeenCalled();
  await pointer('pointerup', source, type);
  await click(source);
  expect(clicked).not.toHaveBeenCalled();
  expect(ready).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ source: 'one', target: 'two' }));
  expect(source.releasePointerCapture).toHaveBeenCalledWith(4);
  expect(find('[data-wb-endpoint]')).toBeNull();
  expect(find('line')).toBeNull();
});

it.each(['pointercancel', 'lostpointercapture', 'blur', 'Escape', 'disabled'])('clears drag feedback on %s', async reason => {
  const { pointer, click, source, find, ready, render } = await setup();
  await click(find('[data-start]'));
  await pointer('pointerdown');
  await pointer('pointermove');
  if (reason === 'Escape') await act(async () => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); });
  else if (reason === 'blur') await act(async () => { window.dispatchEvent(new Event('blur')); });
  else if (reason === 'disabled') await render(false);
  else await pointer(reason);
  await pointer('pointerup');
  expect(ready).not.toHaveBeenCalled();
  expect(source.hasPointerCapture(4)).toBe(false);
  expect(find('[data-wb-endpoint]')).toBeNull();
  expect(find('line')?.hasAttribute('visibility')).toBeFalsy();
});

it('rejects self, duplicate, excluded and empty drops, then allows a fresh gesture', async () => {
  const { pointer, click, find, ready, hit, target } = await setup();
  await click(find('[data-start]'));
  for (const end of [find('[data-id=one]'), find('[data-id=existing]'), find('[data-id=protected]'), null]) {
    hit.mockReturnValue(end);
    await pointer('pointerdown');
    await pointer('pointermove');
    expect(find('[data-wb-endpoint=target]')).toBeNull();
    await pointer('pointerup');
    expect(find('[data-wb-endpoint]')).toBeNull();
    expect(ready).not.toHaveBeenCalled();
  }
  hit.mockReturnValue(target);
  await pointer('pointerdown');
  await pointer('pointerup');
  expect(ready).toHaveBeenCalledOnce();
});

it('leaves editors, actions and handles alone and preserves reverse port clicks', async () => {
  const { pointer, click, source, find, ready, target } = await setup();
  await click(find('[data-start]'));
  const handle = find('[data-id=one] .react-flow__handle');
  for (const control of [find('[data-id=one] input'), find('[data-id=one] button'), handle])
    await pointer('pointerdown', control);
  expect(source.setPointerCapture).not.toHaveBeenCalled();
  await act(async () => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); });
  await click(handle);
  await click(target);
  expect(ready).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ source: 'two', target: 'one' }));
});

it('keeps a finger drag on a box from also panning the canvas', async () => {
  const { pointer, click, source, find, ready } = await setup();
  // The canvas pans through its own native touch listener, below React's handlers.
  const pan = vi.fn();
  find('.react-flow').addEventListener('touchstart', pan);
  const touch = (node: Element) => act(async () => { node.dispatchEvent(new Event('touchstart', { bubbles: true, cancelable: true })); });
  await touch(source);
  expect(pan).toHaveBeenCalledOnce();
  await click(find('[data-start]'));
  await pointer('pointerdown', source, 'touch');
  await touch(source);
  expect(pan).toHaveBeenCalledOnce();
  await pointer('pointerup', source, 'touch');
  expect(ready).toHaveBeenCalledOnce();
  await touch(source);
  expect(pan).toHaveBeenCalledTimes(2);
});
