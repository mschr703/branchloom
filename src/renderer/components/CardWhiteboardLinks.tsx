import { useEffect, useState } from 'react';
import type { WhiteboardCardNodeLinks } from '../../shared/types';

export function CardWhiteboardLinks({ cardId, onOpenWhiteboard }: { cardId: string; onOpenWhiteboard: (nodeId: string) => void }) {
  const [links, setLinks] = useState<WhiteboardCardNodeLinks | null>(null);
  const [error, setError] = useState(false);
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    let active = true;
    setLinks(null);
    setError(false);
    void window.studio.whiteboardCardNodeLinks(cardId)
      .then((result) => { if (active) setLinks(result); })
      .catch(() => { if (active) setError(true); });
    return () => { active = false; };
  }, [cardId, retry]);

  if (!error && !links?.total) return null;
  return <div className="card-overview-whiteboard"><dt>Whiteboard</dt><dd>
    {error ? <><span>Planboxen konnten nicht geladen werden.</span> <button className="text-button" type="button" onClick={() => setRetry((value) => value + 1)}>Erneut versuchen</button></> : null}
    {links?.nodes.map((node, index) => <div key={node.id} className="card-overview-whiteboard-link">
      <button className="text-button" type="button" onClick={() => onOpenWhiteboard(node.id)}>{links.nodes.length === 1 ? 'Planbox öffnen' : `Planbox ${index + 1} öffnen`}</button>
      <small>{node.planState === 'draft' ? 'Entwurf · nicht übernommen' : 'Übernommen'}</small>
    </div>)}
    {links && links.total > links.nodes.length ? <small>{links.total - links.nodes.length} weitere Planboxen im Whiteboard</small> : null}
  </dd></div>;
}
