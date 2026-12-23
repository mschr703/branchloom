import { BaseEdge, useInternalNode, useNodeConnections, type EdgeProps, type InternalNode } from '@xyflow/react';

type Rect = { x: number; y: number; width: number; height: number };
type Point = { x: number; y: number };

/** Clears the round port, so an arrowhead is never half covered by it. */
const GAP = 6;
/** Two lines in opposite directions would otherwise lie on top of each other. */
const LANE = 8;

const rectOf = (node: InternalNode): Rect => ({ ...node.internals.positionAbsolute,
  width: node.measured.width ?? node.width ?? 0, height: node.measured.height ?? node.height ?? 0 });

/** How far it is from a point inside the box to its border, going one way. */
function wayOut(box: Rect, from: Point, way: Point) {
  const reach = (at: number, step: number, start: number, size: number) =>
    step ? ((step > 0 ? start + size : start) - at) / step : Infinity;
  return Math.min(reach(from.x, way.x, box.x, box.width), reach(from.y, way.y, box.y, box.height));
}

const grow = ({ x, y, width, height }: Rect, by: number) => ({ x: x - by, y: y - by, width: width + 2 * by, height: height + 2 * by });

/** The part of the line between two box centres that lies between their borders. */
export function lineBetween(source: Rect, target: Rect, shared = false): { from: Point; to: Point; label: Point } {
  const dx = target.x + target.width / 2 - source.x - source.width / 2;
  const dy = target.y + target.height / 2 - source.y - source.height / 2;
  const length = Math.hypot(dx, dy) || 1;
  const way = { x: dx / length, y: dy / length };
  const lane = shared ? LANE : 0;
  const start = { x: source.x + source.width / 2 - way.y * lane, y: source.y + source.height / 2 + way.x * lane };
  const end = { x: start.x + dx, y: start.y + dy };
  const at = (distance: number) => ({ x: start.x + way.x * distance, y: start.y + way.y * distance });
  for (const gap of [GAP, 0]) {
    const first = wayOut(grow(source, gap), start, way);
    const last = length - wayOut(grow(target, gap), end, { x: -way.x, y: -way.y });
    // Lines that share their boxes keep their labels apart too.
    if (first < last) return { from: at(first), to: at(last), label: at(first + (last - first) * (shared ? 1 / 3 : 1 / 2)) };
  }
  // The boxes overlap. The boxes cover this line, but it keeps its direction.
  return { from: start, to: end, label: at(length / 2) };
}

function BoxLine({ source, target, sourceX, sourceY, targetX, targetY, id, style, markerStart, markerEnd, interactionWidth,
  label, labelStyle, labelShowBg, labelBgStyle, labelBgPadding, labelBgBorderRadius }: EdgeProps) {
  const from = useInternalNode(source);
  const to = useInternalNode(target);
  const shared = useNodeConnections({ id: target, handleType: 'source' }).some(connection => connection.target === source);
  const line = from && to ? lineBetween(rectOf(from), rectOf(to), shared)
    : { from: { x: sourceX, y: sourceY }, to: { x: targetX, y: targetY }, label: { x: (sourceX + targetX) / 2, y: (sourceY + targetY) / 2 } };
  return <BaseEdge id={id} path={`M ${line.from.x},${line.from.y}L ${line.to.x},${line.to.y}`} labelX={line.label.x} labelY={line.label.y}
    {...{ style, markerStart, markerEnd, interactionWidth, label, labelStyle, labelShowBg, labelBgStyle, labelBgPadding, labelBgBorderRadius }} />;
}

export const whiteboardEdgeTypes = { boxLine: BoxLine };
