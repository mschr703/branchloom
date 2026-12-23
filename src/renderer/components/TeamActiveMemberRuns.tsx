import { useEffect, useState, type ReactNode } from 'react';
import type { TeamActiveMemberRunPage, TeamActiveMemberRunReport, TeamMemberRunEvent } from '../../main/team-workspace';
import type { TeamManagerInitiative } from '../../main/team-manager-settings';
import { MEMBER_RUN_STALE_AFTER_MS } from '../member-run-freshness';
import { activityAccessDenied } from '../team-activity-timeline';
import { activityText, useActivityText } from './team-activity-language';
import './team-active-member-runs.css';

type ReceivedPage = { value: TeamActiveMemberRunPage; startedAt: number; receivedAt: number };
const terminal = new Set<TeamMemberRunEvent['kind']>(['succeeded', 'failed', 'cancelled', 'expired', 'owner_resolved']);

function reportStatus(run: TeamActiveMemberRunReport, observedAt: string, elapsed: number,
  currentRead: boolean): { label: keyof typeof activityText.book; attention: boolean } {
  if (!currentRead) return { label: 'Zustand ungewiss · Host-Abfrage veraltet', attention: true };
  if (run.stopRequestedAt) return { label: 'Stopp angefordert · Bestätigung offen', attention: true };
  if (run.state === 'reserved') return { label: 'Start reserviert', attention: false };
  const reportAge = Date.parse(observedAt) - Date.parse(run.updatedAt);
  if (!Number.isFinite(reportAge) || reportAge < 0 || reportAge + elapsed > MEMBER_RUN_STALE_AFTER_MS)
    return { label: 'Zustand ungewiss · keine aktuelle Meldung. Auf dem Gerät prüfen.', attention: true };
  return { label: run.state === 'dispatching' ? 'Start vom Mitglied beansprucht' : 'Kürzlich vom Mitglied laufend gemeldet',
    attention: false };
}

/** Host-received member reports; never an independent view of a remote process. */
export function TeamActiveMemberRuns({ workspaceId, projectId, expectedMemberId, visibleCards, events = [], onDenied, onOpenCard,
  onOpenRun, initiative = 'attentive', children }: {
  workspaceId: string; projectId: string; expectedMemberId: string; visibleCards: string[]; onOpenCard: (cardId: string) => void;
  events?: TeamMemberRunEvent[];
  onDenied?: (reason: unknown) => void;
  onOpenRun?: (cardId: string, runId: string) => void;
  initiative?: TeamManagerInitiative | null;
  children?: ReactNode;
}) {
  const t = useActivityText();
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
      const startedAt = performance.now();
      try {
        const value = await window.studio.teamActiveMemberRuns({ workspaceId, projectId, expectedMemberId });
        if (active && current === request) {
          const receivedAt = performance.now();
          setPage({ value, startedAt, receivedAt }); setTick(receivedAt); setError(false);
        }
      } catch (reason) {
        if (active && current === request) {
          setPage(null); setError(true);
          if (activityAccessDenied(reason)) onDenied?.(reason);
        }
      } finally { if (active && current === request) pending = false; }
    };
    const onVisibilityChange = () => {
      ++request; pending = false; setPage(null); setError(false);
      if (!document.hidden) void load();
    };
    void load();
    const timer = setInterval(() => { setTick(performance.now()); void load(); }, 5_000);
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => { active = false; clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisibilityChange); };
  }, [workspaceId, projectId, expectedMemberId, refreshKey, onDenied]);

  const currentRead = page !== null && tick >= page.receivedAt &&
    tick - page.startedAt <= MEMBER_RUN_STALE_AFTER_MS;
  const visible = new Set(visibleCards);
  const checkpoints = initiative === 'attentive' && currentRead ? page?.value.checkpoints ?? [] : [];
  // The event and active pages arrive independently. Never revive a confirmed terminal run.
  const latest = new Map(events.filter(event => event.projectId === projectId).map(event => [event.runId, event]));
  const runs = page?.value.runs.flatMap(run => {
    const event = latest.get(run.runId);
    if (event?.cardId !== run.cardId) return [run];
    if (terminal.has(event.kind)) return [];
    return [event.kind === 'stop_requested' ? { ...run, stopRequestedAt: event.occurredAt } : run];
  }).map(run => ({ run, status: reportStatus(run, page.value.observedAt, tick - page.receivedAt, currentRead) })) ?? [];
  const moreAttention = runs.slice(5).filter(item => item.status.attention).length;
  const renderRun = ({ run, status }: typeof runs[number]) => {
    const at = run.stopRequestedAt ?? run.updatedAt;
    return <li key={run.runId} className="team-active-run">
      <div className="team-active-run-identity">
        <div className="team-activity-entry">
          <div className="team-activity-person">
            <strong>{run.actorName}</strong>
            <span className="team-active-run-state" data-attention={status.attention}
              data-fresh={run.state === 'running' && !status.attention}>{t(status.label)}</span>
          </div>
          {visible.has(run.cardId) ? <button type="button" className="text-button"
            aria-label={t('Karte „{0}“ öffnen', run.cardTitle)}
            onClick={() => onOpenCard(run.cardId)}>{run.cardTitle}</button> : <span>{run.cardTitle}</span>}
        </div>
        {onOpenRun ? <button type="button" className="text-button"
          aria-label={`${t('Lauf {0} öffnen', run.runId.slice(0, 8))} · ${run.actorName} · ${run.cardTitle}`}
          onClick={() => onOpenRun(run.cardId, run.runId)}>{t('Lauf {0} öffnen', run.runId.slice(0, 8))}</button> : null}
      </div>
      <time dateTime={at} title={t.date(at)}>{t.date(at,
        { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' })}</time>
    </li>;
  };
  return <section className="team-active-member-runs" aria-label={t('Laufmeldungen der Teammitglieder')}
    data-empty={currentRead && !runs.length && !children && !checkpoints.length}>
    {page ? <>{runs.length ? <>
      <h4 className="team-active-runs-title">{t('Offene Läufe')}</h4>
      <ol className="team-active-run-list">{runs.slice(0, 5).map(renderRun)}</ol>
      {runs.length > 5 ? <details><summary>{t('Weitere {0} {0|Meldung|Meldungen}', runs.length - 5)}
        {moreAttention > 0 && <span className="team-active-run-state" data-attention="true"> · {t('{0} prüfen', moreAttention)}</span>}</summary>
        <ol className="team-active-run-list">{runs.slice(5).map(renderRun)}</ol></details> : null}</>
      : <p role="status">{currentRead ? t('Keine aktiven Mitgliederläufe gemeldet.')
        : t('Zustand ungewiss · Host-Abfrage veraltet')}</p>}
      {page.value.truncated ? <p>{t('Mehr als 50 aktive Läufe. Hier sind nur die ersten 50 zu sehen.')}</p> : null}</> : null}
    {error ? <p className="inline-error" role="status">{t('Aktuelle Host-Meldungen nicht erreichbar.')}</p> : null}
    {!page && !error ? <p role="status">{t('Prüfe Host-Meldungen …')}</p> : null}
    {error ? <button type="button" className="text-button" onClick={() => setRefreshKey((key) => key + 1)}>
      {t('Erneut abrufen')}</button> : null}
    {children}
    {checkpoints.length ? <details className="team-active-run-checkpoints"><summary>
      {t('Gespeicherte 15-Minuten-Gerätemeldungen ({0})', checkpoints.length)}</summary>
      <p>{t('Hier stehen nur empfangene Meldungen. Bei Lücken bleibt offen, ob der Lauf weiterging.')}</p>
      <ol className="team-active-run-list">{checkpoints.map((checkpoint) => <li key={checkpoint.sourceId}>
        <span className="team-active-run-identity"><strong>{checkpoint.actorName}</strong>
          {visible.has(checkpoint.cardId) ? <button type="button" className="text-button"
            onClick={() => onOpenCard(checkpoint.cardId)}>{checkpoint.cardTitle}</button> : <span>{checkpoint.cardTitle}</span>}
          {onOpenRun ? <button type="button" className="text-button"
            onClick={() => onOpenRun(checkpoint.cardId, checkpoint.runId)}>{t('Lauf {0} öffnen', checkpoint.runId.slice(0, 8))}</button> : null}</span>
        <span className="team-active-run-state">{t('Gerät meldete lokalen Lauf · Quelle {0}', 'G#' + checkpoint.sourceId)}</span>
        <time dateTime={checkpoint.reportedAt}>{t.date(checkpoint.reportedAt, { dateStyle: 'short', timeStyle: 'short' })}</time>
      </li>)}</ol>
      {page?.value.checkpointsTruncated ? <p>{t('Weitere ältere Gerätemeldungen sind in diesem 24-Stunden-Ausschnitt nicht enthalten.')}</p> : null}
    </details> : null}
    {page ? <details className="team-active-runs-source">
      <summary>{t('Quelle und Abrufzeit')}</summary>
      <div className="team-active-runs-heading">
        <time dateTime={page.value.observedAt}>{t('Host-Abfrage {0}', t.date(page.value.observedAt, { dateStyle: 'short', timeStyle: 'medium' }))}</time>
      </div>
      <p>{t('Der Koordinator bestätigt den Empfang der Meldungen angemeldeter Teammitglieder. Das ist keine unabhängige Prüfung des Prozesses oder des Ergebnisses.')}</p>
      {initiative === 'quiet' ? <p>{t('„Zurückhaltend“ blendet Routine- und Erfolgsmeldungen im Verlauf aus. Offene Läufe bleiben sichtbar.')}</p>
        : initiative === 'balanced' ? <p>{t('„Ausgewogen“ blendet die regelmäßigen 15-Minuten-Meldungen aus.')}</p>
        : initiative === 'attentive' ? <p>{t('Die Übersicht bündelt Start- und Laufmeldungen in 15-Minuten-Abschnitten. Die Uhrzeit gehört zur letzten Meldung im Abschnitt.')}</p> : null}
    </details> : null}
  </section>;
}
