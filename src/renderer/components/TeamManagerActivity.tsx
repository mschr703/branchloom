import { useCallback, useEffect, useRef, useState } from 'react';
import { CalendarDays } from 'lucide-react';
import type { TeamManagerSettings } from '../../main/team-manager-settings';
import type { TeamManagerBrief } from '../../main/team-manager-brief';
import type { TeamMemberRunEvent } from '../../main/team-workspace';
import { recentMemberRunCounts, visibleTeamManagerActivity } from '../team-manager-activity';
import { managerReminderIds, teamManagerCalendarOutlook, type TeamManagerCalendarOutlook } from '../team-manager-calendar';
import { meetingCopy } from './meeting-language';
import { useUiLanguage } from '../ui-language';
import { activityAccessDenied, activityTimeline, type ActivityCard, type ActivityRow } from '../team-activity-timeline';
import { useTeamActivityGroups } from '../use-team-activity-groups';
import { TeamActiveMemberRuns } from './TeamActiveMemberRuns';
import './team-manager-activity.css';

const labels: Record<TeamMemberRunEvent['kind'], string> = {
  reserved: 'Lauf reserviert', dispatching: 'Start übergeben', running: 'Lauf gemeldet',
  succeeded: 'Erfolg gemeldet', failed: 'Fehler gemeldet', cancelled: 'Abbruch gemeldet',
  expired: 'Reservierung abgelaufen', stop_requested: 'Stopp angefordert',
  owner_resolved: 'Vom Owner geklärt',
};
const messageOf = (reason: unknown) => reason instanceof Error ? reason.message : String(reason);
const stamp = new Intl.DateTimeFormat('de-DE', {
  day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
});
const reportTime = (at: string) => <time dateTime={at} title={new Date(at).toLocaleString('de-DE')}>
  {stamp.format(new Date(at))}</time>;
const sameRunEvent = (left: TeamMemberRunEvent, right: TeamMemberRunEvent): boolean =>
  left.sequence === right.sequence && left.projectId === right.projectId &&
  left.cardId === right.cardId && left.cardTitle === right.cardTitle &&
  left.runId === right.runId && left.actorId === right.actorId &&
  left.actorName === right.actorName && left.kind === right.kind &&
  left.occurredAt === right.occurredAt &&
  left.reviewMove?.movedAt === right.reviewMove?.movedAt &&
  left.reviewMove?.committedRevision === right.reviewMove?.committedRevision &&
  left.reviewMove?.afterGroupCheck === right.reviewMove?.afterGroupCheck;
const calendarTime = (instant: string, timeZone: string): string => {
  try { return new Date(instant).toLocaleString('de-DE', {
    day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit',
    timeZone, timeZoneName: 'short',
  }); } catch { return instant; }
};

type Props = {
  workspaceId: string; projectId: string; expectedMemberId: string; visibleCards: string[]; isOwner: boolean;
  coordinationCards?: ActivityCard[];
  onOpenCard: (cardId: string) => void;
  onOpenRun?: (cardId: string, runId: string) => void;
  onOpenCalendar?: () => void;
  onOpenCalendarEvent?: (event: { id: string; startsAt: string }) => void;
};

/** Reset all sources synchronously, including in-flight owner-only reads, on account changes. */
export function TeamManagerActivity(props: Props) {
  if (!props.expectedMemberId) return null;
  return <ActivitySession key={[props.workspaceId, props.projectId, props.expectedMemberId].join('/')} {...props} />;
}

function ActivitySession({ workspaceId, projectId, expectedMemberId, visibleCards, coordinationCards = [], isOwner, onOpenCard,
  onOpenRun, onOpenCalendar, onOpenCalendarEvent }: Props) {
  const [settings, setSettings] = useState<TeamManagerSettings | null>(null);
  const [events, setEvents] = useState<TeamMemberRunEvent[]>([]);
  const [hasMoreEvents, setHasMoreEvents] = useState(false);
  const [olderEvents, setOlderEvents] = useState<TeamMemberRunEvent[]>([]);
  const [olderHasMore, setOlderHasMore] = useState<boolean | null>(null);
  const [olderBusy, setOlderBusy] = useState(false);
  const [olderError, setOlderError] = useState('');
  const [error, setError] = useState('');
  const [accessRetry, setAccessRetry] = useState(0);
  const [readEpoch, setReadEpoch] = useState(0);
  const [loaded, setLoaded] = useState(false);
  const [brief, setBrief] = useState<TeamManagerBrief | null>(null);
  const [briefError, setBriefError] = useState('');
  const [briefBusy, setBriefBusy] = useState(false);
  const [lastActivityRead, setLastActivityRead] = useState(0);
  const [briefActivityRead, setBriefActivityRead] = useState(0);
  const language = useUiLanguage();
  const meeting = meetingCopy(language);
  const [calendar, setCalendar] = useState<(TeamManagerCalendarOutlook & { due: string[] }) | null>(null);
  const [calendarError, setCalendarError] = useState('');
  const [calendarBusy, setCalendarBusy] = useState(false);
  const calendarRequest = useRef(0);
  useEffect(() => {
    const clear = () => { calendarRequest.current++; setCalendar(null); setCalendarBusy(false); };
    window.addEventListener('branchloom:calendar-changed', clear);
    window.addEventListener('branchloom:calendar-reminders-changed', clear);
    return () => {
      window.removeEventListener('branchloom:calendar-changed', clear);
      window.removeEventListener('branchloom:calendar-reminders-changed', clear);
    };
  }, []);
  const briefRequest = useRef(0);
  const activityRead = useRef(0);
  const settingsRevision = useRef<number | null>(null);
  const olderRequest = useRef(0);
  const invalidate = useRef<(reason: unknown) => void>(() => {});
  const onDenied = useCallback((reason: unknown) => invalidate.current(reason), []);

  useEffect(() => {
    let active = true;
    let pending = false;
    let denied = false;
    let readGeneration = 0;
    activityRead.current = 0;
    setLastActivityRead(0); setBriefActivityRead(0);
    settingsRevision.current = null;
    const clearReviewedFacts = () => {
      ++readGeneration;
      setReadEpoch(epoch => epoch + 1);
      pending = false;
      briefRequest.current += 1;
      calendarRequest.current += 1;
      setSettings(null); setEvents([]); setHasMoreEvents(false); setLoaded(false); setError('');
      olderRequest.current += 1; setOlderEvents([]); setOlderHasMore(null); setOlderBusy(false); setOlderError('');
      setBrief(null); setBriefError(''); setBriefBusy(false);
      setCalendar(null); setCalendarError(''); setCalendarBusy(false);
    };
    clearReviewedFacts();
    invalidate.current = (reason) => {
      if (!active) return;
      // Another endpoint can still return success on the same tick as a revocation.
      denied = true;
      clearReviewedFacts(); setError(messageOf(reason)); setLoaded(true);
    };
    const load = async () => {
      if (!active || denied || pending || document.hidden) return;
      pending = true;
      const current = ++readGeneration;
      activityRead.current = current;
      try {
        const [nextSettings, page] = await Promise.all([
          window.studio.teamManagerSettings(workspaceId, expectedMemberId),
          window.studio.teamMemberRunEvents({ workspaceId, projectId, expectedMemberId }),
        ]);
        if (active && current === readGeneration) {
          if (nextSettings.workspaceId !== workspaceId || page.events.some(event => event.projectId !== projectId))
            throw new Error('Die Meldungen gehören nicht zu diesem Teamprojekt.');
          if (settingsRevision.current !== null && settingsRevision.current !== nextSettings.revision) {
            calendarRequest.current += 1; setCalendar(null); setCalendarBusy(false);
            briefRequest.current += 1; setBrief(null); setBriefBusy(false);
            olderRequest.current += 1; setOlderEvents([]); setOlderHasMore(null); setOlderBusy(false); setOlderError('');
          }
          settingsRevision.current = nextSettings.revision;
          setSettings(nextSettings); setEvents(page.events); setHasMoreEvents(page.hasMore); setError(''); setLoaded(true);
          setLastActivityRead(current);
        }
      } catch (reason) {
        if (active && current === readGeneration) {
          if (activityAccessDenied(reason)) { invalidate.current(reason); return; }
          clearReviewedFacts(); setError(messageOf(reason)); setLoaded(true);
        }
      } finally { if (active && current === readGeneration) pending = false; }
    };
    const changed = (event: Event) => {
      if (!denied && (event as CustomEvent<{ workspaceId: string }>).detail?.workspaceId === workspaceId) {
        clearReviewedFacts(); void load();
      }
    };
    const onVisibilityChange = () => {
      if (denied) return;
      clearReviewedFacts(); if (!document.hidden) void load();
    };
    void load();
    const timer = setInterval(() => { void load(); }, 5_000);
    document.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener('branchloom:team-manager-settings-changed', changed);
    return () => { active = false; briefRequest.current += 1; calendarRequest.current += 1;
      olderRequest.current += 1; clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.removeEventListener('branchloom:team-manager-settings-changed', changed); };
  }, [workspaceId, projectId, expectedMemberId, accessRetry]);

  useEffect(() => {
    if (!isOwner) { briefRequest.current += 1; setBrief(null); setBriefError(''); setBriefBusy(false); }
  }, [isOwner]);

  const cardIds = new Set(visibleCards);
  const linked = coordinationCards.filter(card => cardIds.has(card.id) && card.coordination);
  const peers = useTeamActivityGroups({ workspaceId, projectId, expectedMemberId }, settings ? settings.revision + ':' + readEpoch : null,
    linked, events, onDenied);
  const initiative = settings?.initiative ?? 'attentive';
  const shown = visibleTeamManagerActivity(events, initiative);
  const updates = activityTimeline(events, initiative, linked, peers.groups);
  const hiddenQuestions = updates.slice(3).filter(item => item.kind === 'question').length;
  const staleGroup = peers.groups.some(group => group.stale);
  const recentRuns = recentMemberRunCounts(events);
  const currentEvents = new Map(events.map((event) => [event.sequence, event]));
  const briefSourcesChanged = Boolean(brief && lastActivityRead > briefActivityRead &&
    brief.sources.some((source) => {
      const current = currentEvents.get(source.sequence);
      return !current || !sameRunEvent(current, source);
    }));
  const newerBriefActivity = Boolean(brief && !briefSourcesChanged && events.some((event) =>
    Date.parse(event.reviewMove?.movedAt ?? event.occurredAt) > Date.parse(brief.observedAt)));
  const loadOlder = async () => {
    const beforeSequence = olderEvents[0]?.sequence ?? events[0]?.sequence;
    if (!beforeSequence || olderBusy || error || document.hidden) return;
    const request = ++olderRequest.current;
    setOlderBusy(true); setOlderError('');
    try {
      const page = await window.studio.teamMemberRunEvents({ workspaceId, projectId, expectedMemberId, beforeSequence });
      if (request !== olderRequest.current) return;
      // Show one bounded history page at a time; it is not part of the live summary.
      setOlderEvents(page.events);
      setOlderHasMore(page.hasMore);
    } catch (reason) {
      if (request === olderRequest.current) {
        if (activityAccessDenied(reason)) { onDenied(reason); return; }
        setOlderEvents([]); setOlderHasMore(null); setOlderError(messageOf(reason));
      }
    } finally { if (request === olderRequest.current) setOlderBusy(false); }
  };
  const requestBrief = async () => {
    if (!isOwner || !settings || error || briefBusy) return;
    const request = ++briefRequest.current;
    setBriefBusy(true); setBriefError(''); setBrief(null);
    try { const result = await window.studio.teamManagerBrief({ workspaceId, projectId, expectedMemberId, language });
      if (request === briefRequest.current && result.projectId === projectId) {
        setBriefActivityRead(activityRead.current); setBrief(result);
      } }
    catch (reason) {
      if (request === briefRequest.current) {
        if (activityAccessDenied(reason)) onDenied(reason);
        else setBriefError(messageOf(reason));
      }
    }
    finally { if (request === briefRequest.current) setBriefBusy(false); }
  };
  const requestCalendar = async () => {
    if (!isOwner || !settings) return;
    const request = ++calendarRequest.current;
    setCalendarBusy(true); setCalendarError(''); setCalendar(null);
    try {
      const snapshot = await window.studio.teamCalendarEvents({ workspaceId, projectId, expectedMemberId });
      if (request !== calendarRequest.current) return;
      if (snapshot.projectId !== projectId) throw Error('Teamkalender nicht verfügbar.');
      const outlook = teamManagerCalendarOutlook(snapshot, settings.initiative);
      setCalendar({ ...outlook, due: managerReminderIds(outlook.events, { workspaceId, projectId, memberId: expectedMemberId }) });
    } catch (reason) {
      if (request === calendarRequest.current) {
        if (activityAccessDenied(reason)) onDenied(reason);
        else setCalendarError(messageOf(reason));
      }
    }
    finally { if (request === calendarRequest.current) setCalendarBusy(false); }
  };
  const renderCard = (row: Pick<ActivityRow, 'cardId' | 'cardTitle'>) =>
    cardIds.has(row.cardId) ? <button type="button" className="text-button" aria-label={`Karte „${row.cardTitle}“ öffnen`}
      onClick={() => onOpenCard(row.cardId)}>{row.cardTitle}</button> : <span>{row.cardTitle}</span>;
  const renderRunLink = (row: Pick<ActivityRow, 'cardId' | 'cardTitle' | 'actorName' | 'runId'>, showId = false) => {
    if (!onOpenRun || !cardIds.has(row.cardId)) return null;
    const label = showId ? `Lauf ${row.runId.slice(0, 8)} öffnen` : 'Lauf öffnen';
    return <button type="button" className="text-button"
      aria-label={`${label} · ${row.actorName} · ${row.cardTitle}${showId ? '' : ' · ' + row.runId.slice(0, 8)}`}
      onClick={() => onOpenRun(row.cardId, row.runId)}>{label}</button>;
  };
  const renderUpdate = (update: ActivityRow) => {
    const { question, reviewMove } = update;
    const runLink = update.memberRun && renderRunLink(update, Boolean(update.message));
    return <li key={update.id} data-event-kind={update.kind}>
      <div className="team-activity-entry">
        <div className="team-activity-person">
          <strong>{update.actorName}</strong>
          <span className="team-manager-activity-kind">{update.action}</span>
        </div>
        {renderCard(update)}
        {reviewMove && <small className="team-activity-review-move">
          {reviewMove.afterGroupCheck ? 'Nach Gruppenprüfung automatisch' : 'Automatisch'} nach „Review“ verschoben
          {' · '}Kartenversion {reviewMove.committedRevision}{' · '}{reportTime(reviewMove.movedAt)}
        </small>}
        {update.message && <p>{update.message}</p>}
        {update.receipt && <small>{update.receipt}</small>}
        {question && <details>
          <summary>Frage zu „{question.cardTitle}“</summary>
          <div className="team-activity-person">
            <strong>{question.actorName}</strong>{reportTime(question.at)}
            <button type="button" className="text-button" aria-label={`Karte „${question.cardTitle}“ öffnen`}
              onClick={() => onOpenCard(question.cardId)}>Karte öffnen</button>
            {(question.memberRun && renderRunLink(question, true)) || <small>Lauf {question.runId.slice(0, 8)}</small>}
          </div>
          <p>{question.message}</p>
        </details>}
      </div>
      {reportTime(update.at)}
      <div className="team-activity-reference">{runLink}
        {(!runLink || !update.message) && <small>{update.source}</small>}</div>
    </li>;
  };
  if (activityAccessDenied(error)) return <section className="team-manager-activity" aria-label="Team-Agentenaktivität">
    <div role="alert">Die Teamaktivität ist für diesen Zugang nicht verfügbar.
      <details><summary>Technischer Hinweis</summary>{error}</details>
    </div>
    <button className="text-button" type="button" onClick={() => setAccessRetry(key => key + 1)}>Zugriff erneut prüfen</button>
  </section>;
  const canReadCalendar = isOwner && Boolean(settings);
  return <section className="team-manager-activity" aria-label="Team-Agentenaktivität">
    <div className={canReadCalendar ? 'team-manager-calendar' : undefined}>
      <div className="team-activity-heading">
        <h3>Agenten im Team</h3>
        {canReadCalendar ? <button type="button" className="text-button" disabled={calendarBusy || Boolean(error)}
          onClick={() => { void requestCalendar(); }}>
          <CalendarDays aria-hidden="true" size={15} />
          {calendarBusy ? 'Kalender wird gelesen …' : 'Kalenderausblick abrufen'}
        </button> : null}
        {isOwner && settings?.agentId ? <button type="button" className="secondary-button team-manager-brief-action"
          disabled={briefBusy || Boolean(error)} onClick={() => { void requestBrief(); }}>
          {briefBusy ? 'Manager fasst zusammen …' : briefSourcesChanged || newerBriefActivity
            ? 'Aktivität erneut zusammenfassen' : 'Aktivität zusammenfassen'}
        </button> : null}
      </div>
      {canReadCalendar && calendarError ? <p className="inline-error" role="alert">Kalender nicht erreichbar: {calendarError}</p> : null}
      {canReadCalendar && calendar ? <div className="team-manager-calendar-outlook" role="status">
        <div className="team-manager-brief-heading"><strong>Teamtermine · nächste {calendar.horizonDays} Tage</strong>
          <time dateTime={calendar.observedAt}>{new Date(calendar.observedAt).toLocaleString('de-DE', { dateStyle: 'short', timeStyle: 'short' })}</time></div>
        {calendar.events.length ? <ol>{calendar.events.map((event) => <li key={event.id}>
          {onOpenCalendarEvent ? <button type="button" className="text-button"
            onClick={() => onOpenCalendarEvent({ id: event.id, startsAt: event.startsAt })}>
            {event.kind === 'review' ? 'Review' : 'Meeting'} · {event.title}</button>
            : <span>{event.kind === 'review' ? 'Review' : 'Meeting'} · {event.title}</span>}
          <time dateTime={event.startsAt}>{calendarTime(event.startsAt, event.timeZone)}</time>
          {calendar.due.includes(event.id) && <small>{meeting('reminder')}</small>}
        </li>)}</ol> : <p>Keine laufenden oder bevorstehenden Teamtermine in diesem Zeitraum.</p>}
        {calendar.remaining ? <p>Weitere {calendar.remaining} Termine in diesem Zeitraum stehen im Teamkalender.</p> : null}
        {calendar.truncated ? <p>Der Kalenderabruf ist auf 500 Einträge begrenzt; weitere Termine können fehlen.</p> : null}
        <p>Quelle: aktueller Teamkalender. Die Aufmerksamkeitsstufe begrenzt nur diesen Ausblick.</p>
        {onOpenCalendar ? <button type="button" className="text-button" onClick={onOpenCalendar}>Teamkalender öffnen</button> : null}
      </div> : null}
    </div>
    {isOwner && settings && !error && briefError ? <p className="inline-error" role="alert">Zusammenfassung fehlgeschlagen: {briefError}</p> : null}
    {isOwner && settings && !error && briefSourcesChanged ? <p role="status">
      Quellen der letzten Manager-Zusammenfassung haben sich geändert oder sind im aktuellen
      Ereignisausschnitt nicht mehr prüfbar. Bitte erneut zusammenfassen.
    </p> : null}
    {isOwner && settings && !error && brief && !briefSourcesChanged ? <div className="team-manager-brief" role="status">
      <div className="team-manager-brief-heading"><strong>{brief.generated ? 'Manager-Zusammenfassung' : 'Keine neuen Laufereignisse'}</strong>
        <time dateTime={brief.observedAt}>{new Date(brief.observedAt).toLocaleString('de-DE', { dateStyle: 'short', timeStyle: 'short' })}</time></div>
      <p lang={brief.language}>{brief.summary}</p>
      {newerBriefActivity ? <p>Seit dieser Zusammenfassung wurden weitere bestätigte Laufereignisse
        gemeldet. Für den aktuellen Stand erneut zusammenfassen.</p> : null}
      {brief.generated ? <p className="team-manager-brief-note">Die KI fasst nur bestätigte Laufmeldungen zusammen.
        Agentenfragen, Antworten, Dateien und Testergebnisse bleiben außen vor.</p> : null}
      {brief.sources.length ? <details><summary>Belege ({brief.sources.length})</summary><ol>{brief.sources.map((source) =>
        <li key={source.sequence}><span>#{source.sequence} · {labels[source.kind]} · {source.actorName}</span>
          {renderCard(source)}{renderRunLink(source)}
          <time dateTime={source.occurredAt}>{new Date(source.occurredAt).toLocaleString('de-DE', { dateStyle: 'short', timeStyle: 'short' })}</time></li>)}</ol></details> : null}
    </div> : null}
    {error ? <p className="inline-error" role="alert">Aktivität nicht erreichbar: {error}</p> : null}
    {!loaded && !error ? <p role="status">Lade Aktivität …</p> : null}
    <TeamActiveMemberRuns workspaceId={workspaceId} projectId={projectId} expectedMemberId={expectedMemberId} visibleCards={visibleCards}
      events={events} onDenied={onDenied} initiative={settings?.initiative ?? null} onOpenCard={onOpenCard} onOpenRun={onOpenRun}>
      {updates.length || peers.incomplete || peers.limited || staleGroup ? <div className="team-activity-recent">
        <h4>Verlauf · letzte 24 Stunden</h4>
        {updates.length > 0 && <ol className="team-manager-update-list" aria-live="polite">
          {updates.slice(0, 3).map(renderUpdate)}</ol>}
        {updates.length > 3 ? <details>
          <summary>Weitere Meldungen ({updates.length - 3}){hiddenQuestions > 0 &&
            <span className="team-activity-question-count"> · {hiddenQuestions} {hiddenQuestions === 1 ? 'offene Frage' : 'offene Fragen'}</span>}</summary>
          <ol className="team-manager-update-list">{updates.slice(3).map(renderUpdate)}</ol>
        </details> : null}
        {peers.incomplete && <p role="status">Einige Agentenfragen und Antworten sind nicht erreichbar.</p>}
        {staleGroup && <p>Fragen aus veralteten Absprachen sind ausgeblendet. Prüfe die betroffenen Karten.</p>}
        {peers.limited && <p>Fragen und Antworten aus {peers.limited.displayed} von {peers.limited.total} Absprachen.
          Weitere stehen bei den Karten.</p>}
      </div> : null}
    </TeamActiveMemberRuns>
    {loaded && !error && (recentRuns.members.length || hasMoreEvents || recentRuns.unattributed) ? <details className="team-member-run-counts">
      <summary>Läufe je Mitglied · letzte 24 Stunden{hasMoreEvents || recentRuns.unattributed ? ' (unvollständig)' : ''}</summary>
      {recentRuns.members.length ? <ul>{recentRuns.members.map((member) => <li key={member.actorId}>
        <strong>{member.actorName}</strong>
        <span>{member.runningReported} laufend gemeldet</span>
        <span>{member.succeeded} erfolgreich gemeldet</span>
        <span>{member.failed} fehlgeschlagen</span>
        {member.other ? <span>{member.other} sonstige Zustände</span> : null}
      </li>)}</ul> : null}
      <p>Aus den letzten 100 Meldungen zählt pro Lauf nur der letzte gemeldete Zustand.
        „Laufend“ sagt nichts darüber aus, ob der Lauf noch aktiv ist. Lokale Kosten und Tokens sind nicht enthalten.</p>
      {hasMoreEvents || recentRuns.unattributed ? <p className="team-member-run-counts-limit">Ausschnitt unvollständig.
        {hasMoreEvents ? ' Ältere Meldungen fehlen.' : ''}
        {recentRuns.unattributed ? ` ${recentRuns.unattributed} ${recentRuns.unattributed === 1 ? 'Lauf' : 'Läufe'} ohne belegbaren Ausführenden nicht gezählt.` : ''}</p> : null}
    </details> : null}
    {shown.length ? <details className="team-manager-event-details"><summary>Bestätigte Einzelereignisse ({shown.length})</summary><ol>{shown.map((event) => <li key={event.sequence}>
      <span className="team-manager-activity-kind">#{event.sequence} · {labels[event.kind]}</span>
      <span>{event.actorName}</span>
      {renderCard(event)}{renderRunLink(event)}
      <time dateTime={event.occurredAt}>{new Date(event.occurredAt).toLocaleString('de-DE', { dateStyle: 'short', timeStyle: 'short' })}</time>
    </li>)}</ol></details> : null}
    {loaded && !error && (hasMoreEvents || olderEvents.length > 0) ? <section className="team-manager-event-history" aria-label="Ältere Laufereignisse">
      <h4>Ältere Laufereignisse</h4>
      <p>Diese Einträge zählen nicht als aktuelle Live-Aktivität. Sie bleiben von der Tagesübersicht getrennt.</p>
      {olderEvents.length ? <ol>{olderEvents.map((event) => <li key={event.sequence}>
        <span>#{event.sequence} · {labels[event.kind]} · {event.actorName}</span>
        {renderCard(event)}{renderRunLink(event)}
        <time dateTime={event.occurredAt}>{new Date(event.occurredAt).toLocaleString('de-DE', { dateStyle: 'short', timeStyle: 'short' })}</time>
      </li>)}</ol> : null}
      {(olderHasMore ?? hasMoreEvents) && (olderEvents[0] ?? events[0]) ? <button type="button" className="secondary-button" disabled={olderBusy}
        onClick={() => { void loadOlder(); }}>{olderBusy ? 'Historie wird gelesen …' : 'Ältere Ereignisse laden'}</button> : null}
      {olderError ? <p className="inline-error" role="alert">Historie nicht erreichbar: {olderError}</p> : null}
    </section> : null}
  </section>;
}
