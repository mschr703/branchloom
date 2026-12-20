// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, onTestFinished, vi } from 'vitest';
import { CardChatLayout, useChatBesideCard, useChatPlacement } from '../../src/renderer/components/useChatPlacement';

type Detail = 'visible' | 'closed' | 'unmounted';

async function workspace() {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  let measure = () => {};
  vi.stubGlobal('ResizeObserver', class {
    constructor(callback: () => void) { measure = callback; }
    observe() {}
    disconnect() {}
  });
  const host = document.createElement('div');
  const root = createRoot(host);
  onTestFinished(async () => {
    try { await act(async () => root.unmount()); } finally { vi.unstubAllGlobals(); }
  });
  let controls!: ReturnType<typeof useChatPlacement>;
  function Card({ visible }: { visible: boolean }) {
    const sharesFocus = useChatBesideCard(visible);
    return visible ? <span data-beside={sharesFocus} /> : null;
  }
  function Workspace({ open, card }: { open: boolean; card: Detail }) {
    controls = useChatPlacement(open);
    return <div ref={controls.stage}>
      <CardChatLayout.Provider value={controls.cardLayout}>
        {card !== 'unmounted' && <Card visible={card === 'visible'} />}
      </CardChatLayout.Provider>
    </div>;
  }
  const render = (card: Detail, open = true) => act(async () => root.render(<Workspace open={open} card={card} />));
  await render('closed');
  const area = host.firstElementChild!;
  const size = async (width: number, height = 650) => {
    Object.defineProperties(area, { clientWidth:{configurable:true,value:width}, clientHeight:{configurable:true,value:height} });
    await act(async () => measure());
  };
  await size(1100);
  return { render, size, get controls() { return controls; },
    discuss: () => act(async () => controls.onBoardDiscussion()),
    pin: (value: boolean) => act(async () => controls.onSideChange!(value)),
    check(side: boolean, sharesFocus = side) {
      expect(controls.side).toBe(side);
      if (area.firstElementChild) expect(area.firstElementChild.getAttribute('data-beside')).toBe(String(sharesFocus));
    } };
}

it.each(['closed', 'unmounted'] as const)('releases automatic docking when a card is %s', async end => {
  const f = await workspace();
  f.check(false);
  await f.render('visible');
  f.check(true);
  await f.render(end);
  f.check(false);
  await f.render('visible');
  f.check(true);
});

it.each(['before', 'during'])('does not turn a board discussion started %s the card into a manual pin', async when => {
  const f = await workspace();
  if (when === 'before') {
    await f.discuss();
    f.check(true);
    await f.size(610);
    f.check(false);
    await f.size(1100);
    f.check(true);
  }
  await f.render('visible');
  if (when === 'during') await f.discuss();
  f.check(true);
  await f.render('closed');
  f.check(false);
});

it('preserves a manual pin across a card and resize, and honors an explicit undock until chat closes', async () => {
  const f = await workspace();
  await f.pin(true);
  await f.render('visible');
  await f.discuss();
  await f.render('unmounted');
  f.check(true);
  await f.size(610);
  f.check(false);
  expect(f.controls.onSideChange).toBeUndefined();
  await f.size(1100);
  f.check(true);
  await f.render('visible');
  await f.pin(false);
  f.check(false, true);
  await f.discuss();
  await f.render('closed');
  await f.render('visible');
  f.check(false, true);
  await f.render('visible', false);
  f.check(false);
  await f.render('visible');
  f.check(true);
  await f.render('closed');
  f.check(false);
});

it('never revives a closed card on a wider screen or retains a pin across chat sessions', async () => {
  const f = await workspace();
  await f.size(610);
  await f.render('visible');
  f.check(false);
  await f.size(1100, 340);
  f.check(false);
  await f.size(1100);
  f.check(true);
  await f.size(610);
  await f.render('closed');
  await f.size(1100);
  f.check(false);
  await f.pin(true);
  await f.render('closed', false);
  f.check(false);
  await f.render('closed');
  f.check(false);
});

it('restores temporary docking after an aborted pull without pinning the chat', async () => {
  const f = await workspace();
  await f.render('visible');
  const change = f.controls.onSideChange!;
  let undo!: () => void;
  await act(async () => { undo = change(false); });
  f.check(false, true);
  await act(async () => { undo(); });
  f.check(true);
  await f.render('closed');
  f.check(false);
});
