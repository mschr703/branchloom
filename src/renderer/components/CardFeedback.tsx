import { useEffect, useState } from 'react';
import type { CardFeedbackPicture, CardFeedbackScope } from '../../shared/feedback-round';
import { feedbackPhrases } from '../feedback-round-language';
import { FeedbackPicture } from './FeedbackPicture';
import './feedback-round.css';

/** The pictures the person took for this card, with what they said about them. Without any, nothing is shown. */
export function CardFeedback({ cardId, workspaceId, description, locked }: CardFeedbackScope & {
  /** The words often stand there already. */ description?: string; /** The card can no longer change. */ locked?: boolean;
}) {
  const t = feedbackPhrases.useText(), [pictures, setPictures] = useState<CardFeedbackPicture[]>([]), [error, setError] = useState('');
  const scope = { cardId, ...(workspaceId && { workspaceId }) };
  useEffect(() => {
    let live = true;
    setPictures([]); setError('');
    void window.studio.cardFeedback?.(scope)?.then(found => { if (live) setPictures(found); }).catch(reason => { if (live) setError(t.message(reason)); });
    return () => { live = false; };
  }, [cardId, workspaceId]);
  const remove = async (pictureId: string) => {
    if (!window.confirm(t('Dieses Bild von der Karte entfernen? Es wird gelöscht.'))) return;
    try { setPictures(await window.studio.removeCardFeedbackPicture({ ...scope, pictureId })); setError(''); } catch (reason) { setError(t.message(reason)); }
  };
  if (!pictures.length && !error) return null;
  return <section className="card-feedback" aria-label={t('Aus der Feedback-Runde')}>
    <div className="section-heading"><h3>{t('Aus der Feedback-Runde')}</h3></div>
    <ul>{pictures.map((picture, index) => <li key={picture.id}>
      <FeedbackPicture id={picture.id} number={index + 1} t={t} load={() => window.studio.feedbackPicture({ ...scope, pictureId: picture.id })}
        onRemove={locked ? undefined : () => void remove(picture.id)} removeLabel={t('Bild {0} entfernen', index + 1)} />
      {picture.said && (pictures.length > 1 || !description?.includes(picture.said)) && <p>{t('Dazu gesagt: „{0}“', picture.said)}</p>}
    </li>)}</ul>
    {pictures.length > 0 && <p className="section-copy">{workspaceId ? t('Nur auf diesem Computer. Ein Agent, den du hier startest, bekommt sie.') : t('Der Agent bekommt diese Bilder beim Start.')}</p>}
    {error && <p className="inline-error" role="alert">{error}</p>}
  </section>;
}
