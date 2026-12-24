import { Check, CircleAlert, CircleHelp } from 'lucide-react';
import { eventNoticeText } from '../../shared/event-notice-text';
import type { WatchCard, WatchPoint, WatchReport } from '../../shared/manager-watch';
import { managerWatchText } from './manager-watch-language';

type Text = ReturnType<typeof managerWatchText.useText>;

/** Today only the time counts. */
export function watchTime(t: Text, at: string): string {
  const day = (value: Date) => value.toDateString();
  return t.date(at, { ...(day(new Date(at)) !== day(new Date()) && { weekday: 'short', day: 'numeric', month: 'numeric' }), hour: '2-digit', minute: '2-digit' });
}

const cardsIn = (report: WatchReport, state: WatchCard['state']) => report.cards.filter(card => card.state === state);

/** Counted from the report itself, never worded by a model. */
export function watchCounts(t: Text, report: WatchReport): string {
  if (report.state === 'failed') return t('Das Nachschauen hat nicht geklappt.');
  const [gaps, unproven, fits] = (['gaps', 'unproven', 'fits'] as const).map(state => cardsIn(report, state).length) as [number, number, number];
  return [gaps && t('{0} noch offen', gaps), unproven && t('{0} nicht belegt', unproven), fits && t('{0} {0|passt|passen}', fits),
    report.hints.length && t('{0} {0|Hinweis|Hinweise}', report.hints.length)].filter(Boolean).join(' · ');
}

const rank = (point: WatchPoint) => point.state === 'open' ? 0 : point.state === 'unproven' ? 1 : point.source === 'report' ? 2 : 3;
const proofs = { files: 'Belegt durch die Änderung', test: 'Belegt durch den Test', review: 'Belegt durch die Prüfung', report: 'Nur laut Bericht des Agenten' } as const;
/** What stands behind a point. The word of the agent alone is named as such. */
export const pointLabel = (t: Text, { state, source }: Pick<WatchPoint, 'state' | 'source'>): string =>
  state === 'open' ? t('Fehlt') : state === 'met' && source ? t(proofs[source]) : t('Nicht belegt');

function problemText(t: Text, problem: string | null): string {
  if (problem === 'interrupted') return t('Die App wurde währenddessen beendet.');
  return problem?.startsWith('The project agent returned') ? t('Die Antwort des Agenten war nicht verwertbar.') : problem ? t.message(problem) : '';
}

/** What one look has found. What a person has to know comes first. */
export function ManagerReport({ report, heading = true, onOpenCard }: { report: WatchReport; heading?: boolean; onOpenCard?: (cardId: string) => void }) {
  const t = managerWatchText.useText();
  const name = (cardId: string | null, title: string) => cardId && onOpenCard
    ? <button type="button" className="manager-report-card" onClick={() => onOpenCard(cardId)}>{title}</button> : <strong>{title}</strong>;
  const fits = cardsIn(report, 'fits'), counts = watchCounts(t, report);
  return <div className="manager-report">
    {heading ? <p className="manager-report-head">{counts ? <strong>{counts}</strong> : null}<time dateTime={report.endedAt ?? report.startedAt}>{t('Nachgeschaut {0}', watchTime(t, report.endedAt ?? report.startedAt))}</time></p> : null}
    {report.state === 'failed' ? <p>{problemText(t, report.problem)}</p> : null}
    {report.hints.length || report.cards.length > fits.length ? <ul className="manager-report-list">
      {report.hints.map(hint => <li key={hint.key} data-state="gaps"><CircleAlert size={15} aria-hidden="true" /><div>{name(hint.cardId, hint.title)}<span>{eventNoticeText[t.language][hint.kind]}</span></div></li>)}
      {[...cardsIn(report, 'gaps'), ...cardsIn(report, 'unproven')].map(card => <li key={card.cardId} data-state={card.state}>
        {card.state === 'gaps' ? <CircleAlert size={15} aria-hidden="true" /> : <CircleHelp size={15} aria-hidden="true" />}
        <div>{name(card.cardId, card.title)}<span>{card.state === 'gaps' ? t('Noch offen') : t('Nicht belegt')}</span>
          {card.testFailed ? <p>{t('Der Test ist fehlgeschlagen.')}</p> : null}
          {card.reason ? <p>{card.reason}</p> : null}
          {card.points.length ? <details><summary>{t('{0} {0|Punkt|Punkte} ansehen', card.points.length)}</summary><ul>{[...card.points].sort((a, b) => rank(a) - rank(b)).map((point, index) =>
            <li key={index} className="manager-point" data-state={point.state}><span>{pointLabel(t, point)}</span><p>{point.text}</p>{point.quote ? <code>{point.quote}</code> : null}</li>)}</ul></details> : null}
        </div></li>)}
    </ul> : null}
    {fits.length ? <p className="manager-report-fits"><Check size={15} aria-hidden="true" /><span>{t.rich('Passt: {0}', fits.map((card, index) => <span key={card.cardId}>{index ? ', ' : ''}{name(card.cardId, card.title)}</span>))}</span></p> : null}
    {report.note ? <p>{report.note}</p> : null}
    {report.left ? <p className="manager-report-more">{t('{0} weitere {0|Karte kommt|Karten kommen} beim nächsten Mal dran.', report.left)}</p> : null}
    {report.withheld.map(card => <p key={card.id} className="manager-report-more">{t('„{0}“ wurde nicht gelesen, weil der Text nach Zugangsdaten aussieht.', card.title)}</p>)}
  </div>;
}
