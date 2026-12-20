import type { AgentPreset } from '../../shared/types';
import { workflowPlanAgentReady, type WorkflowPlanTask } from '../../shared/workflow-plan';
import type { LanguagePreference } from '../language';
import { AgentIdentity, AgentRoleMark, agentRoleName } from './AgentIdentity';
import { workflowLabels } from './workflow-language';
import { workflowPlanLabels } from './workflow-plan-language';

type Props = {
  language: LanguagePreference;
  columns: { id: string; name: string }[];
  agents?: AgentPreset[];
  task: WorkflowPlanTask;
  current?: number;
};

export function WorkflowPlanRoute({ language, columns, agents, task, current }: Props) {
  const w = workflowLabels(language);
  const t = workflowPlanLabels(language);
  return <ol>{task.steps.map((step, index) => {
    const agent = agents?.find(item => item.id === step.agentId);
    const owner = step.agentId
      ? agent && workflowPlanAgentReady(agent) ? <AgentIdentity agent={agent} /> : t('missing')
      : step.role ? <><AgentRoleMark role={step.role} /> {agentRoleName(step.role, language)}</> : w('manualMode');
    return <li key={index} aria-current={current === index ? 'step' : undefined}>
      <span className="wf-plan-route-summary">{columns.find(item => item.id === step.columnId)?.name ?? w('removedColumn')} · {owner}
        {agents && step.requireApproval && w('approveMark')}{step.useWorktree && w('treeMark')}</span>
      {step.instruction && <p className="wf-plan-instruction">{step.instruction}</p>}
    </li>;
  })}</ol>;
}
