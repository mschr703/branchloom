import { useUiLanguage } from '../ui-language';
import { workflowLabels } from './workflow-language';
import type { LanguagePreference } from '../language';
import { agentOptionLabel } from './AgentIdentity';
import { AgentAvailability, type useAgentAvailability } from './AgentAvailability';
import { canOnlyRead } from '../../shared/phase-rules';
import type { AgentPreset, Column, ColumnEffort } from '../../shared/types';
import { AgentModelFields, type ColumnValues, type useCodexModels } from './AgentSetup';
import './workflow-step-rows.css';

interface Props {
  language?: LanguagePreference;
  columns: Column[];
  agents: AgentPreset[];
  programs?: ReturnType<typeof useAgentAvailability>;
  selectedIds: string[];
  approvalIds: string[];
  worktreeIds: string[];
  parallelIds: string[];
  reviewIds?: string[];
  agentByColumn: Record<string, string>;
  modelByColumn: Record<string, string>;
  effortByColumn: Record<string, ColumnEffort | ''>;
  codex: ReturnType<typeof useCodexModels>;
  toggleStep: (id: string) => void;
  toggleApproval: (id: string) => void;
  toggleWorktree: (id: string) => void;
  toggleParallel: (id: string) => void;
  toggleReview?: (id: string) => void;
  /** How many of the chosen cards wait for nothing. Two of them could be in work at the same time. */
  free?: number;
  /** Ticks both boxes that a step needs for that. */
  sideBySide?: (id: string) => void;
  changeAgent: (id: string, agentId: string) => void;
  changeModel: (id: string, model: string) => void;
  changeEffort: (id: string, effort: ColumnEffort | '') => void;
}

/** Only a step with the agent of its column takes over the column's model and level. */
export function stepColumn(column: Column, agentId: string | null): ColumnValues {
  return agentId && agentId === column.agentId ? { model: column.model, effort: column.effort } : null;
}

export function WorkflowStepRows(props: Props) {
  const currentLanguage = useUiLanguage();
  const language = props.language ?? currentLanguage;
  const t = workflowLabels(language);
  // The first agent step decides how many cards begin. One hint is enough for the form.
  const begins = props.columns.find(column => props.selectedIds.includes(column.id) && (props.agentByColumn[column.id] ?? column.agentId))?.id;
  return <div className="step-form-list">
    {props.columns.map((column) => {
      const selected = props.selectedIds.includes(column.id);
      const agentId = props.agentByColumn[column.id] ?? column.agentId ?? '';
      const agent = props.agents.find((item) => item.id === agentId);
      const review = props.reviewIds?.includes(column.id) ?? false;
      const program = selected && agent?.enabled ? props.programs?.status(agent) : null;
      return <div className="workflow-step-row" key={column.id} data-selected={selected || undefined} data-agent={!!agentId || undefined} aria-label={t('stepFor', column.name)}>
        <div className="workflow-step-row-head">
          <label className="step-main"><input type="checkbox" checked={selected} onChange={() => props.toggleStep(column.id)} /> <span>{column.name}</span></label>
          <label className="approval-check"><input type="checkbox" checked={props.approvalIds.includes(column.id)} disabled={!selected} onChange={() => props.toggleApproval(column.id)} /> {t('beforeStart')}</label>
          <label className="approval-check"><input type="checkbox" aria-label={t('treeFor', column.name)} checked={props.worktreeIds.includes(column.id) && Boolean(agentId)} disabled={!selected || !agentId || review} onChange={() => props.toggleWorktree(column.id)} /> {t('localCopies')}</label>
          <label className="approval-check"><input type="checkbox" aria-label={t('parallelFor', column.name)} checked={props.parallelIds.includes(column.id) && props.worktreeIds.includes(column.id) && Boolean(agentId)} disabled={!selected || !agentId || review || !props.worktreeIds.includes(column.id)} onChange={() => props.toggleParallel(column.id)} /> {t('parallel')}</label>
          <label className="approval-check"><input type="checkbox" aria-label={t('independentFor', column.name)} checked={review} disabled={!selected || !agent || !canOnlyRead(agent.kind) || !props.worktreeIds.includes(column.id) || props.parallelIds.includes(column.id)} onChange={() => props.toggleReview?.(column.id)} /> {t('independent')}</label>
        </div>
        <div className="workflow-step-row-settings">
          <label>{t('agent')}
            <select aria-label={t('agentFor', column.name)} value={agentId} disabled={!selected}
              onChange={event => props.changeAgent(column.id, event.target.value)}>
              <option value="">{t('manualMode')}</option>
              {props.agents.filter(item => item.enabled || item.id === agentId).map(item =>
                <option key={item.id} value={item.id} disabled={!item.enabled || review && !canOnlyRead(item.kind)}>
                  {item.enabled && props.programs ? props.programs.label(item) : agentOptionLabel(item, item.role, language)}
                  {item.enabled ? '' : t('disabledOption')}
                </option>)}
            </select>
          </label>
          <AgentModelFields profile={selected ? agent : undefined} model={props.modelByColumn[column.id] ?? ''} effort={props.effortByColumn[column.id] ?? ''}
            codex={props.codex} place="card-run" column={stepColumn(column, agentId)} name={column.name}
            onModel={(model, effort) => { props.changeModel(column.id, model); props.changeEffort(column.id, effort); }}
            onEffort={(effort) => props.changeEffort(column.id, effort)} />
        </div>
        {props.sideBySide && column.id === begins && agent?.enabled && !review && props.free! > 1
          && !(props.parallelIds.includes(column.id) && props.worktreeIds.includes(column.id)) && <div className="wf-side-by-side">
          <p role="status">{t('oneByOne', props.free!)}</p>
          <button type="button" className="secondary-button" onClick={event => {
            const row = event.currentTarget.closest('.workflow-step-row');
            props.sideBySide!(column.id);
            // The button goes away with the hint. The box for the own copy is the first one it ticked.
            row?.querySelectorAll<HTMLElement>('.approval-check input')[1]?.focus({ preventScroll: true });
          }}>{t('sideBySide')}</button>
        </div>}
        {selected && review && <p className="field-help">{t('protectReview')}</p>}
        {props.programs && (program === 'missing' || program === 'unresolved') &&
          <AgentAvailability agent={agent} lookup={props.programs} />}
      </div>;
    })}
  </div>;
}
