import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { graphWheel } from './graph-wheel';
import { zoomAtlas, type AtlasView } from './knowledge-atlas';
import { reducedMotion } from './motion';

interface Room { width: number; height: number }

/** Which part of a map is in sight. `fit` shows all of it, and a new `shape` returns to that. */
export function useAtlasViewport(fit: (room: Room) => AtlasView, shape: string) {
  const surface = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState<Room>({ width: 720, height: 520 });
  const [view, setView] = useState<AtlasView>(() => fit(room));
  const travel = useRef(0), wheel = useRef<ReturnType<typeof graphWheel> | null>(null);
  /** Someone moved the map. From then on only an explicit action changes the section. */
  const moved = useRef(false);
  const latest = useRef({ view, room, fit });
  latest.current = { view, room, fit };

  function go(target: AtlasView) {
    cancelAnimationFrame(travel.current);
    wheel.current?.cancel();
    const start = latest.current.view, began = performance.now();
    if (reducedMotion() || typeof requestAnimationFrame === 'undefined') { setView(target); return; }
    const step = (now: number) => {
      const part = Math.min(1, Math.max(0, now - began) / 230), eased = 1 - (1 - part) ** 3;
      // Zooming by equal factors looks steady, and the centre follows the same curve.
      const zoom = start.zoom * (target.zoom / start.zoom) ** eased;
      const share = target.zoom === start.zoom ? eased : (zoom - start.zoom) / (target.zoom - start.zoom);
      setView(part === 1 ? target : { zoom, x: start.x + (target.x - start.x) * share, y: start.y + (target.y - start.y) * share });
      if (part < 1) travel.current = requestAnimationFrame(step);
    };
    travel.current = requestAnimationFrame(step);
  }
  const showAll = () => { moved.current = false; go(latest.current.fit(latest.current.room)); };
  /** Brings a place into sight, but only when it is not there yet. `near` also comes closer when it is far away. */
  function showPlace(place: { x: number; y: number }, near = false) {
    const { room: size, view: now } = latest.current;
    const zoom = Math.max(now.zoom, .8), x = place.x * now.zoom + now.x, y = place.y * now.zoom + now.y;
    if (!(near && now.zoom < .8) && x > 40 && x < size.width - 40 && y > 40 && y < size.height - 40) return;
    moved.current = true;
    go({ zoom, x: size.width / 2 - place.x * zoom, y: size.height / 2 - place.y * zoom });
  }
  const zoomBy = (factor: number) => { moved.current = true; go(zoomAtlas(latest.current.view, factor, { x: latest.current.room.width / 2, y: latest.current.room.height / 2 })); };

  useLayoutEffect(() => {
    const element = surface.current;
    if (!element) return;
    const measure = () => {
      const { width, height } = element.getBoundingClientRect();
      if (width && height) setRoom(old => old.width === width && old.height === height ? old : { width, height });
    };
    measure();
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    observer?.observe(element);
    const scroll = graphWheel(element, (factor, pointer) => {
      const box = element.getBoundingClientRect();
      cancelAnimationFrame(travel.current); moved.current = true;
      setView(old => zoomAtlas(old, factor, { x: pointer.x - box.left, y: pointer.y - box.top }));
    });
    wheel.current = scroll;
    return () => { observer?.disconnect(); scroll.dispose(); cancelAnimationFrame(travel.current); };
  }, []);
  // A new size keeps the whole map in sight without a movement of its own.
  useLayoutEffect(() => { if (!moved.current) { cancelAnimationFrame(travel.current); setView(latest.current.fit(room)); } }, [room]);
  const shown = useRef(shape);
  useEffect(() => { if (shown.current !== shape) { shown.current = shape; showAll(); } }, [shape]);

  return { surface, room, view, setView, travel, moved, go, showAll, showPlace, zoomBy };
}
