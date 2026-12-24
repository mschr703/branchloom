import { useRef } from 'react';
import { ArrowDown, ArrowUp, PanelRightOpen } from 'lucide-react';
import type { ProjectSnapshot } from '../../shared/types';
import type { LanguagePreference } from '../language';
import { projectActivityText } from '../team-project-language';
import { includeTokens } from '../token-usage';
import { useUiLanguage } from '../ui-language';
import { formatUsageDuration, usageOrigin, usageOutcome, usageRunDurationMs, runCost, type UsageOutcome, type UsagePage, type UsageRun } from '../usage-data';
import { usageFilterKeys, usageFilterOptions, usageLines, usageSteps, type UsageFilterKey, type UsageFilters, type UsageSort, type UsageSortKey } from '../usage-filter';
import { activityFormats, activityText, countLabel, displayDuration, displayTokens } from './activity-language';
import { AgentIdentity } from './AgentIdentity';
import { money } from './usage-format';
import { usageText } from './usage-language';
import '../usage-runs.css';

const outcomeText = (outcome: UsageOutcome, language: LanguagePreference) => {
  const t = activityText[language];
  return { running: t.running, failed: t.failed, stopped: t.stopped, completed: t.successful, unknown: t.unknownOutcome }[outcome];
};

export const everyone = '*';

/** Whose runs count. Nothing chosen is the own device, which needs no data from the team. */
export function UsageRunnerSelect({ value, people, me, counts, onChange, own = false }: {
  value: string; people: ReadonlyArray<{ id: string; name: string }>; me: string;
  /** Runs by person while they are loaded. */
  counts: ReadonlyMap<string, number> | null; onChange: (value: string) => void;
  /** The project itself lies on this device, so its own runs can be shown alone. */
  own?: boolean;
}) {
  const language = useUiLanguage();
  const label = projectActivityText[language].runBy;
  return <select className="usage-runner" aria-label={label} value={value} onChange={event => onChange(event.target.value)}>
    {own && <option value="">{usageText(language, 'thisDevice')}</option>}
    <option value={everyone}>{usageText(language, 'wholeTeam')}</option>
    {people.map(({ id, name }) => {
      const shown = id === me ? usageText(language, 'you', { n: name }) : name;
      return <option key={id} value={id}>{value === id ? usageText(language, 'only', { n: label, v: shown }) : shown}{counts && ` (${counts.get(id) ?? 0})`}</option>;
    })}
  </select>;
}

/** One quiet row of choices. A filter without a second value has nothing to choose and stays hidden. */
export function UsageFilterBar({ page, filters, nameOf, onChange, keys = usageFilterKeys, onClear }: {
  page: UsagePage; filters: UsageFilters; nameOf: (key: UsageFilterKey, value: string) => string; onChange: (filters: UsageFilters) => void;
  keys?: readonly UsageFilterKey[];
  /** Set while there is something to take back. */
  onClear?: () => void;
}) {
  const language = useUiLanguage();
  const name = (key: UsageFilterKey, value: string) => key === 'outcome' ? outcomeText(value as UsageOutcome, language) : nameOf(key, value);
  const bar = useRef<HTMLDivElement>(null);
  // Which filters are shown depends on the whole period, so the row does not jump while someone is choosing.
  const rows = keys.filter(key => filters[key] !== undefined || usageFilterOptions(page, {}, key).length > 1)
    .map(key => ({ key, options: usageFilterOptions(page, filters, key) }));
  if (!rows.length) return <p className="usage-empty">{usageText(language, 'nothingToFilter')}</p>;
  return <div ref={bar} className="usage-filters" role="group" aria-label={usageText(language, 'filters')}>
    {rows.map(({ key, options }) => <select key={key} aria-label={usageText(language, key)} data-active={filters[key] !== undefined || undefined}
      value={filters[key] === undefined ? '*' : `=${filters[key]}`} onChange={event => {
        const { [key]: _previous, ...others } = filters;
        onChange(event.target.value === '*' ? others : { ...others, [key]: event.target.value.slice(1) });
      }}>
      <option value="*">{usageText(language, 'allOf', { n: usageText(language, key) })}</option>
      {options.map(({ value, runs }) => <option key={value} value={`=${value}`}>
        {filters[key] === value ? usageText(language, 'only', { n: usageText(language, key), v: name(key, value) }) : name(key, value)} ({runs})</option>)}
    </select>)}
    {onClear && <button type="button" onClick={() => { bar.current?.querySelector('select')?.focus(); onClear(); }}>{usageText(language, 'clearFilters')}</button>}
  </div>;
}

const columns: UsageSortKey[] = ['start', 'task', 'outcome', 'duration', 'tokens', 'cost', 'steps', 'lines'];
/** What the team can know about a run of someone else. */
export const teamColumns = (person: string, measured = false): UsageSortKey[] => person === everyone
  ? ['start', 'task', 'person', 'outcome', 'duration'] : ['start', 'task', 'outcome', 'duration', ...(measured ? ['tokens', 'cost'] as const : [])];

export interface TeamRunsShown {
  /** One member, or everyone. */
  person: string;
  /** This device knows tokens and prices of the shown runs. */
  measured?: boolean;
  names: ReadonlyMap<string, string>;
  /** Runs with their stored output on this device. All others lead to their reports. */
  local: ReadonlySet<string>;
  onOpenReports: (run: UsageRun) => void;
}

/** Every row leads to the stored output of exactly this run, or to the reports of a member's run. */
export function UsageRuns({ sessions, total, sort, onSort, agents, availableCardIds, now, onOpenSession, onOpenCard, more, team, projectNames, currentProject }: {
  sessions: UsageRun[];
  total: number;
  sort: UsageSort;
  onSort: (sort: UsageSort) => void;
  agents: ProjectSnapshot['agents'];
  availableCardIds: ReadonlySet<string>;
  now: number;
  onOpenSession: (id: string, opener: HTMLElement) => void;
  onOpenCard: (id: string) => void;
  more?: () => void;
  team?: TeamRunsShown;
  /** Set while runs of several projects stand together. Only those of the open project can be opened from here. */
  projectNames?: ReadonlyMap<string, string>;
  currentProject?: string;
}) {
  const language = useUiLanguage();
  const t = activityText[language];
  const head = (key: UsageSortKey) => key === 'person' ? projectActivityText[language].runBy : usageText(language, key);
  const { numbers, shortDay, shortTime } = activityFormats[language];
  const originLabel = { direct: t.direct, workflow: t.workflow, queue: t.queue, unknown: t.unknownOrigin } as const;
  const missing = <span className="is-missing">{usageText(language, 'notRecorded')}</span>;
  return <section className="usage-recent" aria-label={usageText(language, 'runs')}>
    <div className="usage-section-head"><h3>{usageText(language, 'runs')}</h3><span>{numbers.format(total)} {team ? countLabel(language, total, 'run') : t.sessions}</span></div>
    {sessions.length ? <table className={team ? 'usage-runs is-team' : 'usage-runs'}>
      <thead><tr>{(team ? teamColumns(team.person, team.measured) : columns).map(key => <th key={key} scope="col" className={`is-${key}`}
        aria-sort={sort.key !== key ? undefined : sort.down ? 'descending' : 'ascending'}>
        <button type="button" onClick={() => onSort({ key, down: sort.key === key ? !sort.down : key !== 'task' && key !== 'person' && key !== 'outcome' })}>
          {head(key)}{sort.key === key && (sort.down ? <ArrowDown size={13} aria-hidden="true" /> : <ArrowUp size={13} aria-hidden="true" />)}
        </button></th>)}</tr></thead>
      <tbody>{sessions.map(session => {
        const outcome = usageOutcome(session);
        const agent = agents.find(item => item.id === session.agentId);
        const duration = usageRunDurationMs(session, now);
        const started = new Date(session.startedAt);
        const steps = usageSteps(session);
        const { work, tokens, launch, memory, changes, time } = session;
        const parts = work && (['commands', 'fileChanges', 'tools', 'subagents'] as const)
          .map(key => `${usageText(language, key)}: ${numbers.format(work[key])}`).join(' · ');
        const comparison = changes && [`${usageText(language, 'changedFiles')}: ${numbers.format(changes.files)}`,
          usageText(language, changes.open ? 'comparisonOpen' : 'comparison', { a: changes.base.slice(0, 7), b: changes.head.slice(0, 7) })].join(' · ');
        const reported = team && !team.local.has(session.id);
        const open = usageText(language, reported ? 'openReports' : 'openRun');
        const elsewhere = session.projectId !== undefined && session.projectId !== currentProject;
        const cost = runCost(session);
        return <tr className="usage-recent-row" key={session.id}>
          <td className="is-start">{session.startMissing ? missing
            : <time dateTime={session.startedAt}>{shortDay.format(started)} {shortTime.format(started)}</time>}</td>
          <td className="is-task"><div>
            {elsewhere ? <span className="usage-run-name">{session.cardTitle}</span> : <button type="button" className="usage-run-open" title={open} onClick={event => reported
              ? team.onOpenReports(session) : onOpenSession(session.id, event.currentTarget)}>{session.cardTitle}<span className="sr-only">, {open}</span></button>}
            {availableCardIds.has(session.cardId) && <button type="button" className="usage-run-card" title={t.openCard}
              aria-label={`${t.openCard}: ${session.cardTitle}`} onClick={() => onOpenCard(session.cardId)}><PanelRightOpen size={15} aria-hidden="true" /></button>}
          </div>
            {!team && <small>{session.projectId !== undefined && projectNames && `${projectNames.get(session.projectId)} · `}{agent ? <AgentIdentity agent={agent} /> : t.removedAgent}{[launch?.model, launch?.effort, originLabel[usageOrigin(session)]]
              .filter(Boolean).map(part => ` · ${part}`)}</small>}
            {team?.measured && launch?.model && <small>{[launch.model, launch.effort].filter(Boolean).join(' · ')}</small>}
            {!team && memory && <small>{t.memory} · {memory.sources} {memory.sources === 1 ? t.source : t.sources} · {numbers.format(memory.excerptCharacters)} {t.excerpt}</small>}</td>
          {team?.person === everyone && <td className="is-person" data-label={head('person')}><bdi>{team.names.get(session.agentId)}</bdi></td>}
          <td className={`is-outcome usage-recent-state is-${outcome}`}>{outcomeText(outcome, language)}</td>
          <td className="is-duration" data-label={usageText(language, 'duration')}>{duration === null ? t.unknownTime : displayDuration(formatUsageDuration(duration), language)}
            {time && time.waitingMs > 0 && <small>{usageText(language, 'waited', { d: displayDuration(formatUsageDuration(time.waitingMs), language) })}</small>}</td>
          {(!team || team.measured) && <><td className="is-tokens" data-label={usageText(language, 'tokens')} title={tokens && displayTokens(includeTokens(undefined, tokens), 1, language)}>
            {tokens ? numbers.format(tokens.inputTokens + tokens.outputTokens) : missing}</td>
          <td className="is-cost" data-label={usageText(language, 'cost')}>{cost ? money(cost.usd, language) : missing}</td></>}
          {!team && <><td className="is-steps" data-label={usageText(language, 'steps')} title={parts}>
            {steps === null ? missing : work!.partial ? usageText(language, 'atLeast', { n: numbers.format(steps) }) : numbers.format(steps)}
            {parts && <span className="sr-only"> ({parts})</span>}</td>
          <td className="is-lines" data-label={usageText(language, 'lines')} title={comparison}>
            {usageLines(session) === null ? missing : <>+{numbers.format(changes!.added!)} −{numbers.format(changes!.removed!)}</>}
            {comparison && <span className="sr-only"> ({comparison})</span>}
            {changes?.mixed && <small>{usageText(language, 'mixedRun')}</small>}</td></>}
        </tr>;
      })}</tbody>
    </table> : <p className="usage-empty">{t.noRuns}</p>}
    {more && <button type="button" className="usage-card-toggle" onClick={more}>{usageText(language, 'moreRuns')}</button>}
  </section>;
}
