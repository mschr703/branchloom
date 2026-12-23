// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { BoardView } from '../../src/renderer/components/BoardView';
import type { ProjectSnapshot } from '../../src/shared/types';

vi.mock('../../src/renderer/components/CardPanel', () => ({
  CardPanel: ({ card, focusWorktree, onOpenCard, onOpenWorktree }: {
    card: { id: string }; focusWorktree?: { target: string }; onOpenCard: (id: string) => void; onOpenWorktree: (id: string) => void;
  }) => <><output>{card.id}/{focusWorktree?.target}</output>
    <button className="merge" onClick={() => onOpenWorktree('beds')} /><button className="plain" onClick={() => onOpenCard('harvest')} /></>,
}));

it('leads from a card to where the card before it is merged, and drops that target with the next card', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('studio', { hostedTeamMemberActivity: async () => null });
  const mount = document.body.appendChild(document.createElement('div')), root = createRoot(mount);
  const card = { projectId: 'p', columnId: 'todo', description: '', priority: 'none', labels: [], createdAt: '', updatedAt: '', archivedAt: null, assigneeMemberId: null, wireframeRequired: false, position: 0 } as const;
  const snapshot = { project: { id: 'p', name: 'Garten', path: '/synthetic', createdAt: '' },
    columns: [{ id: 'todo', projectId: 'p', name: 'To Do', position: 0, autoStart: false, agentId: null, model: null, effort: null }],
    cards: [{ ...card, id: 'harvest', title: 'Erntetag anzeigen' }, { ...card, id: 'beds', title: 'Beete anlegen' }], agents: [], sessions: [], workflows: [], notes: [] } as unknown as ProjectSnapshot;
  const click = (selector: string) => act(async () => { mount.querySelector<HTMLButtonElement>(selector)!.click(); });
  try {
    await act(async () => { root.render(<BoardView snapshot={snapshot} mutate={(action) => action()} />); });
    await click('#board-card-harvest');
    expect(mount.querySelector('output')!.textContent).toBe('harvest/');
    await click('.merge');
    expect(mount.querySelector('output')!.textContent).toBe('beds/integration');
    await click('.plain');
    expect(mount.querySelector('output')!.textContent).toBe('harvest/');
  } finally {
    await act(async () => { root.unmount(); });
    mount.remove();
    vi.unstubAllGlobals();
  }
});
