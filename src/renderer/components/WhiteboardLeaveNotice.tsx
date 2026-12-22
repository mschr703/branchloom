import { useCallback, useEffect, useState } from 'react';
import { useWhiteboardHints } from './whiteboard-tool-language';

/** Leaving waits for a running save. Say so, and say when the way is free again. */
export function useWhiteboardLeaveNotice(saving: boolean, failed: boolean) {
  const hints = useWhiteboardHints();
  const [held, setHeld] = useState(false);
  useEffect(() => {
    if (!held || saving) return;
    const timer = window.setTimeout(() => setHeld(false), 6_000);
    return () => window.clearTimeout(timer);
  }, [held, saving]);
  // A failed save already explains itself. Promising that it will finish would be wrong.
  useEffect(() => { if (failed) setHeld(false); }, [failed]);
  const hold = useCallback(() => { if (saving) setHeld(true); }, [saving]);
  return { hold, notice: held && !failed && <p className="wb-leave-notice" role="status">{saving ? hints.leaveWait : hints.leaveReady}</p> };
}
