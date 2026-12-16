// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { DesignProofs } from '../../src/renderer/components/DesignProofs';
import type { DesignProof } from '../../src/shared/design-guide';

it('keeps the newest recorded gap visible above prior images across rule changes and matching card titles', async () => {
  const mount = document.createElement('div'), root = createRoot(mount);
  const image: DesignProof = { sessionId: 'old', cardId: 'one', cardTitle: 'Market', revision: 3,
    source: 'agent', capturedAt: '2026-03-01T10:00:00Z', image: 'data:image/png;base64,c3ludGhldGlj' };
  // The newer insertion has the same timestamp as the older image. Only the card ID is stable.
  const gap = { ...image, sessionId: 'new', cardTitle: 'New title', revision: 5, source: 'missing', image: null };
  const another = { ...image, sessionId: 'other', cardId: 'two', revision: 5 };
  const onQa = vi.fn();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('studio', {
    designProofs: async () => [gap, another, image],
    designGuide: async () => ({ projectId: 'p', workspaceId: null, approved: { revision: 5, workspaceId: null } }),
  });
  try {
    await act(async () => root.render(<DesignProofs projectId="p" onQa={onQa} />));
    const gapRow = mount.querySelector('.design-proof-missing')!;
    expect(gapRow.closest('details, [hidden]')).toBeNull();
    expect(gapRow.textContent).toContain('New title');
    expect(gapRow.textContent).toContain('Kein Screenshot eingegangen');
    expect(gapRow.textContent).toContain('Regeln v5');
    const images = mount.querySelectorAll('figure');
    expect(gapRow.compareDocumentPosition(images[0]!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(images[0]!.textContent).not.toContain('Früherer Lauf');
    expect(images[1]!.textContent).toContain('Früherer Lauf · späterer Lauf ohne Bild');
    expect(images[1]!.textContent).toContain('Regeln v3 · inzwischen freigegeben v5');
    expect(images[1]!.querySelector('button')!.getAttribute('aria-label')).toContain('Früherer Lauf');
    gapRow.querySelector('button')!.click();
    expect(onQa).toHaveBeenCalledExactlyOnceWith('one');
  } finally { await act(async () => root.unmount()); vi.unstubAllGlobals(); }
});

it('uses the team rule version without querying local discussions and keeps storage failures distinct', async () => {
  const mount = document.createElement('div'), root = createRoot(mount);
  const team = { workspaceId: 'w', projectId: 'p', expectedMemberId: 'm' };
  const old: DesignProof = { sessionId: 'a', cardId: 'c', cardTitle: 'Market', revision: 3, source: 'browser',
    capturedAt: '2026-03-01T10:00:00Z', image: 'data:image/png;base64,c3ludGhldGlj' };
  const designGuide = vi.fn();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('studio', { designGuide, teamDesignProofs: async () => [
    { ...old, cardId: 'd', sessionId: 'b', source: 'storage', image: null }, old,
  ] });
  try {
    await act(async () => root.render(<DesignProofs projectId="p" team={team} teamRuleRevision={4} />));
    expect(mount.querySelector('figure')!.textContent).toContain('Frühere Regelversion');
    expect(mount.querySelector('.design-proof-missing')!.textContent).toContain('Bildspeicher voll');
    expect(mount.textContent).not.toContain('Kein Screenshot eingegangen');
    await act(async () => root.render(<DesignProofs projectId="p" team={team} teamRuleRevision={null} />));
    expect(mount.querySelector('figure')!.textContent).toContain('keine aktive Regelfreigabe');
    expect(designGuide).not.toHaveBeenCalled();
  } finally { await act(async () => root.unmount()); vi.unstubAllGlobals(); }
});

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
