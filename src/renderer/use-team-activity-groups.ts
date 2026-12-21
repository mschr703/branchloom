import { useEffect, useState } from 'react';
import type { TeamMemberRunEvent } from '../main/team-workspace';
import type { TeamCoordinationGroup } from '../shared/team-coordination';
import { activityAccessDenied, activityTargets, type ActivityCard } from './team-activity-timeline';
import { MEMBER_RUN_STALE_AFTER_MS } from './member-run-freshness';

type GroupPage = { key: string; groups: TeamCoordinationGroup[]; incomplete: boolean };

/** Separate from run polling so a slow card cannot delay a completion or stop notification. */
export function useTeamActivityGroups(scope: { workspaceId: string; projectId: string; expectedMemberId: string }, readScope: string | null,
  cards: ActivityCard[], events: TeamMemberRunEvent[], onDenied: (reason: unknown) => void) {
  const { workspaceId, projectId, expectedMemberId } = scope;
  const [page, setPage] = useState<GroupPage>();
  const { targets, total, fast } = activityTargets(cards, events);
  const enabled = readScope !== null && targets.length > 0 && typeof window.studio?.teamCoordination === 'function';
  // Board snapshots refresh separately. Identical links must not restart in-flight reads.
  const key = enabled ? JSON.stringify([workspaceId, projectId, expectedMemberId, readScope,
    targets.sort((a, b) => a.groupId.localeCompare(b.groupId)), fast]) : '';
  useEffect(() => {
    setPage(undefined);
    if (!key) return;
    let active = true;
    let pending = false;
    let startedAt = 0;
    const unavailable = () => setPage({ key, groups: [], incomplete: true });
    const load = async () => {
      if (!active || document.hidden) return;
      if (pending) {
        if (performance.now() - startedAt > MEMBER_RUN_STALE_AFTER_MS) unavailable();
        return;
      }
      pending = true;
      startedAt = performance.now();
      const results = await Promise.all(targets.map(async ({ cardId, groupId }) => {
        try {
          const value = await window.studio.teamCoordination({ workspaceId, projectId, expectedMemberId, cardId });
          if (value.projectId !== projectId || value.workspaceId !== workspaceId || value.cardId !== cardId ||
            (value.expectedMemberId !== undefined && value.expectedMemberId !== expectedMemberId) ||
            value.group?.id !== groupId || !value.group.cards.some(card => card.id === cardId)) return null;
          return value.group;
        } catch (reason) {
          if (active && activityAccessDenied(reason)) { active = false; onDenied(reason); }
          return null;
        }
      }));
      pending = false;
      if (!active || document.hidden) return;
      if (performance.now() - startedAt > MEMBER_RUN_STALE_AFTER_MS) { unavailable(); return; }
      const groups = results.filter(group => group !== null);
      setPage({ key, groups, incomplete: groups.length !== targets.length });
    };
    void load();
    const timer = window.setInterval(load, fast ? 5_000 : 15_000);
    return () => { active = false; window.clearInterval(timer); };
  }, [key, onDenied]);
  const current = page?.key === key ? page : undefined;
  return { groups: current?.groups ?? [], incomplete: current?.incomplete,
    limited: enabled && targets.length < total ? { displayed: targets.length, total } : null };
}
