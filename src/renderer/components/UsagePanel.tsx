import { useUiLanguage } from '../ui-language';
import { languageLocale, type LanguagePreference } from '../language';
import { activityFormats, activityText, countLabel, displayDuration, displayTokens } from './activity-language';
import { ArrowUpRight } from 'lucide-react';
import { AgentIdentity } from './AgentIdentity';
import { useEffect, useMemo, useState } from 'react';
import type { ProjectSnapshot } from '../../shared/types';
import type { UsageSession, UsageSessionPage } from '../../shared/usage';
import { includeTokens } from '../token-usage';
import { formatUsageDuration, modelCallTotals, projectUsage, recentUsageSessions, tokensPerHour, usageOrigin, usageOutcome, usagePageOnDay, usageRunDurationMs, usageStart, type AgentUsage, type UsagePage, type CardUsage, type ModelCallTotals, type ProjectUsage, type UsagePeriod } from '../usage-data';
import { UsageHistory, type UsageMeasure } from './UsageHistory';
import { everyone, teamColumns, UsageFilterBar, UsageRunnerSelect, UsageRuns } from './UsageRuns';
import { filterUsagePage, sortUsageRuns, usageFilterKeys, usageFilterOptions, type UsageFilters, type UsageSort } from '../usage-filter';
import { projectActivityText } from '../team-project-language';
import { runCoverage, runWorkers } from '../team-run-usage';
import { teamUsageRuns } from '../team-usage';
import { useTeamUsage } from '../use-team-usage';
import { RunCoverageLine } from './RunCoverageLine';
import { usageText, type UsageTextKey } from './usage-language';
import '../usage.css';

interface Props { snapshot: ProjectSnapshot; now: number; initialPeriod?: UsagePeriod; onShowAgent: (id: string, period: UsagePeriod) => void; onOpenWorkflow: (id: string) => void; onOpenCard: (id: string) => void; onOpenSession: (id: string, opener: HTMLElement) => void;
  /** Set for a project that is shared with a team. */
  workspaceId?: string;
  onOpenTeamRun?: OpenTeamRun }
/** Shows the reports of one run of a member. The viewer is named, so that another account never answers for them. */
export type OpenTeamRun = (run: { cardId: string; runId: string; memberId: string }) => void;

/** The runners behind a card are left out where the view shows a single person anyway. */
function cardDetails(card: CardUsage, language: LanguagePreference, runner: 'agent' | 'person' | null): string {
  const t = activityText[language];
  const duration = card.unknownDurationCount === card.runs ? t.noDuration : displayDuration(formatUsageDuration(card.durationMs), language);
  const missing = card.unknownDurationCount && card.unknownDurationCount < card.runs
    ? ` · ${card.unknownDurationCount} ${t.missingTime}` : '';
  return `${card.runs} ${countLabel(language, card.runs, 'run')}${runner ? ` · ${card.agents} ${countLabel(language, card.agents, runner)}` : ''} · ${duration}${missing}${card.failed ? ` · ${card.failed} ${t.errorCount}` : ''}${card.active ? ` · ${card.active} ${t.active}` : ''}`;
}

function runCount(count: number, language: LanguagePreference) {
  return `${count} ${countLabel(language, count, 'run')}`;
}

function agentDuration(agent: AgentUsage, language: LanguagePreference): string {
  const t = activityText[language];
  if (agent.unknownDurationCount === agent.runs) return t.noDuration;
  return `${displayDuration(formatUsageDuration(agent.durationMs), language)} ${t.knownDuration}${agent.unknownDurationCount ? ` · ${agent.unknownDurationCount} ${t.missingTime}` : ''}`;
}

/** The team only hears of a success or a failure. A stopped run of someone else is one of those. */
function agentOutcomes(agent: AgentUsage, language: LanguagePreference, people: boolean): string {
  const t = activityText[language];
  return `${agent.completed} ${t.successCount} · ${agent.failed} ${t.errorCount}${people && !agent.stopped ? '' : ` · ${agent.stopped} ${t.halted}`} · ${agent.unknownOutcome} ${t.unknown} · ${agent.active} ${t.active}`;
}

export function UsageAgentList({ agents, onShowAgent, people = false }: {
  agents: AgentUsage[]; onShowAgent: (id: string) => void;
  /** Rows are members of the team. Which agent they used is not known here. */
  people?: boolean;
}) {
  const language = useUiLanguage();
  const t = activityText[language];
  const action = people ? usageText(language, 'onlyPerson') : t.showInActivity;
  return <div className="usage-agent-list">{agents.map((agent) => <button type="button" className="usage-agent" key={agent.id}
    onClick={() => onShowAgent(agent.id)} title={action}>
    <span className="sr-only">{action} </span>
    {people ? <bdi className="usage-agent-name">{agent.name}</bdi> : <AgentIdentity className="usage-agent-name" agentId={agent.id} name={agent.name} />}
    <span className="usage-agent-count">{runCount(agent.runs, language)} {!people && <ArrowUpRight size={14} aria-hidden="true" />}</span>
    <span className="usage-agent-outcome-meter" aria-hidden="true">
      {(['completed', 'failed', 'stopped', 'unknownOutcome', 'active'] as const).map((outcome) =>
        agent[outcome] ? <span key={outcome} className={`is-${outcome}`} style={{ width: `${agent[outcome] / agent.runs * 100}%` }} /> : null)}
    </span>
    <small className="usage-agent-outcomes">{agentOutcomes(agent, language, people)}</small>
    <small>{agentDuration(agent, language)}</small>
  </button>)}</div>;
}

export function UsageSourceBreakdown({ usage, availableWorkflowIds, onOpenWorkflow }: {
  usage: ProjectUsage; availableWorkflowIds: ReadonlySet<string>; onOpenWorkflow: (id: string) => void;
}) {
  const language = useUiLanguage();
  const t = activityText[language];
  return <>
    <div className="usage-origin"><div className="usage-section-head"><h3>{t.origins}</h3><span>{t.recorded}</span></div>
      <dl>{([
        ['queue', t.projectQueue], ['workflow', t.workflow], ['direct', t.withoutWorkflow], ['unknown', t.historical],
      ] as const).map(([key, label]) => <div key={key}><dt>{label}</dt><dd>{usage.origins[key]}</dd></div>)}</dl>
    </div>
    <div className="usage-workflows"><div className="usage-section-head"><h3>{t.workflows}</h3><span>{usage.workflows.length} {t.withRuns}</span></div>
      {usage.workflows.length ? <div className="usage-workflow-list">{usage.workflows.slice(0, 6).map((workflow) =>
        availableWorkflowIds.has(workflow.id) ? <button type="button" key={workflow.id} onClick={() => onOpenWorkflow(workflow.id)}>
          <span><strong>{workflow.name}</strong><small>{workflow.origin === 'queue' ? t.projectQueue : t.workflow} · {displayDuration(formatUsageDuration(workflow.durationMs), language)}{workflow.failed ? ` · ${workflow.failed} ${t.errorCount}` : ''}</small></span>
          <span>{runCount(workflow.runs, language)}</span>
        </button> : <div className="usage-workflow-missing" key={workflow.id}>
          <span><strong>{workflow.name}</strong><small>{t.removedWorkflow} {displayDuration(formatUsageDuration(workflow.durationMs), language)}</small></span>
          <span>{runCount(workflow.runs, language)}</span>
        </div>)}</div> : <p className="usage-empty">{t.noWorkflow}</p>}
      {usage.workflows.length > 6 ? <p className="usage-more">{usage.workflows.length - 6} {t.moreWorkflows}</p> : null}
    </div>
  </>;
}

/** Averages of the runs that prove them. The total running time stays above as a figure of its own. */
export function UsageTime({ usage }: { usage: ProjectUsage }) {
  const language = useUiLanguage();
  const { time } = usage;
  const average = (ms: number, runs: number) => displayDuration(formatUsageDuration(ms / runs), language);
  const figures = [
    { label: 'averageActive', runs: time?.activeRuns ?? 0, ms: time?.activeMs ?? 0, basis: 'singleRuns', none: 'notRecorded' },
    { label: 'averageWaiting', runs: time?.waitingRuns ?? 0, ms: time?.waitingMs ?? 0, basis: 'runsWithQuestions', none: 'noQuestion' },
  ] as const;
  return <section className="usage-figures usage-time" aria-label={usageText(language, 'time')}>
    <div className="usage-section-head"><h3>{usageText(language, 'time')}</h3>
      {usage.runs > 0 && <span>{usageText(language, 'measurable', { a: time?.measuredRuns ?? 0, b: usage.runs })}</span>}</div>
    <dl>{figures.map(({ label, runs, ms, basis, none }) => <div key={label}><dt>{usageText(language, label)}</dt>
      <dd className={runs ? undefined : 'is-missing'}>{runs ? average(ms, runs) : usageText(language, none)}</dd>
      {runs > 0 && <dd className="usage-basis">{usageText(language, basis, { n: activityFormats[language].numbers.format(runs) })}</dd>}</div>)}</dl>
    <p>{usageText(language, 'timeNote')}</p>
  </section>;
}

/** Every kind of token on its own. The parts add up to the total, and a missing reading is never shown as zero. */
export function UsageConsumption({ usage }: { usage: ProjectUsage }) {
  const language = useUiLanguage();
  const t = activityText[language];
  const format = (value: number) => activityFormats[language].numbers.format(value);
  const { tokens, rate } = usage;
  const hourly = tokensPerHour(rate);
  const unsplit = tokens ? tokens.inputTokens - tokens.cachedInputTokens - tokens.uncachedInputTokens : 0;
  const figures: [UsageTextKey, number | null, string?][] = [
    ['total', tokens ? tokens.inputTokens + tokens.outputTokens : null],
    ...(tokens ? [
      ['freshInput', tokens.cacheReportedRuns ? tokens.uncachedInputTokens : null],
      ['cacheRead', tokens.cacheReportedRuns ? tokens.cachedInputTokens : null],
      ['cacheWritten', usage.work?.cacheWriteRuns ? usage.work.cacheWriteTokens : null],
      ...(unsplit ? [['unsplitInput', unsplit]] : []),
      ['output', tokens.outputTokens],
      ['rate', hourly, hourly === null ? undefined
        : `${runCount(rate!.runs, language)} · ${displayDuration(formatUsageDuration(rate!.durationMs), language)}`],
    ] as [UsageTextKey, number | null, string?][] : []),
    ['costs', null],
  ];
  return <section className="usage-figures usage-consumption" aria-label={usageText(language, 'consumption')}>
    <div className="usage-section-head"><h3>{usageText(language, 'consumption')}</h3>
      {usage.runs > 0 && <span>{usageText(language, 'measured', { a: tokens?.measuredRuns ?? 0, b: usage.runs })}</span>}</div>
    <dl>{figures.map(([key, value, basis]) => <div key={key}>
      <dt>{usageText(language, key)}</dt>
      <dd className={value === null ? 'is-missing' : undefined}>{value === null ? usageText(language, 'notRecorded') : format(value)}</dd>
      {basis && <dd className="usage-basis">{basis}</dd>}
    </div>)}</dl>
    <p>{tokens ? usageText(language, 'readingNote') : t.noMeasurement} {usageText(language, 'costNote')}</p>
  </section>;
}

const workKeys = ['commands', 'fileChanges', 'tools', 'subagents'] as const;

/** Calls that the runs reported themselves. Lost events turn a figure into a lower bound, never into an estimate. */
export function UsageWork({ usage }: { usage: ProjectUsage }) {
  const language = useUiLanguage();
  const { work } = usage;
  const figure = (value: number) => {
    const n = activityFormats[language].numbers.format(value);
    return work!.partialRuns ? usageText(language, 'atLeast', { n }) : n;
  };
  return <section className="usage-figures usage-work" aria-label={usageText(language, 'work')}>
    <div className="usage-section-head"><h3>{usageText(language, 'work')}</h3>
      {usage.runs > 0 && <span>{usageText(language, 'counted', { a: work?.countedRuns ?? 0, b: usage.runs })}</span>}</div>
    <dl>{workKeys.map(key => <div key={key}><dt>{usageText(language, key)}</dt>
      <dd className={work ? undefined : 'is-missing'}>{work ? figure(work[key]) : usageText(language, 'notRecorded')}</dd></div>)}
      <div><dt>{usageText(language, 'compactions')}</dt><dd className="is-missing">{usageText(language, 'notRecorded')}</dd></div>
    </dl>
    <p>{usageText(language, 'workNote')}</p>
  </section>;
}

/** Each run is compared on its own, so the lines are work of runs and never the change of the whole project. */
export function UsageChanges({ usage }: { usage: ProjectUsage }) {
  const language = useUiLanguage();
  const { changes } = usage;
  const format = (value: number) => activityFormats[language].numbers.format(value);
  const figure = (value: number, partial = false) => !changes?.comparedRuns ? usageText(language, 'notRecorded')
    : partial ? usageText(language, 'atLeast', { n: format(value) }) : format(value);
  const missing = changes?.comparedRuns ? undefined : 'is-missing';
  return <section className="usage-figures usage-changes" aria-label={usageText(language, 'changes')}>
    <div className="usage-section-head"><h3>{usageText(language, 'changes')}</h3>
      {usage.runs > 0 && <span>{usageText(language, 'compared', { a: changes?.comparedRuns ?? 0, b: usage.runs })}</span>}</div>
    <dl>
      <div><dt>{usageText(language, 'changedFiles')}</dt><dd className={missing}>{figure(changes?.files ?? 0, changes?.partial)}</dd>
        {changes && changes.sharedFiles > 0 && <dd className="usage-basis">{usageText(language, 'sharedFiles', { n: format(changes.sharedFiles) })}</dd>}</div>
      <div><dt>{usageText(language, 'addedLines')}</dt><dd className={missing}>{figure(changes?.added ?? 0)}</dd></div>
      <div><dt>{usageText(language, 'removedLines')}</dt><dd className={missing}>{figure(changes?.removed ?? 0)}</dd></div>
    </dl>
    <p>{[usageText(language, 'changesNote'), changes?.mixedRuns && usageText(language, 'mixedNote', { n: format(changes.mixedRuns) }),
      changes?.uncounted && usageText(language, 'uncountedNote')].filter(Boolean).join(' ')}</p>
  </section>;
}

/** Questions to a model that belong to no run. They stay out of every figure above. */
export function UsageCalls({ totals, filtered }: { totals: ModelCallTotals[]; filtered: boolean }) {
  const language = useUiLanguage();
  const format = (value: number) => activityFormats[language].numbers.format(value);
  const sum = (value: (total: ModelCallTotals) => number) => totals.reduce((result, total) => result + value(total), 0);
  const tokensOf = (total: ModelCallTotals) => total.tokens ? total.tokens.inputTokens + total.tokens.outputTokens : 0;
  const measured = sum(total => total.tokens?.measuredRuns ?? 0);
  const failed = sum(total => total.failed);
  const row = (key: UsageTextKey, calls: number, readings: number, tokens: number) => <div key={key}><dt>{usageText(language, key)}</dt><dd>{format(calls)}</dd>
    <dd className="usage-basis">{readings ? usageText(language, 'tokenValue', { n: format(tokens) }) : usageText(language, 'tokensMissing')}</dd></div>;
  return <section className="usage-figures usage-calls" aria-label={usageText(language, 'calls')}>
    <div className="usage-section-head"><h3>{usageText(language, 'calls')}</h3>
      {totals.length > 0 && <span>{usageText(language, 'measuredCalls', { a: measured, b: sum(total => total.calls) })}</span>}</div>
    {totals.length > 0 ? <dl>{row('allCalls', sum(total => total.calls), measured, sum(tokensOf))}
      {totals.map(total => row(`${total.purpose}Calls`, total.calls, total.tokens?.measuredRuns ?? 0, tokensOf(total)))}</dl>
      : <p className="usage-empty">{usageText(language, 'noCalls')}</p>}
    <p>{[usageText(language, 'callsNote'), failed > 0 && usageText(language, 'failedCalls', { n: format(failed) }),
      filtered && usageText(language, 'callsUnfiltered')].filter(Boolean).join(' ')}</p>
  </section>;
}

const noRuns: UsagePage = { sessions: [], truncated: false };

export function UsagePanel({ snapshot, now, initialPeriod = 7, onShowAgent, onOpenWorkflow, onOpenCard, onOpenSession, workspaceId, onOpenTeamRun }: Props) {
  const language = useUiLanguage();
  const t = activityText[language];
  const teamText = projectActivityText[language];
  const [period, setPeriod] = useState<UsagePeriod>(initialPeriod);
  const [visibleCards, setVisibleCards] = useState(8);
  const [visibleRuns, setVisibleRuns] = useState(6);
  const [measure, setMeasure] = useState<UsageMeasure>('runs');
  const [filters, setFilters] = useState<UsageFilters>({});
  /** Empty for the own device, one member, or everyone. */
  const [runner, setRunner] = useState('');
  const [sort, setSort] = useState<UsageSort>({ key: 'start', down: true });
  const [chosenDay, setChosenDay] = useState<string | null>(null);
  const [loaded, setLoaded] = useState<{ scope: string; page: UsageSessionPage } | null>(null);
  const [error, setError] = useState(false);
  const [retry, setRetry] = useState(0);
  const currentDay = new Date(now).toDateString();
  const scope = JSON.stringify([snapshot.project.id, period, currentDay]);
  const page = loaded?.scope === scope ? loaded.page : null;
  const sessionRevision = snapshot.sessions.map((item) => `${item.id}:${item.state}:${item.endedAt ?? ''}`).join('|');
  useEffect(() => {
    let active = true;
    setError(false);
    void window.studio.usageSessions({ projectId: snapshot.project.id, since: usageStart(Date.now(), period).toISOString() })
      .then((result) => { if (active) setLoaded({ scope, page: result }); })
      .catch(() => { if (active) setError(true); });
    return () => { active = false; };
  }, [snapshot.project.id, period, scope, sessionRevision, retry]);
  const { team, missing, retry: retryTeam, loadOlder } = useTeamUsage(workspaceId, snapshot.project.id, runner !== '', usageStart(now, period).getTime());
  // The own device is the default and stays the fallback. It never waits for the team.
  const person = team && !missing ? runner : '';
  const history = person ? team!.history : null;
  /** Local runs of this device and the reports of all members, each under the person who ran it. */
  const teamPage = useMemo<UsagePage | null>(() => {
    if (!page || !history || !team) return null;
    const loadedFrom = history.complete ? undefined : history.events[0]?.occurredAt;
    const sessions = [...page.sessions.map(session => ({ ...session, agentId: team.me })), ...teamUsageRuns(history, snapshot.cards)];
    const recent = recentUsageSessions({ sessions, truncated: false }, now, period, Infinity);
    return { sessions: loadedFrom ? recent.filter(run => run.startedAt >= loadedFrom) : recent,
      truncated: page.truncated || !history.complete, ...(loadedFrom ? { loadedFrom } : {}) };
  }, [page, history, team?.me, snapshot.cards, now, period]);
  const people = useMemo(() => {
    const names = new Map(history ? [...runWorkers(history).values()].map(({ id, name }) => [id, name]) : []);
    const ran = new Set(teamPage?.sessions.map(run => run.agentId));
    const former = [...names].filter(([id]) => ran.has(id) && !team?.members.some(member => member.id === id)).map(([id, name]) => ({ id, name }));
    return [...team?.members.map(({ id, displayName }) => ({ id, name: displayName })) ?? [], ...former]
      .sort((a, b) => a.name.localeCompare(b.name, languageLocale(language)) || a.id.localeCompare(b.id));
  }, [team?.members, history, teamPage, language]);
  const names = useMemo(() => new Map(people.map(({ id, name }) => [id, name])), [people]);
  const source = useMemo(() => !person ? page : !teamPage ? page && noRuns
    : person === everyone ? teamPage : filterUsagePage(teamPage, { agent: person }), [person, page, teamPage]);
  const runners = person ? people : snapshot.agents;
  const filtered = useMemo(() => source && filterUsagePage(source, filters), [source, filters]);
  const usage = useMemo(() => filtered ? projectUsage(filtered, runners, now, period) : null, [filtered, runners, now, period]);
  // A day can leave the period at midnight or lose its last run. Then the whole period counts again.
  const day = usage?.days.some(item => item.key === chosenDay && item.runs) ? chosenDay : null;
  const shownPage = useMemo(() => filtered && day ? usagePageOnDay(filtered, day) : filtered, [filtered, day]);
  const shown = useMemo(() => shownPage && day ? projectUsage(shownPage, runners, now, period) : usage,
    [shownPage, day, usage, runners, now, period]);
  const runs = useMemo(() => shownPage ? sortUsageRuns(recentUsageSessions(shownPage, now, period, Infinity), sort, now, names) : [], [shownPage, now, period, sort, names]);
  const ownRuns = useMemo(() => new Set(page?.sessions.map(session => session.id)), [page]);
  const availableCardIds = useMemo(() => new Set(snapshot.cards.map((card) => card.id)), [snapshot.cards]);
  const show = (next: { period?: UsagePeriod; day?: string | null }) => {
    if (next.period) setPeriod(next.period);
    setChosenDay(next.day ?? null);
    setVisibleCards(8);
    setVisibleRuns(6);
  };
  const chooseRunner = (next: string) => {
    if (missing) retryTeam();
    setRunner(next);
    // Provider, agent, model, level and workflow of other people are not known to the team.
    setFilters(({ card, outcome }) => ({ ...(card === undefined ? {} : { card }), ...(outcome === undefined ? {} : { outcome }) }));
    if (next ? !teamColumns(next).includes(sort.key) : sort.key === 'person') setSort({ key: 'start', down: true });
    show({});
  };
  const chooseFilters = (next: UsageFilters) => { setFilters(next); setVisibleCards(8); setVisibleRuns(6); };
  const coverage = person && teamPage && team ? runCoverage(team.members, teamPage.sessions
    .filter(run => person === everyone || run.agentId === person).map(run => ({ id: run.agentId, name: names.get(run.agentId) ?? '' })), languageLocale(language)) : null;
  return <section className="usage-panel" aria-label={t.usagePanel}>
    <div className="usage-toolbar"><p>{person ? usageText(language, 'teamSummary') : t.summary}</p><div className="usage-period" role="group" aria-label={t.period}>
      <button type="button" aria-pressed={period === 7} onClick={() => show({ period: 7 })}>{t.week}</button>
      <button type="button" aria-pressed={period === 30} onClick={() => show({ period: 30 })}>{t.month}</button>
    </div></div>
    {error ? <div className="usage-load-state" role="alert">{t.usageError} <button type="button" className="secondary-button small" onClick={() => setRetry((value) => value + 1)}>{t.retry}</button></div>
      : !usage || !shown ? <p className="usage-load-state" role="status">{t.loadingUsage}</p> : <>
    {source && <UsageFilterBar page={source} filters={filters} agents={snapshot.agents} onChange={chooseFilters} keys={person ? ['card', 'outcome'] : usageFilterKeys}
      runner={team && people.length > 1 && <UsageRunnerSelect value={person} people={people} me={team.me} onChange={chooseRunner}
        counts={teamPage && new Map(usageFilterOptions(teamPage, filters, 'agent').map(({ value, runs }) => [value, runs]))} />}
      onClear={person ? () => { chooseRunner(''); setFilters({}); } : Object.keys(filters).length ? () => chooseFilters({}) : undefined} />}
    {missing && <p className="usage-team-missing" role="status">{usageText(language, 'teamMissing')} <button type="button" className="secondary-button small" onClick={retryTeam}>{t.retry}</button></p>}
    {person && !teamPage ? <p className="usage-load-state" role="status">{teamText.reading}</p> : <>
    {coverage && <RunCoverageLine coverage={coverage} everyone={person === everyone} />}
    {teamPage?.loadedFrom ? <p className="usage-limit" role="status">{teamText.since} {teamText.shortDate.format(new Date(teamPage.loadedFrom))} {activityFormats[language].shortTime.format(new Date(teamPage.loadedFrom))} <button
      type="button" className="secondary-button small" aria-disabled={team?.loading} onClick={() => { if (!team?.loading) loadOlder(); }}>{team?.loading ? teamText.olderLoading : teamText.older}</button></p>
      : usage.truncated ? <p className="usage-limit" role="status">{t.limit}</p> : null}
    <UsageHistory usage={usage} period={period} measure={person ? 'runs' : measure} onMeasure={person ? undefined : setMeasure} selected={day} onSelect={next => show({ day: next })} />
    <div className="usage-numbers" aria-label={t.numbers}>
      <div className="usage-primary"><strong>{shown.runs}</strong><span>{t.startedRuns}{shown.truncated ? ' ' + t.subset : ''}</span></div>
      {person && person !== everyone ? <div><strong>{shown.cards.length}</strong><span>{t.tasks}</span></div>
        : <div><strong>{shown.agents.length}</strong><span>{person ? usageText(language, 'peopleWithRuns') : t.usedAgents}</span></div>}
      <div><strong>{shown.active}</strong><span>{t.activeRuns}</span></div>
      <div><strong>{shown.failed}</strong><span>{t.failedRuns}</span></div>
      <div><strong>{shown.runs > 0 && shown.unknownDurationCount === shown.runs ? '–' : displayDuration(formatUsageDuration(shown.knownDurationMs), language)}</strong><span>{t.totalTime}{shown.unknownDurationCount ? ` · ${shown.unknownDurationCount} ${t.missingTime}` : ''}</span></div>
    </div>
    {!person && <>
      <UsageTime usage={shown} />
      <UsageConsumption usage={shown} />
      <UsageWork usage={shown} />
      <UsageChanges usage={shown} />
    </>}
    <div className="usage-outcomes" aria-label={t.moreOutcomes}><strong>{t.outcomes}</strong><span>{shown.completed} {t.completed}</span>{(!person || shown.stopped > 0) && <span>{shown.stopped} {t.halted}</span>}<span>{shown.unknownOutcome} {t.unknown}</span>{!person && <small>{t.exitHint}</small>}</div>
    {person ? person === everyone && shown.agents.length > 0 && <section className="usage-agents usage-people" aria-label={teamText.byPerson}>
      <div className="usage-section-head"><h3>{teamText.byPerson}</h3></div>
      <UsageAgentList agents={shown.agents} people onShowAgent={chooseRunner} />
    </section> : <div className="usage-analysis">
      <section className="usage-agents" aria-label={t.byAgent}><div className="usage-section-head"><h3>{t.agents}</h3><span>{shown.agents.length} {t.during}</span></div>
        {shown.agents.length ? <UsageAgentList agents={shown.agents.map(agent => snapshot.agents.some(profile => profile.id === agent.id)
          ? agent : { ...agent, name: t.removedAgent })} onShowAgent={(id) => onShowAgent(id, period)} /> : <p className="usage-empty">{t.noAgents}</p>}
      </section>
      <div className="usage-sources">
        <UsageSourceBreakdown usage={shown} availableWorkflowIds={new Set(snapshot.workflows.map((workflow) => workflow.id))} onOpenWorkflow={onOpenWorkflow} />
      </div>
    </div>}
    <UsageRuns sessions={runs.slice(0, visibleRuns)} total={runs.length} sort={sort} onSort={setSort} agents={snapshot.agents}
      availableCardIds={availableCardIds} now={now} onOpenSession={onOpenSession} onOpenCard={onOpenCard}
      more={runs.length > visibleRuns ? () => setVisibleRuns(count => count + 40) : undefined}
      team={person && team ? { person, names, local: ownRuns, onOpenReports: run => onOpenTeamRun
        ? onOpenTeamRun({ cardId: run.cardId, runId: run.id, memberId: team.me }) : onOpenCard(run.cardId) } : undefined} />
    <section className="usage-cards" aria-label={t.byTask}>
      <div className="usage-section-head"><h3>{t.tasks}</h3><span>{shown.cards.length} {person ? t.during : t.withSession}</span></div>
      {shown.cards.length ? <div className="usage-card-list">{shown.cards.slice(0, visibleCards).map((card) => {
        const details = cardDetails(card, language, !person ? 'agent' : person === everyone ? 'person' : null);
        const tokens = person ? '' : displayTokens(card.tokens, card.runs, language);
        const content = <><span className="usage-card-title">{card.title}</span><span className="usage-card-details">{details}</span>
          {tokens && <span className="usage-run-tokens">{tokens}</span>}</>;
        return availableCardIds.has(card.id)
          ? <button type="button" key={card.id} className="usage-card-row" onClick={() => onOpenCard(card.id)} aria-label={[card.title, details, tokens, t.openTask].filter(Boolean).join(', ')}>{content}</button>
          : <div key={card.id} className="usage-card-row is-missing">{content}<span>{t.noTask}</span></div>;
      })}</div> : <p className="usage-empty">{t.noTasks}</p>}
      {shown.cards.length > visibleCards ? <button type="button" className="usage-card-toggle" onClick={() => setVisibleCards((value) => value + 40)}>
        {t.show} {Math.min(40, shown.cards.length - visibleCards)} {t.moreTasks}
      </button> : null}
    </section>
    {!person && page?.calls && <UsageCalls totals={modelCallTotals(page.calls, now, period, day)} filtered={Object.keys(filters).length > 0} />}
    <p className="usage-provenance">{!person ? t.provenance : [usageText(language, 'teamNote'), (person === everyone || person === team?.me) && usageText(language, 'ownIncluded')].filter(Boolean).join(' ')}</p>
    </>}</>}
  </section>;
}
