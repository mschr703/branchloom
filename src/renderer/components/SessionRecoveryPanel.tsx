import { useEffect, useState } from 'react';
import type { Card, Column, Session } from '../../shared/types';
import type { SessionRecoveryState } from '../../shared/session-recovery';
import { answerPauseCopy } from './answer-pause-language';
import { useRecoveryText } from './session-recovery-phrases-language';
import { LimitWaitPanel } from './UsageLimit';
import { obviousTerminalColumnName } from '../../shared/review-destination';
import type { Mutate } from './shared';
import './session-recovery.css';

export function SessionRecoveryPanel({ session, card, columns, mutate }: { session: Session; card?: Card; columns?: Column[]; mutate?: Mutate }) {
  const [state, setState] = useState<SessionRecoveryState | null>(null);
  const [error, setError] = useState(false);
  const [targetColumnId, setTargetColumnId] = useState('');
  const [marking, setMarking] = useState(false);
  const t = useRecoveryText();
  const pause = answerPauseCopy(t.language);

  useEffect(() => {
    let active = true;
    setState(null); setError(false);
    const check = () => { void window.studio.sessionRecovery(session.id)
      .then((result) => { if (active) {
        setState((old) => old?.signal === result.signal && old.process === result.process && old.sessionState === result.sessionState
          && old.events.length === result.events.length && old.events[0]?.observedAt === result.events[0]?.observedAt
          && old.finalization?.stopRequestedAt === result.finalization?.stopRequestedAt
          && old.finalization?.processExitedAt === result.finalization?.processExitedAt
          && old.finalization?.gitCapture === result.finalization?.gitCapture
          && old.finalization?.gitCaptureFinishedAt === result.finalization?.gitCaptureFinishedAt
          && old.finalization?.reviewMarkedAt === result.finalization?.reviewMarkedAt
          && old.review?.eligible === result.review?.eligible
          && old.review?.sourceColumnId === result.review?.sourceColumnId
          && old.review?.cardUpdatedAt === result.review?.cardUpdatedAt
          && old.answerPause?.pausedAt === result.answerPause?.pausedAt
          && old.autoReview?.state === result.autoReview?.state
          && old.autoReview?.reason === result.autoReview?.reason ? old : result);
        setError(false);
      } })
      .catch(() => { if (active) { setState(null); setError(true); } }); };
    check();
    const timer = window.setInterval(check, 5_000);
    window.addEventListener('online', check);
    window.addEventListener('offline', check);
    return () => { active = false; window.clearInterval(timer); window.removeEventListener('online', check); window.removeEventListener('offline', check); };
  }, [session.id]);

  const projectColumns = columns?.filter((column) => column.projectId === session.projectId) ?? [];
  const lastPosition = Math.max(...projectColumns.map((column) => column.position));
  const targets = projectColumns.filter((column) => column.id !== state?.review?.sourceColumnId
    && !column.autoStart && column.position < lastPosition && !obviousTerminalColumnName(column.name));
  const cardMatchesReview = Boolean(card && state?.review?.sourceColumnId === card.columnId
    && state.review.cardUpdatedAt === card.updatedAt);

  async function markForReview() {
    if (!card || !mutate || !state?.review?.eligible || !cardMatchesReview || !targetColumnId) return;
    setMarking(true);
    try {
      const moved = await mutate(() => window.studio.markDirectSessionForReview({
        projectId: session.projectId, cardId: card.id, sessionId: session.id, targetColumnId,
        expectedColumnId: card.columnId, expectedCardUpdatedAt: card.updatedAt,
      }));
      if (moved) {
        setTargetColumnId('');
        setState(await window.studio.sessionRecovery(session.id));
      }
    } catch { setState(null); setError(true); }
    finally { setMarking(false); }
  }

  async function decide(action: () => Promise<unknown>) {
    await mutate?.(action);
    setState(await window.studio.sessionRecovery(session.id).catch(() => state));
  }

  // A run that goes as it should needs no words. The facts stay one click away.
  const news = state !== null && (state.signal === 'offline' || state.process === 'interrupted' || state.process === 'unconfirmed'
    || state.sessionState === 'failed' || state.finalization?.gitCapture === 'failed' || state.autoReview?.state === 'skipped'
    || Boolean(state.finalization?.stopRequestedAt && !state.finalization.processExitedAt));

  return <section className="session-recovery" data-news={news || undefined} aria-label={t('Verbindung und Wiederaufnahme')} aria-live="polite">
    {error ? <p role="alert">{t('Netz- und Prozessstatus konnten gerade nicht gelesen werden. Der gespeicherte Terminalverlauf bleibt erhalten.')}</p> : null}
    {state?.answerPause ? <div className="session-answer-pause">
      <strong>{pause.pausedAfter(state.answerPause.minutes)}</strong>
      <blockquote>{state.answerPause.question}</blockquote>
      <p>{pause.saved}</p>
      {mutate ? <div>
        <button type="button" className="primary-button small" onClick={() => void decide(() => window.studio.resumeCodexSession({ sessionId: session.id }))}>{pause.resume}</button>
        <button type="button" className="secondary-button small" title={pause.endHint}
          onClick={() => void decide(() => window.studio.endAnswerPause({ projectId: session.projectId, sessionId: session.id }))}>{pause.end}</button>
      </div> : null}
    </div> : null}
    {session.limitWait && mutate ? <LimitWaitPanel key={session.id} language={t.language} wait={session.limitWait} projectId={session.projectId} sessionId={session.id}
      title={card?.title ?? ''} onDone={() => mutate(async () => undefined)} /> : null}
    {state ? <details key={String(news)} className="session-recovery-facts" open={news}><summary>{t('Verbindung und Wiederaufnahme')}</summary>
      <SessionRecoveryDetails state={state} limited={Boolean(session.limitWait)} /></details> : null}
    {state?.finalization?.stopRequestedAt && !state.finalization.processExitedAt && state.process === 'attached' && mutate
      ? <button type="button" className="secondary-button small" onClick={() => void mutate(() => window.studio.stopSession(session.id))}>{t('Stoppen erneut anfordern')}</button> : null}
    {state?.review?.eligible && card && mutate ? <div className="session-recovery-review">
      <strong>{t('Zur Prüfung vormerken')}</strong>
      <p>{t('Wähle die Zielspalte bewusst. Das verschiebt die Karte; es bestätigt weder das Ergebnis noch startet es einen Agenten.')}</p>
      {!cardMatchesReview ? <p>{t('Die Karte hat sich seit dem Öffnen geändert. Lade ihren aktuellen Stand, bevor du sie verschiebst.')}</p> : null}
      {state.finalization?.gitCapture === 'failed' ? <p>{t('Die Git-Ergebnisaufnahme ist fehlgeschlagen. Prüfe Dateien und Verlauf selbst, bevor du die Karte verschiebst.')}</p> : null}
      {targets.length ? <><label>{t('Zielspalte für Review')}<select value={targetColumnId} disabled={!cardMatchesReview} onChange={(event) => setTargetColumnId(event.target.value)}><option value="">{t('Spalte wählen')}</option>{targets.map((column) => <option key={column.id} value={column.id}>{column.name}</option>)}</select></label>
        <button type="button" className="secondary-button small" disabled={!cardMatchesReview || !targetColumnId || marking} onClick={() => void markForReview()}>{t(marking ? 'Vormerken…' : 'Für Review vormerken')}</button></>
        : <p>{t('Keine geeignete Review-Spalte vorhanden. Lege eine Spalte vor dem Abschluss ohne automatischen Agentenstart an.')}</p>}
    </div> : null}
  </section>;
}

export function SessionRecoveryDetails({ state, limited = false }: { state: SessionRecoveryState; limited?: boolean }) {
  const t = useRecoveryText();
  const time = (value: string) => <time dateTime={value}>{t.date(value)}</time>;
  return <>
      <p>{t(state.signal === 'offline' ? 'Gerät meldet offline.' : 'Gerät meldet online.')} {t('Das Signal bestätigt keine Verbindung zum Modellanbieter.')}</p>
      <p>{t(state.finalization?.stopRequestedAt && !state.finalization.processExitedAt
        ? state.process === 'attached' ? 'Stoppen angefordert. Das Programm läuft noch, sein Ende ist nicht bestätigt.'
          : 'Stoppen angefordert. Das Ende ist nicht bestätigt. Nach einem Neustart kann Branchloom das frühere Programm nicht mehr prüfen.'
        : state.process === 'attached' ? 'Das Programm läuft auf diesem Gerät und ist mit Branchloom verbunden.'
        : state.process === 'interrupted' ? 'Seit dem Neustart der App ist das frühere Programm nicht mehr mit Branchloom verbunden. Prüfe Verlauf und Dateien vor einem neuen Start.'
          : state.process === 'unconfirmed' ? 'Hier ist ein Lauf vermerkt, aber kein laufendes Programm zu finden. Prüfe das, bevor du etwas neu startest.'
            : limited ? 'Der Lauf ist weder fertig noch fehlgeschlagen. Codex hat sein Nutzungslimit erreicht.'
            : state.sessionState === 'failed' ? 'Der Lauf ist mit Fehler beendet. Ob CLI, Modellanbieter oder Prozess die Ursache war, zeigt nur der gespeicherte Terminalverlauf.'
              : state.answerPause ? 'Der Lauf ist weder fertig noch fehlgeschlagen. Sein Prozess wurde für die Pause beendet.'
              : state.sessionState === 'stopped' ? 'Für diesen Lauf wurde Stoppen angefordert. Prüfe den Terminalbeleg für das Prozessende.'
                : 'Dieser Lauf ist beendet. Sein gespeicherter Verlauf bleibt lesbar.')}</p>
      {state.finalization?.processExitedAt ? <p>{t.rich('Prozessende erfasst: {0}. Git-Ergebnisaufnahme: {1}.', time(state.finalization.processExitedAt),
        t(state.finalization.gitCapture === 'pending' ? 'läuft noch' : state.finalization.gitCapture === 'captured' ? 'gespeichert' : 'fehlgeschlagen'))}</p> : null}
      {state.finalization?.reviewMarkedAt ? <p>{t.rich('Zur Prüfung vorgemerkt: {0}.', time(state.finalization.reviewMarkedAt))}</p> : null}
      {state.autoReview?.state === 'moved' ? <p>{t('Nach der ausdrücklich gewählten Projektregel in die Review-Spalte verschoben. Ergebnis und Qualität sind noch zu prüfen.')}</p> : null}
      {state.autoReview?.state === 'pending' ? <p>{t('Automatischer Review-Wechsel wartet auf die Abschlussbelege. Nach einem Neustart werden gespeicherte Belege erneut geprüft.')}</p> : null}
      {state.autoReview?.state === 'skipped' ? <p>{t('Automatischer Review-Wechsel blieb aus: {0}', t(state.autoReview.reason === 'turn' ? 'ein strukturierter Codex-Turn-Abschluss fehlt oder ein Fehler wurde gemeldet.'
        : state.autoReview.reason === 'git' ? 'die Git-Ergebnisaufnahme fehlt oder ist fehlgeschlagen.'
          : state.autoReview.reason === 'no-change' ? 'kein neuer Git-Commit oder eine nach sauberem Start erfasste Dateiänderung ist belegt.'
          : state.autoReview.reason === 'process' ? 'ein erfolgreicher Prozessabschluss ist nicht belegt.'
            : state.autoReview.reason === 'revision' ? 'Karte oder aktueller Lauf haben sich geändert.'
              : state.autoReview.reason === 'route' ? 'das gewählte Review-Ziel wurde geändert oder ist nicht mehr geeignet.'
                : state.autoReview.reason === 'session' ? 'dieser Lauf entspricht nicht mehr dem direkten Codex-Einzelstart.'
                  : 'die Kartenverschiebung konnte nicht sicher gespeichert werden.'))}</p> : null}
      {state.signal === 'offline' ? <p>{t('Automatische Workflow-Schritte und die Warteschlange werden pausiert. Ein laufendes Programm wird nicht gestoppt.')}</p> : null}
      {state.events.length ? <details><summary>{t('Netzbeobachtungen ({0})', state.events.length)}</summary><ol>{state.events.slice(0, 6).map((event, index) => <li key={`${event.observedAt}-${index}`}>{time(event.observedAt)} · {t(event.signal === 'offline' ? 'offline' : 'online')}</li>)}</ol></details> : <p>{t('Für diesen Lauf ist noch kein Netzwechsel gespeichert.')}</p>}
    </>;
}
