import type { AgentDetection, AgentPreset } from '../../shared/types';
import type { ConversationProfile } from '../../shared/conversation-agent';
import { useUiLanguage } from '../ui-language';
import { agentLabels } from './agent-language';
import { agentOptionLabel } from './AgentIdentity';

/** Only the default command was checked. A custom path is a separate launcher. */
export function standardCodexChecks(agents: AgentPreset[], status?: ConversationProfile['codexStatus']): AgentDetection[] {
  if (!status) return [];
  return agents.filter(agent => agent.enabled && agent.kind === 'codex' && agent.command === 'codex').map(agent => ({
    profileId: agent.id, kind: agent.kind, command: agent.command, status, available: status === 'found', version: null,
  }));
}

export function choiceProblem(agent: AgentPreset, detections?: AgentDetection[], skill?: ConversationProfile['designSkill'], inherited = false) {
  if (!agent.enabled) return 'disabled' as const;
  if (agent.kind !== 'codex') return 'unsupportedAgent' as const;
  if (skill && !skill.launcher) return 'designLauncher' as const;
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
        {[t('defaultWorkflow'), fallback?.name ?? t('unassigned'), reason && t(reason)].filter(Boolean).join(' · ')}
      </option>}
    {selected && !agents.some(agent => agent.id === selected) && <option value={selected} disabled>{t('unavailable')}</option>}
    {agents.map(agent => {
      const problem = choiceProblem(agent, detections, skill);
      return <option key={agent.id} value={agent.id} disabled={!!problem}>
        {[agentOptionLabel(agent, agent.role, language), agent.model, problem && t(problem)].filter(Boolean).join(' · ')}
      </option>;
    })}
  </>;
}
