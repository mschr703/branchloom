import { isQueueRoute, isTodoColumn, type QueueRouteInput } from '../shared/queue-route';
import { cardSessionOccupied, occupiedSessions, pendingExits } from './local-session-occupancy';
import Database from 'better-sqlite3';
import { isMainThread } from 'node:worker_threads';
import { randomUUID } from 'node:crypto';
import { realpathSync, statSync } from 'node:fs';
import { dirname, isAbsolute, join } from 'node:path';
import type { AgentCapability, AgentCapabilityEvidence, AgentPreset, BulkCardAction, Card, CardAttachment, CardPriority, Column, ColumnEffort, ColumnTint, CommandShell, CommandTerminal, InterruptedSessionReview, MemoryNote, Project, ProjectOrganization, ProjectQueue, ProjectSnapshot, ProjectSort, QueueState, Session, SessionRawLog, SessionSearchHit, SessionState, TrelloImportPreview, TrelloImportResult, Workflow, WorkflowAgentSettings, WorkflowProposal, WorkflowState, WorkflowStep } from '../shared/types';
import { AGENT_ROLES, type AgentRole } from '../shared/types';
import { linkedIdsForBody, noteTitleKey, wikiLinkResolver } from '../shared/memory-links';
import { readUsageSessions } from './usage-sessions';
import type { UsageSessionPage } from '../shared/usage';
import { needsMissing } from '../shared/creations';
import { queueWorkflowIds } from '../shared/queue-cards';
import { cardLabels, cardPriority } from '../shared/card-metadata';
import { validCalendarDate, type CardScheduleEvent } from '../shared/card-schedule';
import { columnSettings } from '../shared/column-settings';
import { canOnlyRead } from '../shared/phase-rules';
import { routeQuestion } from './agent-questions';
import { normalizedWorkflowStep, workflowStepSettings } from '../shared/workflow-step-settings';
import { validateWorkflowProposal } from './workflow-proposal';
import { addStepCards } from './workflow-evidence';
import { installTeamWorkflowPlans } from './team-workflow-plan';
import { installWorkflowPlans, workflowPlanMember } from './workflow-plan';
import { installWorkflowRounds, latestWorkflowRound } from './workflow-round-ledger';
import { parseTrelloBoard } from './trello-import';
import { installSessionSearch, searchSessionTranscripts } from './session-search';
import { indexCardEdit, installProjectMemoryIndex } from './project-memory-index';
import { installProjectChatHistory } from './project-chat-history';
import { installCardTrash, linkedInProjectChat, trashSummary } from './card-trash';
import { installCardReferences, referenceIds } from './card-reference-lock';
import { installAdoptedCards, reopenAdopted } from './adopted-card';
import { installTakeBacks } from './taken-back';
import { installCardStateSources, stateSources } from './card-state-source';
import { installSessionRecovery } from './session-recovery';
import { installLaunchObservations, terminalExitPending } from './local-launch-observations';
import { installSessionFinalization } from './session-finalization';
import { installDirectAutoReview, reconcilePendingDirectAutoReviews } from './direct-auto-review';
import { cardRunGate, installActiveCardIndex, installParallelRuns, projectRunCapacity, runDependencyRows } from './parallel-runs';
import { deviceRunLimit, installDeviceRuns } from './device-runs';
import { installAgentRemoval, isRemovedAgent } from './agent-removal';
import { installKeepAwake } from './keep-awake';
import { installAnswerPauses } from './answer-pause';
import { installLimitWaits } from './usage-limit-wait';
import { installSessionProcesses } from './session-processes';
import { cardAgentChoices, earlierCardAgents, installCardAgentChoices } from './card-agent-choice';
import { installTeamCardAgents } from './team-card-agent';
import { installTeamProviders } from './team-providers';
import { installTeamCardBases } from './team-card-base';
import { cardWorkspaces, installCardWorkspaces } from './card-workspace';
import { installPhaseRules, phaseRuns, phaseWaits, projectPhaseRules, requirePhaseApproval, stepNeedsApproval } from './phase-rules';
import { queueMissingCode, queueMissingCodeText, type QueueMissingCode } from './queue-git-dependencies';
import { openQueueHolds, returnedQueueRuns } from './queue-holds';
import { hasCommit } from './queue-width';
import { installApiContracts } from './api-contract';
import { installRequirementConflicts } from './requirement-conflicts';
import { installTaskRevisions } from './task-revisions';
import { columnOrderRevision, installTeamColumnRevisions } from './team-board-column';
import { applyColumnPlan, installColumnLook } from './column-plan';
import { columnLook } from '../shared/column-plan';
import { deviceManagerEfforts } from '../shared/device-manager';
import { deleteProjectLabel, installProjectLabels, labelAssignment, projectLabelList, rememberLabels, saveProjectLabel } from './project-labels';
import type { ProjectLabelChange, ProjectLabelRemoval } from '../shared/project-labels';
import { matchedTrelloLabels, trelloLabelTargets } from './trello-labels';
import type { TrelloLabelNames } from '../shared/trello-labels';
import { installCardConversation } from './card-conversation';
import { installCardComponentChoices } from './card-component-choice';
import { installIntegrationQueue } from './integration-queue';
import { installManualRevisions } from './manual-revision';
import { installIntegrationEvidence, npmScriptApprovalHash } from './integration-evidence';
import { IDLE_QUEUE_RESTART_PAUSE_REASON, installQueueActivations } from './queue-activations';
import { currentDeadlineStop, type QueueDeadlineStop } from './queue-deadline-stop';
import { installQueueAutoQa } from './queue-auto-qa';
import { installProjectRunPause, projectRunPause } from './project-pause';
import { clearAgentCapabilityEvidence, installAgentCapabilities, listAgentCapabilityEvidence, recordAgentCapability } from './agent-capabilities';
import { installSessionEvidence } from './session-evidence';
import { installPredecessorCode } from './predecessor-code';
import { installRunHandoffs } from './run-handoff';
import { installProjectGoals } from './project-goal-store';
import { installRunProofs, proofCounts } from './run-proof';
import { finishedRunsByCard } from './finished-runs';
import { installCodexObservedEvents } from './codex-observed-events';
import { installQueueAgentReview, refusedReview, workedOn } from './queue-agent-review';
import { installBasisReceipts } from './worktree-basis-receipts';
import { parseProjectPackage, type ProjectPackage } from './project-package';
import { exportProjectWorkflows, importProjectWorkflows } from './project-workflows';
import { installAgentHandoffs } from './agent-handoff';
import { installAgentCardMetadata } from './agent-card-metadata';
import { installAgentBrowserPolicy } from './agent-browser-policy';
import { installAgentBrowserSteps } from './agent-browser-steps';
import { installCardPages } from './card-page';
import { installProjectAgentRights } from './project-agent-rights';
import { installClaudeCommands } from './claude-commands';
import { installRobloxStudio } from './roblox-studio';
import { installSetupHints } from './setup-hints';
import { devEnvironmentProfile, installDevEnvironments } from './dev-environment';
import { installDevAccounts } from './dev-account';
import { attachmentAvailable, canOpenAttachment, checkedAttachmentPath, MAX_CARD_ATTACHMENTS } from './card-attachments';
import { installWhiteboard } from './whiteboard';
import { installWhiteboardImages } from './whiteboard-images';
import { installTeamWhiteboard } from './team-whiteboard';
import { TEAM_SPLIT_SOURCES } from './team-idea-split';
import { installTeamTrelloIdeas } from './team-trello-ideas';
import { installTeamRunHandoff } from './team-run-handoff';
import { installTeamFollowStarts } from './team-follow-start';
import { installRunEvidence } from './team-run-evidence';
import { installTeamRunGate } from './team-run-gate';
import { installRunSupplements } from './team-run-supplement-store';
import { installTeamRepairs } from './team-repair';
import { installTeamCoordination } from './team-coordination';
import { installTeamReviewBase } from './team-review-base';
import { installTeamProjectDiscussion } from './team-project-discussion';
import { installTeamManagerReplies } from './team-manager-replies';
import { installTeamCardChanges } from './team-card-change-requests';
import { installTeamManagerSettings } from './team-manager-settings';
import { installTeamManagerDeputies } from './team-manager-deputy';
import { installTeamTopicMutes } from './team-topic-mutes';
import { installWhiteboardFreeLines } from './whiteboard-lines';
import { installHiddenWhiteboardCards } from './whiteboard-hidden-cards';
import { installReviewComments } from './diff-review';
import { criteriaCounts, installCardAcceptance } from './card-acceptance';
import { installBuildingBlocks } from './building-blocks';
import { installCardFeedback } from './card-feedback';
import { installResultPictures } from './result-pictures';
import { installRunExplanations } from './saved-explanations';
import { installCriteriaProposals } from './criteria-proposals';
import { installFeedbackRounds } from './feedback-rounds';
import { heldManagerCards, installManagerActions, managerCards, managerGaps } from './manager-action-store';
import { shownManagerCardAgent } from './manager-card-agent';
import { installManagerWatch } from './manager-watch-store';
import { installStandstills } from './standstills';
import { dividedCards, installCardSplits } from './card-split';
import { installIdeas } from './ideas';
import { installIdeaMatches } from './idea-matches';
import { installPlanReview } from './plan-review';
import { installMilestones } from './milestones';
import { installReviewRules } from './review-rules';
import { installRuleSuggestions } from './rule-suggestions';
import { installDecisions } from './decisions';
import { installManagerRunDecisions, rememberManagerDecisions } from './manager-run-decisions';
import { installTeamDecisions } from './team-decision-messages';
import { installReviewInbox } from './review-inbox';
import { installVisualChecks } from './visual-check-storage';
import { installDesignInvitations } from './design-invitations';
import { installDesignGuide } from './design-guide';
import { installProjectStyle } from './project-style';
import { installStyleDesk } from './style-desk';
import { installCreations } from './creations';
import { installCreationChecks } from './creation-checks';
import { installCardNeeds, waitedNeeds } from './card-needs';
import { installCreationDesk } from './creation-desk';
import { installOwnFiles } from './creation-own-files';
import { installDesignProofs } from './design-proofs';
import { installTeamDesignProofs } from './team-design-proofs';
import { installDisclosureMonitor } from './disclosure-monitor';
import { installAgentQuestions } from './agent-questions';
import { installCardQuestions, openQuestionCounts } from './card-questions';
import { installCardQa } from './card-qa';
import { installTeamReview } from './team-review';
import { installTeamBoard } from './team-board';
import { guardSharedArchive } from './team-card-archive';
import { clearApprovedTeamCardDrafts } from './team-card-draft';
import { installTeamAgentRequests } from './team-agent-requests';
import { installTeamArchiveRequests } from './team-archive-requests';
import { installTeamWorkAreas } from './team-work-area-store';
import { installCardTests } from './card-tests';
import { installDesignChecks } from './design-check-tables';
import { installTeamCardReviews } from './team-card-reviews';
import { installBoardReviews, requireBoardReviews, requireReviewableLaunch, requireReviewedColumn } from './board-reviews';
import { assertNoTeamMemberRun, installTeamWorkspaces } from './team-workspace';
import { snapshotResults } from './team-member-results';
import { installTeamAgentContext } from './team-agent-context';
import { installTeamMovedRuns } from './team-moved-runs';
import { installTeamProjectProfiles } from './team-project-profile';
import { installTeamPrompts } from './team-prompts';
import { installAgentSkills } from './agent-skills';
import { installTeamExtensions } from './team-extensions';
import { installHostedAccounts } from './team-hosted-accounts';
import { installBugReplay, installDesignInspection } from './browser-schema';
import { installQaCoverage } from './qa-coverage';
import { installQaFixCards } from './qa-fix-card';
import { installCardContext } from './card-context';
import { installOutputErrors } from './output-errors';
import { installDesignStateRoutes } from './design-state-routes';
import { installMemoryGitSources } from './memory-git-source';
import { installCardWireframes } from './card-wireframe';
import { installWireframeComponents } from './wireframe-components';
import { wireframeStartBlockReason } from './card-wireframe-gate';

const now = (): string => new Date().toISOString();
/** A card leaves a route of several cards when its result is adopted. What was recorded about it stays, but the route no longer waits for it. */
const stillInRoute = 'card_id IN (SELECT value FROM json_each((SELECT card_ids_json FROM workflows WHERE id = workflow_id)))';
export const MAX_SESSION_RAW_LOG_CHARACTERS = 524_288;
const asBool = (value: number): boolean => value === 1;
const json = (value: unknown): string => JSON.stringify(value);
const parseArray = <T>(value: string): T[] => JSON.parse(value) as T[];
function required<T>(value: T | undefined, message: string): T {
  if (value === undefined) throw new Error(message);
  return value;
}
function trimmed(value: string, label: string, max = 200): string {
  const result = value.trim();
  if (!result || result.length > max || /\0/.test(result)) throw new Error(`${label} must be 1-${max} characters`);
  return result;
}
function optionalText(value: string, label: string, max = 30000): string {
  if (value.length > max || /\0/.test(value)) throw new Error(`${label} exceeds ${max} characters`);
  return value;
}
function planningText(value: string | null, label: string, max: number): string | null {
  if (value === null) return null;
  if (typeof value !== 'string' || value.length > max || /[\x00-\x1f\x7f]/.test(value)) throw new Error(`${label} must be a single line of at most ${max} characters`);
  return value.trim() || null;
}

interface ProjectRow { id: string; name: string; path: string; created_at: string }
interface ColumnRow { id: string; project_id: string; name: string; position: number; auto_start: number; agent_id: string | null; model: string | null; effort: ColumnEffort | null; tint: ColumnTint; purpose: string; symbol: string }
interface CardRow { id: string; project_id: string; column_id: string; title: string; description: string; priority: CardPriority; labels_json: string; wireframe_required: number; position: number; created_at: string; updated_at: string; archived_at: string | null; assignee_member_id: string | null; planned_due_date: string | null; completed_at: string | null; planning_area: string | null; next_step: string | null }
interface AgentRow { id: string; name: string; kind: AgentPreset['kind']; command: string; args_json: string; model: string | null; enabled: number; role: AgentRole | null; removed: number }
interface SessionRow { id: string; project_id: string; card_id: string; agent_id: string; state: SessionState; started_at: string; ended_at: string | null; exit_code: number | null; output: string; last_output_at: string | null; worktree_path: string | null; codex_thread_id: string | null; codex_ephemeral: number }
/** Everything about a run but its text. */
type SessionFacts = Omit<SessionRow, 'output'>;
interface CommandTerminalRow { id: string; project_id: string; shell: CommandShell; state: SessionState; started_at: string; ended_at: string | null; exit_code: number | null; output: string; card_id: string | null; worktree_path: string | null }
/** `missing` names finished prerequisites whose code is not there yet. Null while another card still has to be finished, then nobody looked. */
export interface QueueLineCard { card: Card; waits: boolean; missing: QueueMissingCode[] | null }
export interface CardWorktree { cardId: string; projectId: string; sourceRoot: string; path: string; branch: string; createdAt: string }
interface WorktreeRow { card_id: string; project_id: string; source_root: string; path: string; branch: string; created_at: string }
interface WorkflowRow { id: string; project_id: string; name: string; card_ids_json: string; steps_json: string; state: WorkflowState; current_step: number; created_at: string; updated_at: string }
interface QueueRow { project_id: string; state: QueueState; template_workflow_id: string | null; active_workflow_id: string | null; more_active_json: string; pause_reason: string | null; updated_at: string; continue_blocked: number; auto_resume_idle: number; auto_resume_after_restart: number; auto_test: number; auto_qa: number; auto_integrate_unreviewed: number; auto_approve_route_steps: number; run_until: string | null }
interface QueueLaunchRetryRow { project_id: string; workflow_id: string; attempt_count: number; retry_at: string; last_error: string }
interface NoteRow { id: string; project_id: string; title: string; body: string; tags_json: string; links_json: string; direct_ids_json: string; created_at: string; updated_at: string }
interface AttachmentRow { id: string; card_id: string; path: string; name: string; size: number; added_at: string }

const project = (row: ProjectRow): Project => ({ id: row.id, name: row.name, path: row.path, createdAt: row.created_at });
const column = (row: ColumnRow): Column => ({ id: row.id, projectId: row.project_id, name: row.name, position: row.position, autoStart: asBool(row.auto_start), agentId: row.agent_id, model: row.model, effort: row.effort, tint: row.tint, ...columnLook(row) });
const columnTint = (value: unknown): ColumnTint => {
  if (value === 'default' || value === 'lilac' || value === 'blue' || value === 'sand' || value === 'coral') return value;
  throw new Error('Invalid column color.');
};
const card = (row: CardRow): Card => ({ id: row.id, projectId: row.project_id, columnId: row.column_id, title: row.title, description: row.description, priority: row.priority, labels: parseArray<string>(row.labels_json), wireframeRequired: asBool(row.wireframe_required), position: row.position, createdAt: row.created_at, updatedAt: row.updated_at, archivedAt: row.archived_at, assigneeMemberId: row.assignee_member_id, plannedDueDate: row.planned_due_date, completedAt: row.completed_at, planningArea: row.planning_area, nextStep: row.next_step });
const agentSelect = 'SELECT a.*, r.role, x.agent_id IS NOT NULL AS removed FROM agents a LEFT JOIN agent_profile_roles r ON r.agent_id = a.id LEFT JOIN agent_profile_removals x ON x.agent_id = a.id';
const agent = (row: AgentRow): AgentPreset => ({ id: row.id, name: row.name, kind: row.kind, command: row.command, args: parseArray<string>(row.args_json), model: row.model, enabled: asBool(row.enabled), role: row.role, ...(row.removed && { removed: true }) });
const session = (row: SessionRow): Session => ({ id: row.id, projectId: row.project_id, cardId: row.card_id, agentId: row.agent_id, state: row.state, startedAt: row.started_at, endedAt: row.ended_at, exitCode: row.exit_code, output: row.output, lastOutputAt: row.last_output_at ?? null, worktreePath: row.worktree_path, codexThreadId: row.codex_thread_id, codexEphemeral: asBool(row.codex_ephemeral) });
const commandTerminal = (row: CommandTerminalRow): CommandTerminal => ({ id: row.id, projectId: row.project_id,
  ...(terminalExitPending(row.id) && { exitPending: true }), shell: row.shell, state: row.state, startedAt: row.started_at, endedAt: row.ended_at, exitCode: row.exit_code, output: row.output, cardId: row.card_id, worktreePath: row.worktree_path });
const workflow = (row: WorkflowRow): Workflow => ({ id: row.id, projectId: row.project_id, name: row.name, cardIds: parseArray<string>(row.card_ids_json), steps: parseArray<WorkflowStep>(row.steps_json).map(normalizedWorkflowStep), state: row.state, currentStep: row.current_step, createdAt: row.created_at, updatedAt: row.updated_at });
const noteSelect = `SELECT n.*, (
  SELECT json_group_array(d.target_id) FROM note_direct_links d JOIN notes target ON target.id = d.target_id
  WHERE d.source_id = n.id AND target.project_id = n.project_id
) AS direct_ids_json FROM notes n`;
const note = (row: NoteRow): MemoryNote => ({
  id: row.id, projectId: row.project_id, title: row.title, body: row.body,
  tags: parseArray<string>(row.tags_json), links: parseArray<string>(row.links_json),
  ...(row.direct_ids_json !== '[]' ? { directNoteIds: parseArray<string>(row.direct_ids_json).sort() } : {}),
  createdAt: row.created_at, updatedAt: row.updated_at,
});

/** An adoption beside the app keeps the database to itself while Git writes. On a busy computer that takes a while, and nothing may get lost over it. */
const BUSY_MS = 30_000;

/** The only persisted state. The database lives in Electron userData, never inside a project or Git repository. */
export class StudioStore {
  readonly db: Database.Database;
  readonly queueDeadlineStops = new Map<string, QueueDeadlineStop>();
  readonly worktreeBase: string;
  readonly appDataDirectory: string;
  /** What terminals have written since the last save, and when. */
  private readonly unsavedOutput = new Map<string, { text: string; at: string }>();
  private outputSave: ReturnType<typeof setTimeout> | undefined;

  constructor(file: string, mode?: 'attached-worker') {
    if (mode && isMainThread) throw Error('An existing database may only be attached by a worker.');
    this.appDataDirectory = dirname(file);
    this.worktreeBase = join(this.appDataDirectory, 'worktrees');
    this.db = new Database(file, { fileMustExist: mode === 'attached-worker', timeout: BUSY_MS });
    this.db.pragma('foreign_keys = ON');
    // Never rerun startup migrations or recover active sessions on a second connection.
    if (mode === 'attached-worker') return;
    this.db.pragma('journal_mode = WAL');
    const hadUsageOrigins = Boolean(this.db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'session_usage_origins'").get());
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS projects (id TEXT PRIMARY KEY, name TEXT NOT NULL, path TEXT NOT NULL UNIQUE, created_at TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS project_groups (id TEXT PRIMARY KEY, name TEXT NOT NULL COLLATE NOCASE UNIQUE);
      CREATE TABLE IF NOT EXISTS project_group_members (project_id TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE, group_id TEXT NOT NULL REFERENCES project_groups(id) ON DELETE CASCADE);
      CREATE TABLE IF NOT EXISTS project_navigation (id INTEGER PRIMARY KEY CHECK (id = 1), sort TEXT NOT NULL CHECK (sort IN ('name', 'newest')));
      CREATE TABLE IF NOT EXISTS agents (id TEXT PRIMARY KEY, name TEXT NOT NULL, kind TEXT NOT NULL, command TEXT NOT NULL, args_json TEXT NOT NULL, model TEXT, enabled INTEGER NOT NULL);
      -- Older versions insert seven positional values into agents. Keep its columns intact.
      CREATE TABLE IF NOT EXISTS agent_profile_roles (
        agent_id TEXT PRIMARY KEY REFERENCES agents(id) ON DELETE CASCADE,
        role TEXT NOT NULL CHECK (role IN ('coding', 'planning', 'design', 'review', 'management', 'testing', 'research'))
      );
      CREATE TABLE IF NOT EXISTS columns (id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE, name TEXT NOT NULL, position INTEGER NOT NULL, auto_start INTEGER NOT NULL DEFAULT 0, agent_id TEXT REFERENCES agents(id), model TEXT, effort TEXT, tint TEXT NOT NULL DEFAULT 'default');
      CREATE TABLE IF NOT EXISTS cards (id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE, column_id TEXT NOT NULL REFERENCES columns(id), title TEXT NOT NULL, description TEXT NOT NULL, position INTEGER NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, archived_at TEXT, priority TEXT NOT NULL DEFAULT 'none', labels_json TEXT NOT NULL DEFAULT '[]', wireframe_required INTEGER NOT NULL DEFAULT 0 CHECK (wireframe_required IN (0, 1)), planned_due_date TEXT, completed_at TEXT, planning_area TEXT, next_step TEXT);
      CREATE TABLE IF NOT EXISTS card_schedule_events (id TEXT PRIMARY KEY, card_id TEXT NOT NULL REFERENCES cards(id) ON DELETE CASCADE, kind TEXT NOT NULL CHECK(kind IN ('planned-date','completion')), before_value TEXT, after_value TEXT, recorded_at TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS idx_card_schedule_events_card ON card_schedule_events(card_id, recorded_at DESC);
      CREATE TABLE IF NOT EXISTS card_column_events (id TEXT PRIMARY KEY, card_id TEXT NOT NULL REFERENCES cards(id) ON DELETE CASCADE, from_column_id TEXT NOT NULL, to_column_id TEXT NOT NULL, from_column_name TEXT NOT NULL, to_column_name TEXT NOT NULL, recorded_at TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS idx_card_column_events_card ON card_column_events(card_id, recorded_at DESC);
      CREATE TABLE IF NOT EXISTS card_attachments (id TEXT PRIMARY KEY, card_id TEXT NOT NULL REFERENCES cards(id) ON DELETE CASCADE, path TEXT NOT NULL, name TEXT NOT NULL, size INTEGER NOT NULL, added_at TEXT NOT NULL, UNIQUE(card_id, path));
      CREATE TABLE IF NOT EXISTS sessions (id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE, card_id TEXT NOT NULL REFERENCES cards(id) ON DELETE CASCADE, agent_id TEXT NOT NULL REFERENCES agents(id), state TEXT NOT NULL, started_at TEXT NOT NULL, ended_at TEXT, exit_code INTEGER, output TEXT NOT NULL DEFAULT '', last_output_at TEXT, codex_ephemeral INTEGER NOT NULL DEFAULT 0 CHECK (codex_ephemeral IN (0, 1)));
      CREATE TABLE IF NOT EXISTS session_raw_logs (session_id TEXT PRIMARY KEY REFERENCES sessions(id) ON DELETE CASCADE, format TEXT NOT NULL CHECK (format = 'codex-jsonl'), raw_text TEXT NOT NULL DEFAULT '', truncated_characters INTEGER NOT NULL DEFAULT 0);
      CREATE TABLE IF NOT EXISTS command_terminals (id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE, shell TEXT NOT NULL, state TEXT NOT NULL, started_at TEXT NOT NULL, ended_at TEXT, exit_code INTEGER, output TEXT NOT NULL DEFAULT '');
      CREATE TABLE IF NOT EXISTS workflows (id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE, name TEXT NOT NULL, card_ids_json TEXT NOT NULL, steps_json TEXT NOT NULL, state TEXT NOT NULL, current_step INTEGER NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS workflow_progress (workflow_id TEXT NOT NULL REFERENCES workflows(id) ON DELETE CASCADE, step_index INTEGER NOT NULL, card_id TEXT NOT NULL REFERENCES cards(id) ON DELETE CASCADE, session_id TEXT REFERENCES sessions(id), state TEXT NOT NULL, PRIMARY KEY (workflow_id, step_index, card_id));
      CREATE TABLE IF NOT EXISTS session_usage_origins (session_id TEXT PRIMARY KEY REFERENCES sessions(id) ON DELETE CASCADE, origin TEXT NOT NULL CHECK (origin IN ('direct', 'workflow', 'queue')), workflow_id TEXT, workflow_name TEXT);
      CREATE TABLE IF NOT EXISTS workflow_start_errors (workflow_id TEXT PRIMARY KEY REFERENCES workflows(id) ON DELETE CASCADE, message TEXT NOT NULL, failed_at TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS workflow_step_approvals (workflow_id TEXT NOT NULL REFERENCES workflows(id) ON DELETE CASCADE, step_index INTEGER NOT NULL, approved_at TEXT NOT NULL, approval_source TEXT NOT NULL DEFAULT 'manual' CHECK (approval_source IN ('manual', 'queue')), queue_activation_id TEXT, PRIMARY KEY (workflow_id, step_index));
      CREATE TABLE IF NOT EXISTS workflow_step_haltpoints (id TEXT PRIMARY KEY, workflow_id TEXT NOT NULL REFERENCES workflows(id) ON DELETE CASCADE, after_step_index INTEGER NOT NULL, step_id TEXT NOT NULL, state TEXT NOT NULL CHECK (state IN ('requested', 'reached', 'released', 'cancelled')), requested_at TEXT NOT NULL, reached_at TEXT, closed_at TEXT);
      CREATE UNIQUE INDEX IF NOT EXISTS idx_workflow_active_haltpoint ON workflow_step_haltpoints(workflow_id) WHERE state IN ('requested', 'reached');
      CREATE TABLE IF NOT EXISTS notes (id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE, title TEXT NOT NULL, body TEXT NOT NULL, tags_json TEXT NOT NULL, links_json TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
      -- Keep the positional notes insert and links_json format compatible with older clients.
      CREATE TABLE IF NOT EXISTS note_direct_links (
        source_id TEXT NOT NULL REFERENCES notes(id) ON DELETE CASCADE,
        target_id TEXT NOT NULL REFERENCES notes(id) ON DELETE CASCADE,
        PRIMARY KEY (source_id, target_id), CHECK (source_id <> target_id)
      );
      CREATE INDEX IF NOT EXISTS idx_note_direct_target ON note_direct_links(target_id);
      CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value_json TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS trello_imports (project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE, source_id TEXT NOT NULL, card_id TEXT NOT NULL REFERENCES cards(id) ON DELETE CASCADE, imported_at TEXT NOT NULL, PRIMARY KEY (project_id, source_id));
      CREATE TABLE IF NOT EXISTS card_worktrees (card_id TEXT PRIMARY KEY REFERENCES cards(id) ON DELETE CASCADE, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE, source_root TEXT NOT NULL, path TEXT NOT NULL UNIQUE, branch TEXT NOT NULL, created_at TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS project_queues (project_id TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE, state TEXT NOT NULL, template_workflow_id TEXT REFERENCES workflows(id), active_workflow_id TEXT REFERENCES workflows(id), pause_reason TEXT, updated_at TEXT NOT NULL, continue_blocked INTEGER NOT NULL DEFAULT 0 CHECK (continue_blocked IN (0, 1)), auto_resume_idle INTEGER NOT NULL DEFAULT 0 CHECK (auto_resume_idle IN (0, 1)), auto_resume_after_restart INTEGER NOT NULL DEFAULT 0 CHECK (auto_resume_after_restart IN (0, 1)), auto_test INTEGER NOT NULL DEFAULT 0 CHECK (auto_test IN (0, 1)), auto_test_script_hash TEXT, auto_qa INTEGER NOT NULL DEFAULT 0 CHECK (auto_qa IN (0, 1)), auto_qa_profile_hash TEXT, auto_integrate_unreviewed INTEGER NOT NULL DEFAULT 0 CHECK (auto_integrate_unreviewed IN (0, 1)), auto_approve_route_steps INTEGER NOT NULL DEFAULT 0 CHECK (auto_approve_route_steps IN (0, 1)), run_until TEXT);
      CREATE TABLE IF NOT EXISTS queue_runs (project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE, card_id TEXT NOT NULL REFERENCES cards(id) ON DELETE CASCADE, workflow_id TEXT NOT NULL UNIQUE REFERENCES workflows(id) ON DELETE CASCADE, PRIMARY KEY (project_id, card_id));
      CREATE TABLE IF NOT EXISTS queue_run_skips (workflow_id TEXT PRIMARY KEY REFERENCES workflows(id) ON DELETE CASCADE, reason TEXT NOT NULL, skipped_at TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS queue_launch_retries (project_id TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE, workflow_id TEXT NOT NULL REFERENCES workflows(id) ON DELETE CASCADE, attempt_count INTEGER NOT NULL CHECK (attempt_count BETWEEN 1 AND 2), retry_at TEXT NOT NULL, last_error TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS idx_columns_project ON columns(project_id, position);
      CREATE INDEX IF NOT EXISTS idx_cards_column ON cards(column_id, position);
      CREATE INDEX IF NOT EXISTS idx_card_attachments_card ON card_attachments(card_id, added_at);
      CREATE INDEX IF NOT EXISTS idx_sessions_card ON sessions(card_id, started_at DESC);
      CREATE INDEX IF NOT EXISTS idx_sessions_usage ON sessions(project_id, started_at DESC);
      CREATE INDEX IF NOT EXISTS idx_workflow_progress_session ON workflow_progress(session_id) WHERE session_id IS NOT NULL;
      CREATE INDEX IF NOT EXISTS idx_command_terminals_project ON command_terminals(project_id, started_at DESC);
      CREATE INDEX IF NOT EXISTS idx_workflows_project ON workflows(project_id, state);
      CREATE INDEX IF NOT EXISTS idx_notes_project ON notes(project_id, updated_at DESC);
    `);
    // The profile can be renamed, reassigned or removed later. Never infer earlier names or roles.
    const usageColumns = this.db.pragma('table_info(session_usage_origins)') as Array<{ name: string }>;
    if (!usageColumns.some(item => item.name === 'agent_name')) this.db.exec('ALTER TABLE session_usage_origins ADD COLUMN agent_name TEXT');
    if (!usageColumns.some(item => item.name === 'agent_role')) this.db.exec('ALTER TABLE session_usage_origins ADD COLUMN agent_role TEXT');
    // Older runs only receive attribution where a single persisted workflow link proves it.
    // Unlinked historical runs remain unknown instead of being called manual/direct.
    if (!hadUsageOrigins) this.db.exec(`INSERT OR IGNORE INTO session_usage_origins (session_id, origin, workflow_id, workflow_name)
      SELECT p.session_id, CASE WHEN q.workflow_id IS NULL THEN 'workflow' ELSE 'queue' END, p.workflow_id, w.name
      FROM workflow_progress p JOIN workflows w ON w.id = p.workflow_id
      JOIN sessions s ON s.id = p.session_id AND s.project_id = w.project_id
      LEFT JOIN queue_runs q ON q.workflow_id = p.workflow_id
      WHERE p.session_id IS NOT NULL
        AND (SELECT COUNT(*) FROM workflow_progress other WHERE other.session_id = p.session_id) = 1`);
    const sessionColumns = this.db.pragma('table_info(sessions)') as Array<{ name: string }>;
    const terminalColumns = this.db.pragma('table_info(command_terminals)') as Array<{ name: string }>;
    if (!terminalColumns.some((item) => item.name === 'card_id')) this.db.exec('ALTER TABLE command_terminals ADD COLUMN card_id TEXT');
    if (!terminalColumns.some((item) => item.name === 'worktree_path')) this.db.exec('ALTER TABLE command_terminals ADD COLUMN worktree_path TEXT');
    if (!sessionColumns.some((item) => item.name === 'worktree_path')) this.db.exec('ALTER TABLE sessions ADD COLUMN worktree_path TEXT');
    if (!sessionColumns.some((item) => item.name === 'codex_thread_id')) this.db.exec('ALTER TABLE sessions ADD COLUMN codex_thread_id TEXT');
    if (!sessionColumns.some((item) => item.name === 'codex_ephemeral')) this.db.exec('ALTER TABLE sessions ADD COLUMN codex_ephemeral INTEGER NOT NULL DEFAULT 0 CHECK (codex_ephemeral IN (0, 1))');
    if (!sessionColumns.some((item) => item.name === 'interrupted_at')) this.db.exec('ALTER TABLE sessions ADD COLUMN interrupted_at TEXT');
    if (!sessionColumns.some((item) => item.name === 'interruption_reviewed_at')) this.db.exec('ALTER TABLE sessions ADD COLUMN interruption_reviewed_at TEXT');
    if (!sessionColumns.some((item) => item.name === 'last_output_at')) this.db.exec('ALTER TABLE sessions ADD COLUMN last_output_at TEXT');
    this.db.exec('CREATE INDEX IF NOT EXISTS idx_sessions_interruption ON sessions(project_id, interrupted_at DESC) WHERE interrupted_at IS NOT NULL AND interruption_reviewed_at IS NULL');
    const cardColumns = this.db.pragma('table_info(cards)') as Array<{ name: string }>;
    const approvalColumns = this.db.pragma('table_info(workflow_step_approvals)') as Array<{ name: string }>;
    if (!approvalColumns.some((item) => item.name === 'approval_source')) this.db.exec("ALTER TABLE workflow_step_approvals ADD COLUMN approval_source TEXT NOT NULL DEFAULT 'manual' CHECK (approval_source IN ('manual', 'queue'))");
    if (!approvalColumns.some((item) => item.name === 'queue_activation_id')) this.db.exec('ALTER TABLE workflow_step_approvals ADD COLUMN queue_activation_id TEXT');
    const queueColumns = this.db.pragma('table_info(project_queues)') as Array<{ name: string }>;
    if (!queueColumns.some((item) => item.name === 'continue_blocked')) this.db.exec('ALTER TABLE project_queues ADD COLUMN continue_blocked INTEGER NOT NULL DEFAULT 0 CHECK (continue_blocked IN (0, 1))');
    if (!queueColumns.some((item) => item.name === 'auto_resume_idle')) this.db.exec('ALTER TABLE project_queues ADD COLUMN auto_resume_idle INTEGER NOT NULL DEFAULT 0 CHECK (auto_resume_idle IN (0, 1))');
    if (!queueColumns.some((item) => item.name === 'auto_resume_after_restart')) this.db.exec('ALTER TABLE project_queues ADD COLUMN auto_resume_after_restart INTEGER NOT NULL DEFAULT 0 CHECK (auto_resume_after_restart IN (0, 1))');
    if (!queueColumns.some((item) => item.name === 'auto_test')) this.db.exec('ALTER TABLE project_queues ADD COLUMN auto_test INTEGER NOT NULL DEFAULT 0 CHECK (auto_test IN (0, 1))');
    if (!queueColumns.some((item) => item.name === 'auto_test_script_hash')) this.db.exec('ALTER TABLE project_queues ADD COLUMN auto_test_script_hash TEXT');
    if (!queueColumns.some((item) => item.name === 'auto_qa')) this.db.exec('ALTER TABLE project_queues ADD COLUMN auto_qa INTEGER NOT NULL DEFAULT 0 CHECK (auto_qa IN (0, 1))');
    if (!queueColumns.some((item) => item.name === 'auto_qa_profile_hash')) this.db.exec('ALTER TABLE project_queues ADD COLUMN auto_qa_profile_hash TEXT');
    if (!queueColumns.some((item) => item.name === 'auto_integrate_unreviewed')) this.db.exec('ALTER TABLE project_queues ADD COLUMN auto_integrate_unreviewed INTEGER NOT NULL DEFAULT 0 CHECK (auto_integrate_unreviewed IN (0, 1))');
    if (!queueColumns.some((item) => item.name === 'auto_approve_route_steps')) this.db.exec('ALTER TABLE project_queues ADD COLUMN auto_approve_route_steps INTEGER NOT NULL DEFAULT 0 CHECK (auto_approve_route_steps IN (0, 1))');
    if (!queueColumns.some((item) => item.name === 'run_until')) this.db.exec('ALTER TABLE project_queues ADD COLUMN run_until TEXT');
    if (!queueColumns.some((item) => item.name === 'more_active_json')) this.db.exec("ALTER TABLE project_queues ADD COLUMN more_active_json TEXT NOT NULL DEFAULT '[]'");
    this.db.exec(`CREATE TABLE IF NOT EXISTS queue_run_holds (workflow_id TEXT PRIMARY KEY REFERENCES workflows(id) ON DELETE CASCADE,
      reason TEXT NOT NULL, held_at TEXT NOT NULL, kind TEXT NOT NULL CHECK (kind IN ('route', 'check')), column_id TEXT NOT NULL)`);
    installQueueActivations(this.db);
    if (!cardColumns.some((item) => item.name === 'archived_at')) this.db.exec('ALTER TABLE cards ADD COLUMN archived_at TEXT');
    if (!cardColumns.some((item) => item.name === 'priority')) this.db.exec("ALTER TABLE cards ADD COLUMN priority TEXT NOT NULL DEFAULT 'none'");
    if (!cardColumns.some((item) => item.name === 'labels_json')) this.db.exec("ALTER TABLE cards ADD COLUMN labels_json TEXT NOT NULL DEFAULT '[]'");
    if (!cardColumns.some((item) => item.name === 'wireframe_required')) this.db.exec('ALTER TABLE cards ADD COLUMN wireframe_required INTEGER NOT NULL DEFAULT 0 CHECK (wireframe_required IN (0, 1))');
    if (!cardColumns.some((item) => item.name === 'planned_due_date')) this.db.exec('ALTER TABLE cards ADD COLUMN planned_due_date TEXT');
    if (!cardColumns.some((item) => item.name === 'completed_at')) this.db.exec('ALTER TABLE cards ADD COLUMN completed_at TEXT');
    if (!cardColumns.some((item) => item.name === 'assignee_member_id')) this.db.exec('ALTER TABLE cards ADD COLUMN assignee_member_id TEXT');
    if (!cardColumns.some((item) => item.name === 'planning_area')) {
      this.db.exec('ALTER TABLE cards ADD COLUMN planning_area TEXT');
      // Preserve the area that earlier table builds displayed from the first label.
      const historical = this.db.prepare('SELECT id, labels_json FROM cards').all() as Array<{ id: string; labels_json: string }>;
      const save = this.db.prepare('UPDATE cards SET planning_area = ? WHERE id = ?');
      this.db.transaction(() => {
        for (const row of historical) {
          try {
            const labels = parseArray<unknown>(row.labels_json);
            const first = labels.find((label): label is string => typeof label === 'string' && Boolean(label.trim()));
            if (first) save.run(planningText(first, 'Planning area', 80), row.id);
          } catch { /* Older invalid labels are left without an inferred area. */ }
        }
      })();
    }
    if (!cardColumns.some((item) => item.name === 'next_step')) this.db.exec('ALTER TABLE cards ADD COLUMN next_step TEXT');
    const columnColumns = this.db.pragma('table_info(columns)') as Array<{ name: string }>;
    if (!columnColumns.some((item) => item.name === 'model')) this.db.exec('ALTER TABLE columns ADD COLUMN model TEXT');
    if (!columnColumns.some((item) => item.name === 'effort')) this.db.exec('ALTER TABLE columns ADD COLUMN effort TEXT');
    if (!columnColumns.some((item) => item.name === 'tint')) this.db.exec("ALTER TABLE columns ADD COLUMN tint TEXT NOT NULL DEFAULT 'default'");
    installTeamColumnRevisions(this.db);
    installColumnLook(this.db);
    installProjectLabels(this.db);
    installWhiteboard(this.db);
    installWhiteboardImages(this.db);
    installWhiteboardFreeLines(this.db);
    installHiddenWhiteboardCards(this.db);
    installReviewComments(this.db);
    installIdeas(this.db);
    installIdeaMatches(this.db);
    installPlanReview(this.db);
    installMilestones(this.db);
    installReviewRules(this.db);
    installCardQa(this.db);
    installTeamReview(this.db);
    installTeamBoard(this.db);
    installTeamWorkspaces(this.db);
    installTeamProjectProfiles(this.db);
    installTeamAgentContext(this.db);
    installTeamMovedRuns(this.db);
    installTeamPrompts(this.db);
    installTeamExtensions(this.db);
    installAgentSkills(this.db);
    installTeamCoordination(this.db);
    installTeamReviewBase(this.db);
    installHostedAccounts(this.db);
    installTeamManagerSettings(this.db);
    installTeamManagerDeputies(this.db);
    installTeamArchiveRequests(this.db);
    installTeamAgentRequests(this.db);
    installTeamWorkAreas(this.db);
    installTeamWhiteboard(this.db);
    installTeamTrelloIdeas(this.db);
    installTeamProjectDiscussion(this.db);
    installTeamManagerReplies(this.db);
    installTeamCardChanges(this.db);
    installTeamTopicMutes(this.db);
    installBugReplay(this.db);
    installQaCoverage(this.db);
    installCardAcceptance(this.db);
    installFeedbackRounds(this.db);
    installCardFeedback(this.db);
    installBuildingBlocks(this.db);
    installResultPictures(this.db);
    installRunExplanations(this.db);
    installCriteriaProposals(this.db);
    installManagerWatch(this.db);
    installStandstills(this.db);
    installManagerActions(this.db);
    installProjectGoals(this.db);
    installBoardReviews(this.db);
    installDesignChecks(this.db);
    installTeamCardReviews(this.db);
    installCardTests(this.db);
    installCardSplits(this.db);
    installQaFixCards(this.db);
    installReviewInbox(this.db);
    installCardContext(this.db);
    installOutputErrors(this.db);
    installDesignInspection(this.db);
    installDesignStateRoutes(this.db);
    installMemoryGitSources(this.db);
    installCardWireframes(this.db);
    installWireframeComponents(this.db);
    installSessionSearch(this.db);
    installProjectMemoryIndex(this.db);
    installProjectChatHistory(this.db);
    installCardTrash(this.db);
    installSessionRecovery(this.db);
    installSessionFinalization(this.db);
    installLaunchObservations(this.db);
    installDirectAutoReview(this.db);
    installAgentCapabilities(this.db);
    installSessionEvidence(this.db);
    installRunHandoffs(this.db);
    installRunProofs(this.db);
    installPredecessorCode(this.db);
    installBasisReceipts(this.db);
    installCodexObservedEvents(this.db);
    installQueueAgentReview(this.db);
    installAgentHandoffs(this.db);
    installAgentCardMetadata(this.db);
    installAgentBrowserPolicy(this.db);
    installAgentBrowserSteps(this.db);
    installCardPages(this.db);
    installProjectAgentRights(this.db);
    installClaudeCommands(this.db);
    installRobloxStudio(this.db);
    installSetupHints(this.db);
    installDevEnvironments(this);
    installDevAccounts(this.db);
    installParallelRuns(this.db);
    installDeviceRuns(this.db);
    installKeepAwake(this.db);
    installAgentRemoval(this.db);
    installAnswerPauses(this.db);
    installLimitWaits(this.db);
    installSessionProcesses(this.db);
    installCardAgentChoices(this.db);
    installTeamCardAgents(this.db);
    installTeamProviders(this.db);
    installTeamCardBases(this.db);
    installCardWorkspaces(this.db);
    installPhaseRules(this.db);
    installWorkflowPlans(this.db);
    installWorkflowRounds(this.db);
    installTeamWorkflowPlans(this.db);
    clearApprovedTeamCardDrafts(this.db);
    installTeamRunGate(this.db);
    installRunEvidence(this.db);
    installRunSupplements(this.db);
    installTeamRunHandoff(this.db);
    installProjectRunPause(this.db);
    installTeamRepairs(this.db);
    installTeamFollowStarts(this.db);
    installCardReferences(this.db);
    installAdoptedCards(this.db);
    installTakeBacks(this.db);
    installCardStateSources(this.db);
    installVisualChecks(this.db);
    installDesignInvitations(this.db);
    installDesignGuide(this.db);
    installProjectStyle(this.db);
    installStyleDesk(this.db);
    installCreations(this.db);
    installCardNeeds(this.db);
    installRuleSuggestions(this.db);
    installCreationChecks(this.db);
    installDecisions(this.db);
    installTeamDecisions(this.db);
    installManagerRunDecisions(this);
    installOwnFiles(this.db);
    installCreationDesk(this.db);
    installDesignProofs(this.db);
    installTeamDesignProofs(this.db);
    installApiContracts(this.db);
    installRequirementConflicts(this.db);
    installAgentQuestions(this.db);
    installCardQuestions(this.db);
    installTaskRevisions(this.db);
    installCardConversation(this.db);
    installCardComponentChoices(this.db);
    const count = this.db.prepare('SELECT COUNT(*) AS count FROM agents').get() as { count: number };
    if (count.count === 0) {
      for (const preset of [
        { name: 'Codex CLI', kind: 'codex', command: 'codex' },
        { name: 'Claude Code', kind: 'claude', command: 'claude' },
        { name: 'Gemini CLI', kind: 'gemini', command: 'gemini' },
        { name: 'Antigravity CLI', kind: 'antigravity', command: 'agy' },
      ] as const) this.saveAgent({ ...preset, args: [], model: null, enabled: true });
    }
    // A process crash cannot leave an old PTY marked live. Restarting an agent
    // is a deliberate action; a possibly completed external write is never replayed.
    const interruptedAt = now();
    // Inspect the old session state before changing it. A previously running
    // process can have produced external effects even if its workflow row is stale.
    const hasIntegrationQueue = Boolean(this.db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'integration_items'").get());
    const integrationInFlight = "EXISTS (SELECT 1 FROM integration_items i WHERE i.project_id = project_queues.project_id AND i.state = 'integrating')";
    const integrationPauseCase = hasIntegrationQueue
      ? `WHEN ${integrationInFlight} THEN 'Branchloom wurde während einer Übernahme in Git neu gestartet. Sieh in Git nach, ob sie vollständig ist, und schalte die Automatik dann wieder ein.'`
      : '';
    const noActiveIntegration = hasIntegrationQueue ? `AND NOT ${integrationInFlight}` : '';
    const hasTable = (name: string): boolean => Boolean(this.db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(name));
    const externalWork = [
      "EXISTS (SELECT 1 FROM command_terminals t WHERE t.project_id = project_queues.project_id AND t.state = 'running')",
      ...(hasTable('dev_environment_runs') ? ["EXISTS (SELECT 1 FROM dev_environment_runs d WHERE d.project_id = project_queues.project_id AND d.state IN ('starting', 'ready'))"] : []),
      ...(hasIntegrationQueue && hasTable('integration_test_runs') ? ["EXISTS (SELECT 1 FROM integration_test_runs t JOIN integration_items i ON i.id = t.item_id WHERE i.project_id = project_queues.project_id AND t.state = 'running')"] : []),
    ].join(' OR ');
    const externalPauseCase = `WHEN (${externalWork}) THEN 'Branchloom wurde neu gestartet, während ein Terminal, eine Vorschau oder ein Test lief. Sieh kurz nach und schalte die Automatik dann wieder ein.'`;
    this.db.prepare(`UPDATE project_queues SET state = 'paused', pause_reason = CASE
      WHEN EXISTS (SELECT 1 FROM queue_launch_retries r WHERE r.project_id = project_queues.project_id)
        THEN 'Branchloom wurde neu gestartet, nachdem ein Agent nicht starten konnte. Sieh dir die Karte an und starte sie selbst.'
      ${integrationPauseCase}
      ${externalPauseCase}
      WHEN auto_resume_after_restart = 1 AND active_workflow_id IS NULL AND run_until IS NOT NULL
        AND julianday(run_until) > julianday(?)
        AND NOT EXISTS (SELECT 1 FROM sessions s WHERE s.project_id = project_queues.project_id AND s.state = 'running')
        AND NOT EXISTS (SELECT 1 FROM workflows w WHERE w.project_id = project_queues.project_id AND w.state = 'running')
        ${noActiveIntegration} AND NOT (${externalWork}) THEN ?
      ELSE 'Branchloom wurde neu gestartet. Sieh dir die begonnenen Karten an und schalte die Automatik dann wieder ein.'
      END, updated_at = ? WHERE state = 'running'`).run(interruptedAt, IDLE_QUEUE_RESTART_PAUSE_REASON, interruptedAt);
    // Earlier versions asked for a check after every pause, even without a card to look at.
    this.db.prepare("UPDATE project_queues SET pause_reason = 'Vom Nutzer pausiert.' WHERE pause_reason = 'Vom Nutzer pausiert; aktiven Workflow vor Fortsetzung prüfen.'").run();
    this.db.prepare("UPDATE sessions SET state = 'failed', ended_at = ?, interrupted_at = ?, output = substr(output || ?, -200000), last_output_at = ? WHERE state = 'running'")
      .run(interruptedAt, interruptedAt, '\n[Branchloom restarted; this session was not replayed.]\n', interruptedAt);
    this.db.prepare("UPDATE command_terminals SET state = 'failed', ended_at = ?, output = substr(output || ?, -100000) WHERE state = 'running'")
      .run(now(), '\n[Branchloom restarted; this terminal was not replayed.]\n');
    this.db.prepare("UPDATE workflows SET state = 'paused', updated_at = ? WHERE state = 'running'").run(now());
    this.db.prepare("UPDATE workflow_progress SET state = 'needs_review' WHERE state = 'running'").run();
    this.db.prepare('DELETE FROM queue_launch_retries').run();
    installActiveCardIndex(this.db);
    installIntegrationQueue(this);
    installDisclosureMonitor(this.db);
    installManualRevisions(this);
    installIntegrationEvidence(this);
    installQueueAutoQa(this.db);
    reconcilePendingDirectAutoReviews(this);
  }

  close(): void {
    clearTimeout(this.outputSave);
    try { this.saveOutput(); } finally { this.db.close(); }
  }
  projects(): Project[] { return (this.db.prepare('SELECT * FROM projects ORDER BY created_at DESC').all() as ProjectRow[]).map(project); }
  projectOrganization(): ProjectOrganization {
    const groups = this.db.prepare('SELECT id, name FROM project_groups ORDER BY name COLLATE NOCASE, id').all() as Array<{ id: string; name: string }>;
    const members = this.db.prepare('SELECT project_id, group_id FROM project_group_members').all() as Array<{ project_id: string; group_id: string }>;
    const setting = this.db.prepare('SELECT sort FROM project_navigation WHERE id = 1').get() as { sort: ProjectSort } | undefined;
    return { groups, assignments: Object.fromEntries(members.map(({ project_id, group_id }) => [project_id, group_id])), sort: setting?.sort ?? 'name' };
  }
  createProjectGroup(name: string): ProjectOrganization {
    const value = trimmed(name, 'Group name', 60);
    if (this.db.prepare('SELECT 1 FROM project_groups WHERE name = ? COLLATE NOCASE').get(value)) throw new Error('Project group name already exists');
    this.db.prepare('INSERT INTO project_groups (id, name) VALUES (?, ?)').run(randomUUID(), value);
    return this.projectOrganization();
  }
  renameProjectGroup(input: { groupId: string; name: string }): ProjectOrganization {
    const value = trimmed(input.name, 'Group name', 60);
    if (this.db.prepare('SELECT 1 FROM project_groups WHERE name = ? COLLATE NOCASE AND id != ?').get(value, input.groupId)) throw new Error('Project group name already exists');
    const result = this.db.prepare('UPDATE project_groups SET name = ? WHERE id = ?').run(value, input.groupId);
    if (!result.changes) throw new Error('Project group not found');
    return this.projectOrganization();
  }
  deleteProjectGroup(groupId: string): ProjectOrganization {
    const result = this.db.prepare('DELETE FROM project_groups WHERE id = ?').run(groupId);
    if (!result.changes) throw new Error('Project group not found');
    return this.projectOrganization();
  }
  assignProjectGroup(input: { projectId: string; groupId: string | null }): ProjectOrganization {
    this.project(input.projectId);
    if (input.groupId === null) this.db.prepare('DELETE FROM project_group_members WHERE project_id = ?').run(input.projectId);
    else {
      const exists = this.db.prepare('SELECT 1 FROM project_groups WHERE id = ?').get(input.groupId);
      if (!exists) throw new Error('Project group not found');
      this.db.prepare('INSERT INTO project_group_members (project_id, group_id) VALUES (?, ?) ON CONFLICT(project_id) DO UPDATE SET group_id = excluded.group_id').run(input.projectId, input.groupId);
    }
    return this.projectOrganization();
  }
  setProjectSort(sort: ProjectSort): ProjectOrganization {
    if (sort !== 'name' && sort !== 'newest') throw new Error('Invalid project sort');
    this.db.prepare('INSERT INTO project_navigation (id, sort) VALUES (1, ?) ON CONFLICT(id) DO UPDATE SET sort = excluded.sort').run(sort);
    return this.projectOrganization();
  }
  project(id: string): Project { return project(required(this.db.prepare('SELECT * FROM projects WHERE id = ?').get(id) as ProjectRow | undefined, 'Project not found')); }
  createProject(input: { name: string; path: string }): Project {
    const name = trimmed(input.name, 'Project name');
    if (!isAbsolute(input.path)) throw new Error('Choose an absolute project folder');
    const path = realpathSync(input.path);
    if (!statSync(path).isDirectory()) throw new Error('Project path must be a folder');
    const result: Project = { id: randomUUID(), name, path, createdAt: now() };
    this.db.transaction(() => {
      this.db.prepare('INSERT INTO projects VALUES (?, ?, ?, ?)').run(result.id, result.name, result.path, result.createdAt);
      for (const [position, columnName] of ['To Do', 'Planning', 'Executing', 'Review', 'Testing', 'Done'].entries()) {
        this.db.prepare('INSERT INTO columns (id, project_id, name, position, auto_start, agent_id) VALUES (?, ?, ?, ?, 0, NULL)').run(randomUUID(), result.id, columnName, position);
      }
    })();
    return result;
  }

  exportProjectPackage(projectId: string): ProjectPackage {
    // Capture cards, templates and dependency edges at a single point in time.
    return this.db.transaction(() => this.projectPackageContents(projectId))();
  }

  private projectPackageContents(projectId: string): ProjectPackage {
    const snapshot = this.snapshot(projectId);
    const criterionRows = this.db.prepare(`SELECT a.card_id, a.text FROM card_acceptance_criteria a
      JOIN cards c ON c.id = a.card_id WHERE c.project_id = ? ORDER BY a.position, a.created_at, a.id`).all(projectId) as Array<{ card_id: string; text: string }>;
    const criteriaByCard = new Map<string, string[]>();
    for (const row of criterionRows) {
      const list = criteriaByCard.get(row.card_id) ?? [];
      list.push(row.text);
      criteriaByCard.set(row.card_id, list);
    }
    return parseProjectPackage(JSON.stringify({
      format: 'jarvis-studio-project', version: 3, name: snapshot.project.name,
      columns: snapshot.columns.map((item) => ({ id: item.id, name: item.name, position: item.position, tint: item.tint ?? 'default', ...columnLook(item) })),
      cards: snapshot.cards.map((item) => ({ id: item.id, columnId: item.columnId, title: item.title, description: item.description, priority: item.priority, labels: item.labels, position: item.position, archived: item.archivedAt !== null, criteria: criteriaByCard.get(item.id) ?? [] })),
      notes: snapshot.notes.map((item) => ({ title: item.title, body: item.body, tags: item.tags, links: item.links })),
      labels: snapshot.projectLabels?.map(({ name, color }) => ({ name, color })),
      ...exportProjectWorkflows(this, snapshot),
    }));
  }

  importProjectPackage(input: { name: string; path: string; json: string }): Project {
    const data = parseProjectPackage(input.json);
    return this.db.transaction(() => {
      const created = this.createProject({ name: input.name, path: input.path });
      this.db.prepare('DELETE FROM columns WHERE project_id = ?').run(created.id);
      const columnIds = new Map<string, string>();
      const cardIds = new Map<string, string>();
      const stamp = now();
      const insertColumn = this.db.prepare('INSERT INTO columns (id, project_id, name, position, auto_start, agent_id, model, effort, tint, purpose, symbol) VALUES (?, ?, ?, ?, 0, NULL, NULL, NULL, ?, ?, ?)');
      for (const item of data.columns) {
        const id = randomUUID();
        columnIds.set(item.id, id);
        insertColumn.run(id, created.id, item.name, item.position, item.tint ?? 'default', item.purpose ?? '', item.symbol ?? 'default');
      }
      const insertCard = this.db.prepare('INSERT INTO cards (id, project_id, column_id, title, description, position, created_at, updated_at, archived_at, priority, labels_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
      for (const item of data.cards) {
        const id = randomUUID();
        cardIds.set(item.id, id);
        insertCard.run(id, created.id, columnIds.get(item.columnId)!, item.title, item.description, item.position, stamp, stamp, item.archived ? stamp : null, item.priority, json(item.labels));
      }
      for (const { name, color } of data.labels ?? []) this.saveProjectLabel({ projectId: created.id, id: null, name, color, revision: null });
      for (const item of data.cards) rememberLabels(this.db, created.id, item.labels);
      const insertCriterion = this.db.prepare('INSERT INTO card_acceptance_criteria (id, card_id, text, position, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)');
      for (const item of data.cards) for (const [position, text] of (item.criteria ?? []).entries()) {
        insertCriterion.run(randomUUID(), cardIds.get(item.id)!, text, position + 1, stamp, stamp);
      }
      for (const item of data.notes) this.saveNote({ projectId: created.id, title: item.title, body: item.body, tags: item.tags, links: item.links });
      importProjectWorkflows(this, created.id, data, columnIds, cardIds, stamp);
      const insertWorkflow = this.db.prepare('INSERT INTO workflows (id, project_id, name, card_ids_json, steps_json, state, current_step, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?)');
      for (const item of data.workflows) {
        const steps: WorkflowStep[] = item.steps.map((step) => ({ id: randomUUID(), columnId: columnIds.get(step.columnId)!, agentId: null, requireApproval: true }));
        insertWorkflow.run(randomUUID(), created.id, item.name, json(item.cardIds.map((id) => cardIds.get(id)!)), json(steps), 'draft', stamp, stamp);
      }
      return created;
    })();
  }

  /** The text of one run can have 200,000 characters. `held` names ended runs whose text the window still has, each with the time of its
   * last output. As long as nothing was added, they come without it and are listed in `heldOutputs`. */
  snapshot(projectId: string, held: Record<string, string | null> = {}): ProjectSnapshot {
    const snapshot = this.readProject(projectId, (run) => run.state !== 'running' && !this.unsavedOutput.has(run.id) && held[run.id] === run.last_output_at);
    if (!snapshot.team) snapshot.workflowLimits = { project: projectRunCapacity(this, projectId), device: deviceRunLimit(this.db) };
    return snapshot;
  }
  private readProject(projectId: string, withoutText: (run: SessionFacts) => boolean): ProjectSnapshot {
    const facts = (this.db.pragma('table_info(sessions)') as Array<{ name: string }>).map((item) => item.name).filter((name) => name !== 'output').join(', ');
    const recentSessions = this.db.prepare(`SELECT ${facts} FROM sessions WHERE project_id = ? ORDER BY started_at DESC LIMIT 200`).all(projectId) as SessionFacts[];
    // Keep recovery transcripts available even when the ordinary recent-run cap is reached.
    const interruptedRows = this.db.prepare(`SELECT ${facts} FROM sessions WHERE project_id = ? AND interrupted_at IS NOT NULL
      AND interruption_reviewed_at IS NULL ORDER BY interrupted_at DESC, id DESC LIMIT 100`).all(projectId) as SessionFacts[];
    const visibleSessions = [...new Map([...recentSessions, ...interruptedRows].map((row) => [row.id, row])).values()]
      .sort((a, b) => b.started_at.localeCompare(a.started_at));
    const text = this.db.prepare('SELECT output FROM sessions WHERE id = ?').pluck(), held = new Set(visibleSessions.filter(withoutText).map((row) => row.id));
    const rows = this.db.prepare(`SELECT * FROM cards WHERE project_id = ?
      AND id NOT IN (SELECT card_id FROM local_card_trash) ORDER BY position, created_at, id`)
      .all(projectId) as Array<CardRow & { content_revision: number }>;
    const team = this.db.prepare('SELECT workspace_id AS workspaceId FROM team_projects WHERE project_id = ?')
      .get(projectId) as { workspaceId: string } | undefined;
    const trash = team ? undefined : trashSummary(this.db, projectId);
    const references = referenceIds(this.db, projectId);
    const cardAgents = cardAgentChoices(this.db, projectId), earlierAgents = earlierCardAgents(this.db, projectId);
    const workspaces = cardWorkspaces(this.db, projectId);
    const columns = (this.db.prepare('SELECT * FROM columns WHERE project_id = ? ORDER BY position, id').all(projectId) as ColumnRow[]).map(column);
    const rules = projectPhaseRules(this.db, projectId, columns), waits = phaseWaits(this, projectId);
    const shared = Object.entries(phaseRuns(this, projectId)).flatMap(([id, run]) => run?.shared ? [{ id, run }] : []), busy = shared.filter(item => item.run.running).map(item => item.id);
    const confirmed = stateSources(this.db, projectId), fromManager = managerCards(this.db, projectId), gaps = managerGaps(this.db, projectId), counts = criteriaCounts(this.db, projectId), proofs = proofCounts(this.db, projectId), questions = openQuestionCounts(this.db, projectId), looks = finishedRunsByCard(this.db, projectId);
    const workflows = (this.db.prepare('SELECT * FROM workflows WHERE project_id = ? ORDER BY created_at DESC').all(projectId) as WorkflowRow[]).map(row => this.hydrateWorkflow(row));
    if (!team) addStepCards(this.db, projectId, workflows);
    return {
      project: this.project(projectId),
      ...(trash ? { trash } : {}),
      ...(references.length ? { references } : {}),
      ...(Object.keys(cardAgents).length ? { cardAgents } : {}),
      ...(Object.keys(earlierAgents).length ? { earlierCardAgents: earlierAgents } : {}),
      ...(Object.keys(workspaces).length ? { cardWorkspaces: workspaces } : {}),
      ...(Object.keys(rules).length ? { phaseRules: rules } : {}),
      ...(Object.keys(waits).length ? { phaseWaits: waits } : {}),
      ...(shared.length ? { phaseRuns: Object.fromEntries(shared.map(({ id, run }) => [id, run.id])) } : {}),
      ...(busy.length ? { phaseBusy: busy } : {}),
      ...(Object.keys(confirmed).length ? { stateSources: confirmed } : {}),
      ...(Object.keys(fromManager).length ? { managerCards: Object.fromEntries(Object.entries(fromManager).map(([id, item]) => [id, item.held ? { ...item, agentId: shownManagerCardAgent(this, id) } : item])) } : {}),
      ...(Object.keys(gaps).length ? { managerGaps: gaps } : {}),
      ...(Object.keys(counts).length ? { criteriaCounts: counts } : {}),
      ...(Object.keys(proofs).length ? { proofCounts: proofs } : {}),
      ...(Object.keys(questions).length ? { cardQuestions: questions } : {}),
      ...(Object.keys(looks).length ? { finishedRuns: looks } : {}),
      columnOrderRevision: columnOrderRevision(this.db, projectId),
      columns,
      cards: rows.map(card),
      projectLabels: projectLabelList(this.db, projectId),
      ...(team ? { team: { workspaceId: team.workspaceId,
        revisions: Object.fromEntries(rows.map((row) => [row.id, row.content_revision])) }, ...snapshotResults(this.db, projectId, rows.map(row => row.id)) } : {}),
      agents: this.agents(),
      sessions: visibleSessions.map((row) => held.has(row.id) ? session({ ...row, output: '' }) : this.shownSession({ ...row, output: text.get(row.id) as string })),
      ...(held.size ? { heldOutputs: [...held] } : {}),
      interruptedSessions: this.interruptedSessions(projectId),
      workflows,
      notes: (this.db.prepare(`${noteSelect} WHERE n.project_id = ? ORDER BY n.updated_at DESC`).all(projectId) as NoteRow[]).map(note),
      queue: this.projectQueue(projectId),
      workflowRound: latestWorkflowRound(this.db, projectId),
      runPause: projectRunPause(this, projectId),
    };
  }

  /** A bounded metadata-only read, independent of the snapshot's recent 200-session limit. */
  usageSessions(input: { projectId: string; since: string }): UsageSessionPage {
    return readUsageSessions(this, input);
  }

  projectQueue(projectId: string): ProjectQueue {
    this.project(projectId);
    const row = this.db.prepare('SELECT * FROM project_queues WHERE project_id = ?').get(projectId) as QueueRow | undefined;
    const completedCount = (this.db.prepare(`SELECT COUNT(*) AS count FROM queue_runs q JOIN workflows w ON w.id = q.workflow_id WHERE q.project_id = ? AND w.state = 'done' AND w.current_step >= json_array_length(w.steps_json) AND w.id NOT IN (SELECT workflow_id FROM (${openQueueHolds}))`).get(projectId) as { count: number }).count;
    const active = row ? this.activeQueueWorkflows(row) : [];
    return row ? { projectId, state: row.state, templateWorkflowId: row.template_workflow_id, activeWorkflowId: active[0] ?? null, activeWorkflowIds: active, pauseReason: row.pause_reason, completedCount, updatedAt: row.updated_at, continueBlocked: row.continue_blocked === 1, autoResumeIdle: row.auto_resume_idle === 1, autoResumeAfterRestart: row.auto_resume_after_restart === 1, autoTest: row.auto_test === 1, autoQa: row.auto_qa === 1, autoIntegrateUnreviewed: row.auto_integrate_unreviewed === 1, autoApproveRouteSteps: row.auto_approve_route_steps === 1, runUntil: row.run_until,
      ...(currentDeadlineStop(this, projectId) && { requestStopAtDeadline: true }) }
      : { projectId, state: 'off', templateWorkflowId: null, activeWorkflowId: null, activeWorkflowIds: [], pauseReason: null, completedCount, updatedAt: null, continueBlocked: false, autoResumeIdle: false, autoResumeAfterRestart: false, autoTest: false, autoQa: false, autoIntegrateUnreviewed: false, autoApproveRouteSteps: false, runUntil: null };
  }
  /** An earlier app version only knows the first route and leaves the others as they were. */
  private activeQueueWorkflows(row: QueueRow): string[] {
    const ids = [...new Set([row.active_workflow_id, ...parseArray<string>(row.more_active_json)].filter((id): id is string => Boolean(id)))];
    return ids.length < 2 ? ids : ids.filter(id => this.db.prepare('SELECT 1 FROM workflows WHERE id = ? AND project_id = ?').get(id, row.project_id));
  }
  setQueueContinueBlocked(input: { projectId: string; enabled: boolean }): ProjectQueue {
    if (!input || typeof input.projectId !== 'string' || typeof input.enabled !== 'boolean') throw new Error('Invalid queue continuation policy.');
    return this.db.transaction(() => {
      const queue = this.projectQueue(input.projectId);
      if (queue.state === 'running') throw new Error('Pause the queue before changing its continuation policy.');
      if (queue.updatedAt === null) this.saveProjectQueue({ projectId: input.projectId, state: 'off', templateWorkflowId: null, activeWorkflowId: null, pauseReason: null });
      this.db.prepare('UPDATE project_queues SET continue_blocked = ?, updated_at = ? WHERE project_id = ?')
        .run(Number(input.enabled), now(), input.projectId);
      return this.projectQueue(input.projectId);
    }).immediate();
  }
  setQueueAutoResumeIdle(input: { projectId: string; enabled: boolean }): ProjectQueue {
    if (!input || typeof input.projectId !== 'string' || typeof input.enabled !== 'boolean') throw new Error('Invalid queue reconnect policy.');
    return this.db.transaction(() => {
      const queue = this.projectQueue(input.projectId);
      if (queue.state === 'running') throw new Error('Pause the queue before changing its reconnect policy.');
      if (queue.updatedAt === null) this.saveProjectQueue({ projectId: input.projectId, state: 'off', templateWorkflowId: null, activeWorkflowId: null, pauseReason: null });
      this.db.prepare('UPDATE project_queues SET auto_resume_idle = ?, updated_at = ? WHERE project_id = ?')
        .run(Number(input.enabled), now(), input.projectId);
      return this.projectQueue(input.projectId);
    }).immediate();
  }
  setQueueAutoResumeAfterRestart(input: { projectId: string; enabled: boolean }): ProjectQueue {
    if (!input || typeof input.projectId !== 'string' || typeof input.enabled !== 'boolean') throw new Error('Invalid queue restart policy.');
    return this.db.transaction(() => {
      const queue = this.projectQueue(input.projectId);
      if (queue.state === 'running') throw new Error('Pause the queue before changing its restart policy.');
      if (queue.updatedAt === null) this.saveProjectQueue({ projectId: input.projectId, state: 'off', templateWorkflowId: null, activeWorkflowId: null, pauseReason: null });
      this.db.prepare('UPDATE project_queues SET auto_resume_after_restart = ?, updated_at = ? WHERE project_id = ?')
        .run(Number(input.enabled), now(), input.projectId);
      return this.projectQueue(input.projectId);
    }).immediate();
  }
  setQueueAutoTest(input: { projectId: string; enabled: boolean; confirm: boolean }): ProjectQueue {
    if (!input || typeof input.projectId !== 'string' || typeof input.enabled !== 'boolean') throw new Error('Invalid queue test policy.');
    return this.db.transaction(() => {
      const queue = this.projectQueue(input.projectId);
      if (queue.state === 'running') throw new Error('Pause the queue before changing its test policy.');
      if (!input.enabled && (queue.autoQa || queue.autoIntegrateUnreviewed)) throw new Error('Disable automatic browser QA and unattended integration before disabling queue tests.');
      if (input.enabled) {
        if (input.confirm !== true) throw new Error('Explicit automatic test consent is required.');
        const configured = this.db.prepare('SELECT script_name FROM integration_test_config WHERE project_id = ?')
          .get(input.projectId) as { script_name: string } | undefined;
        if (!configured) throw new Error('Configure an npm integration test before enabling automatic queue tests.');
        const scriptHash = npmScriptApprovalHash(this.project(input.projectId).path, configured.script_name);
        if (queue.updatedAt === null) this.saveProjectQueue({ projectId: input.projectId, state: 'off', templateWorkflowId: null, activeWorkflowId: null, pauseReason: null });
        this.db.prepare('UPDATE project_queues SET auto_test = 1, auto_test_script_hash = ?, updated_at = ? WHERE project_id = ?')
          .run(scriptHash, now(), input.projectId);
      } else {
        if (queue.updatedAt === null) this.saveProjectQueue({ projectId: input.projectId, state: 'off', templateWorkflowId: null, activeWorkflowId: null, pauseReason: null });
        this.db.prepare('UPDATE project_queues SET auto_test = 0, auto_test_script_hash = NULL, updated_at = ? WHERE project_id = ?')
          .run(now(), input.projectId);
      }
      return this.projectQueue(input.projectId);
    }).immediate();
  }
  setQueueAutoQa(input: { projectId: string; enabled: boolean; confirm: boolean }): ProjectQueue {
    if (!input || typeof input.projectId !== 'string' || typeof input.enabled !== 'boolean') throw new Error('Invalid automatic browser QA policy.');
    return this.db.transaction(() => {
      const queue = this.projectQueue(input.projectId);
      if (queue.state === 'running') throw new Error('Pause the queue before changing its browser QA policy.');
      let hash: string | null = null;
      if (input.enabled) {
        if (input.confirm !== true) throw new Error('Explicit automatic browser QA consent is required.');
        if (!queue.autoTest) throw new Error('Enable the approved npm queue test before automatic browser QA.');
        const profile = devEnvironmentProfile(this, input.projectId);
        if (!profile) throw new Error('Configure a managed card preview before enabling automatic browser QA.');
        hash = profile.fingerprint;
      }
      if (queue.updatedAt === null) this.saveProjectQueue({ projectId: input.projectId, state: 'off', templateWorkflowId: null, activeWorkflowId: null, pauseReason: null });
      this.db.prepare('UPDATE project_queues SET auto_qa = ?, auto_qa_profile_hash = ?, updated_at = ? WHERE project_id = ?')
        .run(Number(input.enabled), hash, now(), input.projectId);
      return this.projectQueue(input.projectId);
    }).immediate();
  }
  setQueueAutoIntegrateUnreviewed(input: { projectId: string; enabled: boolean; confirm: boolean }): ProjectQueue {
    if (!input || typeof input.projectId !== 'string' || typeof input.enabled !== 'boolean')
      throw new Error('Invalid unattended integration policy.');
    return this.db.transaction(() => {
      const queue = this.projectQueue(input.projectId);
      if (queue.state === 'running') throw new Error('Pause the queue before changing unattended integration.');
      if (input.enabled) {
        if (input.confirm !== true) throw new Error('Explicit unattended integration consent is required.');
        if (!queue.autoTest) throw new Error('Approve automatic queue npm tests before unattended integration.');
        const policy = this.db.prepare('SELECT mode FROM integration_policies WHERE project_id = ?')
          .get(input.projectId) as { mode: string } | undefined;
        if (policy?.mode !== 'automatic') throw new Error('Enable the separate automatic integration policy first.');
      }
      if (queue.updatedAt === null) this.saveProjectQueue({ projectId: input.projectId, state: 'off', templateWorkflowId: null, activeWorkflowId: null, pauseReason: null });
      this.db.prepare('UPDATE project_queues SET auto_integrate_unreviewed = ?, updated_at = ? WHERE project_id = ?')
        .run(Number(input.enabled), now(), input.projectId);
      return this.projectQueue(input.projectId);
    }).immediate();
  }
  setQueueAutoApproveRouteSteps(input: { projectId: string; enabled: boolean; confirm: boolean }): ProjectQueue {
    if (!input || typeof input.projectId !== 'string' || typeof input.enabled !== 'boolean')
      throw new Error('Invalid unattended route approval policy.');
    return this.db.transaction(() => {
      const queue = this.projectQueue(input.projectId);
      if (queue.state === 'running') throw new Error('Pause the queue before changing unattended route approval.');
      if (input.enabled && input.confirm !== true) throw new Error('Explicit unattended route approval consent is required.');
      if (queue.updatedAt === null) this.saveProjectQueue({ projectId: input.projectId, state: 'off', templateWorkflowId: null, activeWorkflowId: null, pauseReason: null });
      this.db.prepare('UPDATE project_queues SET auto_approve_route_steps = ?, updated_at = ? WHERE project_id = ?')
        .run(Number(input.enabled), now(), input.projectId);
      return this.projectQueue(input.projectId);
    }).immediate();
  }
  /** Naming the first active route keeps the others with it. Another one takes the place of all of them. */
  saveProjectQueue(input: { projectId: string; state: QueueState; templateWorkflowId: string | null; activeWorkflowId: string | null; activeWorkflowIds?: string[]; pauseReason: string | null; runUntil?: string | null }): ProjectQueue {
    this.project(input.projectId);
    if (!['off', 'running', 'paused'].includes(input.state)) throw new Error('Ungültiger Warteschlangen-Status.');
    if (input.templateWorkflowId && this.workflow(input.templateWorkflowId).projectId !== input.projectId) throw new Error('Workflow-Vorlage gehört zu einem anderen Projekt.');
    const old = this.projectQueue(input.projectId);
    const active = input.activeWorkflowIds ?? (input.activeWorkflowId && input.activeWorkflowId === old.activeWorkflowId ? queueWorkflowIds(old)
      : input.activeWorkflowId ? [input.activeWorkflowId] : []);
    if (active.some(id => this.workflow(id).projectId !== input.projectId)) throw new Error('Aktiver Workflow gehört zu einem anderen Projekt.');
    const runUntil = input.runUntil === undefined ? old.runUntil ?? null : input.runUntil;
    this.db.prepare('INSERT INTO project_queues (project_id, state, template_workflow_id, active_workflow_id, more_active_json, pause_reason, updated_at, run_until) VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(project_id) DO UPDATE SET state=excluded.state, template_workflow_id=excluded.template_workflow_id, active_workflow_id=excluded.active_workflow_id, more_active_json=excluded.more_active_json, pause_reason=excluded.pause_reason, updated_at=excluded.updated_at, run_until=excluded.run_until').run(input.projectId, input.state, input.templateWorkflowId, active[0] ?? null, json(active.slice(1)), input.pauseReason, now(), runUntil);
    return this.projectQueue(input.projectId);
  }
  queueLaunchRetry(projectId: string): { workflowId: string; attemptCount: number; retryAt: string; lastError: string } | null {
    this.project(projectId);
    const row = this.db.prepare('SELECT * FROM queue_launch_retries WHERE project_id = ?').get(projectId) as QueueLaunchRetryRow | undefined;
    return row ? { workflowId: row.workflow_id, attemptCount: row.attempt_count, retryAt: row.retry_at, lastError: row.last_error } : null;
  }
  saveQueueLaunchRetry(input: { projectId: string; workflowId: string; attemptCount: number; retryAt: string; lastError: string }): void {
    if (!Number.isInteger(input.attemptCount) || input.attemptCount < 1 || input.attemptCount > 2 || !Number.isFinite(Date.parse(input.retryAt))) throw new Error('Ungültiger CLI-Startwiederholungszustand.');
    if (this.workflow(input.workflowId).projectId !== input.projectId) throw new Error('CLI-Startwiederholung gehört zu einem anderen Projekt.');
    this.db.prepare('INSERT INTO queue_launch_retries (project_id, workflow_id, attempt_count, retry_at, last_error) VALUES (?, ?, ?, ?, ?) ON CONFLICT(project_id) DO UPDATE SET workflow_id=excluded.workflow_id, attempt_count=excluded.attempt_count, retry_at=excluded.retry_at, last_error=excluded.last_error')
      .run(input.projectId, input.workflowId, input.attemptCount, input.retryAt, input.lastError.slice(0, 500));
  }
  clearQueueLaunchRetry(projectId: string): void { this.db.prepare('DELETE FROM queue_launch_retries WHERE project_id = ?').run(projectId); }
  activeSessionForProject(projectId: string): Session | null {
    const row = this.db.prepare("SELECT * FROM sessions WHERE project_id = ? AND state = 'running' ORDER BY started_at DESC LIMIT 1").get(projectId) as SessionRow | undefined;
    return row ? this.shownSession(row) : null;
  }
  runningSessionsForProject(projectId: string): Session[] {
    this.project(projectId);
    // The radar needs identity and worktree binding, never the potentially
    // 200 KiB transcript attached to each session.
    return (this.db.prepare("SELECT id, project_id, card_id, agent_id, state, started_at, ended_at, exit_code, '' AS output, last_output_at, worktree_path, codex_thread_id FROM sessions WHERE project_id = ? AND state = 'running' ORDER BY started_at DESC, id").all(projectId) as SessionRow[]).map(session);
  }
  queueCandidates(projectId: string, limit = 10): Card[] {
    if (!Number.isInteger(limit) || limit < 1 || limit > 20) throw new Error('Ungültige Vorschaugröße für die Warteschlange.');
    return this.eligibleQueueCards(projectId).slice(0, limit);
  }
  private eligibleQueueCards(projectId: string): Card[] {
    const snapshot = this.readProject(projectId, () => true);
    const todo = snapshot.columns.find((item) => item.name.trim().toLowerCase() === 'to do');
    if (!todo) throw new Error('Für die Warteschlange fehlt eine To-Do-Spalte.');
    const waiting = snapshot.cards.filter((item) => item.columnId === todo.id && !item.archivedAt), ids = new Set(waiting.map((item) => item.id));
    const back = this.db.prepare('SELECT 1 FROM card_column_events WHERE card_id = ? AND to_column_id = ? AND recorded_at > ?');
    // A finished route no longer holds the card that somebody put back. A plan still builds on its results.
    const over = (flow: Workflow, id: string) => flow.state === 'cancelled' || flow.queueReturned
      || flow.state === 'done' && !flow.plan && flow.steps.at(-1)!.columnId !== todo.id && back.get(id, todo.id, flow.createdAt) !== undefined;
    const linked = new Set(snapshot.workflows.flatMap((item) => item.cardIds.filter((id) => ids.has(id) && !over(item, id))));
    const shared = this.db.prepare(`SELECT b.card_id FROM team_workflow_bindings b
      JOIN team_workflow_plans p ON p.id = b.plan_id WHERE p.project_id = ?`).all(projectId) as { card_id: string }[];
    for (const item of shared) linked.add(item.card_id);
    for (const id of snapshot.references ?? []) linked.add(id);
    // A new card of the manager waits until a person lets it go.
    for (const id of this.db.prepare(heldManagerCards).pluck().all() as string[]) linked.add(id);
    // The parts of a split card are built, not the same work once more.
    for (const id of dividedCards(this.db, projectId).keys()) linked.add(id);
    const claimed = new Set(this.db.prepare(`SELECT card_id FROM queue_runs WHERE project_id = ? AND workflow_id NOT IN (${returnedQueueRuns})`).pluck().all(projectId) as string[]);
    return waiting.filter((item) => !linked.has(item.id) && !claimed.has(item.id)).sort((a, b) => a.position - b.position || a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
  }
  /** Everything in To Do that the queue may take, also what still waits for another card. Git is not asked. */
  queueableCards(projectId: string): Card[] { return this.eligibleQueueCards(projectId); }
  /** To Do in its order, and whether a card waits for another one. Only cards with a prerequisite need a closer look, and each one asks Git many times. */
  * queueLine(projectId: string, routeId = this.projectQueue(projectId).templateWorkflowId): Generator<QueueLineCard> {
    const cards = this.eligibleQueueCards(projectId);
    const linked = new Set(runDependencyRows(this, cards.map((item) => item.id)).map((row) => row.child_card_id)), needy = waitedNeeds(this.db, cards.map((item) => item.id));
    for (const card of cards) {
      if (needy.has(card.id)) { yield { card, waits: true, missing: null }; continue; }
      const blocked = linked.has(card.id) && cardRunGate(this, card.id).dependencies.some((item) => item.status === 'blocked');
      const missing = blocked ? null : linked.has(card.id) ? queueMissingCode(this, card.id, routeId) : [];
      yield { card, waits: !missing || missing.length > 0, missing };
    }
  }
  /** Cards in To Do that were split. Only their parts are built. */
  queueDividedCards(projectId: string): Card[] {
    const snapshot = this.readProject(projectId, () => true), divided = dividedCards(this.db, projectId), todo = snapshot.columns.find(isTodoColumn)?.id;
    return snapshot.cards.filter(card => card.columnId === todo && !card.archivedAt && divided.has(card.id));
  }
  /** Cards in To Do that belong to a route of their own, or that a person has put away for good. */
  queueLeavesOut(projectId: string): number {
    const free = new Set(this.eligibleQueueCards(projectId).map(card => card.id)), snapshot = this.readProject(projectId, () => true), infos = new Set([...snapshot.references ?? [], ...this.db.prepare(heldManagerCards).pluck().all() as string[], ...dividedCards(this.db, projectId).keys()]);
    const todo = snapshot.columns.find(isTodoColumn)!.id;
    const taken = new Set(this.db.prepare(`SELECT card_id FROM queue_runs WHERE project_id = ? AND workflow_id NOT IN (SELECT workflow_id FROM queue_run_skips)`).pluck().all(projectId) as string[]);
    return snapshot.cards.filter(card => card.columnId === todo && !card.archivedAt && !infos.has(card.id) && !free.has(card.id) && !taken.has(card.id)).length;
  }
  private firstQueueCards(projectId: string, limit: number, waiting: boolean, routeId?: string): Card[] {
    if (!Number.isInteger(limit) || limit < 1 || limit > 20) throw new Error('Invalid queue preview size.');
    const found: Card[] = [];
    for (const { card, waits } of this.queueLine(projectId, routeId)) if (waits === waiting && found.push(card) === limit) break;
    return found;
  }
  /** What the queue would take next, with its saved route or with this one. */
  runnableQueueCandidates(projectId: string, limit = 5, routeId?: string): Card[] { return this.firstQueueCards(projectId, limit, false, routeId); }
  /** What it leaves in To Do until another card is finished and taken over. */
  waitingQueueCandidates(projectId: string, limit = 5, routeId?: string): Card[] { return this.firstQueueCards(projectId, limit, true, routeId); }
  nextQueueCard(projectId: string): Card | null {
    return this.runnableQueueCandidates(projectId, 1)[0] ?? null;
  }
  /** `together`: the queue may already work on other cards. `ownFolder`: this card gets a folder of its own for it. */
  claimQueueCard(projectId: string, cardId: string, templateWorkflowId: string, { together = false, ownFolder = false } = {}): Workflow {
    return this.db.transaction(() => {
      const queue = this.projectQueue(projectId);
      if (queue.state !== 'running' || (queue.activeWorkflowId && !together) || queue.templateWorkflowId !== templateWorkflowId) throw new Error('Warteschlange ist nicht bereit.');
      if (!this.eligibleQueueCards(projectId).some((item) => item.id === cardId)) throw new Error('Karte ist keine freie To-Do-Karte.');
      if (cardRunGate(this, cardId).dependencies.some((item) => item.status === 'blocked')) throw new Error('Die Karte wartet noch auf eine andere Karte.');
      const needed = waitedNeeds(this.db, [cardId]).get(cardId);
      if (needed) throw new Error(needsMissing(needed));
      const missing = queueMissingCode(this, cardId, templateWorkflowId);
      if (missing.length) throw new Error(missing.map(queueMissingCodeText).join(' '));
      const template = this.workflow(templateWorkflowId);
      if (template.plan) throw new Error('Choose a standalone route for the queue.');
      if (template.projectId !== projectId) throw new Error('Workflow-Vorlage gehört zu einem anderen Projekt.');
      const card = this.card(cardId);
      this.endReturnedQueueRun(projectId, cardId);
      const flow = this.createWorkflow({ projectId, name: `${template.name}: ${card.title}`.slice(0, 200), cardIds: [cardId],
        steps: template.steps.map((step) => ({ ...step, id: randomUUID(), ...(ownFolder && step.agentId && { useWorktree: true }) })) });
      const activation = this.db.prepare('SELECT id FROM queue_activations WHERE project_id = ? AND ended_at IS NULL ORDER BY rowid DESC LIMIT 1')
        .get(projectId) as { id: string } | undefined;
      if (!activation) throw new Error('Queue activation is missing; no card was claimed.');
      this.db.prepare('INSERT INTO queue_runs (project_id, card_id, workflow_id, activation_id) VALUES (?, ?, ?, ?)')
        .run(projectId, cardId, flow.id, activation.id);
      this.saveProjectQueue({ projectId, state: 'running', templateWorkflowId, activeWorkflowId: null,
        activeWorkflowIds: [...queueWorkflowIds(queue), flow.id], pauseReason: null });
      return flow;
    })();
  }

  /** The card begins again from To Do, so its earlier route is over. Its runs stay in the history. */
  private endReturnedQueueRun(projectId: string, cardId: string): void {
    const old = this.db.prepare('SELECT workflow_id FROM queue_runs WHERE project_id = ? AND card_id = ?').pluck().get(projectId, cardId) as string | undefined;
    if (!old) return;
    this.db.prepare("UPDATE workflow_step_haltpoints SET state = 'cancelled', closed_at = ? WHERE workflow_id = ? AND state IN ('requested', 'reached')").run(now(), old);
    this.db.prepare("UPDATE workflows SET state = 'cancelled', updated_at = ? WHERE id = ? AND state <> 'done'").run(now(), old);
    for (const table of ['queue_run_holds', 'queue_launch_retries', 'queue_runs']) this.db.prepare(`DELETE FROM ${table} WHERE workflow_id = ?`).run(old);
  }

  /** Cards back in To Do begin again, so the queue does not go on with their earlier route. */
  releaseReturnedQueueCards(projectId: string): void {
    const active = queueWorkflowIds(this.projectQueue(projectId)), returned = new Set(this.db.prepare(returnedQueueRuns).pluck().all() as string[]);
    if (active.some(id => returned.has(id))) this.saveActiveQueueWorkflows(projectId, active.filter(id => !returned.has(id)));
  }

  /** The plain switch has one agent for all cards. A step that starts again takes the one that is chosen there now. */
  followQueueRoute(workflowId: string): void {
    const used = this.db.prepare(`SELECT a.template_workflow_id FROM queue_runs q JOIN queue_activations a ON a.id = q.activation_id WHERE q.workflow_id = ?`).pluck().get(workflowId) as string | null | undefined;
    const row = used && this.db.prepare('SELECT * FROM workflows WHERE id = ?').get(used) as WorkflowRow | undefined;
    if (!row || !isQueueRoute(workflow(row))) return;
    const { steps } = workflow(row), flow = this.workflow(workflowId);
    this.db.prepare('UPDATE workflows SET steps_json = ? WHERE id = ?').run(json(flow.steps.map((step, index) => {
      const now = steps[index];
      // Whoever built it does not review it.
      const builtIt = step.qualityReview && !!now?.agentId && (flow.steps.slice(0, flow.currentStep).some(({ agentId }) => agentId === now.agentId)
        || flow.cardIds.some(id => workedOn(this.db, workflowId, id, now.agentId!)));
      return index < flow.currentStep || !step.agentId || !now?.agentId || builtIt ? step : { ...step, agentId: now.agentId, model: now.model, effort: now.effort };
    })), workflowId);
  }

  /** A card that the queue claimed, waits for a person and has no agent any more. */
  private idleQueueRoute(projectId: string, workflowId: string): Workflow {
    const flow = this.workflow(workflowId);
    const run = this.db.prepare('SELECT card_id FROM queue_runs WHERE project_id = ? AND workflow_id = ?').get(projectId, workflowId) as { card_id: string } | undefined;
    if (!run || flow.projectId !== projectId || flow.cardIds.length !== 1 || flow.cardIds[0] !== run.card_id) throw new Error('Keine gültige Queue-Zuordnung für diesen Workflow.');
    if (this.db.prepare("SELECT 1 FROM sessions WHERE card_id = ? AND state = 'running'").get(run.card_id)) throw new Error('Ein Agent läuft noch; zuerst die Sitzung beenden.');
    if (this.db.prepare("SELECT 1 FROM workflow_progress WHERE workflow_id = ? AND state = 'running' LIMIT 1").get(workflowId)) throw new Error('Der Workflow hat noch einen laufenden Schritt.');
    return flow;
  }

  /** Puts the card away for good. Its history stays, its route can no longer be continued. */
  skipQueuedCard(input: { projectId: string; workflowId: string; reason: string }): ProjectQueue {
    const reason = typeof input.reason === 'string' ? input.reason.trim() : '';
    if (reason.length < 3 || reason.length > 500) throw new Error('Bitte einen Grund mit 3 bis 500 Zeichen angeben.');
    return this.db.transaction(() => {
      const queue = this.projectQueue(input.projectId);
      const active = queueWorkflowIds(queue);
      const held = this.db.prepare("SELECT 1 FROM queue_run_holds WHERE workflow_id = ? AND kind = 'route'").get(input.workflowId);
      if (!held && (queue.state === 'running' || !active.includes(input.workflowId))) throw new Error('Nur der aktive angehaltene Queue-Workflow kann übersprungen werden.');
      if (this.idleQueueRoute(input.projectId, input.workflowId).state !== 'paused') throw new Error('Der Queue-Workflow ist nicht pausiert.');
      this.db.prepare('INSERT INTO queue_run_skips (workflow_id, reason, skipped_at) VALUES (?, ?, ?)').run(input.workflowId, reason, now());
      this.db.prepare('DELETE FROM queue_run_holds WHERE workflow_id = ?').run(input.workflowId);
      if (!active.includes(input.workflowId)) return queue;
      const rest = active.filter(id => id !== input.workflowId);
      return this.saveProjectQueue({ projectId: input.projectId, state: queue.state, templateWorkflowId: queue.templateWorkflowId, activeWorkflowId: null, activeWorkflowIds: rest,
        pauseReason: queue.state !== 'paused' ? null : rest.length ? queue.pauseReason : 'Queue-Karte ausdrücklich übersprungen. Verlauf prüfen und Queue für die nächste Karte fortsetzen.' });
    })();
  }

  /** The queue goes on without this card. 'route': its route waits for a person. 'check': the route is done, but its result did not pass. */
  holdQueuedCard(input: { projectId: string; workflowId: string; reason: string; kind: 'route' | 'check' }): ProjectQueue {
    return this.db.transaction(() => {
      const queue = this.projectQueue(input.projectId);
      if (!queueWorkflowIds(queue).includes(input.workflowId)) throw new Error('Queue continuation is not active for this workflow.');
      const flow = this.idleQueueRoute(input.projectId, input.workflowId);
      if (flow.state === 'running') throw new Error('The workflow still has a running step.');
      this.db.prepare(`INSERT INTO queue_run_holds (workflow_id, reason, held_at, kind, column_id) VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(workflow_id) DO UPDATE SET reason = excluded.reason, held_at = excluded.held_at, kind = excluded.kind, column_id = excluded.column_id`)
        .run(input.workflowId, input.reason.slice(0, 500), now(), input.kind, this.card(flow.cardIds[0]!).columnId);
      return this.saveActiveQueueWorkflows(input.projectId, queueWorkflowIds(queue).filter(id => id !== input.workflowId));
    }).immediate();
  }

  /** Cards set aside whose route a person continued. The queue looks after them again. */
  takeBackHeldQueueCards(projectId: string): string[] {
    const ids = this.db.prepare(`SELECT h.workflow_id FROM queue_run_holds h JOIN queue_runs q ON q.workflow_id = h.workflow_id
      JOIN workflows w ON w.id = h.workflow_id WHERE q.project_id = ? AND h.kind = 'route' AND w.state IN ('running', 'done') ORDER BY h.held_at, h.rowid`)
      .pluck().all(projectId) as string[];
    if (ids.length) this.takeBackQueueCards(projectId, ids);
    return ids;
  }
  takeBackQueueCards(projectId: string, workflowIds: string[]): void {
    this.db.transaction(() => {
      this.db.prepare('DELETE FROM queue_run_holds WHERE workflow_id IN (SELECT value FROM json_each(?))').run(json(workflowIds));
      this.saveActiveQueueWorkflows(projectId, [...new Set([...queueWorkflowIds(this.projectQueue(projectId)), ...workflowIds])]);
    }).immediate();
  }

  /** The route of a card ended outside of the queue. A queue that stopped because of it says so and waits for the person as before. */
  leaveQueue(projectId: string, workflowId: string): void {
    for (const table of ['queue_run_holds', 'queue_launch_retries']) this.db.prepare(`DELETE FROM ${table} WHERE workflow_id = ?`).run(workflowId);
    const queue = this.projectQueue(projectId), active = queueWorkflowIds(queue), rest = active.filter(id => id !== workflowId);
    if (rest.length === active.length) return;
    this.saveProjectQueue({ projectId, state: queue.state, templateWorkflowId: queue.templateWorkflowId, activeWorkflowId: null, activeWorkflowIds: rest,
      pauseReason: queue.state !== 'paused' || rest.length ? queue.pauseReason : 'Das Ergebnis der Karte ist im Projekt. Setze die Automatik für die nächste Karte fort.' });
  }

  /** Changes only which routes the queue is working on. */
  saveActiveQueueWorkflows(projectId: string, activeWorkflowIds: string[]): ProjectQueue {
    const queue = this.projectQueue(projectId);
    return this.saveProjectQueue({ projectId, state: queue.state, templateWorkflowId: queue.templateWorkflowId, activeWorkflowId: null, activeWorkflowIds, pauseReason: queue.pauseReason });
  }

  column(id: string): Column { return column(required(this.db.prepare('SELECT * FROM columns WHERE id = ?').get(id) as ColumnRow | undefined, 'Column not found')); }
  createColumn(input: { projectId: string; name: string; autoStart?: boolean; agentId?: string | null; model?: string | null; effort?: ColumnEffort | null }): Column {
    return this.db.transaction(() => {
      this.project(input.projectId);
      if (input.autoStart === true && this.projectQueue(input.projectId).state === 'running')
        throw new Error('Pause the project queue before enabling another automatic column start.');
      const name = trimmed(input.name, 'Column name');
      const names = this.db.prepare('SELECT name FROM columns WHERE project_id = ?').all(input.projectId) as Array<{ name: string }>;
      if (names.some((item) => item.name.toLocaleLowerCase('de-DE') === name.toLocaleLowerCase('de-DE'))) throw new Error('Spaltenname existiert in diesem Projekt bereits.');
      const selectedAgent = input.agentId ? this.agent(input.agentId) : null;
      const settings = columnSettings(selectedAgent?.kind ?? null, input.model, input.effort);
      const row: Column = { id: randomUUID(), projectId: input.projectId, name, position: (this.db.prepare('SELECT COALESCE(MAX(position), -1) + 1 AS next FROM columns WHERE project_id = ?').get(input.projectId) as { next: number }).next, autoStart: input.autoStart === true, agentId: input.agentId ?? null, tint: 'default', ...settings };
      if (row.autoStart && !row.agentId) throw new Error('Für automatischen Start zuerst einen Spaltenagenten wählen.');
      this.db.prepare('INSERT INTO columns (id, project_id, name, position, auto_start, agent_id, model, effort) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(row.id, row.projectId, row.name, row.position, Number(row.autoStart), row.agentId, row.model, row.effort);
      return row;
    }).immediate();
  }
  updateColumn(input: { id: string; name?: string; autoStart?: boolean; agentId?: string | null; model?: string | null; effort?: ColumnEffort | null; tint?: ColumnTint }): Column {
    return this.db.transaction(() => {
      const old = this.column(input.id);
      const name = input.name === undefined ? old.name : trimmed(input.name, 'Column name');
      if (name !== old.name) {
        requireReviewedColumn(this.db,old.projectId,old.id,name);
        const others = this.db.prepare('SELECT name FROM columns WHERE project_id = ? AND id <> ?').all(old.projectId, old.id) as Array<{ name: string }>;
        if (others.some((item) => item.name.toLocaleLowerCase('de-DE') === name.toLocaleLowerCase('de-DE'))) throw new Error('Spaltenname existiert in diesem Projekt bereits.');
        if (old.name.toLocaleLowerCase('de-DE') === 'to do' && name.toLocaleLowerCase('de-DE') !== 'to do' && this.projectQueue(old.projectId).state !== 'off') throw new Error('To-Do-Spalte erst nach Ausschalten der Warteschlange umbenennen.');
      }
      const agentId = input.agentId === undefined ? old.agentId : input.agentId;
      const selectedAgent = agentId ? this.agent(agentId) : null;
      const settings = columnSettings(selectedAgent?.kind ?? null, input.model === undefined ? old.model : input.model, input.effort === undefined ? old.effort : input.effort);
      const value = { ...old, name, autoStart: input.autoStart ?? old.autoStart, agentId, tint: input.tint === undefined ? old.tint ?? 'default' : columnTint(input.tint), ...settings };
      if (value.autoStart && !value.agentId) throw new Error('Für automatischen Start zuerst einen Spaltenagenten wählen.');
      const queue = this.projectQueue(old.projectId);
      if (queue.state === 'running') {
        if (!old.autoStart && value.autoStart)
          throw new Error('Pause the project queue before enabling another automatic column start.');
        const usedByRoute = [queue.templateWorkflowId, ...queueWorkflowIds(queue)].some((workflowId) =>
          workflowId && this.workflow(workflowId).steps.some((step) => step.columnId === old.id));
        if (usedByRoute && (value.agentId !== old.agentId || value.model !== old.model
          || value.effort !== old.effort || value.autoStart !== old.autoStart))
          throw new Error('Pause the project queue before changing launch settings of a column in its route.');
      }
      this.db.prepare('UPDATE columns SET name = ?, auto_start = ?, agent_id = ?, model = ?, effort = ?, tint = ? WHERE id = ?').run(value.name, Number(value.autoStart), value.agentId, value.model, value.effort, value.tint, input.id);
      return value;
    }).immediate();
  }
  reorderColumn(input: import('../shared/team-board-column').LocalColumnMove): Column {
    if ('direction' in input && (input.direction !== 'left' && input.direction !== 'right' || 'targetColumnId' in input))
      throw new Error('Ungültige Spaltenrichtung.');
    return this.db.transaction(() => {
      const current = this.column(input.id);
      const columns = (this.db.prepare('SELECT * FROM columns WHERE project_id = ? ORDER BY position, id').all(current.projectId) as ColumnRow[]).map(column);
      const index = columns.findIndex((item) => item.id === current.id);
      const target = 'direction' in input ? index + (input.direction === 'left' ? -1 : 1)
        : columns.findIndex(item => item.id === input.targetColumnId);
      if (!('direction' in input)) {
        const workspaceId = this.db.prepare('SELECT workspace_id FROM team_projects WHERE project_id=?').pluck().get(current.projectId) ?? null;
        if (input.projectId !== current.projectId || input.workspaceId !== workspaceId || index === target ||
          input.expectedOrder !== columnOrderRevision(this.db, current.projectId) || this.projectQueue(current.projectId).state === 'running')
          throw new Error('Die Spalten haben sich geändert oder die Warteschlange läuft.');
      }
      if (!columns[target]) throw new Error('Spalte ist bereits am Rand des Boards.');
      const reordered = columns.slice();
      reordered.splice(index, 1);
      reordered.splice(target, 0, current);
      const update = this.db.prepare('UPDATE columns SET position = ? WHERE id = ?');
      for (let i = Math.min(index, target); i <= Math.max(index, target); i++)
        update.run(columns[i]!.position, reordered[i]!.id);
      return this.column(current.id);
    }).immediate();
  }
  applyColumnPlan(input: import('../shared/column-plan').ColumnPlan) { return applyColumnPlan(this, input); }
  saveProjectLabel(input: ProjectLabelChange) { this.project(input.projectId); return saveProjectLabel(this.db, input); }
  deleteProjectLabel(input: ProjectLabelRemoval) { this.project(input.projectId); return deleteProjectLabel(this.db, input); }
  deleteColumn(id: string): void {
    this.db.transaction(() => {
      const target = this.column(id);
      const columns = (this.db.prepare('SELECT * FROM columns WHERE project_id = ? ORDER BY position, id').all(target.projectId) as ColumnRow[]).map(column);
      if (columns.length <= 1) throw new Error('Die letzte Board-Spalte kann nicht gelöscht werden.');
      if (trashSummary(this.db, target.projectId)?.columnIds.includes(id)) throw new Error('Stelle zuerst die Karten dieser Spalte im Papierkorb wieder her.');
      if (this.db.prepare('SELECT 1 FROM cards WHERE column_id = ? LIMIT 1').get(id)) throw new Error('Spalte enthält noch aktive oder archivierte Karten.');
      // Without its column the plain switch of the queue is simply not set up any more.
      if (this.projectQueue(target.projectId).state === 'off') for (const { id: route } of this.db.prepare(`SELECT id FROM workflows w WHERE project_id = ? AND card_ids_json = '[]' AND state = 'draft'
        AND EXISTS (SELECT 1 FROM json_each(w.steps_json) step WHERE json_extract(step.value, '$.columnId') = ?)`).all(target.projectId, id) as Array<{ id: string }>) this.deleteDraftWorkflow(route);
      const workflows = this.db.prepare('SELECT steps_json FROM workflows WHERE project_id = ?').all(target.projectId) as Array<{ steps_json: string }>;
      if (workflows.some((row) => parseArray<WorkflowStep>(row.steps_json).some((step) => step.columnId === id))) throw new Error('Spalte wird noch von einem Workflow verwendet.');
      if (target.name.trim().toLocaleLowerCase('de-DE') === 'to do' && this.projectQueue(target.projectId).state !== 'off') throw new Error('To-Do-Spalte erst nach Ausschalten der Warteschlange löschen.');
      this.db.prepare('DELETE FROM columns WHERE id = ?').run(id);
      const update = this.db.prepare('UPDATE columns SET position = ? WHERE id = ?');
      columns.filter((item) => item.id !== id).forEach((item, index) => update.run(index, item.id));
    })();
  }
  card(id: string): Card {
    // A trashed card stays readable as an archived one, so its runs, proofs and references keep working until it is restored.
    return card(required(this.db.prepare('SELECT * FROM cards WHERE id = ?').get(id) as CardRow | undefined, 'Card not found'));
  }
  createCard(input: { projectId: string; columnId: string; title: string; description?: string; priority?: CardPriority; labels?: string[] }): Card {
    const destination = this.column(input.columnId);
    if (destination.projectId !== input.projectId) throw new Error('Column belongs to another project');
    const stamp = now();
    const value: Card = { id: randomUUID(), projectId: input.projectId, columnId: input.columnId, title: trimmed(input.title, 'Card title'), description: optionalText(input.description ?? '', 'Card description'), priority: cardPriority(input.priority ?? 'none'), labels: cardLabels(input.labels ?? []), wireframeRequired: false, position: (this.db.prepare('SELECT COALESCE(MAX(position), -1) + 1 AS next FROM cards WHERE column_id = ?').get(input.columnId) as { next: number }).next, createdAt: stamp, updatedAt: stamp, archivedAt: null, assigneeMemberId: null, plannedDueDate: null, completedAt: null, planningArea: null, nextStep: null };
    this.db.transaction(() => {
      this.db.prepare('INSERT INTO cards (id, project_id, column_id, title, description, position, created_at, updated_at, archived_at, priority, labels_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?)').run(value.id, value.projectId, value.columnId, value.title, value.description, value.position, value.createdAt, value.updatedAt, value.priority, json(value.labels));
      rememberLabels(this.db, value.projectId, value.labels);
      indexCardEdit(this, value.projectId, value.id);
    })();
    return value;
  }
  updateCard(input: { id: string; title?: string; description?: string; priority?: CardPriority; labels?: string[]; wireframeRequired?: boolean; plannedDueDate?: string | null; planningArea?: string | null; nextStep?: string | null }): Card {
    const old = this.card(input.id);
    if (old.archivedAt) throw new Error('Archivierte Karte zuerst wiederherstellen.');
    assertNoTeamMemberRun(this.db, old.id);
    if (input.wireframeRequired !== undefined && typeof input.wireframeRequired !== 'boolean') throw new Error('Ungültige Wireframe-Einstellung.');
    if (input.wireframeRequired !== undefined && input.wireframeRequired !== old.wireframeRequired &&
      this.db.prepare("SELECT 1 FROM sessions WHERE card_id = ? AND state = 'running' LIMIT 1").get(input.id)) throw new Error('Laufenden Agenten zuerst stoppen, bevor die Wireframe-Einstellung geändert wird.');
    const plannedDueDate = input.plannedDueDate === undefined ? old.plannedDueDate ?? null : input.plannedDueDate;
    if (plannedDueDate !== null && (typeof plannedDueDate !== 'string' || !validCalendarDate(plannedDueDate))) throw new Error('Geplantes Datum muss ein gültiger Kalendertag sein.');
    const planningArea = input.planningArea === undefined ? old.planningArea ?? null : planningText(input.planningArea, 'Planning area', 80);
    const nextStep = input.nextStep === undefined ? old.nextStep ?? null : planningText(input.nextStep, 'Next step', 240);
    const value = { ...old, title: input.title === undefined ? old.title : trimmed(input.title, 'Card title'), description: input.description === undefined ? old.description : optionalText(input.description, 'Card description'), priority: input.priority === undefined ? old.priority : cardPriority(input.priority), labels: input.labels === undefined ? old.labels : cardLabels(input.labels), wireframeRequired: input.wireframeRequired ?? old.wireframeRequired, plannedDueDate, planningArea, nextStep, updatedAt: now() };
    this.db.transaction(() => {
      this.db.prepare('UPDATE cards SET title = ?, description = ?, priority = ?, labels_json = ?, wireframe_required = ?, planned_due_date = ?, planning_area = ?, next_step = ?, updated_at = ? WHERE id = ?').run(value.title, value.description, value.priority, json(value.labels), value.wireframeRequired ? 1 : 0, plannedDueDate, planningArea, nextStep, value.updatedAt, input.id);
      if (input.labels !== undefined) rememberLabels(this.db, value.projectId, value.labels);
      indexCardEdit(this, value.projectId, value.id);
      if (plannedDueDate !== (old.plannedDueDate ?? null)) this.db.prepare('INSERT INTO card_schedule_events (id, card_id, kind, before_value, after_value, recorded_at) VALUES (?, ?, ?, ?, ?, ?)')
        .run(randomUUID(), input.id, 'planned-date', old.plannedDueDate ?? null, plannedDueDate, value.updatedAt);
    })();
    return value;
  }
  setCardCompleted(input: { id: string; completed: boolean }): Card {
    if (typeof input.completed !== 'boolean') throw new Error('Ungültiger Abschlussstatus.');
    return this.db.transaction(() => {
      const old = this.card(input.id);
      if (old.archivedAt) throw new Error('Archivierte Karte zuerst wiederherstellen.');
      if (Boolean(old.completedAt) === input.completed) return old;
      if (input.completed) requireBoardReviews(this.db, old.projectId, old.id);
      assertNoTeamMemberRun(this.db, old.id);
      const stamp = now();
      const completedAt = input.completed ? stamp : null;
      this.db.prepare('UPDATE cards SET completed_at = ?, updated_at = ? WHERE id = ?').run(completedAt, stamp, input.id);
      this.db.prepare('INSERT INTO card_schedule_events (id, card_id, kind, before_value, after_value, recorded_at) VALUES (?, ?, ?, ?, ?, ?)')
        .run(randomUUID(), input.id, 'completion', old.completedAt ?? null, completedAt, stamp);
      return this.card(input.id);
    })();
  }
  cardScheduleEvents(cardId: string): CardScheduleEvent[] {
    this.card(cardId);
    const rows = this.db.prepare('SELECT id, card_id, kind, before_value, after_value, recorded_at FROM card_schedule_events WHERE card_id = ? ORDER BY recorded_at DESC, rowid DESC LIMIT 100').all(cardId) as Array<{ id: string; card_id: string; kind: CardScheduleEvent['kind']; before_value: string | null; after_value: string | null; recorded_at: string }>;
    return rows.map((row) => ({ id: row.id, cardId: row.card_id, kind: row.kind, before: row.before_value, after: row.after_value, recordedAt: row.recorded_at }));
  }
  moveCard(input: Parameters<import('../shared/types').StudioAPI['moveCard']>[0]): Card {
    const old = this.card(input.id);
    if (old.archivedAt) throw new Error('Archivierte Karte zuerst wiederherstellen.');
    assertNoTeamMemberRun(this.db, old.id);
    const destination = this.column(input.columnId);
    if (destination.projectId !== old.projectId) throw new Error('Cannot move a card to another project');
    return this.db.transaction(() => {
      requirePhaseApproval(this, old, destination, input.approval);
      if (destination.id !== old.columnId) requireBoardReviews(this.db, old.projectId, old.id, destination.name);
      const value = { ...old, columnId: destination.id, position: (this.db.prepare('SELECT COALESCE(MAX(position), -1) + 1 AS next FROM cards WHERE column_id = ?').get(destination.id) as { next: number }).next, updatedAt: now() };
      this.db.prepare('UPDATE cards SET column_id = ?, position = ?, updated_at = ? WHERE id = ?').run(value.columnId, value.position, value.updatedAt, input.id);
      if (reopenAdopted(this.db, old, destination, value.updatedAt)) value.completedAt = null;
      if (old.columnId !== destination.id) {
        const source = this.column(old.columnId);
        this.db.prepare('INSERT INTO card_column_events (id, card_id, from_column_id, to_column_id, from_column_name, to_column_name, recorded_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
          .run(randomUUID(), old.id, source.id, destination.id, source.name, destination.name, value.updatedAt);
      }
      return value;
    })();
  }
  bulkUpdateCards(input: BulkCardAction): Card[] {
    if (!input || !Array.isArray(input.cardIds) || input.cardIds.length < 1 || input.cardIds.length > 100 || input.cardIds.some((id) => typeof id !== 'string' || !id.trim()) || new Set(input.cardIds).size !== input.cardIds.length) throw new Error('Wähle 1 bis 100 unterschiedliche Karten.');
    if (input.action !== 'move' && input.action !== 'archive' && input.action !== 'priority' && input.action !== 'labels') throw new Error('Ungültige Sammelaktion.');
    const priority = input.action === 'priority' ? cardPriority(input.priority) : null;
    return this.db.transaction(() => {
      this.project(input.projectId);
      // A running queue may claim or launch cards when the board changes. Require an explicit pause first.
      if (this.projectQueue(input.projectId).state === 'running') throw new Error('Warteschlange vor einer Sammelaktion pausieren.');
      const destination = input.action === 'move' ? this.column(input.columnId) : null;
      if (destination && destination.projectId !== input.projectId) throw new Error('Zielspalte gehört zu einem anderen Projekt.');
      const cards = input.cardIds.map((id) => this.card(id));
      if (cards.some((item) => item.projectId !== input.projectId)) throw new Error('Karte gehört zu einem anderen Projekt.');
      if (cards.some((item) => item.archivedAt)) throw new Error('Archivierte Karte zuerst wiederherstellen.');
      // An active member reservation blocks the action even if the owner refreshes the revision.
      for (const item of cards) assertNoTeamMemberRun(this.db, item.id);
      const shared = Boolean(this.db.prepare('SELECT 1 FROM team_projects WHERE project_id = ?').get(input.projectId));
      if (shared) {
        const revision = this.db.prepare('SELECT content_revision AS revision FROM cards WHERE id = ?');
        for (const id of input.cardIds) {
          const saved = revision.get(id) as { revision: number } | undefined;
          if (!saved || input.expectedRevisions?.[id] !== saved.revision)
            throw new Error('Eine Teamkarte wurde geändert. Prüfe die Auswahl erneut.');
        }
      }
      const selected = new Set(input.cardIds);
      const runningSessions = this.db.prepare(`SELECT card_id FROM ${occupiedSessions} WHERE project_id=@projectId`)
        .all({ projectId: input.projectId, ...pendingExits(this.db) }) as Array<{ card_id: string }>;
      if (runningSessions.some((row) => selected.has(row.card_id))) throw new Error('Laufende Agentensitzung zuerst stoppen.');
      const workflows = this.db.prepare("SELECT card_ids_json FROM workflows WHERE project_id = ? AND state IN ('running', 'paused')").all(input.projectId) as Array<{ card_ids_json: string }>;
      if (workflows.some((row) => parseArray<string>(row.card_ids_json).some((id) => selected.has(id)))) throw new Error('Aktiven Workflow mit ausgewählter Karte zuerst beenden.');
      const stamp = now();
      if (input.action === 'labels') {
        const assign = labelAssignment(this.db, input.projectId, input.add, input.remove);
        const update = this.db.prepare('UPDATE cards SET labels_json = ?, updated_at = ? WHERE id = ?');
        for (const item of cards) {
          const labels = assign(item.labels);
          if (json(labels) !== json(item.labels)) update.run(json(labels), stamp, item.id);
        }
      } else if (input.action === 'archive') {
        for (const item of cards) this.writeArchiveState(item, true, stamp, shared);
      } else if (priority !== null) {
        const update = this.db.prepare('UPDATE cards SET priority = ?, updated_at = ? WHERE id = ?');
        for (const item of cards) if (item.priority !== priority) update.run(priority, stamp, item.id);
      } else {
        const update = this.db.prepare(`UPDATE cards SET column_id = ?, position = ?, updated_at = ?,
          content_revision = content_revision + ? WHERE id = ?`);
        const record = this.db.prepare('INSERT INTO card_column_events (id, card_id, from_column_id, to_column_id, from_column_name, to_column_name, recorded_at) VALUES (?, ?, ?, ?, ?, ?, ?)');
        let position = (this.db.prepare('SELECT COALESCE(MAX(position), -1) + 1 AS next FROM cards WHERE column_id = ?').get(destination!.id) as { next: number }).next;
        for (const item of cards) if (item.columnId !== destination!.id) {
          requirePhaseApproval(this, item, destination!);
          requireBoardReviews(this.db, input.projectId, item.id, destination!.name);
          update.run(destination!.id, position++, stamp, shared ? 1 : 0, item.id);
          reopenAdopted(this.db, item, destination!, stamp);
          record.run(randomUUID(), item.id, item.columnId, destination!.id, this.column(item.columnId).name, destination!.name, stamp);
        }
      }
      return cards.map((item) => this.card(item.id));
    })();
  }
  reorderCard(input: { id: string; direction: 'up' | 'down' }): Card {
    if (input.direction !== 'up' && input.direction !== 'down') throw new Error('Ungültige Kartenrichtung.');
    return this.db.transaction(() => {
      const current = this.card(input.id);
      if (current.archivedAt) throw new Error('Archivierte Karte zuerst wiederherstellen.');
      const rows = this.db.prepare('SELECT id, archived_at FROM cards WHERE column_id = ? ORDER BY position, created_at, id')
        .all(current.columnId) as Array<{ id: string; archived_at: string | null }>;
      const active = rows.filter((row) => !row.archived_at);
      const index = active.findIndex((row) => row.id === current.id);
      const neighbor = active[index + (input.direction === 'up' ? -1 : 1)];
      if (!neighbor) throw new Error('Karte ist bereits am Rand der Spalte.');

      // Keep archived cards in their slots while swapping adjacent active cards.
      // Renumber in one transaction so legacy duplicate positions are repaired too.
      const from = rows.findIndex((row) => row.id === current.id);
      const to = rows.findIndex((row) => row.id === neighbor.id);
      [rows[from], rows[to]] = [rows[to]!, rows[from]!];
      const update = this.db.prepare('UPDATE cards SET position = ? WHERE id = ?');
      rows.forEach((row, position) => update.run(position, row.id));
      return this.card(current.id);
    })();
  }
  private writeArchiveState(card: Card, archive: boolean, stamp: string, shared: boolean) {
    if (shared) guardSharedArchive(this.db, card.projectId, card.id, archive);
    this.db.prepare('UPDATE cards SET archived_at=?, updated_at=?, content_revision=content_revision+? WHERE id=?')
      .run(archive ? stamp : null, stamp, Number(shared), card.id);
  }
  setCardArchived(input: Parameters<import('../shared/types').StudioAPI['setCardArchived']>[0]): Card {
    if (typeof input.archived !== 'boolean') throw new Error('Archivstatus muss wahr oder falsch sein.');
    return this.db.transaction(() => {
      const old = this.card(input.id);
      const team = this.db.prepare('SELECT workspace_id FROM team_projects WHERE project_id=?').pluck().get(old.projectId) as string | undefined;
      const expected = input.expected;
      if (expected !== undefined) {
        if (!expected || expected.projectId !== old.projectId || expected.columnId !== old.columnId ||
          expected.title !== old.title || expected.updatedAt !== old.updatedAt || expected.archivedAt !== old.archivedAt ||
          (team ? expected.team?.workspaceId !== team || expected.team.revision !==
            this.db.prepare('SELECT content_revision FROM cards WHERE id=?').pluck().get(old.id) : expected.team !== null))
          throw new Error('Die Karte wurde geändert. Prüfe den aktuellen Stand erneut.');
        if (this.projectQueue(old.projectId).state === 'running') throw new Error('Warteschlange vor der Archivänderung pausieren.');
      }
      if (Boolean(old.archivedAt) === input.archived) return old;
      if (input.archived) assertNoTeamMemberRun(this.db, old.id);
      const shared = Boolean(team);
      if (input.archived && !shared) {
        if (cardSessionOccupied(this.db, old.id)) throw new Error('Laufende Agentensitzung zuerst stoppen.');
        const running = this.db.prepare("SELECT card_ids_json FROM workflows WHERE project_id = ? AND state = 'running'").all(old.projectId) as Array<{ card_ids_json: string }>;
        if (running.some((row) => parseArray<string>(row.card_ids_json).includes(old.id))) throw new Error('Laufenden Workflow mit dieser Karte zuerst pausieren.');
      }
      this.writeArchiveState(old, input.archived, now(), shared);
      return this.card(old.id);
    }).immediate();
  }

  previewCardDeletion(id: string): { canDelete: boolean; reason: string | null } {
    const target = this.card(id);
    if (this.db.prepare('SELECT 1 FROM team_projects WHERE project_id=?').get(target.projectId))
      return { canDelete: false, reason: 'Teamkarten können archiviert werden.' };
    if (this.projectQueue(target.projectId).state === 'running') return { canDelete: false, reason: 'Warteschlange vor dem Löschen pausieren.' };
    if (linkedInProjectChat(this.db, target.projectId, id))
      return { canDelete: false, reason: 'Diese Karte ist im Projektchat verknüpft. Archiviere sie, damit die Quelle erhalten bleibt.' };
    if (this.db.prepare("SELECT 1 FROM idea_match_links WHERE project_id=? AND source_kind='card' AND source_id=?").get(target.projectId, id))
      return { canDelete: false, reason: 'Diese Karte hat bereits Verlauf oder verknüpfte Daten. Archiviere sie, damit die Arbeit erhalten bleibt.' };
    const workflows = this.db.prepare('SELECT card_ids_json FROM workflows WHERE project_id = ?').all(target.projectId) as Array<{ card_ids_json: string }>;
    if (workflows.some((row) => parseArray<string>(row.card_ids_json).includes(id))) return { canDelete: false, reason: 'Diese Karte gehört zu einem Workflow. Archiviere sie, damit die Planung erhalten bleibt.' };
    const notes = this.db.prepare('SELECT links_json FROM notes WHERE project_id = ?').all(target.projectId) as Array<{ links_json: string }>;
    if (notes.some((row) => parseArray<string>(row.links_json).includes(id))) return { canDelete: false, reason: 'Diese Karte ist in einer Notiz verknüpft. Archiviere sie, damit der Zusammenhang erhalten bleibt.' };
    const tables = this.db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").all() as Array<{ name: string }>;
    for (const table of tables) {
      const tableName = `"${table.name.replaceAll('"', '""')}"`;
      const references = this.db.prepare(`PRAGMA foreign_key_list(${tableName})`).all() as Array<{ table: string; from: string }>;
      const columns = this.db.prepare(`PRAGMA table_info(${tableName})`).all() as Array<{ name: string }>;
      const cardColumns = new Set([...references.filter((item) => item.table === 'cards').map((item) => item.from),
        ...columns.filter((item) => /(?:^|_)card_id$/.test(item.name)).map((item) => item.name)]);
      for (const column of cardColumns) {
        const columnName = `"${column.replaceAll('"', '""')}"`;
        if (this.db.prepare(`SELECT 1 FROM ${tableName} WHERE ${columnName} = ? LIMIT 1`).get(id))
          return { canDelete: false, reason: 'Diese Karte hat bereits Verlauf oder verknüpfte Daten. Archiviere sie, damit die Arbeit erhalten bleibt.' };
      }
    }
    return { canDelete: true, reason: null };
  }

  deleteCard(id: string): void {
    this.db.transaction(() => {
      const preview = this.previewCardDeletion(id);
      if (!preview.canDelete) throw new Error(preview.reason ?? 'Diese Karte kann nicht gelöscht werden.');
      // Old clients provided only an ID. Do not silently reinterpret permanent deletion as a new, confirmed operation.
      throw new Error('Direktes Löschen ist nicht verfügbar. Verwende den Papierkorb.');
    }).immediate();
  }

  cardAttachments(cardId: string): CardAttachment[] {
    this.card(cardId);
    const rows = this.db.prepare('SELECT * FROM card_attachments WHERE card_id = ? ORDER BY added_at, id').all(cardId) as AttachmentRow[];
    return rows.map((row) => ({ id: row.id, cardId: row.card_id, name: row.name, size: row.size, addedAt: row.added_at, available: attachmentAvailable(row.path), canOpen: canOpenAttachment(row.name) }));
  }

  addCardAttachments(cardId: string, paths: string[]): CardAttachment[] {
    const card = this.card(cardId);
    if (card.archivedAt) throw new Error('Archivierte Karte zuerst wiederherstellen.');
    if (!Array.isArray(paths) || paths.length === 0 || paths.length > MAX_CARD_ATTACHMENTS) throw new Error('Wähle höchstens 20 Dateien.');
    const files = paths.map(checkedAttachmentPath);
    this.db.transaction(() => {
      const existing = new Set((this.db.prepare('SELECT path FROM card_attachments WHERE card_id = ?').all(cardId) as Array<{ path: string }>).map((row) => row.path));
      const added = new Set(files.map((file) => file.path).filter((path) => !existing.has(path)));
      if (existing.size + added.size > MAX_CARD_ATTACHMENTS) throw new Error('Eine Karte kann höchstens 20 Anhänge haben.');
      const insert = this.db.prepare('INSERT OR IGNORE INTO card_attachments (id, card_id, path, name, size, added_at) VALUES (?, ?, ?, ?, ?, ?)');
      for (const file of files) insert.run(randomUUID(), cardId, file.path, file.name, file.size, now());
    })();
    return this.cardAttachments(cardId);
  }

  attachmentPathForCard(input: { cardId: string; attachmentId: string }): string {
    this.card(input.cardId);
    const row = this.db.prepare('SELECT * FROM card_attachments WHERE id = ? AND card_id = ?').get(input.attachmentId, input.cardId) as AttachmentRow | undefined;
    if (!row) throw new Error('Anhang gehört nicht zu dieser Karte.');
    if (!attachmentAvailable(row.path)) throw new Error('Die verknüpfte Datei fehlt oder ihr Pfad hat sich geändert.');
    if (!canOpenAttachment(row.name)) throw new Error('Dieser Dateityp wird aus Sicherheitsgründen nicht geöffnet.');
    return row.path;
  }

  removeCardAttachment(input: { cardId: string; attachmentId: string }): void {
    const card = this.card(input.cardId);
    if (card.archivedAt) throw new Error('Archivierte Karte zuerst wiederherstellen.');
    const result = this.db.prepare('DELETE FROM card_attachments WHERE id = ? AND card_id = ?').run(input.attachmentId, input.cardId);
    if (result.changes !== 1) throw new Error('Anhang gehört nicht zu dieser Karte.');
  }

  previewTrelloImport(input: { projectId: string; json: string }): TrelloImportPreview {
    this.project(input.projectId);
    const parsed = parseTrelloBoard(input.json);
    const imported = new Map((this.db.prepare('SELECT source_id, card_id FROM trello_imports WHERE project_id = ?').all(input.projectId) as Array<{ source_id: string; card_id: string }>).map((row) => [row.source_id, row.card_id]));
    const importedIdeas = new Map((this.db.prepare(`SELECT source_id, idea_id FROM trello_idea_imports WHERE project_id = ? UNION ALL ${TEAM_SPLIT_SOURCES}`).all(input.projectId, input.projectId) as Array<{ source_id: string; idea_id: string }>).map((row) => [row.source_id, row.idea_id]));
    const cards = parsed.cards.map((item) => ({ ...item, importedCardId: imported.get(item.sourceId) ?? null, importedIdeaId: importedIdeas.get(item.sourceId) ?? null }));
    return {
      fingerprint: parsed.fingerprint,
      boardName: parsed.boardName,
      labels: matchedTrelloLabels(this.db, input.projectId, parsed.labels),
      cards,
      total: cards.length,
      eligible: cards.filter((item) => item.eligible && !item.importedCardId && !item.importedIdeaId).length,
      duplicates: cards.filter((item) => item.importedCardId !== null || item.importedIdeaId !== null).length,
    };
  }

  acceptTrelloImport(input: { projectId: string; columnId: string; columnByListId?: Record<string, string>; labelNames?: TrelloLabelNames; json: string; fingerprint: string; sourceIds: string[] }): TrelloImportResult {
    this.project(input.projectId);
    if (this.column(input.columnId).projectId !== input.projectId) throw new Error('Die Zielspalte gehört zu einem anderen Projekt.');
    const parsed = parseTrelloBoard(input.json);
    if (parsed.fingerprint !== input.fingerprint) throw new Error('Die Trello-Datei hat sich seit der Vorschau geändert. Bitte erneut prüfen.');
    if (!Array.isArray(input.sourceIds) || input.sourceIds.length === 0 || input.sourceIds.length > parsed.cards.length || new Set(input.sourceIds).size !== input.sourceIds.length) throw new Error('Bitte gültige Karten-IDs einmalig auswählen.');
    const sourceCards = new Map(parsed.cards.map((item) => [item.sourceId, item]));
    const columnByListId = new Map<string, string>();
    if (input.columnByListId !== undefined) {
      if (!input.columnByListId || typeof input.columnByListId !== 'object' || Array.isArray(input.columnByListId)) throw new Error('Ungültige Trello-Listen-Zuordnung.');
      const entries = Object.entries(input.columnByListId);
      if (entries.length > parsed.cards.length) throw new Error('Zu viele Trello-Listen-Zuordnungen.');
      const availableListIds = new Set(parsed.cards.map((item) => item.listId).filter((id): id is string => id !== null));
      for (const [listId, destinationId] of entries) {
        if (!availableListIds.has(listId) || typeof destinationId !== 'string') throw new Error('Eine Trello-Listen-Zuordnung ist ungültig.');
        if (this.column(destinationId).projectId !== input.projectId) throw new Error('Eine Zielspalte gehört zu einem anderen Projekt.');
        columnByListId.set(listId, destinationId);
      }
    }
    for (const sourceId of input.sourceIds) {
      const item = sourceCards.get(sourceId);
      if (!item || !item.eligible) throw new Error('Eine gewählte Trello-Karte kann nicht importiert werden.');
    }
    return this.db.transaction(() => {
      const created: Card[] = [];
      const skippedDuplicateIds: string[] = [];
      const used = new Set(input.sourceIds.flatMap(sourceId => sourceCards.get(sourceId)!.labelIds));
      const labels = trelloLabelTargets(this.db, input.projectId, parsed.labels.filter(label => used.has(label.id)), input.labelNames);
      const lookup = this.db.prepare('SELECT card_id FROM trello_imports WHERE project_id = ? AND source_id = ?');
      const ideaLookup = this.db.prepare('SELECT idea_id FROM trello_idea_imports WHERE project_id = ? AND source_id = ?');
      const insert = this.db.prepare('INSERT INTO trello_imports (project_id, source_id, card_id, imported_at) VALUES (?, ?, ?, ?)');
      const divided = new Set(this.db.prepare(TEAM_SPLIT_SOURCES).pluck().all(input.projectId));
      for (const sourceId of input.sourceIds) {
        if (lookup.get(input.projectId, sourceId) || ideaLookup.get(input.projectId, sourceId) || divided.has(sourceId)) {
          skippedDuplicateIds.push(sourceId);
          continue;
        }
        const item = sourceCards.get(sourceId)!;
        const cardLabelTargets = item.labelIds.map(id => labels.get(id)!);
        for (const label of cardLabelTargets) rememberLabels(this.db, input.projectId, [label.name], label.color);
        // Direct store insertion intentionally bypasses the IPC move-to-column auto-start path.
        const added = this.createCard({ projectId: input.projectId, columnId: (item.listId && columnByListId.get(item.listId)) || input.columnId, title: item.title, description: item.description, labels: [...new Set(cardLabelTargets.map(label => label.name))] });
        const newCard = item.archived ? this.setCardArchived({ id: added.id, archived: true }) : added;
        insert.run(input.projectId, sourceId, newCard.id, now());
        created.push(newCard);
      }
      return { created, skippedDuplicateIds };
    })();
  }

  agents(): AgentPreset[] { return (this.db.prepare(`${agentSelect} ORDER BY a.name`).all() as AgentRow[]).map(agent); }
  agent(id: string): AgentPreset { return agent(required(this.db.prepare(`${agentSelect} WHERE a.id = ?`).get(id) as AgentRow | undefined, 'Agent not found')); }
  agentCapabilityEvidence(): AgentCapabilityEvidence[] { return listAgentCapabilityEvidence(this.db); }
  recordAgentCapability(sessionId: string, capability: AgentCapability): void { recordAgentCapability(this.db, sessionId, capability); }
  saveAgent(input: Omit<AgentPreset, 'id'> & { id?: string }): AgentPreset {
    if (!['codex', 'claude', 'gemini', 'antigravity', 'custom'].includes(input.kind)) throw new Error('Invalid agent kind');
    if (input.role != null && !AGENT_ROLES.includes(input.role)) throw new Error('Invalid agent role');
    if (!Array.isArray(input.args) || input.args.length > 40 || input.args.some((arg) => typeof arg !== 'string' || arg.length > 1000 || /[\0\r\n]/.test(arg))) throw new Error('Invalid agent arguments');
    const command = trimmed(input.command, 'Agent command', 1000);
    if (/[\r\n]/.test(command)) throw new Error('Invalid agent command');
    const value: AgentPreset = { id: input.id ?? randomUUID(), name: trimmed(input.name, 'Agent name'), kind: input.kind, command, args: input.args, model: input.model ? trimmed(input.model, 'Model name', 200) : null, enabled: input.enabled === true };
    if (input.id && isRemovedAgent(this.db, input.id)) throw new Error('Dieses Agentenprofil wurde gelöscht. Hole es zuerst zurück.');
    const previous = input.id ? this.db.prepare('SELECT kind, command, args_json, model, enabled FROM agents WHERE id = ?').get(input.id) as Pick<AgentRow, 'kind' | 'command' | 'args_json' | 'model' | 'enabled'> | undefined : undefined;
    const launchChanged = Boolean(previous && (previous.kind !== value.kind || previous.command !== value.command || previous.args_json !== json(value.args) || previous.model !== value.model));
    if (launchChanged && this.db.prepare("SELECT 1 FROM sessions WHERE agent_id = ? AND state = 'running' LIMIT 1").get(value.id)) {
      throw new Error('Laufendes Agentenprofil zuerst stoppen, bevor Startparameter geändert werden.');
    }
    if (previous && (launchChanged || previous.enabled !== Number(value.enabled))
      && this.db.prepare(`SELECT 1 FROM project_queues q JOIN workflows w
        ON w.id IN (q.template_workflow_id, q.active_workflow_id) OR w.id IN (SELECT value FROM json_each(q.more_active_json))
        JOIN json_each(w.steps_json) step
        WHERE q.state = 'running' AND json_extract(step.value, '$.agentId') = ? LIMIT 1`).get(value.id)) {
      throw new Error('Pause the project queue before changing an agent used by its route.');
    }
    return this.db.transaction(() => {
      this.db.prepare('INSERT INTO agents (id, name, kind, command, args_json, model, enabled) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET name=excluded.name, kind=excluded.kind, command=excluded.command, args_json=excluded.args_json, model=excluded.model, enabled=excluded.enabled').run(value.id, value.name, value.kind, value.command, json(value.args), value.model, Number(value.enabled));
      // Clients that omit the role preserve it. Only an explicit null clears it.
      if (input.role === null) {
        this.db.prepare('DELETE FROM agent_profile_roles WHERE agent_id = ?').run(value.id);
      } else if (input.role !== undefined) {
        this.db.prepare('INSERT INTO agent_profile_roles (agent_id, role) VALUES (?, ?) ON CONFLICT(agent_id) DO UPDATE SET role=excluded.role').run(value.id, input.role);
      }
      if (launchChanged) clearAgentCapabilityEvidence(this.db, value.id);
      return this.agent(value.id);
    })();
  }

  latestSession(cardId: string): Session | null { const row = this.db.prepare('SELECT * FROM sessions WHERE card_id = ? ORDER BY started_at DESC, rowid DESC LIMIT 1').get(cardId) as SessionRow | undefined; return row ? this.shownSession(row) : null; }
  session(id: string): Session { return this.shownSession(required(this.db.prepare('SELECT * FROM sessions WHERE id = ?').get(id) as SessionRow | undefined, 'Session not found')); }
  /** Without the text of the run, which can be long. */
  sessionState(id: string): SessionState { return required(this.db.prepare('SELECT state FROM sessions WHERE id = ?').pluck().get(id) as SessionState | undefined, 'Session not found'); }
  sessionForProject(projectId: string, sessionId: string): Session {
    const row = this.db.prepare('SELECT * FROM sessions WHERE id = ? AND project_id = ?').get(sessionId, projectId) as SessionRow | undefined;
    if (!row) throw new Error('Sitzung gehört zu einem anderen Projekt oder wurde entfernt.');
    return this.shownSession(row);
  }
  startCodexRawLog(sessionId: string): void {
    const row = this.session(sessionId);
    if (row.state !== 'running' || this.agent(row.agentId).kind !== 'codex') throw new Error('Raw JSONL requires a running Codex session.');
    this.db.prepare("INSERT OR IGNORE INTO session_raw_logs (session_id, format) VALUES (?, 'codex-jsonl')").run(sessionId);
  }
  appendCodexRawLog(sessionId: string, text: string): void {
    if (!text) return;
    // JS length handles embedded NULs; SQLite length(TEXT) stops at the first NUL.
    this.db.transaction(() => {
      const row = this.db.prepare(`SELECT l.raw_text FROM session_raw_logs l
        JOIN sessions s ON s.id = l.session_id WHERE l.session_id = ? AND s.state = 'running'`)
        .get(sessionId) as { raw_text: string } | undefined;
      if (!row) return;
      const combined = row.raw_text + text;
      const removed = Math.max(0, combined.length - MAX_SESSION_RAW_LOG_CHARACTERS);
      this.db.prepare('UPDATE session_raw_logs SET raw_text = ?, truncated_characters = truncated_characters + ? WHERE session_id = ?')
        .run(removed ? combined.slice(removed) : combined, removed, sessionId);
    })();
  }
  sessionRawLogForProject(projectId: string, cardId: string, sessionId: string): SessionRawLog | null {
    const row = this.db.prepare(`SELECT l.raw_text, l.truncated_characters FROM sessions s
      LEFT JOIN session_raw_logs l ON l.session_id = s.id
      WHERE s.id = ? AND s.project_id = ? AND s.card_id = ?`).get(sessionId, projectId, cardId) as { raw_text: string | null; truncated_characters: number | null } | undefined;
    if (!row) throw new Error('Session does not belong to the selected project and card.');
    return row.raw_text === null ? null : { projectId, cardId, sessionId, format: 'codex-jsonl', text: row.raw_text, truncatedCharacters: row.truncated_characters ?? 0 };
  }
  interruptedSessions(projectId: string): InterruptedSessionReview[] {
    this.project(projectId);
    const rows = this.db.prepare(`SELECT s.id AS session_id, s.project_id, s.card_id, c.title AS card_title, a.name AS agent_name, s.interrupted_at, s.worktree_path
      FROM sessions s JOIN cards c ON c.id = s.card_id JOIN agents a ON a.id = s.agent_id
      WHERE s.project_id = ? AND s.interrupted_at IS NOT NULL AND s.interruption_reviewed_at IS NULL
      ORDER BY s.interrupted_at DESC, s.id DESC LIMIT 100`).all(projectId) as Array<{
        session_id: string; project_id: string; card_id: string; card_title: string;
        agent_name: string; interrupted_at: string; worktree_path: string | null;
      }>;
    return rows.map((row) => ({
      sessionId: row.session_id, projectId: row.project_id, cardId: row.card_id,
      cardTitle: row.card_title, agentName: row.agent_name, interruptedAt: row.interrupted_at,
      worktreePath: row.worktree_path,
    }));
  }
  acknowledgeInterruptedSession(input: { projectId: string; sessionId: string }): void {
    this.project(input.projectId);
    const changed = this.db.prepare(`UPDATE sessions SET interruption_reviewed_at = ?
      WHERE id = ? AND project_id = ? AND state = 'failed'
        AND interrupted_at IS NOT NULL AND interruption_reviewed_at IS NULL`)
      .run(now(), input.sessionId, input.projectId);
    if (changed.changes !== 1) throw new Error('Unterbrechung wurde bereits geprüft oder gehört nicht zu diesem Projekt.');
  }
  commandTerminals(projectId: string): CommandTerminal[] {
    this.project(projectId);
    return (this.db.prepare('SELECT * FROM command_terminals WHERE project_id = ? ORDER BY started_at DESC, rowid DESC LIMIT 30').all(projectId) as CommandTerminalRow[]).map(commandTerminal);
  }
  commandTerminal(id: string): CommandTerminal {
    return commandTerminal(required(this.db.prepare('SELECT * FROM command_terminals WHERE id = ?').get(id) as CommandTerminalRow | undefined, 'Terminal nicht gefunden.'));
  }
  activeCommandTerminalForCard(cardId: string): CommandTerminal | null {
    const row = this.db.prepare("SELECT * FROM command_terminals WHERE card_id = ? AND state = 'running' LIMIT 1").get(cardId) as CommandTerminalRow | undefined;
    return row ? commandTerminal(row) : null;
  }
  createCommandTerminal(input: { projectId: string; shell: CommandShell; cardId?: string | null; worktreePath?: string | null }): CommandTerminal {
    this.project(input.projectId);
    if (input.shell !== 'powershell' && input.shell !== 'cmd') throw new Error('Ungültige Shell.');
    if (this.db.prepare("SELECT 1 FROM command_terminals WHERE project_id = ? AND state = 'running' LIMIT 1").get(input.projectId)) throw new Error('Im Projekt läuft bereits ein Befehlsterminal.');
    if (input.cardId && this.card(input.cardId).projectId !== input.projectId) throw new Error('Karte gehört zu einem anderen Projekt.');
    if (Boolean(input.cardId) !== Boolean(input.worktreePath)) throw new Error('Karte und Worktree-Pfad müssen zusammen angegeben werden.');
    const value: CommandTerminal = { id: randomUUID(), projectId: input.projectId, shell: input.shell, state: 'running', startedAt: now(), endedAt: null, exitCode: null, output: '', cardId: input.cardId ?? null, worktreePath: input.worktreePath ?? null };
    this.db.prepare('INSERT INTO command_terminals (id, project_id, shell, state, started_at, ended_at, exit_code, output, card_id, worktree_path) VALUES (?, ?, ?, ?, ?, NULL, NULL, ?, ?, ?)').run(value.id, value.projectId, value.shell, value.state, value.startedAt, value.output, value.cardId, value.worktreePath);
    return value;
  }
  appendCommandOutput(id: string, text: string): void {
    if (!text) return;
    this.db.prepare('UPDATE command_terminals SET output = substr(output || ?, -100000) WHERE id = ? AND state = ?').run(text.slice(-100000), id, 'running');
  }
  finishCommandTerminal(id: string, state: Exclude<SessionState, 'running'>, exitCode: number | null): CommandTerminal {
    this.db.prepare("UPDATE command_terminals SET state = ?, ended_at = ?, exit_code = ? WHERE id = ? AND state = 'running'").run(state, now(), exitCode, id);
    return this.commandTerminal(id);
  }
  searchSessionTranscripts(projectId: string, query: string): SessionSearchHit[] {
    this.project(projectId);
    return searchSessionTranscripts(this.db, projectId, query);
  }
  createSession(input: { cardId: string; agentId: string; worktreePath?: string | null; codexThreadId?: string | null; codexEphemeral?: boolean }): Session {
    const source = this.card(input.cardId);
    if (source.archivedAt) throw new Error('Archivierte Karte zuerst wiederherstellen.');
    requireReviewableLaunch(this.db,source.id,this.column(source.columnId).name);
    const selectedAgent = this.agent(input.agentId);
    if (input.codexEphemeral !== undefined && typeof input.codexEphemeral !== 'boolean') throw new Error('Ungültiger Codex-Laufmodus.');
    if (input.codexEphemeral && (!['codex', 'claude'].includes(selectedAgent.kind) || input.codexThreadId)) throw new Error('Ein Einzellauf meldet sein Gespräch erst selbst.');
    if (input.codexThreadId && (this.agent(input.agentId).kind !== 'codex' || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(input.codexThreadId))) throw new Error('Ungültige Codex-Gesprächs-ID.');
    const value: Session = { id: randomUUID(), projectId: source.projectId, cardId: source.id, agentId: input.agentId, state: 'running', startedAt: now(), endedAt: null, exitCode: null, output: '', lastOutputAt: null, worktreePath: input.worktreePath ?? null, codexThreadId: input.codexThreadId ?? null, codexEphemeral: input.codexEphemeral === true };
    this.db.transaction(() => {
      // A member device may have claimed this card during local launch preparation.
      assertNoTeamMemberRun(this.db, source.id);
      this.db.prepare('INSERT INTO sessions (id, project_id, card_id, agent_id, state, started_at, ended_at, exit_code, output, worktree_path, codex_thread_id, codex_ephemeral) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').run(value.id, value.projectId, value.cardId, value.agentId, value.state, value.startedAt, value.endedAt, value.exitCode, value.output, value.worktreePath, value.codexThreadId, Number(value.codexEphemeral));
      this.db.prepare("INSERT INTO session_usage_origins (session_id, origin, agent_name, agent_role) VALUES (?, 'direct', ?, ?)")
        .run(value.id, selectedAgent.name, selectedAgent.role ?? null);
      rememberManagerDecisions(this, value);
    })();
    return value;
  }
  linkCodexThread(sessionId: string, threadId: string): void {
    if (!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(threadId)) throw new Error('Ungültige Codex-Gesprächs-ID.');
    const row = this.session(sessionId);
    const { kind } = this.agent(row.agentId);
    // Claude Code opens its own conversations in the terminal. Only a run that this app may continue is linked.
    if (!(kind === 'codex' || kind === 'claude' && row.codexEphemeral) || row.state !== 'running') throw new Error('Das Gespräch kann diesem Lauf nicht zugeordnet werden.');
    const changed = this.db.prepare("UPDATE sessions SET codex_thread_id = ? WHERE id = ? AND state = 'running' AND (codex_thread_id IS NULL OR codex_thread_id = ?)").run(threadId, sessionId, threadId);
    if (changed.changes !== 1) throw new Error('Codex-Gesprächs-ID der Sitzung widerspricht der vorhandenen Zuordnung.');
  }
  cardWorktree(cardId: string): CardWorktree | null {
    const row = this.db.prepare('SELECT * FROM card_worktrees WHERE card_id = ?').get(cardId) as WorktreeRow | undefined;
    return row ? { cardId: row.card_id, projectId: row.project_id, sourceRoot: row.source_root, path: row.path, branch: row.branch, createdAt: row.created_at } : null;
  }
  cardWorktreesForProject(projectId: string): CardWorktree[] {
    this.project(projectId);
    const rows = this.db.prepare('SELECT * FROM card_worktrees WHERE project_id = ? ORDER BY created_at, card_id').all(projectId) as WorktreeRow[];
    return rows.map((row) => ({ cardId: row.card_id, projectId: row.project_id, sourceRoot: row.source_root, path: row.path, branch: row.branch, createdAt: row.created_at }));
  }
  saveCardWorktree(input: Omit<CardWorktree, 'createdAt'>): CardWorktree {
    const source = this.card(input.cardId);
    if (source.projectId !== input.projectId) throw new Error('Worktree card belongs to another project');
    const value: CardWorktree = { ...input, createdAt: now() };
    this.db.prepare('INSERT INTO card_worktrees (card_id, project_id, source_root, path, branch, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(value.cardId, value.projectId, value.sourceRoot, value.path, value.branch, value.createdAt);
    return value;
  }
  appendOutput(id: string, text: string): void {
    if (!text) return;
    this.saveOutput(id);
    this.writeOutput(id, text, now());
  }
  /** For terminals, which redraw many times a second. Each write takes the whole text of up to 200,000 characters along, so the database gets
   * what came within a second together. Everybody who asks this store for the run sees it at once. Only a crash can lose that second. */
  collectOutput(id: string, text: string): void {
    if (!text) return;
    this.unsavedOutput.set(id, { text: ((this.unsavedOutput.get(id)?.text ?? '') + text).slice(-200000), at: now() });
    this.outputSave ??= setTimeout(() => {
      this.outputSave = undefined;
      // This can wait for somebody else who is writing, so the app does not.
      this.db.pragma('busy_timeout = 0');
      try { this.saveOutput(); } catch { /* The text stays here for the next piece or the end of the run. */ } finally { this.db.pragma(`busy_timeout = ${BUSY_MS}`); }
    }, 1_000);
  }
  private saveOutput(id?: string): void {
    for (const [run, { text, at }] of [...this.unsavedOutput]) if (id === undefined || run === id) {
      this.writeOutput(run, text, at);
      this.unsavedOutput.delete(run);
    }
  }
  private writeOutput(id: string, text: string, at: string): void {
    this.db.prepare('UPDATE sessions SET output = substr(output || ?, -200000), last_output_at = ? WHERE id = ?').run(text.slice(-200000), at, id);
  }
  private shownSession(row: SessionRow): Session {
    const more = this.unsavedOutput.get(row.id);
    return session(more ? { ...row, output: (row.output + more.text).slice(-200000), last_output_at: more.at } : row);
  }
  finishSession(id: string, state: Exclude<SessionState, 'running'>, exitCode: number | null): Session {
    // The search takes the text over at the moment the state changes.
    this.saveOutput(id);
    this.db.prepare("UPDATE sessions SET state = ?, ended_at = ?, exit_code = ? WHERE id = ? AND state = 'running'").run(state, now(), exitCode, id);
    return this.session(id);
  }

  interruptSessionOnShutdown(id: string): void {
    this.saveOutput(id);
    const interruptedAt = now();
    this.db.prepare(`UPDATE sessions
      SET state = 'failed', ended_at = ?, interrupted_at = ?, exit_code = NULL,
        output = substr(output || ?, -200000), last_output_at = ?
      WHERE id = ? AND state = 'running'`)
      .run(interruptedAt, interruptedAt, '\n[Branchloom closed while this session was running; this session was not replayed.]\n', interruptedAt, id);
  }

  workflow(id: string): Workflow { return this.hydrateWorkflow(required(this.db.prepare('SELECT * FROM workflows WHERE id = ?').get(id) as WorkflowRow | undefined, 'Workflow not found')); }
  private hydrateWorkflow(row: WorkflowRow): Workflow {
    const value = workflow(row);
    const plan = workflowPlanMember(this.db, row.id);
    if (plan) value.plan = plan;
    const haltpoint = this.db.prepare("SELECT id, after_step_index, step_id, state, requested_at, reached_at FROM workflow_step_haltpoints WHERE workflow_id = ? AND state IN ('requested', 'reached')").get(value.id) as { id: string; after_step_index: number; step_id: string; state: 'requested' | 'reached'; requested_at: string; reached_at: string | null } | undefined;
    if (haltpoint && value.state !== 'cancelled') value.haltpoint = { id: haltpoint.id, afterStepIndex: haltpoint.after_step_index, stepId: haltpoint.step_id, state: haltpoint.state, requestedAt: haltpoint.requested_at, reachedAt: haltpoint.reached_at };
    const startError = this.db.prepare('SELECT message, failed_at FROM workflow_start_errors WHERE workflow_id = ?').get(value.id) as { message: string; failed_at: string } | undefined;
    if (startError) value.startError = { message: startError.message, at: startError.failed_at };
    const skip = this.db.prepare('SELECT reason, skipped_at FROM queue_run_skips WHERE workflow_id = ?').get(value.id) as { reason: string; skipped_at: string } | undefined;
    if (skip) value.queueSkip = { reason: skip.reason, at: skip.skipped_at };
    const hold = this.db.prepare(`SELECT reason, held_at FROM (${openQueueHolds}) WHERE workflow_id = ?`).get(value.id) as { reason: string; held_at: string } | undefined;
    if (hold) value.queueHold = { reason: hold.reason, at: hold.held_at };
    if (['draft', 'paused', 'done'].includes(value.state) && this.db.prepare(`${returnedQueueRuns} AND w.id = ?`).get(value.id)) value.queueReturned = true;
    if (value.state === 'done') {
      const adoptedAt = this.db.prepare('SELECT adopted_at FROM workflow_adoptions WHERE workflow_id = ?').pluck().get(value.id) as string | undefined;
      if (adoptedAt) value.adoptedAt = adoptedAt;
    }
    if (value.state !== 'paused') return value;
    const question = routeQuestion(this.db, value.id);
    if (question) value.question = question;
    const step = value.steps[value.currentStep];
    const progress = this.workflowProgress(value.id, value.currentStep);
    // Pausing marks an in-flight row for review before the stop request can
    // settle. Keep its session linked until the process actually exits.
    if (progress.some(row => (row.state === 'running' || row.state === 'needs_review') &&
      row.sessionId && cardSessionOccupied(this.db, row.cardId))) value.waitingForExit = true;
    const pauseReason: NonNullable<Workflow['pauseReason']> = value.haltpoint?.state === 'reached'
      ? 'haltpoint'
      : stepNeedsApproval(this, value) && !this.isStepApproved(value.id, value.currentStep)
      ? 'approval'
      : progress.some((item) => item.state === 'manual_wait')
        ? 'manual'
        : progress.some((item) => item.state === 'needs_review')
          ? 'review'
          : step?.agentId && progress.some((item) => item.state === 'pending' && wireframeStartBlockReason(this, item.cardId))
            ? 'wireframe'
            : 'user';
    const refused = pauseReason === 'review' ? refusedReview(this, value, progress) : undefined;
    return { ...value, pauseReason, ...(refused && { refused }) };
  }
  saveWorkflowStartError(id: string, reason: unknown): string {
    this.workflow(id);
    const message = (reason instanceof Error ? reason.message : String(reason)).replace(/[\x00-\x1f\x7f]+/g, ' ').trim().slice(0, 500) || 'Unbekannter Startfehler';
    this.db.prepare('INSERT INTO workflow_start_errors (workflow_id, message, failed_at) VALUES (?, ?, ?) ON CONFLICT(workflow_id) DO UPDATE SET message=excluded.message, failed_at=excluded.failed_at').run(id, message, now());
    return message;
  }
  clearWorkflowStartError(id: string): void {
    this.db.prepare('DELETE FROM workflow_start_errors WHERE workflow_id = ?').run(id);
  }
  private validatedWorkflowSteps(projectId: string, steps: WorkflowStep[]): WorkflowStep[] {
    if (steps.filter((step) => step?.qualityReview).length > 1) throw new Error('Only one independent review step is allowed per route.');
    return steps.map((step, index) => {
      if (!step || typeof step !== 'object') throw new Error('Ungültiger Workflow-Schritt.');
      if (this.column(step.columnId).projectId !== projectId) throw new Error('Workflow-Spalte gehört zu einem anderen Projekt.');
      const agent = step.agentId ? this.agent(step.agentId) : null;
      if (step.useWorktree != null && typeof step.useWorktree !== 'boolean') throw new Error('Worktree-Auswahl muss ein Ja/Nein-Wert sein.');
      if (step.useWorktree && !agent) throw new Error('Ein manueller Schritt kann keinen Agenten-Worktree starten.');
      if (step.parallel != null && typeof step.parallel !== 'boolean') throw new Error('Paralleler Schritt muss ein Ja/Nein-Wert sein.');
      if (step.parallel && (!agent || !step.useWorktree)) throw new Error('Parallele Agenten brauchen getrennte Karten-Worktrees.');
      if (step.qualityReview != null && typeof step.qualityReview !== 'boolean') throw new Error('Review step must be a yes/no value.');
      if (step.qualityReview && (index !== steps.length - 1 || !agent || !canOnlyRead(agent.kind) || !step.useWorktree || step.parallel
        || !steps.slice(0, index).some((previous) => previous.agentId && previous.agentId !== step.agentId)
        || steps.slice(0, index).some((previous) => previous.agentId === step.agentId)))
        throw new Error('Independent review must be the final, nonparallel worktree step with a separate Codex or Claude Code preset.');
      return { ...step, ...workflowStepSettings(agent?.kind ?? null, step.model, step.effort), useWorktree: step.useWorktree === true, parallel: step.parallel === true, qualityReview: step.qualityReview === true };
    });
  }
  assertLocalWorkflowCards(cardIds: readonly string[]): void {
    if (this.db.prepare('SELECT 1 FROM team_workflow_bindings WHERE card_id IN (SELECT value FROM json_each(?)) LIMIT 1')
      .get(JSON.stringify(cardIds))) throw new Error('Diese Karte gehört zu einem gemeinsamen Ablauf. Entferne zuerst den Ablauf im Team oder wähle eine andere Karte.');
  }
  createWorkflow(input: { projectId: string; name: string; cardIds: string[]; steps: WorkflowStep[] }): Workflow {
    // Serialize the binding check and insert with a concurrent team workflow application.
    return this.db.transaction(() => this.insertWorkflow(input)).immediate();
  }
  private insertWorkflow(input: Parameters<StudioStore['createWorkflow']>[0]): Workflow {
    this.project(input.projectId);
    if (!Array.isArray(input.cardIds) || !Array.isArray(input.steps) || input.cardIds.length === 0 || input.steps.length === 0 || input.steps.length > 30) throw new Error('Workflow needs cards and 1-30 steps');
    if (new Set(input.cardIds).size !== input.cardIds.length) throw new Error('Workflow has duplicate cards');
    this.assertLocalWorkflowCards(input.cardIds);
    for (const cardId of input.cardIds) {
      const item = this.card(cardId);
      if (item.projectId !== input.projectId) throw new Error('Workflow card belongs to another project');
      if (item.archivedAt) throw new Error('Archivierte Karte zuerst wiederherstellen.');
    }
    const steps = this.validatedWorkflowSteps(input.projectId, input.steps);
    const stamp = now();
    const value: Workflow = { id: randomUUID(), projectId: input.projectId, name: trimmed(input.name, 'Workflow name'), cardIds: input.cardIds, steps, state: 'draft', currentStep: 0, createdAt: stamp, updatedAt: stamp };
    this.db.prepare('INSERT INTO workflows VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)').run(value.id, value.projectId, value.name, json(value.cardIds), json(value.steps), value.state, value.currentStep, value.createdAt, value.updatedAt);
    return value;
  }
  updateDraftWorkflow(input: { id: string; name: string; cardIds: string[]; steps: WorkflowStep[] }): Workflow {
    return this.db.transaction(() => {
      const old = this.workflow(input.id);
      if (old.plan) throw new Error('Applied workflows keep their approved route. Edit the template for future runs.');
      if (old.state !== 'draft' || old.currentStep !== 0) throw new Error('Nur ungestartete Workflow-Entwürfe können bearbeitet werden.');
      if (this.db.prepare('SELECT 1 FROM workflow_progress WHERE workflow_id = ? LIMIT 1').get(old.id) || this.db.prepare('SELECT 1 FROM workflow_step_approvals WHERE workflow_id = ? LIMIT 1').get(old.id)) throw new Error('Workflow hat bereits Fortschritt und bleibt unverändert.');
      if (this.db.prepare('SELECT 1 FROM queue_runs WHERE workflow_id = ? LIMIT 1').get(old.id)) throw new Error('Beanspruchte Queue-Workflows bleiben unverändert.');
      const queue = this.projectQueue(old.projectId);
      if (queueWorkflowIds(queue).includes(old.id) || (queue.templateWorkflowId === old.id && queue.state !== 'off')) throw new Error('Workflow wird von der Warteschlange verwendet. Zuerst die Queue ausschalten.');
      if (!Array.isArray(input.cardIds) || !Array.isArray(input.steps) || input.cardIds.length === 0 || input.steps.length === 0 || input.steps.length > 30) throw new Error('Workflow braucht Karten und 1 bis 30 Schritte.');
      if (new Set(input.cardIds).size !== input.cardIds.length) throw new Error('Workflow enthält doppelte Karten.');
      this.assertLocalWorkflowCards(input.cardIds);
      for (const cardId of input.cardIds) {
        const card = this.card(cardId);
        if (card.projectId !== old.projectId) throw new Error('Workflow-Karte gehört zu einem anderen Projekt.');
        if (card.archivedAt) throw new Error('Archivierte Workflow-Karte zuerst wiederherstellen.');
      }
      const steps = this.validatedWorkflowSteps(old.projectId, input.steps);
      // A draft route can change its step identities. A requested boundary
      // must never silently point to a different step after editing.
      this.db.prepare("UPDATE workflow_step_haltpoints SET state = 'cancelled', closed_at = ? WHERE workflow_id = ? AND state = 'requested'").run(now(), old.id);
      this.db.prepare('UPDATE workflows SET name = ?, card_ids_json = ?, steps_json = ?, updated_at = ? WHERE id = ?').run(trimmed(input.name, 'Workflow name'), json(input.cardIds), json(steps), now(), old.id);
      return this.workflow(old.id);
    }).immediate();
  }
  saveQueueRoute(input: QueueRouteInput): Workflow {
    return this.db.transaction(() => {
      this.project(input.projectId);
      if (this.projectQueue(input.projectId).state !== 'off') throw new Error('Schalte die Warteschlange zuerst aus.');
      if (!input.agentId) throw new Error('Wähle einen Agenten für die Warteschlange.');
      if (input.workColumnId === input.doneColumnId || [input.workColumnId, input.doneColumnId].some(id => isTodoColumn(this.column(id))))
        throw new Error('Wähle zwei verschiedene Spalten hinter To Do.');
      const committed = hasCommit(this.project(input.projectId).path), reviewed = Boolean(input.reviewerId);
      if (reviewed && !committed) throw new Error('Die unabhängige Prüfung braucht einen ersten gespeicherten Git-Stand.');
      const steps = this.validatedWorkflowSteps(input.projectId, [
        { id: randomUUID(), columnId: input.workColumnId, agentId: input.agentId, model: input.model, effort: input.effort, requireApproval: false, cardAgentFirst: true, useWorktree: reviewed },
        { id: randomUUID(), columnId: input.doneColumnId, agentId: input.reviewerId || null, requireApproval: false, useWorktree: reviewed, qualityReview: reviewed },
      ]);
      const name = trimmed(input.name, 'Workflow name'), stamp = now();
      const old = this.db.prepare("SELECT id FROM workflows WHERE project_id = ? AND card_ids_json = '[]' AND state = 'draft' ORDER BY rowid LIMIT 1")
        .pluck().get(input.projectId) as string | undefined;
      const id = old ?? randomUUID();
      if (old) this.db.prepare('UPDATE workflows SET name = ?, steps_json = ?, updated_at = ? WHERE id = ?').run(name, json(steps), stamp, id);
      else this.db.prepare('INSERT INTO workflows VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)').run(id, input.projectId, name, '[]', json(steps), 'draft', 0, stamp, stamp);
      // Every finished card waits for a person in this route. With folders of their own the others need not wait for that.
      if (committed) this.setQueueContinueBlocked({ projectId: input.projectId, enabled: true });
      return this.workflow(id);
    }).immediate();
  }
  deleteDraftWorkflow(id: string): string {
    return this.db.transaction(() => {
      const workflow = this.workflow(id);
      if (workflow.plan) throw new Error('Remove the entire unstarted plan to preserve task dependencies.');
      if (workflow.state !== 'draft' || workflow.currentStep !== 0) throw new Error('Nur ungestartete Workflow-Entwürfe können gelöscht werden.');
      if (this.db.prepare('SELECT 1 FROM workflow_progress WHERE workflow_id = ? LIMIT 1').get(id) || this.db.prepare('SELECT 1 FROM workflow_step_approvals WHERE workflow_id = ? LIMIT 1').get(id)) throw new Error('Workflow hat bereits Fortschritt und bleibt im Verlauf erhalten.');
      if (this.db.prepare('SELECT 1 FROM queue_runs WHERE workflow_id = ? LIMIT 1').get(id)) throw new Error('Beanspruchte Queue-Workflows bleiben im Verlauf erhalten.');
      const queue = this.projectQueue(workflow.projectId);
      if (queueWorkflowIds(queue).includes(id) || (queue.templateWorkflowId === id && queue.state !== 'off')) throw new Error('Workflow wird von der Warteschlange verwendet. Zuerst die Queue ausschalten.');
      if (queue.templateWorkflowId === id) this.saveProjectQueue({ projectId: workflow.projectId, state: 'off', templateWorkflowId: null, activeWorkflowId: null, pauseReason: null });
      this.db.prepare('DELETE FROM workflows WHERE id = ?').run(id);
      return workflow.projectId;
    })();
  }
  setWorkflowState(id: string, state: WorkflowState): Workflow {
    const current = this.workflow(id);
    if (!['draft', 'running', 'paused', 'done'].includes(state)) throw new Error('Invalid workflow state');
    if (state === 'running' && current.cardIds.some((cardId) => this.card(cardId).archivedAt)) throw new Error('Archivierte Workflow-Karte zuerst wiederherstellen.');
    this.db.prepare('UPDATE workflows SET state = ?, updated_at = ? WHERE id = ?').run(state, now(), id);
    return this.workflow(id);
  }
  setWorkflowStepHaltpoint(input: { id: string; afterStepIndex: number | null }): Workflow {
    return this.db.transaction(() => {
      const flow = this.workflow(input.id);
      if (flow.state === 'done' || flow.state === 'cancelled' || flow.queueSkip) throw new Error('Completed or skipped workflows cannot set a haltpoint.');
      const boundary = input.afterStepIndex;
      if (boundary !== null && (!Number.isInteger(boundary) || boundary < flow.currentStep || boundary >= flow.steps.length - 1)) {
        throw new Error('Choose an upcoming boundary before the final workflow step.');
      }
      if (flow.haltpoint?.state === 'reached' && boundary !== null) throw new Error('Resume or remove the reached haltpoint before choosing another.');
      if (boundary === null && !flow.haltpoint) return flow;
      if (flow.haltpoint?.state === 'requested' && flow.haltpoint.afterStepIndex === boundary) return flow;
      this.db.prepare("UPDATE workflow_step_haltpoints SET state = 'cancelled', closed_at = ? WHERE workflow_id = ? AND state IN ('requested', 'reached')").run(now(), flow.id);
      if (boundary !== null) {
        this.db.prepare("INSERT INTO workflow_step_haltpoints (id, workflow_id, after_step_index, step_id, state, requested_at) VALUES (?, ?, ?, ?, 'requested', ?)").run(randomUUID(), flow.id, boundary, flow.steps[boundary]!.id, now());
      }
      return this.workflow(flow.id);
    })();
  }
  releaseReachedWorkflowHaltpoint(id: string): void {
    this.db.prepare("UPDATE workflow_step_haltpoints SET state = 'released', closed_at = ? WHERE workflow_id = ? AND state = 'reached'").run(now(), id);
  }
  workflowAgentSettings(): WorkflowAgentSettings {
    const row = this.db.prepare("SELECT value_json FROM settings WHERE key = 'workflow_agent'").get() as { value_json: string } | undefined;
    return row ? JSON.parse(row.value_json) as WorkflowAgentSettings : { agentId: null, model: null, effort: null };
  }
  saveWorkflowAgentSettings(input: WorkflowAgentSettings): WorkflowAgentSettings {
    if (input.agentId !== null && (typeof input.agentId !== 'string' || !this.agent(input.agentId).enabled)) throw new Error('Choose an enabled workflow agent');
    if (input.model !== null && (typeof input.model !== 'string' || !input.model.trim() || input.model.length > 200 || /[\r\n\0]/.test(input.model))) throw new Error('Invalid workflow model');
    // With Codex, Extra High belongs to a named model. The isolated launcher refuses it without one.
    const agent = input.agentId ? this.agent(input.agentId) : null;
    if (input.effort !== null && (!deviceManagerEfforts.includes(input.effort) || (input.effort === 'xhigh' && agent?.kind !== 'claude' && !(input.model ?? agent?.model))))
      throw new Error('Invalid workflow effort');
    const value: WorkflowAgentSettings = { agentId: input.agentId, model: input.model?.trim() ?? null, effort: input.effort };
    this.db.prepare("INSERT INTO settings VALUES ('workflow_agent', ?) ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json").run(json(value));
    return value;
  }
  acceptWorkflowProposal(input: { projectId: string; proposal: WorkflowProposal }): Workflow {
    const snapshot = this.snapshot(input.projectId);
    const proposal = validateWorkflowProposal(input.proposal, snapshot.columns);
    const todo = snapshot.columns.find((item) => item.name.toLowerCase() === 'to do') ?? snapshot.columns[0];
    if (!todo) throw new Error('Project has no board columns');
    return this.db.transaction(() => {
      const cards = proposal.cards.map((item) => this.createCard({ projectId: input.projectId, columnId: todo.id, title: item.title, description: item.description }));
      const steps: WorkflowStep[] = proposal.columnIds.map((id) => {
        const column = this.column(id);
        return { id: randomUUID(), columnId: id, agentId: column.agentId, requireApproval: !column.autoStart };
      });
      return this.createWorkflow({ projectId: input.projectId, name: proposal.title, cardIds: cards.map((item) => item.id), steps });
    })();
  }
  advanceWorkflow(id: string): Workflow {
    return this.db.transaction(() => {
      const old = this.workflow(id);
      if (old.state !== 'running') throw new Error('Only a running workflow can advance.');
      const progress = this.workflowProgress(id, old.currentStep);
      if (progress.length !== old.cardIds.length || progress.some((item) => item.state !== 'complete')) throw new Error('Workflow step is not complete.');
      const step = old.currentStep + 1;
      const boundaryReached = old.haltpoint?.state === 'requested' && old.haltpoint.afterStepIndex === old.currentStep && old.haltpoint.stepId === old.steps[old.currentStep]?.id;
      const state: WorkflowState = step >= old.steps.length ? 'done' : boundaryReached ? 'paused' : old.state;
      if (boundaryReached) this.db.prepare("UPDATE workflow_step_haltpoints SET state = 'reached', reached_at = ? WHERE id = ? AND state = 'requested'").run(now(), old.haltpoint!.id);
      this.db.prepare('UPDATE workflows SET current_step = ?, state = ?, updated_at = ? WHERE id = ?').run(step, state, now(), id);
      return this.workflow(id);
    })();
  }
  ensureWorkflowProgress(id: string, stepIndex: number, cardIds: string[]): void {
    const insert = this.db.prepare("INSERT OR IGNORE INTO workflow_progress (workflow_id, step_index, card_id, session_id, state) VALUES (?, ?, ?, NULL, 'pending')");
    this.db.transaction(() => { for (const cardId of cardIds) insert.run(id, stepIndex, cardId); })();
  }
  workflowProgress(id: string, stepIndex: number): import('../shared/workflow-evidence').WorkflowStepCard[] {
    const rows = this.db.prepare(`SELECT card_id, session_id, state FROM workflow_progress WHERE workflow_id = ? AND step_index = ? AND ${stillInRoute} ORDER BY rowid`).all(id, stepIndex) as Array<{ card_id: string; session_id: string | null; state: import('../shared/workflow-evidence').WorkflowProgressState }>;
    return rows.map((row) => ({ cardId: row.card_id, sessionId: row.session_id, state: row.state }));
  }
  beginWorkflowCard(id: string, stepIndex: number, cardId: string, sessionId: string): void {
    this.db.transaction(() => {
      const changed = this.db.prepare("UPDATE workflow_progress SET state = 'running', session_id = ? WHERE workflow_id = ? AND step_index = ? AND card_id = ? AND state IN ('pending', 'needs_review')").run(sessionId, id, stepIndex, cardId);
      if (!changed.changes) return;
      const row = this.db.prepare(`SELECT w.project_id, w.name, s.project_id AS session_project,
        EXISTS(SELECT 1 FROM queue_runs q WHERE q.workflow_id = w.id) AS queued
        FROM workflows w JOIN sessions s ON s.id = ? WHERE w.id = ?`).get(sessionId, id) as {
        project_id: string; name: string; session_project: string; queued: number;
      } | undefined;
      if (!row || row.project_id !== row.session_project) return;
      this.db.prepare(`UPDATE session_usage_origins SET origin = ?, workflow_id = ?, workflow_name = ? WHERE session_id = ?`)
        .run(row.queued ? 'queue' : 'workflow', id, row.name, sessionId);
    })();
  }
  markManualWait(id: string, stepIndex: number, cardId: string): void {
    this.db.prepare("UPDATE workflow_progress SET state = 'manual_wait' WHERE workflow_id = ? AND step_index = ? AND card_id = ? AND state = 'pending'").run(id, stepIndex, cardId);
  }
  confirmManualWait(id: string, stepIndex: number): boolean {
    const row = this.db.prepare(`SELECT card_id FROM workflow_progress WHERE workflow_id = ? AND step_index = ? AND state = 'manual_wait' AND ${stillInRoute} ORDER BY rowid LIMIT 1`).get(id, stepIndex) as { card_id: string } | undefined;
    if (!row) return false;
    this.db.prepare("UPDATE workflow_progress SET state = 'complete' WHERE workflow_id = ? AND step_index = ? AND card_id = ? AND state = 'manual_wait'").run(id, stepIndex, row.card_id);
    return true;
  }
  isStepApproved(id: string, stepIndex: number): boolean {
    return Boolean(this.db.prepare('SELECT 1 FROM workflow_step_approvals WHERE workflow_id = ? AND step_index = ?').get(id, stepIndex));
  }
  approveStep(id: string, stepIndex: number, queueActivationId?: string): void {
    this.db.prepare(`INSERT OR IGNORE INTO workflow_step_approvals
      (workflow_id, step_index, approved_at, approval_source, queue_activation_id) VALUES (?, ?, ?, ?, ?)`)
      .run(id, stepIndex, now(), queueActivationId ? 'queue' : 'manual', queueActivationId ?? null);
  }
  resetWorkflowReview(id: string, stepIndex: number): void {
    this.db.prepare(`UPDATE workflow_progress SET state = 'pending', session_id = NULL WHERE workflow_id = ? AND step_index = ? AND state = 'needs_review' AND ${stillInRoute}`).run(id, stepIndex);
  }
  /** Takes cards of the current step back to an earlier one. The others keep what they have finished. Whoever approved a later step has not seen the new version. */
  returnWorkflowCards(id: string, stepIndex: number, cardIds: string[]): void {
    const current = this.workflow(id).currentStep;
    const reset = this.db.prepare("UPDATE workflow_progress SET state = 'pending', session_id = NULL WHERE workflow_id = ? AND step_index BETWEEN ? AND ? AND card_id = ?");
    for (const cardId of cardIds) reset.run(id, stepIndex, current, cardId);
    this.db.prepare('DELETE FROM workflow_step_approvals WHERE workflow_id = ? AND step_index > ?').run(id, stepIndex);
    this.db.prepare('UPDATE workflows SET current_step = ?, updated_at = ? WHERE id = ?').run(stepIndex, now(), id);
  }
  finishWorkflowCard(sessionId: string, complete: boolean): void {
    this.db.prepare("UPDATE workflow_progress SET state = ? WHERE session_id = ? AND state = 'running'").run(complete ? 'complete' : 'needs_review', sessionId);
  }
  workflowForSession(sessionId: string): { id: string; stepIndex: number; cardId: string } | null {
    const row = this.db.prepare('SELECT workflow_id, step_index, card_id FROM workflow_progress WHERE session_id = ?').get(sessionId) as { workflow_id: string; step_index: number; card_id: string } | undefined;
    return row ? { id: row.workflow_id, stepIndex: row.step_index, cardId: row.card_id } : null;
  }

  note(id: string): MemoryNote { return note(required(this.db.prepare(`${noteSelect} WHERE n.id = ?`).get(id) as NoteRow | undefined, 'Memory note not found')); }
  importMemoryVaultNotes(projectId: string, entries: Array<{ title: string; body: string; tags: string[] }>): number {
    this.project(projectId);
    if (!entries.length || entries.length > 200) throw new Error('Bitte 1 bis 200 neue Notizen auswählen.');
    return this.db.transaction(() => {
      const all = this.snapshot(projectId).notes;
      const titles = new Set(all.map((item) => noteTitleKey(item.title)));
      for (const entry of entries) {
        const key = noteTitleKey(entry.title);
        if (!key || titles.has(key)) throw new Error(`Notiztitel bereits vorhanden: ${entry.title}`);
        titles.add(key);
      }
      const created = entries.map((entry) => this.saveNote({ projectId, ...entry, links: [] }));
      const resolve = wikiLinkResolver([...all, ...created]);
      for (const item of created) {
        const links = linkedIdsForBody(item.body, resolve).filter((id) => id !== item.id);
        if (links.length) this.saveNote({ projectId, id: item.id, title: item.title, body: item.body, tags: item.tags, links });
      }
      return created.length;
    })();
  }
  saveNote(input: { projectId: string; id?: string; title: string; body: string; tags: string[]; links: string[] }): MemoryNote {
    this.project(input.projectId);
    if (!Array.isArray(input.tags) || !Array.isArray(input.links) || input.tags.length > 50 || input.links.length > 100) throw new Error('Too many tags or links');
    const tags = input.tags.map((tag) => trimmed(tag, 'Tag', 80));
    const body = optionalText(input.body, 'Note body', 200000);
    const links = new Set(input.links.map((link) => trimmed(link, 'Link', 200)));
    return this.db.transaction(() => {
      const previous = input.id ? this.note(input.id) : null;
      if (previous && previous.projectId !== input.projectId) throw new Error('Note belongs to another project');
      const direct = new Set(previous?.directNoteIds);
      if (previous?.links.length) {
        const card = this.db.prepare('SELECT 1 FROM cards WHERE project_id = ? AND id = ?');
        const target = this.db.prepare('SELECT 1 FROM notes WHERE project_id = ? AND id = ?');
        const hadWiki = previous.body.includes('[[');
        const hasWiki = body.includes('[[');
        for (const id of previous.links) {
          if (card.get(input.projectId, id)) { links.add(id); continue; }
          if (!hadWiki && !hasWiki) {
            if (!input.links.length || target.get(input.projectId, id)) links.add(id);
            continue;
          }
          if (hadWiki === hasWiki || id === previous.id || !target.get(input.projectId, id)) continue;
          // Only a previously markup-free note proves a direct reference. An old wiki
          // cache may include examples, ambiguous names or titles that have since changed.
          if (hasWiki) direct.add(id);
          else links.delete(id);
        }
      }
      for (const id of direct) links.add(id);
      if (links.size > 100) throw new Error('Too many tags or links');
      const stamp = now();
      const value: MemoryNote = { id: input.id ?? randomUUID(), projectId: input.projectId, title: trimmed(input.title, 'Note title'),
        body, tags, links: [...links], ...(direct.size ? { directNoteIds: [...direct].sort() } : {}),
        createdAt: previous?.createdAt ?? stamp, updatedAt: stamp };
      this.db.prepare('INSERT INTO notes VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET title=excluded.title, body=excluded.body, tags_json=excluded.tags_json, links_json=excluded.links_json, updated_at=excluded.updated_at').run(value.id, value.projectId, value.title, value.body, json(value.tags), json(value.links), value.createdAt, value.updatedAt);
      if (direct.size > (previous?.directNoteIds?.length ?? 0)) {
        const keep = this.db.prepare('INSERT OR IGNORE INTO note_direct_links (source_id, target_id) VALUES (?, ?)');
        for (const target of direct) keep.run(value.id, target);
      }
      return value;
    })();
  }
  deleteNote(id: string): void { this.note(id); this.db.prepare('DELETE FROM notes WHERE id = ?').run(id); }
}
