import { useCallback, useEffect, useLayoutEffect, useRef, type RefObject } from 'react';

/** Run reports go stale without a stored change, so even a live board looks at the clock of the host sometimes. */
const CONTROL_MS = 15_000;

/**
 * Reads the board when the host reports a change. Returns whether the regular three-second read is due.
 * It always is without a live connection, for example with an older host.
 */
export function useTeamBoardLive({ workspaceId, projectId, reading, read }: {
  workspaceId: string; projectId: string; reading: RefObject<boolean>; read: () => void;
}): () => boolean {
  const connected = useRef(false);
  const readAt = useRef(0);
  const latest = useRef(read);
  useLayoutEffect(() => { latest.current = read; });

  useEffect(() => {
    if (!window.studio.startTeamBoardWatch) return;
    const watchId = crypto.randomUUID();
    let waiting: ReturnType<typeof setTimeout> | undefined;
    const refresh = () => {
      clearTimeout(waiting);
      // A window that becomes visible again reads the board anyway.
      if (document.hidden) return;
      // Never replace a running read. Someone may be waiting for exactly that answer.
      if (reading.current) { waiting = setTimeout(refresh, 50); return; }
      readAt.current = Date.now();
      latest.current();
    };
    const unsubscribe = window.studio.onTeamBoardEvent((event) => {
      if (event.watchId !== watchId) return;
      connected.current = event.type !== 'disconnected';
      refresh();
    });
    const offline = () => { connected.current = false; refresh(); };
    window.addEventListener('offline', offline);
    void window.studio.startTeamBoardWatch({ watchId, workspaceId, projectId }).catch(() => { /* Regular reads continue. */ });
    return () => {
      connected.current = false;
      clearTimeout(waiting);
      unsubscribe();
      window.removeEventListener('offline', offline);
      void window.studio.stopTeamBoardWatch(watchId).catch(() => undefined);
    };
  }, [workspaceId, projectId, reading]);

  return useCallback(() => {
    // Counting both directions keeps the control read alive after the clock of this device was set back.
    if (connected.current && Math.abs(Date.now() - readAt.current) < CONTROL_MS) return false;
    readAt.current = Date.now();
    return true;
  }, []);
}
