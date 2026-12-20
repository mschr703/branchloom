import { useEffect, useState } from 'react';
import type { ProjectSnapshot, Workflow } from '../../shared/types';
import type { LanguagePreference } from '../language';
import type { Mutate } from './shared';
import { workflowLabels } from './workflow-language';
import { recheckLabels } from './workflow-recheck-language';

function relevant(snapshot: ProjectSnapshot, flow: Workflow) {
  if (!flow.plan || !snapshot.manualIssues?.length) return;
  const ids = new Set([flow.id]);
  for (const id of ids) {
    const row = snapshot.workflows.find(item => item.id === id);
    if (row?.plan?.runId === flow.plan.runId) for (const parent of row.plan.after) ids.add(parent);
  }
  return snapshot.manualIssues.find(item => item.runId === flow.plan!.runId && ids.has(item.workflowId));
}

export function hasManualIssue(snapshot: ProjectSnapshot, flow: Workflow) {
  return !!relevant(snapshot, flow);
}

export function reviewedStep(flow: Workflow) {
  const { state, currentStep, pauseReason, updatedAt, cardReview } = flow;
  return { state, currentStep, pauseReason, updatedAt, ...(cardReview && { cardStamp: cardReview.stamp }) };
}

/** Let the user inspect the current predecessor directly from an affected successor. */
export function WorkflowManualReview({ snapshot, flow, language, mutate }: {
  snapshot: ProjectSnapshot; flow: Workflow; language: LanguagePreference; mutate: Mutate;
}) {
  const t = recheckLabels(language), w = workflowLabels(language);
  const [stamp, inspect] = useState('');
  const [saving, save] = useState(false);
  const [failed, fail] = useState(false);
  const issue = relevant(snapshot, flow);
  useEffect(() => { inspect(''); fail(false); }, [issue?.stamp]);
  if (!issue) {
    const review = flow.cardReview;
    if (!review || !flow.plan || flow.cardIds[0] !== review.cardId) return null;
    const target = snapshot.cards.find(item => item.id === review.cardId);
    if (!target) return null;
    return <details key={review.stamp} open={flow.state === 'paused'} className="wf-card-review">
      <summary>{t('version')} {review.revision} · <bdi>{target.title}</bdi> · #{target.id.slice(0, 6)}</summary>
      {target.description && <p className="wf-plan-instruction">{target.description}</p>}
      <small>{[target.planningArea, target.nextStep, target.plannedDueDate, ...target.labels].filter(Boolean).join(' · ')}</small>
      {review.criteria.length > 0 && <ul>{review.criteria.map((line, i) => <li key={i}>{line}</li>)}</ul>}
    </details>;
  }
  const card = snapshot.cards.find(item => item.id === issue.cardId);
  const parent = snapshot.workflows.find(item => item.id === issue.workflowId);
  const blocked = !card || card.archivedAt || !parent || snapshot.queue.state !== 'off' ||
    (!!snapshot.runPause && snapshot.runPause.state !== 'active') || snapshot.workflowRound?.endedAt === null ||
    snapshot.workflows.some(item => item.plan?.runId === issue.runId && item.state === 'running');
  return <section className="wf-plan-inspector" aria-label={t('review')}>
    <strong>{t('stale')} · <bdi>{card?.title ?? parent?.plan?.task}</bdi> · #{issue.cardId.slice(0, 6)}</strong>
    {blocked || !card ? <small>{t('blocked')}</small> : stamp !== issue.stamp ?
      <button type="button" className="secondary-button" disabled={saving}
        onClick={() => { inspect(issue.stamp); fail(false); }}>{t('review')}</button> : <>
      <small>{t('version')} {issue.revision} · {snapshot.columns.find(col => col.id === card.columnId)?.name}</small>
      <p className="wf-plan-instruction">{card.description}</p>
      {[card.planningArea, card.nextStep, card.plannedDueDate, ...card.labels].filter(Boolean).join(' · ')}
      {issue.criteria.length > 0 && <ul>{issue.criteria.map((line, i) => <li key={i}>{line}</li>)}</ul>}
      {parent?.plan?.instructions.map((line, i) => line && <p className="wf-plan-instruction" key={i}>{line}</p>)}
      <small>{t('effectManual')}</small>
      <div className="wf-plan-tools">
        <button type="button" className="text-button" disabled={saving} onClick={() => inspect('')}>{w('cancel')}</button>
        <button type="button" className="secondary-button" disabled={saving} onClick={async () => {
          if (saving || issue.stamp !== stamp) return;
          save(true);
          try {
            const ok = await mutate(() => window.studio.confirmManualPlanResult({ ...issue,
              projectId: snapshot.project.id, confirmed: true }));
            fail(!ok);
          } catch { fail(true); }
          finally { save(false); inspect(''); }
        }}>{t('accept')}</button>
      </div>
    </>}
    {failed && <p role="alert">{t('failed')}</p>}
  </section>;
}
