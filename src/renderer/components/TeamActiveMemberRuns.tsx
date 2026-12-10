import { useEffect, useState } from 'react';
import type { TeamActiveMemberRunPage, TeamActiveMemberRunReport } from '../../main/team-workspace';
import type { TeamManagerInitiative } from '../../main/team-manager-settings';
import { MEMBER_RUN_STALE_AFTER_MS, memberRunFreshness } from '../member-run-freshness';
import './team-active-member-runs.css';

type ReceivedPage = { value: TeamActiveMemberRunPage; receivedAt: number };

function reportLabel(run: TeamActiveMemberRunReport, observedAt: string, currentRead: boolean): string {
  if (!currentRead) return 'Zustand ungewiss · Host-Abfrage veraltet';
  if (run.stopRequestedAt) return 'Stopp angefordert · Bestätigung offen';
  if (run.state === 'reserved') return 'Start reserviert';
  const reportAge = Date.parse(observedAt) - Date.parse(run.updatedAt);
  if (!Number.isFinite(reportAge) || reportAge < 0 || reportAge > MEMBER_RUN_STALE_AFTER_MS)
    return 'Zustand ungewiss · keine aktuelle Meldung';
  if (run.state === 'dispatching') return 'Start vom Mitglied beansprucht';
  return memberRunFreshness('running', run.updatedAt, observedAt) === 'fresh'
    ? 'Kürzlich vom Mitglied laufend gemeldet' : 'Zustand ungewiss · keine aktuelle Meldung';
}

/** Host-received member reports; never an independent view of a remote process. */
export function TeamActiveMemberRuns({ workspaceId, projectId, visibleCards, onOpenCard, onOpenRun, initiative = 'attentive' }: {
  workspaceId: string; projectId: string; visibleCards: string[]; onOpenCard: (cardId: string) => void;
  onOpenRun?: (cardId: string, runId: string) => void;
  initiative?: TeamManagerInitiative;
}) {
  const [page, setPage] = useState<ReceivedPage | null>(null);
  const [tick, setTick] = useState(() => performance.now());
  const [error, setError] = useState(false);
  const [refreshKey, setRefreshKey] = useState(0);

  useEffect(() => {
    let active = true;
    let pending = false;
    let request = 0;
    setPage(null); setError(false);
    const load = async () => {
      if (!active || pending || document.hidden) return;
      pending = true;
      const current = ++request;
      try {
        const value = await window.studio.teamActiveMemberRuns({ workspaceId, projectId });
        if (active && current === request) {
          const receivedAt = performance.now();
          setPage({ value, receivedAt }); setTick(receivedAt); setError(false);
        }
      } catch {
        if (active && current === request) { setPage(null); setError(true); }
      } finally { if (active && current === request) pending = false; }
    };
    const onVisibilityChange = () => {
      if (document.hidden) return;
      ++request; pending = false; setPage(null); setError(false);
      void load();
    };
    void load();
    const timer = setInterval(() => { setTick(performance.now()); void load(); }, 5_000);
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => { active = false; clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisibilityChange); };
  }, [workspaceId, projectId, refreshKey]);

  const currentRead = page !== null && tick >= page.receivedAt &&
    tick - page.receivedAt <= MEMBER_RUN_STALE_AFTER_MS;
  const visible = new Set(visibleCards);
  const checkpoints = initiative === 'attentive' && currentRead ? page?.value.checkpoints ?? [] : [];
  const renderRun = (run: TeamActiveMemberRunReport) => <li key={run.runId}>
    <span className="team-active-run-identity"><strong>{run.actorName}</strong>
      {visible.has(run.cardId) ? <button type="button" className="text-button"
        onClick={() => onOpenCard(run.cardId)}>{run.cardTitle}</button> : <span>{run.cardTitle}</span>}
      {onOpenRun ? <button type="button" className="text-button"
        onClick={() => onOpenRun(run.cardId, run.runId)}>Lauf {run.runId.slice(0, 8)} öffnen</button> : null}</span>
    <span className="team-active-run-state" data-fresh={currentRead && run.state === 'running' &&
      memberRunFreshness('running', run.updatedAt, page!.value.observedAt) === 'fresh' && !run.stopRequestedAt}>
      {reportLabel(run, page!.value.observedAt, currentRead)}</span>
    <time dateTime={run.updatedAt}>{new Date(run.updatedAt).toLocaleString('de-DE',
      { dateStyle: 'short', timeStyle: 'short' })}</time>
  </li>;
  return <section className="team-active-member-runs" aria-label="Aktuelle Host-Meldungen der Mitgliederläufe">
    <div className="team-active-runs-heading"><strong>Aktuelle Host-Meldungen</strong>
      {page ? <time dateTime={page.value.observedAt}>Host-Abfrage {new Date(page.value.observedAt)
        .toLocaleString('de-DE', { dateStyle: 'short', timeStyle: 'short' })}</time> : null}</div>
    {page ? <>{page.value.runs.length ? <><ol>{page.value.runs.slice(0, 5).map(renderRun)}</ol>
      {page.value.runs.length > 5 ? <details><summary>Weitere {page.value.runs.length - 5} {
        page.value.runs.length === 6 ? 'Meldung' : 'Meldungen'}</summary>
        <ol>{page.value.runs.slice(5).map(renderRun)}</ol></details> : null}</>
      : <p>Keine aktiven Mitgliederläufe beim letzten Host-Abruf gemeldet.</p>}
      {page.value.truncated ? <p>Mehr als 50 aktive Läufe; weitere Host-Meldungen sind in diesem Ausschnitt nicht enthalten.</p> : null}</> : null}
    {checkpoints.length ? <details className="team-active-run-checkpoints"><summary>
      Gespeicherte 15-Minuten-Gerätemeldungen ({checkpoints.length})</summary>
      <p>Nur tatsächlich empfangene Meldungen; fehlende Zeitfenster werden nicht ergänzt. Keine unabhängige Prozessprüfung.</p>
      <ol>{checkpoints.map((checkpoint) => <li key={checkpoint.sourceId}>
        <span className="team-active-run-identity"><strong>{checkpoint.actorName}</strong>
          {visible.has(checkpoint.cardId) ? <button type="button" className="text-button"
            onClick={() => onOpenCard(checkpoint.cardId)}>{checkpoint.cardTitle}</button> : <span>{checkpoint.cardTitle}</span>}
          {onOpenRun ? <button type="button" className="text-button"
            onClick={() => onOpenRun(checkpoint.cardId, checkpoint.runId)}>Lauf {checkpoint.runId.slice(0, 8)} öffnen</button> : null}</span>
        <span className="team-active-run-state">Gerät meldete lokalen Lauf · Quelle G#{checkpoint.sourceId}</span>
        <time dateTime={checkpoint.reportedAt}>{new Date(checkpoint.reportedAt).toLocaleString('de-DE',
          { dateStyle: 'short', timeStyle: 'short' })}</time>
      </li>)}</ol>
      {page?.value.checkpointsTruncated ? <p>Weitere ältere Gerätemeldungen sind in diesem 24-Stunden-Ausschnitt nicht enthalten.</p> : null}
    </details> : null}
    {error ? <p role="status">Aktuelle Host-Meldungen nicht erreichbar.</p> : null}
    {!page && !error ? <p role="status">Prüfe Host-Meldungen …</p> : null}
    {error ? <button type="button" className="text-button" onClick={() => setRefreshKey((key) => key + 1)}>
      Erneut abrufen</button> : null}
    <p>Quelle: authentifizierte Meldungen an den Koordinator. Ein gemeldeter Zustand ist keine unabhängige Prüfung des Prozesses.</p>
  </section>;
}
