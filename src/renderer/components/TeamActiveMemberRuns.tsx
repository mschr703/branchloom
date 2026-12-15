import { useEffect, useState, type ReactNode } from 'react';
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
export function TeamActiveMemberRuns({ workspaceId, projectId, visibleCards, onOpenCard, onOpenRun, initiative = 'attentive', children }: {
  workspaceId: string; projectId: string; visibleCards: string[]; onOpenCard: (cardId: string) => void;
  onOpenRun?: (cardId: string, runId: string) => void;
  initiative?: TeamManagerInitiative | null;
  children?: ReactNode;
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
  return <section className="team-active-member-runs" aria-label="Laufmeldungen der Teammitglieder"
    data-empty={currentRead && !page?.value.runs.length && !children && !checkpoints.length}>
    {page ? <>{page.value.runs.length ? <>
      <strong className="team-active-runs-title">Offene Läufe</strong>
      <ol className="team-active-run-list">{page.value.runs.slice(0, 5).map(renderRun)}</ol>
      {page.value.runs.length > 5 ? <details><summary>Weitere {page.value.runs.length - 5} {
        page.value.runs.length === 6 ? 'Meldung' : 'Meldungen'}</summary>
        <ol className="team-active-run-list">{page.value.runs.slice(5).map(renderRun)}</ol></details> : null}</>
      : <p role="status">{currentRead ? 'Keine aktiven Mitgliederläufe gemeldet.'
        : 'Zustand ungewiss · Host-Abfrage veraltet'}</p>}
      {page.value.truncated ? <p>Mehr als 50 aktive Läufe. Hier sind nur die ersten 50 zu sehen.</p> : null}</> : null}
    {error ? <p className="inline-error" role="status">Aktuelle Host-Meldungen nicht erreichbar.</p> : null}
    {!page && !error ? <p role="status">Prüfe Host-Meldungen …</p> : null}
    {error ? <button type="button" className="text-button" onClick={() => setRefreshKey((key) => key + 1)}>
      Erneut abrufen</button> : null}
    {children}
    {checkpoints.length ? <details className="team-active-run-checkpoints"><summary>
      Gespeicherte 15-Minuten-Gerätemeldungen ({checkpoints.length})</summary>
      <p>Hier stehen nur empfangene Meldungen. Bei Lücken bleibt offen, ob der Lauf weiterging.</p>
      <ol className="team-active-run-list">{checkpoints.map((checkpoint) => <li key={checkpoint.sourceId}>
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
    {page ? <details className="team-active-runs-source">
      <summary>Quelle und Abrufzeit</summary>
      <div className="team-active-runs-heading">
        <time dateTime={page.value.observedAt}>Host-Abfrage {new Date(page.value.observedAt)
          .toLocaleString('de-DE', { dateStyle: 'short', timeStyle: 'medium' })}</time>
      </div>
      <p>Der Koordinator bestätigt den Empfang der Meldungen angemeldeter Teammitglieder.
        Das ist keine unabhängige Prüfung des Prozesses oder des Ergebnisses.</p>
      {initiative === 'quiet' ? <p>„Zurückhaltend“ blendet Routine- und Erfolgsmeldungen im Verlauf aus. Offene Läufe bleiben sichtbar.</p>
        : initiative === 'balanced' ? <p>„Ausgewogen“ blendet die regelmäßigen 15-Minuten-Meldungen aus.</p>
        : initiative === 'attentive' ? <p>Die Übersicht bündelt Start- und Laufmeldungen in 15-Minuten-Abschnitten. Die Uhrzeit gehört zur letzten Meldung im Abschnitt.</p> : null}
    </details> : null}
  </section>;
}
