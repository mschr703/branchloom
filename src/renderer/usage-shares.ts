import type { ModelCall, ModelCallPurpose } from '../shared/usage';
import { barKey, usageStart, type UsagePeriod, type UsageRun } from './usage-data';
import type { UsageFilters } from './usage-filter';

export const shareKeys = ['area', 'provider', 'agent', 'model', 'card'] as const;
export type ShareKey = typeof shareKeys[number];
export type ShareEvent = {
  area: ModelCallPurpose | 'cards'; provider: string; agent: string; model: string; card: string;
  agentName?: string; cardTitle?: string; tokens: number | null;
};

/** A call outside of a run has no run outcome, effort or workflow. It cannot satisfy a filter on them. */
export function matchingCalls(calls: readonly ModelCall[], filters: UsageFilters) {
  if (filters.workflow !== undefined || filters.outcome !== undefined || filters.effort !== undefined) return [];
  return calls.filter(call => Object.entries(filters).every(([key, value]) => {
    const field = key === 'agent' ? call.agentId : key === 'card' ? call.cardId : key === 'project' ? call.projectId
      : key === 'provider' ? call.provider : key === 'model' ? call.model : undefined;
    return value === undefined || (field ?? '') === value;
  }));
}

/** One main purpose per event. Its card and the historical profile are separate dimensions. */
export function shareEvents(runs: readonly UsageRun[], calls: readonly ModelCall[], now: number, period: UsagePeriod, day: string | null) {
  const first = usageStart(now, period).getTime();
  function inPeriod(iso: string) {
    const at = Date.parse(iso);
    return at >= first && at <= now && (!day || barKey(new Date(at), now, period) === day);
  }
  const events: ShareEvent[] = [];
  for (const run of runs) {
    if (!inPeriod(run.startedAt)) continue;
    const { launch, tokens } = run;
    const area = run.review ? 'review' : 'cards';
    events.push({ area, provider: launch?.provider ?? '', agent: run.agentId, agentName: run.agentName, model: launch?.model ?? '',
      card: run.cardId, cardTitle: run.cardTitle, tokens: tokens ? tokens.inputTokens + tokens.outputTokens : null });
  }
  for (const call of calls) {
    if (!inPeriod(call.startedAt)) continue;
    const { tokens } = call;
    events.push({ area: call.purpose, provider: call.provider ?? '', agent: call.agentId ?? '', agentName: call.agentName,
      model: call.model ?? '', card: call.cardId ?? '', tokens: tokens ? tokens.inputTokens + tokens.outputTokens : null });
  }
  return events;
}

export function usageShares(events: readonly ShareEvent[], group: ShareKey, selected: Partial<Record<ShareKey, string>>) {
  const rows = new Map<string, { key: string; name?: string; tokens: number; measured: number; missing: number }>();
  let total = 0, missing = 0;
  for (const event of events) {
    if (!shareKeys.every(key => selected[key] === undefined || selected[key] === event[key])) continue;
    const key = event[group];
    const row = rows.get(key) ?? { key, tokens: 0, measured: 0, missing: 0 };
    row.name ??= group === 'agent' ? event.agentName : group === 'card' ? event.cardTitle : undefined;
    if (event.tokens === null) { missing++; row.missing++; }
    else { total += event.tokens; row.tokens += event.tokens; row.measured++; }
    rows.set(key, row);
  }
  return { total, missing, rows: [...rows.values()].sort((a, b) => b.tokens - a.tokens || b.measured - a.measured) };
}
