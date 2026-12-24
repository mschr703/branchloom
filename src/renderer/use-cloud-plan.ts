import { useEffect, useState } from 'react';
import type { PersonalAccount } from '../shared/personal-account';
import type { TeamProjects } from './use-team-projects';
import { useDeadline } from './components/useAccountExpiry';

export interface CloudPlan { kind: 'cloud' | 'beta'; endsAt: string }

const refreshAfter = 30 * 60_000;

/**
 * Cloud access the server confirmed for a team this person owns. A membership in someone else's team never counts,
 * nor does an expired, suspended or unconfirmed period.
 */
export function confirmedCloudPlan(personal: PersonalAccount | null, checked: TeamProjects['checked'],
  older: ReadonlyMap<string, string>, now: number): CloudPlan | null {
  const plans: CloudPlan[] = [];
  for (const { workspaceId, memberId, role, access } of personal?.teams ?? []) {
    const current = checked.get(workspaceId);
    if (role !== 'owner' || access?.status !== 'active') continue;
    if (current !== undefined && (current?.memberId !== memberId || current.role !== 'owner')) continue;
    plans.push({ kind: access.kind ?? 'cloud', endsAt: access.endsAt });
  }
  for (const [workspaceId, endsAt] of older) {
    const current = checked.get(workspaceId);
    if (current === undefined || current?.role === 'owner') plans.push({ kind: 'cloud', endsAt });
  }
  return plans.filter(plan => Date.parse(plan.endsAt) > now)
    .sort((a, b) => Number(a.kind === 'beta') - Number(b.kind === 'beta') || Date.parse(b.endsAt) - Date.parse(a.endsAt))[0] ?? null;
}

/** Owners who still sign in per team have no personal account. Their team server answers for the team itself. */
function useOlderOwnerAccess(connections: TeamProjects['connections']) {
  const [periods, setPeriods] = useState<ReadonlyMap<string, string>>(new Map());
  const owned = connections.filter(row => !row.personal && row.role === 'owner' && /^https:.*\/cloud$/.test(row.coordinatorUrl))
    .map(row => row.workspaceId).sort().join('\n');
  useEffect(() => {
    setPeriods(new Map());
    if (!owned || !window.studio?.cloudTeamCapacity) return;
    let live = true;
    const read = async () => {
      const next = new Map<string, string>();
      for (const id of owned.split('\n')) {
        const capacity = await window.studio.cloudTeamCapacity(id).catch(() => null);
        if (!live) return;
        if (capacity) next.set(id, capacity.endsAt);
      }
      setPeriods(next);
    };
    void read();
    const timer = setInterval(() => { if (!document.hidden) void read(); }, refreshAfter);
    return () => { live = false; clearInterval(timer); };
  }, [owned]);
  return periods;
}

export function useCloudPlan(personal: PersonalAccount | null, { checked, connections }: Pick<TeamProjects, 'checked' | 'connections'>) {
  const older = useOlderOwnerAccess(connections);
  const plan = confirmedCloudPlan(personal, checked, older, Date.now());
  useDeadline(plan?.endsAt);
  return plan;
}
