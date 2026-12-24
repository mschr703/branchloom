import { useMemo } from 'react';
import type { LocalTeamUsagePage } from '../shared/usage';
import { everyone } from './components/UsageRuns';
import { languageLocale } from './language';
import { runWorkers } from './team-run-usage';
import { teamUsageRuns } from './team-usage';
import { useUiLanguage } from './ui-language';
import { recentUsageSessions, type UsagePage, type UsagePeriod, type UsageRun } from './usage-data';
import { filterUsagePage, usageFilterOptions } from './usage-filter';
import type { TeamUsageSource } from './use-team-usage';

/** What the own device measured about runs that the team only knows as reports. Other people's figures stay with them. */
function withReceipts(runs: UsageRun[], me: string, receipts: LocalTeamUsagePage | null): UsageRun[] {
  if (!receipts) return runs;
  const own = new Map(receipts.runs.map(receipt => [receipt.runId, receipt]));
  return runs.map(run => {
    const receipt = run.agentId === me ? own.get(run.id) : undefined;
    if (!receipt || receipt.cardId !== run.cardId) return run;
    const { tokens, launch } = receipt;
    return { ...run, ...(tokens && { tokens }), ...(launch && { launch }), ...(launch?.reportedCost != null && { reportedCost: launch.reportedCost }) };
  });
}

/** The reports of all members as one page, each run under the person who ran it. */
export function useTeamRuns({ team, own, receipts = null, cards, now, period, person }: {
  team: TeamUsageSource | null;
  /** Runs that only this device knows, for a project that lies here. Null while they are loading. */
  own: UsagePage | null; receipts?: LocalTeamUsagePage | null;
  cards: ReadonlyArray<{ id: string; title: string }>; now: number; period: UsagePeriod;
  /** One member, everyone, or empty for nobody. */
  person: string;
}) {
  const language = useUiLanguage();
  const history = person ? team?.history ?? null : null;
  const me = team?.me;
  const page = useMemo<UsagePage | null>(() => {
    if (!own || !history || me === undefined) return null;
    const loadedFrom = history.complete ? undefined : history.events[0]?.occurredAt;
    const sessions = [...own.sessions.map(session => ({ ...session, agentId: me })), ...withReceipts(teamUsageRuns(history, cards), me, receipts)];
    const recent = recentUsageSessions({ sessions, truncated: false }, now, period, Infinity);
    return { sessions: loadedFrom ? recent.filter(run => run.startedAt >= loadedFrom) : recent,
      truncated: own.truncated || !history.complete, ...(loadedFrom ? { loadedFrom } : {}) };
  }, [own, history, me, receipts, cards, now, period]);
  const people = useMemo(() => {
    const names = new Map(history ? [...runWorkers(history).values()].map(({ id, name }) => [id, name]) : []);
    const ran = new Set(page?.sessions.map(run => run.agentId));
    const former = [...names].filter(([id]) => ran.has(id) && !team?.members.some(member => member.id === id)).map(([id, name]) => ({ id, name }));
    return [...team?.members.map(({ id, displayName }) => ({ id, name: displayName })) ?? [], ...former]
      .sort((a, b) => a.name.localeCompare(b.name, languageLocale(language)) || a.id.localeCompare(b.id));
  }, [team?.members, history, page, language]);
  const shown = useMemo(() => page && person !== everyone ? filterUsagePage(page, { agent: person }) : page, [page, person]);
  const counts = useMemo(() => page && new Map(usageFilterOptions(page, {}, 'agent').map(({ value, runs }) => [value, runs])), [page]);
  return { shown, people, counts };
}
