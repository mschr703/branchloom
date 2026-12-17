import { useUiLanguage } from '../ui-language';
import { workflowLabels } from './workflow-language';
import type { LanguagePreference } from '../language';
import { agentOptionLabel } from './AgentIdentity';
import type { AgentPreset, Column } from '../../shared/types';
import { COLUMN_EFFORTS } from '../../shared/column-settings';
import './workflow-step-rows.css';

interface Props {
  language?: LanguagePreference;
  columns: Column[];
  agents: AgentPreset[];
  selectedIds: string[];
  approvalIds: string[];
  worktreeIds: string[];
  parallelIds: string[];
  reviewIds?: string[];
  agentByColumn: Record<string, string>;
  modelByColumn: Record<string, string>;
  effortByColumn: Record<string, string>;
  toggleStep: (id: string) => void;
  toggleApproval: (id: string) => void;
  toggleWorktree: (id: string) => void;
  toggleParallel: (id: string) => void;
  toggleReview?: (id: string) => void;
  changeAgent: (id: string, agentId: string) => void;
  changeModel: (id: string, model: string) => void;
  changeEffort: (id: string, effort: string) => void;
}

export function WorkflowStepRows(props: Props) {
  const currentLanguage = useUiLanguage();
  const language = props.language ?? currentLanguage;
  const t = workflowLabels(language);
  return <div className="step-form-list">
    {props.columns.map((column) => {
      const selected = props.selectedIds.includes(column.id);
      const agentId = props.agentByColumn[column.id] ?? column.agentId ?? '';
      const agent = props.agents.find((item) => item.id === agentId);
      const canSetModel = selected && Boolean(agent) && agent?.kind !== 'custom';
      const canSetEffort = selected && (agent?.kind === 'codex' || agent?.kind === 'antigravity');
      const inheritedModel = agentId === column.agentId ? column.model || agent?.model : agent?.model;
      return <div className="workflow-step-row" key={column.id} aria-label={t('stepFor', column.name)}>
        <div className="workflow-step-row-head">
          <label className="step-main"><input type="checkbox" checked={selected} onChange={() => props.toggleStep(column.id)} /> <span>{column.name}</span></label>
          <label className="approval-check"><input type="checkbox" checked={props.approvalIds.includes(column.id)} disabled={!selected} onChange={() => props.toggleApproval(column.id)} /> {t('beforeStart')}</label>
          <label className="approval-check"><input type="checkbox" aria-label={t('treeFor', column.name)} checked={props.worktreeIds.includes(column.id) && Boolean(agentId)} disabled={!selected || !agentId} onChange={() => props.toggleWorktree(column.id)} /> {t('tree')}</label>
          <label className="approval-check"><input type="checkbox" aria-label={t('parallelFor', column.name)} checked={props.parallelIds.includes(column.id) && props.worktreeIds.includes(column.id) && Boolean(agentId)} disabled={!selected || !agentId || !props.worktreeIds.includes(column.id)} onChange={() => props.toggleParallel(column.id)} /> {t('parallel')}</label>
          <label className="approval-check"><input type="checkbox" aria-label={t('independentFor', column.name)} checked={props.reviewIds?.includes(column.id) ?? false} disabled={!selected || agent?.kind !== 'codex' || !props.worktreeIds.includes(column.id) || props.parallelIds.includes(column.id)} onChange={() => props.toggleReview?.(column.id)} /> {t('independent')}</label>
        </div>
        <div className="workflow-step-row-settings">
          <label>{t('agent')}<select aria-label={t('agentFor', column.name)} value={agentId} disabled={!selected} onChange={(event) => props.changeAgent(column.id, event.target.value)}><option value="">{t('manualMode')}</option>{props.agents.filter((item) => item.enabled || item.id === agentId).map((item) => <option key={item.id} value={item.id} disabled={!item.enabled}>{agentOptionLabel(item, item.role, language)}{item.enabled ? '' : t('disabledOption')}</option>)}</select></label>
          <label>{t('model')}<input aria-label={t('modelFor', column.name)} value={props.modelByColumn[column.id] ?? ''} disabled={!canSetModel} maxLength={200} placeholder={inheritedModel || t('columnDefault')} onChange={(event) => props.changeModel(column.id, event.target.value)} /></label>
          <label>{t('effort')}<select aria-label={t('effortFor', column.name)} value={props.effortByColumn[column.id] ?? ''} disabled={!canSetEffort} onChange={(event) => props.changeEffort(column.id, event.target.value)}><option value="">{t('columnCLI')}</option>{COLUMN_EFFORTS.filter((item) => agent?.kind !== 'antigravity' || item.value !== 'ultra').map((item) => <option key={item.value} value={item.value}>{t(item.value)}</option>)}</select></label>
        </div>
      </div>;
    })}
  </div>;
}
