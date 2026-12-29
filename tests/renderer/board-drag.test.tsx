// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ProjectSnapshot } from '../../src/shared/types';
import { BoardView } from '../../src/renderer/components/BoardView';

const stamp = '2026-01-01T00:00:00.000Z';
const snapshot = {
  project: { id: 'project', name: 'Synthetic project', path: 'C:\\synthetic', createdAt: stamp },
  columns: [
    { id: 'todo', projectId: 'project', name: 'To Do', position: 0, autoStart: false, agentId: null, model: null, effort: null },
    { id: 'review', projectId: 'project', name: 'Review', position: 1, autoStart: false, agentId: null, model: null, effort: null },
  ],
  cards: [{ id: 'card', projectId: 'project', columnId: 'todo', title: 'Move this card', description: '', priority: 'none', labels: [], position: 0, createdAt: stamp, updatedAt: stamp, archivedAt: null }],
  agents: [], sessions: [], workflows: [], notes: [],
} as ProjectSnapshot;

function dragEvent(type: string, dataTransfer: object, point?: { x: number; y: number }): Event {
  const event = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperty(event, 'dataTransfer', { value: dataTransfer });
  if (point) {
    Object.defineProperty(event, 'clientX', { value: point.x });
    Object.defineProperty(event, 'clientY', { value: point.y });
  }
  return event;
}

function pointerEvent(type: string, x: number, y: number, pointerType = 'touch'): Event {
  const event = new Event(type, { bubbles: true, cancelable: true });
  for (const [key, value] of Object.entries({ pointerId: 7, pointerType, button: 0, isPrimary: true, clientX: x, clientY: y }))
    Object.defineProperty(event, key, { value });
  return event;
}

afterEach(() => {
  document.body.replaceChildren();
  Reflect.deleteProperty(window, 'studio');
  Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
});

describe('board card drag feedback', () => {
  it('points to a matching card beyond the viewport without panning until the person asks', async () => {
    const cardRunGate = vi.fn(async (cardId: string) => ({ projectId: 'project', cardId, dependencies: [] }));
    Object.defineProperty(window, 'studio', { configurable: true, value: { cardRunGate } });
    (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    const host = document.body.appendChild(document.createElement('div'));
    const root = createRoot(host);
    try {
      const render = (cards = snapshot.cards) => act(async () => root.render(<BoardView snapshot={{ ...snapshot, cards }}
        mutate={async <T,>(action: () => Promise<T>) => action()} />));
      await render();
      const scroll = host.querySelector<HTMLElement>('.board-scroll')!;
      const column = host.querySelector<HTMLElement>('[data-column-id="todo"]')!;
      const card = host.querySelector<HTMLButtonElement>('#board-card-card')!;
      const intoView = card.scrollIntoView = vi.fn();
      Object.defineProperties(scroll, { scrollWidth: { configurable: true, value: 1200 }, clientWidth: { configurable: true, value: 500 } });
      let x = 840;
      scroll.getBoundingClientRect = () => new DOMRect(100, 0, 500, 380);
      column.getBoundingClientRect = () => new DOMRect(x, 0, 270, 380);
      const measure = () => act(async () => { scroll.dispatchEvent(new Event('scroll')); });
      const jump = () => host.querySelector<HTMLButtonElement>('.board-card-jump button');
      await measure();
      expect(jump()?.textContent).toContain('1 Karte');
      expect(jump()?.textContent).toContain('To Do');
      expect(jump()?.dataset.direction).toBe('right');
      expect(intoView).not.toHaveBeenCalled();
      expect(scroll.scrollLeft).toBe(0);
      await act(async () => jump()!.click());
      expect(intoView).toHaveBeenCalledWith(expect.objectContaining({ inline: 'center', block: 'nearest' }));
      expect(document.activeElement).toBe(card);
      expect(cardRunGate).toHaveBeenCalledWith('card');
      expect(host.querySelector('.card-drawer')).toBeNull();
      x = 350;
      await measure();
      expect(jump()).toBeNull();
      x = -230;
      await measure();
      expect(jump()?.dataset.direction).toBe('left');
      await render([]);
      expect(jump()).toBeNull();
    } finally { await act(async () => root.unmount()); }
  });

  it('pans horizontally from empty board space without taking over a card drag', async () => {
    Object.defineProperty(window, 'studio', { configurable: true, value: {} });
    (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);
    try {
      await act(async () => root.render(<BoardView snapshot={snapshot} mutate={async <T,>(action: () => Promise<T>) => action()} />));
      const scroll = host.querySelector<HTMLElement>('.board-scroll')!;
      const columns = host.querySelector<HTMLElement>('.board-columns')!;
      const card = host.querySelector<HTMLElement>('#board-card-card')!;
      Object.defineProperties(scroll, { scrollWidth: { configurable: true, value: 1200 }, clientWidth: { configurable: true, value: 500 } });
      const capture = vi.fn();
      const release = vi.fn();
      scroll.setPointerCapture = capture;
      scroll.hasPointerCapture = () => true;
      scroll.releasePointerCapture = release;

      await act(async () => {
        card.dispatchEvent(pointerEvent('pointerdown', 320, 500, 'mouse'));
        scroll.dispatchEvent(pointerEvent('pointermove', 120, 500, 'mouse'));
      });
      expect(scroll.scrollLeft).toBe(0);
      expect(capture).not.toHaveBeenCalled();

      await act(async () => {
        columns.dispatchEvent(pointerEvent('pointerdown', 320, 500, 'mouse'));
        scroll.dispatchEvent(pointerEvent('pointermove', 220, 500, 'mouse'));
      });
      expect(capture).toHaveBeenCalledWith(7);
      expect(scroll.scrollLeft).toBe(100);
      expect(scroll.classList.contains('is-panning')).toBe(true);
      await act(async () => { scroll.dispatchEvent(pointerEvent('pointercancel', 220, 500, 'mouse')); });
      expect(scroll.classList.contains('is-panning')).toBe(false);

      // The empty part of a column moves the board as well, its own scrollbar does not.
      const body = host.querySelector<HTMLElement>('.column-body')!;
      Object.defineProperty(body, 'clientWidth', { configurable: true, value: 330 });
      capture.mockClear();
      await act(async () => {
        body.dispatchEvent(pointerEvent('pointerdown', 335, 500, 'mouse'));
        scroll.dispatchEvent(pointerEvent('pointermove', 235, 500, 'mouse'));
      });
      expect(capture).not.toHaveBeenCalled();
      await act(async () => {
        body.dispatchEvent(pointerEvent('pointerdown', 320, 500, 'mouse'));
        scroll.dispatchEvent(pointerEvent('pointermove', 270, 500, 'mouse'));
      });
      expect(scroll.scrollLeft).toBe(150);
      await act(async () => { scroll.dispatchEvent(pointerEvent('pointerup', 270, 500, 'mouse')); });
      expect(release).toHaveBeenCalledWith(7);
    } finally {
      await act(async () => root.unmount());
      host.remove();
    }
  });

  it.each([false, true])('lifts a visual copy, marks the destination, and moves the real card only on drop (folded reference %s)', async folded => {
    const current = folded ? { ...snapshot, references: ['card'] } : snapshot;
    const moveCard = vi.fn().mockResolvedValue({ ...snapshot.cards[0], columnId: 'review' });
    const animate = vi.fn();
    const originalAnimate = Object.getOwnPropertyDescriptor(Element.prototype, 'animate');
    Object.defineProperty(Element.prototype, 'animate', { configurable: true, value: animate });
    Object.defineProperty(window, 'studio', { configurable: true, value: { moveCard, cardRunGate: vi.fn().mockResolvedValue({ cardId: 'card', projectId: 'project', dependencies: [] }) } });
    (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);
    const transfer = {
      types: ['text/card-id'],
      setData: vi.fn(),
      getData: vi.fn().mockReturnValue('card'),
      setDragImage: vi.fn(),
      effectAllowed: '',
      dropEffect: '',
    };
    try {
      await act(async () => root.render(<BoardView snapshot={current} mutate={async <T,>(action: () => Promise<T>) => action()} />));
      if (folded) await act(async () => host.querySelector<HTMLButtonElement>('.reference-fold')!.click());
      const card = host.querySelector<HTMLButtonElement>('#board-card-card')!;
      const destination = host.querySelector<HTMLElement>('[data-column-id="review"]')!;
      await act(async () => { card.dispatchEvent(dragEvent('dragstart', transfer)); });
      expect(transfer.setData).toHaveBeenCalledWith('text/card-id', 'card');
      expect(transfer.setDragImage).toHaveBeenCalledOnce();
      expect(document.querySelector('.board-drag-preview[aria-hidden="true"]')).not.toBeNull();
      if (folded) expect(document.querySelector('.board-drag-preview .task-card[data-folded]')).not.toBeNull();
      expect(host.querySelector('.is-drag-origin')).not.toBeNull();
      expect(moveCard).not.toHaveBeenCalled();

      const scroll = host.querySelector<HTMLElement>('.board-scroll')!;
      vi.spyOn(scroll, 'getBoundingClientRect').mockReturnValue({ left: 0, right: 500, top: 0, bottom: 600 } as DOMRect);
      await act(async () => { destination.dispatchEvent(dragEvent('dragover', transfer, { x: 490, y: 200 })); });
      expect(destination.classList.contains('is-drop-target')).toBe(true);
      expect(scroll.scrollLeft).toBe(22);
      await act(async () => { destination.dispatchEvent(dragEvent('drop', transfer)); });
      expect(moveCard).toHaveBeenCalledWith({ id: 'card', columnId: 'review' });
      expect(document.querySelector('.board-drag-preview')).toBeNull();
      expect(destination.classList.contains('is-drop-target')).toBe(false);
      await act(async () => root.render(<BoardView snapshot={{ ...current, cards: [{ ...snapshot.cards[0]!, columnId: 'review' }] }} mutate={async <T,>(action: () => Promise<T>) => action()} />));
      if (folded) {
        expect(destination.querySelector('.task-card[data-folded]')).not.toBeNull();
        await act(async () => host.querySelector<HTMLButtonElement>('.reference-fold')!.click());
      }
      expect(animate).toHaveBeenCalledOnce();
      expect(animate.mock.calls[0]?.[1]).toMatchObject({ duration: 390 });
    } finally {
      await act(async () => root.unmount());
      if (originalAnimate) Object.defineProperty(Element.prototype, 'animate', originalAnimate);
      else Reflect.deleteProperty(Element.prototype, 'animate');
      host.remove();
    }
  });

  it('removes the floating copy when drag is cancelled', async () => {
    Object.defineProperty(window, 'studio', { configurable: true, value: {} });
    (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);
    const transfer = { types: ['text/card-id'], setData: vi.fn(), getData: vi.fn().mockReturnValue('card'), setDragImage: vi.fn(), effectAllowed: '', dropEffect: '' };
    try {
      await act(async () => root.render(<BoardView snapshot={snapshot} mutate={async <T,>(action: () => Promise<T>) => action()} />));
      const card = host.querySelector<HTMLButtonElement>('#board-card-card')!;
      await act(async () => { card.dispatchEvent(dragEvent('dragstart', transfer)); });
      expect(document.querySelector('.board-drag-preview')).not.toBeNull();
      await act(async () => { card.dispatchEvent(dragEvent('dragend', transfer)); });
      expect(document.querySelector('.board-drag-preview')).toBeNull();
      expect(host.querySelector('.is-drag-origin')).toBeNull();
    } finally {
      await act(async () => root.unmount());
      host.remove();
    }
  });

  it('moves a card by touch while keeping a tap and vertical scroll distinct', async () => {
    const moveCard = vi.fn().mockResolvedValue({ ...snapshot.cards[0], columnId: 'review' });
    Object.defineProperty(window, 'studio', { configurable: true, value: { moveCard,
      cardRunGate: vi.fn().mockResolvedValue({ cardId: 'card', projectId: 'project', dependencies: [] }) } });
    (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);
    const originalElementFromPoint = Object.getOwnPropertyDescriptor(document, 'elementFromPoint');
    try {
      await act(async () => root.render(<BoardView snapshot={snapshot} mutate={async <T,>(action: () => Promise<T>) => action()} />));
      const card = host.querySelector<HTMLButtonElement>('#board-card-card')!;
      const destination = host.querySelector<HTMLElement>('[data-column-id="review"]')!;
      const scroll = host.querySelector<HTMLElement>('.board-scroll')!;
      vi.spyOn(scroll, 'getBoundingClientRect').mockReturnValue({ left: 0, right: 230, top: 0, bottom: 300 } as DOMRect);
      Object.defineProperty(document, 'elementFromPoint', { configurable: true, value: (x: number) => x >= 180 ? destination : card });

      await act(async () => {
        card.dispatchEvent(pointerEvent('pointerdown', 80, 100));
        card.dispatchEvent(pointerEvent('pointermove', 86, 130));
      });
      expect(document.querySelector('.board-drag-preview')).toBeNull();
      expect(moveCard).not.toHaveBeenCalled();
      await act(async () => { card.dispatchEvent(pointerEvent('pointerup', 86, 130)); });

      await act(async () => {
        card.dispatchEvent(pointerEvent('pointerdown', 80, 100));
        card.dispatchEvent(pointerEvent('pointermove', 220, 108));
      });
      expect(document.querySelector('.board-drag-preview')).not.toBeNull();
      expect(destination.classList.contains('is-drop-target')).toBe(true);
      expect(scroll.scrollLeft).toBeGreaterThan(0);
      expect(moveCard).not.toHaveBeenCalled();
      await act(async () => { card.dispatchEvent(pointerEvent('pointerup', 220, 108)); });
      expect(moveCard).toHaveBeenCalledExactlyOnceWith({ id: 'card', columnId: 'review' });
      expect(document.querySelector('.board-drag-preview')).toBeNull();
      expect(destination.classList.contains('is-drop-target')).toBe(false);
      await act(async () => { card.click(); });
      expect(host.querySelector('.card-drawer')).toBeNull();
    } finally {
      await act(async () => root.unmount());
      if (originalElementFromPoint) Object.defineProperty(document, 'elementFromPoint', originalElementFromPoint);
      else Reflect.deleteProperty(document, 'elementFromPoint');
      host.remove();
    }
  });

  it('cancels a touch drag without moving or leaving a floating card', async () => {
    const moveCard = vi.fn();
    Object.defineProperty(window, 'studio', { configurable: true, value: { moveCard } });
    (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);
    try {
      await act(async () => root.render(<BoardView snapshot={snapshot} mutate={async <T,>(action: () => Promise<T>) => action()} />));
      const card = host.querySelector<HTMLButtonElement>('#board-card-card')!;
      await act(async () => {
        card.dispatchEvent(pointerEvent('pointerdown', 80, 100));
        card.dispatchEvent(pointerEvent('pointermove', 190, 104));
      });
      expect(document.querySelector('.board-drag-preview')).not.toBeNull();
      await act(async () => { card.dispatchEvent(pointerEvent('pointercancel', 190, 104)); });
      expect(document.querySelector('.board-drag-preview')).toBeNull();
      expect(host.querySelector('.is-drag-origin')).toBeNull();
      expect(moveCard).not.toHaveBeenCalled();
    } finally {
      await act(async () => root.unmount());
      host.remove();
    }
  });
});
