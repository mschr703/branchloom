import { agentLevels } from '../shared/column-settings';
import { validTeamModel, type TeamAgentSetting } from '../shared/team-card-agent';
import type { AgentPreset, ColumnEffort } from '../shared/types';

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
