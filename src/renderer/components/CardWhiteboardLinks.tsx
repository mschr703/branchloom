import { useEffect, useState } from 'react';
import type { WhiteboardCardNodeLinks } from '../../shared/types';
import { useTaskToolText } from './task-tool-phrases-language';

export function CardWhiteboardLinks({ cardId, onOpenWhiteboard }: { cardId: string; onOpenWhiteboard: (nodeId: string) => void }) {
  const t = useTaskToolText();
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
  return <div className="card-overview-whiteboard"><dt>{t('Whiteboard')}</dt><dd>
    {error ? <><span>{t('Planboxen konnten nicht geladen werden.')}</span> <button className="text-button" type="button" onClick={() => setRetry((value) => value + 1)}>{t('Erneut versuchen')}</button></> : null}
    {links?.nodes.map((node, index) => <div key={node.id} className="card-overview-whiteboard-link">
      <button className="text-button" type="button" onClick={() => onOpenWhiteboard(node.id)}>{links.nodes.length === 1 ? t('Planbox öffnen') : t('Planbox {0} öffnen', index + 1)}</button>
      <small>{node.planState === 'draft' ? `${t('Entwurf')} · ${t('nicht übernommen')}` : t('Übernommen')}</small>
    </div>)}
    {links && links.total > links.nodes.length ? <small>{t('{0} weitere Planboxen im Whiteboard', links.total - links.nodes.length)}</small> : null}
  </dd></div>;
}
