import { teamRepositories } from './project-repository-store';
import { changeTeamIdea, requireTeamTrelloAccess, TEAM_TRELLO_BYTES, teamIdeaList, teamIdeaText } from './team-trello-ideas';
import { readTeamTransfer, TEAM_TRANSFER_BYTES, undoTeamTransfer } from './team-idea-transfer';
import { repositoryChanged, repositoryRequired, type RunRepository } from './project-repository-run';
import type { Change as RepositoryChange } from './project-repository-data';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { randomBytes } from 'node:crypto';
import { createReadStream, openSync } from 'node:fs';
import { profileBodyLimit, profileChanged, profileTaken } from '../shared/team-profile';
import { teamProfile, saveTeamProfile } from './team-profile';
import { sharedProjectTitle, teamProjectProfile } from './team-project-profile';
import { checkedTeamPromptRequest, teamPromptFull } from '../shared/team-prompts';
import { teamPrompts } from './team-prompts';
import { checkedTeamExtensionRequest, isPluginConsent, pluginConsentMissing, teamExtensionBytes, type PluginConsentRequest, teamExtensionFull, teamExtensionUnsafe } from '../shared/team-extensions';
import { pluginConsents, teamExtensions } from './team-extensions';
import { projectProfileTaken, projectProfileConflict } from '../shared/team-project-profile';
import type { AddressInfo } from 'node:net';
import { dirname } from 'node:path';
import { pipeline } from 'node:stream';
import type { StudioStore } from './store';
import type { CardPriority } from '../shared/types';
import { isTeamPresenceView, type TeamPresenceMember, type TeamPresenceView } from '../shared/team-presence';
import { authenticateTeamMember, claimTeamMemberInvite, createTeamMemberInvite, listActiveTeamMemberInvites, teamInviteWorkspaceId,
  claimTeamAgentLaunch, finishTeamAgentLaunch, requireTeamProjectCapability, revokeTeamMember, revokeTeamMemberInvite,
  teamMemberHasProjectCapability, onTeamProjectAccessChange,
  createTeamCard, setTeamCardPlanning, setTeamCardPriority, setTeamCardTitle, assignTeamCard, moveTeamCard, teamAgentLaunch, listTeamProjectMembers, changeTeamMemberRole,
  changeTeamMemberColor, type TeamMemberColor, readTeamAgentBase, changeTeamAgentBase, changeTeamAgentStart,
  lastEndedRuns, reserveTeamMemberRun, claimTeamMemberRun, reportTeamMemberRun, cancelTeamMemberRun, requestTeamMemberRunStop, teamMemberRunForCard, priorReplaySource,
  listTeamMemberRunEvents, listTeamCardRunEvents, listTeamActiveMemberRunReports,
  type AssignableTeamRole, runAgent, type TeamAgentLaunch } from './team-workspace';
import { codeAccess } from './team-code-access';
import { applyTeamBoardChange } from './team-board-change';
import { changeTeamColumn, columnOrderRevision, reorderTeamColumn, teamBoardColumns } from './team-board-column';
import { TEAM_COLUMN_BYTES, TEAM_COLUMN_CONFLICT } from '../shared/team-board-column';
import { TEAM_COLUMN_PLAN_BYTES } from '../shared/column-plan';
import { applyTeamColumnPlan } from './column-plan';
import { TEAM_LABEL_BYTES } from '../shared/team-labels';
import { PROJECT_LABEL_REFUSED } from '../shared/project-labels';
import { changeTeamLabels, sharedCardLabels, teamLabelCatalog } from './team-labels';
import { teamCardKnowledge } from './team-card-knowledge';
import { findRunKnowledge } from './team-run-knowledge';
import { teamCardReferences } from './team-card-references';
import { REFERENCE_LOCKED } from './card-reference-lock';
import { checkedKnowledgeRequest, isKnowledgeRequest } from '../shared/card-knowledge';
import { checkedRunKnowledgeRequest, isRunKnowledgeRequest, RUN_KNOWLEDGE_STALE } from '../shared/run-knowledge';
import { checkedReferenceRequest, REFERENCE_INVALID } from '../shared/card-reference';
import { changeTeamCardArchive, readTeamCardArchive, reviewTeamCardArchive } from './team-card-archive';
import { changeAgentRequest, withAgentRequests } from './team-agent-requests';
import { hasArchiveRequests } from './team-archive-requests';
import { changeTeamCardTrash, readTeamCardTrash, readTeamTrashEffects } from './team-card-trash';
import { TRASH_PROTECTED, TRASH_VERSION } from '../shared/team-card-trash';
import { createReviewTask, reviewTaskSources } from './team-review-task';
import { checkedReviewCommand } from '../shared/manager-review-task';
import { ARCHIVE_LIMIT, ARCHIVE_LOCKED, ARCHIVE_VERSION } from '../shared/team-card-archive';
import { checkedTeamLabels } from './team-board-labels';
import { readTeamPlanSnapshot, SNAPSHOT_TOO_LARGE } from './team-plan-copy';
import { MAX_FULL_TEAM_BOARD_CARDS } from '../shared/whiteboard-board-map';
import { teamBoardSnapshot } from './team-board';
import { BOARD_STREAM_LIMIT, TeamBoardSignals } from './team-board-signals';
import { changeSharedProof, listSharedProofs, pruneDesignProofs, readSharedProof } from './team-design-proofs';
import { PROOF_BODY_LIMIT, PROOF_UNAVAILABLE, type ProofCommand } from '../shared/team-design-proofs';
import { LIVE_CHANGED, LIVE_DENIED, LIVE_LIMIT } from '../shared/team-live-preview';
import { LIVE_BODY_LIMIT } from './team-live-pixels';
import { teamDataState } from './team-data-state';
import { TeamLivePreviews } from './team-live-preview';
import { postTeamCoordination, projectCoordinationLinks, readTeamRunCoordination, saveTeamCoordination, teamCoordination } from './team-coordination';
import { handleRunSupplement } from './team-run-supplement';
import { supplementLinks } from './team-run-supplement-store';
import { supplementDenied, supplementChanged, type SupplementCommand } from '../shared/team-run-supplement';
import type { TeamCoordinationPost } from '../shared/team-coordination';
import { decideTeamCardPlanning, listPendingTeamCardPlanningDecisions, listTeamCardPlanningRequests, proposeTeamCardPlanning,
  teamCardPlanningSource } from './team-card-planning-requests';
import { assessTeamMemberRunCollisions } from './team-member-collisions';
import { teamWorkflowPlans, workflowBoundCards } from './team-workflow-plan';
import { checkedPlanRequest, sharedPlanBytes } from '../shared/team-workflow-plan';
import { changeTeamRunOrder, saveOrderedTeamCoordination, TEAM_ORDER_CYCLE, TEAM_ORDER_CHANGED, TEAM_ORDER_DENIED, TEAM_ORDER_INVALID,
  TEAM_ORDER_LOCKED } from './team-run-order';
import { checkedTeamRunOrderChange } from '../shared/team-run-order';
import { handLinks, olderRunGate, TEAM_RELEASE_ANSWERS, TEAM_RELEASE_BUSY, TEAM_RELEASE_BYTES, TEAM_RELEASE_DENIED, TEAM_RELEASE_INVALID } from '../shared/team-card-releases';
import { releaseTeamCards } from './team-card-releases';
import { TEAM_RUN_WAITING, WORKFLOW_GATE_ACCEPT, CORRECTION_PATHS_ACCEPT, type TeamRunGate } from '../shared/team-run-gate';
import { checkedTeamCardBefore } from '../shared/team-run-order';
import { insertTeamCardBefore } from './team-run-order';
import { selectedWorkerSteps } from './team-workflow-worker';
import { STEP_CHANGED } from '../shared/team-worker-step';
import { teamRunGates, TEAM_RUN_BLOCKED } from './team-run-gate';
import { teamFollowStartRequest } from './team-follow-start';
import { teamRepairRequest } from './team-repair';
import { readTeamMemberReviewRoute, saveTeamMemberReviewRoute } from './team-member-review-route';
import { checkedBriefRequest, readTeamCardBrief } from './team-card-brief';
import { deleteTeamRunNotes } from './team-run-notes';
import { AGENT_CONTEXT_ANSWERS, AGENT_CONTEXT_BYTES, AGENT_RULES_BYTES, CARD_PATHS_BYTES } from '../shared/team-agent-context';
import { readAgentRules, requireContextOwner, saveAgentRules, setCardPaths, takeAgentContext } from './team-agent-context';
import { handleTeamCardDescription } from './team-card-description';
import { handleTeamCardChange, stopTaskAppend } from './team-card-change-requests';
import { checkedChangeCommand, checkedStopTaskAppend, TEAM_CHANGE_DECIDED, TEAM_CHANGE_GONE, TEAM_CHANGE_LIMIT, TEAM_CHANGE_SENSITIVE } from '../shared/team-card-change';
import { MANUAL_COLUMN_REQUIRED } from './manual-card-column';
import { TEAM_CARD_CREATE_BYTES } from '../shared/new-card';
import { checkedDescriptionRequest, DESCRIPTION_VERSION } from '../shared/team-card-description';
import { applyTeamCardDraftUpdate, readTeamCardDraft } from './team-card-draft';
import type { TeamBoardMaintenance } from './team-whiteboard-auto-fill';
import { flushTeamBoardAutoFill, acceptTeamPlanBundle, acceptTeamWhiteboardPromotion, applyTeamWhiteboardMutation,
  decideTeamPlanBundle, decideTeamPlanRequest, listTeamPlanBundles, listTeamPlanRequests,
  previewTeamPlanBundle, previewTeamPlanRequest, previewTeamWhiteboardPromotion, readTeamWhiteboard,
  submitTeamPlanBundle, submitTeamPlanRequest } from './team-whiteboard';
import { listTeamDecisionMessages, listTeamDiscussionTopics, listTeamProjectMessages, postTeamProjectMessage } from './team-project-discussion';
import { changeDecisionTopic, decisionTopics } from './team-decision-topics';
import { DiscussionActivityStore } from './team-typing';
import { validPulse, visibleActivity } from '../shared/team-typing';
import { answerManagerQuestion, listManagerQuestions } from './team-manager-questions';
import { questionChanged, questionDenied } from '../shared/team-project-discussion';
import { listTeamTopicMutes, setTeamTopicMute } from './team-topic-mutes';
import { listTeamCalendarEvents, saveTeamCalendarEvent } from './team-calendar';
import { readTeamManagerSettings, saveTeamManagerSettings } from './team-manager-settings';
import { readTeamDeputy, changeTeamDeputy } from './team-manager-deputy';
import { deputyChanged, deputyDenied } from '../shared/team-manager-deputy';
import { claudeCause, teamClaudeFailures } from '../shared/claude-failures';
import { teamManagerFailures } from '../shared/team-manager-failures';
import { teamDesign } from './team-design';
import { asksForCreations, teamCreations } from './team-creations';
import { teamStudioPlacement } from './team-studio-placement';
import { installTeamStudio } from './team-studio-schema';
import { MEMBER_REQUIREMENTS_CHANGED } from './manager-run-decisions';
import { creationAnswers } from '../shared/creations';
import { createTeamManagerBrief } from './team-manager-brief';
import { setTeamCardAgent, sharedCardAgents, sharedColumnAgents } from './team-card-agent';
import { saveTeamProviders, teamProviderSharing } from './team-providers';
import { PROVIDER_BYTES } from '../shared/team-providers';
import { TEAM_AGENT_BUSY, TEAM_AGENT_BYTES, TEAM_AGENT_REUSED, TEAM_AGENT_UNCHANGED, TEAM_AGENT_UNRELEASED } from '../shared/team-card-agent';
import { setTeamCardBase, sharedCardBases } from './team-card-base';
import { TEAM_BASE_ANSWERS, TEAM_BASE_BUSY, TEAM_BASE_BYTES } from '../shared/team-card-base';
import { TEAM_PHASE_APPROVAL, TEAM_READ_ONLY, TEAM_RULE_REFUSED, TEAM_RULES_BYTES } from '../shared/team-phase-rules';
import { changeTeamPhaseRules, sharedCardPhases, sharedColumnRules, sharedPhaseRefusal } from './team-phase-rules';
import { teamManagerCoordination } from './team-manager-coordination';
import { boardReviewData, reviewContext } from './board-reviews';
import { reviewMarks } from './review-marks';
import { reportTeamCardReview, REVIEW_OUTDATED, teamCardReviews } from './team-card-reviews';
import { PLANNING_CHANGED, planningDigest, projectPlanningData } from './project-planning-store';
import type { PlanningChange } from '../shared/project-planning';
import type { BoardReviewChange } from '../shared/board-reviews';
import { changeWorkArea } from './team-work-areas';
import { AREA_CHANGED, WORK_AREAS_HEADER } from '../shared/team-work-areas';
import { MANAGER_CHECKS_ACCEPT } from '../shared/team-manager-joint-checks';
import { teamHandoffPreview } from './team-handoff-preview';
import { reviewBaseHistory } from './team-review-base';
import { grantResultSharing, jointResultRequest } from './team-joint-results';
import { JOINT_MAX_BODY } from './team-joint-files';
import { suggestManagerRelations } from './team-manager-relations';
import type { TeamManagerCheck, TeamManagerProof } from '../shared/team-manager-coordination';
import { listTeamManagerReplies, requestTeamManagerReply, teamManagerReplySource } from './team-manager-replies';
import { withModelCalls } from './model-calls';
import { executePlanner, type PlannerExecutor } from './workflow-planner';
import type { TeamPlanBundleInput, TeamWhiteboardMove, TeamWhiteboardMutationResult, TeamWhiteboardOperation, TeamWhiteboardSelectionMember } from '../shared/team-whiteboard';
import { activeTailnetIPv4, isTailnetIPv4 } from './team-review-tailnet';
import { RESULTS_FULL, RESULTS_OF_RUN_FULL, TeamMemberTransferStore, type MemberTransferManifest, type MemberTransferReceipt } from './team-member-transfer-store';
import { checkedRetention, cleanMemberResults, RESULT_CLEANING_PAUSE, type ResultRetention } from './team-member-result-cleaning';
import { currentOwnerCopy, manageOwnerCopy } from './team-owner-copy';
import { correctionProject, inspectMemberCorrection, installCorrectionGrants, ownerCorrectionState, receiveCorrection, recoverySource, requireCorrectionRun, shareMemberCorrection } from './team-member-correction';
import { adoptedResults, cardSettled, checkResultAdoption, decideMemberResult, installMemberResults, lastCardResults, listMemberResults, memberResultPackage, RESULT_ADOPTED, RESULT_DENIED, RESULT_GONE } from './team-member-results';
import { assertProjectCanStart, PROJECT_PAUSE_MESSAGE } from './project-pause';
import { claimHostedTeamInvite, requireHostedAccount } from './team-hosted-accounts';

const LOOPBACK = '127.0.0.1';
const MAX_BODY = 4_096;

function planBundlePayload(value: Record<string, unknown>): TeamPlanBundleInput {
  return { sourceNodeId: value.sourceNodeId as string, targetNodeId: value.targetNodeId as string,
    edgeId: value.edgeId as string, sourceColumnId: value.sourceColumnId as string,
    targetColumnId: value.targetColumnId as string,
    ...(value.sourceExistingCardId == null ? {} : { sourceExistingCardId: value.sourceExistingCardId as string }),
    ...(value.targetExistingCardId == null ? {} : { targetExistingCardId: value.targetExistingCardId as string }),
    dependency: value.dependency as TeamPlanBundleInput['dependency'] };
}
const MAX_MEMBER_BUNDLE = 32 * 1024 * 1024;
const MAX_MEMBER_MANIFEST_HEADER = 8 * 1024;
const PRESENCE_TTL_MS = 15_000;
const DRAFT_EDIT_TTL_MS = 10_000;
const MAX_STREAMS = 100;
/** Several windows and devices of one person, without letting that person use up every place. */
const MAX_MEMBER_STREAMS = 10;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
type DraftSubscriber = { response: ServerResponse; credential: string; memberId: string;
  displayName: string; projectId: string; cardId: string; lastEditedAt?: number };
type WhiteboardSubscriber = { response: ServerResponse; credential: string; memberId: string;
  projectId: string; clientId: string; listenerId: string };
type PresenceRecord = TeamPresenceMember & { lastSeen: number; projectId: string; listenerId: string };
type WhiteboardSelectionRecord = TeamWhiteboardSelectionMember & { credential: string; projectId: string;
  listenerId: string; lastSeen: number };

function streamsFull(open: Set<{ memberId: string }>, memberId: string): boolean {
  return open.size >= MAX_STREAMS ||
    [...open].filter((item) => item.memberId === memberId).length >= MAX_MEMBER_STREAMS;
}

/** In-memory state shared by the listeners of one local host, never persisted or exported. */
export class TeamCoordinatorLiveState {
  constructor(readonly typing = new DiscussionActivityStore()) {}
  readonly previews = new TeamLivePreviews();
  readonly boards = new TeamBoardSignals();
  readonly subscribers = new Set<DraftSubscriber>();
  readonly presence = new Map<string, PresenceRecord>();
  readonly whiteboardSubscribers = new Set<WhiteboardSubscriber>();
  readonly whiteboardSelections = new Map<string, WhiteboardSelectionRecord>();
  readonly whiteboardLastRevision = new Map<string, number>();
  /** The host's queue reads the board again. A moved or new card can end a route or be the next one. */
  boardChanged: ((projectId: string) => void) | null = null;
}

/** Keep this boundary independent of the UI and caller-selected transport. */
export function checkedTeamCoordinatorBindHost(host: string, activeTailnetAddress: string | null): string {
  if (host === LOOPBACK || (isTailnetIPv4(host) && host === activeTailnetAddress)) return host;
  throw new Error('Team coordinator may bind only to 127.0.0.1 or the active local Tailscale address.');
}

function reply(response: ServerResponse, status: number, body: unknown): void {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
  response.end(JSON.stringify(body));
}

/** The app compares the bytes with the receipt it already has, so nothing about them has to be told again. */
function sendPackage(response: ServerResponse, { receipt, path }: { receipt: MemberTransferReceipt; path: string }): void {
  // Opened in the same moment as it was checked, so it is sent completely even if it is deleted meanwhile. A lost connection closes it.
  const file = openSync(path, 'r');
  response.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': receipt.manifest.bundleBytes, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
  pipeline(createReadStream(path, { fd: file }), response, () => {});
}

function credential(request: IncomingMessage): string {
  const value = request.headers.authorization;
  if (typeof value !== 'string' || !/^Bearer [A-Za-z0-9_-]{43}$/.test(value)) throw new Error('Unauthorized');
  return value.slice(7);
}

async function readJsonBody(request: IncomingMessage, maxLength = MAX_BODY): Promise<Record<string, unknown>> {
  if (request.headers['content-type']?.split(';')[0]?.trim().toLowerCase() !== 'application/json') {
    throw new Error('Invalid request body');
  }
  const parts: Buffer[] = [];
  let length = 0;
  for await (const chunk of request) {
    const part = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    length += part.length;
    if (length > maxLength) throw new Error('Invalid request body');
    parts.push(part);
  }
  const value = JSON.parse(Buffer.concat(parts).toString('utf8')) as unknown;
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid request body');
  return value as Record<string, unknown>;
}

/** The bundle body is never parsed as JSON or written to the project checkout. */
async function memberBundleBody(request: IncomingMessage, expectedBytes: number): Promise<Buffer> {
  const length = request.headers['content-length'];
  if (request.headers['content-type']?.split(';')[0]?.trim().toLowerCase() !== 'application/octet-stream' ||
    typeof length !== 'string' || !/^\d+$/.test(length) || Number(length) !== expectedBytes ||
    !Number.isSafeInteger(expectedBytes) || expectedBytes < 1 || expectedBytes > MAX_MEMBER_BUNDLE) {
    throw new Error('Invalid member result bundle.');
  }
  const parts: Buffer[] = [];
  let size = 0;
  const deadline = setTimeout(() => request.destroy(new Error('Member result upload timed out.')), 45_000);
  try {
    for await (const chunk of request) {
      const part = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      size += part.length;
      if (size > expectedBytes || size > MAX_MEMBER_BUNDLE) throw new Error('Invalid member result bundle.');
      parts.push(part);
    }
  } finally { clearTimeout(deadline); }
  if (size !== expectedBytes) throw new Error('Invalid member result bundle.');
  return Buffer.concat(parts, size);
}

function memberManifestHeader(request: IncomingMessage): MemberTransferManifest {
  const header = request.headers['x-branchloom-manifest'];
  if (typeof header !== 'string' || !header || header.length > MAX_MEMBER_MANIFEST_HEADER ||
    !/^[A-Za-z0-9_-]+$/.test(header)) throw new Error('Invalid member transfer manifest.');
  const bytes = Buffer.from(header, 'base64url');
  if (bytes.length > MAX_MEMBER_MANIFEST_HEADER) throw new Error('Invalid member transfer manifest.');
  let manifest: unknown;
  try { manifest = JSON.parse(bytes.toString('utf8')) as unknown; }
  catch { throw new Error('Invalid member transfer manifest.'); }
  if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) {
    throw new Error('Invalid member transfer manifest.');
  }
  return manifest as MemberTransferManifest;
}

class ProjectWriteDenied extends Error {}
/** The change was made for numbers this team data does not continue, because the team was restored since. */
class TeamDataReplaced extends Error {}

/** Older apps check every word of `runGate`. What they do not know travels in a field of its own. */
function sentGate(gate: TeamRunGate | undefined, workflowGates: boolean) {
  if (!gate?.dependencies.length) return {};
  const handFinished = handLinks(gate);
  const runGate = olderRunGate(gate);
  // Older apps only understand a pending workflow on an inherited edge.
  if (!workflowGates) for (const edge of runGate.dependencies) {
    if (edge.detail === TEAM_RUN_WAITING.plan) edge.source = 'plan';
  }
  const overlappingInputs = gate.dependencies.filter(edge => edge.overlap).map(edge => edge.prerequisiteCardId);
  const withdrawnInputs = gate.dependencies.filter(edge => edge.withdrawn).map(edge => edge.prerequisiteCardId);
  return { runGate, ...(handFinished.length && { handFinished }), ...(overlappingInputs.length && { overlappingInputs }),
    ...(withdrawnInputs.length && { withdrawnInputs }) };
}

/** One authenticated coordinator listener, bound to an explicitly selected interface. */
export class TeamCoordinatorHttp {
  static readonly supportsProjectWriteGuard = true;
  static readonly supportsMemberCorrections = true;
  static readonly supportsProjectCorrections = true;
  static readonly supportsCorrectionPaths = true;
  static readonly supportsOwnerCorrectionPickup = true;
  private server: Server | null = null;
  private dataState = '';
  private readonly subscribers = new Set<DraftSubscriber>();
  private readonly whiteboardSubscribers = new Set<WhiteboardSubscriber>();
  private heartbeat: NodeJS.Timeout | null = null;
  private stopWatchingAccess?: () => void;
  private address: string | null = null;
  private readonly instance = randomBytes(16).toString('base64url');
  private readonly memberTransfers: TeamMemberTransferStore;
  private readonly keptResults: ResultRetention | null;
  private readonly managerBriefBusy = new Set<string>();
  private readonly labelSource = (projectId: string, ids: readonly string[]) => (this.sharedLabels ?? ((project: string, cards: readonly string[]) =>
    sharedCardLabels(this.store.db, project, cards)))(projectId, ids);

  constructor(private readonly store: StudioStore,
    private readonly startAgent?: (cardId: string, agentId: string) => { id: string },
    private readonly now: () => number = Date.now,
    private readonly liveState = new TeamCoordinatorLiveState(),
    private readonly managerExecutor: PlannerExecutor | null = executePlanner,
    private readonly hostedAccountsRequired = false,
    private readonly allowProjectWrite?: (projectId: string, expectedRevision?: string) => boolean,
    // Replaces the source of labels shared with the project. By default these are the ones shared one by one.
    private readonly sharedLabels?: (projectId: string, ids: readonly string[]) => ReadonlyMap<string, unknown>,
    private readonly boardMaintenance?: TeamBoardMaintenance,
    // The service in front has to pass the results of members on. Until it says so, nobody is offered to send one.
    // It may also say how long a package stays after the decision. Otherwise every package stays.
    private readonly resultPickup: boolean | ResultRetention | 'corrections' | 'project' = false) {
    const protectedCopies = resultPickup === 'corrections' || resultPickup === 'project';
    if (protectedCopies && !hostedAccountsRequired) throw Error('A hosted account is required for corrections.');
    // A restart must not reopen an existing correction through the less restrictive pickup protocol.
    if (!protectedCopies && store.db.prepare(`SELECT 1 WHERE
      EXISTS (SELECT 1 FROM team_correction_offers) OR EXISTS (SELECT 1 FROM team_member_corrections)`).get())
      throw Error('This team store requires correction support.');
    this.keptResults = typeof resultPickup === 'object' ? checkedRetention(resultPickup) : null;
    this.memberTransfers = new TeamMemberTransferStore(store.db, dirname(store.worktreeBase));
    installMemberResults(store.db);
    if (protectedCopies) installCorrectionGrants(store.db, resultPickup);
    else store.db.exec('DROP TRIGGER IF EXISTS temp.await_member_result');
    installTeamStudio(store.db);
  }

  /** A request over the network has no local sender. These calls run on this device, so they count for its project here. */
  private countedManager(projectId: string): PlannerExecutor {
    return invocation => withModelCalls(this.store.db, 'requestTeamManagerReply', projectId, () => this.managerExecutor!(invocation));
  }

  /** Mixed deployments keep a normal Git project on its original review,
   * upload and undo path. The current published source selects the special path. */
  private corrections(projectId: string): boolean {
    return this.resultPickup === 'corrections' ||
      (this.resultPickup === 'project' && correctionProject(this.store.db, projectId));
  }

  /** A manual base change never downgrades an earlier protected package
   * into a normal handover, even after its original grant has gone away. */
  private protectedRun(runId: string): boolean {
    return this.resultPickup === 'project' && !!this.store.db.prepare(
      'SELECT 1 FROM team_protected_result_runs WHERE run_id=?').get(runId);
  }

  /** A saved checkout or a running pilot can outlive setup. Negotiate the file list
   * on reserve and claim as well. This hint never authorizes a run or selects a base. */
  private requireCorrectionPaths(request: IncomingMessage, credential: string, projectId: string): void {
    if (!this.corrections(projectId) ||
      request.headers.accept?.split(',').some(value => value.trim() === CORRECTION_PATHS_ACCEPT)) return;
    if (!this.store.db.prepare(`SELECT 1 FROM team_project_agent_bases b JOIN team_member_corrections c
      ON c.project_id=b.project_id AND c.base_revision=b.revision AND c.base_commit=b.base_commit
      WHERE b.project_id=? AND b.kind='commit'`).get(projectId)) return;
    requireTeamProjectCapability(this.store.db, credential, projectId, 'start_agent');
    // Older workers already map this 409 to a request to check for an update.
    throw new Error('Team coordination needs review.');
  }

  /** Recheck live rights and the exact completed run before and after receiving bytes. */
  private assertMemberTransfer(credentialValue: string, projectId: string,
    transferId: string, manifest: MemberTransferManifest): void {
    const actor = requireTeamProjectCapability(this.store.db, credentialValue, projectId, 'share_result');
    if (manifest.transferId !== transferId || manifest.projectId !== projectId ||
      manifest.workspaceId !== actor.workspaceId || manifest.memberId !== actor.id) {
      throw new Error('Member result does not belong to this project member.');
    }
    const row = this.store.db.prepare(`SELECT workspace_id, card_id, actor_id, device_id, base_commit,
      state, exit_code FROM team_member_runs WHERE id = ? AND project_id = ? AND base_revision >= 0`)
      .get(manifest.runId, projectId) as { workspace_id: string; card_id: string;
        actor_id: string; device_id: string; base_commit: string; state: string;
        exit_code: number | null } | undefined;
    if (!row || row.workspace_id !== actor.workspaceId || row.card_id !== manifest.cardId ||
      row.actor_id !== actor.id || row.device_id !== manifest.deviceId ||
      row.base_commit !== manifest.baseCommit || row.state !== 'succeeded' || row.exit_code !== 0) {
      throw new Error('Member result is not confirmed for this run.');
    }
  }

  async start(preferredPort = 0, host = LOOPBACK): Promise<string> {
    if (this.server) throw new Error('Team coordinator is already running.');
    if (!Number.isInteger(preferredPort) || preferredPort < 0 || preferredPort > 65535) throw new Error('Invalid coordinator port.');
    if (host !== LOOPBACK && !isTailnetIPv4(host)) checkedTeamCoordinatorBindHost(host, null);
    else checkedTeamCoordinatorBindHost(host, host === LOOPBACK ? null : await activeTailnetIPv4());
    this.dataState = teamDataState(this.store.db);
    const server = createServer((request, response) => { void this.handle(request, response); });
    try {
      await new Promise<void>((resolve, reject) => {
        server.once('error', reject);
        server.listen(preferredPort, host, () => { server.off('error', reject); resolve(); });
      });
    } catch (error) { server.close(); throw error; }
    this.server = server;
    this.stopWatchingAccess = onTeamProjectAccessChange(this.store.db, (projectId, memberId) => {
      this.liveState.typing.recheckMember(this.store, memberId, projectId);
    });
    let lastPrune = -Infinity, lastCleaning: number | null = null;
    this.heartbeat = setInterval(() => {
      const now = this.now();
      // Discard stale frames even if nobody is watching or the next database refresh fails.
      this.liveState.previews.expire(now);
      // Run even with zero subscribers. A hosted coordinator needs a current service-side grant.
      const policy = this.boardMaintenance ?? (!this.hostedAccountsRequired && !this.allowProjectWrite
        ? { writable: () => true } : null);
      if (policy) {
        try { flushTeamBoardAutoFill(this.store, policy); }
        catch { /* Retry a busy or unavailable store on the next heartbeat. */ }
      }
      this.refreshPresence(); this.refreshWhiteboard();
      if (now - lastPrune >= 60_000) {
        lastPrune = now;
        // Availability expires at read time even if a busy database delays this purge.
        try { this.store.db.prepare('DELETE FROM team_joint_contributions WHERE shared_at <= ?').run(now - 86_400_000); }
        catch { /* Retry at the next maintenance interval. */ }
        try { pruneDesignProofs(this.store.db, now); }
        catch { /* Expired screenshots already fail the read check. */ }
      }
      // Measured without the clock of the server, which may be wrong or be set.
      const running = performance.now(), passed = lastCleaning === null ? 0 : running - lastCleaning;
      if (this.keptResults && (lastCleaning === null || passed >= RESULT_CLEANING_PAUSE)) {
        lastCleaning = running;
        try { cleanMemberResults(this.store.db, this.memberTransfers, this.keptResults, passed, new Date(now).toISOString()); }
        catch { /* The time not counted here only makes a package stay longer. */ }
      }
    }, 5_000);
    this.heartbeat.unref();
    this.address = `http://${host}:${(server.address() as AddressInfo).port}`;
    return this.address;
  }

  async close(): Promise<void> {
    this.liveState.previews.close(this.instance);
    this.liveState.boards.close(this.instance);
    if (this.heartbeat) clearInterval(this.heartbeat);
    this.heartbeat = null;
    for (const subscriber of this.subscribers) {
      this.liveState.subscribers.delete(subscriber);
      subscriber.response.end();
    }
    this.subscribers.clear();
    for (const subscriber of this.whiteboardSubscribers) {
      this.liveState.whiteboardSubscribers.delete(subscriber);
      subscriber.response.end();
    }
    this.whiteboardSubscribers.clear();
    for (const [key, item] of this.liveState.whiteboardSelections) {
      if (item.listenerId === this.instance) this.liveState.whiteboardSelections.delete(key);
    }
    this.stopWatchingAccess?.();
    this.stopWatchingAccess = undefined;
    this.liveState.typing.disconnect(this.instance);
    for (const [key, item] of this.liveState.presence) {
      if (item.listenerId === this.instance) this.liveState.presence.delete(key);
    }
    this.refreshPresence();
    this.address = null;
    const server = this.server;
    this.server = null;
    if (server) await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }

  private async handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
    try {
      // Native clients call the coordinator from their main process. No browser origin is authorized here.
      if (request.headers.origin) return reply(response, 403, { error: 'Origin is not permitted' });
      if (!this.address || request.headers.host !== new URL(this.address).host) {
        return reply(response, 421, { error: 'Unexpected coordinator host' });
      }
      const requestUrl = new URL(request.url ?? '/', `http://${LOOPBACK}`);
      const path = requestUrl.pathname;
      const live = /^\/v1\/projects\/([0-9a-f-]{36})\/live-preview(?:\/([0-9a-f-]{36}))?$/.exec(path);
      const studio = /^\/v1\/projects\/([0-9a-f-]{36})\/studio-placement$/.exec(path);
      const projectPlanning = /^\/v1\/projects\/([0-9a-f-]{36})\/project-planning$/.exec(path);
      const templates = /^\/v1\/projects\/([0-9a-f-]{36})\/prompt-templates$/.exec(path);
      const agentRules = /^\/v1\/projects\/([0-9a-f-]{36})\/agent-rules$/.exec(path);
      // Check again after reading the body. Project access can change while a
      // client is still sending bytes, even if the request was valid on arrival.
      // Live reads also require a verified revision so an archived and restored project loses its old frames.
      const pickup = /^\/v1\/projects\/([0-9a-f-]{36})\/member-results\/(?:current-release|[0-9a-f-]{36}\/checkout)$/.exec(path);
      const target = request.method === 'GET' ? (live ?? projectPlanning ?? templates ?? agentRules ?? pickup)?.[1] : /^\/v1\/projects\/([^/]+)\//.exec(path)?.[1];
      const assertWritable = () => {
        if (!target || !this.allowProjectWrite) return;
        const revision = request.headers['x-branchloom-project-revision'];
        try {
          if (!Array.isArray(revision) && (!(live || studio || projectPlanning || templates || agentRules) || revision?.trim()) &&
            this.allowProjectWrite(target, revision) === true) return revision;
        } catch { /* An unavailable guard cannot authorize a write. */ }
        throw new ProjectWriteDenied();
      };
      const body = async (incoming: IncomingMessage, limit?: number) => {
        const { dataState, ...value } = await readJsonBody(incoming, limit);
        assertWritable();
        if (dataState !== undefined && dataState !== this.dataState) throw new TeamDataReplaced();
        return value;
      };
      const projectRevision = assertWritable();
      if (request.method === 'GET' && path === '/v1/instance') {
        return reply(response, 200, { instance: this.instance });
      }
      if (request.method === 'GET' && path === '/v1/health') {
        const ready = this.store.db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'team_workspaces'").get();
        return reply(response, ready ? 200 : 503, { status: ready ? 'ok' : 'unavailable' });
      }
      if (request.method === 'POST' && path === '/v1/invitations/target') {
        const value = await body(request);
        return reply(response, 200, { workspaceId: teamInviteWorkspaceId(this.store.db, value.secret) });
      }
      if (request.method === 'POST' && path === '/v1/invitations/accept') {
        const value = await body(request);
        const claim = { inviteSecret: value.secret as string, displayName: value.displayName as string,
          credential: value.credential as string, requestId: value.requestId as string };
        const member = this.hostedAccountsRequired
          ? claimHostedTeamInvite(this.store.db, claim).member : claimTeamMemberInvite(this.store.db, claim);
        return reply(response, 201, { member });
      }
      const actorCredential = credential(request);
      const hostedAccount = this.hostedAccountsRequired ? requireHostedAccount(this.store.db, actorCredential) : null;
      const trelloIdeas = /^\/v1\/projects\/([0-9a-f-]{36})\/trello-ideas$/.exec(path);
      const collected = /^\/v1\/projects\/([0-9a-f-]{36})\/trello-ideas(?:\/([0-9a-f-]{36}))?$/.exec(path);
      if (collected && request.method === 'GET') {
        const [, id, ideaId] = collected;
        if (!UUID.test(id!) || ideaId && !UUID.test(ideaId) || request.url !== path || request.headers['transfer-encoding'] ||
          Number(request.headers['content-length'] ?? 0) !== 0) throw Error('Invalid request body');
        return reply(response, 200, ideaId ? teamIdeaText(this.store, id!, ideaId, actorCredential) : teamIdeaList(this.store, id!, actorCredential));
      }
      if (trelloIdeas && request.method === 'POST') {
        const id = trelloIdeas[1]!;
        if (!UUID.test(id) || request.url !== path || request.headers['content-encoding']) throw Error('Invalid request body');
        if (this.allowProjectWrite && !projectRevision?.trim()) throw new ProjectWriteDenied();
        requireTeamTrelloAccess(this.store, id, actorCredential);
        const command = await body(request, TEAM_TRELLO_BYTES);
        if (this.hostedAccountsRequired) requireHostedAccount(this.store.db, actorCredential);
        return reply(response, 200, changeTeamIdea(this.store, id, command, actorCredential));
      }
      const ideaTransfer = /^\/v1\/projects\/([0-9a-f-]{36})\/idea-transfer$/.exec(path);
      if (ideaTransfer && (request.method === 'GET' || request.method === 'POST')) {
        const id = ideaTransfer[1]!;
        if (!UUID.test(id) || request.url !== path || request.headers['content-encoding']) throw Error('Invalid request body');
        if (request.method === 'GET') {
          if (request.headers['transfer-encoding'] || Number(request.headers['content-length'] ?? 0) !== 0) throw Error('Invalid request body');
          return reply(response, 200, readTeamTransfer(this.store, id, actorCredential));
        }
        if (this.allowProjectWrite && !projectRevision?.trim()) throw new ProjectWriteDenied();
        requireTeamTrelloAccess(this.store, id, actorCredential);
        const command = await body(request, TEAM_TRANSFER_BYTES);
        if (this.hostedAccountsRequired) requireHostedAccount(this.store.db, actorCredential);
        const result = undoTeamTransfer(this.store, id, command, actorCredential);
        reply(response, 200, result);
        // Whoever still has one of these cards open learns that it is gone.
        for (const { cardId } of result.returned) this.broadcastCard(id, cardId, 0);
        return;
      }
      if (projectPlanning && (request.method === 'GET' || request.method === 'POST')) {
        const id = projectPlanning[1]!;
        if (!UUID.test(id) || request.url !== path) throw Error('Invalid request body');
        if (request.method === 'GET') {
          if (request.headers['transfer-encoding'] || Number(request.headers['content-length'] ?? 0) !== 0)
            throw Error('Invalid request body');
          return reply(response, 200, projectPlanningData(this.store, id, { action: 'read' }, actorCredential));
        }
        // 5,000 edits, each with at most eight UUID predecessors. No global limit change.
        const input = await body(request, 2 * 1024 * 1024);
        const ideas = input.source === 'ideas';
        const read: PlanningChange = ideas ? { action: 'read', source: 'ideas' } : { action: 'read' };
        if (input.action === 'read' && (ideas || input.includeDescriptions === true || input.sorting === true || input.whole === true)) {
          const inventory = projectPlanningData(this.store, id, input as PlanningChange, actorCredential);
          return reply(response, 200, inventory);
        }
        if (input.action === 'check') {
          if (Object.keys(input).length !== (ideas ? 3 : 2) || !planningDigest(input.digest)) throw Error('Invalid request body');
          const current = projectPlanningData(this.store, id, read, actorCredential);
          if (!current.canPlan) throw Error(TEAM_ORDER_LOCKED);
          if (current.digest !== input.digest) throw Error(PLANNING_CHANGED);
          return reply(response, 200, { digest: current.digest });
        }
        if (input.action !== 'apply') throw Error('Invalid request body');
        const change = input as Extract<PlanningChange, { action: 'apply' }>;
        const result = projectPlanningData(this.store, id, change, actorCredential);
        reply(response, 200, result);
        // New cards have fresh IDs. There are no subscribers to these new cards yet.
        if (ideas) return;
        const selected = new Set(change.edits.map(edit => edit.id));
        const subscribed = new Set([...this.liveState.subscribers].filter(s => s.projectId === id).map(s => s.cardId));
        for (const cardId of subscribed) if (selected.has(cardId)) {
          const revision = this.store.db.prepare('SELECT content_revision FROM cards WHERE project_id=? AND id=?')
            .pluck().get(id, cardId) as number;
          this.broadcastCard(id, cardId, revision);
        }
        return;
      }
      const cardReferences = /^\/v1\/projects\/([0-9a-f-]{36})\/card-references$/.exec(path);
      if (cardReferences && request.method === 'POST') {
        const id = cardReferences[1]!;
        if (!UUID.test(id) || request.url !== path) throw Error('Invalid request body');
        const input = await body(request, 64 * 1024);
        const change = isRunKnowledgeRequest(input) ? checkedRunKnowledgeRequest(input) : isKnowledgeRequest(input) ? checkedKnowledgeRequest(input) : checkedReferenceRequest(input);
        if (change.projectId !== id) throw Error('Invalid request body');
        reply(response, 200, isRunKnowledgeRequest(change) ? findRunKnowledge(this.store, actorCredential, change)
          : isKnowledgeRequest(change) ? teamCardKnowledge(this.store, actorCredential, change)
          : teamCardReferences(this.store, actorCredential, change));
        if ('cards' in change) for (const card of change.cards)
          this.broadcastCard(id, card.id, this.store.db.prepare('SELECT content_revision FROM cards WHERE id=?').pluck().get(card.id) as number);
        return;
      }
      const planSnapshot = /^\/v1\/projects\/([0-9a-f-]{36})\/plan-snapshot$/.exec(path);
      if (planSnapshot && request.method === 'GET') {
        const levels = request.url === path + '?levels=1';
        if (!UUID.test(planSnapshot[1]!) || (request.url !== path && !levels) || request.headers['transfer-encoding'] ||
          Number(request.headers['content-length'] ?? 0) !== 0) throw Error('Invalid request body');
        return reply(response, 200, readTeamPlanSnapshot(this.store, actorCredential, planSnapshot[1]!, this.now(), this.labelSource, levels));
      }
      const deputy = /^\/v1\/projects\/([0-9a-f-]{36})\/manager\/deputy$/.exec(path);
      if (deputy && (request.method === 'GET' || request.method === 'POST')) {
        const projectId = deputy[1]!;
        if (!UUID.test(projectId) || requestUrl.search) throw new Error('Invalid request body');
        if (this.managerExecutor || !this.hostedAccountsRequired) throw new Error(deputyDenied);
        return reply(response, 200, request.method === 'GET'
          ? readTeamDeputy(this.store.db, actorCredential, projectId, this.now())
          : changeTeamDeputy(this.store.db, actorCredential, projectId, await body(request, 2048), this.now()));
      }
      const workflowPlans = /^\/v1\/projects\/([0-9a-f-]{36})\/workflow-plans(?:\/([0-9a-f-]{36}))?$/.exec(path);
      if (workflowPlans && (request.method === 'GET' || request.method === 'POST')) {
        const projectId = workflowPlans[1]!;
        if (!UUID.test(projectId) || requestUrl.search) throw Error(TEAM_ORDER_INVALID);
        const actor = requireTeamProjectCapability(this.store.db, actorCredential, projectId, 'read');
        const read = request.method === 'GET';
        const input = checkedPlanRequest(read ? { workspaceId: actor.workspaceId, expectedMemberId: actor.id, projectId,
          operation: { action: 'read', select: workflowPlans[2] ?? null } } : await body(request, sharedPlanBytes + 8192));
        if (input.projectId !== projectId || (!read && (workflowPlans[2] || input.operation.action === 'read')))
          throw Error(TEAM_ORDER_INVALID);
        return reply(response, 200, teamWorkflowPlans(this.store, actorCredential, input, this.hostedAccountsRequired));
      }
      const task = /^\/v1\/projects\/([0-9a-f-]{36})\/manager\/review-task$/.exec(path);
      if (task && request.method === 'POST') {
        if (this.managerExecutor || !this.hostedAccountsRequired) throw Error(TEAM_ORDER_DENIED);
        const command = checkedReviewCommand(await body(request, 8192));
        if (requestUrl.search || command.projectId !== task[1]) throw Error(TEAM_ORDER_INVALID);
        const receipt = createReviewTask(this.store, actorCredential, command, this.hostedAccountsRequired, this.now());
        if (receipt && !receipt.repeated) this.broadcastCard(command.projectId, receipt.cardId, receipt.revision);
        return reply(response, 200, receipt);
      }
      const before = /^\/v1\/projects\/([0-9a-f-]{36})\/manager\/predecessor$/.exec(path);
      if (before && request.method === 'POST') {
        const command = checkedTeamCardBefore(await body(request, 4096));
        if (requestUrl.search || command.projectId !== before[1]) throw Error(TEAM_ORDER_INVALID);
        return reply(response, 200, insertTeamCardBefore(this.store, actorCredential, command));
      }
      const order = /^\/v1\/projects\/([0-9a-f-]{36})\/manager\/order$/.exec(path);
      if (order && request.method === 'POST') {
        const input = checkedTeamRunOrderChange(await body(request, 4096));
        if (!UUID.test(order[1]!) || requestUrl.search || order[1] !== input.projectId) throw Error(TEAM_ORDER_INVALID);
        return reply(response, 200, changeTeamRunOrder(this.store, actorCredential, input));
      }
      const follow = /^\/v1\/projects\/([0-9a-f-]{36})\/manager\/follow$/.exec(path);
      if (follow && request.method === 'POST') {
        if (!UUID.test(follow[1]!) || requestUrl.search) throw new Error('Invalid request body');
        const requestBody = await body(request, 4096);
        if (requestBody.action === 'reserve') this.requireCorrectionPaths(request, actorCredential, follow[1]!);
        return reply(response, 200, teamFollowStartRequest(this.store, actorCredential, follow[1]!,
          requestBody as import('../shared/team-follow-start').FollowRequest, this.hostedAccountsRequired,
          new Date(), request.headers['x-branchloom-join-point'] === '1'));
      }
      const repair = /^\/v1\/projects\/([0-9a-f-]{36})\/manager\/repair$/.exec(path);
      if (repair && request.method === 'POST') {
        if (!UUID.test(repair[1]!) || requestUrl.search) throw new Error('Invalid request body');
        const requestBody = await body(request, 4096);
        if (requestBody.action === 'reserve') this.requireCorrectionPaths(request, actorCredential, repair[1]!);
        return reply(response, 200, teamRepairRequest(this.store, actorCredential, repair[1]!,
          requestBody as import('../shared/team-repair').RepairRequest, this.hostedAccountsRequired));
      }
      const reviewRoute = /^\/v1\/projects\/([0-9a-f-]{36})\/member-review-route$/.exec(path);
      if (reviewRoute && (request.method === 'GET' || request.method === 'POST')) {
        const projectId = reviewRoute[1]!;
        if (!UUID.test(projectId) || requestUrl.search) throw new Error('Invalid request body');
        return reply(response, 200, request.method === 'GET'
          ? readTeamMemberReviewRoute(this.store, actorCredential, projectId)
          : saveTeamMemberReviewRoute(this.store, actorCredential, projectId, await body(request)));
      }
      const bases = /^\/v1\/projects\/([0-9a-f-]{36})\/review-bases$/.exec(path);
      if (bases && request.method === 'GET') {
        const projectId = bases[1]!;
        if (!UUID.test(projectId) || requestUrl.search) throw new Error('Invalid request body');
        return reply(response, 200, reviewBaseHistory(this.store, actorCredential, projectId));
      }
      if (live && (request.method === 'GET' || request.method === 'POST')) {
        const projectId = live[1]!, knownFrameId = live[2];
        if (request.url !== path || !UUID.test(projectId) || (knownFrameId && !UUID.test(knownFrameId)) ||
          (request.method === 'POST' ? !!knownFrameId : request.headers['transfer-encoding'] ||
            Number(request.headers['content-length'] ?? 0) !== 0)) throw new Error('Invalid request body');
        let command;
        if (request.method === 'POST') {
          requireTeamProjectCapability(this.store.db, actorCredential, projectId, 'share_result');
          command = await body(request, LIVE_BODY_LIMIT);
          if (!this.address) throw Error(LIVE_CHANGED);
          if (this.hostedAccountsRequired) requireHostedAccount(this.store.db, actorCredential);
        }
        return reply(response, 200, this.liveState.previews.exchange(this.store, actorCredential, this.instance,
          projectId, this.now(), command, knownFrameId, projectRevision));
      }
      const proof = /^\/v1\/projects\/([0-9a-f-]{36})\/design-proofs(?:\/([0-9a-f-]{36}))?$/.exec(path);
      if (proof && (request.method === 'GET' || request.method === 'POST')) {
        const projectId = proof[1]!, runId = proof[2];
        if (!UUID.test(projectId) || (runId && !UUID.test(runId)) || requestUrl.search) throw new Error('Invalid request body');
        if (request.method === 'GET') return reply(response, 200, runId
          ? readSharedProof(this.store, actorCredential, projectId, runId, this.now())
          : listSharedProofs(this.store, actorCredential, projectId, this.now()));
        if (runId) throw new Error('Invalid request body');
        requireTeamProjectCapability(this.store.db, actorCredential, projectId, 'read_code');
        const command = await body(request, PROOF_BODY_LIMIT) as ProofCommand;
        return reply(response, 200, changeSharedProof(this.store, actorCredential, projectId, command, this.now()));
      }
      if (studio && request.method === 'POST') {
        const projectId = studio[1]!;
        if (!UUID.test(projectId) || requestUrl.search) throw new Error('Invalid request body');
        const command = await body(request, 2_048);
        if (!this.address) throw new Error('Invalid request body');
        if (this.hostedAccountsRequired) requireHostedAccount(this.store.db, actorCredential);
        return reply(response, 200, teamStudioPlacement(this.store, actorCredential, projectId, command,
          this.now(), this.instance, this.hostedAccountsRequired, projectRevision));
      }
      const design = /^\/v1\/projects\/([0-9a-f-]{36})\/design-guide$/.exec(path);
      if (design && (request.method === 'GET' || request.method === 'POST')) {
        const projectId = design[1]!;
        if (!UUID.test(projectId) || requestUrl.search) throw new Error('Invalid request body');
        const value = request.method === 'POST' ? await body(request, 24_576) : undefined;
        return reply(response, 200, asksForCreations(value) ? teamCreations(this.store, actorCredential, projectId, value) : teamDesign(this.store, actorCredential, projectId, value));
      }
      const repositories = /^\/v1\/projects\/([0-9a-f-]{36})\/repositories$/.exec(path);
      if (repositories && (request.method === 'GET' || request.method === 'POST')) {
        const projectId = repositories[1]!;
        if (!UUID.test(projectId) || requestUrl.search) throw new Error('Invalid request body');
        requireTeamProjectCapability(this.store.db, actorCredential, projectId, 'read');
        const change = request.method === 'POST' ? await body(request, 32_768) as RepositoryChange : undefined;
        return reply(response, 200, teamRepositories(this.store.db, actorCredential, projectId, change));
      }
      const agentBase = /^\/v1\/projects\/([0-9a-f-]{36})\/agent-base$/.exec(path);
      if (agentBase && (request.method === 'GET' || request.method === 'POST')) {
        const projectId = agentBase[1]!;
        if (!UUID.test(projectId) || requestUrl.search) throw new Error('Invalid request body');
        const base = request.method === 'GET'
          ? readTeamAgentBase(this.store, actorCredential, projectId, this.hostedAccountsRequired)
          : changeTeamAgentBase(this.store, actorCredential, projectId, this.hostedAccountsRequired, await body(request));
        const correctionId = base.kind === 'commit' && this.store.db.prepare(
          'SELECT transfer_id FROM team_member_corrections WHERE project_id=? AND base_revision=? AND base_commit=?')
          .pluck().get(projectId, base.revision, base.commit);
        if (!correctionId) return reply(response, 200, base);
        const source = request.method === 'GET' && this.corrections(projectId) && base.canManage && !base.repositoryRequired &&
          typeof correctionId === 'string' && recoverySource(this.store, this.memberTransfers, actorCredential, projectId, correctionId);
        // Older desktop clients can automatically fast-forward a normal commit.
        return reply(response, 200, { ...base, kind: 'correction', ...source && { correctionSource: source } });
      }
      const agentStart = /^\/v1\/projects\/([0-9a-f-]{36})\/members\/([0-9a-f-]{36})\/agent-start$/.exec(path);
      if (agentStart && request.method === 'POST') {
        const projectId = agentStart[1]!, memberId = agentStart[2]!;
        if (!UUID.test(projectId) || !UUID.test(memberId) || requestUrl.search) throw new Error('Invalid request body');
        return reply(response, 200, changeTeamAgentStart(this.store.db, actorCredential, projectId, memberId,
          this.hostedAccountsRequired, await body(request)));
      }
      const agentRequest = /^\/v1\/projects\/([0-9a-f-]{36})\/agent-request$/.exec(path);
      if (agentRequest && request.method === 'POST') {
        const projectId = agentRequest[1]!;
        if (!UUID.test(projectId) || request.url !== path) throw new Error('Invalid request body');
        const answer = changeAgentRequest(this.store.db, actorCredential, projectId, await body(request), new Date(this.now()).toISOString());
        this.liveState.boardChanged?.(projectId);
        return reply(response, 200, answer);
      }
      if (path === '/v1/workspace/manager' && request.method === 'GET') {
        return reply(response, 200, { ...readTeamManagerSettings(this.store, actorCredential),
          repliesSupported: this.managerExecutor !== null, descriptionsSupported: this.managerExecutor !== null });
      }
      if (path === '/v1/workspace/manager' && request.method === 'POST') {
        const value = await body(request);
        const settings = saveTeamManagerSettings(this.store, {
          credential: actorCredential, expectedRevision: value.expectedRevision as number,
          agentId: value.agentId as string | null, model: value.model as string | null,
          effort: value.effort as import('../shared/types').ColumnEffort | null,
          initiative: value.initiative as import('./team-manager-settings').TeamManagerInitiative,
          memberQuestionsEnabled: value.memberQuestionsEnabled as boolean | undefined,
        });
        return reply(response, 200, { ...settings, repliesSupported: this.managerExecutor !== null,
          descriptionsSupported: this.managerExecutor !== null });
      }
      const shareGrant = /^\/v1\/projects\/([0-9a-f-]{36})\/members\/([0-9a-f-]{36})\/result-sharing$/.exec(path);
      if (shareGrant && request.method === 'POST') {
        if (!UUID.test(shareGrant[1]!) || requestUrl.search) throw Error('Invalid request body');
        return reply(response, 200, grantResultSharing(this.store, actorCredential, shareGrant[1]!, shareGrant[2]!,
          this.hostedAccountsRequired, await body(request)));
      }
      const joint = /^\/v1\/projects\/([0-9a-f-]{36})\/joint-results$/.exec(path);
      if (joint && request.method === 'POST') {
        const projectId = joint[1]!;
        if (!UUID.test(projectId) || requestUrl.search) throw Error('Invalid request body');
        requireTeamProjectCapability(this.store.db, actorCredential, projectId, 'read_code');
        const value = await body(request, JOINT_MAX_BODY);
        try {
          return reply(response, 200, jointResultRequest(this.store, actorCredential, projectId,
            this.hostedAccountsRequired, value, this.now()));
        } catch (reason) {
          if (reason instanceof Error && reason.message === 'Team agent base is locked while a run is active.')
            return reply(response, 424, { error: 'A project run is active.' });
          throw reason;
        }
      }
      const memberResult = /^\/v1\/projects\/([0-9a-f-]{36})\/member-results\/([0-9a-f-]{36})$/.exec(path);
      if (memberResult && UUID.test(memberResult[1]!) && UUID.test(memberResult[2]!) &&
        (request.method === 'PUT' || request.method === 'GET')) {
        const projectId = memberResult[1]!;
        const transferId = memberResult[2]!;
        // The extra grant is independent from start_agent. A revoked member cannot inspect or send a result.
        requireTeamProjectCapability(this.store.db, actorCredential, projectId, 'share_result');
        if (request.method === 'GET') {
          const receipt = this.memberTransfers.receipt(transferId);
          if (!receipt) return reply(response, 404, { error: 'Member result transfer not found' });
          this.assertMemberTransfer(actorCredential, projectId, transferId, receipt.manifest);
          if (this.corrections(projectId) || this.protectedRun(receipt.manifest.runId)) {
            requireHostedAccount(this.store.db, actorCredential);
            requireCorrectionRun(this.store, actorCredential, receipt.manifest, 'receipt');
          }
          return reply(response, 200, receipt);
        }
        const consent = request.headers['x-branchloom-owner-share'];
        const corrections = this.corrections(projectId);
        if (consent !== undefined && (consent !== '1' || !corrections)) throw Error('Invalid request body');
        const manifest = memberManifestHeader(request);
        this.assertMemberTransfer(actorCredential, projectId, transferId, manifest);
        if (corrections) requireCorrectionRun(this.store, actorCredential, manifest, 'send');
        else if (this.protectedRun(manifest.runId)) throw Error(RESULT_GONE);
        const bytes = await memberBundleBody(request, manifest.bundleBytes);
        assertWritable();
        this.assertMemberTransfer(actorCredential, projectId, transferId, manifest);
        if (corrections !== this.corrections(projectId) || (!corrections && this.protectedRun(manifest.runId))) throw Error(RESULT_GONE);
        if (corrections) requireHostedAccount(this.store.db, actorCredential);
        const receipt = corrections
          ? receiveCorrection(this.store, this.memberTransfers, actorCredential, manifest, bytes, consent === '1')
          : this.memberTransfers.receive(manifest, bytes);
        reply(response, 201, receipt);
        this.liveState.boardChanged?.(projectId);
        return;
      }
      // A named recipient may collect only the currently approved delta. These
      // endpoints never authorize inspection of the inbox or an adoption.
      const copy = (this.resultPickup === 'corrections' || this.resultPickup === 'project') &&
        /^\/v1\/projects\/([0-9a-f-]{36})\/member-results\/(?:current-release|([0-9a-f-]{36})\/(checkout|release))$/.exec(path);
      if (copy && UUID.test(copy[1]!) && (!copy[2] || UUID.test(copy[2])) && this.corrections(copy[1]!) &&
        request.method === (copy[3] === 'release' ? 'POST' : 'GET')) {
        const projectId = copy[1]!, transferId = copy[2];
        if (request.url !== path || request.headers['content-encoding'] || request.headers['transfer-encoding'] ||
          request.headers.range || (request.method === 'GET' && Number(request.headers['content-length'] ?? 0)))
          throw Error('Invalid request body');
        requireHostedAccount(this.store.db, actorCredential);
        if (transferId && copy[3] === 'release') {
          const command = await body(request, 1536);
          requireHostedAccount(this.store.db, actorCredential);
          if (!this.corrections(projectId)) throw Error(RESULT_GONE);
          if (command.action !== 'list') assertWritable();
          const result = manageOwnerCopy(this.store, this.memberTransfers, actorCredential, projectId, transferId,
            command, this.instance, projectRevision);
          reply(response, 200, result);
          if (command.action !== 'list') this.liveState.boardChanged?.(projectId);
          return;
        }
        const release = currentOwnerCopy(this.store, this.memberTransfers, actorCredential, projectId);
        if (!transferId) return reply(response, 200, { release });
        if (!release || release.receipt.manifest.transferId !== transferId ||
          request.headers['x-branchloom-grant'] !== release.grantId) throw Error(RESULT_DENIED);
        const packet = this.memberTransfers.bundleForImport(transferId);
        if (!packet || packet.receipt.manifest.bundleSha256 !== release.receipt.manifest.bundleSha256) throw Error(RESULT_GONE);
        return void sendPackage(response, packet);
      }
      // On the device of the owner the packages lie next to the project, so only a hosted team server hands them over.
      const results = this.resultPickup && /^\/v1\/projects\/([0-9a-f-]{36})\/member-results(?:\/([0-9a-f-]{36})\/(package|inspection|decision|correction))?$/.exec(path);
      if (results && [results[1]!, results[2] ?? results[1]!].every(id => UUID.test(id)) &&
        (!['correction', 'inspection'].includes(results[3] ?? '') || this.corrections(results[1]!)) &&
        request.method === (results[3] === 'decision' || results[3] === 'correction' ? 'POST' : 'GET')) {
        const [, projectId, transferId, part] = results as unknown as [string, string, string, string?];
        if (request.url !== path || request.headers['content-encoding']) throw Error('Invalid request body');
        const corrections = this.corrections(projectId);
        if (!part) return reply(response, 200, { results: listMemberResults(this.store.db, this.memberTransfers,
          actorCredential, projectId, this.keptResults, corrections, !corrections && this.resultPickup === 'project') });
        if (part === 'inspection') {
          requireHostedAccount(this.store.db, actorCredential);
          return reply(response, 200, inspectMemberCorrection(this.store, this.memberTransfers, actorCredential, projectId, transferId, new Date(this.now()).toISOString()));
        }
        if (part === 'package') {
          const packet = memberResultPackage(this.store.db, this.memberTransfers, actorCredential, projectId, transferId);
          if (corrections) requireCorrectionRun(this.store, actorCredential, packet.receipt.manifest, 'read');
          else if (this.protectedRun(packet.receipt.manifest.runId)) throw Error(RESULT_GONE);
          return void sendPackage(response, packet);
        }
        requireTeamProjectCapability(this.store.db, actorCredential, projectId, 'read_code');
        const command = await body(request, part === 'correction' ? 1536 : 256);
        requireHostedAccount(this.store.db, actorCredential);
        if (corrections !== this.corrections(projectId)) throw Error(RESULT_GONE);
        if (part === 'decision' && !corrections && this.resultPickup === 'project' &&
          this.protectedRun(this.memberTransfers.listed(transferId).manifest.runId)) throw Error(RESULT_GONE);
        if (part === 'decision' && corrections) {
          if (command.decision !== 'declined') throw Error('Invalid request body');
          // Rejecting a delivery needs its authorized identity, not a successful Git import.
          const receipt = this.memberTransfers.listed(transferId);
          if (receipt.manifest.projectId !== projectId) throw Error(RESULT_GONE);
          requireCorrectionRun(this.store, actorCredential, receipt.manifest, 'decline');
        }
        const at = new Date(this.now()).toISOString();
        const decided = part === 'correction'
          ? shareMemberCorrection(this.store, this.memberTransfers, actorCredential, projectId, transferId, command, at)
          : decideMemberResult(this.store.db, actorCredential, projectId, transferId, command.decision, at);
        reply(response, 200, decided);
        this.liveState.boardChanged?.(projectId);
        return;
      }
      const projectInvite = /^\/v1\/projects\/([0-9a-f-]{36})\/invitations$/.exec(path);
      if (request.method === 'POST' && (path === '/v1/workspace/invitations' || projectInvite)) {
        const actor = authenticateTeamMember(this.store.db, actorCredential);
        const value = await body(request);
        if ('projectId' in value && value.projectId !== projectInvite?.[1]) throw new Error('Invalid request body');
        const invite = createTeamMemberInvite(this.store.db, actorCredential, actor.workspaceId,
          value.role as AssignableTeamRole, projectInvite?.[1]);
        return reply(response, 201, projectInvite ? { ...invite, projectId: projectInvite[1] } : invite);
      }
      if (request.method === 'GET' && path === '/v1/workspace/invitations') {
        return reply(response, 200, { invitations: listActiveTeamMemberInvites(this.store.db, actorCredential) });
      }
      const inviteRevoke = /^\/v1\/workspace\/invitations\/([0-9a-f-]{36})\/revoke$/.exec(path);
      if (request.method === 'POST' && inviteRevoke && UUID.test(inviteRevoke[1]!)) {
        revokeTeamMemberInvite(this.store.db, actorCredential, inviteRevoke[1]!);
        return reply(response, 200, { revoked: true });
      }
      const memberRevoke = /^\/v1\/workspace\/members\/([0-9a-f-]{36})\/revoke$/.exec(path);
      if (request.method === 'POST' && memberRevoke) {
        revokeTeamMember(this.store.db, actorCredential, memberRevoke[1]!);
        for (const subscriber of this.liveState.subscribers) {
          if (subscriber.memberId === memberRevoke[1]) subscriber.response.end();
        }
        for (const subscriber of this.liveState.whiteboardSubscribers) {
          if (subscriber.memberId === memberRevoke[1]) subscriber.response.end();
        }
        return reply(response, 200, { revoked: true });
      }
      const memberRole = /^\/v1\/workspace\/members\/([0-9a-f-]{36})\/role$/.exec(path);
      if (request.method === 'POST' && memberRole) {
        const value = await body(request);
        const changed = changeTeamMemberRole(this.store.db, {
          credential: actorCredential, memberId: memberRole[1]!, role: value.role as AssignableTeamRole,
          expectedRevision: value.expectedRevision as number, mutationId: value.mutationId as string,
        });
        if (!changed.repeated) this.liveState.typing.recheckMember(this.store, changed.memberId);
        reply(response, 200, changed);
        if (!changed.repeated) this.refreshPresence();
        return;
      }
      const memberColor = /^\/v1\/projects\/([0-9a-f-]{36})\/members\/([0-9a-f-]{36})\/color$/.exec(path);
      if (request.method === 'POST' && memberColor) {
        const value = await body(request);
        return reply(response, 200, changeTeamMemberColor(this.store.db, {
          credential: actorCredential, projectId: memberColor[1]!, memberId: memberColor[2]!, colorKey: value.colorKey as TeamMemberColor,
          expectedRevision: value.expectedRevision as number, mutationId: value.mutationId as string,
        }));
      }
      if (request.method === 'GET' && path === '/v1/workspace') {
        const actor = authenticateTeamMember(this.store.db, actorCredential);
        const workspace = this.store.db.prepare('SELECT name FROM team_workspaces WHERE id = ?')
          .get(actor.workspaceId) as { name: string } | undefined;
        if (!workspace) throw new Error('Team credential is unavailable.');
        const projects = this.store.db.prepare(`SELECT project.id, project.name FROM team_projects linked
          JOIN projects project ON project.id = linked.project_id
          LEFT JOIN team_project_permissions permission ON permission.project_id = project.id AND permission.member_id = ?
          LEFT JOIN team_project_defaults defaults ON defaults.project_id = project.id
          WHERE linked.workspace_id = ? AND (? = 'owner' OR COALESCE(permission.access, defaults.access, 'edit') != 'none')
          ORDER BY project.name, project.id`).all(actor.id, actor.workspaceId, actor.role) as Array<{ id: string; name: string }>;
        const access = codeAccess(this.store.db, actor.id);
        return reply(response, 200, { member: { ...actor, ...(access === 'planning' ? { planningOnly: true } : {}),
            ...(access === 'paused' ? { codePaused: true } : {}) }, workspaceName: workspace.name,
          ...(hostedAccount ? { accountId: hostedAccount.accountId } : {}),
          protocolCapabilities: { cardPlanningDueDate: 1, planningRole: 1, ideaAreas: 1, ideaPlacement: 1, cardReferences: 1, boardReferences: 1, ideaList: 1, ideaTransfer: 1, boardSorting: 1, cardKnowledge: 1, runKnowledge: 1, ideaSorting: 1, planningTexts: 1,
            taskDraft: 1, taskAppend: 1, taskAppendStop: 1, manualCardCreation: 1, chatCardCreation: 1,
            ...(this.hostedAccountsRequired && { agentContext: 1 }), ...(this.resultPickup === 'corrections'
              ? { memberCorrections: 1, ownerCorrectionPickup: 1 } : this.resultPickup === 'project'
                ? { projectCorrections: 1, ownerCorrectionPickup: 1, memberResults: 1 } : this.resultPickup && { memberResults: 1 }) },
          projects: projects.map((project) => {
          let canEditDraft = true;
          let canManageTask = true;
          let canStartAgent = true;
          let canShareResult = true;
          let canReadCode = true;
          let canProposePlan = true;
          let canAcceptPlan = actor.role === 'owner' || actor.role === 'admin';
          try { requireTeamProjectCapability(this.store.db, actorCredential, project.id, 'edit_draft'); }
          catch { canEditDraft = false; }
          try { requireTeamProjectCapability(this.store.db, actorCredential, project.id, 'manage_task'); }
          catch { canManageTask = false; }
          try { requireTeamProjectCapability(this.store.db, actorCredential, project.id, 'start_agent'); }
          catch { canStartAgent = false; }
          try { requireTeamProjectCapability(this.store.db, actorCredential, project.id, 'share_result'); }
          catch { canShareResult = false; }
          try { requireTeamProjectCapability(this.store.db, actorCredential, project.id, 'read_code'); }
          catch { canReadCode = false; }
          try { requireTeamProjectCapability(this.store.db, actorCredential, project.id, 'propose_plan'); }
          catch { canProposePlan = false; }
          try { requireTeamProjectCapability(this.store.db, actorCredential, project.id, 'accept_plan'); }
          catch { canAcceptPlan = false; }
          return { id: project.id, name: sharedProjectTitle(project.name),
            ...(this.resultPickup === 'project' && this.corrections(project.id) && { memberCorrections: 1 }),
            canEditDraft, canManageTask, canStartAgent, canShareResult, canReadCode, canProposePlan, canAcceptPlan };
        }) });
      }
      if (templates && (request.method === 'GET' || request.method === 'POST')) {
        const projectId = templates[1]!;
        if (!UUID.test(projectId) || request.url !== path || request.headers['content-encoding']) throw Error('Invalid request body');
        const read = request.method === 'GET';
        const actor = requireTeamProjectCapability(this.store.db, actorCredential, projectId, 'read');
        const input = checkedTeamPromptRequest(read ? { projectId, workspaceId: actor.workspaceId,
          expectedMemberId: actor.id, operation: { action: 'read' } } : await body(request, 8 * 1024));
        if (input.projectId !== projectId || (!read && input.operation.action === 'read')) throw Error('Invalid request body');
        if (this.hostedAccountsRequired) requireHostedAccount(this.store.db, actorCredential);
        return reply(response, 200, teamPrompts(this.store.db, actorCredential, input));
      }
      const extensions = /^\/v1\/projects\/([0-9a-f-]{36})\/extensions$/.exec(path);
      if (extensions && (request.method === 'GET' || request.method === 'POST')) {
        const projectId = extensions[1]!;
        if (!UUID.test(projectId) || request.url !== path || request.headers['content-encoding']) throw Error('Invalid request body');
        const read = request.method === 'GET';
        if (!read && this.allowProjectWrite && !projectRevision?.trim()) throw new ProjectWriteDenied();
        const actor = requireTeamProjectCapability(this.store.db, actorCredential, projectId, 'read');
        const sent: unknown = read ? { projectId, workspaceId: actor.workspaceId,
          expectedMemberId: actor.id, operation: { action: 'read' } } : await body(request, teamExtensionBytes);
        const about = !read && isPluginConsent(sent) ? sent : null, list = about ? null : checkedTeamExtensionRequest(sent);
        const input = (about ?? list)!;
        if (input.projectId !== projectId || (!read && input.operation.action === 'read')) throw Error('Invalid request body');
        if (this.hostedAccountsRequired) requireHostedAccount(this.store.db, actorCredential);
        if (about) return reply(response, 200, pluginConsents(this.store.db, actorCredential, about));
        return reply(response, 200, teamExtensions(this.store.db, actorCredential, list!));
      }
      const projectProfile = /^\/v1\/projects\/([0-9a-f-]{36})\/project-profile$/.exec(path);
      if (projectProfile && (request.method === 'GET' || request.method === 'POST')) {
        const id = projectProfile[1]!;
        if (!UUID.test(id) || request.url !== path || request.headers['content-encoding']) throw Error('Invalid request body');
        if (request.method === 'POST' && this.allowProjectWrite && !projectRevision?.trim()) throw new ProjectWriteDenied();
        const input = request.method === 'POST' ? await body(request, profileBodyLimit) : undefined;
        if (this.hostedAccountsRequired) requireHostedAccount(this.store.db, actorCredential);
        return reply(response, 200, teamProjectProfile(this.store.db, actorCredential, id, input));
      }
      const memberProfile = /^\/v1\/projects\/([0-9a-f-]{36})\/members\/([0-9a-f-]{36})\/profile$/.exec(path);
      if (memberProfile && (request.method === 'GET' || request.method === 'POST')) {
        const projectId = memberProfile[1]!, memberId = memberProfile[2]!;
        if (!UUID.test(projectId) || !UUID.test(memberId)) throw Error('Invalid request body');
        const result = request.method === 'GET'
          ? teamProfile(this.store.db, actorCredential, projectId, memberId)
          : saveTeamProfile(this.store.db, actorCredential, projectId, memberId, await body(request, profileBodyLimit));
        return reply(response, 200, result);
      }
      const ownProviders = /^\/v1\/projects\/([0-9a-f-]{36})\/members\/([0-9a-f-]{36})\/providers$/.exec(path);
      if (ownProviders && (request.method === 'GET' || request.method === 'POST')) {
        const projectId = ownProviders[1]!, memberId = ownProviders[2]!;
        if (!UUID.test(projectId) || !UUID.test(memberId) || request.url !== path) throw Error('Invalid request body');
        return reply(response, 200, request.method === 'GET'
          ? teamProviderSharing(this.store.db, actorCredential, projectId, memberId)
          : saveTeamProviders(this.store.db, actorCredential, projectId, memberId, await body(request, PROVIDER_BYTES)));
      }
      const projectMembers = /^\/v1\/projects\/([0-9a-f-]{36})\/members$/.exec(path);
      if (request.method === 'GET' && projectMembers) {
        return reply(response, 200, { members: withAgentRequests(this.store.db, actorCredential, projectMembers[1]!, listTeamProjectMembers(this.store.db, actorCredential, projectMembers[1]!)) });
      }
      const projectPresence = /^\/v1\/projects\/([0-9a-f-]{36})\/presence$/.exec(path);
      if (projectPresence && (request.method === 'GET' || request.method === 'POST')) {
        const projectId = projectPresence[1]!;
        const actor = requireTeamProjectCapability(this.store.db, actorCredential, projectId, 'read');
        if (request.method === 'POST') {
          const value = await body(request);
          if (typeof value.clientId !== 'string' || !UUID.test(value.clientId) ||
            Object.hasOwn(value, 'editing') || !Object.hasOwn(value, 'view') || value.view !== null && !isTeamPresenceView(value.view) ||
            (value.cardId !== undefined && value.cardId !== null &&
              (value.view !== 'board' || typeof value.cardId !== 'string' || !UUID.test(value.cardId)))) {
            return reply(response, 400, { error: 'Invalid team presence view' });
          }
          const cardId = typeof value.cardId === 'string' ? value.cardId : null;
          if (cardId && !this.store.db.prepare('SELECT 1 FROM cards WHERE id = ? AND project_id = ? AND archived_at IS NULL')
            .get(cardId, projectId)) return reply(response, 400, { error: 'Invalid team presence card' });
          const key = `${this.instance}:${projectId}:${actor.id}:${value.clientId}`;
          if (value.view === null) this.liveState.presence.delete(key);
          else {
            this.expirePresence();
            if (!this.liveState.presence.has(key) && this.liveState.presence.size >= 100) return reply(response, 429, { error: 'Too many live team viewers' });
            this.liveState.presence.set(key, { projectId, listenerId: this.instance, memberId: actor.id, displayName: actor.displayName,
              view: value.view as TeamPresenceView, ...(cardId ? { cardId } : {}),
              observedAt: new Date(this.now()).toISOString(), lastSeen: this.now() });
          }
        }
        return reply(response, 200, { members: this.projectPresence(projectId, actorCredential) });
      }
      const whiteboard = /^\/v1\/projects\/([0-9a-f-]{36})\/whiteboard$/.exec(path);
      const whiteboardMutations = /^\/v1\/projects\/([0-9a-f-]{36})\/whiteboard\/mutations$/.exec(path);
      const whiteboardEvents = /^\/v1\/projects\/([0-9a-f-]{36})\/whiteboard\/events$/.exec(path);
      const whiteboardSelection = /^\/v1\/projects\/([0-9a-f-]{36})\/whiteboard\/selection$/.exec(path);
      const whiteboardPromotionPreview = /^\/v1\/projects\/([0-9a-f-]{36})\/whiteboard\/promotions\/preview$/.exec(path);
      const whiteboardPromotion = /^\/v1\/projects\/([0-9a-f-]{36})\/whiteboard\/promotions$/.exec(path);
      const planRequests = /^\/v1\/projects\/([0-9a-f-]{36})\/plan-requests$/.exec(path);
      const planRequestPreview = /^\/v1\/projects\/([0-9a-f-]{36})\/plan-requests\/preview$/.exec(path);
      const planBundles = /^\/v1\/projects\/([0-9a-f-]{36})\/plan-bundles$/.exec(path);
      const planBundlePreviewRoute = /^\/v1\/projects\/([0-9a-f-]{36})\/plan-bundles\/preview$/.exec(path);
      const planBundleAccept = /^\/v1\/projects\/([0-9a-f-]{36})\/plan-bundles\/accept$/.exec(path);
      const planBundleDecision = /^\/v1\/projects\/([0-9a-f-]{36})\/plan-bundles\/([0-9a-f-]{36})\/decision$/.exec(path);
      const projectMessages = /^\/v1\/projects\/([0-9a-f-]{36})\/discussion\/messages$/.exec(path);
      const managerReplies = /^\/v1\/projects\/([0-9a-f-]{36})\/discussion\/manager-replies$/.exec(path);
      const managerReplySource = /^\/v1\/projects\/([0-9a-f-]{36})\/discussion\/manager-replies\/([0-9a-f-]{36})\/sources\/([0-9a-f-]{36})$/.exec(path);
      const topicMutes = /^\/v1\/projects\/([0-9a-f-]{36})\/discussion\/mutes$/.exec(path);
      const calendar = /^\/v1\/projects\/([0-9a-f-]{36})\/calendar\/events$/.exec(path);
      if (calendar && request.method === 'GET') {
        return reply(response, 200, listTeamCalendarEvents(this.store,
          { credential: actorCredential, projectId: calendar[1]! }));
      }
      if (calendar && request.method === 'POST') {
        const value = await body(request, 24 * 1024);
        const lead = value.managerLeadMinutes;
        if (lead !== undefined ? value.kind !== undefined : value.reminderKind !== undefined)
          throw Error('Invalid team calendar event.');
        return reply(response, 200, saveTeamCalendarEvent(this.store, {
          credential: actorCredential, projectId: calendar[1]!,
          eventId: value.eventId as string | null, expectedRevision: value.expectedRevision as number,
          mutationId: value.mutationId as string, kind: (lead === undefined ? value.kind : value.reminderKind) as 'meeting' | 'review',
          ...(lead !== undefined && { managerLeadMinutes: lead as import('../shared/team-calendar').TeamCalendarMutationInput['managerLeadMinutes'] }),
          title: value.title as string, startsAt: value.startsAt as string, endsAt: value.endsAt as string,
          timeZone: value.timeZone as string, agenda: value.agenda as string,
          participantIds: value.participantIds as string[], cardId: value.cardId as string | null,
          cancelled: value.cancelled as boolean,
        }));
      }
      if (topicMutes && request.method === 'GET') {
        return reply(response, 200, { mutedTopics: listTeamTopicMutes(this.store.db,
          { credential: actorCredential, projectId: topicMutes[1]! }) });
      }
      if (topicMutes && request.method === 'POST') {
        const value = await body(request);
        return reply(response, 200, setTeamTopicMute(this.store.db, { credential: actorCredential,
          projectId: topicMutes[1]!, topicCardId: value.topicCardId as string | null,
          muted: value.muted as boolean }));
      }
      const planDecision = /^\/v1\/projects\/([0-9a-f-]{36})\/plan-requests\/([0-9a-f-]{36})\/decision$/.exec(path);
      const ownerQuestions = /^\/v1\/projects\/([0-9a-f-]{36})\/discussion\/manager-questions$/.exec(path);
      if (ownerQuestions && (request.method === 'GET' || request.method === 'POST')) {
        const projectId = ownerQuestions[1]!;
        const params = requestUrl.searchParams;
        if (request.method === 'POST') {
          if (requestUrl.search) throw Error('Invalid request body');
          const value = await body(request, 16 * 1024);
          return reply(response, 200, answerManagerQuestion(this.store,
            { credential: actorCredential, projectId, now: this.now() }, value));
        }
        if (params.size > 1 || (params.size && !params.has('source') && !params.has('before')))
          throw Error('Invalid request body');
        return reply(response, 200, listManagerQuestions(this.store,
          { credential: actorCredential, projectId, now: this.now() },
          { source: params.get('source') ?? undefined, before: params.get('before') ?? undefined }));
      }
      const typing = /^\/v1\/projects\/([0-9a-f-]{36})\/discussion\/typing$/.exec(path);
      if (typing && request.method === 'POST') {
        const value = await body(request, 512);
        if (!validPulse(value) || request.url !== path || request.headers['content-encoding'])
          return reply(response, 400, { error: 'Invalid discussion activity' });
        this.liveState.typing.publish(this.store, actorCredential, typing[1]!, this.instance, value);
        return reply(response, 200, { ok: true });
      }
      if (projectMessages && request.method === 'GET') {
        const topic = requestUrl.searchParams.get('topic');
        const topicCardId = topic === null ? undefined : topic === 'general' ? null : topic.startsWith('card:') ? topic.slice(5) : topic;
        const scope = { credential: actorCredential, projectId: projectMessages[1]!, topicCardId };
        const catalog = requestUrl.searchParams.get('topics');
        const decisions = topicCardId === null && requestUrl.searchParams.get('decisions') === '1' ? listTeamDecisionMessages(this.store, scope) : undefined;
        return reply(response, 200, { supportsManagerQuestions: true, supportsProtectedMessages: true, messages: listTeamProjectMessages(this.store, scope),
          ...(topicCardId !== undefined && catalog && {
            activity: visibleActivity(this.liveState.typing.read(this.store, actorCredential, scope.projectId, topicCardId)),
          }),
          ...(topicCardId !== undefined && catalog && listTeamDiscussionTopics(this.store, scope, catalog)),
          ...(decisions && { decisions, decisionTopics: decisionTopics(this.store.db, scope, decisions,
            requestUrl.searchParams.get('comparison') === '1', requestUrl.searchParams.get('details') === '1', this.now()) }) });
      }
      if (projectMessages && request.method === 'POST') {
        const value = await body(request, 16 * 1024);
        if (Object.hasOwn(value, 'decisionTopic')) {
          if (Object.keys(value).length !== 1 || requestUrl.search) throw Error('Invalid request body');
          return reply(response, 200, changeDecisionTopic(this.store.db,
            { credential: actorCredential, projectId: projectMessages[1]!, store: this.store,
              hosted: this.hostedAccountsRequired, now: () => this.now() }, value.decisionTopic));
        }
        return reply(response, 200, postTeamProjectMessage(this.store, {
          credential: actorCredential, projectId: projectMessages[1]!,
          mutationId: value.mutationId as string, body: value.body, protectedBody: value.protectedBody,
          topicCardId: value.topicCardId as string | null | undefined }));
      }
      if (managerReplies && request.method === 'GET') {
        const topic = requestUrl.searchParams.get('topic');
        const topicCardId = topic === 'general' ? null : topic?.startsWith('card:') ? topic.slice(5) : '';
        return reply(response, 200, { replies: listTeamManagerReplies(this.store, {
          credential: actorCredential, projectId: managerReplies[1]!, topicCardId }) });
      }
      if (managerReplies && request.method === 'POST') {
        const value = await body(request);
        return reply(response, 200, await requestTeamManagerReply(this.store, {
          credential: actorCredential, projectId: managerReplies[1]!,
          sourceMessageId: value.sourceMessageId as string, question: value.question as string,
          mutationId: value.mutationId as string,
          expectedManagerRevision: value.expectedManagerRevision as number | undefined,
          expectedManagerId: value.expectedManagerId as string | undefined,
          includeDescriptions: value.includeDescriptions as boolean | undefined, language: value.language,
        }, this.managerExecutor && this.countedManager(managerReplies[1]!)));
      }
      if (managerReplySource && request.method === 'GET') {
        const topic = requestUrl.searchParams.get('topic');
        const topicCardId = topic === 'general' ? null : topic?.startsWith('card:') ? topic.slice(5) : '';
        return reply(response, 200, teamManagerReplySource(this.store, { credential: actorCredential,
          projectId: managerReplySource[1]!, replyId: managerReplySource[2]!,
          messageId: managerReplySource[3]!, topicCardId }));
      }
      if (whiteboard && request.method === 'GET') {
        return reply(response, 200, readTeamWhiteboard(this.store,
          { credential: actorCredential, projectId: whiteboard[1]!, levels: requestUrl.searchParams.get('levels') === '1' }));
      }
      if (whiteboardMutations && request.method === 'POST') {
        // A set of edits is saved as a whole, so it also has to arrive as a whole.
        const value = await body(request, 64 * 1024);
        const result = applyTeamWhiteboardMutation(this.store, { credential: actorCredential,
          projectId: whiteboardMutations[1]!, mutationId: value.mutationId as string,
          operation: value.operation });
        const moved = result.repeated ? undefined : this.whiteboardMove(whiteboardMutations[1]!, actorCredential, value.operation as TeamWhiteboardOperation, result);
        reply(response, 200, result);
        if (!result.repeated) this.broadcastWhiteboardRevision(whiteboardMutations[1]!, result.revision, moved);
        return;
      }
      if (whiteboardPromotionPreview && request.method === 'POST') {
        const value = await body(request);
        return reply(response, 200, previewTeamWhiteboardPromotion(this.store, { credential: actorCredential,
          projectId: whiteboardPromotionPreview[1]!, nodeId: value.nodeId as string,
          targetColumnId: value.targetColumnId as string,
          existingCardId: value.existingCardId as string | undefined }));
      }
      if (whiteboardPromotion && request.method === 'POST') {
        const value = await body(request);
        const result = acceptTeamWhiteboardPromotion(this.store, { credential: actorCredential,
          projectId: whiteboardPromotion[1]!, nodeId: value.nodeId as string,
          targetColumnId: value.targetColumnId as string, previewToken: value.previewToken as string,
          mutationId: value.mutationId as string, existingCardId: value.existingCardId as string | undefined });
        reply(response, 200, result);
        if (!result.repeated) this.broadcastWhiteboardRevision(whiteboardPromotion[1]!, result.revision);
        return;
      }
      if (planBundlePreviewRoute && request.method === 'POST') {
        const value = await body(request);
        return reply(response, 200, previewTeamPlanBundle(this.store, {
          ...planBundlePayload(value), credential: actorCredential, projectId: planBundlePreviewRoute[1]! }));
      }
      if (planBundles && request.method === 'GET') {
        return reply(response, 200, { requests: listTeamPlanBundles(this.store,
          { credential: actorCredential, projectId: planBundles[1]! }) });
      }
      if (planBundles && request.method === 'POST') {
        const value = await body(request);
        const result = submitTeamPlanBundle(this.store, {
          ...planBundlePayload(value), credential: actorCredential, projectId: planBundles[1]!,
          previewToken: value.previewToken as string, mutationId: value.mutationId as string });
        reply(response, 200, result);
        if (!result.repeated) this.broadcastWhiteboardRevision(planBundles[1]!,
          (this.store.db.prepare('SELECT revision FROM team_whiteboard_state WHERE project_id = ?')
            .get(planBundles[1]!) as { revision: number }).revision);
        return;
      }
      if (planBundleAccept && request.method === 'POST') {
        const value = await body(request);
        const result = acceptTeamPlanBundle(this.store, {
          ...planBundlePayload(value), credential: actorCredential, projectId: planBundleAccept[1]!,
          previewToken: value.previewToken as string, mutationId: value.mutationId as string });
        reply(response, 200, result);
        if (!result.repeated) this.broadcastWhiteboardRevision(planBundleAccept[1]!,
          (this.store.db.prepare('SELECT revision FROM team_whiteboard_state WHERE project_id = ?')
            .get(planBundleAccept[1]!) as { revision: number }).revision);
        return;
      }
      if (planBundleDecision && request.method === 'POST') {
        const value = await body(request);
        const result = decideTeamPlanBundle(this.store, { credential: actorCredential,
          projectId: planBundleDecision[1]!, requestId: planBundleDecision[2]!,
          decision: value.decision as 'approve' | 'reject', reason: value.reason as string,
          mutationId: value.mutationId as string });
        reply(response, 200, result);
        if (!result.repeated) this.broadcastWhiteboardRevision(planBundleDecision[1]!,
          (this.store.db.prepare('SELECT revision FROM team_whiteboard_state WHERE project_id = ?')
            .get(planBundleDecision[1]!) as { revision: number }).revision);
        return;
      }
      if (planRequests && request.method === 'GET') {
        return reply(response, 200, { requests: listTeamPlanRequests(this.store,
          { credential: actorCredential, projectId: planRequests[1]! }) });
      }
      if (planRequestPreview && request.method === 'POST') {
        const value = await body(request);
        return reply(response, 200, previewTeamPlanRequest(this.store, { credential: actorCredential,
          projectId: planRequestPreview[1]!, nodeId: value.nodeId as string,
          targetColumnId: value.targetColumnId as string,
          existingCardId: value.existingCardId as string | undefined }));
      }
      if (planRequests && request.method === 'POST') {
        const value = await body(request);
        const result = submitTeamPlanRequest(this.store, { credential: actorCredential,
          projectId: planRequests[1]!, nodeId: value.nodeId as string,
          targetColumnId: value.targetColumnId as string, sourceRevision: value.sourceRevision as number,
          previewToken: value.previewToken as string, mutationId: value.mutationId as string,
          existingCardId: value.existingCardId as string | undefined });
        reply(response, 200, result);
        if (!result.repeated) this.broadcastWhiteboardRevision(planRequests[1]!,
          (this.store.db.prepare('SELECT revision FROM team_whiteboard_state WHERE project_id = ?')
            .get(planRequests[1]!) as { revision: number }).revision);
        return;
      }
      if (planDecision && request.method === 'POST') {
        const value = await body(request);
        const result = decideTeamPlanRequest(this.store, { credential: actorCredential,
          projectId: planDecision[1]!, requestId: planDecision[2]!,
          decision: value.decision as 'approve' | 'reject', reason: value.reason as string,
          mutationId: value.mutationId as string });
        reply(response, 200, result);
        if (!result.repeated) this.broadcastWhiteboardRevision(planDecision[1]!,
          (this.store.db.prepare('SELECT revision FROM team_whiteboard_state WHERE project_id = ?')
            .get(planDecision[1]!) as { revision: number }).revision);
        return;
      }
      if (whiteboardEvents && request.method === 'GET') {
        const projectId = whiteboardEvents[1]!;
        const clientId = requestUrl.searchParams.get('clientId');
        if (!clientId || !UUID.test(clientId)) return reply(response, 400, { error: 'Invalid Whiteboard client ID' });
        const actor = requireTeamProjectCapability(this.store.db, actorCredential, projectId, 'read');
        const current = readTeamWhiteboard(this.store, { credential: actorCredential, projectId });
        if (streamsFull(this.liveState.whiteboardSubscribers, actor.id))
          return reply(response, 429, { error: 'Too many open team Whiteboard streams' });
        const subscriber: WhiteboardSubscriber = { response, credential: actorCredential,
          memberId: actor.id, projectId, clientId, listenerId: this.instance };
        response.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-store', Connection: 'keep-alive', 'X-Content-Type-Options': 'nosniff' });
        this.whiteboardSubscribers.add(subscriber);
        this.liveState.whiteboardSubscribers.add(subscriber);
        response.on('close', () => {
          this.whiteboardSubscribers.delete(subscriber);
          this.liveState.whiteboardSubscribers.delete(subscriber);
          const key = this.whiteboardSelectionKey(projectId, actor.id, clientId);
          const replacement = [...this.liveState.whiteboardSubscribers].some((other) =>
            other.projectId === projectId && other.memberId === actor.id && other.clientId === clientId);
          if (!replacement) this.liveState.whiteboardSelections.delete(key);
          this.refreshWhiteboard();
        });
        this.sendWhiteboard(subscriber, 'revision', { revision: current.revision });
        this.refreshWhiteboard();
        return;
      }
      if (whiteboardSelection && request.method === 'POST') {
        const projectId = whiteboardSelection[1]!;
        const actor = requireTeamProjectCapability(this.store.db, actorCredential, projectId, 'read');
        const value = await body(request);
        if (typeof value.clientId !== 'string' || !UUID.test(value.clientId) ||
          !Array.isArray(value.nodeIds) || value.nodeIds.length > 20 ||
          value.nodeIds.some((id: unknown) => typeof id !== 'string' || !UUID.test(id)))
          return reply(response, 400, { error: 'Invalid Whiteboard selection' });
        const ids = value.nodeIds as string[];
        if (new Set(ids).size !== ids.length || ids.some((id) => !this.store.db.prepare(
          'SELECT 1 FROM whiteboard_nodes WHERE project_id = ? AND id = ?').get(projectId, id)))
          return reply(response, 400, { error: 'Invalid Whiteboard selection' });
        const key = this.whiteboardSelectionKey(projectId, actor.id, value.clientId);
        this.whiteboardSelections(projectId);
        if (![...this.liveState.whiteboardSubscribers].some((subscriber) =>
          subscriber.projectId === projectId && subscriber.memberId === actor.id &&
          subscriber.clientId === value.clientId && !subscriber.response.writableEnded))
          return reply(response, 409, { error: 'Whiteboard selection requires an open team stream' });
        if (!this.liveState.whiteboardSelections.has(key) && this.liveState.whiteboardSelections.size >= 100)
          return reply(response, 429, { error: 'Too many live Whiteboard selections' });
        this.liveState.whiteboardSelections.set(key, { projectId, listenerId: this.instance,
          credential: actorCredential, memberId: actor.id, clientId: value.clientId,
          displayName: actor.displayName, nodeIds: ids, lastSeen: this.now() });
        this.refreshWhiteboard();
        return reply(response, 200, { members: this.whiteboardSelections(projectId) });
      }
      const cardArchive = /^\/v1\/projects\/([0-9a-f-]{36})\/card-(archive|trash)$/.exec(path);
      if (request.method === 'GET' && cardArchive) {
        const projectId = cardArchive[1]!;
        const before = requestUrl.searchParams.get('before') ?? undefined;
        if (!UUID.test(projectId) || (before !== undefined && !UUID.test(before)) ||
            request.url !== path + (before ? '?before=' + before : '')) throw Error('Invalid request body');
        const read = cardArchive[2] === 'trash' ? readTeamCardTrash : readTeamCardArchive;
        return reply(response, 200, read(this.store, actorCredential, projectId, before));
      }
      const archiveCard = /^\/v1\/projects\/([0-9a-f-]{36})\/cards\/([0-9a-f-]{36})\/(archive|archive-requests|trash)$/.exec(path);
      if (request.method === 'GET' && archiveCard?.[3] === 'trash') {
        if (request.url !== path) throw Error('Invalid request body');
        return reply(response, 200, readTeamTrashEffects(this.store, actorCredential, archiveCard[1]!, archiveCard[2]!));
      }
      if (request.method === 'POST' && archiveCard) {
        const command = await body(request);
        if (request.url !== path || command.projectId !== archiveCard[1] || command.cardId !== archiveCard[2])
          throw Error('Invalid request body');
        const apply = archiveCard[3] === 'trash' ? changeTeamCardTrash :
          archiveCard[3] === 'archive' ? changeTeamCardArchive : reviewTeamCardArchive;
        const receipt = apply(this.store, actorCredential, command);
        reply(response, 200, receipt);
        if (!receipt.repeated && receipt.action !== 'reject' && receipt.action !== 'propose')
          this.broadcastCard(archiveCard[1]!, receipt.cardId, receipt.revision);
        return;
      }
      const board = /^\/v1\/projects\/([0-9a-f-]{36})\/board$/.exec(path);
      const boardEvents = /^\/v1\/projects\/([0-9a-f-]{36})\/board\/events$/.exec(path);
      if (request.method === 'GET' && boardEvents) return this.liveState.boards.open(this.store.db,
        { response, credential: actorCredential, projectId: boardEvents[1]!, listenerId: this.instance });
      const createCard = /^\/v1\/projects\/([0-9a-f-]{36})\/cards$/.exec(path);
      if (request.method === 'POST' && createCard) {
        const value = await body(request, TEAM_CARD_CREATE_BYTES);
        // A manual command omits columnId so older coordinators reject it. Keep accepting the previous client format.
        const chat = value.chatColumnId !== undefined, manual = value.manualColumnId !== undefined;
        if (chat !== (value.onBehalfOf !== undefined) || chat && manual ||
            (chat || manual) && (value.columnId !== undefined || value.manualOnly !== undefined) ||
            value.manualOnly !== undefined && typeof value.manualOnly !== 'boolean') throw Error('Invalid request body');
        const result = createTeamCard(this.store, { credential: actorCredential, projectId: createCard[1]!,
          columnId: (chat ? value.chatColumnId : manual ? value.manualColumnId : value.columnId) as string,
          title: value.title as string, mutationId: value.mutationId as string, details: value.details,
          manualOnly: chat || manual || value.manualOnly === true, onBehalfOf: value.onBehalfOf });
        reply(response, 200, result);
        if (!result.repeated) this.liveState.boardChanged?.(createCard[1]!);
        return;
      }
      if (request.method === 'GET' && board) {
        const workflowGates = request.headers.accept === WORKFLOW_GATE_ACCEPT;
        const focusValues = requestUrl.searchParams.getAll('focusCardId');
        if (focusValues.length > 1 || (focusValues.length === 1 && !UUID.test(focusValues[0]!)))
          return reply(response, 400, { error: 'Invalid focused card ID' });
        // Older apps refuse more than 200 cards. Only an app that asks for all of them gets more.
        const cardValues = requestUrl.searchParams.getAll('cards');
        if (cardValues.length > 1 || (cardValues.length === 1 && cardValues[0] !== 'all'))
          return reply(response, 400, { error: 'Invalid card selection' });
        // A check of the whole project also needs what the board does not show, and whether the focused card is settled.
        const resultValues = requestUrl.searchParams.getAll('results');
        if (resultValues.length > 1 || (resultValues.length === 1 && resultValues[0] !== 'all'))
          return reply(response, 400, { error: 'Invalid result selection' });
        const view = this.store.db.transaction(() => {
          const reader = requireTeamProjectCapability(this.store.db, actorCredential, board[1]!, 'read');
          const snapshot = teamBoardSnapshot(this.store, board[1]!, focusValues[0], cardValues.length ? MAX_FULL_TEAM_BOARD_CARDS : undefined);
          const totalCards = this.store.db.prepare('SELECT COUNT(*) FROM cards WHERE project_id = ? AND archived_at IS NULL')
            .pluck().get(board[1]!) as number;
          const visibleCardIds = snapshot.cards.map((card) => card.id);
          const labels = new Map<string, string[]>();
          const shared = this.labelSource(board[1]!, visibleCardIds);
          for (const id of visibleCardIds) {
            const values = checkedTeamLabels(shared.get(id));
            if (values?.length) labels.set(id, values);
          }
          // Only the authenticated project board carries group links. Shared viewer links stay unchanged.
          const groups = projectCoordinationLinks(this.store.db, board[1]!, visibleCardIds, this.now());
          const supplements = supplementLinks(this.store.db, board[1]!, reader.id,
            reader.role === 'owner' || reader.role === 'admin' && teamMemberHasProjectCapability(this.store.db, reader.id, board[1]!, 'accept_plan'),
            visibleCardIds, this.now());
          const rows = visibleCardIds.length ? this.store.db.prepare(`SELECT id, content_revision, assignee_member_id,
              planned_due_date, completed_at, s.stamp AS archiveStamp
            FROM cards c LEFT JOIN team_card_archive_states s ON s.card_id=c.id
            WHERE project_id = ? AND archived_at IS NULL AND id IN (${visibleCardIds.map(() => '?').join(',')})`)
            .all(board[1]!, ...visibleCardIds) as Array<{ id: string; content_revision: number; assignee_member_id: string | null;
              planned_due_date: string | null; completed_at: string | null; archiveStamp: string | null }> : [];
          const stamps = new Map(rows.map(row => [row.id, row.archiveStamp]));
          const steps = selectedWorkerSteps(this.store.db, reader.workspaceId, board[1]!, visibleCardIds);
          const workflowCards = workflowBoundCards(this.store.db, board[1]!, visibleCardIds);
          const gates = teamRunGates(this.store, board[1]!, visibleCardIds, this.hostedAccountsRequired);
          const revisions = new Map(rows.map((row) => [row.id, row.content_revision]));
          const assignees = new Map(rows.map((row) => [row.id, row.assignee_member_id]));
          const plannedDueDates = new Map(rows.map((row) => [row.id, row.planned_due_date]));
          const completedAt = new Map(rows.map((row) => [row.id, row.completed_at]));
          const active = this.store.db.prepare(`SELECT run.id AS runId, run.card_id AS cardId,
              run.actor_id AS actorId, member.display_name AS actorName, run.state, run.updated_at AS updatedAt,
              run.stop_requested_at AS stopRequestedAt, run.agent_json AS agentJson, run.base_branch AS baseBranch, run.read_only AS readOnly
            FROM team_member_runs run JOIN team_members member ON member.id = run.actor_id
            WHERE run.project_id = ? AND run.state IN ('reserved','dispatching','running')
              AND (run.state != 'reserved' OR run.expires_at > ?)`)
            .all(board[1]!, new Date(this.now()).toISOString()) as Array<{ runId: string; cardId: string;
              actorId: string; actorName: string; updatedAt: string; stopRequestedAt: string | null; agentJson: string | null; baseBranch: string | null; readOnly: number;
              state: 'reserved' | 'dispatching' | 'running' }>;
          const memberRuns = new Map(active.map((item) => [item.cardId,
            { runId: item.runId, actorId: item.actorId, actorName: item.actorName,
              state: item.state, updatedAt: item.updatedAt, stopRequestedAt: item.stopRequestedAt, ...runAgent(item.agentJson),
              ...(item.baseBranch && { baseBranch: item.baseBranch }), ...(item.readOnly && { readOnly: true }) }]));
          const cardBases = sharedCardBases(this.store.db, board[1]!);
          const cardAgents = sharedCardAgents(this.store.db, board[1]!, !this.hostedAccountsRequired);
          const columnAgents = sharedColumnAgents(this.store.db, board[1]!);
          const phases = sharedCardPhases(this.store, board[1]!), rules = sharedColumnRules(this.store, board[1]!);
          const recentMemberRuns = visibleCardIds.length ? this.store.db.prepare(`SELECT run.id AS runId,
              run.card_id AS cardId, run.actor_id AS actorId, member.display_name AS actorName,
              run.state, run.updated_at AS updatedAt, run.exit_code AS exitCode, run.stop_requested_at AS stopRequestedAt
            FROM team_member_runs run JOIN team_members member ON member.id = run.actor_id
            WHERE run.project_id = ? AND run.state IN ('succeeded','failed')
              AND run.card_id IN (${visibleCardIds.map(() => '?').join(',')})
            ORDER BY run.updated_at DESC, run.id DESC LIMIT 5`)
            .all(board[1]!, ...visibleCardIds) as Array<{ runId: string; cardId: string;
              actorId: string; actorName: string; state: 'succeeded' | 'failed';
              updatedAt: string; exitCode: number | null; stopRequestedAt: string | null }> : [];
          const lastMemberRuns = lastEndedRuns(this.store.db, board[1]!, visibleCardIds);
          // Without a service in front the project lies on this device, together with everything handed over.
          const corrections = this.corrections(board[1]!);
          const cardResults = this.resultPickup || !this.hostedAccountsRequired ? lastCardResults(this.store.db,
            board[1]!, new Set(visibleCardIds), !this.resultPickup, corrections, !corrections && this.resultPickup === 'project') : null;
          const adopted = resultValues.length && cardResults ? adoptedResults(this.store.db,
            board[1]!, !this.resultPickup, corrections, !corrections && this.resultPickup === 'project') : null;
          const reviewSources = reviewTaskSources(this.store.db, board[1]!, visibleCardIds);
          return { ...snapshot, totalCards, ...(adopted && { adoptedResults: adopted }), dataState: this.dataState, ...(this.hostedAccountsRequired && !this.managerExecutor && { supportsReviewTasks: true }),
            supportsColumnSettings: true, supportsColumnPlan: true, supportsCardDetails: true, supportsCardAgents: true, supportsCardBases: true, supportsPhaseRules: true, supportsCardReleases: true,
            ...(this.hostedAccountsRequired && { teamColumnAgents: true, supportsAgentContext: true }),
            ...(repositoryRequired(this.store.db, board[1]!) && { repositoryBases: true }),
            columns: teamBoardColumns(this.store.db, board[1]!, snapshot.columns).map((column) => ({ ...column,
              ...(columnAgents.has(column.id) && { agent: columnAgents.get(column.id) }),
              rules: rules[column.id] })),
            columnOrderRevision: columnOrderRevision(this.store.db, board[1]!),
            supportsLabels: true, labels: teamLabelCatalog(this.store.db, board[1]!, (reader.role === 'owner' || reader.role === 'admin') &&
              teamMemberHasProjectCapability(this.store.db, reader.id, board[1]!, 'manage_task')),
            supportsBoardChanges: true, supportsWorkflowPlans: true, supportsTableEdits: true, supportsCardArchive: true,
            supportsRunSupplements: true, ...(workflowGates && { supportsExternalWorkflowGates: true }),
            cardArchiveVersion: ARCHIVE_VERSION,
            ...(hasArchiveRequests(this.store.db, reader, board[1]!) ? { pendingArchiveRequests: true } : {}),
            supportsCardTrash: true, cardTrashVersion: TRASH_VERSION,
            supportsDescriptionReview: true, descriptionReviewVersion: DESCRIPTION_VERSION,
            ...(hasArchiveRequests(this.store.db, reader, board[1]!, 'trash') ? { pendingTrashRequests: true } : {}),
            cards: snapshot.cards.map((card) => ({ ...card, revision: revisions.get(card.id) ?? 0,
            archiveStamp: stamps.get(card.id),
            ...(labels.has(card.id) ? { labels: labels.get(card.id) } : {}),
            ...(cardAgents.has(card.id) ? { agent: cardAgents.get(card.id) } : {}),
            ...(cardBases.has(card.id) ? { base: cardBases.get(card.id) } : {}),
            ...(phases.has(card.id) ? { phase: phases.get(card.id) } : {}),
            ...(groups[card.id] ? { coordination: groups[card.id] } : {}),
            ...(supplements.has(card.id) ? { supplement: supplements.get(card.id) } : {}),
            ...(reviewSources.has(card.id) ? { reviewSource: reviewSources.get(card.id) } : {}),
            workflowBound: workflowCards.has(card.id),
            ...(steps.has(card.id) ? { workflowStep: steps.get(card.id) } : {}),
            ...sentGate(gates.get(card.id), workflowGates),
            assigneeMemberId: assignees.get(card.id) ?? null,
            plannedDueDate: plannedDueDates.get(card.id) ?? null,
            completedAt: completedAt.get(card.id) ?? null,
            memberRun: memberRuns.get(card.id) ?? null,
            ...(cardResults?.has(card.id) && { lastResult: cardResults.get(card.id) }),
            ...(adopted && card.id === focusValues[0] && { settled: cardSettled(this.store, card.id, cardResults!.get(card.id), !this.resultPickup) }),
            ...(!memberRuns.has(card.id) && lastMemberRuns.has(card.id) && { lastMemberRun: lastMemberRuns.get(card.id) }) })), recentMemberRuns };
        })();
        return reply(response, 200, view);
      }
      const supplement = /^\/v1\/projects\/([0-9a-f-]{36})\/cards\/([0-9a-f-]{36})\/run-supplement$/.exec(path);
      if (request.method === 'POST' && supplement) {
        const command = await body(request, 4096);
        if (requestUrl.search || command.projectId !== supplement[1] || command.cardId !== supplement[2])
          throw Error('Invalid request body');
        return reply(response, 200, handleRunSupplement(this.store, actorCredential, command as SupplementCommand,
          this.hostedAccountsRequired, this.now()));
      }
      const memberRuns = /^\/v1\/projects\/([0-9a-f-]{36})\/cards\/([0-9a-f-]{36})\/member-runs$/.exec(path);
      if (memberRuns && request.method === 'GET') {
        const run = teamMemberRunForCard(this.store.db, actorCredential, memberRuns[1]!, memberRuns[2]!);
        const corrections = run && this.corrections(memberRuns[1]!);
        const replaySource = corrections && priorReplaySource(this.store, actorCredential, run);
        if (replaySource) return reply(response, 200, { run: { ...run, replaySource } });
        const ownerCorrection = corrections && ownerCorrectionState(this.store, actorCredential, run);
        if (ownerCorrection === 'earlier') return reply(response, 200, { run: { ...run, earlierCorrection: true } });
        return reply(response, 200, { run: ownerCorrection ? { ...run, ownerCorrection } : run });
      }
      if (memberRuns && request.method === 'POST') {
        const value = await body(request);
        this.requireCorrectionPaths(request, actorCredential, memberRuns[1]!);
        const result = reserveTeamMemberRun(this.store, { credential: actorCredential,
          projectId: memberRuns[1]!, cardId: memberRuns[2]!, deviceId: value.deviceId as string,
          repository: value.repository as RunRepository | undefined, agent: value.agent, access: value.access,
          expectedRevision: value.expectedRevision as number, mutationId: value.mutationId as string,
          replayOnly: value.replayOnly as { runId: string; revision: number } | undefined,
          stepDigest: value.stepDigest as string | undefined,
          coordinationVersion: value.coordinationVersion as number | undefined,
          joinPoint: request.headers['x-branchloom-join-point'] === '1' }, new Date(), this.hostedAccountsRequired,
          value.replayOnly !== undefined && this.corrections(memberRuns[1]!));
        return reply(response, result.repeated ? 200 : 201, result);
      }
      const handoffPreview = /^\/v1\/projects\/([0-9a-f-]{36})\/cards\/([0-9a-f-]{36})\/handoff-preview$/.exec(path);
      if (handoffPreview && request.method === 'GET') {
        const projectId = handoffPreview[1]!, cardId = handoffPreview[2]!;
        if (!UUID.test(projectId) || !UUID.test(cardId) || requestUrl.search) throw new Error('Invalid request body');
        return reply(response, 200, teamHandoffPreview(this.store, actorCredential, projectId, cardId, this.hostedAccountsRequired));
      }
      const coordination = /^\/v1\/projects\/([0-9a-f-]{36})\/cards\/([0-9a-f-]{36})\/coordination(?:\/(read|messages|ordered))?$/.exec(path);
      if (coordination && (request.method === 'POST' || (!coordination[3] && request.method === 'GET'))) {
        const projectId = coordination[1]!, cardId = coordination[2]!, action = coordination[3];
        if (!UUID.test(projectId) || !UUID.test(cardId) || requestUrl.search) throw new Error('Invalid team coordination request.');
        const actor = requireTeamProjectCapability(this.store.db, actorCredential, projectId, 'read');
        const target = { credential: actorCredential, workspaceId: actor.workspaceId, projectId, cardId };
        if (request.method === 'GET') return reply(response, 200, teamCoordination(this.store, target));
        const saving = !action || action === 'ordered';
        const value = await body(request, saving ? 8_192 : MAX_BODY);
        const fields = !saving ? ['groupId', 'revision', 'runId', 'deviceId']
          : ['groupId', 'expectedRevision', 'cardIds', 'agreement', 'remove', 'expectedCards', 'expectedMessages', 'check'];
        if (action === 'ordered') fields.push('order');
        if (action === 'messages') fields.push('mutationId', 'kind', 'text', 'replyTo');
        if (Object.keys(value).some((key) => !fields.includes(key))) throw new Error('Invalid team coordination request.');
        const save = action === 'ordered' ? saveOrderedTeamCoordination : saveTeamCoordination;
        if (saving) return reply(response, 200, save(this.store, { ...target,
          order: action === 'ordered' ? checkedTeamRunOrderChange(value.order) : undefined,
          check: value.check as TeamManagerCheck | null | undefined,
          groupId: value.groupId as string | null, expectedRevision: value.expectedRevision as number,
          expectedCards: value.expectedCards as Record<string, number> | undefined, expectedMessages: value.expectedMessages as number | undefined,
          cardIds: value.cardIds as string[], agreement: value.agreement as string, remove: value.remove as boolean | undefined }));
        // Only a worker for this exact run can refresh or post. The server derives ownership from the credential.
        const run = { ...target, groupId: value.groupId as string, revision: value.revision as number,
          runId: value.runId as string, deviceId: value.deviceId as string };
        if (action === 'read') return reply(response, 200, readTeamRunCoordination(this.store, run));
        return reply(response, 200, postTeamCoordination(this.store, { ...run, mutationId: value.mutationId as string,
          kind: value.kind as TeamCoordinationPost['kind'], text: value.text as string, replyTo: value.replyTo as string | undefined }));
      }
      const memberEvents = /^\/v1\/projects\/([0-9a-f-]{36})\/member-runs\/events$/.exec(path);
      const activeMemberRuns = /^\/v1\/projects\/([0-9a-f-]{36})\/member-runs\/active$/.exec(path);
      const cardRunEvents = /^\/v1\/projects\/([0-9a-f-]{36})\/cards\/([0-9a-f-]{36})\/member-run-events$/.exec(path);
      const reviews = /^\/v1\/projects\/([0-9a-f-]{36})\/board-reviews$/.exec(path);
      if (reviews && (request.method === 'GET' || request.method === 'POST')) {
        const id = reviews[1]!;
        if (!UUID.test(id) || requestUrl.search) throw Error('Invalid request body');
        const input = request.method === 'GET' ? { action: 'list' as const } : await body(request, 8192);
        if (request.method === 'POST' && (!input || input.action === 'list')) throw Error('Invalid request body');
        const member = requireTeamProjectCapability(this.store.db, actorCredential, id, 'read');
        const canEdit = member.role === 'owner' || member.role === 'admin' &&
          teamMemberHasProjectCapability(this.store.db, member.id, id, 'accept_plan');
        if (request.method !== 'GET' && !canEdit) return reply(response, 403, {error:'Team action is not permitted'});
        if (input.action === 'check-adoption') {
          const { cardId, runId, transferId } = input;
          if (Object.keys(input).some(key => !['action', 'cardId', 'runId', 'transferId'].includes(key)) ||
            typeof cardId !== 'string' || !UUID.test(cardId) || typeof runId !== 'string' || !UUID.test(runId) ||
            (transferId !== null && (typeof transferId !== 'string' || !UUID.test(transferId)))) throw Error('Invalid request body');
          if (transferId !== null && !this.resultPickup) throw Error(RESULT_GONE);
          if (this.hostedAccountsRequired) requireHostedAccount(this.store.db, actorCredential);
          if (transferId !== null && this.corrections(id)) {
            const { receipt } = memberResultPackage(this.store.db, this.memberTransfers, actorCredential, id, transferId);
            if (receipt.manifest.cardId !== cardId || receipt.manifest.runId !== runId) throw Error(RESULT_GONE);
            const proof = requireCorrectionRun(this.store, actorCredential, receipt.manifest, 'approve');
            // A correction never authorizes the legacy in-place adoption.
            return reply(response, 200, { correctionChecked: true, projectId: id, cardId, runId, transferId,
              correction: { revision: proof.revision, baseCommit: receipt.manifest.baseCommit,
                headCommit: receipt.manifest.headCommit, accepted: proof.accepted } });
          } else {
            checkResultAdoption(this.store.db, actorCredential, id, cardId, runId, transferId);
            // A legacy client cannot put an owner's private branch ahead of the approved team copy.
            if (this.protectedRun(runId) || this.resultPickup === 'corrections' && this.store.db.prepare(
              'SELECT 1 FROM team_correction_offers WHERE run_id=?').get(runId)) throw Error(RESULT_GONE);
          }
          return reply(response, 200, { checked: true, projectId: id, cardId, runId, transferId });
        }
        if (input.action === 'consult-context') {
          requireTeamProjectCapability(this.store.db, actorCredential, id, 'start_agent');
          assertProjectCanStart(this.store, id);
          return reply(response, 200, reviewContext(this.store.db,id,input));
        }
        return reply(response, 200, { ...boardReviewData(this.store.db,id,input as BoardReviewChange,canEdit,member.id), marks: reviewMarks(this.store.db, id) });
      }
      const agentReviews = /^\/v1\/projects\/([0-9a-f-]{36})\/card-reviews$/.exec(path);
      if (agentReviews && request.method === 'POST') {
        const projectId = agentReviews[1]!;
        if (!UUID.test(projectId) || requestUrl.search) throw Error('Invalid request body');
        const { action, cardId, runId, deviceId, review } = await body(request, 32 * 1024);
        if (action === 'read') return reply(response, 200, { reviews: teamCardReviews(this.store, actorCredential, projectId, cardId) });
        if (action !== 'report') throw Error('Invalid request body');
        reportTeamCardReview(this.store, { credential: actorCredential, projectId, runId: runId as string, deviceId: deviceId as string, review });
        return reply(response, 200, { kept: true });
      }
      const workAreas = /^\/v1\/projects\/([0-9a-f-]{36})\/work-areas$/.exec(path);
      if (workAreas && request.method === 'POST') {
        if (!UUID.test(workAreas[1]!) || requestUrl.search) throw Error('Invalid request body');
        return reply(response, 200, changeWorkArea(this.store, actorCredential, workAreas[1]!, await body(request, 2048), this.now()));
      }
      const coordinationManager = /^\/v1\/projects\/([0-9a-f-]{36})\/manager\/coordination$/.exec(path);
      if (coordinationManager && (request.method === 'GET' || request.method === 'POST')) {
        const projectId = coordinationManager[1]!;
        if (!UUID.test(projectId) || requestUrl.search) throw new Error('Invalid team coordination request.');
        if (request.method === 'GET') return reply(response, 200,
          teamManagerCoordination(this.store, actorCredential, projectId, this.managerExecutor !== null,
            this.hostedAccountsRequired, request.headers.accept === MANAGER_CHECKS_ACCEPT, this.now(),
            request.headers['content-type'] === WORK_AREAS_HEADER, request.headers['x-branchloom-join-point'] === '1',
            request.headers['x-branchloom-comparison'] === '1'));
        const actor = requireTeamProjectCapability(this.store.db, actorCredential, projectId, 'read');
        if (actor.role !== 'owner') return reply(response, 403, { error: 'Team action is not permitted' });
        const value = await body(request);
        if (Object.keys(value).some((key) => !['expectedManagerId', 'expectedManagerRevision', 'workspaceId'].includes(key))
          || value.workspaceId !== actor.workspaceId) throw new Error('Invalid team manager request.');
        if (!this.managerExecutor) throw new Error('Team agent worker is unavailable.');
        if (this.managerBriefBusy.has(projectId)) return reply(response, 429, { error: 'Manager busy.' });
        this.managerBriefBusy.add(projectId);
        try {
          const advice = await suggestManagerRelations(this.store, { credential: actorCredential,
            workspaceId: actor.workspaceId, projectId, expectedManagerId: value.expectedManagerId as string,
            expectedManagerRevision: value.expectedManagerRevision as number }, this.countedManager(projectId));
          // Earlier clients validate the exact response shape. Never retry a billable analysis to negotiate support.
          if (request.headers['x-branchloom-manager-order'] === '1') return reply(response, 200, advice);
          return reply(response, 200, advice.map(({ suggestedPredecessorId: _hint, ...legacy }) => legacy));
        } finally { this.managerBriefBusy.delete(projectId); }
      }
      const managerBrief = /^\/v1\/projects\/([0-9a-f-]{36})\/manager\/brief$/.exec(path);
      if (managerBrief && request.method === 'POST') {
        const projectId = managerBrief[1]!;
        const { language } = await body(request);
        requireTeamProjectCapability(this.store.db, actorCredential, projectId, 'read');
        if (authenticateTeamMember(this.store.db, actorCredential).role !== 'owner')
          return reply(response, 403, { error: 'Team action is not permitted' });
        if (!this.managerExecutor) throw new Error('Team agent worker is unavailable.');
        if (this.managerBriefBusy.has(projectId))
          return reply(response, 429, { error: 'Manager is already preparing a brief.' });
        this.managerBriefBusy.add(projectId);
        try {
          return reply(response, 200, await createTeamManagerBrief(this.store,
            { credential: actorCredential, projectId, language }, this.countedManager(projectId)));
        } finally { this.managerBriefBusy.delete(projectId); }
      }
      if (memberEvents && request.method === 'GET') {
        const after = requestUrl.searchParams.get('after') ?? '0';
        const before = requestUrl.searchParams.get('before') ?? '0';
        if (![after, before].every((cursor) => /^(?:0|[1-9][0-9]{0,15})$/.test(cursor) &&
          Number.isSafeInteger(Number(cursor))) || (Number(after) > 0 && Number(before) > 0))
          return reply(response, 400, { error: 'Invalid event cursor' });
        return reply(response, 200, listTeamMemberRunEvents(this.store.db, actorCredential,
          memberEvents[1]!, Number(after), Number(before)));
      }
      if (activeMemberRuns && request.method === 'GET') {
        return reply(response, 200, listTeamActiveMemberRunReports(this.store.db, actorCredential,
          activeMemberRuns[1]!));
      }
      if (cardRunEvents && request.method === 'GET') {
        const before = requestUrl.searchParams.get('before') ?? '0';
        const runId = requestUrl.searchParams.get('run');
        if (!/^(?:0|[1-9][0-9]{0,15})$/.test(before) || !Number.isSafeInteger(Number(before)) ||
          (runId !== null && !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(runId)))
          return reply(response, 400, { error: 'Invalid card event cursor' });
        return reply(response, 200, listTeamCardRunEvents(this.store.db, actorCredential,
          cardRunEvents[1]!, cardRunEvents[2]!, Number(before), runId ?? undefined));
      }
      const memberRunCollisions = /^\/v1\/projects\/([0-9a-f-]{36})\/member-runs\/([0-9a-f-]{36})\/collisions$/.exec(path);
      if (memberRunCollisions && request.method === 'GET') {
        return reply(response, 200, assessTeamMemberRunCollisions(this.store.db, {
          credential: actorCredential, projectId: memberRunCollisions[1]!, runId: memberRunCollisions[2]!,
        }));
      }
      const stopRequest = /^\/v1\/projects\/([0-9a-f-]{36})\/member-runs\/([0-9a-f-]{36})\/stop-request$/.exec(path);
      if (stopRequest && request.method === 'POST') {
        const value = await body(request);
        const result = requestTeamMemberRunStop(this.store, { credential: actorCredential,
          projectId: stopRequest[1]!, runId: stopRequest[2]!, mutationId: value.mutationId as string });
        const { cardBrief: _privateBrief, cardPlanningContext: _privatePlan, task: _privateTask, ...run } = result.run;
        return reply(response, result.repeated ? 200 : 201, { run, repeated: result.repeated });
      }
      const memberRunAction = /^\/v1\/projects\/([0-9a-f-]{36})\/member-runs\/([0-9a-f-]{36})\/(claim|report|cancel)$/.exec(path);
      if (memberRunAction && request.method === 'POST') {
        const value = await body(request, memberRunAction[3] === 'report' ? 128 * 1024 : MAX_BODY);
        const input = { credential: actorCredential, projectId: memberRunAction[1]!,
          runId: memberRunAction[2]!, deviceId: value.deviceId as string };
        if (memberRunAction[3] === 'claim') {
          this.requireCorrectionPaths(request, actorCredential, memberRunAction[1]!);
          return reply(response, 200, claimTeamMemberRun(this.store, {
            ...input, coordination: value.coordination as import('../shared/team-coordination').TeamCoordinationRef | undefined,
            repository: value.repository as RunRepository | undefined,
            supplementDigest: value.supplementDigest as string | undefined, knowledge: value.knowledge },
            this.hostedAccountsRequired, this.corrections(memberRunAction[1]!)));
        }
        if (memberRunAction[3] === 'cancel') return reply(response, 200, { run: cancelTeamMemberRun(this.store, input) });
        return reply(response, 200, { run: reportTeamMemberRun(this.store, { ...input,
          managerProof: value.managerProof as TeamManagerProof | undefined,
          state: value.state as 'running' | 'succeeded' | 'failed',
          exitCode: value.exitCode as number | null | undefined, handoff: value.handoff, stopped: value.stopped === true,
          changedPaths: value.changedPaths as string[] | undefined }) });
      }
      const runNotes = /^\/v1\/projects\/([0-9a-f-]{36})\/member-runs\/([0-9a-f-]{36})\/handoff\/delete$/.exec(path);
      if (runNotes && request.method === 'POST') {
        await body(request, 16);
        deleteTeamRunNotes(this.store.db, { credential: actorCredential, projectId: runNotes[1]!, runId: runNotes[2]! });
        return reply(response, 200, { deleted: true });
      }
      const agentContext = /^\/v1\/projects\/([0-9a-f-]{36})\/agent-context$/.exec(path);
      // Only a hosted team server lacks what lies on the device of the owner.
      if (agentContext && request.method === 'POST' && this.hostedAccountsRequired) {
        const id = agentContext[1]!;
        if (!UUID.test(id) || request.url !== path || request.headers['content-encoding']) throw Error('Invalid request body');
        if (this.allowProjectWrite && !projectRevision?.trim()) throw new ProjectWriteDenied();
        requireContextOwner(this.store.db, actorCredential, id);
        const context = await body(request, AGENT_CONTEXT_BYTES);
        requireHostedAccount(this.store.db, actorCredential);
        return reply(response, 200, takeAgentContext(this.store, actorCredential, id, context));
      }
      if (agentRules && this.hostedAccountsRequired && (request.method === 'GET' || request.method === 'POST')) {
        const id = agentRules[1]!;
        if (!UUID.test(id) || request.url !== path || request.headers['content-encoding']) throw Error('Invalid request body');
        if (request.method === 'GET') return reply(response, 200, readAgentRules(this.store.db, actorCredential, id));
        requireContextOwner(this.store.db, actorCredential, id);
        const change = await body(request, AGENT_RULES_BYTES);
        requireHostedAccount(this.store.db, actorCredential);
        return reply(response, 200, saveAgentRules(this.store, actorCredential, id, change));
      }
      const cardPaths = /^\/v1\/projects\/([0-9a-f-]{36})\/cards\/([0-9a-f-]{36})\/paths$/.exec(path);
      if (cardPaths && request.method === 'POST' && this.hostedAccountsRequired) {
        const input = await body(request, CARD_PATHS_BYTES);
        if (request.url !== path || input.projectId !== cardPaths[1] || input.cardId !== cardPaths[2]) throw Error('Invalid request body');
        requireHostedAccount(this.store.db, actorCredential);
        const result = setCardPaths(this.store, actorCredential, input);
        reply(response, 200, result);
        if (!result.repeated) this.broadcastCard(cardPaths[1]!, cardPaths[2]!, result.revision);
        return;
      }
      const cardBrief = /^\/v1\/projects\/([0-9a-f-]{36})\/cards\/([0-9a-f-]{36})\/brief$/.exec(path);
      if (cardBrief && request.method === 'POST') {
        if (this.allowProjectWrite && !projectRevision?.trim()) throw new ProjectWriteDenied();
        if (request.url !== path || request.headers['content-encoding']) throw Error('Invalid request body');
        const input = checkedBriefRequest(await body(request, 2048));
        if (input.projectId !== cardBrief[1] || input.cardId !== cardBrief[2]) throw Error('Invalid request body');
        if (this.hostedAccountsRequired) requireHostedAccount(this.store.db, actorCredential);
        return reply(response, 200, readTeamCardBrief(this.store, actorCredential, input, this.hostedAccountsRequired));
      }
      const description = /^\/v1\/projects\/([0-9a-f-]{36})\/cards\/([0-9a-f-]{36})\/description$/.exec(path);
      if (description && request.method === 'POST') {
        if (this.allowProjectWrite && !projectRevision?.trim()) throw new ProjectWriteDenied();
        if (request.url !== path || request.headers['content-encoding']) throw Error('Invalid request body');
        const input = checkedDescriptionRequest(await body(request, 2048));
        if (input.projectId !== description[1] || input.cardId !== description[2]) throw Error('Invalid request body');
        if (this.hostedAccountsRequired) requireHostedAccount(this.store.db, actorCredential);
        const result = handleTeamCardDescription(this.store, actorCredential, input);
        reply(response, 200, result);
        if ('repeated' in result && !result.repeated) {
          this.broadcastDraft(input.projectId, result.cardId, readTeamCardDraft(this.store.db,
            { credential: actorCredential, projectId: input.projectId, cardId: result.cardId }).revision);
          this.broadcastCard(input.projectId, result.cardId, result.revision);
        }
        return;
      }
      const cardChanges = /^\/v1\/projects\/([0-9a-f-]{36})\/card-changes$/.exec(path);
      if (cardChanges && request.method === 'POST') {
        const id = cardChanges[1]!;
        if (!UUID.test(id) || request.url !== path || request.headers['content-encoding']) throw Error('Invalid request body');
        const command = await body(request, 128 * 1024);
        const input = command?.action === 'stopAppend' ? checkedStopTaskAppend(command) : checkedChangeCommand(command);
        if (input.projectId !== id) throw Error('Invalid request body');
        if (input.action !== 'list' && this.allowProjectWrite && !projectRevision?.trim()) throw new ProjectWriteDenied();
        if (this.hostedAccountsRequired) requireHostedAccount(this.store.db, actorCredential);
        if (input.action === 'stopAppend') return reply(response, 200, { ...input, state: stopTaskAppend(this.store, actorCredential, input) });
        const result = handleTeamCardChange(this.store, actorCredential, input, Boolean(this.startAgent));
        if (input.action === 'list' || 'items' in result || result.repeated || result.revision === null) return reply(response, 200, result);
        const { cardId } = result.item, { agentLaunch } = result;
        reply(response, 200, { ...result, agentLaunch: agentLaunch &&
          this.startMovedCard(input.workspaceId, input.mutationId, cardId, agentLaunch) });
        this.broadcastCard(id, cardId, result.revision);
        this.liveState.boardChanged?.(id);
        return;
      }
      const draft = /^\/v1\/projects\/([0-9a-f-]{36})\/cards\/([0-9a-f-]{36})\/draft$/.exec(path);
      const draftEvents = /^\/v1\/projects\/([0-9a-f-]{36})\/cards\/([0-9a-f-]{36})\/draft\/events$/.exec(path);
      if (draftEvents && request.method === 'GET') {
        readTeamCardDraft(this.store.db, { credential: actorCredential,
          projectId: draftEvents[1]!, cardId: draftEvents[2]! });
        const actor = authenticateTeamMember(this.store.db, actorCredential);
        if (streamsFull(this.liveState.subscribers, actor.id))
          return reply(response, 429, { error: 'Too many open team draft streams' });
        const subscriber: DraftSubscriber = { response, credential: actorCredential, memberId: actor.id,
          displayName: actor.displayName, projectId: draftEvents[1]!, cardId: draftEvents[2]! };
        response.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-store', Connection: 'keep-alive', 'X-Content-Type-Options': 'nosniff' });
        this.subscribers.add(subscriber);
        this.liveState.subscribers.add(subscriber);
        response.on('close', () => {
          this.subscribers.delete(subscriber);
          this.liveState.subscribers.delete(subscriber);
          this.refreshPresence();
        });
        this.refreshPresence();
        return;
      }
      if (draft && request.method === 'GET') {
        return reply(response, 200, readTeamCardDraft(this.store.db, { credential: actorCredential,
          projectId: draft[1]!, cardId: draft[2]! }));
      }
      if (draft && request.method === 'POST') {
        const value = await body(request, 96 * 1024);
        const saved = applyTeamCardDraftUpdate(this.store.db, { credential: actorCredential,
          projectId: draft[1]!, cardId: draft[2]!, mutationId: value.mutationId as string,
          update: value.update as string });
        const { changed, ...receipt } = saved;
        reply(response, 200, receipt);
        if (changed) {
          const actor = authenticateTeamMember(this.store.db, actorCredential);
          for (const subscriber of this.matching(draft[1]!, draft[2]!)) {
            if (subscriber.memberId === actor.id && this.authorized(subscriber)) subscriber.lastEditedAt = this.now();
          }
          this.broadcastDraft(draft[1]!, draft[2]!, saved.revision);
          this.refreshPresence();
        }
        return;
      }
      const priority = /^\/v1\/projects\/([0-9a-f-]{36})\/cards\/([0-9a-f-]{36})\/priority$/.exec(path);
      const title = /^\/v1\/projects\/([0-9a-f-]{36})\/cards\/([0-9a-f-]{36})\/title$/.exec(path);
      const planning = /^\/v1\/projects\/([0-9a-f-]{36})\/cards\/([0-9a-f-]{36})\/(planning|table-plan)$/.exec(path);
      const planningRequests = /^\/v1\/projects\/([0-9a-f-]{36})\/cards\/([0-9a-f-]{36})\/planning-requests$/.exec(path);
      const planningDecisions = /^\/v1\/projects\/([0-9a-f-]{36})\/planning-decisions$/.exec(path);
      const planningSource = /^\/v1\/projects\/([0-9a-f-]{36})\/cards\/([0-9a-f-]{36})\/planning-requests\/([0-9a-f-]{36})\/source$/.exec(path);
      const planningDecision = /^\/v1\/projects\/([0-9a-f-]{36})\/cards\/([0-9a-f-]{36})\/planning-requests\/([0-9a-f-]{36})\/decision$/.exec(path);
      if (request.method === 'GET' && planningSource) {
        return reply(response, 200, teamCardPlanningSource(this.store.db, { credential: actorCredential,
          projectId: planningSource[1]!, cardId: planningSource[2]!, requestId: planningSource[3]! }));
      }
      if (request.method === 'GET' && planningRequests) {
        return reply(response, 200, listTeamCardPlanningRequests(this.store.db, { credential: actorCredential,
          projectId: planningRequests[1]!, cardId: planningRequests[2]! }));
      }
      if (request.method === 'GET' && planningDecisions) {
        return reply(response, 200, listPendingTeamCardPlanningDecisions(this.store.db, {
          credential: actorCredential, projectId: planningDecisions[1]! }));
      }
      if (request.method === 'POST' && planningRequests) {
        const value = await body(request);
        return reply(response, 200, proposeTeamCardPlanning(this.store, { credential: actorCredential,
          projectId: planningRequests[1]!, cardId: planningRequests[2]!, planningArea: value.planningArea as string | null,
          nextStep: value.nextStep as string | null,
          plannedDueDate: value.plannedDueDate as string | null | undefined,
          rationale: value.rationale as string,
          baseRevision: value.baseRevision as number, mutationId: value.mutationId as string,
          sourceMessageId: value.sourceMessageId as string | null | undefined,
          sourceManagerReplyId: value.sourceManagerReplyId as string | null | undefined }));
      }
      if (request.method === 'POST' && planningDecision) {
        const value = await body(request);
        const result = decideTeamCardPlanning(this.store, { credential: actorCredential,
          projectId: planningDecision[1]!, cardId: planningDecision[2]!, requestId: planningDecision[3]!,
          decision: value.decision as 'accept' | 'reject', reason: value.reason as string,
          expectedRevision: value.expectedRevision as number, mutationId: value.mutationId as string });
        reply(response, 200, result);
        if (!result.repeated && result.request.status === 'accepted')
          this.broadcastCard(planningDecision[1]!, planningDecision[2]!, result.request.committedRevision!);
        return;
      }
      if (request.method === 'POST' && planning) {
        const value = await body(request);
        const dated = planning[3] === 'table-plan';
        if (requestUrl.search || dated !== Object.hasOwn(value, 'plannedDueDate') ||
          dated !== Object.hasOwn(value, 'expectedPlannedDueDate')) throw Error('Invalid request body');
        const result = setTeamCardPlanning(this.store, { credential: actorCredential,
          workspaceId: value.workspaceId as string | undefined, expectedMemberId: value.expectedMemberId as string | undefined,
          plannedDueDate: value.plannedDueDate as string | null | undefined,
          expectedPlannedDueDate: value.expectedPlannedDueDate as string | null | undefined,
          projectId: planning[1]!, cardId: planning[2]!, planningArea: value.planningArea as string | null,
          nextStep: value.nextStep as string | null, expectedRevision: value.expectedRevision as number,
          mutationId: value.mutationId as string });
        reply(response, 200, result);
        if (!result.repeated) this.broadcastCard(planning[1]!, planning[2]!, result.revision);
        return;
      }
      if (request.method === 'POST' && priority) {
        const value = await body(request);
        const result = setTeamCardPriority(this.store, { credential: actorCredential,
          workspaceId: value.workspaceId as string | undefined, expectedMemberId: value.expectedMemberId as string | undefined,
          projectId: priority[1]!, cardId: priority[2]!, priority: value.priority as CardPriority,
          expectedRevision: value.expectedRevision as number, mutationId: value.mutationId as string });
        reply(response, 200, result);
        if (!result.repeated) this.broadcastCard(priority[1]!, priority[2]!, result.revision);
        return;
      }
      if (request.method === 'POST' && title) {
        const value = await body(request);
        const result = setTeamCardTitle(this.store, { credential: actorCredential,
          projectId: title[1]!, cardId: title[2]!, title: value.title as string,
          expectedRevision: value.expectedRevision as number, mutationId: value.mutationId as string });
        reply(response, 200, result);
        if (!result.repeated) this.broadcastCard(title[1]!, title[2]!, result.revision);
        return;
      }
      const assignment = /^\/v1\/projects\/([0-9a-f-]{36})\/cards\/([0-9a-f-]{36})\/assignee$/.exec(path);
      if (request.method === 'POST' && assignment) {
        const value = await body(request);
        const result = assignTeamCard(this.store, { credential: actorCredential,
          projectId: assignment[1]!, cardId: assignment[2]!, assigneeMemberId: value.assigneeMemberId as string | null,
          expectedRevision: value.expectedRevision as number, mutationId: value.mutationId as string });
        reply(response, 200, result);
        if (!result.repeated) this.broadcastCard(assignment[1]!, assignment[2]!, result.revision);
        return;
      }
      const cardAgent = /^\/v1\/projects\/([0-9a-f-]{36})\/cards\/([0-9a-f-]{36})\/agent$/.exec(path);
      if (request.method === 'POST' && cardAgent) {
        const input = await body(request, TEAM_AGENT_BYTES);
        if (requestUrl.search || input.projectId !== cardAgent[1] || input.cardId !== cardAgent[2]) throw Error('Invalid request body');
        const result = setTeamCardAgent(this.store, actorCredential, input);
        reply(response, 200, result);
        if (!result.repeated) this.broadcastCard(cardAgent[1]!, cardAgent[2]!, result.revision);
        return;
      }
      const base = /^\/v1\/projects\/([0-9a-f-]{36})\/cards\/([0-9a-f-]{36})\/base$/.exec(path);
      if (request.method === 'POST' && base) {
        const input = await body(request, TEAM_BASE_BYTES);
        if (requestUrl.search || input.projectId !== base[1] || input.cardId !== base[2]) throw Error('Invalid request body');
        const result = setTeamCardBase(this.store, actorCredential, input, this.hostedAccountsRequired);
        reply(response, 200, result);
        if (!result.repeated) this.broadcastCard(base[1]!, base[2]!, result.revision);
        return;
      }
      const release = /^\/v1\/projects\/([0-9a-f-]{36})\/cards\/([0-9a-f-]{36})\/release$/.exec(path);
      if (request.method === 'POST' && release) {
        const input = await body(request, TEAM_RELEASE_BYTES);
        if (requestUrl.search || input.projectId !== release[1] || input.cardId !== release[2]) throw Error(TEAM_RELEASE_INVALID);
        return reply(response, 200, releaseTeamCards(this.store, actorCredential, input, this.hostedAccountsRequired));
      }
      const labelChange = /^\/v1\/projects\/([0-9a-f-]{36})\/labels$/.exec(path);
      if (request.method === 'POST' && labelChange) {
        if (request.url !== path || request.headers['content-encoding']) throw Error('Invalid request body');
        if (this.allowProjectWrite && !projectRevision?.trim()) throw new ProjectWriteDenied();
        const input = await body(request, TEAM_LABEL_BYTES);
        if (input.projectId !== labelChange[1]) throw Error('Invalid request body');
        if (this.hostedAccountsRequired) requireHostedAccount(this.store.db, actorCredential);
        const { cardId, ...receipt } = changeTeamLabels(this.store, actorCredential, input);
        reply(response, 200, receipt);
        if (cardId) this.broadcastCard(labelChange[1]!, cardId, receipt.revision!);
        return;
      }
      const columnRules = /^\/v1\/projects\/([0-9a-f-]{36})\/board\/columns\/rules$/.exec(path);
      if (request.method === 'POST' && columnRules) {
        if (request.url !== path || request.headers['content-encoding']) throw Error('Invalid request body');
        if (this.allowProjectWrite && !projectRevision?.trim()) throw new ProjectWriteDenied();
        const input = await body(request, TEAM_RULES_BYTES);
        if (input.projectId !== columnRules[1]) throw Error('Invalid request body');
        if (this.hostedAccountsRequired) requireHostedAccount(this.store.db, actorCredential);
        return reply(response, 200, changeTeamPhaseRules(this.store, actorCredential, input, this.hostedAccountsRequired));
      }
      const boardColumns = /^\/v1\/projects\/([0-9a-f-]{36})\/board\/columns(\/plan)?$/.exec(path);
      if (request.method === 'POST' && boardColumns) {
        const id = boardColumns[1]!;
        if (!UUID.test(id) || request.url !== path || request.headers['content-encoding']) throw Error('Invalid request body');
        if (this.allowProjectWrite && !projectRevision?.trim()) throw new ProjectWriteDenied();
        const plan = boardColumns[2] !== undefined;
        const input = await body(request, plan ? TEAM_COLUMN_PLAN_BYTES : TEAM_COLUMN_BYTES);
        if (input.projectId !== id) throw Error('Invalid request body');
        if (this.hostedAccountsRequired) requireHostedAccount(this.store.db, actorCredential);
        return reply(response, 200, plan ? applyTeamColumnPlan(this.store, actorCredential, input) : Object.hasOwn(input, 'targetColumnId')
          ? reorderTeamColumn(this.store, actorCredential, input) : changeTeamColumn(this.store, actorCredential, input));
      }
      const positions = /^\/v1\/projects\/([0-9a-f-]{36})\/board\/positions$/.exec(path);
      if (request.method === 'POST' && positions) {
        const input = await body(request, 8192);
        if (input.projectId !== positions[1] || requestUrl.search) throw Error('Invalid request body');
        const result = applyTeamBoardChange(this.store, actorCredential, input);
        reply(response, 200, result);
        if (!result.repeated) for (const card of result.cards)
          this.broadcastCard(positions[1]!, card.cardId, card.revision);
        return;
      }
      const move = /^\/v1\/projects\/([0-9a-f-]{36})\/cards\/([0-9a-f-]{36})\/column$/.exec(path);
      if (request.method === 'POST' && move) {
        const value = await body(request);
        const result = moveTeamCard(this.store, { credential: actorCredential,
          projectId: move[1]!, cardId: move[2]!, columnId: value.columnId as string,
          expectedRevision: value.expectedRevision as number, mutationId: value.mutationId as string,
          expectedAutoStart: value.expectedAutoStart as boolean | undefined, approval: value.approval as { runId: string | null } | undefined, agentStarterAvailable: Boolean(this.startAgent) });
        let launch = result.agentLaunch;
        if (!result.repeated && launch) launch = this.startMovedCard(authenticateTeamMember(this.store.db, actorCredential).workspaceId,
          value.mutationId as string, result.cardId, launch);
        reply(response, 200, { ...result, agentLaunch: launch });
        if (!result.repeated) {
          this.broadcastCard(move[1]!, move[2]!, result.revision);
          this.liveState.boardChanged?.(move[1]!);
        }
        return;
      }
      reply(response, 404, { error: 'Route is unavailable' });
    } catch (error) {
      const message = sharedPhaseRefusal(error) ?? (error instanceof Error ? error.message : '');
      if (error instanceof ProjectWriteDenied) {
        reply(response, 403, { error: 'Project write is not permitted.' });
      } else if (error instanceof TeamDataReplaced) {
        reply(response, 409, { error: 'Team data changed. Reload before retrying.', dataState: this.dataState });
      } else if (message === LIVE_LIMIT || message === LIVE_DENIED || message === LIVE_CHANGED) {
        reply(response, message === LIVE_LIMIT ? 429 : message === LIVE_DENIED ? 403 : 409, { error: message });
      } else if (message === teamPromptFull || message === teamExtensionFull) {
        reply(response, 422, { error: message });
      } else if (message === teamExtensionUnsafe) {
        reply(response, 400, { error: message });
      } else if (message === pluginConsentMissing) {
        reply(response, 409, { error: message });
      } else if (message === BOARD_STREAM_LIMIT) {
        reply(response, 429, { error: message });
      } else if (message === profileChanged || message === profileTaken || message === PROOF_UNAVAILABLE ||
          message === projectProfileConflict || message === projectProfileTaken) {
        reply(response, message === profileTaken || message === projectProfileTaken ? 422 : 409, { error: message });
      } else if (message === 'Unsupported joint result paths.') {
        reply(response, 422, { error: message });
      } else if (message === 'Overlapping joint result paths.') {
        reply(response, 412, { error: message });
      } else if (message === 'Joint result storage full.') {
        reply(response, 413, { error: message });
      } else if (message === 'Whiteboard object changed. Reload before retrying.' ||
        message === 'A plan request for this box is already pending.' ||
        message === 'Team plan request has already been decided.' ||
        message === 'Team plan requester no longer has project access.') {
        reply(response, 409, { error: message });
      } else if (message === 'Whiteboard snapshot is too large for team preview.' || message === SNAPSHOT_TOO_LARGE) {
        reply(response, 413, { error: message });
      } else if (message === 'Only a project owner or admin may accept a Whiteboard plan.' ||
        message === 'Accepted Whiteboard objects cannot be changed through a draft edit.' ||
        message.startsWith('Linked task')) {
        reply(response, 403, { error: message });
      } else if (message === 'Pause the project queue before promoting a Whiteboard draft.') {
        reply(response, 423, { error: message });
      } else if (message === RESULT_DENIED || message === RESULT_GONE || message === RESULT_ADOPTED) {
        reply(response, message === RESULT_DENIED ? 403 : message === RESULT_GONE ? 404 : 409, { error: message });
      } else if (message === RESULTS_FULL || message === RESULTS_OF_RUN_FULL) {
        reply(response, message === RESULTS_FULL ? 413 : 422, { error: message });
      } else if (message === supplementDenied || message === supplementChanged) {
        reply(response, message === supplementDenied ? 403 : 409, { error: message });
      } else if (message === questionDenied || message === questionChanged) {
        reply(response, message === questionDenied ? 403 : 409, { error: message });
      } else if (message === deputyDenied || message === deputyChanged) {
        reply(response, message === deputyDenied ? 403 : 409, { error: message });
      } else if (message === TEAM_ORDER_INVALID || message === TEAM_ORDER_DENIED || message === TEAM_ORDER_CYCLE ||
        message === TEAM_ORDER_CHANGED || message === TEAM_ORDER_LOCKED) {
        reply(response, message === TEAM_ORDER_DENIED ? 403 : message === TEAM_ORDER_CYCLE ? 422
          : message === TEAM_ORDER_CHANGED ? 409 : message === TEAM_ORDER_LOCKED ? 423 : 400, { error: message });
      } else if (message === AREA_CHANGED || message === TEAM_RUN_BLOCKED || message === REFERENCE_LOCKED || message === RUN_KNOWLEDGE_STALE || message === 'Team coordination changed. Reload before retrying.' ||
        message === 'Team coordination is locked by an active run.' ||
        message === 'Team coordination message limit reached.') {
        reply(response, 409, { error: message });
      } else if (message === 'Invalid team coordination request.' || message === 'Team coordination contains sensitive content.') {
        reply(response, 400, { error: message });
      } else if (message === 'Team project message mutation already used for another command.' || message === 'Team decision changed.') {
        reply(response, 409, { error: message });
      } else if (message === 'Team calendar event changed. Reload before saving.' ||
        message === 'Team calendar mutation already used for another command.' ||
        message === 'Team calendar event is unavailable.') {
        reply(response, 409, { error: message });
      } else if (message === 'Team project discussion is full.') {
        reply(response, 429, { error: message });
      } else if (message === 'Team calendar is full.') {
        reply(response, 429, { error: message });
      } else if (message.startsWith('Eine Pflichtprüfung ist noch offen.')) {
        reply(response, 409, { error: 'Required review pending.' });
      } else if (message === MANUAL_COLUMN_REQUIRED || Object.values<string>(PROJECT_LABEL_REFUSED).includes(message)) {
        reply(response, 409, { error: message });
      } else if (message === TEAM_COLUMN_CONFLICT) {
        reply(response, 409, { error: message });
      } else if (message === REVIEW_OUTDATED) {
        reply(response, 409, { error: message });
      } else if (message === 'Card changed. Reload before applying this team action.') {
        reply(response, 409, { error: 'Card changed. Reload before applying this team action.' });
      } else if (message === 'Only a project owner or admin may apply card planning directly.' ||
        message === 'Only a project owner or admin may change a team card title.') {
        reply(response, 403, { error: message });
      } else if (message === 'Mutation ID was already used for another card planning action.' ||
        message === 'Mutation ID was already used for another card title action.') {
        reply(response, 409, { error: message });
      } else if (message === 'Card changed. Reload before proposing planning.' ||
        message === 'Card changed. Review the current card before deciding.' ||
        message === 'Planning request was already decided.' ||
        message === 'Planning request is unavailable.' ||
        message === 'Mutation ID was already used for a different request.' ||
        message === 'Mutation ID was already used for a different decision.' ||
        message === 'The proposing member no longer has planning rights.') {
        reply(response, 409, { error: message });
      } else if (message === 'Only an owner or admin may decide planning.') {
        reply(response, 403, { error: 'Team action is not permitted' });
      } else if (message === 'Too many pending planning requests for this card.') {
        reply(response, 429, { error: message });
      } else if (message === 'Planning request contains sensitive content. Remove it before sharing.') {
        reply(response, 400, { error: message });
      } else if (creationAnswers.includes(message)) {
        reply(response, 409, { error: message });
      } else if (message === 'Design rules changed. Reserve the card again.' || message === MEMBER_REQUIREMENTS_CHANGED ||
        message === 'Team member role changed. Reload before applying this team action.') {
        reply(response, 409, { error: message });
      } else if (message === 'Team member color changed. Reload before applying this team action.') {
        reply(response, 409, { error: message });
      } else if (message === 'Invalid team manager request.' || message === 'Too many cards for one team manager analysis.') {
        reply(response, 400, { error: message });
      } else if (message === 'Team manager settings changed. Request a fresh analysis.' ||
        message === 'Team manager access or settings changed. Request a fresh analysis.' ||
        message === 'Team cards changed. Request a fresh analysis.' ||
        message === 'Team manager settings changed. Reload before saving.') {
        reply(response, 409, { error: message });
      } else if (message === 'Team manager access or settings changed. Request a fresh brief.') {
        reply(response, 409, { error: message });
      } else if (message === 'Team manager agent changed. Request a fresh brief.') {
        reply(response, 409, { error: message });
      } else if (message === 'Only the team owner can configure the manager.') {
        reply(response, 403, { error: 'Team action is not permitted' });
      } else if (message === 'Only the team owner can request a manager brief.' ||
        message === 'Only the team owner can request a manager analysis.') {
        reply(response, 403, { error: 'Team action is not permitted' });
      } else if (message === 'Only the team owner can request a manager reply.') {
        reply(response, 403, { error: 'Team action is not permitted' });
      } else if (message === 'Manager reply mutation already used for another request.' ||
        message === 'Team manager selection changed before start.' ||
        message === 'Team manager access or settings changed. Request a fresh reply.' ||
        message === 'Team manager agent changed. Request a fresh reply.' ||
        message === 'Team context changed. Request a fresh reply.' ||
        message === 'The selected team message changed. Request a fresh reply.' ||
        message === 'The selected team message is unavailable.') {
        reply(response, 409, { error: message });
      } else if (message === 'A team manager reply is already running for this project.' ||
        message === 'The team manager reply limit is reached.' ||
        message === 'Daily team manager reply limit reached for this member.') {
        reply(response, 429, { error: message });
      } else if (message.startsWith('Daily team manager request limit reached')) {
        reply(response, 429, { error: teamManagerFailures.day });
      } else if (message.startsWith('This member manager request already started.') || message.startsWith('Team cards changed while the manager answered.')) {
        reply(response, 409, { error: message });
      } else if (message.startsWith('Modellübergabe gesperrt: ')) {
        // The full text names places in the shared content. It stays on this side.
        reply(response, 400, { error: teamManagerFailures.sensitive });
      } else if (message === 'Choose a team manager agent first.') {
        reply(response, 400, { error: message });
      } else if (message === 'Choose a human team message for the manager.') {
        reply(response, 400, { error: message });
      } else if (claudeCause(message)) {
        reply(response, 503, { error: teamClaudeFailures[claudeCause(message)!] });
      } else if (message === 'Manager briefs currently require an enabled Codex CLI or Claude Code agent.' ||
        message === 'Manager analysis requires an enabled Codex CLI or Claude Code agent.' ||
        message === 'Manager replies require an enabled Codex CLI or Claude Code agent.' ||
        message === 'The selected team manager CLI is unavailable.' ||
        message.startsWith('Workflow agent failed or timed out')) {
        reply(response, 503, { error: 'Selected team manager CLI is unavailable or failed.' });
      } else if (/^Team manager (?:returned|cited|did not cite) /.test(message)) {
        reply(response, 502, { error: 'Team manager returned an invalid answer.' });
      } else if (message === TEAM_CHANGE_GONE || message === TEAM_CHANGE_DECIDED || message === TEAM_CHANGE_LIMIT || message === TEAM_CHANGE_SENSITIVE) {
        reply(response, message === TEAM_CHANGE_LIMIT ? 429 : message === TEAM_CHANGE_SENSITIVE ? 400 : 409, { error: message });
      } else if (message === ARCHIVE_LIMIT) {
        reply(response, 429, { error: message });
      } else if (message === TRASH_PROTECTED) {
        reply(response, 409, { error: message });
      } else if (message === ARCHIVE_LOCKED || message === 'Team card is active. Pause the queue and finish its run before moving it.') {
        reply(response, 423, { error: message });
      } else if (message === 'Team card is active. Pause the queue and finish its run before changing its title.') {
        reply(response, 423, { error: message });
      } else if (message === 'Team card title contains sensitive content.') {
        reply(response, 400, { error: message });
      } else if (message === 'Team card creation ID was already used for another action.') {
        reply(response, 409, { error: message });
      } else if (message.includes('reserved this card') || message === 'Team card planning is locked by an active run.' ||
        message === 'Team card has an active agent run. Finish it before assigning a member.') {
        reply(response, 423, { error: message });
      } else if (message === PROJECT_PAUSE_MESSAGE) {
        reply(response, 423, { error: PROJECT_PAUSE_MESSAGE });
      } else if (message === TEAM_PHASE_APPROVAL || message === TEAM_READ_ONLY || Object.values<string>(TEAM_RULE_REFUSED).includes(message)) {
        reply(response, 409, { error: message });
      } else if (message === TEAM_RELEASE_DENIED || TEAM_RELEASE_ANSWERS.includes(message)) {
        reply(response, message === TEAM_RELEASE_DENIED ? 403 : message === TEAM_RELEASE_INVALID ? 400 : message === TEAM_RELEASE_BUSY ? 423 : 409, { error: message });
      } else if (message === TEAM_AGENT_BUSY || message === TEAM_BASE_BUSY) {
        reply(response, 423, { error: message });
      } else if (TEAM_BASE_ANSWERS.includes(message) || AGENT_CONTEXT_ANSWERS.includes(message) || message === TEAM_AGENT_UNCHANGED || message === TEAM_AGENT_UNRELEASED || message === TEAM_AGENT_REUSED ||
        message === 'Assignee is unavailable or cannot access this project.' ||
        message === 'Team card already has this assignee.' ||
        message === 'Mutation ID was already used for another card assignment.') {
        reply(response, 409, { error: message });
      } else if (message === 'Team agent base is locked while a run is active.' ||
        message === 'Team agent start permission is locked while this member has an active run.' ||
        message === 'Team card is active. Pause the queue and finish its run before starting another agent.') {
        reply(response, 423, { error: message });
      } else if (message === PLANNING_CHANGED || message === STEP_CHANGED || message === 'Team coordination needs review.') {
        reply(response, 409, { error: message });
      } else if (message === repositoryChanged ||
        message === 'Host Git base changed. Reserve again after review.' ||
        message === 'Team review route changed. Reload before saving.' ||
        message === 'Team agent base is unavailable.' || message === 'Host project has no readable Git HEAD.' ||
        message === 'Team agent base changed. Reload before saving.' || message === 'Team agent permission changed. Reload before saving.' ||
        message === 'Team member run state changed. Reload before reporting.') {
        reply(response, 409, { error: message });
      } else if (message === 'Team agent worker is unavailable.') {
        reply(response, 503, { error: message });
      } else if (message === 'Unauthorized' || message === 'Team credential is unavailable.' ||
        message === 'Hosted account is unavailable.') {
        reply(response, 401, { error: 'Team credential is unavailable' });
      } else if (message.includes('not permitted') || message.includes('cannot invite') || message.includes('cannot be removed')) {
        reply(response, 403, { error: 'Team action is not permitted' });
      } else if (message === 'Invalid request body' || message === REFERENCE_INVALID || error instanceof SyntaxError ||
        message.startsWith('Invalid team card') || message.startsWith('Invalid planning') ||
        message.startsWith('Invalid team draft') ||
        message.startsWith('Invalid team role') || message.startsWith('Invalid team member color') || message.startsWith('Invalid team Whiteboard') ||
        message.startsWith('Invalid Whiteboard promotion') ||
        message.startsWith('Invalid team plan') || message.startsWith('Invalid team project message') ||
        message.startsWith('Invalid team manager settings') ||
        message.startsWith('Invalid team manager reply') ||
        message.startsWith('Invalid team calendar') ||
        message.startsWith('Invalid team topic mute')) {
        reply(response, 400, { error: 'Invalid team command' });
      } else if (message.startsWith('Invalid team member run')) {
        reply(response, 400, { error: 'Invalid team command' });
      } else {
        reply(response, 400, { error: 'Team command was not accepted' });
      }
    }
  }

  private startMovedCard(workspaceId: string, mutationId: string, cardId: string, { agentId }: TeamAgentLaunch): TeamAgentLaunch | null {
    if (claimTeamAgentLaunch(this.store.db, workspaceId, mutationId)) {
      let sessionId: string | null = null;
      try { sessionId = this.startAgent!(cardId, agentId).id; }
      catch { /* The card move remains committed; the failed launch is explicit and not replayed. */ }
      finishTeamAgentLaunch(this.store.db, workspaceId, mutationId, sessionId);
    }
    return teamAgentLaunch(this.store.db, workspaceId, mutationId);
  }

  private send(subscriber: DraftSubscriber, event: string, value: unknown): void {
    if (!subscriber.response.destroyed && !subscriber.response.writableEnded) {
      if (subscriber.response.writableLength > 64 * 1024) { subscriber.response.end(); return; }
      subscriber.response.write(`event: ${event}\ndata: ${JSON.stringify(value)}\n\n`);
    }
  }

  private whiteboardSelectionKey(projectId: string, memberId: string, clientId: string): string {
    return `${projectId}:${memberId}:${clientId}`;
  }

  private whiteboardAuthorized(subscriber: WhiteboardSubscriber): boolean {
    try {
      requireTeamProjectCapability(this.store.db, subscriber.credential, subscriber.projectId, 'read');
      return true;
    } catch {
      subscriber.response.end();
      return false;
    }
  }

  private sendWhiteboard(subscriber: WhiteboardSubscriber, event: string, value: unknown): void {
    if (!this.whiteboardAuthorized(subscriber) || subscriber.response.destroyed || subscriber.response.writableEnded) return;
    if (subscriber.response.writableLength > 64 * 1024) { subscriber.response.end(); return; }
    subscriber.response.write(`event: ${event}\ndata: ${JSON.stringify(value)}\n\n`);
  }

  private whiteboardSelections(projectId: string): TeamWhiteboardSelectionMember[] {
    const cutoff = this.now() - PRESENCE_TTL_MS;
    const members: TeamWhiteboardSelectionMember[] = [];
    for (const [key, item] of this.liveState.whiteboardSelections) {
      if (item.lastSeen < cutoff) { this.liveState.whiteboardSelections.delete(key); continue; }
      try { requireTeamProjectCapability(this.store.db, item.credential, item.projectId, 'read'); }
      catch { this.liveState.whiteboardSelections.delete(key); continue; }
      if (item.projectId === projectId) members.push({ memberId: item.memberId, clientId: item.clientId,
        displayName: item.displayName, nodeIds: item.nodeIds });
    }
    return members.sort((a, b) => a.displayName.localeCompare(b.displayName) || a.clientId.localeCompare(b.clientId));
  }

  private refreshWhiteboard(): void {
    const projects = new Set([...this.liveState.whiteboardSubscribers].map((item) => item.projectId));
    for (const projectId of projects) {
      const rows = this.store.db.prepare('SELECT revision FROM team_whiteboard_state WHERE project_id = ?')
        .get(projectId) as { revision: number } | undefined;
      const revision = rows?.revision ?? 0;
      const old = this.liveState.whiteboardLastRevision.get(projectId);
      this.liveState.whiteboardLastRevision.set(projectId, revision);
      const selection = this.whiteboardSelections(projectId);
      for (const subscriber of this.liveState.whiteboardSubscribers) {
        if (subscriber.projectId !== projectId) continue;
        if (old !== undefined && old !== revision) this.sendWhiteboard(subscriber, 'revision', { revision });
        this.sendWhiteboard(subscriber, 'selection', { members: selection });
      }
    }
  }

  private broadcastWhiteboardRevision(projectId: string, revision: number, moved?: TeamWhiteboardMove): void {
    this.liveState.whiteboardLastRevision.set(projectId, revision);
    for (const subscriber of this.liveState.whiteboardSubscribers) {
      if (subscriber.projectId === projectId) this.sendWhiteboard(subscriber, 'revision', { revision, ...(moved && { moved }) });
    }
  }

  /** Someone who was moving the same box at that moment gets to know why it lies elsewhere. */
  private whiteboardMove(projectId: string, credentialValue: string, operation: TeamWhiteboardOperation, { node }: TeamWhiteboardMutationResult): TeamWhiteboardMove | undefined {
    if (!node || !(operation.kind === 'place-node' || (operation.kind === 'update-node' && (operation.x !== undefined || operation.y !== undefined)))) return undefined;
    const { id: memberId, displayName } = requireTeamProjectCapability(this.store.db, credentialValue, projectId, 'read');
    return { nodeId: node.id, memberId, displayName, x: node.x, y: node.y };
  }

  private matching(projectId: string, cardId: string): DraftSubscriber[] {
    return [...this.liveState.subscribers].filter((subscriber) => subscriber.projectId === projectId && subscriber.cardId === cardId);
  }

  private authorized(subscriber: DraftSubscriber): boolean {
    try {
      readTeamCardDraft(this.store.db, { credential: subscriber.credential,
        projectId: subscriber.projectId, cardId: subscriber.cardId });
      return true;
    } catch {
      subscriber.response.end();
      return false;
    }
  }

  private refreshPresence(): void {
    this.expirePresence();
    const targets = new Set([...this.liveState.subscribers].map((item) => `${item.projectId}:${item.cardId}`));
    const editingCutoff = this.now() - DRAFT_EDIT_TTL_MS;
    for (const target of targets) {
      const [projectId, cardId] = target.split(':') as [string, string];
      const subscribers = this.matching(projectId, cardId).filter((item) => this.authorized(item));
      const membersById = new Map<string, { memberId: string; displayName: string; editing?: true }>();
      for (const subscriber of subscribers) {
        const member: { memberId: string; displayName: string; editing?: true } = membersById.get(subscriber.memberId) ??
          { memberId: subscriber.memberId, displayName: subscriber.displayName };
        if (subscriber.lastEditedAt !== undefined && subscriber.lastEditedAt > editingCutoff) member.editing = true;
        membersById.set(subscriber.memberId, member);
      }
      const members = [...membersById.values()];
      for (const subscriber of subscribers) this.send(subscriber, 'presence', { members });
    }
  }

  private expirePresence(): void {
    const cutoff = this.now() - PRESENCE_TTL_MS;
    for (const [key, item] of this.liveState.presence) if (item.lastSeen < cutoff) this.liveState.presence.delete(key);
  }

  private projectPresence(projectId: string, credential: string): TeamPresenceMember[] {
    this.expirePresence();
    const visible = new Map(listTeamProjectMembers(this.store.db, credential, projectId).map(member => [member.id, member]));
    const latest = new Map<string, TeamPresenceMember & { lastSeen: number }>();
    for (const item of this.liveState.presence.values()) {
      if (item.projectId !== projectId || !visible.has(item.memberId)) continue;
      if (!latest.has(item.memberId) || latest.get(item.memberId)!.lastSeen <= item.lastSeen) latest.set(item.memberId, item);
    }
    const openCard = this.store.db.prepare('SELECT 1 FROM cards WHERE id = ? AND project_id = ? AND archived_at IS NULL');
    const editors = new Map<string, number>();
    const now = this.now();
    const cutoff = now - DRAFT_EDIT_TTL_MS;
    for (const stream of this.liveState.subscribers) {
      if (stream.projectId !== projectId || stream.lastEditedAt === undefined || stream.lastEditedAt <= cutoff ||
        !visible.get(stream.memberId)?.canEditDraft || latest.get(stream.memberId)?.cardId !== stream.cardId ||
        stream.response.destroyed || stream.response.writableEnded || !this.authorized(stream)) continue;
      editors.set(stream.memberId, Math.max(editors.get(stream.memberId) ?? 0, stream.lastEditedAt));
    }
    return [...latest.values()]
      .map(({ memberId, displayName, view, cardId, observedAt, lastSeen }): TeamPresenceMember => {
        const visibleForMs = Math.max(0, PRESENCE_TTL_MS - Math.max(0, now - lastSeen));
        const member = { memberId, displayName, view, observedAt, visibleForMs };
        if (view !== 'board' || !cardId || !openCard.get(cardId, projectId)) return member;
        const edited = editors.get(memberId);
        return { ...member, cardId, ...(edited === undefined ? {} : {
          editing: true, editingForMs: Math.min(visibleForMs, DRAFT_EDIT_TTL_MS - Math.max(0, now - edited)),
        }) };
      })
      .sort((a, b) => a.displayName.localeCompare(b.displayName) || a.memberId.localeCompare(b.memberId));
  }

  private broadcastDraft(projectId: string, cardId: string, revision: number): void {
    for (const subscriber of this.matching(projectId, cardId)) {
      if (this.authorized(subscriber)) this.send(subscriber, 'draft', { revision });
    }
  }

  private broadcastCard(projectId: string, cardId: string, revision: number): void {
    for (const subscriber of this.matching(projectId, cardId)) {
      if (this.authorized(subscriber)) this.send(subscriber, 'card', { revision });
    }
  }

  /** Notify authenticated card subscribers after an owner-side SQLite change. */
  notifyCardChanged(projectId: string, cardId: string, revision: number): void {
    this.broadcastCard(projectId, cardId, revision);
  }
}
