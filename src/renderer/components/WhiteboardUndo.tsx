import { Redo2, Undo2 } from 'lucide-react';
import { useKeyHints } from './ShortcutKeys';
import { useWhiteboardHints } from './whiteboard-tool-language';

/** Sits with the zoom buttons, which stay reachable at every window size. */
export function WhiteboardUndo({ undo, redo }: { undo?: () => void; redo?: () => void }) {
  const hints = useWhiteboardHints();
  const { hint, aria } = useKeyHints();
  return <>
    <button type="button" className="react-flow__controls-button wb-step" disabled={!undo} onClick={undo}
      aria-label={hints.undo} title={hints.undo + hint('wb:undo')} aria-keyshortcuts={aria('wb:undo')}><Undo2 aria-hidden="true" /></button>
    <button type="button" className="react-flow__controls-button wb-step" disabled={!redo} onClick={redo}
      aria-label={hints.redo} title={hints.redo + hint('wb:redo')} aria-keyshortcuts={aria('wb:redo')}><Redo2 aria-hidden="true" /></button>
  </>;
}
