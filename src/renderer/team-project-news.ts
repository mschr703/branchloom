import { useEffect, useLayoutEffect, useRef } from 'react';
import type { TeamBoardWatchEvent } from '../shared/team-board-watch';

/** A busy project reports every change. Reading a whole list this often is soon enough. */
const GAP_MS = 5_000;
/** How often to look without a connection, for example with an older host. */
const LOOK_MS = 30_000;
/** Coming back to the window after this long is worth a look in any case. */
const LONG_MS = 60_000;

/** The host tells that something changed in the project, never what. Returns how to end it, or nothing if this app cannot listen. */
export function watchTeamProject(workspaceId: string, projectId: string, onNews: (type: TeamBoardWatchEvent['type']) => void) {
  if (typeof window.studio?.startTeamBoardWatch !== 'function') return;
  const watchId = crypto.randomUUID();
  const unsubscribe = window.studio.onTeamBoardEvent((event) => { if (event.watchId === watchId) onNews(event.type); });
  void window.studio.startTeamBoardWatch({ watchId, workspaceId, projectId }).catch(() => { /* Whoever listens also looks without news. */ });
  return () => {
    unsubscribe();
    void window.studio.stopTeamBoardWatch(watchId).catch(() => undefined);
  };
}

/** Reads again soon after a change in the project. The first read belongs to the caller. A hidden window waits until it is seen. */
export function useTeamProjectNews(workspaceId: string, projectId: string, read: () => void, active = true) {
  const latest = useRef(read);
  useLayoutEffect(() => { latest.current = read; });
  useEffect(() => {
    if (!active) return;
    let last = performance.now(), connected = false, missed = false;
    let waiting: ReturnType<typeof setTimeout> | undefined;
    const look = () => {
      waiting = undefined;
      missed = document.hidden;
      if (missed) return;
      last = performance.now();
      latest.current();
    };
    const soon = () => { waiting ??= setTimeout(look, Math.max(0, last + GAP_MS - performance.now())); };
    // A new connection only knows what happens from now on, so it is worth a look as well.
    const end = watchTeamProject(workspaceId, projectId, (type) => { connected = type !== 'disconnected'; if (connected) soon(); });
    const regular = setInterval(() => { if (!connected) soon(); }, LOOK_MS);
    const back = () => { if (missed || performance.now() - last > LONG_MS) soon(); };
    document.addEventListener('visibilitychange', back);
    window.addEventListener('focus', back);
    return () => {
      end?.();
      clearTimeout(waiting);
      clearInterval(regular);
      document.removeEventListener('visibilitychange', back);
      window.removeEventListener('focus', back);
    };
  }, [workspaceId, projectId, active]);
}
