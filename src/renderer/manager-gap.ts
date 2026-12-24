import { isAdviceProgram } from '../shared/advice';
import type { AgentPreset, ColumnEffort } from '../shared/types';

export type ManagerGap = { cause: 'removed' }
  | { cause: 'program' | 'setup' | 'off' | 'level'; agent: AgentPreset };

/** Why the saved choice cannot answer here. `usable` comes from the main process, which also decides at the start. */
export function managerGap(agentId: string | null | undefined, agents: readonly AgentPreset[], usable: readonly string[],
  level?: ColumnEffort | null): ManagerGap | null {
  if (!agentId) return null;
  const agent = agents.find(item => item.id === agentId);
  if (!agent) return { cause: 'removed' };
  // Switching on another program would not help, so say that first.
  if (!isAdviceProgram(agent.kind)) return { cause: 'program', agent };
  if (!agent.enabled) return { cause: 'off', agent };
  if (!usable.includes(agentId)) return { cause: 'setup', agent };
  return level ? { cause: 'level', agent } : null;
}
