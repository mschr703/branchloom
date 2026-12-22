// @vitest-environment jsdom
import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { Card, ProjectSnapshot } from '../../src/shared/types';
import { BoardView } from '../../src/renderer/components/BoardView';

vi.mock('../../src/renderer/components/CardPanel', () => ({ CardPanel: ({ card }: { card: Card }) => <aside>{card.title}</aside> }));

const stamp = '2026-01-01T00:00:00.000Z';
const column = (id: string, position: number) => ({ id, projectId: 'project', name: id, position, autoStart: false, agentId: null, model: null, effort: null });
const card = (index: number, columnId = 'todo') => ({ id: 'c' + index, projectId: 'project', columnId, title: 'Karte ' + index, description: '',
  priority: 'none', labels: [], position: index, createdAt: stamp, updatedAt: stamp, archivedAt: null }) as unknown as Card;
const boardOf = (cards: Card[]) => ({ project: { id: 'project', name: 'Synthetic project', path: 'synthetic', createdAt: stamp },
  columns: [column('todo', 0), column('fertig', 1)], cards, agents: [], sessions: [], workflows: [], notes: [] }) as unknown as ProjectSnapshot;
let host: HTMLElement, root: Root;
beforeEach(() => {
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
  host = document.createElement('div'); document.body.append(host); root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); localStorage.clear(); Reflect.deleteProperty(window, 'studio'); });

/** Like the app: a write returns first with the new snapshot in place. */
function Harness({ start, api, ...props }: { start: Card[]; api: (set: (change: (cards: Card[]) => Card[]) => void) => object } & Partial<React.ComponentProps<typeof BoardView>>) {
  const [cards, setCards] = useState(start);
  Object.defineProperty(window, 'studio', { configurable: true, value: { cardRunGate: vi.fn().mockResolvedValue({ dependencies: [] }), ...api(setCards) } });
  return <BoardView snapshot={boardOf(cards)} mutate={async action => { const value = await action(); await Promise.resolve(); return value; }} {...props} />;
}
const start = (count: number) => Array.from({ length: count }, (_, index) => card(index));
const rows = (id = 'todo') => host.querySelectorAll(`[data-column-id="${id}"] .board-card-wrap`);
const lane = (id: string) => host.querySelector<HTMLElement>(`[data-column-id="${id}"]`)!;

it('opens a long column with 60 cards, counts all of them and loads the next ones on request', async () => {
  await act(async () => root.render(<Harness start={start(300)} api={() => ({})} />));
  expect(rows()).toHaveLength(60);
  expect(lane('todo').querySelector('.count-pill')!.textContent).toBe('300');
  await act(async () => lane('todo').querySelector<HTMLButtonElement>('.column-more button')!.click());
  expect(rows()).toHaveLength(120);
  expect(document.activeElement!.id).toBe('board-card-c60');
});

it('shows a card opened from another view at its place', async () => {
  await act(async () => root.render(<Harness start={start(300)} api={() => ({})} openCard={{ id: 'c250', token: 1 }} />));
  expect(host.querySelector('aside')!.textContent).toBe('Karte 250');
  expect(document.getElementById('board-card-c250')).not.toBeNull();
});

it('keeps a card in sight when it steps over the edge of the loaded part', async () => {
  await act(async () => root.render(<Harness start={start(100)} api={set => ({ reorderCard: async ({ id }: { id: string }) => {
    set(cards => cards.map(item => item.id === id ? { ...item, position: 60 } : item.position === 60 ? { ...item, position: 59 } : item));
    return {};
  } })} />));
  await act(async () => document.getElementById('board-card-c59')!.closest('.board-card-wrap')!.querySelector<HTMLButtonElement>('.card-quick-trigger')!.click());
  const down = [...document.querySelectorAll<HTMLButtonElement>('.card-quick-actions button')].find(item => item.textContent!.includes('Karte 60'))!;
  await act(async () => down.click());
  expect(document.getElementById('board-card-c59')).not.toBeNull();
  expect(rows()[60]!.getAttribute('data-card-id')).toBe('c59');
});

it('moves a card to the end of a long column and stays on it', async () => {
  await act(async () => root.render(<Harness start={[...start(100), card(500, 'fertig')]} api={set => ({ moveCard: async ({ id, columnId }: { id: string; columnId: string }) => {
    set(cards => cards.map(item => item.id === id ? { ...item, columnId } : item));
    return {};
  } })} />));
  const animate = vi.fn();
  Object.defineProperty(Element.prototype, 'animate', { configurable: true, value: animate });
  const transfer = { types: ['text/card-id'], setData: vi.fn(), getData: () => 'c500', setDragImage: vi.fn() };
  const drag = (target: Element, type: string) => act(async () => {
    const event = new Event(type, { bubbles: true, cancelable: true });
    Object.defineProperty(event, 'dataTransfer', { value: transfer });
    target.dispatchEvent(event);
  });
  try {
    await drag(document.getElementById('board-card-c500')!, 'dragstart');
    await drag(lane('todo'), 'drop');
    expect(rows()).toHaveLength(101);
    expect(document.activeElement!.id).toBe('board-card-c500');
    expect(animate).toHaveBeenCalledOnce();
  } finally { Reflect.deleteProperty(Element.prototype, 'animate'); }
});
