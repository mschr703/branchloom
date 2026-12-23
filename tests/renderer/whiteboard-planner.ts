import type { ProjectSnapshot } from '../../src/shared/types';

/** One ready Codex profile, chosen as the agent that answers in the local Whiteboard. */
export const planner = { id: 'planner', name: 'Planer', kind: 'codex', command: 'codex', args: [], model: 'plan-model',
  enabled: true } as unknown as ProjectSnapshot['agents'][number];

export const workflowAgentSettings = async () => ({ agentId: planner.id, model: null, effort: null,
  recipient: { key: 'planner-key', name: planner.name, model: planner.model, effort: null } });
