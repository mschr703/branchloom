import { useEffect, useRef, useState } from 'react';
import type { TeamManagerSettings } from '../../main/team-manager-settings';
import type { TeamManagerBrief } from '../../main/team-manager-brief';
import type { TeamMemberRunEvent } from '../../main/team-workspace';
import { recentMemberRunCounts, visibleTeamManagerActivity } from '../team-manager-activity';
import { teamManagerCalendarOutlook, type TeamManagerCalendarOutlook } from '../team-manager-calendar';
import { teamManagerUpdates } from '../team-manager-updates';
import { TeamActiveMemberRuns } from './TeamActiveMemberRuns';

const labels: Record<TeamMemberRunEvent['kind'], string> = {
  reserved: 'Lauf reserviert', dispatching: 'Start übergeben', running: 'Lauf gemeldet',
  succeeded: 'Erfolg gemeldet', failed: 'Fehler gemeldet', cancelled: 'Abbruch gemeldet',
  expired: 'Reservierung abgelaufen', stop_requested: 'Stopp angefordert',
  owner_resolved: 'Vom Owner geklärt',
};
const messageOf = (reason: unknown) => reason instanceof Error ? reason.message : String(reason);
const sameRunEvent = (left: TeamMemberRunEvent, right: TeamMemberRunEvent): boolean =>
  left.sequence === right.sequence && left.projectId === right.projectId &&
  left.cardId === right.cardId && left.cardTitle === right.cardTitle &&
  left.runId === right.runId && left.actorId === right.actorId &&
  left.actorName === right.actorName && left.kind === right.kind &&
  left.occurredAt === right.occurredAt;
const calendarTime = (instant: string, timeZone: string): string => {
  try { return new Date(instant).toLocaleString('de-DE', {
    day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit',
    timeZone, timeZoneName: 'short',
  }); } catch { return instant; }
};

/** Coordinator facts stay visible beside an explicitly requested, cited model interpretation. */
export function TeamManagerActivity({ workspaceId, projectId, visibleCards, isOwner, onOpenCard, onOpenRun, onOpenCalendar, onOpenCalendarEvent }: {
  workspaceId: string; projectId: string; visibleCards: string[]; isOwner: boolean;
  onOpenCard: (cardId: string) => void;
  onOpenRun?: (cardId: string, runId: string) => void;
  onOpenCalendar?: () => void;
  onOpenCalendarEvent?: (event: { id: string; startsAt: string }) => void;
}) {
  const [settings, setSettings] = useState<TeamManagerSettings | null>(null);
  const [events, setEvents] = useState<TeamMemberRunEvent[]>([]);
  const [hasMoreEvents, setHasMoreEvents] = useState(false);
  const [olderEvents, setOlderEvents] = useState<TeamMemberRunEvent[]>([]);
  const [olderHasMore, setOlderHasMore] = useState<boolean | null>(null);
  const [olderBusy, setOlderBusy] = useState(false);
  const [olderError, setOlderError] = useState('');
  const [error, setError] = useState('');
  const [loaded, setLoaded] = useState(false);
  const [brief, setBrief] = useState<TeamManagerBrief | null>(null);
  const [briefError, setBriefError] = useState('');
  const [briefBusy, setBriefBusy] = useState(false);
  const [lastActivityRead, setLastActivityRead] = useState(0);
  const [briefActivityRead, setBriefActivityRead] = useState(0);
  const [calendar, setCalendar] = useState<TeamManagerCalendarOutlook | null>(null);
  const [calendarError, setCalendarError] = useState('');
  const [calendarBusy, setCalendarBusy] = useState(false);
  const calendarRequest = useRef(0);
  const briefRequest = useRef(0);
  const activityRead = useRef(0);
  const settingsRevision = useRef<number | null>(null);
  const olderRequest = useRef(0);

  useEffect(() => {
    let active = true;
    let pending = false;
    let readGeneration = 0;
    calendarRequest.current += 1;
    briefRequest.current += 1;
    activityRead.current = 0;
    setLastActivityRead(0); setBriefActivityRead(0);
    settingsRevision.current = null;
    setSettings(null); setEvents([]); setHasMoreEvents(false); setLoaded(false); setError('');
    olderRequest.current += 1; setOlderEvents([]); setOlderHasMore(null); setOlderBusy(false); setOlderError('');
    setBrief(null); setBriefError(''); setBriefBusy(false);
    setCalendar(null); setCalendarError(''); setCalendarBusy(false);
    const clearReviewedFacts = () => {
      ++readGeneration;
      pending = false;
      briefRequest.current += 1;
      calendarRequest.current += 1;
      setSettings(null); setEvents([]); setHasMoreEvents(false); setLoaded(false); setError('');
      olderRequest.current += 1; setOlderEvents([]); setOlderHasMore(null); setOlderBusy(false); setOlderError('');
      setBrief(null); setBriefError(''); setBriefBusy(false);
      setCalendar(null); setCalendarError(''); setCalendarBusy(false);
    };
    const load = async () => {
      if (!active || pending || document.hidden) return;
      pending = true;
      const current = ++readGeneration;
      activityRead.current = current;
      try {
        const [nextSettings, page] = await Promise.all([
          window.studio.teamManagerSettings(workspaceId),
          window.studio.teamMemberRunEvents({ workspaceId, projectId }),
        ]);
        if (active && current === readGeneration) {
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
          calendarRequest.current += 1; setCalendar(null); setCalendarBusy(false);
          briefRequest.current += 1; setBrief(null); setBriefError(''); setBriefBusy(false);
          setSettings(null); setEvents([]); setHasMoreEvents(false); setError(messageOf(reason)); setLoaded(true);
          olderRequest.current += 1; setOlderEvents([]); setOlderHasMore(null); setOlderBusy(false); setOlderError('');
        }
      } finally { if (active && current === readGeneration) pending = false; }
    };
    const changed = (event: Event) => {
      if ((event as CustomEvent<{ workspaceId: string }>).detail?.workspaceId === workspaceId) {
        clearReviewedFacts(); void load();
      }
    };
    const onVisibilityChange = () => { clearReviewedFacts(); if (!document.hidden) void load(); };
    void load();
    const timer = setInterval(() => { void load(); }, 5_000);
    document.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener('branchloom:team-manager-settings-changed', changed);
    return () => { active = false; briefRequest.current += 1; calendarRequest.current += 1;
      olderRequest.current += 1; clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.removeEventListener('branchloom:team-manager-settings-changed', changed); };
  }, [workspaceId, projectId]);

  useEffect(() => {
    if (!isOwner) { briefRequest.current += 1; setBrief(null); setBriefError(''); setBriefBusy(false); }
  }, [isOwner]);

  const shown = visibleTeamManagerActivity(events, settings?.initiative ?? 'attentive');
  const updates = teamManagerUpdates(events, settings?.initiative ?? 'attentive');
  const recentRuns = recentMemberRunCounts(events);
  const cardIds = new Set(visibleCards);
  const currentEvents = new Map(events.map((event) => [event.sequence, event]));
  const briefSourcesChanged = Boolean(brief && lastActivityRead > briefActivityRead &&
    brief.sources.some((source) => {
      const current = currentEvents.get(source.sequence);
      return !current || !sameRunEvent(current, source);
    }));
  const newerBriefActivity = Boolean(brief && !briefSourcesChanged && events.some((event) =>
    Date.parse(event.occurredAt) > Date.parse(brief.observedAt)));
  const loadOlder = async () => {
    const beforeSequence = olderEvents[0]?.sequence ?? events[0]?.sequence;
    if (!beforeSequence || olderBusy || error || document.hidden) return;
    const request = ++olderRequest.current;
    setOlderBusy(true); setOlderError('');
    try {
      const page = await window.studio.teamMemberRunEvents({ workspaceId, projectId, beforeSequence });
      if (request !== olderRequest.current) return;
      // Show one bounded history page at a time; it is not part of the live summary.
      setOlderEvents(page.events);
      setOlderHasMore(page.hasMore);
    } catch (reason) {
      if (request === olderRequest.current) {
        setOlderEvents([]); setOlderHasMore(null); setOlderError(messageOf(reason));
      }
    } finally { if (request === olderRequest.current) setOlderBusy(false); }
  };
  const requestBrief = async () => {
    if (!isOwner || !settings || error || briefBusy) return;
    const request = ++briefRequest.current;
    setBriefBusy(true); setBriefError(''); setBrief(null);
    try { const result = await window.studio.teamManagerBrief({ workspaceId, projectId });
      if (request === briefRequest.current && result.projectId === projectId) {
        setBriefActivityRead(activityRead.current); setBrief(result);
      } }
    catch (reason) { if (request === briefRequest.current) setBriefError(messageOf(reason)); }
    finally { if (request === briefRequest.current) setBriefBusy(false); }
  };
  const requestCalendar = async () => {
    if (!isOwner || !settings) return;
    const request = ++calendarRequest.current;
    setCalendarBusy(true); setCalendarError(''); setCalendar(null);
    try {
      const snapshot = await window.studio.teamCalendarEvents({ workspaceId, projectId });
      if (request === calendarRequest.current) setCalendar(teamManagerCalendarOutlook(snapshot, settings.initiative));
    } catch (reason) { if (request === calendarRequest.current) setCalendarError(messageOf(reason)); }
    finally { if (request === calendarRequest.current) setCalendarBusy(false); }
  };
  return <section className="team-manager-activity" aria-label="Team-Agentenaktivität">
    <div className="team-section-heading"><h3>Agenten im Team</h3><span>Koordinator · letzte 24 Stunden</span></div>
    <p>Bestätigte Zustandswechsel der Mitgliederläufe. Keine Agentengedanken.</p>
    <TeamActiveMemberRuns workspaceId={workspaceId} projectId={projectId} visibleCards={visibleCards}
      initiative={settings?.initiative ?? 'quiet'}
      onOpenCard={onOpenCard} onOpenRun={onOpenRun} />
    {loaded && !error ? <div className="team-member-run-counts" aria-label="Gemeldete Läufe je Mitglied">
      <div className="team-member-run-counts-heading"><strong>Läufe je Mitglied</strong><span>Letzte 24 Stunden · bis zu 100 neueste Ereignisse</span></div>
      {recentRuns.members.length ? <ul>{recentRuns.members.map((member) => <li key={member.actorId}>
        <strong>{member.actorName}</strong>
        <span>{member.runningReported} laufend gemeldet</span>
        <span>{member.succeeded} erfolgreich</span>
        <span>{member.failed} fehlgeschlagen</span>
        {member.other ? <span>{member.other} sonstige Zustände</span> : null}
      </li>)}</ul> : <p>Keine zuordenbaren Mitgliederläufe im abgerufenen Ausschnitt.</p>}
      <p>Quelle: authentifizierte Koordinator-Meldungen. Pro Lauf zählt nur der letzte gemeldete Zustand; „laufend“ ist kein Live-Heartbeat. Keine lokalen CLI-Tokens oder Kosten.</p>
      {hasMoreEvents || recentRuns.unattributed ? <p className="team-member-run-counts-limit">Ausschnitt unvollständig{hasMoreEvents ? ': ältere Meldungen fehlen' : ''}{recentRuns.unattributed ? `${hasMoreEvents ? ';' : ':'} ${recentRuns.unattributed} Lauf${recentRuns.unattributed === 1 ? '' : 'e'} ohne belegbaren Ausführenden nicht gezählt` : ''}.</p> : null}
    </div> : null}
    {isOwner && settings ? <div className="team-manager-calendar">
      <button type="button" className="secondary-button" disabled={calendarBusy || Boolean(error)}
        onClick={() => { void requestCalendar(); }}>
        {calendarBusy ? 'Kalender wird gelesen …' : 'Kalenderausblick abrufen'}
      </button>
      {calendarError ? <p className="inline-error" role="alert">Kalender nicht erreichbar: {calendarError}</p> : null}
      {calendar ? <div className="team-manager-calendar-outlook" role="status">
        <div className="team-manager-brief-heading"><strong>Teamtermine · nächste {calendar.horizonDays} Tage</strong>
          <time dateTime={calendar.observedAt}>{new Date(calendar.observedAt).toLocaleString('de-DE', { dateStyle: 'short', timeStyle: 'short' })}</time></div>
        {calendar.events.length ? <ol>{calendar.events.map((event) => <li key={event.id}>
          {onOpenCalendarEvent ? <button type="button" className="text-button"
            onClick={() => onOpenCalendarEvent({ id: event.id, startsAt: event.startsAt })}>
            {event.kind === 'review' ? 'Review' : 'Meeting'} · {event.title}</button>
            : <span>{event.kind === 'review' ? 'Review' : 'Meeting'} · {event.title}</span>}
          <time dateTime={event.startsAt}>{calendarTime(event.startsAt, event.timeZone)}</time>
        </li>)}</ol> : <p>Keine laufenden oder bevorstehenden Teamtermine in diesem Zeitraum.</p>}
        {calendar.remaining ? <p>Weitere {calendar.remaining} Termine in diesem Zeitraum stehen im Teamkalender.</p> : null}
        {calendar.truncated ? <p>Der Kalenderabruf ist auf 500 Einträge begrenzt; weitere Termine können fehlen.</p> : null}
        <p>Quelle: aktueller Teamkalender. Die Aufmerksamkeitsstufe begrenzt nur diesen Ausblick.</p>
        {onOpenCalendar ? <button type="button" className="text-button" onClick={onOpenCalendar}>Teamkalender öffnen</button> : null}
      </div> : null}
    </div> : null}
    {isOwner && settings?.agentId ? <button type="button" className="secondary-button team-manager-brief-action"
      disabled={briefBusy || Boolean(error)} onClick={() => { void requestBrief(); }}>
      {briefBusy ? 'Manager fasst zusammen …' : briefSourcesChanged || newerBriefActivity
        ? 'Aktivität erneut zusammenfassen' : 'Aktivität zusammenfassen'}
    </button> : null}
    {isOwner && settings && !error && briefError ? <p className="inline-error" role="alert">Zusammenfassung fehlgeschlagen: {briefError}</p> : null}
    {isOwner && settings && !error && briefSourcesChanged ? <p role="status">
      Quellen der letzten Manager-Zusammenfassung haben sich geändert oder sind im aktuellen
      Ereignisausschnitt nicht mehr prüfbar. Bitte erneut zusammenfassen.
    </p> : null}
    {isOwner && settings && !error && brief && !briefSourcesChanged ? <div className="team-manager-brief" role="status">
      <div className="team-manager-brief-heading"><strong>{brief.generated ? 'Manager-Zusammenfassung' : 'Keine neuen Laufereignisse'}</strong>
        <time dateTime={brief.observedAt}>{new Date(brief.observedAt).toLocaleString('de-DE', { dateStyle: 'short', timeStyle: 'short' })}</time></div>
      <p>{brief.summary}</p>
      {newerBriefActivity ? <p>Seit dieser Zusammenfassung wurden weitere bestätigte Laufereignisse
        gemeldet. Für den aktuellen Stand erneut zusammenfassen.</p> : null}
      {brief.generated ? <p className="team-manager-brief-note">AI-Einordnung bestätigter Koordinator-Meldungen; kein Einblick in Gedanken, Dateien oder Testergebnisse.</p> : null}
      {brief.sources.length ? <details><summary>Belege ({brief.sources.length})</summary><ol>{brief.sources.map((source) =>
        <li key={source.sequence}><span>#{source.sequence} · {labels[source.kind]} · {source.actorName}</span>
          {cardIds.has(source.cardId) ? <button type="button" className="text-button" onClick={() => onOpenCard(source.cardId)}>{source.cardTitle}</button>
            : <span>{source.cardTitle}</span>}
          {onOpenRun && cardIds.has(source.cardId) ? <button type="button" className="text-button"
            onClick={() => onOpenRun(source.cardId, source.runId)}>Lauf öffnen</button> : null}
          <time dateTime={source.occurredAt}>{new Date(source.occurredAt).toLocaleString('de-DE', { dateStyle: 'short', timeStyle: 'short' })}</time></li>)}</ol></details> : null}
    </div> : null}
    {error ? <p className="inline-error" role="alert">Aktivität nicht erreichbar: {error}</p> : null}
    {!loaded && !error ? <p role="status">Lade Aktivität …</p> : null}
    {loaded && !error && !updates.length ? <p>Keine fälligen Laufmeldungen für diese Aufmerksamkeitsstufe.</p> : null}
    {updates.length ? <ol className="team-manager-update-list">{updates.map((update) => <li key={update.id}
      data-event-kind={update.sources.at(-1)?.kind}>
      <span className="team-manager-activity-kind">{update.text}</span>
      <span>{update.actorName}</span>
      {cardIds.has(update.cardId) ? <button type="button" className="text-button" onClick={() => onOpenCard(update.cardId)}>{update.cardTitle}</button>
        : <span>{update.cardTitle}</span>}
      {onOpenRun && cardIds.has(update.cardId) && update.sources[0] ? <button type="button" className="text-button"
        onClick={() => onOpenRun(update.cardId, update.sources[0]!.runId)}>Lauf öffnen</button> : null}
      <time dateTime={update.occurredAt}>{new Date(update.occurredAt).toLocaleString('de-DE', { dateStyle: 'short', timeStyle: 'short' })}</time>
      <small>Quelle {update.sources.map((source) => `#${source.sequence}`).join(', ')}</small>
    </li>)}</ol> : null}
    {shown.length ? <details className="team-manager-event-details"><summary>Bestätigte Einzelereignisse ({shown.length})</summary><ol>{shown.map((event) => <li key={event.sequence}>
      <span className="team-manager-activity-kind">{labels[event.kind]}</span>
      <span>{event.actorName}</span>
      {cardIds.has(event.cardId) ? <button type="button" className="text-button" onClick={() => onOpenCard(event.cardId)}>{event.cardTitle}</button>
        : <span>{event.cardTitle}</span>}
      {onOpenRun && cardIds.has(event.cardId) ? <button type="button" className="text-button"
        onClick={() => onOpenRun(event.cardId, event.runId)}>Lauf öffnen</button> : null}
      <time dateTime={event.occurredAt}>{new Date(event.occurredAt).toLocaleString('de-DE', { dateStyle: 'short', timeStyle: 'short' })}</time>
    </li>)}</ol></details> : null}
    {loaded && !error && (hasMoreEvents || olderEvents.length > 0) ? <section className="team-manager-event-history" aria-label="Ältere Laufereignisse">
      <h4>Ältere Laufereignisse</h4>
      <p>Historischer Koordinator-Ausschnitt; diese Einträge zählen nicht als aktuelle Live-Aktivität oder vollständige 24-Stunden-Bilanz.</p>
      {olderEvents.length ? <ol>{olderEvents.map((event) => <li key={event.sequence}>
        <span>#{event.sequence} · {labels[event.kind]} · {event.actorName}</span>
        {cardIds.has(event.cardId) ? <button type="button" className="text-button" onClick={() => onOpenCard(event.cardId)}>{event.cardTitle}</button>
          : <span>{event.cardTitle}</span>}
        {onOpenRun && cardIds.has(event.cardId) ? <button type="button" className="text-button"
          onClick={() => onOpenRun(event.cardId, event.runId)}>Lauf öffnen</button> : null}
        <time dateTime={event.occurredAt}>{new Date(event.occurredAt).toLocaleString('de-DE', { dateStyle: 'short', timeStyle: 'short' })}</time>
      </li>)}</ol> : null}
      {(olderHasMore ?? hasMoreEvents) && (olderEvents[0] ?? events[0]) ? <button type="button" className="secondary-button" disabled={olderBusy}
        onClick={() => { void loadOlder(); }}>{olderBusy ? 'Historie wird gelesen …' : 'Ältere Ereignisse laden'}</button> : null}
      {olderError ? <p className="inline-error" role="alert">Historie nicht erreichbar: {olderError}</p> : null}
    </section> : null}
  </section>;
}
