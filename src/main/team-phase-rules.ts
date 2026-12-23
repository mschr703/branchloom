import type Database from 'better-sqlite3';
import { sameTeamAgent, type TeamAgentSetting } from '../shared/team-card-agent';
import { TEAM_COLUMN_CONFLICT } from '../shared/team-board-column';
import { checkedRulesChange, TEAM_PHASE_APPROVAL, TEAM_READ_ONLY, TEAM_RULE_REFUSED, type TeamCardPhase, type TeamPhaseRules, type TeamRulesReceipt } from '../shared/team-phase-rules';
import { maySetRules, PhaseApprovalRefused, phaseRules, PhaseRuleRefused, phaseRuns, phaseWaits, projectPhaseRules, setPhaseRules, sharedColumnAgent } from './phase-rules';
import { redactSensitiveText } from './sensitive-content';
import { safeReviewDestination } from './review-destination';
import type { StudioStore } from './store';
import { activeMemberReviewRoute } from './team-member-review-route';
import { requireTeamProjectCapability } from './team-workspace';

/** The rules of every column, for everybody who can read the board. */
export function sharedColumnRules(store: StudioStore, projectId: string): Record<string, TeamPhaseRules> {
  const { db } = store, columns = db.prepare('SELECT id, auto_start AS autoStart, agent_id AS agentId FROM columns WHERE project_id = ?')
    .all(projectId) as Array<{ id: string; autoStart: number; agentId: string | null }>;
  const own = projectPhaseRules(db, projectId, columns.map(column => ({ ...column, autoStart: column.autoStart === 1 })));
  const route = activeMemberReviewRoute(db, projectId)?.columns;
  return Object.fromEntries(columns.map(({ id }) => {
    const rules: TeamPhaseRules = own[id] ?? phaseRules(store, id);
    return [id, route?.sourceColumnId === id && rules.next === 'project' && rules.access !== 'read-only' && safeReviewDestination(store, projectId, route.targetColumnId)
      ? { ...rules, follows: route.targetColumnId } : rules];
  }));
}

/** Which cards wait for a person, and which run an approval would refer to. */
export function sharedCardPhases(store: StudioStore, projectId: string): Map<string, TeamCardPhase> {
  const waits = phaseWaits(store, projectId), runs = phaseRuns(store, projectId);
  return new Map([...new Set([...Object.keys(waits), ...Object.keys(runs)])].map(id => {
    const wait = waits[id];
    return [id, { runId: runs[id]?.id ?? null, ...(wait && { wait: wait.kind, since: wait.since }) }];
  }));
}

/** English and without names, because it goes to every device. */
export function sharedPhaseRefusal(error: unknown): string | null {
  if (error instanceof PhaseRuleRefused) return TEAM_RULE_REFUSED[error.reason];
  if (!(error instanceof PhaseApprovalRefused)) return null;
  return error.reason === 'missing' ? TEAM_PHASE_APPROVAL : error.reason === 'running' ? 'A team member has reserved this card for a run on their device.'
    : 'Card changed. Reload before applying this team action.';
}

/** For the paths that several devices share. */
export function inTeamWords<T>(action: () => T): T {
  try { return action(); } catch (error) {
    const shared = sharedPhaseRefusal(error);
    throw shared ? Error(shared) : error;
  }
}

/** A device says that it will keep to reading. One that does not know the rule must not start with every right. */
export function requireReadOnly(store: StudioStore, columnId: string, readOnly: boolean): void {
  if (!readOnly && phaseRules(store, columnId).access === 'read-only') throw Error(TEAM_READ_ONLY);
}

/**
 * An owner or admin changes the rules of a shared column. It starts nothing and moves nothing.
 * Where the owner's device runs the columns, only that device may start by itself, get wider rights or another agent.
 */
export function changeTeamPhaseRules(store: StudioStore, credential: string, input: unknown, hosted: boolean): TeamRulesReceipt {
  const { workspaceId, projectId, expectedMemberId, columnId, expectedRevision, rules, agent } = checkedRulesChange(input);
  if (agent?.model && redactSensitiveText(agent.model).redacted) throw Error('Invalid request body');
  const { db } = store;
  return inTeamWords(() => db.transaction(() => {
    const member = requireTeamProjectCapability(db, credential, projectId, 'manage_task');
    if (member.workspaceId !== workspaceId || member.id !== expectedMemberId || !maySetRules(db, projectId, member.id)) throw Error('Team action is not permitted.');
    const version = db.prepare('SELECT team_revision FROM columns WHERE project_id = ? AND id = ?').pluck();
    if (version.get(projectId, columnId) !== expectedRevision) throw Error(TEAM_COLUMN_CONFLICT);
    const before = phaseRules(store, columnId);
    if (hosted) {
      if (rules.start === 'auto') throw Error(TEAM_RULE_REFUSED.device);
      if (agent === null && rules.start !== 'none') throw Error(TEAM_RULE_REFUSED.agent);
      if (agent && !sameTeamAgent(agent, sharedColumnAgent(db, columnId))) saveAgent(db, columnId, agent);
    } else if (agent !== undefined || rules.start === 'auto' && before.start !== 'auto' || rules.access === 'profile' && before.access !== 'profile') throw Error(TEAM_RULE_REFUSED.host);
    const saved = setPhaseRules(store, { projectId, columnId, rules, expected: phaseRules(store, columnId) }, member.id);
    // Only now, or an offered start would stay in the rules and come back with the next agent.
    if (hosted && agent === null && sharedColumnAgent(db, columnId)) saveAgent(db, columnId, null);
    return { columnId, revision: version.get(projectId, columnId) as number, rules: saved, ...(agent !== undefined && { agent }) };
  }).immediate());
}

function saveAgent(db: Database.Database, columnId: string, agent: TeamAgentSetting | null): void {
  if (!agent) db.prepare('DELETE FROM team_column_agents WHERE column_id = ?').run(columnId);
  else db.prepare(`INSERT INTO team_column_agents (column_id, kind, model, effort) VALUES (?, ?, ?, ?)
    ON CONFLICT(column_id) DO UPDATE SET kind = excluded.kind, model = excluded.model, effort = excluded.effort`).run(columnId, agent.kind, agent.model, agent.effort);
  db.prepare('UPDATE columns SET team_revision = team_revision + 1 WHERE id = ?').run(columnId);
}
