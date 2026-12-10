import { useEffect, useRef, useState } from 'react';
import type { TeamMemberRunEvent, TeamRunSystemMessage } from '../../main/team-workspace';
import type { TeamManagerInitiative } from '../../main/team-manager-settings';
import { teamManagerUpdates } from '../team-manager-updates';

/** Read-only coordinator facts in the selected card topic; no agent log or synthetic chat message. */
export function TeamCardRunUpdates({ workspaceId, projectId, cardId, active }: {
  workspaceId: string; projectId: string; cardId: string; active: boolean;
}) {
  const [events, setEvents] = useState<TeamMemberRunEvent[]>([]);
  const [systemMessages, setSystemMessages] = useState<TeamRunSystemMessage[]>([]);
  const [initiative, setInitiative] = useState<TeamManagerInitiative>('attentive');
  const [error, setError] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [observedAt, setObservedAt] = useState<string | null>(null);
  const [visibleCount, setVisibleCount] = useState(3);
  const [loadingMore, setLoadingMore] = useState(false);
  const [historical, setHistorical] = useState(false);
  const [refreshKey, setRefreshKey] = useState(0);
  const scopeRef = useRef(0);
  const readEpochRef = useRef(0);
  const pendingRef = useRef(false);
  const historicalRef = useRef(false);

  useEffect(() => {
    const scope = ++scopeRef.current;
    ++readEpochRef.current;
    let requestToken = 0;
    pendingRef.current = false;
    historicalRef.current = false;
    setEvents([]); setSystemMessages([]); setError(false); setHasMore(false); setObservedAt(null);
    setVisibleCount(3); setLoadingMore(false); setHistorical(false);
    const load = async () => {
      if (scope !== scopeRef.current || !active || pendingRef.current || historicalRef.current || document.hidden) return;
      pendingRef.current = true;
      const token = ++requestToken;
      try {
        const [settings, page] = await Promise.all([
          window.studio.teamManagerSettings(workspaceId),
          window.studio.teamCardRunEvents({ workspaceId, projectId, cardId }),
        ]);
        if (scope === scopeRef.current && token === requestToken) {
          setInitiative(settings.initiative); setEvents(page.events);
          setSystemMessages(page.systemMessages ?? []); setHasMore(page.hasMore);
          setObservedAt(page.observedAt); setError(false);
        }
      } catch {
        // A revoked member must never keep seeing previously fetched run facts.
        if (scope === scopeRef.current && token === requestToken) {
          setEvents([]); setSystemMessages([]); setHasMore(false); setObservedAt(null); setError(true);
        }
      } finally { if (scope === scopeRef.current && token === requestToken) pendingRef.current = false; }
    };
    void load();
    const timer = setInterval(() => { void load(); }, 5_000);
    const onVisibilityChange = () => {
      if (document.hidden) return;
      // Recheck access before showing a feed fetched while the view was away.
      ++requestToken; ++readEpochRef.current; pendingRef.current = false; historicalRef.current = false;
      setEvents([]); setSystemMessages([]); setHasMore(false); setObservedAt(null); setHistorical(false); setVisibleCount(3);
      setLoadingMore(false);
      void load();
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      if (scope === scopeRef.current) ++scopeRef.current;
      clearInterval(timer); document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [workspaceId, projectId, cardId, active, refreshKey]);

  const postedSequences = new Set(systemMessages.map((message) => message.sourceSequence));
  const allUpdates = teamManagerUpdates(events, initiative, Date.now(),
    { maxAgeMs: Infinity, limit: Infinity }).filter((update) =>
    !update.sources.some((source) => postedSequences.has(source.sequence)));
  const updates = allUpdates.slice(0, visibleCount);
  const visibleMessages = systemMessages.slice(-visibleCount).reverse();
  const canReveal = allUpdates.length > visibleCount || systemMessages.length > visibleCount;
  const loadOlder = async () => {
    if (!active || !hasMore || !events.length || pendingRef.current) return;
    const scope = scopeRef.current;
    const readEpoch = readEpochRef.current;
    pendingRef.current = true;
    historicalRef.current = true;
    setLoadingMore(true);
    try {
      const page = await window.studio.teamCardRunEvents({ workspaceId, projectId, cardId,
        beforeSequence: events[0]!.sequence });
      if (scope !== scopeRef.current || readEpoch !== readEpochRef.current) return;
      setEvents((current) => [...page.events, ...current]);
      setSystemMessages((current) => [...(page.systemMessages ?? []), ...current]);
      setHasMore(page.hasMore); setObservedAt(page.observedAt); setError(false);
      setHistorical(true); setVisibleCount((count) => count + 3);
    } catch {
      if (scope === scopeRef.current && readEpoch === readEpochRef.current) {
        setEvents([]); setSystemMessages([]); setHasMore(false); setObservedAt(null); setError(true);
      }
    } finally {
      if (scope === scopeRef.current && readEpoch === readEpochRef.current) {
        pendingRef.current = false; setLoadingMore(false);
      }
    }
  };

  if (!updates.length && !visibleMessages.length && !error && !hasMore) return null;
  return <section className="team-discussion-run-updates" aria-label="Bestätigte Agentenlauf-Meldungen">
    <div className="team-discussion-run-heading"><strong>Agentenläufe</strong><span>Bestätigte Koordinator-Meldungen</span></div>
    {observedAt ? <p>Zuletzt abgerufen <time dateTime={observedAt}>{new Date(observedAt).toLocaleString('de-DE',
      { dateStyle: 'short', timeStyle: 'short' })}</time> · kein Live-Prozessbeleg.</p> : null}
    {error ? <p role="status">Laufmeldungen derzeit nicht erreichbar.</p> : null}
    {visibleMessages.length ? <ol aria-label="Gespeicherte Systemmeldungen">{visibleMessages.map((message) => <li
      key={`system:${message.sourceSequence}`}>
      <span className="team-discussion-run-mark" data-kind="attention" aria-hidden="true" />
      <span><strong>Koordinator · Systemmeldung</strong> — {message.body} · {message.actorName}</span>
      <time dateTime={message.createdAt}>{new Date(message.createdAt).toLocaleString('de-DE',
        { dateStyle: 'short', timeStyle: 'short' })}</time>
      <small>Lauf {message.runId.slice(0, 8)} · Quelle #{message.sourceSequence}</small>
    </li>)}</ol> : null}
    {updates.length ? <ol>{updates.map((update) => <li key={update.id}>
      <span className="team-discussion-run-mark" data-kind={update.kind} aria-hidden="true" />
      <span><strong>{update.text}</strong> · {update.actorName}</span>
      <time dateTime={update.occurredAt}>{new Date(update.occurredAt).toLocaleString('de-DE',
        { dateStyle: 'short', timeStyle: 'short' })}</time>
      <small>Quelle {update.sources.map((source) => `#${source.sequence}`).join(', ')}</small>
    </li>)}</ol> : null}
    {canReveal || hasMore ? <button type="button" className="team-discussion-run-more"
      disabled={loadingMore} onClick={() => { if (canReveal) setVisibleCount((count) => count + 3);
        else void loadOlder(); }}>{loadingMore ? 'Lädt…' : 'Ältere Meldungen anzeigen'}</button> : null}
    {historical ? <button type="button" className="team-discussion-run-more"
      onClick={() => setRefreshKey((key) => key + 1)}>Neueste Meldungen laden</button> : null}
    {error ? <button type="button" className="team-discussion-run-more"
      onClick={() => setRefreshKey((key) => key + 1)}>Erneut laden</button> : null}
    {hasMore ? <p>Weitere ältere Kartenereignisse sind abrufbar.</p> : null}
  </section>;
}
