import { useEffect, useId, useRef, useState } from 'react';
import { ChevronDown, Terminal } from 'lucide-react';
import type { CollaborativeTeamBoard } from '../../main/team-remote-client';
import type { TeamMemberRunEvent } from '../../main/team-workspace';
import { memberRunFreshness, memberRunReportLabel } from '../member-run-freshness';
import { observedSessionActivity, readableSessionOutput } from '../activity-transcript';
import './board-session-dock.css';
import './team-member-activity-dock.css';

type MemberCard = CollaborativeTeamBoard['cards'][number];
type MemberRun = NonNullable<MemberCard['memberRun']> | CollaborativeTeamBoard['recentMemberRuns'][number];
type Scope = 'all' | 'mine' | 'team';
type LocalActivity = Record<string, { actorId: string; runId: string; output: string; raw?: string; state: string }>;
const eventLabels: Record<TeamMemberRunEvent['kind'], string> = {
  reserved: 'Start reserviert', dispatching: 'Agentenstart beansprucht', running: 'Laufend gemeldet',
  succeeded: 'Erfolg gemeldet', failed: 'Fehler gemeldet', cancelled: 'Start abgebrochen',
  expired: 'Reservierung abgelaufen', stop_requested: 'Stopp angefragt',
  owner_resolved: 'Unsicheren Lauf vom Owner geklärt',
};
const date = new Intl.DateTimeFormat('de-DE', { dateStyle: 'short', timeStyle: 'short' });
const formatTime = (at: string) => Number.isFinite(Date.parse(at)) ? date.format(new Date(at)) : 'unbekannt';
const moved = (event: TeamMemberRunEvent) => event.kind === 'succeeded' ? event.reviewMove : undefined;
const eventTime = (event: TeamMemberRunEvent) => moved(event)?.movedAt ?? event.occurredAt;
const runTime = (run: MemberRun) => ('stopRequestedAt' in run && run.stopRequestedAt) || run.updatedAt;
function status(run: MemberRun | null, observedAt: string) {
  if (!run) return 'Nur lokale Ausgabe · Ergebnis in der Karte prüfen';
  if (run.state === 'succeeded') return 'Erfolgreich gemeldet';
  if (run.state === 'failed') return 'Fehlgeschlagen gemeldet';
  return memberRunReportLabel(run.state, run.updatedAt, observedAt, 'stopRequestedAt' in run ? run.stopRequestedAt : null);
}

function LocalLog({ title, activity, id }: { title: string; activity: LocalActivity[string]; id: string }) {
  const [raw, setRaw] = useState(false);
  const output = (raw || !activity.output) && activity.raw ? activity.raw : activity.output;
  const panel = useRef<HTMLElement>(null);
  useEffect(() => { panel.current?.scrollIntoView?.({ block: 'nearest' }); }, []);
  return <section ref={panel} id={id} className="team-member-activity-log" aria-label="Lokale Agentenausgabe">
    <header><strong>{title}</strong><span>Lokaler Ausschnitt · maximal 12.000 Zeichen</span></header>
    {activity.raw && activity.output ? <div className="team-member-activity-log-tabs" role="group" aria-label="Ausgabeansicht">
      <button type="button" aria-pressed={!raw} onClick={() => setRaw(false)}>Lesbar</button>
      <button type="button" aria-pressed={raw} onClick={() => setRaw(true)}>Rohereignisse</button>
    </div> : null}
    <pre role="log" tabIndex={0} aria-live="off">{readableSessionOutput(output)}</pre>
  </section>;
}

/** The coordinator reports run state, not a live CLI transcript or a progress estimate. */
export function TeamMemberActivityDock({ cards, recentMemberRuns = [], events = [], eventsError = false,
  observedAt, ownMemberId, onOpenCard, localActivity = {}, offline = false }: {
  cards: MemberCard[]; observedAt: string; ownMemberId: string | null; onOpenCard: (cardId: string) => void;
  recentMemberRuns?: CollaborativeTeamBoard['recentMemberRuns']; events?: TeamMemberRunEvent[];
  eventsError?: boolean; localActivity?: LocalActivity; offline?: boolean;
}) {
  const [expanded, setExpanded] = useState(false);
  const [scope, setScope] = useState<Scope>('all');
  const [selectedLog, setSelectedLog] = useState<string | null>(null);
  const panelId = useId();
  const logId = useId();
  useEffect(() => { setScope('all'); setSelectedLog(null); }, [ownMemberId]);

  // Keep the executing device's local transcript reachable after the active row disappears.
  const active = cards.filter(card => card.memberRun ||
    (ownMemberId && localActivity[card.id]?.actorId === ownMemberId &&
      !recentMemberRuns.some(run => run.cardId === card.id)))
    .map(card => ({ card, run: card.memberRun as MemberRun | null }));
  const recent = recentMemberRuns.filter(run => !active.some(item => item.card.id === run.cardId))
    .flatMap(run => {
      const card = cards.find(item => item.id === run.cardId);
      return card ? [{ card, run: run as MemberRun }] : [];
    });
  const runs = [...active, ...recent];
  const matches = (actorId: string) => scope === 'all' || (scope === 'mine' ? actorId === ownMemberId : actorId !== ownMemberId);
  const filtered = runs.filter(({ run }) => run ? matches(run.actorId) : scope !== 'team');
  const history = events.filter(event => matches(event.actorId))
    .sort((a, b) => Date.parse(eventTime(b)) - Date.parse(eventTime(a)) || b.sequence - a.sequence);
  const scopeLabel = scope === 'mine' ? 'Meine: ' : scope === 'team' ? 'Team: ' : '';
  const count = `${scopeLabel}${filtered.length} ${filtered.length === 1 ? 'Lauf' : 'Läufe'} · ${history.length} ${history.length === 1 ? 'Ereignis' : 'Ereignisse'}`;

  // Never bring a transcript or local activity text into the collapsed board.
  const latest = history[0];
  const latestRun = filtered.filter((item): item is { run: MemberRun; card: MemberCard } => Boolean(item.run))
    .sort((a, b) => Date.parse(runTime(b.run)) - Date.parse(runTime(a.run)))[0];
  const useRun = latestRun?.run && (!latest || Date.parse(runTime(latestRun.run)) > Date.parse(eventTime(latest)) ||
    (latest.kind === 'running' && latestRun.run.runId === latest.runId && latestRun.run.state === 'running'));
  const summary = useRun && latestRun?.run ? {
    label: status(latestRun.run, observedAt), actor: latestRun.run.actorName, title: latestRun.card.title,
    at: runTime(latestRun.run), stale: offline,
  } : latest ? {
    label: moved(latest) ? 'In „Review“ verschoben' : eventLabels[latest.kind],
    actor: latest.actorName, title: latest.cardTitle, at: eventTime(latest), stale: offline || eventsError,
  } : null;
  const headline = summary ? `${summary.stale ? 'Letzter Stand: ' : ''}${summary.label} · ${summary.actor} · ${summary.title}`
    : filtered[0] ? 'Lokaler Lauf · ' + filtered[0].card.title : eventsError ? 'Verlauf nicht erreichbar' : '';
  const renderEvent = (event: TeamMemberRunEvent) => {
    const visible = cards.some(card => card.id === event.cardId);
    const review = moved(event);
    const reportedAt = formatTime(event.occurredAt);
    const movedAt = review && formatTime(review.movedAt);
    return <button key={event.sequence} type="button" className="team-member-event" data-kind={event.kind}
      disabled={!visible} onClick={() => onOpenCard(event.cardId)}
      title={visible ? event.cardTitle : 'Karte außerhalb des geladenen Board-Ausschnitts'}>
      <span className="team-member-event-mark" aria-hidden="true" />
      <span><strong>{eventLabels[event.kind]} · {event.actorName}</strong><small>{event.cardTitle}</small>
        {review && <small className="team-member-review-receipt">Automatisch nach „Review“ verschoben
          {review.afterGroupCheck ? ' · nach Gruppenprüfung' : ''} · <span>Kartenversion {review.committedRevision}</span>
          {movedAt !== reportedAt && <> · <time dateTime={review.movedAt}>{movedAt}</time></>}</small>}
      </span>
      <span className="team-member-event-source"><time dateTime={event.occurredAt}>{reportedAt}</time>
        <small>Quelle #{event.sequence}</small></span>
    </button>;
  };
  return <section className="board-session-dock team-member-activity-dock" aria-label="Team-Agentenläufe">
    <button type="button" className="board-session-toggle" aria-expanded={expanded} aria-controls={expanded ? panelId : undefined}
      aria-label={['Agentenläufe im Team', count, headline, summary && formatTime(summary.at), expanded ? 'Einklappen' : 'Ausklappen'].filter(Boolean).join(' · ')}
      onClick={() => { setExpanded(value => !value); setSelectedLog(null); }}>
      <Terminal size={15} aria-hidden="true" /><span className="team-member-dock-heading">Agentenläufe im Team</span>
      {headline && <span className="team-member-latest" title={headline}>{headline}</span>}
      {summary && <time dateTime={summary.at}>{formatTime(summary.at)}</time>}
      <strong>{count}</strong>
      <ChevronDown size={15} aria-hidden="true" />
    </button>
    {expanded && <div id={panelId} className="team-member-activity-content">
      <div className="board-session-scope" role="group" aria-label="Laufquelle">
        {(['all', 'mine', 'team'] as const).map(value => <button key={value} type="button" aria-pressed={scope === value}
          disabled={value !== 'all' && !ownMemberId} onClick={() => { setScope(value); setSelectedLog(null); }}>
          {value === 'all' ? 'Alle' : value === 'mine' ? 'Meine' : 'Team'}</button>)}
      </div>
      <div className="team-member-activity-scroll" tabIndex={0} role="region" aria-label="Läufe und Verlauf">
        <div className="team-member-activity-list" aria-live="polite">
          {filtered.map(({ card, run }) => {
            const reportedAt = run ? formatTime(runTime(run)) : '';
            const report = status(run, observedAt);
            const label = offline && run ? 'Letzter Stand: ' + report : report;
            const freshness = offline ? 'stale' : !run ? 'local' : run.state === 'succeeded' || run.state === 'failed'
              ? 'fresh' : memberRunFreshness(run.state, run.updatedAt, observedAt);
            const local = localActivity[card.id];
            const activity = ownMemberId && local?.actorId === ownMemberId && (!run ||
              (run.actorId === ownMemberId && local.runId === run.runId)) ? local : null;
            const observed = activity?.output ? observedSessionActivity(activity.output) : null;
            const showLog = activity?.runId === selectedLog;
            return <div key={run?.runId ?? card.id} className="team-member-activity-entry">
              <button type="button" className="team-member-activity-row" onClick={() => onOpenCard(card.id)}
                aria-label={`${card.title} öffnen, ${run?.actorName ?? 'lokaler Agent'}, ${label}${run ? ', zuletzt gemeldet ' + reportedAt : ''}`}>
                <span className="team-member-activity-marker" data-freshness={freshness} aria-hidden="true" />
                <span className="team-member-activity-work"><strong>{card.title}</strong>
                  <small>{run?.actorName ?? 'Lokaler Agent'}{activity?.state ? ' · ' + activity.state : ''}</small>
                  {observed && <small className="team-member-activity-observed">{observed}</small>}</span>
                <span className="team-member-activity-report"><span>{label}</span>
                  {run && <time dateTime={runTime(run)}>Zuletzt {reportedAt}</time>}</span>
              </button>
              {activity && (activity.output || activity.raw) ? <>
                <button type="button" className="team-member-activity-open-log" aria-expanded={showLog}
                  aria-controls={showLog ? logId : undefined} onClick={() => setSelectedLog(showLog ? null : activity.runId)}>
                  {showLog ? 'Ausgabe schließen' : 'Lokale Ausgabe ansehen'}</button>
                {showLog && <LocalLog id={logId} activity={activity} title={card.title} />}
              </> : null}
            </div>;
          })}
          {!filtered.length && <p className="board-session-empty">{runs.length ? 'Für diese Auswahl ist kein Mitgliederlauf gemeldet.' : 'Kein Mitgliederlauf gemeldet.'}</p>}
        </div>
        {events.length || eventsError ? <section className="team-member-event-feed" aria-label="Bestätigte Agentenereignisse">
          <h3>Verlauf <small>{offline || eventsError ? 'Letzter bekannter Stand' : 'Koordinator-Meldungen'}</small></h3>
          {history.slice(0, 2).map(renderEvent)}
          {history.length > 2 && <details><summary>Weitere Ereignisse ({history.length - 2})</summary>
            {history.slice(2).map(renderEvent)}</details>}
          {eventsError && !events.length && <p className="board-session-empty">Ereignisverlauf nicht verfügbar.</p>}
          {!history.length && events.length > 0 && <p className="board-session-empty">Für diese Auswahl ist kein Agentenereignis gemeldet.</p>}
        </section> : null}
        <details className="team-member-activity-limit"><summary>Quellen und Umfang</summary>
          <p>Aktive und bis zu fünf zuletzt abgeschlossene Mitgliederläufe im sichtbaren Board.
            Der Verlauf zeigt bis zu 30 Meldungen des Koordinators. Er bestätigt keine Arbeitsergebnisse.
            Lokale Agentenausgabe ist nur auf dem ausführenden Gerät sichtbar.</p>
        </details>
      </div>
    </div>}
  </section>;
}
