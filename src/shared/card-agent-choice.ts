import type { AgentKind } from './team-card-agent';
import type { AgentPreset, Column, ColumnEffort, ProjectSnapshot, WorkflowStep } from './types';

/** The agent that somebody fixed for one card. A card without a choice follows its column. */
export interface CardAgentChoice {
  /** Empty when a team fixed an agent that this device has not released. */
  agentId: string;
  model: string | null;
  effort: ColumnEffort | null;
  /** The part that everybody in the team sees. */
  team?: { kind: AgentKind; by: string; byName: string | null; at: string };
}

/** What a start on this card would use now, and where that comes from. */
export interface CardAgent {
  source: 'card' | 'column';
  agentId: string;
  agent: AgentPreset | null;
  model: string | null;
  effort: ColumnEffort | null;
  /** `unreleased`: the team fixed it, but the owner of this device has not released a profile for it. */
  problem: 'missing' | 'disabled' | 'unreleased' | null;
  kind: AgentKind | null;
}

function described(source: CardAgent['source'], setting: CardAgentChoice, agents: readonly AgentPreset[]): CardAgent {
  const agent = agents.find(item => item.id === setting.agentId) ?? null;
  return { source, agentId: setting.agentId, agent, model: setting.model ?? agent?.model ?? null, effort: setting.effort, kind: agent?.kind ?? setting.team?.kind ?? null,
    problem: setting.team && !setting.agentId ? 'unreleased' : !agent || setting.team && agent.kind !== setting.team.kind ? 'missing' : agent.enabled ? null : 'disabled' };
}

export function columnAgent(column: Column | undefined, agents: readonly AgentPreset[]): CardAgent | null {
  return column?.agentId ? described('column', { agentId: column.agentId, model: column.model ?? null, effort: column.effort ?? null }, agents) : null;
}

/** The choice wins even when its agent cannot run. Then the card names the reason and nothing takes its place. */
export function cardAgent(choice: CardAgentChoice | null | undefined, column: Column | undefined, agents: readonly AgentPreset[]): CardAgent | null {
  return choice ? described('card', choice, agents) : columnAgent(column, agents);
}

type Board = Pick<ProjectSnapshot, 'cardAgents' | 'columns' | 'agents' | 'team'>;

/** The agent for this card in its own or another column. */
export function agentOfCard(board: Board, card: { id: string; columnId: string }, columnId = card.columnId): CardAgent | null {
  return cardAgent(board.cardAgents?.[card.id], board.columns.find(item => item.id === columnId), board.agents);
}

/** A new manual start offers the project’s last agent, or its only enabled one.
 * A missing fixed profile must never silently select another provider. */
export function suggestedRunAgent(fixedId: string | null | undefined, agents: readonly AgentPreset[],
  sessions: readonly { agentId: string; startedAt: string }[]): string {
  if (fixedId != null) return fixedId;
  const enabled = agents.filter(item => item.enabled);
  return [...sessions].sort((a, b) => b.startedAt.localeCompare(a.startedAt))
    .find(item => enabled.some(agent => agent.id === item.agentId))?.agentId ?? (enabled.length === 1 ? enabled[0]!.id : '');
}

/** What the fixed agent of a card takes the place of in this column. Null when nothing changes. */
export function replacedAgent(board: Board, card: { id: string; columnId: string }, columnId = card.columnId): CardAgent | null {
  const current = agentOfCard(board, card, columnId);
  const column = columnAgent(board.columns.find(item => item.id === columnId), board.agents);
  return current?.source === 'card' && column
    && (current.agentId !== column.agentId || current.model !== column.model || current.effort !== column.effort) ? column : null;
}

/**
 * A step that only repeats its column leaves the card's choice in force.
 * An agent, model or effort of its own, an independent review and a confirmed plan come first.
 * The plain switch of the queue only names the agent for cards without a choice of their own.
 */
export function stepFollowsColumn(step: WorkflowStep, column: Column | undefined, planned = false): boolean {
  return !planned && !step.qualityReview && step.agentId !== null &&
    (step.cardAgentFirst === true || step.agentId === column?.agentId && !step.model && !step.effort);
}
