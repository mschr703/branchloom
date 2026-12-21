import { useLayoutEffect, useMemo, useState } from 'react';
import type { AgentFeedItem } from './agent-feed-types';
import { readConfirmedProject, type TeamReadScope } from './components/useTeamProjectRead';
import type { LanguagePreference } from './language';
import { teamAgentEvents, teamAgentItems, type TeamFeedFact } from './team-agent-events';

interface FeedPage { key: string; facts: TeamFeedFact[] | null; scope?: Required<TeamReadScope> }

export function useTeamAgentFeed(target: TeamReadScope | null, language: LanguagePreference):
  { items: AgentFeedItem[]; loading: boolean; unavailable: boolean; scope?: Required<TeamReadScope> } {
  const { workspaceId, projectId, expectedMemberId } = target ?? {};
  const key = target && JSON.stringify({ workspaceId, projectId, expectedMemberId });
  const [page, setPage] = useState<FeedPage>();

  useLayoutEffect(() => {
    setPage(undefined);
    if (!key) return;
    if (!workspaceId || !projectId || (expectedMemberId !== undefined && !expectedMemberId)) {
      setPage({ key, facts: null });
      return;
    }
    const hosted = expectedMemberId === undefined;
    let memberId = expectedMemberId;
    let generation = 0;
    let pending = false;
    let timer: number;

    const invalidate = () => {
      generation++;
      pending = false;
      window.clearTimeout(timer);
    };
    const refresh = async () => {
      if (pending || document.hidden) return;
      pending = true;
      const request = ++generation;
      const started = Date.now();
      const current = () => request === generation && !document.hidden;
      timer = window.setTimeout(() => {
        if (current()) {
          invalidate();
          setPage({ key, facts: null });
        }
      }, 15_000);
      try {
        if (hosted) {
          // A local link alone proves no identity. Check the saved owner without starting a stopped host.
          const link = await window.studio.teamProjectLink(projectId);
          if (!current() || link?.workspaceId !== workspaceId) throw Error();
          const owner = await window.studio.hostedTeamMemberActivity(projectId);
          if (!current() || !owner?.ownerMemberId || memberId && memberId !== owner.ownerMemberId) throw Error();
          memberId = owner.ownerMemberId;
        }
        const { data } = await readConfirmedProject({ workspaceId, projectId, expectedMemberId: memberId },
          async (scope, { member, project }) => {
            if (!current() || project.archived || hosted && member.role !== 'owner') throw Error();
            // The final coordinator clock must cover all transition times. No board poll or pending-report replay.
            const { events } = await window.studio.teamMemberRunEvents(scope);
            if (!current()) throw Error();
            const active = await window.studio.teamActiveMemberRuns(scope);
            if (!current()) throw Error();
            return { scope, events, active };
          });
        if (hosted && current() && (await window.studio.teamProjectLink(projectId))?.workspaceId !== workspaceId) throw Error();
        if (current()) setPage({ key, scope: data.scope, facts: teamAgentEvents(data.scope, data.events, data.active, Date.now() - started) });
      } catch {
        if (current()) setPage({ key, facts: null });
      } finally {
        if (request === generation) {
          window.clearTimeout(timer);
          pending = false;
        }
      }
    };
    const offline = () => {
      invalidate();
      setPage({ key, facts: null });
    };
    const visibility = () => {
      invalidate();
      setPage(undefined);
      if (!document.hidden) void refresh();
    };
    const interval = window.setInterval(refresh, 5_000);
    document.addEventListener('visibilitychange', visibility);
    window.addEventListener('focus', refresh);
    window.addEventListener('offline', offline);
    window.addEventListener('online', refresh);
    void refresh();
    return () => {
      invalidate();
      window.clearInterval(interval);
      document.removeEventListener('visibilitychange', visibility);
      window.removeEventListener('focus', refresh);
      window.removeEventListener('offline', offline);
      window.removeEventListener('online', refresh);
    };
  }, [key, workspaceId, projectId, expectedMemberId]);

  const facts = page?.key === key ? page.facts : undefined;
  const items = useMemo(() => facts ? teamAgentItems(facts, language) : [], [facts, language]);
  return { items, loading: !!key && facts === undefined, unavailable: facts === null, ...(facts && { scope: page?.scope }) };
}
