import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { DESCRIPTION_MAX, type DescriptionReview, type DescriptionTarget } from '../../shared/team-card-description';
import { boardLabels } from '../board-language';
import { textDiff } from '../card-text-diff';
import type { LanguagePreference } from '../language';
import { cardDetailLabels, type CardDetailText } from './card-detail-language';
import { archiveLabels } from './team-archive-language';
import './card-trash.css';
import './team-card-description.css';

type Problem = Extract<CardDetailText, 'changed' | 'refused' | 'locked' | 'unavailable' | 'unconfirmed'>;

export function descriptionProblem(reason: unknown, saving: boolean): Problem {
  const message = reason instanceof Error ? reason.message : String(reason);
  if (/not permitted|revoked/i.test(message)) return 'refused';
  if (/locked|reserved|Pause the project queue/i.test(message)) return 'locked';
  if (/changed/i.test(message)) return 'changed';
  return saving ? 'unconfirmed' : 'unavailable';
}

export function TextDiff({ before, after, language }: { before: string; after: string; language: LanguagePreference }) {
  const t = cardDetailLabels(language);
  return <div className="text-diff" role="group" aria-label={t('comparison')} tabIndex={0}>{textDiff(before, after).map((row, index) => {
    if (row.kind === 'gap') return <p key={index} className="text-diff-gap">{t('gap', row.lines)}</p>;
    const Line = row.kind === 'removed' ? 'del' : row.kind === 'added' ? 'ins' : 'span';
    return <p key={index} data-kind={row.kind}>{row.kind !== 'same' && <span className="sr-only">{t(row.kind)}: </span>}
      <Line>{row.parts.map((part, place) => part.changed ? <mark key={place}>{part.text}</mark> : part.text)}{!row.parts.length && ' '}</Line></p>;
  })}</div>;
}

/** Compares the stored draft with the approved description. Only the exact pair shown here can be approved. */
export function TeamDescriptionReview({ scope, title, language, onAccepted, close }: {
  scope: DescriptionTarget; title: string; language: LanguagePreference; onAccepted: () => void; close: () => void;
}) {
  const t = cardDetailLabels(language), board = boardLabels(language);
  const dialog = useRef<HTMLDialogElement>(null);
  const [review, setReview] = useState<DescriptionReview | null>(null);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [busy, setBusy] = useState(false);
  const mutation = useRef(crypto.randomUUID());
  const live = useRef(true);
  const { workspaceId, projectId, expectedMemberId, cardId } = scope;
  useLayoutEffect(() => { const element = dialog.current!; element.showModal(); return () => element.close(); }, []);
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  useEffect(() => {
    let active = true;
    setReview(null); setProblem(null);
    mutation.current = crypto.randomUUID();
    window.studio.teamCardDescription({ workspaceId, projectId, expectedMemberId, cardId }).then(value => { if (active) setReview(value); },
      reason => { if (active) setProblem(descriptionProblem(reason, false)); });
    return () => { active = false; };
  }, [workspaceId, projectId, expectedMemberId, cardId, attempt]);

  const { current = null, proposed = null } = review ?? {};
  const blocked: CardDetailText | null = !review ? null : proposed === null || current === null ? 'protected' : !proposed.trim() ? 'blank' :
    proposed === current ? 'same' : proposed.length > DESCRIPTION_MAX ? 'long' : review.mayAccept && review.locked ? 'locked' : null;
  async function accept() {
    if (!review || busy || blocked) return;
    setBusy(true); setProblem(null);
    try {
      await window.studio.acceptTeamCardDescription({ workspaceId, projectId, expectedMemberId, cardId, expectedRevision: review.revision,
        expectedDraftRevision: review.draftRevision, mutationId: mutation.current, confirmed: true });
      if (live.current) onAccepted();
    } catch (reason) {
      if (live.current) setProblem(descriptionProblem(reason, true));
    } finally { if (live.current) setBusy(false); }
  }
  const dismiss = () => { if (!busy) close(); };
  const again = problem === 'changed' || problem === 'unavailable' || problem === 'locked';
  return createPortal(<dialog ref={dialog} className="card-trash team-description-review" aria-labelledby="team-description-review"
    onCancel={event => { event.preventDefault(); event.stopPropagation(); dismiss(); }}>
    <h2 id="team-description-review">{t('check')}</h2>
    <p className="card-trash-title"><bdi>{title}</bdi>{!!review?.authors.length && <small>{t('by', review.authors.join(', '))}</small>}</p>
    {!review && !problem && <p role="status">{t('comparing')}</p>}
    {review && proposed !== null && current !== null && proposed.trim() && proposed !== current &&
      <TextDiff before={current} after={proposed} language={language} />}
    {blocked ? <p role="status">{t(blocked)}</p> : review && <p>{t(review.mayAccept ? 'acceptHint' : 'decides')}</p>}
    {problem && <div role="alert" className="inline-error">{t(problem)}</div>}
    <footer>
      <button type="button" className="text-button" disabled={busy} onClick={dismiss}>{review?.mayAccept && !blocked ? board('cancel') : archiveLabels(language)('close')}</button>
      {again ? <button type="button" className="secondary-button" onClick={() => setAttempt(value => value + 1)}>{t('again')}</button> :
        review?.mayAccept && !blocked && problem !== 'refused' && <button type="button" className="primary-button" disabled={busy}
          onClick={() => void accept()}>{busy ? board('saving') : t(problem === 'unconfirmed' ? 'verify' : 'accept')}</button>}
    </footer>
  </dialog>, document.body);
}
