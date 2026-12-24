type Size = { width: number; height: number };
export type SurfaceBox = Size & { x: number; y: number };

export type WhiteboardStatusPart = 'live' | 'connecting' | 'offline' | 'stale' | 'conflict' | 'pending';

/** One calm line for the shared board. A working connection alone does not make an outdated state current. */
export function whiteboardStatus({ connection, stale, conflicts, pending }: {
  connection: 'connecting' | 'live' | 'offline'; stale: boolean; conflicts: number; pending: number;
}): { tone: 'live' | 'connecting' | 'warning' | 'conflict'; parts: WhiteboardStatusPart[] } {
  const parts: WhiteboardStatusPart[] = connection !== 'live' ? [connection] : stale ? ['stale'] : [];
  if (conflicts) parts.push('conflict');
  if (pending) parts.push('pending');
  if (!parts.length) return { tone: 'live', parts: ['live'] };
  return { tone: conflicts ? 'conflict' : connection === 'offline' || (connection === 'live' && stale) ? 'warning' : 'connecting', parts };
}

const barEdge = 8;
const barGap = 10;

/** Place the actions beside the marked elements, in canvas pixels. `covered` is the strip under the tools on the left edge.
 * Null once the selection left the canvas. */
export function selectionBarPosition(box: SurfaceBox, bar: Size, canvas: Size, covered = 0): { x: number; y: number } | null {
  if (box.x + box.width < 0 || box.y + box.height < 0 || box.x > canvas.width || box.y > canvas.height) return null;
  const x = Math.max(covered || barEdge, Math.min(box.x + (box.width - bar.width) / 2, canvas.width - bar.width - barEdge));
  const above = box.y - bar.height - barGap;
  const below = box.y + box.height + barGap;
  if (above >= barEdge) return { x, y: above };
  return { x, y: below + bar.height + barEdge <= canvas.height ? below : barEdge };
}
