import { useEffect, useState } from 'react';
import type { Card, Column } from '../../shared/types';
import type { OutputErrorPreview, OutputErrorSourceKind } from '../../shared/output-errors';
import { failureText } from '../failure-text';
import { useTaskToolText, type TaskToolPhrase } from './task-tool-phrases-language';
import { useTypedText } from '../typed-text';
import './output-errors.css';

export function OutputErrorPanel({ projectId, sourceKind, sourceId, columns, onCreated, quiet }: {
  projectId: string; sourceKind: OutputErrorSourceKind; sourceId: string; columns: Column[]; onCreated?: (card: Card) => void | Promise<void>;
  /** Shows up only once there is something to take over. */ quiet?: boolean;
}) {
  const t = useTaskToolText();
  const [preview, setPreview] = useState<OutputErrorPreview | null>(null);
  const [candidateId, setCandidateId] = useState('');
  const [columnId, setColumnId] = useState('');
  const [reproduction, setReproduction] = useState('');
  useTypedText(!!reproduction.trim());
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState<TaskToolPhrase | null>(null);

  useEffect(() => {
    let alive = true;
    setPreview(null); setCandidateId(''); setReproduction(''); setError(''); setNotice(null); setLoading(true);
    setColumnId(columns[0]?.id ?? '');
    void window.studio.previewOutputErrors({ projectId, sourceKind, sourceId }).then((result) => {
      if (!alive) return;
      setPreview(result); setCandidateId(result.candidates[0]?.id ?? ''); setLoading(false);
    }).catch((reason: unknown) => { if (alive) { setError(failureText(reason)); setLoading(false); } });
    return () => { alive = false; };
  }, [projectId, sourceKind, sourceId]);

  const selected = preview?.candidates.find((item) => item.id === candidateId);
  async function create(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !selected || !columnId) return;
    setBusy(true); setError(''); setNotice(null);
    try {
      const card = await window.studio.createOutputErrorCard({ projectId, sourceKind, sourceId, candidateId: selected.id, columnId, reproduction });
      // The new card has the steps now. It opens next, and that must not ask about them.
      setReproduction('');
      setNotice('Fehlerkarte gespeichert. Ein Agent wurde nicht gestartet.');
      await onCreated?.(card);
    } catch (reason) { setError(failureText(reason)); }
    finally { setBusy(false); }
  }

  if (quiet && !error && !preview?.candidates.length) return null;
  return <section className="output-errors" aria-label={t('Fehler aus gespeicherter Ausgabe')}>
    <h3>{t('Fehler aus Ausgabe übernehmen')}</h3>
    <p>{t('Wähle eine konkrete Zeile der beendeten Sitzung. Die Ausgabe bleibt lokal; nur diese Zeile und deine Reproduktionsnotiz kommen in die neue Karte.')}</p>
    {error ? <p className="inline-error" role="alert">{t.message(error)}</p> : null}
    {notice ? <p className="inline-note" role="status">{t(notice)}</p> : null}
    {loading ? <p role="status">{t('Gespeicherte Ausgabe wird geprüft…')}</p> : !preview ? null : preview.candidates.length === 0
      ? <p>{t('Keine eindeutig erkennbare Fehlerzeile im begrenzten Ausgabeauszug. Du kannst im Board eine Karte manuell anlegen.')}</p>
      : <form onSubmit={(event) => void create(event)}>
        <label>{t('Fehlerzeile')}<select value={candidateId} onChange={(event) => setCandidateId(event.target.value)} disabled={busy}>{preview.candidates.map((item) => <option key={item.id} value={item.id}>{t('Zeile {0}: {1}', item.line, item.message.slice(0, 100))}</option>)}</select></label>
        {selected ? <p className="output-error-selected"><strong>{t('Ausgewählt:')}</strong> {selected.message}</p> : null}
        <p className="output-error-source">{t.message(preview.sourceLabel)} · {t('Beendet {0}', t.date(preview.endedAt))}</p>
        <label>{t('Reproduktionsschritte')}<textarea rows={2} maxLength={2_000} value={reproduction} disabled={busy} onChange={(event) => setReproduction(event.target.value)} placeholder={t('Was führte zu diesem Fehler?')} /></label>
        <div className="output-error-action"><label>{t('Spalte')}<select value={columnId} disabled={busy} onChange={(event) => setColumnId(event.target.value)}>{columns.map((column) => <option key={column.id} value={column.id}>{column.name}</option>)}</select></label><button className="secondary-button" type="submit" disabled={busy || !columnId}>{busy ? t('Speichere…') : t('Als Karte anlegen')}</button></div>
        <small>{t('Die Karte bleibt lokal in diesem Projekt. Eine laufende To-do-Warteschlange kann die Anlage in To Do sperren.')}</small>
      </form>}
  </section>;
}
