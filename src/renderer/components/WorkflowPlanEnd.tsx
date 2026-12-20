import { useState } from 'react';
import type { WorkflowPlanEndReview } from '../../shared/workflow-plan-end';
import type { LanguagePreference } from '../language';
import type { Mutate } from './shared';
import { workflowEndText } from './workflow-end-language';
import { workflowLabels } from './workflow-language';

interface Props {
  projectId: string; runId: string; language: LanguagePreference;
  busy: boolean; blocked: boolean; mutate: Mutate;
}

export function WorkflowPlanEnd({ projectId, runId, language, busy, blocked, mutate }: Props) {
  const t = workflowEndText(language);
  const w = workflowLabels(language);
  const [preview, show] = useState<WorkflowPlanEndReview>();
  const [pending, setPending] = useState(false);
  const [error, fail] = useState('');
  async function review() {
    if (busy || pending || blocked) return;
    setPending(true); fail('');
    try {
      const value = await window.studio.endWorkflowPlanRun({ projectId, runId, action: 'preview' });
      if (value.projectId !== projectId || value.runId !== runId || value.endedAt || !value.token) throw Error();
      show(value);
    } catch (reason) { fail(String(reason).includes('Beende laufende') ? t('wait') : t('changed')); }
    finally { setPending(false); }
  }
  async function end() {
    if (!preview || pending || busy || blocked) return;
    setPending(true);
    try {
      const value = await mutate(() => window.studio.endWorkflowPlanRun({
        projectId, runId, action: 'end', token: preview.token, confirmed: true,
      }));
      if (!value?.endedAt || value.token !== preview.token) fail(t('changed'));
    } catch { fail(t('changed')); }
    finally { setPending(false); show(undefined); }
  }
  if (blocked) return <small>{t('wait')}</small>;
  if (!preview) return <div className="wf-plan-tools">
    <button type="button" className="text-button" disabled={busy || pending} onClick={() => void review()}>
      {pending ? w('loading') : t('inspect')}
    </button>
    {error && <span role="alert">{error}</span>}
  </div>;
  return <section className="wf-plan-review" aria-label={t('confirm')}>
    <strong>{preview.name} · #{runId.slice(0, 6)}</strong>
    <p>{t('consequences')} {preview.sharedProject && t('team')}</p>
    <div>{preview.releases.map(item => <div key={item.cardId} className="wf-plan-binding">
      <strong><bdi>{item.title}</bdi> · #{item.cardId.slice(0, 6)}</strong>
      <div>
        <div>{t('remaining')} · {item.remaining}</div>
        {!!item.predecessors.length && <div>{t('removed')} · {item.predecessors.join(', ')}</div>}
        {!!item.kept && <div>{t('kept')} · {item.kept}</div>}
      </div>
    </div>)}</div>
    <p>{t('count')} · {preview.completed}. {t('preserved')}</p>
    <div className="wf-plan-tools">
      <button type="button" className="secondary-button" disabled={pending} onClick={() => show(undefined)}>{w('cancel')}</button>
      <button type="button" className="danger-button" disabled={busy || pending} onClick={() => void end()}>{t('confirm')}</button>
    </div>
  </section>;
}
