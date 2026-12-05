import { useEffect, useState } from 'react';
import type { TeamMemberRunEvent } from '../../main/team-workspace';
import type { TeamManagerInitiative } from '../../main/team-manager-settings';
import { teamManagerUpdates } from '../team-manager-updates';

/** Read-only coordinator facts in the selected card topic; no agent log or synthetic chat message. */
export function TeamCardRunUpdates({ workspaceId, projectId, cardId, active }: {
  workspaceId: string; projectId: string; cardId: string; active: boolean;
}) {
  const [events, setEvents] = useState<TeamMemberRunEvent[]>([]);
  const [initiative, setInitiative] = useState<TeamManagerInitiative>('attentive');
  const [error, setError] = useState(false);

  useEffect(() => {
    let current = true;
    let pending = false;
    setEvents([]); setError(false);
    const load = async () => {
      if (!current || !active || pending || document.hidden) return;
      pending = true;
      try {
        const [settings, page] = await Promise.all([
          window.studio.teamManagerSettings(workspaceId),
          window.studio.teamMemberRunEvents({ workspaceId, projectId }),
        ]);
        if (current) { setInitiative(settings.initiative); setEvents(page.events); setError(false); }
      } catch {
        // A revoked member must never keep seeing previously fetched run facts.
        if (current) { setEvents([]); setError(true); }
      } finally { pending = false; }
    };
    void load();
    const timer = setInterval(() => { void load(); }, 5_000);
    document.addEventListener('visibilitychange', load);
    return () => { current = false; clearInterval(timer); document.removeEventListener('visibilitychange', load); };
  }, [workspaceId, projectId, cardId, active]);

  const updates = teamManagerUpdates(events.filter((event) => event.projectId === projectId &&
    event.cardId === cardId), initiative).slice(0, 3);
  if (!updates.length && !error) return null;
  return <section className="team-discussion-run-updates" aria-label="Bestätigte Agentenlauf-Meldungen">
    <div className="team-discussion-run-heading"><strong>Agentenläufe</strong><span>Bestätigte Meldungen</span></div>
    {error ? <p role="status">Laufmeldungen derzeit nicht erreichbar.</p> : null}
    {updates.length ? <ol>{updates.map((update) => <li key={update.id}>
      <span className="team-discussion-run-mark" data-kind={update.kind} aria-hidden="true" />
      <span><strong>{update.text}</strong> · {update.actorName}</span>
      <time dateTime={update.occurredAt}>{new Date(update.occurredAt).toLocaleString('de-DE',
        { dateStyle: 'short', timeStyle: 'short' })}</time>
      <small>Quelle {update.sources.map((source) => `#${source.sequence}`).join(', ')}</small>
    </li>)}</ol> : null}
  </section>;
}
