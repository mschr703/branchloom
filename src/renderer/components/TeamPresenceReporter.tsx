import { useEffect, useRef } from 'react';
import type { TeamPresenceView } from '../../shared/team-presence';
import { BOARD_CARD_PRESENCE_EVENT, boardCardLocation, type BoardCardLocation } from '../team-presence-location';

/** Publish only the currently visible project view. The coordinator expires an unclosed client. */
export function TeamPresenceReporter({ projectId, workspaceId, view }: {
  projectId: string | null; workspaceId: string | null; view: TeamPresenceView;
}) {
  const currentView = useRef(view);
  currentView.current = view;
  const currentCardId = useRef<string | null>(null);
  const publishRef = useRef<() => void>(() => undefined);

  useEffect(() => {
    if (!projectId) return;
    // A delayed cleanup from a previous visit must not clear a newly opened location.
    const clientId = crypto.randomUUID();
    currentCardId.current = boardCardLocation(projectId);
    let closed = false;
    let pending = false;
    let targetWorkspace = workspaceId;
    const clear = () => {
      if (targetWorkspace) void window.studio.setTeamProjectPresence({ workspaceId: targetWorkspace,
        projectId, clientId, view: null }).catch(() => undefined);
    };
    const publish = async () => {
      if (closed || pending) return;
      pending = true;
      let sentView: TeamPresenceView | null = null;
      let sentCardId: string | null = null;
      let completed = false;
      try {
        if (!targetWorkspace) targetWorkspace = (await window.studio.hostedTeamProject(projectId))?.workspaceId ?? null;
        if (!targetWorkspace || closed) return;
        sentView = document.hidden ? null : currentView.current;
        sentCardId = sentView === 'board' ? currentCardId.current : null;
        await window.studio.setTeamProjectPresence({ workspaceId: targetWorkspace, projectId,
          clientId, view: sentView, ...(sentCardId ? { cardId: sentCardId } : {}) });
        completed = true;
      } catch { /* Offline or not hosted; the coordinator removes stale presence after its timeout. */ }
      finally {
        pending = false;
        if (closed) clear();
        else if (completed && (document.hidden ? sentView !== null : sentView !== currentView.current ||
          sentCardId !== (currentView.current === 'board' ? currentCardId.current : null))) void publish();
      }
    };
    publishRef.current = () => { void publish(); };
    const onVisibility = () => { void publish(); };
    const onBoardCard = (event: Event) => {
      const location = (event as CustomEvent<BoardCardLocation>).detail;
      if (!location || location.projectId !== projectId) return;
      currentCardId.current = location.cardId;
      void publish();
    };
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener(BOARD_CARD_PRESENCE_EVENT, onBoardCard);
    const timer = setInterval(() => { void publish(); }, 5_000);
    void publish();
    return () => {
      closed = true;
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener(BOARD_CARD_PRESENCE_EVENT, onBoardCard);
      clear();
    };
  }, [projectId, workspaceId]);

  useEffect(() => { publishRef.current(); }, [view]);
  return null;
}
