import { useState } from 'react';
import type { Card, CardQaReport, Column } from '../../shared/types';
import type { QaFixCardPreview } from '../../shared/qa-fix-card';
import { failureText } from '../failure-text';
import { useTaskToolText } from './task-tool-phrases-language';
import { useTypedText } from '../typed-text';

/** A report remains the source; opening this editor neither creates a card nor starts an agent. */
export function CardQaFixCard({ sourceCard, report }: { sourceCard: Card; report: CardQaReport }) {
  const t = useTaskToolText();
  const [draft, setDraft] = useState<QaFixCardPreview | null>(null);
  const [columns, setColumns] = useState<Column[]>([]);
  const [columnId, setColumnId] = useState('');
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [created, setCreated] = useState<Card | null>(null);

  useTypedText(!!draft && (title !== draft.title || description !== draft.description));
  if (report.status === 'passed') return null;

  async function prepare() {
    if (busy) return;
    if (draft) { setDraft(null); setError(''); return; }
    setBusy(true); setError('');
    try {
      const [preview, snapshot] = await Promise.all([
        window.studio.previewQaFixCard({ projectId: sourceCard.projectId, sourceCardId: sourceCard.id, reportId: report.id }),
        window.studio.snapshot(sourceCard.projectId),
      ]);
      const safeColumns = snapshot.columns.filter((item) => !item.autoStart && !(item.name.trim().toLocaleLowerCase('de-DE') === 'to do' && snapshot.queue.state === 'running'));
      if (!safeColumns.length) throw new Error('Keine manuelle Zielspalte verfügbar. Pausiere die Queue oder deaktiviere den Spalten-Autostart.');
      setColumns(safeColumns); setColumnId(safeColumns[0]!.id);
      setTitle(preview.title); setDescription(preview.description); setDraft(preview);
    } catch (reason) { setError(failureText(reason)); }
    finally { setBusy(false); }
  }

  async function create(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!draft || busy || !columnId || !title.trim() || sourceCard.archivedAt) return;
    setBusy(true); setError('');
    try {
      const card = await window.studio.createQaFixCard({ projectId: sourceCard.projectId, sourceCardId: sourceCard.id, reportId: report.id,
        token: draft.token, columnId, title, description });
      setCreated(card); setDraft(null);
    } catch (reason) { setError(failureText(reason)); }
    finally { setBusy(false); }
  }

  return <div className="card-qa-fix-card">
    {created ? <p className="inline-note" role="status">{t('Fixkarte „{0}“ im Board gespeichert. Der QA-Bericht bleibt auf dieser Karte.', created.title)}</p>
      : <button className="secondary-button small" type="button" disabled={busy || Boolean(sourceCard.archivedAt)} onClick={() => void prepare()}>{busy && !draft ? t('Bereitet vor…') : draft ? t('Entwurf schließen') : t('Fixkarte vorbereiten')}</button>}
    {error ? <p className="inline-error" role="alert">{t.message(error)}</p> : null}
    {draft && !created ? <form onSubmit={(event) => void create(event)}>
      <p className="card-qa-fix-source">{t('Quelle: QA-Bericht {0}. Titel und Beschreibung sind vor dem Speichern editierbar; die Quellenzeile wird beim Erstellen ergänzt.', report.id)}</p>
      <label>{t('Titel')}<input value={title} maxLength={200} required disabled={busy} onChange={(event) => setTitle(event.target.value)} /></label>
      <label>{t('Beschreibung')}<textarea value={description} maxLength={5000} rows={6} disabled={busy} onChange={(event) => setDescription(event.target.value)} /></label>
      <label>{t('Zielspalte')}<select value={columnId} disabled={busy} onChange={(event) => setColumnId(event.target.value)}>{columns.map((item) => <option value={item.id} key={item.id}>{item.name}</option>)}</select></label>
      <button className="secondary-button small" type="submit" disabled={busy || !title.trim() || !columnId}>{busy ? t('Speichert…') : t('Fixkarte erstellen')}</button>
    </form> : null}
  </div>;
}
