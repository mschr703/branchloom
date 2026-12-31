import { pendingReview, teamReviewPayload } from './board-reviews';
import { checkedCardReviews, checkedReviewMarks, checkedReviewReport, TEAM_REVIEW_MESSAGES, type TeamCardReview, type TeamReviewReport } from '../shared/team-card-review';
import { checkedTeamIdeaList, checkedTeamIdeaSplit, checkedTeamIdeaSplitUndo, checkedTeamIdeaText, checkedTeamTrelloChange, checkedTeamTrelloResult } from './team-trello-ideas';
import type { TeamIdeaList, TeamIdeaOrder, TeamIdeaSplit, TeamIdeaSplitUndo, TeamIdeaText, TeamTrelloChange, TeamTrelloResult, TeamTrelloScope } from '../shared/team-trello';
import type { IdeaSplitResult } from '../shared/idea-split';
import { checkedTeamIdeaOrder } from './team-idea-order';
import { checkedReturnedIdeas, checkedTeamTransfer, TEAM_TRANSFER_ANSWER_BYTES } from './team-idea-transfer';
import type { IdeaTransfer, ReturnedIdea } from '../shared/idea-transfer';
import { checkedBoardReviewData, type BoardReviewChange } from '../shared/board-reviews';
import { checkedPlanningChange, planningDigest, PLANNING_CHANGED, PLANNING_LIMIT } from './project-planning-store';
import { planningExcerptLimit, planningTextLimit, type PlanningChange, type PlanningInventory } from '../shared/project-planning';
import { checkedCardKnowledge, checkedKnowledgeRequest, type CardKnowledge, type KnowledgeRequest } from '../shared/card-knowledge';
import { checkedRunChoice, checkedRunEvidence, checkedRunKnowledge, checkedRunKnowledgeRequest, RUN_KNOWLEDGE_STALE, type RunKnowledge, type RunKnowledgeRequest } from '../shared/run-knowledge';
import { AGENT_CONTEXT_ANSWERS, AGENT_CONTEXT_UNSUPPORTED, AGENT_RULES_BYTES, CARD_PATHS_BYTES, checkedAgentContext, checkedAgentContextReceipt, checkedPathsChange, checkedPathsReceipt, checkedRulesAnswer, checkedRulesInput,
  type AgentContext, type AgentContextReceipt, type AgentRules, type AgentRulesChange, type CardPathsChange, type CardPathsReceipt } from '../shared/team-agent-context';
import { checkedCardReferences, checkedReferenceRequest, type CardReferences, type ReferenceChoice, type ReferenceRequest } from '../shared/card-reference';
import { REFERENCE_LOCKED } from './card-reference-lock';
import { checkedData, type Change as RepoChange } from './project-repository-data';
import { checkedRunRepository, repositoryChanged, requireRunRepository, type RunRepository } from './project-repository-run';
import type { RepoScope } from '../shared/project-repositories';
import { checkedProfileChange, profileBodyLimit, profileChanged, profileInvalid, profileTaken, profileUnavailable,
  validProfileName, validProfilePicture, validProfileRevision, type MemberProfile, type ProfileChange, type ProfileScope } from '../shared/team-profile';
import { checkedProjectProfile, checkedProjectProfileInput, projectProfileTaken, type ProjectProfileInput } from '../shared/team-project-profile';
import { checkedTeamPromptLibrary, checkedTeamPromptRequest, teamPromptFull, type TeamPromptRequest } from '../shared/team-prompts';
import { checkedPluginConsentRequest, checkedPluginConsents, checkedTeamExtensionRequest, pluginConsentMissing, pluginPaused, teamExtensionConflict, teamExtensionFull, teamExtensionUnsafe, teamExtensionUnsupported,
  type PluginConsentList, type PluginConsentRequest, type TeamExtensionRequest } from '../shared/team-extensions';
import { assertShareableExtension, readableTeamExtensions } from './team-extensions';
import { assertShareablePrompt } from './team-prompts-safety';
import type { ManageOwnerCopy, TeamCopyRecipient, TeamAgentBase, TeamAgentScope, PublishTeamAgentBase, TeamAgentStartGrant, TeamAgentStartResult, TeamAgentRequest, TeamAgentRequestChange } from '../shared/team-agent-setup';
import { checkedPlanRequest, checkedPlanLibrary, type TeamPlanLibrary, type TeamWorkflowPlanRequest } from '../shared/team-workflow-plan';
import { checkedTeamCardRelease, checkedTeamCardReleaseResult, gateWithHands, TEAM_RELEASE_ANSWERS, TEAM_RELEASE_BYTES, TEAM_RELEASE_INSPECTION_BYTES, TEAM_RELEASE_UNSUPPORTED,
  type TeamCardRelease, type TeamCardReleaseResult } from '../shared/team-card-releases';
import { checkedAgreementOrder, checkedTeamRunOrderChange, checkedTeamRunOrderResult, type TeamRunOrderChange, type TeamRunOrderResult,
  TEAM_ORDER_CYCLE, TEAM_ORDER_LOCKED, TEAM_ORDER_CHANGED, TEAM_ORDER_INVALID } from '../shared/team-run-order';
import { checkedRunHandoff, type TeamRunHandoff } from '../shared/team-run-handoff';
import type { TeamRunNotes } from '../shared/team-earlier-run';
import { checkedFollowStatus, type FollowRequest } from '../shared/team-follow-start';
import { checkedStepRef, STEP_CHANGED, type StepRef } from '../shared/team-worker-step';
import { checkedTeamRunGate, WORKFLOW_GATE_ACCEPT, CORRECTION_PATHS_ACCEPT, type TeamRunGate } from '../shared/team-run-gate';
import { checkSupplementAction, checkedSupplementLink, supplementScope, type SupplementAction,
  type SupplementLink, type SupplementWorker } from '../shared/team-run-supplement';
import { checkedSupplementReport, checkedSupplementReceipt } from './team-run-supplement-channel';
import { checkedRepairStatus } from './team-repair-client';
import type { RepairRequest, RepairReservation } from '../shared/team-repair';
import { jointMessage } from '../shared/team-joint-messages';
import { checkedTeamHandoffPreview } from '../shared/team-handoff-preview';
import { checkedTeamDesign, styleFailure } from './team-design-client';
import { LIVE_CHANGED, LIVE_DENIED, LIVE_LIMIT, type LiveCommand, type LiveScope, type LiveState } from '../shared/team-live-preview';
import { LIVE_BODY_LIMIT } from './team-live-pixels';
import { checkedLiveState, liveRequest } from './team-live-preview';
import { PROOF_BODY_LIMIT, PROOF_DENIED, PROOF_UNAVAILABLE, PROOF_MAX, PROOF_TTL,
  proofId, validProofPixels, type ProofKey, type ProofScope, type ProofCommand,
  type ProofList, type ProofImage } from '../shared/team-design-proofs';
import type { TeamDesignScope, TeamDesignSnapshot, TeamDesignUpdate } from '../shared/design-guide';
import type { TeamStyleChange } from '../shared/project-style';
import { checkedCreations, creationAnswers, type SharedCreations, type TeamCreationsRequest } from '../shared/creations';
import type { TeamStudioRequest, TeamStudioResult, TeamStudioScope } from '../shared/team-studio-placement';
import { studioAnswer, studioCommand } from './team-studio-wire';
import { CORRECTION_UNKNOWN, validCorrectionAmendment, type CorrectionAmendment, type CorrectionContinuation, type CorrectionImpact } from '../shared/team-result-adoption';
import { reviewBaseAction, reviewBaseMessages, type ReviewBaseHistory } from '../shared/team-review-base';
import type { JointScope, JointShareGrant } from '../shared/team-joint-result';
import { jointScope, JOINT_MAX_BODY } from './team-joint-files';
import { emptyTeamCommit } from './team-agent-seed';
import { createHash, randomUUID } from 'node:crypto';
import { cloudShortCodePattern } from '../shared/team-invite-code';
import type { SavedTeamConnection, TeamConnectionSecret } from './team-connection-store';
import { TeamConnectionStore, checkedCoordinatorUrl, teamCoordinatorTransport } from './team-connection-store';
import { activeTailnetIPv4 } from './team-review-tailnet';
import { readBoardStream } from './team-board-watch';
import { enableLanSystemTrust, isLanHttpsOrigin } from './team-lan-proxy';
import { TeamJoinAttemptStore } from './team-join-attempt';
import type { ActiveTeamInvitation, AssignableTeamRole, TeamMember, TeamRole, TeamMemberColor, TeamMemberRunEvent, TeamCardRunEventPage,
  TeamActiveMemberRunPage, TeamActiveMemberRunReport, TeamMemberRunCheckpoint } from './team-workspace';
import { TEAM_RUN_SYSTEM_MESSAGE_BODY, TEAM_MEMBER_COLORS, memberColor } from './team-workspace';
import { sharedTeamTitle } from './sensitive-content';
import { checkedTeamLabels } from './team-board-labels';
import { checkedFixedAgent, checkedTeamAgent, sameTeamAgent, TEAM_AGENT_ANSWERS, TEAM_AGENT_BYTES, TEAM_AGENT_UNRELEASED, TEAM_AGENT_UNSUPPORTED,
  type TeamAgentSetting, type TeamCardAgent,
  type TeamCardAgentChange, type TeamCardAgentReceipt } from '../shared/team-card-agent';
import { checkedMemberProviders, checkedProviderChange, PROVIDER_BYTES, PROVIDERS_UNSUPPORTED, type MemberProvider,
  type ProviderReport, type ProviderScope, type ProviderSharing } from '../shared/team-providers';
import { checkedTeamBase, sameTeamBase, TEAM_BASE_ANSWERS, TEAM_BASE_BYTES, TEAM_BASE_GROUPED, TEAM_BASE_REPOSITORIES, TEAM_BASE_UNSUPPORTED, validTeamBranch,
  type TeamCardBase, type TeamCardBaseChange, type TeamCardBaseReceipt } from '../shared/team-card-base';
import { checkedCardPhase, checkedRulesChange, checkedRulesReceipt, checkedTeamRules, TEAM_PHASE_APPROVAL, TEAM_READ_ONLY, TEAM_RULES_ANSWERS, TEAM_RULES_BYTES,
  TEAM_RULES_UNSUPPORTED, type TeamCardPhase, type TeamRulesChange, type TeamRulesReceipt } from '../shared/team-phase-rules';
import { TEAM_PLAN_SNAPSHOT_LIMIT, type TeamPlanSnapshot, type TeamPlanSnapshotTarget } from '../shared/team-plan-snapshot';
import { checkedSnapshotReply, checkedSnapshotTarget, SNAPSHOT_TOO_LARGE } from './team-plan-copy';
import { checkedCoordinationText, validCoordinationExpectations } from './team-coordination';
import { checkedManagerOverview, checkedManagerProposals } from './team-manager-response';
import { MANAGER_CHECKS_ACCEPT } from '../shared/team-manager-joint-checks';
import { areaCommand, checkedWorkAreas, WORK_AREAS_HEADER, type AreaCommand } from '../shared/team-work-areas';
import { validManagerCheck, validManagerProof } from '../shared/team-manager-check-validation';
import { checkedDeputy, validDeputyCommand, type DeputyCommand } from '../shared/team-manager-deputy';
import type { TeamManagerAnalysis, TeamManagerScope, TeamManagerProof } from '../shared/team-manager-coordination';
import { TEAM_AGREEMENT_LIMIT, TEAM_CARD_LIMIT, TEAM_HISTORY_LIMIT, TEAM_MESSAGE_LIMIT,
  type TeamCoordinationLink, type TeamCoordinationRef, type TeamCoordinationMessage, type TeamRunCoordinationTarget,
  type TeamCoordinationTarget, type TeamCoordinationSave, type TeamCoordinationPost, type TeamCoordinationSnapshot } from '../shared/team-coordination';
import type { TeamAgentLaunch, TeamMemberRun, TeamMemberRunSummary } from './team-workspace';
import { checkedFinishedPaths } from '../shared/team-finished-card';
import { shareableTeamMemberPath } from './team-member-changes';
import type { TeamMemberCollisionAssessment } from './team-member-collisions';
import { validReviewColumns, type SaveTeamMemberReviewRoute, type TeamMemberReviewRoute,
  type TeamMemberReviewScope } from '../shared/team-member-review-route';
import { validManagerExpectation, type TeamManagerSettings, type TeamManagerInitiative } from './team-manager-settings';
import { answerLanguage } from '../shared/answer-language';
import { endedWithoutAnswer } from '../shared/team-manager-failures';
import type { TeamManagerBrief } from './team-manager-brief';
import type { TeamManagerReply, TeamManagerReplyResult, TeamManagerReplySource } from './team-manager-replies';
import type { ColumnEffort, StudioAPI } from '../shared/types';
import type { MemberTransferManifest, MemberTransferReceipt } from './team-member-transfer-store';
import { MAX_ADOPTED_RESULTS, RESULT_ADOPTED, RESULT_GONE, type AdoptedResult, type CardResult, type MemberResult, type MemberResultAnswer, type MemberResultDecisionReceipt } from './team-member-results';
import type { TeamCardBrief, TeamCardBriefRequest } from '../shared/team-card-brief';
import { checkedCardTask } from '../shared/team-card-task';
import { checkedBriefRequest, checkedCardBrief, withheldCardDescription } from './team-card-brief';
import { MANUAL_CARD_UNSUPPORTED, MANUAL_COLUMN_REQUIRED } from './manual-card-column';
import { checkedChatCardSource, type ChatCardSource } from './team-chat-card';
import { CARD_DETAILS_PROTECTED, CARD_DETAILS_TOO_LARGE, checkedCardDetails, emptyCardDetails, type TeamCardDetails } from '../shared/new-card';
import { checkedDescriptionReceipt, checkedDescriptionRequest, checkedDescriptionReview, checkedDescriptionVersion, DESCRIPTION_VERSION,
  type DescriptionAccept, type DescriptionReceipt, type DescriptionRequest, type DescriptionReview, type DescriptionTarget,
  type DescriptionVersionQuery, type DescriptionVersionText } from '../shared/team-card-description';
import type { TeamCardDraft } from './team-card-draft';
import type { TeamCardPlanningDecisionList, TeamCardPlanningRequest, TeamCardPlanningSource } from './team-card-planning-requests';
import type { TeamPlanBundleInput, TeamPlanBundlePreview, TeamPlanBundleRequest, TeamPlanBundleResult,
  TeamPlanRequest, TeamPlanRequestResult, TeamWhiteboardMove, TeamWhiteboardMutationResult, TeamWhiteboardOperation, TeamWhiteboardSelectionMember,
  TeamWhiteboardSnapshot, TeamWhiteboardStreamEvent, TeamWhiteboardPromotionPreview,
  TeamWhiteboardPromotionResult } from '../shared/team-whiteboard';
import { TeamDraftOutboxStore, type OwnedTeamDraftUpdate, type PendingTeamDraftUpdate,
  type StagedTeamDraftUpdate, type TeamDraftScope, type TeamDraftTarget } from './team-draft-outbox';
import { TeamWhiteboardOutboxStore, type PendingTeamWhiteboardMutation } from './team-whiteboard-outbox';
import { checkedTeamWhiteboardProjection, checkedTeamWhiteboardReceipt } from './team-whiteboard-projection';
import { TeamProjectMessageOutboxStore, type PendingTeamProjectMessage } from './team-project-message-outbox';
import { TeamCardCreateOutboxStore, type PendingTeamCardCreate } from './team-card-create-outbox';
import { checkedTeamCardBefore, newPrerequisite, type TeamCardBefore } from '../shared/team-run-order';
import { suspiciousTeamPlanText } from './team-plan-snapshot';
import { checkedBoardChange, checkedBoardReceipt, type TeamBoardChange, type TeamBoardReceipt } from '../shared/team-board-change';
import { checkedColumnChange, checkedColumnReceipt, TEAM_COLUMN_BYTES, validColumnRevision, validColumnTint,
  type TeamBoardColumn, type TeamColumnChange, type TeamColumnReceipt } from '../shared/team-board-column';
import { checkedColumnOrder, checkedColumnOrderReceipt, validColumnOrder,
  type TeamColumnOrder, type TeamColumnOrderReceipt } from '../shared/team-board-column';
import { checkedColumnPlanReceipt, checkedTeamColumnPlan, columnLook, TEAM_COLUMN_PLAN_BYTES, validColumnPurpose,
  type ColumnPlanReceipt, type TeamColumnPlan } from '../shared/column-plan';
import { checkedTeamLabelCommand, checkedTeamLabelList, checkedTeamLabelReceipt, TEAM_LABEL_BYTES,
  type TeamLabel, type TeamLabelCommand, type TeamLabelReceipt } from '../shared/team-labels';
import { PROJECT_LABEL_REFUSED } from '../shared/project-labels';
import { checkedReviewCommand, checkedReviewReceipt, checkedReviewSource, type ReviewSource,
  type ReviewTaskCommand } from '../shared/manager-review-task';
import { openSketch } from '../shared/chat-sketch';
import { checkedAppendOutcome, checkedStopTaskAppend, type StopTaskAppend,
  checkedChangeCommand, checkedChangeList, checkedChangeResult, checkedManagerChange, TEAM_CHANGE_INVALID, TEAM_CHANGE_REFUSED,
  type TeamCardChangeCommand, type TeamCardChangeDecision, type TeamCardChangeResult, type TeamCardChanges } from '../shared/team-card-change';
import { ARCHIVE_CHANGED, ARCHIVE_INVALID, ARCHIVE_LIMIT, ARCHIVE_LOCKED, ARCHIVE_VERSION, validArchiveStamp,
  checkedArchiveChange, checkedArchivePage, checkedArchiveQuery,
  checkedArchiveReceipt, checkedArchiveReview, type ArchiveQuery, type TeamArchiveChange, type TeamArchivePage,
  type ArchiveScope, type TeamArchiveReceipt, type TeamArchiveReview } from '../shared/team-card-archive';
import { checkedTrashCommand, checkedTrashEffects, checkedTrashEffectsQuery, checkedTrashPage, checkedTrashReceipt, TRASH_PROTECTED,
  TRASH_VERSION, type TeamTrashCommand, type TeamTrashEffects, type TeamTrashPage, type TeamTrashReceipt,
  type TrashEffectsQuery } from '../shared/team-card-trash';
import { MAX_FULL_TEAM_BOARD_CARDS, MAX_TEAM_BOARD_CARDS } from '../shared/whiteboard-board-map';
import type { TeamBoardSnapshot } from '../shared/team-board';
import { isManagerQuestion, managerQuestionPageSize, markedForOwner, questionsUnsupported, questionChanged,
  discussionCatalogVersion, MAX_DISCUSSION_CARDS, MAX_DISCUSSION_CATALOG_BYTES, MAX_DISCUSSION_DECISIONS, type TeamDiscussionPage,
  sameMessageText, type MessageText, type TeamProjectMessage, type TeamProjectMessageResult, type ManagerQuestionScope,
  type ManagerQuestionPage, type ManagerQuestionQuery, type ManagerQuestionPost } from '../shared/team-project-discussion';
import { validDecisionTopics, validTopicChange, type DecisionTopicChange } from '../shared/team-decision-topics';
import { readDecisionPost } from '../shared/team-decision';
import { readActivity, validPulse, type TypingRequest } from '../shared/team-typing';
import { checkQuestionGrant, checkQuestionSelect, checkQuestionPost, managerSourceDigest } from './team-manager-questions';
import type { DeviceManagerService } from './device-manager';
import { TEAM_WHITEBOARD_AI_MESSAGE_PREFIX } from '../shared/team-whiteboard-ai';
import type { TeamCalendarEvent, TeamCalendarMutationInput, TeamCalendarMutationResult, TeamCalendarScope,
  TeamCalendarSnapshot } from '../shared/team-calendar';
import { validReminderLead } from '../shared/team-reminder-rules';
import { PROJECT_PAUSE_MESSAGE } from './project-pause';
import type { CardPriority } from '../shared/types';
import { validCalendarDate } from '../shared/card-schedule';
import { memberGithubReason, validGithubId, validGithubLogin, type MemberGithub } from '../shared/account-github';
import { checkedGithubDeadlineChange, checkedGithubDeadlines, validInstant } from '../shared/team-github-deadline';
import { teamOutage } from '../shared/team-outage';
import { isTeamPresenceView, type TeamPresenceMember, type TeamPresenceView } from '../shared/team-presence';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const validPlanningText = (value: unknown, max: number, required = false): boolean =>
  typeof value === 'string' ? (!required || Boolean(value.trim())) && value.length <= max && !/[\x00-\x1f\x7f]/.test(value)
    : value === null && !required;
function checkedPlanningRequest(value: unknown, projectId: string, cardId: string): TeamCardPlanningRequest {
  const row = record(value);
  const updatesPlannedDueDate = row?.updatesPlannedDueDate ?? false;
  const plannedDueDate = row?.plannedDueDate ?? null;
  if (!row || !UUID.test(String(row.id)) || row.projectId !== projectId || row.cardId !== cardId ||
    !UUID.test(String(row.authorId)) || typeof row.authorName !== 'string' || row.authorName.length > 80 ||
    !validPlanningText(row.planningArea, 80) || !validPlanningText(row.nextStep, 240) ||
    typeof updatesPlannedDueDate !== 'boolean' ||
    (plannedDueDate !== null && (typeof plannedDueDate !== 'string' || !validCalendarDate(plannedDueDate))) ||
    (!updatesPlannedDueDate && plannedDueDate !== null) ||
    !validPlanningText(row.rationale, 500, true) || !Number.isSafeInteger(row.baseRevision) ||
    (row.sourceMessageId != null && !UUID.test(String(row.sourceMessageId))) ||
    (row.sourceManagerReplyId != null && !UUID.test(String(row.sourceManagerReplyId))) ||
    (row.sourceManagerReplyId != null && row.sourceMessageId == null) ||
    Number(row.baseRevision) < 0 || !['pending', 'accepted', 'rejected'].includes(String(row.status)) ||
    typeof row.createdAt !== 'string' || row.createdAt.length > 40 ||
    (row.decidedAt !== null && (typeof row.decidedAt !== 'string' || row.decidedAt.length > 40)) ||
    (row.decidedBy !== null && !UUID.test(String(row.decidedBy))) ||
    !validPlanningText(row.decisionReason, 500) ||
    (row.committedRevision !== null && (!Number.isSafeInteger(row.committedRevision) || Number(row.committedRevision) < 0)))
    throw new Error('Coordinator returned an invalid planning request.');
  return { ...row, plannedDueDate, updatesPlannedDueDate, sourceMessageId: row.sourceMessageId ?? null,
    sourceManagerReplyId: row.sourceManagerReplyId ?? null } as unknown as TeamCardPlanningRequest;
}
function checkedPlanningResult(value: unknown, projectId: string, cardId: string): { request: TeamCardPlanningRequest; repeated: boolean } {
  const result = record(value);
  if (!result || typeof result.repeated !== 'boolean') throw new Error('Coordinator returned an invalid planning result.');
  return { request: checkedPlanningRequest(result.request, projectId, cardId), repeated: result.repeated };
}
function checkedPlanningSource(value: unknown, requestId: string, cardId: string): TeamCardPlanningSource {
  const source = record(value);
  if (!source || source.requestId !== requestId ||
    (source.sourceMessageId !== null && !UUID.test(String(source.sourceMessageId))) ||
    (source.sourceManagerReplyId !== null && !UUID.test(String(source.sourceManagerReplyId))) ||
    (source.sourceManagerReplyId !== null && source.sourceMessageId === null) ||
    typeof source.available !== 'boolean') throw new Error('Coordinator returned an invalid planning source.');
  const message = source.message === null ? null : record(source.message);
  if (source.message !== null && (!message || message.id !== source.sourceMessageId ||
    typeof message.authorName !== 'string' || message.authorName.length > 80 ||
    typeof message.body !== 'string' || message.body.length > 2_000 ||
    typeof message.createdAt !== 'string' || !Number.isFinite(Date.parse(message.createdAt)) ||
    (message.topicCardId !== null && message.topicCardId !== cardId)))
    throw new Error('Coordinator returned an invalid planning source.');
  const reply = source.managerReply === null ? null : record(source.managerReply);
  if (source.managerReply !== null && (!reply || !message || reply.id !== source.sourceManagerReplyId ||
    typeof reply.agentName !== 'string' || reply.agentName.length > 80 ||
    typeof reply.question !== 'string' || reply.question.length > 600 ||
    typeof reply.body !== 'string' || reply.body.length > 2_000 ||
    typeof reply.createdAt !== 'string' || !Number.isFinite(Date.parse(reply.createdAt))))
    throw new Error('Coordinator returned an invalid planning source.');
  if (source.available !== Boolean(message && (!source.sourceManagerReplyId || reply)))
    throw new Error('Coordinator returned an invalid planning source.');
  return source as unknown as TeamCardPlanningSource;
}
const ROLES: readonly TeamRole[] = ['owner', 'admin', 'editor', 'developer', 'viewer'];
const ASSIGNABLE_ROLES: readonly AssignableTeamRole[] = ['admin', 'editor', 'developer', 'planner', 'viewer'];
const MAX_RESPONSE = 768 * 1024;
/** Fifty results, each with up to a hundred paths. */
const MAX_RESULT_LIST = 2 * 1024 * 1024;
/** Five hundred events, each with an agenda of up to 4,000 characters. */
const MAX_CALENDAR = 8 * 1024 * 1024;
/** Enough for the largest result on a slow line. */
const PACKAGE_TIME = 300_000;
const INVALID_RESULTS = 'Coordinator returned an invalid list of results.';
export const RESULT_BROKEN = 'The result did not arrive completely. Try again.';
export const RESULTS_BUSY = 'Too many results were fetched in a short time. Try again in a few minutes.';
const MAX_BOARD_RESPONSE = 4 * 1024 * 1024;
const unsupportedCardBrief = Symbol('unsupportedCardBrief');
function checkedStepDigest(value: unknown): { stepDigest?: string } {
  if (value === undefined) return {};
  if (typeof value !== 'string' || !/^[a-f0-9]{64}$/.test(value)) throw Error(STEP_CHANGED);
  return { stepDigest: value };
}
function sessionFingerprint(connection: TeamConnectionSecret) {
  return createHash('sha256').update(JSON.stringify([
    connection.workspaceId, connection.memberId, connection.coordinatorUrl, connection.credential,
  ])).digest('hex');
}
const PRIORITIES = ['none', 'low', 'medium', 'high', 'urgent'];
const MAX_MEMBER_BUNDLE = 32 * 1024 * 1024;
const MAX_MEMBER_MANIFEST_HEADER = 8 * 1024;
const COMMIT = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/i;
const SHA256 = /^[0-9a-f]{64}$/i;

function checkSetupScope(input: TeamAgentScope): void {
  if (typeof input?.workspaceId !== 'string' || !UUID.test(input.workspaceId)
    || typeof input.projectId !== 'string' || !UUID.test(input.projectId)) throw new Error('Ungültiges Teamprojekt.');
}

function checkedAgentRequest(value: unknown): TeamAgentRequest | undefined {
  const item = record(value);
  return item && validInstant(item.askedAt) && (item.declinedAt === undefined || validInstant(item.declinedAt))
    ? { askedAt: item.askedAt, ...(item.declinedAt !== undefined && { declinedAt: item.declinedAt }) } : undefined;
}

function validBaseId(value: unknown): value is string {
  return typeof value === 'string' && COMMIT.test(value) && value === value.toLowerCase() && !/^0+$/.test(value);
}

function checkedAgentBase(projectId: string, value: unknown): TeamAgentBase {
  const item = record(value);
  const corrected = item?.kind === 'correction';
  const kind = corrected ? 'commit' : item?.kind;
  if (!item || (kind !== 'unset' && kind !== 'empty' && kind !== 'commit' && kind !== 'host')
    || typeof item.canManage !== 'boolean' || !Number.isSafeInteger(item.revision) || Number(item.revision) < 0
    || (item.repositoryRequired !== undefined && typeof item.repositoryRequired !== 'boolean')
    || item.corrected !== undefined || (corrected && Number(item.revision) < 2)
    || (kind === 'unset' ? item.commit !== null : !validBaseId(item.commit))
    || (kind === 'empty' && item.commit !== emptyTeamCommit(projectId))
    || (kind === 'host' && item.canManage)) {
    throw new Error('Der Teamserver hat einen ungültigen Projektstand gemeldet.');
  }
  let correctionSource: TeamAgentBase['correctionSource'];
  if (item.correctionSource !== undefined) {
    const source = record(item.correctionSource);
    if (!source || !corrected || !item.canManage || item.repositoryRequired === true ||
      !coordinationId(source.transferId) || !coordinationId(source.cardId) || !coordinationId(source.runId) ||
      !validBaseId(source.baseCommit) || source.baseCommit === item.commit ||
      (source.canOffer !== undefined && source.canOffer !== true)) throw Error(INVALID_RESULTS);
    correctionSource = { transferId: source.transferId, runId: source.runId, cardId: source.cardId, baseCommit: source.baseCommit,
      ...source.canOffer === true && { canOffer: true as const } };
  }
  return { kind, commit: item.commit as string | null, revision: Number(item.revision), canManage: item.canManage,
    ...correctionSource && { correctionSource },
    ...(corrected && { corrected: true as const }), ...(item.repositoryRequired === true && { repositoryRequired: true }) };
}

/** An authenticated coordinator response, distinct from an unavailable transport. */
const levelsUnsupported = 'This team host does not know sub-boards.';
export class TeamRemoteAccessDeniedError extends Error {
  constructor(readonly status: 401 | 403) {
    super(status === 401 ? 'Team access was revoked or is unavailable.'
      : 'Team action is not permitted for this project.');
    this.name = 'TeamRemoteAccessDeniedError';
  }
}

/** How a run of a member ended. A request to stop belongs to it: such a run was stopped and did not fail. */
export interface EndedMemberRun {
  runId: string; actorId: string; actorName: string; state: 'succeeded' | 'failed'; updatedAt: string; exitCode: number | null; stopRequestedAt?: string | null;
}
export interface CollaborativeTeamBoard extends Omit<TeamBoardSnapshot, 'cards' | 'columns'> {
  columns: TeamBoardColumn[];
  supportsColumnSettings?: boolean;
  columnOrderRevision?: string;
  supportsColumnPlan?: boolean;
  supportsLabels?: boolean;
  /** Labels shared with the project. */
  labels?: TeamLabel[];
  supportsCardDetails?: boolean;
  supportsBoardChanges?: boolean;
  supportsCardAgents?: boolean;
  supportsCardBases?: boolean;
  /** A hosted project keeps its rules and the files its cards name on the team server. */
  supportsAgentContext?: boolean;
  /** Cards finished by hand can release the next one here. */
  supportsCardReleases?: boolean;
  /** Connected repositories decide where runs start. A card can only give up an own base there. */
  repositoryBases?: boolean;
  supportsPhaseRules?: boolean;
  /** No device runs the columns, so the team names their agent. */
  teamColumnAgents?: boolean;
  supportsTableEdits?: boolean;
  supportsCardArchive?: boolean;
  pendingArchiveRequests?: boolean;
  supportsCardTrash?: boolean;
  supportsDescriptionReview?: boolean;
  pendingTrashRequests?: boolean;
  supportsWorkflowPlans?: boolean;
  supportsExternalWorkflowGates?: boolean;
  supportsRunSupplements?: boolean;
  supportsReviewTasks?: boolean;
  cards: Array<TeamBoardSnapshot['cards'][number] & { revision: number; assigneeMemberId: string | null;
    archiveStamp?: string;
    labels?: string[];
    coordination?: TeamCoordinationLink; runGate?: TeamRunGate; workflowStep?: StepRef; workflowBound?: boolean;
    supplement?: SupplementLink;
    reviewSource?: ReviewSource;
    /** The agent fixed for this card. Without it the card follows its column. */
    agent?: TeamCardAgent;
    /** The commit later runs of this card start from. Without it the base of the project applies. */
    base?: TeamCardBase;
    /** Where the card stands with the rules of its column. */
    phase?: TeamCardPhase;
    plannedDueDate: string | null; completedAt: string | null;
    memberRun: { runId: string; actorId: string; actorName: string; agent?: TeamAgentSetting; baseBranch?: string; readOnly?: true;
      state: 'reserved' | 'dispatching' | 'running'; updatedAt: string; stopRequestedAt: string | null } | null;
    /** How the last run of this card ended. Older team servers only name the latest runs of the whole project. */
    lastMemberRun?: EndedMemberRun;
    /** The newest result a member handed over for this card. Only a cloud project names it. */
    lastResult?: CardResult;
    /** Only for the focused card of a reader who asks for all results: its result is in the project and still is all the card asks for. */
    settled?: boolean }>;
  /** Only for a reader who asks for all results: what came into the project, also from cards the board does not show. */
  adoptedResults?: AdoptedResult[];
  recentMemberRuns: Array<EndedMemberRun & { cardId: string }>;
}

export interface TeamProjectMember {
  id: string;
  profileRevision?: number;
  hasProfilePicture?: boolean;
  displayName: string;
  role: TeamRole;
  planningOnly?: true;
  codePaused?: true;
  roleRevision: number;
  projectAccess: 'read' | 'edit';
  canEditDraft: boolean;
  canManageTask: boolean;
  canStartAgent: boolean;
  canShareResult?: boolean;
  /** Only the owner and the member themselves. */
  agentRequest?: TeamAgentRequest;
  /** Missing on a server that does not know providers. Empty: nothing is known, or the member hides it. */
  providers?: MemberProvider[];
  /** Only in the own row: the member hides the providers from the team. */
  providersHidden?: true;
  /** Only a service that confirms accounts sends it, and only to the owner and to this person. */
  github?: MemberGithub;
  /** Code rights depend on a confirmed account from this date on, and none is confirmed yet. Same readers. */
  githubDue?: string;
  colorKey?: TeamMemberColor;
  colorRevision?: number;
  lastCardChangeAt?: string | null;
  lastCardChangeCard?: { id: string; title: string } | null;
}

export type TeamDraftStreamEvent =
  | { type: 'presence'; members: Array<{ memberId: string; displayName: string; editing?: true }> }
  | { type: 'draft' | 'card'; revision: number };

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

/** Only says who moved a box. Without it, or with something unknown in it, the new state still counts. */
function whiteboardMove(value: unknown): TeamWhiteboardMove | null {
  const { nodeId, memberId, displayName, x, y } = record(value) ?? {};
  return typeof nodeId === 'string' && UUID.test(nodeId) && typeof memberId === 'string' && UUID.test(memberId) &&
    typeof displayName === 'string' && !!displayName.trim() && displayName.length <= 200 && Number.isFinite(x) && Number.isFinite(y)
    ? { nodeId, memberId, displayName, x: x as number, y: y as number } : null;
}

const invalidCoordination = 'Ungültige Team-Absprache.';
const MAX_COORDINATION_RESPONSE = 64 * 1024;
const coordinationId = (id: unknown): id is string => typeof id === 'string' && UUID.test(id);
type PlanningScope = { workspaceId: string; expectedMemberId: string; projectId: string };
function projectPlanningPath(scope: PlanningScope) {
  if (![scope.workspaceId, scope.expectedMemberId, scope.projectId].every(coordinationId)) throw Error(TEAM_ORDER_INVALID);
  return '/v1/projects/' + scope.projectId + '/project-planning';
}

function checkedPlanningInventory(value: unknown, command: PlanningChange): PlanningInventory {
  const data = record(value);
  const excluded = record(data?.excluded);
  const ideas = command.source === 'ideas';
  const creating = ideas && command.action === 'apply';
  const placed = creating && !!command.place;
  const sorting = command.action === 'read' && !!command.sorting, whole = command.action === 'read' && !!command.whole;
  const limit = whole ? data?.textLimit : planningExcerptLimit;
  if (!data || Object.keys(data).length !== 5 + Number(ideas) + Number(creating) + Number(placed) + Number(sorting) + Number(whole) ||
      typeof limit !== 'number' || !Number.isInteger(limit) || limit < planningExcerptLimit || limit > planningTextLimit || !planningDigest(data.digest) ||
      typeof data.canPlan !== 'boolean' || typeof data.canApply !== 'boolean' ||
      (data.canPlan && !data.canApply && !(command.action === 'read' && ideas && command.taskDraft)) ||
      !excluded || Object.keys(excluded).length !== 3 ||
      ![excluded.archived, excluded.completed, excluded.locked].every(n => typeof n === 'number' && Number.isSafeInteger(n) && n >= 0) ||
      !Array.isArray(data.cards) || data.cards.length > PLANNING_LIMIT) throw Error(TEAM_ORDER_INVALID);
  if (ideas || sorting) {
    if ((creating && data.created !== command.edits.length) ||
        (placed && (!Array.isArray(data.cardIds) || data.cardIds.length !== data.created || !data.cardIds.every(coordinationId) ||
          new Set(data.cardIds).size !== data.created))) throw Error(TEAM_ORDER_INVALID);
    for (const [columns, described] of [...(ideas ? [[data.ideaColumns, false]] : []), ...(sorting ? [[data.boardColumns, true]] : [])]) {
      const targets = new Set<string>();
      if (!Array.isArray(columns) || columns.length > PLANNING_LIMIT) throw Error(TEAM_ORDER_INVALID);
      for (const raw of columns) {
        const col = record(raw);
        const purpose = !!(described && col && 'purpose' in col);
        if (!col || Object.keys(col).length !== 2 + Number(purpose) || !coordinationId(col.id) || targets.has(col.id) ||
            !validPlanningText(col.name, 200, true) || purpose && !(col.purpose && validColumnPurpose(col.purpose))) throw Error(TEAM_ORDER_INVALID);
        targets.add(col.id);
      }
    }
  }
  const ids = new Set<string>();
  for (const raw of data.cards) {
    const card = record(raw);
    const details = command.action === 'read' && command.includeDescriptions;
    const excerpt = !!(details && card && 'description' in card);
    const limited = !!(details && card && 'descriptionTruncated' in card);
    const area = !!(sorting && !ideas && card && 'area' in card);
    if (!card || Object.keys(card).length !== 6 + Number(excerpt) + Number(limited) + Number(area) + Number(whole) ||
        (whole && !(typeof card.size === 'number' && Number.isInteger(card.size) && card.size >= 0 && card.size <= 3 * limit)) ||
        (area && !validPlanningText(card.area, 200, true)) ||
        (excerpt && (typeof card.description !== 'string' || card.description.length > limit ||
          whole && Buffer.byteLength(card.description) > (card.size as number) ||
          /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(card.description))) ||
        (limited && card.descriptionTruncated !== true) || !coordinationId(card.id) || ids.has(card.id) ||
        (ideas ? card.columnId !== 'ideas' : !coordinationId(card.columnId)) || !validPlanningText(card.column, 200, true) ||
        !validPlanningText(card.title, 200, true) || typeof card.priority !== 'string' || !PRIORITIES.includes(card.priority) ||
        !Array.isArray(card.after) || card.after.length > 8 || !card.after.every(coordinationId) ||
        card.after.includes(card.id) || new Set(card.after).size !== card.after.length) throw Error(TEAM_ORDER_INVALID);
    ids.add(card.id);
  }
  return value as PlanningInventory;
}
const coordinationTime = (date: unknown): date is string => typeof date === 'string' && date.length <= 40 &&
  Number.isFinite(Date.parse(date)) && new Date(date).toISOString() === date;
function coordinationText(text: unknown, limit: number): string {
  try { return checkedCoordinationText(text, limit); }
  catch (error) {
    if (error instanceof Error && error.message === 'Team coordination contains sensitive content.')
      throw new Error('Entferne vertrauliche Angaben vor dem Teilen.');
    throw new Error(invalidCoordination);
  }
}
const coordinationKind = (kind: unknown): kind is TeamCoordinationMessage['kind'] =>
  kind === 'question' || kind === 'answer' || kind === 'note';

function coordinationPath(input: TeamCoordinationTarget): string {
  if (!input || ![input.workspaceId, input.projectId, input.cardId].every(coordinationId)) throw new Error(invalidCoordination);
  return '/v1/projects/' + input.projectId + '/cards/' + input.cardId + '/coordination';
}

function coordinationRunBody(input: TeamRunCoordinationTarget) {
  if (![input.groupId, input.runId, input.deviceId].every(coordinationId) ||
    !Number.isSafeInteger(input.revision) || input.revision < 1) throw new Error(invalidCoordination);
  return { groupId: input.groupId, revision: input.revision, runId: input.runId, deviceId: input.deviceId };
}

/** Project an untrusted reply into the public card view. Never forward arbitrary coordinator fields to IPC or a worker. */
function checkedCoordination(value: unknown, target: TeamCoordinationTarget): TeamCoordinationSnapshot {
  const result = record(value);
  if (!result || result.workspaceId !== target.workspaceId || result.projectId !== target.projectId ||
    result.cardId !== target.cardId || typeof result.canManage !== 'boolean' ||
    (result.locked !== undefined && typeof result.locked !== 'boolean')) throw new Error(invalidCoordination);
  const scope = { workspaceId: target.workspaceId, projectId: target.projectId, cardId: target.cardId,
    canManage: result.canManage, ...(result.locked === undefined ? {} : { locked: result.locked }) };
  if (result.group === null) return { ...scope, group: null };
  const group = record(result.group);
  if (!group || !coordinationId(group.id) || !Number.isSafeInteger(group.revision) || Number(group.revision) < 1 ||
    !coordinationTime(group.updatedAt) ||
    typeof group.stale !== 'boolean' || !Array.isArray(group.cards) || group.cards.length < 2 ||
    group.cards.length > TEAM_CARD_LIMIT || !Array.isArray(group.messages) || group.messages.length > TEAM_HISTORY_LIMIT)
    throw new Error(invalidCoordination);
  const cardIds = new Set<string>();
  const cards = group.cards.map((entry: unknown) => {
    const card = record(entry);
    if (!card || !coordinationId(card.id) || cardIds.has(card.id) ||
      (card.revision !== undefined && (!Number.isSafeInteger(card.revision) || Number(card.revision) < 0)) ||
      typeof card.active !== 'boolean' || typeof card.changed !== 'boolean') throw new Error(invalidCoordination);
    cardIds.add(card.id);
    return { id: card.id, title: sharedTeamTitle(coordinationText(card.title, 160)), active: card.active, changed: card.changed,
      ...(card.revision === undefined ? {} : { revision: Number(card.revision) }) };
  });
  if (!cardIds.has(target.cardId) || (!group.stale && cards.some((card) => card.changed || !card.active)))
    throw new Error(invalidCoordination);
  const messageIds = new Set<string>();
  const pending = new Map<string, string>();
  const messages = group.messages.map((entry: unknown): TeamCoordinationMessage => {
    const message = record(entry);
    if (!message || !coordinationId(message.id) || messageIds.has(message.id) || !coordinationId(message.runId) ||
      !coordinationId(message.cardId) || !cardIds.has(message.cardId) || !coordinationKind(message.kind) ||
      !coordinationTime(message.createdAt)) throw new Error(invalidCoordination);
    const replyTo = message.replyTo;
    const fetchedAt = message.fetchedAt;
    if (message.askingRunEnded !== undefined && (message.kind !== 'question' || typeof message.askingRunEnded !== 'boolean'))
      throw new Error(invalidCoordination);
    if (fetchedAt !== undefined && (message.kind !== 'answer' || (fetchedAt !== null && !coordinationTime(fetchedAt))))
      throw new Error(invalidCoordination);
    if (message.kind === 'answer') {
      if (!coordinationId(replyTo)) throw new Error(invalidCoordination);
      const peer = pending.get(replyTo);
      if (!peer || peer === message.cardId) throw new Error(invalidCoordination);
      pending.delete(replyTo);
    } else {
      if (replyTo !== null) throw new Error(invalidCoordination);
      if (message.kind === 'question') pending.set(message.id, message.cardId);
    }
    messageIds.add(message.id);
    return { id: message.id, cardId: message.cardId, runId: message.runId, text: coordinationText(message.text, TEAM_MESSAGE_LIMIT),
      createdAt: message.createdAt, kind: message.kind, replyTo, ...(fetchedAt === undefined ? {} : { fetchedAt }),
      ...(message.askingRunEnded ? { askingRunEnded: true } : {}) };
  });
  const check = group.check;
  if (check !== undefined && (cards.length !== 2 || !validManagerCheck(check, cards.map((c) => c.id))))
    throw new Error(invalidCoordination);
  return { ...scope, group: { ...(check ? { check } : {}), id: group.id, revision: Number(group.revision), agreement: coordinationText(group.agreement, TEAM_AGREEMENT_LIMIT),
    updatedAt: group.updatedAt, stale: group.stale, cards, messages } };
}

function checkedCalendarEvent(value: unknown, projectId: string): TeamCalendarEvent {
  const item = record(value);
  if (!item || !UUID.test(String(item.id)) || item.projectId !== projectId ||
    (item.managerLeadMinutes !== undefined && !validReminderLead(item.managerLeadMinutes)) ||
    !['meeting', 'review'].includes(String(item.kind)) ||
    typeof item.title !== 'string' || !item.title || item.title.length > 160 ||
    typeof item.agenda !== 'string' || item.agenda.length > 4_000 ||
    typeof item.timeZone !== 'string' || item.timeZone.length > 80 ||
    ![item.startsAt, item.endsAt, item.createdAt, item.updatedAt].every((date) =>
      typeof date === 'string' && Number.isFinite(Date.parse(date))) ||
    !Array.isArray(item.participantIds) || item.participantIds.length > 20 ||
    item.participantIds.some((id: unknown) => typeof id !== 'string' || !UUID.test(id)) ||
    (item.cardId !== null && !UUID.test(String(item.cardId))) ||
    !Number.isSafeInteger(item.revision) || Number(item.revision) < 1 ||
    (item.cancelledAt !== null && (typeof item.cancelledAt !== 'string' ||
      !Number.isFinite(Date.parse(item.cancelledAt)))) ||
    !UUID.test(String(item.createdBy))) throw new Error('Coordinator returned an invalid team calendar event.');
  return item as unknown as TeamCalendarEvent;
}

function checkedTeamPlanRequest(value: unknown, projectId: string): TeamPlanRequest {
  const item = record(value);
  if (!item || item.projectId !== projectId ||
    ['id', 'requestMutationId', 'nodeId', 'targetColumnId', 'requesterId'].some((key) => !UUID.test(String(item[key]))) ||
    !Number.isSafeInteger(item.sourceRevision) || !['pending', 'approved', 'rejected'].includes(String(item.status)) ||
    typeof item.title !== 'string' || item.title.length > 200 ||
    typeof item.description !== 'string' || item.description.length > 2000 ||
    typeof item.requesterName !== 'string' || item.requesterName.length > 200 ||
    typeof item.createdAt !== 'string' || item.createdAt.length > 40 ||
    (item.decidedById !== null && !UUID.test(String(item.decidedById))) ||
    (item.decidedByName !== null && (typeof item.decidedByName !== 'string' || item.decidedByName.length > 200)) ||
    (item.decidedAt !== null && (typeof item.decidedAt !== 'string' || item.decidedAt.length > 40)) ||
    (item.reason !== null && (typeof item.reason !== 'string' || item.reason.length > 1000)) ||
    (item.cardId !== null && !UUID.test(String(item.cardId))) ||
    (item.existingCardId != null && !UUID.test(String(item.existingCardId))) ||
    (item.previewToken !== undefined && !SHA256.test(String(item.previewToken))) ||
    (item.existingCardId != null && item.previewToken === undefined))
    throw new Error('Coordinator returned an invalid team plan request.');
  return { ...item, existingCardId: item.existingCardId ?? null } as unknown as TeamPlanRequest;
}

function checkedPromotionPreview(value: unknown, input: { projectId: string; nodeId: string;
  targetColumnId: string; existingCardId?: string | null }): TeamWhiteboardPromotionPreview {
  const item = record(value);
  if (!item || item.projectId !== input.projectId || item.nodeId !== input.nodeId ||
    item.targetColumnId !== input.targetColumnId || !Number.isSafeInteger(item.sourceRevision) ||
    Number(item.sourceRevision) < 0 || !['create', 'link'].includes(String(item.mode)) ||
    item.cardId !== (input.existingCardId ?? null) ||
    typeof item.title !== 'string' || item.title.length > 200 ||
    typeof item.description !== 'string' || item.description.length > 2000 ||
    typeof item.cardTitle !== 'string' || !item.cardTitle.trim() || item.cardTitle.length > 200 ||
    Object.hasOwn(item, 'cardDescription') ||
    typeof item.columnName !== 'string' || !item.columnName.trim() || item.columnName.length > 200 ||
    typeof item.archived !== 'boolean' ||
    (item.mode === 'create' && item.cardId !== null) ||
    (item.mode === 'link' && !UUID.test(String(item.cardId))) ||
    typeof item.previewToken !== 'string' || !SHA256.test(item.previewToken))
    throw new Error('Coordinator returned an invalid Whiteboard promotion preview.');
  return item as unknown as TeamWhiteboardPromotionPreview;
}

function checkedPlanBundleInput(input: TeamPlanBundleInput): void {
  if (!input || ['sourceNodeId', 'targetNodeId', 'edgeId', 'sourceColumnId', 'targetColumnId']
    .some((key) => !UUID.test(String(input[key as keyof TeamPlanBundleInput]))) ||
    ['sourceExistingCardId', 'targetExistingCardId'].some((key) =>
      input[key as keyof TeamPlanBundleInput] != null && !UUID.test(String(input[key as keyof TeamPlanBundleInput]))) ||
    (input.sourceExistingCardId && input.sourceExistingCardId === input.targetExistingCardId) ||
    ((input.sourceExistingCardId || input.targetExistingCardId) && input.dependency !== 'none') ||
    input.sourceNodeId === input.targetNodeId ||
    !['none', 'source-before-target', 'target-before-source'].includes(input.dependency))
    throw new Error('Invalid team plan bundle.');
}

function checkedTeamPlanBundlePreview(value: unknown, projectId: string): TeamPlanBundlePreview {
  const item = record(value);
  const source = record(item?.source);
  const target = record(item?.target);
  const edge = record(item?.edge);
  if (!item || item.projectId !== projectId) throw new Error('Coordinator returned an invalid team plan bundle.');
  try { checkedPlanBundleInput(item as unknown as TeamPlanBundleInput); }
  catch { throw new Error('Coordinator returned an invalid team plan bundle.'); }
  if (!source || !target || !edge ||
    source.nodeId !== item.sourceNodeId || target.nodeId !== item.targetNodeId ||
    source.targetColumnId !== item.sourceColumnId || target.targetColumnId !== item.targetColumnId ||
    edge.id !== item.edgeId || edge.sourceId !== item.sourceNodeId || edge.targetId !== item.targetNodeId ||
    ![source.revision, target.revision, edge.revision].every((revision) =>
      Number.isSafeInteger(revision) && Number(revision) >= 0) ||
    [source.title, target.title].some((text) => typeof text !== 'string' || !text.trim() || text.length > 200) ||
    [source.description, target.description, edge.label].some((text) =>
      typeof text !== 'string' || text.length > 2_000) ||
    [source, target].some((part) => part.cardId !== undefined &&
      (!UUID.test(String(part.cardId)) || typeof part.cardTitle !== 'string' ||
        part.cardTitle.length > 200 || typeof part.columnName !== 'string' || part.columnName.length > 200)) ||
    (source.cardId ?? null) !== (item.sourceExistingCardId ?? null) ||
    (target.cardId ?? null) !== (item.targetExistingCardId ?? null) ||
    typeof item.previewToken !== 'string' || !SHA256.test(item.previewToken))
    throw new Error('Coordinator returned an invalid team plan bundle.');
  return item as unknown as TeamPlanBundlePreview;
}

function checkedTeamPlanBundleRequest(value: unknown, projectId: string): TeamPlanBundleRequest {
  const item = record(value);
  if (!item || item.projectId !== projectId ||
    !['id', 'requestMutationId', 'requesterId'].every((key) => UUID.test(String(item[key]))) ||
    !['pending', 'approved', 'rejected'].includes(String(item.status)) ||
    typeof item.requesterName !== 'string' || !item.requesterName.trim() || item.requesterName.length > 200 ||
    typeof item.createdAt !== 'string' || !Number.isFinite(Date.parse(item.createdAt)) ||
    (item.decidedById !== null && !UUID.test(String(item.decidedById))) ||
    (item.decidedByName !== null && (typeof item.decidedByName !== 'string' || item.decidedByName.length > 200)) ||
    (item.decidedAt !== null && (typeof item.decidedAt !== 'string' || !Number.isFinite(Date.parse(item.decidedAt)))) ||
    (item.reason !== null && (typeof item.reason !== 'string' || item.reason.length > 1_000)) ||
    (item.sourceCardId !== null && !UUID.test(String(item.sourceCardId))) ||
    (item.targetCardId !== null && !UUID.test(String(item.targetCardId))) ||
    (item.status === 'approved' && (!item.sourceCardId || !item.targetCardId)))
    throw new Error('Coordinator returned an invalid team plan bundle request.');
  checkedTeamPlanBundlePreview(item.preview, projectId);
  return item as unknown as TeamPlanBundleRequest;
}

function checkedTeamProjectMessage(value: unknown, projectId: string): TeamProjectMessage {
  const item = record(value);
  if (!item || item.projectId !== projectId ||
    ['id', 'mutationId', 'authorId'].some((key) => !UUID.test(String(item[key]))) ||
    typeof item.authorName !== 'string' || !item.authorName.trim() || item.authorName.length > 80 ||
    typeof item.body !== 'string' || !item.body.trim() || item.body.length > 2_000 ||
    (item.decides !== undefined && typeof item.decides !== 'boolean') ||
    (item.managerQuestionId !== undefined && (typeof item.managerQuestionId !== 'string' ||
      !UUID.test(item.managerQuestionId) || item.managerQuestionId === item.id || markedForOwner(item.body))) ||
    (item.managerAnswerId !== undefined && (!isManagerQuestion(item.body) || (item.managerAnswerId !== null &&
      (typeof item.managerAnswerId !== 'string' || !UUID.test(item.managerAnswerId) || item.managerAnswerId === item.id)))) ||
    (item.usesDescriptions === undefined ? item.protectedBody !== undefined
      : item.usesDescriptions !== true || (item.protectedBody !== undefined && (typeof item.protectedBody !== 'string' ||
        !item.protectedBody.trim() || item.protectedBody.length > 2_000 || markedForOwner(item.protectedBody)))) ||
    (item.topicCardId != null && !UUID.test(String(item.topicCardId))) ||
    typeof item.createdAt !== 'string' || !Number.isFinite(Date.parse(item.createdAt)) ||
    new Date(item.createdAt).toISOString() !== item.createdAt)
    throw new Error('Coordinator returned an invalid team project message.');
  return { ...item, topicCardId: item.topicCardId ?? null } as unknown as TeamProjectMessage;
}

function checkedTeamManagerReply(value: unknown, projectId: string): TeamManagerReply {
  const item = record(value);
  const validDate = (date: unknown) => typeof date === 'string' && Number.isFinite(Date.parse(date)) &&
    new Date(date).toISOString() === date;
  if (!item || item.projectId !== projectId ||
    ['id', 'mutationId', 'sourceMessageId', 'agentId'].some((key) => !UUID.test(String(item[key]))) ||
    !validDate(item.sourceCreatedAt) || !validDate(item.createdAt) ||
    (item.topicCardId !== null && !UUID.test(String(item.topicCardId))) ||
    typeof item.question !== 'string' || !item.question.trim() || item.question.length > 600 ||
    typeof item.body !== 'string' || !item.body.trim() || item.body.length > 2_000 ||
    typeof item.agentName !== 'string' || !item.agentName.trim() || item.agentName.length > 120 ||
    !Array.isArray(item.citedMessageIds) || item.citedMessageIds.length < 1 || item.citedMessageIds.length > 8 ||
    item.citedMessageIds.some((id) => !UUID.test(String(id))) ||
    !item.citedMessageIds.includes(item.sourceMessageId) ||
    new Set(item.citedMessageIds).size !== item.citedMessageIds.length ||
    (item.citedCards !== undefined && (!Array.isArray(item.citedCards) || item.citedCards.length > 8 ||
      item.citedCards.some((card) => { const source = record(card); return !source || !UUID.test(String(source.id)) ||
        typeof source.title !== 'string' || !source.title.trim() || source.title.length > 160 ||
        typeof source.column !== 'string' || !source.column.trim() || source.column.length > 160 ||
        (source.quote !== undefined && (typeof source.quote !== 'string' || !source.quote.trim() || source.quote.length > 240)) ||
        !validDate(source.updatedAt); }) ||
      new Set(item.citedCards.map((card) => record(card)?.id)).size !== item.citedCards.length)) ||
    [item.usesDescriptions, item.restricted].some(flag => flag !== undefined && flag !== true) ||
    (item.restricted && (!item.usesDescriptions || item.change || item.sketch !== undefined || (item.citedCards as unknown[] | undefined)?.length)))
    throw new Error('Coordinator returned an invalid manager reply.');
  if (item.change !== undefined) checkedManagerChange(item.change);
  if (item.sketch === undefined) return item as unknown as TeamManagerReply;
  const sketch = openSketch(item.sketch);
  if (!sketch?.title) throw new Error('Coordinator returned an invalid manager reply.');
  return { ...item, sketch } as unknown as TeamManagerReply;
}

export function checkedTeamManagerReplySource(value: unknown, input: { projectId: string;
  replyId: string; messageId: string; topicCardId: string | null }): TeamManagerReplySource {
  const item = record(value);
  if (!item || item.replyId !== input.replyId) throw new Error('Coordinator returned an unrelated manager source.');
  const message = checkedTeamProjectMessage(item.message, input.projectId);
  if (message.id !== input.messageId || message.topicCardId !== input.topicCardId ||
    message.body.startsWith(TEAM_WHITEBOARD_AI_MESSAGE_PREFIX))
    throw new Error('Coordinator returned an unrelated manager source.');
  return { replyId: input.replyId, message };
}

function checkedTeamTopicMutes(value: unknown): Array<string | null> {
  const item = record(value);
  if (!item || !Array.isArray(item.mutedTopics) || item.mutedTopics.length > 500 ||
    item.mutedTopics.some((cardId: unknown) => cardId !== null &&
      (typeof cardId !== 'string' || !UUID.test(cardId))))
    throw new Error('Coordinator returned invalid muted team topics.');
  const keys = item.mutedTopics.map((cardId: string | null) => cardId ?? 'general');
  if (new Set(keys).size !== keys.length) throw new Error('Coordinator returned duplicate muted team topics.');
  return item.mutedTopics as Array<string | null>;
}

function checkedMemberTransferManifest(value: unknown): MemberTransferManifest {
  const item = record(value);
  const keys = ['baseCommit', 'bundleBytes', 'bundleSha256', 'cardId', 'changedPaths',
    'createdAt', 'deviceId', 'headCommit', 'memberId', 'projectId', 'protocolVersion',
    'runId', 'transferId', 'workspaceId'];
  if (!item || JSON.stringify(Object.keys(item).sort()) !== JSON.stringify(keys.sort()) ||
    item.protocolVersion !== 1 ||
    ['transferId', 'workspaceId', 'projectId', 'cardId', 'runId', 'memberId', 'deviceId']
      .some((key) => typeof item[key] !== 'string' || !UUID.test(item[key] as string)) ||
    typeof item.baseCommit !== 'string' || !COMMIT.test(item.baseCommit) ||
    typeof item.headCommit !== 'string' || !COMMIT.test(item.headCommit) ||
    item.baseCommit.length !== item.headCommit.length || item.baseCommit.toLowerCase() === item.headCommit.toLowerCase() ||
    !Number.isSafeInteger(item.bundleBytes) || Number(item.bundleBytes) < 1 || Number(item.bundleBytes) > MAX_MEMBER_BUNDLE ||
    typeof item.bundleSha256 !== 'string' || !SHA256.test(item.bundleSha256) ||
    !Array.isArray(item.changedPaths) || item.changedPaths.length < 1 || item.changedPaths.length > 100 ||
    item.changedPaths.some((path: unknown) => typeof path !== 'string' || !path || path.length > 300 ||
      path.startsWith('/') || path.startsWith('\\') || /^[a-z]:/i.test(path) ||
      /[\\\x00-\x1f\x7f\ufffd]/.test(path) ||
      path.split('/').some((part) => !part || part === '.' || part === '..')) ||
    typeof item.createdAt !== 'string' || !Number.isFinite(Date.parse(item.createdAt)) ||
    new Date(item.createdAt).toISOString() !== item.createdAt) {
    throw new Error('Invalid member result transfer manifest.');
  }
  return item as unknown as MemberTransferManifest;
}

function checkedMemberTransferReceipt(value: unknown): MemberTransferReceipt {
  const item = record(value);
  if (!item || item.state !== 'quarantined' || typeof item.receivedAt !== 'string' ||
    !Number.isFinite(Date.parse(item.receivedAt)) || !item.manifest) {
    throw new Error('Coordinator returned an invalid member result receipt.');
  }
  return { manifest: checkedMemberTransferManifest(item.manifest), state: 'quarantined',
    receivedAt: item.receivedAt };
}

function sameMemberTransfer(left: MemberTransferManifest, right: MemberTransferManifest): boolean {
  return left.protocolVersion === right.protocolVersion && left.transferId === right.transferId &&
    left.workspaceId === right.workspaceId && left.projectId === right.projectId &&
    left.cardId === right.cardId && left.runId === right.runId && left.memberId === right.memberId &&
    left.deviceId === right.deviceId && left.baseCommit === right.baseCommit &&
    left.headCommit === right.headCommit && left.bundleBytes === right.bundleBytes &&
    left.bundleSha256 === right.bundleSha256 && left.createdAt === right.createdAt &&
    left.changedPaths.length === right.changedPaths.length &&
    left.changedPaths.every((path, index) => path === right.changedPaths[index]);
}

const validCondition = (value: unknown): value is boolean | undefined => value === undefined || typeof value === 'boolean';

/** Why a member has no code rights. Older coordinators send neither mark. */
function codeMarks(item: Record<string, unknown>): Pick<TeamMember, 'planningOnly' | 'codePaused'> | null {
  const { planningOnly, codePaused } = item;
  if ((planningOnly !== undefined && planningOnly !== true) || (codePaused !== undefined && codePaused !== true) ||
    (planningOnly && (codePaused || item.role !== 'developer')) ||
    ((planningOnly || codePaused) && (item.canStartAgent === true || item.canShareResult === true))) return null;
  return { ...(planningOnly && { planningOnly }), ...(codePaused && { codePaused }) };
}

/** Until when a member can still confirm a GitHub account without losing code rights. */
function dueMark({ githubDue }: Record<string, unknown>): { githubDue?: string } {
  if (githubDue === undefined) return {};
  if (!validInstant(githubDue)) throw new Error('Coordinator returned an invalid team member.');
  return { githubDue };
}

function checkedMember(value: unknown): TeamMember {
  const item = record(value);
  const marks = item && codeMarks(item);
  if (!item || typeof item.id !== 'string' || !UUID.test(item.id) ||
    typeof item.workspaceId !== 'string' || !UUID.test(item.workspaceId) ||
    typeof item.displayName !== 'string' || !item.displayName.trim() || item.displayName.length > 80 ||
    typeof item.role !== 'string' || !ROLES.includes(item.role as TeamRole) || item.revokedAt !== null || !marks) {
    throw new Error('Coordinator returned an invalid team member.');
  }
  return { id: item.id, workspaceId: item.workspaceId, displayName: item.displayName,
    role: item.role as TeamRole, revokedAt: null, ...marks };
}

function checkedDraft(value: unknown, projectId: string, cardId: string): TeamCardDraft {
  const item = record(value);
  if (!item || item.projectId !== projectId || item.cardId !== cardId ||
    typeof item.revision !== 'number' || !Number.isSafeInteger(item.revision) || item.revision < 0 ||
    typeof item.update !== 'string' || item.update.length > 700_000 ||
    (item.update && Buffer.from(item.update, 'base64').toString('base64') !== item.update) ||
    (item.updatedAt !== null && (typeof item.updatedAt !== 'string' || Number.isNaN(Date.parse(item.updatedAt))))) {
    throw new Error('Coordinator returned an invalid card draft.');
  }
  return { projectId, cardId, revision: item.revision, update: item.update, updatedAt: item.updatedAt as string | null };
}

function endedMemberRun(run: Record<string, unknown> | null): EndedMemberRun {
  const time = (value: unknown): value is string => typeof value === 'string' && Number.isFinite(Date.parse(value));
  if (!run || typeof run.runId !== 'string' || !UUID.test(run.runId) || typeof run.actorId !== 'string' || !UUID.test(run.actorId) ||
    typeof run.actorName !== 'string' || !run.actorName.trim() || run.actorName.length > 80 ||
    (run.state !== 'succeeded' && run.state !== 'failed') || !time(run.updatedAt) || (run.stopRequestedAt != null && !time(run.stopRequestedAt)) ||
    (run.exitCode !== null && (typeof run.exitCode !== 'number' || !Number.isSafeInteger(run.exitCode) || run.exitCode < 0)))
    throw new Error('Coordinator returned an invalid team board.');
  return { runId: run.runId, actorId: run.actorId, actorName: run.actorName, state: run.state, updatedAt: run.updatedAt, exitCode: run.exitCode,
    ...(time(run.stopRequestedAt) && { stopRequestedAt: run.stopRequestedAt }) };
}

const resultDecision = (value: unknown): value is CardResult['decision'] => value === null || value === 'adopted' || value === 'declined';
function checkedCardResult(result: Record<string, unknown> | null): CardResult {
  if (!result || ![result.transferId, result.runId, result.memberId].every(id => typeof id === 'string' && UUID.test(id)) ||
    typeof result.receivedAt !== 'string' || !Number.isFinite(Date.parse(result.receivedAt)) || !resultDecision(result.decision)) throw new Error('Coordinator returned an invalid team board.');
  return { transferId: result.transferId as string, runId: result.runId as string, memberId: result.memberId as string, receivedAt: result.receivedAt, decision: result.decision,
    ...(result.outdated === true && !result.decision && { outdated: true as const }) };
}

export function checkedBoard(value: unknown, limit = MAX_TEAM_BOARD_CARDS): CollaborativeTeamBoard {
  const item = record(value);
  if (item && item.projectPauseState === undefined) {
    throw new Error('Dem Koordinator fehlt der Projektpausenstatus. Aktualisiere Branchloom auf beiden Geräten auf dieselbe aktuelle Version.');
  }
  if (!item || typeof item.projectName !== 'string' || item.projectName.length > 200 ||
    typeof item.observedAt !== 'string' || Number.isNaN(Date.parse(item.observedAt)) ||
    !['off', 'running', 'paused'].includes(String(item.queueState)) ||
    !['active', 'requested', 'paused'].includes(String(item.projectPauseState)) ||
    typeof item.truncated !== 'boolean' ||
    !Array.isArray(item.columns) || item.columns.length > 50 || !Array.isArray(item.cards) || item.cards.length > limit ||
    (item.totalCards !== undefined && (!Number.isSafeInteger(item.totalCards) || Number(item.totalCards) < item.cards.length)) ||
    !Array.isArray(item.recentMemberRuns) || item.recentMemberRuns.length > 5) {
    throw new Error('Coordinator returned an invalid team board.');
  }
  const agents = item.supportsCardAgents === true, bases = item.supportsCardBases === true, releases = item.supportsCardReleases === true;
  const phases = item.supportsPhaseRules === true && item.supportsColumnSettings === true;
  const columns = item.columns.map((raw) => {
    const column = record(raw);
    if (!column || typeof column.id !== 'string' || !UUID.test(column.id) ||
      typeof column.name !== 'string' || column.name.length > 200 ||
      (column.startsAgent !== undefined && typeof column.startsAgent !== 'boolean')) {
      throw new Error('Coordinator returned an invalid team board.');
    }
    const basic = { id: column.id, name: column.name, startsAgent: column.startsAgent === true };
    const agent = agents && column.agent !== undefined ? { agent: checkedTeamAgent(column.agent) } : {};
    if (item.supportsColumnSettings !== true) return { ...basic, ...agent };
    if (!validColumnRevision(column.revision) || !validColumnTint(column.tint))
      throw new Error('Coordinator returned an invalid team board.');
    if ((column.purpose !== undefined && !validColumnPurpose(column.purpose)))
      throw new Error('Coordinator returned an invalid team board.');
    return { ...basic, revision: column.revision, tint: column.tint, ...columnLook(column), ...agent,
      ...(phases && column.rules !== undefined ? { rules: checkedTeamRules(column.rules) } : {}) };
  });
  const columnIds = new Set(columns.map((column) => column.id));
  const archive = item.supportsCardArchive === true && item.cardArchiveVersion === ARCHIVE_VERSION;
  const trash = archive && item.supportsCardTrash === true && item.cardTrashVersion === TRASH_VERSION;
  const cards = item.cards.map((raw) => {
    const card = record(raw);
    // Older coordinators omit these optional planning fields. Missing means
    // unknown; malformed values still fail the authenticated board boundary.
    if (!card || typeof card.id !== 'string' || !UUID.test(card.id) || typeof card.columnId !== 'string' ||
      !columnIds.has(card.columnId) || typeof card.title !== 'string' || card.title.length > 200 ||
      typeof card.priority !== 'string' || !PRIORITIES.includes(card.priority) ||
      (card.planningArea != null && (typeof card.planningArea !== 'string' || card.planningArea.length > 80 || /[\x00-\x1f\x7f]/.test(card.planningArea))) ||
      (card.nextStep != null && (typeof card.nextStep !== 'string' || card.nextStep.length > 240 || /[\x00-\x1f\x7f]/.test(card.nextStep))) ||
      (card.plannedDueDate != null && (typeof card.plannedDueDate !== 'string' || !validCalendarDate(card.plannedDueDate))) ||
      (card.completedAt != null && (typeof card.completedAt !== 'string' || !Number.isFinite(Date.parse(card.completedAt)) ||
        new Date(card.completedAt).toISOString() !== card.completedAt)) ||
      (card.runningSince !== null && (typeof card.runningSince !== 'string' || Number.isNaN(Date.parse(card.runningSince)))) ||
      typeof card.revision !== 'number' || !Number.isSafeInteger(card.revision) || card.revision < 0 ||
      (archive && !validArchiveStamp(card.archiveStamp)) ||
      (card.workflowBound !== undefined && typeof card.workflowBound !== 'boolean') ||
      (card.workflowBound === false && card.workflowStep !== undefined) ||
      (card.settled !== undefined && typeof card.settled !== 'boolean') ||
      (card.assigneeMemberId !== null &&
        (typeof card.assigneeMemberId !== 'string' || !UUID.test(card.assigneeMemberId)))) {
      throw new Error('Coordinator returned an invalid team board.');
    }
    const link = record(card.coordination);
    if (card.coordination !== undefined && (!link || !coordinationId(link.id) ||
      typeof link.openQuestions !== 'number' || !Number.isSafeInteger(link.openQuestions)
      || (link.reportSharedAt !== undefined && (typeof link.reportSharedAt !== 'string' || link.reportSharedAt.length !== 24 ||
        !Number.isFinite(Date.parse(link.reportSharedAt)) || new Date(link.reportSharedAt).toISOString() !== link.reportSharedAt))
      || (link.askedHere !== undefined && (typeof link.askedHere !== 'number' || !Number.isSafeInteger(link.askedHere)
        || link.askedHere < 0 || link.askedHere > link.openQuestions))
      || link.openQuestions < 0 || link.openQuestions > TEAM_HISTORY_LIMIT / 2)) throw new Error('Coordinator returned an invalid team board.');
    const run = card.memberRun === undefined || card.memberRun === null ? null : record(card.memberRun);
    if (card.memberRun !== undefined && card.memberRun !== null && (!run ||
      typeof run.runId !== 'string' || !UUID.test(run.runId) ||
      typeof run.actorId !== 'string' || !UUID.test(run.actorId) ||
      typeof run.actorName !== 'string' || !run.actorName.trim() || run.actorName.length > 80 ||
      !['reserved', 'dispatching', 'running'].includes(String(run.state)) ||
      typeof run.updatedAt !== 'string' || !Number.isFinite(Date.parse(run.updatedAt)) ||
      (run.stopRequestedAt != null && (typeof run.stopRequestedAt !== 'string' || !Number.isFinite(Date.parse(run.stopRequestedAt)))))) {
      throw new Error('Coordinator returned an invalid team board.');
    }
    const labels = checkedTeamLabels(card.labels);
    return { id: card.id, columnId: card.columnId, title: card.title,
      ...(archive && validArchiveStamp(card.archiveStamp) ? { archiveStamp: card.archiveStamp } : {}),
      ...(labels ? { labels } : {}),
      ...(agents && card.agent !== undefined ? { agent: checkedCardAgent(card.agent) } : {}),
      ...(bases && card.base !== undefined ? { base: checkedCardBase(card.base) } : {}),
      ...(phases && card.phase !== undefined ? { phase: checkedCardPhase(card.phase) } : {}),
      ...(typeof card.workflowBound === 'boolean' ? { workflowBound: card.workflowBound } : {}),
      ...(card.workflowStep !== undefined ? { workflowStep: checkedStepRef(card.workflowStep) } : {}),
      ...(card.runGate !== undefined ? { runGate: releases && card.handFinished !== undefined
        ? gateWithHands(checkedTeamRunGate(card.runGate, card.id, item.supportsExternalWorkflowGates === true, card.overlappingInputs, card.withdrawnInputs), card.handFinished)
        : checkedTeamRunGate(card.runGate, card.id, item.supportsExternalWorkflowGates === true, card.overlappingInputs, card.withdrawnInputs) } : {}),
      ...(card.supplement !== undefined ? { supplement: checkedSupplementLink(card.supplement) } : {}),
      ...(item.supportsReviewTasks === true && card.reviewSource !== undefined ? { reviewSource: checkedReviewSource(card.reviewSource) } : {}),
      ...(link ? { coordination: { id: String(link.id), openQuestions: Number(link.openQuestions),
        ...(link.reportSharedAt ? { reportSharedAt: String(link.reportSharedAt) } : {}),
        ...(link.askedHere === undefined ? {} : { askedHere: Number(link.askedHere) }) } } : {}),
      priority: card.priority as TeamBoardSnapshot['cards'][number]['priority'],
      planningArea: card.planningArea as string | null ?? null, nextStep: card.nextStep as string | null ?? null,
      plannedDueDate: card.plannedDueDate as string | null ?? null,
      completedAt: card.completedAt as string | null ?? null,
      runningSince: card.runningSince as string | null, revision: card.revision,
      assigneeMemberId: card.assigneeMemberId as string | null,
      memberRun: run ? { runId: run.runId as string, actorId: run.actorId as string,
        actorName: run.actorName as string, state: run.state as 'reserved' | 'dispatching' | 'running',
        updatedAt: run.updatedAt as string, stopRequestedAt: run.stopRequestedAt as string | null ?? null,
        ...(run.agent !== undefined ? { agent: checkedTeamAgent(run.agent) } : {}),
        ...(validTeamBranch(run.baseBranch) ? { baseBranch: run.baseBranch } : {}), ...(run.readOnly === true ? { readOnly: true as const } : {}) } : null,
      ...(card.lastMemberRun != null ? { lastMemberRun: endedMemberRun(record(card.lastMemberRun)) } : {}),
      ...(card.lastResult != null ? { lastResult: checkedCardResult(record(card.lastResult)) } : {}),
      ...(typeof card.settled === 'boolean' ? { settled: card.settled } : {}) };
  });
  const recentMemberRuns = item.recentMemberRuns.map((raw) => {
    const run = record(raw);
    if (!run || typeof run.cardId !== 'string' || !cards.some((card) => card.id === run.cardId)) {
      throw new Error('Coordinator returned an invalid team board.');
    }
    return { ...endedMemberRun(run), cardId: run.cardId };
  });
  return { projectName: item.projectName, observedAt: item.observedAt, columns, cards,
    ...(item.supportsWorkflowPlans === true ? { supportsWorkflowPlans: true } : {}),
    ...(item.supportsExternalWorkflowGates === true ? { supportsExternalWorkflowGates: true } : {}),
    ...(item.supportsRunSupplements === true ? { supportsRunSupplements: true } : {}),
    ...(item.supportsReviewTasks === true ? { supportsReviewTasks: true } : {}),
    ...(item.supportsBoardChanges === true ? { supportsBoardChanges: true } : {}),
    ...(agents ? { supportsCardAgents: true } : {}), ...(bases ? { supportsCardBases: true } : {}),
    ...(releases ? { supportsCardReleases: true } : {}),
    ...(item.supportsAgentContext === true ? { supportsAgentContext: true } : {}),
    ...(item.repositoryBases === true ? { repositoryBases: true } : {}),
    ...(phases ? { supportsPhaseRules: true, ...(item.teamColumnAgents === true ? { teamColumnAgents: true } : {}) } : {}),
    ...(item.supportsColumnSettings === true ? { supportsColumnSettings: true } : {}),
    ...(validColumnOrder(item.columnOrderRevision) ? { columnOrderRevision: item.columnOrderRevision } : {}),
    ...(item.supportsColumnPlan === true && item.supportsColumnSettings === true && validColumnOrder(item.columnOrderRevision) ? { supportsColumnPlan: true } : {}),
    ...(item.supportsLabels === true ? { supportsLabels: true, labels: checkedTeamLabelList(item.labels) } : {}),
    ...(item.supportsCardDetails === true ? { supportsCardDetails: true } : {}),
    ...(item.supportsTableEdits === true ? { supportsTableEdits: true } : {}),
    ...(archive ? { supportsCardArchive: true } : {}),
    ...(archive && item.pendingArchiveRequests === true ? { pendingArchiveRequests: true } : {}),
    ...(trash ? { supportsCardTrash: true } : {}),
    ...(item.supportsDescriptionReview === true && item.descriptionReviewVersion === DESCRIPTION_VERSION ? { supportsDescriptionReview: true } : {}),
    ...(trash && item.pendingTrashRequests === true ? { pendingTrashRequests: true } : {}),
    queueState: item.queueState as TeamBoardSnapshot['queueState'],
    projectPauseState: item.projectPauseState as TeamBoardSnapshot['projectPauseState'],
    truncated: item.truncated, ...(item.totalCards !== undefined ? { totalCards: Number(item.totalCards) } : {}), recentMemberRuns,
    ...(item.adoptedResults !== undefined ? { adoptedResults: checkedAdoptedResults(item.adoptedResults) } : {}) };
}

function checkedAdoptedResults(value: unknown): AdoptedResult[] {
  const results = Array.isArray(value) && value.length <= MAX_ADOPTED_RESULTS ? value.map(record) : [null];
  if (!results.every(result => result && [result.cardId, result.transferId, result.runId].every(id => typeof id === 'string' && UUID.test(id))) ||
    new Set(results.map(result => result!.cardId)).size !== results.length) throw new Error('Coordinator returned an invalid team board.');
  return results.map(result => ({ cardId: String(result!.cardId), transferId: String(result!.transferId), runId: String(result!.runId) }));
}

function checkedCardAgent(value: unknown): TeamCardAgent {
  const item = record(value);
  const { by, at, hostReady, ...setting } = item ?? {};
  if (!item || typeof by !== 'string' || !UUID.test(by) || typeof at !== 'string' || !Number.isFinite(Date.parse(at))
    || (hostReady !== undefined && typeof hostReady !== 'boolean')) throw new Error('Coordinator returned an invalid team board.');
  return { ...checkedFixedAgent(setting), by, at, ...(hostReady !== undefined && { hostReady }) };
}

function checkedCardBase(value: unknown): TeamCardBase {
  const item = record(value);
  const { by, at, ...setting } = item ?? {};
  if (!item || typeof by !== 'string' || !UUID.test(by) || typeof at !== 'string' || !Number.isFinite(Date.parse(at))) throw new Error('Coordinator returned an invalid team board.');
  return { ...checkedTeamBase(setting), by, at };
}

/** Its own field, because older apps refuse a review move with anything else in it. */
function validPhaseMove(value: unknown, state: unknown, at: unknown, revision: number): boolean {
  if (value === undefined) return true;
  const { column, ...move } = record(value) ?? {};
  return typeof column === 'string' && !!column.trim() && column.length <= 80 && Object.keys(move).length === 2 && validReviewMove({ ...move, afterGroupCheck: false }, state, at, revision);
}

function validReviewMove(value: unknown, state: unknown, at: unknown, revision?: number): boolean {
  if (value === undefined) return true;
  const move = record(value);
  return state === 'succeeded' && !!move && Object.keys(move).length === 3 && typeof move.afterGroupCheck === 'boolean'
    && coordinationTime(move.movedAt) && typeof at === 'string' && Date.parse(move.movedAt) >= Date.parse(at)
    && Number.isSafeInteger(move.committedRevision) && Number(move.committedRevision) > 0
    && (revision === undefined || move.committedRevision === revision + 1);
}

export function checkedMemberRunEvents(value: unknown, afterSequence: number, projectId: string,
  beforeSequence = 0):
  { events: TeamMemberRunEvent[]; hasMore: boolean } {
  const item = record(value);
  if (!item || !Array.isArray(item.events) || item.events.length > 100 ||
    typeof item.hasMore !== 'boolean') throw new Error('Coordinator returned invalid member events.');
  let previous = afterSequence;
  const events = item.events.map((raw) => {
    const event = record(raw);
    if (!event || !Number.isSafeInteger(event.sequence) || typeof event.sequence !== 'number' ||
      event.sequence <= previous || (beforeSequence > 0 && event.sequence >= beforeSequence) ||
      event.projectId !== projectId ||
      ![event.cardId, event.runId, event.actorId].every((id) =>
        typeof id === 'string' && UUID.test(id)) ||
      typeof event.cardTitle !== 'string' || !event.cardTitle.trim() || event.cardTitle.length > 200 ||
      typeof event.actorName !== 'string' || !event.actorName.trim() || event.actorName.length > 80 ||
      !['reserved', 'dispatching', 'running', 'succeeded', 'failed', 'cancelled', 'expired',
        'stop_requested', 'owner_resolved'].includes(String(event.kind)) ||
      !validReviewMove(event.reviewMove, event.kind, event.occurredAt) ||
      typeof event.occurredAt !== 'string' || !Number.isFinite(Date.parse(event.occurredAt))) {
      throw new Error('Coordinator returned invalid member events.');
    }
    previous = event.sequence;
    return event as unknown as TeamMemberRunEvent;
  });
  return { events, hasMore: item.hasMore };
}

export function checkedTeamCardRunEvents(value: unknown, projectId: string, cardId: string,
  beforeSequence = 0, runId?: string): TeamCardRunEventPage {
  const page = record(value);
  const checked = checkedMemberRunEvents(value, 0, projectId);
  if (!page || typeof page.observedAt !== 'string' || !Number.isFinite(Date.parse(page.observedAt)) ||
    new Date(page.observedAt).toISOString() !== page.observedAt ||
    checked.events.some((event) => event.cardId !== cardId || (runId !== undefined && event.runId !== runId) ||
      new Date(event.occurredAt).toISOString() !== event.occurredAt ||
      (beforeSequence !== 0 && event.sequence >= beforeSequence)) ||
    (checked.hasMore && checked.events.length === 0))
    throw new Error('Coordinator returned invalid card run events.');
  if ((runId === undefined || beforeSequence > 0) &&
    (page.checkpoints !== undefined || page.checkpointsTruncated !== undefined))
    throw new Error('Coordinator returned unexpected card run checkpoints.');
  const checkpointPage = checkedMemberCheckpoints(page, page.observedAt, 30 * 24 * 60 * 60_000,
    projectId, cardId, runId);
  if (page.systemMessages === undefined) return { ...checked, observedAt: page.observedAt, ...checkpointPage };
  if (!Array.isArray(page.systemMessages) || page.systemMessages.length > checked.events.length)
    throw new Error('Coordinator returned invalid card run system messages.');
  const sources = new Map(checked.events.map((event) => [event.sequence, event]));
  let previous = 0;
  const systemMessages = page.systemMessages.map((raw) => {
    const item = record(raw);
    const source = item && typeof item.sourceSequence === 'number' ? sources.get(item.sourceSequence) : undefined;
    if (!item || !source || typeof item.sourceSequence !== 'number' ||
      !Number.isSafeInteger(item.sourceSequence) || item.sourceSequence <= previous ||
      typeof item.kind !== 'string' ||
      !Object.prototype.hasOwnProperty.call(TEAM_RUN_SYSTEM_MESSAGE_BODY, item.kind) ||
      item.kind !== source.kind || item.projectId !== projectId || item.cardId !== cardId ||
      item.cardTitle !== source.cardTitle || item.runId !== source.runId ||
      item.actorId !== source.actorId || item.actorName !== source.actorName ||
      item.createdAt !== source.occurredAt ||
      item.body !== TEAM_RUN_SYSTEM_MESSAGE_BODY[item.kind as keyof typeof TEAM_RUN_SYSTEM_MESSAGE_BODY])
      throw new Error('Coordinator returned invalid card run system messages.');
    previous = item.sourceSequence as number;
    return item as unknown as NonNullable<TeamCardRunEventPage['systemMessages']>[number];
  });
  return { ...checked, observedAt: page.observedAt, systemMessages, ...checkpointPage };
}

function checkedMemberCheckpoints(page: Record<string, unknown>, observedAt: string, maxAgeMs: number,
  projectId?: string, cardId?: string, runId?: string): Pick<TeamCardRunEventPage, 'checkpoints' | 'checkpointsTruncated'> {
  if (page.checkpoints === undefined && page.checkpointsTruncated === undefined) return {};
  if (!Array.isArray(page.checkpoints) || page.checkpoints.length > 100 ||
    typeof page.checkpointsTruncated !== 'boolean')
    throw new Error('Coordinator returned invalid member checkpoints.');
  const validTime = (time: unknown): time is string => typeof time === 'string' &&
    Number.isFinite(Date.parse(time)) && new Date(time).toISOString() === time;
  const seenSources = new Set<number>();
  let last: { reportedAt: string; sourceId: number } | null = null;
  const checkpoints = page.checkpoints.map((raw) => {
    const item = record(raw);
    if (!item || typeof item.sourceId !== 'number' || !Number.isSafeInteger(item.sourceId) || item.sourceId <= 0 ||
      (projectId !== undefined && item.projectId !== projectId) ||
      (cardId !== undefined && item.cardId !== cardId) || (runId !== undefined && item.runId !== runId) ||
      ![item.projectId, item.cardId, item.runId, item.actorId].every((id) => typeof id === 'string' && UUID.test(id)) ||
      typeof item.cardTitle !== 'string' || !item.cardTitle.trim() || item.cardTitle.length > 200 ||
      typeof item.actorName !== 'string' || !item.actorName.trim() || item.actorName.length > 80 ||
      !validTime(item.reportedAt) || item.reportedAt > observedAt ||
      Date.parse(observedAt) - Date.parse(item.reportedAt as string) > maxAgeMs || seenSources.has(item.sourceId) ||
      (last !== null && (last.reportedAt < item.reportedAt ||
        (last.reportedAt === item.reportedAt && last.sourceId <= item.sourceId))))
      throw new Error('Coordinator returned invalid member checkpoints.');
    seenSources.add(item.sourceId);
    last = { reportedAt: item.reportedAt as string, sourceId: item.sourceId };
    return item as unknown as TeamMemberRunCheckpoint;
  });
  return { checkpoints, checkpointsTruncated: page.checkpointsTruncated as boolean };
}

export function checkedTeamActiveMemberRunPage(value: unknown, projectId?: string): TeamActiveMemberRunPage {
  const page = record(value);
  const validTime = (time: unknown): time is string => typeof time === 'string' &&
    Number.isFinite(Date.parse(time)) && new Date(time).toISOString() === time;
  if (!page || !Array.isArray(page.runs) || page.runs.length > 50 ||
    typeof page.truncated !== 'boolean' || !validTime(page.observedAt))
    throw new Error('Coordinator returned invalid active member runs.');
  const seenRuns = new Set<string>();
  const seenCards = new Set<string>();
  let previous: { updatedAt: string; runId: string } | null = null;
  const runs = page.runs.map((value) => {
    const run = record(value);
    if (!run || ![run.runId, run.cardId, run.actorId].every((id) =>
      typeof id === 'string' && UUID.test(id)) ||
      typeof run.cardTitle !== 'string' || !run.cardTitle.trim() || run.cardTitle.length > 200 ||
      typeof run.actorName !== 'string' || !run.actorName.trim() || run.actorName.length > 80 ||
      !['reserved', 'dispatching', 'running'].includes(String(run.state)) ||
      !validTime(run.updatedAt) || (run.stopRequestedAt !== null && !validTime(run.stopRequestedAt)) ||
      seenRuns.has(String(run.runId)) || seenCards.has(String(run.cardId)) ||
      (previous !== null && (previous.updatedAt < run.updatedAt ||
        (previous.updatedAt === run.updatedAt && previous.runId <= String(run.runId)))))
      throw new Error('Coordinator returned invalid active member runs.');
    seenRuns.add(run.runId as string); seenCards.add(run.cardId as string);
    previous = { updatedAt: run.updatedAt, runId: run.runId as string };
    return run as unknown as TeamActiveMemberRunReport;
  });
  return { runs, truncated: page.truncated, observedAt: page.observedAt,
    ...checkedMemberCheckpoints(page, page.observedAt, 24 * 60 * 60_000, projectId) };
}

export function checkedTeamManagerSettings(value: unknown, workspaceId: string): TeamManagerSettings {
  const item = record(value);
  if (!item || item.workspaceId !== workspaceId ||
    (item.agentId !== null && (typeof item.agentId !== 'string' || !UUID.test(item.agentId))) ||
    (item.agentId === null && (item.agentName !== null || item.model !== null || item.effort !== null)) ||
    (item.agentKind !== undefined && (item.agentId === null || typeof item.agentKind !== 'string' ||
      !['codex', 'claude', 'gemini', 'antigravity', 'custom'].includes(item.agentKind))) ||
    (item.agentEnabled !== undefined && (item.agentId === null || typeof item.agentEnabled !== 'boolean')) ||
    [item.repliesSupported, item.descriptionsSupported].some(flag => flag !== undefined && typeof flag !== 'boolean') ||
    (item.agentName !== null && (typeof item.agentName !== 'string' ||
      !item.agentName.trim() || item.agentName.length > 80)) ||
    (item.model !== null && (typeof item.model !== 'string' || !item.model.trim() || item.model.length > 200)) ||
    (item.profileModel !== undefined && (item.agentId === null || (item.profileModel !== null &&
      (typeof item.profileModel !== 'string' || !item.profileModel.trim() || item.profileModel.length > 200)))) ||
    (item.effort !== null && !['low', 'medium', 'high', 'xhigh', 'max', 'ultra'].includes(String(item.effort))) ||
    !['attentive', 'balanced', 'quiet'].includes(String(item.initiative)) ||
    (item.memberQuestionsEnabled !== undefined && typeof item.memberQuestionsEnabled !== 'boolean') ||
    !Number.isSafeInteger(item.revision) || typeof item.revision !== 'number' || item.revision < 0 ||
    (item.updatedAt !== null && (typeof item.updatedAt !== 'string' ||
      !Number.isFinite(Date.parse(item.updatedAt)))))
    throw new Error('Coordinator returned invalid team manager settings.');
  return { ...item, memberQuestionsEnabled: item.memberQuestionsEnabled === true } as unknown as TeamManagerSettings;
}

function checkedPresence(value: unknown): TeamPresenceMember[] {
  const body = record(value);
  if (!Array.isArray(body?.members) || body.members.length > 100) throw new Error('Coordinator returned invalid team presence.');
  const ids = new Set<string>();
  return body.members.map((raw) => {
    const item = record(raw);
    if (!item || typeof item.memberId !== 'string' || !UUID.test(item.memberId) || ids.has(item.memberId) ||
      typeof item.displayName !== 'string' || !item.displayName.trim() || item.displayName.length > 80 ||
      !isTeamPresenceView(item.view) || (item.cardId !== undefined &&
        (item.view !== 'board' || typeof item.cardId !== 'string' || !UUID.test(item.cardId))) ||
      (item.editing !== undefined && (item.editing !== true || !item.cardId)) ||
      (item.visibleForMs !== undefined && (!Number.isSafeInteger(item.visibleForMs) || Number(item.visibleForMs) < 0 ||
        Number(item.visibleForMs) > 15_000)) ||
      (item.editingForMs !== undefined && (!item.editing || !Number.isSafeInteger(item.editingForMs) ||
        Number(item.editingForMs) < 0 || Number(item.editingForMs) > 10_000)) ||
      typeof item.observedAt !== 'string' || Number.isNaN(Date.parse(item.observedAt))) {
      throw new Error('Coordinator returned invalid team presence.');
    }
    ids.add(item.memberId);
    return { memberId: item.memberId, displayName: item.displayName, view: item.view,
      ...(item.cardId ? { cardId: item.cardId } : {}), ...(item.editing === true ? { editing: true as const } : {}),
      ...(typeof item.visibleForMs === 'number' ? { visibleForMs: item.visibleForMs } : {}),
      ...(typeof item.editingForMs === 'number' ? { editingForMs: item.editingForMs } : {}),
      observedAt: item.observedAt };
  });
}

function checkedReplaySource(value: unknown, run: TeamMemberRunSummary): NonNullable<TeamMemberRunSummary['replaySource']> {
  const source = record(value);
  if (!source || Object.keys(source).length !== 5 || source.state !== 'succeeded' || source.exitCode !== 0 ||
      typeof source.runId !== 'string' || !UUID.test(source.runId) || source.runId.toLowerCase() === run.id.toLowerCase() ||
      typeof source.baseCommit !== 'string' || !COMMIT.test(source.baseCommit) || /^0+$/.test(source.baseCommit) ||
      source.baseCommit.toLowerCase() === run.baseCommit.toLowerCase() || source.baseCommit.length !== run.baseCommit.length ||
      !['cancelled', 'expired', 'failed'].includes(run.state) || run.exitCode !== null || run.changedPaths.length ||
      run.codeHidden || run.stopRequestedAt || run.readOnly || run.baseBranch || !COMMIT.test(run.baseCommit) || /^0+$/.test(run.baseCommit))
    throw Error('Coordinator returned an invalid earlier contribution.');
  const changedPaths = checkedFinishedPaths(source.changedPaths);
  if (changedPaths.some(name => shareableTeamMemberPath(name) !== name)) throw Error('Invalid earlier contribution paths.');
  return { runId: source.runId, baseCommit: source.baseCommit, changedPaths, state: 'succeeded', exitCode: 0 };
}

function checkedMemberRun(value: unknown, projectId: string, includeBrief: true): TeamMemberRun;
function checkedMemberRun(value: unknown, projectId: string, includeBrief: false): TeamMemberRunSummary;
function checkedMemberRun(value: unknown, projectId: string, includeBrief: boolean): TeamMemberRun | TeamMemberRunSummary {
  const item = record(value);
  if (!item || item.projectId !== projectId ||
    !['id', 'workspaceId', 'cardId', 'actorId', 'deviceId', 'mutationId'].every((key) =>
      typeof item[key] === 'string' && UUID.test(item[key] as string)) ||
    !Number.isSafeInteger(item.cardRevision) || Number(item.cardRevision) < 0 ||
    (item.replayOnly !== undefined && (item.replayOnly !== true || item.agent !== undefined || item.readOnly !== undefined || item.baseBranch !== undefined)) ||
    !validReviewMove(item.reviewMove, item.state, item.updatedAt, Number(item.cardRevision)) ||
    !validPhaseMove(item.phaseMove, item.state, item.updatedAt, Number(item.cardRevision)) ||
    (item.reviewMove !== undefined && (includeBrief || item.exitCode !== 0 || item.stopRequestedAt != null)) ||
    typeof item.baseCommit !== 'string' || !/^[0-9a-f]{40,64}$/i.test(item.baseCommit) ||
    typeof item.cardTitle !== 'string' || item.cardTitle.length > 200 ||
    includeBrief && (typeof item.cardBrief !== 'string' || item.cardBrief.length > 100_000 ||
      (item.cardPlanningContext !== undefined && (typeof item.cardPlanningContext !== 'string' ||
        item.cardPlanningContext.length > 500))) ||
    !['reserved', 'dispatching', 'running', 'succeeded', 'failed', 'cancelled', 'expired'].includes(String(item.state)) ||
    !['createdAt', 'expiresAt', 'updatedAt'].every((key) => typeof item[key] === 'string' && !Number.isNaN(Date.parse(item[key] as string))) ||
    (item.stopRequestedAt != null && (typeof item.stopRequestedAt !== 'string' || !Number.isFinite(Date.parse(item.stopRequestedAt)))) ||
    item.exitCode !== null && (!Number.isSafeInteger(item.exitCode) || Number(item.exitCode) < 0 || Number(item.exitCode) > 255) ||
    !Array.isArray(item.changedPaths) || item.changedPaths.length > 100 ||
    (item.reviewMove !== undefined && (!item.changedPaths.length || item.changedPaths.length >= 100)) ||
    (item.codeHidden !== undefined && (item.codeHidden !== true || includeBrief || item.changedPaths.length)) ||
    item.changedPaths.some((path: unknown) => typeof path !== 'string' || path.length > 300)) {
    throw new Error('Coordinator returned an invalid team member run.');
  }
  // Only a single-card GET may attach the optional historical source after validating its reader.
  delete item.replaySource;
  if (item.agent !== undefined) item.agent = checkedTeamAgent(item.agent);
  if (item.baseBranch !== undefined && !validTeamBranch(item.baseBranch) || item.readOnly !== undefined && item.readOnly !== true) throw new Error('Coordinator returned an invalid team member run.');
  item.stopRequestedAt ??= null;
  if (item.knowledge !== undefined) item.knowledge = checkedRunEvidence(item.knowledge);
  if (includeBrief) {
    item.cardPlanningContext ??= '';
    if (item.task !== undefined) item.task = checkedCardTask(item.task);
    return item as unknown as TeamMemberRun;
  }
  if (item.earlierCorrection !== undefined && (item.earlierCorrection !== true || item.ownerCorrection !== undefined ||
    item.state !== 'succeeded' || item.codeHidden || item.readOnly || item.exitCode !== 0 || !item.changedPaths.length))
    throw Error('Coordinator returned an invalid member result status.');
  if (item.ownerCorrection !== undefined && (item.state !== 'succeeded' || item.codeHidden ||
    !['ready', 'stale', 'group', 'unavailable'].some(value => value === item.ownerCorrection)))
    throw Error('Coordinator returned an invalid member result status.');
  const { cardBrief: _ignored, cardPlanningContext: _privatePlan, task: _privateTask, ...visible } = item;
  return visible as unknown as TeamMemberRunSummary;
}

function checkedMemberCollisions(value: unknown, runId: string): TeamMemberCollisionAssessment {
  const item = record(value);
  if (!item || item.runId !== runId || item.source !== 'member-reported-paths' ||
    !['pending', 'reported'].includes(String(item.state)) ||
    !Number.isSafeInteger(item.comparedRuns) || Number(item.comparedRuns) < 0 || Number(item.comparedRuns) > 500 ||
    typeof item.incomplete !== 'boolean' ||
    (item.differentBasePending !== undefined && typeof item.differentBasePending !== 'boolean') ||
    !Array.isArray(item.matches) || item.matches.length > 30) {
    throw new Error('Coordinator returned an invalid member collision assessment.');
  }
  const seen = new Set<string>();
  const matches = item.matches.map((value: unknown) => {
    const match = record(value);
    if (!match || typeof match.runId !== 'string' || !UUID.test(match.runId) ||
      match.runId === runId || seen.has(match.runId) || typeof match.cardId !== 'string' ||
      !UUID.test(match.cardId) || !Array.isArray(match.paths) ||
      match.paths.length < 1 || match.paths.length > 20 ||
      match.paths.some((path: unknown) => typeof path !== 'string' || !path || path.length > 300 ||
        path.startsWith('/') || path.startsWith('\\') || /^[a-z]:/i.test(path) ||
        /[\x00-\x1f\x7f]/.test(path) || path.split(/[\\/]/).some((part) => !part || part === '.' || part === '..')) ||
      new Set(match.paths).size !== match.paths.length)
      throw new Error('Coordinator returned an invalid member collision assessment.');
    seen.add(match.runId);
    return { runId: match.runId, cardId: match.cardId, paths: match.paths as string[] };
  });
  if (item.state === 'pending' && (matches.length || item.comparedRuns !== 0 || !item.incomplete))
    throw new Error('Coordinator returned an invalid member collision assessment.');
  if (item.differentBasePending === true && !item.incomplete)
    throw new Error('Coordinator returned an invalid member collision assessment.');
  return { runId, source: 'member-reported-paths', state: item.state as 'pending' | 'reported',
    comparedRuns: item.comparedRuns as number, incomplete: item.incomplete,
    differentBasePending: item.differentBasePending === true, matches };
}

async function limitedBytes(response: Response, maxBytes: number): Promise<Buffer> {
  if (!response.body) throw new Error('Coordinator returned no response.');
  const reader = response.body.getReader();
  const parts: Uint8Array[] = [];
  let size = 0;
  while (true) {
    const item = await reader.read();
    if (item.done) break;
    size += item.value.byteLength;
    if (size > maxBytes) { await reader.cancel(); throw new Error('Coordinator response is too large.'); }
    parts.push(item.value);
  }
  return Buffer.concat(parts);
}

async function limitedJson(response: Response, maxBytes = MAX_RESPONSE): Promise<unknown> {
  const raw = (await limitedBytes(response, maxBytes)).toString('utf8');
  try { return JSON.parse(raw) as unknown; }
  catch { throw new Error('Coordinator returned invalid JSON.'); }
}

/** Network calls never follow redirects with a member credential. Pending joins survive uncertain replies. */
export class TeamRemoteClient {
  private readonly livePublisher = randomUUID();
  private readonly studioDevice = randomUUID();
  private startingJoin = false;
  private readonly whiteboardSending = new Set<string>();
  private readonly whiteboardDiscarding = new Set<string>();
  private readonly messageSending = new Set<string>();
  private readonly messageDiscarding = new Set<string>();
  /** Which team data each saved team last answered from. */
  private readonly dataStates = new Map<string, string>();
  constructor(private readonly connections: TeamConnectionStore,
    private readonly attempts: TeamJoinAttemptStore, private readonly request: typeof fetch = fetch,
    private readonly outbox?: TeamDraftOutboxStore,
    private readonly checkTailnet: () => Promise<string> = activeTailnetIPv4,
    private readonly whiteboardOutbox?: TeamWhiteboardOutboxStore,
    private readonly messageOutbox?: TeamProjectMessageOutboxStore,
    private readonly cardCreateOutbox?: TeamCardCreateOutboxStore) {}

  private async guardedRequest(target: string, init: RequestInit,
    afterTailnetCheck?: () => Promise<void>, beforeSend?: () => void): Promise<Response> {
    // A disconnected tailnet must not fall back to a plain route before sending a bearer token.
    if (teamCoordinatorTransport(new URL(target).origin) === 'tailnet') {
      await this.checkTailnet();
      if (afterTailnetCheck) await afterTailnetCheck();
    }
    if (isLanHttpsOrigin(new URL(target).origin) && this.request === fetch) enableLanSystemTrust();
    beforeSend?.();
    return this.request(target, { ...init, redirect: 'error' });
  }

  /** Enroll an offline-bootstrap owner without placing the bearer in a URL or saved renderer state. */
  async connectHostedOwner(input: { coordinatorUrl: string; credential: string }): Promise<SavedTeamConnection> {
    const coordinatorUrl = checkedCoordinatorUrl(input.coordinatorUrl);
    const transport = teamCoordinatorTransport(coordinatorUrl);
    if (transport !== 'remote-https' || !/^[A-Za-z0-9_-]{43}$/.test(input.credential))
      throw new Error('Hosted owner address or access key is invalid.');
    let response: Response;
    try {
      response = await this.guardedRequest(`${coordinatorUrl}/v1/workspace`, {
        method: 'GET', headers: { Authorization: `Bearer ${input.credential}` },
        redirect: 'error', signal: AbortSignal.timeout(15_000),
      });
    } catch { throw new Error(teamOutage(coordinatorUrl)); }
    if (response.status === 401 || response.status === 403) throw new Error('Owner access key was rejected.');
    if (!response.ok) throw new Error(`Coordinator request failed (HTTP ${response.status}).`);
    const value = record(await limitedJson(response));
    const member = checkedMember(value?.member);
    if (member.role !== 'owner' || typeof value?.accountId !== 'string' || !UUID.test(value.accountId) ||
      !Array.isArray(value.projects) || value.projects.length > 500 ||
      value.projects.some((item: unknown) => !record(item) || !UUID.test(String(record(item)?.id)) ||
        typeof record(item)?.name !== 'string' || String(record(item)?.name).length > 200))
      throw new Error('Coordinator did not confirm a hosted owner account.');
    const existing = await this.connections.get(member.workspaceId);
    if (existing && (existing.memberId !== member.id || existing.coordinatorUrl !== coordinatorUrl))
      throw new Error('This device already has another member for this workspace.');
    return this.connections.save({ workspaceId: member.workspaceId, memberId: member.id,
      displayName: member.displayName, role: member.role, coordinatorUrl, credential: input.credential });
  }

  async inviteHostedMember(input: Parameters<StudioAPI['inviteHostedMember']>[0]): ReturnType<StudioAPI['inviteHostedMember']> {
    if (!ASSIGNABLE_ROLES.includes(input.role)) throw new Error('Invalid invited team role.');
    const { githubRequired } = input;
    if (githubRequired !== undefined && githubRequired !== true && (githubRequired !== false || input.role !== 'planner'))
      throw new Error('Only planning can do without a confirmed GitHub account.');
    const connection = await this.connections.get(input.workspaceId);
    if (!connection) throw new Error('This team workspace is not saved on this device.');
    if (input.expectedMemberId !== undefined && connection.memberId !== input.expectedMemberId)
      throw new TeamRemoteAccessDeniedError(403);
    if (input.projectId !== undefined && (typeof input.projectId !== 'string' || !UUID.test(input.projectId)))
      throw new Error('Invalid invitation project.');
    const endpoint = input.projectId ? `/v1/projects/${input.projectId}/invitations` : '/v1/workspace/invitations';
    const session = { memberId: connection.memberId, fingerprint: sessionFingerprint(connection) };
    const value = record(await this.authenticated(input.workspaceId, endpoint,
      { role: input.role, ...(githubRequired !== undefined && { githubRequired }) }, MAX_RESPONSE, connection.memberId, 15_000, session));
    await this.checkoutSession(input.workspaceId, session);
    if (!value || value.projectId !== input.projectId || typeof value.inviteId !== 'string' || !UUID.test(value.inviteId) ||
      !validCondition(value.githubRequired) || (githubRequired !== undefined && value.githubRequired !== githubRequired) ||
      typeof value.secret !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(value.secret) ||
      typeof value.expiresAt !== 'string' || !Number.isFinite(Date.parse(value.expiresAt)))
      throw new Error('Coordinator returned an invalid invitation.');
    const shortCode = value.shortCode;
    if (shortCode !== undefined && (!input.projectId || !connection.coordinatorUrl.endsWith('/cloud') ||
      typeof shortCode !== 'string' || !cloudShortCodePattern.test(shortCode)))
      throw new Error('Coordinator returned an invalid invitation.');
    return { inviteId: value.inviteId, inviteSecret: value.secret, ...(shortCode ? { shortCode } : {}),
      ...(value.githubRequired !== undefined && { githubRequired: value.githubRequired }),
      coordinatorUrl: connection.coordinatorUrl, expiresAt: value.expiresAt };
  }

  async teamInvitations(input: Parameters<StudioAPI['teamInvitations']>[0]): Promise<ActiveTeamInvitation[]> {
    if (typeof input !== 'string' && !input?.expectedMemberId) throw new TeamRemoteAccessDeniedError(403);
    const scope = typeof input === 'string' ? { workspaceId: input } : input;
    const value = record(await this.projectRead(scope, '/v1/workspace/invitations'));
    if (!value || !Array.isArray(value.invitations) || value.invitations.length > 20)
      throw new Error('Coordinator returned an invalid invitation list.');
    return value.invitations.map((item) => {
      const row = record(item);
      if (!row || typeof row.id !== 'string' || !UUID.test(row.id) ||
        (row.projectId !== undefined && (typeof row.projectId !== 'string' || !UUID.test(row.projectId))) ||
        !['admin', 'editor', 'developer', 'viewer'].includes(String(row.role)) ||
        (row.planningOnly !== undefined && (row.planningOnly !== true || row.role !== 'developer')) ||
        !validCondition(row.githubRequired) ||
        typeof row.createdAt !== 'string' || !Number.isFinite(Date.parse(row.createdAt)) ||
        typeof row.expiresAt !== 'string' || !Number.isFinite(Date.parse(row.expiresAt)))
        throw new Error('Coordinator returned an invalid invitation list.');
      return { id: row.id, role: row.role as ActiveTeamInvitation['role'],
        ...(row.planningOnly ? { planningOnly: true as const } : {}),
        ...(row.githubRequired !== undefined && { githubRequired: row.githubRequired }),
        ...(typeof row.projectId === 'string' ? { projectId: row.projectId } : {}),
        createdAt: row.createdAt, expiresAt: row.expiresAt };
    });
  }

  async revokeTeamInvitation(input: { workspaceId: string; expectedMemberId?: string; inviteId: string }): Promise<void> {
    if (!UUID.test(input.inviteId)) throw new Error('Invalid team invitation.');
    const value = record(await this.projectRead(input,
      `/v1/workspace/invitations/${input.inviteId}/revoke`, {}));
    if (value?.revoked !== true) throw new Error('Coordinator did not confirm invitation revocation.');
  }

  async revokeHostedMember(input: { workspaceId: string; expectedMemberId?: string; memberId: string }): Promise<void> {
    if (!UUID.test(input.memberId)) throw new Error('Invalid team member.');
    const value = record(await this.projectRead(input,
      `/v1/workspace/members/${input.memberId}/revoke`, {}));
    if (value?.revoked !== true) throw new Error('Coordinator did not confirm member revocation.');
  }

  async beginJoin(input: { coordinatorUrl: string; inviteSecret: string; displayName: string }): Promise<SavedTeamConnection> {
    if (this.startingJoin) throw new Error('Ein Teambeitritt läuft bereits.');
    this.startingJoin = true;
    try {
      const coordinatorUrl = checkedCoordinatorUrl(input.coordinatorUrl);
      if ((await this.connections.list()).some((saved) => saved.coordinatorUrl === coordinatorUrl)) {
        if (await this.attempts.load()) throw new Error('Finish or cancel the pending team invitation first.');
        await this.checkInviteTarget(coordinatorUrl, input.inviteSecret);
      }
      await this.attempts.prepare({ ...input, coordinatorUrl });
      return await this.resumeJoin();
    } finally { this.startingJoin = false; }
  }

  // Only for a fresh invitation. A saved retry may already have consumed its code on the coordinator.
  private async checkInviteTarget(coordinatorUrl: string, secret: string): Promise<void> {
    if (typeof secret !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(secret)) throw new Error('Invalid team invitation.');
    let response: Response;
    try {
      response = await this.guardedRequest(`${coordinatorUrl}/v1/invitations/target`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, redirect: 'error',
        signal: AbortSignal.timeout(15_000), body: JSON.stringify({ secret }),
      });
    } catch { throw new Error('Teamserver nicht erreichbar. Die Einladung wurde nicht eingelöst.'); }
    // Older coordinators require a bearer even for unknown routes.
    if ([401, 404, 405, 501].includes(response.status))
      throw new Error('Dieser Teamserver kann das Einladungsziel nicht prüfen. Bitte den Teamserver aktualisieren.');
    if (!response.ok) throw new Error('Die Einladung konnte nicht geprüft werden.');
    const target = record(await limitedJson(response, 1_024));
    if (!target || typeof target.workspaceId !== 'string' || !UUID.test(target.workspaceId))
      throw new Error('Der Teamserver hat kein gültiges Einladungsziel bestätigt.');
    if (await this.connections.get(target.workspaceId))
      throw new Error('Dieses Team ist auf dem Gerät bereits verbunden. Bitte den Owner, das Projekt für dein bestehendes Mitgliedskonto freizugeben.');
  }

  async resumeJoin(): Promise<SavedTeamConnection> {
    const pending = await this.attempts.load();
    if (!pending) throw new Error('No team invitation is waiting to be resumed.');
    let response: Response;
    try {
      response = await this.guardedRequest(`${pending.coordinatorUrl}/v1/invitations/accept`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, redirect: 'error', signal: AbortSignal.timeout(15_000),
        body: JSON.stringify({ secret: pending.inviteSecret, displayName: pending.displayName,
          credential: pending.credential, requestId: pending.requestId }),
      });
    } catch { throw new Error('Coordinator is unavailable. Retry the saved invitation when connected.'); }
    if (!response.ok) throw new Error(`Coordinator rejected the invitation (HTTP ${response.status}).`);
    const value = record(await limitedJson(response));
    const member = checkedMember(value?.member);
    const existing = await this.connections.get(member.workspaceId);
    if (existing && existing.memberId !== member.id) throw new Error('This device already has another member for this workspace.');
    const saved = await this.connections.save({ workspaceId: member.workspaceId, memberId: member.id,
      displayName: member.displayName, role: member.role, coordinatorUrl: pending.coordinatorUrl,
      credential: pending.credential });
    await this.attempts.clear(pending.requestId);
    return saved;
  }

  async cancelPendingJoin(): Promise<void> {
    const pending = await this.attempts.load();
    if (pending) await this.attempts.clear(pending.requestId);
  }

  async pendingJoin(): Promise<{ coordinatorUrl: string; displayName: string } | null> {
    const pending = await this.attempts.load();
    return pending ? { coordinatorUrl: pending.coordinatorUrl, displayName: pending.displayName } : null;
  }

  async workspace(workspaceId: string, expectedSession?: { memberId: string; fingerprint: string }): ReturnType<StudioAPI['teamWorkspace']> {
    const connection = await this.connections.get(workspaceId);
    if (!connection) throw new Error('This team workspace is not saved on this device.');
    if (expectedSession && expectedSession.fingerprint !== sessionFingerprint(connection))
      throw new Error('Team account changed before the request was sent.');
    let response: Response;
    try {
      response = await this.guardedRequest(`${connection.coordinatorUrl}/v1/workspace`, { method: 'GET',
        headers: { Authorization: `Bearer ${connection.credential}` }, redirect: 'error', signal: AbortSignal.timeout(15_000) });
    } catch { throw new Error(teamOutage(connection.coordinatorUrl)); }
    if (response.status === 401 || response.status === 403) throw new Error('Team access was revoked or is unavailable.');
    if (!response.ok) throw new Error(`Coordinator request failed (HTTP ${response.status}).`);
    const value = record(await limitedJson(response));
    const member = checkedMember(value?.member);
    if (member.workspaceId !== workspaceId || member.id !== connection.memberId || !Array.isArray(value?.projects) ||
      value.projects.length > 500) throw new Error('Coordinator returned an invalid workspace.');
    const workspaceName = value.workspaceName;
    if (workspaceName !== undefined && (typeof workspaceName !== 'string' || !workspaceName.trim() ||
      workspaceName.length > 80 || /[\x00-\x1f\x7f]/.test(workspaceName))) {
      throw new Error('Coordinator returned an invalid workspace name.');
    }
    const offers = record(value.protocolCapabilities);
    const perProject = offers?.projectCorrections === 1;
    const projects = value.projects.map((item) => {
      const project = record(item);
      if (!project || typeof project.id !== 'string' || !UUID.test(project.id) ||
        typeof project.name !== 'string' || project.name.length > 200 || typeof project.canEditDraft !== 'boolean' ||
        typeof project.canManageTask !== 'boolean' || typeof project.canStartAgent !== 'boolean' ||
        typeof project.canShareResult !== 'boolean' || typeof project.canProposePlan !== 'boolean' ||
        (project.canReadCode !== undefined && typeof project.canReadCode !== 'boolean') ||
        (perProject && project.memberCorrections !== undefined && project.memberCorrections !== 1) ||
        typeof project.canAcceptPlan !== 'boolean' || (project.archived !== undefined && typeof project.archived !== 'boolean')) {
        throw new Error('Coordinator returned an invalid project.');
      }
      // Before planning only existed, every reader could see results.
      const canReadCode = project.canReadCode !== false;
      if (project.archived) return { id: project.id, name: project.name, archived: true as const, canReadCode,
        canEditDraft: false, canManageTask: false, canStartAgent: false, canShareResult: false,
        canProposePlan: false, canAcceptPlan: false };
      return { id: project.id, name: project.name, canReadCode, canEditDraft: project.canEditDraft,
        ...perProject && project.memberCorrections === 1 && { memberCorrections: true as const },
        canManageTask: project.canManageTask, canStartAgent: project.canStartAgent,
        canShareResult: project.canShareResult, canProposePlan: project.canProposePlan,
        canAcceptPlan: project.canAcceptPlan };
    });
    return { member, projects, ...(workspaceName === undefined ? {} : { workspaceName: workspaceName.trim() }),
      ...(offers?.planningRole === 1 && { planningRole: true as const }),
      ...(offers?.githubInvites === 1 && { githubInvites: true as const }),
      ...(offers?.githubDeadlines === 1 && { githubDeadlines: true as const }),
      // A team on somebody's own device shows received results there. A cloud has to hand them over.
      ...(perProject ? { resultPickup: true as const,
        ...offers.ownerCorrectionPickup === 1 && { ownerCorrectionPickup: true as const } }
        : offers?.memberCorrections === 1 ? { resultPickup: true as const, memberCorrections: true as const,
        ...offers.ownerCorrectionPickup === 1 && { ownerCorrectionPickup: true as const } }
        : connection.coordinatorUrl.endsWith('/cloud') && (offers?.memberResults === 1 ? { resultPickup: true as const } : { noResultPickup: true as const })), ...dueMark(value.member as Record<string, unknown>) };
  }

  /** Owner only. The service names every member who may handle code, with or without a change. */
  async githubDeadlines({ workspaceId, expectedMemberId, change }: Parameters<StudioAPI['teamGithubDeadlines']>[0]): ReturnType<StudioAPI['teamGithubDeadlines']> {
    if (!UUID.test(expectedMemberId)) throw new Error('Invalid GitHub date.');
    return checkedGithubDeadlines(await this.authenticated(workspaceId, '/v1/workspace/github-deadlines',
      change && { ...checkedGithubDeadlineChange(change) }, MAX_RESPONSE, expectedMemberId));
  }

  async noteGithubDeadline({ workspaceId, expectedMemberId, dueAt }: Parameters<StudioAPI['noteTeamGithubDeadline']>[0]): Promise<void> {
    if (!UUID.test(expectedMemberId) || !validInstant(dueAt)) throw new Error('Invalid GitHub date.');
    await this.authenticated(workspaceId, '/v1/workspace/github-deadlines', { action: 'seen', dueAt }, MAX_RESPONSE, expectedMemberId);
  }

  async cardBrief(input: TeamCardBriefRequest): Promise<TeamCardBrief | null> {
    const scope = checkedBriefRequest(input);
    const result = await this.projectRead(scope, '/v1/projects/' + scope.projectId + '/cards/' + scope.cardId + '/brief', scope);
    return result === unsupportedCardBrief ? null : checkedCardBrief(scope, result);
  }

  private cardDescriptionRequest(input: DescriptionRequest) {
    const request = checkedDescriptionRequest(input);
    return this.projectRead(request, '/v1/projects/' + request.projectId + '/cards/' + request.cardId + '/description', { ...request });
  }

  private cardChangeRequest(command: TeamCardChangeCommand | StopTaskAppend): Promise<unknown> {
    return this.projectRead(command, '/v1/projects/' + command.projectId + '/card-changes', { ...command }, 30_000, 8 * 1024 * 1024);
  }

  async cardChanges({ workspaceId, projectId, expectedMemberId }: ArchiveScope): Promise<TeamCardChanges> {
    const command = checkedChangeCommand({ workspaceId, projectId, expectedMemberId, action: 'list' });
    return checkedChangeList(await this.cardChangeRequest(command), command);
  }

  async cardChange(input: TeamCardChangeDecision): Promise<TeamCardChangeResult> {
    const command = checkedChangeCommand(input);
    if (command.action === 'list') throw Error(TEAM_CHANGE_INVALID);
    return checkedChangeResult(await this.cardChangeRequest(command), command);
  }

  async stopTaskAppend(input: StopTaskAppend) {
    const command = checkedStopTaskAppend(input);
    const offers = record(record(await this.projectRead(command, '/v1/workspace'))?.protocolCapabilities);
    if (offers?.taskAppend !== 1 || offers.taskAppendStop !== 1) return 'unsupported' as const;
    return checkedAppendOutcome(await this.cardChangeRequest(command), command);
  }

  async cardDescription(input: DescriptionTarget): Promise<DescriptionReview> {
    return checkedDescriptionReview(await this.cardDescriptionRequest({ ...input, action: 'review' }), input);
  }

  async cardDescriptionVersion(input: DescriptionVersionQuery): Promise<DescriptionVersionText> {
    return checkedDescriptionVersion(await this.cardDescriptionRequest({ ...input, action: 'version' }), input);
  }

  async acceptCardDescription(input: DescriptionAccept): Promise<DescriptionReceipt> {
    return checkedDescriptionReceipt(await this.cardDescriptionRequest({ ...input, action: 'accept' }), input);
  }

  async cardDraft(input: TeamDraftTarget & { expectedMemberId?: string }): Promise<TeamCardDraft> {
    if (!UUID.test(input.projectId) || !UUID.test(input.cardId)) throw new Error('Invalid team draft target.');
    const value = await this.authenticated(input.workspaceId,
      `/v1/projects/${input.projectId}/cards/${input.cardId}/draft`, undefined, MAX_RESPONSE, input.expectedMemberId);
    if (input.expectedMemberId !== undefined) await this.draftScope(input);
    return checkedDraft(value, input.projectId, input.cardId);
  }

  /** A host without sub-boards ignores `levels` and answers as before. */
  async whiteboard(input: { workspaceId: string; projectId: string; expectedMemberId?: string; levels?: boolean }): Promise<TeamWhiteboardSnapshot> {
    if (!UUID.test(input.projectId)) throw new Error('Invalid team Whiteboard target.');
    const value = record(await this.projectRead(input,
      `/v1/projects/${input.projectId}/whiteboard${input.levels ? '?levels=1' : ''}`, undefined, 15_000, 2 * 1024 * 1024 + 1024));
    if (!value || value.projectId !== input.projectId || !Number.isSafeInteger(value.revision) ||
      !Array.isArray(value.nodes) || value.nodes.length > 500 ||
      !Array.isArray(value.edges) || value.edges.length > 1000 ||
      value.nodes.some((node: unknown) => !record(node) || !UUID.test(String(record(node)?.id)) ||
        !['draft', 'accepted'].includes(String(record(node)?.planState)) ||
        !Number.isSafeInteger(record(node)?.revision)) ||
      value.edges.some((edge: unknown) => !record(edge) || !UUID.test(String(record(edge)?.id)) ||
        !['draft', 'accepted'].includes(String(record(edge)?.planState)) ||
        !Number.isSafeInteger(record(edge)?.revision)))
      throw new Error('Coordinator returned an invalid team Whiteboard.');
    return checkedTeamWhiteboardProjection(value as unknown as TeamWhiteboardSnapshot);
  }

  async listPlanRequests(input: { workspaceId: string; projectId: string; expectedMemberId?: string }): Promise<TeamPlanRequest[]> {
    if (!UUID.test(input.projectId)) throw new Error('Invalid team plan request.');
    const value = record(await this.projectRead(input,
      `/v1/projects/${input.projectId}/plan-requests`));
    if (!value || !Array.isArray(value.requests) || value.requests.length > 100)
      throw new Error('Coordinator returned invalid team plan requests.');
    return value.requests.map((request: unknown) => checkedTeamPlanRequest(request, input.projectId));
  }

  async previewTeamPlanBundle(input: { workspaceId: string; projectId: string } & TeamPlanBundleInput):
    Promise<TeamPlanBundlePreview> {
    if (!UUID.test(input.projectId)) throw new Error('Invalid team plan bundle.');
    checkedPlanBundleInput(input);
    const value = await this.authenticated(input.workspaceId,
      `/v1/projects/${input.projectId}/plan-bundles/preview`, { ...input });
    const preview = checkedTeamPlanBundlePreview(value, input.projectId);
    if (['sourceNodeId', 'targetNodeId', 'edgeId', 'sourceColumnId', 'targetColumnId', 'dependency',
      'sourceExistingCardId', 'targetExistingCardId']
      .some((key) => (preview[key as keyof TeamPlanBundleInput] ?? null) !==
        (input[key as keyof TeamPlanBundleInput] ?? null)))
      throw new Error('Coordinator returned an unrelated team plan bundle.');
    return preview;
  }

  async listTeamPlanBundles(input: { workspaceId: string; projectId: string; expectedMemberId?: string }): Promise<TeamPlanBundleRequest[]> {
    if (!UUID.test(input.projectId)) throw new Error('Invalid team plan bundle.');
    const value = record(await this.projectRead(input,
      `/v1/projects/${input.projectId}/plan-bundles`));
    if (!value || !Array.isArray(value.requests) || value.requests.length > 100)
      throw new Error('Coordinator returned invalid team plan bundles.');
    return value.requests.map((request: unknown) => checkedTeamPlanBundleRequest(request, input.projectId));
  }

  async submitTeamPlanBundle(input: { workspaceId: string; projectId: string;
    previewToken: string; mutationId: string } & TeamPlanBundleInput): Promise<TeamPlanBundleResult> {
    if (!UUID.test(input.projectId) || !UUID.test(input.mutationId) || !SHA256.test(input.previewToken))
      throw new Error('Invalid team plan bundle.');
    checkedPlanBundleInput(input);
    const value = record(await this.authenticated(input.workspaceId,
      `/v1/projects/${input.projectId}/plan-bundles`, { ...input }));
    if (!value || typeof value.repeated !== 'boolean')
      throw new Error('Coordinator returned an invalid team plan bundle result.');
    const request = checkedTeamPlanBundleRequest(value.request, input.projectId);
    if (request.requestMutationId !== input.mutationId || request.preview.previewToken !== input.previewToken)
      throw new Error('Coordinator returned an unrelated team plan bundle result.');
    return { request, repeated: value.repeated };
  }

  async acceptTeamPlanBundle(input: { workspaceId: string; projectId: string;
    previewToken: string; mutationId: string } & TeamPlanBundleInput): Promise<TeamPlanBundleResult> {
    if (!UUID.test(input.projectId) || !UUID.test(input.mutationId) || !SHA256.test(input.previewToken))
      throw new Error('Invalid team plan bundle.');
    checkedPlanBundleInput(input);
    const value = record(await this.authenticated(input.workspaceId,
      `/v1/projects/${input.projectId}/plan-bundles/accept`, { ...input }));
    if (!value || typeof value.repeated !== 'boolean')
      throw new Error('Coordinator returned an invalid team plan bundle result.');
    const request = checkedTeamPlanBundleRequest(value.request, input.projectId);
    if (request.requestMutationId !== input.mutationId || request.preview.previewToken !== input.previewToken ||
      request.status !== 'approved')
      throw new Error('Coordinator returned an unrelated team plan bundle result.');
    return { request, repeated: value.repeated };
  }

  async decideTeamPlanBundle(input: { workspaceId: string; projectId: string; requestId: string;
    decision: 'approve' | 'reject'; reason: string; mutationId: string }): Promise<TeamPlanBundleResult> {
    if (![input.projectId, input.requestId, input.mutationId].every((id) => UUID.test(id)) ||
      !['approve', 'reject'].includes(input.decision) || typeof input.reason !== 'string' ||
      (input.decision === 'reject' && !input.reason.trim()) || input.reason.length > 1_000)
      throw new Error('Invalid team plan bundle decision.');
    const value = record(await this.authenticated(input.workspaceId,
      `/v1/projects/${input.projectId}/plan-bundles/${input.requestId}/decision`, input));
    if (!value || typeof value.repeated !== 'boolean')
      throw new Error('Coordinator returned an invalid team plan bundle decision result.');
    const request = checkedTeamPlanBundleRequest(value.request, input.projectId);
    if (request.id !== input.requestId || request.status !== (input.decision === 'approve' ? 'approved' : 'rejected'))
      throw new Error('Coordinator returned an unrelated team plan bundle decision.');
    return { request, repeated: value.repeated };
  }

  private async discussionSession(scope: { workspaceId: string; expectedMemberId: string }) {
    if (!UUID.test(scope.workspaceId) || !UUID.test(scope.expectedMemberId)) throw new TeamRemoteAccessDeniedError(403);
    const session = await this.checkoutSession(scope.workspaceId);
    if (session.memberId !== scope.expectedMemberId) throw new TeamRemoteAccessDeniedError(403);
    return session;
  }

  private async discussionRequest(scope: { workspaceId: string; expectedMemberId: string }, path: string,
    body?: Record<string, unknown>, timeout = 15_000, queuedSession?: { memberId: string; fingerprint: string }, maxBytes = MAX_RESPONSE) {
    const session = queuedSession ?? await this.discussionSession(scope);
    const result = await this.authenticated(scope.workspaceId, path, body, maxBytes, scope.expectedMemberId, timeout, session);
    await this.checkoutSession(scope.workspaceId, session);
    return result;
  }

  async setDiscussionTyping(input: TypingRequest) {
    const { workspaceId, projectId, expectedMemberId, ...pulse } = input;
    if (!UUID.test(projectId) || !validPulse(pulse)) throw new Error('Invalid discussion activity.');
    const result = record(await this.discussionRequest({ workspaceId, expectedMemberId },
      `/v1/projects/${projectId}/discussion/typing`, pulse, 4_000));
    if (result?.ok !== true) throw new Error('Discussion activity unavailable.');
  }

  async listProjectMessages(input: { workspaceId: string; projectId: string; expectedMemberId: string;
    topicCardId?: string | null }): Promise<TeamProjectMessage[]> {
    return (await this.discussionPage(input, false)).messages;
  }

  async discussionPage(input: { workspaceId: string; projectId: string; expectedMemberId: string;
    topicCardId?: string | null; catalogVersion?: string; /** Of the whole chat, not only of the newest messages. */ decisions?: true }, includeIndex = true): Promise<TeamDiscussionPage> {
    if (!UUID.test(input.projectId) || (input.topicCardId != null && !UUID.test(input.topicCardId)) ||
      (input.catalogVersion !== undefined && (typeof input.catalogVersion !== 'string' || !discussionCatalogVersion.test(input.catalogVersion))))
      throw new Error('Invalid team project message.');
    const topic = input.topicCardId === undefined ? '' : `?topic=${encodeURIComponent(input.topicCardId === null ? 'general' : `card:${input.topicCardId}`)}`;
    const index = includeIndex && topic ? '&topics=' + (input.catalogVersion ?? '1') : '';
    const decided = input.decisions && input.topicCardId === null ? '&decisions=1&comparison=1&details=1' : '';
    const value = record(await this.discussionRequest(input,
      `/v1/projects/${input.projectId}/discussion/messages${topic}${index}${decided}`, undefined, 15_000, undefined,
      (index ? MAX_RESPONSE + MAX_DISCUSSION_CATALOG_BYTES + MAX_DISCUSSION_CARDS * 40 : MAX_RESPONSE) + (decided ? 640 * 1024 : 0)));
    if (!value || !Array.isArray(value.messages) || value.messages.length > 100)
      throw new Error('Coordinator returned invalid team project messages.');
    const messages = value.messages.map((item: unknown) => checkedTeamProjectMessage(item, input.projectId));
    if (input.topicCardId !== undefined && messages.some(row => row.topicCardId !== input.topicCardId))
      throw new Error('Coordinator returned unrelated team project messages.');
    if (decided && value.decisions !== undefined && (!Array.isArray(value.decisions) || value.decisions.length > MAX_DISCUSSION_DECISIONS))
      throw new Error('Coordinator returned invalid team project messages.');
    const decisions = decided && value.decisions ? (value.decisions as unknown[]).map(item => checkedTeamProjectMessage(item, input.projectId)) : undefined;
    if (decisions?.some(row => row.topicCardId !== null || row.decides === false || row.usesDescriptions || row.managerQuestionId ||
      !readDecisionPost(row.body) || messages.some(message => message.id === row.id && (message.decides === false ||
        message.body !== row.body || message.authorId !== row.authorId || message.mutationId !== row.mutationId))))
      throw new Error('Coordinator returned unrelated team project messages.');
    const decisionTopics = decisions ? value.decisionTopics : undefined;
    if (decisionTopics !== undefined && !validDecisionTopics(decisionTopics, decisions)) throw Error('Invalid team decision topics.');
    const topics = value.topicCardIds;
    if (topics !== undefined && (!Array.isArray(topics) || topics.length > MAX_DISCUSSION_CARDS ||
      !topics.every(id => typeof id === 'string' && UUID.test(id)) || new Set(topics).size !== topics.length))
      throw new Error('Coordinator returned invalid team discussion topics.');
    let topicCatalog: TeamDiscussionPage['topicCatalog'];
    if (value.topicCatalog !== undefined) {
      const catalog = record(value.topicCatalog);
      if (!catalog || typeof catalog.version !== 'string' || !discussionCatalogVersion.test(catalog.version) ||
        typeof catalog.truncated !== 'boolean') throw new Error('Coordinator returned an invalid card catalog.');
      topicCatalog = { version: catalog.version, truncated: catalog.truncated };
      if (catalog.cards === undefined) {
        if (catalog.version !== input.catalogVersion) throw new Error('Coordinator returned a missing card catalog.');
      } else {
        if (!Array.isArray(catalog.cards) || catalog.cards.length > MAX_DISCUSSION_CARDS ||
          Buffer.byteLength(JSON.stringify(catalog.cards)) > MAX_DISCUSSION_CATALOG_BYTES)
          throw new Error('Coordinator returned an invalid card catalog.');
        const seen = new Set<string>();
        topicCatalog.cards = catalog.cards.map(raw => {
          const card = record(raw);
          if (!card || typeof card.id !== 'string' || !UUID.test(card.id) || seen.has(card.id) ||
            typeof card.title !== 'string' || card.title.length > 200) throw new Error('Coordinator returned an invalid card title.');
          seen.add(card.id);
          return { id: card.id, title: card.title };
        });
      }
    }
    const activity = index && readActivity(value.activity);
    return { messages, supportsManagerQuestions: value.supportsManagerQuestions === true,
      ...(value.supportsProtectedMessages === true && { supportsProtectedMessages: true as const }),
      ...(activity && { activity }),
      ...(topics !== undefined && { topicCardIds: topics as string[] }), ...(topicCatalog && { topicCatalog }), ...(decisions && { decisions }), ...(decisionTopics && { decisionTopics }) };
  }

  async decideTopic(input: { workspaceId: string; projectId: string; expectedMemberId: string }, change: DecisionTopicChange) {
    if (!UUID.test(input.projectId) || !validTopicChange(change)) throw Error('Invalid team decision.');
    // No message body or mutation ID. A coordinator without this command cannot publish it as plain text.
    const result = record(await this.discussionRequest(input, `/v1/projects/${input.projectId}/discussion/messages`, { decisionTopic: change }));
    if (!result || result.projectId !== input.projectId || typeof result.id !== 'string' || !UUID.test(result.id) ||
        (change.kind === 'answer' ? result.id !== change.id : result.winner !== undefined)) throw Error('Invalid team decision receipt.');
    if (change.kind !== 'answer') return;
    const winner = checkedTeamProjectMessage(result.winner, input.projectId), post = readDecisionPost(winner.body);
    if (!winner.decides || winner.topicCardId !== null || winner.usesDescriptions || winner.managerQuestionId ||
        post?.kind !== 'decided') throw Error('Invalid team decision receipt.');
    return { id: winner.id, by: winner.authorName, what: post.what };
  }

  private async questionRequest(scope: ManagerQuestionScope, device: Pick<DeviceManagerService, 'deputy'>,
    query: string, post?: Record<string, unknown>) {
    checkSetupScope(scope);
    checkQuestionGrant(scope);
    const session = await this.discussionSession(scope);
    const { workspaceId, projectId, assignmentId, assignmentRevision } = scope;
    const verify = async () => {
      if (!assignmentId) return;
      const current = await device.deputy({ workspaceId, projectId, memberId: session.memberId });
      if (!current.acceptedHere || !current.assignment?.active || current.assignment.id !== assignmentId ||
        current.assignment.deputyId !== session.memberId || current.revision !== assignmentRevision ||
        current.assignment.expiresAt <= Date.now()) throw new TeamRemoteAccessDeniedError(403);
    };
    await verify();
    const value = record(await this.discussionRequest(scope,
      '/v1/projects/' + projectId + '/discussion/manager-questions' + query, post, 15_000, session));
    if (assignmentId) { await verify(); await this.checkoutSession(workspaceId, session); }
    if (!value) throw Error(questionChanged);
    return value;
  }

  async listManagerQuestions(input: ManagerQuestionQuery, device: Pick<DeviceManagerService, 'deputy'>): Promise<ManagerQuestionPage> {
    checkQuestionSelect(input);
    const query = input.source ? '?source=' + input.source : input.before ? '?before=' + input.before : '';
    const page = await this.questionRequest(input, device, query);
    const { expectedMemberId, projectId, workspaceId, assignmentId, assignmentRevision } = input;
    if (page.expectedMemberId !== expectedMemberId || page.workspaceId !== workspaceId || page.projectId !== projectId ||
        page.assignmentId !== assignmentId || page.assignmentRevision !== assignmentRevision ||
        !Array.isArray(page.items) || page.items.length > (input.source ? 1 : managerQuestionPageSize) ||
        typeof page.hasMore !== 'boolean' || typeof page.full !== 'boolean' ||
        (page.hasMore && page.items.length !== managerQuestionPageSize)) throw Error(questionChanged);
    const seen = new Set<string>();
    const items = page.items.map((row: unknown) => {
      const item = record(row);
      if (!item) throw Error(questionChanged);
      const source = checkedTeamProjectMessage(item.source, projectId);
      const answer = item.answer === null ? null : checkedTeamProjectMessage(item.answer, projectId);
      const title = item.topicTitle;
      if (seen.has(source.id) || source.id === input.before || (input.source && input.source !== source.id) ||
        source.authorId === expectedMemberId || !isManagerQuestion(source.body) ||
        (source.topicCardId ? typeof title !== 'string' || !title.trim() || title.length > 500 : title !== null) ||
        source.managerAnswerId !== (answer?.id ?? null) || (answer && (!input.source || answer.managerQuestionId !== source.id ||
          answer.topicCardId !== source.topicCardId || answer.authorId === source.authorId))) throw Error(questionChanged);
      const topicTitle = typeof title === 'string' ? title : null;
      const sourceDigest = managerSourceDigest(workspaceId, source, topicTitle);
      if (sourceDigest !== item.sourceDigest) throw Error(questionChanged);
      seen.add(source.id);
      return { source, sourceDigest, topicTitle, answer, ...(typeof item.authorMayRead === 'boolean' && { authorMayRead: item.authorMayRead }) };
    });
    return { workspaceId, projectId, expectedMemberId, ...(assignmentId ? { assignmentId, assignmentRevision } : {}),
      hasMore: page.hasMore, full: page.full, items };
  }

  async answerManagerQuestion(input: ManagerQuestionPost, device: Pick<DeviceManagerService, 'deputy'>): Promise<TeamProjectMessageResult> {
    const { sourceMessageId, sourceDigest, topicCardId, mutationId, body, protectedBody, assignmentId, assignmentRevision } = input;
    const command = { sourceMessageId, sourceDigest, topicCardId, mutationId, ...(protectedBody === undefined ? { body } : { protectedBody }),
      ...(assignmentId ? { assignmentId, assignmentRevision } : {}) };
    checkQuestionPost(command);
    const result = await this.questionRequest(input, device, '', command);
    const message = checkedTeamProjectMessage(result.message, input.projectId);
    if (typeof result.repeated !== 'boolean' || message.managerQuestionId !== sourceMessageId ||
        message.topicCardId !== topicCardId || message.mutationId !== mutationId ||
        message.authorId !== input.expectedMemberId || !sameMessageText(message, input)) throw Error(questionChanged);
    return { message, repeated: result.repeated };
  }

  async listTeamTopicMutes(input: { workspaceId: string; projectId: string; expectedMemberId: string }): Promise<Array<string | null>> {
    if (!UUID.test(input.projectId)) throw new Error('Invalid team topic mute.');
    return checkedTeamTopicMutes(await this.discussionRequest(input,
      `/v1/projects/${input.projectId}/discussion/mutes`));
  }

  async setTeamTopicMute(input: { workspaceId: string; projectId: string; expectedMemberId: string;
    topicCardId: string | null; muted: boolean }): Promise<{ topicCardId: string | null; muted: boolean }> {
    if (!UUID.test(input.projectId) || (input.topicCardId !== null &&
      (typeof input.topicCardId !== 'string' || !UUID.test(input.topicCardId))) ||
      typeof input.muted !== 'boolean') throw new Error('Invalid team topic mute.');
    const value = record(await this.discussionRequest(input,
      `/v1/projects/${input.projectId}/discussion/mutes`, {
        topicCardId: input.topicCardId, muted: input.muted }));
    if (!value || value.topicCardId !== input.topicCardId || value.muted !== input.muted)
      throw new Error('Coordinator returned an invalid team topic mute receipt.');
    return { topicCardId: input.topicCardId, muted: input.muted };
  }

  async postProjectMessage(input: { workspaceId: string; projectId: string; expectedMemberId: string; mutationId: string;
    topicCardId?: string | null } & MessageText, /** False: the caller keeps the text itself and repeats it. */ keep = true): Promise<TeamProjectMessageResult> {
    const text = input.protectedBody ?? input.body;
    if (!UUID.test(input.projectId) || !UUID.test(input.mutationId) ||
      (input.topicCardId != null && !UUID.test(input.topicCardId)) ||
      (input.body !== undefined && input.protectedBody !== undefined) ||
      typeof text !== 'string' || !text.trim() || text.length > 2_000)
      throw new Error('Invalid team project message.');
    const session = await this.discussionSession(input);
    // A protected text never waits on this device. An older version would find it there and send it openly.
    const outbox = keep && input.protectedBody === undefined ? this.messageOutbox : null;
    if (outbox === undefined) throw new Error('Protected team project message storage is unavailable.');
    if (this.messageSending.has(input.mutationId)) throw new Error('Team project message is already being sent.');
    if (this.messageDiscarding.has(input.mutationId)) throw new Error('Team project message is being discarded.');
    this.messageSending.add(input.mutationId);
    try {
      // In the installed app a failed seal blocks the network request entirely.
      await outbox?.enqueue({ ...input, topicCardId: input.topicCardId ?? null,
        body: text.trim(), memberId: session.memberId });
      const value = record(await this.discussionRequest(input,
        `/v1/projects/${input.projectId}/discussion/messages`, {
          mutationId: input.mutationId, ...(input.protectedBody === undefined ? { body: text } : { protectedBody: text }), topicCardId: input.topicCardId ?? null }, 15_000, session));
      if (!value || typeof value.repeated !== 'boolean')
        throw new Error('Coordinator returned an invalid team project message result.');
      const message = checkedTeamProjectMessage(value.message, input.projectId);
      if (message.managerQuestionId || message.mutationId !== input.mutationId || message.authorId !== session.memberId ||
        !sameMessageText(message, input) || message.topicCardId !== (input.topicCardId ?? null))
        throw new Error('Coordinator returned an unrelated team project message.');
      await outbox?.discard({ ...input, memberId: session.memberId });
      await this.checkoutSession(input.workspaceId, session);
      return { message, repeated: value.repeated };
    } finally { this.messageSending.delete(input.mutationId); }
  }

  async pendingProjectMessages(input: { workspaceId: string; projectId: string; expectedMemberId: string }): Promise<PendingTeamProjectMessage[]> {
    if (!UUID.test(input.workspaceId) || !UUID.test(input.projectId))
      throw new Error('Invalid team project message outbox target.');
    const session = await this.discussionSession(input);
    if (!this.messageOutbox) throw new Error('Protected team project message storage is unavailable.');
    const pending = await this.messageOutbox.list({ ...input, memberId: session.memberId });
    await this.checkoutSession(input.workspaceId, session);
    return pending;
  }

  async discardProjectMessage(input: { workspaceId: string; projectId: string; expectedMemberId: string; mutationId: string }): Promise<void> {
    if (this.messageSending.has(input.mutationId)) throw new Error('Team project message is still being sent.');
    if (this.messageDiscarding.has(input.mutationId)) throw new Error('Team project message is already being discarded.');
    this.messageDiscarding.add(input.mutationId);
    try {
      if (!this.messageOutbox) throw new Error('Protected team project message storage is unavailable.');
      const session = await this.discussionSession(input);
      await this.messageOutbox.discard({ ...input, memberId: session.memberId });
      await this.checkoutSession(input.workspaceId, session);
    } finally { this.messageDiscarding.delete(input.mutationId); }
  }

  async previewPlanRequest(input: { workspaceId: string; projectId: string; expectedMemberId?: string; nodeId: string;
    targetColumnId: string; existingCardId?: string | null }): Promise<TeamWhiteboardPromotionPreview> {
    if (![input.projectId, input.nodeId, input.targetColumnId].every((id) => UUID.test(id)) ||
      (input.existingCardId != null && !UUID.test(input.existingCardId)))
      throw new Error('Invalid team plan request preview.');
    const value = record(await this.projectRead(input,
      `/v1/projects/${input.projectId}/plan-requests/preview`,
      { nodeId: input.nodeId, targetColumnId: input.targetColumnId,
        existingCardId: input.existingCardId ?? null }));
    return checkedPromotionPreview(value, input);
  }

  async submitPlanRequest(input: { workspaceId: string; projectId: string; expectedMemberId?: string; nodeId: string;
    targetColumnId: string; sourceRevision: number; previewToken: string;
    mutationId: string; existingCardId?: string | null }): Promise<TeamPlanRequestResult> {
    if (![input.projectId, input.nodeId, input.targetColumnId, input.mutationId].every((id) => UUID.test(id)) ||
      !Number.isSafeInteger(input.sourceRevision) || input.sourceRevision < 0 || !SHA256.test(input.previewToken) ||
      (input.existingCardId != null && !UUID.test(input.existingCardId)))
      throw new Error('Invalid team plan request.');
    const value = record(await this.projectRead(input,
      `/v1/projects/${input.projectId}/plan-requests`, {
        nodeId: input.nodeId, targetColumnId: input.targetColumnId,
        sourceRevision: input.sourceRevision, previewToken: input.previewToken, mutationId: input.mutationId,
        existingCardId: input.existingCardId ?? null }));
    if (!value || typeof value.repeated !== 'boolean')
      throw new Error('Coordinator returned an invalid team plan request result.');
    const request = checkedTeamPlanRequest(value.request, input.projectId);
    if (request.nodeId !== input.nodeId || request.targetColumnId !== input.targetColumnId ||
      request.sourceRevision !== input.sourceRevision || request.requestMutationId !== input.mutationId ||
      request.existingCardId !== (input.existingCardId ?? null))
      throw new Error('Coordinator returned a different team plan request.');
    return { request, repeated: value.repeated };
  }

  async decidePlanRequest(input: { workspaceId: string; projectId: string; requestId: string;
    decision: 'approve' | 'reject'; reason: string; mutationId: string }): Promise<TeamPlanRequestResult> {
    if (![input.projectId, input.requestId, input.mutationId].every((id) => UUID.test(id)) ||
      !['approve', 'reject'].includes(input.decision) || typeof input.reason !== 'string' ||
      (input.decision === 'reject' && !input.reason.trim()) || input.reason.length > 1000)
      throw new Error('Invalid team plan decision.');
    const value = record(await this.authenticated(input.workspaceId,
      `/v1/projects/${input.projectId}/plan-requests/${input.requestId}/decision`, {
        decision: input.decision, reason: input.reason, mutationId: input.mutationId }));
    if (!value || typeof value.repeated !== 'boolean')
      throw new Error('Coordinator returned an invalid team plan decision result.');
    return { request: checkedTeamPlanRequest(value.request, input.projectId), repeated: value.repeated };
  }

  async mutateWhiteboard(input: { workspaceId: string; projectId: string; mutationId: string; expectedMemberId?: string;
    operation: TeamWhiteboardOperation }, expectedSession?: { memberId: string; fingerprint: string }): Promise<TeamWhiteboardMutationResult> {
    const { workspaceId, projectId, mutationId, operation } = input;
    if (![workspaceId, projectId, mutationId].every(id => typeof id === 'string' && UUID.test(id)) || !record(operation))
      throw new Error('Invalid team Whiteboard command.');
    const projectSetting = operation.kind === 'set-board-auto-fill';
    if (projectSetting) {
      if (!input.expectedMemberId || !UUID.test(input.expectedMemberId)) throw new TeamRemoteAccessDeniedError(403);
      if (typeof operation.enabled !== 'boolean' || !Number.isSafeInteger(operation.expectedVersion) ||
        operation.expectedVersion < 0 || operation.expectedVersion === Number.MAX_SAFE_INTEGER ||
        Object.keys(operation).some(key => !['kind', 'enabled', 'expectedVersion'].includes(key)))
        throw new Error('Invalid team Whiteboard command.');
    }
    const session = projectSetting || expectedSession ? await this.checkoutSession(workspaceId, expectedSession) : undefined;
    const memberId = session?.memberId ?? await this.whiteboardMember(workspaceId);
    if (!UUID.test(memberId) || (input.expectedMemberId !== undefined && memberId !== input.expectedMemberId))
      throw new TeamRemoteAccessDeniedError(403);
    if (this.whiteboardSending.has(mutationId)) throw new Error('Whiteboard change is already being sent.');
    if (this.whiteboardDiscarding.has(mutationId)) throw new Error('Whiteboard change is being discarded.');
    this.whiteboardSending.add(mutationId);
    let queued = false;
    try {
      // A lost setting response requires a fresh project read, never an offline replay.
      if (!projectSetting) {
        await this.whiteboardOutbox?.enqueue({ ...input, memberId });
        queued = true;
      }
      const value = record(await this.authenticated(workspaceId, `/v1/projects/${projectId}/whiteboard/mutations`,
        { mutationId, operation }, MAX_RESPONSE, memberId, 15_000, session));
      const receipt = checkedTeamWhiteboardReceipt(value as unknown as TeamWhiteboardMutationResult,
        projectId, operation);
      if (queued) await this.whiteboardOutbox?.discard({ ...input, memberId });
      return receipt;
    } catch (error) {
      if (queued) await this.whiteboardOutbox?.mark({ workspaceId, projectId, memberId, mutationId,
        state: error instanceof Error && error.message === 'Team data changed. Reload before retrying.' ?
          'conflict' : 'uncertain' });
      throw error;
    } finally {
      this.whiteboardSending.delete(mutationId);
      if (projectSetting) await this.checkoutSession(workspaceId, session);
    }
  }

  async pendingWhiteboardMutations(input: { workspaceId: string; projectId: string }): Promise<PendingTeamWhiteboardMutation[]> {
    if (!UUID.test(input.workspaceId) || !UUID.test(input.projectId)) throw new Error('Invalid Whiteboard outbox target.');
    const memberId = await this.whiteboardMember(input.workspaceId);
    return this.whiteboardOutbox?.list({ ...input, memberId }) ?? [];
  }

  async discardWhiteboardMutation(input: { workspaceId: string; projectId: string; mutationId: string }): Promise<void> {
    if (this.whiteboardSending.has(input.mutationId)) throw new Error('Whiteboard change is still being sent.');
    if (this.whiteboardDiscarding.has(input.mutationId)) throw new Error('Whiteboard change is already being discarded.');
    this.whiteboardDiscarding.add(input.mutationId);
    try {
      if (!this.whiteboardOutbox) throw new Error('Protected team Whiteboard storage is unavailable.');
      const memberId = await this.whiteboardMember(input.workspaceId);
      await this.whiteboardOutbox.discard({ ...input, memberId });
    } finally { this.whiteboardDiscarding.delete(input.mutationId); }
  }

  private async whiteboardMember(workspaceId: string): Promise<string> {
    const connection = await this.connections.get(workspaceId);
    if (!connection || !UUID.test(connection.memberId))
      throw new Error('This team workspace is not saved on this device.');
    return connection.memberId;
  }

  async previewWhiteboardPromotion(input: { workspaceId: string; projectId: string; expectedMemberId?: string; nodeId: string;
    targetColumnId: string; existingCardId?: string | null }): Promise<TeamWhiteboardPromotionPreview> {
    if (![input.projectId, input.nodeId, input.targetColumnId].every((id) => UUID.test(id)) ||
      (input.existingCardId != null && !UUID.test(input.existingCardId)))
      throw new Error('Invalid Whiteboard promotion.');
    const value = record(await this.projectRead(input,
      `/v1/projects/${input.projectId}/whiteboard/promotions/preview`,
      { nodeId: input.nodeId, targetColumnId: input.targetColumnId,
        existingCardId: input.existingCardId ?? null }));
    return checkedPromotionPreview(value, input);
  }

  async acceptWhiteboardPromotion(input: { workspaceId: string; projectId: string; expectedMemberId?: string; nodeId: string;
    targetColumnId: string; previewToken: string; mutationId: string;
    existingCardId?: string | null }): Promise<TeamWhiteboardPromotionResult> {
    if (![input.projectId, input.nodeId, input.targetColumnId, input.mutationId].every((id) => UUID.test(id)) ||
      !SHA256.test(input.previewToken) ||
      (input.existingCardId != null && !UUID.test(input.existingCardId))) throw new Error('Invalid Whiteboard promotion.');
    const value = record(await this.projectRead(input,
      `/v1/projects/${input.projectId}/whiteboard/promotions`, {
        nodeId: input.nodeId, targetColumnId: input.targetColumnId,
        previewToken: input.previewToken, mutationId: input.mutationId,
        existingCardId: input.existingCardId ?? null,
      }));
    if (!value || value.projectId !== input.projectId || value.nodeId !== input.nodeId ||
      typeof value.cardId !== 'string' || !UUID.test(value.cardId) ||
      (input.existingCardId != null && value.cardId !== input.existingCardId) ||
      !Number.isSafeInteger(value.revision) || typeof value.repeated !== 'boolean')
      throw new Error('Coordinator returned an invalid Whiteboard promotion result.');
    return value as unknown as TeamWhiteboardPromotionResult;
  }

  async setWhiteboardSelection(input: { workspaceId: string; projectId: string; clientId: string;
    nodeIds: string[] }): Promise<TeamWhiteboardSelectionMember[]> {
    if (!UUID.test(input.projectId) || !UUID.test(input.clientId) ||
      !Array.isArray(input.nodeIds) || input.nodeIds.length > 20 || input.nodeIds.some((id) => !UUID.test(id)))
      throw new Error('Invalid Whiteboard selection.');
    const value = record(await this.authenticated(input.workspaceId,
      `/v1/projects/${input.projectId}/whiteboard/selection`,
      { clientId: input.clientId, nodeIds: input.nodeIds }));
    if (!value || !Array.isArray(value.members) || value.members.length > 100 ||
      value.members.some((member: unknown) => !record(member) ||
        !UUID.test(String(record(member)?.memberId)) || !UUID.test(String(record(member)?.clientId)) ||
        !Array.isArray(record(member)?.nodeIds))) throw new Error('Coordinator returned an invalid Whiteboard selection.');
    return value.members as TeamWhiteboardSelectionMember[];
  }

  /** `all` loads every open card, `first` and the default the bounded list. An older team server always answers with its first 200. */
  async board(input: { workspaceId: string; projectId: string; focusCardId?: string; expectedMemberId?: string; cards?: 'all' | 'first';
    /** Adds what the board does not show, and whether the focused card is settled. Older team servers answer without both. */
    results?: 'all' }):
    Promise<CollaborativeTeamBoard> {
    if (!UUID.test(input.projectId) || (input.focusCardId !== undefined && !UUID.test(input.focusCardId)))
      throw new Error('Invalid team project.');
    const all = input.cards === 'all';
    const query = new URLSearchParams({ ...(input.focusCardId && { focusCardId: input.focusCardId }), ...(all && { cards: 'all' }),
      ...(input.results && { results: input.results }) }).toString();
    return checkedBoard(await this.projectRead(input, `/v1/projects/${input.projectId}/board${query && '?' + query}`, undefined, 15_000,
      all ? MAX_BOARD_RESPONSE : MAX_RESPONSE), all ? MAX_FULL_TEAM_BOARD_CARDS : MAX_TEAM_BOARD_CARDS);
  }

  private async cardCreationSession({ workspaceId, expectedMemberId }: { workspaceId: string; expectedMemberId?: string },
    expectedSession?: { memberId: string; fingerprint: string }) {
    const session = await this.checkoutSession(workspaceId, expectedSession);
    if (expectedMemberId !== undefined && session.memberId !== expectedMemberId)
      throw new TeamRemoteAccessDeniedError(403);
    return session;
  }

  async createCard(input: { workspaceId: string; projectId: string; expectedMemberId?: string; columnId: string; title: string;
    mutationId: string; details?: TeamCardDetails; manualOnly?: boolean; onBehalfOf?: ChatCardSource },
    /** False: the caller keeps the command itself and repeats it. */ keep = true,
    expectedSession?: { memberId: string; fingerprint: string }): Promise<{ cardId: string; repeated: boolean }> {
    // Manual creations keep their own command and recheck the target before each retry.
    const manual = input.manualOnly;
    const source = input.onBehalfOf === undefined ? undefined : checkedChatCardSource(input.onBehalfOf);
    if (![input.projectId, input.columnId, input.mutationId].every((id) => UUID.test(id)) ||
      (source && (manual !== true || keep !== false)) ||
      (manual !== undefined && typeof manual !== 'boolean') ||
      typeof input.title !== 'string' || !input.title.trim() || input.title.length > 160 ||
      /[\x00-\x1f\x7f]/.test(input.title)) throw new Error('Invalid team card creation.');
    const outbox = keep && !manual ? this.cardCreateOutbox : undefined;
    const entered = input.details && checkedCardDetails(input.details);
    if (entered && withheldCardDescription(entered.description)) throw Error(CARD_DETAILS_PROTECTED);
    const details = entered && !emptyCardDetails(entered) && { details: entered };
    const session = await this.cardCreationSession(input, expectedSession);
    const requireManualSupport = async () => {
      const workspace = record(await this.authenticated(input.workspaceId, '/v1/workspace', undefined, MAX_RESPONSE, session.memberId, 15_000, session));
      const capabilities = record(workspace?.protocolCapabilities);
      if (capabilities?.manualCardCreation !== 1 || source && capabilities.chatCardCreation !== 1)
        throw Error(MANUAL_CARD_UNSUPPORTED);
    };
    if (manual) await requireManualSupport();
    const scope = { workspaceId: input.workspaceId, projectId: input.projectId,
      memberId: session.memberId, mutationId: input.mutationId };
    if (outbox) await outbox.enqueue({ ...scope,
      columnId: input.columnId, title: input.title.trim(), cardId: null, ...details });
    // On a downgrade between check and POST a chat command must lack both earlier column fields.
    const target = source ? { chatColumnId: input.columnId, onBehalfOf: source }
      : manual ? { manualColumnId: input.columnId } : { columnId: input.columnId };
    let response: unknown;
    try { response = await this.authenticated(input.workspaceId,
      `/v1/projects/${input.projectId}/cards`, { ...target,
        title: input.title.trim(), mutationId: input.mutationId, ...details }, MAX_RESPONSE, session.memberId, 15_000, session); }
    catch (error) {
      // On rollback, explain the missing capability without repeating the write.
      if (manual && error instanceof Error && error.message === 'Coordinator request failed (HTTP 400).')
        await requireManualSupport();
      // HTTP 400, 413 and a missing label are definitive rejections: the server transaction never created a card.
      if (outbox && error instanceof Error &&
        ['Coordinator request failed (HTTP 400).', CARD_DETAILS_TOO_LARGE, PROJECT_LABEL_REFUSED.changed].includes(error.message))
        await outbox.reject(scope);
      throw error;
    }
    await this.checkoutSession(input.workspaceId, session);
    const value = record(response);
    if (!value || typeof value.cardId !== 'string' || !UUID.test(value.cardId) ||
      typeof value.repeated !== 'boolean')
      throw new Error('Coordinator returned an invalid team card creation result.');
    if (outbox) {
      await outbox.confirm(scope, value.cardId);
      await this.checkoutSession(input.workspaceId, session);
    }
    return { cardId: value.cardId, repeated: value.repeated };
  }

  async managerReviewTask(input: ReviewTaskCommand, current?: () => boolean,
    expected?: { memberId: string; fingerprint: string }) {
    const command = checkedReviewCommand(input);
    const { workspaceId, projectId, expectedMemberId } = command;
    const session = await this.checkoutSession(workspaceId, expected);
    if (session.memberId !== expectedMemberId) throw new TeamRemoteAccessDeniedError(403);
    const response = await this.authenticated(workspaceId, '/v1/projects/' + projectId + '/manager/review-task',
      { ...command }, 2048, expectedMemberId, 15_000, session, false, current);
    await this.checkoutSession(workspaceId, session);
    const receipt = checkedReviewReceipt(response, command);
    if (command.action === 'create' && receipt?.digest !== createHash('sha256').update(JSON.stringify(command)).digest('hex'))
      throw Error(TEAM_ORDER_INVALID);
    return receipt;
  }

  async insertCardBefore(input: TeamCardBefore): Promise<TeamRunOrderResult> {
    const command = checkedTeamCardBefore(input);
    if (suspiciousTeamPlanText(command.title)) throw Error(TEAM_ORDER_INVALID);
    const { workspaceId, projectId, expectedMemberId, columnId, title, childCardId, expectedChildRevision, mutationId } = command;
    const session = await this.checkoutSession(workspaceId);
    if (session.memberId !== expectedMemberId) throw new TeamRemoteAccessDeniedError(403);
    const scope = { projectId, workspaceId, memberId: expectedMemberId, mutationId };
    await this.cardCreateOutbox?.enqueue({ ...scope, columnId, title, cardId: null, before: { childCardId, expectedChildRevision } });
    let response: unknown;
    try {
      response = await this.authenticated(workspaceId, `/v1/projects/${projectId}/manager/predecessor`,
        { ...command }, 2048, expectedMemberId, 15_000, session);
    } catch (reason) {
      // Only a definitive rejection can clear a command that might already have reached the server.
      if (reason instanceof Error && [TEAM_ORDER_CHANGED, TEAM_ORDER_CYCLE, TEAM_ORDER_LOCKED, TEAM_ORDER_INVALID,
        'Coordinator request failed (HTTP 404).', 'Coordinator request failed (HTTP 405).'].includes(reason.message))
        await this.cardCreateOutbox?.reject(scope);
      throw reason;
    }
    await this.checkoutSession(workspaceId, session);
    const cardId = record(response)?.prerequisiteCardId;
    if (typeof cardId !== 'string') throw Error(TEAM_ORDER_INVALID);
    const result = checkedTeamRunOrderResult(response, newPrerequisite(command, cardId));
    await this.cardCreateOutbox?.confirm(scope, cardId);
    return result;
  }

  async pendingCardCreate(input: { workspaceId: string; projectId: string; expectedMemberId?: string }): Promise<PendingTeamCardCreate | null> {
    if (!UUID.test(input.projectId) || !this.cardCreateOutbox) throw new Error('Team card recovery is unavailable.');
    const session = await this.cardCreationSession(input);
    const pending = await this.cardCreateOutbox.get({ workspaceId: input.workspaceId, projectId: input.projectId, memberId: session.memberId });
    if (!pending) {
      await this.checkoutSession(input.workspaceId, session);
      return null;
    }
    // A saved local command must not reveal a title after access or plan-acceptance was revoked.
    const workspace = await this.workspace(input.workspaceId, session);
    if (workspace.member.id !== session.memberId ||
      (await this.checkoutSession(input.workspaceId)).fingerprint !== session.fingerprint)
      throw new Error('Team account changed before the request was sent.');
    if (!['owner', 'admin'].includes(workspace.member.role) ||
      !workspace.projects.some((project) => project.id === input.projectId && !project.archived && project.canAcceptPlan
        && (!pending.before || project.canManageTask)))
      throw new Error('Team card creation is no longer permitted.');
    return pending;
  }

  async acknowledgeCardCreate(input: { workspaceId: string; projectId: string; expectedMemberId?: string;
    mutationId: string; cardId: string }): Promise<void> {
    if (![input.projectId, input.mutationId, input.cardId].every((id) => UUID.test(id)) || !this.cardCreateOutbox)
      throw new Error('Invalid team card recovery.');
    const session = await this.cardCreationSession(input);
    await this.cardCreateOutbox.acknowledge({ workspaceId: input.workspaceId, projectId: input.projectId,
      memberId: session.memberId, mutationId: input.mutationId, cardId: input.cardId });
    await this.checkoutSession(input.workspaceId, session);
  }

  private calendarRequest(scope: TeamCalendarScope, body?: Record<string, unknown>) {
    // IPC callers must never fall back to the currently saved account for another member's calendar.
    if (!UUID.test(scope.workspaceId) || !UUID.test(scope.expectedMemberId)) throw new TeamRemoteAccessDeniedError(403);
    if (!UUID.test(scope.projectId)) throw new Error('Invalid team calendar project.');
    return this.projectRead(scope, `/v1/projects/${scope.projectId}/calendar/events`, body, undefined, MAX_CALENDAR);
  }

  async calendarEvents(input: TeamCalendarScope): Promise<TeamCalendarSnapshot> {
    const value = record(await this.calendarRequest(input));
    if (!value || value.projectId !== input.projectId || !Array.isArray(value.events) ||
      value.events.length > 500 || typeof value.truncated !== 'boolean' ||
      typeof value.observedAt !== 'string' || !Number.isFinite(Date.parse(value.observedAt)))
      throw new Error('Coordinator returned an invalid team calendar.');
    return { projectId: input.projectId, observedAt: value.observedAt,
      ...(value.supportsManagerLead === true && { supportsManagerLead: true }),
      truncated: value.truncated, events: value.events.map((item) => checkedCalendarEvent(item, input.projectId)) };
  }

  async saveCalendarEvent(input: TeamCalendarScope & TeamCalendarMutationInput): Promise<TeamCalendarMutationResult> {
    if (!UUID.test(input.mutationId) || input.managerLeadMinutes != null && !validReminderLead(input.managerLeadMinutes))
      throw new Error('Invalid team calendar event.');
    const value = record(await this.calendarRequest(input, {
      eventId: input.eventId, expectedRevision: input.expectedRevision, mutationId: input.mutationId,
      // Old servers require kind, so they cannot silently accept the save and drop an explicit reminder.
      ...(input.managerLeadMinutes === undefined ? { kind: input.kind } :
        { reminderKind: input.kind, managerLeadMinutes: input.managerLeadMinutes }),
      title: input.title, startsAt: input.startsAt, endsAt: input.endsAt,
      timeZone: input.timeZone, agenda: input.agenda, participantIds: input.participantIds,
      cardId: input.cardId, cancelled: input.cancelled,
    }));
    if (!value || typeof value.repeated !== 'boolean')
      throw new Error('Coordinator returned an invalid team calendar result.');
    const event = checkedCalendarEvent(value.event, input.projectId);
    if (input.managerLeadMinutes !== undefined && ((event.managerLeadMinutes ?? null) !== input.managerLeadMinutes ||
      event.kind !== input.kind || event.startsAt !== input.startsAt || event.endsAt !== input.endsAt ||
      (input.eventId !== null && event.id !== input.eventId) || event.revision !== input.expectedRevision + 1 ||
      Boolean(event.cancelledAt) !== input.cancelled)) throw Error('Coordinator returned an invalid team calendar result.');
    return { event, repeated: value.repeated };
  }

  async memberRunEvents(input: { workspaceId: string; expectedMemberId?: string; projectId: string; afterSequence?: number;
    beforeSequence?: number }):
    Promise<{ events: TeamMemberRunEvent[]; hasMore: boolean }> {
    const after = input.afterSequence ?? 0;
    const before = input.beforeSequence ?? 0;
    if (!UUID.test(input.projectId) || !Number.isSafeInteger(after) || after < 0 ||
      !Number.isSafeInteger(before) || before < 0 || (after > 0 && before > 0))
      throw new Error('Invalid member event cursor.');
    return checkedMemberRunEvents(await this.projectRead(input,
      `/v1/projects/${input.projectId}/member-runs/events?after=${after}&before=${before}`),
    after, input.projectId, before);
  }

  async cardRunEvents(input: { workspaceId: string; expectedMemberId?: string; projectId: string; cardId: string;
    beforeSequence?: number; runId?: string }): Promise<TeamCardRunEventPage> {
    const before = input.beforeSequence ?? 0;
    if (!UUID.test(input.projectId) || !UUID.test(input.cardId) || !Number.isSafeInteger(before) || before < 0 ||
      (input.runId !== undefined && !UUID.test(input.runId)))
      throw new Error('Invalid card event cursor.');
    return checkedTeamCardRunEvents(await this.projectRead(input,
      `/v1/projects/${input.projectId}/cards/${input.cardId}/member-run-events?before=${before}${input.runId ? `&run=${input.runId}` : ''}`),
    input.projectId, input.cardId, before, input.runId);
  }

  async activeMemberRuns(input: { workspaceId: string; expectedMemberId?: string; projectId: string }): Promise<TeamActiveMemberRunPage> {
    if (!UUID.test(input.projectId)) throw new Error('Invalid team project.');
    return checkedTeamActiveMemberRunPage(await this.projectRead(input,
      `/v1/projects/${input.projectId}/member-runs/active`), input.projectId);
  }

  private async projectRead(scope: { workspaceId: string; expectedMemberId?: string; includeWorkAreas?: true }, path: string,
    query?: Record<string, unknown>, timeout = 15_000, limit = MAX_RESPONSE) {
    const { workspaceId, expectedMemberId } = scope;
    if (expectedMemberId === undefined) return this.authenticated(workspaceId, path, query, limit, undefined, timeout);
    if (!UUID.test(expectedMemberId)) throw new TeamRemoteAccessDeniedError(403);
    const session = await this.checkoutSession(workspaceId);
    if (session.memberId !== expectedMemberId) throw new TeamRemoteAccessDeniedError(403);
    try {
      return await this.authenticated(workspaceId, path, query, limit, expectedMemberId, timeout, session, scope.includeWorkAreas === true);
    } finally {
      // Even a transport error must not leave the previous member's data visible after a switch.
      await this.checkoutSession(workspaceId, session);
    }
  }

  async teamManagerCoordination(input: TeamManagerScope & { expectedMemberId?: string; includeWorkAreas?: true }) {
    if (![input.workspaceId, input.projectId].every((id) => UUID.test(id))) throw new Error(invalidCoordination);
    return checkedManagerOverview(await this.projectRead(input,
      `/v1/projects/${input.projectId}/manager/coordination`), input);
  }

  async changeTeamWorkArea(input: AreaCommand) {
    const cmd = areaCommand(input);
    const result = checkedWorkAreas(await this.projectRead(cmd, '/v1/projects/' + cmd.projectId + '/work-areas',
      { ...cmd }, 15_000, 16_384), cmd);
    const list = result.lists.find(item => item.area === cmd.area)!;
    const row = list.requests.find(item => item.cardId === cmd.cardId);
    if (list.revision <= cmd.expectedRevision || (cmd.action === 'request'
      ? !row?.mine || row.state !== 'requested' || row.reason !== cmd.reason || row.cardRevision !== cmd.cardRevision
      : cmd.action === 'coordinate' ? row?.id !== cmd.requestId || row.state !== 'coordinating' ||
        row.cardRevision !== cmd.cardRevision || row.startsAt !== result.observedAt ||
        row.expiresAt !== result.observedAt + cmd.hours * 3_600_000
      : !!row || list.requests.some(item => item.id === cmd.requestId))) throw Error('Unconfirmed team area change.');
    return result;
  }

  async analyzeTeamCoordination(input: TeamManagerAnalysis) {
    const { workspaceId, projectId, expectedManagerId, expectedManagerRevision } = input;
    if (![workspaceId, projectId].every((id) => UUID.test(id)) || typeof expectedManagerId !== 'string' ||
      !expectedManagerId || !Number.isSafeInteger(expectedManagerRevision) || expectedManagerRevision < 1)
      throw new Error(invalidCoordination);
    return checkedManagerProposals(await this.projectRead(input,
      `/v1/projects/${projectId}/manager/coordination`, { workspaceId, expectedManagerId, expectedManagerRevision },
      100_000), 'manager');
  }

  async teamManagerBrief(input: Parameters<StudioAPI['teamManagerBrief']>[0]): Promise<TeamManagerBrief> {
    if (!UUID.test(input.projectId)) throw new Error('Invalid team project.');
    if (!UUID.test(input.expectedMemberId)) throw new TeamRemoteAccessDeniedError(403);
    const item = record(await this.projectRead(input, `/v1/projects/${input.projectId}/manager/brief`, { language: input.language }, 100_000));
    if (!item || item.projectId !== input.projectId || typeof item.generated !== 'boolean' ||
      typeof item.summary !== 'string' || !item.summary.trim() || item.summary.length > 1_000 ||
      typeof item.observedAt !== 'string' || !Number.isFinite(Date.parse(item.observedAt)) ||
      !Array.isArray(item.sources) || item.sources.length > 10 ||
      (item.generated && item.sources.length === 0) || (!item.generated && item.sources.length !== 0))
      throw new Error('Coordinator returned an invalid manager brief.');
    const sources = checkedMemberRunEvents({ events: item.sources, hasMore: false }, 0, input.projectId).events;
    return { projectId: input.projectId, generated: item.generated, summary: item.summary, language: answerLanguage(item.language),
      observedAt: item.observedAt, sources };
  }

  async listTeamManagerReplies(input: { workspaceId: string; projectId: string; expectedMemberId: string;
    topicCardId: string | null }): Promise<TeamManagerReply[]> {
    if (!UUID.test(input.projectId) || (input.topicCardId !== null && !UUID.test(input.topicCardId)))
      throw new Error('Invalid team manager reply scope.');
    const topic = input.topicCardId === null ? 'general' : `card:${input.topicCardId}`;
    const value = record(await this.discussionRequest(input,
      `/v1/projects/${input.projectId}/discussion/manager-replies?topic=${encodeURIComponent(topic)}`));
    if (!value || !Array.isArray(value.replies) || value.replies.length > 100)
      throw new Error('Coordinator returned invalid manager replies.');
    return value.replies.map((reply: unknown) => {
      const checked = checkedTeamManagerReply(reply, input.projectId);
      if (checked.topicCardId !== input.topicCardId)
        throw new Error('Coordinator returned a manager reply for another topic.');
      return checked;
    });
  }

  async teamManagerReplySource(input: { workspaceId: string; projectId: string; expectedMemberId: string; replyId: string;
    messageId: string; topicCardId: string | null }): Promise<TeamManagerReplySource> {
    if (![input.projectId, input.replyId, input.messageId].every((id) => UUID.test(id)) ||
      (input.topicCardId !== null && !UUID.test(input.topicCardId)))
      throw new Error('Invalid manager reply source request.');
    const topic = input.topicCardId === null ? 'general' : `card:${input.topicCardId}`;
    return checkedTeamManagerReplySource(await this.discussionRequest(input,
      `/v1/projects/${input.projectId}/discussion/manager-replies/${input.replyId}/sources/${input.messageId}` +
      `?topic=${encodeURIComponent(topic)}`), input);
  }

  async requestTeamManagerReply(input: Parameters<StudioAPI['requestTeamManagerReply']>[0]): Promise<TeamManagerReplyResult> {
    if (!UUID.test(input.projectId) || !UUID.test(input.sourceMessageId) || !UUID.test(input.mutationId) ||
      !validManagerExpectation(input) ||
      typeof input.question !== 'string' || !input.question.trim() || input.question.length > 600)
      throw new Error('Invalid team manager reply request.');
    const value = record(await this.discussionRequest(input,
      `/v1/projects/${input.projectId}/discussion/manager-replies`, {
        sourceMessageId: input.sourceMessageId, question: input.question, mutationId: input.mutationId,
        expectedManagerRevision: input.expectedManagerRevision, expectedManagerId: input.expectedManagerId,
        includeDescriptions: input.includeDescriptions, language: input.language,
      }, 100_000));
    if (!value || typeof value.repeated !== 'boolean')
      throw new Error('Coordinator returned an invalid manager reply receipt.');
    const reply = checkedTeamManagerReply(value.reply, input.projectId);
    if (reply.sourceMessageId !== input.sourceMessageId || reply.mutationId !== input.mutationId ||
      reply.question !== input.question.trim() || Boolean(reply.usesDescriptions) !== Boolean(input.includeDescriptions))
      throw new Error('Coordinator returned an unrelated manager reply.');
    return { reply, repeated: value.repeated };
  }

  async teamManagerSettings(workspaceId: string, expectedMemberId?: string): Promise<TeamManagerSettings> {
    if (!UUID.test(workspaceId)) throw new Error('Invalid team workspace.');
    return checkedTeamManagerSettings(await this.projectRead({ workspaceId, expectedMemberId },
      '/v1/workspace/manager'), workspaceId);
  }

  async saveTeamManagerSettings(input: { workspaceId: string; expectedMemberId?: string; expectedRevision: number;
    agentId: string | null; model: string | null; effort: ColumnEffort | null;
    initiative: TeamManagerInitiative; memberQuestionsEnabled?: boolean }): Promise<TeamManagerSettings> {
    if (!UUID.test(input.workspaceId) || !Number.isSafeInteger(input.expectedRevision) ||
      input.expectedRevision < 0) throw new Error('Invalid team manager settings.');
    return checkedTeamManagerSettings(await this.projectRead(input,
      '/v1/workspace/manager', { expectedRevision: input.expectedRevision, agentId: input.agentId,
        model: input.model, effort: input.effort, initiative: input.initiative,
        memberQuestionsEnabled: input.memberQuestionsEnabled }), input.workspaceId);
  }

  async reserveMemberRun(input: { workspaceId: string; projectId: string; cardId: string; deviceId: string; expectedMemberId?: string;
    replayOnly?: { runId: string; revision: number };
    expectedRevision: number; mutationId: string; coordinationVersion?: number; stepDigest?: string; repository?: RunRepository; agent?: TeamAgentSetting; access?: 'read-only' }):
    Promise<{ run: TeamMemberRun; repeated: boolean; coordination?: TeamCoordinationRef; stepDigest?: string; repository?: RunRepository }> {
    if (![input.projectId, input.cardId, input.deviceId, input.mutationId].every((value) => UUID.test(value)) ||
      !Number.isSafeInteger(input.expectedRevision) || input.expectedRevision < 0) throw new Error('Invalid member run request.');
    const replay = input.replayOnly;
    if (replay !== undefined && (!replay || typeof replay.runId !== 'string' || !UUID.test(replay.runId) ||
        !Number.isSafeInteger(replay.revision) || replay.revision < 2 || input.access !== undefined ||
        input.agent !== undefined || input.repository !== undefined || input.stepDigest !== undefined))
      throw Error('Invalid member run request.');
    const repository = checkedRunRepository(input.repository);
    const value = record(await this.authenticated(input.workspaceId,
      `/v1/projects/${input.projectId}/cards/${input.cardId}/member-runs`,
      { deviceId: input.deviceId, expectedRevision: input.expectedRevision, mutationId: input.mutationId, repository,
        ...(replay && { replayOnly: { runId: replay.runId, revision: replay.revision } }),
        ...(input.agent && { agent: checkedTeamAgent(input.agent) }), ...(input.access && { access: 'read-only' }),
        coordinationVersion: input.coordinationVersion, stepDigest: input.stepDigest }, MAX_RESPONSE, input.expectedMemberId));
    if (!value || typeof value.repeated !== 'boolean' || ((repository || replay) && (value.coordination !== undefined || value.stepDigest !== undefined)))
      throw new Error('Coordinator returned an invalid member run reservation.');
    const binding = record(value.coordination);
    if (value.coordination !== undefined && (!binding || typeof binding.id !== 'string' || !UUID.test(binding.id)
      || !Number.isSafeInteger(binding.revision) || Number(binding.revision) < 1)) throw new Error('Ungültige Team-Absprache.');
    const run = checkedMemberRun(value.run, input.projectId, true);
    requireRunRepository(repository, value.repository, run.baseCommit);
    return { run, repeated: value.repeated, ...(repository && { repository }),
      ...checkedStepDigest(value.stepDigest),
      ...(binding ? { coordination: { id: String(binding.id), revision: Number(binding.revision) } } : {}) };
  }

  async memberRunForCard(input: { workspaceId: string; projectId: string; cardId: string },
    expected?: { memberId: string; fingerprint: string }):
    Promise<TeamMemberRunSummary | null> {
    if (!UUID.test(input.projectId) || !UUID.test(input.cardId)) throw new Error('Invalid member run target.');
    const value = record(await this.authenticated(input.workspaceId,
      `/v1/projects/${input.projectId}/cards/${input.cardId}/member-runs`, undefined, MAX_RESPONSE,
      expected?.memberId, 15_000, expected));
    if (!value || !Object.hasOwn(value, 'run')) throw new Error('Coordinator returned an invalid member run status.');
    if (value.run === null) return null;
    const source = record(value.run)?.replaySource;
    const run = checkedMemberRun(value.run, input.projectId, false);
    if (run.workspaceId !== input.workspaceId || run.cardId !== input.cardId)
      throw new Error('Coordinator returned an unrelated member run status.');
    if (source !== undefined) {
      if ((await this.checkoutSession(input.workspaceId, expected)).memberId !== run.actorId)
        throw new TeamRemoteAccessDeniedError(403);
      run.replaySource = checkedReplaySource(source, run);
    }
    return run;
  }

  async requestMemberRunStop(input: { workspaceId: string; projectId: string; runId: string; mutationId: string }):
    Promise<{ run: TeamMemberRunSummary; repeated: boolean }> {
    if (![input.projectId, input.runId, input.mutationId].every((value) => UUID.test(value)))
      throw new Error('Invalid member run stop request.');
    const value = record(await this.authenticated(input.workspaceId,
      `/v1/projects/${input.projectId}/member-runs/${input.runId}/stop-request`, { mutationId: input.mutationId }));
    if (!value || typeof value.repeated !== 'boolean') throw new Error('Coordinator returned an invalid stop request.');
    const run = checkedMemberRun(value.run, input.projectId, false);
    if (run.id !== input.runId || !run.stopRequestedAt) throw new Error('Coordinator returned an invalid stop request.');
    return { run, repeated: value.repeated };
  }

  async memberRunCollisions(input: { workspaceId: string; projectId: string; runId: string }):
    Promise<TeamMemberCollisionAssessment> {
    if (!UUID.test(input.projectId) || !UUID.test(input.runId)) throw new Error('Invalid member collision target.');
    return checkedMemberCollisions(await this.authenticated(input.workspaceId,
      `/v1/projects/${input.projectId}/member-runs/${input.runId}/collisions`), input.runId);
  }

  /** Upload bytes only after the caller deliberately prepared and approved this exact package. */
  async uploadMemberResult(input: { workspaceId: string; manifest: MemberTransferManifest;
    bundle: Buffer; allowOwnerShare?: true }, checkSession?: () => void): Promise<MemberTransferReceipt> {
    const manifest = checkedMemberTransferManifest(input.manifest);
    if (manifest.workspaceId !== input.workspaceId || !Buffer.isBuffer(input.bundle) ||
      input.bundle.length !== manifest.bundleBytes ||
      createHash('sha256').update(input.bundle).digest('hex') !== manifest.bundleSha256) {
      throw new Error('Member result bundle does not match its approved manifest.');
    }
    const connection = await this.connections.get(input.workspaceId);
    checkSession?.();
    if (!connection || connection.memberId !== manifest.memberId) {
      throw new Error('This member cannot share that result from this device.');
    }
    const encoded = Buffer.from(JSON.stringify(manifest)).toString('base64url');
    if (encoded.length > MAX_MEMBER_MANIFEST_HEADER) throw new Error('Member result manifest is too large.');
    const target = `${connection.coordinatorUrl}/v1/projects/${manifest.projectId}/member-results/${manifest.transferId}`;
    let response: Response;
    try {
      response = await this.guardedRequest(target, {
        method: 'PUT', headers: { Authorization: `Bearer ${connection.credential}`,
          'Content-Type': 'application/octet-stream', 'X-Branchloom-Manifest': encoded,
          ...input.allowOwnerShare === true && { 'X-Branchloom-Owner-Share': '1' } },
        body: new Uint8Array(input.bundle), signal: AbortSignal.timeout(PACKAGE_TIME),
      }, undefined, checkSession);
    } catch {
      checkSession?.();
      throw new Error('Member result upload status is uncertain. Check this transfer ID before retrying the same package.');
    }
    if (response.status === 401 || response.status === 403) throw new Error('Team result sharing was revoked or denied.');
    if (response.status === 409) throw new Error('Member result transfer conflicts with an existing transfer or changed run.');
    if (response.status >= 500) throw new Error('Member result upload status is uncertain. Check this transfer ID before retrying the same package.');
    if (response.status === 413) throw new Error('The team server has no room left for results. Your result stays on this device.');
    if (response.status === 422) throw new Error('The team server has three results of this run already. Let the card run again to send another one.');
    if (response.status === 429) throw new Error('The team server takes no more results right now. Try again later. Your result stays on this device.');
    if (!response.ok) throw new Error(`Coordinator rejected the member result (HTTP ${response.status}).`);
    let receipt: MemberTransferReceipt;
    try { receipt = checkedMemberTransferReceipt(await limitedJson(response)); }
    catch { throw new Error('Member result upload status is uncertain. Check this transfer ID before retrying the same package.'); }
    if (!sameMemberTransfer(receipt.manifest, manifest)) {
      throw new Error('Coordinator returned a receipt for a different member result. Check this transfer ID before retrying.');
    }
    return receipt;
  }

  /** An uncertain upload must be resolved by this exact ID before another upload attempt. */
  async memberResultReceipt(input: { workspaceId: string; projectId: string;
    transferId: string }): Promise<MemberTransferReceipt | null> {
    if (![input.workspaceId, input.projectId, input.transferId].every((id) => UUID.test(id))) {
      throw new Error('Invalid member result receipt target.');
    }
    const connection = await this.connections.get(input.workspaceId);
    if (!connection) throw new Error('This team workspace is not saved on this device.');
    let response: Response;
    try {
      response = await this.guardedRequest(`${connection.coordinatorUrl}/v1/projects/${input.projectId}/member-results/${input.transferId}`, {
        method: 'GET', headers: { Authorization: `Bearer ${connection.credential}` },
        signal: AbortSignal.timeout(15_000),
      });
    } catch { throw new Error('Coordinator is unavailable. The member result receipt remains uncertain.'); }
    if (response.status === 404) return null;
    if (response.status === 401 || response.status === 403) throw new Error('Team result sharing was revoked or denied.');
    if (!response.ok) throw new Error(`Coordinator receipt request failed (HTTP ${response.status}).`);
    const receipt = checkedMemberTransferReceipt(await limitedJson(response));
    if (receipt.manifest.workspaceId !== input.workspaceId || receipt.manifest.projectId !== input.projectId ||
      receipt.manifest.transferId !== input.transferId || receipt.manifest.memberId !== connection.memberId) {
      throw new Error('Coordinator returned a receipt for another member result.');
    }
    return receipt;
  }

  /** What was handed over in a cloud project: for the owner everything, for a member only the own results. */
  async memberResults(scope: { workspaceId: string; projectId: string; expectedMemberId?: string }): Promise<MemberResult[]> {
    if (![scope.workspaceId, scope.projectId].every(id => UUID.test(id))) throw new Error('Invalid member result receipt target.');
    const value = record(await this.projectRead(scope, `/v1/projects/${scope.projectId}/member-results`, undefined, 15_000, MAX_RESULT_LIST));
    if (!Array.isArray(value?.results) || value.results.length > 50) throw new Error(INVALID_RESULTS);
    return value.results.map((item: unknown): MemberResult => {
      const row = record(item), { decision, decidedAt, missing, removed, daysLeft, correction, outdated, ...given } = row ?? {}, receipt = checkedMemberTransferReceipt(given);
      if (receipt.manifest.workspaceId !== scope.workspaceId || receipt.manifest.projectId !== scope.projectId || !resultDecision(decision) ||
        (decision === null ? decidedAt !== null : typeof decidedAt !== 'string' || !Number.isFinite(Date.parse(decidedAt)))) throw new Error(INVALID_RESULTS);
      return { ...receipt, decision, decidedAt: decidedAt as string | null, ...(correction === true && { correction }), ...(correction === true && outdated === true && !decision && { outdated: true as const }), ...(missing === true && { missing }), ...(removed === true && { removed }),
        ...(Number.isSafeInteger(daysLeft) && Number(daysLeft) > 0 && { daysLeft: Number(daysLeft) }) };
    });
  }

  /** The bytes of one listed result. Nothing is kept unless they are exactly what the receipt names. */
  async manageOwnerCopy(input: ManageOwnerCopy, previous?: { memberId: string; fingerprint: string },
    current?: () => boolean): Promise<{ members: TeamCopyRecipient[] }> {
    const { workspaceId, projectId, expectedMemberId, transferId, expectedRevision, commit, action } = input;
    if (![workspaceId, projectId, expectedMemberId, transferId].every(coordinationId) || !validBaseId(commit) ||
      !Number.isSafeInteger(expectedRevision) || expectedRevision < 2 || (action !== 'list' &&
        ((action !== 'allow' && action !== 'revoke') || !coordinationId(input.memberId) || input.confirmed !== true ||
          typeof input.token !== 'string' || !/^[0-9a-f]{64}$/.test(input.token)))) throw Error(INVALID_RESULTS);
    const session = await this.checkoutSession(workspaceId, previous);
    if (session.memberId !== expectedMemberId) throw new TeamRemoteAccessDeniedError(403);
    const value = record(await this.authenticated(workspaceId,
      `/v1/projects/${projectId}/member-results/${transferId}/release`, {
        action, expectedRevision, commit,
        ...action !== 'list' && { memberId: input.memberId, token: input.token, confirmed: true },
      }, MAX_RESPONSE, expectedMemberId, 15_000, session, false, current));
    await this.checkoutSession(workspaceId, session);
    if (!Array.isArray(value?.members)) throw Error(INVALID_RESULTS);
    const seen = new Set<string>();
    const members = value.members.map((raw): TeamCopyRecipient => {
      const row = record(raw);
      if (!row || !coordinationId(row.memberId) || seen.has(row.memberId) || row.memberId === expectedMemberId ||
        typeof row.name !== 'string' || !validProfileName(row.name) ||
        typeof row.token !== 'string' || !/^[0-9a-f]{64}$/.test(row.token) ||
        (row.grantId !== null && !coordinationId(row.grantId))) throw Error(INVALID_RESULTS);
      seen.add(row.memberId);
      return { memberId: row.memberId, name: row.name, token: row.token, grantId: row.grantId };
    });
    if (action !== 'list' && !members.some(row => row.memberId === input.memberId && (row.grantId === null) === (action === 'revoke')))
      throw Error(INVALID_RESULTS);
    return { members };
  }

  /** No inbox, history, pending package or grant for another member is exposed by this read. */
  async currentOwnerCopy(scope: Required<TeamAgentScope>) {
    const { workspaceId, projectId, expectedMemberId } = scope;
    if (![workspaceId, projectId, expectedMemberId].every(coordinationId)) throw Error(INVALID_RESULTS);
    const value = record(await this.projectRead({ workspaceId, expectedMemberId },
      `/v1/projects/${projectId}/member-results/current-release`, undefined, 15_000, MAX_RESULT_LIST));
    if (value?.release === null) return null;
    const release = record(value?.release);
    if (!release || !coordinationId(release.grantId)) throw Error(INVALID_RESULTS);
    const { grantId, revision, decidedAt } = release;
    const receipt = checkedMemberTransferReceipt(release.receipt);
    const { manifest: { baseCommit, headCommit, ...other } } = receipt;
    if (other.workspaceId !== workspaceId || other.projectId !== projectId || other.memberId === expectedMemberId ||
      baseCommit === headCommit || !other.changedPaths.length || typeof revision !== 'number' ||
      !Number.isSafeInteger(revision) || revision < 2 || typeof decidedAt !== 'string' || !Number.isFinite(Date.parse(decidedAt)))
      throw Error(INVALID_RESULTS);
    return { grantId, receipt: { ...receipt, decision: 'adopted' as const, decidedAt },
      correction: { baseCommit, headCommit, expectedRevision: revision - 1 } };
  }

  async downloadOwnerCopy(scope: Required<TeamAgentScope>, receipt: MemberTransferReceipt, grantId: string): Promise<Buffer> {
    if (!coordinationId(scope.expectedMemberId) || !coordinationId(grantId)) throw Error(INVALID_RESULTS);
    return this.readPackage(scope, receipt, grantId);
  }

  async memberResultPackage(scope: TeamAgentScope, receipt: MemberTransferReceipt): Promise<Buffer> {
    return this.readPackage(scope, receipt);
  }

  private async readPackage(scope: TeamAgentScope, receipt: MemberTransferReceipt, grantId?: string): Promise<Buffer> {
    const { manifest } = checkedMemberTransferReceipt(receipt);
    if (manifest.workspaceId !== scope.workspaceId || manifest.projectId !== scope.projectId) throw new Error('Invalid member result receipt target.');
    const session = await this.checkoutSession(scope.workspaceId), connection = await this.connections.get(scope.workspaceId);
    if (!connection || connection.memberId !== session.memberId || sessionFingerprint(connection) !== session.fingerprint ||
      (scope.expectedMemberId !== undefined && session.memberId !== scope.expectedMemberId)) throw new TeamRemoteAccessDeniedError(403);
    let response: Response;
    try {
      response = await this.guardedRequest(`${connection.coordinatorUrl}/v1/projects/${scope.projectId}/member-results/${manifest.transferId}/${grantId ? 'checkout' : 'package'}`,
        { method: 'GET', headers: { Authorization: `Bearer ${connection.credential}`,
          ...grantId && { 'X-Branchloom-Grant': grantId } }, signal: AbortSignal.timeout(PACKAGE_TIME) },
        async () => { await this.checkoutSession(scope.workspaceId, session); });
    } catch (error) {
      if (error instanceof TeamRemoteAccessDeniedError) throw error;
      throw new Error(teamOutage(connection.coordinatorUrl));
    }
    if (response.status === 401 || response.status === 403) throw new TeamRemoteAccessDeniedError(response.status);
    if (response.status === 404) throw new Error(RESULT_GONE);
    if (response.status === 429) throw new Error(RESULTS_BUSY);
    if (!response.ok) throw new Error(teamOutage(connection.coordinatorUrl));
    const bytes = await limitedBytes(response, manifest.bundleBytes).catch(() => { throw new Error(RESULT_BROKEN); });
    await this.checkoutSession(scope.workspaceId, session);
    if (bytes.length !== manifest.bundleBytes || createHash('sha256').update(bytes).digest('hex') !== manifest.bundleSha256) throw new Error(RESULT_BROKEN);
    return bytes;
  }

  /** Older servers cannot verify the exact source. A generic board response is never permission. */
  async checkResultAdoption(scope: { workspaceId: string; projectId: string; expectedMemberId: string; cardId: string; runId: string; transferId: string | null }) {
    const { workspaceId, projectId, expectedMemberId, cardId, runId, transferId } = scope;
    if (![workspaceId, projectId, expectedMemberId, cardId, runId].every(coordinationId) ||
      (transferId !== null && !coordinationId(transferId))) throw Error(INVALID_RESULTS);
    const value = record(await this.projectRead(scope, `/v1/projects/${projectId}/board-reviews`,
      { action: 'check-adoption', cardId, runId, transferId }, 6_000, 2_048));
    const marker = value?.correction === undefined
      ? value?.checked === true && value.correctionChecked === undefined
      : value.correctionChecked === true && value.checked === undefined;
    if (!value || !marker || value.projectId !== projectId || value.cardId !== cardId ||
      value.runId !== runId || value.transferId !== transferId) throw Error('Bitte den Teamserver aktualisieren.');
    if (value.correction === undefined) return;
    const proof = record(value.correction);
    if (!transferId || !proof || typeof proof.accepted !== 'boolean' || !validBaseId(proof.baseCommit)
      || !validBaseId(proof.headCommit) || proof.baseCommit === proof.headCommit || typeof proof.revision !== 'number'
      || !Number.isSafeInteger(proof.revision) || proof.revision < 1 || proof.revision === Number.MAX_SAFE_INTEGER)
      throw Error(INVALID_RESULTS);
    return { accepted: proof.accepted, revision: proof.revision, baseCommit: proof.baseCommit, headCommit: proof.headCommit };
  }

  /** The owner can inspect this exact handover, even if it is outside the first page. */
  async inspectMemberCorrection(scope: { workspaceId: string; projectId: string; expectedMemberId: string;
    transferId: string; cardId: string }): Promise<{ receipt: MemberResult; revision: number;
    impact?: CorrectionImpact; amendment?: CorrectionAmendment; continuation?: CorrectionContinuation }> {
    const { workspaceId, projectId, expectedMemberId, transferId, cardId } = scope;
    if (![workspaceId, projectId, expectedMemberId, transferId, cardId].every(coordinationId)) throw Error(INVALID_RESULTS);
    const value = record(await this.projectRead(scope, `/v1/projects/${projectId}/member-results/${transferId}/inspection`,
      undefined, 15_000, MAX_RESULT_LIST));
    if (!value) throw Error(INVALID_RESULTS);
    const { revision, decision, decidedAt } = value, receipt = checkedMemberTransferReceipt(value.receipt);
    const manifest = receipt.manifest;
    if (manifest.workspaceId !== workspaceId || manifest.projectId !== projectId || manifest.transferId !== transferId
      || manifest.cardId !== cardId || !resultDecision(decision) || typeof revision !== 'number'
      || !Number.isSafeInteger(revision) || revision < 1 || revision === Number.MAX_SAFE_INTEGER
      || (decision === null ? decidedAt !== null : typeof decidedAt !== 'string' || !Number.isFinite(Date.parse(decidedAt))))
      throw Error(INVALID_RESULTS);
    const notice = (raw: unknown): CorrectionImpact | undefined => {
      if (raw === undefined) return;
      const fields = record(raw);
      if (!fields || value.outdated || decision !== null || typeof fields.token !== 'string' || !/^[0-9a-f]{64}$/.test(fields.token)
        || typeof fields.count !== 'number' || !Number.isSafeInteger(fields.count) || fields.count < 1
        || !Array.isArray(fields.titles) || fields.titles.length !== Math.min(fields.count, 5)
        || fields.titles.some(title => typeof title !== 'string' || title.length > 120 || /[\u0000-\u001f\u007f]/.test(title)))
        throw Error(INVALID_RESULTS);
      if (fields.running !== undefined && (raw !== value.impact || typeof fields.running !== 'number' ||
        !Number.isSafeInteger(fields.running) || fields.running < 1 || fields.running > fields.count))
        throw Error(INVALID_RESULTS);
      return { token: fields.token, count: fields.count, titles: fields.titles,
        ...(fields.running !== undefined && { running: fields.running }) };
    };
    const impact = notice(value.impact), earlier = notice(value.continuation);
    let continuation: CorrectionContinuation | undefined;
    if (earlier) {
      const paths = record(value.continuation)?.paths;
      if (earlier.count > 100_000 || !Array.isArray(paths) || !paths.length || paths.length > 100 ||
        paths.length !== new Set(paths).size || paths.some(p => typeof p !== 'string' || !manifest.changedPaths.includes(p)))
        throw Error(INVALID_RESULTS);
      continuation = { ...earlier, paths };
    }
    const amendment = value.amendment;
    if (amendment !== undefined && (value.outdated || decision !== null || !validCorrectionAmendment(amendment) ||
      amendment.added > manifest.changedPaths.length || manifest.changedPaths.length - amendment.added + amendment.removed < 1))
      throw Error(INVALID_RESULTS);
    if (value.outdated !== undefined && (value.outdated !== true || decision !== null)) throw Error(INVALID_RESULTS);
    return { receipt: { ...receipt, decision, decidedAt: decidedAt as string | null, ...(value.outdated === true && { outdated: true as const }) },
      revision, ...(amendment && { amendment }), ...(impact && { impact }), ...(continuation && { continuation }) };
  }

  /** Confirm only the exact transfer and project revision verified in the comparison. */
  async shareMemberCorrection(input: { workspaceId: string; projectId: string; expectedMemberId: string;
    transferId: string; cardId: string; runId: string; baseCommit: string; headCommit: string;
    expectedRevision: number; confirmed: true; expectedRunning?: number; expectedImpact?: string; expectedAmendment?: string;
    expectedContinuation?: string; expectedReplacement?: string }, expectedSession?: { memberId: string; fingerprint: string },
    current?: () => boolean) {
    const { workspaceId, projectId, expectedMemberId, transferId, cardId, runId,
      baseCommit, headCommit, expectedRevision, confirmed, expectedImpact, expectedAmendment, expectedContinuation, expectedReplacement, expectedRunning } = input;
    if (![workspaceId, projectId, expectedMemberId, transferId, cardId, runId].every(coordinationId)
      || (expectedRunning !== undefined && (!expectedImpact || !Number.isSafeInteger(expectedRunning) || expectedRunning < 1))
      || (expectedContinuation !== undefined && expectedReplacement !== undefined)
      || [expectedImpact, expectedAmendment, expectedContinuation, expectedReplacement].some(token => token !== undefined &&
        (typeof token !== 'string' || !/^[0-9a-f]{64}$/.test(token)))
      || !validBaseId(baseCommit) || !validBaseId(headCommit) || headCommit === baseCommit || confirmed !== true
      || !Number.isSafeInteger(expectedRevision) || expectedRevision < 1 || expectedRevision === Number.MAX_SAFE_INTEGER)
      throw Error(INVALID_RESULTS);
    const session = await this.checkoutSession(workspaceId, expectedSession);
    let value;
    try {
      value = record(await this.authenticated(workspaceId,
        `/v1/projects/${projectId}/member-results/${transferId}/correction`,
        { cardId, runId, baseCommit, headCommit, expectedRevision, confirmed, ...(expectedImpact && { expectedImpact }), ...(expectedRunning && { expectedRunning }),
          ...(expectedAmendment && { expectedAmendment }), ...(expectedContinuation && { expectedContinuation }),
          ...(expectedReplacement && { expectedReplacement }) }, 2_048, expectedMemberId, 15_000, session, false, current));
    } finally {
      await this.checkoutSession(workspaceId, session);
    }
    if (value?.transferId !== transferId || value.projectId !== projectId || value.runId !== runId ||
      value.cardId !== cardId || value.commit !== headCommit || value.revision !== expectedRevision + 1)
      throw Error(CORRECTION_UNKNOWN);
    return { projectId, transferId, runId, cardId, commit: headCommit, revision: expectedRevision + 1 };
  }

  /** Tells the team what became of a result. The owner's device has done it by then. */
  async decideMemberResult(scope: { workspaceId: string; projectId: string; expectedMemberId?: string; transferId: string }, answer: MemberResultAnswer): Promise<MemberResultDecisionReceipt> {
    if (![scope.workspaceId, scope.projectId, scope.transferId].every(id => UUID.test(id))) throw new Error('Invalid member result receipt target.');
    const value = record(await this.projectRead(scope, `/v1/projects/${scope.projectId}/member-results/${scope.transferId}/decision`, { decision: answer }));
    const decision = answer === 'adopted' ? answer : 'declined';
    if (value?.transferId !== scope.transferId || value.decision !== decision || typeof value.decidedAt !== 'string' || !Number.isFinite(Date.parse(value.decidedAt))) throw new Error(INVALID_RESULTS);
    return { transferId: scope.transferId, decision, decidedAt: value.decidedAt };
  }

  async claimMemberRun(input: { workspaceId: string; projectId: string; runId: string; deviceId: string; coordination?: TeamCoordinationRef;
    supplementDigest?: string; repository?: RunRepository; knowledge?: ReferenceChoice[] }):
    Promise<{ run: TeamMemberRun; claimed: boolean; stepDigest?: string; handoff?: TeamRunHandoff; repository?: RunRepository }> {
    if (![input.projectId, input.runId, input.deviceId].every((value) => UUID.test(value))) throw new Error('Invalid member run claim.');
    const repository = checkedRunRepository(input.repository);
    const value = record(await this.authenticated(input.workspaceId,
      `/v1/projects/${input.projectId}/member-runs/${input.runId}/claim`, { deviceId: input.deviceId,
        coordination: input.coordination, supplementDigest: input.supplementDigest, repository,
        knowledge: input.knowledge && checkedRunChoice(input.knowledge) }));
    if (!value || typeof value.claimed !== 'boolean' || (repository && (value.handoff !== undefined || value.stepDigest !== undefined)))
      throw new Error('Coordinator returned an invalid member run claim.');
    const run = checkedMemberRun(value.run, input.projectId, true);
    requireRunRepository(repository, value.repository, run.baseCommit);
    return { run, claimed: value.claimed, ...(repository && { repository }), ...checkedStepDigest(value.stepDigest), ...(value.handoff === undefined ? {}
      : { handoff: checkedRunHandoff(value.handoff, run.cardId, input.coordination) }) };
  }

  async reportMemberRun(input: { workspaceId: string; projectId: string; runId: string; deviceId: string;
    expectedMemberId?: string;
    state: 'running' | 'succeeded' | 'failed'; exitCode?: number | null; changedPaths?: string[]; managerProof?: TeamManagerProof; handoff?: TeamRunNotes; stopped?: true }): Promise<TeamMemberRun> {
    if (input.expectedMemberId !== undefined && (typeof input.expectedMemberId !== 'string' || !UUID.test(input.expectedMemberId)))
      throw new TeamRemoteAccessDeniedError(403);
    if (input.managerProof !== undefined && (input.state !== 'succeeded' || !validManagerProof(input.managerProof)))
      throw new Error('Invalid member run report.');
    if (![input.projectId, input.runId, input.deviceId].every((value) => UUID.test(value))) throw new Error('Invalid member run report.');
    const value = record(await this.authenticated(input.workspaceId,
      `/v1/projects/${input.projectId}/member-runs/${input.runId}/report`, {
        deviceId: input.deviceId, state: input.state, exitCode: input.exitCode ?? null,
        managerProof: input.managerProof,
        changedPaths: input.changedPaths ?? [], handoff: input.handoff, stopped: input.stopped,
      }, MAX_RESPONSE, input.expectedMemberId));
    return checkedMemberRun(value?.run, input.projectId, true);
  }

  /** What the agents of the owner already got on their own device. The hosted team server takes it once. */
  async giveAgentContext(input: { workspaceId: string; projectId: string; expectedMemberId: string }, context: AgentContext): Promise<AgentContextReceipt> {
    if (![input.workspaceId, input.projectId, input.expectedMemberId].every((value) => UUID.test(value))) throw new Error('Invalid request body');
    if (!await this.takesAgentContext(input)) throw new Error(AGENT_CONTEXT_UNSUPPORTED);
    return checkedAgentContextReceipt(await this.projectRead(input, `/v1/projects/${input.projectId}/agent-context`, { ...checkedAgentContext(context) }, 60_000, 4_096));
  }

  async takesAgentContext(input: { workspaceId: string; expectedMemberId: string }): Promise<boolean> {
    return record(record(await this.projectRead(input, '/v1/workspace'))?.protocolCapabilities)?.agentContext === 1;
  }

  async agentRules({ workspaceId, projectId, expectedMemberId }: { workspaceId: string; projectId: string; expectedMemberId: string }): Promise<AgentRules> {
    if (![workspaceId, projectId, expectedMemberId].every((value) => UUID.test(value))) throw new Error('Invalid request body');
    return checkedRulesAnswer(await this.projectRead({ workspaceId, expectedMemberId }, `/v1/projects/${projectId}/agent-rules`, undefined, 15_000, AGENT_RULES_BYTES));
  }

  async setAgentRules({ workspaceId, projectId, expectedMemberId, ...change }: AgentRulesChange): Promise<AgentRules> {
    if (![workspaceId, projectId, expectedMemberId].every((value) => UUID.test(value))) throw new Error('Invalid request body');
    return checkedRulesAnswer(await this.projectRead({ workspaceId, expectedMemberId }, `/v1/projects/${projectId}/agent-rules`, checkedRulesInput(change), 15_000, AGENT_RULES_BYTES));
  }

  async setCardPaths(input: CardPathsChange): Promise<CardPathsReceipt> {
    const change = checkedPathsChange(input);
    return checkedPathsReceipt(change, await this.projectRead(change, `/v1/projects/${change.projectId}/cards/${change.cardId}/paths`, { ...change }, 15_000, CARD_PATHS_BYTES));
  }

  /** Takes the words of an agent back from the team server. The facts from Git stay with the run. */
  async deleteMemberRunNotes({ workspaceId, projectId, expectedMemberId, runId }: { workspaceId: string; projectId: string; expectedMemberId: string; runId: string }): Promise<void> {
    if (![projectId, expectedMemberId, runId].every((value) => UUID.test(value))) throw new Error('Invalid member run.');
    const value = record(await this.authenticated(workspaceId, `/v1/projects/${projectId}/member-runs/${runId}/handoff/delete`, {}, MAX_RESPONSE, expectedMemberId));
    if (value?.deleted !== true) throw new Error('Coordinator did not confirm this change.');
  }

  async cancelMemberRun(input: { workspaceId: string; projectId: string; runId: string; deviceId: string }): Promise<TeamMemberRun> {
    if (![input.projectId, input.runId, input.deviceId].every((value) => UUID.test(value))) throw new Error('Invalid member run cancellation.');
    const value = record(await this.authenticated(input.workspaceId,
      `/v1/projects/${input.projectId}/member-runs/${input.runId}/cancel`, { deviceId: input.deviceId }));
    return checkedMemberRun(value?.run, input.projectId, true);
  }

  async teamHandoffPreview(input: TeamCoordinationTarget & { expectedMemberId: string }) {
    const { workspaceId, projectId, cardId, expectedMemberId } = input;
    if (![workspaceId, projectId, cardId, expectedMemberId].every(coordinationId)) throw Error(invalidCoordination);
    const data = await this.projectRead(input, `/v1/projects/${projectId}/cards/${cardId}/handoff-preview`,
      undefined, 15_000, MAX_COORDINATION_RESPONSE);
    return checkedTeamHandoffPreview(data, projectId, cardId);
  }

  async boardReviewContext(scope: { workspaceId:string; expectedMemberId:string; projectId:string },
    {id,version,revision}: {id:string; version:string; revision:number}) {
    if (![scope.workspaceId, scope.expectedMemberId, scope.projectId, id].every(coordinationId) ||
      !Number.isSafeInteger(revision) || revision < 0 || typeof version !== 'string' || !/^[a-f0-9]{64}$/.test(version))
      throw Error(invalidCoordination);
    const value = await this.projectRead(scope, '/v1/projects/' + scope.projectId + '/board-reviews',
      {action:'consult-context',id,revision,version}, 6_000, 4096) as {title?:unknown;version?:unknown};
    if (!value || value.version !== version || typeof value.title !== 'string' ||
      !value.title.trim() || value.title.length > 500) throw Error(invalidCoordination);
    return value.title;
  }

  async projectPlanning(input: PlanningScope, change: PlanningChange): Promise<PlanningInventory> {
    const command = checkedPlanningChange(change);
    const named = command.action === 'apply' && command.edits.some(edit => edit.area);
    if (command.action === 'apply' && command.edits.some(edit => edit.area && suspiciousTeamPlanText(edit.area)))
      throw Error(TEAM_ORDER_INVALID);
    // An older coordinator rejects an unknown field. Ask before the first write and never drop a confirmed choice silently.
    const ideas = command.source === 'ideas';
    const capabilities = record(record(await this.projectRead(input, '/v1/workspace'))?.protocolCapabilities);
    const sorting = capabilities?.[ideas ? 'ideaSorting' : 'boardSorting'] === 1;
    const areas = ideas ? capabilities?.ideaAreas === 1 : sorting, placement = ideas && capabilities?.ideaPlacement === 1;
    const cardReferences = capabilities?.[ideas ? 'cardReferences' : 'boardReferences'] === 1;
    if (command.action === 'apply' && !cardReferences && command.edits.some(edit => edit.reference)) throw Error(PLANNING_CHANGED);
    if (command.action === 'apply' && !sorting && command.edits.some(edit => edit.columnId)) throw Error(PLANNING_CHANGED);
    if (named && !areas || command.source === 'ideas' && command.action === 'apply' && command.place && !placement) throw Error(PLANNING_CHANGED);
    // Independent of the paged team board. Bound the full inventory, including multilingual labels.
    let request: PlanningChange = command;
    if (command.action === 'read') {
      const { whole, taskDraft, ...read } = command;
      // An older team server sends excerpts and no sizes. The number of calls then follows the number of cards.
      request = { ...read, ...(sorting && { sorting }), ...(whole && capabilities?.planningTexts === 1 && { whole }),
        ...(taskDraft && capabilities?.taskDraft === 1 && { taskDraft }) };
    }
    const data = await this.projectRead(input, projectPlanningPath(input),
      request.action === 'read' && !request.source && !request.includeDescriptions && !request.sorting && !request.whole ? undefined : request, 30_000, 32 * 1024 * 1024);
    const inventory = checkedPlanningInventory(data, request);
    return { ...inventory, ...(areas && { areas }), ...(placement && { placement }), ...(cardReferences && { cardReferences }),
      ...(ideas && command.action === 'read' && capabilities?.taskAppend === 1 && { taskAppend: true as const }) };
  }

  /** No answer to a list means that this team server cannot keep references yet. */
  async cardReferences(input: PlanningScope, request: ReferenceRequest): Promise<CardReferences | undefined> {
    const command = checkedReferenceRequest(request);
    if (![input.workspaceId, input.expectedMemberId].every(coordinationId) || command.projectId !== input.projectId) throw Error(TEAM_ORDER_INVALID);
    const workspace = record(await this.projectRead(input, '/v1/workspace'));
    if (record(workspace?.protocolCapabilities)?.cardReferences !== 1) {
      if (command.action === 'list') return undefined;
      throw Error('Dieser Teamserver unterstützt noch keine Referenzen. Bitte den Teamserver aktualisieren.');
    }
    return checkedCardReferences(await this.projectRead(input, '/v1/projects/' + input.projectId + '/card-references',
      { ...command }, 30_000, 8 * 1024 * 1024), command);
  }

  /** No answer to a question means that this team server cannot release references yet. */
  async cardKnowledge(input: PlanningScope, request: KnowledgeRequest): Promise<CardKnowledge | undefined> {
    const command = checkedKnowledgeRequest(request);
    if (![input.workspaceId, input.expectedMemberId].every(coordinationId) || command.projectId !== input.projectId) throw Error(TEAM_ORDER_INVALID);
    if (record(record(await this.projectRead(input, '/v1/workspace'))?.protocolCapabilities)?.cardKnowledge !== 1) {
      if (command.action === 'knowledge') return undefined;
      throw Error('Dieser Teamserver kann Referenzen noch nicht freigeben. Bitte den Teamserver aktualisieren.');
    }
    return checkedCardKnowledge(await this.projectRead(input, '/v1/projects/' + input.projectId + '/card-references',
      { ...command }, 30_000, 1024 * 1024), command);
  }

  /** Released references for one task. No answer means that this team server has none to offer yet. */
  async runKnowledge(input: PlanningScope, request: RunKnowledgeRequest): Promise<RunKnowledge | undefined> {
    const command = checkedRunKnowledgeRequest(request);
    if (![input.workspaceId, input.expectedMemberId].every(coordinationId) || command.projectId !== input.projectId) throw Error(TEAM_ORDER_INVALID);
    if (record(record(await this.projectRead(input, '/v1/workspace'))?.protocolCapabilities)?.runKnowledge !== 1) return undefined;
    return checkedRunKnowledge(await this.projectRead(input, '/v1/projects/' + input.projectId + '/card-references',
      { ...command }, 30_000, 64 * 1024), command);
  }

  async checkProjectPlanning(input: PlanningScope, digest: string, source?: 'ideas'): Promise<void> {
    if (!planningDigest(digest)) throw Error(TEAM_ORDER_INVALID);
    const data = record(await this.projectRead(input, projectPlanningPath(input), { action: 'check', digest, ...(source && { source }) }, 15_000, 256));
    if (!data || Object.keys(data).length !== 1 || data.digest !== digest) throw Error(TEAM_ORDER_INVALID);
  }

  async teamTrelloIdeas(input: PlanningScope, change: TeamTrelloChange): Promise<TeamTrelloResult> {
    if (![input.workspaceId, input.expectedMemberId, input.projectId].every(coordinationId)) throw Error(TEAM_ORDER_INVALID);
    const command = checkedTeamTrelloChange(change);
    const data = await this.projectRead(input, '/v1/projects/' + input.projectId + '/trello-ideas', command, 30_000, 160 * 1024);
    return checkedTeamTrelloResult(data, command);
  }

  /** No answer means that this team server cannot show the collected ideas yet. */
  async teamIdeas(input: TeamTrelloScope): Promise<TeamIdeaList | undefined> {
    if (![input.workspaceId, input.expectedMemberId, input.projectId].every(coordinationId)) throw Error(TEAM_ORDER_INVALID);
    if (record(record(await this.projectRead(input, '/v1/workspace'))?.protocolCapabilities)?.ideaList !== 1) return undefined;
    return checkedTeamIdeaList(await this.projectRead(input, '/v1/projects/' + input.projectId + '/trello-ideas', undefined, 30_000, 16 * 1024 * 1024),
      input.projectId);
  }

  /** Only the list tells whether this team server can keep an order. Without that right the view never gets here. */
  async orderTeamIdea({ workspaceId, projectId, expectedMemberId, ...move }: TeamTrelloScope & Omit<TeamIdeaOrder, 'action'>): Promise<void> {
    const answer = await this.changeTeamIdea({ workspaceId, projectId, expectedMemberId }, checkedTeamIdeaOrder({ action: 'order', ...move }));
    if (answer.ordered !== true) throw Error(TEAM_ORDER_INVALID);
  }

  async splitTeamIdea({ workspaceId, projectId, expectedMemberId, ...parts }: TeamTrelloScope & Omit<TeamIdeaSplit, 'action' | 'confirmed'>): Promise<IdeaSplitResult> {
    const change = checkedTeamIdeaSplit({ action: 'split', confirmed: true, ...parts });
    const { taskId, ruleId } = await this.changeTeamIdea({ workspaceId, projectId, expectedMemberId }, change);
    if (!coordinationId(taskId) || !coordinationId(ruleId)) throw Error(TEAM_ORDER_INVALID);
    return { taskId, ruleId };
  }

  async undoTeamIdeaSplit({ ideaId, ...scope }: TeamTrelloScope & { ideaId: string }): Promise<void> {
    if ((await this.changeTeamIdea(scope, checkedTeamIdeaSplitUndo({ action: 'undo-split', ideaId, confirmed: true }))).restored !== true) throw Error(TEAM_ORDER_INVALID);
  }

  private async changeTeamIdea({ workspaceId, projectId, expectedMemberId }: TeamTrelloScope, change: TeamIdeaOrder | TeamIdeaSplit | TeamIdeaSplitUndo) {
    if (![workspaceId, expectedMemberId, projectId].every(coordinationId)) throw Error(TEAM_ORDER_INVALID);
    const answer = record(await this.projectRead({ workspaceId, expectedMemberId }, '/v1/projects/' + projectId + '/trello-ideas', { ...change }, 15_000, 256));
    if (answer?.projectId !== projectId) throw Error(TEAM_ORDER_INVALID);
    return answer;
  }

  async teamIdeaText(input: TeamTrelloScope & { ideaId: string }): Promise<TeamIdeaText> {
    if (![input.workspaceId, input.expectedMemberId, input.projectId, input.ideaId].every(coordinationId)) throw Error(TEAM_ORDER_INVALID);
    return checkedTeamIdeaText(await this.projectRead(input, '/v1/projects/' + input.projectId + '/trello-ideas/' + input.ideaId), input.ideaId);
  }

  /** No answer means that this team server cannot take a transfer back yet. */
  async teamTransfer(input: TeamTrelloScope): Promise<IdeaTransfer | null | undefined> {
    if (![input.workspaceId, input.expectedMemberId, input.projectId].every(coordinationId)) throw Error(TEAM_ORDER_INVALID);
    if (record(record(await this.projectRead(input, '/v1/workspace'))?.protocolCapabilities)?.ideaTransfer !== 1) return undefined;
    return checkedTeamTransfer(await this.projectRead(input, '/v1/projects/' + input.projectId + '/idea-transfer', undefined, 30_000,
      TEAM_TRANSFER_ANSWER_BYTES), input.projectId);
  }

  async undoTeamTransfer(input: TeamTrelloScope, stamp: string): Promise<ReturnedIdea[]> {
    if (![input.workspaceId, input.expectedMemberId, input.projectId].every(coordinationId)) throw Error(TEAM_ORDER_INVALID);
    if (record(record(await this.projectRead(input, '/v1/workspace'))?.protocolCapabilities)?.ideaTransfer !== 1)
      throw Error('Dieser Teamserver kann eine Übernahme noch nicht zurücknehmen. Bitte den Teamserver aktualisieren.');
    return checkedReturnedIdeas(await this.projectRead(input, '/v1/projects/' + input.projectId + '/idea-transfer',
      { action: 'undo', stamp, confirmed: true }, 30_000, TEAM_TRANSFER_ANSWER_BYTES), input.projectId);
  }

  async boardReviews(input: { workspaceId: string; expectedMemberId: string; projectId: string },
    change: BoardReviewChange) {
    if (![input.workspaceId, input.expectedMemberId, input.projectId].every(coordinationId)) throw Error(invalidCoordination);
    const data = await this.projectRead(input, '/v1/projects/' + input.projectId + '/board-reviews',
      teamReviewPayload(change), 15_000, 1_500_000);
    const marks = checkedReviewMarks(record(data)?.marks);
    return { ...checkedBoardReviewData(data), ...(marks && { marks }) };
  }

  private askCardReviews(input: PlanningScope, command: Record<string, unknown>) {
    if (![input.workspaceId, input.expectedMemberId, input.projectId].every(coordinationId)) throw Error(invalidCoordination);
    return this.projectRead(input, '/v1/projects/' + input.projectId + '/card-reviews', command, 15_000, 64 * 1024);
  }

  /** What reviewers said last about the work on this card. The words are missing for whoever may not read them. */
  async cardReviews(input: PlanningScope & { cardId: string }): Promise<TeamCardReview[]> {
    if (!coordinationId(input.cardId)) throw Error(invalidCoordination);
    return checkedCardReviews(await this.askCardReviews(input, { action: 'read', cardId: input.cardId }));
  }

  /** A review that still runs is reported again and again. The server refuses as soon as it has to end. */
  async reportCardReview({ runId, deviceId, review, ...scope }: PlanningScope & { runId: string; deviceId: string; review: TeamReviewReport }): Promise<void> {
    if (![runId, deviceId].every(coordinationId)) throw Error(invalidCoordination);
    const answer = record(await this.askCardReviews(scope, { action: 'report', runId, deviceId, review: checkedReviewReport(review) }));
    if (answer?.kept !== true) throw Error('Coordinator did not confirm this change.');
  }

  async teamCoordination(input: TeamCoordinationTarget): Promise<TeamCoordinationSnapshot> {
    const path = coordinationPath(input);
    return checkedCoordination(await this.projectRead(input, path, undefined, 15_000, MAX_COORDINATION_RESPONSE), input);
  }

  async saveTeamCoordination(input: TeamCoordinationSave): Promise<TeamCoordinationSnapshot> {
    const path = coordinationPath(input);
    const { groupId, expectedRevision, cardIds, remove, expectedCards, expectedMessages } = input;
    if (!Number.isSafeInteger(expectedRevision) || (groupId === null ? expectedRevision !== 0 : !coordinationId(groupId) || expectedRevision < 1) ||
      (remove !== undefined && typeof remove !== 'boolean') || !Array.isArray(cardIds) ||
      !validCoordinationExpectations(input) ||
      (remove ? !groupId || cardIds.length !== 0 || input.agreement !== ''
        : cardIds.length < 2 || cardIds.length > TEAM_CARD_LIMIT || !cardIds.every(coordinationId) ||
          !cardIds.includes(input.cardId) || new Set(cardIds).size !== cardIds.length)) throw new Error(invalidCoordination);
    const agreement = remove ? '' : coordinationText(input.agreement, TEAM_AGREEMENT_LIMIT);
    // Older coordinators must reject the entire selection instead of saving only the agreement.
    const order = input.order === undefined ? undefined : checkedAgreementOrder(input);
    const session = order || input.expectedMemberId !== undefined ? await this.checkoutSession(input.workspaceId) : undefined;
    if ((input.expectedMemberId !== undefined && session?.memberId !== input.expectedMemberId)
      || (order && order.expectedMemberId !== session?.memberId)) throw new TeamRemoteAccessDeniedError(403);
    const result = checkedCoordination(await this.authenticated(input.workspaceId, path + (order ? '/ordered' : ''),
      { groupId, expectedRevision, cardIds, agreement, remove, expectedCards, expectedMessages, check: input.check, order },
      MAX_COORDINATION_RESPONSE, session?.memberId, 15_000, session), input);
    if (session) await this.checkoutSession(input.workspaceId, session);
    const group = result.group;
    if (order && (group?.stale || group?.cards.find(c => c.id === order.childCardId)?.revision !== order.expectedChildRevision + 1
      || group?.cards.find(c => c.id === order.prerequisiteCardId)?.revision !== order.expectedPrerequisiteRevision))
      throw new Error(invalidCoordination);
    if (!result.canManage || (remove ? group !== null : !group || (groupId && group.id !== groupId) ||
      (input.check !== undefined && JSON.stringify(group.check ?? null) !== JSON.stringify(input.check)) ||
      group.revision !== expectedRevision + 1 || group.agreement !== agreement || group.cards.length !== cardIds.length ||
      group.cards.some((card) => !cardIds.includes(card.id)))) throw new Error(invalidCoordination);
    return result;
  }

  /** Worker-only operations. Do not expose run-bound reads or agent-authored text over renderer IPC. */
  async readTeamRunCoordination(input: TeamRunCoordinationTarget): Promise<TeamCoordinationSnapshot> {
    const path = coordinationPath(input) + '/read';
    const result = checkedCoordination(await this.authenticated(input.workspaceId, path, coordinationRunBody(input), MAX_COORDINATION_RESPONSE), input);
    if (!result.group || result.group.id !== input.groupId || result.group.revision !== input.revision || result.group.stale)
      throw new Error(invalidCoordination);
    return result;
  }

  async postTeamCoordination(input: TeamCoordinationPost): Promise<TeamCoordinationSnapshot> {
    const path = coordinationPath(input) + '/messages';
    const { mutationId, kind, replyTo } = input;
    if (!coordinationId(mutationId) || !coordinationKind(kind) ||
      (kind === 'answer' ? !coordinationId(replyTo) : replyTo !== undefined)) throw new Error(invalidCoordination);
    const text = coordinationText(input.text, TEAM_MESSAGE_LIMIT);
    const result = checkedCoordination(await this.projectRead(input, path,
      { ...coordinationRunBody(input), mutationId, kind, text, replyTo }, 15_000, MAX_COORDINATION_RESPONSE), input);
    if (!result.group || result.group.id !== input.groupId || result.group.revision !== input.revision || result.group.stale ||
      !result.group.messages.some((item) => item.cardId === input.cardId && item.runId === input.runId &&
        item.kind === kind && item.text === text && item.replyTo === (replyTo ?? null))) throw new Error(invalidCoordination);
    return result;
  }

  async projectPresence(input: { workspaceId: string; projectId: string; expectedMemberId?: string }): Promise<TeamPresenceMember[]> {
    if (!UUID.test(input.projectId)) throw new Error('Invalid team project.');
    return checkedPresence(await this.projectRead(input, `/v1/projects/${input.projectId}/presence`));
  }

  async setProjectPresence(input: { workspaceId: string; projectId: string; clientId: string; view: TeamPresenceView | null; cardId?: string | null }): Promise<TeamPresenceMember[]> {
    if (!UUID.test(input.projectId) || !UUID.test(input.clientId) || input.view !== null && !isTeamPresenceView(input.view) ||
      (input.cardId != null && (input.view !== 'board' || !UUID.test(input.cardId)))) throw new Error('Invalid team presence.');
    return checkedPresence(await this.authenticated(input.workspaceId, `/v1/projects/${input.projectId}/presence`,
      { clientId: input.clientId, view: input.view, ...(input.cardId ? { cardId: input.cardId } : {}) }));
  }

  /** Local guard only. Never return the session fingerprint to the renderer or coordinator. */
  sessionGuard(workspaceId: string) {
    return this.connections.sessionGuard?.(workspaceId);
  }

  async checkoutSession(workspaceId: string, expected?: { memberId: string; fingerprint: string }, localOnly = false) {
    const connection = await this.connections.get(workspaceId);
    if (!connection) throw new TeamRemoteAccessDeniedError(401);
    if (localOnly && teamCoordinatorTransport(connection.coordinatorUrl) !== 'loopback') throw new TeamRemoteAccessDeniedError(403);
    const fingerprint = sessionFingerprint(connection);
    if (expected && (expected.memberId !== connection.memberId || expected.fingerprint !== fingerprint))
      throw new TeamRemoteAccessDeniedError(403);
    return { memberId: connection.memberId, fingerprint };
  }

  async teamPlanSnapshot(input: TeamPlanSnapshotTarget,
    expectedSession?: { memberId: string; fingerprint: string }): Promise<TeamPlanSnapshot> {
    const target = checkedSnapshotTarget(input);
    const { workspaceId, projectId, expectedMemberId } = target;
    const session = await this.checkoutSession(workspaceId, expectedSession);
    if (expectedMemberId !== session.memberId) throw new TeamRemoteAccessDeniedError(403);
    const read = (query = '') => this.authenticated(workspaceId, '/v1/projects/' + projectId + '/plan-snapshot' + query,
      undefined, TEAM_PLAN_SNAPSHOT_LIMIT + 128, expectedMemberId, 15_000, session);
    // A host that refuses the question does not store sub-boards.
    const response = await read('?levels=1').catch(error => {
      if ((error as Error).message !== levelsUnsupported) throw error;
      return read();
    });
    await this.checkoutSession(workspaceId, session);
    return checkedSnapshotReply(response, target);
  }

  async teamWorkflowPlans(input: TeamWorkflowPlanRequest): Promise<TeamPlanLibrary> {
    const checked = checkedPlanRequest(input);
    const { workspaceId, projectId, expectedMemberId, operation } = checked;
    const session = await this.checkoutSession(workspaceId);
    if (expectedMemberId !== session.memberId) throw new TeamRemoteAccessDeniedError(403);
    const path = '/v1/projects/' + projectId + '/workflow-plans' +
      (operation.action === 'read' && operation.select ? '/' + operation.select : '');
    const response = await this.authenticated(workspaceId, path, operation.action === 'read' ? undefined : { ...checked },
      MAX_RESPONSE, expectedMemberId, 15_000, session);
    await this.checkoutSession(workspaceId, session);
    return checkedPlanLibrary(response, checked);
  }

  async changeTeamRunOrder(input: TeamRunOrderChange): Promise<TeamRunOrderResult> {
    const change = checkedTeamRunOrderChange(input);
    const { workspaceId, projectId, expectedMemberId } = change;
    const session = await this.checkoutSession(workspaceId);
    if (expectedMemberId !== session.memberId) throw new TeamRemoteAccessDeniedError(403);
    const result = await this.authenticated(workspaceId, `/v1/projects/${projectId}/manager/order`,
      { ...change }, 2048, expectedMemberId, 15_000, session);
    await this.checkoutSession(workspaceId, session);
    return checkedTeamRunOrderResult(result, change);
  }

  private async requestFollow(input: FollowRequest, session: { memberId: string; fingerprint: string }) {
    checkSetupScope(input);
    if (!UUID.test(input.cardId) || !UUID.test(input.deviceId) || session.memberId !== input.memberId)
      throw new Error('Das Teamkonto hat sich geändert.');
    const result = record(await this.authenticated(input.workspaceId, `/v1/projects/${input.projectId}/manager/follow`,
      { ...input }, MAX_RESPONSE, input.memberId, 8_000, session));
    await this.checkoutSession(input.workspaceId, session);
    return result;
  }

  async followStatus(input: Exclude<FollowRequest, { action: 'reserve' }>, session: { memberId: string; fingerprint: string }) {
    const response = await this.requestFollow(input, session);
    return checkedFollowStatus(response?.status, input);
  }

  async reserveFollow(input: Extract<FollowRequest, { action: 'reserve' }>, session: { memberId: string; fingerprint: string }) {
    const packet = await this.requestFollow(input, session);
    const status = checkedFollowStatus(packet?.status, input);
    const response = record(packet?.reservation);
    const binding = record(response?.coordination);
    const run = checkedMemberRun(response?.run, input.projectId, true);
    if (response?.repeated !== false || !status?.mine || status.phase !== 'reserved' || status.runId !== run.id ||
      status.permitId !== input.permitId || binding?.id !== status.groupId || binding?.revision !== status.revision ||
      run.actorId !== input.memberId || run.workspaceId !== input.workspaceId || run.cardId !== input.cardId ||
      run.deviceId !== input.deviceId || run.mutationId !== input.mutationId || run.state !== 'reserved')
      throw new Error('Der Folgestart konnte nicht bestätigt werden.');
    return { run, coordination: { id: status.groupId, revision: status.revision }, repeated: false };
  }

  private async requestRepair(input: RepairRequest, session: { memberId: string; fingerprint: string }) {
    checkSetupScope(input);
    if (!UUID.test(input.cardId) || session.memberId !== input.memberId) throw new Error('Das Teamkonto hat sich geändert.');
    const result = record(await this.authenticated(input.workspaceId, `/v1/projects/${input.projectId}/manager/repair`,
      { ...input }, MAX_RESPONSE, input.memberId, 8_000, session));
    await this.checkoutSession(input.workspaceId, session);
    return result;
  }

  async repairStatus(input: Exclude<RepairRequest, RepairReservation>, session: { memberId: string; fingerprint: string }) {
    const response = await this.requestRepair(input, session);
    return checkedRepairStatus(response?.status, input);
  }

  async reserveRepair(input: RepairReservation, session: { memberId: string; fingerprint: string }) {
    const response = record((await this.requestRepair(input, session))?.reservation);
    const binding = record(response?.coordination);
    const run = checkedMemberRun(response?.run, input.projectId, true);
    if (response?.repeated !== false || binding?.id !== input.groupId || binding?.revision !== input.revision ||
      run.actorId !== input.memberId || run.workspaceId !== input.workspaceId || run.cardId !== input.cardId ||
      run.deviceId !== input.deviceId || run.mutationId !== input.mutationId || run.state !== 'reserved')
      throw new Error('Die Korrektur konnte nicht bestätigt werden.');
    return { run, coordination: { id: input.groupId, revision: input.revision }, repeated: false };
  }

  async teamRunSupplement(input: SupplementAction, auth?: { deviceId: string; proof: string }) {
    checkSupplementAction(input);
    const path = '/v1/projects/' + input.projectId + '/cards/' + input.cardId + '/run-supplement';
    const value = await this.projectRead(input, path, { ...input, ...auth }, 12_000, 8192);
    return checkedSupplementReport(value, input);
  }

  async teamRunSupplementWorker(input: SupplementWorker) {
    const scope = supplementScope(input);
    const path = '/v1/projects/' + scope.projectId + '/cards/' + scope.cardId + '/run-supplement';
    return checkedSupplementReceipt(await this.projectRead(scope, path, { ...input }, 12_000, 4096), input);
  }

  async teamManagerDeputy(input: TeamManagerScope & { memberId: string }, change?: DeputyCommand) {
    checkSetupScope(input);
    const { workspaceId, memberId, projectId } = input;
    if (!coordinationId(memberId) || change && (!validDeputyCommand(change) || change.memberId !== memberId ||
      change.workspaceId !== workspaceId || change.projectId !== projectId)) throw new TeamRemoteAccessDeniedError(403);
    const value = await this.projectRead({ workspaceId, expectedMemberId: memberId },
      `/v1/projects/${projectId}/manager/deputy`, change ? { ...change } : undefined, 15_000, 4096);
    return checkedDeputy(value, input, change);
  }

  async teamMemberReviewRoute(input: TeamMemberReviewScope): Promise<TeamMemberReviewRoute> {
    return this.reviewRoute(input);
  }

  async saveTeamMemberReviewRoute(input: SaveTeamMemberReviewRoute): Promise<TeamMemberReviewRoute> {
    return this.reviewRoute(input, input);
  }

  private async reviewRoute(scope: TeamMemberReviewScope, change?: SaveTeamMemberReviewRoute): Promise<TeamMemberReviewRoute> {
    checkSetupScope(scope);
    const { workspaceId, projectId, memberId } = scope;
    if (typeof memberId !== 'string' || !UUID.test(memberId) || (change && (!Number.isSafeInteger(change.expectedRevision)
      || change.expectedRevision < 0 || typeof change.enabled !== 'boolean'
      || (change.enabled ? !validReviewColumns(change.columns) : change.columns !== null))))
      throw new Error('Ungültige Team-Review-Einstellung.');
    const session = await this.checkoutSession(workspaceId);
    if (session.memberId !== memberId) throw new Error('Team account changed before the request was sent.');
    const route = record(await this.authenticated(workspaceId, `/v1/projects/${projectId}/member-review-route`,
      change ? { workspaceId, memberId, expectedRevision: change.expectedRevision, enabled: change.enabled,
        columns: change.columns } : undefined, 2048, memberId));
    await this.checkoutSession(workspaceId, session);
    if (!route || route.workspaceId !== workspaceId || route.projectId !== projectId || route.memberId !== memberId
      || typeof route.enabled !== 'boolean' || !Number.isSafeInteger(route.revision) || Number(route.revision) < (route.enabled ? 1 : 0)
      || (route.columns !== null && !validReviewColumns(route.columns))
      || (change && (route.revision !== change.expectedRevision + 1 || route.enabled !== change.enabled
        || (change.enabled && (!route.columns || route.columns.sourceColumnId !== change.columns?.sourceColumnId
          || route.columns.targetColumnId !== change.columns.targetColumnId)))))
      throw new Error('Der Teamserver hat die Review-Einstellung nicht bestätigt.');
    return { workspaceId, projectId, memberId, enabled: route.enabled, revision: Number(route.revision), columns: route.columns };
  }

  async reviewBaseHistory(input: TeamManagerScope & { expectedMemberId: string }): Promise<ReviewBaseHistory> {
    const { workspaceId, projectId, expectedMemberId } = input;
    if (![workspaceId, projectId, expectedMemberId].every(coordinationId)) throw Error(invalidCoordination);
    const data = record(await this.projectRead(input, `/v1/projects/${projectId}/review-bases`, undefined, 15_000, 32_768));
    if (!data || data.projectId !== projectId || typeof data.truncated !== 'boolean'
      || !Array.isArray(data.entries) || data.entries.length > 20 || (data.truncated && data.entries.length !== 20))
      throw Error(invalidCoordination);
    let previous = Infinity;
    const entries = data.entries.map((item: unknown) => {
      const row = record(item);
      const revision = row?.revision;
      if (!row || typeof revision !== 'number' || !Number.isSafeInteger(revision) || revision < 2 || revision >= previous
        || !validBaseId(row.commit) || !coordinationTime(row.adoptedAt) || !coordinationId(row.groupId)
        || typeof row.groupRevision !== 'number' || !Number.isSafeInteger(row.groupRevision) || row.groupRevision < 1
        || !Array.isArray(row.sources) || row.sources.length < 2 || row.sources.length > TEAM_CARD_LIMIT)
        throw Error(invalidCoordination);
      const cards = new Set<string>(), runs = new Set<string>();
      const sources = row.sources.map((entry: unknown) => {
        const source = record(entry);
        if (!source || !coordinationId(source.cardId) || !coordinationId(source.runId)
          || cards.has(source.cardId.toLowerCase()) || runs.has(source.runId.toLowerCase()))
          throw Error(invalidCoordination);
        cards.add(source.cardId.toLowerCase());
        runs.add(source.runId.toLowerCase());
        return { cardId: source.cardId, runId: source.runId };
      });
      previous = revision;
      return { revision, commit: row.commit, adoptedAt: row.adoptedAt, groupId: row.groupId,
        groupRevision: row.groupRevision, sources };
    });
    return { projectId, entries, truncated: data.truncated };
  }

  async teamDesign(scope: TeamDesignScope, change?: TeamDesignUpdate, expected?: { memberId: string; fingerprint: string }): Promise<TeamDesignSnapshot> {
    checkSetupScope(scope);
    const session = await this.checkoutSession(scope.workspaceId, expected);
    if (scope.expectedMemberId !== undefined && scope.expectedMemberId !== session.memberId ||
      change && (change.workspaceId !== scope.workspaceId || change.projectId !== scope.projectId ||
        change.expectedMemberId !== session.memberId)) throw new TeamRemoteAccessDeniedError(403);
    const response = await this.authenticated(scope.workspaceId, `/v1/projects/${scope.projectId}/design-guide`,
      change, 160_000, session.memberId, 15_000, session);
    await this.checkoutSession(scope.workspaceId, session);
    const result = checkedTeamDesign(response, scope, session.memberId);
    if (change && result.ownerGuide?.revision !== change.expectedRevision + 1)
      throw new Error('Der Teamserver hat die neue Version nicht bestätigt.');
    return result;
  }

  /** The style travels with the design rules, so an older server answers as well and only leaves it out. */
  async teamStyle(scope: TeamDesignScope, change?: TeamStyleChange): Promise<TeamDesignSnapshot> {
    checkSetupScope(scope);
    const session = await this.checkoutSession(scope.workspaceId);
    if ([scope, ...(change ? [change] : [])].some(({ workspaceId, projectId, expectedMemberId }) => workspaceId !== scope.workspaceId || projectId !== scope.projectId ||
      expectedMemberId !== undefined && expectedMemberId !== session.memberId)) throw new TeamRemoteAccessDeniedError(403);
    const response = await this.authenticated(scope.workspaceId, `/v1/projects/${scope.projectId}/design-guide`, change, 160_000, session.memberId, 15_000, session)
      .catch(reason => { throw change ? styleFailure(reason) : reason; });
    await this.checkoutSession(scope.workspaceId, session);
    const result = checkedTeamDesign(response, scope, session.memberId), { style } = result;
    if (change && !(change.action === 'cardStyle' ? style && style.off.includes(change.cardId) !== change.on : style?.revision === change.expectedRevision + 1))
      throw new Error('Der Teamserver hat den Stil nicht bestätigt.');
    return result;
  }

  /** The collection travels the same way. Its pictures only come when they are asked for. */
  async teamCreations(scope: TeamDesignScope & { expectedMemberId: string }, request: TeamCreationsRequest): Promise<SharedCreations> {
    checkSetupScope(scope);
    const session = await this.checkoutSession(scope.workspaceId);
    if ([scope, request].some(({ workspaceId, projectId, expectedMemberId }) => workspaceId !== scope.workspaceId || projectId !== scope.projectId || expectedMemberId !== session.memberId)) throw new TeamRemoteAccessDeniedError(403);
    const response = await this.authenticated(scope.workspaceId, `/v1/projects/${scope.projectId}/design-guide`, request, 400_000, session.memberId, 15_000, session)
      .catch(reason => { throw (reason as Error)?.message?.startsWith('Designregeln abgelehnt') ? new Error('Der Teamserver hat den Eintrag abgelehnt.') : reason; });
    await this.checkoutSession(scope.workspaceId, session);
    return checkedCreations(response);
  }

  async teamStudioPlacement(scope: TeamStudioScope, request: TeamStudioRequest): Promise<TeamStudioResult> {
    checkSetupScope(scope);
    const command = studioCommand({ ...request, projectId: scope.projectId, workspaceId: scope.workspaceId,
      expectedMemberId: scope.expectedMemberId, device: this.studioDevice, nonce: randomUUID() });
    const session = await this.checkoutSession(command.workspaceId);
    if (session.memberId !== command.expectedMemberId) throw new TeamRemoteAccessDeniedError(403);
    const path = '/v1/projects/' + command.projectId + '/studio-placement';
    const value = await this.authenticated(command.workspaceId, path, command, 2_048, session.memberId, 15_000, session);
    await this.checkoutSession(command.workspaceId, session);
    return studioAnswer(value, command);
  }

  async livePreview(scope: LiveScope, command?: LiveCommand, expected?: { memberId: string; fingerprint: string },
    knownFrameId?: string): Promise<LiveState> {
    const body = liveRequest(scope, this.livePublisher, command, knownFrameId);
    const session = await this.checkoutSession(scope.workspaceId, expected);
    if (session.memberId !== scope.expectedMemberId) throw Error(LIVE_DENIED);
    const path = '/v1/projects/' + scope.projectId + '/live-preview' + (knownFrameId ? '/' + knownFrameId : '');
    const started = performance.now();
    const value = await this.authenticated(scope.workspaceId, path, body, LIVE_BODY_LIMIT, session.memberId, 6_000, session);
    await this.checkoutSession(scope.workspaceId, session);
    return checkedLiveState(value, scope, command, knownFrameId, performance.now() - started);
  }

  async sharedProofs(scope: ProofScope, command?: ProofCommand,
    expected?: { memberId: string; fingerprint: string }): Promise<ProofList> {
    checkSetupScope(scope);
    const session = await this.checkoutSession(scope.workspaceId, expected);
    if (session.memberId !== scope.expectedMemberId || command && (command.projectId !== scope.projectId ||
      command.workspaceId !== scope.workspaceId || command.expectedMemberId !== scope.expectedMemberId))
      throw new Error(PROOF_DENIED);
    const result = await this.authenticated(scope.workspaceId, `/v1/projects/${scope.projectId}/design-proofs`,
      command, 48_000, session.memberId, 15_000, session) as ProofList;
    await this.checkoutSession(scope.workspaceId, session);
    if (!result || result.workspaceId !== scope.workspaceId || result.projectId !== scope.projectId ||
      result.expectedMemberId !== scope.expectedMemberId || typeof result.canShare !== 'boolean' || typeof result.owner !== 'boolean' ||
      (result.approvedRevision !== null && (!Number.isSafeInteger(result.approvedRevision) || result.approvedRevision < 1)) ||
      !Array.isArray(result.items) || result.items.length > PROOF_MAX ||
      result.items.some(item => !item || !proofId(item.runId) || !proofId(item.cardId) || !proofId(item.memberId) ||
        (!result.owner && item.memberId !== scope.expectedMemberId) || !item.revision || item.revision !== result.approvedRevision ||
        typeof item.cardTitle !== 'string' || typeof item.memberName !== 'string' ||
        !Number.isSafeInteger(item.sharedAt) || !Number.isSafeInteger(item.expiresAt) || item.expiresAt <= item.sharedAt ||
        item.expiresAt > item.sharedAt + PROOF_TTL)) throw new Error(PROOF_UNAVAILABLE);
    if (command && result.items.some(item => item.runId === command.runId) !== (command.action === 'share'))
      throw new Error(PROOF_UNAVAILABLE);
    return result;
  }

  async sharedProofImage(key: ProofKey): Promise<ProofImage> {
    checkSetupScope(key);
    const session = await this.checkoutSession(key.workspaceId);
    if (session.memberId !== key.expectedMemberId || !proofId(key.runId)) throw new Error(PROOF_DENIED);
    const image = await this.authenticated(key.workspaceId, `/v1/projects/${key.projectId}/design-proofs/${key.runId}`,
      undefined, PROOF_BODY_LIMIT, session.memberId, 15_000, session) as ProofImage;
    await this.checkoutSession(key.workspaceId, session);
    if (!image || image.runId !== key.runId || !validProofPixels(image.picture) || !Number.isSafeInteger(image.expiresAt))
      throw new Error(PROOF_UNAVAILABLE);
    return image;
  }

  async repositoryData(scope: RepoScope, change?: RepoChange, expected?: {memberId: string; fingerprint: string}) {
    checkSetupScope(scope);
    const session = await this.checkoutSession(scope.workspaceId, expected);
    if (session.memberId !== scope.expectedMemberId) throw new TeamRemoteAccessDeniedError(403);
    const row = await this.authenticated(scope.workspaceId, `/v1/projects/${scope.projectId}/repositories`,
      change, 1_048_576, session.memberId, 15_000, session);
    await this.checkoutSession(scope.workspaceId, session);
    return checkedData(row, scope);
  }

  async teamAgentBase(input: TeamAgentScope, expectedMemberId?: string): Promise<TeamAgentBase> {
    checkSetupScope(input);
    return checkedAgentBase(input.projectId, await this.authenticated(input.workspaceId,
      `/v1/projects/${input.projectId}/agent-base`, undefined, 2048, expectedMemberId));
  }

  async saveTeamAgentBase(input: PublishTeamAgentBase & { commit: string }, expectedMemberId?: string,
    expectedSession?: { memberId: string; fingerprint: string }): Promise<TeamAgentBase> {
    checkSetupScope(input);
    const { workspaceId, projectId, kind, commit, expectedRevision } = input;
    if ((kind !== 'empty' && kind !== 'commit') || !validBaseId(commit)
      || (kind === 'empty' && commit !== emptyTeamCommit(projectId))
      || !Number.isSafeInteger(expectedRevision) || expectedRevision < 0) throw new Error('Ungültiger Projektstand.');
    const saved = checkedAgentBase(projectId, await this.authenticated(workspaceId,
      `/v1/projects/${projectId}/agent-base`, { kind, commit, expectedRevision }, 2048, expectedMemberId, 15_000, expectedSession));
    if (saved.commit !== commit || saved.kind !== kind || !saved.canManage || saved.revision < expectedRevision) {
      throw new Error('Der Server hat die Änderung des Projektstands nicht bestätigt.');
    }
    return saved;
  }

  async setTeamResultSharing(input: JointShareGrant): Promise<boolean> {
    const { workspaceId, projectId, memberId, targetId, grant, expectedRoleRevision } = input;
    if (![workspaceId, projectId, memberId, targetId].every(id => typeof id === 'string' && UUID.test(id)) ||
      typeof grant !== 'boolean' || !Number.isSafeInteger(expectedRoleRevision) || expectedRoleRevision < 0)
      throw Error('Ungültige Freigabe.');
    const result = record(await this.authenticated(workspaceId,
      `/v1/projects/${projectId}/members/${targetId}/result-sharing`,
      { memberId, grant, expectedRoleRevision }, 2048, memberId));
    if (result?.memberId !== targetId || result.canShareResult !== grant)
      throw Error('Die Freigabe wurde nicht bestätigt.');
    return grant;
  }

  /** Internal transport only. UI actions never supply file data, paths or an endpoint. */
  async jointResult(scope: JointScope, request: Record<string, unknown>, expected: { memberId: string; fingerprint: string }) {
    const current = jointScope(scope);
    await this.checkoutSession(scope.workspaceId, expected);
    const data = await this.authenticated(current.workspaceId, `/v1/projects/${current.projectId}/joint-results`,
      { ...request, ...current }, request.action === 'collect' || request.action === 'stage-review-base' ? TEAM_CARD_LIMIT * JOINT_MAX_BODY : 16_384,
      current.memberId, 30_000, expected);
    await this.checkoutSession(scope.workspaceId, expected);
    return data;
  }

  async setTeamAgentStart(input: TeamAgentStartGrant): Promise<TeamAgentStartResult> {
    checkSetupScope(input);
    const { workspaceId, projectId, memberId, grant, expectedRoleRevision, expectedCanStartAgent } = input;
    if (typeof memberId !== 'string' || !UUID.test(memberId) || typeof grant !== 'boolean'
      || typeof expectedCanStartAgent !== 'boolean' || !Number.isSafeInteger(expectedRoleRevision)
      || expectedRoleRevision < 0) throw new Error('Ungültige Startberechtigung.');
    const result = record(await this.authenticated(workspaceId,
      `/v1/projects/${projectId}/members/${memberId}/agent-start`,
      { grant, expectedRoleRevision, expectedCanStartAgent }, 2048));
    if (result?.memberId !== memberId || result.canStartAgent !== grant) {
      throw new Error('Der Teamserver hat die Startberechtigung nicht bestätigt.');
    }
    return { memberId, canStartAgent: grant };
  }

  /** The wish to start own agents. An answer never comes back as a permission, only `setTeamAgentStart` changes that. */
  async changeAgentRequest(input: TeamAgentRequestChange): Promise<{ request: TeamAgentRequest | null }> {
    checkSetupScope(input);
    const { workspaceId, projectId, action, memberId } = input;
    if (typeof memberId !== 'string' || !UUID.test(memberId) || !['ask', 'withdraw', 'decline'].includes(action) ||
      action === 'decline' && !validInstant(input.askedAt)) throw new Error('Ungültige Anfrage.');
    const value = record(await this.authenticated(workspaceId, `/v1/projects/${projectId}/agent-request`,
      { action, memberId, ...(action === 'decline' && { askedAt: input.askedAt }) }, 2048, action === 'decline' ? undefined : memberId));
    const request = value?.request === null ? null : checkedAgentRequest(value?.request);
    if (request === undefined || (request === null) !== (action === 'withdraw') || request && Boolean(request.declinedAt) !== (action === 'decline'))
      throw new Error('Der Teamserver hat die Anfrage nicht bestätigt.');
    return { request };
  }

  async teamPrompts(input: TeamPromptRequest, expected?: { memberId: string; fingerprint: string }, current?: () => boolean) {
    const checked = checkedTeamPromptRequest(input);
    const { workspaceId, projectId, expectedMemberId, operation } = checked;
    if (operation.action === 'propose') assertShareablePrompt(operation.prompt);
    const session = await this.checkoutSession(workspaceId, expected);
    if (session.memberId !== expectedMemberId) throw new TeamRemoteAccessDeniedError(403);
    try {
      const result = await this.authenticated(workspaceId, '/v1/projects/' + projectId + '/prompt-templates',
        operation.action === 'read' ? undefined : { ...checked }, MAX_RESPONSE, expectedMemberId, 15_000, session, false, current);
      const library = checkedTeamPromptLibrary(result, checked);
      for (const entry of library.entries) assertShareablePrompt(entry.prompt);
      return library;
    } finally {
      await this.checkoutSession(workspaceId, session);
    }
  }

  async teamExtensions(input: TeamExtensionRequest) {
    const request = checkedTeamExtensionRequest(input);
    const { operation } = request;
    if (operation.action === 'put') assertShareableExtension(operation.item);
    return readableTeamExtensions(await this.projectRead(request, '/v1/projects/' + request.projectId + '/extensions',
      operation.action === 'read' ? undefined : { ...request }), request);
  }

  /** Nothing comes back from an older team server, which requires no plugins either. */
  async pluginConsents(input: PluginConsentRequest): Promise<PluginConsentList | null> {
    const request = checkedPluginConsentRequest(input);
    try {
      return checkedPluginConsents(await this.projectRead(request, '/v1/projects/' + request.projectId + '/extensions', { ...request }), request);
    } catch (reason) {
      if (reason instanceof Error && reason.message === teamExtensionUnsupported) return null;
      throw reason;
    }
  }

  /** Never replay a leave request. A gateway may refuse the very reply that ended membership.
   * Check uncertain outcomes only with the original session, including for a new login by the same member. */
  async leaveTeam(input: { workspaceId: string; expectedMemberId: string }, options?: { removeLocal: true }): Promise<void> {
    const { workspaceId, expectedMemberId } = input;
    if (![workspaceId, expectedMemberId].every(id => typeof id === 'string' && UUID.test(id))) throw new Error('Invalid team member.');
    const connection = await this.connections.get(workspaceId);
    if (!connection) throw new TeamRemoteAccessDeniedError(401);
    if (connection.memberId !== expectedMemberId) throw new TeamRemoteAccessDeniedError(403);
    const session = { memberId: expectedMemberId, fingerprint: sessionFingerprint(connection) };
    const { credential } = connection;
    try {
      const value = record(await this.authenticated(workspaceId, `/v1/workspace/members/${expectedMemberId}/revoke`,
        {}, MAX_RESPONSE, expectedMemberId, 15_000, session));
      if (value?.revoked !== true) throw new Error('Coordinator did not confirm member revocation.');
    } catch (reason) {
      // A transport failure or an expired login cannot confirm a departure.
      if (!(reason instanceof TeamRemoteAccessDeniedError) || reason.status !== 403) throw reason;
      const still = await this.workspace(workspaceId, session).then(() => true, (error: unknown) => {
        if (error instanceof Error && error.message === 'Team access was revoked or is unavailable.') return false;
        throw error;
      });
      if (still) throw reason;
    } finally {
      await this.checkoutSession(workspaceId, session);
    }
    // The store compares the credential inside the same serialized operation that removes it.
    if (options?.removeLocal) await this.connections.remove(workspaceId, credential);
  }

  async projectProfile(input: ProjectProfileInput) {
    const request = checkedProjectProfileInput(input);
    if (request.change && sharedTeamTitle(request.change.name) !== request.change.name) throw Error('Invalid request body');
    const value = await this.projectRead(request, '/v1/projects/' + request.projectId + '/project-profile',
      request.change && { ...request }, 15_000, profileBodyLimit);
    const profile = checkedProjectProfile(value, request);
    if (sharedTeamTitle(profile.name) !== profile.name) throw Error('Invalid project profile.');
    return profile;
  }

  async memberProfile(input: ProfileScope, change?: ProfileChange): Promise<MemberProfile> {
    if (![input.workspaceId, input.projectId, input.memberId, input.expectedMemberId].every(v => typeof v === 'string' && UUID.test(v)) ||
      (change && input.expectedMemberId !== input.memberId)) throw Error(profileInvalid);
    const value = record(await this.projectRead(input, `/v1/projects/${input.projectId}/members/${input.memberId}/profile`,
      change && { ...checkedProfileChange({ ...change }) }, 15_000, profileBodyLimit));
    if (!value || value.memberId !== input.memberId || !validProfileName(value.displayName) ||
      !validProfilePicture(value.picture) || !validProfileRevision(value.revision)) throw Error(profileInvalid);
    return { memberId: input.memberId, displayName: value.displayName, picture: value.picture, revision: value.revision };
  }

  /** What the own devices say about their providers. Without a change it only reads whether the team may see it. */
  async memberProviders(input: ProviderScope, change?: ProviderReport | ProviderSharing): Promise<ProviderSharing> {
    if (![input.projectId, input.expectedMemberId].every(id => UUID.test(id))) throw Error('Invalid team project.');
    const value = record(await this.projectRead(input, `/v1/projects/${input.projectId}/members/${input.expectedMemberId}/providers`,
      change && { ...checkedProviderChange({ ...change }) }, 15_000, PROVIDER_BYTES));
    if (typeof value?.shown !== 'boolean') throw Error('Coordinator returned an invalid provider answer.');
    return { shown: value.shown };
  }

  async projectMembers(input: { workspaceId: string; projectId: string; expectedMemberId?: string }): Promise<TeamProjectMember[]> {
    if (!UUID.test(input.projectId)) throw new Error('Invalid team project.');
    const value = record(await this.projectRead(input, `/v1/projects/${input.projectId}/members`));
    if (!Array.isArray(value?.members) || value.members.length > 500) throw new Error('Coordinator returned an invalid project roster.');
    const ids = new Set<string>();
    return value.members.map((raw) => {
      const member = record(raw);
      const marks = member && codeMarks(member);
      if (!member || !marks || typeof member.id !== 'string' || !UUID.test(member.id) || ids.has(member.id) ||
        typeof member.displayName !== 'string' || !member.displayName.trim() || member.displayName.length > 80 ||
        typeof member.role !== 'string' || !ROLES.includes(member.role as TeamRole) ||
        !Number.isSafeInteger(member.roleRevision) || Number(member.roleRevision) < 0 ||
        (member.projectAccess !== 'read' && member.projectAccess !== 'edit') ||
        typeof member.canEditDraft !== 'boolean' || typeof member.canManageTask !== 'boolean' ||
        typeof member.canStartAgent !== 'boolean') throw new Error('Coordinator returned an invalid project roster.');
      if ((member.profileRevision !== undefined && !validProfileRevision(member.profileRevision)) ||
        (member.hasProfilePicture !== undefined && typeof member.hasProfilePicture !== 'boolean') ||
        (member.canShareResult !== undefined && typeof member.canShareResult !== 'boolean') ||
        (member.colorKey !== undefined && !TEAM_MEMBER_COLORS.includes(member.colorKey as TeamMemberColor)) ||
        (member.colorRevision !== undefined && (!Number.isSafeInteger(member.colorRevision) || Number(member.colorRevision) < 0)) ||
        (member.lastCardChangeAt !== undefined && member.lastCardChangeAt !== null &&
          (typeof member.lastCardChangeAt !== 'string' || !Number.isFinite(Date.parse(member.lastCardChangeAt)))))
        throw new Error('Coordinator returned an invalid project roster.');
      const agentRequest = member.agentRequest === undefined ? undefined : checkedAgentRequest(member.agentRequest);
      if (member.agentRequest !== undefined && !agentRequest) throw new Error('Coordinator returned an invalid project roster.');
      const github = member.github === undefined ? undefined : record(member.github);
      if (github !== undefined && (!github || !validGithubId(github.id) || !validGithubLogin(github.login)))
        throw new Error('Coordinator returned an invalid project roster.');
      const lastCard = member.lastCardChangeCard === undefined || member.lastCardChangeCard === null
        ? member.lastCardChangeCard : record(member.lastCardChangeCard);
      if (member.lastCardChangeCard !== undefined && member.lastCardChangeCard !== null && !lastCard)
        throw new Error('Coordinator returned an invalid project roster.');
      if (lastCard !== undefined && lastCard !== null &&
        (!UUID.test(lastCard.id as string) || typeof lastCard.title !== 'string' ||
          !lastCard.title.trim() || lastCard.title.length > 160 || !member.lastCardChangeAt))
        throw new Error('Coordinator returned an invalid project roster.');
      let providers: MemberProvider[] | undefined;
      try { providers = checkedMemberProviders(member.providers); }
      catch { throw new Error('Coordinator returned an invalid project roster.'); }
      ids.add(member.id);
      return { id: member.id, displayName: member.displayName, role: member.role as TeamRole, ...marks,
        roleRevision: member.roleRevision as number,
        ...(validProfileRevision(member.profileRevision) ? { profileRevision: member.profileRevision,
          hasProfilePicture: member.hasProfilePicture === true } : {}),
        projectAccess: member.projectAccess, canEditDraft: member.canEditDraft,
        canManageTask: member.canManageTask, canStartAgent: member.canStartAgent,
        ...(typeof member.canShareResult === 'boolean' ? { canShareResult: member.canShareResult } : {}),
        ...(agentRequest && { agentRequest }),
        ...(github && { github: { id: github.id as string, login: github.login as string } }), ...dueMark(member),
        ...(providers && { providers }), ...(member.providersHidden === true && { providersHidden: true as const }),
        colorKey: memberColor(member.id, member.colorKey as string | undefined),
        colorRevision: member.colorRevision === undefined ? undefined : member.colorRevision as number,
        lastCardChangeAt: member.lastCardChangeAt === undefined ? undefined : member.lastCardChangeAt as string | null,
        lastCardChangeCard: lastCard === undefined ? undefined : lastCard === null ? null
          : { id: lastCard.id as string, title: sharedTeamTitle(lastCard.title as string) } };
    });
  }

  async changeMemberColor(input: { workspaceId: string; projectId: string; memberId: string; colorKey: TeamMemberColor;
    expectedRevision: number; mutationId: string }): Promise<{ memberId: string; colorKey: TeamMemberColor;
    revision: number; repeated: boolean }> {
    if (!UUID.test(input.projectId) || !UUID.test(input.memberId) || !UUID.test(input.mutationId) || !TEAM_MEMBER_COLORS.includes(input.colorKey) ||
      !Number.isSafeInteger(input.expectedRevision) || input.expectedRevision < 0)
      throw new Error('Invalid team member color command.');
    const value = record(await this.authenticated(input.workspaceId, `/v1/projects/${input.projectId}/members/${input.memberId}/color`, {
      colorKey: input.colorKey, expectedRevision: input.expectedRevision, mutationId: input.mutationId,
    }));
    if (!value || value.memberId !== input.memberId || value.colorKey !== input.colorKey ||
      !Number.isSafeInteger(value.revision) || Number(value.revision) < 0 || typeof value.repeated !== 'boolean')
      throw new Error('Coordinator returned an invalid member color result.');
    return { memberId: input.memberId, colorKey: input.colorKey, revision: value.revision as number,
      repeated: value.repeated };
  }

  async changeMemberRole(input: Parameters<StudioAPI['changeTeamMemberRole']>[0]): ReturnType<StudioAPI['changeTeamMemberRole']> {
    const scope = input.projectScope;
    if (!UUID.test(input.workspaceId) || !UUID.test(input.memberId) || !UUID.test(input.mutationId) ||
      !ASSIGNABLE_ROLES.includes(input.role) ||
      (scope !== undefined && (!scope || !UUID.test(scope.projectId) || !UUID.test(scope.expectedMemberId))) ||
      !Number.isSafeInteger(input.expectedRevision) || input.expectedRevision < 0) {
      throw new Error('Invalid team member role command.');
    }
    // The local host directory also contains members without project access.
    // For remote choices, bind the roster read and the write to one saved session.
    const session = await this.checkoutSession(input.workspaceId, undefined, !scope);
    let replayOnly = false;
    if (scope) {
      if (session.memberId !== scope.expectedMemberId || session.memberId === input.memberId)
        throw new TeamRemoteAccessDeniedError(403);
      const roster = await this.projectMembers({ workspaceId: input.workspaceId, projectId: scope.projectId,
        expectedMemberId: scope.expectedMemberId });
      const actor = roster.find(row => row.id === session.memberId);
      const target = roster.find(row => row.id === input.memberId);
      if (actor?.role !== 'owner' || actor.projectAccess !== 'edit' || !target || target.role === 'owner')
        throw new TeamRemoteAccessDeniedError(403);
      const reached = (target.planningOnly ? 'planner' : target.role) === input.role;
      replayOnly = target.roleRevision === input.expectedRevision + 1 && reached;
      if (!replayOnly && (target.roleRevision !== input.expectedRevision || reached))
        throw new Error('Die Rolle hat sich geändert. Bitte aktualisiere die Mitgliederliste.');
    }
    const value = record(await this.authenticated(input.workspaceId, `/v1/workspace/members/${input.memberId}/role`, {
      role: input.role, expectedRevision: input.expectedRevision, mutationId: input.mutationId,
    }, MAX_RESPONSE, session.memberId, 15_000, session));
    await this.checkoutSession(input.workspaceId, session);
    if (!value || value.memberId !== input.memberId || value.role !== input.role ||
      !Number.isSafeInteger(value.revision) || value.revision !== input.expectedRevision + 1 ||
      typeof value.repeated !== 'boolean' || (replayOnly && !value.repeated)) {
      throw new Error('Coordinator returned an invalid member role result.');
    }
    return { memberId: input.memberId, role: input.role, revision: value.revision, repeated: value.repeated };
  }

  async setCardTitle(input: { workspaceId: string; projectId: string; expectedMemberId?: string; cardId: string;
    title: string; expectedRevision: number; mutationId: string }): Promise<{
    cardId: string; title: string; revision: number; repeated: boolean;
  }> {
    if (!UUID.test(input.projectId) || !UUID.test(input.cardId) || !UUID.test(input.mutationId) ||
      typeof input.title !== 'string' || !input.title.trim() || input.title.trim().length > 160 ||
      /[\x00-\x1f\x7f]/.test(input.title) || !Number.isSafeInteger(input.expectedRevision) || input.expectedRevision < 0)
      throw new Error('Invalid team card title command.');
    const title = input.title.trim();
    const value = record(await this.projectRead(input,
      `/v1/projects/${input.projectId}/cards/${input.cardId}/title`, {
        title, expectedRevision: input.expectedRevision, mutationId: input.mutationId,
      }));
    if (!value || value.cardId !== input.cardId || value.title !== title ||
      !Number.isSafeInteger(value.revision) || Number(value.revision) < 0 || typeof value.repeated !== 'boolean')
      throw new Error('Coordinator returned an invalid card title result.');
    return { cardId: input.cardId, title, revision: value.revision as number, repeated: value.repeated };
  }

  private async editTeamCard(input: { workspaceId: string; expectedMemberId?: string; projectId: string; cardId: string },
    action: 'priority' | 'planning' | 'table-plan', data: Record<string, unknown>) {
    const { workspaceId, expectedMemberId, projectId, cardId } = input;
    const path = `/v1/projects/${projectId}/cards/${cardId}/${action}`;
    if (expectedMemberId === undefined && action !== 'table-plan')
      return record(await this.authenticated(workspaceId, path, data));
    if (!expectedMemberId || !UUID.test(expectedMemberId) || !UUID.test(workspaceId))
      throw new TeamRemoteAccessDeniedError(403);
    const session = await this.checkoutSession(workspaceId);
    if (expectedMemberId !== session.memberId) throw new TeamRemoteAccessDeniedError(403);
    const receipt = await this.authenticated(workspaceId, path, { ...data, workspaceId, expectedMemberId },
      4096, expectedMemberId, 15_000, session);
    await this.checkoutSession(workspaceId, session);
    return record(receipt);
  }

  async setCardPriority(input: { workspaceId: string; expectedMemberId?: string; projectId: string; cardId: string;
    priority: CardPriority; expectedRevision: number; mutationId: string }): Promise<{
    cardId: string; revision: number; priority: CardPriority; repeated: boolean;
  }> {
    if (!UUID.test(input.projectId) || !UUID.test(input.cardId) || !UUID.test(input.mutationId) ||
      !PRIORITIES.includes(input.priority) || !Number.isSafeInteger(input.expectedRevision) || input.expectedRevision < 0) {
      throw new Error('Invalid team card priority command.');
    }
    const value = await this.editTeamCard(input, 'priority', {
      priority: input.priority, expectedRevision: input.expectedRevision, mutationId: input.mutationId,
    });
    if (!value || value.cardId !== input.cardId || value.priority !== input.priority ||
      !Number.isSafeInteger(value.revision) || Number(value.revision) < 0 || typeof value.repeated !== 'boolean') {
      throw new Error('Coordinator returned an invalid card priority result.');
    }
    return { cardId: input.cardId, revision: value.revision as number, priority: input.priority, repeated: value.repeated };
  }

  async setCardPlanning(input: { workspaceId: string; expectedMemberId?: string; projectId: string; cardId: string;
    plannedDueDate?: string | null; expectedPlannedDueDate?: string | null;
    planningArea: string | null; nextStep: string | null; expectedRevision: number; mutationId: string }): Promise<{
    cardId: string; revision: number; planningArea: string | null; nextStep: string | null; plannedDueDate?: string | null; repeated: boolean;
  }> {
    const validText = (value: unknown, max: number) => value === null ||
      (typeof value === 'string' && value.length <= max && !/[\x00-\x1f\x7f]/.test(value));
    if (!UUID.test(input.projectId) || !UUID.test(input.cardId) || !UUID.test(input.mutationId) ||
      !Number.isSafeInteger(input.expectedRevision) || input.expectedRevision < 0 ||
      !validText(input.planningArea, 80) || !validText(input.nextStep, 240))
      throw new Error('Invalid team card planning command.');
    // An older planning endpoint would silently ignore a date, including an explicit clear.
    const { plannedDueDate, expectedPlannedDueDate } = input;
    const dated = plannedDueDate !== undefined || expectedPlannedDueDate !== undefined;
    const date = (v: unknown) => v === null || (typeof v === 'string' && validCalendarDate(v));
    if (dated && (!date(plannedDueDate) || !date(expectedPlannedDueDate))) throw Error('Invalid team card date.');
    const value = await this.editTeamCard(input, dated ? 'table-plan' : 'planning', {
      planningArea: input.planningArea, nextStep: input.nextStep, expectedRevision: input.expectedRevision,
      mutationId: input.mutationId, ...(dated && { plannedDueDate, expectedPlannedDueDate }),
    });
    if (!value || value.cardId !== input.cardId || !Number.isSafeInteger(value.revision) ||
      Number(value.revision) < input.expectedRevision || !validText(value.planningArea, 80) || !validText(value.nextStep, 240) ||
      (dated && (value.plannedDueDate !== plannedDueDate || value.planningArea !== (input.planningArea?.trim() || null) ||
        value.nextStep !== (input.nextStep?.trim() || null))) ||
      typeof value.repeated !== 'boolean') throw new Error('Coordinator returned an invalid card planning result.');
    return { cardId: input.cardId, revision: value.revision as number,
      planningArea: value.planningArea as string | null, nextStep: value.nextStep as string | null,
      repeated: value.repeated, ...(dated && { plannedDueDate }) };
  }

  async cardPlanningRequests(input: { workspaceId: string; projectId: string; cardId: string }): Promise<TeamCardPlanningRequest[]> {
    if (!UUID.test(input.projectId) || !UUID.test(input.cardId)) throw new Error('Invalid planning request query.');
    const value = await this.authenticated(input.workspaceId,
      `/v1/projects/${input.projectId}/cards/${input.cardId}/planning-requests`);
    if (!Array.isArray(value) || value.length > 100) throw new Error('Coordinator returned invalid planning requests.');
    return value.map((item) => checkedPlanningRequest(item, input.projectId, input.cardId));
  }

  async pendingCardPlanningDecisions(input: { workspaceId: string; projectId: string }): Promise<TeamCardPlanningDecisionList> {
    if (!UUID.test(input.projectId)) throw new Error('Invalid planning decision query.');
    const value = record(await this.authenticated(input.workspaceId,
      `/v1/projects/${input.projectId}/planning-decisions`));
    if (!value || !Array.isArray(value.items) || value.items.length > 100 || typeof value.truncated !== 'boolean')
      throw new Error('Coordinator returned invalid planning decisions.');
    const items = value.items.map((item) => {
      const row = record(item);
      if (!row || !UUID.test(String(row.requestId)) || !UUID.test(String(row.cardId)) ||
        typeof row.cardTitle !== 'string' || row.cardTitle.length > 240 ||
        typeof row.authorName !== 'string' || row.authorName.length > 80 ||
        typeof row.createdAt !== 'string' || !Number.isFinite(Date.parse(row.createdAt)) ||
        typeof row.hasSource !== 'boolean') throw new Error('Coordinator returned invalid planning decisions.');
      return { requestId: row.requestId as string, cardId: row.cardId as string,
        cardTitle: row.cardTitle as string, authorName: row.authorName as string,
        createdAt: row.createdAt as string, hasSource: row.hasSource as boolean };
    });
    return { items, truncated: value.truncated };
  }

  async cardPlanningSource(input: { workspaceId: string; projectId: string; cardId: string;
    requestId: string }): Promise<TeamCardPlanningSource> {
    if (![input.projectId, input.cardId, input.requestId].every((id) => UUID.test(id)))
      throw new Error('Invalid planning source request.');
    return checkedPlanningSource(await this.authenticated(input.workspaceId,
      `/v1/projects/${input.projectId}/cards/${input.cardId}/planning-requests/${input.requestId}/source`),
      input.requestId, input.cardId);
  }

  async proposeCardPlanning(input: { workspaceId: string; expectedMemberId?: string; projectId: string; cardId: string;
    planningArea: string | null; nextStep: string | null; plannedDueDate?: string | null; rationale: string;
    baseRevision: number; mutationId: string; sourceMessageId?: string | null;
    sourceManagerReplyId?: string | null }): Promise<{ request: TeamCardPlanningRequest; repeated: boolean }> {
    if (!UUID.test(input.projectId) || !UUID.test(input.cardId) || !UUID.test(input.mutationId) ||
      !Number.isSafeInteger(input.baseRevision) || input.baseRevision < 0 ||
      !validPlanningText(input.planningArea, 80) || !validPlanningText(input.nextStep, 240) ||
      (input.plannedDueDate !== undefined && input.plannedDueDate !== null &&
        (typeof input.plannedDueDate !== 'string' || !validCalendarDate(input.plannedDueDate))) ||
      !validPlanningText(input.rationale, 500, true) ||
      (input.sourceMessageId != null && !UUID.test(input.sourceMessageId)) ||
      (input.sourceManagerReplyId != null && (!UUID.test(input.sourceManagerReplyId) || !input.sourceMessageId)))
      throw new Error('Invalid planning request.');
    if (input.plannedDueDate !== undefined) {
      // Older coordinators silently discard this field but still persist area/step requests.
      // Check a positive protocol capability before the first write to avoid a ghost proposal.
      const workspace = record(await this.projectRead(input, '/v1/workspace'));
      const capabilities = record(workspace?.protocolCapabilities);
      if (capabilities?.cardPlanningDueDate !== 1)
        throw new Error('The team coordinator must be updated before submitting a planning date. No proposal was sent.');
    }
    const result = checkedPlanningResult(await this.projectRead(input,
      `/v1/projects/${input.projectId}/cards/${input.cardId}/planning-requests`, {
        planningArea: input.planningArea, nextStep: input.nextStep,
        ...(input.plannedDueDate === undefined ? {} : { plannedDueDate: input.plannedDueDate }),
        rationale: input.rationale,
        baseRevision: input.baseRevision, mutationId: input.mutationId,
        sourceMessageId: input.sourceMessageId ?? null,
        sourceManagerReplyId: input.sourceManagerReplyId ?? null,
      }), input.projectId, input.cardId);
    if (result.request.sourceMessageId !== (input.sourceMessageId ?? null) ||
      result.request.sourceManagerReplyId !== (input.sourceManagerReplyId ?? null) ||
      result.request.updatesPlannedDueDate !== (input.plannedDueDate !== undefined) ||
      result.request.plannedDueDate !== (input.plannedDueDate ?? null))
      throw new Error('Coordinator confirmed a different planning source.');
    return result;
  }

  async decideCardPlanning(input: { workspaceId: string; projectId: string; cardId: string;
    requestId: string; decision: 'accept' | 'reject'; reason: string;
    expectedRevision: number; mutationId: string }): Promise<{ request: TeamCardPlanningRequest; repeated: boolean }> {
    if (!UUID.test(input.projectId) || !UUID.test(input.cardId) || !UUID.test(input.requestId) ||
      !UUID.test(input.mutationId) || !['accept', 'reject'].includes(input.decision) ||
      !Number.isSafeInteger(input.expectedRevision) || input.expectedRevision < 0 ||
      !validPlanningText(input.reason, 500, input.decision === 'reject'))
      throw new Error('Invalid planning decision.');
    const result = checkedPlanningResult(await this.authenticated(input.workspaceId,
      `/v1/projects/${input.projectId}/cards/${input.cardId}/planning-requests/${input.requestId}/decision`, {
        decision: input.decision, reason: input.reason, expectedRevision: input.expectedRevision,
        mutationId: input.mutationId,
      }), input.projectId, input.cardId);
    if (result.request.id !== input.requestId) throw new Error('Coordinator returned an unrelated planning decision.');
    return result;
  }

  async assignCard(input: Parameters<StudioAPI['assignTeamCard']>[0]): ReturnType<StudioAPI['assignTeamCard']> {
    // An assignment must never fall back to the currently saved account.
    if (!UUID.test(input.workspaceId) || !UUID.test(input.expectedMemberId)) throw new TeamRemoteAccessDeniedError(403);
    if (!UUID.test(input.projectId) || !UUID.test(input.cardId) || !UUID.test(input.mutationId) ||
      (input.assigneeMemberId !== null && !UUID.test(input.assigneeMemberId)) ||
      !Number.isSafeInteger(input.expectedRevision) || input.expectedRevision < 0) {
      throw new Error('Invalid team card assignment.');
    }
    const value = record(await this.projectRead(input,
      `/v1/projects/${input.projectId}/cards/${input.cardId}/assignee`, {
        assigneeMemberId: input.assigneeMemberId, expectedRevision: input.expectedRevision, mutationId: input.mutationId,
      }));
    if (!value || value.cardId !== input.cardId || value.assigneeMemberId !== input.assigneeMemberId ||
      !Number.isSafeInteger(value.revision) || Number(value.revision) < 0 || typeof value.repeated !== 'boolean') {
      throw new Error('Coordinator returned an invalid card assignment result.');
    }
    return { cardId: input.cardId, assigneeMemberId: input.assigneeMemberId,
      revision: value.revision as number, repeated: value.repeated };
  }

  async setCardAgent(input: TeamCardAgentChange): Promise<TeamCardAgentReceipt> {
    const { workspaceId, projectId, expectedMemberId, cardId, expectedRevision, mutationId } = input;
    if (![projectId, cardId, expectedMemberId, mutationId].every((id) => UUID.test(id)) ||
      !Number.isSafeInteger(expectedRevision) || expectedRevision < 0) throw new Error('Invalid team card agent.');
    const agent = input.agent && checkedFixedAgent(input.agent);
    const value = record(await this.projectRead(input, `/v1/projects/${projectId}/cards/${cardId}/agent`,
      { workspaceId, projectId, expectedMemberId, cardId, expectedRevision, mutationId, agent }, 15_000, TEAM_AGENT_BYTES));
    if (!value || value.cardId !== cardId || value.revision !== expectedRevision + 1 || typeof value.repeated !== 'boolean' ||
      !sameTeamAgent(value.agent === null ? null : checkedFixedAgent(value.agent), agent)) throw new Error('Coordinator returned an invalid card agent result.');
    return { cardId, revision: value.revision, agent, repeated: value.repeated };
  }

  async setCardBase(input: TeamCardBaseChange): Promise<TeamCardBaseReceipt> {
    const { workspaceId, projectId, expectedMemberId, cardId, expectedRevision, mutationId } = input;
    if (![projectId, cardId, expectedMemberId, mutationId].every((id) => UUID.test(id)) ||
      !Number.isSafeInteger(expectedRevision) || expectedRevision < 0) throw new Error('Invalid team card base.');
    const base = input.base && checkedTeamBase(input.base);
    const value = record(await this.projectRead(input, `/v1/projects/${projectId}/cards/${cardId}/base`,
      { workspaceId, projectId, expectedMemberId, cardId, expectedRevision, mutationId, base }, 15_000, TEAM_BASE_BYTES));
    if (!value || value.cardId !== cardId || value.revision !== expectedRevision + 1 || typeof value.repeated !== 'boolean' ||
      !sameTeamBase(value.base === null ? null : checkedTeamBase(value.base), base)) throw new Error('Coordinator returned an invalid card base result.');
    return { cardId, revision: value.revision, base, repeated: value.repeated };
  }

  /** Releases cards that wait for a card finished by hand, or takes that back. It starts nothing. */
  async releaseTeamCards(input: TeamCardRelease, expected?: { memberId: string; fingerprint: string },
    current?: () => boolean): Promise<TeamCardReleaseResult> {
    const change = checkedTeamCardRelease(input);
    const path = `/v1/projects/${change.projectId}/cards/${change.cardId}/release`;
    const limit = change.renewal?.action === 'inspect' ? TEAM_RELEASE_INSPECTION_BYTES : TEAM_RELEASE_BYTES;
    if (!expected && !current)
      return checkedTeamCardReleaseResult(await this.projectRead(change, path, { ...change }, 15_000, limit), change);
    const session = await this.checkoutSession(change.workspaceId, expected);
    if (session.memberId !== change.expectedMemberId) throw new TeamRemoteAccessDeniedError(403);
    try {
      return checkedTeamCardReleaseResult(await this.authenticated(change.workspaceId, path, { ...change },
        limit, change.expectedMemberId, 15_000, session, false, current), change);
    } finally {
      await this.checkoutSession(change.workspaceId, session);
    }
  }

  async cardArchive(input: ArchiveQuery): Promise<TeamArchivePage> {
    const query = checkedArchiveQuery(input);
    const path = '/v1/projects/' + query.projectId + '/card-archive' + (query.before ? '?before=' + query.before : '');
    return checkedArchivePage(await this.projectRead(query, path, undefined, 15_000, 192 * 1024), query);
  }

  async changeCardArchive(input: TeamArchiveChange): Promise<TeamArchiveReceipt> {
    const change = checkedArchiveChange(input);
    const path = '/v1/projects/' + change.projectId + '/cards/' + change.cardId + '/archive';
    const reply = await this.projectRead(change, path, { ...change }, 15_000, 2048);
    return checkedArchiveReceipt(reply, change);
  }

  async reviewCardArchive(input: TeamArchiveReview): Promise<TeamArchiveReceipt> {
    const change = checkedArchiveReview(input);
    const path = '/v1/projects/' + change.projectId + '/cards/' + change.cardId + '/archive-requests';
    const reply = await this.projectRead(change, path, { ...change }, 15_000, 2048);
    return checkedArchiveReceipt(reply, change);
  }

  async cardTrash(input: ArchiveQuery): Promise<TeamTrashPage> {
    const query = checkedArchiveQuery(input);
    const path = '/v1/projects/' + query.projectId + '/card-trash' + (query.before ? '?before=' + query.before : '');
    return checkedTrashPage(await this.projectRead(query, path, undefined, 15_000, 192 * 1024), query);
  }

  async cardTrashEffects(input: TrashEffectsQuery): Promise<TeamTrashEffects> {
    const query = checkedTrashEffectsQuery(input);
    const path = '/v1/projects/' + query.projectId + '/cards/' + query.cardId + '/trash';
    return checkedTrashEffects(await this.projectRead(query, path, undefined, 15_000, 2048), query);
  }

  async changeCardTrash(input: TeamTrashCommand): Promise<TeamTrashReceipt> {
    const change = checkedTrashCommand(input);
    const path = '/v1/projects/' + change.projectId + '/cards/' + change.cardId + '/trash';
    return checkedTrashReceipt(await this.projectRead(change, path, { ...change }, 15_000, 2048), change);
  }

  async reorderBoardColumn(input: TeamColumnOrder): Promise<TeamColumnOrderReceipt> {
    const change = checkedColumnOrder(input);
    const { workspaceId, projectId, expectedMemberId } = change;
    const session = await this.checkoutSession(workspaceId);
    if (expectedMemberId !== session.memberId) throw new TeamRemoteAccessDeniedError(403);
    const result = await this.authenticated(workspaceId, `/v1/projects/${projectId}/board/columns`,
      { ...change }, TEAM_COLUMN_BYTES, expectedMemberId, 15_000, session);
    await this.checkoutSession(workspaceId, session);
    return checkedColumnOrderReceipt(result, change);
  }

  async applyColumnPlan(input: TeamColumnPlan): Promise<ColumnPlanReceipt> {
    const plan = checkedTeamColumnPlan(input);
    const { workspaceId, projectId, expectedMemberId } = plan;
    const session = await this.checkoutSession(workspaceId);
    if (expectedMemberId !== session.memberId) throw new TeamRemoteAccessDeniedError(403);
    const result = await this.authenticated(workspaceId, `/v1/projects/${projectId}/board/columns/plan`,
      { ...plan }, TEAM_COLUMN_PLAN_BYTES, expectedMemberId, 15_000, session);
    await this.checkoutSession(workspaceId, session);
    return checkedColumnPlanReceipt(result);
  }

  async changeLabels(input: TeamLabelCommand): Promise<TeamLabelReceipt> {
    const command = checkedTeamLabelCommand(input);
    const { workspaceId, projectId, expectedMemberId } = command;
    const session = await this.checkoutSession(workspaceId);
    if (expectedMemberId !== session.memberId) throw new TeamRemoteAccessDeniedError(403);
    const result = await this.authenticated(workspaceId, `/v1/projects/${projectId}/labels`, { ...command }, TEAM_LABEL_BYTES, expectedMemberId, 15_000, session);
    await this.checkoutSession(workspaceId, session);
    return checkedTeamLabelReceipt(result);
  }

  async changeBoardColumn(input: TeamColumnChange): Promise<TeamColumnReceipt> {
    const change = checkedColumnChange(input);
    if (change.name !== undefined && sharedTeamTitle(change.name) !== change.name) throw Error('Invalid request body');
    const { workspaceId, projectId, expectedMemberId } = change;
    const session = await this.checkoutSession(workspaceId);
    if (expectedMemberId !== session.memberId) throw new TeamRemoteAccessDeniedError(403);
    const result = await this.authenticated(workspaceId, `/v1/projects/${projectId}/board/columns`,
      { ...change }, TEAM_COLUMN_BYTES, expectedMemberId, 15_000, session);
    await this.checkoutSession(workspaceId, session);
    return checkedColumnReceipt(result, change);
  }

  async changePhaseRules(input: TeamRulesChange): Promise<TeamRulesReceipt> {
    const change = checkedRulesChange(input);
    return checkedRulesReceipt(await this.projectRead(change, `/v1/projects/${change.projectId}/board/columns/rules`, { ...change }, 15_000, TEAM_RULES_BYTES), change);
  }

  async changeBoard(input: TeamBoardChange): Promise<TeamBoardReceipt> {
    const change = checkedBoardChange(input);
    const { workspaceId, projectId, expectedMemberId } = change;
    const session = await this.checkoutSession(workspaceId);
    if (expectedMemberId !== session.memberId) throw new TeamRemoteAccessDeniedError(403);
    const result = await this.authenticated(workspaceId, `/v1/projects/${projectId}/board/positions`,
      { ...change }, 8192, expectedMemberId, 15_000, session);
    await this.checkoutSession(workspaceId, session);
    return checkedBoardReceipt(result, change);
  }

  async moveCard(input: Parameters<StudioAPI['moveTeamCard']>[0]): ReturnType<StudioAPI['moveTeamCard']> {
    if (!UUID.test(input.workspaceId) || !UUID.test(input.expectedMemberId)) throw new TeamRemoteAccessDeniedError(403);
    if (!UUID.test(input.projectId) || !UUID.test(input.cardId) || !UUID.test(input.columnId) ||
      !UUID.test(input.mutationId) || !Number.isSafeInteger(input.expectedRevision) || input.expectedRevision < 0) {
      throw new Error('Invalid team card move command.');
    }
    const value = record(await this.projectRead(input,
      `/v1/projects/${input.projectId}/cards/${input.cardId}/column`, {
        columnId: input.columnId, expectedRevision: input.expectedRevision, mutationId: input.mutationId,
        expectedAutoStart: input.expectedAutoStart, ...(input.approval && { approval: { runId: input.approval.runId } }),
      }));
    if (!value || value.cardId !== input.cardId || value.columnId !== input.columnId ||
      !Number.isSafeInteger(value.revision) || Number(value.revision) < 0 || typeof value.repeated !== 'boolean') {
      throw new Error('Coordinator returned an invalid card move result.');
    }
    let agentLaunch: TeamAgentLaunch | null = null;
    if (value.agentLaunch !== undefined && value.agentLaunch !== null) {
      const launch = record(value.agentLaunch);
      if (!launch || !['pending', 'dispatching', 'started', 'failed'].includes(String(launch.state)) ||
        typeof launch.agentId !== 'string' || !UUID.test(launch.agentId) ||
        (launch.sessionId !== null && (typeof launch.sessionId !== 'string' || !UUID.test(launch.sessionId)))) {
        throw new Error('Coordinator returned an invalid team agent launch.');
      }
      agentLaunch = { state: launch.state as TeamAgentLaunch['state'], agentId: launch.agentId,
        sessionId: launch.sessionId as string | null };
    }
    return { cardId: input.cardId, columnId: input.columnId, revision: value.revision as number,
      repeated: value.repeated, agentLaunch };
  }

  // Keep the asynchronous identity lookup in keystroke order with local sealing and
  // immediate reopens. Never block later keystrokes on the network response.
  private draftStorage: Promise<void> = Promise.resolve();
  private withDraftStorage<T>(input: TeamDraftTarget & { expectedMemberId?: string },
    operation: (scope: TeamDraftScope) => Promise<T>): Promise<T> {
    const result = this.draftStorage.then(async () => operation(await this.draftScope(input)));
    this.draftStorage = result.then(() => undefined, () => undefined);
    return result;
  }

  /** The editor can pin its opening identity, but only the saved connection supplies authorship. */
  private async draftScope(input: TeamDraftTarget & { expectedMemberId?: string }): Promise<TeamDraftScope> {
    const { workspaceId, projectId, cardId, expectedMemberId } = input;
    if (![workspaceId, projectId, cardId].every((id) => typeof id === 'string' && UUID.test(id)))
      throw new Error('Invalid team draft target.');
    const connection = await this.connections.get(workspaceId);
    if (!connection || !UUID.test(connection.memberId)) throw new Error('This team workspace is not saved on this device.');
    if (expectedMemberId !== undefined && expectedMemberId !== connection.memberId)
      throw new Error('Team account changed before the request was sent.');
    return { workspaceId, projectId, cardId, memberId: connection.memberId };
  }

  async updateCardDraft(input: PendingTeamDraftUpdate & { expectedMemberId?: string }): Promise<TeamCardDraft & { repeated: boolean }> {
    if (!UUID.test(input.projectId) || !UUID.test(input.cardId) || !UUID.test(input.mutationId) ||
      typeof input.update !== 'string' || input.update.length > 90_000) throw new Error('Invalid team draft update.');
    const item = await this.withDraftStorage(input, async (scope) => {
      const update = { ...scope, mutationId: input.mutationId, update: input.update };
      await this.outbox?.enqueue(update);
      return update;
    });
    return this.sendCardDraftUpdate(item);
  }

  private async sendCardDraftUpdate(input: OwnedTeamDraftUpdate): Promise<TeamCardDraft & { repeated: boolean }> {
    const value = record(await this.authenticated(input.workspaceId,
      `/v1/projects/${input.projectId}/cards/${input.cardId}/draft`,
      { mutationId: input.mutationId, update: input.update }, MAX_RESPONSE, input.memberId));
    if (typeof value?.repeated !== 'boolean') throw new Error('Coordinator returned an invalid card draft.');
    const checked = checkedDraft(value, input.projectId, input.cardId);
    await this.outbox?.acknowledge(input);
    await this.draftScope({ ...input, expectedMemberId: input.memberId });
    return { ...checked, repeated: value.repeated };
  }

  async stageCardDraftUpdate(input: StagedTeamDraftUpdate & { expectedMemberId?: string }): Promise<void> {
    await this.withDraftStorage(input, async (scope) => {
      if (!this.outbox) throw new Error('Protected team draft storage is unavailable.');
      await this.outbox.stage({ ...input, ...scope });
    });
  }

  async pendingCardDraftUpdates(input: TeamDraftTarget & { expectedMemberId?: string }): Promise<PendingTeamDraftUpdate[]> {
    return this.withDraftStorage(input, async (scope) => {
      const pending = await this.outbox?.list(scope) ?? [];
      if (pending.length) await this.draftScope({ ...scope, expectedMemberId: scope.memberId });
      return pending.map(({ memberId: _owner, ...item }) => item);
    });
  }

  async resumeCardDraftUpdates(input: TeamDraftTarget & { expectedMemberId?: string }): Promise<number> {
    const pending = await this.withDraftStorage(input, async (scope) => await this.outbox?.list(scope, true) ?? []);
    for (const update of pending) await this.sendCardDraftUpdate(update);
    return pending.length;
  }

  /** Authenticated event stream; credentials stay in the main process and never enter a URL. */
  async streamCardDraft(input: TeamDraftTarget & { expectedMemberId?: string },
    onEvent: (event: TeamDraftStreamEvent) => void, signal: AbortSignal): Promise<void> {
    if (!UUID.test(input.projectId) || !UUID.test(input.cardId)) throw new Error('Invalid team draft target.');
    const connection = await this.connections.get(input.workspaceId);
    if (!connection) throw new Error('This team workspace is not saved on this device.');
    if (input.expectedMemberId !== undefined && input.expectedMemberId !== connection.memberId)
      throw new Error('Team account changed before the request was sent.');
    const idle = new AbortController();
    let idleTimer = setTimeout(() => idle.abort(), 15_000);
    const activeSignal = AbortSignal.any([signal, idle.signal]);
    const refreshIdle = () => { clearTimeout(idleTimer); idleTimer = setTimeout(() => idle.abort(), 15_000); };
    let response: Response;
    try {
      response = await this.guardedRequest(`${connection.coordinatorUrl}/v1/projects/${input.projectId}/cards/${input.cardId}/draft/events`, {
        headers: { Authorization: `Bearer ${connection.credential}` }, redirect: 'error', signal: activeSignal,
      });
    } catch (error) {
      clearTimeout(idleTimer);
      if (signal.aborted) return;
      throw new Error('Coordinator event stream is unavailable.', { cause: error });
    }
    if (response.status === 401 || response.status === 403) {
      clearTimeout(idleTimer);
      throw new Error('Team access was revoked or is unavailable.');
    }
    if (!response.ok || !response.body || !response.headers.get('content-type')?.startsWith('text/event-stream')) {
      clearTimeout(idleTimer);
      throw new Error('Coordinator returned an invalid event stream.');
    }
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffered = '';
    try {
      while (!signal.aborted) {
        const item = await reader.read();
        if (item.done) break;
        refreshIdle();
        buffered += decoder.decode(item.value, { stream: true });
        if (buffered.length > 32_000) throw new Error('Coordinator event is too large.');
        let boundary = buffered.indexOf('\n\n');
        while (boundary >= 0) {
          const frame = buffered.slice(0, boundary);
          buffered = buffered.slice(boundary + 2);
          const type = /^event: (.+)$/m.exec(frame)?.[1];
          const data = /^data: (.+)$/m.exec(frame)?.[1];
          if (type && data) {
            let value: unknown;
            try { value = JSON.parse(data) as unknown; } catch { throw new Error('Coordinator event is invalid.'); }
            const body = record(value);
            if (type === 'draft' || type === 'card') {
              if (!body || !Number.isSafeInteger(body.revision) || Number(body.revision) < 0) {
                throw new Error('Coordinator event is invalid.');
              }
              onEvent({ type, revision: body.revision as number });
            } else if (type === 'presence') {
              if (!body || !Array.isArray(body.members) || body.members.length > 100) {
                throw new Error('Coordinator event is invalid.');
              }
              const members = body.members.map((item) => {
                const member = record(item);
                if (!member || typeof member.memberId !== 'string' || !UUID.test(member.memberId) ||
                  typeof member.displayName !== 'string' || !member.displayName.trim() || member.displayName.length > 80 ||
                  (member.editing !== undefined && member.editing !== true)) {
                  throw new Error('Coordinator event is invalid.');
                }
                return { memberId: member.memberId, displayName: member.displayName,
                  ...(member.editing === true ? { editing: true as const } : {}) };
              });
              onEvent({ type: 'presence', members });
            }
          }
          boundary = buffered.indexOf('\n\n');
        }
      }
    } catch (error) {
      if (!signal.aborted) throw error;
    } finally { clearTimeout(idleTimer); await reader.cancel().catch(() => undefined); }
    if (!signal.aborted) throw new Error('Coordinator event stream closed.');
  }

  /** Only says that something changed. The board is still read with this member's own rights. */
  async streamBoard(input: { workspaceId: string; projectId: string }, onEvent: (event: 'connected' | 'changed') => void,
    signal: AbortSignal): Promise<void> {
    if (!UUID.test(input.projectId)) throw new Error('Invalid team board watch.');
    const connection = await this.connections.get(input.workspaceId);
    if (!connection) throw new Error('This team workspace is not saved on this device.');
    return readBoardStream((active) => this.guardedRequest(
      `${connection.coordinatorUrl}/v1/projects/${input.projectId}/board/events`,
      { headers: { Authorization: `Bearer ${connection.credential}` }, signal: active }), onEvent, signal);
  }

  /** Reconnect is owned by the main-process watch loop; every event is validated before UI delivery. */
  async streamWhiteboard(input: { workspaceId: string; projectId: string; clientId: string },
    onEvent: (event: TeamWhiteboardStreamEvent) => void, signal: AbortSignal): Promise<void> {
    if (!UUID.test(input.projectId) || !UUID.test(input.clientId)) throw new Error('Invalid team Whiteboard watch.');
    const connection = await this.connections.get(input.workspaceId);
    if (!connection) throw new Error('This team workspace is not saved on this device.');
    const idle = new AbortController();
    let timer = setTimeout(() => idle.abort(), 15_000);
    const refresh = () => { clearTimeout(timer); timer = setTimeout(() => idle.abort(), 15_000); };
    let response: Response;
    try {
      response = await this.guardedRequest(`${connection.coordinatorUrl}/v1/projects/${input.projectId}/whiteboard/events?clientId=${input.clientId}`, {
        headers: { Authorization: `Bearer ${connection.credential}` }, signal: AbortSignal.any([signal, idle.signal]),
      });
    } catch (error) {
      clearTimeout(timer);
      if (signal.aborted) return;
      throw new Error('Coordinator Whiteboard stream is unavailable.', { cause: error });
    }
    if (response.status === 401 || response.status === 403) {
      clearTimeout(timer);
      throw new Error('Team access was revoked or is unavailable.');
    }
    if (!response.ok || !response.body || !response.headers.get('content-type')?.startsWith('text/event-stream')) {
      clearTimeout(timer);
      throw new Error('Coordinator returned an invalid Whiteboard stream.');
    }
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffered = '';
    try {
      while (!signal.aborted) {
        const item = await reader.read();
        if (item.done) break;
        refresh();
        buffered += decoder.decode(item.value, { stream: true });
        // 100 live clients may each select 20 IDs; keep a finite bound above that valid frame.
        if (buffered.length > 128 * 1024) throw new Error('Coordinator Whiteboard event is too large.');
        let boundary = buffered.indexOf('\n\n');
        while (boundary >= 0) {
          const frame = buffered.slice(0, boundary);
          buffered = buffered.slice(boundary + 2);
          const type = /^event: (.+)$/m.exec(frame)?.[1];
          const data = /^data: (.+)$/m.exec(frame)?.[1];
          if (type && data) {
            let value: unknown;
            try { value = JSON.parse(data) as unknown; } catch { throw new Error('Invalid Whiteboard event.'); }
            const item = record(value);
            if (type === 'revision') {
              if (!item || !Number.isSafeInteger(item.revision) || Number(item.revision) < 0)
                throw new Error('Invalid Whiteboard event.');
              const moved = whiteboardMove(item.moved);
              onEvent({ type: 'revision', revision: item.revision as number, ...(moved && { moved }) });
            } else if (type === 'selection') {
              if (!item || !Array.isArray(item.members) || item.members.length > 100 ||
                item.members.some((member: unknown) => !record(member) ||
                  !UUID.test(String(record(member)?.memberId)) || !UUID.test(String(record(member)?.clientId)) ||
                  typeof record(member)?.displayName !== 'string' ||
                  !Array.isArray(record(member)?.nodeIds) ||
                  (record(member)?.nodeIds as unknown[]).length > 20 ||
                  (record(member)?.nodeIds as unknown[]).some((id) => typeof id !== 'string' || !UUID.test(id))))
                throw new Error('Invalid Whiteboard event.');
              onEvent({ type: 'selection', members: item.members as TeamWhiteboardSelectionMember[] });
            }
          }
          boundary = buffered.indexOf('\n\n');
        }
      }
    } catch (error) {
      if (!signal.aborted) throw error;
    } finally { clearTimeout(timer); await reader.cancel().catch(() => undefined); }
    if (!signal.aborted) throw new Error('Coordinator Whiteboard stream closed.');
  }

  private async authenticated(workspaceId: string, path: string, body?: Record<string, unknown>,
    maxResponse = MAX_RESPONSE, expectedMemberId?: string, timeoutMs = 15_000,
    expectedSession?: { memberId: string; fingerprint: string }, includeAreas = false, current?: () => boolean): Promise<unknown> {
    const connection = await this.connections.get(workspaceId);
    if (!connection) throw new Error('This team workspace is not saved on this device.');
    if (expectedSession && expectedSession.fingerprint !== sessionFingerprint(connection))
      throw new TeamRemoteAccessDeniedError(403);
    if (expectedMemberId && connection.memberId !== expectedMemberId)
      throw new Error('Team account changed before the request was sent.');
    if (current && !current()) throw new TeamRemoteAccessDeniedError(403);
    const correction = !!body && /\/member-results\/[0-9a-f-]{36}\/correction$/i.test(path);
    const worker = !!body && (path.endsWith('/member-runs') || /\/member-runs\/[0-9a-f-]{36}\/claim$/i.test(path) ||
      body.action === 'reserve' && (path.endsWith('/manager/follow') || path.endsWith('/manager/repair')));
    let response: Response;
    try {
      response = await this.guardedRequest(`${connection.coordinatorUrl}${path}`, {
        method: body ? 'POST' : 'GET', headers: { Authorization: `Bearer ${connection.credential}`,
          ...(!body && /^\/v1\/projects\/[^/]+\/board(?:\?|$)/.test(path) ? { Accept: WORKFLOW_GATE_ACCEPT } : {}),
          ...(worker ? { Accept: CORRECTION_PATHS_ACCEPT + ', application/json' } : {}),
          ...(body && (path.endsWith('/member-runs') || path.endsWith('/manager/follow')) ? { 'X-Branchloom-Join-Point': '1' } : {}),
          ...(body && path.endsWith('/manager/coordination') ? { 'X-Branchloom-Manager-Order': '1' } : {}),
          ...(!body && path.endsWith('/manager/coordination') ? {
            Accept: MANAGER_CHECKS_ACCEPT, 'X-Branchloom-Join-Point': '1', 'X-Branchloom-Comparison': '1',
          } : {}),
          ...(!body && path.endsWith('/manager/coordination') && includeAreas ? { 'Content-Type': WORK_AREAS_HEADER } : {}),
          ...(body && connection.coordinatorUrl.endsWith('/cloud') && /^\/v1\/projects\/[a-f0-9-]{36}\/invitations$/i.test(path)
            ? { 'X-Branchloom-Invite': 'compact-v1' } : {}),
          ...(body ? { 'Content-Type': 'application/json' } : {}) },
        body: body ? this.namedState(workspaceId, body) : undefined, redirect: 'error', signal: AbortSignal.timeout(timeoutMs),
      }, expectedSession && (correction || path.includes('/member-results/') || path.endsWith('/agent-base') || path.endsWith('/prompt-templates') || path === `/v1/workspace/members/${expectedMemberId}/revoke`
        || path.endsWith('/assignee') || path.endsWith('/column')
        || (path.endsWith('/joint-results') && body?.action === 'card-note')) ? async () => {
        await this.checkoutSession(workspaceId, expectedSession);
      } : undefined, current ? () => {
        if (!current()) throw new TeamRemoteAccessDeniedError(403);
      } : undefined);
    } catch (error) {
      if (error instanceof TeamRemoteAccessDeniedError) throw error;
      throw new Error(correction ? CORRECTION_UNKNOWN : teamOutage(connection.coordinatorUrl));
    }
    if (response.status === 409) this.learnState(workspaceId, await limitedJson(response.clone(), 2_048).catch(() => null));
    if (correction) {
      if (response.status === 401 || response.status === 403) throw new TeamRemoteAccessDeniedError(response.status);
      if (response.status === 404) throw Error(RESULT_GONE);
      if (response.status === 409 || response.status === 400) throw Error(reviewBaseMessages.changed);
      if (response.status === 423) throw Error(reviewBaseMessages.active);
      if (!response.ok) throw Error(CORRECTION_UNKNOWN);
      return limitedJson(response, maxResponse).catch(() => { throw Error(CORRECTION_UNKNOWN); });
    }
    // A hosting service can ask for a confirmed GitHub account before someone gets more rights for code.
    if (response.status === 409 && /\/(?:role|agent-start|result-sharing|repositories)$/.test(path)) {
      const reason = memberGithubReason(record(await limitedJson(response.clone(), 2_048).catch(() => null))?.githubIssue);
      if (reason) throw new Error(reason);
    }
    if (!response.ok && path.includes('/discussion/manager-questions')) {
      if ([404, 405, 501].includes(response.status)) throw Error(questionsUnsupported);
      if (response.status === 409) throw Error(questionChanged);
    }
    if (response.status === 422 && path.endsWith('/prompt-templates')) throw Error(teamPromptFull);
    if (response.status === 409 && path.endsWith('/member-runs') && record(await limitedJson(response.clone(), 2_048).catch(() => null))?.error === pluginConsentMissing) throw Error(pluginPaused);
    if (!response.ok && path.endsWith('/extensions')) {
      if ([404, 405, 501].includes(response.status)) throw Error(teamExtensionUnsupported);
      if (response.status === 409) throw Error(teamExtensionConflict);
      if (response.status === 422) throw Error(teamExtensionFull);
      // An older team server refuses kinds of entries and requests it does not know with the same status.
      if (response.status === 400) throw Error(record(await limitedJson(response, 2_048).catch(() => null))?.error === teamExtensionUnsafe ? teamExtensionUnsafe : teamExtensionUnsupported);
    }
    if (!response.ok && path.endsWith('/project-profile')) {
      if (response.status === 404) throw Error(profileUnavailable);
      if (response.status === 422) throw Error(projectProfileTaken);
      if (response.status === 400) throw Error('Invalid request body');
    }
    if (path.endsWith('/board-reviews') && body?.action === 'check-adoption') {
      if (response.status === 404 && record(await limitedJson(response.clone(), 2_048).catch(() => null))?.error === RESULT_GONE) throw Error(RESULT_GONE);
      if ([400, 404, 405, 501].includes(response.status)) throw Error('Bitte den Teamserver aktualisieren.');
      if (response.status === 409 && record(await limitedJson(response.clone(), 2_048).catch(() => null))?.error === 'Required review pending.') throw Error(pendingReview);
    }
    if (/\/member-results\/[0-9a-f-]{36}\/decision$/.test(path)) {
      if (response.status === 404) throw Error(RESULT_GONE);
      if (response.status === 409) {
        const detail = record(await limitedJson(response.clone(), 2_048).catch(() => null));
        if (detail?.error === 'Required review pending.') throw Error(pendingReview);
        if (detail?.error === RESULT_ADOPTED) throw Error(RESULT_ADOPTED);
      }
    }
    if (path.endsWith('/providers') && [404, 405, 501].includes(response.status)) throw Error(PROVIDERS_UNSUPPORTED);
    if (!response.ok && path.endsWith('/profile')) {
      if (response.status === 404) throw Error(profileUnavailable);
      if (response.status === 409) throw Error(profileChanged);
      if (response.status === 422) throw Error(profileTaken);
      if (response.status === 400) throw Error(profileInvalid);
    }
    // Keep polling for remote stop requests through temporary gateway outages.
    if ([429, 502, 503, 504].includes(response.status) && /\/member-runs\/[a-f0-9-]+\/report$/i.test(path)) {
      await response.body?.cancel().catch(() => undefined);
      throw new Error(teamOutage(connection.coordinatorUrl));
    }
    // Older coordinators have no single-card endpoint. Never fall back to a draft.
    if ([404, 405, 501].includes(response.status) && /\/cards\/[0-9a-f-]{36}\/brief$/i.test(path)) {
      await response.body?.cancel().catch(() => undefined);
      return unsupportedCardBrief;
    }
    if (!response.ok && /\/plan-snapshot(?:\?levels=1)?$/.test(path)) {
      if (path.endsWith('?levels=1') && [400, 404, 405, 501].includes(response.status)) {
        await response.body?.cancel().catch(() => undefined);
        throw Error(levelsUnsupported);
      }
      if ([404, 405, 501].includes(response.status)) throw Error('Dieser Teamserver unterstützt noch keine Lesekopie.');
      if (response.status === 413) throw Error(SNAPSHOT_TOO_LARGE);
    }
    if (response.status === 423 && path.endsWith('/trello-ideas')) throw Error(TEAM_ORDER_LOCKED);
    if (!response.ok && (path.endsWith('/project-planning') || path.endsWith('/idea-transfer'))) {
      if (response.status === 422) throw Error(TEAM_ORDER_CYCLE);
      if (response.status === 423) throw Error(TEAM_ORDER_LOCKED);
      if (response.status === 400) throw Error(TEAM_ORDER_INVALID);
    }
    if (!response.ok && (path.includes('/workflow-plans') || path.endsWith('/card-references') || path.endsWith('/manager/predecessor') ||
      path.endsWith('/manager/review-task'))) {
      if (response.status === 409) throw Error(TEAM_ORDER_CHANGED);
      if (response.status === 422) throw Error(TEAM_ORDER_CYCLE);
      if (response.status === 423) throw Error(TEAM_ORDER_LOCKED);
      if (response.status === 400) throw Error(TEAM_ORDER_INVALID);
    }
    if (!response.ok && (path.endsWith('/manager/order') || path.endsWith('/coordination/ordered'))) {
      if (response.status === 422) throw Error(TEAM_ORDER_CYCLE);
      if (response.status === 423) throw Error(TEAM_ORDER_LOCKED);
      if (path.endsWith('/manager/order') && response.status === 409) throw Error(TEAM_ORDER_CHANGED);
      if (path.endsWith('/manager/order') && response.status === 400) throw Error(TEAM_ORDER_INVALID);
    }
    if (response.status === 409 && (path.endsWith('/labels') || path.endsWith('/cards'))) {
      const detail = record(await limitedJson(response, 2_048).catch(() => null));
      if (path.endsWith('/cards') && detail?.error === MANUAL_COLUMN_REQUIRED) throw Error(MANUAL_COLUMN_REQUIRED);
      const refused = Object.values<string>(PROJECT_LABEL_REFUSED).find(code => code === detail?.error);
      if (refused) throw Error(refused);
    }
    if (response.status === 409 && (path.endsWith('/joint-results') || path.endsWith('/column') || path.endsWith('/columns/plan'))) {
      const detail = record(await limitedJson(response, 2_048).catch(() => null));
      if (detail?.error === 'Required review pending.') throw Error(pendingReview);
      if (detail?.error === TEAM_AGENT_UNRELEASED) throw Error(TEAM_AGENT_UNRELEASED);
      if (detail?.error === TEAM_PHASE_APPROVAL) throw Error(TEAM_PHASE_APPROVAL);
    }
    if (response.status === 409 && (path.endsWith('/board/positions') || path.endsWith('/project-planning')) &&
      record(await limitedJson(response, 2_048).catch(() => null))?.error === TEAM_PHASE_APPROVAL) throw Error(TEAM_PHASE_APPROVAL);
    if (!response.ok && path.endsWith('/board/columns/rules') && [404, 405, 409, 501].includes(response.status)) {
      const reason = record(await limitedJson(response, 2_048).catch(() => null))?.error;
      throw Error(TEAM_RULES_ANSWERS.includes(reason) ? reason as string : response.status === 409 ? 'Team data changed. Reload before retrying.' : TEAM_RULES_UNSUPPORTED);
    }
    if (path.endsWith('/card-reviews')) {
      if ([404, 405, 501].includes(response.status)) throw Error(TEAM_REVIEW_MESSAGES.unsupported);
      if (response.status === 409) throw Error(TEAM_REVIEW_MESSAGES.outdated);
    }
    if ([404,405,501].includes(response.status) && path.endsWith('/board-reviews'))
      throw Error('Bitte den Teamserver aktualisieren.');
    if (!response.ok && path.endsWith('/joint-results') && reviewBaseAction(body?.action)) {
      if ([400, 404, 405, 501].includes(response.status)) throw Error(reviewBaseMessages.legacy);
      if (response.status === 401 || response.status === 403) throw Error(reviewBaseMessages.denied);
      if (response.status === 424) throw Error(reviewBaseMessages.active);
    }
    if (!response.ok && (path.endsWith('/result-sharing') || path.endsWith('/joint-results'))) {
      if (response.status === 401 || response.status === 403) throw new TeamRemoteAccessDeniedError(response.status);
      if ([404, 405, 501].includes(response.status)) throw Error('Bitte den Teamserver aktualisieren.');
      if (response.status === 409) throw Error(jointMessage.conflict);
      if (response.status === 422) throw Error(jointMessage.unavailable);
      if (response.status === 412) throw Error(jointMessage.overlap);
      if (response.status === 413) throw Error(jointMessage.storage);
      if (response.status === 423) throw Error(PROJECT_PAUSE_MESSAGE);
      throw Error('Der Teamserver konnte die gemeinsame Vorschau nicht bestätigen.');
    }
    if (!response.ok && path.includes('/live-preview')) {
      await response.body?.cancel().catch(() => undefined);
      if ([401, 403].includes(response.status)) throw Error(LIVE_DENIED);
      if ([404, 405, 501].includes(response.status)) throw Error('Bitte den Teamserver für die Live-Vorschau aktualisieren.');
      if (response.status === 409) throw Error(LIVE_CHANGED);
      if (response.status === 429) throw Error(LIVE_LIMIT);
      throw Error('Der Teamserver konnte die Live-Vorschau nicht bestätigen.');
    }
    if (!response.ok && path.includes('/design-proofs')) {
      if ([401, 403].includes(response.status)) throw new Error(PROOF_DENIED);
      if ([404, 405, 501].includes(response.status)) throw new Error('Bitte den Teamserver für die Bildfreigabe aktualisieren.');
      if (response.status === 409) throw new Error(PROOF_UNAVAILABLE);
      throw new Error('Der Teamserver konnte die Bildfreigabe nicht bestätigen.');
    }
    if (!response.ok && path.endsWith('/design-guide')) {
      if ([404, 405, 501].includes(response.status)) throw new Error('Bitte den Teamserver für Designregeln aktualisieren.');
      if (response.status === 409) {
        const reason = record(await limitedJson(response, 2_048).catch(() => null))?.error;
        throw new Error(creationAnswers.includes(reason) ? reason as string : 'Die Designregeln haben sich geändert. Bitte neu laden.');
      }
      if (response.status === 400) throw new Error('Designregeln abgelehnt. Bitte Länge und vertrauliche Angaben prüfen.');
    }
    if (!response.ok && (path.endsWith('/agent-base') || path.endsWith('/agent-start') || path.endsWith('/agent-request'))) {
      if ([404, 405, 501].includes(response.status)) throw new Error('Bitte den Teamserver aktualisieren.');
      if (response.status === 403) throw new Error('Deine Berechtigung für dieses Projekt reicht nicht aus.');
      if (response.status === 409) throw new Error('Der Stand hat sich geändert. Bitte neu laden und erneut prüfen.');
      if (response.status === 423) throw new Error(path.endsWith('/agent-start')
        ? 'Bitte zuerst den Lauf anhalten und auf den Abschluss warten.'
        : 'Ein Agent arbeitet noch. Warte vor dem Wechsel, bis alle Läufe beendet sind.');
      if (response.status === 400) throw new Error('Der Teamserver hat die Änderung abgelehnt. Bitte prüfe die Auswahl.');
    }
    if (response.status === 401 || response.status === 403) throw new TeamRemoteAccessDeniedError(response.status);
    if (!response.ok && /\/cards\/[^/]+\/agent$/.test(path) && [404, 405, 409, 423, 501].includes(response.status)) {
      const reason = record(await limitedJson(response, 2_048).catch(() => null))?.error;
      throw Error(TEAM_AGENT_ANSWERS.includes(reason) ? reason as string
        : response.status === 409 || response.status === 423 ? 'Team data changed. Reload before retrying.' : TEAM_AGENT_UNSUPPORTED);
    }
    if (!response.ok && /\/cards\/[^/]+\/base$/.test(path) && [404, 405, 409, 423, 501].includes(response.status)) {
      const reason = record(await limitedJson(response, 2_048).catch(() => null))?.error;
      throw Error(TEAM_BASE_ANSWERS.includes(reason) ? reason as string
        : response.status === 409 || response.status === 423 ? 'Team data changed. Reload before retrying.' : TEAM_BASE_UNSUPPORTED);
    }
    if (!response.ok && (path.endsWith('/agent-rules') || /\/cards\/[^/]+\/paths$/.test(path)) && [404, 405, 409, 423, 501].includes(response.status)) {
      const reason = record(await limitedJson(response, 2_048).catch(() => null))?.error;
      throw Error(AGENT_CONTEXT_ANSWERS.includes(reason) ? reason as string
        : response.status === 409 || response.status === 423 ? 'Team data changed. Reload before retrying.' : AGENT_CONTEXT_UNSUPPORTED);
    }
    if (!response.ok && /\/cards\/[^/]+\/release$/.test(path) && [400, 404, 405, 409, 423, 501].includes(response.status)) {
      const reason = record(await limitedJson(response, 2_048).catch(() => null))?.error;
      throw Error(TEAM_RELEASE_ANSWERS.includes(reason) ? reason as string
        : [400, 409, 423].includes(response.status) ? 'Team data changed. Reload before retrying.' : TEAM_RELEASE_UNSUPPORTED);
    }
    if (path.endsWith('/card-changes')) {
      if ([404, 405, 501].includes(response.status)) throw Error('Bitte den Teamserver aktualisieren.');
      if ([400, 409, 429].includes(response.status)) {
        const reason = record(await limitedJson(response, 2_048).catch(() => null))?.error;
        throw Error(TEAM_CHANGE_REFUSED.find(message => message === reason) ?? (response.status === 409 ? ARCHIVE_CHANGED : TEAM_CHANGE_INVALID));
      }
    }
    if (!response.ok && /\/coordination(?:\/(?:read|messages|ordered))?$/.test(path)) {
      if ([404, 405, 501].includes(response.status))
        throw new Error('Dieser Teamserver unterstützt noch keine Agentenabsprachen. Bitte den Teamserver aktualisieren.');
      if (response.status === 400 || response.status === 409) {
        const detail = record(await limitedJson(response, 2_048));
        if (detail?.error === 'Team coordination is locked by an active run.')
          throw new Error('Ein Agent arbeitet noch an einer der Karten. Warte vor dem Ändern der Absprache auf das Laufende.');
        if (detail?.error === REFERENCE_LOCKED) throw new Error(REFERENCE_LOCKED);
        if (detail?.error === TEAM_BASE_GROUPED) throw new Error(TEAM_BASE_GROUPED);
        if (detail?.error === 'Team coordination message limit reached.')
          throw new Error('Für diese Absprache sind bereits 20 Nachrichten gespeichert.');
        if (detail?.error === 'Team coordination contains sensitive content.')
          throw new Error('Entferne vertrauliche Angaben vor dem Teilen.');
        if (response.status === 409) throw new Error('Die Absprache hat sich geändert. Lade die Karte neu.');
        throw new Error(invalidCoordination);
      }
    }
    if ([404, 405, 501].includes(response.status) && /^\/v1\/projects\/[^/]+\/invitations$/.test(path))
      throw new Error('Dieser Teamserver unterstützt keine Projekteinladungen. Bitte den Teamserver aktualisieren.');
    if ([400, 409, 429, 502, 503].includes(response.status) && /\/(?:discussion\/manager-replies|manager\/brief)$/.test(path)) {
      // A proxy in between answers without these words. Then only the status counts.
      const detail = record(await limitedJson(response, 2_048).catch(() => undefined));
      if (detail?.error === 'Team manager selection changed before start.')
        throw new Error('Die Manager-Auswahl hat sich geändert. Prüfe den aktuellen Team-Manager und frage erneut.');
      if (typeof detail?.error === 'string' && (endedWithoutAnswer(detail.error) || detail.error.startsWith('This member manager request already started.')))
        throw new Error(detail.error);
    }
    if (response.status === 409 && /\/member-runs(?:\/[^/]+\/(?:claim|report))?$/.test(path)) {
      const detail = record(await limitedJson(response, 2_048));
      if (detail?.error === repositoryChanged)
        throw new Error('Prüfe das ausgewählte Repository, den freigegebenen Stand und deinen Zugriff.');
      if (detail?.error === STEP_CHANGED) throw Error(STEP_CHANGED);
      if (detail?.error === REFERENCE_LOCKED || detail?.error === RUN_KNOWLEDGE_STALE || detail?.error === TEAM_BASE_REPOSITORIES || detail?.error === TEAM_READ_ONLY) throw Error(detail.error);
      if (detail?.error === 'Team coordination needs review.')
        throw new Error('Bitte die Absprache im Team-Memory prüfen und Branchloom bei Bedarf aktualisieren.');
    }
    if (response.status === 409 && /\/cards\/[^/]+\/trash$/.test(path) &&
      record(await limitedJson(response, 2_048))?.error === TRASH_PROTECTED) throw Error(TRASH_PROTECTED);
    if (response.status === 409) throw new Error('Team data changed. Reload before retrying.');
    if (response.status === 413 && path.endsWith('/cards')) throw Error(CARD_DETAILS_TOO_LARGE);
    if (response.status === 413) throw new Error('Whiteboard snapshot is too large for team preview.');
    if (response.status === 423 && /\/(?:archive(?:-requests)?|trash)$/.test(path)) throw Error(ARCHIVE_LOCKED);
    if (response.status === 429 && /\/(?:archive-requests|trash)$/.test(path)) throw Error(ARCHIVE_LIMIT);
    if (response.status === 400 && /\/(?:archive-requests|trash)$/.test(path)) throw Error(ARCHIVE_INVALID);
    if (response.status === 423 && path.endsWith('/whiteboard/promotions'))
      throw new Error('Pause the project queue before promoting a Whiteboard draft.');
    if (response.status === 423 && path.endsWith('/cards'))
      throw new Error('Projektlauf zuerst anhalten, bevor du eine Aufgabe anlegst.');
    if (response.status === 423 && /\/cards\/[0-9a-f-]{36}\/title$/.test(path))
      throw new Error('Projektlauf anhalten und den Kartenlauf beenden, bevor du den Titel änderst.');
    if (response.status === 423) {
      const detail = record(await limitedJson(response, 2_048));
      if (detail?.error === PROJECT_PAUSE_MESSAGE) throw new Error(PROJECT_PAUSE_MESSAGE);
      if (detail?.error === 'Team card planning is locked by an active run.') throw new Error(detail.error);
      throw new Error('Pause the project queue and finish the active run before moving this card.');
    }
    if (response.status === 503 && path.endsWith('/manager/brief'))
      throw new Error('Selected team manager CLI is unavailable or failed. Check its login and model.');
    if (response.status === 503) throw new Error('Team agent worker is unavailable.');
    if (response.status === 429 && path.endsWith('/manager/brief'))
      throw new Error('Team manager is already preparing a brief.');
    if (response.status === 429 && path.endsWith('/calendar/events'))
      throw new Error('This project calendar has reached its current 500-event limit.');
    if (response.status === 400 && path.endsWith('/calendar/events'))
      throw new Error('Calendar details or participants are invalid. Refresh the team roster and try again.');
    if (response.status === 502 && path.endsWith('/manager/brief'))
      throw new Error('Team manager returned an invalid answer. Try again.');
    if (response.status === 400 && path.endsWith('/manager/brief'))
      throw new Error('Choose an enabled Codex CLI or Claude Code agent for the team manager.');
    if (!response.ok) throw new Error(`Coordinator request failed (HTTP ${response.status}).`);
    const value = await limitedJson(response, maxResponse);
    if (/\/board(?:\?|$)/.test(path)) this.learnState(workspaceId, value);
    return value;
  }

  /** Numbers of cards and settings start over after a restore. Whoever names one also says which team data it came from. */
  private namedState(workspaceId: string, body: Record<string, unknown>): string {
    const text = JSON.stringify(body), dataState = this.dataStates.get(workspaceId);
    return dataState && /"(?:expected|base)\w*Revision":/.test(text) ? JSON.stringify({ ...body, dataState }) : text;
  }

  private learnState(workspaceId: string, answer: unknown): void {
    const state = record(answer)?.dataState;
    if (typeof state === 'string' && UUID.test(state)) this.dataStates.set(workspaceId, state);
  }
}
