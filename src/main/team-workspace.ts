import { requireReviewableLaunch, requireShareableBoardReviews } from './board-reviews';
import { MANUAL_COLUMN_REQUIRED } from './manual-card-column';
import { chatCardRequest, checkedChatCardSource } from './team-chat-card';
import { installCardDetails, newCardDetails, newCardFields } from './team-card-details';
import { hostAgentForEntry, reportedAgent } from './team-card-agent';
import { memberProviders, providersHidden } from './team-providers';
import type { MemberProvider } from '../shared/team-providers';
import { checkedTeamAgent, type TeamAgentSetting } from '../shared/team-card-agent';
import { cardSessionOccupied, occupiedSessions, pendingExits } from './local-session-occupancy';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { profileNameKey, validProfileName } from '../shared/team-profile';
import { validCalendarDate } from '../shared/card-schedule';
import { suspiciousTeamPlanText } from './team-plan-snapshot';
import { bindManagerRun, recordMemberManagerResult } from './team-manager-results';
import { inheritReportSources, runSourceLost } from './run-source-access';
import { rememberMemberDecisions, requireMemberDecisions } from './manager-run-decisions';
import { validManagerProof } from '../shared/team-manager-check-validation';
import type { TeamManagerProof } from '../shared/team-manager-coordination';
import { resolveTeamAgentBase, validTeamAgentBase } from './team-agent-base';
import { resolveCardRunBase } from './team-card-base';
import { requiresTeamResults } from './team-result-requirement';
import { inTeamWords, requireReadOnly } from './team-phase-rules';
import { TEAM_BASE_REPOSITORIES } from '../shared/team-card-base';
import type { TeamAgentBase, TeamAgentStartResult } from '../shared/team-agent-setup';
import type Database from 'better-sqlite3';
import type { CardPriority } from '../shared/types';
import { waitsForALook } from '../shared/queue-cards';
import { queueTakesFrom } from '../shared/queue-route';
import { TEAM_MEMBER_COLORS, memberColor, type TeamMemberColor } from '../shared/team-member-color';
export { TEAM_MEMBER_COLORS, memberColor } from '../shared/team-member-color';
export type { TeamMemberColor } from '../shared/team-member-color';
import { savedCardPlanningContext } from '../shared/card-planning-context';
import { withMemberDesign } from './design-guide';
import { reserveCardTask, withCardTask } from './team-card-task';
import { busyCards, coordinationForCard } from './team-coordination';
import type { TeamCoordinationRef } from '../shared/team-coordination';
import type { StudioStore } from './store';
import { shareableTeamMemberPath } from './team-member-changes';
import { checkWorkerStep, installWorkerSteps, prepareWorkerStep } from './team-workflow-worker';
import { installTeamMemberReviewRoute } from './team-member-review-route';
import type { TeamMemberReviewMove } from '../shared/team-member-review-route';
import { captureRunHandoff } from './team-run-handoff';
import { keptRunNotes } from './team-run-notes';
import { runEvidence, saveRunEvidence } from './team-run-evidence';
import { teamRunGate, TEAM_RUN_BLOCKED } from './team-run-gate';
import { replayCandidate, type ReplayTarget } from './team-replay-source';
import { isCardReference, REFERENCE_LOCKED } from './card-reference-lock';
import { teamRepositories } from './project-repository-store';
import type { EndedMemberRun } from './team-remote-client';
import { checkedRunRepository, readRunRepository, repositoryChanged, repositoryRequired,
  requireRunRepository, saveRunRepository, type RunRepository } from './project-repository-run';
import { checkTeamFollowStart } from './team-follow-start';
import { checkTeamRepair } from './team-repair';
import { requirePluginConsent } from './team-plugin-consents';
import { reserveMemberReview, settleMemberReview, withdrawMemberReview } from './team-member-auto-review';
import { assertProjectCanStart } from './project-pause';
import { codeAccess, installCodeAccess, setPlanningOnly } from './team-code-access';
import { assertSafeModelContext, redactSensitiveText, sharedTeamTitle } from './sensitive-content';

export type TeamRole = 'owner' | 'admin' | 'editor' | 'developer' | 'viewer';
/** "planner" is stored as a developer whose code rights are withheld. Apps from before this role keep reading a known role. */
export type AssignableTeamRole = Exclude<TeamRole, 'owner'> | 'planner';
export type TeamCapability = 'read' | 'read_code' | 'edit' | 'edit_draft' | 'propose_plan' | 'accept_plan' | 'manage_task' |
  'start_agent' | 'share_result' | 'integrate' | 'manage_members';
const CAPABILITIES: readonly TeamCapability[] = ['read', 'read_code', 'edit', 'edit_draft', 'propose_plan', 'accept_plan', 'manage_task',
  'start_agent', 'share_result', 'integrate', 'manage_members'];
/** Read access to the project is enough for these. They belong to every role and are never granted one by one. */
const READS: readonly TeamCapability[] = ['read', 'read_code'];
/** Withheld from planning-only members and while a member's code access is paused. */
const CODE: readonly TeamCapability[] = ['read_code', 'start_agent', 'share_result', 'integrate'];

export interface TeamMember {
  /** Reported by a coordinator that knows planning only. */
  planningOnly?: true;
  /** Code actions wait for a confirmed GitHub account. */
  codePaused?: true;
  id: string;
  workspaceId: string;
  displayName: string;
  role: TeamRole;
  revokedAt: string | null;
}

export interface TeamProjectMember {
  id: string;
  profileRevision?: number;
  hasProfilePicture?: boolean;
  displayName: string;
  role: TeamRole;
  planningOnly?: true;
  /** Only the owner and the member learn why code actions are unavailable. */
  codePaused?: true;
  roleRevision: number;
  projectAccess: 'read' | 'edit';
  canEditDraft: boolean;
  canManageTask: boolean;
  canStartAgent: boolean;
  canShareResult?: boolean;
  /** Only the owner and the member themselves. */
  agentRequest?: import('../shared/team-agent-setup').TeamAgentRequest;
  /** Empty: nothing is known, or the member hides it. */
  providers: MemberProvider[];
  /** Only the member learns that the empty list is a choice. */
  providersHidden?: true;
  colorKey?: TeamMemberColor;
  colorRevision?: number;
  lastCardChangeAt?: string | null;
  lastCardChangeCard?: { id: string; title: string } | null;
}

export interface TeamAgentLaunch {
  state: 'pending' | 'dispatching' | 'started' | 'failed';
  agentId: string;
  sessionId: string | null;
}

export interface TeamMemberRun {
  id: string; workspaceId: string; projectId: string; cardId: string; actorId: string; deviceId: string;
  mutationId: string; cardRevision: number; baseCommit: string; cardTitle: string; cardBrief: string;
  /** Set when the card fixes its own base. The commit then need not be the one of the project branch. */
  baseBranch?: string;
  /** Its column only allowed reading. */
  readOnly?: true;
  /** Private, revision-bound card data sent only to the member that reserved this run. */
  cardPlanningContext?: string;
  /** Present only on the private launch response, like the two fields above. Older servers do not send it. */
  task?: import('../shared/team-card-task').TeamCardTask;
  /** Present only on the private launch response. Images stay on the worker's device. */
  designProofRevision?: number;
  /** What the device said it starts. Older apps do not say it. */
  agent?: TeamAgentSetting;
  /** A local comparison in a new copy. No model or CLI was selected. */
  replayOnly?: true;
  state: 'reserved' | 'dispatching' | 'running' | 'succeeded' | 'failed' | 'cancelled' | 'expired';
  createdAt: string; expiresAt: string; updatedAt: string; exitCode: number | null;
  stopRequestedAt: string | null;
  changedPaths: string[];
}

/** Generic status and review view. The reserved CLI prompt is only for its owning worker. */
export type TeamMemberRunSummary = Omit<TeamMemberRun, 'cardBrief' | 'cardPlanningContext' | 'task'> & {
  /** Only on the owner's own single-card request to a server supporting reviewed copies. */
  ownerCorrection?: 'ready' | 'stale' | 'group' | 'unavailable';
  /** Only the member who ran this unsent job sees its outdated starting point. */
  earlierCorrection?: true;
  /** Private input for another local comparison, never a successful status for the current attempt. */
  replaySource?: { runId: string; baseCommit: string; changedPaths: string[]; state: 'succeeded'; exitCode: 0 };
  reviewMove?: TeamMemberReviewMove;
  /** The rule of a column took the card on to another phase than the review. */
  phaseMove?: { column: string; movedAt: string; committedRevision: number };
  /** The reader may not see code. An empty path list then says nothing about the result. */
  codeHidden?: true;
  /** Released project knowledge the device handed over with this start. */
  knowledge?: import('../shared/run-knowledge').RunEvidence[];
};

export type TeamMemberRunEventKind = 'reserved' | 'dispatching' | 'running' | 'succeeded' |
  'failed' | 'cancelled' | 'expired' | 'stop_requested' | 'owner_resolved';
export interface TeamMemberRunEvent {
  sequence: number; projectId: string; cardId: string; cardTitle: string; runId: string;
  actorId: string; actorName: string; kind: TeamMemberRunEventKind; occurredAt: string;
  reviewMove?: TeamMemberReviewMove;
}
/** A coordinator-authored card-topic post, permanently keyed to its source event. */
export interface TeamRunSystemMessage {
  sourceSequence: number; projectId: string; cardId: string; cardTitle: string; runId: string;
  actorId: string; actorName: string; kind: 'succeeded' | 'failed' | 'cancelled' | 'expired' | 'stop_requested' | 'owner_resolved';
  body: string; createdAt: string;
}
export const TEAM_RUN_SYSTEM_MESSAGE_BODY: Record<TeamRunSystemMessage['kind'], string> = {
  succeeded: 'Das Mitglied hat den Agentenlauf als erfolgreich gemeldet.',
  failed: 'Das Mitglied hat den Agentenlauf als fehlgeschlagen gemeldet.',
  cancelled: 'Die reservierte Aufgabe wurde vor dem Start abgebrochen.',
  expired: 'Die Reservierung wurde beendet. Ein Agentenstart ist dadurch nicht belegt.',
  stop_requested: 'Ein Projekt-Admin hat den Stopp angefordert. Das Prozessende ist nicht bestätigt.',
  owner_resolved: 'Der Team-Owner hat den ungewissen Lauf nach eigener Prüfung aufgelöst.',
};
export interface TeamCardRunEventPage { events: TeamMemberRunEvent[]; hasMore: boolean; observedAt: string;
  systemMessages?: TeamRunSystemMessage[]; checkpoints?: TeamMemberRunCheckpoint[];
  checkpointsTruncated?: boolean }
export interface TeamActiveMemberRunReport {
  runId: string; cardId: string; cardTitle: string; actorId: string; actorName: string;
  state: 'reserved' | 'dispatching' | 'running'; updatedAt: string; stopRequestedAt: string | null;
}
/** A stored device report; the standard worker sends it only while its child process is alive. */
export interface TeamMemberRunCheckpoint {
  sourceId: number; projectId: string; cardId: string; cardTitle: string; runId: string;
  actorId: string; actorName: string; reportedAt: string;
}
export interface TeamActiveMemberRunPage {
  runs: TeamActiveMemberRunReport[]; truncated: boolean; observedAt: string;
  checkpoints?: TeamMemberRunCheckpoint[]; checkpointsTruncated?: boolean;
}

type MemberRow = { id: string; workspace_id: string; display_name: string; role: TeamRole; revoked_at: string | null };
type InviteRow = { id: string; workspace_id: string; role: 'admin' | 'editor' | 'developer' | 'viewer'; expires_at: string;
  revoked_at: string | null; accepted_member_id: string | null; accepted_request_id: string | null; accepted_name_hash: string | null };
export interface ActiveTeamInvitation {
  id: string; role: 'admin' | 'editor' | 'developer' | 'viewer'; createdAt: string; expiresAt: string;
  projectId?: string; planningOnly?: true;
  /** Fixed by a hosted service when the code was created. */
  githubRequired?: boolean;
}

const secret = (): string => randomBytes(32).toString('base64url');
const hash = (value: string): string => createHash('sha256').update(value).digest('hex');
const validSecret = (value: unknown): value is string => typeof value === 'string' && /^[A-Za-z0-9_-]{43}$/.test(value);
// A legacy label may contain directional controls. Give its owner a safe, editable fallback.
function memberLabel(row: Pick<MemberRow, 'id' | 'display_name'>) {
  return validProfileName(row.display_name) ? row.display_name : 'Mitglied ' + row.id.slice(0, 8);
}

function distinctLabel(db: Database.Database, workspaceId: string, requested: string) {
  const members = db.prepare('SELECT id, display_name FROM team_members WHERE workspace_id = ? AND revoked_at IS NULL')
    .all(workspaceId) as MemberRow[];
  const labels = new Set(members.map(person => profileNameKey(memberLabel(person))));
  let result = requested;
  let number = 2;
  while (labels.has(profileNameKey(result))) {
    const suffix = ' (' + number++ + ')';
    const base = requested.slice(0, 80 - suffix.length).replace(/[\ud800-\udbff]$/, '').trim();
    result = (profileNameKey(base) ? base : 'Mitglied') + suffix;
  }
  return result;
}

const member = (row: MemberRow): TeamMember => ({ id: row.id, workspaceId: row.workspace_id,
  displayName: memberLabel(row), role: row.role, revokedAt: row.revoked_at });
const name = (value: unknown): string => {
  if (typeof value !== 'string' || !validProfileName(value.trim()) || /[\x00-\x1f\x7f]/.test(value)) {
    throw new Error('Name must be 1-80 printable characters.');
  }
  return value.trim();
};

/** Team credentials are distinct from short-lived guest-board links and stored only as hashes. */
export function installTeamWorkspaces(db: Database.Database): void {
  db.exec(`CREATE TABLE IF NOT EXISTS team_workspaces (
    id TEXT PRIMARY KEY, name TEXT NOT NULL, created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS team_members (
    id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL REFERENCES team_workspaces(id) ON DELETE CASCADE,
    display_name TEXT NOT NULL, role TEXT NOT NULL CHECK(role IN ('owner','admin','editor','developer','viewer')),
    credential_hash TEXT NOT NULL UNIQUE, created_at TEXT NOT NULL, revoked_at TEXT,
    role_revision INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX IF NOT EXISTS idx_team_members_workspace ON team_members(workspace_id, revoked_at);
  CREATE TABLE IF NOT EXISTS team_member_profiles (
    member_id TEXT PRIMARY KEY REFERENCES team_members(id) ON DELETE CASCADE,
    picture TEXT CHECK (picture IS NULL OR length(picture) = 36864),
    revision INTEGER NOT NULL CHECK (revision > 0)
  );
  CREATE TABLE IF NOT EXISTS team_projects (
    project_id TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
    workspace_id TEXT NOT NULL REFERENCES team_workspaces(id) ON DELETE CASCADE,
    added_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_team_projects_workspace ON team_projects(workspace_id);
  CREATE TABLE IF NOT EXISTS team_project_permissions (
    project_id TEXT NOT NULL REFERENCES team_projects(project_id) ON DELETE CASCADE,
    member_id TEXT NOT NULL REFERENCES team_members(id) ON DELETE CASCADE,
    access TEXT NOT NULL CHECK(access IN ('none','read','edit')),
    PRIMARY KEY (project_id, member_id)
  );
  CREATE TABLE IF NOT EXISTS team_project_defaults (
    project_id TEXT PRIMARY KEY REFERENCES team_projects(project_id) ON DELETE CASCADE,
    access TEXT NOT NULL CHECK(access IN ('none','read','edit'))
  );
  CREATE TABLE IF NOT EXISTS team_project_capability_grants (
    project_id TEXT NOT NULL REFERENCES team_projects(project_id) ON DELETE CASCADE,
    member_id TEXT NOT NULL REFERENCES team_members(id) ON DELETE CASCADE,
    capability TEXT NOT NULL, PRIMARY KEY (project_id, member_id, capability)
  );
  CREATE TABLE IF NOT EXISTS team_project_agent_bases (
    project_id TEXT PRIMARY KEY REFERENCES team_projects(project_id) ON DELETE CASCADE,
    kind TEXT NOT NULL CHECK(kind IN ('empty','commit')),
    base_commit TEXT NOT NULL, revision INTEGER NOT NULL CHECK(revision > 0)
  );
  CREATE TABLE IF NOT EXISTS team_member_invites (
    id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL REFERENCES team_workspaces(id) ON DELETE CASCADE,
    role TEXT NOT NULL CHECK(role IN ('admin','editor','developer','viewer')), secret_hash TEXT NOT NULL UNIQUE,
    created_at TEXT NOT NULL, expires_at TEXT NOT NULL, revoked_at TEXT,
    accepted_member_id TEXT REFERENCES team_members(id), accepted_request_id TEXT, accepted_name_hash TEXT
  );
  CREATE TABLE IF NOT EXISTS team_invite_targets (
    invite_id TEXT PRIMARY KEY REFERENCES team_member_invites(id) ON DELETE CASCADE,
    project_id TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS team_card_commands (
    workspace_id TEXT NOT NULL REFERENCES team_workspaces(id) ON DELETE CASCADE,
    mutation_id TEXT NOT NULL, actor_id TEXT NOT NULL REFERENCES team_members(id),
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    card_id TEXT NOT NULL REFERENCES cards(id) ON DELETE CASCADE,
    command TEXT NOT NULL, payload_json TEXT NOT NULL,
    base_revision INTEGER NOT NULL, committed_revision INTEGER NOT NULL,
    created_at TEXT NOT NULL, PRIMARY KEY (workspace_id, mutation_id)
  );
  CREATE TABLE IF NOT EXISTS team_card_descriptions (
    workspace_id TEXT NOT NULL REFERENCES team_workspaces(id) ON DELETE CASCADE,
    mutation_id TEXT NOT NULL, actor_id TEXT NOT NULL REFERENCES team_members(id),
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    card_id TEXT NOT NULL REFERENCES cards(id) ON DELETE CASCADE,
    previous TEXT NOT NULL, draft_revision INTEGER NOT NULL, committed_revision INTEGER NOT NULL,
    created_at TEXT NOT NULL, PRIMARY KEY (workspace_id, mutation_id)
  );
  CREATE INDEX IF NOT EXISTS idx_team_card_descriptions_card ON team_card_descriptions(card_id, committed_revision);
  CREATE TABLE IF NOT EXISTS team_card_creations (
    workspace_id TEXT NOT NULL REFERENCES team_workspaces(id) ON DELETE CASCADE,
    mutation_id TEXT NOT NULL, actor_id TEXT NOT NULL REFERENCES team_members(id),
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    column_id TEXT NOT NULL, title TEXT NOT NULL,
    card_id TEXT NOT NULL,
    created_at TEXT NOT NULL, PRIMARY KEY (workspace_id, mutation_id)
  );
  CREATE TABLE IF NOT EXISTS team_card_planning_requests (
    id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL REFERENCES team_workspaces(id) ON DELETE CASCADE,
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    card_id TEXT NOT NULL REFERENCES cards(id) ON DELETE CASCADE,
    author_id TEXT NOT NULL REFERENCES team_members(id),
    planning_area TEXT, next_step TEXT, planned_due_date TEXT,
    updates_planned_due_date INTEGER NOT NULL DEFAULT 0 CHECK(updates_planned_due_date IN (0, 1)),
    rationale TEXT NOT NULL,
    source_message_id TEXT, source_manager_reply_id TEXT,
    base_revision INTEGER NOT NULL, status TEXT NOT NULL CHECK(status IN ('pending','accepted','rejected')),
    created_at TEXT NOT NULL, decided_at TEXT, decided_by TEXT REFERENCES team_members(id),
    decision_reason TEXT, committed_revision INTEGER,
    submit_mutation_id TEXT NOT NULL, decision_mutation_id TEXT,
    UNIQUE(workspace_id, submit_mutation_id), UNIQUE(workspace_id, decision_mutation_id)
  );
  CREATE INDEX IF NOT EXISTS idx_team_card_planning_requests_card
    ON team_card_planning_requests(project_id, card_id, created_at DESC);
  CREATE TABLE IF NOT EXISTS team_agent_launches (
    workspace_id TEXT NOT NULL REFERENCES team_workspaces(id) ON DELETE CASCADE,
    mutation_id TEXT NOT NULL, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    card_id TEXT NOT NULL REFERENCES cards(id) ON DELETE CASCADE,
    agent_id TEXT NOT NULL, state TEXT NOT NULL CHECK(state IN ('pending','dispatching','started','failed')),
    session_id TEXT, created_at TEXT NOT NULL,
    PRIMARY KEY (workspace_id, mutation_id)
  );
  CREATE TABLE IF NOT EXISTS team_member_runs (
    id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL REFERENCES team_workspaces(id) ON DELETE CASCADE,
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    card_id TEXT NOT NULL REFERENCES cards(id) ON DELETE CASCADE,
    actor_id TEXT NOT NULL REFERENCES team_members(id), device_id TEXT NOT NULL,
    mutation_id TEXT NOT NULL, card_revision INTEGER NOT NULL, base_commit TEXT NOT NULL,
    base_revision INTEGER NOT NULL DEFAULT 0,
    card_title TEXT NOT NULL, card_brief TEXT NOT NULL, card_plan_context TEXT NOT NULL DEFAULT '',
    state TEXT NOT NULL CHECK(state IN ('reserved','dispatching','running','succeeded','failed','cancelled','expired')),
    created_at TEXT NOT NULL, expires_at TEXT NOT NULL, updated_at TEXT NOT NULL,
    exit_code INTEGER, changed_paths_json TEXT NOT NULL DEFAULT '[]',
    stop_requested_at TEXT, stop_requested_by TEXT, stop_mutation_id TEXT,
    UNIQUE(workspace_id, mutation_id)
  );
  CREATE UNIQUE INDEX IF NOT EXISTS idx_team_member_runs_active_card ON team_member_runs(card_id)
    WHERE state IN ('reserved','dispatching','running');
  CREATE INDEX IF NOT EXISTS idx_team_member_runs_active_project ON team_member_runs(project_id, updated_at DESC)
    WHERE state IN ('reserved','dispatching','running');
  CREATE TABLE IF NOT EXISTS team_replay_runs (
    run_id TEXT PRIMARY KEY REFERENCES team_member_runs(id) ON DELETE CASCADE,
    source_id TEXT NOT NULL REFERENCES team_member_runs(id)
  );
  CREATE TABLE IF NOT EXISTS team_member_run_resolutions (
    run_id TEXT PRIMARY KEY REFERENCES team_member_runs(id) ON DELETE CASCADE,
    actor_id TEXT NOT NULL REFERENCES team_members(id), reason TEXT NOT NULL,
    resolved_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS team_member_run_events (
    sequence INTEGER PRIMARY KEY AUTOINCREMENT,
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    card_id TEXT NOT NULL REFERENCES cards(id) ON DELETE CASCADE,
    run_id TEXT NOT NULL REFERENCES team_member_runs(id) ON DELETE CASCADE,
    actor_id TEXT NOT NULL REFERENCES team_members(id),
    kind TEXT NOT NULL CHECK(kind IN ('reserved','dispatching','running','succeeded','failed',
      'cancelled','expired','stop_requested','owner_resolved')),
    occurred_at TEXT NOT NULL,
    UNIQUE(run_id, kind)
  );
  CREATE INDEX IF NOT EXISTS idx_team_member_run_events_project
    ON team_member_run_events(project_id, sequence);
  CREATE INDEX IF NOT EXISTS idx_team_member_run_events_card
    ON team_member_run_events(project_id, card_id, sequence);
  CREATE INDEX IF NOT EXISTS idx_team_member_run_events_card_run
    ON team_member_run_events(project_id, card_id, run_id, sequence);
  CREATE TABLE IF NOT EXISTS team_member_run_checkpoints (
    source_id INTEGER PRIMARY KEY AUTOINCREMENT,
    run_id TEXT NOT NULL REFERENCES team_member_runs(id) ON DELETE CASCADE,
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    card_id TEXT NOT NULL REFERENCES cards(id) ON DELETE CASCADE,
    actor_id TEXT NOT NULL REFERENCES team_members(id),
    window_index INTEGER NOT NULL CHECK(window_index >= 1),
    reported_at TEXT NOT NULL,
    UNIQUE(run_id, window_index)
  );
  CREATE INDEX IF NOT EXISTS idx_team_member_run_checkpoints_project
    ON team_member_run_checkpoints(project_id, reported_at DESC, source_id DESC);
  CREATE INDEX IF NOT EXISTS idx_team_member_run_checkpoints_retention
    ON team_member_run_checkpoints(reported_at);
  CREATE TABLE IF NOT EXISTS team_run_system_messages (
    event_sequence INTEGER PRIMARY KEY REFERENCES team_member_run_events(sequence) ON DELETE CASCADE,
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    card_id TEXT NOT NULL REFERENCES cards(id) ON DELETE CASCADE,
    run_id TEXT NOT NULL REFERENCES team_member_runs(id) ON DELETE CASCADE,
    created_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_team_run_system_messages_card
    ON team_run_system_messages(project_id, card_id, event_sequence);
  CREATE TABLE IF NOT EXISTS team_card_drafts (
    card_id TEXT PRIMARY KEY REFERENCES cards(id) ON DELETE CASCADE,
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    state BLOB NOT NULL, revision INTEGER NOT NULL, updated_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS team_card_draft_mutations (
    workspace_id TEXT NOT NULL REFERENCES team_workspaces(id) ON DELETE CASCADE,
    mutation_id TEXT NOT NULL, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    card_id TEXT NOT NULL REFERENCES cards(id) ON DELETE CASCADE,
    update_hash TEXT NOT NULL, revision INTEGER NOT NULL,
    actor_id TEXT REFERENCES team_members(id), applied_at TEXT, changed INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (workspace_id, mutation_id)
  );
  CREATE TABLE IF NOT EXISTS team_member_role_commands (
    workspace_id TEXT NOT NULL REFERENCES team_workspaces(id) ON DELETE CASCADE,
    mutation_id TEXT NOT NULL,
    actor_id TEXT NOT NULL REFERENCES team_members(id),
    member_id TEXT NOT NULL REFERENCES team_members(id),
    role TEXT NOT NULL CHECK(role IN ('admin','editor','developer','viewer')),
    base_revision INTEGER NOT NULL,
    committed_revision INTEGER NOT NULL,
    created_at TEXT NOT NULL,
    PRIMARY KEY (workspace_id, mutation_id)
  );
  CREATE TABLE IF NOT EXISTS team_member_color_commands (
    workspace_id TEXT NOT NULL REFERENCES team_workspaces(id) ON DELETE CASCADE,
    mutation_id TEXT NOT NULL, actor_id TEXT NOT NULL REFERENCES team_members(id),
    project_id TEXT NOT NULL REFERENCES team_projects(project_id) ON DELETE CASCADE,
    member_id TEXT NOT NULL REFERENCES team_members(id), color_key TEXT NOT NULL,
    base_revision INTEGER NOT NULL, committed_revision INTEGER NOT NULL,
    created_at TEXT NOT NULL, PRIMARY KEY (workspace_id, mutation_id)
  );
  CREATE TABLE IF NOT EXISTS team_project_member_colors (
    project_id TEXT NOT NULL REFERENCES team_projects(project_id) ON DELETE CASCADE,
    member_id TEXT NOT NULL REFERENCES team_members(id) ON DELETE CASCADE,
    color_key TEXT NOT NULL, revision INTEGER NOT NULL,
    PRIMARY KEY (project_id, member_id)
  );
  CREATE INDEX IF NOT EXISTS idx_team_card_commands_member_change
    ON team_card_commands(project_id, actor_id, created_at DESC);
  CREATE INDEX IF NOT EXISTS idx_team_card_creations_member_change
    ON team_card_creations(project_id, actor_id, created_at DESC);
  CREATE TABLE IF NOT EXISTS team_calendar_events (
    id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL REFERENCES team_workspaces(id) ON DELETE CASCADE,
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    kind TEXT NOT NULL CHECK(kind IN ('meeting','review')),
    title TEXT NOT NULL,
    starts_at TEXT NOT NULL,
    ends_at TEXT NOT NULL,
    time_zone TEXT NOT NULL,
    agenda TEXT NOT NULL,
    participant_ids_json TEXT NOT NULL,
    card_id TEXT REFERENCES cards(id) ON DELETE SET NULL,
    revision INTEGER NOT NULL,
    cancelled_at TEXT,
    created_by TEXT NOT NULL REFERENCES team_members(id),
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_team_calendar_project ON team_calendar_events(project_id, starts_at, id);
  CREATE TABLE IF NOT EXISTS team_calendar_commands (
    workspace_id TEXT NOT NULL REFERENCES team_workspaces(id) ON DELETE CASCADE,
    mutation_id TEXT NOT NULL,
    actor_id TEXT NOT NULL REFERENCES team_members(id),
    payload_hash TEXT NOT NULL,
    result_json TEXT NOT NULL,
    PRIMARY KEY (workspace_id, mutation_id)
  );`);
  const calendarColumns = db.pragma('table_info(team_calendar_events)') as Array<{ name: string }>;
  if (!calendarColumns.some(column => column.name === 'manager_lead_minutes'))
    db.exec('ALTER TABLE team_calendar_events ADD COLUMN manager_lead_minutes INTEGER');
  const inviteColumns = db.pragma('table_info(team_member_invites)') as Array<{ name: string }>;
  if (!inviteColumns.some(column => column.name === 'accepted_name_hash'))
    db.exec('ALTER TABLE team_member_invites ADD COLUMN accepted_name_hash TEXT');
  const memberColumns = db.pragma('table_info(team_members)') as Array<{ name: string }>;
  installCodeAccess(db);
  installTeamMemberReviewRoute(db);
  installCardDetails(db);
  installWorkerSteps(db);
  const planningColumns = db.pragma('table_info(team_card_planning_requests)') as Array<{ name: string }>;
  if (!planningColumns.some((column) => column.name === 'source_message_id'))
    db.exec('ALTER TABLE team_card_planning_requests ADD COLUMN source_message_id TEXT');
  if (!planningColumns.some((column) => column.name === 'source_manager_reply_id'))
    db.exec('ALTER TABLE team_card_planning_requests ADD COLUMN source_manager_reply_id TEXT');
  if (!planningColumns.some((column) => column.name === 'planned_due_date'))
    db.exec('ALTER TABLE team_card_planning_requests ADD COLUMN planned_due_date TEXT');
  if (!planningColumns.some((column) => column.name === 'updates_planned_due_date'))
    db.exec('ALTER TABLE team_card_planning_requests ADD COLUMN updates_planned_due_date INTEGER NOT NULL DEFAULT 0');
  if (!memberColumns.some((column) => column.name === 'role_revision')) {
    db.exec('ALTER TABLE team_members ADD COLUMN role_revision INTEGER NOT NULL DEFAULT 0');
  }
  const draftMutationColumns = db.pragma('table_info(team_card_draft_mutations)') as Array<{ name: string }>;
  if (!draftMutationColumns.some((column) => column.name === 'actor_id'))
    db.exec('ALTER TABLE team_card_draft_mutations ADD COLUMN actor_id TEXT');
  if (!draftMutationColumns.some((column) => column.name === 'applied_at'))
    db.exec('ALTER TABLE team_card_draft_mutations ADD COLUMN applied_at TEXT');
  if (!draftMutationColumns.some((column) => column.name === 'changed'))
    db.exec('ALTER TABLE team_card_draft_mutations ADD COLUMN changed INTEGER NOT NULL DEFAULT 0');
  db.exec(`CREATE INDEX IF NOT EXISTS idx_team_draft_mutations_member_change
    ON team_card_draft_mutations(project_id, actor_id, applied_at DESC) WHERE changed = 1`);
  const runColumns = db.pragma('table_info(team_member_runs)') as Array<{ name: string }>;
  // Every reservation created before hosted bases was bound to host HEAD.
  if (!runColumns.some((column) => column.name === 'base_revision'))
    db.exec('ALTER TABLE team_member_runs ADD COLUMN base_revision INTEGER NOT NULL DEFAULT 0');
  if (!runColumns.some((column) => column.name === 'stop_requested_at'))
    db.exec('ALTER TABLE team_member_runs ADD COLUMN stop_requested_at TEXT');
  if (!runColumns.some((column) => column.name === 'stop_requested_by'))
    db.exec('ALTER TABLE team_member_runs ADD COLUMN stop_requested_by TEXT');
  if (!runColumns.some((column) => column.name === 'stop_mutation_id'))
    db.exec('ALTER TABLE team_member_runs ADD COLUMN stop_mutation_id TEXT');
  if (!runColumns.some((column) => column.name === 'card_plan_context'))
    db.exec("ALTER TABLE team_member_runs ADD COLUMN card_plan_context TEXT NOT NULL DEFAULT ''");
  if (!runColumns.some((column) => column.name === 'agent_json'))
    db.exec('ALTER TABLE team_member_runs ADD COLUMN agent_json TEXT');
  if (!runColumns.some((column) => column.name === 'base_branch'))
    db.exec('ALTER TABLE team_member_runs ADD COLUMN base_branch TEXT');
  if (!runColumns.some((column) => column.name === 'read_only'))
    db.exec('ALTER TABLE team_member_runs ADD COLUMN read_only INTEGER NOT NULL DEFAULT 0');
  if (!runColumns.some((column) => column.name === 'task_digest'))
    db.exec('ALTER TABLE team_member_runs ADD COLUMN task_digest TEXT');
  if (!runColumns.some((column) => column.name === 'handoff_json'))
    db.exec('ALTER TABLE team_member_runs ADD COLUMN handoff_json TEXT');
  db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_team_member_run_stop_mutation ON team_member_runs(workspace_id, stop_mutation_id) WHERE stop_mutation_id IS NOT NULL');
  // Existing source events gain exactly one durable system post on upgrade.
  // Schema-only callers can install the team tables before the project/card tables.
  if (db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'cards'").get()) {
    db.exec(`INSERT OR IGNORE INTO team_run_system_messages
      (event_sequence, project_id, card_id, run_id, created_at)
      SELECT sequence, project_id, card_id, run_id, occurred_at FROM team_member_run_events
      WHERE kind IN ('succeeded','failed','cancelled','expired','stop_requested','owner_resolved')`);
    db.prepare('DELETE FROM team_member_run_checkpoints WHERE reported_at < ?')
      .run(new Date(Date.now() - 30 * 24 * 60 * 60_000).toISOString());
  }
}

const runWithMode = `SELECT r.*, (SELECT source_id FROM team_replay_runs WHERE run_id=r.id) replay_source
  FROM team_member_runs r`;
type TeamMemberRunRow = { id: string; workspace_id: string; project_id: string; card_id: string; replay_source?: string | null;
  actor_id: string; device_id: string; mutation_id: string; card_revision: number; base_commit: string; base_revision: number;
  card_title: string; card_brief: string; card_plan_context: string; state: TeamMemberRun['state']; created_at: string;
  expires_at: string; updated_at: string; exit_code: number | null; changed_paths_json: string;
  stop_requested_at: string | null; stop_requested_by: string | null; stop_mutation_id: string | null; agent_json: string | null; base_branch: string | null; read_only: number; task_digest: string | null };

/** For the places that read single fields of a run. */
export const runAgent = (json: string | null): { agent?: TeamAgentSetting } => json ? { agent: checkedTeamAgent(JSON.parse(json)) } : {};

function memberRun(row: TeamMemberRunRow): TeamMemberRun {
  return { id: row.id, workspaceId: row.workspace_id, projectId: row.project_id, cardId: row.card_id,
    actorId: row.actor_id, deviceId: row.device_id, mutationId: row.mutation_id,
    cardRevision: row.card_revision, baseCommit: row.base_commit, cardTitle: row.card_title,
    cardBrief: row.card_brief, cardPlanningContext: row.card_plan_context, state: row.state,
    createdAt: row.created_at, expiresAt: row.expires_at,
    updatedAt: row.updated_at, exitCode: row.exit_code,
    stopRequestedAt: row.stop_requested_at, changedPaths: JSON.parse(row.changed_paths_json) as string[], ...runAgent(row.agent_json),
    ...(row.base_branch && { baseBranch: row.base_branch }), ...(row.read_only && { readOnly: true as const }),
    ...(row.replay_source && { replayOnly: true as const }) };
}

/** Preserve specific design and task errors before checking other changes.
 * Both a reservation retry and a claim must still pass every check in their transaction. */
function reservedTask(store: StudioStore, row: TeamMemberRunRow, hosted: boolean, sources?: string[]) {
  const run = withCardTask(store, withMemberDesign(store, memberRun(row)), row.task_digest, hosted, sources);
  requireMemberDecisions(store.db, row.project_id, row.card_id, row.id);
  return run;
}

function assertSafeMemberPrompt(title: string, brief: string, plan: string): void {
  assertSafeModelContext([{ field: 'Team card title', text: title },
    { field: 'Team card brief', text: brief },
    { field: 'Saved team card planning', text: plan }]);
}

export function recordMemberRunEvent(db: Database.Database, row: Pick<TeamMemberRunRow,
  'project_id' | 'card_id' | 'id' | 'actor_id'>, kind: TeamMemberRunEventKind,
  occurredAt: string, actorId = row.actor_id): void {
  db.prepare(`INSERT OR IGNORE INTO team_member_run_events
    (project_id, card_id, run_id, actor_id, kind, occurred_at) VALUES (?, ?, ?, ?, ?, ?)`)
    .run(row.project_id, row.card_id, row.id, actorId, kind, occurredAt);
  if (['succeeded', 'failed', 'cancelled', 'expired', 'stop_requested', 'owner_resolved'].includes(kind)) {
    db.prepare(`INSERT OR IGNORE INTO team_run_system_messages
      (event_sequence, project_id, card_id, run_id, created_at)
      SELECT sequence, project_id, card_id, run_id, occurred_at FROM team_member_run_events
      WHERE run_id = ? AND kind = ?`).run(row.id, kind);
  }
}

/** A column rule can lead anywhere. Only the way to a review column means that the card was handed over for review. */
const forReview = "(p.route_revision > 0 OR EXISTS (SELECT 1 FROM columns b WHERE b.id = p.target_column_id AND lower(trim(b.name)) = 'review'))";

function phaseMove(db: Database.Database, run: TeamMemberRunRow): TeamMemberRunSummary['phaseMove'] {
  const row = db.prepare(`SELECT b.name, p.moved_at AS movedAt, p.committed_revision AS committedRevision
    FROM team_member_review_candidates p JOIN columns b ON b.id = p.target_column_id
    WHERE p.run_id = ? AND p.moved_at IS NOT NULL AND p.committed_revision = ?`).get(run.id, run.card_revision + 1) as
    { name: string; movedAt: string; committedRevision: number } | undefined;
  return row && { column: sharedTeamTitle(row.name), movedAt: row.movedAt, committedRevision: row.committedRevision };
}

/** Fetch only completed moves for this authenticated page. Keep owner and device details out of the timeline. */
function reviewMoves(db: Database.Database, projectId: string, ids: string[]) {
  const moves = new Map<string, TeamMemberReviewMove>();
  if (!ids.length) return moves;
  const rows = db.prepare(`SELECT p.run_id, p.moved_at, p.committed_revision, p.group_id IS NOT NULL AS grouped
    FROM team_member_review_candidates p JOIN team_member_runs r ON r.id = p.run_id
    WHERE r.project_id = ? AND r.state = 'succeeded' AND p.moved_at IS NOT NULL AND ${forReview}
      AND p.committed_revision = r.card_revision + 1 AND p.run_id IN (${ids.map(() => '?').join(',')})`)
    .all(projectId, ...ids) as { run_id: string; moved_at: string; committed_revision: number; grouped: number }[];
  for (const row of rows) moves.set(row.run_id, { movedAt: row.moved_at, committedRevision: row.committed_revision,
    afterGroupCheck: row.grouped === 1 });
  return moves;
}

function visibleMemberRunEvents(db: Database.Database, projectId: string, events: TeamMemberRunEvent[]) {
  const moves = reviewMoves(db, projectId, events.filter(event => event.kind === 'succeeded').map(event => event.runId));
  return events.map(event => {
    const reviewMove = event.kind === 'succeeded' && moves.get(event.runId);
    return { ...event, cardTitle: sharedTeamTitle(event.cardTitle), ...(reviewMove ? { reviewMove } : {}) };
  });
}

/** Read bounded transition facts: latest, newer after a cursor, or older before one.
 * hasMore follows the requested direction. No CLI text or changed paths leave the host. */
export function listTeamMemberRunEvents(db: Database.Database, credential: string,
  projectId: string, afterSequence = 0, beforeSequence = 0): { events: TeamMemberRunEvent[]; hasMore: boolean } {
  if (!Number.isSafeInteger(afterSequence) || afterSequence < 0 ||
    !Number.isSafeInteger(beforeSequence) || beforeSequence < 0 ||
    (afterSequence > 0 && beforeSequence > 0)) throw new Error('Invalid event cursor.');
  requireTeamProjectCapability(db, credential, projectId, 'read');
  const order = afterSequence === 0 ? 'DESC' : 'ASC';
  const cursorClause = afterSequence > 0 ? 'AND event.sequence > ?' :
    beforeSequence > 0 ? 'AND event.sequence < ?' : '';
  const cursor = afterSequence || beforeSequence;
  const rows = db.prepare(`SELECT event.sequence, event.project_id AS projectId,
      event.card_id AS cardId, card.title AS cardTitle, event.run_id AS runId, event.actor_id AS actorId,
      member.display_name AS actorName, event.kind, event.occurred_at AS occurredAt
    FROM team_member_run_events event JOIN team_members member ON member.id = event.actor_id
    JOIN cards card ON card.id = event.card_id
    WHERE event.project_id = ? ${cursorClause}
    ORDER BY event.sequence ${order} LIMIT 101`)
    .all(projectId, ...(cursorClause ? [cursor] : [])) as TeamMemberRunEvent[];
  const events = visibleMemberRunEvents(db, projectId, rows.slice(0, 100));
  return { events: afterSequence === 0 ? events.reverse() : events, hasMore: rows.length > 100 };
}

/** A card-scoped, read-only source page; the global sequence remains stable across reconnects. */
export function listTeamCardRunEvents(db: Database.Database, credential: string,
  projectId: string, cardId: string, beforeSequence = 0, runId?: string): TeamCardRunEventPage {
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
  if (typeof cardId !== 'string' || !uuid.test(cardId) ||
    !Number.isSafeInteger(beforeSequence) || beforeSequence < 0 ||
    (runId !== undefined && (typeof runId !== 'string' || !uuid.test(runId))))
    throw new Error('Invalid card event cursor.');
  requireTeamProjectCapability(db, credential, projectId, 'read');
  const card = db.prepare('SELECT project_id FROM cards WHERE id = ?').get(cardId) as { project_id: string } | undefined;
  if (!card || card.project_id !== projectId) throw new Error('Team card is unavailable.');
  if (runId && !db.prepare('SELECT 1 FROM team_member_runs WHERE id = ? AND project_id = ? AND card_id = ?')
    .get(runId, projectId, cardId)) throw new Error('Team run is unavailable.');
  const observedAt = new Date().toISOString();
  const runPredicate = runId ? ' AND event.run_id = ?' : '';
  const rows = db.prepare(`SELECT event.sequence, event.project_id AS projectId,
      event.card_id AS cardId, card.title AS cardTitle, event.run_id AS runId,
      event.actor_id AS actorId, member.display_name AS actorName, event.kind,
      event.occurred_at AS occurredAt
    FROM team_member_run_events event JOIN team_members member ON member.id = event.actor_id
    JOIN cards card ON card.id = event.card_id
    WHERE event.project_id = ? AND event.card_id = ?${runPredicate}
      AND (? = 0 OR event.sequence < ?)
    ORDER BY event.sequence DESC LIMIT 101`)
    .all(projectId, cardId, ...(runId ? [runId] : []), beforeSequence, beforeSequence) as TeamMemberRunEvent[];
  const events = visibleMemberRunEvents(db, projectId, rows.slice(0, 100).reverse());
  const systemMessages = events.length ? db.prepare(`SELECT post.event_sequence AS sourceSequence,
      event.project_id AS projectId, event.card_id AS cardId, card.title AS cardTitle,
      event.run_id AS runId, event.actor_id AS actorId, member.display_name AS actorName,
      event.kind, post.created_at AS createdAt
    FROM team_run_system_messages post
    JOIN team_member_run_events event ON event.sequence = post.event_sequence
    JOIN cards card ON card.id = event.card_id AND card.project_id = event.project_id
    JOIN team_members member ON member.id = event.actor_id
    WHERE post.project_id = ? AND post.card_id = ?
      AND post.event_sequence IN (${events.map(() => '?').join(', ')})
    ORDER BY post.event_sequence ASC`).all(projectId, cardId,
      ...events.map((event) => event.sequence)) as Array<Omit<TeamRunSystemMessage, 'body'>> : [];
  // The chosen run gets its own bounded device-source window. These are stored
  // member reports, not a live process assertion and not synthetic chat posts.
  const checkpointRows = runId && beforeSequence === 0 ? db.prepare(`SELECT checkpoint.source_id AS sourceId,
      checkpoint.project_id AS projectId, checkpoint.card_id AS cardId,
      card.title AS cardTitle, checkpoint.run_id AS runId,
      checkpoint.actor_id AS actorId, member.display_name AS actorName,
      checkpoint.reported_at AS reportedAt
    FROM team_member_run_checkpoints checkpoint
    JOIN cards card ON card.id = checkpoint.card_id AND card.project_id = checkpoint.project_id
    JOIN team_members member ON member.id = checkpoint.actor_id
    WHERE checkpoint.project_id = ? AND checkpoint.card_id = ? AND checkpoint.run_id = ?
      AND checkpoint.reported_at >= ? AND checkpoint.reported_at <= ?
    ORDER BY checkpoint.reported_at DESC, checkpoint.source_id DESC LIMIT 101`)
    .all(projectId, cardId, runId,
      new Date(Date.parse(observedAt) - 30 * 24 * 60 * 60_000).toISOString(), observedAt) as TeamMemberRunCheckpoint[] : [];
  return { events, hasMore: rows.length > 100, observedAt,
    systemMessages: systemMessages.map((post) => ({ ...post,
      cardTitle: sharedTeamTitle(post.cardTitle), body: TEAM_RUN_SYSTEM_MESSAGE_BODY[post.kind] })),
    ...(runId && beforeSequence === 0 ? { checkpoints: checkpointRows.slice(0, 100).map((checkpoint) => ({
      ...checkpoint, cardTitle: sharedTeamTitle(checkpoint.cardTitle) })),
      checkpointsTruncated: checkpointRows.length > 100 } : {}) };
}

function expireMemberReservations(db: Database.Database, now: string): void {
  db.transaction(() => {
    const expired = db.prepare(`UPDATE team_member_runs SET state = 'expired', updated_at = ?
      WHERE state = 'reserved' AND expires_at <= ?
      RETURNING id, project_id, card_id, actor_id`).all(now, now) as TeamMemberRunRow[];
    for (const row of expired) recordMemberRunEvent(db, row, 'expired', now);
  }).immediate();
}

export function readTeamAgentBase(store: StudioStore, credential: string, projectId: string, hosted: boolean): TeamAgentBase {
  const actor = requireTeamProjectCapability(store.db, credential, projectId, 'read');
  const base = resolveTeamAgentBase(store, projectId, hosted, actor.role === 'owner');
  return repositoryRequired(store.db, projectId) ? { ...base, repositoryRequired: true } : base;
}

/** Serialize base changes against both member reservation and claim. No project files are written. */
export function changeTeamAgentBase(store: StudioStore, credential: string, projectId: string,
  hosted: boolean, value: Record<string, unknown>, confirmedRunningCopies: readonly string[] = []): TeamAgentBase {
  const { kind, commit, expectedRevision } = value;
  if (Object.keys(value).some((key) => !['kind', 'commit', 'expectedRevision'].includes(key)) ||
    (kind !== 'empty' && kind !== 'commit') || typeof commit !== 'string' || !validTeamAgentBase(projectId, kind, commit) ||
    typeof expectedRevision !== 'number' || !Number.isSafeInteger(expectedRevision) || expectedRevision < 0 ||
    expectedRevision === Number.MAX_SAFE_INTEGER) throw new Error('Invalid request body');
  return store.db.transaction((): TeamAgentBase => {
    const actor = requireTeamProjectCapability(store.db, credential, projectId, 'manage_members');
    if (!hosted || actor.role !== 'owner') throw new Error('Team agent base change is not permitted.');
    const current = resolveTeamAgentBase(store, projectId, hosted, true);
    if (!current.canManage) throw new Error('Team agent base change is not permitted.');
    if (expectedRevision !== current.revision) throw new Error('Team agent base changed. Reload before saving.');
    expireMemberReservations(store.db, new Date().toISOString());
    // The correction path supplies these IDs from its live comparison in the
    // same transaction. No wire field can opt out of this check.
    if (store.db.prepare(`SELECT 1 FROM team_member_runs WHERE project_id = @projectId AND state IN ('reserved','dispatching','running')
        AND (state <> 'running' OR id NOT IN (SELECT value FROM json_each(@copies)))
      UNION ALL SELECT 1 FROM team_agent_launches WHERE project_id = @projectId AND state IN ('pending','dispatching')
      UNION ALL SELECT 1 FROM ${occupiedSessions} WHERE project_id = @projectId
      UNION ALL SELECT 1 FROM workflows WHERE project_id = @projectId AND state IN ('running','paused')
      UNION ALL SELECT 1 FROM project_queues WHERE project_id = @projectId AND state = 'running' LIMIT 1`)
      .get({ projectId, copies: JSON.stringify(confirmedRunningCopies), ...pendingExits(store.db) }))
      throw new Error('Team agent base is locked while a run is active.');
    const revision = current.revision + 1;
    store.db.prepare(`INSERT INTO team_project_agent_bases (project_id, kind, base_commit, revision) VALUES (?, ?, ?, ?)
      ON CONFLICT(project_id) DO UPDATE SET kind = excluded.kind, base_commit = excluded.base_commit, revision = excluded.revision`)
      .run(projectId, kind, commit, revision);
    return { kind, commit, revision, canManage: true };
  }).immediate();
}

// Existing coordinated plans and selected worker steps are tied to the original project base.
// Only verified bindings qualify. A client claiming support for coordination is not a binding.
function checkRunSource(db: Database.Database, projectId: string, pin: RunRepository | undefined, bound: boolean) {
  if (pin ? bound : !bound && repositoryRequired(db, projectId)) throw new Error(repositoryChanged);
}

/** Older workers may not read the preceding reports. A confirmed step is not a file transfer.
 * A promotion has already passed currentRunBase and uses a different commit.
 * Partners within one agreement can work before they combine their contributions. */
function requireHostedResults(db: Database.Database, gate: ReturnType<typeof teamRunGate>,
  base: { commit: string; revision: number }): void {
  const sources = gate.dependencies.flatMap(dep => dep.status === 'member' && dep.runId ? [dep.runId] : []);
  if (!sources.length) return;
  const bound = requiresTeamResults(db, gate.cardId);
  if (db.prepare(`SELECT 1 FROM json_each(?) source
    JOIN team_member_runs r ON r.id = source.value
    LEFT JOIN team_manager_runs b ON b.origin = 'member' AND b.run_id = r.id AND b.card_id = r.card_id
    WHERE r.base_commit = ? AND r.base_revision = ?
      AND (json_array_length(r.changed_paths_json) > 0 OR json_extract(r.handoff_json, '$.git.committed') = 1)
      AND (? = 1 OR (b.proof_json IS NOT NULL AND EXISTS (SELECT 1 FROM team_manager_checks c
            WHERE c.group_id = b.group_id AND c.revision = b.revision))
        OR EXISTS (SELECT 1 FROM team_joint_contributions j WHERE j.run_id = r.id AND j.actor_id = r.actor_id
            AND j.project_id = r.project_id AND j.group_id = b.group_id))
      AND NOT EXISTS (SELECT 1 FROM team_coordination_cards peer WHERE peer.group_id = b.group_id AND peer.card_id = ?)
    LIMIT 1`).get(JSON.stringify(sources), base.commit, base.revision, Number(bound), gate.cardId)) throw Error(TEAM_RUN_BLOCKED);
}

type ReplayRequest = { runId: string; revision: number };

function replaySource(store: StudioStore, credential: string, target: ReplayTarget,
  options: { latest?: string; reservation?: string; revision?: number }) {
  const { db } = store, { projectId } = target;
  const actor = requireTeamProjectCapability(db, credential, projectId, 'read');
  if (actor.id !== target.actorId || actor.workspaceId !== target.workspaceId ||
      !(['read_code', 'start_agent', 'share_result'] as const).every(right => permits(db, actor, projectId, right))) return;
  const base = readTeamAgentBase(store, credential, projectId, true);
  if (options.revision !== undefined && options.revision !== base.revision) return;
  return replayCandidate(store, target, base, options);
}

/** Project only onto the author's single-card status, never onto a delivery or a dependency. */
export function priorReplaySource(store: StudioStore, credential: string, run: TeamMemberRunSummary) {
  if (!['cancelled', 'expired', 'failed'].includes(run.state) || run.readOnly || run.codeHidden || run.baseBranch ||
      run.changedPaths.length || run.exitCode !== null || run.stopRequestedAt !== null) return;
  return replaySource(store, credential, run, { latest: run.id });
}

function checkReplayReservation(store: StudioStore, credential: string, row: TeamMemberRunRow, enabled: boolean) {
  if (!row.replay_source) return;
  if (!enabled || row.agent_json || row.read_only || row.base_branch ||
      replaySource(store, credential, memberRun(row), { reservation: row.id, revision: row.base_revision })?.runId !== row.replay_source)
    throw Error(TEAM_RUN_BLOCKED);
}

/** A reservation is durable, scoped to one member/device and never starts an agent by itself. */
export function reserveTeamMemberRun(store: StudioStore, input: { credential: string; projectId: string;
  cardId: string; deviceId: string; expectedRevision: number; mutationId: string; coordinationVersion?: number; joinPoint?: boolean;
  stepDigest?: string; repository?: RunRepository; agent?: unknown; access?: unknown; replayOnly?: ReplayRequest },
  now = new Date(), hosted = false, corrections = false):
  { run: TeamMemberRun; repeated: boolean; coordination?: TeamCoordinationRef; stepDigest?: string; repository?: RunRepository } {
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
  if (!input || ![input.projectId, input.cardId, input.deviceId, input.mutationId].every((value) => typeof value === 'string' && uuid.test(value)) ||
    !Number.isSafeInteger(input.expectedRevision) || input.expectedRevision < 0 ||
    (input.access !== undefined && input.access !== 'read-only')) throw new Error('Invalid team member run request.');
  const readOnly = input.access === 'read-only';
  const replay = input.replayOnly;
  if (replay !== undefined && (!hosted || !corrections || !replay || typeof replay !== 'object' ||
      Object.keys(replay).length !== 2 || typeof replay.runId !== 'string' || !uuid.test(replay.runId) ||
      !Number.isSafeInteger(replay.revision) || replay.revision < 2 || readOnly || input.agent !== undefined ||
      input.repository !== undefined || input.stepDigest !== undefined)) throw Error('Invalid team member run request.');
  const agent = input.agent === undefined ? null : reportedAgent(input.agent);
  return store.db.transaction(() => {
    const actor = requireTeamProjectCapability(store.db, input.credential, input.projectId, 'start_agent');
    const repository = checkedRunRepository(input.repository);
    const read = () => teamRepositories(store.db, input.credential, input.projectId);
    const timestamp = now.toISOString();
    expireMemberReservations(store.db, timestamp);
    const binding = () => {
      const card = store.card(input.cardId);
      if (card.projectId !== input.projectId) throw new Error('Team card is unavailable.');
      const group = coordinationForCard(store, card.id);
      if (!group) return {};
      if (input.coordinationVersion !== 1 || group.stale || (group.check?.kind === 'join-point' && input.joinPoint !== true)) throw new Error('Team coordination needs review.');
      return { coordination: { id: group.id, revision: group.revision } };
    };
    const previous = store.db.prepare(runWithMode + ' WHERE workspace_id = ? AND mutation_id = ?')
      .get(actor.workspaceId, input.mutationId) as TeamMemberRunRow | undefined;
    if (previous) {
      if (previous.actor_id !== actor.id || previous.project_id !== input.projectId || previous.card_id !== input.cardId ||
        previous.device_id !== input.deviceId || previous.card_revision !== input.expectedRevision ||
        (previous.replay_source ?? undefined) !== replay?.runId || (replay && replay.revision !== previous.base_revision))
        throw new Error('Mutation ID was already used for another action.');
      if (store.db.prepare('SELECT 1 FROM team_manager_repairs WHERE run_id = ?').get(previous.id)
        || store.db.prepare('SELECT 1 FROM team_follow_starts WHERE run_id = ?').get(previous.id))
        throw new Error('Team coordination changed. Reload before retrying.');
      assertSafeMemberPrompt(previous.card_title, previous.card_brief, previous.card_plan_context);
      requireRunRepository(repository, readRunRepository(store.db, previous, read), previous.base_commit);
      const context = previous.state === 'reserved'
        ? { ...binding(), ...checkWorkerStep(store.db, previous, 'repeat', input.stepDigest) } : {};
      if (previous.state === 'reserved') {
        checkRunSource(store.db, input.projectId, repository, !!(context.coordination || context.stepDigest));
        checkReplayReservation(store, input.credential, previous, hosted && corrections);
      }
      return { run: previous.state === 'reserved' ? reservedTask(store, previous, hosted) : memberRun(previous),
        repeated: true, ...context, ...(repository && { repository }) };
    }
    requirePluginConsent(store.db, input.projectId, actor);
    assertProjectCanStart(store, input.projectId);
    const card = store.card(input.cardId);
    if (card.projectId !== input.projectId || card.archivedAt) throw new Error('Team card is unavailable.');
    requireReviewableLaunch(store.db,card.id,store.column(card.columnId).name);
    const planningContext = savedCardPlanningContext(card);
    assertSafeMemberPrompt(card.title, card.description, planningContext);
    const taskDigest = reserveCardTask(store, card.id, hosted);
    const revision = store.db.prepare('SELECT content_revision AS revision FROM cards WHERE id = ?').get(card.id) as { revision: number };
    if (revision.revision !== input.expectedRevision) throw new Error('Card changed. Reload before applying this team action.');
    if (store.projectQueue(input.projectId).state === 'running' ||
      cardSessionOccupied(store.db, card.id) ||
      store.db.prepare("SELECT 1 FROM workflows WHERE project_id = ? AND state IN ('running','paused') AND card_ids_json LIKE ? LIMIT 1")
        .get(input.projectId, `%\"${card.id}\"%`) ||
      store.db.prepare("SELECT 1 FROM team_agent_launches WHERE card_id = ? AND state IN ('pending','dispatching')").get(card.id))
      throw new Error('Team card is active. Pause the queue and finish its run before starting another agent.');
    if (store.db.prepare("SELECT 1 FROM team_member_runs WHERE card_id = ? AND state IN ('reserved','dispatching','running')").get(card.id))
      throw new Error('Another team member has reserved this card.');
    if (isCardReference(store.db, card.id)) throw new Error(REFERENCE_LOCKED);
    requireReadOnly(store, card.columnId, readOnly);
    const gate = teamRunGate(store, input.projectId, card.id, hosted);
    if (!gate.canStart || (repository && gate.dependencies.length)) throw new Error(TEAM_RUN_BLOCKED);
    const confirmedBinding = binding();
    const cardBase = resolveCardRunBase(store, input.projectId, card.id, hosted);
    if (repository && cardBase.branch) throw new Error(TEAM_BASE_REPOSITORIES);
    const base = repository ? { commit: repository.commit, revision: -repository.revision, branch: null } : cardBase;
    if (!base.commit) throw new Error(hosted ? 'Team agent base is unavailable.' : 'Host project has no readable Git HEAD.');
    if (hosted && !repository) requireHostedResults(store.db, gate, { commit: base.commit, revision: base.revision });
    if (replay && (base.revision !== replay.revision || base.branch || confirmedBinding.coordination ||
        replaySource(store, input.credential, { actorId: actor.id, workspaceId: actor.workspaceId, deviceId: input.deviceId,
          projectId: input.projectId, cardId: input.cardId }, { revision: replay.revision })?.runId !== replay.runId))
      throw Error(TEAM_RUN_BLOCKED);
    const id = randomUUID();
    const expiresAt = new Date(now.getTime() + 10 * 60_000).toISOString();
    const commitStep = prepareWorkerStep(store.db, { id, workspace_id: actor.workspaceId, project_id: input.projectId,
      actor_id: actor.id, card_id: input.cardId, card_revision: revision.revision }, input.stepDigest);
    checkRunSource(store.db, input.projectId, repository, !!(confirmedBinding.coordination || input.stepDigest));
    store.db.prepare(`INSERT INTO team_member_runs (id, workspace_id, project_id, card_id, actor_id, device_id,
      mutation_id, card_revision, base_commit, base_revision, card_title, card_brief, card_plan_context, state, created_at, expires_at, updated_at, agent_json, base_branch, read_only, task_digest)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'reserved', ?, ?, ?, ?, ?, ?, ?)`).run(id, actor.workspaceId,
      input.projectId, card.id, actor.id, input.deviceId, input.mutationId, revision.revision,
      base.commit, base.revision, card.title, card.description, planningContext, timestamp, expiresAt, timestamp, agent && JSON.stringify(agent), base.branch, Number(readOnly), taskDigest);
    if (replay) store.db.prepare('INSERT INTO team_replay_runs(run_id,source_id) VALUES (?,?)').run(id, replay.runId);
    rememberMemberDecisions(store.db, input.projectId, card.id, id, hosted);
    recordMemberRunEvent(store.db, { id, project_id: input.projectId, card_id: card.id, actor_id: actor.id },
      'reserved', timestamp);
    const row = store.db.prepare(runWithMode + ' WHERE id = ?').get(id) as TeamMemberRunRow;
    const run = memberRun(row);
    const step = commitStep();
    if (repository) saveRunRepository(store.db, id, repository, read());
    else reserveMemberReview(store, run, confirmedBinding.coordination);
    return { run: withCardTask(store, withMemberDesign(store, run, true), taskDigest, hosted), repeated: false, ...confirmedBinding, ...step,
      ...(repository && { repository }) };
  }).immediate();
}

export function assertNoTeamMemberRun(db: Database.Database, cardId: string): void {
  expireMemberReservations(db, new Date().toISOString());
  if (db.prepare("SELECT 1 FROM team_member_runs WHERE card_id = ? AND state IN ('reserved','dispatching','running')").get(cardId))
    throw new Error('A team member has reserved this card for a run on their device.');
}

/** A device may still say how its started run ended while the member's code access is paused. */
export function ownedMemberRun(db: Database.Database, input: { credential: string; projectId: string; runId: string; deviceId: string },
  finishing = true): TeamMemberRunRow {
  const actor = requireTeamProjectCapability(db, input.credential, input.projectId, 'start_agent', finishing);
  const row = db.prepare(runWithMode + ' WHERE id = ? AND project_id = ?')
    .get(input.runId, input.projectId) as TeamMemberRunRow | undefined;
  if (!row || row.actor_id !== actor.id || row.workspace_id !== actor.workspaceId || row.device_id !== input.deviceId)
    throw new Error('Team member run is unavailable.');
  return row;
}

/** Claim before local process launch. A lost claim response is uncertain and is never replayed as a new launch. */
export function claimTeamMemberRun(store: StudioStore, input: { credential: string; projectId: string;
  runId: string; deviceId: string; coordination?: TeamCoordinationRef; supplementDigest?: string; repository?: RunRepository; knowledge?: unknown },
  hosted = false, corrections = false): { run: TeamMemberRun; claimed: boolean; stepDigest?: string; repository?: RunRepository;
    handoff?: import('../shared/team-run-handoff').TeamRunHandoff } {
  return store.db.transaction(() => {
    expireMemberReservations(store.db, new Date().toISOString());
    const row = ownedMemberRun(store.db, input, false);
    const repository = readRunRepository(store.db, row, () => teamRepositories(store.db, input.credential, input.projectId));
    requireRunRepository(repository, input.repository, row.base_commit);
    // A withdrawn follow-up must still invalidate its one-time permission even though the
    // reservation was already cancelled. Ordinary cancellation retries stay idempotent.
    if (row.state === 'cancelled' && store.db.prepare('SELECT 1 FROM withdrawn_member_access WHERE run_id=?').get(row.id))
      checkTeamFollowStart(store, row.id, new Date());
    if (row.state !== 'reserved') return { run: memberRun(row), claimed: false, ...(repository && { repository }) };
    if (row.replay_source && (input.coordination !== undefined || input.supplementDigest !== undefined)) throw Error(TEAM_RUN_BLOCKED);
    checkReplayReservation(store, input.credential, row, hosted && corrections);
    const step = checkWorkerStep(store.db, row, 'claim');
    checkTeamRepair(store, row.id, new Date());
    checkTeamFollowStart(store, row.id, new Date());
    const gate = teamRunGate(store, input.projectId, row.card_id, hosted);
    if (!gate.canStart || (repository && gate.dependencies.length)) throw new Error(TEAM_RUN_BLOCKED);
    requirePluginConsent(store.db, input.projectId, { id: row.actor_id, role: store.db.prepare('SELECT role FROM team_members WHERE id = ?').pluck().get(row.actor_id) as string });
    assertProjectCanStart(store, input.projectId);
    const current = store.db.prepare('SELECT content_revision AS revision FROM cards WHERE id = ?')
      .get(row.card_id) as { revision: number } | undefined;
    if (!current || current.revision !== row.card_revision) throw new Error('Card changed. Reload before applying this team action.');
    // The planned date is part of the frozen agent prompt, but does not advance
    // content_revision. Compare the full saved context before dispatching.
    const card = store.card(row.card_id);
    requireReadOnly(store, card.columnId, row.read_only === 1);
    const group = coordinationForCard(store, row.card_id);
    if (group ? group.stale || group.id !== input.coordination?.id || group.revision !== input.coordination?.revision
      : input.coordination !== undefined) throw new Error('Team coordination needs review.');
    if (card.projectId !== input.projectId || card.archivedAt ||
      savedCardPlanningContext(card) !== row.card_plan_context)
      throw new Error('Card changed. Reload before applying this team action.');
    checkRunSource(store.db, input.projectId, repository, !!(group || step.stepDigest));
    if (!repository) {
      const base = resolveCardRunBase(store, input.projectId, row.card_id, hosted);
      if (base.commit !== row.base_commit || base.revision !== row.base_revision)
        throw new Error('Host Git base changed. Reserve again after review.');
      if (hosted) requireHostedResults(store.db, gate, { commit: row.base_commit, revision: row.base_revision });
    } else if (input.supplementDigest !== undefined) throw new Error(repositoryChanged);
    const now = new Date().toISOString();
    store.db.prepare("UPDATE team_member_runs SET state = 'dispatching', updated_at = ? WHERE id = ? AND state = 'reserved'")
      .run(now, row.id);
    recordMemberRunEvent(store.db, row, 'dispatching', now);
    if (input.supplementDigest !== undefined) {
      if (typeof input.supplementDigest !== 'string' || !/^[a-f0-9]{64}$/.test(input.supplementDigest) ||
        (card.assigneeMemberId && card.assigneeMemberId !== row.actor_id) || card.completedAt ||
        store.db.prepare('SELECT 1 FROM team_follow_starts WHERE run_id=?').get(row.id) ||
        store.db.prepare('SELECT 1 FROM team_manager_repairs WHERE run_id=?').get(row.id))
        throw Error('Invalid team member run request.');
      store.db.prepare('INSERT INTO team_run_supplements (run_id,channel_hash) VALUES (?,?)').run(row.id, input.supplementDigest);
    }
    if (input.knowledge !== undefined) saveRunEvidence(store, row.project_id, row.id, input.knowledge);
    if (group) bindManagerRun(store.db, group, 'member', row.id, row.card_id);
    const sources: string[] = [];
    const run = reservedTask(store, store.db.prepare(runWithMode + ' WHERE id = ?').get(row.id) as TeamMemberRunRow, hosted, sources);
    inheritReportSources(store.db, row.id, true, sources);
    return { run, claimed: true, ...step, ...(repository ? { repository } : captureRunHandoff(store, row.id, gate, group)) };
  }).immediate();
}

/** Only the owning member/device reports a bounded outcome; raw CLI output never reaches the coordinator. */
export function reportTeamMemberRun(store: StudioStore, input: { credential: string; projectId: string;
  runId: string; deviceId: string; state: 'running' | 'succeeded' | 'failed';
  exitCode?: number | null; changedPaths?: string[]; managerProof?: TeamManagerProof; handoff?: unknown; stopped?: boolean }, now = new Date()): TeamMemberRun {
  if (!['running', 'succeeded', 'failed'].includes(input.state) ||
    (input.managerProof !== undefined && (input.state !== 'succeeded' || !validManagerProof(input.managerProof))) ||
    (input.state === 'succeeded' && input.exitCode !== 0) ||
    (input.state === 'running' &&
      (input.exitCode !== undefined && input.exitCode !== null || input.changedPaths?.length)) ||
    (input.exitCode !== undefined && input.exitCode !== null && (!Number.isSafeInteger(input.exitCode) || input.exitCode < 0 || input.exitCode > 255)) ||
    (input.changedPaths !== undefined && (!Array.isArray(input.changedPaths) || input.changedPaths.length > 100 ||
      new Set(input.changedPaths).size !== input.changedPaths.length ||
      input.changedPaths.some((path) => typeof path !== 'string' || !path || path.length > 300 ||
        path.startsWith('/') || path.startsWith('\\') || /^[a-z]:/i.test(path) ||
        path.split(/[\\/]/).some((part) => part === '..' || part === '.' || !part) ||
        shareableTeamMemberPath(path) !== path))))
    throw new Error('Invalid team member run report.');
  return store.db.transaction(() => {
    const row = ownedMemberRun(store.db, input);
    if (input.state !== 'failed')
      readRunRepository(store.db, row, () => teamRepositories(store.db, input.credential, input.projectId), input.changedPaths);
    // A device can always report failure after losing repository access. Do not retain its paths.
    const denied = runSourceLost(store.db, row.id, true);
    const paths = (row.base_revision < 0 || denied) && input.state === 'failed' ? [] : input.changedPaths ?? [];
    if (store.db.prepare('SELECT 1 FROM team_member_run_resolutions WHERE run_id = ?').get(row.id))
      throw new Error('Owner resolved this uncertain member run. Review before reporting again.');
    if (row.state === 'running' || row.state === 'dispatching') {
      checkTeamRepair(store, row.id, now, input);
      checkTeamFollowStart(store, row.id, now, input);
    }
    if (row.stop_requested_at && input.state === 'succeeded')
      throw new Error('A stop-requested member run cannot report success. Review the local result.');
    if (row.state === input.state) {
      if (input.state === 'succeeded')
        recordMemberManagerResult(store.db, row.id, paths, input.managerProof, true);
      if (input.state !== 'running' && (row.exit_code !== (input.exitCode ?? null) ||
        row.changed_paths_json !== JSON.stringify(paths)))
        throw new Error('Member run already has a different terminal report.');
      // Repeated running reports are authenticated liveness updates. Use coordinator time,
      // and cap writes so a noisy client cannot churn the project database.
      if (input.state === 'running') {
        if (now.getTime() - Date.parse(row.updated_at) >= 5_000) {
          store.db.prepare("UPDATE team_member_runs SET updated_at = ? WHERE id = ? AND state = 'running'")
            .run(now.toISOString(), row.id);
          if (!row.stop_requested_at) {
            const started = store.db.prepare(`SELECT occurred_at AS occurredAt FROM team_member_run_events
              WHERE run_id = ? AND kind = 'running'`).get(row.id) as { occurredAt: string } | undefined;
            const elapsed = started ? now.getTime() - Date.parse(started.occurredAt) : 0;
            const windowIndex = Math.floor(elapsed / (15 * 60_000));
            if (Number.isSafeInteger(windowIndex) && windowIndex >= 1) {
              // One real device report per elapsed quarter-hour; gaps are never backfilled.
              store.db.prepare(`INSERT OR IGNORE INTO team_member_run_checkpoints
                (run_id, project_id, card_id, actor_id, window_index, reported_at)
                VALUES (?, ?, ?, ?, ?, ?)`).run(row.id, row.project_id, row.card_id,
                row.actor_id, windowIndex, now.toISOString());
              store.db.prepare('DELETE FROM team_member_run_checkpoints WHERE reported_at < ?')
                .run(new Date(now.getTime() - 30 * 24 * 60 * 60_000).toISOString());
            }
          }
          return memberRun(store.db.prepare('SELECT * FROM team_member_runs WHERE id = ?').get(row.id) as TeamMemberRunRow);
        }
      }
      return memberRun(row);
    }
    if (input.state === 'running' && row.state !== 'dispatching' ||
      input.state !== 'running' && !['dispatching', 'running'].includes(row.state))
      throw new Error('Team member run state changed. Reload before reporting.');
    if (input.state === 'succeeded') recordMemberManagerResult(store.db, row.id, paths, input.managerProof, false);
    const timestamp = now.toISOString();
    // Only the report that ends the run may bring notes. A repeated one cannot bring back what somebody deleted.
    const notes = denied || input.state === 'running' || row.base_revision < 0 || coordinationForCard(store, row.card_id) ? null : keptRunNotes(input.handoff);
    store.db.prepare(`UPDATE team_member_runs SET state = ?, updated_at = ?, exit_code = ?, changed_paths_json = ?, handoff_json = ? WHERE id = ?`)
      .run(input.state, timestamp, input.exitCode ?? null, JSON.stringify(paths), notes, row.id);
    if (input.state === 'failed' && input.stopped === true && !row.stop_requested_at) {
      // The member stopped the own agent. That needs no right to manage the card, and it is no failure.
      store.db.prepare('UPDATE team_member_runs SET stop_requested_at = ?, stop_requested_by = ? WHERE id = ?').run(timestamp, row.actor_id, row.id);
      recordMemberRunEvent(store.db, row, 'stop_requested', timestamp);
    }
    recordMemberRunEvent(store.db, row, input.state, timestamp);
    const result = memberRun(store.db.prepare('SELECT * FROM team_member_runs WHERE id = ?').get(row.id) as TeamMemberRunRow);
    if (row.base_revision >= 0 && row.state === 'running' && result.state === 'succeeded')
      settleMemberReview(store, result, moveTeamCardPosition);
    return result;
  }).immediate();
}

/** Only invoked in the first accepted review transaction. Never replay a terminal report or create
 * a new approval for a run that did not have an owner-approved review route at reservation. */
export function settleReviewedSupplement(store: StudioStore, projectId: string, runId: string, reviewedAt: string) {
  const row = store.db.prepare(`SELECT r.* FROM team_member_runs r
    JOIN team_run_supplements s ON s.run_id=r.id AND s.accepted=1 AND s.reviewed_at=?
      AND s.released_at IS NOT NULL AND s.fetched_at IS NOT NULL AND s.answered_at IS NOT NULL
      AND s.outcome='considered' AND s.closed_at IS NULL
    JOIN team_member_review_candidates p ON p.run_id=r.id AND p.moved_at IS NULL AND p.reported=0
    WHERE r.project_id=? AND r.id=? AND r.state='succeeded' AND r.updated_at<=s.reviewed_at`)
    .get(reviewedAt, projectId, runId) as TeamMemberRunRow | undefined;
  if (row) settleMemberReview(store, memberRun(row), moveTeamCardPosition, reviewedAt);
}

/** How the last run of each card ended. */
export function lastEndedRuns(db: Database.Database, projectId: string, cardIds: readonly string[]): Map<string, EndedMemberRun> {
  if (!cardIds.length) return new Map();
  const rows = db.prepare(`SELECT run.card_id AS cardId, run.id AS runId, run.actor_id AS actorId, member.display_name AS actorName, run.state,
      MAX(run.updated_at) AS updatedAt, run.exit_code AS exitCode, run.stop_requested_at AS stopRequestedAt
    FROM team_member_runs run JOIN team_members member ON member.id = run.actor_id
    WHERE run.project_id = ? AND run.state IN ('succeeded','failed') AND run.card_id IN (${cardIds.map(() => '?').join(',')})
    GROUP BY run.card_id`).all(projectId, ...cardIds) as Array<Omit<EndedMemberRun, 'stopRequestedAt'> & { cardId: string; stopRequestedAt: string | null }>;
  return new Map(rows.map(({ cardId, stopRequestedAt, ...run }) => [cardId, { ...run, ...(stopRequestedAt && { stopRequestedAt }) }]));
}

/** A durable request, not proof that another device has stopped its process. */
export function requestTeamMemberRunStop(store: StudioStore, input: { credential: string;
  projectId: string; runId: string; mutationId: string }): { run: TeamMemberRun; repeated: boolean } {
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
  if (!input || ![input.projectId, input.runId, input.mutationId].every((value) =>
    typeof value === 'string' && uuid.test(value))) throw new Error('Invalid member run stop request.');
  return store.db.transaction(() => {
    const actor = requireTeamProjectCapability(store.db, input.credential, input.projectId, 'manage_task');
    if (actor.role !== 'owner' && actor.role !== 'admin')
      throw new Error('Only a project admin may request a member run stop.');
    const previous = store.db.prepare('SELECT * FROM team_member_runs WHERE workspace_id = ? AND stop_mutation_id = ?')
      .get(actor.workspaceId, input.mutationId) as TeamMemberRunRow | undefined;
    if (previous) {
      if (previous.project_id !== input.projectId || previous.id !== input.runId ||
        previous.stop_requested_by !== actor.id) throw new Error('Mutation ID was already used for another action.');
      return { run: memberRun(previous), repeated: true };
    }
    const row = store.db.prepare('SELECT * FROM team_member_runs WHERE id = ? AND project_id = ?')
      .get(input.runId, input.projectId) as TeamMemberRunRow | undefined;
    if (!row || row.workspace_id !== actor.workspaceId) throw new Error('Team member run is unavailable.');
    if (row.state !== 'running' && row.state !== 'dispatching')
      throw new Error('Only a claimed member run can receive a stop request.');
    if (row.stop_requested_at) return { run: memberRun(row), repeated: true };
    const requestedAt = new Date().toISOString();
    store.db.prepare(`UPDATE team_member_runs SET stop_requested_at = ?, stop_requested_by = ?,
      stop_mutation_id = ? WHERE id = ? AND stop_requested_at IS NULL`)
      .run(requestedAt, actor.id, input.mutationId, row.id);
    recordMemberRunEvent(store.db, row, 'stop_requested', requestedAt, actor.id);
    return { run: memberRun(store.db.prepare('SELECT * FROM team_member_runs WHERE id = ?').get(row.id) as TeamMemberRunRow), repeated: false };
  }).immediate();
}

export function cancelTeamMemberRun(store: StudioStore, input: { credential: string; projectId: string;
  runId: string; deviceId: string }): TeamMemberRun {
  return store.db.transaction(() => {
    const row = ownedMemberRun(store.db, input);
    if (row.state === 'cancelled') return memberRun(row);
    if (row.state !== 'reserved') throw new Error('A claimed run needs an explicit worker stop or owner review.');
    const now = new Date().toISOString();
    store.db.prepare("UPDATE team_member_runs SET state = 'cancelled', updated_at = ? WHERE id = ?")
      .run(now, row.id);
    recordMemberRunEvent(store.db, row, 'cancelled', now);
    return memberRun(store.db.prepare('SELECT * FROM team_member_runs WHERE id = ?').get(row.id) as TeamMemberRunRow);
  }).immediate();
}

export function teamMemberRunForCard(db: Database.Database, credential: string, projectId: string,
  cardId: string, mode?: 'observe'): TeamMemberRunSummary | null {
  const actor = requireTeamProjectCapability(db, credential, projectId, 'read');
  if (mode !== 'observe') expireMemberReservations(db, new Date().toISOString());
  const row = db.prepare(runWithMode + ' WHERE project_id = ? AND card_id = ? ORDER BY created_at DESC, r.rowid DESC LIMIT 1')
    .get(projectId, cardId) as TeamMemberRunRow | undefined;
  if (!row) return null;
  const { cardBrief: _privateBrief, cardPlanningContext: _privatePlan, ...run } = memberRun(row);
  const visible = { ...run, ...runEvidence(db, row.id) };
  if (!permits(db, actor, projectId, 'read_code')) return { ...visible, changedPaths: [], codeHidden: true };
  const reviewMove = row.state === 'succeeded' && reviewMoves(db, projectId, [row.id]).get(row.id);
  if (reviewMove) return { ...visible, reviewMove };
  const onward = row.state === 'succeeded' && phaseMove(db, row);
  return onward ? { ...visible, phaseMove: onward } : visible;
}

/** Project-wide coordinator reports, bounded and without worker secrets or local output. */
export function listTeamActiveMemberRunReports(db: Database.Database, credential: string,
  projectId: string): TeamActiveMemberRunPage {
  requireTeamProjectCapability(db, credential, projectId, 'read');
  const observedAt = new Date().toISOString();
  expireMemberReservations(db, observedAt);
  const rows = db.prepare(`SELECT run.id AS runId, run.card_id AS cardId, card.title AS cardTitle,
      run.actor_id AS actorId, member.display_name AS actorName, run.state,
      run.updated_at AS updatedAt, run.stop_requested_at AS stopRequestedAt
    FROM team_member_runs run
    JOIN cards card ON card.id = run.card_id AND card.project_id = run.project_id
    JOIN team_members member ON member.id = run.actor_id
    WHERE run.project_id = ? AND run.state IN ('reserved','dispatching','running')
      AND (run.state != 'reserved' OR run.expires_at > ?)
    ORDER BY run.updated_at DESC, run.id DESC LIMIT 51`)
    .all(projectId, observedAt) as TeamActiveMemberRunReport[];
  const cutoff = new Date(Date.parse(observedAt) - 24 * 60 * 60_000).toISOString();
  const checkpointRows = db.prepare(`SELECT checkpoint.source_id AS sourceId,
      checkpoint.project_id AS projectId, checkpoint.card_id AS cardId,
      card.title AS cardTitle, checkpoint.run_id AS runId,
      checkpoint.actor_id AS actorId, member.display_name AS actorName,
      checkpoint.reported_at AS reportedAt
    FROM team_member_run_checkpoints checkpoint
    JOIN team_member_runs run ON run.id = checkpoint.run_id AND run.project_id = checkpoint.project_id
    JOIN cards card ON card.id = checkpoint.card_id AND card.project_id = checkpoint.project_id
    JOIN team_members member ON member.id = checkpoint.actor_id
    WHERE checkpoint.project_id = ? AND checkpoint.reported_at >= ? AND checkpoint.reported_at <= ?
    ORDER BY checkpoint.reported_at DESC, checkpoint.source_id DESC LIMIT 101`)
    .all(projectId, cutoff, observedAt) as TeamMemberRunCheckpoint[];
  return { runs: rows.slice(0, 50).map((run) => ({ ...run, cardTitle: sharedTeamTitle(run.cardTitle) })),
    truncated: rows.length > 50, observedAt,
    checkpoints: checkpointRows.slice(0, 100).map((checkpoint) => ({ ...checkpoint,
      cardTitle: sharedTeamTitle(checkpoint.cardTitle) })),
    checkpointsTruncated: checkpointRows.length > 100 };
}

/** Recovery from an uncertain claimed run is a named owner decision, not a timeout or automatic replay. */
export function resolveTeamMemberRun(store: StudioStore, input: { credential: string; projectId: string;
  runId: string; reason: string }): TeamMemberRun {
  if (!input || typeof input.reason !== 'string' || input.reason.trim().length < 20 ||
    input.reason.trim().length > 500) throw new Error('Describe how the member process was checked before releasing the card.');
  return store.db.transaction(() => {
    const actor = requireTeamProjectCapability(store.db, input.credential, input.projectId, 'manage_task');
    if (actor.role !== 'owner') throw new Error('Only the team owner may resolve an uncertain member run.');
    const row = store.db.prepare('SELECT * FROM team_member_runs WHERE id = ? AND project_id = ?')
      .get(input.runId, input.projectId) as TeamMemberRunRow | undefined;
    if (!row || row.workspace_id !== actor.workspaceId) throw new Error('Team member run is unavailable.');
    if (!['dispatching', 'running'].includes(row.state)) throw new Error('Only an uncertain claimed run can be resolved.');
    const now = new Date().toISOString();
    store.db.prepare("UPDATE team_member_runs SET state = 'failed', updated_at = ? WHERE id = ?").run(now, row.id);
    store.db.prepare(`INSERT INTO team_member_run_resolutions (run_id, actor_id, reason, resolved_at)
      VALUES (?, ?, ?, ?)`).run(row.id, actor.id, input.reason.trim(), now);
    recordMemberRunEvent(store.db, row, 'owner_resolved', now, actor.id);
    return memberRun(store.db.prepare('SELECT * FROM team_member_runs WHERE id = ?').get(row.id) as TeamMemberRunRow);
  }).immediate();
}

/** Direct acceptance creates one canonical task. The durable receipt survives a lost HTTP reply. */
export function createTeamCard(store: StudioStore, input: { credential: string; projectId: string;
  columnId: string; title: string; mutationId: string; details?: unknown; manualOnly?: boolean;
  onBehalfOf?: unknown }): { cardId: string; repeated: boolean } {
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
  if (!input || ![input.projectId, input.columnId, input.mutationId].every((value) =>
    typeof value === 'string' && uuid.test(value)) || typeof input.title !== 'string' ||
    !input.title.trim() || input.title.length > 160 || /[\x00-\x1f\x7f]/.test(input.title))
    throw new Error('Invalid team card creation.');
  return store.db.transaction(() => {
    const actor = requireTeamProjectCapability(store.db, input.credential, input.projectId, 'accept_plan');
    if (actor.role !== 'owner' && actor.role !== 'admin')
      throw new Error('Direct card creation is not permitted for this role.');
    const title = input.title.trim();
    const source = input.onBehalfOf === undefined ? undefined : checkedChatCardSource(input.onBehalfOf);
    if (source && input.manualOnly !== true) throw Error('Invalid team card creation.');
    const { hash: detailsHash, ...details } = newCardDetails(store.db, input.credential, input.projectId, input.details);
    const receiptHash = source ? hash(JSON.stringify(['chat', detailsHash, source.memberId, source.messageId])) : detailsHash;
    const previous = store.db.prepare(`SELECT actor_id, project_id, column_id, title, card_id, details_hash
      FROM team_card_creations WHERE workspace_id = ? AND mutation_id = ?`)
      .get(actor.workspaceId, input.mutationId) as { actor_id: string; project_id: string;
        column_id: string; title: string; card_id: string; details_hash: string } | undefined;
    if (previous) {
      if (previous.actor_id !== actor.id || previous.project_id !== input.projectId ||
        previous.column_id !== input.columnId || previous.title !== title || previous.details_hash !== receiptHash)
        throw new Error('Team card creation ID was already used for another action.');
      return { cardId: previous.card_id, repeated: true };
    }
    // The manager can retrieve its exact receipt after the author loses access, but cannot create another card.
    if (source && (!chatCardRequest(store.db, actor.workspaceId, input.projectId, source) ||
      !(['edit', 'manage_task', 'accept_plan'] as const).every(capability =>
        teamMemberHasProjectCapability(store.db, source.memberId, input.projectId, capability))))
      throw new Error('Team member is not permitted for this project action.');
    const column = store.column(input.columnId);
    if (column.projectId !== input.projectId) throw new Error('Invalid team card creation column.');
    const queued = queueTakesFrom(store.projectQueue(input.projectId).state, column);
    if (input.manualOnly && (column.autoStart || queued)) throw Error(MANUAL_COLUMN_REQUIRED);
    if (column.autoStart) throw new Error('Choose a column without automatic agent start.');
    if (queued) requireTeamProjectCapability(store.db, input.credential, input.projectId, 'start_agent');
    const card = store.createCard({ projectId: input.projectId, columnId: input.columnId, title, ...newCardFields(store.db, input.projectId, details) });
    store.db.prepare(`INSERT INTO team_card_creations
      (workspace_id, mutation_id, actor_id, project_id, column_id, title, card_id, details_hash, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(actor.workspaceId, input.mutationId, actor.id,
        input.projectId, input.columnId, title, card.id, receiptHash, new Date().toISOString());
    return { cardId: card.id, repeated: false };
  }).immediate();
}

/** A revisioned business command. Free-form collaborative text uses a separate document path. */
export function setTeamCardTitle(store: StudioStore, input: {
  credential: string; projectId: string; cardId: string; title: string;
  expectedRevision: number; mutationId: string;
}): { cardId: string; title: string; revision: number; repeated: boolean } {
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
  if (!input || ![input.projectId, input.cardId, input.mutationId].every((value) => typeof value === 'string' && uuid.test(value)) ||
    typeof input.title !== 'string' || !input.title.trim() || input.title.trim().length > 160 ||
    /[\x00-\x1f\x7f]/.test(input.title) || !Number.isSafeInteger(input.expectedRevision) || input.expectedRevision < 0)
    throw new Error('Invalid team card title command.');
  const title = input.title.trim();
  if (redactSensitiveText(title).redacted) throw new Error('Team card title contains sensitive content.');
  return store.db.transaction(() => {
    const actor = requireTeamProjectCapability(store.db, input.credential, input.projectId, 'manage_task');
    requireTeamProjectCapability(store.db, input.credential, input.projectId, 'accept_plan');
    if (actor.role !== 'owner' && actor.role !== 'admin')
      throw new Error('Only a project owner or admin may change a team card title.');
    const payload = JSON.stringify({ title });
    const previous = store.db.prepare(`SELECT actor_id, project_id, card_id, command, payload_json, base_revision, committed_revision
      FROM team_card_commands WHERE workspace_id = ? AND mutation_id = ?`)
      .get(actor.workspaceId, input.mutationId) as { actor_id: string; project_id: string; card_id: string;
        command: string; payload_json: string; base_revision: number; committed_revision: number } | undefined;
    if (previous) {
      if (previous.actor_id !== actor.id || previous.project_id !== input.projectId || previous.card_id !== input.cardId ||
        previous.command !== 'set_title' || previous.payload_json !== payload || previous.base_revision !== input.expectedRevision)
        throw new Error('Mutation ID was already used for another card title action.');
      return { cardId: input.cardId, title, revision: previous.committed_revision, repeated: true };
    }
    const card = store.card(input.cardId);
    if (card.projectId !== input.projectId || card.archivedAt) throw new Error('Team card is unavailable.');
    assertNoTeamMemberRun(store.db, card.id);
    if (cardInWork(store, card))
      throw new Error('Team card is active. Pause the queue and finish its run before changing its title.');
    const current = store.db.prepare('SELECT content_revision FROM cards WHERE id = ?').get(card.id) as { content_revision: number };
    if (current.content_revision !== input.expectedRevision) throw new Error('Card changed. Reload before applying this team action.');
    store.updateCard({ id: card.id, title });
    const after = store.db.prepare('SELECT content_revision FROM cards WHERE id = ?').get(card.id) as { content_revision: number };
    store.db.prepare(`INSERT INTO team_card_commands (workspace_id, mutation_id, actor_id, project_id, card_id,
      command, payload_json, base_revision, committed_revision, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(actor.workspaceId, input.mutationId, actor.id, input.projectId, card.id, 'set_title', payload,
        current.content_revision, after.content_revision, new Date().toISOString());
    return { cardId: card.id, title, revision: after.content_revision, repeated: false };
  }).immediate();
}

/** Call after authorization and matching receipt replay, in the mutation transaction. */
export function assertCardPlanningIdle(db: Database.Database, cardId: string): void {
  assertNoTeamMemberRun(db, cardId);
  if (busyCards(db, new Set([cardId]))) throw new Error('Team card planning is locked by an active run.');
}

interface PlanningActor { workspaceId?: string; expectedMemberId?: string }
function checkPlanningActor(input: PlanningActor, actor: TeamMember, required = false) {
  if ((required || input.workspaceId !== undefined || input.expectedMemberId !== undefined) &&
      (input.workspaceId !== actor.workspaceId || input.expectedMemberId !== actor.id))
    throw Error('Team card edit is not permitted for this account.');
}

/** Older planning clients do not send a date and must never clear it. */
export function setTeamCardPlanning(store: StudioStore, input: {
  credential: string; projectId: string; cardId: string; planningArea: string | null; nextStep: string | null;
  plannedDueDate?: string | null; expectedPlannedDueDate?: string | null;
  expectedRevision: number; mutationId: string;
} & PlanningActor): { cardId: string; revision: number; planningArea: string | null; nextStep: string | null;
  plannedDueDate?: string | null; repeated: boolean } {
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
  const validText = (value: unknown, max: number) => value === null ||
    (typeof value === 'string' && value.length <= max && !/[\x00-\x1f\x7f]/.test(value));
  if (!input || ![input.projectId, input.cardId, input.mutationId].every((value) => typeof value === 'string' && uuid.test(value)) ||
    !Number.isSafeInteger(input.expectedRevision) || input.expectedRevision < 0 ||
    !validText(input.planningArea, 80) || !validText(input.nextStep, 240)) throw new Error('Invalid team card planning command.');
  const dated = input.plannedDueDate !== undefined || input.expectedPlannedDueDate !== undefined;
  const date = (v: unknown) => v === null || (typeof v === 'string' && validCalendarDate(v));
  if (dated && (!date(input.plannedDueDate) || !date(input.expectedPlannedDueDate)))
    throw Error('Invalid team card date.');
  return store.db.transaction(() => {
    const actor = requireTeamProjectCapability(store.db, input.credential, input.projectId, 'manage_task');
    checkPlanningActor(input, actor, dated);
    if (actor.role !== 'owner' && actor.role !== 'admin')
      throw new Error('Only a project owner or admin may apply card planning directly.');
    const planningArea = input.planningArea?.trim() || null;
    const nextStep = input.nextStep?.trim() || null;
    const schedule = dated ? { plannedDueDate: input.plannedDueDate } : {};
    const payload = JSON.stringify({ planningArea, nextStep, ...schedule, expectedPlannedDueDate: input.expectedPlannedDueDate });
    const previous = store.db.prepare(`SELECT actor_id, project_id, card_id, command, payload_json, base_revision, committed_revision
      FROM team_card_commands WHERE workspace_id = ? AND mutation_id = ?`)
      .get(actor.workspaceId, input.mutationId) as { actor_id: string; project_id: string; card_id: string;
        command: string; payload_json: string; base_revision: number; committed_revision: number } | undefined;
    if (previous) {
      if (previous.actor_id !== actor.id || previous.project_id !== input.projectId || previous.card_id !== input.cardId ||
        previous.command !== 'set_planning' || previous.payload_json !== payload || previous.base_revision !== input.expectedRevision)
        throw new Error('Mutation ID was already used for another card planning action.');
      return { cardId: input.cardId, revision: previous.committed_revision, planningArea, nextStep, ...schedule, repeated: true };
    }
    const card = store.card(input.cardId);
    if (card.projectId !== input.projectId || card.archivedAt) throw new Error('Team card is unavailable.');
    assertCardPlanningIdle(store.db, card.id);
    const current = store.db.prepare('SELECT content_revision FROM cards WHERE id = ?').get(card.id) as { content_revision: number };
    if (current.content_revision !== input.expectedRevision) throw new Error('Card changed. Reload before applying this team action.');
    if (dated) {
      // Scheduling alone does not advance the general content revision on older hosts.
      if ((card.plannedDueDate ?? null) !== input.expectedPlannedDueDate)
        throw Error('Card changed. Reload before applying this team action.');
      if ([card.planningArea, card.nextStep, planningArea, nextStep].some(value =>
        value && (value === '[Sensitive planning text hidden]' || suspiciousTeamPlanText(value))))
        throw Error('Invalid team card planning content.');
    }
    const saved = store.updateCard({ id: card.id, planningArea, nextStep, ...schedule });
    // Invalidate pending proposals on a date-only edit. The content trigger already
    // advances the revision when the same command also modifies the text.
    if (dated && input.plannedDueDate !== input.expectedPlannedDueDate)
      store.db.prepare('UPDATE cards SET content_revision=content_revision+1 WHERE id=? AND content_revision=?')
        .run(card.id, input.expectedRevision);
    const after = store.db.prepare('SELECT content_revision FROM cards WHERE id = ?').get(card.id) as { content_revision: number };
    store.db.prepare(`INSERT INTO team_card_commands (workspace_id, mutation_id, actor_id, project_id, card_id,
      command, payload_json, base_revision, committed_revision, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(actor.workspaceId, input.mutationId, actor.id, input.projectId, card.id, 'set_planning', payload,
        current.content_revision, after.content_revision, new Date().toISOString());
    return { cardId: card.id, revision: after.content_revision, planningArea: saved.planningArea ?? null, ...schedule,
      nextStep: saved.nextStep ?? null, repeated: false };
  }).immediate();
}

/** A revisioned business command. Free-form collaborative text uses a separate document path. */
export function setTeamCardPriority(store: StudioStore, input: {
  credential: string; projectId: string; cardId: string; priority: CardPriority;
  expectedRevision: number; mutationId: string;
} & PlanningActor): { cardId: string; revision: number; priority: CardPriority; repeated: boolean } {
  if (!input || typeof input.mutationId !== 'string' || !/^[0-9a-f-]{36}$/i.test(input.mutationId) ||
    !Number.isSafeInteger(input.expectedRevision) || input.expectedRevision < 0) throw new Error('Invalid team card command.');
  return store.db.transaction(() => {
    const actor = requireTeamProjectCapability(store.db, input.credential, input.projectId, 'manage_task');
    checkPlanningActor(input, actor);
    const payload = JSON.stringify({ priority: input.priority });
    const previous = store.db.prepare(`SELECT actor_id, project_id, card_id, command, payload_json, base_revision, committed_revision
      FROM team_card_commands WHERE workspace_id = ? AND mutation_id = ?`)
      .get(actor.workspaceId, input.mutationId) as { actor_id: string; project_id: string; card_id: string;
        command: string; payload_json: string; base_revision: number; committed_revision: number } | undefined;
    if (previous) {
      if (previous.actor_id !== actor.id || previous.project_id !== input.projectId || previous.card_id !== input.cardId ||
        previous.command !== 'set_priority' || previous.payload_json !== payload || previous.base_revision !== input.expectedRevision)
        throw new Error('Mutation ID was already used for another action.');
      return { cardId: input.cardId, revision: previous.committed_revision, priority: input.priority, repeated: true };
    }
    const card = store.card(input.cardId);
    if (card.projectId !== input.projectId || card.archivedAt) throw new Error('Team card is unavailable.');
    assertCardPlanningIdle(store.db, card.id);
    const current = store.db.prepare('SELECT content_revision FROM cards WHERE id = ?').get(card.id) as { content_revision: number };
    if (current.content_revision !== input.expectedRevision) throw new Error('Card changed. Reload before applying this team action.');
    store.updateCard({ id: card.id, priority: input.priority });
    const after = store.db.prepare('SELECT content_revision FROM cards WHERE id = ?').get(card.id) as { content_revision: number };
    store.db.prepare(`INSERT INTO team_card_commands (workspace_id, mutation_id, actor_id, project_id, card_id,
      command, payload_json, base_revision, committed_revision, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(actor.workspaceId, input.mutationId, actor.id, input.projectId, card.id, 'set_priority', payload,
        current.content_revision, after.content_revision, new Date().toISOString());
    return { cardId: card.id, revision: after.content_revision, priority: input.priority, repeated: false };
  }).immediate();
}

/** Assign a human team member; agent selection and run ownership remain separate. */
export function assignTeamCard(store: StudioStore, input: {
  credential: string; projectId: string; cardId: string; assigneeMemberId: string | null;
  expectedRevision: number; mutationId: string;
}): { cardId: string; assigneeMemberId: string | null; revision: number; repeated: boolean } {
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
  if (!input || ![input.projectId, input.cardId, input.mutationId].every((value) => typeof value === 'string' && uuid.test(value)) ||
    (input.assigneeMemberId !== null && (typeof input.assigneeMemberId !== 'string' || !uuid.test(input.assigneeMemberId))) ||
    !Number.isSafeInteger(input.expectedRevision) || input.expectedRevision < 0) throw new Error('Invalid team card assignment.');
  return store.db.transaction(() => {
    const actor = requireTeamProjectCapability(store.db, input.credential, input.projectId, 'manage_task');
    const payload = JSON.stringify({ assigneeMemberId: input.assigneeMemberId });
    const previous = store.db.prepare(`SELECT actor_id, project_id, card_id, command, payload_json, base_revision, committed_revision
      FROM team_card_commands WHERE workspace_id = ? AND mutation_id = ?`)
      .get(actor.workspaceId, input.mutationId) as { actor_id: string; project_id: string; card_id: string;
        command: string; payload_json: string; base_revision: number; committed_revision: number } | undefined;
    if (previous) {
      if (previous.actor_id !== actor.id || previous.project_id !== input.projectId || previous.card_id !== input.cardId ||
        previous.command !== 'assign_member' || previous.payload_json !== payload || previous.base_revision !== input.expectedRevision)
        throw new Error('Mutation ID was already used for another card assignment.');
      return { cardId: input.cardId, assigneeMemberId: input.assigneeMemberId,
        revision: previous.committed_revision, repeated: true };
    }
    const card = store.card(input.cardId);
    if (card.projectId !== input.projectId || card.archivedAt) throw new Error('Team card is unavailable.');
    assertNoTeamMemberRun(store.db, card.id);
    if (cardSessionOccupied(store.db, card.id))
      throw new Error('Team card has an active agent run. Finish it before assigning a member.');
    const current = store.db.prepare('SELECT content_revision FROM cards WHERE id = ?').get(card.id) as { content_revision: number };
    if (current.content_revision !== input.expectedRevision) throw new Error('Card changed. Reload before applying this team action.');
    if (input.assigneeMemberId !== null &&
      !teamMemberHasProjectCapability(store.db, input.assigneeMemberId, input.projectId, 'read'))
      throw new Error('Assignee is unavailable or cannot access this project.');
    if (card.assigneeMemberId === input.assigneeMemberId)
      throw new Error('Team card already has this assignee.');
    const stamp = new Date().toISOString();
    store.db.prepare('UPDATE cards SET assignee_member_id = ?, content_revision = content_revision + 1, updated_at = ? WHERE id = ?')
      .run(input.assigneeMemberId, stamp, card.id);
    const revision = current.content_revision + 1;
    store.db.prepare(`INSERT INTO team_card_commands (workspace_id, mutation_id, actor_id, project_id, card_id,
      command, payload_json, base_revision, committed_revision, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(actor.workspaceId, input.mutationId, actor.id, input.projectId, card.id, 'assign_member', payload,
        current.content_revision, revision, stamp);
    return { cardId: card.id, assigneeMemberId: input.assigneeMemberId, revision, repeated: false };
  }).immediate();
}

export function teamAgentLaunch(db: Database.Database, workspaceId: string, mutationId: string): TeamAgentLaunch | null {
  const row = db.prepare(`SELECT state, agent_id AS agentId, session_id AS sessionId FROM team_agent_launches
    WHERE workspace_id = ? AND mutation_id = ?`).get(workspaceId, mutationId) as TeamAgentLaunch | undefined;
  return row ?? null;
}

/** Once claimed, an uncertain launch stays visible and is never replayed on retry or restart. */
export function claimTeamAgentLaunch(db: Database.Database, workspaceId: string, mutationId: string): boolean {
  return db.prepare("UPDATE team_agent_launches SET state = 'dispatching' WHERE workspace_id = ? AND mutation_id = ? AND state = 'pending'")
    .run(workspaceId, mutationId).changes === 1;
}

export function finishTeamAgentLaunch(db: Database.Database, workspaceId: string, mutationId: string,
  sessionId: string | null): void {
  const changed = db.prepare(`UPDATE team_agent_launches SET state = ?, session_id = ?
    WHERE workspace_id = ? AND mutation_id = ? AND state = 'dispatching'`)
    .run(sessionId ? 'started' : 'failed', sessionId, workspaceId, mutationId);
  if (changed.changes !== 1) throw new Error('Team agent launch is no longer dispatching.');
}

/** Whether an agent works on this card or its route still goes on. The queue works on other cards meanwhile, so the rest of the board stays usable. */
function cardInWork(store: StudioStore, card: { id: string; projectId: string }): boolean {
  if (cardSessionOccupied(store.db, card.id)) return true;
  const flows = store.db.prepare("SELECT id FROM workflows WHERE project_id = ? AND state IN ('running', 'paused') AND card_ids_json LIKE ?")
    .pluck().all(card.projectId, `%"${card.id}"%`) as string[];
  return flows.map(id => store.workflow(id)).some(flow => !waitsForALook(flow) && !(flow.state === 'paused' && flow.queueHold));
}

/** Both authorized move paths share the board and revision checks. This step never starts an agent. */
function moveTeamCardPosition(store: StudioStore, cardId: string, columnId: string, expectedRevision: number, approval?: { runId: string | null }): number {
  const card = store.card(cardId);
  const current = store.db.prepare('SELECT content_revision FROM cards WHERE id = ?').get(card.id) as { content_revision: number };
  if (current.content_revision !== expectedRevision) throw new Error('Card changed. Reload before applying this team action.');
  if (cardInWork(store, card)) throw new Error('Team card is active. Pause the queue and finish its run before moving it.');
  if (card.columnId === columnId) throw new Error('Team card is already in this column.');
  inTeamWords(() => store.moveCard({ id: card.id, columnId, ...(approval && { approval: { cardUpdatedAt: card.updatedAt, sessionId: approval.runId } }) }));
  if (store.db.prepare('UPDATE cards SET content_revision = content_revision + 1 WHERE id = ? AND column_id = ? AND content_revision = ?')
    .run(card.id, columnId, expectedRevision).changes !== 1) throw new Error('Card changed. Reload before applying this team action.');
  return expectedRevision + 1;
}

const validApproval = (value: unknown): value is { runId: string | null } => {
  const run = (value as { runId?: unknown } | null)?.runId;
  return run === null || typeof run === 'string' && run.length <= 100;
};

export function moveTeamCard(store: StudioStore, input: {
  credential: string; projectId: string; cardId: string; columnId: string;
  expectedRevision: number; mutationId: string; agentStarterAvailable?: boolean; expectedAutoStart?: boolean;
  /** Says yes to the last run that was seen, where a column wants an approval. */
  approval?: { runId: string | null };
}): { cardId: string; columnId: string; revision: number; repeated: boolean; agentLaunch: TeamAgentLaunch | null } {
  if (!input || typeof input.columnId !== 'string' || !input.columnId ||
    typeof input.mutationId !== 'string' || !/^[0-9a-f-]{36}$/i.test(input.mutationId) ||
    !Number.isSafeInteger(input.expectedRevision) || input.expectedRevision < 0 ||
    (input.approval !== undefined && !validApproval(input.approval))) throw new Error('Invalid team card command.');
  const approval = input.approval && { runId: input.approval.runId };
  return store.db.transaction(() => {
    const actor = requireTeamProjectCapability(store.db, input.credential, input.projectId, 'manage_task');
    const payload = JSON.stringify({ columnId: input.columnId, expectedAutoStart: input.expectedAutoStart, approval });
    const previous = store.db.prepare(`SELECT actor_id, project_id, card_id, command, payload_json, committed_revision
      FROM team_card_commands WHERE workspace_id = ? AND mutation_id = ?`)
      .get(actor.workspaceId, input.mutationId) as { actor_id: string; project_id: string; card_id: string;
        command: string; payload_json: string; committed_revision: number } | undefined;
    if (previous) {
      if (previous.actor_id !== actor.id || previous.project_id !== input.projectId || previous.card_id !== input.cardId ||
        previous.command !== 'move_card' || previous.payload_json !== payload) throw new Error('Mutation ID was already used for another action.');
      return { cardId: input.cardId, columnId: input.columnId, revision: previous.committed_revision,
        repeated: true, agentLaunch: teamAgentLaunch(store.db, actor.workspaceId, input.mutationId) };
    }
    const card = store.card(input.cardId);
    if (card.projectId !== input.projectId || card.archivedAt) throw new Error('Team card is unavailable.');
    const column = store.column(input.columnId);
    if (column.projectId !== input.projectId) throw new Error('Team column is unavailable.');
    if (input.expectedAutoStart !== undefined && input.expectedAutoStart !== column.autoStart)
      throw new Error('Card changed. Reload before applying this team action.');
    assertNoTeamMemberRun(store.db, card.id);
    // A reference only changes its place. An automatic column cannot start it.
    const starting = column.autoStart && !isCardReference(store.db, card.id);
    if (starting) {
      requireTeamProjectCapability(store.db, input.credential, input.projectId, 'start_agent');
      if (!column.agentId || !input.agentStarterAvailable) throw new Error('Team agent worker is unavailable.');
    }
    if (queueTakesFrom(store.projectQueue(input.projectId).state, column) && !isCardReference(store.db, card.id)) requireTeamProjectCapability(store.db, input.credential, input.projectId, 'start_agent');
    const agentId = starting && column.agentId ? hostAgentForEntry(store.db, input.projectId, card.id, column.agentId) : null;
    const after = moveTeamCardPosition(store, card.id, column.id, input.expectedRevision, approval);
    store.db.prepare(`INSERT INTO team_card_commands (workspace_id, mutation_id, actor_id, project_id, card_id,
      command, payload_json, base_revision, committed_revision, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(actor.workspaceId, input.mutationId, actor.id, input.projectId, card.id, 'move_card', payload,
        input.expectedRevision, after, new Date().toISOString());
    if (agentId) store.db.prepare(`INSERT INTO team_agent_launches
      (workspace_id, mutation_id, project_id, card_id, agent_id, state, created_at) VALUES (?, ?, ?, ?, ?, 'pending', ?)`)
      .run(actor.workspaceId, input.mutationId, input.projectId, card.id, agentId, new Date().toISOString());
    return { cardId: card.id, columnId: column.id, revision: after,
      repeated: false, agentLaunch: teamAgentLaunch(store.db, actor.workspaceId, input.mutationId) };
  }).immediate();
}

export function createTeamWorkspace(db: Database.Database, input: { workspaceName: string; projectId: string; ownerName: string }): {
  workspaceId: string; owner: TeamMember; credential: string;
} {
  if (!input || typeof input.projectId !== 'string' || !input.projectId) throw new Error('Project is required.');
  const workspaceName = name(input.workspaceName);
  const ownerName = name(input.ownerName);
  const workspaceId = randomUUID();
  const ownerId = randomUUID();
  const credential = secret();
  const createdAt = new Date().toISOString();
  db.transaction(() => {
    const project = db.prepare('SELECT id FROM projects WHERE id = ?').get(input.projectId);
    if (!project) throw new Error('Project is unavailable.');
    requireShareableBoardReviews(db,input.projectId);
    db.prepare('INSERT INTO team_workspaces (id, name, created_at) VALUES (?, ?, ?)').run(workspaceId, workspaceName, createdAt);
    db.prepare("INSERT INTO team_members (id, workspace_id, display_name, role, credential_hash, created_at) VALUES (?, ?, ?, 'owner', ?, ?)")
      .run(ownerId, workspaceId, ownerName, hash(credential), createdAt);
    db.prepare('INSERT INTO team_projects (project_id, workspace_id, added_at) VALUES (?, ?, ?)')
      .run(input.projectId, workspaceId, createdAt);
  }).immediate();
  return { workspaceId, owner: { id: ownerId, workspaceId, displayName: ownerName, role: 'owner', revokedAt: null }, credential };
}

export function authenticateTeamMember(db: Database.Database, credential: string): TeamMember {
  if (!validSecret(credential)) throw new Error('Team credential is unavailable.');
  const row = db.prepare('SELECT * FROM team_members WHERE credential_hash = ?')
    .get(hash(credential)) as (MemberRow & { hosted_account_id?: string | null }) | undefined;
  if (!row || row.revoked_at) throw new Error('Team credential is unavailable.');
  if (!hostedAccountAvailable(db, row.hosted_account_id)) {
    throw new Error('Team credential is unavailable.');
  }
  return member(row);
}

/** Local members have no hosted account; bound members lose every project capability when disabled. */
function hostedAccountAvailable(db: Database.Database, accountId: string | null | undefined): boolean {
  return !accountId || Boolean(db.prepare('SELECT 1 FROM hosted_accounts WHERE id = ? AND disabled_at IS NULL').get(accountId));
}

function allowed(role: TeamRole, capability: TeamCapability): boolean {
  if (role === 'owner' || READS.includes(capability)) return true;
  if (role === 'admin') return ['edit', 'edit_draft', 'propose_plan', 'accept_plan', 'manage_task', 'start_agent', 'share_result'].includes(capability);
  if (role === 'editor') return ['edit', 'edit_draft', 'propose_plan'].includes(capability);
  // Developers can ask an admin to accept a draft, but cannot accept it themselves.
  return role === 'developer' && ['edit_draft', 'propose_plan'].includes(capability);
}

/** The current rights of one member in one project. Every check goes through here. */
function permits(db: Database.Database, actor: Pick<TeamMember, 'id' | 'workspaceId' | 'role'>, projectId: string,
  capability: TeamCapability, finishing = false): boolean {
  if (!db.prepare('SELECT 1 FROM team_projects WHERE project_id = ? AND workspace_id = ?').get(projectId, actor.workspaceId)) return false;
  if (actor.role === 'owner') return true;
  const access = db.prepare('SELECT access FROM team_project_permissions WHERE project_id = ? AND member_id = ?')
    .pluck().get(projectId, actor.id) ??
    db.prepare('SELECT access FROM team_project_defaults WHERE project_id = ?').pluck().get(projectId) ?? 'edit';
  if (access !== 'edit' && !(access === 'read' && READS.includes(capability))) return false;
  const withheld = CODE.includes(capability) && codeAccess(db, actor.id);
  if (withheld && !(withheld === 'paused' && finishing)) return false;
  if (capability === 'share_result' && actor.role === 'viewer') return false;
  return allowed(actor.role, capability) || storeGrant(db, projectId, actor.id, capability);
}

export function requireTeamProjectCapability(db: Database.Database, credential: string, projectId: string,
  capability: TeamCapability, finishing = false): TeamMember {
  if (!CAPABILITIES.includes(capability)) throw new Error('Invalid team capability.');
  const actor = authenticateTeamMember(db, credential);
  if (!permits(db, actor, projectId, capability, finishing)) throw new Error('Team member is not permitted for this project action.');
  return actor;
}

function storeGrant(db: Database.Database, projectId: string, memberId: string, capability: TeamCapability): boolean {
  return Boolean(db.prepare('SELECT 1 FROM team_project_capability_grants WHERE project_id = ? AND member_id = ? AND capability = ?')
    .get(projectId, memberId, capability));
}

/** Rechecks a requester's current rights without retaining their plaintext credential. */
export function teamMemberHasProjectCapability(db: Database.Database, memberId: string, projectId: string,
  capability: TeamCapability): boolean {
  const row = db.prepare('SELECT * FROM team_members WHERE id = ?')
    .get(memberId) as (MemberRow & { hosted_account_id?: string | null }) | undefined;
  return !!row && !row.revoked_at && hostedAccountAvailable(db, row.hosted_account_id) &&
    permits(db, { id: row.id, workspaceId: row.workspace_id, role: row.role }, projectId, capability);
}

/** Only active members who can read this project are visible to its participants. */
export function listTeamProjectMembers(db: Database.Database, credential: string, projectId: string): TeamProjectMember[] {
  const actor = requireTeamProjectCapability(db, credential, projectId, 'read');
  const projectDefault = db.prepare('SELECT access FROM team_project_defaults WHERE project_id = ?')
    .get(projectId) as { access: 'none' | 'read' | 'edit' } | undefined;
  const rows = db.prepare(`SELECT member.*, permission.access, code.state AS code_state,
      profile.revision AS profile_revision, profile.picture IS NOT NULL AS has_picture,
      colors.color_key, COALESCE(colors.revision, 0) AS color_revision
    FROM team_members member
    LEFT JOIN team_project_permissions permission ON permission.project_id = ? AND permission.member_id = member.id
    LEFT JOIN team_project_member_colors colors ON colors.project_id = ? AND colors.member_id = member.id
    LEFT JOIN team_member_profiles profile ON profile.member_id = member.id
    LEFT JOIN team_member_code_access code ON code.member_id = member.id
    WHERE member.workspace_id = ? AND member.revoked_at IS NULL
    ORDER BY member.display_name COLLATE NOCASE, member.id LIMIT 501`)
    .all(projectId, projectId, actor.workspaceId) as Array<MemberRow & { role_revision: number;
      color_key: string | null; color_revision: number; profile_revision: number | null; has_picture: number;
      hosted_account_id?: string | null; access: 'none' | 'read' | 'edit' | null;
      code_state: 'planning' | 'paused' | null }>;
  if (rows.length > 500) throw new Error('Project member roster is too large.');
  type ChangeRow = { card_id: string; changed_at: string; title: string | null };
  const commandChange = db.prepare(`SELECT command.card_id, command.created_at AS changed_at, card.title
    FROM team_card_commands command
    LEFT JOIN cards card ON card.id = command.card_id AND card.project_id = command.project_id AND card.archived_at IS NULL
    WHERE command.project_id = ? AND command.actor_id = ? AND command.committed_revision > command.base_revision
    ORDER BY command.created_at DESC, command.card_id DESC LIMIT 1`);
  const creationChange = db.prepare(`SELECT creation.card_id, creation.created_at AS changed_at, card.title
    FROM team_card_creations creation
    LEFT JOIN cards card ON card.id = creation.card_id AND card.project_id = creation.project_id AND card.archived_at IS NULL
    WHERE creation.project_id = ? AND creation.actor_id = ?
    ORDER BY creation.created_at DESC, creation.card_id DESC LIMIT 1`);
  const draftChange = db.prepare(`SELECT draft.card_id, draft.applied_at AS changed_at, card.title
    FROM team_card_draft_mutations draft
    LEFT JOIN cards card ON card.id = draft.card_id AND card.project_id = draft.project_id AND card.archived_at IS NULL
    WHERE draft.project_id = ? AND draft.actor_id = ? AND draft.changed = 1
    ORDER BY draft.applied_at DESC, draft.card_id DESC LIMIT 1`);
  const grantRows = db.prepare(`SELECT member_id, capability FROM team_project_capability_grants WHERE project_id = ?`)
    .all(projectId) as Array<{ member_id: string; capability: TeamCapability }>;
  const grants = new Set(grantRows.map((row) => `${row.member_id}:${row.capability}`));
  const providers = memberProviders(db, projectId);
  return rows.flatMap((row) => {
    if (!hostedAccountAvailable(db, row.hosted_account_id)) return [];
    const access = row.role === 'owner' ? 'edit' : row.access ?? projectDefault?.access ?? 'edit';
    if (access === 'none') return [];
    const can = (capability: TeamCapability) => access === 'edit' && !(row.code_state && CODE.includes(capability)) &&
      (allowed(row.role, capability) || grants.has(`${row.id}:${capability}`));
    const canEditDraft = can('edit_draft');
    const canManageTask = can('manage_task');
    const canStartAgent = can('start_agent');
    const canWrite = CAPABILITIES.some((capability) => !READS.includes(capability) && can(capability));
    const lastChange = [commandChange, creationChange, draftChange]
      .map((statement) => statement.get(projectId, row.id) as ChangeRow | undefined)
      .filter((change): change is ChangeRow => Boolean(change?.changed_at))
      .sort((a, b) => b.changed_at.localeCompare(a.changed_at) || b.card_id.localeCompare(a.card_id))[0];
    return [{ id: row.id, displayName: memberLabel(row), role: row.role, roleRevision: row.role_revision,
      ...(row.code_state === 'planning' ? { planningOnly: true as const } : {}),
      ...(row.code_state === 'paused' && (actor.role === 'owner' || actor.id === row.id) ? { codePaused: true as const } : {}),
      ...(row.profile_revision ? { profileRevision: row.profile_revision, hasProfilePicture: Boolean(row.has_picture) } : {}),
      projectAccess: canWrite ? 'edit' as const : 'read' as const,
      canEditDraft, canManageTask, canStartAgent,
      ...(actor.role === 'owner' ? { canShareResult: row.role !== 'viewer' && can('share_result') } : {}),
      providers: providers.get(row.id) ?? [], ...(actor.id === row.id && providersHidden(db, row.id) ? { providersHidden: true as const } : {}),
      colorKey: memberColor(row.id, row.color_key), colorRevision: row.color_revision,
      lastCardChangeAt: lastChange?.changed_at ?? null,
      lastCardChangeCard: lastChange?.title ? { id: lastChange.card_id, title: sharedTeamTitle(lastChange.title) } : null }];
  });
}

/** A member may choose their own identifying color; only the owner may set another member's color. */
export function changeTeamMemberColor(db: Database.Database, input: {
  credential: string; projectId: string; memberId: string; colorKey: TeamMemberColor;
  expectedRevision: number; mutationId: string;
}): { memberId: string; colorKey: TeamMemberColor; revision: number; repeated: boolean } {
  if (!input || typeof input.projectId !== 'string' || !/^[0-9a-f-]{36}$/i.test(input.projectId) ||
    typeof input.memberId !== 'string' || !/^[0-9a-f-]{36}$/i.test(input.memberId) ||
    !TEAM_MEMBER_COLORS.includes(input.colorKey) ||
    !Number.isSafeInteger(input.expectedRevision) || input.expectedRevision < 0 ||
    typeof input.mutationId !== 'string' || !/^[0-9a-f-]{36}$/i.test(input.mutationId))
    throw new Error('Invalid team member color change.');
  return db.transaction(() => {
    const actor = requireTeamProjectCapability(db, input.credential, input.projectId, 'read');
    if (actor.id !== input.memberId && actor.role !== 'owner')
      throw new Error('Team member is not permitted to change this color.');
    const previous = db.prepare(`SELECT actor_id, project_id, member_id, color_key, base_revision, committed_revision
      FROM team_member_color_commands WHERE workspace_id = ? AND mutation_id = ?`)
      .get(actor.workspaceId, input.mutationId) as { actor_id: string; project_id: string; member_id: string; color_key: TeamMemberColor;
        base_revision: number; committed_revision: number } | undefined;
    if (previous) {
      if (previous.actor_id !== actor.id || previous.project_id !== input.projectId || previous.member_id !== input.memberId ||
        previous.color_key !== input.colorKey || previous.base_revision !== input.expectedRevision)
        throw new Error('Mutation ID was already used for another action.');
      return { memberId: input.memberId, colorKey: input.colorKey, revision: previous.committed_revision, repeated: true };
    }
    if (!listTeamProjectMembers(db, input.credential, input.projectId).some((item) => item.id === input.memberId))
      throw new Error('Team member is unavailable for a color change.');
    const target = db.prepare(`SELECT color_key, revision FROM team_project_member_colors
      WHERE project_id = ? AND member_id = ?`).get(input.projectId, input.memberId) as
      { color_key: string; revision: number } | undefined;
    const currentRevision = target?.revision ?? 0;
    if (currentRevision !== input.expectedRevision)
      throw new Error('Team member color changed. Reload before applying this team action.');
    if (memberColor(input.memberId, target?.color_key) === input.colorKey)
      throw new Error('Team member already has this color.');
    const revision = currentRevision + 1;
    db.prepare(`INSERT INTO team_project_member_colors (project_id, member_id, color_key, revision)
      VALUES (?, ?, ?, ?) ON CONFLICT(project_id, member_id) DO UPDATE SET
      color_key = excluded.color_key, revision = excluded.revision`)
      .run(input.projectId, input.memberId, input.colorKey, revision);
    db.prepare(`INSERT INTO team_member_color_commands
      (workspace_id, mutation_id, actor_id, project_id, member_id, color_key, base_revision, committed_revision, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(actor.workspaceId, input.mutationId, actor.id, input.projectId, input.memberId, input.colorKey,
        currentRevision, revision, new Date().toISOString());
    return { memberId: input.memberId, colorKey: input.colorKey, revision, repeated: false };
  }).immediate();
}

/** A role change is a separate owner action; old explicit grants cannot survive a demotion. */
export function changeTeamMemberRole(db: Database.Database, input: {
  credential: string; memberId: string; role: AssignableTeamRole;
  expectedRevision: number; mutationId: string;
}): { memberId: string; role: AssignableTeamRole; revision: number; repeated: boolean } {
  if (!input || typeof input.memberId !== 'string' || !/^[0-9a-f-]{36}$/i.test(input.memberId) ||
    !['admin', 'editor', 'developer', 'planner', 'viewer'].includes(input.role) ||
    !Number.isSafeInteger(input.expectedRevision) || input.expectedRevision < 0 ||
    typeof input.mutationId !== 'string' || !/^[0-9a-f-]{36}$/i.test(input.mutationId)) {
    throw new Error('Invalid team role change.');
  }
  return db.transaction(() => {
    const actor = authenticateTeamMember(db, input.credential);
    if (actor.role !== 'owner') throw new Error('Team member is not permitted to change roles.');
    const planning = input.role === 'planner';
    const role = input.role === 'planner' ? 'developer' : input.role;
    const previous = db.prepare(`SELECT actor_id, member_id, base_revision, committed_revision,
        CASE WHEN planner.mutation_id IS NULL THEN role ELSE 'planner' END AS role
      FROM team_member_role_commands LEFT JOIN team_planning_role_commands planner USING(workspace_id, mutation_id)
      WHERE workspace_id = ? AND mutation_id = ?`)
      .get(actor.workspaceId, input.mutationId) as { actor_id: string; member_id: string;
        role: AssignableTeamRole; base_revision: number; committed_revision: number } | undefined;
    if (previous) {
      if (previous.actor_id !== actor.id || previous.member_id !== input.memberId || previous.role !== input.role ||
        previous.base_revision !== input.expectedRevision) {
        throw new Error('Mutation ID was already used for another action.');
      }
      return { memberId: input.memberId, role: input.role, revision: previous.committed_revision, repeated: true };
    }
    const target = db.prepare(`SELECT workspace_id, role, role_revision, revoked_at FROM team_members WHERE id = ?`)
      .get(input.memberId) as { workspace_id: string; role: TeamRole; role_revision: number;
        revoked_at: string | null } | undefined;
    if (!target || target.workspace_id !== actor.workspaceId || target.revoked_at ||
      input.memberId === actor.id || target.role === 'owner') {
      throw new Error('Team member is unavailable for a role change.');
    }
    if (target.role_revision !== input.expectedRevision) {
      throw new Error('Team member role changed. Reload before applying this team action.');
    }
    if (target.role === role && (codeAccess(db, input.memberId) === 'planning') === planning)
      throw new Error('Team member already has this role.');
    const revision = target.role_revision + 1;
    db.prepare('UPDATE team_members SET role = ?, role_revision = ? WHERE id = ?')
      .run(role, revision, input.memberId);
    db.prepare('DELETE FROM team_project_capability_grants WHERE member_id = ?').run(input.memberId);
    setPlanningOnly(db, input.memberId, planning);
    stopAfterAccessChange(db, input.memberId, actor.id);
    db.prepare(`INSERT INTO team_member_role_commands
      (workspace_id, mutation_id, actor_id, member_id, role, base_revision, committed_revision, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(actor.workspaceId, input.mutationId, actor.id, input.memberId, role,
        target.role_revision, revision, new Date().toISOString());
    if (planning) db.prepare('INSERT INTO team_planning_role_commands (workspace_id, mutation_id) VALUES (?, ?)')
      .run(actor.workspaceId, input.mutationId);
    return { memberId: input.memberId, role: input.role, revision, repeated: false };
  }).immediate();
}

/** The remote control changes one privilege only, against the roster state the owner actually saw. */
export function changeTeamAgentStart(db: Database.Database, credential: string, projectId: string,
  memberId: string, hosted: boolean, value: Record<string, unknown>): TeamAgentStartResult {
  const { grant, expectedRoleRevision, expectedCanStartAgent } = value;
  if (Object.keys(value).some((key) => !['grant', 'expectedRoleRevision', 'expectedCanStartAgent'].includes(key)) ||
    typeof grant !== 'boolean' || typeof expectedCanStartAgent !== 'boolean' || typeof expectedRoleRevision !== 'number' ||
    !Number.isSafeInteger(expectedRoleRevision) || expectedRoleRevision < 0) throw new Error('Invalid request body');
  return db.transaction(() => {
    const actor = requireTeamProjectCapability(db, credential, projectId, 'manage_members');
    if (actor.role !== 'owner') throw new Error('Team agent grant is not permitted.');
    const target = db.prepare(`SELECT role, role_revision, hosted_account_id FROM team_members
      WHERE id = ? AND workspace_id = ? AND revoked_at IS NULL`).get(memberId, actor.workspaceId) as
      { role: TeamRole; role_revision: number; hosted_account_id: string | null } | undefined;
    // Both eligible roles have edit_draft exactly when the effective project access is edit.
    if (!target || (target.role !== 'developer' && target.role !== 'editor') || (hosted && !target.hosted_account_id) ||
      !teamMemberHasProjectCapability(db, memberId, projectId, 'edit_draft') || (grant && codeAccess(db, memberId)))
      throw new Error('Team agent grant is not permitted.');
    if (target.role_revision !== expectedRoleRevision || storeGrant(db, projectId, memberId, 'start_agent') !== expectedCanStartAgent)
      throw new Error('Team agent permission changed. Reload before saving.');
    // The device still needs start_agent to cancel or report completion. A full
    // membership revocation remains a separate, immediate security action.
    if (!grant) {
      expireMemberReservations(db, new Date().toISOString());
      if (db.prepare(`SELECT 1 FROM team_member_runs WHERE project_id = ? AND actor_id = ?
        AND state IN ('reserved','dispatching','running') LIMIT 1`).get(projectId, memberId))
        throw new Error('Team agent start permission is locked while this member has an active run.');
    }
    setTeamCapabilityGrant(db, credential, projectId, memberId, 'start_agent', grant);
    return { memberId, canStartAgent: grant };
  }).immediate();
}

/** Only the owner can add or remove an extra project capability. Draft proposals remain separate. */
export function setTeamCapabilityGrant(db: Database.Database, ownerCredential: string, projectId: string,
  memberId: string, capability: TeamCapability, grant: boolean): void {
  if (!CAPABILITIES.includes(capability) || READS.includes(capability) || typeof grant !== 'boolean') throw new Error('Invalid capability grant.');
  const actor = requireTeamProjectCapability(db, ownerCredential, projectId, 'manage_members');
  if (actor.role !== 'owner') throw new Error('Only the owner can grant extra capabilities.');
  db.transaction(() => {
    const target = db.prepare('SELECT workspace_id, role, revoked_at FROM team_members WHERE id = ?')
      .get(memberId) as Pick<MemberRow, 'workspace_id' | 'role' | 'revoked_at'> | undefined;
    if (!target || target.workspace_id !== actor.workspaceId || target.revoked_at || target.role === 'owner' ||
      (capability === 'share_result' && target.role === 'viewer') ||
      (grant && CODE.includes(capability) && codeAccess(db, memberId))) {
      throw new Error('Team member is unavailable for a capability grant.');
    }
    if (grant) db.prepare('INSERT OR IGNORE INTO team_project_capability_grants (project_id, member_id, capability) VALUES (?, ?, ?)')
      .run(projectId, memberId, capability);
    else {
      const removed = db.prepare('DELETE FROM team_project_capability_grants WHERE project_id = ? AND member_id = ? AND capability = ?')
        .run(projectId, memberId, capability);
      if (removed.changes && capability === 'start_agent') stopAfterAccessChange(db, memberId, actor.id, projectId);
      if (removed.changes && (capability === 'start_agent' || capability === 'manage_task'))
        withdrawMemberReview(db, projectId, memberId, capability === 'manage_task');
    }
  }).immediate();
}

export function addTeamProject(db: Database.Database, actorCredential: string, projectId: string,
  privateByDefault = false): void {
  const actor = authenticateTeamMember(db, actorCredential);
  if (actor.role !== 'owner') throw new Error('Only a team owner can add a project.');
  db.transaction(() => {
    if (!db.prepare('SELECT 1 FROM projects WHERE id = ?').get(projectId)) throw new Error('Project is unavailable.');
    if (db.prepare('SELECT 1 FROM team_projects WHERE project_id = ?').get(projectId)) throw new Error('Project already belongs to a team.');
    requireShareableBoardReviews(db,projectId);
    db.prepare('INSERT INTO team_projects (project_id, workspace_id, added_at) VALUES (?, ?, ?)')
      .run(projectId, actor.workspaceId, new Date().toISOString());
    if (privateByDefault) db.prepare('INSERT INTO team_project_defaults (project_id, access) VALUES (?, ?)')
      .run(projectId, 'none');
    // A previous single-project invitation must not silently expand when a project is linked later.
    if (!privateByDefault) db.prepare(`INSERT INTO team_project_permissions (project_id, member_id, access)
      SELECT ?, i.accepted_member_id, 'none' FROM team_member_invites i JOIN team_invite_targets t ON t.invite_id = i.id
      WHERE i.workspace_id = ? AND i.accepted_member_id IS NOT NULL`).run(projectId, actor.workspaceId);
  }).immediate();
}

type AccessListener = (projectId: string, memberId: string) => void;
const projectAccessListeners = new WeakMap<Database.Database, Set<AccessListener>>();

/** Project access can change through the workspace API while a coordinator is already running. */
export function onTeamProjectAccessChange(db: Database.Database, listener: AccessListener): () => void {
  const listeners = projectAccessListeners.get(db) ?? new Set<AccessListener>();
  projectAccessListeners.set(db, listeners);
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** Use effective permissions. Removing an unused override or keeping an equivalent role is not a revocation. */
function stopAfterAccessChange(db: Database.Database, memberId: string, actorId: string, projectId?: string) {
  const runs = db.prepare(`SELECT * FROM team_member_runs WHERE actor_id=? AND (? IS NULL OR project_id=?)
    AND state IN ('reserved','dispatching','running')`)
    .all(memberId, projectId ?? null, projectId ?? null) as TeamMemberRunRow[];
  const now = new Date().toISOString();
  for (const row of runs) {
    if (teamMemberHasProjectCapability(db, memberId, row.project_id, 'start_agent')) continue;
    db.prepare('INSERT OR IGNORE INTO withdrawn_member_access(run_id) VALUES (?)').run(row.id);
    if (row.stop_requested_at) continue;
    if (row.state === 'reserved') {
      db.prepare("UPDATE team_member_runs SET state='cancelled',updated_at=? WHERE id=?").run(now, row.id);
      recordMemberRunEvent(db, row, 'cancelled', now, actorId);
    } else {
      db.prepare('UPDATE team_member_runs SET stop_requested_at=?,stop_requested_by=? WHERE id=?').run(now, actorId, row.id);
      recordMemberRunEvent(db, row, 'stop_requested', now, actorId);
    }
  }
}

/** A project override can change the project default but cannot exceed the member's team role. */
export function setTeamProjectAccess(db: Database.Database, actorCredential: string, projectId: string,
  memberId: string, access: 'none' | 'read' | 'edit' | null): void {
  if (access !== null && access !== 'none' && access !== 'read' && access !== 'edit') throw new Error('Invalid project access.');
  const actor = requireTeamProjectCapability(db, actorCredential, projectId, 'manage_members');
  db.transaction(() => {
    const target = db.prepare('SELECT id, workspace_id, role, revoked_at FROM team_members WHERE id = ?')
      .get(memberId) as Pick<MemberRow, 'id' | 'workspace_id' | 'role' | 'revoked_at'> | undefined;
    if (!target || target.workspace_id !== actor.workspaceId || target.revoked_at || target.role === 'owner') {
      throw new Error('Team member is unavailable for project access.');
    }
    if (target.role === 'viewer' && access === 'edit') throw new Error('Project access cannot exceed the team role.');
    if (access === null) {
      db.prepare('DELETE FROM team_project_permissions WHERE project_id = ? AND member_id = ?').run(projectId, memberId);
    } else {
      db.prepare(`INSERT INTO team_project_permissions (project_id, member_id, access) VALUES (?, ?, ?)
        ON CONFLICT(project_id, member_id) DO UPDATE SET access = excluded.access`).run(projectId, memberId, access);
    }
    if (!teamMemberHasProjectCapability(db, memberId, projectId, 'start_agent')) {
      stopAfterAccessChange(db, memberId, actor.id, projectId);
      withdrawMemberReview(db, projectId, memberId);
    }
  }).immediate();
  // A second change can restore access before the next request.
  for (const listener of projectAccessListeners.get(db) ?? []) listener(projectId, memberId);
}

export function createTeamMemberInvite(db: Database.Database, actorCredential: string, workspaceId: string,
  role: AssignableTeamRole, projectId?: string): { inviteId: string; secret: string; expiresAt: string } {
  if (!['admin', 'editor', 'developer', 'planner', 'viewer'].includes(role)) throw new Error('Invalid invited team role.');
  const actor = authenticateTeamMember(db, actorCredential);
  if (actor.workspaceId !== workspaceId || !allowed(actor.role, 'manage_members')) throw new Error('Team member cannot invite others.');
  const inviteId = randomUUID();
  const inviteSecret = secret();
  const createdAt = new Date().toISOString();
  const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1_000).toISOString();
  db.transaction(() => {
    const active = db.prepare(`SELECT COUNT(*) AS count FROM team_member_invites
      WHERE workspace_id = ? AND revoked_at IS NULL AND accepted_member_id IS NULL AND expires_at > ?`)
      .get(workspaceId, createdAt) as { count: number };
    if (active.count >= 20) throw new Error('Revoke an invitation before creating another.');
    if (projectId !== undefined && (typeof projectId !== 'string' || !projectId ||
      !db.prepare('SELECT 1 FROM team_projects WHERE project_id = ? AND workspace_id = ?').get(projectId, workspaceId)))
      throw new Error('Project is unavailable for this invitation.');
    // Older coordinators must never redeem a project-only code as a workspace-wide invitation,
    // or a planning-only code as a developer invitation.
    const planning = role === 'planner';
    const digest = hash((planning ? 'planning:' : projectId ? 'project:' : '') + inviteSecret);
    db.prepare('INSERT INTO team_member_invites (id, workspace_id, role, secret_hash, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run(inviteId, workspaceId, planning ? 'developer' : role, digest, createdAt, expiresAt);
    if (planning) db.prepare('INSERT INTO team_planning_invites (invite_id) VALUES (?)').run(inviteId);
    if (projectId) db.prepare('INSERT INTO team_invite_targets (invite_id, project_id) VALUES (?, ?)').run(inviteId, projectId);
  }).immediate();
  return { inviteId, secret: inviteSecret, expiresAt };
}

export function revokeTeamMemberInvite(db: Database.Database, actorCredential: string, inviteId: string): void {
  const actor = authenticateTeamMember(db, actorCredential);
  if (!allowed(actor.role, 'manage_members')) throw new Error('Team invitation revocation is not permitted.');
  const changed = db.prepare(`UPDATE team_member_invites SET revoked_at = ?
    WHERE id = ? AND workspace_id = ? AND accepted_member_id IS NULL AND revoked_at IS NULL`)
    .run(new Date().toISOString(), inviteId, actor.workspaceId);
  if (changed.changes !== 1) throw new Error('Team invitation is unavailable.');
}

/** Active invitation metadata only: neither the secret nor its hash leaves the coordinator. */
export function listActiveTeamMemberInvites(db: Database.Database, actorCredential: string): ActiveTeamInvitation[] {
  const actor = authenticateTeamMember(db, actorCredential);
  if (!allowed(actor.role, 'manage_members')) throw new Error('Team invitation listing is not permitted.');
  const invitations = db.prepare(`SELECT id, role, created_at AS createdAt, expires_at AS expiresAt, target.project_id AS projectId,
      planner.invite_id AS planner
    FROM team_member_invites LEFT JOIN team_invite_targets target ON target.invite_id = team_member_invites.id
    LEFT JOIN team_planning_invites planner ON planner.invite_id = team_member_invites.id
    WHERE workspace_id = ? AND revoked_at IS NULL AND accepted_member_id IS NULL AND expires_at > ?
    ORDER BY created_at DESC, id DESC LIMIT 20`).all(actor.workspaceId, new Date().toISOString()) as Array<ActiveTeamInvitation & { planner: string | null }>;
  return invitations.map(({ projectId, planner, ...item }) => ({ ...item, ...(projectId ? { projectId } : {}),
    ...(planner ? { planningOnly: true as const } : {}) }));
}

export function acceptTeamMemberInvite(db: Database.Database, inviteSecret: string, displayName: string): {
  member: TeamMember; credential: string;
} {
  const credential = secret();
  const member = claimTeamMemberInvite(db, { inviteSecret, displayName, credential, requestId: randomUUID() });
  return { member, credential };
}

function findTeamInvite(db: Database.Database, secret: unknown, now: string): InviteRow & { target: string | null; planner: string | null } {
  if (!validSecret(secret)) throw new Error('Team invitation is unavailable.');
  // Each form is accepted only with its own row, so a lost marker never widens a code.
  const invite = db.prepare(`SELECT i.*, t.project_id AS target, p.invite_id AS planner FROM team_member_invites i
    LEFT JOIN team_invite_targets t ON t.invite_id = i.id
    LEFT JOIN team_planning_invites p ON p.invite_id = i.id
    WHERE (p.invite_id IS NOT NULL AND i.secret_hash = ?)
      OR (p.invite_id IS NULL AND t.project_id IS NOT NULL AND i.secret_hash = ?)
      OR (p.invite_id IS NULL AND t.project_id IS NULL AND i.secret_hash = ?)`)
    .get(hash('planning:' + secret), hash('project:' + secret), hash(secret)) as
      (InviteRow & { target: string | null; planner: string | null }) | undefined;
  if (!invite || invite.revoked_at || invite.expires_at <= now) throw new Error('Team invitation is unavailable.');
  if (!invite.accepted_member_id && invite.target !== null && !db.prepare(
    'SELECT 1 FROM team_projects WHERE workspace_id = ? AND project_id = ?').get(invite.workspace_id, invite.target))
    throw new Error('Team invitation is unavailable.');
  return invite;
}

/** A valid unused code identifies its own workspace without claiming a membership. */
export function teamInviteWorkspaceId(db: Database.Database, secret: unknown): string {
  const invite = findTeamInvite(db, secret, new Date().toISOString());
  if (invite.accepted_member_id) throw new Error('Team invitation is unavailable.');
  return invite.workspace_id;
}

/** The client chooses and retains its credential before the network request, so an uncertain reply is retryable. */
export function claimTeamMemberInvite(db: Database.Database, input: {
  inviteSecret: string; displayName: string; credential: string; requestId: string;
}): TeamMember {
  if (!input || !validSecret(input.inviteSecret) || !validSecret(input.credential) ||
    typeof input.requestId !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(input.requestId)) {
    throw new Error('Team invitation is unavailable.');
  }
  const checkedName = name(input.displayName);
  const joinedAt = new Date().toISOString();
  return db.transaction(() => {
    const invite = findTeamInvite(db, input.inviteSecret, joinedAt);
    if (invite.accepted_member_id) {
      const existing = db.prepare('SELECT id, workspace_id, display_name, role, revoked_at, credential_hash FROM team_members WHERE id = ?')
        .get(invite.accepted_member_id) as (MemberRow & { credential_hash: string }) | undefined;
      if (invite.accepted_request_id !== input.requestId || !existing || existing.revoked_at ||
        existing.credential_hash !== hash(input.credential) ||
        (invite.accepted_name_hash ? invite.accepted_name_hash !== hash(checkedName) : existing.display_name !== checkedName)) {
        throw new Error('Team invitation is unavailable.');
      }
      return member(existing);
    }
    const memberId = randomUUID();
    const label = distinctLabel(db, invite.workspace_id, checkedName);
    db.prepare('INSERT INTO team_members (id, workspace_id, display_name, role, credential_hash, created_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run(memberId, invite.workspace_id, label, invite.role, hash(input.credential), joinedAt);
    if (invite.planner) setPlanningOnly(db, memberId, true);
    if (invite.target !== null) {
      db.prepare(`INSERT INTO team_project_permissions (project_id, member_id, access)
        SELECT project_id, ?, CASE WHEN project_id = ? THEN ? ELSE 'none' END
        FROM team_projects WHERE workspace_id = ?`)
        .run(memberId, invite.target, invite.role === 'viewer' ? 'read' : 'edit', invite.workspace_id);
    }
    db.prepare(`UPDATE team_member_invites SET accepted_member_id = ?, accepted_request_id = ?, accepted_name_hash = ?
      WHERE id = ? AND accepted_member_id IS NULL`).run(memberId, input.requestId, hash(checkedName), invite.id);
    return { id: memberId, workspaceId: invite.workspace_id, displayName: label, role: invite.role, revokedAt: null };
  }).immediate();
}

export function revokeTeamMember(db: Database.Database, actorCredential: string, memberId: string): void {
  const actor = authenticateTeamMember(db, actorCredential);
  // Everybody may leave. The owner stays, otherwise nobody could look after the team.
  if (actor.id === memberId ? actor.role === 'owner' : !allowed(actor.role, 'manage_members')) throw new Error('Team member cannot be removed.');
  db.transaction(() => {
    const changed = db.prepare("UPDATE team_members SET revoked_at = ? WHERE id = ? AND workspace_id = ? AND role != 'owner' AND revoked_at IS NULL")
      .run(new Date().toISOString(), memberId, actor.workspaceId);
    if (changed.changes !== 1) throw new Error('Team member is unavailable.');
    stopAfterAccessChange(db, memberId, actor.id);
  }).immediate();
}
