import { useEffect, useState } from 'react';
import type { ProjectQaCapture } from '../../shared/types';
import type { LanguagePreference } from '../language';
import type { ResultCard } from '../use-result-cards';
import { runPictures, savedPng } from './project-result-captures';
import { resultDayText } from './result-day-language';

type Pictures = NonNullable<ReturnType<typeof runPictures>>;

/** Saved pictures of the page since this run began, and the same page before. Only on the device that took them. */
export function useRunPictures({ facts: { row: { item }, session } }: ResultCard): Pictures | null {
  const [pictures, setPictures] = useState<Pictures | null>(null);
  const { projectId, cardId } = item, startedAt = item.source === 'local' ? session?.startedAt : undefined;
  useEffect(() => {
    if (!startedAt || typeof window.studio.cardQaReports !== 'function') return;
    let current = true;
    window.studio.cardQaReports(cardId).then(reports => {
      if (current) setPictures(runPictures(reports.filter(row => row.projectId === projectId && row.cardId === cardId && row.screenshotAvailable), startedAt));
    }).catch(() => { /* A picture is an extra. */ });
    return () => { current = false; };
  }, [projectId, cardId, startedAt]);
  return pictures;
}

/** The place stays the same while a picture loads. One that is gone leaves without a trace. */
export function SavedPicture({ shot, label }: { shot: ProjectQaCapture; label: string }) {
  const [png, setPng] = useState<string | null>();
  useEffect(() => {
    let current = true;
    void savedPng(shot).then(found => { if (current) setPng(found); });
    return () => { current = false; };
  }, [shot.cardId, shot.id]);
  if (png === null) return null;
  return <span className="result-picture" data-loading={png === undefined || undefined}>{png && <img alt={label} src={png} onError={() => setPng(null)} />}</span>;
}

/** Before and after in full. A click gives one of them the whole width. */
export function RunPictures({ pictures, language }: { pictures: Pictures; language: LanguagePreference }) {
  const [large, setLarge] = useState<string | null>(null);
  const t = resultDayText(language);
  const { before, after } = pictures;
  return <div className="result-pictures" data-large={large !== null || undefined}>
    {[...(before ? [{ shot: before, label: t('before') }] : []), { shot: after, label: t(before ? 'after' : 'now') }]
      .filter(({ shot }) => large === null || large === shot.id).map(({ shot, label }) => <button key={shot.id} type="button" aria-expanded={large === shot.id}
        aria-label={`${label}. ${t(large ? 'shrink' : 'enlarge')}`} onClick={() => setLarge(large ? null : shot.id)}>
        <SavedPicture shot={shot} label={label} /><span>{label}</span></button>)}
  </div>;
}
