import { useCallback, useEffect, useMemo, useState, type ReactNode, type RefObject } from 'react';
import type { Edge, Node, NodeChange, ReactFlowInstance } from '@xyflow/react';
import type { WhiteboardNode } from '../../shared/types';
import type { WhiteboardChange } from '../../shared/whiteboard-changes';
import { useUiLanguage } from '../ui-language';
import { chosenChanges, drawnBox, fitsBoard, previewProposal, proposalParts, proposedWhole, type DrawAreas, type ProposalBoard, type ProposalPart, type ProposedLook } from '../whiteboard-proposal-parts';
import { namedEdges } from './canvas-language';
import { useProposalText } from './whiteboard-proposal-language';
import { whiteboardFocus } from './WhiteboardShortcuts';
import { motionTime } from '../whiteboard-motion';
import './whiteboard-proposal.css';

type Offer = { scope: string; changes: WhiteboardChange[]; off: ReadonlySet<string>; after: boolean };
const nothing: ReadonlySet<string> = new Set();

/** Edits a person is comparing. They belong to one selection and end with it. */
export function useWhiteboardProposal(scope: string, board: ProposalBoard,
  titleOf: (node: WhiteboardNode) => string, look?: ProposedLook, drawAreas?: DrawAreas) {
  const { marks } = useProposalText(), language = useUiLanguage();
  const [offer, setOffer] = useState<Offer | null>(null);
  const [sizes, setSizes] = useState<ReadonlyMap<string, { width: number; height: number }>>(new Map());
  const current = offer?.scope === scope ? offer : null;
  useEffect(() => setOffer(old => old?.scope === scope ? old : null), [scope]);
  const { changes = [], off = nothing, after = false } = current ?? {};
  const parts = useMemo(() => current ? proposalParts(current.changes, board, titleOf) : [], [current, board, titleOf]);
  const chosen = useMemo(() => current ? chosenChanges(current.changes, current.off, board) : [], [current, board]);
  /** Parts that someone else has changed since. The rest can still be saved. */
  const outdated = useMemo(() => new Set(current && !fitsBoard(chosen, board) ? parts.filter(part => {
    const others = parts.filter(other => other !== part && !part.needs.includes(other.key)).map(other => other.key);
    return !fitsBoard(chosenChanges(current.changes, new Set([...others, ...current.off]), board), board);
  }).map(part => part.key) : []), [current, chosen, parts, board]);
  const preview = useCallback(<N extends Node>(flow: { nodes: N[]; edges: Edge[] }) => {
    if (!after) return flow;
    const { nodes, edges } = previewProposal(flow, chosen, board, marks, sizes, look, drawAreas);
    const boxes = [...board.nodes.map(node => ({ id: node.id, title: titleOf(node) })), ...chosen.filter(change => change.kind === 'create-node')];
    return { nodes, edges: edges.map(edge => edge.ariaLabel ? edge : namedEdges(language, [edge], boxes)[0]!) };
  }, [after, chosen, board, marks, sizes, look, drawAreas, titleOf, language]);
  /** With a proposal that reaches into other levels: everything as it would be afterwards. */
  const whole = useMemo(() => after ? proposedWhole(chosen, board) : null, [after, chosen, board]);
  const edit = (values: Partial<Offer>) => setOffer(old => old && { ...old, ...values });
  return {
    open: changes.length > 0, changes, parts, chosen, off, after, outdated, whole,
    /** An answer without edits leaves the proposal as it is. */
    offer(next: WhiteboardChange[]) {
      if (next.length) setOffer(old => ({ scope, changes: next, off: old?.scope === scope ? old.off : nothing, after: true }));
    },
    choose(keys: readonly string[], on: boolean) {
      const next = new Set(off);
      for (const key of keys) if (on) next.delete(key); else next.add(key);
      edit({ off: next, after: true });
    },
    show: (value: boolean) => edit({ after: value }),
    discard: () => setOffer(null),
    preview,
    /** Everything the proposal touches, once the canvas knows how large the new boxes are. */
    touched: changes.every(change => !drawnBox(change, board) || sizes.has(change.id)) ? parts.flatMap(part => [...part.boxes,
      ...(part.group === 'move' ? part.boxes.map(id => 'proposal-from:' + id) : [])]) : [],
    /** New boxes are not saved yet, so their size is kept here. */
    measure(updates: Iterable<NodeChange>) {
      const found = [...updates].flatMap(item => item.type === 'dimensions' && item.dimensions && changes.some(change => change.kind === 'create-node' && change.id === item.id)
        ? [[item.id, item.dimensions] as const] : []);
      if (found.length) setSizes(old => new Map([...old, ...found]));
    },
  };
}
export type ProposalReview = ReturnType<typeof useWhiteboardProposal>;

/** Bring a new proposal into view once, and again when a docking chat takes room from the canvas. */
export function useProposalView(review: ProposalReview, canvas: RefObject<HTMLElement | null>, flow: RefObject<ReactFlowInstance | null>) {
  const measured = review.touched.length > 0;
  useEffect(() => {
    const surface = canvas.current?.querySelector('.react-flow');
    if (!measured || !surface || typeof ResizeObserver === 'undefined') return;
    const boxes = review.touched.map(id => ({ id }));
    const observer = new ResizeObserver(() => { void flow.current?.fitView({ nodes: boxes, ...whiteboardFocus, maxZoom: 1, duration: motionTime(280) }); });
    observer.observe(surface);
    return () => observer.disconnect();
  }, [review.changes, measured]);
}

function PartDetail({ part }: { part: ProposalPart }) {
  const t = useProposalText();
  const { before, after } = part;
  // The place above the list already says that these are waiting cards.
  if (part.card) return part.into ? null : <small>{t.marks.card}</small>;
  if (part.group === 'add') return <>{part.board && <small>{t.newBoard}</small>}{after?.description && <small>{after.description}</small>}</>;
  if (part.group === 'remove') return part.lines ? <small>{t.lines}: {part.lines}</small> : null;
  if (part.group === 'line') return <small>{before && <del>{before.label || t.marks.remove}</del>}{before && after && ' '}{after && <ins>{after.label || t.marks.add}</ins>}</small>;
  if (part.group !== 'edit') return null;
  return <>{(['title', 'description'] as const).map(field => after?.[field] === undefined ? null
    : <small key={field}>{before?.[field] && <del>{before[field]}</del>} <ins>{after[field] || t.empty}</ins></small>)}
    {after?.shape && <small>{t.shape}</small>}</>;
}

/** The canvas already shows a long proposal. What would go missing is always listed. */
function Parts({ folded, children }: { folded?: string; children: ReactNode }) {
  const list = <div className="wb-proposal-parts">{children}</div>;
  return folded ? <details className="wb-proposal-pick"><summary>{folded}</summary>{list}</details> : list;
}

/** Compare, choose and apply. Nothing on the canvas is saved before the last step. */
export function WhiteboardProposal({ review, team, folded, busy, blocked, onApply, onShow, onReveal, note, reasons }: {
  review: ProposalReview; team?: boolean; /** A long list opens on request. */ folded?: boolean; busy: boolean; blocked: boolean; onApply: () => void; onShow: (boxes: string[]) => void;
  /** Set while something covers the canvas. */
  onReveal?: () => void;
  /** What a person should know before applying it. */
  note?: string;
  /** Why the cards of a place belong there. */
  reasons?: ReadonlyMap<string, string>;
}) {
  const t = useProposalText();
  if (!review.open) return null;
  const { parts, off, after, outdated } = review;
  const possible = (part: ProposalPart) => !part.needs.some(key => off.has(key));
  const on = (part: ProposalPart) => possible(part) && !off.has(part.key);
  const count = parts.filter(on).length;
  // Cards that find a place are listed by that place, everything else by what happens to it.
  const groups = (Object.keys(t.groups) as Array<ProposalPart['group']>).flatMap(group => {
    const items = parts.filter(part => part.group === group);
    return [...new Set(items.map(part => part.into?.id))].map(id => {
      const own = items.filter(part => part.into?.id === id), into = own[0]!.into;
      return { key: group + ':' + (id ?? ''), items: own, fresh: into?.fresh ? t.newColumn : into?.board && t.newBoard, reason: into && reasons?.get(into.id),
        title: !into ? t.groups[group] : into.title === null ? t.gone : into.title || t.canvas };
    });
  });
  return <section className="wb-proposal" aria-label={t.title}>
    <header><h4>{t.title}</h4>
      <div role="group" aria-label={t.title}>{([[false, t.before], [true, t.after]] as const).map(([value, label]) =>
        <button key={label} type="button" aria-pressed={after === value} onClick={() => review.show(value)}>{label}</button>)}</div>
    </header>
    {onReveal && <button type="button" className="secondary-button" onClick={onReveal}>{t.reveal}</button>}
    <Parts folded={folded && parts.length > 5 && !outdated.size && !parts.some(part => part.group === 'remove') ? t.pick : undefined}>{groups.map(({ key, title, fresh, reason, items }) => {
      const active = items.filter(on).length;
      return <fieldset key={key} disabled={busy}><legend>{items.length > 1
        ? <label><input type="checkbox" checked={active === items.length} ref={node => { if (node) node.indeterminate = active > 0 && active < items.length; }}
            onChange={() => review.choose(items.map(part => part.key), active < items.length)} />{title} <span>{active}/{items.length}</span></label>
        : title}</legend>
        {(fresh || reason) && <p>{fresh && <em>{fresh}</em>} {reason}</p>}
        <ul>{items.map(part => <li key={part.key} className={on(part) ? '' : 'is-off'}>
          <input type="checkbox" aria-label={title + ': ' + part.title} checked={on(part)} disabled={!possible(part)}
            onChange={event => review.choose([part.key], event.target.checked)} />
          <div><button type="button" title={t.show} disabled={!part.boxes.length} onClick={() => { onReveal?.(); onShow(part.boxes); }}>{part.title}</button>{outdated.has(part.key) && <small className="wb-proposal-outdated">{t.changed}</small>}<PartDetail part={part} /></div>
        </li>)}</ul>
      </fieldset>;
    })}</Parts>
    {outdated.size > 0 && !busy && <p role="alert">{t.outdated}</p>}
    {note && <p role="note">{note}</p>}
    <footer><button type="button" className="primary-button" disabled={busy || blocked || !count || outdated.size > 0} onClick={onApply}>{busy ? t.applying : t.apply + ' · ' + count}</button>
      <button type="button" className="text-button" disabled={busy} onClick={review.discard}>{t.discard}</button></footer>
    <small>{team ? t.teamDraft : t.draft}</small>
  </section>;
}
