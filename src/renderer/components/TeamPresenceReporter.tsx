import { useEffect, useRef } from 'react';
import type { TeamPresenceView } from '../../shared/team-presence';

/** Publish only the currently visible project view. The coordinator expires an unclosed client. */
export function TeamPresenceReporter({ projectId, workspaceId, view }: {
  projectId: string | null; workspaceId: string | null; view: TeamPresenceView;
}) {
  const currentView = useRef(view);
  currentView.current = view;
  const clientId = useRef(crypto.randomUUID());
  const publishRef = useRef<() => void>(() => undefined);

  useEffect(() => {
    if (!projectId) return;
    let closed = false;
    let pending = false;
    let targetWorkspace = workspaceId;
    const clear = () => {
      if (targetWorkspace) void window.studio.setTeamProjectPresence({ workspaceId: targetWorkspace,
        projectId, clientId: clientId.current, view: null }).catch(() => undefined);
    };
    const publish = async () => {
      if (closed || pending) return;
      pending = true;
      let sentView: TeamPresenceView | null = null;
      let completed = false;
      try {
        if (!targetWorkspace) targetWorkspace = (await window.studio.hostedTeamProject(projectId))?.workspaceId ?? null;
        if (!targetWorkspace || closed) return;
        sentView = document.hidden ? null : currentView.current;
        await window.studio.setTeamProjectPresence({ workspaceId: targetWorkspace, projectId,
          clientId: clientId.current, view: sentView });
        completed = true;
      } catch { /* Offline or not hosted; the coordinator removes stale presence after its timeout. */ }
      finally {
        pending = false;
        if (closed) clear();
        else if (completed && (document.hidden ? sentView !== null : sentView !== currentView.current)) void publish();
      }
    };
    publishRef.current = () => { void publish(); };
    const onVisibility = () => { void publish(); };
    document.addEventListener('visibilitychange', onVisibility);
    const timer = setInterval(() => { void publish(); }, 5_000);
    void publish();
    return () => {
      closed = true;
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisibility);
      clear();
    };
  }, [projectId, workspaceId]);

  useEffect(() => { publishRef.current(); }, [view]);
  return null;
}
