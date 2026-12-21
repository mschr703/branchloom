import { useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import type { TeamCoordinationGroup } from '../../shared/team-coordination';
import { enqueuePulses, readExchangePulses, type ExchangeCursor, type ExchangePulse } from '../board-agent-exchange';

const duration = 850;

/** Place the ends on the visible portion of the card, including nested column scrollers. */
function visibleBox(element: HTMLElement) {
  let { left, top, right, bottom } = element.getBoundingClientRect();
  left = Math.max(left, 0); right = Math.min(right, innerWidth);
  top = Math.max(top, 0); bottom = Math.min(bottom, innerHeight);
  for (let parent = element.parentElement; parent; parent = parent.parentElement) {
    const style = getComputedStyle(parent);
    if (!/(auto|scroll|hidden|clip)/.test(style.overflow + style.overflowX + style.overflowY)) continue;
    const clip = parent.getBoundingClientRect();
    left = Math.max(left, clip.left); right = Math.min(right, clip.right);
    top = Math.max(top, clip.top); bottom = Math.min(bottom, clip.bottom);
  }
  if (right - left < 12 || bottom - top < 12) return;
  const y = (top + bottom) / 2;
  if (document.elementFromPoint && !element.contains(document.elementFromPoint((left + right) / 2, y))) return;
  return { left, right, y };
}

function route(source: HTMLElement, target: HTMLElement) {
  const a = visibleBox(source), b = visibleBox(target);
  if (!a || !b) return;
  const sameColumn = a.left < b.right && b.left < a.right;
  const rightward = a.right <= b.left;
  const start = rightward || sameColumn ? a.right : a.left;
  const end = rightward ? b.left : b.right;
  const bend = sameColumn ? 16 : Math.max(8, Math.abs(end - start) * .45);
  const c1 = rightward || sameColumn ? start + bend : start - bend;
  const c2 = rightward ? end - bend : end + bend;
  return 'M ' + start + ' ' + a.y + ' C ' + c1 + ' ' + a.y + ', ' + c2 + ' ' + b.y + ', ' + end + ' ' + b.y;
}

function endpoints(button: HTMLElement | null, pulse: ExchangePulse) {
  const board = button?.closest('.board-page');
  if (!board || document.hidden) return;
  const cards = [...board.querySelectorAll<HTMLElement>('.board-card-wrap[data-card-id]:not(.is-drag-origin)')];
  const find = (id: string) => cards.find(item => item.dataset.cardId === id)?.querySelector<HTMLElement>('.task-card');
  const source = find(pulse.from), target = find(pulse.to);
  if (source && target) return { source, target };
}

type Props = {
  anchor: RefObject<HTMLButtonElement | null>;
  groups: TeamCoordinationGroup[];
  observedAt: string;
  incomplete?: boolean;
};

/** One timer for presentation only. A successful empty read is a valid baseline.
 * The hook can briefly be loading again when the board's open-question count changes. */
export function BoardExchangePulse({ anchor, groups, observedAt, incomplete }: Props) {
  const cursor = useRef<ExchangeCursor | undefined>(undefined);
  const [queue, setQueue] = useState<ExchangePulse[]>([]);
  const [line, setLine] = useState<{ id: string; path: string }>();
  const active = queue[0];
  useLayoutEffect(() => {
    const motion = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    const reset = () => { cursor.current = undefined; setQueue([]); };
    motion?.addEventListener?.('change', reset);
    return () => motion?.removeEventListener?.('change', reset);
  }, []);

  useLayoutEffect(() => {
    if (incomplete === undefined) return;
    if (incomplete || document.hidden || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
      cursor.current = undefined;
      setQueue([]);
      return;
    }
    const now = Date.now();
    const next = readExchangePulses(cursor.current, groups, observedAt, now);
    cursor.current = next.cursor;
    const available = next.pulses.filter(pulse => {
      const pair = endpoints(anchor.current, pulse);
      return pair && route(pair.source, pair.target);
    });
    const retained = new Set(groups.flatMap(group => group.messages.map(message => message.id)));
    setQueue(previous => enqueuePulses(previous.filter(row => retained.has(row.id)), available, now));
    // Sample the coordinator clock only with a fresh message page, never a later board-only refresh.
  }, [groups, incomplete, anchor]);

  useLayoutEffect(() => {
    if (!active) return;
    const next = () => setQueue(rows => rows.filter(row => row !== active && Date.now() - row.queuedAt < 4_000));
    const pair = endpoints(anchor.current, active);
    if (!pair) { next(); return; }
    const update = () => {
      const path = route(pair.source, pair.target);
      if (path) setLine({ id: active.id, path });
      else next();
    };
    update();
    const timer = window.setTimeout(next, duration);
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(update) : null;
    observer?.observe(pair.source);
    observer?.observe(pair.target);
    window.addEventListener('scroll', update, true);
    window.addEventListener('resize', update);
    return () => {
      observer?.disconnect();
      window.clearTimeout(timer);
      window.removeEventListener('scroll', update, true);
      window.removeEventListener('resize', update);
    };
  }, [active, anchor]);

  return active && line?.id === active.id ? createPortal(
    <svg key={active.id} className="board-exchange-pulse" aria-hidden="true" width="100%" height="100%">
      <path d={line.path} stroke="currentColor" fill="none" strokeWidth="2" strokeLinecap="round" strokeDasharray=".1 6" opacity=".65" />
      <rect x="-5" y="-3" width="10" height="6" rx="2" fill="currentColor" stroke="var(--surface)">
        <animateMotion path={line.path} dur={duration + 'ms'} rotate="auto" fill="freeze" />
      </rect>
    </svg>, document.body) : null;
}
