import type { AgentPreset } from '../shared/types';
import { modelCallPurposes, type ModelCall, type ModelCallPurpose, type UsageOrigin, type UsageSession, type UsageSessionPage } from '../shared/usage';
import { includeTokens, type TokenTotals } from './token-usage';

export type UsagePeriod = 7 | 30;

/** Tokens and running time of the same runs. A run without a reading or without a known end is in neither. */
export interface TokenRate { runs: number; tokens: number; durationMs: number }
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
  sharedFiles: number;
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
export interface UsageDay {
  key: string;
  label: string;
  runs: number;
  tokens?: TokenTotals;
  rate?: TokenRate;
  /** A shortened page ends inside a day. Earlier days were never read, which is not the same as an empty day. */
  loaded: 'all' | 'part' | 'none';
}
export interface AgentUsage { id: string; name: string; runs: number; durationMs: number; unknownDurationCount: number; active: number; failed: number; completed: number; stopped: number; unknownOutcome: number }
export interface WorkflowUsage { id: string; name: string; origin: 'workflow' | 'queue'; runs: number; durationMs: number; failed: number }
export interface CardUsage { id: string; title: string; runs: number; durationMs: number; unknownDurationCount: number; active: number; failed: number; agents: number; tokens?: TokenTotals }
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
  agents: AgentUsage[];
  origins: Record<UsageOrigin, number>;
  workflows: WorkflowUsage[];
  cards: CardUsage[];
  days: UsageDay[];
  tokens?: TokenTotals;
  rate?: TokenRate;
  work?: WorkTotals;
  changes?: ChangeTotals;
  time?: TimeTotals;
}

/** A run as this view counts it. Runs of other members come from reports to the team. */
export interface UsageRun extends UsageSession {
  /** The start was never reported. The time given is the one of the latest report. */
  startMissing?: true;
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
  return page.sessions.filter((session) => {
    const started = Date.parse(session.startedAt);
    return Number.isFinite(started) && started >= first && started <= now;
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

const startDay = (session: UsageSession) => localDay(new Date(session.startedAt));

/** The day on which a shortened page ends. Null when nothing was left out. */
function cutDay(page: UsagePage): string | null {
  if (!page.truncated) return null;
  if (page.loadedFrom) return localDay(new Date(page.loadedFrom));
  return page.sessions.map(startDay).reduce((oldest, day) => !oldest || day < oldest ? day : oldest, '');
}

/** The runs that started on one local calendar day, given as in UsageDay.key. */
export function usagePageOnDay(page: UsagePage, key: string): UsagePage {
  return { truncated: cutDay(page) === key, sessions: page.sessions.filter(session => startDay(session) === key) };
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
  const runsPerFile = new Map<string, number>();
  for (const change of own) for (const key of change.keys) runsPerFile.set(key, (runsPerFile.get(key) ?? 0) + 1);
  const sum = (key: 'added' | 'removed' | 'uncounted') => own.reduce((total, change) => total + change[key], 0);
  return { comparedRuns: own.length, mixedRuns: compared.length - own.length,
    files: own.reduce((most, change) => Math.max(most, change.files), runsPerFile.size),
    sharedFiles: [...runsPerFile.values()].filter(runs => runs > 1).length,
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

/** Model calls outside of runs in the same period, or on one local day of it. Purposes keep a fixed order. */
export function modelCallTotals(calls: readonly ModelCall[], now: number, period: UsagePeriod, day?: string | null): ModelCallTotals[] {
  const first = usageStart(now, period).getTime();
  const totals = new Map<ModelCallPurpose, ModelCallTotals>();
  for (const { purpose, startedAt, completed, tokens } of calls) {
    const started = Date.parse(startedAt);
    if (!(started >= first && started <= now) || day && localDay(new Date(started)) !== day) continue;
    const total = totals.get(purpose) ?? { purpose, calls: 0, failed: 0 };
    total.calls += 1;
    if (!completed) total.failed += 1;
    if (tokens) total.tokens = includeTokens(total.tokens, tokens);
    totals.set(purpose, total);
  }
  return modelCallPurposes.flatMap(purpose => totals.get(purpose) ?? []);
}

/** Only locally stored session facts are aggregated. Terminal text is never treated as provider telemetry. */
export function projectUsage(page: UsagePage, agents: readonly Pick<AgentPreset, 'id' | 'name'>[], now: number, period: UsagePeriod): ProjectUsage {
  const first = usageStart(now, period);
  const days: UsageDay[] = Array.from({ length: period }, (_, index) => {
    const date = new Date(first);
    date.setDate(first.getDate() + index);
    return { key: localDay(date), label: date.toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit' }), runs: 0, loaded: 'all' };
  });
  const cut = cutDay(page);
  if (cut !== null) for (const day of days) if (day.key <= cut) day.loaded = day.key === cut ? 'part' : 'none';
  const byDay = new Map(days.map((day) => [day.key, day]));
  const byAgent = new Map<string, AgentUsage>();
  const byWorkflow = new Map<string, WorkflowUsage>();
  const byCard = new Map<string, CardUsage & { agentIds: Set<string> }>();
  const origins: Record<UsageOrigin, number> = { direct: 0, workflow: 0, queue: 0, unknown: 0 };
  let active = 0;
  let failures = 0;
  let stopped = 0;
  let completed = 0;
  let unknownOutcome = 0;
  let knownDurationMs = 0;
  let unknownDurationCount = 0;
  let runs = 0;
  let tokens: TokenTotals | undefined;
  let rate: TokenRate | undefined;
  let work: WorkTotals | undefined;
  const seen = new Set<string>();
  const counted: UsageSession[] = [];
  const agentNames = new Map(agents.map((agent) => [agent.id, agent.name]));
  for (const session of page.sessions) {
    const started = new Date(session.startedAt);
    const startMs = started.getTime();
    if (!Number.isFinite(startMs) || startMs < first.getTime() || startMs > now) continue;
    const day = byDay.get(localDay(started));
    if (!day || seen.has(session.id)) continue;
    seen.add(session.id);
    counted.push(session);
    day.runs += 1;
    runs += 1;
    const origin = usageOrigin(session);
    origins[origin] += 1;
    const outcome = usageOutcome(session);
    const isFailed = outcome === 'failed';
    const isActive = outcome === 'running';
    if (isFailed) failures += 1;
    if (isActive) active += 1;
    if (outcome === 'stopped') stopped += 1;
    if (outcome === 'completed') completed += 1;
    if (outcome === 'unknown') unknownOutcome += 1;
    const duration = usageRunDurationMs(session, now);
    if (duration === null) unknownDurationCount += 1;
    else knownDurationMs += duration;
    let agent = byAgent.get(session.agentId);
    if (!agent) {
      agent = { id: session.agentId, name: agentNames.get(session.agentId) ?? 'Entfernter Agent', runs: 0, durationMs: 0,
        unknownDurationCount: 0, active: 0, failed: 0, completed: 0, stopped: 0, unknownOutcome: 0 };
      byAgent.set(session.agentId, agent);
    }
    agent.runs += 1;
    if (duration !== null) agent.durationMs += duration;
    else agent.unknownDurationCount += 1;
    if (isActive) agent.active += 1;
    if (isFailed) agent.failed += 1;
    if (outcome === 'completed') agent.completed += 1;
    if (outcome === 'stopped') agent.stopped += 1;
    if (outcome === 'unknown') agent.unknownOutcome += 1;
    let card = byCard.get(session.cardId);
    if (!card) {
      card = { id: session.cardId, title: session.cardTitle, runs: 0, durationMs: 0,
        unknownDurationCount: 0, active: 0, failed: 0, agents: 0, agentIds: new Set() };
      byCard.set(session.cardId, card);
    }
    card.runs += 1;
    work = includeWork(work, session.work);
    if (session.tokens) {
      tokens = includeTokens(tokens, session.tokens);
      day.tokens = includeTokens(day.tokens, session.tokens);
      rate = includeRate(rate, session, duration);
      day.rate = includeRate(day.rate, session, duration);
      card.tokens = includeTokens(card.tokens, session.tokens);
    }
    card.agentIds.add(session.agentId);
    card.agents = card.agentIds.size;
    if (duration === null) card.unknownDurationCount += 1;
    else card.durationMs += duration;
    if (isActive) card.active += 1;
    if (isFailed) card.failed += 1;
    if (session.workflowId && (origin === 'workflow' || origin === 'queue')) {
      let workflow = byWorkflow.get(session.workflowId);
      if (!workflow) {
        workflow = { id: session.workflowId, name: session.workflowName ?? 'Unbenannter Workflow', origin,
          runs: 0, durationMs: 0, failed: 0 };
        byWorkflow.set(session.workflowId, workflow);
      }
      workflow.runs += 1;
      if (duration !== null) workflow.durationMs += duration;
      if (isFailed) workflow.failed += 1;
    }
  }
  const changes = changeTotals(counted);
  const time = timeTotals(counted);
  return { truncated: page.truncated, runs, active, failed: failures, stopped, completed, unknownOutcome, knownDurationMs, unknownDurationCount,
    agents: [...byAgent.values()].sort((a, b) => b.runs - a.runs || a.name.localeCompare(b.name, 'de')),
    origins, workflows: [...byWorkflow.values()].sort((a, b) => b.runs - a.runs || a.name.localeCompare(b.name, 'de')),
    cards: [...byCard.values()].map(({ agentIds: _agentIds, ...card }) => card)
      .sort((a, b) => b.runs - a.runs || a.title.localeCompare(b.title, 'de')),
    days, ...(tokens ? { tokens } : {}), ...(rate ? { rate } : {}), ...(work ? { work } : {}), ...(changes ? { changes } : {}), ...(time ? { time } : {}) };
}

export function formatUsageDuration(ms: number): string {
  const minutes = Math.floor(ms / 60_000);
  if (minutes < 1) return `${Math.floor(ms / 1000)} s`;
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  return minutes % 60 ? `${hours} h ${minutes % 60} min` : `${hours} h`;
}
