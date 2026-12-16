import { useEffect, useState } from 'react';
import type { SavedTeamConnection } from '../main/team-connection-store';

export interface SharedProjectTarget {
  workspaceId: string;
  projectId: string;
  projectName: string;
  workspaceName?: string;
  expectedMemberId?: string;
}

interface TeamProjects {
  projects: SharedProjectTarget[];
  connections: SavedTeamConnection[];
  loading: boolean;
  unavailable: number;
}

const pending: TeamProjects = { projects: [], connections: [], loading: true, unavailable: 0 };

/** Recheck access on refresh. Never keep a previous connection's projects while checking the next one. */
export function useTeamProjects(epoch: number): TeamProjects {
  const [result, setResult] = useState<{ epoch: number; data: TeamProjects } | null>(null);

  useEffect(() => {
    let active = true;
    setResult(null);
    const load = async () => {
      const [connections, owned] = await Promise.all([
        window.studio.teamConnections?.() ?? [],
        window.studio.ownedTeamWorkspaces?.().catch(() => []) ?? [],
      ]);
      if (!active) return;
      // These hosts already have local projects. A remote owner or loopback tunnel can still be a separate team.
      const local = new Set(owned.map((item) => item.workspaceId));
      const remote = [...new Map(connections.map((item) => [item.workspaceId, item])).values()]
        .filter((item) => !local.has(item.workspaceId));
      const targets = new Map<string, SharedProjectTarget>();
      let next = 0;
      let remaining = remote.length;
      let unavailable = 0;
      const publish = () => {
        const projects = [...targets.values()].sort((a, b) => a.projectName.localeCompare(b.projectName) ||
          (a.workspaceName ?? '').localeCompare(b.workspaceName ?? '') || a.workspaceId.localeCompare(b.workspaceId) ||
          a.projectId.localeCompare(b.projectId));
        setResult({ epoch, data: { projects, connections, loading: remaining > 0, unavailable } });
      };
      if (!remaining) { publish(); return; }
      // A slow coordinator should not hold back the other teams or the local switcher.
      await Promise.all(Array.from({ length: Math.min(4, remote.length) }, async () => {
        while (active && next < remote.length) {
          const { workspaceId, memberId } = remote[next++]!;
          try {
            const { member, projects, workspaceName } = await window.studio.teamWorkspace(workspaceId);
            if (!active) return;
            if (member.workspaceId !== workspaceId || member.id !== memberId || member.revokedAt) {
              unavailable++;
            } else {
              for (const project of projects) {
                targets.set(`${workspaceId}/${project.id}`, { workspaceId, projectId: project.id,
                  projectName: project.name, expectedMemberId: memberId, ...(workspaceName ? { workspaceName } : {}) });
              }
            }
          } catch { unavailable++; }
          if (!active) return;
          remaining--;
          publish();
        }
      }));
    };
    void load().catch(() => {
      if (active) setResult({ epoch, data: { ...pending, loading: false, unavailable: 1 } });
    });
    return () => { active = false; };
  }, [epoch]);

  return result?.epoch === epoch ? result.data : pending;
}
