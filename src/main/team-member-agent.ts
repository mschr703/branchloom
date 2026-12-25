import { agentLevels } from '../shared/column-settings';
import { validTeamModel, type TeamAgentSetting } from '../shared/team-card-agent';
import { canOnlyRead } from '../shared/phase-rules';
import type { AgentPreset, ColumnEffort } from '../shared/types';
import type { AgentLauncher } from './agent-launcher';
import { buildAgentArgs, codexPackagedArgs } from './cli';
import { codexWithoutHelpers, readOnlyAgent } from './phase-access';

/** The profile of this device with the model and level for one run. The profile itself stays as it is. */
export function memberRunAgent(preset: AgentPreset | null, input: { model?: string; effort?: ColumnEffort }): { agent: AgentPreset | null; effort: ColumnEffort | null } {
  const { model, effort } = input;
  if (preset && !preset.enabled) throw new Error('This local agent is disabled.');
  if (model !== undefined && (!preset || preset.kind === 'custom' || !validTeamModel(model))) throw new Error('Bitte prüfe das Modell für diesen Agenten.');
  if (effort !== undefined && (!preset || !agentLevels(preset.kind).includes(effort))) throw new Error('Dieser Agent kennt die gewählte Denkstufe nicht.');
  return { agent: preset && model ? { ...preset, model } : preset, effort: effort ?? null };
}

/** What the team may know about it. A model name that only this device understands is left out. */
export const reportedRunAgent = ({ kind, model }: AgentPreset, effort: ColumnEffort | null): TeamAgentSetting =>
  ({ kind, model: kind !== 'custom' && validTeamModel(model) ? model : null, effort });

/** A run that has to change nothing is only started with a program that can be kept to it. */
export function requireReadableAgent(agent: AgentPreset | null): void {
  if (!agent || !canOnlyRead(agent.kind)) throw new Error('Branchloom cannot keep this program to reading. Choose a Codex or Claude agent for this column.');
}

export function memberLaunchArgs(agent: AgentPreset, launcher: AgentLauncher, prompt: string, effort: ColumnEffort | null, readOnly: boolean, cwd: string, skills: readonly string[] = []): string[] {
  const own = [...launcher.prefixArgs, ...codexPackagedArgs(launcher, agent), ...skills], overrides = { model: agent.model, effort };
  if (!readOnly) return [...own, ...buildAgentArgs(agent, prompt, 'one-shot', undefined, overrides, 'workspace')];
  return agent.kind === 'codex' ? [...own, ...codexWithoutHelpers(launcher, null, cwd), ...buildAgentArgs(agent, prompt, 'one-shot', undefined, overrides, 'workspace', true)]
    : [...own, ...buildAgentArgs(readOnlyAgent(agent), prompt, 'one-shot', undefined, overrides)];
}
