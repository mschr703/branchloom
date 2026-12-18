import { useId } from 'react';
import type { WhiteboardFreeLine, WhiteboardSnapshot } from '../../shared/types';
import { useUiLanguage } from '../ui-language';
import { backupText } from './local-backup-language';

/** A static overview. Numbers refer to the full, selectable text below the drawing. */
export function BackupWhiteboardMap({ board }: { board: WhiteboardSnapshot & { lines: WhiteboardFreeLine[] } }) {
  const marker = useId();
  const b = backupText(useUiLanguage());
  const sections = board.sections ?? [];
  const nodes = board.nodes.map(node => ({ ...node, width: node.width ?? 220, height: node.height ?? 110 }));
  const items = new Map(nodes.map(node => [node.id, node]));
  const boxes = [...sections, ...nodes];
  const xs = [...boxes.flatMap(item => [item.x, item.x + item.width]), ...board.lines.flatMap(line => [line.x1, line.x2])];
  const ys = [...boxes.flatMap(item => [item.y, item.y + item.height]), ...board.lines.flatMap(line => [line.y1, line.y2])];
  if (!xs.length) return null;
  const x = Math.min(...xs) - 25, y = Math.min(...ys) - 25;
  const width = Math.max(...xs) - x + 25, height = Math.max(...ys) - y + 25;
  const strokes = [...board.lines];
  for (const edge of board.edges) {
    const from = items.get(edge.sourceId), to = items.get(edge.targetId);
    if (!from || !to) continue;
    const x1 = from.x + from.width / 2, y1 = from.y + from.height / 2;
    const x2 = to.x + to.width / 2, y2 = to.y + to.height / 2;
    const dx = x2 - x1, dy = y2 - y1;
    const edgeDistance = (box: typeof nodes[number]) => 0.5 / Math.max(Math.abs(dx) / box.width, Math.abs(dy) / box.height);
    const start = edgeDistance(from), end = edgeDistance(to);
    if (start + end >= 1) continue;
    strokes.push({ ...edge, x1: x1 + start * dx, y1: y1 + start * dy, x2: x2 - end * dx, y2: y2 - end * dy });
  }
  return <svg className="backup-map" role="img" aria-label={b('overview')} viewBox={[x, y, width, height].join(' ')}>
    <defs>
      <marker id={marker} markerWidth="6" markerHeight="6" refX="5" refY="3" orient="auto-start-reverse">
        <path d="M0 0 L6 3 L0 6 Z" fill="currentColor" />
      </marker>
    </defs>
    {sections.map(item => <rect key={item.id} x={item.x} y={item.y} width={item.width} height={item.height}
      fill="var(--surface-3)" stroke="var(--border)" vectorEffect="non-scaling-stroke"><title>{item.title}</title></rect>)}
    {strokes.map(line => <line key={line.id} x1={line.x1} y1={line.y1} x2={line.x2} y2={line.y2}
      stroke="currentColor" strokeWidth="1.5" vectorEffect="non-scaling-stroke"
      strokeDasharray={line.lineStyle === 'dashed' ? '5 3' : undefined}
      markerEnd={line.endMarker === 'arrow' ? 'url(#' + marker + ')' : undefined}><title>{line.label}</title></line>)}
    {nodes.map((node, i) => <g key={node.id}><title>{node.title}</title>
      <rect x={node.x} y={node.y} width={node.width} height={node.height} rx="6"
        stroke="currentColor" fill="var(--surface)" vectorEffect="non-scaling-stroke" />
      <text x={node.x + node.width / 2} y={node.y + node.height / 2} textAnchor="middle" dominantBaseline="central"
        fontSize={Math.min(38, node.height / 2)} fill="currentColor">{i + 1}</text>
    </g>)}
  </svg>;
}
