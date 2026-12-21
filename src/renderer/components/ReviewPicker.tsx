import { useEffect, useRef } from 'react';
import { GripVertical } from 'lucide-react';
import type { BoardReviewer } from '../../shared/board-reviews';
import { boardLabels } from '../board-language';
import { ReviewIcon } from './BoardReviewPanel';
import { reviewProfile, type ReviewData } from './useBoardReviewData';

interface Drag {
  pointer: number; x: number; y: number;
  active: boolean; target?: HTMLElement | null; frame?: number;
}

function edgeDelta(position: number, start: number, end: number) {
  return position < start + 32 ? -9 : position > end - 32 ? 9 : 0;
}

/** Separate pointer gesture for reviewers. Never start the board's card-move protocol. */
export function ReviewPicker({ role, model, selected, disabled, activate, assign }: {
  role: BoardReviewer; model: ReviewData; selected: boolean; disabled: boolean;
  activate: () => void; assign: (id: string) => void;
}) {
  const { names, agents, language, t, byCard } = model;
  const agent = role.agentId && agents.get(role.agentId);
  const title = names.get(role.id);
  const name = role.advisoryOnly ? t('optional') : agent ? reviewProfile(agent, language) : boardLabels(language)('unassigned');
  const drag = useRef<Drag | null>(null);
  const ghost = useRef<HTMLSpanElement>(null);
  const suppress = useRef(false);

  function cancel() {
    const d = drag.current;
    if (!d) return;
    if (d.frame !== undefined) cancelAnimationFrame(d.frame);
    if (d.target) delete d.target.dataset.reviewHover;
    if (ghost.current) ghost.current.hidden = true;
    suppress.current = d.active;
    drag.current = null;
  }

  useEffect(() => {
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && drag.current) { event.preventDefault(); cancel(); }
    };
    document.addEventListener('keydown', escape, true);
    window.addEventListener('blur', cancel);
    return () => { document.removeEventListener('keydown', escape, true); window.removeEventListener('blur', cancel); cancel(); };
  }, []);
  useEffect(() => { if (disabled) cancel(); }, [disabled]);

  function draw() {
    const d = drag.current;
    const label = ghost.current;
    if (!d || !label) return;
    const element = document.elementFromPoint(d.x, d.y);
    const target = element?.closest<HTMLElement>('[data-review-target]');
    const id = target?.dataset.reviewTarget;
    const used = id && byCard.get(id)?.some(check => check.role === role.id);
    if (d.target !== target && d.target) delete d.target.dataset.reviewHover;
    d.target = target;
    if (target) target.dataset.reviewHover = used ? 'taken' : role.kind;
    label.hidden = false;
    label.textContent = used ? t('already') : [title, id ? '#' + id.slice(0, 6) : name].join(' · ');
    label.style.left = Math.max(4, Math.min(d.x + 14, innerWidth - label.offsetWidth - 8)) + 'px';
    label.style.top = Math.max(4, d.y - 44) + 'px';
    const scroll = element?.closest('.board-scroll, .planner-table-view, .team-planner-table');
    if (scroll) {
      const col = element?.closest('.column-body') ?? scroll;
      const rect = scroll.getBoundingClientRect();
      const bounds = col.getBoundingClientRect();
      scroll.scrollLeft += edgeDelta(d.x, rect.left, rect.right);
      const dy = edgeDelta(d.y, Math.max(rect.top, bounds.top), Math.min(rect.bottom, bounds.bottom));
      const previous = col.scrollTop;
      col.scrollTop += dy;
      if (col !== scroll && col.scrollTop === previous) scroll.scrollTop += dy;
    }
    d.frame = requestAnimationFrame(draw);
  }

  return <>
    <button type="button" className="review-pick" data-review-kind={role.kind} aria-pressed={selected}
      disabled={disabled} title={[title, name, t('hint')].join(' · ')} onClick={event => {
        if (!suppress.current || event.detail === 0) activate();
        suppress.current = false;
      }}
      onPointerDown={event => {
        if (event.button !== 0 || !event.isPrimary || drag.current || disabled) return;
        suppress.current = false;
        event.currentTarget.setPointerCapture(event.pointerId);
        drag.current = { pointer: event.pointerId, x: event.clientX, y: event.clientY, active: false };
      }}
      onPointerMove={event => {
        const d = drag.current;
        if (!d || d.pointer !== event.pointerId) return;
        if (!d.active && Math.hypot(event.clientX - d.x, event.clientY - d.y) < 6) return;
        d.x = event.clientX; d.y = event.clientY;
        if (!d.active) { d.active = true; draw(); }
      }}
      onPointerUp={event => {
        const d = drag.current;
        if (!d || d.pointer !== event.pointerId) return;
        const id = d.active && document.elementFromPoint(event.clientX, event.clientY)
          ?.closest<HTMLElement>('[data-review-target]')?.dataset.reviewTarget;
        cancel();
        if (id) assign(id);
      }}
      onPointerCancel={cancel} onLostPointerCapture={cancel}>
      <GripVertical size={14} aria-hidden />
      <span className="review-icon"><ReviewIcon kind={role.kind} /></span>
      <span><b>{title}</b><small>{name}</small></span>
    </button>
    <span ref={ghost} hidden className="review-ghost" data-review-kind={role.kind} aria-hidden />
  </>;
}
