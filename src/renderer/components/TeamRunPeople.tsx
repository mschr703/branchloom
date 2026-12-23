import { useState } from 'react';
import { runsByPerson, type RunPerson, type TeamRun } from '../team-run-usage';
import { projectActivityText } from '../team-project-language';
import { useUiLanguage } from '../ui-language';
import { formatUsageDuration } from '../usage-data';
import { activityText, displayDuration } from './activity-language';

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
};

function useRunLabels() {
  const language = useUiLanguage();
  const t = projectActivityText[language];
  return { t, results: { succeeded: t.success, failed: t.failed, open: t.unfinished, resolved: t.settled },
    unknown: activityText[language].notRecorded, time: (ms: number) => displayDuration(formatUsageDuration(ms), language) };
}

/** Counts, results and run time come from reports the whole team can already read. No token numbers of other people. */
export function TeamRunPeople(props: Props) {
  const { runs, unstarted, person, choose } = props;
  const { t, results, unknown, time } = useRunLabels();
  if (!runs.length) return null;
  const rows = runsByPerson(runs, t.locale);
  const shown = (['succeeded', 'failed', 'open', 'resolved'] as const).filter(key => key !== 'resolved' || rows.some(row => row.resolved));
  return <section className="tpa-people" aria-label={t.byPerson}>
    <h3>{t.byPerson}</h3>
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
    {person && <PersonRuns key={person.id} {...props} person={person} />}
  </section>;
}

function PersonRuns({ runs, person, cards, numbers, onOpenCard }: Props & { person: RunPerson }) {
  const { t, results, unknown, time } = useRunLabels();
  const [limit, setLimit] = useState(firstRuns);
  const titles = new Map(cards.map(card => [card.id, card.title]));
  return <>
    <h4>{t.runs} · <bdi>{person.name}</bdi></h4>
    <table className="tpa-table tpa-person-runs" aria-label={t.runs + ' · ' + person.name}>
      <thead><tr>
        <th scope="col">{t.start}</th><th scope="col">{t.card}</th><th scope="col">{t.result}</th><th scope="col">{t.duration}</th>
      </tr></thead>
      <tbody>{runs.slice(0, limit).map(run => <tr key={run.runId}>
        <td data-label={t.start}>{run.startedAt === null ? unknown
          : <time dateTime={new Date(run.startedAt).toISOString()} title={t.longDate.format(run.startedAt)}>
            {t.shortDate.format(run.startedAt)} {t.time.format(run.startedAt)}</time>}</td>
        <th scope="row"><button type="button" onClick={() => onOpenCard(run.cardId)}>
          <bdi className="tpa-card-number">{numbers.get(run.cardId)}</bdi> <bdi>{titles.get(run.cardId)}</bdi></button></th>
        <td data-label={t.result} data-result={run.result}>{results[run.result]}</td>
        <td data-label={t.duration}>{run.durationMs === null ? unknown : time(run.durationMs)}</td>
      </tr>)}</tbody>
    </table>
    {runs.length > limit && <button type="button" className="tpa-more" onClick={() => setLimit(limit + 32)}>
      {t.moreRuns} ({runs.length - limit})</button>}
  </>;
}
