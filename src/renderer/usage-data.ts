import { modelCallPurposes, type ModelCall, type ModelCallPurpose, type UsageOrigin, type UsageSession, type UsageSessionPage } from '../shared/usage';
import { listPriceCost } from '../shared/model-prices';
import { includeTokens, type TokenTotals } from './token-usage';

/** Days that count. One day is shown by hour, twelve weeks by week. */
export const usagePeriods = [1, 7, 30, 84] as const;
export type UsagePeriod = typeof usagePeriods[number];

/** Tokens and running time of the same runs. A run without a reading or without a known end is in neither. */
export interface TokenRate { runs: number; tokens: number; durationMs: number }
/** US dollars at the list price of the API. Reported means that the CLI named the amount itself. Neither is a bill. */
export interface CostTotals { runs: number; usd: number; reportedRuns: number }
/** Counted work of the runs that report it. With partial runs every figure is a lower bound. */
export interface WorkTotals {
  countedRuns: number;
  partialRuns: number;
  commands: number;
  fileChanges: number;
  tools: number;
  subagents: number;
  cacheWriteRuns: number;
  cacheWriteTokens: number;
}
/** Git comparisons of single runs added up. Lines of overlapping runs count in each of them, a file counts once. */
export interface ChangeTotals {
  comparedRuns: number;
  /** Left out, because the comparison also holds work from elsewhere. */
  mixedRuns: number;
  files: number;
  added: number;
  removed: number;
  uncounted: number;
  /** Not every file could be told apart, so the number of files can be higher. */
  partial: boolean;
}
/** Working time of single runs and waiting time of runs with a question. Neither is the total running time. */
export interface TimeTotals {
  measuredRuns: number;
  activeRuns: number;
  activeMs: number;
  waitingRuns: number;
  waitingMs: number;
}
export interface ModelCallTotals { purpose: ModelCallPurpose; calls: number; failed: number; tokens?: TokenTotals }
/** One bar of the chart. */
export interface UsageDay {
  /** The local day, the first day of a week, or the day with its hour as in 2026-12-24T09. */
  key: string;
  runs: number;
  tokens?: TokenTotals;
  rate?: TokenRate;
  cost?: CostTotals;
  durationMs?: number;
  unknownDurationCount?: number;
  /** A shortened page ends inside a day. Earlier days were never read, which is not the same as an empty day. */
  loaded: 'all' | 'part' | 'none';
}
export interface ProjectUsage {
  truncated: boolean;
  runs: number;
  active: number;
  failed: number;
  stopped: number;
  completed: number;
  unknownOutcome: number;
  knownDurationMs: number;
  unknownDurationCount: number;
  days: UsageDay[];
  tokens?: TokenTotals;
  rate?: TokenRate;
  cost?: CostTotals;
  work?: WorkTotals;
  changes?: ChangeTotals;
  time?: TimeTotals;
}

/** A run as this view counts it. Runs of other members come from reports to the team. */
export interface UsageRun extends UsageSession {
  /** The start was never reported. The time given is the one of the latest report. */
  startMissing?: true;
  /** Only set while runs of several projects are shown together. */
  projectId?: string;
}

export interface UsagePage extends UsageSessionPage {
  sessions: UsageRun[];
  /** Everything from this moment on is loaded, also where a filter leaves no run. */
  loadedFrom?: string;
}

export type UsageOutcome = 'running' | 'failed' | 'stopped' | 'completed' | 'unknown';

/** A clean exit is the only outcome this view calls completed. */
export function usageOutcome(session: UsageSession): UsageOutcome {
  if (session.state === 'running') return 'running';
  if (session.state === 'stopped') return 'stopped';
  if (session.state === 'failed' || session.exitCode !== null && session.exitCode !== 0) return 'failed';
  return session.exitCode === 0 ? 'completed' : 'unknown';
}

export function recentUsageSessions(page: UsagePage, now: number, period: UsagePeriod, limit = 6): UsageRun[] {
  const first = usageStart(now, period).getTime();
  const seen = new Set<string>();
  return page.sessions.filter((session) => {
    const started = Date.parse(session.startedAt);
    return Number.isFinite(started) && started >= first && started <= now && !seen.has(session.id) && seen.add(session.id);
  }).sort((a, b) => Date.parse(b.startedAt) - Date.parse(a.startedAt) || a.id.localeCompare(b.id)).slice(0, limit);
}

export function usageRunDurationMs(session: UsageRun, now: number): number | null {
  if (session.startMissing) return null;
  const start = Date.parse(session.startedAt);
  const end = session.endedAt ? Date.parse(session.endedAt) : session.state === 'running' ? now : NaN;
  return Number.isFinite(start) && Number.isFinite(end) && end >= start ? end - start : null;
}

export function usageOrigin(session: UsageSession): UsageOrigin {
  return session.workflowId && (session.origin === 'workflow' || session.origin === 'queue')
    ? session.origin : session.origin === 'direct' ? 'direct' : 'unknown';
}

function localDay(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

export function usageStart(now: number, period: UsagePeriod): Date {
  const today = new Date(now);
  const first = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  first.setDate(first.getDate() - period + 1);
  return first;
}

/** The bar in which a moment counts: its hour today, its day, or the first day of its week. Weeks end today. */
export function barKey(at: Date, now: number, period: UsagePeriod): string {
  if (period === 1) return `${localDay(at)}T${String(at.getHours()).padStart(2, '0')}`;
  if (period !== 84) return localDay(at);
  const first = usageStart(now, period);
  const day = Math.round((Date.UTC(at.getFullYear(), at.getMonth(), at.getDate()) - Date.UTC(first.getFullYear(), first.getMonth(), first.getDate())) / 86_400_000);
  first.setDate(first.getDate() + Math.floor(day / 7) * 7);
  return localDay(first);
}

function barKeys(now: number, period: UsagePeriod): string[] {
  const first = usageStart(now, period);
  if (period === 1) return Array.from({ length: 24 }, (_, hour) => `${localDay(first)}T${String(hour).padStart(2, '0')}`);
  const step = period === 84 ? 7 : 1;
  return Array.from({ length: period / step }, (_, index) => {
    const date = new Date(first);
    date.setDate(first.getDate() + index * step);
    return localDay(date);
  });
}

/** The bar in which a shortened page ends. Null when nothing was left out. */
function cutBar(page: UsagePage, now: number, period: UsagePeriod): string | null {
  if (!page.truncated) return null;
  if (page.loadedFrom) return barKey(new Date(page.loadedFrom), now, period);
  const oldest = page.sessions.reduce((least, session) => Math.min(least, Date.parse(session.startedAt)), Infinity);
  return Number.isFinite(oldest) ? barKey(new Date(oldest), now, period) : '';
}

/** The runs that started within one bar, given as in UsageDay.key. */
export function usagePageOnDay(page: UsagePage, key: string, now = Date.now(), period: UsagePeriod = 30): UsagePage {
  return { truncated: cutBar(page, now, period) === key,
    sessions: page.sessions.filter(session => barKey(new Date(session.startedAt), now, period) === key) };
}

/** The same number of days directly before, up to the same time of day, so that a morning is not compared with a whole day. */
export function previousUsagePage(page: UsagePage, now: number, period: UsagePeriod): UsagePage | null {
  const start = previousUsageStart(now, period).getTime();
  const end = new Date(now);
  end.setDate(end.getDate() - period);
  if (page.truncated) return null;
  return { truncated: false, sessions: page.sessions.filter(session => {
    const started = Date.parse(session.startedAt);
    return started >= start && started <= end.getTime();
  }) };
}

export function previousUsageStart(now: number, period: UsagePeriod): Date {
  const first = usageStart(now, period);
  first.setDate(first.getDate() - period);
  return first;
}

/** Null when nobody can tell: no reading, no full model name, or a model without a known price. */
export function runCost(session: UsageSession): { usd: number; reported: boolean } | null {
  if (session.reportedCost !== undefined) return { usd: session.reportedCost, reported: true };
  const { launch, tokens, work } = session;
  const usd = listPriceCost(launch?.model, tokens, work?.cacheWriteTokens ?? launch?.cacheWriteTokens);
  return usd === null ? null : { usd, reported: false };
}

function includeCost(previous: CostTotals | undefined, session: UsageSession): CostTotals | undefined {
  const cost = runCost(session);
  if (!cost) return previous;
  const totals = previous ?? { runs: 0, usd: 0, reportedRuns: 0 };
  totals.runs += 1;
  totals.usd += cost.usd;
  if (cost.reported) totals.reportedRuns += 1;
  return totals;
}

export type UsageMeasure = 'tokens' | 'cost' | 'rate' | 'runs' | 'duration';
interface Measured { runs: number; tokens?: TokenTotals; cost?: CostTotals; rate?: TokenRate; durationMs?: number; unknownDurationCount?: number }

/** Null means that nothing was measured. A measured zero stays a zero. */
export function measuredUsage(usage: Measured, measure: UsageMeasure): number | null {
  if (measure === 'runs') return usage.runs;
  if (measure === 'cost') return usage.cost?.usd ?? null;
  if (measure === 'rate') return tokensPerHour(usage.rate);
  if (measure === 'duration') return usage.runs > (usage.unknownDurationCount ?? 0) ? usage.durationMs ?? 0 : null;
  return usage.tokens ? usage.tokens.inputTokens + usage.tokens.outputTokens : null;
}

/** How many runs stand behind the figure. */
export function coveredRuns(usage: Measured, measure: UsageMeasure): number {
  if (measure === 'runs') return usage.runs;
  if (measuredUsage(usage, measure) === null) return 0;
  if (measure === 'duration') return usage.runs - (usage.unknownDurationCount ?? 0);
  return measure === 'cost' ? usage.cost!.runs : measure === 'rate' ? usage.rate!.runs : usage.tokens!.measuredRuns;
}

export interface UsageGroup {
  value: string;
  runs: number; failed: number; active: number;
  durationMs: number; unknownDurationCount: number;
  tokens?: TokenTotals; cost?: CostTotals; rate?: TokenRate;
  /** The same figures for each bar of the chart that holds a run of this group. */
  bars: Map<string, Pick<UsageGroup, 'runs' | 'tokens' | 'cost' | 'rate' | 'durationMs' | 'unknownDurationCount'>>;
}

/** Runs of the period by one property. The order is the one of the figure that is shown, unmeasured groups come last. */
export function usageGroups(page: UsagePage, valueOf: (session: UsageRun) => string, now: number, period: UsagePeriod, measure: UsageMeasure): UsageGroup[] {
  const groups = new Map<string, UsageGroup>();
  for (const session of recentUsageSessions(page, now, period, Infinity)) {
    const value = valueOf(session);
    let group = groups.get(value);
    if (!group) groups.set(value, group = { value, runs: 0, failed: 0, active: 0, durationMs: 0, unknownDurationCount: 0, bars: new Map() });
    const key = barKey(new Date(session.startedAt), now, period);
    let bar = group.bars.get(key);
    if (!bar) group.bars.set(key, bar = { runs: 0, durationMs: 0, unknownDurationCount: 0 });
    includeRun(group, session, now);
    includeRun(bar, session, now);
    const outcome = usageOutcome(session);
    if (outcome === 'failed') group.failed += 1;
    if (outcome === 'running') group.active += 1;
  }
  const order = (group: UsageGroup) => measuredUsage(group, measure) ?? -1;
  return [...groups.values()].sort((a, b) => order(b) - order(a) || b.runs - a.runs || a.value.localeCompare(b.value));
}

/** A figure without any reading stays away, so that it never looks like a measured zero. */
function includeRun(totals: Measured, session: UsageRun, now: number): void {
  const duration = usageRunDurationMs(session, now);
  const cost = includeCost(totals.cost, session), rate = includeRate(totals.rate, session, duration);
  totals.runs += 1;
  if (session.tokens) totals.tokens = includeTokens(totals.tokens, session.tokens);
  if (cost) totals.cost = cost;
  if (rate) totals.rate = rate;
  if (duration === null) totals.unknownDurationCount = (totals.unknownDurationCount ?? 0) + 1;
  else totals.durationMs = (totals.durationMs ?? 0) + duration;
}

function includeRate(previous: TokenRate | undefined, session: UsageSession, duration: number | null): TokenRate | undefined {
  if (!session.tokens || duration === null) return previous;
  const rate = previous ?? { runs: 0, tokens: 0, durationMs: 0 };
  rate.runs += 1;
  rate.tokens += session.tokens.inputTokens + session.tokens.outputTokens;
  rate.durationMs += duration;
  return rate;
}

function includeWork(previous: WorkTotals | undefined, work: UsageSession['work']): WorkTotals | undefined {
  if (!work) return previous;
  const totals = previous ?? { countedRuns: 0, partialRuns: 0, commands: 0, fileChanges: 0, tools: 0, subagents: 0,
    cacheWriteRuns: 0, cacheWriteTokens: 0 };
  totals.countedRuns += 1;
  if (work.partial) totals.partialRuns += 1;
  for (const key of ['commands', 'fileChanges', 'tools', 'subagents'] as const) totals[key] += work[key];
  if (work.cacheWriteTokens !== null) {
    totals.cacheWriteRuns += 1;
    totals.cacheWriteTokens += work.cacheWriteTokens;
  }
  return totals;
}

function changeTotals(sessions: readonly UsageSession[]): ChangeTotals | undefined {
  const compared = sessions.flatMap(({ changes }) => changes && changes.added !== null && changes.removed !== null
    ? [{ ...changes, added: changes.added, removed: changes.removed }] : []);
  if (!compared.length) return undefined;
  const own = compared.filter(change => !change.mixed);
  const files = new Set(own.flatMap(change => change.keys));
  const sum = (key: 'added' | 'removed' | 'uncounted') => own.reduce((total, change) => total + change[key], 0);
  return { comparedRuns: own.length, mixedRuns: compared.length - own.length,
    files: own.reduce((most, change) => Math.max(most, change.files), files.size),
    added: sum('added'), removed: sum('removed'), uncounted: sum('uncounted'),
    partial: own.some(change => change.files > change.keys.length) };
}

function timeTotals(sessions: readonly UsageSession[]): TimeTotals | undefined {
  const measured = sessions.flatMap(session => session.time ?? []);
  if (!measured.length) return undefined;
  const active = measured.flatMap(time => time.activeMs ?? []);
  const waiting = measured.filter(time => time.questions > 0);
  return { measuredRuns: measured.length, activeRuns: active.length, activeMs: active.reduce((sum, ms) => sum + ms, 0),
    waitingRuns: waiting.length, waitingMs: waiting.reduce((sum, time) => sum + time.waitingMs, 0) };
}

/** Null when there is no basis. Under a minute of running time the hourly figure would mostly be noise. */
export function tokensPerHour(rate: TokenRate | undefined): number | null {
  return rate && rate.durationMs >= 60_000 ? Math.round(rate.tokens / (rate.durationMs / 3_600_000)) : null;
}

/** The next round number at or above the highest value. From 2 up, half of it is round as well. */
export function axisTop(highest: number): number {
  if (highest <= 1) return 1;
  const scale = 10 ** Math.floor(Math.log10(highest));
  return [1, 2, 4, 6, 8, 10].find(step => step * scale >= highest)! * scale;
}

/** Model calls outside of runs in the same period, or within one bar of it. Purposes keep a fixed order. */
export function modelCallTotals(calls: readonly ModelCall[], now: number, period: UsagePeriod, bar?: string | null): ModelCallTotals[] {
  const first = usageStart(now, period).getTime();
  const totals = new Map<ModelCallPurpose, ModelCallTotals>();
  for (const { purpose, startedAt, completed, tokens } of calls) {
    const started = Date.parse(startedAt);
    if (!(started >= first && started <= now) || bar && barKey(new Date(started), now, period) !== bar) continue;
    const total = totals.get(purpose) ?? { purpose, calls: 0, failed: 0 };
    total.calls += 1;
    if (!completed) total.failed += 1;
    if (tokens) total.tokens = includeTokens(total.tokens, tokens);
    totals.set(purpose, total);
  }
  return modelCallPurposes.flatMap(purpose => totals.get(purpose) ?? []);
}

/** Only stored facts of the runs are added up. Terminal text is never treated as provider telemetry. */
export function projectUsage(page: UsagePage, now: number, period: UsagePeriod): ProjectUsage {
  const days: UsageDay[] = barKeys(now, period).map(key => ({ key, runs: 0, loaded: 'all' }));
  const cut = cutBar(page, now, period);
  if (cut !== null) for (const day of days) if (day.key <= cut) day.loaded = day.key === cut ? 'part' : 'none';
  const byDay = new Map(days.map((day) => [day.key, day]));
  const outcomes: Record<UsageOutcome, number> = { running: 0, failed: 0, stopped: 0, completed: 0, unknown: 0 };
  const total: Measured & { work?: WorkTotals } = { runs: 0 };
  const counted = recentUsageSessions(page, now, period, Infinity);
  for (const session of counted) {
    outcomes[usageOutcome(session)] += 1;
    total.work = includeWork(total.work, session.work);
    includeRun(total, session, now);
    includeRun(byDay.get(barKey(new Date(session.startedAt), now, period))!, session, now);
  }
  const { tokens, rate, cost, work } = total;
  const changes = changeTotals(counted);
  const time = timeTotals(counted);
  return { truncated: page.truncated, runs: total.runs, active: outcomes.running, failed: outcomes.failed, stopped: outcomes.stopped,
    completed: outcomes.completed, unknownOutcome: outcomes.unknown, knownDurationMs: total.durationMs ?? 0, unknownDurationCount: total.unknownDurationCount ?? 0,
    days, ...(tokens ? { tokens } : {}), ...(rate ? { rate } : {}), ...(cost ? { cost } : {}), ...(work ? { work } : {}), ...(changes ? { changes } : {}), ...(time ? { time } : {}) };
}

export function formatUsageDuration(ms: number): string {
  const minutes = Math.floor(ms / 60_000);
  if (minutes < 1) return `${Math.floor(ms / 1000)} s`;
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  return minutes % 60 ? `${hours} h ${minutes % 60} min` : `${hours} h`;
}
