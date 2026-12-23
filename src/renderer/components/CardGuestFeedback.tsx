import { useEffect, useState } from 'react';
import type { TeamBoardComment } from '../../shared/team-board';
import { failureText } from '../failure-text';
import { useDesignToolText } from './design-tool-phrases-language';

export function CardGuestFeedback({ projectId, cardId }: { projectId: string; cardId: string }) {
  const t = useDesignToolText();
  const [comments, setComments] = useState<TeamBoardComment[]>([]);
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    setComments([]); setError('');
    const refresh = () => { void window.studio.teamBoardCardComments({ projectId, cardId })
      .then((items) => { if (active) { setComments(items); setError(''); } })
      .catch((reason: unknown) => { if (active) setError(failureText(reason)); }); };
    refresh();
    const timer = setInterval(() => { if (!document.hidden) refresh(); }, 10_000);
    return () => { active = false; clearInterval(timer); };
  }, [projectId, cardId]);

  if (!comments.length && !error) return null;
  return <section className="card-guest-feedback" aria-label={t('Gastfeedback zu dieser Karte')}>
    <h3>{t('Gastfeedback')}</h3>
    {error ? <p className="inline-error" role="alert">{t('Gastfeedback konnte nicht geladen werden: {0}', t.message(error))}</p> : null}
    {comments.length ? <ul>{comments.map((comment) => <li key={comment.id}>
      <div className="decision-meta"><strong>{comment.displayName}</strong><time dateTime={comment.createdAt}>{t.date(comment.createdAt)}</time></div>
      <p>{comment.body}</p>
    </li>)}</ul> : null}
  </section>;
}
