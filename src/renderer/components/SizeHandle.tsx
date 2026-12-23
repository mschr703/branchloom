import { useRef, useState } from 'react';
import './size-handle.css';

const STEP = 16;

/** An edge that a person can drag. Arrow keys move the edge, Delete and a double click give the usual size back. */
export function SizeHandle({ edge, className = '', label, hint, own, usual, min, max, target, paint, onChange }: {
  edge: 'left' | 'right' | 'bottom'; className?: string; label: string; hint: string;
  own?: number | null; usual: number; min: number; max: number;
  /** The element whose size the edge changes. */
  target: (handle: HTMLElement) => HTMLElement | null | undefined;
  /** Shows a size without storing it. Without a value the usual size applies. */
  paint: (handle: HTMLElement, value?: number) => void;
  onChange: (value: number | null) => void;
}) {
  const [seen, setSeen] = useState<number>();
  const drag = useRef<{ pointerId: number; at: number; from: number; to?: number } | null>(null);
  const upright = edge !== 'bottom', sign = edge === 'left' ? -1 : 1;
  const [grow, shrink] = edge === 'left' ? ['ArrowLeft', 'ArrowRight'] : edge === 'right' ? ['ArrowRight', 'ArrowLeft'] : ['ArrowDown', 'ArrowUp'];
  const within = (value: number) => Math.min(max, Math.max(min, Math.round(value)));
  const measure = (handle: HTMLElement) => {
    const box = target(handle)?.getBoundingClientRect();
    return Math.round((upright ? box?.width : box?.height) || own || usual);
  };
  const at = (event: { clientX: number; clientY: number }) => upright ? event.clientX : event.clientY;
  function abandon(handle: HTMLElement) {
    if (!drag.current) return;
    drag.current = null;
    // React only writes a size that has changed, so an abandoned drag has to put the old one back itself.
    paint(handle, own ?? undefined);
  }
  const now = own ?? seen ?? usual;
  return <div className={`size-handle is-${edge} ${className}`.trimEnd()} role="separator" aria-orientation={upright ? 'vertical' : 'horizontal'} tabIndex={0}
    aria-label={label} aria-description={hint} title={hint}
    aria-valuemin={min} aria-valuemax={max} aria-valuenow={now} aria-valuetext={`${now} px`}
    onFocus={event => setSeen(measure(event.currentTarget))} onDoubleClick={() => onChange(null)}
    onKeyDown={event => {
      if (event.key === 'Escape' && drag.current) { event.preventDefault(); event.stopPropagation(); abandon(event.currentTarget); return; }
      if (event.altKey || event.ctrlKey || event.metaKey) return;
      const next = event.key === grow ? measure(event.currentTarget) + STEP : event.key === shrink ? measure(event.currentTarget) - STEP
        : event.key === 'Home' ? min : event.key === 'End' ? max
          : event.key === 'Delete' || event.key === 'Backspace' ? null : undefined;
      if (next === undefined) return;
      event.preventDefault();
      onChange(next === null ? null : within(next));
    }}
    onPointerDown={event => {
      if (event.button !== 0 || event.isPrimary === false) return;
      event.currentTarget.setPointerCapture(event.pointerId);
      drag.current = { pointerId: event.pointerId, at: at(event), from: measure(event.currentTarget) };
    }}
    onPointerMove={event => {
      const current = drag.current;
      if (current?.pointerId !== event.pointerId || (current.to === undefined && Math.abs(at(event) - current.at) < 3)) return;
      current.to = within(current.from + sign * (at(event) - current.at));
      paint(event.currentTarget, current.to);
    }}
    onPointerUp={event => {
      const current = drag.current;
      if (current?.pointerId !== event.pointerId) return;
      drag.current = null;
      if (current.to !== undefined) onChange(current.to);
    }}
    onPointerCancel={event => abandon(event.currentTarget)} onLostPointerCapture={event => abandon(event.currentTarget)} />;
}
