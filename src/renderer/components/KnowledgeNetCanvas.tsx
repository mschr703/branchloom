import { memo, useEffect, useId, useImperativeHandle, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent, type Ref } from 'react';
import { Maximize2, Minus, Plus } from 'lucide-react';
import { useAtlasViewport } from '../atlas-viewport';
import { atlasNeighbour, type AtlasData, type AtlasNode, type AtlasPlace, type AtlasView } from '../knowledge-atlas';
import type { AtlasTone } from '../knowledge-atlas-view';
import { fitNet, netNames, netPart, netScale, pullNet, type NetHub, type NetLayout, type NetLink } from '../knowledge-net';
import type { LanguagePreference } from '../language';
import { arrows, type AtlasCanvasHandle } from './KnowledgeAtlasCanvas';
import { atlasText } from './knowledge-atlas-language';
import { netText } from './knowledge-net-language';
import './knowledge-net.css';

type Places = ReadonlyMap<string, AtlasPlace>;
type Tones = ReadonlyMap<string, AtlasTone>;

/** One path for all lines of a kind and colour. Thousands of single lines would slow every movement down. */
function pathsOf(links: readonly NetLink[], places: Places, tones: Tones) {
  const paths = new Map<string, { kind: string; tone?: AtlasTone; count: number; d: string[] }>();
  for (const { from, to, kind } of links) {
    const a = places.get(from), b = places.get(to);
    if (!a || !b) continue;
    const tone = tones.get(from), key = `${kind} ${tone ?? ''}`, path = paths.get(key) ?? { kind, tone, count: 0, d: [] };
    path.count++; path.d.push(`M${a.x.toFixed(1)} ${a.y.toFixed(1)}L${b.x.toFixed(1)} ${b.y.toFixed(1)}`); paths.set(key, path);
  }
  return [...paths].map(([key, { kind, tone, count, d }]) => <path key={key} data-kind={kind} data-tone={tone} data-count={count} d={d.join('')} />);
}

const initials = (name: string) => { const words = name.trim().split(/\s+/); return [words[0], words.length > 1 ? words.at(-1) : ''].map(word => [...word ?? ''][0] ?? '').join('').toLocaleUpperCase(); };
const Shape = ({ node, hub, r }: { node?: AtlasNode; hub?: NetHub; r: number }) => hub?.kind === 'person' ? <g><circle r={r} /><text>{initials(hub.title)}</text></g>
  : node?.kind === 'note' ? <rect x={-r} y={-r} width={r * 2} height={r * 2} rx={1.5} /> : <circle r={r} />;
const at = ({ x, y }: AtlasPlace) => ({ transform: `translate(${x}px, ${y}px)` });

interface PointProps { data: AtlasData; hubs: readonly NetHub[]; places: Places; tones: Tones; hubTones: Tones }

/** Everything there is. It stays the same while someone points, moves or zooms. */
const NetPoints = memo(function NetPoints({ data, hubs, places, tones, hubTones, id, selected, describe, describeHub }: PointProps & {
  id: string; selected: string | null; describe: (node: AtlasNode) => string; describeHub: (hub: NetHub) => string;
}) {
  const point = (key: string, name: string, content: { node?: AtlasNode; hub?: NetHub }) => {
    const place = places.get(key);
    return place && <g key={key} id={`${id}-${key}`} role="option" aria-selected={key === selected} aria-label={name} className="net-point" data-kind={content.hub ? 'hub' : content.node!.kind} data-hub={content.hub?.kind}
      data-tone={(content.hub ? hubTones : tones).get(key)} data-state={content.node?.state} style={at(place)}><Shape {...content} r={place.r} /></g>;
  };
  return <>{data.nodes.map(node => point(node.id, describe(node), { node }))}{hubs.map(hub => point(hub.id, describeHub(hub), { hub }))}</>;
});

/** The part that is looked at right now, drawn again on top of the faded rest. */
function NetFront({ data, hubs, places, tones, hubTones, links, lit, focus }: PointProps & { links: readonly NetLink[]; lit: ReadonlySet<string>; focus: string | null }) {
  const near = links.filter(({ from, to }) => focus ? from === focus || to === focus : lit.has(from) && lit.has(to));
  const point = (key: string, content: { node?: AtlasNode; hub?: NetHub }) => {
    const place = lit.has(key) && places.get(key);
    return place && <g key={key} className="net-point" data-lit={key} data-kind={content.hub ? 'hub' : content.node!.kind} data-hub={content.hub?.kind} data-tone={(content.hub ? hubTones : tones).get(key)} data-state={content.node?.state} style={at(place)}>
      <Shape {...content} r={place.r} /></g>;
  };
  return <g className="net-front" aria-hidden="true"><g className="net-lines" data-crowded={near.length > 24 ? '' : undefined}>{pathsOf(near, places, hubTones)}</g>{data.nodes.map(node => point(node.id, { node }))}{hubs.map(hub => point(hub.id, { hub }))}</g>;
}

/** The knowledge of a project as a net of small points and thin lines. Someone can look at the neighbours of a point by pointing at it, and pull it aside. */
export function KnowledgeNetCanvas({ data, hubs, layout, shape, links, tones, hubTones, lit, selected, labels, language, describe, describeHub, onSelect, onHub, ref }: Omit<PointProps, 'places' | 'hubs'> & {
  hubs: readonly NetHub[]; layout: NetLayout;
  /** What someone chose to see. Another choice shows the whole net again, news from the project do not. */
  shape: string; links: readonly NetLink[]; lit: ReadonlySet<string> | null; selected: string | null; labels: boolean; language: LanguagePreference;
  describe: (node: AtlasNode) => string; describeHub: (hub: NetHub) => string; onSelect: (id: string | null) => void; onHub: (id: string) => void; ref?: Ref<AtlasCanvasHandle>;
}) {
  const id = useId().replace(/[^\w-]/g, '');
  const { surface, room, view, setView, travel, moved, go, showAll, showPlace, zoomBy } = useAtlasViewport(room => fitNet(layout, room), shape);
  const [hovered, setHovered] = useState<string | null>(null);
  const [cursor, setCursor] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  /** Places that someone changed by hand. A new layout starts without them. */
  const [pulled, setPulled] = useState<{ layout: NetLayout; places: Places } | null>(null);
  const places = pulled?.layout === layout ? pulled.places : layout.places;
  const drag = useRef<{ pointer: number; x: number; y: number; view: AtlasView; target: string | null; places: Places; moved: boolean } | null>(null);
  const drawn = useMemo(() => hubs.filter(hub => hub.kind !== 'rest'), [hubs]), isHub = (key: string) => drawn.some(hub => hub.id === key);
  const showNode = (target: string, near = false) => { const place = places.get(target); if (place) showPlace(place, near); };
  useImperativeHandle(ref, () => ({ showAll, showNode: target => showNode(target, true), showRegion(target) {
    const hub = hubs.find(item => item.id === target), part = hub && netPart({ ...layout, places }, [hub.id, ...hub.members]);
    if (part) { moved.current = true; go(fitNet(part, room, 2.2)); }
  } }));
  useEffect(() => { if (selected) setCursor(selected); }, [selected]);
  useEffect(() => { if (!moved.current) showAll(); }, [layout]);

  const neighbours = useMemo(() => {
    const near = new Map<string, Set<string>>(), join = (a: string, b: string) => { const set = near.get(a); if (set) set.add(b); else near.set(a, new Set([a, b])); };
    for (const { from, to } of links) { join(from, to); join(to, from); }
    return near;
  }, [links]);
  const pointed = !dragging && hovered && places.has(hovered) ? hovered : null;
  const focus = pointed ?? (selected && places.has(selected) ? selected : null);
  const front = pointed ? neighbours.get(pointed) ?? new Set([pointed]) : lit;

  const nodeAt = (x: number, y: number) => {
    const box = surface.current!.getBoundingClientRect(), px = (x - box.left - view.x) / view.zoom, py = (y - box.top - view.y) / view.zoom, scale = netScale(view.zoom);
    let best: { id: string; far: number } | undefined;
    for (const [node, place] of places) {
      const far = Math.hypot(place.x - px, place.y - py) - place.r * scale;
      if (far < 6 / view.zoom && (!best || far < best.far)) best = { id: node, far };
    }
    return best?.id ?? null;
  };
  const choose = (target: string | null) => { if (target && isHub(target)) onHub(target); else onSelect(target); };
  function pointerDown(event: PointerEvent<HTMLDivElement>) {
    if (event.button !== 0 || (event.target as Element).closest('button')) return;
    cancelAnimationFrame(travel.current);
    drag.current = { pointer: event.pointerId, x: event.clientX, y: event.clientY, view, target: nodeAt(event.clientX, event.clientY), places, moved: false };
    event.currentTarget.setPointerCapture?.(event.pointerId);
  }
  function pointerMove(event: PointerEvent<HTMLDivElement>) {
    const start = drag.current;
    if (!start) { setHovered((event.target as Element).closest('button') ? null : nodeAt(event.clientX, event.clientY)); return; }
    if (start.pointer !== event.pointerId) return;
    const x = event.clientX - start.x, y = event.clientY - start.y;
    if (!start.moved && Math.hypot(x, y) < 4) return;
    start.moved = true; setDragging(true); setHovered(null);
    if (start.target) setPulled({ layout, places: pullNet(start.places, links, start.target, { x: x / view.zoom, y: y / view.zoom }) });
    else { moved.current = true; setView({ ...start.view, x: start.view.x + x, y: start.view.y + y }); }
  }
  function pointerUp(event: PointerEvent<HTMLDivElement>) {
    const start = drag.current;
    if (start?.pointer !== event.pointerId) return;
    drag.current = null; setDragging(false);
    if (!start.moved && event.type === 'pointerup') choose(start.target);
  }
  function keyDown(event: KeyboardEvent) {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const arrow = arrows[event.key], current = cursor && places.has(cursor) ? cursor : null;
    if (arrow) { const next = atlasNeighbour(places, current, arrow); if (next) { setCursor(next); showNode(next); } }
    else if ((event.key === 'Enter' || event.key === ' ') && current) choose(current);
    else if (event.key === 'Escape' && selected) onSelect(null);
    else if (event.key === '+' || event.key === '=') zoomBy(1.4);
    else if (event.key === '-') zoomBy(1 / 1.4);
    else if (event.key === '0') showAll();
    else return;
    event.preventDefault(); event.stopPropagation();
  }

  // Names are worked out in steps. Otherwise they would flicker with every frame of a zoom.
  const step = 2 ** (Math.round(Math.log2(view.zoom) * 4) / 4), scale = netScale(view.zoom);
  const names = useMemo(() => netNames(data, drawn, { places }, step, focus, front, labels), [data, drawn, places, step, focus, front, labels]);
  const lines = useMemo(() => pathsOf(links, places, hubTones), [links, places, hubTones]);
  // A name that stands there in full needs no second one above it.
  const tip = pointed ? data.nodes.find(node => node.id === pointed && (node.kind === 'run' || !names.some(name => name.id === pointed && name.text === node.title))) : undefined, tipPlace = tip && places.get(tip.id);
  const marks = [...new Set([selected, cursor])].flatMap(item => { const place = item && places.get(item); return place ? [{ item, place }] : []; });
  const count = data.nodes.length + drawn.length;
  return <div className="atlas-surface knowledge-net" ref={surface} data-dragging={dragging || undefined} data-pointing={hovered ? '' : undefined}
    onPointerDown={pointerDown} onPointerMove={pointerMove} onPointerUp={pointerUp} onPointerCancel={pointerUp} onPointerLeave={() => setHovered(null)}>
    <svg role="listbox" tabIndex={0} aria-label={netText(language, 'mapOf')} aria-describedby={`${id}-keys`} aria-activedescendant={cursor && places.has(cursor) ? `${id}-${cursor}` : undefined} onKeyDown={keyDown}>
      <g role="presentation" className="atlas-field" data-many={count > 700 ? '' : undefined} transform={`translate(${view.x} ${view.y}) scale(${view.zoom})`} style={{ '--net-scale': scale } as CSSProperties}>
        <g role="presentation" className="net-all" data-dim={front ? '' : undefined} data-crowded={links.length > 260 ? '' : undefined}>
          <g key={links.length} className="net-lines">{lines}</g>
          <NetPoints data={data} hubs={drawn} places={places} tones={tones} hubTones={hubTones} id={id} selected={selected} describe={describe} describeHub={describeHub} />
        </g>
        {front && <NetFront data={data} hubs={drawn} places={places} tones={tones} hubTones={hubTones} links={links} lit={front} focus={focus} />}
        {marks.map(({ item, place }) => <circle key={item} className="atlas-mark" data-mark={item === selected ? 'selected' : 'cursor'} cx={place.x} cy={place.y} r={place.r * scale + 4 / view.zoom} />)}
      </g>
      <g role="presentation" aria-hidden="true" className="atlas-names">
        {names.map(name => { const place = places.get(name.id)!; return <text key={name.id} data-hub={name.hub || undefined} data-lit={name.id === focus || undefined} data-near={front?.has(name.id) || undefined} data-dim={front && !front.has(name.id) ? '' : undefined}
          x={place.x * view.zoom + view.x} y={(place.y + place.r * scale) * view.zoom + view.y + 14}>{name.text}</text>; })}
      </g>
    </svg>
    <p id={`${id}-keys`} hidden>{netText(language, 'keys')}</p>
    {tip && tipPlace && <div className="atlas-tip" aria-hidden="true" style={{ left: Math.min(Math.max(tipPlace.x * view.zoom + view.x, 130), Math.max(130, room.width - 130)), top: (tipPlace.y - tipPlace.r * scale) * view.zoom + view.y - 10 }}>
      {describe(tip)}</div>}
    <div className="atlas-zoom">
      <button type="button" aria-label={atlasText(language, 'closer')} title={atlasText(language, 'closer')} onClick={() => zoomBy(1.4)}><Plus size={16} aria-hidden="true" /></button>
      <button type="button" aria-label={atlasText(language, 'farther')} title={atlasText(language, 'farther')} onClick={() => zoomBy(1 / 1.4)}><Minus size={16} aria-hidden="true" /></button>
      <button type="button" aria-label={atlasText(language, 'whole')} title={atlasText(language, 'whole')} onClick={() => { setPulled(null); showAll(); }}><Maximize2 size={15} aria-hidden="true" /></button>
    </div>
  </div>;
}
