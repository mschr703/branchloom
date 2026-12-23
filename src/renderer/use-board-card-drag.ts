import { useEffect, useRef, useState } from 'react';
import { reducedMotion } from './motion';

interface TouchCardDrag { pointerId: number; cardId: string; sourceColumnId: string; startX: number; startY: number; x: number; y: number; active: boolean }

type BoardItem = { id: string; columnId: string; archivedAt?: string | null };

/** Both boards share gestures and motion. The caller authorizes the move and commits it.
 * Only accept a gesture from this board. Keep the revision from the lift even if a refresh arrives. */
export function useBoardCardDrag<T extends BoardItem>(
  cards: readonly T[], moveCard: (card: T, columnId: string) => Promise<boolean>,
  { bulkMode = false, enabled = true, canLift, canDrop }: {
    bulkMode?: boolean; enabled?: boolean; canLift?: (card: T) => boolean; canDrop?: (columnId: string) => boolean;
  } = {},
) {
  const lifted = useRef<T | null>(null);
  const [draggingCardId, setDraggingCardId] = useState<string | null>(null);
  const [dropTargetColumnId, setDropTargetColumnId] = useState<string | null>(null);
  const dragPreview = useRef<HTMLElement | null>(null);
  const dragOffset = useRef({ x: 0, y: 0 });
  const dragLastPointerX = useRef(0);
  const dragSourceColumnId = useRef<string | null>(null);
  const touchDrag = useRef<TouchCardDrag | null>(null);
  const touchScrollFrame = useRef<number | null>(null);
  const suppressCardClick = useRef<{ cardId: string; until: number } | null>(null);
  const boardScroll = useRef<HTMLDivElement>(null);
  const landingFrom = useRef<{ cardId: string; columnId: string; left: number; top: number } | null>(null);

  useEffect(() => {
    const landing = landingFrom.current;
    if (!landing || cards.find((card) => card.id === landing.cardId)?.columnId !== landing.columnId) return;
    landingFrom.current = null;
    const buttons = boardScroll.current?.querySelectorAll<HTMLButtonElement>('.board-card-wrap[data-card-id] > .task-card');
    const landed = Array.from(buttons ?? []).find(button => button.parentElement?.dataset.cardId === landing.cardId);
    if (!landed || !landed.animate || reducedMotion()) return;
    const rect = landed.getBoundingClientRect();
    landed.animate([
      { transform: `translate(${landing.left - rect.left}px, ${landing.top - rect.top}px) rotate(-2deg) scale(1.025)`, opacity: 0.78 },
      { transform: 'translate(0, 0) rotate(0) scale(1)', opacity: 1 },
    ], { duration: 390, easing: 'cubic-bezier(.2, .85, .28, 1)' });
  }, [cards]);
  useEffect(() => () => {
    dragPreview.current?.remove();
    if (touchScrollFrame.current !== null) cancelAnimationFrame(touchScrollFrame.current);
  }, []);
  useEffect(() => {
    if (!draggingCardId) return;
    const followDrag = (event: DragEvent) => {
      const preview = dragPreview.current;
      if (preview && (event.clientX || event.clientY)) {
        preview.style.left = `${event.clientX - dragOffset.current.x}px`;
        preview.style.top = `${event.clientY - dragOffset.current.y}px`;
        const tilt = Math.max(-3, Math.min(3, (event.clientX - dragLastPointerX.current) * .12));
        preview.style.setProperty('--drag-tilt', `${tilt}deg`);
        dragLastPointerX.current = event.clientX;
        const scroll = boardScroll.current;
        if (scroll) {
          const bounds = scroll.getBoundingClientRect();
          if (event.clientY >= bounds.top && event.clientY <= bounds.bottom) {
            if (event.clientX >= bounds.right - 46 && event.clientX <= bounds.right) scroll.scrollLeft += 22;
            else if (event.clientX >= bounds.left && event.clientX <= bounds.left + 46) scroll.scrollLeft -= 22;
          }
        }
      }
      const column = event.target instanceof Element ? event.target.closest<HTMLElement>('.board-column[data-column-id]') : null;
      const nextId = column && boardScroll.current?.contains(column) ? column.dataset.columnId : null;
      setDropTargetColumnId(nextId && nextId !== dragSourceColumnId.current ? nextId : null);
    };
    document.addEventListener('dragover', followDrag);
    return () => document.removeEventListener('dragover', followDrag);
  }, [draggingCardId]);

  useEffect(() => {
    const source = lifted.current;
    if (source && (!enabled || !cards.some(c => c.id === source.id && c.columnId === source.columnId && !c.archivedAt))) finishCardDrag();
  }, [enabled, cards]);

  function finishCardDrag() {
    lifted.current = null;
    if (touchScrollFrame.current !== null) cancelAnimationFrame(touchScrollFrame.current);
    touchScrollFrame.current = null;
    touchDrag.current = null;
    dragPreview.current?.remove();
    dragPreview.current = null;
    dragSourceColumnId.current = null;
    setDraggingCardId(null);
    setDropTargetColumnId(null);
  }

  function beginCardDrag(event: React.DragEvent<HTMLButtonElement>, card: T) {
    if (!enabled || card.archivedAt || (canLift && !canLift(card))) { event.preventDefault(); return; }
    if (touchDrag.current) { event.preventDefault(); return; }
    const source = event.currentTarget.closest<HTMLElement>('.board-card-wrap');
    event.dataTransfer.setData('text/card-id', card.id);
    event.dataTransfer.effectAllowed = 'move';
    if (!source) return;
    lifted.current = card;
    liftCard(source, card, event.clientX, event.clientY);
    const transparentImage = document.createElement('canvas');
    transparentImage.width = 1;
    transparentImage.height = 1;
    event.dataTransfer.setDragImage?.(transparentImage, 0, 0);
  }

  function liftCard(source: HTMLElement, card: T, x: number, y: number) {
    const rect = source.getBoundingClientRect();
    const preview = source.cloneNode(true) as HTMLElement;
    preview.classList.add('board-drag-preview');
    preview.removeAttribute('data-card-id');
    preview.setAttribute('aria-hidden', 'true');
    preview.querySelectorAll('[id]').forEach((element) => element.removeAttribute('id'));
    preview.querySelectorAll('button, input').forEach((element) => element.setAttribute('tabindex', '-1'));
    preview.style.width = `${rect.width}px`;
    dragOffset.current = { x: x - rect.left, y: y - rect.top };
    dragLastPointerX.current = x;
    dragSourceColumnId.current = card.columnId;
    preview.style.left = `${rect.left}px`;
    preview.style.top = `${rect.top}px`;
    document.body.append(preview);
    dragPreview.current = preview;
    setDraggingCardId(card.id);
  }

  function touchDestination(x: number, y: number): string | null {
    const element = document.elementFromPoint?.(x, y);
    const column = element?.closest<HTMLElement>('.board-column[data-column-id]');
    const id = column && boardScroll.current?.contains(column) ? column.dataset.columnId : null;
    return id && id !== touchDrag.current?.sourceColumnId ? id : null;
  }

  function moveTouchPreview(x: number, y: number) {
    const preview = dragPreview.current;
    if (preview) {
      preview.style.left = `${x - dragOffset.current.x}px`;
      preview.style.top = `${y - dragOffset.current.y}px`;
      const tilt = Math.max(-3, Math.min(3, (x - dragLastPointerX.current) * .12));
      preview.style.setProperty('--drag-tilt', `${tilt}deg`);
      dragLastPointerX.current = x;
    }
    setDropTargetColumnId(touchDestination(x, y));
  }

  function scrollTouchAtEdge() {
    touchScrollFrame.current = null;
    const drag = touchDrag.current;
    const scroll = boardScroll.current;
    if (!drag?.active || !scroll) return;
    const bounds = scroll.getBoundingClientRect();
    if (drag.y < bounds.top || drag.y > bounds.bottom) return;
    const direction = drag.x >= bounds.right - 42 && drag.x <= bounds.right ? 1 : drag.x >= bounds.left && drag.x <= bounds.left + 42 ? -1 : 0;
    if (!direction) return;
    const before = scroll.scrollLeft;
    scroll.scrollLeft += direction * 16;
    if (scroll.scrollLeft === before) return;
    setDropTargetColumnId(touchDestination(drag.x, drag.y));
    touchScrollFrame.current = requestAnimationFrame(scrollTouchAtEdge);
  }

  function beginTouchCardDrag(event: React.PointerEvent<HTMLButtonElement>, card: T) {
    if (!enabled || (canLift && !canLift(card)) || event.pointerType === 'mouse' || card.archivedAt || bulkMode || !event.isPrimary || touchDrag.current) return;
    lifted.current = card;
    touchDrag.current = { pointerId: event.pointerId, cardId: card.id, sourceColumnId: card.columnId,
      startX: event.clientX, startY: event.clientY, x: event.clientX, y: event.clientY, active: false };
    event.currentTarget.setPointerCapture?.(event.pointerId);
  }

  function moveTouchCardDrag(event: React.PointerEvent<HTMLButtonElement>, card: T) {
    const drag = touchDrag.current;
    if (!drag || drag.pointerId !== event.pointerId || drag.cardId !== card.id) return;
    drag.x = event.clientX; drag.y = event.clientY;
    if (!drag.active) {
      const dx = drag.x - drag.startX;
      const dy = drag.y - drag.startY;
      if (Math.abs(dx) < 10 || Math.abs(dx) < Math.abs(dy)) return;
      const source = event.currentTarget.closest<HTMLElement>('.board-card-wrap');
      if (!source) return;
      drag.active = true;
      liftCard(source, card, drag.startX, drag.startY);
    }
    event.preventDefault();
    moveTouchPreview(drag.x, drag.y);
    if (touchScrollFrame.current === null) scrollTouchAtEdge();
  }

  async function endTouchCardDrag(event: React.PointerEvent<HTMLButtonElement>, card: T) {
    const drag = touchDrag.current;
    if (!drag || drag.pointerId !== event.pointerId || drag.cardId !== card.id) return;
    if (!drag.active) { touchDrag.current = null; lifted.current = null; return; }
    event.preventDefault();
    suppressCardClick.current = { cardId: card.id, until: Date.now() + 500 };
    const source = lifted.current;
    const columnId = touchDestination(event.clientX, event.clientY);
    const previewRect = dragPreview.current?.getBoundingClientRect();
    if (columnId) landingFrom.current = { cardId: card.id, columnId, left: previewRect?.left ?? event.clientX, top: previewRect?.top ?? event.clientY };
    finishCardDrag();
    if (!enabled || !source || !columnId || (canDrop && !canDrop(columnId)) || !await moveCard(source, columnId)) {
      landingFrom.current = null;
    }
  }

  function cancelTouchCardDrag(event: React.PointerEvent<HTMLButtonElement>, card: T) {
    const drag = touchDrag.current;
    if (drag?.pointerId !== event.pointerId || drag.cardId !== card.id) return;
    finishCardDrag();
  }

  function cardClickAllowed(cardId: string): boolean {
    const suppressed = suppressCardClick.current;
    if (!suppressed || suppressed.cardId !== cardId || Date.now() > suppressed.until) return true;
    suppressCardClick.current = null;
    return false;
  }

  async function onDrop(event: React.DragEvent<HTMLElement>, columnId: string) {
    if (!event.dataTransfer.types.includes('text/card-id')) return;
    event.preventDefault();
    const id = event.dataTransfer.getData('text/card-id');
    const card = lifted.current;
    if (!enabled || !card || id !== card.id || !cards.some(c => c.id === id && !c.archivedAt) ||
        (canDrop && !canDrop(columnId)) || card.columnId === columnId) { finishCardDrag(); return; }
    const previewRect = dragPreview.current?.getBoundingClientRect();
    landingFrom.current = { cardId: id, columnId, left: previewRect?.left ?? event.clientX, top: previewRect?.top ?? event.clientY };
    finishCardDrag();
    if (!await moveCard(card, columnId)) landingFrom.current = null;
  }

  return { boardScroll, draggingCardId, dropTargetColumnId, beginCardDrag, finishCardDrag,
    beginTouchCardDrag, moveTouchCardDrag, endTouchCardDrag, cancelTouchCardDrag, cardClickAllowed, onDrop,
    glide: { root: boardScroll, landing: landingFrom },
    allowDrop: (id: string) => enabled && !!lifted.current && lifted.current.columnId !== id && (!canDrop || canDrop(id)),
  };
}
