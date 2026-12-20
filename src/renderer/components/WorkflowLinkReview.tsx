import { useLayoutEffect } from 'react';
import type { WorkflowEdge } from '../../shared/parallel-runs';
import type { ProjectSnapshot } from '../../shared/types';
import type { ApplyWorkflowPlan, SavedWorkflowPlan } from '../../shared/workflow-plan';
import type { LanguagePreference } from '../language';
import { recheckLabels } from './workflow-recheck-language';

export function matchingLinks(snapshot: ProjectSnapshot, plan: SavedWorkflowPlan, bindings: ApplyWorkflowPlan['bindings']) {
  const cards = new Map(bindings.map(item => [item.taskId, item.card?.id]));
  return (snapshot.directLinks ?? []).filter(link => plan.tasks.some(task => cards.get(task.id) === link.nextId &&
    task.after.some(id => cards.get(id) === link.firstId)));
}

export function WorkflowLinkReview({ snapshot, language, links, confirmed, onConfirm }: {
  snapshot: ProjectSnapshot; language: LanguagePreference; links: WorkflowEdge[];
  confirmed: string; onConfirm: (value: string) => void;
}) {
  const t = recheckLabels(language);
  const scope = JSON.stringify(links);
  useLayoutEffect(() => {
    if (confirmed && confirmed !== scope) onConfirm('');
  }, [scope, confirmed, onConfirm]);
  if (!links.length) return null;
  const title = (id: string) => <bdi>{snapshot.cards.find(card => card.id === id)?.title} · #{id.slice(0, 6)}</bdi>;
  return <section className="wf-plan-inspector">
    <strong>{t('direct')}</strong>
    {links.map(link => <div key={link.firstId + '/' + link.nextId}>{title(link.firstId)} → {title(link.nextId)}</div>)}
    <small>{t('effect')}</small>
    <label><input type="checkbox" checked={confirmed === scope} disabled={links.some(item => !item.stamp)}
      onChange={event => onConfirm(event.target.checked ? scope : '')} /> {t('adopt')}</label>
  </section>;
}
