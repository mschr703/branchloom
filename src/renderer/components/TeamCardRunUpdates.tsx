import { useEffect, useRef, useState } from 'react';
import type { TeamMemberRunCheckpoint, TeamMemberRunEvent, TeamRunSystemMessage } from '../../main/team-workspace';
import type { TeamManagerInitiative } from '../../main/team-manager-settings';
import { teamManagerUpdates } from '../team-manager-updates';
import { TeamRunSupplement } from './TeamRunSupplement';
import { useTeamRunText, type TeamRunPhrase } from './team-run-phrases-language';

const RUN_EVENT_TEXT = {
  reserved: 'Lauf für diese Karte reserviert.',
  dispatching: 'Koordinator hat die Übergabe an das Mitgliedsgerät begonnen.',
  running: 'Mitgliedsgerät hat den Lauf als gestartet bestätigt.',
  succeeded: 'Mitgliedsgerät hat den Lauf als erfolgreich gemeldet.',
  failed: 'Mitgliedsgerät hat den Lauf als fehlgeschlagen gemeldet.',
  cancelled: 'Mitgliedsgerät hat den Lauf als abgebrochen gemeldet.',
  expired: 'Reservierung ist abgelaufen.',
  stop_requested: 'Stopp wurde angefordert.',
  owner_resolved: 'Projektleitung hat den Lauf aufgelöst.',
} as const satisfies Record<TeamMemberRunEvent['kind'], TeamRunPhrase>;

/** Read-only coordinator facts in the selected card topic; no agent log or synthetic chat message. */
export function TeamCardRunUpdates({ workspaceId, projectId, expectedMemberId, cardId, active, focusRun }: {
  workspaceId: string; projectId: string; expectedMemberId: string; cardId: string; active: boolean;
  focusRun?: { runId: string; token: number } | null;
}) {
  const t = useTeamRunText();
  const [events, setEvents] = useState<TeamMemberRunEvent[]>([]);
  const [systemMessages, setSystemMessages] = useState<TeamRunSystemMessage[]>([]);
  const [checkpoints, setCheckpoints] = useState<TeamMemberRunCheckpoint[]>([]);
  const [checkpointsTruncated, setCheckpointsTruncated] = useState(false);
  const [initiative, setInitiative] = useState<TeamManagerInitiative>('attentive');
  const [error, setError] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [observedAt, setObservedAt] = useState<string | null>(null);
  const [visibleCount, setVisibleCount] = useState(3);
  const [loadingMore, setLoadingMore] = useState(false);
  const [historical, setHistorical] = useState(false);
  const [refreshKey, setRefreshKey] = useState(0);
  const [selectedRunId, setSelectedRunId] = useState<string | null>(null);
  const [loadedRunId, setLoadedRunId] = useState<string | null>(null);
  const [historyRead, setHistoryRead] = useState(0);
  const scopeRef = useRef(0);
  const readEpochRef = useRef(0);
  const pendingRef = useRef(false);
  const historicalRef = useRef(false);

  useEffect(() => { setSelectedRunId(null); }, [workspaceId, projectId, expectedMemberId, cardId]);
  useEffect(() => { setSelectedRunId(focusRun?.runId ?? null); setVisibleCount(3); }, [focusRun?.token, focusRun?.runId]);

  useEffect(() => {
    const scope = ++scopeRef.current;
    ++readEpochRef.current;
    let requestToken = 0;
    pendingRef.current = false;
    historicalRef.current = false;
    setEvents([]); setSystemMessages([]); setCheckpoints([]); setCheckpointsTruncated(false);
    setError(false); setHasMore(false); setObservedAt(null);
    setVisibleCount(3); setLoadingMore(false); setHistorical(false);
    const load = async () => {
      if (scope !== scopeRef.current || !active || pendingRef.current || historicalRef.current || document.hidden) return;
      pendingRef.current = true;
      const token = ++requestToken;
      try {
        const [settings, page] = await Promise.all([
          window.studio.teamManagerSettings(workspaceId, expectedMemberId),
          window.studio.teamCardRunEvents({ workspaceId, projectId, expectedMemberId, cardId,
            ...(selectedRunId ? { runId: selectedRunId } : {}) }),
        ]);
        if (scope === scopeRef.current && token === requestToken) {
          setInitiative(settings.initiative); setEvents(page.events);
          setLoadedRunId(selectedRunId);
          setSystemMessages(page.systemMessages ?? []); setHasMore(page.hasMore);
          setCheckpoints(page.checkpoints ?? []); setCheckpointsTruncated(page.checkpointsTruncated ?? false);
          setObservedAt(page.observedAt); setError(false);
        }
      } catch {
        // A revoked member must never keep seeing previously fetched run facts.
        if (scope === scopeRef.current && token === requestToken) {
          setEvents([]); setSystemMessages([]); setCheckpoints([]); setCheckpointsTruncated(false);
          setHasMore(false); setObservedAt(null); setError(true);
        }
      } finally { if (scope === scopeRef.current && token === requestToken) pendingRef.current = false; }
    };
    void load();
    const timer = setInterval(() => {
      // Older pages stop polling events, but a visible supplement still needs its separate authorization.
      if (active && selectedRunId && !document.hidden) setHistoryRead(current => current + 1);
      void load();
    }, 5_000);
    const onVisibilityChange = () => {
      if (document.hidden) return;
      // Recheck access before showing a feed fetched while the view was away.
      ++requestToken; ++readEpochRef.current; pendingRef.current = false; historicalRef.current = false;
      setEvents([]); setSystemMessages([]); setCheckpoints([]); setCheckpointsTruncated(false);
      setHasMore(false); setObservedAt(null); setHistorical(false); setVisibleCount(3);
      setLoadingMore(false);
      void load();
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      if (scope === scopeRef.current) ++scopeRef.current;
      clearInterval(timer); document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [workspaceId, projectId, expectedMemberId, cardId, active, refreshKey, selectedRunId]);

  const displayEvents = loadedRunId === selectedRunId ? events : [];
  const displayMessages = loadedRunId === selectedRunId ? systemMessages : [];
  const displayCheckpoints = selectedRunId && loadedRunId === selectedRunId ? checkpoints : [];
  const latestCheckpoint = displayCheckpoints[0];
  const displayHasMore = loadedRunId === selectedRunId && hasMore;
  const postedSequences = new Set(displayMessages.map((message) => message.sourceSequence));
  const allUpdates = teamManagerUpdates(displayEvents, initiative, Date.now(),
    { maxAgeMs: Infinity, limit: Infinity }).filter((update) =>
    !update.sources.some((source) => postedSequences.has(source.sequence)));
  const updates = allUpdates.slice(0, visibleCount);
  const visibleMessages = displayMessages.slice(-visibleCount).reverse();
  const canReveal = allUpdates.length > visibleCount || displayMessages.length > visibleCount;
  const loadOlder = async () => {
    if (!active || !displayHasMore || !displayEvents.length || pendingRef.current) return;
    const scope = scopeRef.current;
    const readEpoch = readEpochRef.current;
    pendingRef.current = true;
    historicalRef.current = true;
    setLoadingMore(true);
    try {
      const page = await window.studio.teamCardRunEvents({ workspaceId, projectId, expectedMemberId, cardId,
        beforeSequence: displayEvents[0]!.sequence, ...(selectedRunId ? { runId: selectedRunId } : {}) });
      if (scope !== scopeRef.current || readEpoch !== readEpochRef.current) return;
      setEvents((current) => [...page.events, ...current]);
      setSystemMessages((current) => [...(page.systemMessages ?? []), ...current]);
      setHasMore(page.hasMore); setObservedAt(page.observedAt); setError(false);
      setHistorical(true); setVisibleCount((count) => count + 3);
    } catch {
      if (scope === scopeRef.current && readEpoch === readEpochRef.current) {
        setEvents([]); setSystemMessages([]); setCheckpoints([]); setCheckpointsTruncated(false);
        setHasMore(false); setObservedAt(null); setError(true);
      }
    } finally {
      if (scope === scopeRef.current && readEpoch === readEpochRef.current) {
        pendingRef.current = false; setLoadingMore(false);
      }
    }
  };

  if (!selectedRunId && !updates.length && !visibleMessages.length && !error && !displayHasMore) return null;
  return <section className="team-discussion-run-updates" aria-label={t('Bestätigte Agentenlauf-Meldungen')}>
    <div className="team-discussion-run-heading"><strong>{selectedRunId ? t('Lauf {0}', selectedRunId.slice(0, 8)) : t('Agentenläufe')}</strong>
      <span>{t('Bestätigte Koordinator-Meldungen')}</span></div>
    {selectedRunId ? <button type="button" className="team-discussion-run-more"
      onClick={() => setSelectedRunId(null)}>{t('Zur Kartenübersicht')}</button> : null}
    {observedAt ? <p>{t.rich('Zuletzt abgerufen {0}', <time dateTime={observedAt}>{t.date(observedAt, { dateStyle: 'short', timeStyle: 'short' })}</time>)} · {t('kein Live-Prozessbeleg.')}</p> : null}
    {error ? <p role="status">{t('Laufmeldungen derzeit nicht erreichbar.')}</p> : null}
    {active && selectedRunId && !error && loadedRunId === selectedRunId && displayEvents.length > 0 &&
      <TeamRunSupplement workspaceId={workspaceId} projectId={projectId} expectedMemberId={expectedMemberId}
        cardId={cardId} historyRunId={selectedRunId} historyRead={historyRead} />}
    {selectedRunId && !error && loadedRunId === selectedRunId && !displayEvents.length ?
      <p>{t('Für diesen Lauf liegen keine Ereignisse vor.')}</p> : null}
    {selectedRunId ? <ol aria-label={t('Quellereignisse dieses Laufs')}>{displayEvents.slice(-visibleCount).reverse().map((event) => <li
      key={`event:${event.sequence}`}>
      <span className="team-discussion-run-mark" data-kind={['failed', 'stop_requested', 'expired'].includes(event.kind)
        ? 'attention' : 'routine'} aria-hidden="true" />
      <span><strong>{t.message(displayMessages.find((message) => message.sourceSequence === event.sequence)?.body ?? RUN_EVENT_TEXT[event.kind])}</strong>
        {' · '}{event.actorName}</span>
      <time dateTime={event.occurredAt}>{t.date(event.occurredAt, { dateStyle: 'short', timeStyle: 'short' })}</time>
      <small>{t('Quelle #{0}', event.sequence)} · {event.kind}</small>
    </li>)}</ol> : null}
    {latestCheckpoint ? <p className="team-discussion-run-latest-checkpoint">
      <strong>{t('Neuester Gerätebericht')}</strong> · {latestCheckpoint.actorName} · {t.rich('gemeldet {0}', <time dateTime={latestCheckpoint.reportedAt}>
        {t.date(latestCheckpoint.reportedAt, { dateStyle: 'short', timeStyle: 'short' })}
      </time>)} · {t('Quelle G#{0}. Kein unabhängiger Prozess- oder Fortschrittsbeleg.', latestCheckpoint.sourceId)}
    </p> : null}
    {selectedRunId && displayCheckpoints.length ? <details className="team-discussion-run-checkpoints">
      <summary>{t('Gespeicherte Gerätemeldungen dieses Laufs ({0})', `${displayCheckpoints.length}${checkpointsTruncated ? '+' : ''}`)}</summary>
      <p>{t('Nur empfangene Geräteberichte aus höchstens 30 Tagen. Keine unabhängige Prüfung des Prozesses oder seines Fortschritts.')}</p>
      <ol aria-label={t('Gerätequellen dieses Laufs')}>{displayCheckpoints.map((checkpoint) => <li key={checkpoint.sourceId}>
        <span className="team-discussion-run-mark" aria-hidden="true" />
        <span><strong>{t('Gerät meldete lokalen Lauf')}</strong> · {checkpoint.actorName}</span>
        <time dateTime={checkpoint.reportedAt}>{t.date(checkpoint.reportedAt, { dateStyle: 'short', timeStyle: 'short' })}</time>
        <small>{t('Quelle G#{0}', checkpoint.sourceId)}</small>
      </li>)}</ol>
      {checkpointsTruncated ? <p>{t('Weitere ältere Gerätemeldungen dieses Laufs sind in diesem Ausschnitt nicht enthalten.')}</p> : null}
    </details> : null}
    {!selectedRunId && visibleMessages.length ? <ol aria-label={t('Gespeicherte Systemmeldungen')}>{visibleMessages.map((message) => <li
      key={`system:${message.sourceSequence}`}>
      <span className="team-discussion-run-mark" data-kind="attention" aria-hidden="true" />
      <span><strong>{t('Koordinator')} · {t('Systemmeldung')}</strong> — {t.message(message.body)} · {message.actorName}</span>
      <time dateTime={message.createdAt}>{t.date(message.createdAt, { dateStyle: 'short', timeStyle: 'short' })}</time>
      <small>{t('Lauf {0}', message.runId.slice(0, 8))} · {t('Quelle #{0}', message.sourceSequence)} · <button type="button"
        className="team-discussion-run-link" onClick={() => setSelectedRunId(message.runId)}>{t('Lauf öffnen')}</button></small>
    </li>)}</ol> : null}
    {!selectedRunId && updates.length ? <ol>{updates.map((update) => <li key={update.id}>
      <span className="team-discussion-run-mark" data-kind={update.kind} aria-hidden="true" />
      <span><strong>{t.message(update.text)}</strong> · {update.actorName}</span>
      <time dateTime={update.occurredAt}>{t.date(update.occurredAt, { dateStyle: 'short', timeStyle: 'short' })}</time>
      <small>{t('Quelle {0}', update.sources.map((source) => `#${source.sequence}`).join(', '))}
        {update.sources.every((source) => source.runId === update.sources[0]?.runId) ? <> · <button type="button"
          className="team-discussion-run-link" onClick={() => setSelectedRunId(update.sources[0]!.runId)}>{t('Lauf öffnen')}</button></> : null}</small>
    </li>)}</ol> : null}
    {(selectedRunId ? displayEvents.length > visibleCount : canReveal) || displayHasMore ? <button type="button" className="team-discussion-run-more"
      disabled={loadingMore} onClick={() => { if (selectedRunId ? displayEvents.length > visibleCount : canReveal)
        setVisibleCount((count) => count + 3);
        else void loadOlder(); }}>{loadingMore ? t('Lädt…') : t('Ältere Meldungen anzeigen')}</button> : null}
    {historical ? <button type="button" className="team-discussion-run-more"
      onClick={() => setRefreshKey((key) => key + 1)}>{t('Neueste Meldungen laden')}</button> : null}
    {error ? <button type="button" className="team-discussion-run-more"
      onClick={() => setRefreshKey((key) => key + 1)}>{t('Erneut laden')}</button> : null}
    {displayHasMore ? <p>{selectedRunId ? t('Weitere ältere Laufereignisse sind abrufbar.') : t('Weitere ältere Kartenereignisse sind abrufbar.')}</p> : null}
  </section>;
}
