import { useState } from 'react';
import { ArrowDown, ArrowUp } from 'lucide-react';
import { runCoverage, runsByPerson, sortTeamRuns, type RunPerson, type TeamRun, type TeamRunSort, type TeamRunSortKey } from '../team-run-usage';
import { projectActivityText } from '../team-project-language';
import { useUiLanguage } from '../ui-language';
import { formatUsageDuration } from '../usage-data';
import { activityText, displayDuration } from './activity-language';
import { RunCoverageLine } from './RunCoverageLine';

const firstRuns = 8;
const fill = (text: string, ...values: Array<string | number>) => text.replace(/\{(\d)\}/g, (_, i) => String(values[Number(i)]));

type Props = {
  runs: TeamRun[];
  /** Reservations that ended without a reported start. */
  unstarted: number;
  person: RunPerson | undefined;
  choose: (personId: string) => void;
  cards: ReadonlyArray<{ id: string; title: string }>;
  numbers: ReadonlyMap<string, string>;
  onOpenCard: (cardId: string) => void;
  /** Everyone in the project. Missing while they cannot be read, then no coverage is claimed. */
  members?: ReadonlyArray<{ id: string; displayName: string }> | null;
  /** Runs with at least one report in the list below. */
  reported: ReadonlySet<string>;
  onShowReports: (runId: string) => void;
};

function useRunLabels() {
  const language = useUiLanguage();
  const t = projectActivityText[language];
  return { t, results: { succeeded: t.success, failed: t.failed, open: t.unfinished, resolved: t.settled },
    unknown: activityText[language].notRecorded, time: (ms: number) => displayDuration(formatUsageDuration(ms), language) };
}

/** Counts, results and run time come from reports the whole team can already read. No token numbers of other people. */
export function TeamRunPeople(props: Props) {
  const { runs, unstarted, person, choose, members } = props;
  const [all, setAll] = useState(false);
  const { t, results, unknown, time } = useRunLabels();
  if (!runs.length) return null;
  const rows = runsByPerson(runs, t.locale);
  const shown = (['succeeded', 'failed', 'open', 'resolved'] as const).filter(key => key !== 'resolved' || rows.some(row => row.resolved));
  return <section className="tpa-people" aria-label={t.byPerson}>
    <h3>{t.byPerson}</h3>
    {members && <RunCoverageLine coverage={runCoverage(members, runs.map(run => run.person), t.locale)} everyone={!person} />}
    <table className="tpa-table" aria-label={t.byPerson}>
      <thead><tr>
        <th scope="col">{t.person}</th>
        <th scope="col">{t.runs}</th>
        {shown.map(key => <th scope="col" key={key}>{results[key]}</th>)}
        <th scope="col">{t.duration}</th>
      </tr></thead>
      <tbody>{rows.map(row => {
        const pressed = person?.id === row.person.id;
        return <tr key={row.person.id}>
          <th scope="row"><button type="button" aria-pressed={pressed}
            onClick={() => choose(pressed ? '' : row.person.id)}><bdi>{row.person.name}</bdi></button></th>
          <td data-label={t.runs}>{row.runs}</td>
          {shown.map(key => <td key={key} data-label={results[key]} data-result={row[key] ? key : undefined}>{row[key]}</td>)}
          <td data-label={t.duration}>{!row.measured ? unknown : row.measured === row.runs ? time(row.durationMs)
            : fill(t.measured, time(row.durationMs), row.measured, row.runs)}</td>
        </tr>;
      })}</tbody>
    </table>
    {unstarted > 0 && <p>{fill(t.unstarted, unstarted)}</p>}
    {!person && <button type="button" className="tpa-more tpa-all-runs" aria-expanded={all} onClick={() => setAll(!all)}>
      {all ? t.hideRuns : t.allRuns + ' (' + runs.length + ')'}</button>}
    {(person || all) && <RunList key={person?.id} {...props} />}
  </section>;
}

/** The runs of one person, or of everyone with their names. Every row leads to the reports of exactly this run. */
function RunList({ runs, person, cards, numbers, onOpenCard, reported, onShowReports }: Props) {
  const { t, results, unknown, time } = useRunLabels();
  const [limit, setLimit] = useState(firstRuns);
  const [sort, setSort] = useState<TeamRunSort>({ key: 'start', down: true });
  const titles = new Map(cards.map(card => [card.id, card.title]));
  const columns = { start: t.start, card: t.card, person: t.person, result: t.result, duration: t.duration };
  const keys = (Object.keys(columns) as TeamRunSortKey[]).filter(key => key !== 'person' || !person);
  const label = person ? t.runs + ' · ' + person.name : t.runs;
  return <>
    <h4>{t.runs}{person && <> · <bdi>{person.name}</bdi></>}</h4>
    <table className="tpa-table tpa-person-runs" aria-label={label}>
      <thead><tr>{keys.map(key => <th scope="col" key={key} aria-sort={sort.key !== key ? undefined : sort.down ? 'descending' : 'ascending'}>
        <button type="button" onClick={() => setSort({ key, down: sort.key === key ? !sort.down : key === 'start' || key === 'duration' })}>
          {columns[key]}{sort.key === key && (sort.down ? <ArrowDown size={13} aria-hidden="true" /> : <ArrowUp size={13} aria-hidden="true" />)}</button></th>)}
        <th scope="col"><span className="sr-only">{t.events}</span></th>
      </tr></thead>
      <tbody>{sortTeamRuns(runs, sort, titles, t.locale).slice(0, limit).map(run => <tr key={run.runId}>
        <td data-label={t.start}>{run.startedAt === null ? unknown
          : <time dateTime={new Date(run.startedAt).toISOString()} title={t.longDate.format(run.startedAt)}>
            {t.shortDate.format(run.startedAt)} {t.time.format(run.startedAt)}</time>}</td>
        <th scope="row"><button type="button" onClick={() => onOpenCard(run.cardId)}>
          <bdi className="tpa-card-number">{numbers.get(run.cardId)}</bdi> <bdi>{titles.get(run.cardId)}</bdi></button></th>
        {!person && <td data-label={t.person}><bdi>{run.person.name}</bdi></td>}
        <td data-label={t.result} data-result={run.result}>{results[run.result]}</td>
        <td data-label={t.duration}>{run.durationMs === null ? unknown : time(run.durationMs)}</td>
        <td>{reported.has(run.runId) && <button type="button" onClick={() => onShowReports(run.runId)}
          aria-label={[t.events, numbers.get(run.cardId) + ' ' + titles.get(run.cardId), t.longDate.format(run.at)].join(' · ')}>{t.events}</button>}</td>
      </tr>)}</tbody>
    </table>
    {runs.length > limit && <button type="button" className="tpa-more" onClick={() => setLimit(limit + 32)}>
      {t.moreRuns} ({runs.length - limit})</button>}
  </>;
}
