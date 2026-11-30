/** A device-local choice. Agent profiles and credentials never leave this device. */
export function memberAgentPreferenceKey(workspaceId: string, projectId: string, memberId: string): string {
  return `branchloom:member-agent:${encodeURIComponent(workspaceId)}:${encodeURIComponent(projectId)}:${encodeURIComponent(memberId)}`;
}

export function readMemberAgentPreference(storage: Pick<Storage, 'getItem'> | null,
  workspaceId: string, projectId: string, memberId: string): string | null {
  try {
    return storage?.getItem(memberAgentPreferenceKey(workspaceId, projectId, memberId)) || null;
  } catch {
    return null;
  }
}

export function saveMemberAgentPreference(storage: Pick<Storage, 'setItem'> | null,
  workspaceId: string, projectId: string, memberId: string, agentId: string): void {
  try {
    storage?.setItem(memberAgentPreferenceKey(workspaceId, projectId, memberId), agentId);
  } catch {
    // The selected agent still works for this view if storage is unavailable.
  }
}
