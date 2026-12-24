import { canAdvise, isAdviceProgram } from '../../shared/advice';
import type { AgentDetection, AgentPreset } from '../../shared/types';
import type { ConversationProfile } from '../../shared/conversation-agent';
import { useUiLanguage } from '../ui-language';
import { agentLabels } from './agent-language';
import { agentOptionLabel } from './AgentIdentity';

export type StandardPrograms = Pick<ConversationProfile, 'codexStatus' | 'claudeStatus'>;

/** Only the default commands were checked. A custom path is a separate launcher. */
export function standardProgramChecks(agents: AgentPreset[], programs?: StandardPrograms): AgentDetection[] {
  const found = { codex: programs?.codexStatus, claude: programs?.claudeStatus };
  return agents.flatMap(agent => {
    const { id, kind, command } = agent;
    const status = canAdvise(agent) && command === agent.kind && found[agent.kind];
    return status ? [{ profileId: id, kind, command, status, available: status === 'found', version: null }] : [];
  });
}

/** A missing program is worth a word only when it stands in the way: it belongs to the choice, or no other agent can answer. */
export function missingPrograms(checks: AgentDetection[], able: boolean, chosen?: string | null) {
  return checks.filter(item => item.status === 'missing' && (!able || item.profileId === chosen)).map(item => item.kind);
}

export function choiceProblem(agent: AgentPreset, detections?: AgentDetection[], skill?: ConversationProfile['designSkill'], inherited = false) {
  if (!agent.enabled) return 'disabled' as const;
  if (!isAdviceProgram(agent.kind)) return 'unsupportedAgent' as const;
  if (skill?.missing.includes(agent.kind)) return 'designLauncher' as const;
  if (skill && (inherited ? agent.id !== skill.inherited : !skill.eligible.includes(agent.id))) return 'designProfile' as const;
  const check = detections?.find(item => item.profileId === agent.id && item.command === agent.command && item.kind === agent.kind);
  // A slow / unsupported --version is not evidence that a command cannot run.
  if (check?.status === 'missing' && !check.available) return 'missing' as const;
  return null;
}

type Props = {
  agents: AgentPreset[];
  detections?: AgentDetection[];
  fallbackId?: string | null;
  selected: string;
  workflow?: boolean;
  skill?: ConversationProfile['designSkill'];
};

export function ConversationAgentOptions({ agents, detections, fallbackId, selected, workflow, skill }: Props) {
  const language = useUiLanguage();
  const t = agentLabels(language);
  const fallback = agents.find(agent => agent.id === fallbackId);
  const reason = fallback && choiceProblem(fallback, detections, skill, true);
  return <>
    {workflow
      ? <option value="" disabled>{t('choose')}</option>
      : <option value="" disabled={!fallback || !!reason}>
        {[t('defaultWorkflow'), fallback?.name ?? t('unassigned'), reason && t(reason, fallback.kind)].filter(Boolean).join(' · ')}
      </option>}
    {selected && !agents.some(agent => agent.id === selected) && <option value={selected} disabled>{t('unavailable')}</option>}
    {agents.map(agent => {
      const problem = choiceProblem(agent, detections, skill);
      return <option key={agent.id} value={agent.id} disabled={!!problem}>
        {[agentOptionLabel(agent, agent.role, language), agent.model, problem && t(problem, agent.kind)].filter(Boolean).join(' · ')}
      </option>;
    })}
  </>;
}
