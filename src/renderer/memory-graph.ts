import type { MemoryNote } from '../shared/types';
import { linkedIdsForBody, wikiLinkResolver } from '../shared/memory-links';
export { linkedIdsForBody } from '../shared/memory-links';

export interface GraphNode { id: string; title: string; x: number; y: number }
export interface GraphEdge { from: string; to: string }

export interface GraphScope { notes: MemoryNote[]; edges: GraphEdge[]; hiddenCount: number; focused: boolean }

export interface GraphViewport { x: number; y: number; width: number; height: number }
export const DEFAULT_GRAPH_VIEWPORT: Readonly<GraphViewport> = { x: 0, y: 0, width: 640, height: 400 };

/** Zoom around a point in the visible area, keeping a portion of the original graph reachable. */
export function zoomGraphViewport(viewport: GraphViewport, factor: number, anchorX = .5, anchorY = .5): GraphViewport {
  const width = Math.max(160, Math.min(960, viewport.width * factor));
  const height = width * DEFAULT_GRAPH_VIEWPORT.height / DEFAULT_GRAPH_VIEWPORT.width;
  return panGraphViewport({
    x: viewport.x + (viewport.width - width) * anchorX,
    y: viewport.y + (viewport.height - height) * anchorY,
    width,
    height,
  }, 0, 0);
}

export function panGraphViewport(viewport: GraphViewport, dx: number, dy: number): GraphViewport {
  return {
    ...viewport,
    x: Math.max(80 - viewport.width, Math.min(DEFAULT_GRAPH_VIEWPORT.width - 80, viewport.x + dx)),
    y: Math.max(50 - viewport.height, Math.min(DEFAULT_GRAPH_VIEWPORT.height - 50, viewport.y + dy)),
  };
}

/** Show only stored notes and real references. The focused scope never invents a link. */
export function graphScope(notes: readonly MemoryNote[], selectedId: string | null, mode: 'focus' | 'all',
  allEdges: readonly GraphEdge[] = noteEdges(notes)): GraphScope {
  const selected = mode === 'focus' ? notes.find((note) => note.id === selectedId) : undefined;
  const connected = selected
    ? new Set([selected.id, ...allEdges.filter((edge) => edge.from === selected.id || edge.to === selected.id).flatMap((edge) => [edge.from, edge.to])])
    : null;
  const candidates = selected && connected
    ? [selected, ...notes.filter((note) => note.id !== selected.id && connected.has(note.id))]
    : [...notes];
  const scoped = candidates.slice(0, selected ? 24 : 50);
  if (!selected && selectedId && !scoped.some((note) => note.id === selectedId)) {
    const active = notes.find((note) => note.id === selectedId);
    if (active) scoped[scoped.length - 1] = active;
  }
  const ids = new Set(scoped.map((note) => note.id));
  return {
    notes: scoped,
    edges: allEdges.filter((edge) => ids.has(edge.from) && ids.has(edge.to)),
    hiddenCount: candidates.length - scoped.length,
    focused: Boolean(selected),
  };
}

/** Center the selected note; place direct neighbours in two legible rings. */
export function layoutFocusedNotes(notes: readonly MemoryNote[], width = 640, height = 400): GraphNode[] {
  if (!notes.length) return [];
  const centerX = width / 2;
  const centerY = height / 2;
  return notes.map((note, index) => {
    if (index === 0) return { id: note.id, title: note.title, x: centerX, y: centerY };
    const ring = index <= 10 ? 0 : 1;
    const ringIndex = ring === 0 ? index - 1 : index - 11;
    const ringCount = ring === 0 ? Math.min(notes.length - 1, 10) : notes.length - 11;
    const angle = -Math.PI / 2 + (ringIndex / Math.max(ringCount, 1)) * Math.PI * 2 + (ring ? .16 : 0);
    const radius = notes.length <= 11 ? 145 : ring ? 165 : 103;
    return { id: note.id, title: note.title, x: centerX + Math.cos(angle) * radius, y: centerY + Math.sin(angle) * radius };
  });
}

/** Deterministic force layout: actual links pull together; other nodes make room. */
export function layoutNetworkNotes(notes: readonly MemoryNote[], edges: readonly GraphEdge[], width = 640, height = 400): GraphNode[] {
  const points = layoutNotes(notes, width, height);
  if (points.length < 3) return points;
  const indexById = new Map(points.map((node, index) => [node.id, index]));
  for (let step = 0; step < 100; step++) {
    const forces = points.map((point) => ({ x: (width / 2 - point.x) * .018, y: (height / 2 - point.y) * .02 }));
    for (let left = 0; left < points.length; left++) for (let right = left + 1; right < points.length; right++) {
      const dx = points[left]!.x - points[right]!.x;
      const dy = points[left]!.y - points[right]!.y;
      const distanceSquared = Math.max(64, dx * dx + dy * dy);
      const force = 235 / distanceSquared;
      forces[left]!.x += dx * force; forces[left]!.y += dy * force;
      forces[right]!.x -= dx * force; forces[right]!.y -= dy * force;
    }
    for (const edge of edges) {
      const from = indexById.get(edge.from); const to = indexById.get(edge.to);
      if (from === undefined || to === undefined) continue;
      const dx = points[to]!.x - points[from]!.x;
      const dy = points[to]!.y - points[from]!.y;
      const distance = Math.max(1, Math.hypot(dx, dy));
      const force = (distance - 78) * .045;
      forces[from]!.x += dx / distance * force; forces[from]!.y += dy / distance * force;
      forces[to]!.x -= dx / distance * force; forces[to]!.y -= dy / distance * force;
    }
    for (let index = 0; index < points.length; index++) {
      points[index]!.x += Math.max(-5, Math.min(5, forces[index]!.x));
      points[index]!.y += Math.max(-5, Math.min(5, forces[index]!.y));
    }
  }
  // Fit the completed layout once. Clipping each step piles unrelated nodes up along the edges.
  for (const axis of ['x', 'y'] as const) {
    const extent = axis === 'x' ? width : height;
    const padding = axis === 'x' ? 76 : 53;
    const values = points.map((point) => point[axis]);
    const lo = Math.min(...values), hi = Math.max(...values);
    const scale = Math.min(1.7, Math.max(1, extent - 2 * padding) / Math.max(1, hi - lo));
    for (const point of points) point[axis] = extent / 2 + (point[axis] - (lo + hi) / 2) * scale;
  }
  return points;
}

/** Resolve wiki markup afresh. Only separately verified direct links can coexist with it:
 * older clients also cached IDs for code examples and ambiguous titles. */
export function noteEdges(notes: readonly MemoryNote[]): GraphEdge[] {
  const byId = new Map(notes.map((note) => [note.id, note]));
  const projects = new Map<string, MemoryNote[]>();
  for (const note of notes) {
    const group = projects.get(note.projectId) ?? [];
    group.push(note);
    projects.set(note.projectId, group);
  }
  const resolvers = new Map([...projects].map(([id, group]) => [id, wikiLinkResolver(group)]));
  const edges: GraphEdge[] = [];
  for (const note of notes) {
    const targets = new Set(note.body.includes('[[')
      ? linkedIdsForBody(note.body, resolvers.get(note.projectId)!)
      : note.links);
    for (const id of note.directNoteIds ?? []) targets.add(id);
    for (const target of targets) {
      if (target !== note.id && byId.get(target)?.projectId === note.projectId) edges.push({ from: note.id, to: target });
    }
  }
  return edges;
}

/** Stable layout gives the graph a useful shape without a heavy graph package. */
export function layoutNotes(notes: readonly MemoryNote[], width = 640, height = 400): GraphNode[] {
  const centerX = width / 2;
  const centerY = height / 2;
  if (notes.length === 1) return [{ id: notes[0]!.id, title: notes[0]!.title, x: centerX, y: centerY }];
  const radius = Math.max(72, Math.min(width, height) * 0.35);
  return notes.map((note, index) => {
    const angle = -Math.PI / 2 + (index / Math.max(notes.length, 1)) * Math.PI * 2;
    return { id: note.id, title: note.title, x: centerX + Math.cos(angle) * radius, y: centerY + Math.sin(angle) * radius };
  });
}

export function backlinks(notes: readonly MemoryNote[], targetId: string): MemoryNote[] {
  const sourceIds = new Set(noteEdges(notes).filter((edge) => edge.to === targetId).map((edge) => edge.from));
  return notes.filter((note) => sourceIds.has(note.id));
}
