import { useRef } from 'react';
import { ArrowLeft, ArrowRight } from 'lucide-react';
import type { WhiteboardNode } from '../../shared/types';
import type { whiteboardInside } from '../../shared/whiteboard-levels';
import { useWhiteboardLevelText } from './whiteboard-level-language';
import './whiteboard-path.css';

export type PathDrop = '' | 'ready' | 'over';

/** More names than this do not fit beside the actions. The levels between move behind the dots. */
const SHOWN = 3;

/** Where the open sub-board lies, with the way back. Every name leads to its level. A box dropped here goes one level up. */
export function WhiteboardPath({ path, inside, onOpen, drop, heading: Heading = 'h2' }: {
  path: readonly WhiteboardNode[]; inside: ReturnType<typeof whiteboardInside>; onOpen: (boardId: string | null) => void; heading?: 'h2' | 'h3';
  /** A box is on its way, or already held over the names. */ drop?: PathDrop;
}) {
  const text = useWhiteboardLevelText();
  const more = useRef<HTMLDetailsElement>(null);
  const here = path.at(-1)!;
  const above = [{ id: null, title: text.main }, ...path.slice(0, -1)];
  const parent = above.at(-1)!;
  const hidden = above.length > SHOWN ? above.slice(1, -1) : [];
  const step = (level: { id: string | null; title: string }) => <li key={level.id ?? ''} data-parent={level === parent || undefined}>
    <button type="button" title={level.title} onClick={() => onOpen(level.id)}>{level.title}</button><span aria-hidden="true">/</span></li>;
  return <div className="wb-path-head" data-drop={drop || undefined}>
    <button type="button" className="wb-path-back" aria-label={text.back(parent.title)} title={text.back(parent.title)} onClick={() => onOpen(parent.id)}>
      <ArrowLeft size={18} aria-hidden="true" /></button>
    <nav className="wb-path" aria-label={text.path}><ol>
      {above.filter(level => !hidden.includes(level as WhiteboardNode)).flatMap((level, depth) => [step(level), depth === 0 && hidden.length > 0 && <li key="more">
        <details ref={more} onKeyDown={event => {
          if (event.key !== 'Escape') return;
          event.stopPropagation(); event.currentTarget.open = false; event.currentTarget.querySelector('summary')?.focus();
        }} onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) event.currentTarget.open = false; }}>
          <summary aria-label={text.more} title={text.more}>…</summary>
          <ul>{hidden.map(level => <li key={level.id}><button type="button" onClick={() => { if (more.current) more.current.open = false; onOpen(level.id); }}>{level.title}</button></li>)}</ul>
        </details><span aria-hidden="true">/</span></li>])}
      <li aria-current="page"><Heading title={here.title}>{here.title}</Heading></li>
    </ol></nav>
    <p>{here.description.split('\n')[0] || text.count(inside)}</p>
  </div>;
}

/** The lower edge of a sub-board on the canvas: how much lies in it, and the way in. */
export function SubBoardFoot({ title, inside }: { title: string; inside: ReturnType<typeof whiteboardInside> }) {
  const text = useWhiteboardLevelText();
  return <div className="wb-sub-board-foot"><span>{text.count(inside)}</span><button type="button" className="wb-sub-board-open nodrag nopan"
    aria-label={text.openNamed(title)} onKeyDown={event => event.stopPropagation()}>{text.open}<ArrowRight size={14} aria-hidden="true" /></button></div>;
}
