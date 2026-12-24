// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, onTestFinished, vi } from 'vitest';
import { besideInbox } from '../../src/renderer/components/WhiteboardInbox';
import { whiteboardFit, whiteboardFocus } from '../../src/renderer/components/WhiteboardShortcuts';
import { WhiteboardSelectAll, WhiteboardTools } from '../../src/renderer/components/WhiteboardTools';

async function setup(selected = 0) {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  onTestFinished(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); });
  const render = (marked: number) => act(async () => root.render(<WhiteboardTools dragType="test/shape" disabled={false} open={false} onOpenChange={() => {}} onShape={() => {}}
    connecting={false} connectDisabled={false} onConnect={() => {}} drawing={false} lineDisabled={false} onLine={() => {}} onChecklist={() => {}} onImage={() => {}} onColumn={() => {}}
    selection={<WhiteboardSelectAll total={5} selected={marked} onSelect={() => {}} onClear={() => {}} />}>{null}</WhiteboardTools>));
  await render(selected);
  const rail = host.querySelector<HTMLElement>('.sketch-tools')!;
  return { host, render, rail, tools: [...rail.querySelectorAll<HTMLButtonElement>('.sketch-shortcuts button')] };
}

it('gives every tool a symbol, a short name and the key that works, and ends with the way to more', async () => {
  const { tools } = await setup();
  expect(tools.map(tool => tool.querySelector('.sketch-name')?.textContent)).toEqual(
    ['Alle auswählen', 'Verbinden', 'Notiz', 'Text', 'Liste', 'Bild', 'Spalte', 'Raute', 'Linie', 'Mehr']);
  expect(tools.every(tool => tool.querySelector('svg'))).toBe(true);
  expect(tools.map(tool => tool.dataset.key ?? '')).toEqual(['Strg A', 'V', 'N', 'T', 'K', '', 'C', '', 'L', '']);
  expect(tools.at(-1)!.getAttribute('aria-expanded')).toBe('false');
});

it('shows how many boxes are marked on the first tool', async () => {
  const { tools, render } = await setup();
  expect(tools[0]!.dataset.count).toBeUndefined();
  await render(3);
  expect(tools[0]!.dataset.count).toBe('3');
  expect(tools[0]!.textContent).toBe('3 / 5');
});

it('stays small while a tool is on its way to the canvas', async () => {
  const { rail, tools } = await setup();
  const drag = (type: string) => act(async () => {
    const event = new Event(type, { bubbles: true, cancelable: true });
    Object.assign(event, { dataTransfer: { setData: vi.fn(), effectAllowed: '' } });
    tools[2]!.dispatchEvent(event);
  });
  await drag('dragstart');
  expect(rail.classList.contains('is-dragging')).toBe(true);
  await drag('dragend');
  expect(rail.classList.contains('is-dragging')).toBe(false);
});

it('counts the space under the tools as covered', async () => {
  const { rail } = await setup();
  const canvas = { left: 100, top: 0, right: 900, bottom: 600, width: 800, height: 600 } as DOMRect;
  rail.getBoundingClientRect = () => ({ left: 112, right: 158, width: 46 }) as DOMRect;
  expect(besideInbox(canvas)).toEqual({ left: 158, top: 0, width: 742, height: 600 });
  const tray = document.createElement('aside');
  tray.className = 'wb-inbox';
  tray.getBoundingClientRect = () => ({ right: 420 }) as DOMRect;
  document.body.append(tray);
  expect(besideInbox(canvas)).toMatchObject({ left: 420, width: 480 });
  tray.remove();
});

it('fits the board beside the tools and above the zoom controls', () => {
  for (const { padding } of [whiteboardFit, whiteboardFocus]) {
    expect(parseInt(padding.left)).toBeGreaterThanOrEqual(12 + 46 + 12);
    expect(parseInt(padding.bottom)).toBeGreaterThanOrEqual(12 + 34 + 8);
  }
});
