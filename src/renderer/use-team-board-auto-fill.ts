import { useEffect, useEffectEvent, useRef, useState } from 'react';
import type { CollaborativeTeamBoard } from '../main/team-remote-client';
import type { TeamWhiteboardSnapshot } from '../shared/team-whiteboard';
import { teamWhiteboardCardPreview } from '../shared/whiteboard-board-map';

type Options = {
  workspaceId: string; projectId: string; memberId: string;
  snapshot: TeamWhiteboardSnapshot | null;
  connected: boolean; blocked: boolean;
  readBoard: () => Promise<CollaborativeTeamBoard | null>;
  submit: (cardIds: string[]) => boolean;
};

function optedIn(key: string) {
  try { return localStorage.getItem(key) === 'on'; } catch { return false; }
}

/** The parent session remounts on any identity change. Never inherit a local board preference. */
export function useTeamBoardAutoFill({ workspaceId, projectId, memberId, snapshot, connected, blocked,
  readBoard, submit }: Options) {
  const key = 'branchloom:team-whiteboard-board-cards:v1:' + JSON.stringify([workspaceId, projectId, memberId]);
  const [enabled, setEnabled] = useState(() => optedIn(key));
  const [storageError, setStorageError] = useState(false);
  const attempted = useRef('');
  const active = enabled && connected && !!snapshot?.boardMapEnabled && snapshot.projectId === projectId;

  function change(enabled: boolean) {
    try {
      localStorage.setItem(key, enabled ? 'on' : 'off');
      setStorageError(false);
      setEnabled(enabled);
    } catch {
      // Disabling takes effect in this session even if persistence has failed.
      setEnabled(false);
      setStorageError(true);
    }
  }

  useEffect(() => {
    function update(event: StorageEvent) {
      if (event.key === key || event.key === null) {
        setEnabled(optedIn(key));
        setStorageError(false);
      }
    }
    window.addEventListener('storage', update);
    return () => window.removeEventListener('storage', update);
  }, [key]);

  // The host may not push Kanban changes on the Whiteboard stream. Fetch the
  // current member's visible slice, then compare against the *latest* canvas.
  const read = useEffectEvent(() => active && !blocked ? readBoard() : null);
  const reconcile = useEffectEvent((board: CollaborativeTeamBoard) => {
    if (!active || blocked || !snapshot || document.hidden || !optedIn(key)) return;
    const { cardIds, available } = teamWhiteboardCardPreview(projectId, board, snapshot.nodes);
    if (!cardIds.length || cardIds.length > available) return;
    // A repeated poll, delayed receipt, reorder or Whiteboard edit is not a
    // reason to resend the same batch. Explicit retries use the normal outbox.
    const stamp = JSON.stringify([...cardIds].sort());
    if (attempted.current !== stamp && submit(cardIds)) attempted.current = stamp;
  });

  useEffect(() => {
    if (!enabled) attempted.current = '';
    if (!active) return;
    let disposed = false;
    let reading = false;
    async function poll() {
      if (disposed || document.hidden || reading) return;
      reading = true;
      try {
        const current = await read();
        if (!disposed && current) reconcile(current);
      } finally { reading = false; }
    }
    void poll();
    const timer = window.setInterval(poll, 10_000);
    document.addEventListener('visibilitychange', poll);
    return () => {
      disposed = true;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', poll);
    };
  }, [enabled, active, key]);

  return { enabled, change, storageError };
}
