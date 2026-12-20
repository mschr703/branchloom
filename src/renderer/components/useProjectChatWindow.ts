import { useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent as ReactPointerEvent, type RefObject } from 'react';

type View = { width: number; height: number };
type Rect = View & { left: number; top: number };
type Action = 'move' | 'resize' | 'left' | 'right' | 'top' | 'bottom' | 'side';
type Drag = {
  id: number; x: number; y: number; action: Action;
  start: Rect; previous?: Rect; previousWidth?: number; target: HTMLElement;
};

const viewport = (): View => ({ width: window.innerWidth, height: window.innerHeight });
const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, Math.round(value)));

function sideSize(view: View, stageWidth: number, preferred?: number) {
  // Match the board space reserved in project-stage.css, including the
  // navigation rail which is outside the stage but inside the viewport.
  const available = stageWidth ? Math.max(0, stageWidth - 480) : view.width;
  const max = Math.min(700, Math.floor(view.width * .55), available);
  const min = Math.min(340, max);
  const initial = Math.min(440, (stageWidth || view.width) * .4);
  return { min, max, width: clamp(preferred ?? initial, min, max) };
}

function fit(view: View, desired?: Partial<Rect>): Rect {
  const inset = view.width < 600 || view.height < 550 ? 16 : 56;
  const width = clamp(desired?.width ?? Math.min(920, view.width - inset), 360, view.width);
  const height = clamp(desired?.height ?? Math.min(740, view.height - inset), 360, view.height);
  return { width, height,
    left: clamp(desired?.left ?? (view.width - width) / 2, 0, view.width - width),
    top: clamp(desired?.top ?? (view.height - height) / 2, 0, view.height - height) };
}

function adjust(view: View, start: Rect, action: Action, x: number, y: number): Rect {
  const { left, top, width, height } = start;
  if (action === 'move') return fit(view, { width, height, left: left + x, top: top + y });
  const right = left + width, bottom = top + height;
  const newWidth = action === 'left' ? clamp(width - x, 360, right)
    : action === 'resize' || action === 'right' ? clamp(width + x, 360, view.width - left) : width;
  const newHeight = action === 'top' ? clamp(height - y, 360, bottom)
    : action === 'resize' || action === 'bottom' ? clamp(height + y, 360, view.height - top) : height;
  return { width: newWidth, height: newHeight,
    left: action === 'left' ? right - newWidth : left, top: action === 'top' ? bottom - newHeight : top };
}

/** Keep the requested bounds separate from their temporary fit on a smaller screen.
 * This state belongs to the mounted conversation, never to its messages or account. */
export function useProjectChatWindow(active: boolean, side: boolean, layer: RefObject<HTMLDialogElement | null>) {
  const [view, setView] = useState(viewport);
  const [preferred, setPreferred] = useState<Rect>();
  const [preferredWidth, setPreferredWidth] = useState<number>();
  const [stageWidth, setStageWidth] = useState(0);
  const column = sideSize(view, stageWidth, preferredWidth);
  const [maximized, setMaximized] = useState(false);
  const drag = useRef<Drag | null>(null);
  const rect = maximized ? { ...view, left: 0, top: 0 } : fit(view, preferred);

  function finish(cancel = false) {
    const current = drag.current;
    if (!current) return false;
    drag.current = null;
    if (current.target.hasPointerCapture?.(current.id)) current.target.releasePointerCapture(current.id);
    if (cancel && current.action === 'side') setPreferredWidth(current.previousWidth);
    else if (cancel) setPreferred(current.previous);
    return true;
  }

  useLayoutEffect(() => {
    if (!active) return;
    const stage = side ? layer.current?.closest('.project-stage') : null;
    function resize() {
      finish();
      setView(viewport());
      setStageWidth(stage?.clientWidth ?? 0);
    }
    function move(event: PointerEvent) {
      const current = drag.current;
      if (!current || event.pointerId !== current.id) return;
      if (current.action === 'side')
        setPreferredWidth(sideSize(viewport(), stage?.clientWidth ?? 0, current.start.width + current.x - event.clientX).width);
      else setPreferred(adjust(viewport(), current.start, current.action, event.clientX - current.x, event.clientY - current.y));
    }
    function end(event: PointerEvent) {
      if (event.pointerId !== drag.current?.id ||
          (event.type === 'lostpointercapture' && event.target !== drag.current.target)) return;
      finish(event.type === 'pointercancel');
    }
    const blur = () => finish();
    const observer = stage && typeof ResizeObserver !== 'undefined' ? new ResizeObserver(resize) : null;
    if (stage) observer?.observe(stage);
    resize();
    window.addEventListener('resize', resize);
    window.addEventListener('blur', blur);
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', end);
    window.addEventListener('pointercancel', end);
    window.addEventListener('lostpointercapture', end);
    return () => {
      observer?.disconnect();
      finish();
      window.removeEventListener('resize', resize);
      window.removeEventListener('blur', blur);
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', end);
      window.removeEventListener('pointercancel', end);
      window.removeEventListener('lostpointercapture', end);
    };
  }, [active, side, layer]);

  function begin(action: Action, event: ReactPointerEvent<HTMLElement>) {
    if (!active || (!side && maximized) || drag.current || event.button !== 0 || event.isPrimary === false) return;
    event.preventDefault();
    // A pointer may already have left the web view. The window listeners
    // still handle events inside the app when native capture is unavailable.
    try { event.currentTarget.setPointerCapture?.(event.pointerId); }
    catch (error) { if (!(error instanceof DOMException && error.name === 'NotFoundError')) throw error; }
    drag.current = { action, id: event.pointerId, target: event.currentTarget,
      start: side ? { ...rect, width: column.width } : rect, previous: preferred, previousWidth: preferredWidth,
      x: event.clientX, y: event.clientY };
  }
  function keyboard(action: 'move' | 'resize' | 'side', event: KeyboardEvent<HTMLElement>) {
    if (!active || (!side && maximized) || drag.current || event.defaultPrevented || event.metaKey || event.altKey || event.ctrlKey) return;
    const step = event.shiftKey ? 1 : 16;
    const x = event.key === 'ArrowLeft' ? -step : event.key === 'ArrowRight' ? step : 0;
    const y = event.key === 'ArrowUp' ? -step : event.key === 'ArrowDown' ? step : 0;
    if (!x && (!y || side) && event.key !== 'Home') return;
    event.preventDefault();
    event.stopPropagation();
    if (action === 'side') setPreferredWidth(event.key === 'Home' ? undefined : clamp(column.width - x, column.min, column.max));
    else if (event.key === 'Home') setPreferred(action === 'move' ? fit(view, { width: rect.width, height: rect.height }) : undefined);
    else setPreferred(action === 'move' ? adjust(view, rect, action, x, y)
      : fit(view, { ...rect, width: rect.width + x, height: rect.height + y }));
  }
  function toggle() {
    finish();
    setMaximized(value => !value);
  }
  return { view, rect, column, maximized, begin, keyboard, toggle, resetWidth: () => setPreferredWidth(undefined),
    cancel: () => finish(true) };
}
