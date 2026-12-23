import type { ChatSketch } from '../shared/chat-sketch';
import type { WhiteboardChange } from '../shared/whiteboard-changes';
import { whiteboardColumnNodeSize } from '../shared/whiteboard-geometry';

/** A drawing on its way from the chat to the whiteboard. */
export interface SketchRequest { projectId: string; title: string; body: string; sketch: ChatSketch; onSaved?: () => void;
  /** The team answer it stands below. */ replyId?: string;
  /** Whoever wrote it had read card descriptions. */ describes?: boolean }
type Size = { x: number; y: number; width?: number | null; height?: number | null };
type Place = { step: number; lane: number };

const START = 40, ROOM = 100, HEADING = 170;
/** From one box to the next, with space for an arrow and its label. */
const ACROSS = 340, DOWN = 200;
const LOOSE_COLUMNS = 4;
/** Half a box plus some air, measured in steps and lanes. */
const NEAR = .36;

/** Every box stands after the ones that lead to it. A line that closes a circle does not count. */
function stepsOf({ boxes, lines }: ChatSketch): number[] {
  const steps = boxes.map(() => 0), state = boxes.map(() => 'new' as 'new' | 'open' | 'done');
  const order: number[] = [], forward: ChatSketch['lines'] = [];
  const visit = (box: number) => {
    state[box] = 'open';
    for (const line of lines) if (line.from === box && state[line.to] !== 'open') {
      forward.push(line);
      if (state[line.to] === 'new') visit(line.to);
    }
    state[box] = 'done';
    order.unshift(box);
  };
  boxes.forEach((_, box) => { if (state[box] === 'new') visit(box); });
  for (const box of order) for (const { from, to } of forward) if (from === box) steps[to] = Math.max(steps[to]!, steps[box]! + 1);
  return steps;
}

function runsThrough(from: Place, to: Place, box: Place): boolean {
  let enter = 0, leave = 1;
  for (const axis of ['step', 'lane'] as const) {
    const length = to[axis] - from[axis], ahead = box[axis] - from[axis];
    if (!length) { if (Math.abs(ahead) >= NEAR) return false; continue; }
    const [first, last] = [(ahead - NEAR) / length, (ahead + NEAR) / length].sort((a, b) => a - b) as [number, number];
    enter = Math.max(enter, first); leave = Math.min(leave, last);
  }
  return enter < leave;
}

/** Moves boxes sideways, as little as possible, until no line runs through a box in between. */
function clearLines(places: Place[], { lines }: ChatSketch, joined: ReadonlySet<number>) {
  const covered = () => lines.reduce((sum, { from, to }) => sum + [...joined]
    .filter(box => box !== from && box !== to && runsThrough(places[from]!, places[to]!, places[box]!)).length, 0);
  const widest = Math.max(...[...joined].map(box => places[box]!.lane)) + 1;
  let left = covered();
  for (let round = 0; left && round < 4; round++) for (const box of joined) {
    if (!left) break;
    const place = places[box]!, start = place.lane;
    let best = start;
    const others = [...joined].filter(other => other !== box && places[other]!.step === place.step).map(other => places[other]!.lane);
    const free = Array.from({ length: (widest + 1) * 2 + 1 }, (_, i) => i / 2 - 1).filter(lane => others.every(other => Math.abs(other - lane) >= 1));
    for (const lane of free.sort((a, b) => Math.abs(a - start) - Math.abs(b - start))) {
      place.lane = lane;
      const now = covered();
      if (now < left) { left = now; best = lane; }
    }
    place.lane = best;
  }
  const edge = Math.min(...[...joined].map(box => places[box]!.lane));
  for (const box of joined) places[box]!.lane -= edge;
}

function placesOf(sketch: ChatSketch): Place[] {
  const joined = new Set(sketch.lines.flatMap(({ from, to }) => [from, to]));
  const steps = stepsOf(sketch);
  const rows = new Map<number, number[]>();
  const loose: number[] = [];
  sketch.boxes.forEach((_, box) => { if (joined.has(box)) rows.set(steps[box]!, [...rows.get(steps[box]!) ?? [], box]); else loose.push(box); });
  const widest = Math.max(0, ...[...rows.values()].map(row => row.length));
  const places: Place[] = [];
  for (const [step, row] of rows) row.forEach((box, lane) => { places[box] = { step, lane: lane + (widest - row.length) / 2 }; });
  if (joined.size) clearLines(places, sketch, joined);
  loose.forEach((box, i) => { places[box] = { step: rows.size + Math.floor(i / LOOSE_COLUMNS), lane: i % LOOSE_COLUMNS }; });
  return places;
}

/** The drawing below one answer always has the same boxes, so that a second look finds them on the whiteboard. */
const boxId = (replyId: string | undefined, box: number) => replyId === undefined ? crypto.randomUUID()
  : replyId.slice(0, -12) + ((parseInt(replyId.slice(-12), 16) + box + 2) % 2 ** 48).toString(16).padStart(12, '0');
export const sketchBoxIds = ({ replyId, sketch }: Pick<SketchRequest, 'replyId' | 'sketch'>) =>
  replyId === undefined ? [] : [-1, ...sketch.boxes.keys()].map(box => boxId(replyId, box));

/** New boxes below everything that is saved, with the title of the drawing above them. Nothing is saved here. */
export function sketchChanges({ title, body, sketch, replyId }: Pick<SketchRequest, 'title' | 'body' | 'sketch' | 'replyId'>, board: { nodes: readonly Size[]; sections?: readonly Size[] }): WhiteboardChange[] {
  const saved = [...board.nodes, ...board.sections ?? []];
  const left = saved.length ? Math.min(...saved.map(item => item.x)) : START;
  const top = saved.length ? Math.max(...saved.map(item => item.y + whiteboardColumnNodeSize(item).height)) + ROOM : START;
  const places = placesOf(sketch);
  const far = { step: Math.max(...places.map(place => place.step)), lane: Math.max(...places.map(place => place.lane)) };
  // Downwards or to the right, whatever fits a screen better.
  const extent = (across: number, down: number) => Math.max(across * ACROSS / 1.6, down * DOWN);
  const down = extent(far.lane, far.step) <= extent(far.step, far.lane);
  const ids = sketch.boxes.map((_, box) => boxId(replyId, box));
  return [
    { kind: 'create-node', id: boxId(replyId, -1), title: title.trim().slice(0, 120), description: body.trim().slice(0, 2_000), x: left, y: top, shape: 'text' },
    ...sketch.boxes.map(({ title, text, shape }, box): WhiteboardChange => {
      const { step, lane } = places[box]!;
      return { kind: 'create-node', id: ids[box]!, title, description: text, shape,
        x: Math.round(left + (down ? lane : step) * ACROSS), y: Math.round(top + HEADING + (down ? step : lane) * DOWN) };
    }),
    ...sketch.lines.map(({ from, to, label }): WhiteboardChange => ({ kind: 'create-edge', id: crypto.randomUUID(), sourceId: ids[from]!, targetId: ids[to]!, label, endMarker: 'arrow' })),
  ];
}
