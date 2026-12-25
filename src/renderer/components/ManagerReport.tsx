import { useRef, useState } from 'react';
import { Check, CircleAlert, CircleHelp, OctagonX, SquarePlus } from 'lucide-react';
import { eventNoticeText } from '../../shared/event-notice-text';
import type { WatchAction, WatchCard, WatchHint, WatchLeft, WatchPoint, WatchReport } from '../../shared/manager-watch';
import { RUNNING_STANDSTILLS } from '../../shared/standstill';
import { failureMessage, startReason } from '../failure-message';
import { managerWatchText } from './manager-watch-language';
import { clockTime, standstillName, standstillOver, standstillPhrases, standstillProof } from './standstill-language';

type Text = ReturnType<typeof managerWatchText.useText>;

export { clockTime as watchTime };

const cardsIn = (report: WatchReport, state: WatchCard['state']) => report.cards.filter(card => card.state === state);

/** Counted from the report itself, never worded by a model. */
export function watchCounts(t: Text, report: WatchReport): string {
  if (report.state === 'failed') return t('Das Nachschauen hat nicht geklappt.');
  const [gaps, unproven, fits] = (['gaps', 'unproven', 'fits'] as const).map(state => cardsIn(report, state).length) as [number, number, number];
  const did = (kind: WatchAction['kind']) => report.actions.filter(action => action.kind === kind).length, stopped = did('stop'), created = did('card');
  return [stopped && t('{0} {0|Agent|Agenten} angehalten', stopped), gaps && t('{0} noch offen', gaps), unproven && t('{0} nicht belegt', unproven), fits && t('{0} {0|passt|passen}', fits),
    report.hints.length && t('{0} {0|Hinweis|Hinweise}', report.hints.length), created && t('{0} neue {0|Karte|Karten}', created)].filter(Boolean).join(' · ');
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

const ends = {
  rework: { waiting: 'Wird nachgebessert, sobald ein Platz frei ist.', running: 'Der Agent bessert gerade nach.', done: 'Nachgebessert. Beim nächsten Mal schaut der Manager es sich wieder an.', failed: 'Das Nachbessern hat nicht geklappt.' },
  restart: { waiting: 'Startet noch einmal, sobald ein Platz frei ist.', running: 'Läuft noch einmal.', done: 'Beim zweiten Mal hat es geklappt.', failed: 'Auch beim zweiten Mal gescheitert.' },
  card: { waiting: 'Startet, sobald ein Platz frei ist.', running: 'Ein Agent arbeitet daran.', done: 'Der Agent ist fertig.', failed: 'Der Agent ist gescheitert.' },
} as const;
const leaves = { rounds: 'Schon nachgebessert, jetzt entscheidest du.', taken: 'Das Ergebnis ist schon im Projekt.', agent: 'Nachbessern geht hier gerade nicht.',
  mixed: 'Im Ordner liegt auch andere Arbeit, deshalb bessert hier niemand von selbst nach.' } as const satisfies Record<WatchLeft, string>;
/** What became of it by now. A card that waits for the person has a button instead. */
function outcome(t: Text, { kind, state, text }: WatchAction): string {
  if (kind === 'stop') return t('Derselbe Fehler kam sechsmal hintereinander.');
  if (state === 'held') return text && text !== 'changed' ? t('Der Start ging nicht: {0}', startReason(text, t.language)) : '';
  if (state !== 'dropped') return t(ends[kind][state]);
  return !text ? t('Archiviert.') : text === 'changed' ? t('Die Karte hat sich inzwischen geändert, deshalb ist nichts gestartet.') : t('Der Start ging nicht: {0}', startReason(text, t.language));
}

/** Lets an agent begin on a card that the manager created. */
export function StartManagerCard({ cardId, title, label, primary, disabled, onStarted }: { cardId: string; title: string; label?: string; primary?: boolean; disabled?: boolean; onStarted: () => unknown }) {
  const t = managerWatchText.useText(), sent = useRef(false), [busy, setBusy] = useState(false), [error, setError] = useState('');
  async function start() {
    if (sent.current) return;
    sent.current = true; setBusy(true); setError('');
    try { await window.studio.startManagerCard(cardId); await onStarted(); }
    catch (reason) { setError(failureMessage(reason, t.language)); }
    finally { sent.current = false; setBusy(false); }
  }
  return <><button type="button" className={`${primary ? 'primary' : 'secondary'}-button small`} disabled={busy || disabled} title={t('„{0}“ starten', title)} onClick={() => void start()}>{busy ? t('Startet …') : label ?? t('Starten')}</button>
    {error ? <p className="inline-error" role="alert">{error}</p> : null}</>;
}

const goesOn = ({ proof }: WatchHint) => !!proof && (RUNNING_STANDSTILLS as readonly string[]).includes(proof.kind);

/** An agent that does not get on, with what shows it and what became of it since. */
function Notice({ report: { hints, endedAt, startedAt }, foot, onOpenCard }: { report: WatchReport; foot: boolean; onOpenCard?: (cardId: string) => void }) {
  const t = standstillPhrases.useText(), at = endedAt ?? startedAt, stuck = hints.filter(goesOn).length;
  return <div className="manager-report">
    <p className="manager-report-head"><strong>{stuck === hints.length ? t('{0} {0|Agent kommt|Agenten kommen} vielleicht nicht weiter', stuck) : t('{0} {0|Karte wartet|Karten warten} auf dich', hints.length)}</strong>
      <time dateTime={at}>{clockTime(t, at)}</time></p>
    <ul className="manager-report-list">{hints.map(({ key, cardId, title, proof, over }) => <li key={key} data-state={over ? 'new' : 'gaps'}>
      {over ? <Check size={15} aria-hidden="true" /> : <CircleAlert size={15} aria-hidden="true" />}
      <div><strong>{title}</strong>{proof ? <><span>{standstillName(t.language, proof)}</span>
        <p>{standstillProof(t, proof)}</p>
        {proof.text && proof.kind === 'question' ? <p className="manager-asked">{proof.text}</p> : proof.text && proof.kind !== 'limit' ? <code className="manager-error">{proof.text}</code> : null}</> : null}
        {over ? <p className="manager-care">{standstillOver(t, over)}</p>
          : cardId && onOpenCard ? <button type="button" className="secondary-button small" aria-description={title} onClick={() => onOpenCard(cardId)}>{t('Karte öffnen')}</button> : null}
      </div></li>)}</ul>
    {foot ? <p className="manager-report-more">{t('Von selbst hält der Manager hier nichts an. Stoppen kannst du den Lauf an der Karte.')}</p> : null}
  </div>;
}

/** A notice about a run that still goes on. */
export const stillStuck = ({ by, hints }: WatchReport) => by === 'notice' && hints.some(hint => goesOn(hint) && !hint.over);

/** What one look has found. What a person has to know comes first. `foot`: whether a notice says who can stop the run. */
export function ManagerReport({ report, heading = true, foot = stillStuck(report), onOpenCard, onStarted = () => undefined }: { report: WatchReport; heading?: boolean; foot?: boolean; onOpenCard?: (cardId: string) => void; onStarted?: () => unknown }) {
  const t = managerWatchText.useText();
  const name = (cardId: string | null, title: string) => cardId && onOpenCard
    ? <button type="button" className="manager-report-card" onClick={() => onOpenCard(cardId)}>{title}</button> : <strong>{title}</strong>;
  const fits = cardsIn(report, 'fits'), counts = watchCounts(t, report), at = clockTime(t, report.endedAt ?? report.startedAt);
  const about = (kind: WatchAction['kind'], cardId: string | null) => report.actions.find(action => action.kind === kind && action.cardId === cardId);
  /** Says what the manager did about it, or why it leaves this to the person. */
  const care = (kind: 'rework' | 'restart', cardId: string | null) => {
    const action = about(kind, cardId), left = cardId && report.kept[cardId];
    return action || left ? <p className="manager-care" data-state={action?.state ?? 'left'}>{action ? outcome(t, action) : t(leaves[left as WatchLeft])}</p> : null;
  };
  const stopped = report.actions.filter(({ kind }) => kind === 'stop'), created = report.actions.filter(({ kind }) => kind === 'card');
  if (report.by === 'notice') return <Notice report={report} foot={foot} onOpenCard={onOpenCard} />;
  return <div className="manager-report">
    {heading ? <p className="manager-report-head">{counts ? <strong>{counts}</strong> : null}<time dateTime={report.endedAt ?? report.startedAt}>{report.by === 'stuck' ? at : t('Nachgeschaut {0}', at)}</time></p> : null}
    {report.state === 'failed' ? <p>{problemText(t, report.problem)}</p> : null}
    {report.hints.length || report.cards.length > fits.length || stopped.length || created.length ? <ul className="manager-report-list">
      {stopped.map(action => <li key={`stop-${action.cardId}`} data-state="gaps"><OctagonX size={15} aria-hidden="true" /><div>{name(action.cardId, action.title)}<p>{outcome(t, action)}</p><code className="manager-error">{action.text}</code></div></li>)}
      {report.hints.map(hint => <li key={hint.key} data-state="gaps"><CircleAlert size={15} aria-hidden="true" /><div>{name(hint.cardId, hint.title)}<span>{eventNoticeText[t.language][hint.kind]}</span>{hint.kind === 'crash' ? care('restart', hint.cardId) : null}</div></li>)}
      {[...cardsIn(report, 'gaps'), ...cardsIn(report, 'unproven')].map(card => <li key={card.cardId} data-state={card.state}>
        {card.state === 'gaps' ? <CircleAlert size={15} aria-hidden="true" /> : <CircleHelp size={15} aria-hidden="true" />}
        <div>{name(card.cardId, card.title)}<span>{card.state === 'gaps' ? t('Noch offen') : t('Nicht belegt')}</span>
          {card.testFailed ? <p>{t('Der Test ist fehlgeschlagen.')}</p> : null}
          {card.reason ? <p>{card.reason}</p> : null}
          {card.state === 'gaps' ? care('rework', card.cardId) : null}
          {card.points.length ? <details><summary>{t('{0} {0|Punkt|Punkte} ansehen', card.points.length)}</summary><ul>{[...card.points].sort((a, b) => rank(a) - rank(b)).map((point, index) =>
            <li key={index} className="manager-point" data-state={point.state}><span>{pointLabel(t, point)}</span><p>{point.text}</p>{point.quote ? <code>{point.quote}</code> : null}</li>)}</ul></details> : null}
        </div></li>)}
      {created.map(action => { const became = outcome(t, action); return <li key={`card-${action.cardId}`} data-state={action.state === 'held' ? 'gaps' : 'new'}><SquarePlus size={15} aria-hidden="true" />
        <div>{name(action.cardId, action.title)}<span>{t('Neue Karte')}</span>
          {action.description ? <p className="manager-new-card">{action.description}</p> : null}
          {became ? <p className="manager-care" data-state={action.state}>{became}</p> : null}
          {action.state === 'held' ? <StartManagerCard cardId={action.cardId} title={action.title} label={action.agent && t('Mit {0} starten', action.agent)} onStarted={onStarted} /> : null}
        </div></li>; })}
    </ul> : null}
    {fits.length ? <p className="manager-report-fits"><Check size={15} aria-hidden="true" /><span>{t.rich('Passt: {0}', fits.map((card, index) => <span key={card.cardId}>{index ? ', ' : ''}{name(card.cardId, card.title)}</span>))}</span></p> : null}
    {report.note ? <p>{report.note}</p> : null}
    {report.left ? <p className="manager-report-more">{t('{0} weitere {0|Karte kommt|Karten kommen} beim nächsten Mal dran.', report.left)}</p> : null}
    {report.withheld.map(card => <p key={card.id} className="manager-report-more">{t('„{0}“ wurde nicht gelesen, weil der Text nach Zugangsdaten aussieht.', card.title)}</p>)}
  </div>;
}
