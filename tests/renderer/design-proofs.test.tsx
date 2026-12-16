// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { DesignProofs } from '../../src/renderer/components/DesignProofs';
import type { DesignProof } from '../../src/shared/design-guide';

it('refreshes real card captures after exit, allows enlargement and links missing evidence to the exact card', async () => {
  const mount = document.createElement('div'), root = createRoot(mount);
  const proof: DesignProof = { sessionId: 's', cardId: 'c', cardTitle: 'Market', revision: 3,
    source: 'browser', capturedAt: '2026-03-01T10:00:00Z', image: 'data:image/png;base64,c3ludGhldGlj' };
  const missing: DesignProof = { ...proof, sessionId: 'next', cardId: 'c2', cardTitle: 'New', source: 'missing', image: null };
  const onQa = vi.fn(), onOpenCard = vi.fn();
  let onState!: (event: { type: string; state: string }) => void;
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('studio', {
    designProofs: vi.fn().mockResolvedValueOnce([]).mockResolvedValueOnce([proof, missing]),
    onSessionEvent: (callback: typeof onState) => { onState = callback; return () => undefined; },
  });
  try {
    await act(async () => { root.render(<DesignProofs projectId="p" onOpenCard={onOpenCard} onQa={onQa} />); });
    expect(mount.querySelector('img')).toBeNull();
    await act(async () => { onState({ type: 'state', state: 'exited' }); });
    expect(mount.querySelectorAll('img')).toHaveLength(1);
    expect(mount.querySelector('img')!.src).toBe(proof.image);
    await act(async () => { mount.querySelector<HTMLButtonElement>('.design-proof-expand')!.click(); });
    expect(mount.querySelector('.design-proof-expand')?.getAttribute('aria-expanded')).toBe('true');
    mount.querySelector<HTMLButtonElement>('figcaption button')!.click();
    expect(onOpenCard).toHaveBeenCalledWith('c');
    mount.querySelector<HTMLButtonElement>('.design-proof-missing button')!.click();
    expect(onQa).toHaveBeenCalledWith('c2');
  } finally { await act(async () => { root.unmount(); }); vi.unstubAllGlobals(); }
});
