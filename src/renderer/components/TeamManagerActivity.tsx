import { useEffect, useState } from 'react';
import type { TeamManagerSettings } from '../../main/team-manager-settings';
import type { TeamMemberRunEvent } from '../../main/team-workspace';
import { visibleTeamManagerActivity } from '../team-manager-activity';

const labels: Record<TeamMemberRunEvent['kind'], string> = {
  reserved: 'Lauf reserviert', dispatching: 'Start übergeben', running: 'Lauf gemeldet',
  succeeded: 'Erfolg gemeldet', failed: 'Fehler gemeldet', cancelled: 'Abbruch gemeldet',
  expired: 'Reservierung abgelaufen', stop_requested: 'Stopp angefordert',
  owner_resolved: 'Vom Owner geklärt',
};
const messageOf = (reason: unknown) => reason instanceof Error ? reason.message : String(reason);

/** Read-only view of coordinator facts; no model answer or inferred progress. */
export function TeamManagerActivity({ workspaceId, projectId, visibleCards, onOpenCard }: {
  workspaceId: string; projectId: string; visibleCards: string[]; onOpenCard: (cardId: string) => void;
}) {
  const [settings, setSettings] = useState<TeamManagerSettings | null>(null);
  const [events, setEvents] = useState<TeamMemberRunEvent[]>([]);
  const [error, setError] = useState('');
  const [loaded, setLoaded] = useState(false);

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
      if ((event as CustomEvent<{ workspaceId: string }>).detail?.workspaceId === workspaceId) void load();
    };
    void load();
    const timer = setInterval(() => { void load(); }, 5_000);
    document.addEventListener('visibilitychange', load);
    window.addEventListener('branchloom:team-manager-settings-changed', changed);
    return () => { active = false; clearInterval(timer); document.removeEventListener('visibilitychange', load);
      window.removeEventListener('branchloom:team-manager-settings-changed', changed); };
  }, [workspaceId, projectId]);

  const shown = visibleTeamManagerActivity(events, settings?.initiative ?? 'attentive');
  const cardIds = new Set(visibleCards);
  return <section className="team-manager-activity" aria-label="Team-Agentenaktivität">
    <div className="team-section-heading"><h3>Agenten im Team</h3><span>Koordinator · letzte 24 Stunden</span></div>
    <p>Bestätigte Zustandswechsel der Mitgliederläufe. Keine Agentengedanken oder generierten Manager-Antworten.</p>
    {error ? <p className="inline-error" role="alert">Aktivität nicht erreichbar: {error}</p> : null}
    {!loaded && !error ? <p role="status">Lade Aktivität …</p> : null}
    {loaded && !error && !shown.length ? <p>Keine passenden Meldungen für diese Aufmerksamkeitsstufe.</p> : null}
    {shown.length ? <ol>{shown.map((event) => <li key={event.sequence}>
      <span className="team-manager-activity-kind">{labels[event.kind]}</span>
      <span>{event.actorName}</span>
      {cardIds.has(event.cardId) ? <button type="button" className="text-button" onClick={() => onOpenCard(event.cardId)}>{event.cardTitle}</button>
        : <span>{event.cardTitle}</span>}
      <time dateTime={event.occurredAt}>{new Date(event.occurredAt).toLocaleString('de-DE', { dateStyle: 'short', timeStyle: 'short' })}</time>
    </li>)}</ol> : null}
  </section>;
}
