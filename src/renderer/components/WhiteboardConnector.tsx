import { useEffect, useLayoutEffect, useRef, useState, type RefObject, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent, type TouchEvent as ReactTouchEvent } from 'react';
import { ArrowRight, Minus, Pencil, X } from 'lucide-react';
import { Position, type Connection, type Edge, type OnConnectEnd, type ReactFlowInstance } from '@xyflow/react';
import type { WhiteboardEdge } from '../../shared/types';
import { useUiLanguage } from '../ui-language';
import { useWorkspaceText } from '../workspace-language';
import { useWhiteboardHints } from './whiteboard-tool-language';
import { motionTime } from '../whiteboard-motion';
import { whiteboardFocus } from './WhiteboardShortcuts';
import './whiteboard-connector.css';

type Point = { id: string; x: number; y: number };
type Link = { sourceId: string; targetId: string };
type Appearance = Pick<WhiteboardEdge, 'label' | 'lineStyle' | 'endMarker'>;

/** Choose where the two ports of each box sit, in one pass for both canvases.
 * Lines end at the borders on their own, see WhiteboardLine. */
export function whiteboardPorts(nodes: Point[], links: Link[]) {
  const sums = new Map(nodes.map(node => [node.id, { node, outX: 0, outY: 0, inX: 0, inY: 0, outgoing: 0 }]));
  for (const link of links) {
    const source = sums.get(link.sourceId);
    const target = sums.get(link.targetId);
    if (!source || !target) continue;
    const dx = target.node.x - source.node.x;
    const dy = target.node.y - source.node.y;
    source.outX += dx; source.outY += dy; source.outgoing++;
    target.inX -= dx; target.inY -= dy;
  }
  const direction = (x: number, y: number, fallback: Position) => !x && !y ? fallback
    : Math.abs(y) > Math.abs(x) ? y < 0 ? Position.Top : Position.Bottom : x < 0 ? Position.Left : Position.Right;
  const opposite = (side: Position) => side === Position.Left ? Position.Right : side === Position.Right ? Position.Left
    : side === Position.Top ? Position.Bottom : Position.Top;
  return new Map([...sums].map(([id, sum]) => {
    let sourcePosition = direction(sum.outX, sum.outY, Position.Right);
    let targetPosition = direction(sum.inX, sum.inY, Position.Left);
    if (sourcePosition === targetPosition) {
      if (sum.outgoing) targetPosition = opposite(sourcePosition);
      else sourcePosition = opposite(targetPosition);
    }
    return [id, { sourcePosition, targetPosition }];
  }));
}

const text = {
  de: ['Start wählen', 'Ziel wählen', 'Abbrechen', 'Durchgezogen', 'Gestrichelt', 'Ohne Pfeil', 'Mit Pfeil', 'Linie', 'Ende', 'Beschriftung', 'Linienstil', 'Pfeilende', 'Erst einen Titel eingeben.'],
  en: ['Choose source', 'Choose target', 'Cancel', 'Solid', 'Dashed', 'No arrow', 'Arrow', 'Line', 'End', 'Label', 'Line style', 'Arrowhead', 'Enter a title first.'],
  fr: ['Choisir le départ', 'Choisir la cible', 'Annuler', 'Continu', 'Tirets', 'Sans flèche', 'Avec flèche', 'Ligne', 'Fin', 'Libellé', 'Style de ligne', 'Pointe', 'Saisissez un titre.'],
  'zh-CN': ['选择起点', '选择终点', '取消', '实线', '虚线', '无箭头', '带箭头', '线条', '末端', '标签', '线条样式', '箭头', '请先输入标题。'],
  ru: ['Выберите начало', 'Выберите цель', 'Отмена', 'Сплошная', 'Штриховая', 'Без стрелки', 'Со стрелкой', 'Линия', 'Конец', 'Подпись', 'Вид линии', 'Стрелка', 'Сначала введите заголовок.'],
} as const;

export function useWhiteboardLabels() {
  const [from, to, cancel, solid, dashed, none, arrow, line, end, label, style, tip, needTitle] = text[useUiLanguage()];
  return { from, to, cancel, solid, dashed, none, arrow, line, end, label, style, tip, needTitle };
}

export function EdgeAppearancePicker({ value, onChange, disabled = false }: {
  value: Appearance; onChange: (patch: Partial<Appearance>) => void; disabled?: boolean;
}) {
  const t = useWhiteboardLabels();
  return <div className="wb-edge-style-controls">
    <div role="group" aria-label={t.style} data-wb-field="line-style" tabIndex={-1}><span>{t.line}</span>
      <div>{(['solid', 'dashed'] as const).map(lineStyle => <button type="button" key={lineStyle} disabled={disabled}
        aria-pressed={value.lineStyle === lineStyle} onClick={() => onChange({ lineStyle })}>
        <span className={`wb-line-sample is-${lineStyle}`} aria-hidden="true" />{t[lineStyle]}</button>)}</div></div>
    <div role="group" aria-label={t.tip}><span>{t.end}</span>
      <div>{(['none', 'arrow'] as const).map(endMarker => <button type="button" key={endMarker} disabled={disabled}
        aria-pressed={value.endMarker === endMarker} onClick={() => onChange({ endMarker })}>
        {endMarker === 'arrow' ? <ArrowRight size={15} aria-hidden="true" /> : <Minus size={15} aria-hidden="true" />}{t[endMarker]}</button>)}</div></div>
  </div>;
}

interface ConnectorOptions {
  projectId: string;
  enabled: boolean;
  nodes: { id: string; title: string }[];
  edges: Link[];
  onReady: (connection: Connection) => void;
  draft: Link | null;
  flowApi: RefObject<ReactFlowInstance | null>;
  focusLabel: () => void;
  cancelDraft?: () => void;
}

const nodeSelector = '.react-flow__node[data-id]';
const controlSelector = 'input, textarea, select, button, a, label, [contenteditable]:not([contenteditable=false]), [role=textbox], .nodrag, .react-flow__resize-control';
type BoxDrag = {
  pointer: number; source: HTMLElement; id: string; x: number; y: number;
  moved: boolean; target?: HTMLElement;
};

/** Keep the temporary line in client coordinates over the canvas, outside React Flow's zoom transform. */
function useBoxDrag(picking: boolean, sourceAllowed: (id: string) => boolean, valid: (pair: Link) => boolean,
  connect: (pair: Link) => void) {
  const active = useRef<BoxDrag | null>(null);
  const suppressClick = useRef(false);
  const line = useRef<SVGLineElement>(null);

  function clear() {
    const drag = active.current;
    if (!drag) return;
    active.current = null;
    delete drag.source.dataset.wbEndpoint;
    if (drag.target) delete drag.target.dataset.wbEndpoint;
    line.current?.removeAttribute('visibility');
    if (drag.source.hasPointerCapture?.(drag.pointer)) drag.source.releasePointerCapture(drag.pointer);
  }
  useLayoutEffect(() => {
    if (!picking) return;
    window.addEventListener('blur', clear);
    return () => { window.removeEventListener('blur', clear); clear(); };
  }, [picking]);
  // A live refresh may remove a captured node. Its lostpointercapture then goes to the document.
  useLayoutEffect(() => {
    const drag = active.current;
    if (drag && (!drag.source.isConnected || !sourceAllowed(drag.id))) clear();
  });

  function down(event: ReactPointerEvent<HTMLDivElement>) {
    if (active.current) return;
    suppressClick.current = false;
    if (!picking || event.button !== 0 || !event.isPrimary || !(event.target instanceof Element)) return;
    const source = event.target.closest<HTMLElement>(nodeSelector);
    const id = source?.dataset.id;
    if (!source || !id || !sourceAllowed(id) || event.target.closest('.react-flow__handle,' + controlSelector)) return;
    // Capture on the node itself so a stationary click still follows the existing two-click path.
    source.setPointerCapture(event.pointerId);
    event.preventDefault();
    event.stopPropagation();
    active.current = { pointer: event.pointerId, source, id, x: event.clientX, y: event.clientY, moved: false };
  }
  function move(event: ReactPointerEvent<HTMLDivElement>) {
    const drag = active.current;
    if (!drag || drag.pointer !== event.pointerId) return;
    if (!drag.moved && Math.hypot(event.clientX - drag.x, event.clientY - drag.y) < 4) return;
    drag.moved = true;
    suppressClick.current = true;
    const canvas = event.currentTarget;
    const bounds = canvas.getBoundingClientRect();
    const hit = document.elementFromPoint(event.clientX, event.clientY);
    const box = hit?.closest<HTMLElement>(nodeSelector);
    const id = box?.dataset.id;
    const target = box && id && canvas.contains(box) && !hit?.closest(controlSelector) &&
      valid({ sourceId: drag.id, targetId: id }) ? box : undefined;
    if (drag.target !== target) {
      if (drag.target) delete drag.target.dataset.wbEndpoint;
      drag.target = target;
      if (target) target.dataset.wbEndpoint = 'target';
    }
    if (!drag.source.dataset.wbEndpoint) drag.source.dataset.wbEndpoint = 'source';
    if (line.current) {
      line.current.setAttribute('x1', String(drag.x - bounds.left));
      line.current.setAttribute('y1', String(drag.y - bounds.top));
      line.current.setAttribute('x2', String(event.clientX - bounds.left));
      line.current.setAttribute('y2', String(event.clientY - bounds.top));
      line.current.setAttribute('visibility', 'visible');
    }
  }
  function end(event: ReactPointerEvent<HTMLDivElement>) {
    const drag = active.current;
    if (!drag || event.pointerId !== drag.pointer) return;
    if (event.type === 'pointerup') move(event);
    else suppressClick.current = true;
    const targetId = drag.target?.dataset.id;
    clear();
    if (event.type === 'pointerup' && targetId && drag.source.isConnected) connect({ sourceId: drag.id, targetId });
  }
  return {
    suppressClick,
    events: { onPointerDownCapture: down, onPointerMoveCapture: move, onPointerUpCapture: end,
      onPointerCancelCapture: end, onLostPointerCaptureCapture: end,
      // A finger also sends touch events, and the canvas would pan away under the line.
      onTouchStartCapture: (event: ReactTouchEvent<HTMLDivElement>) => { if (active.current) event.stopPropagation(); } },
    preview: picking && <svg className="wb-connection-gesture" aria-hidden="true" visibility="hidden"><line ref={line} /></svg>,
  };
}

/** Port drags, direct gestures, keyboard and clicks all prepare the same editable draft. */
export function useWhiteboardConnector({ projectId, enabled, nodes, edges, onReady, draft, flowApi, focusLabel, cancelDraft }: ConnectorOptions) {
  const tx = useWorkspaceText();
  const hint = useWhiteboardHints();
  const t = useWhiteboardLabels();
  const [first, setFirst] = useState<{ projectId: string; id: string; target: boolean } | null>(null);
  const available = enabled && nodes.length >= 2;
  const anchor = available && first?.projectId === projectId && (!first.id || nodes.some(item => item.id === first.id)) ? first : null;
  const picking = Boolean(anchor);
  const title = nodes.find(item => item.id === anchor?.id)?.title;
  const prompt = anchor?.id && !anchor.target ? t.to : t.from;
  const stop = () => setFirst(null);
  useEffect(() => { if (!anchor && first) setFirst(null); }, [anchor, first]);
  useEffect(() => {
    if (!picking && !cancelDraft) return;
    function escape(event: KeyboardEvent) {
      if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing) return;
      event.preventDefault();
      if (picking) stop();
      else cancelDraft?.();
    }
    window.addEventListener('keydown', escape);
    return () => window.removeEventListener('keydown', escape);
  }, [picking, cancelDraft]);

  function valid({ source, target }: Pick<Connection, 'source' | 'target'>) {
    return available && source !== target && nodes.some(item => item.id === source) && nodes.some(item => item.id === target)
      && !edges.some(edge => edge.sourceId === source && edge.targetId === target);
  }
  function finish(connection: Connection) {
    if (!valid(connection)) return;
    stop();
    onReady(connection);
  }
  const pair = (id: string) => ({
    source: anchor?.target ? id : anchor?.id ?? '', target: anchor?.target ? anchor.id : id,
    sourceHandle: null, targetHandle: null,
  });
  function begin(id = '', target = false) {
    if (available && (!id || nodes.some(node => node.id === id))) setFirst({ projectId, id, target });
  }
  function pick(id: string) {
    if (!anchor) return false;
    if (id === anchor.id) stop();
    else if (!anchor.id) begin(id);
    else finish(pair(id));
    return true;
  }
  const drag = useBoxDrag(picking, id => nodes.some(node => node.id === id),
    ({ sourceId: source, targetId: target }) => valid({ source, target }),
    ({ sourceId: source, targetId: target }) => finish({ source, target, sourceHandle: null, targetHandle: null }));
  function clickPort(event: ReactMouseEvent<HTMLDivElement>) {
    if (drag.suppressClick.current && event.detail > 0) {
      drag.suppressClick.current = false;
      event.preventDefault(); event.stopPropagation(); return;
    }
    if (!(event.target instanceof Element)) return;
    const handle = event.target.closest<HTMLElement>('.react-flow__handle[data-nodeid]');
    if (!handle?.dataset.nodeid) return;
    event.stopPropagation();
    if (!pick(handle.dataset.nodeid)) begin(handle.dataset.nodeid, handle.classList.contains('target'));
  }
  const onConnectEnd: OnConnectEnd = (event, state) => {
    if (state.isValid || !state.fromNode || !available) return;
    const touch = 'changedTouches' in event ? event.changedTouches[0] : null;
    const element = touch ? document.elementFromPoint(touch.clientX, touch.clientY) : event.target;
    if (!(element instanceof Element) || element.closest('.react-flow__handle')) return;
    const id = element.closest<HTMLElement>('.react-flow__node[data-id]')?.dataset.id;
    if (!id) return;
    const reverse = state.fromHandle?.type === 'target';
    finish({ source: reverse ? id : state.fromNode.id, target: reverse ? state.fromNode.id : id, sourceHandle: null, targetHandle: null });
  };
  return {
    available, picking, begin, pick, stop, canvasProps: { ...drag.events, onClickCapture: clickPort }, preview: drag.preview,
    flowProps: { connectOnClick: false, onConnect: finish, onConnectEnd, nodesConnectable: available,
      isValidConnection: (link: Connection | Edge) => valid(link) },
    navigation: draft && cancelDraft && <div className="wb-connector-picker wb-connector-preview" role="group"
      aria-label={tx('Verbindung') + ' · ' + tx('Entwurf')}>
      {([draft.sourceId, draft.targetId] as const).map((id, index) => {
        const node = nodes.find(item => item.id === id);
        return <span key={id}>{index === 1 && <ArrowRight size={14} aria-hidden="true" />}
          <button type="button" className="text-button" disabled={!node} title={node?.title}
            onClick={() => void flowApi.current?.fitView({ nodes: [{ id }], ...whiteboardFocus, duration: motionTime(160) })}>
            <bdi>{node?.title ?? '—'}</bdi>
          </button>
        </span>;
      })}
      <button className="icon-button" type="button" onClick={focusLabel} aria-label={t.label} title={t.label}><Pencil size={15} /></button>
      <button className="icon-button" type="button" onClick={cancelDraft} aria-label={tx('Entwurf verwerfen')} title={tx('Entwurf verwerfen') + ' (Esc)'}><X size={16} /></button>
    </div>,
    chooser: anchor && <div className="wb-connector-picker" role="group" aria-label={tx('Zwei Elemente verbinden')}>
      <label><span aria-live="polite">{title ? title + ' · ' + prompt : hint.connect}</span>
        <select value="" aria-label={prompt} onChange={event => pick(event.currentTarget.value)}>
          <option value="" disabled>{prompt}…</option>
          {nodes.filter(node => node.id !== anchor.id).map(node => <option key={node.id} value={node.id}
            disabled={!!anchor.id && !valid(pair(node.id))}>{node.title} · #{node.id.slice(0, 6)}</option>)}
        </select>
      </label>
      <button type="button" className="icon-button" aria-label={t.cancel} title={t.cancel + ' (Esc)'} onClick={stop}><X size={16} /></button>
    </div>,
  };
}
