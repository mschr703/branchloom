import { useSyncExternalStore } from 'react';
import { Maximize2, Minimize2 } from 'lucide-react';
import type { WhiteboardFull } from '../whiteboard-full';
import { useKeyHints } from './ShortcutKeys';
import { useWhiteboardHints } from './whiteboard-tool-language';
import './whiteboard-full.css';

const useIsFull = (full: WhiteboardFull) => useSyncExternalStore(full.watch, full.isOn);

export function WhiteboardFullToggle({ full }: { full: WhiteboardFull }) {
  const hints = useWhiteboardHints();
  const { hint, aria } = useKeyHints();
  const on = useIsFull(full), name = on ? hints.leaveFull : hints.full;
  return <button type="button" className="wb-full-toggle" aria-pressed={on} aria-label={name} aria-keyshortcuts={aria('wb:full')}
    title={on ? name + ' (Esc)' : name + hint('wb:full')} onClick={full.toggle}>
    {on ? <Minimize2 size={16} aria-hidden="true" /> : <Maximize2 size={16} aria-hidden="true" />}</button>;
}

/** Everyone else reaches the same through the button, so the handle is only for a pointer. */
export function WhiteboardFullHandle({ full }: { full: WhiteboardFull }) {
  const hints = useWhiteboardHints();
  return <div className="wb-full-handle" aria-hidden="true" title={useIsFull(full) ? hints.pullDown : hints.pullUp} onPointerDown={full.pull} />;
}
