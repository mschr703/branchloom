import type { UsageSession } from '../shared/usage';
import { runCost, usageOutcome, usageRunDurationMs, type UsagePage, type UsageRun } from './usage-data';

export const usageFilterKeys = ['provider', 'agent', 'model', 'effort', 'card', 'workflow', 'project', 'outcome'] as const;
export type UsageFilterKey = typeof usageFilterKeys[number];
/** An empty text asks for runs without a recorded value. A missing key does not filter. */
export type UsageFilters = Partial<Record<UsageFilterKey, string>>;

export function filterValue(session: UsageRun, key: UsageFilterKey): string {
  if (key === 'agent') return session.agentId;
  if (key === 'card') return session.cardId;
  if (key === 'workflow') return session.workflowId ?? '';
  if (key === 'project') return session.projectId ?? '';
  if (key === 'outcome') return usageOutcome(session);
  return session.launch?.[key] ?? '';
}

export function filterUsagePage(page: UsagePage, filters: UsageFilters): UsagePage {
  const active = usageFilterKeys.filter(key => filters[key] !== undefined);
  return active.length ? { ...page, sessions: page.sessions.filter(session => active.every(key => filterValue(session, key) === filters[key])) } : page;
}

/** Values that still occur with all other filters, most frequent first. The chosen value stays, even with no run left. */
export function usageFilterOptions(page: UsagePage, filters: UsageFilters, key: UsageFilterKey): { value: string; runs: number }[] {
  const { [key]: chosen, ...others } = filters;
  const runs = new Map<string, number>();
  for (const session of filterUsagePage(page, others).sessions) {
    const value = filterValue(session, key);
    runs.set(value, (runs.get(value) ?? 0) + 1);
  }
  if (chosen !== undefined && !runs.has(chosen)) runs.set(chosen, 0);
  return [...runs].map(([value, count]) => ({ value, runs: count }))
    .sort((a, b) => b.runs - a.runs || Number(!a.value) - Number(!b.value) || a.value.localeCompare(b.value));
}

export type UsageSortKey = 'start' | 'task' | 'person' | 'outcome' | 'duration' | 'tokens' | 'cost' | 'steps' | 'lines';
export interface UsageSort { key: UsageSortKey; down: boolean }

/** Commands, file changes and tool calls together. Null when the run was not counted. */
export function usageSteps(session: UsageSession): number | null {
  return session.work ? session.work.commands + session.work.fileChanges + session.work.tools : null;
}

/** Added and removed lines together. Null when the run has no counted comparison. */
export function usageLines(session: UsageSession): number | null {
  const { added, removed } = session.changes ?? { added: null, removed: null };
  return added === null || removed === null ? null : added + removed;
}

/** In the team view the agent of a run is the person who ran it. Their names are only needed to sort by them. */
export function sortUsageRuns(sessions: readonly UsageRun[], sort: UsageSort, now: number, people?: ReadonlyMap<string, string>): UsageRun[] {
  const value = (session: UsageRun): number | string | null => {
    if (sort.key === 'person') return people?.get(session.agentId) ?? null;
    if (sort.key === 'task') return session.cardTitle;
    if (sort.key === 'outcome') return usageOutcome(session);
    if (sort.key === 'duration') return usageRunDurationMs(session, now);
    if (sort.key === 'tokens') return session.tokens ? session.tokens.inputTokens + session.tokens.outputTokens : null;
    if (sort.key === 'cost') return runCost(session)?.usd ?? null;
    if (sort.key === 'steps') return usageSteps(session);
    if (sort.key === 'lines') return usageLines(session);
    return session.startMissing ? null : Date.parse(session.startedAt);
  };
  return sessions.map(session => ({ session, value: value(session) })).sort((a, b) => {
    if (a.value === null || b.value === null) return Number(a.value === null) - Number(b.value === null);
    const order = typeof a.value === 'string' ? a.value.localeCompare(String(b.value)) : a.value - Number(b.value);
    return (sort.down ? -order : order) || Date.parse(b.session.startedAt) - Date.parse(a.session.startedAt);
  }).map(item => item.session);
}
