import { useEffect, useId, useState } from 'react';
import type { DescriptionReview, DescriptionTarget, DescriptionVersion } from '../../shared/team-card-description';
import { languageLocale, type LanguagePreference } from '../language';
import { cardDetailLabels } from './card-detail-language';
import { ApprovedText, BriefState } from './TeamCardBrief';
import { descriptionProblem } from './TeamDescriptionReview';
import './team-card-description.css';

type Failure = 'denied' | 'unavailable';
const failure = (reason: unknown): Failure => descriptionProblem(reason, false) === 'refused' ? 'denied' : 'unavailable';

function Version({ scope, version, language }: { scope: DescriptionTarget; version: DescriptionVersion; language: LanguagePreference }) {
  const t = cardDetailLabels(language), id = useId();
  const [open, setOpen] = useState(false);
  const [text, setText] = useState<{ value: string | null } | Failure>();
  async function toggle() {
    setOpen(!open);
    if (open || (text && typeof text === 'object')) return;
    setText(undefined);
    try { setText({ value: (await window.studio.teamCardDescriptionVersion({ ...scope, versionId: version.id })).text }); }
    catch (reason) { setText(failure(reason)); }
  }
  return <li>
    <p><bdi>{t('replaced', version.actorName)}</bdi> <time dateTime={version.createdAt}>
      {new Date(version.createdAt).toLocaleString(languageLocale(language), { dateStyle: 'medium', timeStyle: 'short' })}</time></p>
    <button type="button" className="text-button" aria-expanded={open} aria-controls={open ? id : undefined} onClick={() => void toggle()}>
      {t(open ? 'hidePrevious' : 'previous')}</button>
    {open && <div id={id} className="team-description-version">{!text || typeof text === 'string' ? <BriefState state={text ?? 'loading'} language={language} />
      : text.value === null ? <BriefState state="hidden" language={language} />
      : text.value ? <ApprovedText text={text.value} language={language} /> : <p className="brief-state">{t('wasEmpty')}</p>}</div>}
  </li>;
}

/** Who approved which description. Nothing is read before this part of the card is open. */
export function TeamDescriptionHistory({ scope, revision, active, language }: {
  scope: DescriptionTarget; revision: number; active: boolean; language: LanguagePreference;
}) {
  const t = cardDetailLabels(language);
  const { workspaceId, projectId, expectedMemberId, cardId } = scope;
  const [attempt, setAttempt] = useState(0);
  const wanted = JSON.stringify([workspaceId, projectId, expectedMemberId, cardId, revision, attempt]);
  const [result, setResult] = useState<{ key: string; value: DescriptionReview['versions'] | Failure }>();
  const known = result?.key === wanted;
  useEffect(() => {
    if (!active || known) return;
    let live = true;
    const settle = (value: DescriptionReview['versions'] | Failure) => { if (live) setResult({ key: wanted, value }); };
    window.studio.teamCardDescription({ workspaceId, projectId, expectedMemberId, cardId })
      .then(review => settle(review.versions), reason => settle(failure(reason)));
    return () => { live = false; };
  }, [active, known, wanted]);
  const value = known ? result.value : 'loading';
  return <section className="team-description-history" aria-label={t('versions')}>
    <h4>{t('versions')}</h4>
    {typeof value === 'string' ? <BriefState state={value} language={language} reload={() => setAttempt(attempt + 1)} />
      : !value.length ? <p className="brief-state">{t('noVersions')}</p>
      : <ol>{value.map(version => <Version key={version.id} scope={scope} version={version} language={language} />)}</ol>}
  </section>;
}
