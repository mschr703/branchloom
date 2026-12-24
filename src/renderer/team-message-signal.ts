import { useEffect, useLayoutEffect, useRef } from 'react';
import { watchTeamProject } from './team-project-news';

/** The host reports every change of a busy project. A look at the messages this often is soon enough. */
const GAP_MS = 8_000;

/** Looks for new team messages right after the host reported a change. Without this connection the regular look remains. */
export function useTeamMessageSignal(workspaceId: string | null | undefined, projectId: string | null | undefined, look: () => void) {
  const latest = useRef(look);
  useLayoutEffect(() => { latest.current = look; });
  useEffect(() => {
    if (!workspaceId || !projectId) return;
    let last = -GAP_MS;
    let waiting: ReturnType<typeof setTimeout> | undefined;
    const end = watchTeamProject(workspaceId, projectId, (type) => {
      if (type !== 'changed' || waiting) return;
      waiting = setTimeout(() => {
        waiting = undefined;
        last = performance.now();
        latest.current();
      }, Math.max(0, last + GAP_MS - performance.now()));
    });
    return () => { clearTimeout(waiting); end?.(); };
  }, [workspaceId, projectId]);
}
