import { useEffect, useId, useRef } from 'react';
import type { WhiteboardEdge, WhiteboardNode } from '../../shared/types';
import type { useWhiteboardMove } from '../whiteboard-move';
import { useWhiteboardLevelText } from './whiteboard-level-language';
import './whiteboard-move.css';

/** Where the marked items go, and what becomes of their connections. Nothing moves before the person confirms it. */
export function WhiteboardMove({ move, nodes, boards, above, busy, refused, onMove, onCancel }: {
  move: ReturnType<typeof useWhiteboardMove>; nodes: readonly WhiteboardNode[];
  /** Sub-boards on the open level that are not marked themselves, with what they hold. */
  boards: ReadonlyArray<{ id: string; title: string; holds: string }>;
  above?: { id: string | null; title: string }; busy: boolean;
  /** Why this person may not move what is marked. */
  refused?: string; onMove: () => void; onCancel: () => void;
}) {
  const text = useWhiteboardLevelText();
  const id = useId();
  const panel = useRef<HTMLFormElement>(null);
  const { open, plan } = move;
  useEffect(() => {
    panel.current?.scrollIntoView?.({ block: 'nearest' });
    panel.current?.querySelector<HTMLInputElement>('input:checked')?.focus({ preventScroll: true });
  }, []);
  if (!open || !plan) return null;
  const fresh = open.to === open.fresh;
  const titles = new Map(nodes.map(node => [node.id, node.title]));
  const line = (edge: Pick<WhiteboardEdge, 'sourceId' | 'targetId'>) => [edge.sourceId, edge.targetId].map(end => titles.get(end) ?? (open.name.trim() || text.board)).join(' → ');
  const shown = typeof plan === 'string' ? null : plan;
  const kinds = shown && { boards: shown.nodeIds.filter(node => nodes.find(item => item.id === node)?.subBoard).length };
  const option = (value: string | null, title: string, note?: string) => <label key={value ?? ''}>
    <input type="radio" name={id} checked={open.to === value} disabled={busy} onChange={() => move.choose(value)} /><span>{title}</span>{note && <small>{note}</small>}</label>;
  return <form ref={panel} className="wb-move" aria-labelledby={id + '-title'}
    onSubmit={event => { event.preventDefault(); if (move.input && !busy && !refused) onMove(); }}
    onKeyDown={event => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); onCancel(); } }}>
    <h3 id={id + '-title'}>{text.moveTitle}</h3>
    <fieldset><legend>{text.moveWhere}</legend>
      {option(open.fresh, text.moveNew)}
      {fresh && <input type="text" className="wb-move-name" aria-label={text.moveName} maxLength={120} value={open.name} disabled={busy}
        onFocus={event => event.currentTarget.select()} onChange={event => move.rename(event.currentTarget.value)} />}
      {boards.map(board => option(board.id, board.title, board.holds))}
      {above && option(above.id, text.moveUp(above.title))}
    </fieldset>
    {shown && kinds && <p>{text.moveWith({ boxes: shown.nodeIds.length - kinds.boards, boards: kinds.boards, sections: shown.sectionIds.length, connections: shown.kept, lines: shown.lineIds.length })}</p>}
    {shown && (shown.joined.length > 0 || shown.removed.length > 0) && <div className="wb-move-lines"><h4>{text.moveChanged}</h4><ul>
      {shown.joined.flatMap(pair => pair.from.map(edge => <li key={edge.id}>{line(edge)} <small>{text.moveThen(line(pair))}</small></li>))}
      {shown.removed.map(edge => <li key={edge.id}>{line(edge)} <small>{text.moveGone}</small></li>)}
    </ul></div>}
    {shown && shown.blocked.length > 0 && <p role="alert">{text.moveBlocked(shown.blocked.map(line).join(', '))}</p>}
    {refused && <p role="alert">{refused}</p>}
    {plan === 'depth' && <p role="alert">{text.moveDeep}</p>}
    <div className="wb-actions"><button type="submit" className="primary-button" disabled={busy || !move.input || !!refused}>{text.move}</button>
      <button type="button" className="text-button" disabled={busy} onClick={onCancel}>{text.cancel}</button></div>
  </form>;
}
