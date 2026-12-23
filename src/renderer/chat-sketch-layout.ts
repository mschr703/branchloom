import type { ChatSketch } from '../shared/chat-sketch';
import type { WhiteboardReference } from '../shared/types';
import type { WhiteboardChange } from '../shared/whiteboard-changes';
import { whiteboardColumnNodeSize } from '../shared/whiteboard-geometry';

/** A drawing on its way from the chat to the whiteboard. */
export interface SketchRequest { projectId: string; title: string; body: string; sketch: ChatSketch; onSaved?: () => void;
  /** The team answer it stands below. */ replyId?: string;
  /** Whoever wrote it had read card descriptions. */ describes?: boolean }
type Size = { x: number; y: number; width?: number | null; height?: number | null; boardId?: string | null };
type SavedBox = Size & { id?: string; reference?: WhiteboardReference | null };
type Place = { step: number; lane: number };

const START = 40, ROOM = 100, HEADING = 170;
/** From one box to the next, with space for an arrow and its label. */
const ACROSS = 340, DOWN = 200;
const LOOSE_COLUMNS = 4;
/** Half a box plus some air, measured in steps and lanes. */
const NEAR = .36;
/** On each side of what is saved. */
const PLACES_TRIED = 40;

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

function runsThrough(from: Place, to: Place, box: Place, near: Place = { step: NEAR, lane: NEAR }): boolean {
  let enter = 0, leave = 1;
  for (const axis of ['step', 'lane'] as const) {
    const length = to[axis] - from[axis], ahead = box[axis] - from[axis];
    if (!length) { if (Math.abs(ahead) >= near[axis]) return false; continue; }
    const [first, last] = [(ahead - near[axis]) / length, (ahead + near[axis]) / length].sort((a, b) => a - b) as [number, number];
    enter = Math.max(enter, first); leave = Math.min(leave, last);
  }
  return enter < leave;
}

/** Moves boxes sideways, as little as possible, until no line runs through a box in between. */
function clearLines(places: Place[], lines: ChatSketch['lines'], joined: ReadonlySet<number>) {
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

/** `drawn` are the lines that really run between these boxes. The others only put them in order. */
function placesOf(sketch: ChatSketch, drawn = sketch.lines): Place[] {
  const joined = new Set(sketch.lines.flatMap(({ from, to }) => [from, to]));
  const steps = stepsOf(sketch);
  const rows = new Map<number, number[]>();
  const loose: number[] = [];
  sketch.boxes.forEach((_, box) => { if (joined.has(box)) rows.set(steps[box]!, [...rows.get(steps[box]!) ?? [], box]); else loose.push(box); });
  const widest = Math.max(0, ...[...rows.values()].map(row => row.length));
  const places: Place[] = [];
  for (const [step, row] of rows) row.forEach((box, lane) => { places[box] = { step, lane: lane + (widest - row.length) / 2 }; });
  if (joined.size) clearLines(places, drawn, joined);
  loose.forEach((box, i) => { places[box] = { step: rows.size + Math.floor(i / LOOSE_COLUMNS), lane: i % LOOSE_COLUMNS }; });
  return places;
}

/** The places of the new boxes. The way through a box that stays where it is still orders the ones around it. */
function newPlaces({ boxes, lines }: ChatSketch, there: readonly unknown[]): ReadonlyMap<number, Place> {
  let ways = lines.map(({ from, to }) => [from, to] as const);
  const fresh = boxes.flatMap((_, box) => there[box] === undefined ? [box] : []);
  boxes.forEach((_, box) => {
    if (there[box] === undefined) return;
    const past = ways.filter(([, to]) => to === box).flatMap(([from]) => ways.filter(way => way[0] === box && way[1] !== from).map(([, to]) => [from, to] as const));
    ways = [...new Map([...ways.filter(way => !way.includes(box)), ...past].map(way => [way.join(), way])).values()];
  });
  const own = (pairs: readonly (readonly [number, number])[]) => pairs.map(([from, to]) => ({ from: fresh.indexOf(from), to: fresh.indexOf(to), label: '' }));
  const drawn = lines.filter(({ from, to }) => there[from] === undefined && there[to] === undefined).map(({ from, to }) => [from, to] as const);
  const places = placesOf({ boxes: fresh.map(box => boxes[box]!), lines: own(ways) }, own(drawn));
  return new Map(fresh.map((box, i) => [box, places[i]!]));
}

/** The middle of a box and half its size plus some air, in pixels. */
function outline(item: Size): { middle: Place; near: Place } {
  const { width, height } = whiteboardColumnNodeSize(item);
  return { middle: { step: item.x + width / 2, lane: item.y + height / 2 }, near: { step: width / 2 + 12, lane: height / 2 + 12 } };
}

/** Where a drawing starts that stands at 0, 0. Below everything that is saved, or beside it
 * if its lines to saved boxes would run through others from there. `links` are those lines. */
function startOf(drawing: readonly Size[], links: readonly (readonly [Size, SavedBox])[], nodes: readonly SavedBox[], saved: readonly Size[]): { x: number; y: number } {
  if (!saved.length) return { x: START, y: START };
  const edges = (items: readonly Size[]) => ({ left: Math.min(...items.map(item => item.x)), right: Math.max(...items.map(item => item.x + whiteboardColumnNodeSize(item).width)),
    top: Math.min(...items.map(item => item.y)), bottom: Math.max(...items.map(item => item.y + whiteboardColumnNodeSize(item).height)) });
  const area = edges(saved), below = { x: area.left, y: area.bottom + ROOM };
  if (!links.length) return below;
  const size = edges(drawing), own = new Map(drawing.map(item => [item, outline(item)])), fixed = new Map(nodes.map(item => [item, outline(item)]));
  const rate = ({ x, y }: { x: number; y: number }, most = Infinity) => {
    let covered = 0, length = 0;
    for (const [item, end] of links) {
      // The drawing stays at 0, 0 and the whiteboard moves around it.
      const from = own.get(item)!.middle, at = ({ step, lane }: Place) => ({ step: step - x, lane: lane - y }), to = at(fixed.get(end)!.middle);
      length += Math.hypot(to.step - from.step, to.lane - from.lane);
      for (const [box, { middle, near }] of own) if (box !== item && runsThrough(from, to, middle, near)) covered++;
      for (const [box, { middle, near }] of fixed) if (box !== end && runsThrough(from, to, at(middle), near)) covered++;
      if (covered > most) break;
    }
    return { place: { x, y }, covered, length };
  };
  let best = rate(below);
  if (!best.covered) return below;
  const along = (from: number, to: number, axis: 'step' | 'lane') => [...links.map(([item, end]) => fixed.get(end)!.middle[axis] - own.get(item)!.middle[axis]),
    ...Array.from({ length: PLACES_TRIED + 1 }, (_, i) => Math.round(from + (to - from) * i / PLACES_TRIED))];
  const rows = along(area.top - size.bottom, area.bottom, 'lane');
  for (const place of [...rows.map(y => ({ x: area.right + ROOM, y })), ...rows.map(y => ({ x: area.left - ROOM - size.right, y })), ...along(area.left - size.right, area.right, 'step').map(x => ({ x, y: below.y }))]) {
    const next = rate(place, best.covered);
    if (next.covered < best.covered || next.covered === best.covered && next.length < best.length) best = next;
  }
  return best.place;
}

/** The drawing below one answer always has the same boxes, so that a second look finds them on the whiteboard. */
const boxId = (replyId: string | undefined, box: number) => replyId === undefined ? crypto.randomUUID()
  : replyId.slice(0, -12) + ((parseInt(replyId.slice(-12), 16) + box + 2) % 2 ** 48).toString(16).padStart(12, '0');
export const sketchBoxIds = ({ replyId, sketch }: Pick<SketchRequest, 'replyId' | 'sketch'>) =>
  replyId === undefined ? [] : [-1, ...sketch.boxes.keys()].map(box => boxId(replyId, box));

/** New boxes outside of everything that is saved, with the title of the drawing above them. Nothing is saved here.
 * A card that has a box on the main board keeps it, and the lines lead there. `cards` holds the titles of the open cards that can get one. */
export function sketchChanges({ title, body, sketch, replyId }: Pick<SketchRequest, 'title' | 'body' | 'sketch' | 'replyId'>,
  board: { nodes: readonly SavedBox[]; sections?: readonly Size[]; edges?: readonly { sourceId: string; targetId: string }[] }, cards: ReadonlyMap<string, string> = new Map()): WhiteboardChange[] {
  const nodes = board.nodes.filter(item => !item.boardId), saved = [...nodes, ...(board.sections ?? []).filter(item => !item.boardId)];
  const there = sketch.boxes.map(({ cardId }) => cardId === undefined ? undefined : nodes.find(({ reference }) => reference?.kind === 'card' && reference.cardId === cardId)?.id);
  const places = newPlaces(sketch, there), all = [...places.values()];
  const far = { step: Math.max(...all.map(place => place.step)), lane: Math.max(...all.map(place => place.lane)) };
  // Downwards or to the right, whatever fits a screen better.
  const extent = (across: number, down: number) => Math.max(across * ACROSS / 1.6, down * DOWN);
  const down = extent(far.lane, far.step) <= extent(far.step, far.lane);
  const heading = { x: 0, y: 0 }, spots = new Map([...places].map(([box, { step, lane }]) => [box, { x: (down ? lane : step) * ACROSS, y: HEADING + (down ? step : lane) * DOWN }]));
  const links = sketch.lines.flatMap(({ from, to }) => [[from, to], [to, from]] as const)
    .flatMap(([box, end]) => spots.has(box) && there[end] !== undefined ? [[spots.get(box)!, nodes.find(item => item.id === there[end])!] as const] : []);
  const start = startOf([heading, ...spots.values()], links, nodes, saved);
  const ids = there.map((id, box) => id ?? boxId(replyId, box));
  return [
    ...(places.size ? [{ kind: 'create-node' as const, id: boxId(replyId, -1), title: title.trim().slice(0, 120), description: body.trim().slice(0, 2_000), ...start, shape: 'text' as const }] : []),
    ...[...spots].map(([box, { x, y }]): WhiteboardChange => {
      const { title, text, shape, cardId } = sketch.boxes[box]!, card = cardId === undefined ? undefined : cards.get(cardId);
      return { kind: 'create-node', id: ids[box]!, ...(card === undefined ? { title, description: text, shape } : { title: card.slice(0, 120), description: '', shape: 'card', cardId }),
        x: Math.round(start.x + x), y: Math.round(start.y + y) };
    }),
    ...sketch.lines.map(({ from, to, label }): WhiteboardChange => ({ kind: 'create-edge', id: crypto.randomUUID(), sourceId: ids[from]!, targetId: ids[to]!, label, endMarker: 'arrow' }))
      .filter(line => !board.edges?.some(edge => 'sourceId' in line && edge.sourceId === line.sourceId && edge.targetId === line.targetId)),
  ];
}
