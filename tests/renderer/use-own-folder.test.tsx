// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useOwnFolder } from '../../src/renderer/use-own-folder';

const suggest = vi.fn<(cardId: string) => Promise<boolean>>();
let host: HTMLDivElement, root: ReturnType<typeof createRoot>;
function Probe({ cardId }: { cardId: string }) {
  const [own, choose] = useOwnFolder(cardId);
  return <input type="checkbox" checked={own} onChange={event => choose(event.target.checked)} />;
}
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('studio', { cardStartsInOwnFolder: suggest });
  suggest.mockReset().mockResolvedValue(true);
  host = document.body.appendChild(document.createElement('div')); root = createRoot(host);
});
afterEach(() => { act(() => root.unmount()); host.remove(); vi.unstubAllGlobals(); });
const render = (cardId = 'c1') => act(async () => root.render(<Probe cardId={cardId} />));
const box = () => host.querySelector('input')!;

it('takes over the default until the person chooses', async () => {
  await render(); expect(box().checked).toBe(true);
  await act(async () => box().click()); expect(box().checked).toBe(false);
  await render(); expect(box().checked).toBe(false);
  await render('c2'); expect(box().checked).toBe(true);
});

it('never overrules a choice made while the default was still loading', async () => {
  let answer!: (own: boolean) => void;
  suggest.mockReturnValueOnce(new Promise(resolve => { answer = resolve; }));
  await render(); expect(box().checked).toBe(false);
  await act(async () => box().click()); await act(async () => box().click());
  await act(async () => answer(true)); expect(box().checked).toBe(false);
});

it('does not carry a late answer over to the next card', async () => {
  let answer!: (own: boolean) => void;
  suggest.mockReturnValueOnce(new Promise(resolve => { answer = resolve; })).mockResolvedValue(false);
  await render(); await render('c2');
  await act(async () => answer(true)); expect(box().checked).toBe(false);
});

it('stays off when the default cannot be read', async () => {
  suggest.mockRejectedValue(new Error('offline'));
  await render(); expect(box().checked).toBe(false);
});
