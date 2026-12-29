// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import type { ProjectSnapshot } from '../../src/shared/types';
import { BoardView } from '../../src/renderer/components/BoardView';

vi.mock('../../src/renderer/components/CardPanel', () => ({
  CardPanel: ({ card, teamReviewFocus, onClose }: {
    card: { id: string }; teamReviewFocus?: { requestId: string; token: number } | null; onClose: () => void;
  }) => <button className="fixture-drawer" onClick={onClose}>
    {card.id}/{teamReviewFocus?.requestId}/{teamReviewFocus?.token}
  </button>,
}));

it('opens an exact team review when the canonical board snapshot arrives and does not reopen it after manual close', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('studio', {
    hostedTeamMemberActivity: async () => null,
    cardRunGate: async (cardId: string) => ({ projectId: 'p', cardId, dependencies: [] }),
  });
  const mount = document.createElement('div');
  document.body.append(mount);
  const root = createRoot(mount);
  const card = { id: 'target', projectId: 'p', columnId: 'todo', title: 'Target', description: '', priority: 'none',
    labels: [], createdAt: '', updatedAt: '', archivedAt: null, assigneeMemberId: null, wireframeRequired: false, position: 0 } as const;
  const render = (hasTarget: boolean, token: number) => {
    const snapshot = {
      project: { id: 'p', name: 'Team project', path: '/synthetic', createdAt: '' },
      columns: [{ id: 'todo', projectId: 'p', name: 'To Do', position: 0, autoStart: false, agentId: null, model: null, effort: null }],
      cards: [...(hasTarget ? [card] : []), { ...card, id: 'other', title: 'Other' }],
      agents: [], sessions: [], workflows: [], notes: [],
    } as ProjectSnapshot;
    root.render(<BoardView snapshot={snapshot} mutate={(action) => action()}
      teamReviewFocus={{ cardId: card.id, requestId: 'review', token }} />);
  };
  const drawer = () => mount.querySelector<HTMLButtonElement>('.fixture-drawer');
  try {
    await act(async () => { render(false, 1); });
    expect(drawer()).toBeNull();
    await act(async () => { render(true, 1); });
    expect(drawer()?.textContent).toBe('target/review/1');
    await act(async () => { drawer()!.click(); render(true, 1); });
    expect(drawer()).toBeNull();
    await act(async () => { mount.querySelector<HTMLButtonElement>('#board-card-other')!.click(); });
    expect(drawer()?.textContent).toBe('other//');
    await act(async () => { render(true, 2); });
    expect(drawer()?.textContent).toBe('target/review/2');
  } finally {
    await act(async () => { root.unmount(); });
    mount.remove();
    vi.unstubAllGlobals();
  }
});
