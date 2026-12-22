import { useEffect, useId, useRef, useState } from 'react';
import { ChevronUp, CircleHelp, Clock3, GripHorizontal, Maximize2, Minimize2, OctagonPause } from 'lucide-react';
import type { CollaborativeTeamBoard } from '../../main/team-remote-client';
import type { TeamMemberRunEvent } from '../../main/team-workspace';
import { memberRunFreshness, memberRunReportLabel } from '../member-run-freshness';
import { observedSessionActivity, readableSessionOutput } from '../activity-transcript';
import { boardCount, boardLabels } from '../board-language';
import { useUiLanguage } from '../ui-language';
import { reportedCardState } from './RemoteTeamCardActivity';
import './board-session-dock.css';
import './team-member-activity-dock.css';

type MemberCard = CollaborativeTeamBoard['cards'][number];
type MemberRun = NonNullable<MemberCard['memberRun']> | CollaborativeTeamBoard['recentMemberRuns'][number];
type Scope = 'all' | 'mine' | 'team';
const dockLabels = {
  de: ['Agentenläufe im Team', 'Laufansicht vergrößern', 'Laufansicht verkleinern', 'Meine'],
  en: ['Team agent runs', 'Enlarge run view', 'Reduce run view', 'Mine'],
  fr: ['Exécutions des agents de l’équipe', 'Agrandir les exécutions', 'Réduire les exécutions', 'Les miennes'],
  'zh-CN': ['团队智能体运行', '放大运行视图', '缩小运行视图', '我的'],
  ru: ['Запуски агентов команды', 'Увеличить область запусков', 'Уменьшить область запусков', 'Мои'],
} as const;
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
  const [large, setLarge] = useState(false);
  const toggle = useRef<HTMLButtonElement>(null);
  const language = useUiLanguage();
  const t = boardLabels(language);
  const [heading, enlarge, reduce, mine] = dockLabels[language];
  const [scope, setScope] = useState<Scope>('all');
  const [selectedLog, setSelectedLog] = useState<string | null>(null);
  const panelId = useId();
  const logId = useId();
  useEffect(() => { setScope('all'); setSelectedLog(null); setLarge(false); }, [ownMemberId]);
  const collapse = () => { setExpanded(false); setLarge(false); setSelectedLog(null); toggle.current?.focus(); };

  // Use the same evidence as the card and the top strip. The grip counts the visible board, never history.
  const states = cards.map(card => reportedCardState(card, observedAt, offline));
  const running = states.filter(state => state === 'running').length;
  const uncertain = states.includes('uncertain');
  const stopping = states.includes('stopping');
  const reserved = cards.some((card, i) => states[i] === 'pending' && card.memberRun?.state === 'reserved');
  const dispatching = cards.some((card, i) => states[i] === 'pending' && card.memberRun?.state === 'dispatching');
  const live = offline ? t('last') : boardCount(language, 'agents', running);
  const activityLabel = [heading, live, uncertain && t('reportUncertain'), stopping && t('reportStopping'),
    reserved && t('reportReserved'), dispatching && t('reportStarting')].filter(Boolean).join(' · ');

  // Keep the executing device's local transcript reachable after the active row disappears.
  const active = cards.filter(card => card.memberRun || card.runningSince ||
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
  const filtered = runs.filter(({ run, card }) => run ? matches(run.actorId) : card.runningSince ? scope !== 'mine' : scope !== 'team');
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
    : filtered[0] ? (filtered[0].card.runningSince ? t('hostReport') : 'Lokaler Lauf') + ' · ' + filtered[0].card.title
    : eventsError ? 'Verlauf nicht erreichbar' : '';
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
  return <section className="board-session-dock team-member-activity-dock"
    aria-label={language === 'de' ? 'Team-Agentenläufe' : heading} data-large={large || undefined}
    onKeyDown={event => {
      if (event.key !== 'Escape' || event.defaultPrevented || event.repeat || !expanded) return;
      event.preventDefault(); event.stopPropagation();
      if (large) setLarge(false);
      else collapse();
    }}>
    <button ref={toggle} type="button" className="board-session-toggle" aria-expanded={expanded} aria-controls={expanded ? panelId : undefined}
      title={[activityLabel, headline].filter(Boolean).join(' · ')}
      aria-label={[activityLabel, count, headline, summary && formatTime(summary.at), t(expanded ? 'collapse' : 'expand')].filter(Boolean).join(' · ')}
      onClick={() => expanded ? collapse() : setExpanded(true)}>
      <GripHorizontal size={16} aria-hidden />
      <span className="team-member-active-count" data-running={running > 0}>{live}
        {uncertain && <CircleHelp size={14} aria-hidden />}
        {stopping && <OctagonPause size={14} aria-hidden />}
        {(reserved || dispatching) && <Clock3 size={14} aria-hidden />}
      </span>
      <span className="team-member-dock-heading">{heading}</span>
      {headline && <span className="team-member-latest" title={headline}>{headline}</span>}
      {summary && <time dateTime={summary.at}>{formatTime(summary.at)}</time>}
      <strong>{count}</strong>
      <ChevronUp size={15} aria-hidden="true" />
    </button>
    {expanded && <div id={panelId} className="team-member-activity-content">
      <div className="team-member-activity-tools">
      <div className="board-session-scope" role="group" aria-label={t('source')}>
        {(['all', 'mine', 'team'] as const).map(value => <button key={value} type="button" aria-pressed={scope === value}
          disabled={value !== 'all' && !ownMemberId} onClick={() => { setScope(value); setSelectedLog(null); }}>
          {value === 'all' ? t('all') : value === 'mine' ? mine : t('team')}</button>)}
      </div>
      <button type="button" className="icon-button" aria-label={large ? reduce : enlarge} title={large ? reduce : enlarge}
        aria-controls={panelId} onClick={() => setLarge(value => !value)}>
        {large ? <Minimize2 size={16} aria-hidden /> : <Maximize2 size={16} aria-hidden />}
      </button></div>
      <div className="team-member-activity-scroll" tabIndex={0} role="region" aria-label="Läufe und Verlauf">
        <div className="team-member-activity-list" aria-live="polite">
          {filtered.map(({ card, run }) => {
            const reportedAt = run ? formatTime(runTime(run)) : '';
            const host = !run && !!card.runningSince;
            const report = host ? t('hostReport') : status(run, observedAt);
            const label = offline && (run || host) ? t('last') + ': ' + report : report;
            const freshness = offline ? 'stale' : !run ? host ? 'fresh' : 'local' : run.state === 'succeeded' || run.state === 'failed'
              ? 'fresh' : memberRunFreshness(run.state, run.updatedAt, observedAt);
            const local = localActivity[card.id];
            const activity = !host && ownMemberId && local?.actorId === ownMemberId && (!run ||
              (run.actorId === ownMemberId && local.runId === run.runId)) ? local : null;
            const observed = activity?.output ? observedSessionActivity(activity.output) : null;
            const showLog = activity?.runId === selectedLog;
            return <div key={run?.runId ?? card.id} className="team-member-activity-entry">
              <button type="button" className="team-member-activity-row" onClick={() => onOpenCard(card.id)}
                aria-label={`${card.title} öffnen, ${run?.actorName ?? (host ? t('host') : 'lokaler Agent')}, ${label}${run ? ', zuletzt gemeldet ' + reportedAt : ''}`}>
                <span className="team-member-activity-marker" data-freshness={freshness} aria-hidden="true" />
                <span className="team-member-activity-work"><strong>{card.title}</strong>
                  <small>{run?.actorName ?? (host ? t('host') : 'Lokaler Agent')}{activity?.state ? ' · ' + activity.state : ''}</small>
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
