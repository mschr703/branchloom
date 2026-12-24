// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, onTestFinished, vi } from 'vitest';
import { WhiteboardTools } from '../../src/renderer/components/WhiteboardTools';

async function setup() {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.body.appendChild(document.createElement('div')), root = createRoot(host), line = vi.fn();
  onTestFinished(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); });
  const render = (drawing: boolean) => act(async () => root.render(<WhiteboardTools dragType="test/shape" disabled={false} open={false} onOpenChange={() => {}} onShape={() => {}}
    connecting={false} connectDisabled={false} onConnect={() => {}} drawing={drawing} lineDisabled={false} onLine={line} onChecklist={() => {}} onImage={() => {}} selection={null}>{null}</WhiteboardTools>));
  await render(false);
  const rail = host.querySelector<HTMLElement>('.sketch-shortcuts')!, tool = rail.querySelector<HTMLButtonElement>('[data-tool=line]')!;
  const choose = (detail: number) => act(async () => { tool.dispatchEvent(new MouseEvent('click', { bubbles: true, detail })); });
  return { rail, line, render, choose };
}

it('makes room beside the tools as soon as one is chosen, until the pointer comes back', async () => {
  const { rail, line, render, choose } = await setup();
  await choose(1);
  expect(line).toHaveBeenCalledOnce();
  expect(rail.classList.contains('is-chosen')).toBe(true);
  await render(true);
  expect(rail.classList.contains('is-chosen')).toBe(true);
  await act(async () => { rail.dispatchEvent(new MouseEvent('pointerout', { bubbles: true, relatedTarget: document.body })); });
  expect(rail.classList.contains('is-chosen')).toBe(false);
});

it('keeps the names for somebody who chooses with the keyboard', async () => {
  const { rail, line, choose } = await setup();
  await choose(0);
  expect(line).toHaveBeenCalledOnce();
  expect(rail.classList.contains('is-chosen')).toBe(false);
  expect(readFileSync('src/renderer/components/whiteboard-tools.css', 'utf8')).toMatch(/:is\(:hover:not\(\.is-chosen\), :has\(:focus-visible\)\)/);
});
