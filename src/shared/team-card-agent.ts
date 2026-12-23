import { agentLevels } from './column-settings';
import type { AgentPreset, ColumnEffort } from './types';

export type AgentKind = AgentPreset['kind'];

/** What a team shares about an agent. The name, program and account of a profile stay on the device it belongs to. */
export interface TeamAgentSetting { kind: AgentKind; model: string | null; effort: ColumnEffort | null }

/** The agent somebody fixed for one team card. */
export interface TeamCardAgent extends TeamAgentSetting {
  /** The person who chose it. The server names them, never the app that asks. */
  by: string;
  at: string;
  /** The device that runs the coordinator has a released profile for it. Missing where no device starts agents. */
  hostReady?: boolean;
}

/** Null goes back to the column. */
export type TeamCardAgentChange = {
  workspaceId: string; projectId: string; expectedMemberId: string; cardId: string;
  expectedRevision: number; mutationId: string; agent: TeamAgentSetting | null;
};
export type TeamCardAgentReceipt = { cardId: string; revision: number; agent: TeamAgentSetting | null; repeated: boolean };

export const TEAM_AGENT_BYTES = 2048;
export const TEAM_AGENT_UNCHANGED = 'Team card already uses this agent.';
export const TEAM_AGENT_BUSY = 'Team card has an active agent run. Finish it before choosing its agent.';
export const TEAM_AGENT_UNRELEASED = 'The fixed agent of this team card is not released on the host device.';
export const TEAM_AGENT_REUSED = 'Mutation ID was already used for another card agent.';
export const TEAM_AGENT_UNSUPPORTED = 'This team server cannot fix an agent for a card yet.';
export const TEAM_AGENT_RESERVED = 'A team member has reserved this card for a run on their device.';
export const TEAM_AGENT_ANSWERS: readonly unknown[] = [TEAM_AGENT_UNCHANGED, TEAM_AGENT_BUSY, TEAM_AGENT_UNRELEASED, TEAM_AGENT_REUSED,
  TEAM_AGENT_RESERVED, 'Card changed. Reload before applying this team action.', 'Team card is unavailable.'];
const INVALID = 'Invalid team card agent.';

/** An own program exists on one device only, so nobody else could follow it. */
export const FIXABLE_KINDS = ['codex', 'claude', 'gemini', 'antigravity'] as const satisfies readonly AgentKind[];
const KINDS: readonly unknown[] = [...FIXABLE_KINDS, 'custom'];

/** Another device passes this text to its program, so it has to look like a model name. */
export const validTeamModel = (value: unknown): value is string =>
  typeof value === 'string' && /^[a-zA-Z0-9][\w.:/@[\]-]{0,95}$/.test(value);

/** Exactly these fields, so a request can never carry a profile, a path or an argument. */
export function checkedTeamAgent(value: unknown): TeamAgentSetting {
  const item = value as Record<string, unknown> | null;
  if (!item || typeof item !== 'object' || Array.isArray(item) || Object.keys(item).length !== 3
    || !['kind', 'model', 'effort'].every(key => Object.hasOwn(item, key)) || !KINDS.includes(item.kind)) throw Error(INVALID);
  const kind = item.kind as AgentKind;
  if ((item.model !== null && (kind === 'custom' || !validTeamModel(item.model)))
    || (item.effort !== null && !agentLevels(kind).includes(item.effort as ColumnEffort))) throw Error(INVALID);
  return { kind, model: item.model as string | null, effort: item.effort as ColumnEffort | null };
}

export function checkedFixedAgent(value: unknown): TeamAgentSetting {
  const agent = checkedTeamAgent(value);
  if (agent.kind === 'custom') throw Error(INVALID);
  return agent;
}

export const sameTeamAgent = (a: TeamAgentSetting | null | undefined, b: TeamAgentSetting | null | undefined): boolean =>
  a && b ? a.kind === b.kind && a.model === b.model && a.effort === b.effort : !a && !b;
