import { useEffect, useState } from 'react';
import { useUiLanguage } from '../ui-language';
import { cardCreateLabels } from './team-card-create-language';

type PlanLink = { id: string; planState: 'draft' | 'accepted' };

/** Read-only navigation from a canonical team card to its directly linked plan boxes. */
export function TeamCardPlanLinks({ workspaceId, projectId, cardId, offline, onOpenNode }: {
  workspaceId: string; projectId: string; cardId: string; offline: boolean; onOpenNode: (nodeId: string) => void;
}) {
  const t = cardCreateLabels(useUiLanguage());
  const [links, setLinks] = useState<PlanLink[] | null>(null);
  const [total, setTotal] = useState(0);
  const [error, setError] = useState(false);
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    let active = true;
    setLinks(null); setTotal(0); setError(false);
    if (!offline) void window.studio.teamWhiteboard({ workspaceId, projectId, levels: true }).then((snapshot) => {
      if (!active || snapshot.projectId !== projectId) return;
      const matches = snapshot.nodes.filter((node) => node.reference?.kind === 'card' && node.reference.cardId === cardId);
      setTotal(matches.length);
      setLinks(matches.slice(0, 8).map((node) => ({ id: node.id, planState: node.planState })));
    }).catch(() => { if (active) setError(true); });
    return () => { active = false; };
  }, [workspaceId, projectId, cardId, offline, retry]);

  if (offline || !error && !total) return null;
  return <section className="team-card-plan-links" aria-label={t('planBoxes')}>
    <strong>Whiteboard</strong>
    {error ? <p>{t('planBoxesFailed')} <button type="button" className="text-button"
      onClick={() => setRetry((value) => value + 1)}>{t('retry')}</button></p> : null}
    {links?.map((node, index) => <div key={node.id}><button type="button" className="text-button"
      onClick={() => onOpenNode(node.id)}>{links.length === 1 ? t('openBox') : t('openBoxNumber', index + 1)}</button>
      <small>{t(node.planState === 'draft' ? 'boxDraft' : 'boxAccepted')}</small></div>)}
    {total > 8 ? <small>{t('moreBoxes', total - 8)}</small> : null}
  </section>;
}
