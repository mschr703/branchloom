import { memo, useEffect, useId, useImperativeHandle, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent, type Ref } from 'react';
import { Maximize2, Minus, Plus } from 'lucide-react';
import { useAtlasViewport } from '../atlas-viewport';
import { atlasLabels, atlasNeighbour, atlasZoom, fitAtlas, type AtlasAlike, type AtlasData, type AtlasLayout, type AtlasNode, type AtlasView } from '../knowledge-atlas';
import type { AtlasTone } from '../knowledge-atlas-view';
import type { LanguagePreference } from '../language';
import { atlasText } from './knowledge-atlas-language';

export interface AtlasCanvasHandle { showAll(): void; showRegion(id: string): void; showNode(id: string): void }

interface GroundProps { data: AtlasData; layout: AtlasLayout; alike: readonly AtlasAlike[]; regionTones: ReadonlyMap<string, AtlasTone> }
interface PointProps {
  data: AtlasData; layout: AtlasLayout; id: string; tones: ReadonlyMap<string, AtlasTone>;
  lit: ReadonlySet<string> | null; selected: string | null; describe: (node: AtlasNode) => string;
}

const lineOf = (layout: AtlasLayout, from: string, to: string) => {
  const a = layout.places.get(from), b = layout.places.get(to);
  return a && b && { x1: a.x, y1: a.y, x2: b.x, y2: b.y };
};

// Both parts stay the same while the map only moves or zooms.
const AtlasGround = memo(function AtlasGround({ data, layout, alike, regionTones }: GroundProps) {
  const drawing = layout.regions.map(region => `${region.group.id}:${region.group.members.length}`).join('|');
  return <>
    {layout.regions.map(({ group, x, y, r }) => <circle key={group.id} className="atlas-region" data-tone={regionTones.get(group.id) ?? 'plain'} cx={x} cy={y} r={r} />)}
    <g key={drawing} className="atlas-lines">
      {data.links.map(link => { const line = lineOf(layout, link.from, link.to); return line && <line key={`${link.kind}:${link.from}:${link.to}`} data-kind={link.kind} {...line} />; })}
      {alike.map(pair => { const line = lineOf(layout, pair.from, pair.to); return line && <line key={`alike:${pair.from}:${pair.to}`} data-kind="alike" {...line} />; })}
    </g>
  </>;
});

const AtlasPoints = memo(function AtlasPoints({ data, layout, id, tones, lit, selected, describe }: PointProps) {
  return <>
    {data.nodes.map(node => {
      const place = layout.places.get(node.id);
      return place && <g key={node.id} id={`${id}-${node.id}`} role="option" aria-selected={node.id === selected} aria-label={describe(node)} className="atlas-node"
        data-kind={node.kind} data-tone={tones.get(node.id)} data-state={node.state} data-lit={lit?.has(node.id) || undefined} style={{ transform: `translate(${place.x}px, ${place.y}px)` }}>
        {node.kind === 'note' ? <rect x={-place.r} y={-place.r} width={place.r * 2} height={place.r * 2} rx={2} /> : <circle r={place.r} />}
      </g>;
    })}
  </>;
});

const noneLit: ReadonlySet<string> = new Set();
export const arrows: Record<string, readonly [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };

export function KnowledgeAtlasCanvas({ data, layout, alike, near, tones, regionTones, regionName, lit, selected, labels, language, describe, onSelect, ref }: GroundProps & Omit<PointProps, 'id'> & {
  /** Connections of the chosen source, drawn on top. */
  near: ReadonlyArray<{ from: string; to: string; alike?: boolean }>;
  regionName: (id: string, title: string) => string; labels: boolean; language: LanguagePreference;
  onSelect: (id: string | null) => void; ref?: Ref<AtlasCanvasHandle>;
}) {
  const id = useId().replace(/[^\w-]/g, '');
  const shape = `${layout.width}:${layout.height}:${layout.regions.map(region => region.group.id).join('|')}`;
  const { surface, room, view, setView, travel, moved, go, showAll, showPlace, zoomBy } = useAtlasViewport(room => fitAtlas(layout, room), shape);
  const [hovered, setHovered] = useState<string | null>(null);
  const [cursor, setCursor] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const drag = useRef<{ pointer: number; x: number; y: number; view: AtlasView; moved: boolean } | null>(null);
  const showNode = (target: string) => { const place = layout.places.get(target); if (place) showPlace(place); };
  useImperativeHandle(ref, () => ({ showAll, showNode, showRegion(target) {
    const region = layout.regions.find(item => item.group.id === target);
    if (!region) return;
    moved.current = true;
    const zoom = atlasZoom(Math.min(2.4, (Math.min(room.width, room.height) - 90) / (region.r * 2)));
    go({ zoom, x: room.width / 2 - region.x * zoom, y: room.height / 2 - region.y * zoom });
  } }));
  useEffect(() => { if (selected) setCursor(selected); }, [selected]);

  const nodeAt = (x: number, y: number) => {
    const box = surface.current!.getBoundingClientRect(), px = (x - box.left - view.x) / view.zoom, py = (y - box.top - view.y) / view.zoom;
    let best: { id: string; far: number } | undefined;
    for (const [node, place] of layout.places) {
      const far = Math.hypot(place.x - px, place.y - py) - place.r;
      if (far < 7 / view.zoom && (!best || far < best.far)) best = { id: node, far };
    }
    return best?.id ?? null;
  };
  function pointerDown(event: PointerEvent<HTMLDivElement>) {
    if (event.button !== 0 || (event.target as Element).closest('button')) return;
    cancelAnimationFrame(travel.current);
    drag.current = { pointer: event.pointerId, x: event.clientX, y: event.clientY, view, moved: false };
    event.currentTarget.setPointerCapture?.(event.pointerId);
  }
  function pointerMove(event: PointerEvent<HTMLDivElement>) {
    const start = drag.current;
    if (!start) { setHovered((event.target as Element).closest('button') ? null : nodeAt(event.clientX, event.clientY)); return; }
    if (start.pointer !== event.pointerId) return;
    const dx = event.clientX - start.x, dy = event.clientY - start.y;
    if (!start.moved && Math.hypot(dx, dy) < 4) return;
    start.moved = moved.current = true;
    setDragging(true); setHovered(null); setView({ ...start.view, x: start.view.x + dx, y: start.view.y + dy });
  }
  function pointerUp(event: PointerEvent<HTMLDivElement>) {
    const start = drag.current;
    if (start?.pointer !== event.pointerId) return;
    drag.current = null; setDragging(false);
    if (!start.moved && event.type === 'pointerup') onSelect(nodeAt(event.clientX, event.clientY));
  }
  function keyDown(event: KeyboardEvent) {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const arrow = arrows[event.key];
    if (arrow) {
      const from = cursor && layout.places.has(cursor) ? cursor : null, next = atlasNeighbour(layout.places, from, arrow);
      if (next) { setCursor(next); showNode(next); }
    } else if ((event.key === 'Enter' || event.key === ' ') && cursor && layout.places.has(cursor)) onSelect(cursor);
    else if (event.key === 'Escape' && selected) onSelect(null);
    else if (event.key === '+' || event.key === '=') zoomBy(1.4);
    else if (event.key === '-') zoomBy(1 / 1.4);
    else if (event.key === '0') showAll();
    else return;
    event.preventDefault(); event.stopPropagation();
  }

  // Names are worked out in steps. Otherwise they would flicker with every frame of a zoom.
  const step = 2 ** (Math.round(Math.log2(view.zoom) * 4) / 4);
  const names = useMemo(() => atlasLabels(data.nodes, layout, step, selected, lit ?? noneLit, labels), [data.nodes, layout, step, selected, lit, labels]);
  const tip = data.nodes.find(node => node.id === hovered), tipPlace = tip && layout.places.get(tip.id);
  const marks = [...new Set([selected, hovered, cursor])].flatMap(item => { const place = item && layout.places.get(item); return place ? [{ item, place }] : []; });
  const titles: Array<{ id: string; text: string; count: number; x: number; y: number; half: number }> = [];
  for (const region of layout.regions) {
    const text = regionName(region.group.id, region.group.title), half = [...text].length * 4 + 16;
    const title = { id: region.group.id, text, count: region.group.members.length, x: region.x * view.zoom + view.x, y: (region.y - region.r) * view.zoom + view.y - 9, half };
    if (!titles.some(other => Math.abs(other.x - title.x) < other.half + half && Math.abs(other.y - title.y) < 17)) titles.push(title);
  }
  return <div className="atlas-surface" ref={surface} data-dragging={dragging || undefined} data-pointing={hovered ? '' : undefined}
    onPointerDown={pointerDown} onPointerMove={pointerMove} onPointerUp={pointerUp} onPointerCancel={pointerUp} onPointerLeave={() => setHovered(null)}>
    <svg role="listbox" tabIndex={0} aria-label={atlasText(language, 'mapOf')} aria-describedby={`${id}-keys`} aria-activedescendant={cursor && layout.places.has(cursor) ? `${id}-${cursor}` : undefined} onKeyDown={keyDown}>
      <g role="presentation" className="atlas-field" data-dim={lit ? '' : undefined} data-many={data.nodes.length > 700 ? '' : undefined} transform={`translate(${view.x} ${view.y}) scale(${view.zoom})`}>
        <AtlasGround data={data} layout={layout} alike={alike} regionTones={regionTones} />
        <g className="atlas-near">{near.map(link => { const line = lineOf(layout, link.from, link.to); return line && <line key={`${link.alike ? 'alike' : 'link'}:${link.from}:${link.to}`} data-kind={link.alike ? 'alike' : undefined} {...line} />; })}</g>
        <AtlasPoints data={data} layout={layout} id={id} tones={tones} lit={lit} selected={selected} describe={describe} />
        {marks.map(({ item, place }) => <circle key={item} className="atlas-mark" data-mark={item === selected ? 'selected' : item === hovered ? 'hovered' : 'cursor'} cx={place.x} cy={place.y} r={place.r + 4 / view.zoom} />)}
      </g>
      <g role="presentation" aria-hidden="true" className="atlas-names">
        {titles.map(title => <text key={title.id} className="atlas-region-name" x={title.x} y={title.y}>{title.text}<tspan dx="6">{title.count}</tspan></text>)}
        {names.map(name => <text key={name.id} data-lit={name.id === selected || lit?.has(name.id) || undefined} x={name.x * view.zoom + view.x} y={(layout.places.get(name.id)!.y + layout.places.get(name.id)!.r) * view.zoom + view.y + 14}>{name.text}</text>)}
      </g>
    </svg>
    <p id={`${id}-keys`} hidden>{atlasText(language, 'keys')}</p>
    {tip && tipPlace && !dragging && <div className="atlas-tip" aria-hidden="true" style={{ left: Math.min(Math.max(tipPlace.x * view.zoom + view.x, 130), Math.max(130, room.width - 130)), top: (tipPlace.y - tipPlace.r) * view.zoom + view.y - 10 }}>{describe(tip)}</div>}
    <div className="atlas-zoom">
      <button type="button" aria-label={atlasText(language, 'closer')} title={atlasText(language, 'closer')} onClick={() => zoomBy(1.4)}><Plus size={16} aria-hidden="true" /></button>
      <button type="button" aria-label={atlasText(language, 'farther')} title={atlasText(language, 'farther')} onClick={() => zoomBy(1 / 1.4)}><Minus size={16} aria-hidden="true" /></button>
      <button type="button" aria-label={atlasText(language, 'whole')} title={atlasText(language, 'whole')} onClick={showAll}><Maximize2 size={15} aria-hidden="true" /></button>
    </div>
  </div>;
}
