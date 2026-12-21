import { useLayoutEffect, useRef, useState } from 'react';
import { WORKFLOW_GOAL_LIMIT, type WorkflowPlan, type WorkflowSuggestionScope, type WorkflowSuggestion, type SuggestedCard } from '../../shared/workflow-plan';
import type { WorkflowPlanEditorProps } from './WorkflowPlanEditor';
import type { AgentRole } from '../../shared/types';
import { workflowPlanAgentReady, type SuggestedRole } from '../../shared/workflow-plan';
import { agentRoleName, agentOptionLabel } from './AgentIdentity';
import type { AdvisoryUsage } from '../../shared/usage';
import { AdvisoryReceipt } from './AdvisoryReceipt';
import { WorkflowPlanGraph } from './WorkflowPlanGraph';
import { WorkflowPlanRoute } from './WorkflowPlanRoute';
import { workflowLabels } from './workflow-language';
import { workflowPlanLabels } from './workflow-plan-language';

type Props = Pick<WorkflowPlanEditorProps, 'language' | 'columns' | 'agents' | 'onCancel' | 'conversation'> & {
  scope: WorkflowSuggestionScope;
  onUse: (plan: WorkflowPlan, matches: SuggestedCard[]) => void;
};

export function WorkflowPlanSuggestion({ language, columns, agents, scope, onCancel, onUse, conversation }: Props) {
  const t = workflowPlanLabels(language);
  const w = workflowLabels(language);
  const [request, setRequest] = useState(conversation?.text ?? '');
  const [includeTitles, setIncludeTitles] = useState(false);
  const [board, setBoard] = useState<Extract<WorkflowSuggestion, { status: 'ready' }>['board']>();
  const [plan, setPlan] = useState<WorkflowPlan>();
  const [unassigned, setUnassigned] = useState<SuggestedRole[]>([]);
  const [usage, setUsage] = useState<AdvisoryUsage>();
  const [selected, select] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const pending = useRef<string | null>(null);
  const context = JSON.stringify([scope, columns.map(c => [c.id, c.name]), agents, language]);

  function stop() {
    const id = pending.current;
    pending.current = null;
    if (id) void window.studio.cancelWorkflowPlanSuggestion(id).catch(() => undefined);
  }

  useLayoutEffect(() => {
    setPlan(undefined);
    setBusy(false);
    return stop;
  }, [context]);

  async function suggest() {
    if (pending.current || !request.trim()) return;
    const requestId = crypto.randomUUID();
    pending.current = requestId;
    setBusy(true);
    setError('');
    try {
      const result = await window.studio.suggestWorkflowPlan({ ...scope, language, request, requestId,
        ...(includeTitles ? { includeTitles: true as const } : {}) });
      if (requestId !== pending.current) return;
      if (result.status === 'ready') {
        setPlan(result.plan);
        setBoard(result.board);
        setUsage(result.usage);
        setUnassigned(result.unassigned ?? []);
        select(result.plan.tasks[0]!.id);
      } else if (result.status !== 'cancelled') {
        setError(t(result.status === 'failed' ? 'noSuggestion' : result.status === 'invalid' ? 'unsafe' : result.status));
      }
    } catch { if (pending.current === requestId) setError(t('noSuggestion')); }
    finally {
      if (pending.current === requestId) {
        pending.current = null;
        setBusy(false);
      }
    }
  }

  if (!plan) return <div className="wf-plan-editor">
    {conversation && <p>{t('checkGoal')} {conversation.shortened && t('shortened')}</p>}
    <label>{t('goal')}<textarea autoFocus rows={conversation ? 8 : 3} value={request} maxLength={WORKFLOW_GOAL_LIMIT} disabled={busy}
      onChange={event => { setRequest(event.target.value); setError(''); }} placeholder={t('example')} /></label>
    <p>{t('disclosure')}</p>
    <label><input type="checkbox" checked={includeTitles} disabled={busy}
      onChange={event => setIncludeTitles(event.currentTarget.checked)} />{t('titles')}</label>
    <div className="wf-plan-tools">
      <button type="button" className="primary-button" disabled={busy || !request.trim()} onClick={() => void suggest()}>{t('suggest')}</button>
      <button type="button" className="text-button" onClick={() => {
        if (busy) { stop(); setBusy(false); } else onCancel();
      }}>{w('cancel')}</button>
      {busy && <span role="status">{t('suggesting')}</span>}
    </div>
    {error && <p role="alert">{error}</p>}
  </div>;

  const candidates = agents?.filter(workflowPlanAgentReady);
  const roles = [...new Set(unassigned.map(item => item.role))];
  const assign = (role: AgentRole, value: string) => {
    const assignee = candidates?.find(agent => agent.id === value);
    setPlan({ ...plan, tasks: plan.tasks.map(task => ({
      ...task, steps: task.steps.map((step, index) => {
        if (!unassigned.some(row => row.role === role && row.taskId === task.id && row.step === index)) return step;
        return { ...step, agentId: assignee?.id, role: assignee?.role ?? null, requireApproval: !!assignee };
      }),
    })) });
  };
  const task = plan.tasks.find(item => item.id === selected)!;
  const match = board?.matches.find(item => item.taskId === selected);
  return <section className="wf-plan-editor" aria-label={w('preview')}>
    <div className="wf-plan-tools">
      <strong>{plan.name}</strong>
      <button type="button" className="text-button" onClick={() => setPlan(undefined)}>{t('reviseGoal')}</button>
      <button type="button" className="primary-button" onClick={() => onUse(plan, board?.matches ?? [])}>{t('useSuggestion')}</button>
    </div>
    <p role="status">{t('previewHint')}</p>
    {board && <small>{t('sent')} · {board.count}{board.partial && ' · ' + t('partial')}</small>}
    {usage && <AdvisoryReceipt usage={usage} />}
    {candidates && roles.length > 0 && <fieldset className="wf-plan-assignment">
      <legend>{t('assignMissing')}</legend>
      {roles.map(role => {
        const match = unassigned.find(item => item.role === role)!;
        const assigned = plan.tasks.find(task => task.id === match.taskId)?.steps[match.step]?.agentId;
        return <label key={role}>{agentRoleName(role, language)}
          <select value={assigned ?? ''} disabled={!candidates.length} onChange={event => assign(role, event.currentTarget.value)}>
            <option value="">{w('manualMode')}</option>
            {candidates.map(agent => <option value={agent.id} key={agent.id}>{agentOptionLabel(agent, agent.role, language)}</option>)}
          </select>
        </label>;
      })}
    </fieldset>}
    <div className="wf-plan-split">
      <WorkflowPlanGraph language={language} tasks={plan.tasks} columns={columns} agents={agents} selectedId={selected} onSelect={select} />
      <div className="wf-plan-inspector">
        <h3>{task.title}</h3>
        {board && <strong>{match ? <>{t('match')} · <bdi>{match.title}</bdi> · #{match.cardId.slice(0, 6)}</> : t('newCard')}</strong>}
        <small>{task.after.length ? [t('after'), ...task.after.map(id => plan.tasks.find(item => item.id === id)?.title)].join(' · ') : t('independent')}</small>
        {task.description !== task.steps[0]?.instruction && <p>{task.description}</p>}
        <WorkflowPlanRoute language={language} columns={columns} agents={agents} task={task} />
      </div>
    </div>
  </section>;
}
