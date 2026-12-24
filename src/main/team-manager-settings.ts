import type Database from 'better-sqlite3';
import { checkAgentLevel } from '../shared/column-settings';
import type { AgentPreset, ColumnEffort } from '../shared/types';
import type { StudioStore } from './store';
import { authenticateTeamMember } from './team-workspace';

export type TeamManagerInitiative = 'attentive' | 'balanced' | 'quiet';

/** Legacy requests omit both fields. A displayed selection is a precondition, never an override. */
export function validManagerExpectation(input: { expectedManagerRevision?: number; expectedManagerId?: string }): boolean {
  const { expectedManagerRevision: revision, expectedManagerId: id } = input;
  if (revision === undefined && id === undefined) return true;
  return typeof revision === 'number' && Number.isSafeInteger(revision) && revision >= 0 &&
    typeof id === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id);
}

export interface TeamManagerSettings {
  workspaceId: string;
  agentId: string | null;
  agentName: string | null;
  agentKind?: AgentPreset['kind'];
  agentEnabled?: boolean;
  repliesSupported?: boolean;
  /** Absent on older hosts, which only ever use shared planning fields. */
  descriptionsSupported?: boolean;
  model: string | null;
  /** Runs when the team sets no model of its own. Absent without an agent and on older hosts. */
  profileModel?: string | null;
  effort: ColumnEffort | null;
  initiative: TeamManagerInitiative;
  memberQuestionsEnabled: boolean;
  revision: number;
  updatedAt: string | null;
}

type Row = { workspace_id: string; agent_id: string | null; model: string | null;
  effort: ColumnEffort | null; initiative: TeamManagerInitiative; member_questions_enabled: number;
  revision: number; updated_at: string };

export function installTeamManagerSettings(db: Database.Database): void {
  db.exec(`CREATE TABLE IF NOT EXISTS team_manager_settings (
    workspace_id TEXT PRIMARY KEY REFERENCES team_workspaces(id) ON DELETE CASCADE,
    agent_id TEXT REFERENCES agents(id) ON DELETE SET NULL,
    model TEXT, effort TEXT, initiative TEXT NOT NULL DEFAULT 'attentive'
      CHECK(initiative IN ('attentive','balanced','quiet')),
    member_questions_enabled INTEGER NOT NULL DEFAULT 0 CHECK(member_questions_enabled IN (0,1)),
    revision INTEGER NOT NULL DEFAULT 0, updated_at TEXT NOT NULL
  );`);
  const columns = db.prepare('PRAGMA table_info(team_manager_settings)').all() as Array<{ name: string }>;
  if (!columns.some((column) => column.name === 'member_questions_enabled'))
    db.exec(`ALTER TABLE team_manager_settings ADD COLUMN member_questions_enabled INTEGER NOT NULL
      DEFAULT 0 CHECK(member_questions_enabled IN (0,1))`);
}

function current(store: StudioStore, workspaceId: string): TeamManagerSettings {
  const row = store.db.prepare('SELECT * FROM team_manager_settings WHERE workspace_id = ?')
    .get(workspaceId) as Row | undefined;
  const agent = row?.agent_id ? store.agents().find((item) => item.id === row.agent_id) : null;
  return { workspaceId, agentId: row?.agent_id ?? null, agentName: agent?.name ?? null,
    ...(agent ? { agentKind: agent.kind, agentEnabled: agent.enabled, profileModel: agent.model ?? null } : {}),
    model: row?.agent_id ? row.model : null, effort: row?.agent_id ? row.effort : null,
    initiative: row?.initiative ?? 'attentive', memberQuestionsEnabled: row?.member_questions_enabled === 1,
    revision: row?.revision ?? 0,
    updatedAt: row?.updated_at ?? null };
}

/** Team membership is checked on every read; this selection grants no agent execution rights. */
export function readTeamManagerSettings(store: StudioStore, credential: string): TeamManagerSettings {
  const member = authenticateTeamMember(store.db, credential);
  return current(store, member.workspaceId);
}

/** Only the owner can select the single team manager profile on the host. */
export function saveTeamManagerSettings(store: StudioStore, input: { credential: string;
  expectedRevision: number; agentId: string | null; model: string | null;
  effort: ColumnEffort | null; initiative: TeamManagerInitiative;
  memberQuestionsEnabled?: boolean }): TeamManagerSettings {
  if (!Number.isSafeInteger(input.expectedRevision) || input.expectedRevision < 0 ||
    (input.agentId !== null && (typeof input.agentId !== 'string' || !input.agentId)) ||
    (input.agentId === null && (input.model !== null || input.effort !== null)) ||
    (input.model !== null && (typeof input.model !== 'string' || !input.model.trim() ||
      input.model.length > 200 || /[\r\n\0]/.test(input.model))) ||
    (input.effort !== null && !['low', 'medium', 'high', 'xhigh', 'max', 'ultra'].includes(input.effort)) ||
    !['attentive', 'balanced', 'quiet'].includes(input.initiative) ||
    (input.memberQuestionsEnabled !== undefined && typeof input.memberQuestionsEnabled !== 'boolean') ||
    (input.agentId === null && input.memberQuestionsEnabled === true))
    throw new Error('Invalid team manager settings.');
  const actor = authenticateTeamMember(store.db, input.credential);
  if (actor.role !== 'owner') throw new Error('Only the team owner can configure the manager.');
  const agent = input.agentId ? store.agent(input.agentId) : null;
  if (agent && !agent.enabled) throw new Error('Choose an enabled manager agent.');
  if (agent?.kind === 'claude') checkAgentLevel(agent.kind, input.effort);
  return store.db.transaction(() => {
    const previous = current(store, actor.workspaceId);
    if (previous.revision !== input.expectedRevision)
      throw new Error('Team manager settings changed. Reload before saving.');
    const now = new Date().toISOString();
    store.db.prepare(`INSERT INTO team_manager_settings
      (workspace_id, agent_id, model, effort, initiative, member_questions_enabled, revision, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(workspace_id) DO UPDATE SET agent_id = excluded.agent_id, model = excluded.model,
        effort = excluded.effort, initiative = excluded.initiative,
        member_questions_enabled = excluded.member_questions_enabled,
        revision = excluded.revision, updated_at = excluded.updated_at`).run(actor.workspaceId,
      input.agentId, input.model?.trim() ?? null, input.effort, input.initiative,
      input.agentId && (input.memberQuestionsEnabled ??
        (input.agentId === previous.agentId && previous.memberQuestionsEnabled)) ? 1 : 0,
      previous.revision + 1, now);
    return current(store, actor.workspaceId);
  }).immediate();
}
