import { useEffect, useState } from 'react';
import type { TeamManagerSettings } from '../../main/team-manager-settings';
import type { TeamManagerBrief } from '../../main/team-manager-brief';
import type { TeamMemberRunEvent } from '../../main/team-workspace';
import { visibleTeamManagerActivity } from '../team-manager-activity';
import { teamManagerUpdates } from '../team-manager-updates';

const labels: Record<TeamMemberRunEvent['kind'], string> = {
  reserved: 'Lauf reserviert', dispatching: 'Start übergeben', running: 'Lauf gemeldet',
  succeeded: 'Erfolg gemeldet', failed: 'Fehler gemeldet', cancelled: 'Abbruch gemeldet',
  expired: 'Reservierung abgelaufen', stop_requested: 'Stopp angefordert',
  owner_resolved: 'Vom Owner geklärt',
};
const messageOf = (reason: unknown) => reason instanceof Error ? reason.message : String(reason);

/** Coordinator facts stay visible beside an explicitly requested, cited model interpretation. */
export function TeamManagerActivity({ workspaceId, projectId, visibleCards, isOwner, onOpenCard }: {
  workspaceId: string; projectId: string; visibleCards: string[]; isOwner: boolean;
  onOpenCard: (cardId: string) => void;
}) {
  const [settings, setSettings] = useState<TeamManagerSettings | null>(null);
  const [events, setEvents] = useState<TeamMemberRunEvent[]>([]);
  const [error, setError] = useState('');
  const [loaded, setLoaded] = useState(false);
  const [brief, setBrief] = useState<TeamManagerBrief | null>(null);
  const [briefError, setBriefError] = useState('');
  const [briefBusy, setBriefBusy] = useState(false);

  useEffect(() => {
    let active = true;
    let pending = false;
    setSettings(null); setEvents([]); setLoaded(false); setError('');
    const load = async () => {
      if (!active || pending || document.hidden) return;
      pending = true;
      try {
        const [nextSettings, page] = await Promise.all([
          window.studio.teamManagerSettings(workspaceId),
          window.studio.teamMemberRunEvents({ workspaceId, projectId }),
        ]);
        if (active) { setSettings(nextSettings); setEvents(page.events); setError(''); setLoaded(true); }
      } catch (reason) {
        if (active) { setSettings(null); setEvents([]); setError(messageOf(reason)); setLoaded(true); }
      } finally { pending = false; }
    };
    const changed = (event: Event) => {
      if ((event as CustomEvent<{ workspaceId: string }>).detail?.workspaceId === workspaceId) {
        setBrief(null); void load();
      }
    };
    void load();
    const timer = setInterval(() => { void load(); }, 5_000);
    document.addEventListener('visibilitychange', load);
    window.addEventListener('branchloom:team-manager-settings-changed', changed);
    return () => { active = false; clearInterval(timer); document.removeEventListener('visibilitychange', load);
      window.removeEventListener('branchloom:team-manager-settings-changed', changed); };
  }, [workspaceId, projectId]);

  const shown = visibleTeamManagerActivity(events, settings?.initiative ?? 'attentive');
  const updates = teamManagerUpdates(events, settings?.initiative ?? 'attentive');
  const cardIds = new Set(visibleCards);
  const requestBrief = async () => {
    setBriefBusy(true); setBriefError(''); setBrief(null);
    try { setBrief(await window.studio.teamManagerBrief({ workspaceId, projectId })); }
    catch (reason) { setBriefError(messageOf(reason)); }
    finally { setBriefBusy(false); }
  };
  return <section className="team-manager-activity" aria-label="Team-Agentenaktivität">
    <div className="team-section-heading"><h3>Agenten im Team</h3><span>Koordinator · letzte 24 Stunden</span></div>
    <p>Bestätigte Zustandswechsel der Mitgliederläufe. Keine Agentengedanken.</p>
    {isOwner && settings?.agentId ? <button type="button" className="secondary-button team-manager-brief-action"
      disabled={briefBusy || Boolean(error)} onClick={() => { void requestBrief(); }}>
      {briefBusy ? 'Manager fasst zusammen …' : 'Aktivität zusammenfassen'}
    </button> : null}
    {briefError ? <p className="inline-error" role="alert">Zusammenfassung fehlgeschlagen: {briefError}</p> : null}
    {brief ? <div className="team-manager-brief" role="status">
      <div className="team-manager-brief-heading"><strong>{brief.generated ? 'Manager-Zusammenfassung' : 'Keine neuen Laufereignisse'}</strong>
        <time dateTime={brief.observedAt}>{new Date(brief.observedAt).toLocaleString('de-DE', { dateStyle: 'short', timeStyle: 'short' })}</time></div>
      <p>{brief.summary}</p>
      {brief.generated ? <p className="team-manager-brief-note">AI-Einordnung bestätigter Koordinator-Meldungen; kein Einblick in Gedanken, Dateien oder Testergebnisse.</p> : null}
      {brief.sources.length ? <details><summary>Belege ({brief.sources.length})</summary><ol>{brief.sources.map((source) =>
        <li key={source.sequence}><span>#{source.sequence} · {labels[source.kind]} · {source.actorName}</span>
          {cardIds.has(source.cardId) ? <button type="button" className="text-button" onClick={() => onOpenCard(source.cardId)}>{source.cardTitle}</button>
            : <span>{source.cardTitle}</span>}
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
      <time dateTime={update.occurredAt}>{new Date(update.occurredAt).toLocaleString('de-DE', { dateStyle: 'short', timeStyle: 'short' })}</time>
      <small>Quelle {update.sources.map((source) => `#${source.sequence}`).join(', ')}</small>
    </li>)}</ol> : null}
    {shown.length ? <details className="team-manager-event-details"><summary>Bestätigte Einzelereignisse ({shown.length})</summary><ol>{shown.map((event) => <li key={event.sequence}>
      <span className="team-manager-activity-kind">{labels[event.kind]}</span>
      <span>{event.actorName}</span>
      {cardIds.has(event.cardId) ? <button type="button" className="text-button" onClick={() => onOpenCard(event.cardId)}>{event.cardTitle}</button>
        : <span>{event.cardTitle}</span>}
      <time dateTime={event.occurredAt}>{new Date(event.occurredAt).toLocaleString('de-DE', { dateStyle: 'short', timeStyle: 'short' })}</time>
    </li>)}</ol></details> : null}
  </section>;
}
