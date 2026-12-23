import { useLayoutEffect, useRef, useState, type DragEvent, type KeyboardEvent } from 'react';
import { ArrowDown, ArrowUp, GripVertical } from 'lucide-react';
import type { TeamIdeaRow } from '../../shared/team-trello';
import { useUiLanguage } from '../ui-language';
import { ideasCopy } from './ideas-language';

const DRAG_TYPE = 'application/x-branchloom-team-idea';
type Step = 'up' | 'down';
type Send = (ideaId: string, targetId: string, after: boolean) => Promise<void>;

function moved(ideas: TeamIdeaRow[], ideaId: string, targetId: string, after: boolean): TeamIdeaRow[] {
  const idea = ideas.find(item => item.id === ideaId), rest = ideas.filter(item => item.id !== ideaId);
  const target = rest.findIndex(item => item.id === targetId);
  if (!idea || target < 0) return ideas;
  rest.splice(target + (after ? 1 : 0), 0, idea);
  return rest;
}

const lowerHalf = ({ currentTarget, clientY }: DragEvent) => {
  const { top, height } = currentTarget.getBoundingClientRect();
  return clientY > top + height / 2;
};

/** The list answers at once. The team server confirms one move after the other, because each one builds on the last. */
export function useTeamIdeaOrder({ shown, send, onMove, onLost }: {
  /** The ideas in view, so that a filter never hides the result of a move. */
  shown: TeamIdeaRow[]; send: Send;
  onMove(place: (ideas: TeamIdeaRow[]) => TeamIdeaRow[], index: number): void;
  onLost(): void;
}) {
  const t = ideasCopy[useUiLanguage()];
  const [placed, setPlaced] = useState('');
  const [dragging, setDragging] = useState<string>();
  const [drop, setDrop] = useState<{ id: string; after: boolean }>();
  const list = useRef<HTMLUListElement>(null);
  const focus = useRef<{ id: string; step: Step }>(undefined);
  const queue = useRef({ last: Promise.resolve(), waiting: 0, lost: false, count: 0 });
  useLayoutEffect(() => {
    const target = focus.current;
    if (!target) return;
    focus.current = undefined;
    const buttons = [...list.current?.querySelectorAll<HTMLButtonElement>('[data-move]') ?? []].filter(item => item.dataset.move === target.id && !item.disabled);
    (buttons.find(item => item.dataset.step === target.step) ?? buttons[0])?.focus();
  });

  function move(idea: TeamIdeaRow, target: TeamIdeaRow | undefined, after: boolean, step?: Step) {
    if (!target || target.id === idea.id) return;
    const index = moved(shown, idea.id, target.id, after).indexOf(idea);
    if (step) focus.current = { id: idea.id, step };
    setPlaced(t.placed.replace(/\{(title|n|total)\}/g, (_, name) => name === 'title' ? idea.title : String(name === 'n' ? index + 1 : shown.length)));
    onMove(ideas => moved(ideas, idea.id, target.id, after), index);
    const state = queue.current;
    state.waiting++; state.count++;
    state.last = state.last.then(async () => {
      try { if (!state.lost) await send(idea.id, target.id, after); }
      catch { state.lost = true; }
      if (--state.waiting || !state.lost) return;
      state.lost = false;
      setPlaced('');
      onLost();
    });
  }

  function key(event: KeyboardEvent, idea: TeamIdeaRow) {
    const index = shown.indexOf(idea);
    const targets: Record<string, [TeamIdeaRow | undefined, Step]> = { ArrowUp: [shown[index - 1], 'up'], ArrowDown: [shown[index + 1], 'down'], Home: [shown[0], 'up'], End: [shown.at(-1), 'down'] };
    const found = targets[event.key];
    if (!found) return;
    event.preventDefault();
    move(idea, found[0], found[1] === 'down', found[1]);
  }

  return {
    list, placed,
    /** A list that was loaded while a move was on its way still has the old order. NaN never equals anything, so nobody uses it. */
    changes: () => queue.current.waiting ? NaN : queue.current.count,
    row: (idea: TeamIdeaRow) => ({
      draggable: true, 'data-drop': drop?.id === idea.id ? drop.after ? 'after' : 'before' : undefined, className: dragging === idea.id ? 'dragging' : undefined,
      onDragStart(event: DragEvent) { event.dataTransfer.setData(DRAG_TYPE, idea.id); event.dataTransfer.effectAllowed = 'move'; setDragging(idea.id); },
      onDragEnd() { setDragging(undefined); setDrop(undefined); },
      onDragOver(event: DragEvent) {
        if (!dragging || dragging === idea.id) return;
        event.preventDefault(); event.dataTransfer.dropEffect = 'move';
        const after = lowerHalf(event);
        setDrop(place => place?.id === idea.id && place.after === after ? place : { id: idea.id, after });
      },
      onDragLeave(event: DragEvent) { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDrop(undefined); },
      onDrop(event: DragEvent) {
        const source = dragging && event.dataTransfer.getData(DRAG_TYPE) === dragging ? shown.find(item => item.id === dragging) : undefined;
        setDragging(undefined); setDrop(undefined);
        if (!source) return;
        event.preventDefault();
        move(source, idea, lowerHalf(event));
      },
    }),
    controls: (idea: TeamIdeaRow) => <div className="team-idea-move" onKeyDown={event => key(event, idea)}>
      <GripVertical size={15} aria-hidden />
      <button type="button" className="icon-button" data-move={idea.id} data-step="up" disabled={idea === shown[0]} aria-label={t.up.replace('{title}', () => idea.title)}
        onClick={() => move(idea, shown[shown.indexOf(idea) - 1], false, 'up')}><ArrowUp size={16} aria-hidden /></button>
      <button type="button" className="icon-button" data-move={idea.id} data-step="down" disabled={idea === shown.at(-1)} aria-label={t.down.replace('{title}', () => idea.title)}
        onClick={() => move(idea, shown[shown.indexOf(idea) + 1], true, 'down')}><ArrowDown size={16} aria-hidden /></button>
    </div>,
  };
}
