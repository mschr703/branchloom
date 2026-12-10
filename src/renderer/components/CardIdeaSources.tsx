import { useEffect, useState } from 'react';
import type { Idea } from '../../shared/ideas';

/** Read the accepted intake sources for this exact local project card. */
export function CardIdeaSources({ projectId, cardId, onOpenIdea }: {
  projectId: string; cardId: string; onOpenIdea: (ideaId: string) => void;
}) {
  const [sources, setSources] = useState<Idea[] | null>(null);
  const [error, setError] = useState(false);
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    let active = true;
    setSources(null); setError(false);
    void window.studio.ideas(projectId)
      .then((ideas) => { if (active) setSources(ideas.filter((idea) => idea.projectId === projectId && idea.cardId === cardId)); })
      .catch(() => { if (active) setError(true); });
    return () => { active = false; };
  }, [projectId, cardId, retry]);

  if (!error && !sources?.length) return null;
  return <div className="card-overview-whiteboard"><dt>Ursprung im Eingang</dt><dd>
    {error ? <><span>Ursprungsnotizen konnten nicht geladen werden.</span> <button className="text-button" type="button" onClick={() => setRetry((value) => value + 1)}>Erneut versuchen</button></> : null}
    {sources?.map((idea) => <div key={idea.id} className="card-overview-whiteboard-link">
      <button className="text-button" type="button" onClick={() => onOpenIdea(idea.id)}>Idee „{idea.title}“ öffnen</button>
      <small>Übernommene Quelle · ID {idea.id.slice(0, 8)}</small>
    </div>)}
  </dd></div>;
}
