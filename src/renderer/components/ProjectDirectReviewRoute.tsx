import { useEffect, useState } from 'react';
import type { Column } from '../../shared/types';
import type { DirectReviewRoute } from '../../shared/direct-auto-review';
import { obviousTerminalColumnName } from '../../shared/review-destination';
import type { LanguagePreference } from '../language';
import './project-direct-review-route.css';

const messageOf = (reason: unknown): string => reason instanceof Error ? reason.message : String(reason);

export function ProjectDirectReviewRoute({ projectId, language }: { projectId: string; language: LanguagePreference }) {
  const [saved, setSaved] = useState<DirectReviewRoute | null>(null);
  const [columns, setColumns] = useState<Column[]>([]);
  const [enabled, setEnabled] = useState(false);
  const [targetColumnId, setTargetColumnId] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  useEffect(() => {
    let active = true;
    setLoading(true); setError(''); setNotice('');
    void Promise.all([window.studio.directReviewRoute(projectId), window.studio.snapshot(projectId)])
      .then(([route, snapshot]) => {
        if (!active) return;
        setSaved(route); setEnabled(route.enabled); setTargetColumnId(route.targetColumnId ?? '');
        setColumns(snapshot.columns);
      })
      .catch((reason) => { if (active) setError(messageOf(reason)); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [projectId]);

  const dirty = saved && (enabled !== saved.enabled || targetColumnId !== (saved.targetColumnId ?? ''));
  const projectColumns = columns.filter((column) => column.projectId === projectId);
  const lastPosition = Math.max(...projectColumns.map((column) => column.position));
  const available = projectColumns.filter((column) => !column.autoStart && column.position < lastPosition
    && !obviousTerminalColumnName(column.name));
  const unavailableSavedTarget = Boolean(targetColumnId && !available.some((column) => column.id === targetColumnId));
  const deletedSavedTarget = Boolean(saved?.enabled && !saved.targetColumnId);

  async function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!saved || saving || loading || !dirty || enabled && !targetColumnId) return;
    setSaving(true); setError(''); setNotice('');
    try {
      const next = await window.studio.setDirectReviewRoute({ projectId, enabled,
        targetColumnId: targetColumnId || null, expectedRevision: saved.revision });
      setSaved(next); setEnabled(next.enabled); setTargetColumnId(next.targetColumnId ?? '');
      setNotice(language === 'en' ? 'Review routing saved for future direct Codex runs.' : 'Review-Ziel für künftige direkte Codex-Läufe gespeichert.');
    } catch (reason) { setError(messageOf(reason)); }
    finally { setSaving(false); }
  }

  return <section className="project-direct-review-route" aria-label={language === 'en' ? 'Direct Codex Review routing' : 'Review-Ziel für direkte Codex-Läufe'}>
    <h3>{language === 'en' ? 'Direct Codex runs' : 'Direkte Codex-Läufe'}</h3>
    <p>{language === 'en'
      ? 'Move a direct Codex run to your chosen Review column after a confirmed end, a new commit or file change, and an unchanged card. The last column and completion columns are unavailable. The card is sent for review, not marked complete.'
      : 'Direkte Codex-Läufe nach belegtem Ende, neuem Commit oder Dateiänderung und unveränderter Karte in eine gewählte Review-Spalte verschieben. Die letzte Spalte und Abschluss-Spalten stehen nicht als Ziel zur Auswahl. Die Karte wird nur zur Prüfung verschoben und nicht abgeschlossen.'}</p>
    <form onSubmit={(event) => void save(event)}>
      <label className="project-direct-review-toggle"><input type="checkbox" checked={enabled} disabled={loading || saving} onChange={(event) => { setEnabled(event.currentTarget.checked); if (!event.currentTarget.checked) setTargetColumnId(''); }} />
        <span>{language === 'en' ? 'Move verified direct one-shot runs to Review' : 'Belegte direkte Einzelläufe nach Review verschieben'}</span></label>
      <label className="project-direct-review-target">{language === 'en' ? 'Review destination' : 'Zielspalte für Review'}
        <select value={targetColumnId} disabled={loading || saving} onChange={(event) => setTargetColumnId(event.currentTarget.value)}>
          <option value="">{language === 'en' ? 'Choose a column' : 'Spalte wählen'}</option>
          {unavailableSavedTarget ? <option value={targetColumnId} disabled>{language === 'en' ? 'Previous target unavailable' : 'Bisheriges Ziel nicht verfügbar'}</option> : null}
          {available.map((column) => <option key={column.id} value={column.id}>{column.name}</option>)}
        </select></label>
      {unavailableSavedTarget ? <p>{language === 'en' ? 'Choose another column or turn off automatic routing.' : 'Wähle eine andere Spalte oder schalte den automatischen Wechsel aus.'}</p> : null}
      {deletedSavedTarget ? <p role="alert">{language === 'en' ? 'The previous Review destination was deleted. Choose a new column or turn off automatic routing.' : 'Das bisherige Review-Ziel wurde gelöscht. Wähle eine neue Spalte oder schalte den automatischen Wechsel aus.'}</p> : null}
      <button type="submit" className="secondary-button" disabled={loading || saving || !dirty || enabled && !targetColumnId}>{saving ? (language === 'en' ? 'Saving…' : 'Speichere…') : language === 'en' ? 'Save Review route' : 'Review-Ziel speichern'}</button>
    </form>
    {error ? <p className="inline-error" role="alert">{error}</p> : null}
    {notice ? <p className="inline-note" role="status">{notice}</p> : null}
  </section>;
}
