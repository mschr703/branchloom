// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { TeamCardPlanLinks } from '../../src/renderer/components/TeamCardPlanLinks';

const previous = Object.getOwnPropertyDescriptor(window, 'studio');
const previousAct = Object.getOwnPropertyDescriptor(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
afterEach(() => {
  if (previous) Object.defineProperty(window, 'studio', previous); else Reflect.deleteProperty(window, 'studio');
  if (previousAct) Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', previousAct);
  else Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
});

it('opens only the selected canonical card’s directly linked team plan box and clears it offline', async () => {
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  const onOpenNode = vi.fn();
  const teamWhiteboard = vi.fn(async () => ({ projectId: 'project', revision: 1, edges: [], nodes: [
    { id: 'own', reference: { kind: 'card', cardId: 'card-a' }, planState: 'draft' },
    { id: 'other', reference: { kind: 'card', cardId: 'card-b' }, planState: 'accepted' },
    { id: 'free', reference: null, planState: 'accepted' },
  ] }));
  Object.defineProperty(window, 'studio', { configurable: true, value: { teamWhiteboard } });
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const render = async (cardId: string, offline = false) => act(async () => { root.render(<TeamCardPlanLinks
    workspaceId="workspace" projectId="project" cardId={cardId} offline={offline} onOpenNode={onOpenNode} />); });
  try {
    await render('card-a');
    expect(host.textContent).toContain('Entwurf · nicht übernommen');
    expect(host.textContent).not.toContain('Übernommen');
    await act(async () => { host.querySelector<HTMLButtonElement>('button')!.click(); });
    expect(onOpenNode).toHaveBeenCalledWith('own');
    await render('card-b');
    expect(host.textContent).toContain('Übernommen');
    await act(async () => { host.querySelector<HTMLButtonElement>('button')!.click(); });
    expect(onOpenNode).toHaveBeenCalledWith('other');
    await render('card-b', true);
    expect(host.querySelector('button')).toBeNull();
    expect(teamWhiteboard).toHaveBeenCalledTimes(2);
    // The linked box may lie on a sub-board.
    expect(teamWhiteboard).toHaveBeenLastCalledWith({ workspaceId: 'workspace', projectId: 'project', levels: true });
  } finally { await act(async () => { root.unmount(); }); host.remove(); }
});

it('does not restore a link from an obsolete response after card switch or access failure', async () => {
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  let resolveFirst!: (value: unknown) => void;
  const teamWhiteboard = vi.fn().mockImplementationOnce(() => new Promise((resolve) => { resolveFirst = resolve; }))
    .mockRejectedValueOnce(new Error('revoked'));
  Object.defineProperty(window, 'studio', { configurable: true, value: { teamWhiteboard } });
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  try {
    await act(async () => { root.render(<TeamCardPlanLinks workspaceId="workspace" projectId="project"
      cardId="card-a" offline={false} onOpenNode={() => undefined} />); });
    await act(async () => { root.render(<TeamCardPlanLinks workspaceId="workspace" projectId="project"
      cardId="card-b" offline={false} onOpenNode={() => undefined} />); });
    await act(async () => { resolveFirst({ projectId: 'project', revision: 1, edges: [], nodes: [
      { id: 'old', reference: { kind: 'card', cardId: 'card-a' }, planState: 'accepted' },
    ] }); });
    expect(host.textContent).toContain('Planboxen konnten nicht geladen werden');
    expect(host.textContent).not.toContain('Planbox öffnen');
  } finally { await act(async () => { root.unmount(); }); host.remove(); }
});
