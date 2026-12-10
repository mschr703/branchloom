// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { CardWhiteboardLinks } from '../../src/renderer/components/CardWhiteboardLinks';

afterEach(() => { vi.unstubAllGlobals(); document.body.replaceChildren(); });

async function setup(lookup: (cardId: string) => Promise<{ nodes: Array<{ id: string; planState: 'draft' | 'accepted' }>; total: number }>) {
  const previous = Object.getOwnPropertyDescriptor(window, 'studio');
  Object.defineProperty(window, 'studio', { configurable: true, value: { whiteboardCardNodeLinks: vi.fn(lookup) } });
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement('dl'); document.body.append(host);
  const root = createRoot(host);
  const onOpenWhiteboard = vi.fn();
  const render = async (cardId: string) => act(async () => { root.render(<CardWhiteboardLinks cardId={cardId} onOpenWhiteboard={onOpenWhiteboard} />); });
  const close = async () => { await act(async () => { root.unmount(); }); if (previous) Object.defineProperty(window, 'studio', previous); else Reflect.deleteProperty(window, 'studio'); };
  return { host, render, close, onOpenWhiteboard };
}

it('opens the stable node ID and labels a linked draft separately from an accepted plan', async () => {
  const view = await setup(async () => ({ nodes: [
    { id: 'draft-node', planState: 'draft' }, { id: 'accepted-node', planState: 'accepted' },
  ], total: 2 }));
  try {
    await view.render('card-one');
    expect(view.host.textContent).toContain('Entwurf · nicht übernommen');
    expect(view.host.textContent).toContain('Übernommen');
    await act(async () => { view.host.querySelectorAll<HTMLButtonElement>('.card-overview-whiteboard-link button')[0]!.click(); });
    expect(view.onOpenWhiteboard).toHaveBeenCalledWith('draft-node');
  } finally { await view.close(); }
});

it('hides an empty relation and discards a late result for another card', async () => {
  let resolveFirst!: (result: { nodes: Array<{ id: string; planState: 'draft' | 'accepted' }>; total: number }) => void;
  const view = await setup((cardId) => cardId === 'first'
    ? new Promise((resolve) => { resolveFirst = resolve; })
    : Promise.resolve({ nodes: [], total: 0 }));
  try {
    await view.render('first');
    await view.render('second');
    await act(async () => { resolveFirst({ nodes: [{ id: 'wrong-node', planState: 'accepted' }], total: 1 }); });
    expect(view.host.querySelector('.card-overview-whiteboard')).toBeNull();
  } finally { await view.close(); }
});

it('offers a retry when the relation lookup fails', async () => {
  let attempts = 0;
  const view = await setup(async () => {
    if (++attempts === 1) throw new Error('offline');
    return { nodes: [{ id: 'recovered-node', planState: 'accepted' }], total: 1 };
  });
  try {
    await view.render('card-one');
    expect(view.host.textContent).toContain('konnten nicht geladen werden');
    await act(async () => { view.host.querySelector<HTMLButtonElement>('button')!.click(); });
    expect(view.host.textContent).toContain('Planbox öffnen');
    expect(attempts).toBe(2);
  } finally { await view.close(); }
});
