import type { TransferTemplateRef, TransferTemplates as Templates } from '../../shared/team-plan-transfer';
import type { WorkflowPlan } from '../../shared/workflow-plan';
import { libraryLimit } from '../../shared/team-workflow-plan';
import { useUiLanguage } from '../ui-language';
import { agentRoleName } from './AgentIdentity';
import { accountText } from './account-language';
import { workflowLabels } from './workflow-language';
import { workflowPlanLabels } from './workflow-plan-language';
import './transfer-templates.css';

function Contents({ plan, columns }: { plan: WorkflowPlan; columns: Templates['columns'] }) {
  const language = useUiLanguage();
  const t = workflowPlanLabels(language);
  const local = workflowLabels(language);
  return <div className="transfer-template-text" tabIndex={0} role="region" aria-label={plan.name}>
    <strong><bdi>{plan.name}</bdi></strong>
    {plan.tasks.map((task, index) => <section key={task.id}>
      <strong>{index + 1}. <bdi>{task.title}</bdi></strong>
      <small>{!task.after.length ? t('independent') : [t('after'), ...task.after.map(id =>
        (plan.tasks.findIndex(item => item.id === id) + 1).toString())].join(' · ')}</small>
      {task.description && <p dir="auto">{task.description}</p>}
      <ol>{task.steps.map((step, i) => <li key={i}>
        <bdi>{columns.find(item => item.id === step.columnId)?.name}</bdi>
        {' · '}{step.role ? agentRoleName(step.role, language) : local('manualMode')}
        {step.requireApproval && local('approveMark')}
        {step.instruction && <p dir="auto">{step.instruction}</p>}
      </li>)}</ol>
    </section>)}
  </div>;
}

export function TransferTemplates({ data, locked, onReview }: {
  data: Templates;
  locked: boolean;
  onReview: (chosen: TransferTemplateRef[], inspect?: TransferTemplateRef) => void;
}) {
  const language = useUiLanguage();
  const t = accountText(language);
  const { columns, selected, inspecting } = data;
  const refs = selected.map(({ id, revision }) => ({ id, revision }));
  const available = data.choices.filter(item => !refs.some(ref => ref.id === item.id));
  const read = inspecting && 'plan' in inspecting ? inspecting : undefined;
  return <section className="transfer-templates" aria-label={t('localTemplates')}>
    <h3>{t('localTemplates')} · {selected.length}</h3>
    <p>{t('templateHint')}</p>
    {selected.map(item => <details key={item.id} open={selected.length === 1}>
      <summary><bdi>{item.plan.name}</bdi> · {t('templateIncluded')}</summary>
      <Contents plan={item.plan} columns={columns} />
      {!locked && <button type="button" className="text-button"
        onClick={() => onReview(refs.filter(ref => ref.id !== item.id))}>{t('keepPrivate')}</button>}
    </details>)}
    {!locked && available.length > 0 && selected.length < libraryLimit && <label>{t('inspectTemplate')}
      <select value={inspecting?.id ?? ''} onChange={event => {
        const match = available.find(item => item.id === event.target.value);
        if (match) onReview(refs, { id: match.id, revision: match.revision });
      }}>
        <option value="" disabled>{t('chooseTemplate')}</option>
        {available.map((item, index) => <option key={item.id} value={item.id} disabled={!item.name}>
          {index + 1}. {item.name || t('templateUnavailable')}
        </option>)}
      </select>
    </label>}
    {inspecting && !locked && <>
      {read ? <Contents plan={read.plan} columns={columns} /> :
        <p role="status">{'issue' in inspecting && inspecting.issue === 'limit' ? t('templateLimit') : t('templateUnavailable')}</p>}
      <div className="account-line">
        <button type="button" className="text-button" onClick={() => onReview(refs)}>{t('keepPrivate')}</button>
        {read && <button type="button" className="secondary-button"
          onClick={() => onReview([...refs, { id: read.id, revision: read.revision }])}>{t('includeTemplate')}</button>}
      </div>
    </>}
  </section>;
}
