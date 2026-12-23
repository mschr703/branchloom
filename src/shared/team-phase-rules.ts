import { checkedFixedAgent, type TeamAgentSetting } from './team-card-agent';
import { validColumnRevision } from './team-board-column';
import { validManagerId } from './team-manager-check-validation';
import type { PhaseRules } from './phase-rules';

/** The rules of a column as everybody in the team reads them. */
export interface TeamPhaseRules extends PhaseRules {
  /** Who set them. Missing for the owner's own app and for a column without rules. */
  by?: string;
  /** That person may no longer decide this. Cards then do not go on by themselves. */
  resting?: true;
  /** Without a rule here the project itself takes a member's proven change on to this column. */
  follows?: string;
}

/** Where a shared card stands with the rules of its column. `runId` names the last run, so an approval counts for what was seen. */
export interface TeamCardPhase { wait?: 'start' | 'leave'; since?: string; runId: string | null }

export type TeamRulesChange = {
  workspaceId: string; projectId: string; expectedMemberId: string; columnId: string; expectedRevision: number; rules: PhaseRules;
  /** Only where no device runs the columns. Null takes the agent away, without the field it stays. */
  agent?: TeamAgentSetting | null;
};
export type TeamRulesReceipt = { columnId: string; revision: number; rules: PhaseRules; agent?: TeamAgentSetting | null };

export const TEAM_RULES_BYTES = 2048;
export const TEAM_RULES_UNSUPPORTED = 'This team server cannot share the rules of a column yet.';
export const TEAM_PHASE_APPROVAL = 'This team column lets a card go on only with an approval.';
export const TEAM_READ_ONLY = 'This team column only allows reading. Update the app or reload the board before starting an agent.';
/** Why the server did not take a rule. */
export const TEAM_RULE_REFUSED = {
  agent: 'Choose an agent for this team column first.',
  reader: 'Only Codex and Claude can be limited to reading in a team column.',
  reads: 'A team column that only allows reading leaves no change to go on with.',
  next: 'The next team column has to be further to the right.',
  unsafe: 'No card goes by itself to the last team column or to one that starts an agent.',
  queue: 'Pause the project queue before changing the rules of a team column in its route.',
  host: 'Only the owner can allow this on the device that runs the project.',
  device: 'No device of this team starts agents by itself.',
} as const;
export type TeamRuleRefusal = keyof typeof TEAM_RULE_REFUSED;
/** What a device passes on as it is when the server says no. */
export const TEAM_RULES_ANSWERS: readonly unknown[] = Object.values(TEAM_RULE_REFUSED);

/** Exactly the four fields, so nothing else can come along. */
export function checkedPhaseRules(value: unknown): PhaseRules {
  const item = value as PhaseRules | null;
  if (!item || typeof item !== 'object' || Array.isArray(item) || Object.keys(item).length !== 4
    || !['none', 'ask', 'auto'].includes(item.start) || !['profile', 'read-only'].includes(item.access)
    || !['project', 'stay', 'move', 'approval'].includes(item.next)
    || !(item.nextColumnId === null || validManagerId(item.nextColumnId) && (item.next === 'move' || item.next === 'approval'))) throw Error('Invalid team column rules.');
  return { start: item.start, access: item.access, next: item.next, nextColumnId: item.nextColumnId };
}

export function checkedRulesChange(input: unknown): TeamRulesChange {
  const item = input as TeamRulesChange | null;
  const fields = ['workspaceId', 'projectId', 'expectedMemberId', 'columnId', 'expectedRevision', 'rules', ...(item && typeof item === 'object' && Object.hasOwn(item, 'agent') ? ['agent'] : [])];
  if (!item || typeof item !== 'object' || Object.keys(item).length !== fields.length || !fields.every(key => Object.hasOwn(item, key))
    || ![item.workspaceId, item.projectId, item.expectedMemberId, item.columnId].every(validManagerId) || !validColumnRevision(item.expectedRevision)) throw Error('Invalid request body');
  let rules: PhaseRules, agent: TeamAgentSetting | null | undefined;
  try { rules = checkedPhaseRules(item.rules); agent = item.agent && checkedFixedAgent(item.agent); }
  catch { throw Error('Invalid request body'); }
  return { workspaceId: item.workspaceId, projectId: item.projectId, expectedMemberId: item.expectedMemberId, columnId: item.columnId,
    expectedRevision: item.expectedRevision, rules, ...(agent !== undefined && { agent }) };
}

export function checkedRulesReceipt(value: unknown, change: TeamRulesChange): TeamRulesReceipt {
  const item = value as TeamRulesReceipt | null;
  if (!item || typeof item !== 'object' || item.columnId !== change.columnId || !validColumnRevision(item.revision) || item.revision < change.expectedRevision) throw Error('Invalid team column rules.');
  const rules = checkedPhaseRules(item.rules);
  if ((['start', 'access', 'next', 'nextColumnId'] as const).some(key => rules[key] !== change.rules[key])) throw Error('Invalid team column rules.');
  return { columnId: change.columnId, revision: item.revision, rules, ...(change.agent !== undefined && { agent: change.agent }) };
}

/** Reads what a server says about a column. Fields this version does not know stay out. */
export function checkedTeamRules(value: unknown): TeamPhaseRules {
  const item = value as TeamPhaseRules | null;
  if (!item || typeof item !== 'object' || item.by !== undefined && (typeof item.by !== 'string' || !item.by.trim() || item.by.length > 80)
    || item.resting !== undefined && item.resting !== true || item.follows !== undefined && !validManagerId(item.follows)) throw Error('Invalid team column rules.');
  const { start, access, next, nextColumnId } = item;
  return { ...checkedPhaseRules({ start, access, next, nextColumnId }), ...(item.by && { by: item.by }), ...(item.resting && { resting: true as const }), ...(item.follows && { follows: item.follows }) };
}

export function checkedCardPhase(value: unknown): TeamCardPhase {
  const item = value as TeamCardPhase | null;
  if (!item || typeof item !== 'object' || item.runId !== null && !validManagerId(item.runId) || item.wait !== undefined && item.wait !== 'start' && item.wait !== 'leave'
    || (item.wait === undefined) !== (item.since === undefined) || item.since !== undefined && (typeof item.since !== 'string' || !Number.isFinite(Date.parse(item.since)))) throw Error('Invalid team card phase.');
  return { runId: item.runId, ...(item.wait && { wait: item.wait, since: item.since! }) };
}
