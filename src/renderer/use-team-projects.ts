import { useEffect, useRef, useState } from 'react';
import type { SavedTeamConnection } from '../main/team-connection-store';
import { teamAccessDenied } from '../shared/team-access';

export interface SharedProjectTarget {
  workspaceId: string;
  projectId: string;
  projectName: string;
  archived?: boolean;
  workspaceName?: string;
  expectedMemberId?: string;
}

export interface TeamProjects {
  projects: SharedProjectTarget[];
  connections: SavedTeamConnection[];
  // A null entry is an explicit denial. A missing entry can still be in flight or offline.
  checked: Map<string, { memberId: string; workspaceName?: string; role: SavedTeamConnection['role']; planningOnly?: true;
    codePaused?: true; githubDue?: string } | null>;
  loading: boolean;
  unavailable: number;
}

const pending: TeamProjects = { projects: [], connections: [], checked: new Map(), loading: true, unavailable: 0 };

/**
 * Recheck access on refresh. Never keep a previous connection's projects while checking the next one.
 * After a connection was added, reread also looks when there was none before.
 */
export function useTeamProjects(epoch: number) {
  const [result, setResult] = useState<{ epoch: number; data: TeamProjects } | null>(null);
  const refresh = useRef<() => void>(() => {});
  const reread = useRef<() => void>(() => {});

  useEffect(() => {
    let active = true;
    let busy = false;
    let connected = false;
    let previous: SharedProjectTarget[] = [];
    setResult(null);
    const load = async (background: boolean) => {
      const [connections, owned] = await Promise.all([
        window.studio.teamConnections?.() ?? [],
        window.studio.ownedTeamWorkspaces?.().catch(() => []) ?? [],
      ]);
      if (!active) return;
      // These hosts already have local projects. A remote owner or loopback tunnel can still be a separate team.
      const local = new Set(owned.map((item) => item.workspaceId));
      const remote = [...new Map(connections.map((item) => [item.workspaceId, item])).values()]
        .filter((item) => !local.has(item.workspaceId));
      connected = Boolean(remote.length);
      const targets = new Map<string, SharedProjectTarget>();
      const checked: TeamProjects['checked'] = new Map();
      let next = 0;
      let remaining = remote.length;
      let unavailable = 0;
      const publish = () => {
        if (background && remaining) return;
        const projects = [...targets.values()].sort((a, b) => Number(!!a.archived) - Number(!!b.archived) ||
          a.projectName.localeCompare(b.projectName) ||
          (a.workspaceName ?? '').localeCompare(b.workspaceName ?? '') || a.workspaceId.localeCompare(b.workspaceId) ||
          a.projectId.localeCompare(b.projectId));
        previous = projects;
        const currentConnections = connections.map(row => {
          const member = checked.get(row.workspaceId);
          return member?.memberId === row.memberId && member.role ? { ...row, role: member.role } : row;
        });
        setResult({ epoch, data: { projects, connections: currentConnections, checked: new Map(checked), loading: remaining > 0, unavailable } });
      };
      if (!remaining) { publish(); return; }
      // A slow coordinator should not hold back the other teams or the local switcher.
      await Promise.all(Array.from({ length: Math.min(4, remote.length) }, async () => {
        while (active && next < remote.length) {
          const { workspaceId, memberId } = remote[next++]!;
          try {
            const { member, projects, workspaceName, githubDue } = await window.studio.teamWorkspace(workspaceId);
            if (!active) return;
            if (member.workspaceId !== workspaceId || member.id !== memberId || member.revokedAt) {
              checked.set(workspaceId, null);
              unavailable++;
            } else {
              checked.set(workspaceId, { memberId, workspaceName, role: member.role, planningOnly: member.planningOnly,
                codePaused: member.codePaused, githubDue });
              for (const project of projects) {
                targets.set(`${workspaceId}/${project.id}`, { workspaceId, projectId: project.id,
                  projectName: project.name, expectedMemberId: memberId, ...(project.archived ? { archived: true } : {}),
                  ...(workspaceName ? { workspaceName } : {}) });
              }
            }
          } catch (reason) {
            unavailable++;
            if (teamAccessDenied(reason)) {
              checked.set(workspaceId, null);
            } else if (/Coordinator is unavailable|HTTP 5\d\d/.test(String(reason))) {
              // Keep the last list only for a transport failure on the same saved membership.
              for (const item of previous) {
                if (item.workspaceId === workspaceId && item.expectedMemberId === memberId)
                  targets.set(`${workspaceId}/${item.projectId}`, item);
              }
            }
          }
          if (!active) return;
          remaining--;
          publish();
        }
      }));
    };
    let again = false;
    const run = (background: boolean, changed = false) => {
      if (!active) return;
      // The read under way may have started before the connections changed.
      if (busy) { again ||= changed; return; }
      if (background && !changed && (!connected || document.hidden)) return;
      busy = true;
      void load(background).catch(() => {
        if (active && !background) setResult({ epoch, data: { ...pending, loading: false, unavailable: 1 } });
      }).finally(() => {
        busy = false;
        if (again) { again = false; run(true, true); }
      });
    };
    const recheck = () => run(true);
    refresh.current = recheck;
    reread.current = () => run(true, true);
    run(false);
    const timer = setInterval(recheck, 15_000);
    document.addEventListener('visibilitychange', recheck);
    return () => {
      active = false;
      clearInterval(timer);
      document.removeEventListener('visibilitychange', recheck);
    };
  }, [epoch]);

  return { ...(result?.epoch === epoch ? result.data : pending), refresh: refresh.current, reread: reread.current };
}
