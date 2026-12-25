import { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import type { ResultPicture, ResultPictureScope } from '../../shared/result-pictures';
import type { LanguagePreference } from '../language';
import { useResultPictures, type RunPictures as Pictures } from '../use-result-pictures';
import { Stamp } from './ResultActivity';
import { pictureSource, resultDayText } from './result-day-language';
import './result-pictures.css';

/** The place stays the same while a picture loads. One that is gone leaves without a trace. */
export function SavedPicture({ pictures: { scope, cardId }, shot: { id, source }, label, small }: { pictures: Pictures; shot: ResultPicture; label: string; small?: boolean }) {
  const [data, setData] = useState<string | null>();
  useEffect(() => {
    let current = true;
    window.studio.resultPicture({ ...scope, cardId, id, source, ...(small && { small }) }).then(found => { if (current) setData(found); }).catch(() => { if (current) setData(null); });
    return () => { current = false; };
  }, [cardId, id, source, small]);
  if (data === null) return null;
  return <span className="result-picture" data-loading={data === undefined || undefined}>{data && <img alt={label} src={data} onError={() => setData(null)} />}</span>;
}

const shotsOf = ({ before, after }: Pictures, language: LanguagePreference) => {
  const t = resultDayText(language);
  return [...(before ? [{ shot: before, label: t('before') }] : []), { shot: after, label: t(before ? 'after' : 'now') }];
};

/** Both small, as they fit into a margin. */
export function SmallPictures({ pictures, language, labels }: { pictures: Pictures; language: LanguagePreference; labels?: boolean }) {
  return <>{shotsOf(pictures, language).map(({ shot, label }) => <span key={shot.id} className="result-small-picture">
    <SavedPicture pictures={pictures} shot={shot} label={labels ? '' : label} small />{labels && pictures.before && <small>{label}</small>}</span>)}</>;
}

/** Before and after in full, with who took them. A click gives one of them the whole width. */
export function RunPictures({ pictures, language }: { pictures: Pictures; language: LanguagePreference }) {
  const [large, setLarge] = useState<string | null>(null);
  const t = resultDayText(language);
  return <div className="result-pictures" data-large={large !== null || undefined}>
    {shotsOf(pictures, language).filter(({ shot }) => large === null || large === shot.id).map(({ shot, label }) => <button key={shot.id} type="button" aria-expanded={large === shot.id}
      aria-label={`${label}. ${t(large ? 'shrink' : 'enlarge')}`} onClick={() => setLarge(large ? null : shot.id)}>
      <SavedPicture pictures={pictures} shot={shot} label={label} />
      <span><b>{label}</b><span>{pictureSource(shot.source, language)}</span><Stamp at={shot.takenAt} language={language} /></span></button>)}
  </div>;
}

/** At the side of an opened card. A click shows both large in the same place. */
export function CardPictures({ scope, cardId, runId, language }: { scope: ResultPictureScope; cardId: string; runId: string; language: LanguagePreference }) {
  const pictures = useResultPictures(scope, [{ cardId, runId }]).get(cardId), [open, setOpen] = useState(false);
  const t = resultDayText(language);
  if (!pictures) return null;
  return <aside className="card-pictures" data-open={open || undefined} aria-label={t(pictures.before ? 'compared' : 'now')}>
    {open ? <><RunPictures pictures={pictures} language={language} />
      <button type="button" className="text-button" autoFocus onClick={() => setOpen(false)}><X size={14} aria-hidden />{t('smaller')}</button></>
      : <button type="button" className="card-pictures-small" aria-expanded={false} aria-label={`${t(pictures.before ? 'compared' : 'now')}. ${t('enlarge')}`} onClick={() => setOpen(true)}>
        <SmallPictures pictures={pictures} language={language} labels /></button>}
  </aside>;
}
