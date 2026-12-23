import { useEffect, type RefObject } from 'react';

/** Leaving a field folds its list away and moves what is below. The button that was pressed keeps its click. */
export function useHeldPress(field: RefObject<HTMLElement | null>, unfolded: boolean): void {
  useEffect(() => {
    if (!unfolded) return;
    const hold = (event: PointerEvent) => {
      if (event.target instanceof Element && !field.current?.contains(event.target)) event.target.closest('button')?.setPointerCapture?.(event.pointerId);
    };
    document.addEventListener('pointerdown', hold, true);
    return () => document.removeEventListener('pointerdown', hold, true);
  }, [field, unfolded]);
}
