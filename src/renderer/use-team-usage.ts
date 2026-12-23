import { useEffect, useRef, useState } from 'react';
import type { TeamProjectMember } from '../main/team-remote-client';
import { historyAccessDenied } from './team-changelog';
import type { ProjectHistory } from './team-project-activity';
import { loadRunHistory, type RunHistory } from './team-usage';

const readEvery = 30_000;
/** A short outage does not take the figures away. After this time nobody can tell whether they still hold. */
const keepFor = 120_000;
/** Older pages of up to 100 reports that one request adds at most. */
const olderPages = 10;

type LoadedHistory = RunHistory & Pick<ProjectHistory, 'active'>;
export interface TeamUsageSource {
  me: string;
  members: TeamProjectMember[];
  history: LoadedHistory | null;
  loading: boolean;
}

/** Members and reported runs of a project that is shared with a team. Reports are only read while someone wants them.
 * Every value carries its project, so nothing of one team is ever shown in another. */
export function useTeamUsage(workspaceId: string | undefined, projectId: string, wanted: boolean, since: number) {
  const key = workspaceId ? JSON.stringify([workspaceId, projectId]) : '';
  const [roster, setRoster] = useState<{ key: string; me: string; members: TeamProjectMember[] }>();
  const [loaded, setLoaded] = useState<{ key: string; history: LoadedHistory; at: number }>();
  const [missing, setMissing] = useState('');
  const [loading, setLoading] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [wider, setWider] = useState(0);
  const latest = useRef(loaded);
  const me = roster?.key === key ? roster.me : undefined;

  useEffect(() => {
    if (!workspaceId) return;
    let active = true;
    void Promise.all([window.studio.teamWorkspace(workspaceId), window.studio.teamProjectMembers({ workspaceId, projectId })])
      .then(([{ member }, members]) => { if (active) { setRoster({ key, me: member.id, members }); setMissing(''); } })
      .catch(() => { if (active) { setRoster(undefined); setMissing(key); } });
    return () => { active = false; };
  }, [key, attempt]);

  useEffect(() => {
    if (!workspaceId || !me || !wanted) return;
    const scope = { workspaceId, projectId, expectedMemberId: me };
    let active = true, pending = false, first = true;
    const keep = (next: typeof loaded) => { latest.current = next; setLoaded(next); };
    const load = async () => {
      if (pending || document.hidden) return;
      const previous = latest.current?.key === key ? latest.current : undefined;
      pending = true;
      if (first) setLoading(true);
      try {
        const [reports, running] = await Promise.all([
          loadRunHistory(previous?.history ?? null, since, beforeSequence => window.studio.teamMemberRunEvents({ ...scope, ...(beforeSequence ? { beforeSequence } : {}) }),
            first || !previous || previous.history.complete ? olderPages : 0),
          window.studio.teamActiveMemberRuns(scope),
        ]);
        if (!active) return;
        if (!Number.isFinite(Date.parse(running.observedAt)) || reports.events.some(event => event.projectId !== projectId)) throw Error();
        keep({ key, history: { ...reports, active: running }, at: Date.now() });
        setMissing('');
        first = false;
      } catch (reason) {
        if (!active || !historyAccessDenied(reason) && previous && Date.now() - previous.at < keepFor) return;
        keep(undefined);
        setMissing(key);
      } finally {
        pending = false;
        if (active) setLoading(false);
      }
    };
    void load();
    const timer = window.setInterval(() => void load(), readEvery);
    return () => { active = false; window.clearInterval(timer); setLoading(false); };
  }, [key, me, wanted, since, attempt, wider]);

  const team: TeamUsageSource | null = me !== undefined
    ? { me, members: roster!.members, history: loaded?.key === key ? loaded.history : null, loading } : null;
  return { team, missing: key !== '' && missing === key,
    retry: () => { setMissing(''); setAttempt(value => value + 1); }, loadOlder: () => setWider(value => value + 1) };
}
