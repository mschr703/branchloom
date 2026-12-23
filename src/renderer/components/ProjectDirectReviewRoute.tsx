import { useEffect, useState } from 'react';
import type { Column } from '../../shared/types';
import type { DirectReviewRoute } from '../../shared/direct-auto-review';
import { obviousTerminalColumnName } from '../../shared/review-destination';
import type { LanguagePreference } from '../language';
import { shownFailure } from '../phrase-book';
import { projectSettingsCopy } from './project-settings-language';
import './project-direct-review-route.css';

const messageOf = (reason: unknown): string => reason instanceof Error ? reason.message : String(reason);

export function ProjectDirectReviewRoute({ projectId, language }: { projectId: string; language: LanguagePreference }) {
  const t = projectSettingsCopy[language];
  const [saved, setSaved] = useState<DirectReviewRoute | null>(null);
  const [columns, setColumns] = useState<Column[]>([]);
  const [enabled, setEnabled] = useState(false);
  const [targetColumnId, setTargetColumnId] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState(false);

  useEffect(() => {
    let active = true;
    setLoading(true); setError(''); setNotice(false);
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
    setSaving(true); setError(''); setNotice(false);
    try {
      const next = await window.studio.setDirectReviewRoute({ projectId, enabled,
        targetColumnId: targetColumnId || null, expectedRevision: saved.revision });
      setSaved(next); setEnabled(next.enabled); setTargetColumnId(next.targetColumnId ?? '');
      setNotice(true);
    } catch (reason) { setError(messageOf(reason)); }
    finally { setSaving(false); }
  }

  return <section className="project-direct-review-route" aria-label={t.reviewLabel}>
    <h3>{t.directRuns}</h3>
    <p>{t.reviewHint}</p>
    <form onSubmit={(event) => void save(event)}>
      <label className="project-direct-review-toggle"><input type="checkbox" checked={enabled} disabled={loading || saving} onChange={(event) => { setEnabled(event.currentTarget.checked); if (!event.currentTarget.checked) setTargetColumnId(''); }} />
        <span>{t.autoReview}</span></label>
      <label className="project-direct-review-target">{t.reviewTarget}
        <select value={targetColumnId} disabled={loading || saving} onChange={(event) => setTargetColumnId(event.currentTarget.value)}>
          <option value="">{t.chooseColumn}</option>
          {unavailableSavedTarget ? <option value={targetColumnId} disabled>{t.previousTarget}</option> : null}
          {available.map((column) => <option key={column.id} value={column.id}>{column.name}</option>)}
        </select></label>
      {unavailableSavedTarget ? <p>{t.chooseAnother}</p> : null}
      {deletedSavedTarget ? <p role="alert">{t.deletedTarget}</p> : null}
      <button type="submit" className="secondary-button" disabled={loading || saving || !dirty || enabled && !targetColumnId}>{saving ? t.saving : t.saveReview}</button>
    </form>
    {error ? <p className="inline-error" role="alert">{shownFailure(language, error)}</p> : null}
    {notice ? <p className="inline-note" role="status">{t.reviewSaved}</p> : null}
  </section>;
}
