import type { AgentPreset } from '../shared/types';
import { standardPrograms } from './conversation-agent';

/** The profile to offer while nobody has chosen one. It only looks for the programs and starts none.
 *  The person sees it next to the question and can take another one before anything is sent. */
export function suggestedAdvisor(agents: AgentPreset[], preferredId?: string | null, programs = standardPrograms()): AgentPreset | undefined {
  // A profile with its own path was set up by hand. Only the standard commands can be missing.
  const usable = agents.filter(({ kind, command }) => command !== kind ||
    (kind === 'codex' ? programs.codexStatus : kind === 'claude' ? programs.claudeStatus : undefined) === 'found');
  return usable.find(agent => agent.id === preferredId) ?? usable.find(agent => agent.role === 'management') ?? usable[0];
}
