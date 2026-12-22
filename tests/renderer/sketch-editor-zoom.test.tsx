// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import type { ReactFlowInstance } from '@xyflow/react';
import { expect, it, vi } from 'vitest';
import { useSketchEditor } from '../../src/renderer/components/SketchTextEditor';

it('keeps the chosen zoom when focusing and remounting an editor, even if it needs to pan', async () => {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const setViewport = vi.fn();
  const flow = { current: { getViewport: () => ({ x: 10, y: 20, zoom: 0.6 }), setViewport } as unknown as ReactFlowInstance };
  let left = 120;
  const geometry = vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function(this: Element) {
    return this.classList.contains('react-flow') ? new DOMRect(0, 0, 620, 480) : new DOMRect(left, 100, 160, 92);
  });
  function Editor({ id }: { id: string }) {
    const { focusEditor } = useSketchEditor(flow, 'draft', () => undefined);
    return <div className="react-flow"><div key={id} className="react-flow__node">
      <input ref={focusEditor} />
    </div></div>;
  }
  try {
    await act(async () => root.render(<Editor id="draft" />));
    expect(document.activeElement).toBe(host.querySelector('input'));
    await act(async () => root.render(<Editor id="saved" />));
    expect(document.activeElement).toBe(host.querySelector('input'));
    expect(setViewport).not.toHaveBeenCalled();
    left = 540;
    await act(async () => root.render(<Editor id="outside" />));
    expect(setViewport).toHaveBeenCalledExactlyOnceWith({ x: -86, y: 20, zoom: 0.6 });
  } finally {
    await act(async () => root.unmount());
    geometry.mockRestore();
    host.remove();
    vi.unstubAllGlobals();
  }
});
