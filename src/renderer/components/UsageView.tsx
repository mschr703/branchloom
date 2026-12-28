import { useMemo, useState, type ReactNode } from 'react';
import { SlidersHorizontal } from 'lucide-react';
import type { ModelCall } from '../../shared/usage';
import type { AgentPreset } from '../../shared/types';
import { languageLocale } from '../language';
import { runCoverage, type RunPerson } from '../team-run-usage';
import { projectActivityText } from '../team-project-language';
import { useUiLanguage } from '../ui-language';
import { modelCallTotals, previousUsagePage, projectUsage, recentUsageSessions, usageGroups, usagePageOnDay, usagePeriods,
  type UsageMeasure, type UsagePage, type UsagePeriod, type UsageRun } from '../usage-data';
import { filterUsagePage, filterValue, sortUsageRuns, type UsageFilterKey, type UsageFilters, type UsageSort } from '../usage-filter';
import { activityFormats, activityText } from './activity-language';
import { AGENT_KIND_NAMES } from './AgentIdentity';
import { RunCoverageLine } from './RunCoverageLine';
import { matchingCalls } from '../usage-shares';
import { CodexReserve } from './CodexReserve';
import { UsageShares } from './UsageShares';
import { UsageBreakdown } from './UsageBreakdown';
import { UsageCalls, UsageMethod, UsageWork } from './UsageDetails';
import { UsageHistory, type ChartGroup } from './UsageHistory';
import { everyone, teamColumns, UsageFilterBar, UsageRuns } from './UsageRuns';
import { UsageTiles } from './UsageTiles';
import { usageText } from './usage-language';
import '../usage.css';

export type UsageGroupKey = 'model' | 'agent' | 'card' | 'effort' | 'workflow' | 'project';
/** Colours that stay apart for everyone. A fifth group is drawn as part of the rest. */
const chartSlots = 4;

/** Runs of several people. The person takes the place of the agent. */
export interface UsageTeam {
  me: string; person: string; onPerson: (person: string) => void;
  members: ReadonlyArray<{ id: string; displayName: string }>;
  /** Runs with their stored output on this device. All others lead to their reports. */
  local: ReadonlySet<string>;
  onOpenReports: (run: UsageRun) => void;
  loading: boolean; onOlder: () => void;
  /** The shown person is the own one, whose tokens and prices this device knows. */
  measured?: boolean;
}

export interface UsageViewProps {
  /** Null while nothing is loaded yet. */
  page: UsagePage | null; error: boolean; onRetry: () => void;
  now: number; period: UsagePeriod; onPeriod: (period: UsagePeriod) => void;
  /** Agents, or people in a team. */
  runners: ReadonlyArray<{ id: string; name: string }>;
  agents: AgentPreset[];
  measures: readonly UsageMeasure[]; groupKeys: readonly UsageGroupKey[]; filterKeys: readonly UsageFilterKey[];
  /** Whose runs count, or which projects. */
  scope?: ReactNode; notice?: ReactNode;
  team?: UsageTeam;
  /** The page also holds the time before the period. */
  compare?: boolean;
  calls?: readonly ModelCall[]; methodNotes?: string[];
  projects?: ReadonlyMap<string, string>; projectId: string;
  cardIds: ReadonlySet<string>; workflowIds?: ReadonlySet<string>;
  onOpenCard: (id: string) => void; onOpenWorkflow?: (id: string) => void;
  onShowAgent?: (id: string) => void; onOpenSession: (id: string, opener: HTMLElement) => void;
}

/** Figures, chart, breakdown and runs of one period. Where the runs come from is up to the caller. */
export function UsageView({ page, error, onRetry, now, period, onPeriod, runners, agents, measures, groupKeys, filterKeys, scope, notice, team, compare = false,
  calls = [], methodNotes, projects, projectId, cardIds, workflowIds, onOpenCard, onOpenWorkflow, onShowAgent, onOpenSession }: UsageViewProps) {
  const language = useUiLanguage();
  const t = activityText[language];
  const teamText = projectActivityText[language];
  const [chosenMeasure, setMeasure] = useState<UsageMeasure>(measures[0]!);
  const [chosenGroup, setGroup] = useState<UsageGroupKey | null>(null);
  const [chosenFilters, setFilters] = useState<UsageFilters>({});
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [visibleRuns, setVisibleRuns] = useState(6);
  const [chosenSort, setSort] = useState<UsageSort>({ key: 'start', down: true });
  const [chosenDay, setChosenDay] = useState<string | null>(null);

  // A filter that the current scope does not offer could never be taken back.
  const filters = useMemo<UsageFilters>(() => Object.fromEntries(filterKeys.filter(key => chosenFilters[key] !== undefined).map(key => [key, chosenFilters[key]])), [chosenFilters, filterKeys]);
  const filtered = useMemo(() => page && filterUsagePage(page, filters), [page, filters]);
  const usage = useMemo(() => filtered ? projectUsage(filtered, now, period) : null, [filtered, now, period]);
  const previous = useMemo(() => {
    const before = compare && filtered ? previousUsagePage(filtered, now, period) : null;
    if (!before) return null;
    // Counted like the current period, seen from its end.
    const end = new Date(now);
    end.setDate(end.getDate() - period);
    return projectUsage(before, end.getTime(), period);
  }, [compare, filtered, now, period]);
  // A bar can leave the period at midnight or lose its last run. Then the whole period counts again.
  const day = usage?.days.some(item => item.key === chosenDay && item.runs) ? chosenDay : null;
  const shownPage = useMemo(() => filtered && day ? usagePageOnDay(filtered, day, now, period) : filtered, [filtered, day, now, period]);
  const shown = useMemo(() => shownPage && day ? projectUsage(shownPage, now, period) : usage, [shownPage, day, usage, now, period]);
  const names = useMemo(() => new Map(runners.map(({ id, name }) => [id, name])), [runners]);
  const measured = !team || team.measured === true;
  const sort: UsageSort = team && !teamColumns(team.person, measured).includes(chosenSort.key) || !team && chosenSort.key === 'person' ? { key: 'start', down: true } : chosenSort;
  const runs = useMemo(() => shownPage ? sortUsageRuns(recentUsageSessions(shownPage, now, period, Infinity), sort, now, names) : [],
    [shownPage, now, period, sort.key, sort.down, names]);

  const measure = measures.includes(chosenMeasure) ? chosenMeasure : measures[0]!;
  const group = chosenGroup && groupKeys.includes(chosenGroup) ? chosenGroup : groupKeys[0]!;
  // A rate has no parts that add up. The tokens behind it have.
  const summed = measure === 'rate' ? 'tokens' : measure;
  const nameOf = (key: UsageFilterKey, value: string): string => {
    if (key === 'project') return projects?.get(value) ?? '';
    if (!value) return key === 'workflow' ? t.withoutWorkflow : usageText(language, key === 'provider' ? 'notRecorded' : 'notSet');
    if (key === 'provider') return AGENT_KIND_NAMES[value as keyof typeof AGENT_KIND_NAMES] ?? value;
    if (key === 'agent') return names.get(value) ?? t.removedAgent;
    if (key === 'card') return page?.sessions.find(session => session.cardId === value)?.cardTitle ?? value;
    if (key === 'workflow') return page?.sessions.find(session => session.workflowId === value)?.workflowName ?? value;
    return value;
  };
  // A colour belongs to its group for the whole period. Neither a filter nor another figure paints it anew.
  const slots = useMemo(() => new Map((page ? usageGroups(page, session => filterValue(session, group), now, period, measured ? 'tokens' : 'runs') : [])
    .slice(0, chartSlots).map(({ value }, index) => [value, index + 1])), [page, group, now, period, measured]);
  const grouped = (from: UsagePage | null): ChartGroup[] => (from ? usageGroups(from, session => filterValue(session, group), now, period, summed) : [])
    .map(item => ({ ...item, name: nameOf(group, item.value), slot: slots.get(item.value) ?? null }));
  const chartGroups = useMemo(() => grouped(filtered).sort((a, b) => (a.slot ?? 9) - (b.slot ?? 9)), [filtered, slots, summed, language, names, projects]);
  const rows = useMemo(() => grouped(shownPage), [shownPage, slots, summed, language, names, projects]);

  const choose = (next: { filters?: UsageFilters; day?: string | null }) => {
    if (next.filters) setFilters(next.filters);
    if (next.day !== undefined) setChosenDay(next.day);
    setVisibleRuns(6);
  };
  const byPerson = Boolean(team) && group === 'agent';
  const chooseRow = (value: string | undefined) => {
    if (team && group === 'agent') return team.onPerson(value ?? everyone);
    const { [group]: _previous, ...others } = filters;
    choose({ filters: value === undefined ? others : { ...others, [group]: value } });
  };
  const opener = (value: string) => {
    if (group === 'card') return cardIds.has(value) ? () => onOpenCard(value) : undefined;
    if (group === 'workflow') return onOpenWorkflow && workflowIds?.has(value) ? () => onOpenWorkflow(value) : undefined;
    return group === 'agent' && !team && onShowAgent ? () => onShowAgent(value) : undefined;
  };
  const coverage = team && page ? runCoverage(team.members, page.sessions
    .map((run): RunPerson => ({ id: run.agentId, name: names.get(run.agentId) ?? '' })), languageLocale(language)) : null;
  const active = Object.keys(filters).length;
  const includedCalls = useMemo(() => matchingCalls(calls, filters), [calls, filters]);
  const callTotals = modelCallTotals(includedCalls, now, period, day);
  return <section className="usage-panel" aria-label={t.usagePanel}>
    <div className="usage-toolbar">
      {scope}
      <div className="usage-switch is-period" role="group" aria-label={t.period}>{usagePeriods.map(item =>
        <button type="button" key={item} aria-pressed={period === item} onClick={() => { choose({ day: null }); onPeriod(item); }}>{usageText(language, `period${item}`)}</button>)}</div>
      <button type="button" className="secondary-button small usage-filter-toggle" aria-expanded={filtersOpen || active > 0} data-active={active > 0 || undefined}
        onClick={() => setFiltersOpen(open => !open)}><SlidersHorizontal size={15} aria-hidden="true" />{usageText(language, 'filter')}{active > 0 && ` (${active})`}</button>
    </div>
    {notice}
    {error ? <div className="usage-load-state" role="alert">{t.usageError} <button type="button" className="secondary-button small" onClick={onRetry}>{t.retry}</button></div>
      : !page || !usage || !shown ? <p className="usage-load-state" role="status">{team ? teamText.reading : t.loadingUsage}</p> : <>
    {(filtersOpen || active > 0) && <UsageFilterBar page={page} filters={filters} nameOf={nameOf} onChange={next => choose({ filters: next })} keys={filterKeys}
      onClear={active ? () => choose({ filters: {} }) : undefined} />}
    {coverage && <RunCoverageLine coverage={coverage} everyone={team!.person === everyone} />}
    {team && page.loadedFrom ? <p className="usage-limit" role="status">{teamText.since} {teamText.shortDate.format(new Date(page.loadedFrom))} {activityFormats[language].shortTime.format(new Date(page.loadedFrom))} <button
      type="button" className="secondary-button small" aria-disabled={team.loading} onClick={() => { if (!team.loading) team.onOlder(); }}>{team.loading ? teamText.olderLoading : teamText.older}</button></p>
      : usage.truncated ? <p className="usage-limit" role="status">{t.limit}</p> : null}
    {!usage.runs && !active ? <p className="usage-empty is-first">{usageText(language, 'noRunsYet')}</p> : <>
      <UsageTiles usage={shown} previous={day ? null : previous} period={period} measures={measures} measure={measure} onMeasure={setMeasure} />
      <UsageHistory usage={usage} period={period} measure={measure} groups={chartGroups} selected={day} onSelect={next => choose({ day: next })} />
      <UsageBreakdown groups={rows} measure={measure} keys={groupKeys} value={group} onKey={setGroup} measured={measured}
        labelOf={key => team && key === 'agent' ? teamText.runBy : usageText(language, key)}
        chosen={byPerson ? team!.person === everyone ? undefined : team!.person : filters[group]} onChoose={chooseRow} onOpen={opener}
        openLabel={name => usageText(language, group === 'agent' ? 'runsOf' : 'openGroup', { n: name })} />
      {!team && <UsageWork usage={shown} />}
      <UsageRuns sessions={runs.slice(0, visibleRuns)} total={runs.length} sort={sort} onSort={setSort} agents={agents}
        availableCardIds={cardIds} now={now} onOpenSession={onOpenSession} onOpenCard={onOpenCard} projectNames={projects} currentProject={projectId}
        more={runs.length > visibleRuns ? () => setVisibleRuns(count => count + 40) : undefined}
        team={team && { person: team.person, measured, names, local: team.local, onOpenReports: team.onOpenReports }} />
    </>}
    {!team && filtered && <UsageShares key={JSON.stringify([projectId, period, day, filters, Boolean(projects)])} runs={filtered.sessions}
      calls={includedCalls} now={now} period={period} day={day} />}
    {!team && <CodexReserve language={language} />}
    <UsageCalls totals={callTotals} />
    <UsageMethod usage={shown} own={!team} measured={measured} calls={callTotals} notes={methodNotes} />
    </>}
  </section>;
}
