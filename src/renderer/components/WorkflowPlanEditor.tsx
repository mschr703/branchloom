import { useLayoutEffect, useRef, useState } from 'react';
import { ArrowDown, ArrowUp, GitBranch, Plus, Redo2, Trash2, Undo2 } from 'lucide-react';
import { AGENT_ROLES, type AgentPreset, type AgentRole } from '../../shared/types';
import { PLAN_LIMITS, validateWorkflowPlan, workflowPlanAgentReady, type WorkflowPlan, type WorkflowPlanStep, type WorkflowPlanTask, type WorkflowSuggestionScope } from '../../shared/workflow-plan';
import type { LanguagePreference } from '../language';
import { shownFailure } from '../phrase-book';
import { agentOptionLabel, agentRoleName } from './AgentIdentity';
import { linkLabels } from './workflow-link-language';
import { changeDraftLink, useWorkflowDraft } from './workflow-draft';
import { draftLabels } from './workflow-draft-language';
import { WorkflowPlanGraph } from './WorkflowPlanGraph';
import { WorkflowPlanSuggestion } from './WorkflowPlanSuggestion';
import type { ConversationGoal } from './ConversationPlan';
import type { SuggestedCard } from '../../shared/workflow-plan';
import { workflowPlanLabels } from './workflow-plan-language';
import { workflowLabels } from './workflow-language';

export interface WorkflowPlanEditorProps {
  language: LanguagePreference;
  columns: { id: string; name: string }[];
  agents?: AgentPreset[];
  initialPlan?: WorkflowPlan;
  copied?: boolean;
  protectDraft?: boolean;
  recovery?: { label: string; open: (draft: WorkflowPlan) => void };
  linked?: ReadonlyMap<string, { id: string }>;

  suggestionScope?: WorkflowSuggestionScope;
  conversation?: ConversationGoal;
  onSave: (plan: WorkflowPlan, matches?: SuggestedCard[]) => Promise<void>;
  onCancel: () => void;
  registerLeaveGuard?: (guard: () => boolean) => () => void;
}

function newStep(columnId: string): WorkflowPlanStep {
  return { columnId, role: null, requireApproval: false, instruction: '' };
}

function newTask(columnId: string, parent?: string): WorkflowPlanTask {
  return { id: crypto.randomUUID(), title: '', description: '', steps: [newStep(columnId)], after: parent ? [parent] : [] };
}

function downstream(tasks: WorkflowPlanTask[], id: string): Set<string> {
  const result = new Set([id]);
  for (const value of result) for (const task of tasks) if (task.after.includes(value)) result.add(task.id);
  return result;
}

export function WorkflowPlanEditor({ language, columns, agents, initialPlan, copied, protectDraft, recovery, linked,
  suggestionScope, conversation, onSave, onCancel, registerLeaveGuard }: WorkflowPlanEditorProps) {
  const w = workflowLabels(language);
  const t = workflowPlanLabels(language);
  const [original] = useState<WorkflowPlan>(() => initialPlan ?? { name: '', tasks: [newTask(columns[0]?.id ?? '')] });
  const d = draftLabels(language);
  const { plan, selection, select, update: commit, endTyping, canUndo, canRedo, restore } = useWorkflowDraft(original);
  const [suggesting, setSuggesting] = useState(Boolean(conversation));
  const [matches, setMatches] = useState<SuggestedCard[]>([]);
  const [graphReset, resetGraph] = useState(0);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const titleField = useRef<HTMLInputElement>(null);
  const task = plan.tasks.find(item => item.id === selection)!;
  const sourceCard = linked?.get(task.id);
  const match = matches.find(item => item.taskId === task.id);
  const excluded = downstream(plan.tasks, task.id);
  const dirty = !!protectDraft || suggesting || JSON.stringify(plan) !== JSON.stringify(original);
  const profiles = agents?.filter(workflowPlanAgentReady);

  function canLeave() { return !saving && (!dirty || window.confirm(w('discard'))); }
  useLayoutEffect(() => registerLeaveGuard?.(canLeave), [registerLeaveGuard, dirty, saving, language]);
  function reset() { resetGraph(value => value + 1); setError(''); }
  function history(redo: boolean) {
    if (saving || (redo ? !canRedo : !canUndo)) return;
    reset();
    restore(redo);
  }
  function update(next: WorkflowPlan, selectedId = selection, field?: string) {
    reset();
    commit(next, selectedId, field);
  }
  function change(partial: Partial<WorkflowPlanTask>, field?: string) {
    update({ ...plan, tasks: plan.tasks.map(item => item === task ? { ...item, ...partial } : item) }, selection, field);
  }
  function canLink(from: string, to: string) {
    const target = plan.tasks.find(item => item.id === to);
    return !!target && target.after.length < PLAN_LIMITS.after && !target.after.includes(from) &&
      plan.tasks.some(item => item.id === from) && !downstream(plan.tasks, to).has(from);
  }
  function link(from: string, to: string) {
    if (!canLink(from, to)) return;
    update({ ...plan, tasks: plan.tasks.map(item => item.id === to ? { ...item, after: [...item.after, from] } : item) }, to);
  }
  function editLink(from: string, to: string, insert: boolean) {
    const added = insert ? newTask(columns[0]?.id ?? '', from) : undefined;
    const next = changeDraftLink(plan, from, to, added);
    if (!next) return;
    update(next, added?.id ?? to);
    titleField.current?.focus();
  }
  function setStep(index: number, patch: Partial<WorkflowPlanStep>) {
    change({ steps: task.steps.map((step, i) => index === i ? { ...step, ...patch } : step) },
      patch.instruction === undefined ? undefined : 'instruction-' + index);
  }
  function moveStep(index: number, by: number) {
    const steps = [...task.steps];
    const current = steps.splice(index, 1)[0]!;
    steps.splice(index + by, 0, current);
    change({ steps });
  }
  function addTask(parent?: string) {
    const added = newTask(columns[0]?.id ?? '', parent);
    update({ ...plan, tasks: [...plan.tasks, added] }, added.id);
    titleField.current?.focus();
  }
  function removeTask() {
    const affected = plan.tasks.filter(item => item.after.includes(task.id)).map(item =>
      (item.title || t('title')) + ' · ' + (item.after.length === 1 ? t('independent') :
        [t('after'), ...item.after.filter(id => id !== task.id).map(id => plan.tasks.find(row => row.id === id)?.title)].join(' · ')));
    if (!window.confirm([t('removeLinks'), ...(affected.length ? [d('affected'), ...affected] : []),
      ...(linked ? [d('unchanged')] : [])].join('\n'))) return;
    const tasks = plan.tasks.filter(item => item !== task).map(item => ({ ...item, after: item.after.filter(id => id !== task.id) }));
    update({ ...plan, tasks }, tasks[0]!.id);
  }

  function invalidStep(step: WorkflowPlanStep) {
    return !columns.some(column => column.id === step.columnId) || (profiles
      ? step.agentId ? !profiles.some(agent => agent.id === step.agentId && (agent.role ?? null) === step.role) : !!step.role || !!step.unassigned
      : !!step.agentId);
  }
  async function save() {
    if (saving || recovery) return;
    const invalid = plan.tasks.find(item => !item.title.trim() || item.steps.some(invalidStep));
    if (invalid) select(invalid.id);
    let valid: WorkflowPlan;
    try {
      if (invalid) throw new Error();
      valid = validateWorkflowPlan(plan);
    } catch { setError(t('invalid')); return; }
    setSaving(true);
    setError('');
    try { await onSave(valid, matches.filter(item => valid.tasks.some(row => row.id === item.taskId))); }
    catch (reason) { setError(reason instanceof Error ? reason.message : t('failed')); }
    finally { setSaving(false); }
  }
  if (suggesting && suggestionScope && !initialPlan) return <WorkflowPlanSuggestion
    scope={suggestionScope} language={language} columns={columns} agents={agents} conversation={conversation} onCancel={() => setSuggesting(false)}
    onUse={(value, existing) => { setMatches(existing); update(value, value.tasks[0]!.id); setSuggesting(false); }} />;
  const full = plan.tasks.length >= PLAN_LIMITS.tasks;
  return <fieldset className="wf-plan-editor" disabled={saving} aria-label={t('library')} aria-busy={saving} onBlur={endTyping}
    onKeyDown={event => {
      if (!(event.ctrlKey || event.metaKey) || event.altKey || event.nativeEvent.isComposing || event.defaultPrevented ||
        event.currentTarget.matches(':disabled')) return;
      const key = event.key.toLowerCase();
      if (key !== 'z' && key !== 'y') return;
      event.preventDefault(); event.stopPropagation();
      history(key === 'y' || event.shiftKey);
    }}>
    <div className="wf-plan-tools">
      <label>{t('name')}<input maxLength={PLAN_LIMITS.name} autoFocus autoComplete="off" value={plan.name}
        onChange={event => update({ ...plan, name: event.target.value }, selection, 'name')} /></label>
      {!initialPlan && suggestionScope && !dirty && <button type="button" className="secondary-button"
        onClick={() => setSuggesting(true)}>{t('fromGoal')}</button>}
      <button type="button" className="text-button" onClick={() => { if (canLeave()) onCancel(); }}>{w('cancel')}</button>
      {!recovery && <button type="button" className="primary-button" onClick={() => void save()}>
        {saving ? t('saving') : linked ? linkLabels(language)('preview') : t('save')}</button>}
    </div>
    {recovery && <div className="wf-plan-tools">
      <button type="button" className="secondary-button" onClick={() => recovery.open(plan)}>{recovery.label}</button>
    </div>}
    {copied && <p>{d('detached')}{plan.tasks.some(row => row.steps.some(step => step.unassigned)) && ' ' + d('assign')}</p>}
    {error && !recovery && <p role="alert">{shownFailure(language, error)}</p>}
    <div className="wf-plan-split">
      <div className="wf-plan-overview">
        <div className="wf-plan-tools wf-draft-history">
          <button type="button" className="text-button" disabled={!canUndo} aria-keyshortcuts="Control+z Meta+z"
            onClick={() => history(false)}><Undo2 size={15} aria-hidden />{d('undo')}</button>
          <button type="button" className="text-button" disabled={!canRedo} aria-keyshortcuts="Control+y Control+Shift+z Meta+Shift+z"
            onClick={() => history(true)}><Redo2 size={15} aria-hidden />{d('redo')}</button>
        </div>
        <WorkflowPlanGraph language={language} tasks={plan.tasks} columns={columns} agents={profiles} selectedId={task.id} onSelect={select}
          card={item => {
            const bound = linked?.get(item.id);
            return bound ? { id: bound.id, title: item.title } : undefined;
          }} connect={{ can: canLink, add: link, edit: editLink, full, linked: !!linked, reset: graphReset }} />
        <div className="wf-plan-tools">
          <button type="button" className="secondary-button" disabled={full} onClick={() => addTask()}>
            <Plus size={15} />{t('add')}</button>
          <button type="button" className="secondary-button" disabled={full} onClick={() => addTask(task.id)}>
            <GitBranch size={15} />{t('follow')}</button>
        </div>
      </div>
      <div className="wf-plan-inspector">
        <div className="wf-plan-tools">
          <label>{t('title')}<input ref={titleField} value={task.title} maxLength={PLAN_LIMITS.title} autoComplete="off"
            onChange={event => change({ title: event.target.value }, 'title')} /></label>
          <button type="button" className="icon-button" disabled={plan.tasks.length === 1} aria-label={t('remove')} title={t('remove')}
            onClick={removeTask}><Trash2 size={16} /></button>
        </div>
        {sourceCard ? <p className="wf-link-identity">#{sourceCard.id.slice(0, 6)} · {linkLabels(language)('bound')}</p>
          : <label>{t('description')}<textarea value={task.description} rows={2} maxLength={PLAN_LIMITS.description}
            onChange={event => change({ description: event.target.value }, 'description')} /></label>}
        {match && <p>{t('match')} · <bdi>{match.title}</bdi> · #{match.cardId.slice(0, 6)}</p>}
        {plan.tasks.length > 1 && <fieldset className="wf-plan-links">
          <legend>{excluded.size === plan.tasks.length ? t('independent') : t('after')}</legend>
          {excluded.size !== plan.tasks.length && <>
            <small>{t('join')}</small>
            {plan.tasks.map((item, index) => !excluded.has(item.id) && <label key={item.id}>
              <input type="checkbox" checked={task.after.includes(item.id)}
                disabled={!task.after.includes(item.id) && task.after.length >= PLAN_LIMITS.after}
                onChange={event => change({ after: event.target.checked ? [...task.after, item.id] : task.after.filter(id => id !== item.id) })} />
              {item.title || `${t('title')} ${index + 1}`}
            </label>)}
          </>}
        </fieldset>}
        {task.steps.map((step, index) => {
          const number = index + 1;
          const previous = task.steps[index - 1];
          const missing = profiles && (step.unassigned || (step.agentId &&
            !profiles.some(agent => agent.id === step.agentId && (agent.role ?? null) === step.role)));
          return <div key={index} role="group" aria-label={t('step') + ' ' + number} className="wf-plan-step">
            <div className="wf-plan-tools">
              <strong>{t('step')} {number}</strong>
              {task.steps.length > 1 && <>
                <button type="button" className="icon-button" title={t('earlier')} aria-label={t('earlier') + ' ' + number} disabled={!previous}
                  onClick={() => moveStep(index, -1)}><ArrowUp size={15} /></button>
                <button type="button" className="icon-button" title={t('later')} aria-label={t('later') + ' ' + number} disabled={number === task.steps.length}
                  onClick={() => moveStep(index, 1)}><ArrowDown size={15} /></button>
                <button type="button" className="icon-button" title={t('removeStep')} aria-label={t('removeStep') + ' ' + number}
                  onClick={() => change({ steps: task.steps.filter((_, i) => index !== i) })}><Trash2 size={15} /></button>
              </>}
            </div>
            <label>{t('column')}<select value={step.columnId} onChange={event => setStep(index, { columnId: event.target.value })}>
              {!columns.some(column => column.id === step.columnId) && <option value={step.columnId} disabled>{w('removedColumn')}</option>}
              {columns.map(column => <option key={column.id} value={column.id}>{column.name}</option>)}
            </select></label>
            <label>{t('who')}<select value={missing ? 'unassigned' : (agents ? step.agentId : step.role) ?? ''} onChange={event => {
              const value = event.target.value;
              const selected = profiles?.find(agent => agent.id === value);
              setStep(index, { role: agents ? selected?.role ?? null : (value || null) as AgentRole | null,
                agentId: selected?.id, unassigned: undefined, requireApproval: Boolean(value), useWorktree: false });
            }}>
              <option value="">{w('manualMode')}</option>
              {missing && <option value="unassigned" disabled>{t(step.unassigned ? 'unassigned' : 'missing')}{step.role && ' · ' + agentRoleName(step.role, language)}</option>}
              {profiles ? profiles.map(agent => <option key={agent.id} value={agent.id}>
                {agentOptionLabel(agent, agent.role, language)}</option>)
                : AGENT_ROLES.map(role => <option key={role} value={role}>{agentRoleName(role, language)}</option>)}
            </select></label>
            <label>{t('instruction')}<textarea value={step.instruction} rows={2} maxLength={PLAN_LIMITS.instruction}
              onChange={event => setStep(index, { instruction: event.target.value })} /></label>
            {missing ? null : step.agentId || step.role ? <>
              <label><input type="checkbox" disabled={!agents} checked={step.requireApproval}
                onChange={event => setStep(index, { requireApproval: event.target.checked })} />{w('beforeStart')}</label>
              {agents && <label><input type="checkbox" checked={step.useWorktree ?? false}
                onChange={event => setStep(index, { useWorktree: event.target.checked })} />{t('worktree')}</label>}
            </> : <small>{t('manual')}</small>}
          </div>;
        })}
        <button type="button" className="secondary-button" disabled={task.steps.length >= PLAN_LIMITS.steps} onClick={() => {
          const last = columns.findIndex(column => column.id === task.steps.at(-1)?.columnId);
          change({ steps: [...task.steps, newStep(columns[last + 1]?.id ?? columns[0]?.id ?? '')] });
        }}><Plus size={15} />{t('addStep')}</button>
      </div>
    </div>
  </fieldset>;
}
