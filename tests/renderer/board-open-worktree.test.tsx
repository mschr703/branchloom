// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, onTestFinished, vi } from 'vitest';
import { saveBoardLayout } from '../../src/renderer/board-view-preference';
import { BoardView } from '../../src/renderer/components/BoardView';
import type { ProjectSnapshot } from '../../src/shared/types';

vi.mock('../../src/renderer/components/CardPanel', () => ({
  CardPanel: ({ card, focusWorktree, onOpenCard, onOpenWorktree, onClose }: {
    onClose: () => void;
    card: { id: string }; focusWorktree?: { target: string }; onOpenCard: (id: string) => void; onOpenWorktree: (id: string) => void;
  }) => <><output>{card.id}/{focusWorktree?.target}</output>
    <button className="close-card" onClick={onClose}>Close</button>
    <button className="merge" onClick={() => onOpenWorktree('beds')} /><button className="plain" onClick={() => onOpenCard('harvest')} /></>,
}));

function setup() {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('studio', { hostedTeamMemberActivity: async () => null,
    cardRunGate: async (cardId: string) => ({ projectId: 'p', cardId, dependencies: [] }) });
  const mount = document.body.appendChild(document.createElement('div')), root = createRoot(mount);
  const card = { projectId: 'p', columnId: 'todo', description: '', priority: 'none', labels: [], createdAt: '', updatedAt: '', archivedAt: null, assigneeMemberId: null, wireframeRequired: false, position: 0 } as const;
  const snapshot = { project: { id: 'p', name: 'Garten', path: '/synthetic', createdAt: '' },
    columns: [{ id: 'todo', projectId: 'p', name: 'To Do', position: 0, autoStart: false, agentId: null, model: null, effort: null }],
    cards: [{ ...card, id: 'harvest', title: 'Erntetag anzeigen' }, { ...card, id: 'beds', title: 'Beete anlegen' }], agents: [], sessions: [], workflows: [], notes: [] } as unknown as ProjectSnapshot;
  const click = (selector: string) => act(async () => { mount.querySelector<HTMLButtonElement>(selector)!.click(); });
  onTestFinished(async () => {
    await act(async () => { root.unmount(); });
    mount.remove();
    localStorage.clear();
    vi.unstubAllGlobals();
  });
  return { mount, root, snapshot, click };
}

it('leads from a card to where the card before it is merged, and drops that target with the next card', async () => {
  const { mount, root, snapshot, click } = setup();
  await act(async () => { root.render(<BoardView snapshot={snapshot} mutate={(action) => action()} />); });
  await click('#board-card-harvest');
  expect(mount.querySelector('output')!.textContent).toBe('harvest/');
  await click('.merge');
  expect(mount.querySelector('output')!.textContent).toBe('beds/integration');
  await click('.plain');
  expect(mount.querySelector('output')!.textContent).toBe('harvest/');
});

it.each(['kanban', 'table'] as const)('returns to the right card from results in %s and respects later focus', async layout => {
  const { root, snapshot, mount, click } = setup();
  saveBoardLayout(localStorage, 'p', layout);
  const frames: FrameRequestCallback[] = [];
  vi.stubGlobal('requestAnimationFrame', (run: FrameRequestCallback) => frames.push(run));
  const card = (id: string) => mount.querySelector<HTMLButtonElement>(layout === 'table'
    ? `tr[data-card-id="${id}"] .planner-table-task > button` : '#board-card-' + id)!;
  const close = async (after?: HTMLElement) => {
    mount.querySelector<HTMLButtonElement>('.close-card')!.focus();
    await click('.close-card');
    after?.focus();
    await act(async () => { for (const run of frames.splice(0)) run(0); });
  };
  // Chromium can restore focus to the results launcher while the board mounts.
  const launcher = document.body.appendChild(document.createElement('button'));
  onTestFinished(() => { launcher.remove(); });
  launcher.focus();
  expect(document.activeElement).toBe(launcher);
  await act(async () => root.render(<BoardView snapshot={snapshot} mutate={action => action()}
    openCard={{ id: 'beds', token: 1 }} />));
  await close();
  expect(document.activeElement).toBe(card('beds'));

  await act(async () => card('harvest').focus());
  await act(async () => card('harvest').click());
  await click('.merge');
  await close();
  expect(document.activeElement).toBe(card('harvest'));

  await act(async () => card('harvest').click());
  await close(card('beds'));
  expect(document.activeElement).toBe(card('beds'));
});
