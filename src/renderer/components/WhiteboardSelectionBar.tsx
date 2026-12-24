import { useLayoutEffect, useRef, type ReactNode } from 'react';
import { X } from 'lucide-react';
import { useNodesStore, useViewportStore } from '@xyflow/react';
import { selectionBarPosition, type SurfaceBox } from '../whiteboard-surface';
import { useWorkspaceText } from '../workspace-language';
import { useWhiteboardHints } from './whiteboard-tool-language';

/** Actions for the marked elements, beside them at every zoom. Must be rendered inside ReactFlow. */
export function WhiteboardSelectionBar({ ids = [], box, count = 0, label, children, onClear }: {
  ids?: readonly string[];
  /** A marked shape React Flow does not know as a node, in canvas coordinates. */
  box?: SurfaceBox;
  count?: number;
  label: string;
  children?: ReactNode;
  onClear: () => void;
}) {
  const tx = useWorkspaceText();
  const hints = useWhiteboardHints();
  const bar = useRef<HTMLDivElement>(null);
  const covered = useRef<number>(undefined);
  // Strings keep a pan of the canvas from re-rendering for unrelated nodes. Empty while a box is dragged or unmeasured.
  const bounds = useNodesStore(({ nodeLookup }) => {
    let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
    for (const id of ids) {
      const node = nodeLookup.get(id);
      if (!node?.measured.width || !node.measured.height || node.dragging) return '';
      const { x, y } = node.internals.positionAbsolute;
      left = Math.min(left, x); top = Math.min(top, y);
      right = Math.max(right, x + node.measured.width); bottom = Math.max(bottom, y + node.measured.height);
    }
    return ids.length ? [left, top, right - left, bottom - top].join(' ') : '';
  });
  const view = useViewportStore(state => [...state.transform, state.width, state.height].join(' '));

  function place() {
    const element = bar.current;
    if (!element) return;
    const [x = 0, y = 0, width = 0, height = 0] = box ? [box.x, box.y, box.width, box.height] : bounds.split(' ').map(Number);
    const [left = 0, top = 0, zoom = 1, canvasWidth = 0, canvasHeight = 0] = view.split(' ').map(Number);
    covered.current ??= parseFloat(getComputedStyle(element).getPropertyValue('--sketch-rail')) || 0;
    const marked = { x: x * zoom + left, y: y * zoom + top, width: width * zoom, height: height * zoom };
    const position = (box || bounds) && selectionBarPosition(marked,
      { width: element.offsetWidth, height: element.offsetHeight }, { width: canvasWidth, height: canvasHeight }, covered.current);
    element.style.visibility = position ? '' : 'hidden';
    element.style.opacity = position ? '' : '0';
    if (position) element.style.transform = `translate(${Math.round(position.x)}px, ${Math.round(position.y)}px)`;
  }
  const latest = useRef(place);
  useLayoutEffect(() => { latest.current = place; place(); });
  // A question such as "remove for everyone?" changes the width without rendering this component.
  useLayoutEffect(() => {
    if (!bar.current || typeof ResizeObserver === 'undefined') return;
    const sizes = new ResizeObserver(() => latest.current());
    sizes.observe(bar.current);
    return () => sizes.disconnect();
  }, []);

  return <div ref={bar} className="wb-selection-bar nopan nodrag nowheel" role="group" aria-label={label}
    onKeyDown={event => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      event.preventDefault(); event.stopPropagation(); onClear();
    }}>
    {count > 1 && <strong>{hints.selected}: {count}</strong>}
    {children}
    <button type="button" className="wb-selection-clear" onClick={onClear} aria-label={tx('Auswahl aufheben')}
      title={tx('Auswahl aufheben') + ' (Esc)'}><X size={17} aria-hidden="true" /></button>
  </div>;
}
