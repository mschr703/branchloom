/** Where a profile is still needed: an active run, a column that uses it, or a workflow that is not finished. */
export interface AgentUse { kind: 'run' | 'column' | 'workflow'; project: string; name: string }

/** Removed profiles only stay in the lists that explain finished runs. */
export const keptAgents = <T extends { removed?: boolean }>(agents: readonly T[]): T[] => agents.filter(agent => !agent.removed);
