// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { useChatPlacement } from '../../src/renderer/components/useChatPlacement';

it('keeps an explicit undock for the conversation and restores a pinned chat after resizing', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  let measure = () => {};
  vi.stubGlobal('ResizeObserver', class {
    constructor(callback: () => void) { measure = callback; }
    observe() {}
    disconnect() {}
  });
  const host = document.createElement('div');
  const root = createRoot(host);
  let controls!: ReturnType<typeof useChatPlacement>;
  function Workspace({ open }: { open: boolean }) {
    controls = useChatPlacement(open);
    return <div ref={controls.stage} />;
  }
  try {
    await act(async () => root.render(<Workspace open />));
    const area = host.firstElementChild!;
    const size = async (width: number, height = 650) => {
      Object.defineProperties(area, { clientWidth:{configurable:true,value:width}, clientHeight:{configurable:true,value:height} });
      await act(async () => measure());
    };
    await size(1100);
    expect(controls.side).toBe(false);
    await act(async () => controls.onBoardDiscussion());
    expect(controls.side).toBe(true);
    await size(610);
    expect(controls.side).toBe(false);
    expect(controls.onSideChange).toBeUndefined();
    await size(1000);
    expect(controls.side).toBe(true);
    await act(async () => controls.onSideChange?.(false));
    await act(async () => controls.onBoardDiscussion());
    expect(controls.side).toBe(false);
    await act(async () => root.render(<Workspace open={false} />));
    await act(async () => root.render(<Workspace open />));
    await act(async () => controls.onBoardDiscussion());
    expect(controls.side).toBe(true);
    await size(1100, 340);
    expect(controls.side).toBe(false);
  } finally { await act(async () => root.unmount()); vi.unstubAllGlobals(); }
});
