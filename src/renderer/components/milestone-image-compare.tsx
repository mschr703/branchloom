import { useEffect, useRef, useState } from 'react';
import type { ProjectMilestone } from '../../shared/milestones';
import { failureText } from '../failure-text';
import { useTaskToolText, type TaskToolText } from './task-tool-phrases-language';

export interface MilestoneImagePair {
  before: { milestone: ProjectMilestone; image: string };
  after: { milestone: ProjectMilestone; image: string };
}

export async function loadMilestoneImagePair(
  projectId: string,
  milestones: ProjectMilestone[],
  beforeId: string,
  afterId: string,
  getImage: (input: { projectId: string; milestoneId: string }) => Promise<string>,
): Promise<MilestoneImagePair> {
  if (!beforeId || !afterId || beforeId === afterId) throw new Error('Wähle zwei verschiedene Stände mit gespeicherten Bildern.');
  const before = milestones.find((item) => item.id === beforeId);
  const after = milestones.find((item) => item.id === afterId);
  if (!before || !after || !before.previewAvailable || !after.previewAvailable || before.projectId !== projectId || after.projectId !== projectId) {
    throw new Error('Die gewählten Vorschauaufnahmen gehören nicht zu diesem Projekt oder sind nicht mehr verfügbar.');
  }
  const [beforeImage, afterImage] = await Promise.all([
    getImage({ projectId, milestoneId: before.id }),
    getImage({ projectId, milestoneId: after.id }),
  ]);
  if (![beforeImage, afterImage].every((image) => /^data:image\/png;base64,[A-Za-z0-9+/]+=*$/.test(image))) {
    throw new Error('Eine gespeicherte Vorschauaufnahme konnte nicht als PNG geladen werden.');
  }
  return { before: { milestone: before, image: beforeImage }, after: { milestone: after, image: afterImage } };
}

function optionText(t: TaskToolText, item: ProjectMilestone): string {
  return `${item.label} · ${t.date(item.createdAt)} · ${item.commit.slice(0, 12)}`;
}

export function MilestoneImagePairView({ pair, onImageError }: { pair: MilestoneImagePair; onImageError: () => void }) {
  const t = useTaskToolText();
  return <div className="milestones-image-compare-grid" aria-label={t('Bildvergleich')}>
    {([pair.before, pair.after] as const).map((entry, index) => <figure key={entry.milestone.id}>
      <figcaption><strong>{index === 0 ? t('Vorher') : t('Nachher')} · {entry.milestone.label}</strong><span>{t.date(entry.milestone.previewCapturedAt ?? entry.milestone.createdAt)} · {entry.milestone.commit.slice(0, 12)}</span><span>{entry.milestone.previewSource}</span></figcaption>
      <img src={entry.image} alt={t('{0}: lokale Vorschauaufnahme {1}', index === 0 ? t('Vorher') : t('Nachher'), entry.milestone.label)} onError={onImageError} />
    </figure>)}
  </div>;
}

export function MilestoneImageCompare({ projectId, milestones }: { projectId: string; milestones: ProjectMilestone[] }) {
  const t = useTaskToolText();
  const available = milestones.filter((item) => item.projectId === projectId && item.previewAvailable);
  const [beforeId, setBeforeId] = useState('');
  const [afterId, setAfterId] = useState('');
  const [pair, setPair] = useState<MilestoneImagePair | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const request = useRef(0);

  useEffect(() => {
    request.current += 1;
    setBeforeId(''); setAfterId(''); setPair(null); setBusy(false); setError('');
    return () => { request.current += 1; };
  }, [projectId]);

  function changeBefore(id: string) { request.current += 1; setBeforeId(id); setPair(null); setBusy(false); setError(''); }
  function changeAfter(id: string) { request.current += 1; setAfterId(id); setPair(null); setBusy(false); setError(''); }

  async function compare() {
    const current = ++request.current;
    setPair(null); setError(''); setBusy(true);
    try {
      const loaded = await loadMilestoneImagePair(projectId, milestones, beforeId, afterId, (input) => window.studio.milestonePreviewImage(input));
      if (current === request.current) setPair(loaded);
    } catch (reason) {
      if (current === request.current) setError(failureText(reason));
    } finally {
      if (current === request.current) setBusy(false);
    }
  }

  return <section className="milestones-image-compare" aria-labelledby="milestones-image-compare-heading">
    <h3 id="milestones-image-compare-heading">{t('Zwei Aufnahmen vergleichen')}</h3>
    <p>{t('Wähle zwei lokale Vorschauen. Das Bild des Servers kann vom gespeicherten Git-Stand abweichen.')}</p>
    {available.length < 2 ? <p className="milestones-empty" role="status">{t('Für einen Bildvergleich brauchst du zwei Stände mit Vorschau. Bisher verfügbar')} · {available.length}</p> : <>
      <div className="milestones-image-compare-controls">
        <label>{t('Vorher')}<select value={beforeId} onChange={(event) => changeBefore(event.target.value)}><option value="">{t('Aufnahme wählen')}</option>{available.map((item) => <option key={item.id} value={item.id}>{optionText(t, item)}</option>)}</select></label>
        <label>{t('Nachher')}<select value={afterId} onChange={(event) => changeAfter(event.target.value)}><option value="">{t('Aufnahme wählen')}</option>{available.map((item) => <option key={item.id} value={item.id}>{optionText(t, item)}</option>)}</select></label>
        <button type="button" className="secondary-button" disabled={busy || !beforeId || !afterId || beforeId === afterId} onClick={() => void compare()}>{busy ? t('Bilder laden…') : t('Bilder vergleichen')}</button>
      </div>
      {beforeId && beforeId === afterId ? <p className="milestones-condition" role="status">{t('Wähle für „Nachher“ eine andere Aufnahme.')}</p> : null}
      {error ? <p className="milestones-feedback error" role="alert">{t.message(error)}</p> : null}
      {pair ? <MilestoneImagePairView pair={pair} onImageError={() => { setPair(null); setError('Eine gespeicherte Vorschauaufnahme konnte nicht angezeigt werden.'); }} /> : null}
    </>}
  </section>;
}
