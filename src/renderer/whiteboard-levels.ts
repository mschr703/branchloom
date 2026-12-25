import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react';
import type { Edge, Node, ReactFlowInstance, Viewport } from '@xyflow/react';
import type { WhiteboardFreeLine, WhiteboardNode, WhiteboardSnapshot } from '../shared/types';
import { whiteboardPath } from '../shared/whiteboard-levels';
import { whiteboardFit, whiteboardFocus } from './components/WhiteboardShortcuts';
import { reducedMotion } from './motion';
import './whiteboard-levels.css';

/** What the person saw and had marked when they left a level. */
type Place = { view: Viewport; selected: string | null };
type Way = 'in' | 'out' | 'across';
type Move = { way: Way; /** The box between the two levels. */ door?: string; origin?: string; focus?: string };
type Canvas = RefObject<HTMLElement | null>;
type Flow = RefObject<ReactFlowInstance<Node, Edge> | null>;

const CHANGE_MS = 220;
/** A canvas that never reports its boxes must not stay hidden. */
const HIDDEN_MS = 600;

const boxOf = (canvas: Canvas, id: string) => [...canvas.current?.querySelectorAll<HTMLElement>('.react-flow__node') ?? []].find(box => box.dataset.id === id);

/** The middle of a box as a point on the canvas, so the change seems to go through it. */
function originOf(canvas: Canvas, id: string | undefined) {
  const area = canvas.current?.querySelector('.react-flow__renderer')?.getBoundingClientRect();
  const box = id && boxOf(canvas, id)?.getBoundingClientRect();
  if (!area?.width || !area.height || !box) return undefined;
  const percent = (at: number, size: number) => Math.round(Math.min(1, Math.max(0, at / size)) * 100) + '%';
  return percent(box.left + box.width / 2 - area.left, area.width) + ' ' + percent(box.top + box.height / 2 - area.top, area.height);
}

/** Whether a dragged box is held over the names of the levels. They lie outside the canvas, so only the point can tell. */
export function heldOverPath(event: unknown): boolean {
  const mouse = event as { clientX?: number; clientY?: number; changedTouches?: TouchList } | null;
  const { clientX, clientY } = mouse?.changedTouches?.[0] ?? mouse ?? {};
  return typeof clientX === 'number' && typeof clientY === 'number' && Boolean(document.elementFromPoint?.(clientX, clientY)?.closest('.wb-path-head'));
}

/** The levels where an undone or repeated step changed something, and that can be shown now. */
export function changedLevels(before: WhiteboardSnapshot & { lines: readonly WhiteboardFreeLine[] },
  after: WhiteboardSnapshot & { lines: readonly WhiteboardFreeLine[] }): Array<string | null> {
  const flat = (whole: typeof before) => {
    const levels = new Map(whole.nodes.map(node => [node.id, node.boardId ?? null]));
    return new Map([...whole.nodes, ...whole.sections ?? [], ...whole.lines].map(item => [item.id, { at: item.updatedAt, level: item.boardId ?? null }])
      .concat(whole.edges.map(edge => [edge.id, { at: edge.updatedAt, level: levels.get(edge.sourceId) ?? null }])) as Array<[string, { at: string; level: string | null }]>);
  };
  const [old, now] = [flat(before), flat(after)];
  const known = (level: string | null) => level === null || (old.has(level) && now.has(level));
  const levels = new Set<string | null>();
  for (const id of new Set([...old.keys(), ...now.keys()])) {
    const [a, b] = [old.get(id), now.get(id)];
    if (a?.at === b?.at && a?.level === b?.level) continue;
    for (const item of [b, a]) if (item && known(item.level)) levels.add(item.level);
  }
  return [...levels];
}

/** When the open level is gone, the nearest level above it takes its place. */
function nearestLevel(trail: readonly string[], nodes: readonly WhiteboardNode[]): WhiteboardNode[] {
  for (let depth = trail.length; depth--;) {
    const path = whiteboardPath(nodes, trail[depth]);
    if (path.length) return path;
  }
  return [];
}

/** The level of the first of these items that a Whiteboard holds. */
export function levelOf(whole: Omit<WhiteboardSnapshot, 'lines'>, ids: ReadonlySet<string>): string | null | undefined {
  const ends = new Set(whole.edges.filter(edge => ids.has(edge.id)).map(edge => edge.sourceId));
  const item = [...whole.nodes, ...whole.sections ?? []].find(({ id }) => ids.has(id) || ends.has(id));
  return item && (item.boardId ?? null);
}

/** Which level of the Whiteboard is open, and what every visited level looked like. */
export function useWhiteboardLevels({ nodes, loaded, canvas, flow }: { nodes: readonly WhiteboardNode[]; loaded: boolean; canvas: Canvas; flow: Flow }) {
  const [trail, setTrail] = useState<readonly string[]>([]);
  /** The same between two renderings, for a read that answers meanwhile. */
  const wanted = useRef(trail);
  const go = useCallback((ids: readonly string[]) => { wanted.current = ids; setTrail(ids); }, []);
  const nearest = useCallback((all: readonly WhiteboardNode[]) => nearestLevel(wanted.current, all), []);
  const path = useMemo(() => nearestLevel(trail, nodes), [trail, nodes]);
  const boardId = path.at(-1)?.id ?? null;
  const ids = path.map(node => node.id);
  const open = useRef(ids);
  open.current = ids;
  useEffect(() => { if (loaded && ids.join() !== trail.join()) go(ids); });

  const places = useRef(new Map<string | null, Place>());
  const seen = useRef(new Set<string | null>());
  const move = useRef<Move | null>(null);

  /** Opens a level and returns the box to mark there. */
  const show = useCallback((next: string | null, { selected, focus, all }: { selected: string | null; focus?: string; all: readonly WhiteboardNode[] }) => {
    const from = open.current;
    const to = whiteboardPath(all, next).map(node => node.id);
    const target = to.at(-1) ?? null;
    if (target === (from.at(-1) ?? null)) return selected;
    const way: Way = from.every((id, depth) => to[depth] === id) ? 'in' : to.every((id, depth) => from[depth] === id) ? 'out' : 'across';
    const door = way === 'in' ? to[from.length] : way === 'out' ? from[to.length] : undefined;
    const here = from.at(-1) ?? null;
    const view = flow.current?.getViewport?.();
    if (view && seen.current.has(here)) places.current.set(here, { view, selected: way === 'in' && door ? door : selected });
    move.current = { way, door, focus, origin: way === 'in' ? originOf(canvas, door) : undefined };
    go(to);
    if (focus) return null;
    return [places.current.get(target)?.selected, way === 'out' ? door : null]
      .find(id => id && all.some(node => node.id === id && (node.boardId ?? null) === target)) ?? null;
  }, [canvas, flow, go]);

  const reset = useCallback(() => { go([]); places.current.clear(); seen.current.clear(); move.current = null; }, [go]);
  /** The level that was opened last, also between two renderings. */
  const at = useCallback(() => wanted.current.at(-1) ?? null, []);
  return { boardId, path, nearest, at, show, reset, places, seen, move };
}

/** Sets the camera of a level that was just opened and shows where it lies: into a box, or back out of it. */
export function useLevelArrival({ levels, canvas, flow, ready, ids, lines }: {
  levels: ReturnType<typeof useWhiteboardLevels>; canvas: Canvas; flow: Flow;
  /** The canvas holds the boxes of the open level. */
  ready: boolean; ids: readonly string[]; lines: readonly WhiteboardFreeLine[];
}) {
  const { boardId, places, seen, move } = levels;
  const shown = useRef(boardId);
  const [arriving, setArriving] = useState(0);
  const lastLines = useRef(lines);
  lastLines.current = lines;

  // Before the browser paints, so that the new boxes never appear at the old zoom.
  useLayoutEffect(() => {
    if (shown.current === boardId) return;
    shown.current = boardId;
    move.current ??= { way: 'out' };
    canvas.current?.setAttribute('data-level-change', '');
    // A remembered place needs no measured boxes. A slow window would otherwise show the wrong one first.
    const place = places.current.get(boardId);
    if (place && !move.current.focus) void flow.current?.setViewport?.(place.view);
    setArriving(turn => turn + 1);
  }, [boardId, canvas, flow, move, places]);

  useEffect(() => {
    if (!arriving) return;
    const timer = setTimeout(() => canvas.current?.removeAttribute('data-level-change'), HIDDEN_MS);
    return () => clearTimeout(timer);
  }, [arriving, canvas]);

  const key = ids.join();
  useEffect(() => {
    const going = move.current;
    const api = flow.current;
    if (!arriving || !ready || !going || !api) return;
    let live = true, frame = 0, tries = 0;

    async function look() {
      const place = places.current.get(boardId);
      const line = lastLines.current[0];
      if (going!.focus) await api!.fitView({ nodes: [{ id: going!.focus }], ...whiteboardFocus, duration: 0 });
      else if (place) await api!.setViewport?.(place.view);
      else if (ids.length) await api!.fitView({ ...whiteboardFit, duration: 0 });
      else if (line) await api!.setCenter?.((line.x1 + line.x2) / 2, (line.y1 + line.y2) / 2, { zoom: 1, duration: 0 });
      else await api!.setViewport?.({ x: 0, y: 0, zoom: 1 });
    }
    function reveal() {
      if (!live) return;
      move.current = null;
      seen.current.add(boardId);
      const surface = canvas.current;
      const layer = surface?.querySelector('.react-flow__renderer');
      const origin = going!.origin ?? originOf(canvas, going!.door) ?? '50% 50%';
      surface?.removeAttribute('data-level-change');
      if (!reducedMotion()) layer?.animate?.([
        { opacity: 0, transformOrigin: origin, transform: going!.way === 'in' ? 'scale(.9)' : going!.way === 'out' ? 'scale(1.08)' : 'none' },
        { opacity: 1, transformOrigin: origin, transform: 'none' },
      ], { duration: CHANGE_MS, easing: 'cubic-bezier(.2,.7,.3,1)' });
      // The button that was pressed is often gone. Keep the keyboard on the canvas instead of losing it.
      if (document.activeElement && document.activeElement !== document.body) return;
      (surface?.querySelector<HTMLElement>('.react-flow__node.selected') ?? surface)?.focus({ preventScroll: true });
    }
    // Lines are drawn from the measured boxes, so nothing is scaled before every size is known.
    function settle() {
      if (tries++ < 20 && api!.getInternalNode && ids.some(id => !api!.getInternalNode(id)?.measured?.width)) {
        frame = requestAnimationFrame(settle);
        return;
      }
      void look().catch(() => undefined).then(reveal);
    }
    frame = requestAnimationFrame(settle);
    return () => { live = false; cancelAnimationFrame(frame); };
    // The ids are compared by value. A new selection rebuilds the boxes and must not start over.
  }, [arriving, ready, key, boardId, canvas, flow, move, places, seen]);
}
