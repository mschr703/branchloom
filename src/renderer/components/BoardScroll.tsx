import { useLayoutEffect, useRef, useState, type ReactNode, type Ref } from 'react';
import { ArrowLeft, ArrowRight } from 'lucide-react';
import { boardCount, boardLabels } from '../board-language';
import type { LanguagePreference } from '../language';
import '../board-drag.css';

interface BoardPanDrag { pointerId: number; startX: number; startScrollLeft: number; active: boolean }

type Lane = { node: HTMLElement; count: number; name: string };
type Jump = Lane & { direction: 'left' | 'right' };

/** A Kanban board can look empty when the only matches are in a later column.
 * Do not change the person's scroll position while filters or agent runs change. */
function offscreenMatch(view: HTMLElement, lanes: Lane[]): Jump | undefined {
  if (!view.clientWidth || view.scrollWidth <= view.clientWidth) return;
  const left = view.getBoundingClientRect().left, right = left + view.clientWidth;
  let closest: Jump | undefined, gap = Infinity;
  for (const lane of lanes) {
    const box = lane.node.getBoundingClientRect();
    if (!box.width) continue;
    const visible = Math.min(right, box.right) - Math.max(left, box.left);
    if (visible >= Math.min(140, view.clientWidth / 2, box.width / 2)) return;
    const distance = Math.max(box.left - right, left - box.right);
    if (distance < gap) {
      closest = { ...lane, direction: box.left < left ? 'left' : 'right' };
      gap = distance;
    }
  }
  return closest;
}

function CardJump({ jump, language }: { jump: Jump; language: LanguagePreference }) {
  const name = boardLabels(language)('goToColumn', jump.name);
  const count = boardCount(language, 'cards', jump.count);
  function reveal() {
    const card = jump.node.querySelector<HTMLButtonElement>('.task-card:not(:disabled)');
    if (!card?.isConnected) return;
    card.focus({ preventScroll: true });
    card.scrollIntoView?.({ block: 'nearest', inline: 'center', behavior: 'instant' });
  }
  return <div className="board-card-jump">
    <button className="secondary-button" type="button" title={name + ' · ' + count} data-direction={jump.direction} onClick={reveal}>
      {jump.direction === 'left' && <ArrowLeft size={16} aria-hidden />}
      <span>{name}</span> · {count}
      {jump.direction === 'right' && <ArrowRight size={16} aria-hidden />}
    </button>
  </div>;
}

/** Both Kanban views use one scroll surface. Cards and native scrollbar tracks keep their own gestures. */
export function BoardScroll({ scrollRef, columnsLabel, children, language = 'de' }: {
  language?: LanguagePreference;
  scrollRef?: Ref<HTMLDivElement>;
  columnsLabel?: string;
  children: ReactNode;
}) {
  const boardPan = useRef<BoardPanDrag | null>(null);

  const cols = useRef<HTMLDivElement>(null);
  const [jump, setJump] = useState<Jump>();
  useLayoutEffect(() => {
    const list = cols.current!, view = list.parentElement!;
    const columns = [...list.querySelectorAll<HTMLElement>(':scope > .board-column')];
    const lanes = columns.flatMap(node => {
      const count = Number(node.dataset.boardCount);
      return count > 0 ? [{ node, count, name: node.querySelector('h3')?.textContent ?? '' }] : [];
    });
    if (!lanes.length || list.querySelector('.new-card-form, .is-drag-origin, .is-drop-target')) {
      setJump(undefined);
      return;
    }
    const measure = () => {
      const next = offscreenMatch(view, lanes);
      setJump(old => old?.node === next?.node && old?.count === next?.count && old?.name === next?.name &&
        old?.direction === next?.direction ? old : next);
    };
    measure();
    const observer = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(measure);
    observer?.observe(view);
    for (const column of columns) observer?.observe(column);
    view.addEventListener('scroll', measure, { passive: true });
    return () => { observer?.disconnect(); view.removeEventListener('scroll', measure); };
  }, [children]);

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
    <div ref={cols} className="board-columns" aria-label={columnsLabel}>{children}</div>
    {jump && <CardJump jump={jump} language={language} />}
  </div>;
}
