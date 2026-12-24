import { useRef, type ReactNode, type Ref } from 'react';
import '../board-drag.css';

interface BoardPanDrag { pointerId: number; startX: number; startScrollLeft: number; active: boolean }

/** Both Kanban views use one scroll surface. Cards and native scrollbar tracks keep their own gestures. */
export function BoardScroll({ scrollRef, columnsLabel, children }: {
  scrollRef?: Ref<HTMLDivElement>;
  columnsLabel?: string;
  children: ReactNode;
}) {
  const boardPan = useRef<BoardPanDrag | null>(null);

  function beginBoardPan(event: React.PointerEvent<HTMLDivElement>) {
    const scroll = event.currentTarget;
    if (event.pointerType !== 'mouse' || event.button !== 0 || boardPan.current || scroll.scrollWidth <= scroll.clientWidth) return;
    const column = event.target instanceof HTMLElement && event.target.matches('.column-body') ? event.target : null;
    if (event.target !== scroll && event.target !== scroll.firstElementChild && !column) return;
    if (column && event.clientX >= column.getBoundingClientRect().left + column.clientLeft + column.clientWidth) return;
    const bounds = scroll.getBoundingClientRect();
    const horizontalScrollbarHeight = scroll.offsetHeight - scroll.clientHeight;
    const verticalScrollbarWidth = scroll.offsetWidth - scroll.clientWidth;
    if ((horizontalScrollbarHeight > 0 && event.clientY >= bounds.bottom - horizontalScrollbarHeight)
      || (verticalScrollbarWidth > 0 && event.clientX >= bounds.right - verticalScrollbarWidth)) return;
    boardPan.current = { pointerId: event.pointerId, startX: event.clientX, startScrollLeft: scroll.scrollLeft, active: false };
    scroll.setPointerCapture(event.pointerId);
  }

  function moveBoardPan(event: React.PointerEvent<HTMLDivElement>) {
    const pan = boardPan.current;
    if (!pan || pan.pointerId !== event.pointerId) return;
    if (!pan.active && Math.abs(event.clientX - pan.startX) < 4) return;
    pan.active = true;
    event.currentTarget.classList.add('is-panning');
    event.currentTarget.scrollLeft = pan.startScrollLeft + pan.startX - event.clientX;
    event.preventDefault();
  }

  function endBoardPan(event: React.PointerEvent<HTMLDivElement>) {
    if (boardPan.current?.pointerId !== event.pointerId) return;
    boardPan.current = null;
    event.currentTarget.classList.remove('is-panning');
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
  }

  return <div className="board-scroll" ref={scrollRef}
    onPointerDown={beginBoardPan} onPointerMove={moveBoardPan} onPointerUp={endBoardPan}
    onPointerCancel={endBoardPan} onLostPointerCapture={endBoardPan}>
    <div className="board-columns" aria-label={columnsLabel}>{children}</div>
  </div>;
}
