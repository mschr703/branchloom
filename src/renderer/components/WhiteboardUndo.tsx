import { Redo2, Undo2 } from 'lucide-react';
import { useWhiteboardHints } from './whiteboard-tool-language';

/** Sits with the zoom buttons, which stay reachable at every window size. */
export function WhiteboardUndo({ undo, redo }: { undo?: () => void; redo?: () => void }) {
  const hints = useWhiteboardHints();
  return <>
    <button type="button" className="react-flow__controls-button wb-step" disabled={!undo} onClick={undo}
      aria-label={hints.undo} title={hints.undo + ' (Ctrl Z)'} aria-keyshortcuts="Control+Z Meta+Z"><Undo2 aria-hidden="true" /></button>
    <button type="button" className="react-flow__controls-button wb-step" disabled={!redo} onClick={redo}
      aria-label={hints.redo} title={hints.redo + ' (Ctrl Shift Z)'} aria-keyshortcuts="Control+Shift+Z Meta+Shift+Z Control+Y"><Redo2 aria-hidden="true" /></button>
  </>;
}
