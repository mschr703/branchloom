import { AgentIdentity } from './AgentIdentity';
import { useEffect, useRef, useState } from 'react';
import type { Column, SessionState, Workflow } from '../../shared/types';
import type { WorkflowRunEvidence, WorkflowProgressState } from '../../shared/workflow-evidence';
import { failureText } from '../failure-text';
import { useTaskToolText, type TaskToolPhrase } from './task-tool-phrases-language';
import './workflow-run-evidence.css';

const progressLabels = {
  pending: 'Ausstehend',
  running: 'Läuft',
  complete: 'Schritt abgeschlossen',
  needs_review: 'Prüfung nötig',
  manual_wait: 'Manuelle Bestätigung',
} as const satisfies Record<WorkflowProgressState, TaskToolPhrase>;
const sessionLabels = {
  running: 'läuft', exited: 'beendet', failed: 'fehlgeschlagen', stopped: 'gestoppt',
} as const satisfies Record<SessionState, TaskToolPhrase>;

export function WorkflowEvidenceRows({ evidence, workflow, columns, onOpenCard, onOpenSession }: {
  evidence: WorkflowRunEvidence;
  workflow: Workflow;
  columns: Column[];
  onOpenCard?: (cardId: string) => void;
  onOpenSession?: (sessionId: string) => void;
}) {
  const t = useTaskToolText();
  if (!evidence.rows.length) return <p>{t(workflow.state === 'draft'
    ? 'Nach dem Start siehst du hier den Fortschritt jeder Karte.' : 'Für diesen Ablauf ist noch kein Fortschritt gespeichert.')}</p>;
  return <>
    <ol className="workflow-evidence-list">{evidence.rows.map((row) => {
      const step = workflow.steps[row.stepIndex];
      const column = columns.find((item) => item.id === step?.columnId);
      const pendingStop = row.session?.state === 'stopped' && !row.session.stopConfirmed;
      return <li key={`${row.stepIndex}:${row.cardId}`}>
        <div className="workflow-evidence-row-head"><strong>{t('Schritt {0}', row.stepIndex + 1)} · {column?.name ?? t('Entfernte Spalte')}</strong><span>{t(progressLabels[row.state] ?? 'Unbekannter Zustand')}</span></div>
        <p>{row.cardTitle ?? t('Entfernte Karte')}</p>
        {row.session ? <p><AgentIdentity sessionId={row.session.id} name={row.session.agentName === 'Entfernter Agent' ? t('Entfernter Agent') : row.session.agentName} /> · {pendingStop
          ? t('Stopp vermerkt. Das Ende des Laufs ist noch nicht bestätigt.') : t('Sitzung {0}', t(sessionLabels[row.session.state] ?? 'unbekannt'))}
          {!pendingStop && row.session.state !== 'running' && <> · {t('Exit-Code: {0}', row.session.exitCode ?? t('nicht erfasst'))}</>}</p>
          : row.missingSession ? <p>{t('Verknüpfte Sitzung nicht verfügbar.')}</p>
            : <p>{t('Für diesen Fortschritt ist keine Sitzung gespeichert.')}</p>}
        <div className="workflow-evidence-links">
          {row.cardTitle && onOpenCard ? <button className="secondary-button small" type="button" onClick={() => onOpenCard(row.cardId)}>{t('Karte öffnen')}</button> : null}
          {row.session && onOpenSession ? <button className="secondary-button small" type="button" onClick={() => onOpenSession(row.session!.id)}>{t('Verlauf öffnen')}</button> : null}
        </div>
      </li>;
    })}</ol>
    {evidence.moreAvailable ? <p role="status">{t('Weitere gespeicherte Zeilen sind vorhanden. Diese Ansicht zeigt höchstens 200; den einzelnen Kartenverlauf für Details öffnen.')}</p> : null}
  </>;
}

export function WorkflowRunEvidencePanel({ projectId, workflow, columns, onOpenCard, onOpenSession }: {
  projectId: string;
  workflow: Workflow;
  columns: Column[];
  onOpenCard?: (cardId: string) => void;
  onOpenSession?: (sessionId: string) => void;
}) {
  const t = useTaskToolText();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [evidence, setEvidence] = useState<WorkflowRunEvidence | null>(null);
  const request = useRef(0);

  useEffect(() => {
    request.current += 1;
    setOpen(false);
    setBusy(false);
    setError('');
    setEvidence(null);
  }, [projectId, workflow.id]);
  useEffect(() => () => { request.current += 1; }, []);

  async function load() {
    const current = ++request.current;
    setBusy(true);
    setError('');
    try {
      const result = await window.studio.workflowRunEvidence({ projectId, workflowId: workflow.id });
      if (current === request.current) setEvidence(result);
    } catch (reason) {
      if (current === request.current) setError(failureText(reason));
    } finally {
      if (current === request.current) setBusy(false);
    }
  }

  function toggle() {
    if (open) {
      request.current += 1;
      setOpen(false);
      setBusy(false);
    } else {
      setOpen(true);
      void load();
    }
  }

  const panelId = `workflow-evidence-${workflow.id}`;
  return <div className="workflow-evidence">
    <button className="secondary-button small" type="button" aria-expanded={open} aria-controls={panelId} onClick={toggle}>
      {open ? t('Verlauf schließen') : t('Schrittverlauf ansehen')}
    </button>
    {open ? <section id={panelId} className="workflow-evidence-panel" aria-label={t('Gespeicherter Schrittverlauf: {0}', workflow.name)}>
      <div className="workflow-evidence-head">
        <div><strong>{t('Gespeicherter Schrittverlauf')}</strong>
          {!!evidence?.rows.length && !busy && !error && <p>{t('Stand beim letzten Laden. Ein Schritt kann nach Ende des Laufs noch eine Prüfung brauchen.')}</p>}</div>
        <button className="secondary-button small" type="button" disabled={busy} onClick={() => void load()}>{t('Aktualisieren')}</button>
      </div>
      {busy ? <p role="status">{t('Verlauf wird geladen …')}</p> : null}
      {error ? <p className="inline-error" role="alert">{t.message(error)}</p> : null}
      {!busy && !error && evidence ? <WorkflowEvidenceRows evidence={evidence} workflow={workflow} columns={columns} onOpenCard={onOpenCard} onOpenSession={onOpenSession} /> : null}
    </section> : null}
  </div>;
}
