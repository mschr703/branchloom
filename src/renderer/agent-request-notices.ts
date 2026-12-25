import { useEffect, useState } from 'react';
import type { GlobalInboxItem } from '../shared/global-inbox';
import { INBOX_CHANGED_EVENT } from './decision-navigation';

type Account = { workspaceId: string; memberId: string };

/** The entry that the device of the team server keeps in its own inbox, for an owner whose team lives elsewhere. Only the owner gets to read the requests. */
export async function loadAgentRequests({ workspaceId, memberId }: Account, projectId: string): Promise<GlobalInboxItem[]> {
  if (await window.studio.hostedTeamProject(projectId)) return [];
  const { member, projects } = await window.studio.teamWorkspace(workspaceId), project = projects.find(item => item.id === projectId);
  if (member.id !== memberId || member.role !== 'owner' || !project || project.archived) return [];
  const members = await window.studio.teamProjectMembers({ workspaceId, projectId, expectedMemberId: memberId });
  return members.flatMap(({ id, displayName, agentRequest }) => agentRequest && !agentRequest.declinedAt ? [{ id: `agent-request:${projectId}:${id}`, kind: 'agentRequest' as const, category: 'approval' as const,
    projectId, projectName: project.name, sourceId: id, title: displayName, detail: 'Möchte eigene Agenten starten. Du entscheidest, ob das geht.', recordedAt: agentRequest.askedAt }] : []);
}

/** Who waits for a permission in the team project on screen, when the team lives elsewhere. */
export function useAgentRequestNotices(account: Account | null | undefined, projectId: string | null | undefined): GlobalInboxItem[] {
  const [items, setItems] = useState<GlobalInboxItem[]>([]), workspaceId = account?.workspaceId, memberId = account?.memberId;
  useEffect(() => {
    setItems([]);
    if (!workspaceId || !memberId || !projectId) return;
    let live = true, turn = 0;
    const refresh = () => {
      if (document.hidden) return;
      const mine = ++turn;
      // Without a confirmed look nothing may claim to wait.
      void loadAgentRequests({ workspaceId, memberId }, projectId).catch(() => []).then(next => { if (live && mine === turn) setItems(next); });
    };
    refresh();
    const timer = setInterval(refresh, 30_000);
    document.addEventListener('visibilitychange', refresh); window.addEventListener(INBOX_CHANGED_EVENT, refresh);
    return () => { live = false; clearInterval(timer); document.removeEventListener('visibilitychange', refresh); window.removeEventListener(INBOX_CHANGED_EVENT, refresh); };
  }, [workspaceId, memberId, projectId]);
  return items;
}
