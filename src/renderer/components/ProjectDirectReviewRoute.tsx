import { useEffect, useState } from 'react';
import { Route } from 'lucide-react';
import type { Column } from '../../shared/types';
import type { DirectReviewRoute } from '../../shared/direct-auto-review';
import { obviousTerminalColumnName } from '../../shared/review-destination';
import type { LanguagePreference } from '../language';
import { shownFailure } from '../phrase-book';
import { projectSettingsCopy } from './project-settings-language';
import { SettingGroup, SettingSaved, SettingSelect } from './SettingRows';

const messageOf = (reason: unknown): string => reason instanceof Error ? reason.message : String(reason);
/** Stands for a column that was chosen and then deleted. No column has this id. */
const GONE = 'gone';

/** Where the card goes after a run somebody started by itself. The last column and completed ones are no choice: it moves for review, not as finished. */
export function ProjectDirectReviewRoute({ projectId, language }: { projectId: string; language: LanguagePreference }) {
  const t = projectSettingsCopy[language];
  const [route, setRoute] = useState<DirectReviewRoute | null>(null);
  const [columns, setColumns] = useState<Column[]>([]);
  const [busy, setBusy] = useState(true);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    setBusy(true); setError(''); setSaved(false);
    void Promise.all([window.studio.directReviewRoute(projectId), window.studio.snapshot(projectId)])
      .then(([current, snapshot]) => { if (active) { setRoute(current); setColumns(snapshot.columns.filter(column => column.projectId === projectId)); } })
      .catch(reason => { if (active) setError(messageOf(reason)); })
      .finally(() => { if (active) setBusy(false); });
    return () => { active = false; };
  }, [projectId]);

  async function save(target: string) {
    if (!route || busy) return;
    setBusy(true); setError(''); setSaved(false);
    try {
      setRoute(await window.studio.setDirectReviewRoute({ projectId, enabled: Boolean(target), targetColumnId: target || null, expectedRevision: route.revision }));
      setSaved(true);
    } catch (reason) {
      setError(messageOf(reason));
      const current = await window.studio.directReviewRoute(projectId).catch(() => null);
      if (current) setRoute(current);
    } finally { setBusy(false); }
  }

  const last = Math.max(...columns.map(column => column.position));
  const available = columns.filter(column => !column.autoStart && column.position < last && !obviousTerminalColumnName(column.name));
  const target = route?.enabled ? route.targetColumnId ?? GONE : '';
  const unusable = target && !available.some(column => column.id === target);
  return <SettingGroup icon={Route} title={t.directRuns} hint={t.reviewHint} className="project-direct-review-route" action={<SettingSaved>{saved ? t.saved : ''}</SettingSaved>}>
    <SettingSelect name="reviewTarget" label={t.reviewTarget} value={target} disabled={busy || !route} onChange={next => void save(next)} options={[['', t.stays],
      ...unusable ? [[target, columns.find(column => column.id === target)?.name ?? t.previousTarget, true] as const] : [],
      ...available.map(column => [column.id, column.name] as const)]} />
    {unusable && <p role="alert">{target === GONE ? t.deletedTarget : t.chooseAnother}</p>}
    {error && <p role="alert">{shownFailure(language, error)}</p>}
  </SettingGroup>;
}
