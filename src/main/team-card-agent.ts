import type Database from 'better-sqlite3';
import { randomUUID } from 'node:crypto';
import { checkedFixedAgent, checkedTeamAgent, sameTeamAgent, TEAM_AGENT_BUSY, TEAM_AGENT_REUSED, TEAM_AGENT_UNCHANGED, TEAM_AGENT_UNRELEASED, validTeamModel,
  type AgentKind, type TeamAgentSetting, type TeamCardAgent, type TeamCardAgentChange, type TeamCardAgentReceipt } from '../shared/team-card-agent';
import { agentLevels } from '../shared/column-settings';
import { validManagerId } from '../shared/team-manager-check-validation';
import type { ColumnEffort } from '../shared/types';
import { checkedChoice } from './card-agent-choice';
import { redactSensitiveText } from './sensitive-content';
import type { StudioStore } from './store';
import { busyCards } from './team-coordination';
import { assertNoTeamMemberRun, requireTeamProjectCapability } from './team-workspace';

export function installTeamCardAgents(db: Database.Database): void {
  // `host_agent_id` never leaves this device. It is the profile its owner released for runs here.
  db.exec(`CREATE TABLE IF NOT EXISTS team_card_agents (
    card_id TEXT PRIMARY KEY REFERENCES cards(id) ON DELETE CASCADE,
    kind TEXT NOT NULL CHECK (kind IN ('codex','claude','gemini','antigravity')),
    model TEXT,
    effort TEXT,
    chosen_by TEXT NOT NULL,
    chosen_at TEXT NOT NULL,
    host_agent_id TEXT
  )`);
}

type Row = { cardId: string; kind: AgentKind; model: string | null; effort: ColumnEffort | null; by: string; at: string; hostAgentId: string | null; ready: number };

const read = `SELECT x.card_id AS cardId, x.kind, x.model, x.effort, x.chosen_by AS by, x.chosen_at AS at, x.host_agent_id AS hostAgentId,
    EXISTS (SELECT 1 FROM agents a WHERE a.id = x.host_agent_id AND a.kind = x.kind AND a.enabled = 1) AS ready
  FROM team_card_agents x JOIN cards c ON c.id = x.card_id WHERE c.project_id = ?`;

/** For everybody who can read the board. A profile of this device stays unnamed. */
export function sharedCardAgents(db: Database.Database, projectId: string, startsHere: boolean): Map<string, TeamCardAgent> {
  return new Map((db.prepare(read).all(projectId) as Row[]).map(({ cardId, kind, model, effort, by, at, ready }) =>
    [cardId, { kind, model, effort, by, at, ...(startsHere && { hostReady: ready === 1 }) }]));
}

/** The agent a column of this device uses. It names the program, the model and the level, never the profile. */
export function sharedColumnAgents(db: Database.Database, projectId: string): Map<string, TeamAgentSetting> {
  const rows = db.prepare(`SELECT b.id, a.kind, COALESCE(b.model, a.model) AS model, b.effort FROM columns b
    JOIN agents a ON a.id = b.agent_id WHERE b.project_id = ? AND a.enabled = 1`).all(projectId) as Array<TeamAgentSetting & { id: string }>;
  return new Map(rows.map(({ id, kind, model, effort }) => [id, { kind,
    model: kind !== 'custom' && validTeamModel(model) && !redactSensitiveText(model).redacted ? model : null,
    effort: effort && agentLevels(kind).includes(effort) ? effort : null }]));
}

/** The agent an automatic column starts on this device. Without the owner's release nothing takes the place of a fixed one. */
export function hostAgentForEntry(db: Database.Database, projectId: string, cardId: string, columnAgentId: string): string {
  const fixed = db.prepare(read + ' AND c.id = ?').get(projectId, cardId) as Row | undefined;
  if (!fixed) return columnAgentId;
  if (!fixed.ready || !fixed.hostAgentId) throw Error(TEAM_AGENT_UNRELEASED);
  return fixed.hostAgentId;
}

/** The owner's own choice, made on the device that would start it. `seenAt` names the shared choice the owner was looking at. */
export type HostCardAgentChange = { projectId: string; cardId: string; choice: { agentId: string; model: string | null; effort: ColumnEffort | null } | null; seenAt?: string | null };

export function setHostCardAgent(store: StudioStore, owner: { credential: string; workspaceId: string; memberId: string }, input: HostCardAgentChange): TeamCardAgentReceipt {
  const { db } = store;
  return db.transaction(() => {
    const row = db.prepare(read + ' AND c.id = ?').get(input.projectId, input.cardId) as Row | undefined;
    if ((row?.at ?? null) !== (input.seenAt ?? null)) throw Error('Card changed. Reload before applying this team action.');
    const profile = input.choice && store.agent(input.choice.agentId);
    const choice = profile && checkedChoice(profile, input.choice!);
    if (profile?.kind === 'custom') throw Error('Ein eigenes Programm gibt es nur auf diesem Gerät. Für eine Teamkarte geht nur ein Agent, den auch andere einrichten können.');
    // The team sees what really runs, also when the model comes from the profile.
    const agent = profile && choice ? { kind: profile.kind, model: choice.model ?? profile.model ?? null, effort: choice.effort } : null;
    if (agent?.model && !validTeamModel(agent.model)) throw Error(`Dieses Modell geht mit „${profile!.name}“ nicht.`);
    // The owner decided. What this device had saved before the project was shared is no longer offered.
    db.prepare('DELETE FROM card_agent_choices WHERE card_id = ?').run(input.cardId);
    const revision = db.prepare('SELECT content_revision FROM cards WHERE id = ?').pluck().get(input.cardId) as number | undefined;
    if (revision === undefined) throw Error('Team card is unavailable.');
    return setTeamCardAgent(store, owner.credential, { workspaceId: owner.workspaceId, projectId: input.projectId, expectedMemberId: owner.memberId,
      cardId: input.cardId, expectedRevision: revision, mutationId: randomUUID(), agent }, profile?.id ?? null);
  }).immediate();
}

/** What a member's device says it starts. Text that looks like a key is not stored for the team. */
export function reportedAgent(value: unknown): TeamAgentSetting {
  const agent = checkedTeamAgent(value);
  return agent.model && redactSensitiveText(agent.model).redacted ? { ...agent, model: null } : agent;
}

function checkedChange(input: unknown): TeamCardAgentChange {
  const fields = ['workspaceId', 'projectId', 'expectedMemberId', 'cardId', 'expectedRevision', 'mutationId', 'agent'];
  const item = input as TeamCardAgentChange | null;
  if (!item || typeof item !== 'object' || Object.keys(item).length !== fields.length || !fields.every(key => Object.hasOwn(item, key))
    || ![item.workspaceId, item.projectId, item.expectedMemberId, item.cardId, item.mutationId].every(validManagerId)
    || !Number.isSafeInteger(item.expectedRevision) || item.expectedRevision < 0) throw Error('Invalid request body');
  const agent = item.agent === null ? null : checkedFixedAgent(item.agent);
  if (agent?.model && redactSensitiveText(agent.model).redacted) throw Error('Invalid team card agent.');
  return { ...item, agent };
}

/**
 * Fixes the agent of a team card or returns to its column. It starts nothing and moves nothing.
 * Only the owner's own app may pass a profile. A choice from anywhere else releases nothing on this device.
 */
export function setTeamCardAgent(store: StudioStore, credential: string, input: unknown, hostAgentId: string | null = null): TeamCardAgentReceipt {
  const { workspaceId, projectId, expectedMemberId, cardId, expectedRevision, mutationId, agent } = checkedChange(input);
  const db = store.db;
  return db.transaction(() => {
    const actor = requireTeamProjectCapability(db, credential, projectId, 'manage_task');
    if (actor.workspaceId !== workspaceId || actor.id !== expectedMemberId) throw Error('Team action is not permitted.');
    const payload = JSON.stringify({ agent });
    const previous = db.prepare(`SELECT actor_id, project_id, card_id, command, payload_json, base_revision, committed_revision
      FROM team_card_commands WHERE workspace_id = ? AND mutation_id = ?`).get(workspaceId, mutationId) as { actor_id: string; project_id: string;
        card_id: string; command: string; payload_json: string; base_revision: number; committed_revision: number } | undefined;
    if (previous) {
      if (previous.actor_id !== actor.id || previous.project_id !== projectId || previous.card_id !== cardId || previous.command !== 'set_agent'
        || previous.payload_json !== payload || previous.base_revision !== expectedRevision) throw Error(TEAM_AGENT_REUSED);
      return { cardId, revision: previous.committed_revision, agent, repeated: true };
    }
    const card = store.card(cardId);
    if (card.projectId !== projectId || card.archivedAt) throw Error('Team card is unavailable.');
    assertNoTeamMemberRun(db, cardId);
    if (busyCards(db, new Set([cardId]))) throw Error(TEAM_AGENT_BUSY);
    const revision = db.prepare('SELECT content_revision FROM cards WHERE id = ?').pluck().get(cardId) as number;
    if (revision !== expectedRevision) throw Error('Card changed. Reload before applying this team action.');
    const now = (db.prepare(read + ' AND c.id = ?').get(projectId, cardId) as Row | undefined) ?? null;
    if (sameTeamAgent(now, agent) && (now?.hostAgentId ?? null) === hostAgentId) throw Error(TEAM_AGENT_UNCHANGED);
    const at = new Date().toISOString();
    // A release says what this device may start. Whose choice it was stays.
    const chosen = now && sameTeamAgent(now, agent) ? now : { by: actor.id, at };
    if (!agent) db.prepare('DELETE FROM team_card_agents WHERE card_id = ?').run(cardId);
    else db.prepare(`INSERT INTO team_card_agents (card_id, kind, model, effort, chosen_by, chosen_at, host_agent_id) VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(card_id) DO UPDATE SET kind = excluded.kind, model = excluded.model, effort = excluded.effort,
        chosen_by = excluded.chosen_by, chosen_at = excluded.chosen_at, host_agent_id = excluded.host_agent_id`)
      .run(cardId, agent.kind, agent.model, agent.effort, chosen.by, chosen.at, hostAgentId);
    // A device that still shows the earlier choice cannot start with it. Its reservation names the old revision.
    db.prepare('UPDATE cards SET content_revision = content_revision + 1, updated_at = ? WHERE id = ?').run(at, cardId);
    db.prepare(`INSERT INTO team_card_commands (workspace_id, mutation_id, actor_id, project_id, card_id,
      command, payload_json, base_revision, committed_revision, created_at) VALUES (?, ?, ?, ?, ?, 'set_agent', ?, ?, ?, ?)`)
      .run(workspaceId, mutationId, actor.id, projectId, cardId, payload, revision, revision + 1, at);
    return { cardId, revision: revision + 1, agent, repeated: false };
  }).immediate();
}
