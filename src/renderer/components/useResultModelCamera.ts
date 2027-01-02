import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';

export interface ModelView {
  yaw: number; pitch: number; zoom: number; x: number; y: number; wire: boolean;
}

// Reserve a little extra headroom for the larger touch controls.
export const cameraSpan = (width: number) => width <= 620 ? 6.4 : 5.68;

const home: ModelView = { yaw: .56, pitch: .217, zoom: 1, x: 0, y: 0, wire: false };
const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n));
type Point = { x: number; y: number; pan: boolean };
type Drag = PointerEvent<HTMLCanvasElement>;

export function useResultModelCamera(active: boolean, modelId: string, retry: number, expanded: boolean, frontYaw = 0) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const pointers = useRef(new Map<number, Point>());
  const initial = { ...home, yaw: home.yaw + frontYaw };
  const [view, setView] = useState(initial);
  const zoom = (factor: number) => setView(v => ({ ...v, zoom: clamp(v.zoom * factor, .42, 4) }));
  const rotate = (yaw: number, pitch: number) =>
    setView(v => ({ ...v, yaw: v.yaw + yaw, pitch: clamp(v.pitch + pitch, -1.47, 1.47) }));
  const pan = (x: number, y: number) => {
    const node = canvas.current!;
    const span = cameraSpan(node.clientWidth) / Math.max(1, Math.min(node.clientWidth, node.clientHeight));
    setView(v => ({ ...v, x: v.x - x * span / v.zoom, y: v.y + y * span / v.zoom }));
  };
  const controls = {
    reset: () => setView(v => ({ ...initial, wire: v.wire })),
    front: () => setView(v => ({ ...home, yaw: frontYaw, pitch: 0, wire: v.wire })),
    wire: () => setView(v => ({ ...v, wire: !v.wire })),
    zoomIn: () => zoom(1.2), zoomOut: () => zoom(1 / 1.2),
  };
  useEffect(controls.reset, [modelId, frontYaw]);

  useEffect(() => {
    const node = canvas.current;
    if (!active || !node) return;
    function wheel(event: WheelEvent) {
      // Preserve page scrolling until the user deliberately enters the viewport.
      if (!expanded && document.activeElement !== node && !event.shiftKey) return;
      event.preventDefault();
      zoom(Math.exp(clamp(-event.deltaY * .0017, -.32, .32)));
    }
    node.addEventListener('wheel', wheel, { passive: false });
    return () => {
      node.removeEventListener('wheel', wheel);
      pointers.current.clear();
    };
  }, [active, retry, expanded, modelId]);

  function onKeyDown(event: KeyboardEvent<HTMLCanvasElement>) {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const { key } = event;
    switch (key) {
      case 'Home': case '0': controls.reset(); break;
      case '1': controls.front(); break;
      case 'w': case 'W': controls.wire(); break;
      case '+': case '=': controls.zoomIn(); break;
      case '-': controls.zoomOut(); break;
      case 'ArrowRight': case 'ArrowLeft': case 'ArrowUp': case 'ArrowDown': {
        const x = Number(key === 'ArrowRight') - Number(key === 'ArrowLeft');
        const y = Number(key === 'ArrowDown') - Number(key === 'ArrowUp');
        if (event.shiftKey) pan(24 * x, 24 * y);
        else rotate(.2 * x, -.16 * y);
        break;
      }
      default: return;
    }
    event.preventDefault();
    event.stopPropagation();
  }

  function onPointerDown(event: Drag) {
    if (pointers.current.size >= 2) return;
    event.currentTarget.focus({ preventScroll: true });
    event.currentTarget.setPointerCapture(event.pointerId);
    pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY, pan: event.shiftKey || event.button !== 0 });
  }
  function onPointerMove(event: Drag) {
    const pointer = pointers.current.get(event.pointerId);
    if (!pointer) return;
    const x = event.clientX - pointer.x, y = event.clientY - pointer.y;
    const other = [...pointers.current.values()].find(p => p !== pointer);
    if (other) {
      const before = Math.hypot(pointer.x - other.x, pointer.y - other.y);
      const after = Math.hypot(event.clientX - other.x, event.clientY - other.y);
      if (before && after) zoom(after / before);
      pan(x / 2, y / 2);
    } else if (pointer.pan || event.shiftKey) pan(x, y);
    else rotate(-x * .012, y * .01);
    pointer.x = event.clientX; pointer.y = event.clientY;
  }
  function release(event: Drag) { pointers.current.delete(event.pointerId); }
  return { view, controls, canvas, events: {
    onKeyDown, onPointerDown, onPointerMove, onPointerUp: release, onPointerCancel: release, onLostPointerCapture: release,
  } };
}
