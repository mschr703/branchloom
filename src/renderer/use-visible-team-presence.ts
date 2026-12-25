import { useEffect, useRef, useState } from 'react';
import type { TeamPresenceMember } from '../shared/team-presence';

interface CurrentViewers {
  workspaceId: string;
  projectId: string;
  epoch: number;
  members: TeamPresenceMember[];
}
const staleAfter = 15_000;
const leftAfter = 30_000;

/** One authenticated stream of observations for the board and its navigation. */
export function useVisibleTeamPresence(workspaceId: string | null, projectId: string | null, epoch: number) {
  const [snapshot, setSnapshot] = useState<CurrentViewers | null>(null);
  useEffect(() => {
    setSnapshot(null);
    if (!workspaceId || !projectId) return;
    let active = true;
    let request = 0;
    let ownId: string | undefined;
    let pending = false;
    let expiry: ReturnType<typeof setTimeout> | undefined;
    function invalidate() {
      request++;
      pending = false;
      ownId = undefined;
      clearTimeout(expiry);
      if (active) setSnapshot(null);
    }
    const refresh = async () => {
      if (!active || pending || document.hidden) return;
      pending = true;
      const attempt = ++request;
      const isCurrent = () => active && attempt === request && !document.hidden;
      try {
        if (!ownId) {
          const data = await window.studio.teamWorkspace(workspaceId);
          if (!isCurrent()) return;
          ownId = data.member.id;
        }
        const start = performance.now();
        const all = await window.studio.teamProjectPresence({ workspaceId, projectId });
        if (!isCurrent()) return;
        const others = all.filter(member => member.memberId !== ownId);
        // Keep the previous expiry running during a stalled refresh. A later successful read replaces it.
        const publish = () => {
          if (!active || document.hidden) return;
          const elapsed = performance.now() - start;
          if (elapsed >= staleAfter) { setSnapshot(null); return; }
          let next = staleAfter;
          const members: TeamPresenceMember[] = [];
          for (const person of others) {
            const limit = person.visibleForMs ?? staleAfter;
            if (limit <= elapsed) continue;
            next = Math.min(next, limit);
            const editLimit = person.editingForMs ?? 10_000;
            if (person.editing && elapsed < editLimit) next = Math.min(next, editLimit);
            members.push(person.editing && elapsed >= editLimit ? { ...person, editing: undefined, editingForMs: undefined } : person);
          }
          setSnapshot(current => current?.workspaceId === workspaceId && current.projectId === projectId && current.epoch === epoch &&
            current.members.length === members.length && members.every((member, index) => {
              const previous = current.members[index];
              return previous && member.memberId === previous.memberId && member.displayName === previous.displayName &&
                member.view === previous.view && member.cardId === previous.cardId && member.editing === previous.editing &&
                member.observedAt === previous.observedAt;
            }) ? current : { workspaceId, projectId, epoch, members });
          expiry = setTimeout(publish, Math.ceil(next - elapsed));
        };
        clearTimeout(expiry);
        publish();
      } catch {
        if (attempt === request) invalidate();
      } finally {
        if (attempt === request) pending = false;
      }
    };
    const onVisibility = () => {
      invalidate();
      if (!document.hidden) void refresh();
    };
    void refresh();
    const timer = setInterval(() => { void refresh(); }, 4_000);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      active = false;
      invalidate();
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [workspaceId, projectId, epoch]);
  return snapshot?.workspaceId === workspaceId && snapshot.projectId === projectId && snapshot.epoch === epoch
    ? snapshot : null;
}

/** Whether somebody is not in the project right now. This does not prove a closed app: whoever was just here may only have another window in front. */
export function useMemberAway(memberId: string | undefined, members: readonly TeamPresenceMember[] | undefined): boolean {
  const [away, setAway] = useState(false);
  const seen = useRef(false);
  const here = members && memberId ? members.some(member => member.memberId === memberId) : undefined;
  useEffect(() => {
    // Without a reading the last word stays, and the next one counts at once.
    if (here === undefined) { seen.current = false; return; }
    if (here || !seen.current) { seen.current = here; setAway(!here); return; }
    const timer = setTimeout(() => setAway(true), leftAfter);
    return () => clearTimeout(timer);
  }, [here]);
  return away;
}
