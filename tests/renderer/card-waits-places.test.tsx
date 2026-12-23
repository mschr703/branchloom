// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { saveBoardLayout } from '../../src/renderer/board-view-preference';
import { BoardDependencyTrace } from '../../src/renderer/components/BoardDependencyTrace';
import { BoardView } from '../../src/renderer/components/BoardView';
import { CardPanel } from '../../src/renderer/components/CardPanel';
import { ParallelRunPanel } from '../../src/renderer/components/ParallelRunPanel';
import type { CardWait } from '../../src/shared/card-waits';
import type { CardRunGate, RunDependency } from '../../src/shared/parallel-runs';
import type { Card, ProjectSnapshot } from '../../src/shared/types';

const stamp = '2026-01-01T00:00:00.000Z';
const card = (id: string, title: string, position: number, more: Partial<Card> = {}): Card => ({ id, projectId: 'p', columnId: 'todo', title, description: '', priority: 'none', labels: [],
  wireframeRequired: false, position, createdAt: stamp, updatedAt: stamp, archivedAt: null, assigneeMemberId: null, ...more });
const wait = (cardId: string, title: string, state: CardWait['state']): CardWait => ({ cardId, title, source: 'manual', state, revision: 1 });
const base = {
  project: { id: 'p', name: 'Beispielprojekt', path: 'C:\\synthetic', createdAt: stamp },
  columns: [['todo', 'Geplant'], ['done', 'Fertig']].map(([id, name], position) => ({ id, projectId: 'p', name, position, autoStart: false, agentId: null, model: null, effort: null })),
  cards: [card('menu', 'Speisekarte', 0), card('order', 'Bestellung', 1), card('sign', 'Türschild', 0, { columnId: 'done' })],
  agents: [], sessions: [], workflows: [], notes: [], cardWaits: { order: [wait('menu', 'Speisekarte', 'open')] },
  queue: { projectId: 'p', state: 'off', templateWorkflowId: null, activeWorkflowId: null, pauseReason: null, completedCount: 0, updatedAt: null },
} as unknown as ProjectSnapshot;
const gate = (more: Partial<CardRunGate> = {}): CardRunGate => ({ cardId: 'order', projectId: 'p', capacity: 2, runningCount: 0, running: [], dependency: null, dependencies: [], blockers: [], canStart: true, ...more });

let host: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
const changeCardWait = vi.fn(), releaseCardWaits = vi.fn(), cardRunGate = vi.fn();
const mutate = async <T,>(action: () => Promise<T>) => action();
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  changeCardWait.mockReset().mockResolvedValue({}); releaseCardWaits.mockReset().mockResolvedValue({ projectId: 'p', free: [] });
  cardRunGate.mockReset().mockResolvedValue(gate());
  vi.stubGlobal('studio', { changeCardWait, releaseCardWaits, cardRunGate, hostedTeamMemberActivity: async () => null });
  HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  HTMLDialogElement.prototype.close = function () { this.open = false; };
  host = document.createElement('div'); document.body.append(host); root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); localStorage.clear(); vi.unstubAllGlobals(); });
const board = (snapshot: ProjectSnapshot, layout: 'kanban' | 'table' = 'kanban') => {
  saveBoardLayout(localStorage, 'p', layout);
  return act(async () => root.render(<BoardView snapshot={snapshot} mutate={mutate} />));
};
const button = (label: string, scope: ParentNode = document) => [...scope.querySelectorAll('button')].find(item => item.textContent!.trim() === label)!;

it.each(['kanban', 'table'] as const)('shows on every waiting card in %s what it waits for and reads it out with the card', async layout => {
  await board(base, layout);
  const lines = [...host.querySelectorAll('.card-waits-line')];
  expect(lines.map(item => item.textContent)).toEqual(['Wartet auf „Speisekarte“']);
  const front = lines[0]!.closest('button')!;
  expect(front.textContent).toContain('Bestellung');
  expect(front.getAttribute('aria-describedby')!.split(' ')).toContain(lines[0]!.id);
});

it.each(['kanban', 'table'] as const)('opens the field from the card menu in %s and gives the focus back', async layout => {
  await board(base, layout);
  const trigger = host.querySelector<HTMLButtonElement>('[data-card-id=order] .card-quick-trigger')!;
  await act(async () => trigger.click());
  await act(async () => button('Wartet auf …').click());
  const dialog = document.querySelector('dialog.card-waits-dialog')!;
  expect(document.querySelector('.card-quick-popover')).toBeNull();
  await act(async () => dialog.querySelector<HTMLButtonElement>('[aria-label="Nicht mehr auf „Speisekarte“ warten"]')!.click());
  expect(changeCardWait).toHaveBeenCalledExactlyOnceWith({ cardId: 'order', prerequisiteCardId: 'menu', waits: false });
  await act(async () => dialog.querySelector<HTMLButtonElement>('[aria-label="Schließen"]')!.click());
  expect(document.querySelector('dialog.card-waits-dialog')).toBeNull();
  expect(document.activeElement).toBe(trigger);
});

it('asks on the board for the release and opens the card from there', async () => {
  await board({ ...base, cardWaits: { order: [wait('sign', 'Türschild', 'confirm')] } });
  expect(host.querySelector('.card-waits-strip')!.textContent).toContain('„Türschild“ ist erledigt. Darauf wartet „Bestellung“.');
  await act(async () => button('Freigeben', host.querySelector('.card-waits-strip')!).click());
  expect(releaseCardWaits).toHaveBeenCalledTimes(1);
});

it('has the field on every card, also on one that waits for nothing', () => {
  const page = document.createElement('div');
  for (const [id, text] of [['menu', 'Diese Karte wartet auf keine andere.'], ['order', 'Noch offen · Geplant']] as const) {
    page.innerHTML = renderToStaticMarkup(<CardPanel card={base.cards.find(item => item.id === id)!} snapshot={base} mutate={mutate} onClose={vi.fn()} onOpenCard={vi.fn()} />);
    // Visible at once, not behind something that has to be opened first.
    expect(page.querySelector('.card-waits')!.closest('details')).toBeNull();
    expect(page.querySelector('.card-waits')!.textContent).toContain(text);
  }
});

it('leaves the choice of cards to the field and looks again when it changed', async () => {
  const onGate = vi.fn();
  const panel = (waits: CardWait[]) => act(async () => root.render(<ParallelRunPanel card={base.cards[1]!} waits={waits} mutate={mutate} onGate={onGate} />));
  await panel([wait('menu', 'Speisekarte', 'open')]);
  expect(host.querySelector('input[type=checkbox]')).toBeNull();
  expect(host.textContent).not.toContain('Speisekarte');
  expect(cardRunGate).toHaveBeenCalledTimes(1);
  await panel([wait('menu', 'Speisekarte', 'open')]);
  expect(cardRunGate).toHaveBeenCalledTimes(1);
  cardRunGate.mockResolvedValue(gate({ canStart: false, blockers: ['Eigener Grund'] }));
  await panel([wait('menu', 'Speisekarte', 'confirm')]);
  expect(cardRunGate).toHaveBeenCalledTimes(2);
  expect(onGate).toHaveBeenLastCalledWith(expect.objectContaining({ canStart: false }));
  // What is being typed stays while the gate is read again.
  expect(onGate.mock.calls.filter(([value]) => value === null)).toHaveLength(1);
});

it('draws no line to a card that was released', async () => {
  const link = (prerequisiteCardId: string, status: RunDependency['status']): RunDependency => ({ prerequisiteCardId, prerequisiteTitle: prerequisiteCardId, source: 'manual', status, approvalNote: null, reports: [] });
  cardRunGate.mockResolvedValue(gate({ dependencies: [link('sign', 'released'), link('menu', 'blocked')] }));
  const target = document.createElement('div');
  target.innerHTML = '<div class="board-card-wrap" data-card-id="order"><button id="board-card-order">Bestellung</button></div>';
  document.body.append(target); target.className = 'board-page';
  await act(async () => root.render(<BoardDependencyTrace projectId="p" cards={base.cards} onOpenCard={vi.fn()} />));
  await act(async () => { target.querySelector('button')!.dispatchEvent(new Event('pointerover', { bubbles: true })); });
  expect(document.querySelector('.board-dependency-hidden')?.textContent).toContain('menu');
  expect(document.body.textContent).not.toContain('sign');
  target.remove();
});
