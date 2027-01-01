import { app, BrowserWindow, clipboard, dialog, ipcMain, nativeImage, net, powerSaveBlocker, safeStorage, screen, shell } from 'electron';
import { autoUpdater } from 'electron-updater';
import { closeSync, existsSync, fstatSync, lstatSync, mkdirSync, mkdtempSync, openSync, readFileSync, readSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { ResultModelService } from './result-model-service';
import { basename, dirname, isAbsolute, join, resolve, sep } from 'node:path';
import type { AgentPreset, CommandTerminalEvent, QueueState, Session, SessionEvent, StudioAPI, TeamDraftWindowEvent, WorkflowAgentSettings, WorkflowProposal } from '../shared/types';
import type { TeamWhiteboardWindowEvent } from '../shared/team-whiteboard';
import { TeamBoardWatches } from './team-board-watch';
import { PersonalAccountClient } from './personal-account';
import { CloudAccountClient, cloudCode } from './cloud-account-client';
import { profileForDistribution, resolveCloudAccountOrigin } from './cloud-account-origin';
import { isTeamJoinLaunch, teamServiceOrigin } from './team-entry';
import { requestedTestProfile, testProfileDirectory } from './test-profile';
import { desktopCalendar } from './google-calendar-desktop';
import { localCalendar } from './local-calendar';
import { protectLocalProfile, pruneLocalBackups } from './local-profile-backup';
import { showProfileRecovery } from './local-profile-recovery';
import { isReminderCheck, type ReminderDesktop } from './background-reminder-desktop';
import { checkRemindersWithoutWindow, claimReminderProfile, createReminderDesktop, reminderTest, reminderTestProfile } from './background-reminder-app';
import { readTeamInviteCode } from '../shared/team-invite-code';
import { communityPageUrl } from '../shared/community-page';
import { ollamaPageUrl } from '../shared/ollama-page';
import { githubVerification } from '../shared/account-github';
import { StudioBrowser } from './browser';
import { projectMemoryMapSources, readProjectMemorySource, refreshProjectMemoryIndex, searchProjectMemoryIndex } from './project-memory-index';
import { LocalKnowledge } from './local-knowledge';
import { createDiagnosticCard } from './error-catcher';
import { localCardTrash, localTrashCount, localTrashEffects } from './card-trash';
import { CardFiles } from './card-files';
import { localCardKnowledge } from './card-knowledge';
import { localCardReferences } from './card-reference';
import { cardProofReview } from './card-proof-review';
import { CardSpecialistService } from './card-specialist-service';
import { recordLocalTeamStart, recordLocalTeamUsage, readLocalTeamUsage } from './local-team-usage';
import { previewMemberStart } from './team-start-preview';
import { teamDecisionsFor } from './team-decisions';
import { withModelCalls } from './model-calls';
import { CardDisclosureCheckService } from './card-disclosure-check';
import { dismissDisclosureNotice } from './disclosure-monitor';
import { designInvitationsEnabled, dismissDesignInvitation, setDesignInvitationsEnabled } from './design-invitations';
import { decideDesignGuide, designGuide } from './design-guide';
import { ReviewSkillsService } from './review-skills';
import { discussDesign } from './design-discussion';
import { brainstormIdeas, shareBrainstormFeature } from './brainstorm';
import { discussTeamDesign } from './team-design-client';
import { smokeDesignGuide } from './smoke-design-guide';
import { DesignProofCollector, designProofs, removeLocalProof } from './design-proofs';
import { boundedPng, proofRgb, smallerPicture } from './bounded-png';
import { TeamProofPreview } from './team-proof-preview';
import { conversationAgent, standardPrograms } from './conversation-agent';
import { codexModels } from './codex-manager-efforts';
import { CardCheckDeliveryService } from './card-check-delivery';
import { VisualCheckService } from './visual-check-service';
import { PagePictures } from './page-pictures';
import { cardQaReports, cardQaScreenshot, listProjectQaCaptures, runCardQa, runCardQaBatch } from './card-qa';
import { keepStudioPictures, resultPicture, resultPictures } from './result-pictures';
import { RunExplanations } from './run-explanation';
import { closeTeamReviewRoom, createTeamReviewInvite, createTeamReviewRoom, resolveTeamReviewInvite, revokeTeamReviewInvite, teamReviewComments, teamReviewImage, teamReviewInvites, teamReviewRevision, teamReviewRooms } from './team-review';
import { TeamReviewHttp } from './team-review-http';
import { createTeamBoardInvite, resolveTeamBoardInvite, revokeTeamBoardInvite, teamBoardCardComments, teamBoardComments, teamBoardInvites } from './team-board';
import { TeamBoardHttp } from './team-board-http';
import { TeamConnectionStore, checkedCoordinatorUrl } from './team-connection-store';
import { ProjectRepositories } from './project-repositories';
import { githubFromDevice } from './project-github-device';
import type { RepoScope } from '../shared/project-repositories';
import { TeamAgentSetupService } from './team-agent-setup-service';
import { TeamCorrectionRecovery } from './team-correction-recovery';
import { TeamJoinAttemptStore } from './team-join-attempt';
import { TeamDraftOutboxStore } from './team-draft-outbox';
import { TeamWhiteboardOutboxStore } from './team-whiteboard-outbox';
import { TeamProjectMessageOutboxStore } from './team-project-message-outbox';
import { TeamChatDrafts } from './team-chat-drafts';
import { TeamCardCreateOutboxStore } from './team-card-create-outbox';
import { TeamMemberReportOutboxStore } from './team-member-report-outbox';
import { TeamMemberBundleOutboxStore } from './team-member-bundle-outbox';
import { TeamMemberResultSharing } from './team-member-result-sharing';
import { TeamMemberTransferStore } from './team-member-transfer-store';
import { importTeamMemberResultForReview } from './team-member-review-import';
import { hostedMemberReceiptForReview, hostedMemberReceipts, openHostedMemberReview } from './team-member-review-access';
import { expandImportedTeamMemberReviewDiff, picturesOfImportedTeamMemberReview, previewImportedTeamMemberReviewDiff } from './team-member-review-diff';
import { recoverTeamMemberReports } from './team-member-report-recovery';
import { LostMemberRuns } from './team-member-run-recovery';
import { MemberRunNotes } from './team-member-run-notes';
import { TeamSecretStorage } from './team-secret-storage';
import { TeamLocalService } from './team-local-service';
import { DeviceManagerService } from './device-manager';
import { ProjectPlanningService } from './project-planning-service';
import { PersonalPrompts } from './personal-prompts';
import { desktopTeamPrompts } from './team-prompts-desktop';
import { savedSkillCatalog, startSkills } from './agent-skills';
import { BlockDesk } from './block-desk';
import { startBlocks, sweepBlockFolders } from './building-blocks';
import { startPictures, sweepCardPictures } from './card-feedback';
import { keepCardModels, modelTools } from './card-models';
import { blockTools } from './game-blocks';
import { startFeedback } from './feedback-app';
import { ProjectStyleService } from './project-style-service';
import { CreationService } from './creation-service';
import { sweepCreationFiles } from './creation-files';
import { OwnFiles } from './creation-own-files';
import { previewCreation } from './creation-studio-preview';
import { TeamModelInsert } from './team-model-insert';
import { StudioPlacement } from './studio-placement';
import { addCreationFile, saveCreationFile } from './creation-save';
import { needsMissing, type FoundNeed } from '../shared/creations';
import { rasterIcon } from './icon-raster';
import type { FeedbackService } from './feedback-service';
import { StarterPack } from './starter-pack';
import { ProjectExtensions } from './project-extensions';
import { DeviceTools } from './device-tools';
import { createStudioDevelopmentFile } from './studio-development-file';
import { SkillService } from './skill-service';
import { projectChatSettings, requireProjectRecipient } from './project-chat-recipient';
import { acceptTeamTrelloIdeas, previewTeamTrelloIdeas } from './team-trello-import';
import { BoardReviewService } from './board-review-service';
import { CardTests } from './card-tests';
import { DesignAutomation } from './design-automation';
import { DesignChecks } from './design-check';
import { DesignReviews } from './design-reviews';
import { TeamReviewAutomation } from './team-review-automation';
import type { MemberRework } from './team-rework';
import { TeamRunReviews } from './team-run-reviews';
import type { DesignCheckRequest } from '../shared/design-check';
import { CustomRoles, cardRoleContext } from './custom-roles';
import { withdrawnReleases } from '../shared/extensions';
import { DeviceExtensions } from './extensions';
import { LocalProjectProfiles } from './local-project-profile';
import { TeamRemoteClient } from './team-remote-client';
import { TeamPlanTransfer } from './team-plan-transfer';
import { localMemberWorktreePath, TeamMemberDevice } from './team-member-device';
import { setUpProviders, TeamProviderReporter } from './team-provider-reporter';
import { DeviceReserve } from './usage-reserve';
import { ownCodexUsage } from './codex-usage-level';
import { RunSupplementChannels } from './team-run-supplement-channel';
import { checkSupplementAction, supplementDenied } from '../shared/team-run-supplement';
import { TeamJointService } from './team-joint-service';
import { expandOwnResultDiff, previewOwnResultDiff } from './own-result-diff';
import { TeamResults } from './team-results';
import { readOwnReplay } from './team-replay-selection';
import { previewConnectedTeamResult } from './team-member-result-preview';
import { interruptedWork, runTeamMemberWorker, type MemberCorrection, type MemberFollow, type TeamMemberWorkerResult } from './team-member-worker';
import { memberRunAgent } from './team-member-agent';
import { chosenRunKnowledge } from './team-run-knowledge';
import { TeamFollowPilot } from './team-follow-pilot';
import { TeamRepairPilot } from './team-repair-pilot';
import { TeamMemberActivityBuffer } from './team-member-activity-buffer';
import { TeamChatAgent } from './team-chat-agent';
import type { ChatReport } from './team-member-worker';
import { activeTailnetIPv4, probeTeamTailnet, testTailnetListener } from './team-review-tailnet';
import { bugScenarios, bugScenarioRuns, runBugScenario, saveBugScenario } from './bug-replay';
import { qaCoverageRoutes, saveQaCoverageRoute, removeQaCoverageRoute, runQaCoverageCell } from './qa-coverage';
import { cardCriteria, createCardCriterion, updateCardCriterion, deleteCardCriterion, linkCardCriterionEvidence, unlinkCardCriterionEvidence } from './card-acceptance';
import { ProjectChecks } from './project-check';
import { createProjectCheckBoard } from './project-check-board';
import { ManagerWatch } from './manager-watch';
import { cardWatchCheck } from './manager-watch-store';
import { cardProof } from './run-proof';
import { acceptCriteria, criteriaOverview, dismissCriteria, proposeCriteria } from './criteria-proposals';
import { cardSplitLinks, createCardSplit, dividedCards, previewCardSplit } from './card-split';
import { createQaFixCard, previewQaFixCard } from './qa-fix-card';
import { DesignInspector, designSelections, saveDesignSelection } from './design-inspection';
import { approveCardWireframe, approvedCardWireframeContext, cardWireframe, listProjectWireframes, saveCardWireframe } from './card-wireframe';
import { listWireframeComponents, removeWireframeComponent, saveWireframeComponent } from './wireframe-components';
import { checkedWireframePng, wireframeExportFilename, writeWireframePngExclusive } from './wireframe-export';
import { proposeCardWireframe } from './wireframe-proposal';
import { designStateRoute, designStateRoutes, removeDesignStateRoute, saveDesignStateRoute } from './design-state-routes';
import { addCardContextReference, addCardContextReferenceFromDesignSelection, addCardContextReferenceFromWhiteboardNode, cardContextCandidateFromAttachment, cardContextCandidateFromDesignSelection, cardContextCandidateFromWhiteboardNode, cardContextReferences, createCardFromDesignRequest, designTaskCandidate, previewCardContextReference, removeCardContextReference } from './card-context';
import { createOutputErrorCard, previewOutputErrors } from './output-errors';
import { BrowserSessionPersistence } from './browser-persistence';
import { cardPreviewPorts, openCardPreview } from './card-preview-browser';
import { CardPages } from './card-page';
import { markCardPage } from './page-mark';
import { joinCardPages, TeamCardPages } from './team-card-page';
import { TeamCardQuestions } from './team-card-questions';
import { teamCardOf } from '../shared/browser-space';
import { PageWindows } from './page-window';
import { AppClosing, askToClose, hasUnsaved } from './app-closing';
import { addZoomKeys } from './zoom-keys';
import { answerQuestions } from './question-window';
import { qaGitPoint } from './qa-git-evidence';
import { detectAgents, SessionRunner } from './cli';
import { OutputEvents } from './output-events';
import { agentProgramActions, checkedProgramPath } from './agent-program';
import { passiveAgentLookup } from './agent-availability';
import { confirmTaskRevision, submitTaskRevision, taskRevisionHistory } from './task-revisions';
import { cardConversation, createConversationCard, messageWaitsFor, sendCardMessage, sendWaitingMessage, takeBackCardMessage } from './card-conversation';
import { previewTaskRevisionCleanup } from './task-revision-cleanup';
import { CommandTerminalRunner } from './command-terminal';
import { TeamTerminalService } from './team-terminal';
import { GraphicsAcceleration } from './graphics-acceleration';
import { WindowPlace } from './window-place';
import { recoverWindow } from './window-recovery';
import { createEventNotices } from './event-notice-app';
import { ensureCardWorktree, previewCardWorktreeCleanup, reviewCardWorktree, verifiedCardWorktreePath } from './git-worktree';
import { gitDefaults, saveGitDefaults, startsInOwnFolder } from './git-defaults';
import { projectGitSetup } from './project-git-setup';
import { checkoutChoice, folderExtras, previewFolderExtra, saveFolderExtras } from './worktree-extras';
import { cardPullRequest, linkCardPullRequest, pullRequestUrl, readCardPullRequest } from './card-pull-request';
import { cardFolders, FolderCleanupSchedule, removeCardFolder } from './worktree-removal';
import { prepareCardFolder } from './card-folder-preparation';
import { assertPredecessorCode } from './predecessor-code';
import { approveCardScript, cardScripts, endCardScript, endCardScripts, removeCardScript, reviewCardScript, runningCardScript } from './card-scripts';
import { fetchRemote, GitFetchSchedule } from './git-fetch';
import { GitUploads } from './git-upload';
import type { GitUploadScope } from '../shared/git-upload';
import { TeamStateFetch, withFollowMember } from './team-state-fetch';
import { LocalTeamInputRenewals } from './team-input-renewal-local';
import { advanceAutomaticIntegrations, approveIntegration, enqueueIntegration, enqueueMemberIntegration, finishEarlierAdoptions, integrationPolicy, integrationQueue, memberIntegrationProject, prepareIntegration, releaseIntegration, setIntegrationPolicy, withdrawIntegration } from './integration-queue';
import { divergentIntegration, divergentIntegrationDiff, finishAttempts, joinDivergentIntegration, sweepAttempts } from './divergent-integration';
import { leftIntegrationPath, leftIntegrations, removeLeftIntegration } from './left-integration';
import { integrationResultFolder } from './integration-results';
import { LivePresentation } from './live-presentation';
import { resultBatchHistory } from './result-batch';
import { resultTrialPage } from './result-trial';
import { TrialFeedback } from './result-trial-feedback';
import { TrialApps } from './trial-app';
import { batchWorker } from './result-batch-worker';
import { ProjectStaticPreviewManager, staticSnapshot, repositoryHead } from './project-static-preview';
import { captureJointPage } from './team-joint-project-capture';
import { runG02VisibleSmoke } from './smoke-g02';
import { runG02StagedSmoke } from './smoke-g02-staged';
import { runG02AutoSmoke } from './smoke-g02-auto';
import { runQueueAutoQaSmoke } from './smoke-queue-auto-qa';
import { runUsageSmoke } from './smoke-usage';
import { runChatCanvasSmoke } from './smoke-chat-canvas';
import { runChatIdeaSmoke } from './smoke-chat-idea';
import { runMemoryLinkSmoke } from './smoke-memory-link';
import { runChangelogVisibleSmoke } from './smoke-changelog';
import { runWhiteboardVisibleSmoke } from './smoke-whiteboard';
import { runIdeaSelectionVisibleSmoke } from './smoke-idea-selection';
import { smokeBrainstorm } from './smoke-brainstorm';
import { runCardLifecycleVisibleSmoke } from './smoke-card-lifecycle';
import { runTeamWorkspaceVisibleSmoke } from './smoke-team-workspace';
import { applyManualRevision, captureManualRevision, manualRevisionFiles, manualRevisions, previewManualRevision, setManualRevisionConflictChoice } from './manual-revision';
import { runF03Acceptance } from './f03-acceptance-smoke';
import { attestIntegrationReview, integrationEvidence, previewIntegrationTestScript, runIntegrationTest, setIntegrationTestScript, stopIntegrationTest } from './integration-evidence';
import { previewPrDraft } from './pr-draft';
import { scanProjectComponents } from './component-catalog';
import { componentRecommendations } from './component-recommendations';
import { addCardComponentChoice, addCardComponentVariant, cardComponentChoiceState, cardComponentVariantScreenshot, projectComponentLibrary, removeCardComponentChoice, removeCardComponentVariant } from './card-component-choice';
import { checkoutMilestone, compareMilestone, createMilestone, createMilestoneWithPreview, listMilestones, milestonePreviewImage } from './milestones';
import { createReviewComment, expandCardDiff, listReviewComments, previewCardDiff } from './diff-review';
import { expandRunDiff, previewRunDiff, runResults } from './run-results';
import { acknowledgeGuestInboxComment, acknowledgeQaInboxReport, acknowledgeReviewInboxComment, reviewInboxItems } from './review-inbox';
import { agentQuestionDecisionCount, agentQuestions, answerAgentQuestions } from './agent-questions';
import { globalInboxItems } from './global-inbox';
import { acceptReviewedPlan, createPlanComment, listPlanComments, listReviewedPlans, reviseReviewedPlan, saveReviewedPlan } from './plan-review';
import { addStarterRules, createReviewRuleFromComment, deleteReviewRule, listReviewRules, updateReviewRule } from './review-rules';
import { decideDecisionDraft, keepDecision, projectDecisions, restoreDecision } from './decisions';
import { decideRuleSuggestion, openRuleSuggestions } from './rule-suggestions';
import { reviewCardWorktreeConflicts, reviewProjectConflicts } from './conflict-radar';
import { basisResumeRestrictions } from './worktree-basis-receipts';
import { advanceCardBasis, reviewCardBasis } from './worktree-basis-update';
import { exportMemoryVaultToDirectory } from './memory-vault';
import { scanMemoryVault } from './memory-vault-import';
import { attachMemoryGitSource, memoryGitCandidates, memoryGitSource, removeMemoryGitSource } from './memory-git-source';
import { endStartWait, requestedStart, startWhenFree, waitingStart } from './start-waits';
import { StudioStore } from './store';
import { apiContractOverview, bindCardApiContract, checkApiContractResponse, previewApiContract, saveApiContract } from './api-contract';
import { ApiContractHttp } from './api-contract-http';
import { addRequirementClaim, refreshRequirementClaim, removeRequirementClaim, requirementConflictBoard, resolveRequirementConflict } from './requirement-conflicts';
import { syncWhiteboardCards } from './whiteboard-board-map';
import { suggestCardPlaces } from './whiteboard-card-suggestion';
import { hiddenWhiteboardCards, hideWhiteboardCards } from './whiteboard-hidden-cards';
import { acceptWhiteboardEdgeDraft, acceptWhiteboardNodeDraft, confirmWhiteboardEdgeDependency, createCardFromWhiteboardEdge, createWhiteboardEdge, createWhiteboardNode, createWhiteboardSection, deleteWhiteboardEdge, deleteWhiteboardNode, deleteWhiteboardSection, previewWhiteboardEdgeDependency, previewWhiteboardTaskPromotion, promoteWhiteboardNodeToCard, updateWhiteboardEdge, updateWhiteboardNode, updateWhiteboardSection, whiteboardCardNodeLinks, whiteboardMaterialUrl, whiteboardSnapshot } from './whiteboard';
import { createWhiteboardImage, MAX_WHITEBOARD_IMAGE_SOURCE_BYTES, replaceWhiteboardImage, transferredWhiteboardBytes, whiteboardImageDataUrl } from './whiteboard-images';
import { WhiteboardHistory } from './whiteboard-history';
import { moveWhiteboardItems } from './whiteboard-move';
import { applyWhiteboardChanges } from './whiteboard-changes';
import { createWhiteboardFreeLine, deleteWhiteboardFreeLine, updateWhiteboardFreeLine, whiteboardFreeLines } from './whiteboard-lines';
import { discussWhiteboardSelection } from './whiteboard-discussion';
import { discussWhiteboardLevel } from './whiteboard-level-talk';
import { discussTeamWhiteboardSelection, localOllamaModels, shareTeamWhiteboardAiDraft } from './team-whiteboard-ai';
import { suggestTeamCardPlaces } from './team-whiteboard-card-suggestion';
import { discussTeamWhiteboardLevel } from './team-whiteboard-level-talk';
import { whiteboardManager } from './team-whiteboard-manager';
import { analyzeWhiteboardImpact, createCardFromWhiteboardImpact } from './whiteboard-impact';
import { acceptRepoMap, previewRepoMap } from './repo-map-import';
import { parseProjectPackage, PROJECT_PACKAGE_LIMIT } from './project-package';
import { ProjectQueueEngine } from './queue';
import { queueRetry, queueWorkflowIds } from '../shared/queue-cards';
import { runAutomaticQueueQa } from './queue-auto-qa';
import { queueResults } from './queue-results';
import { SessionRecoveryMonitor } from './session-recovery';
import { markDirectSessionForReview } from './session-finalization';
import { directReviewRoute, setDirectReviewRoute } from './direct-auto-review';
import { reviewedWorkflows } from './workflow-card-review';
import { directWorkflowLinks, linkWorkflowCards } from './workflow-card-link';
import { approveCardDependency, cardRunGate, setCardRunDependencies, setProjectRunCapacity } from './parallel-runs';
import { cardWaits, changeCardWait } from './card-waits';
import { holdMemberRun, setDeviceRunLimit, slotLine, workingAgentCount } from './device-runs';
import { removeAgent, restoreAgent } from './agent-removal';
import { KeepAwake, setKeepAwake } from './keep-awake';
import { keptAgents } from '../shared/agent-removal';
import { markWaitingWorkflows } from './device-run-overview';
import { linkInterruptedConversations } from './interrupted-conversations';
import { LeftoverMonitor } from './leftover-processes';
import { agentForEntry } from './card-agent-choice';
import { expandTakeBack, lookAtTakeBack, picturesOfTakeBack, recoverTakeBacks, takeBack, testTakeBack } from './take-back';
import { stopTakeBackTest } from './without-change';
import { recoverCardMerges, startCardMerge, stopCardMerge } from './card-merge-steps';
import { saveCardWork } from './card-work-commit';
import { cardWorkspaceView } from './card-workspace-view';
import { setPhaseRules } from './phase-rules';
import { phasePreview } from './phase-preview';
import { approvePhaseStart } from './phase-start';
import { UsageLimitMonitor } from './usage-limit-monitor';
import { markLimitedWorkflows, resumeLimitedStep } from './usage-limit-route';
import { markReviews } from './queue-agent-review';
import { markStandstills } from './standstills';
import { endLimitWait, limitWait, limitWaits, markLimitWaits, planLimitContinue, setLimitContinue } from './usage-limit-wait';
import { AnswerPauseMonitor, continueCodexSession, endAnswerPause, markPausedSessions, setAnswerPauseMinutes } from './answer-pause';
import { setProjectRunPause } from './project-pause';
import { WorkflowEngine } from './workflows';
import { checkedSnapshotTarget, SNAPSHOT_TOO_LARGE } from './team-plan-copy';
import { openPlanFile, savePlanFile } from './team-plan-file';
import { applyWorkflowPlan, confirmWorkflowPlanProfile, deleteWorkflowPlan, discardWorkflowPlanRun, saveWorkflowPlan, workflowPlans } from './workflow-plan';
import { workflowRunEvidence } from './workflow-evidence';
import { workflowRoundTrialPage } from './workflow-round-trial';
import { workflowRoundResults } from './workflow-round-results';
import { openResultDirectory } from './open-result-directory';
import { localRunEvidence } from './local-session-report';
import { deleteRunHandoff, editRunHandoff, runHandoffs } from './run-handoff';
import { captureRunGit, linkSessionQa, recordSessionGitResult, recordSessionLaunch, sessionRunEvidence, unlinkSessionQa } from './session-evidence';
import { agentHandoffReceipt, previewAgentHandoff, startAgentHandoff } from './agent-handoff';
import { inspectSelectedCardMemory, previewCardMemoryForCheckout } from './card-memory';
import { agentCardMetadataAudit, agentCardMetadataEnabled, setAgentCardMetadataEnabled } from './agent-card-metadata';
import { AgentCardMetadataBridge } from './agent-card-metadata-bridge';
import { agentBrowserPolicy, setAgentBrowserPolicy } from './agent-browser-policy';
import { AgentBrowserLive } from './agent-browser-live';
import { agentBrowserSteps } from './agent-browser-steps';
import { projectCodexWorkflowAccess, setProjectCodexWorkflowAccess } from './project-agent-rights';
import { claudeCommands, lacksCommands, setClaudeCommands } from './claude-commands';
import { markClaudeTerminals } from './claude-terminal';
import { worksAlone } from '../shared/agent-run-rights';
import { noteClaudeRun, settleSetupHint, SetupHints, teamSetupFacts } from './setup-hints';
import { cardStudio, checkStudioTarget, memberUsesStudio, RobloxStudio, setCardStudio, setProjectStudio, studioPlace } from './roblox-studio';
import { type MemberStudio, RobloxStudioBridge } from './roblox-studio-bridge';
import { chosenStudio } from './roblox-studio-client';
import { deviceRunOverviewBeside, queueOutlookBeside, queueStartPreviewBeside } from './queue-outlook-worker';
import { queueWidth } from './queue-width';
import { startReviewedProjectQueue } from './queue-start-review';
import { AgentBrowserBridge } from './agent-browser-bridge';
import { installPreviewControls } from './agent-preview-wiring';
import { TeamAgentBridge } from './team-agent-bridge';
import { inspectAgentBrowserPage } from './agent-browser-inspector';
import { DevEnvironmentRunner, devEnvironmentAudit, devEnvironmentProfile, saveDevEnvironmentProfile, startApprovedDevEnvironment } from './dev-environment';
import { runF01VisibleSmoke } from './smoke-f01';
import { DevAccountBrowser } from './dev-account-browser';
import { assignDevAccount, createDevAccount, devAccountForProject, devAccountOverview } from './dev-account';
import { GuidedDevEnvironment, inspectDevEnvironment } from './guided-dev-environment';
import { proposeWorkflow } from './workflow-planner';
import { WorkflowPlanSuggestions } from './workflow-plan-suggestion';
import { checkPlanCardInputs } from './workflow-plan-inputs';
import { endWorkflowPlanRun } from './workflow-plan-end';
import { confirmManualPlanResult, workflowManualIssues } from './workflow-manual-review';
import { discussTaskDraft } from './task-draft';
import { discussProject, projectChatSources } from './project-chat';
import { projectGoals } from './project-goal-store';
import { handleCardQuestions, handleTeamCardQuestions } from './card-question-check';
import { localProject } from './worktree-basis';
import { ProjectGoals } from './project-goals';
import { deleteProjectChatThread, getProjectChatThread, listProjectChatThreads, saveProjectChatThread } from './project-chat-history';
import { convertIdeaToCard, discussIdea, discussIdeaSelection, listIdeas, previewIdeaCardConversion, previewIdeaSelection, previewIdeaSynthesis, saveIdea, saveIdeaSynthesis } from './ideas';
import { linkIdeaMatch, previewIdeaMatches, unlinkIdeaMatch } from './idea-matches';
import { orderIdea } from './idea-order';
import { ideaTransfer } from './idea-transfer';
import { sharedIdeas, sharedTransfer } from './team-idea-choices';
import { splitIdea, undoIdeaSplit } from './idea-split';
import { acceptTrelloIdeas, applyTrelloIdeaSource, compareTrelloIdea, previewTrelloIdeas } from './trello-ideas';
import { startSpeech } from './voice/speech-app';
import { projectChangelog } from './changelog';
import { setChangelogReversalIntent } from './changelog-reversals';
import { scanThemeTokens } from './theme-tokens';
import { applyThemeTokenEdit, previewThemeTokenEdit } from './theme-token-edit';
import { TrelloConnection } from './trello-connection';
import { TrelloSignIn, trelloPublicAppKey } from './trello-sign-in';
import { ReleaseUpdateActivity, ReleaseUpdateController } from './release-updater';
import { ReleaseNews } from './release-news';

let window: BrowserWindow | null = null;
let store: StudioStore | null = null;
let teamReviewHttp: TeamReviewHttp | null = null;
let tailnetReviewHttp: TeamReviewHttp | null = null;
let tailnetReviewIp: string | null = null;
let teamBoardHttp: TeamBoardHttp | null = null;
let teamLocalService: TeamLocalService | null = null;
const teamDraftWatches = new Map<string, AbortController>();
const teamWhiteboardWatches = new Map<string, AbortController>();
let teamBoardWatches: TeamBoardWatches | null = null;
function stopAllTeamDraftWatches(): void {
  for (const controller of teamDraftWatches.values()) controller.abort();
  teamDraftWatches.clear();
  for (const controller of teamWhiteboardWatches.values()) controller.abort();
  teamWhiteboardWatches.clear();
  teamBoardWatches?.stopAll();
}
let tailnetBoardHttp: TeamBoardHttp | null = null;
let tailnetBoardIp: string | null = null;
let runner: SessionRunner | null = null;
let commandRunner: CommandTerminalRunner | null = null;
let devEnvironmentRunner: DevEnvironmentRunner | null = null;
let projectStaticPreviewManager: ProjectStaticPreviewManager | null = null;
const projectStaticPreviewWindows = new Map<string, { id: string; window: BrowserWindow }>();
function closeProjectStaticPreviewWindow(projectId: string, expectedId?: string): void {
  const entry = projectStaticPreviewWindows.get(projectId);
  if (expectedId && entry?.id !== expectedId) return;
  projectStaticPreviewWindows.delete(projectId);
  if (entry && !entry.window.isDestroyed()) entry.window.close();
}
let devAccountBrowser: DevAccountBrowser | null = null;
let apiContractHttp: ApiContractHttp | null = null;
let queueEngine: ProjectQueueEngine;
let questionOpen = () => false;
let endMemberRuns = async () => { /* Nothing runs before the app is ready. */ };
let reopening = false;
const appClosing = new AppClosing({
  agents: () => store ? workingAgentCount(store.db) : 0,
  ask: agents => window ? askToClose(window, agents, questionOpen) : Promise.resolve(true),
  // The team should know at once that its cards are free. The other agents end while the app quits.
  end: async () => { window?.hide(); queueEngine.dispose(); await endMemberRuns(); },
  quit: () => app.quit(),
});
let recoveryMonitor: SessionRecoveryMonitor | null = null;
let answerPauseMonitor: AnswerPauseMonitor | null = null;
let usageLimitMonitor: UsageLimitMonitor | null = null;
let leftoverMonitor: LeftoverMonitor | null = null;
let browser: StudioBrowser | null = null;
let feedback: FeedbackService | null = null;
let designInspector: DesignInspector | null = null;
let trelloSignIn: TrelloSignIn | null = null;
let agentCardMetadataBridge: AgentCardMetadataBridge | null = null;
let agentBrowserBridge: AgentBrowserBridge | null = null;
let cardPages: ReturnType<typeof joinCardPages> | null = null;
let teamAgentBridge: TeamAgentBridge | null = null;
let releaseUpdater: ReleaseUpdateController;
let releaseNews: ReleaseNews;
let releaseCheckTimer: NodeJS.Timeout | null = null;
let releaseStartTimer: NodeJS.Timeout | null = null;
let integrationAutoTimer: NodeJS.Timeout | null = null;
let smokeQaServer: ReturnType<typeof createServer> | null = null;
const smokeF06 = process.argv.includes('--studio-smoke-f06');
const smokeF01 = process.argv.includes('--studio-smoke-f01');
const smokeF03 = process.argv.includes('--studio-smoke-f03');
const g02Smoke = process.argv.includes('--studio-smoke-g02');
const g02StagedSmoke = process.argv.includes('--studio-smoke-g02-staged');
const smokeG02Auto = process.argv.includes('--studio-smoke-g02-auto');
const smokeQueueAutoQa = process.argv.includes('--studio-smoke-queue-auto-qa');
const smokeUsage = process.argv.includes('--studio-smoke-usage');
const smokeChangelog = process.argv.includes('--studio-smoke-changelog');
const smokeWhiteboard = process.argv.includes('--studio-smoke-whiteboard');
const brainstormSmoke = process.argv.includes('--studio-smoke-brainstorm');
const smokeIdeaSelection = brainstormSmoke || process.argv.includes('--studio-smoke-idea-selection');
const smokeCardLifecycle = process.argv.includes('--studio-smoke-card-lifecycle');
const smokeChatCanvas = process.argv.includes('--studio-smoke-chat-canvas');
const smokeChatIdea = process.argv.includes('--studio-smoke-chat-idea');
const smokeMemoryLink = process.argv.includes('--studio-smoke-memory-link');
const smokeTeamWorkspace = process.argv.includes('--studio-smoke-team-workspace');
const smokeTeamExternal = process.argv.includes('--studio-smoke-team-external');
const smokeDesignPreview = process.argv.includes('--studio-smoke-design-preview');
const boardDesignPreviewSmoke = process.argv.includes('--studio-smoke-board-design-preview');
const boardActualSmoke = process.argv.includes('--studio-smoke-board-actual');
const boardDesignPreview = boardDesignPreviewSmoke || process.argv.includes('--studio-board-design-preview');
const smoke = process.argv.includes('--studio-smoke') || smokeF01 || smokeF03 || smokeF06 || g02Smoke || g02StagedSmoke || smokeG02Auto || smokeQueueAutoQa || smokeUsage || smokeChangelog || smokeWhiteboard || smokeIdeaSelection || smokeCardLifecycle || smokeChatCanvas || smokeChatIdea || smokeMemoryLink || smokeTeamWorkspace || smokeTeamExternal || smokeDesignPreview || boardDesignPreviewSmoke || boardActualSmoke;
const smokeDataDirectory = (smoke && !smokeTeamExternal) || boardDesignPreview ? mkdtempSync(join(tmpdir(), 'branchloom-smoke-')) : null;
// The ordinary desktop keeps its local projects, sessions and updater when it gains hosted team access.
const distributionOrigin = resolveCloudAccountOrigin(app);
const cloudOrigin = teamServiceOrigin(distributionOrigin, smoke);
/** The error ends this file here, before any profile is chosen. Without a window the process must not stay behind. */
function testProfileOrStop(): string | null {
  try { return requestedTestProfile(process.argv); } catch (error) {
    process.once('uncaughtException', () => { dialog.showErrorBox('Branchloom', (error as Error).message); app.exit(1); });
    throw error;
  }
}
// The finished app can run beside itself on separate data, without installing anything or touching the usual profile.
const testProfile = smoke ? null : testProfileOrStop();
const devDataDirectory = testProfile ? testProfileDirectory(app.getPath('appData'), testProfile)
  : smokeTeamExternal || !app.isPackaged ? reminderTestProfile() ?? process.env.BRANCHLOOM_DEV_USER_DATA : undefined;
if (smokeTeamExternal && (!devDataDirectory || !isAbsolute(devDataDirectory) ||
  !resolve(devDataDirectory).startsWith(resolve(tmpdir()) + sep)))
  throw new Error('The external team smoke requires a profile under the temporary directory.');
if (smokeDataDirectory) {
  // Whoever started this check removes the folder afterwards, see scripts/smoke-profile.mjs.
  console.log(`STUDIO_SMOKE_PROFILE ${smokeDataDirectory}`);
  app.setPath('userData', smokeDataDirectory);
  const haltpointCounter = join(smokeDataDirectory, 'f07-launches.txt');
  writeFileSync(join(smokeDataDirectory, 'f07-agent.cmd'), [
    '@echo off',
    `echo launch>>"${haltpointCounter}"`,
    'ping -n 4 127.0.0.1 >nul',
    'echo [JARVIS_STEP_DONE]',
  ].join('\r\n'));
  mkdirSync(join(smokeDataDirectory, 'src'));
  mkdirSync(join(smokeDataDirectory, 'docs'));
  writeFileSync(join(smokeDataDirectory, 'src', 'widget.ts'), 'export const widget = 1;');
  writeFileSync(join(smokeDataDirectory, 'screen.ts'), "import './src/widget';");
  writeFileSync(join(smokeDataDirectory, 'src', 'theme.css'), ':root { --smoke-ink: #243b32; }\n');
  writeFileSync(join(smokeDataDirectory, 'page.ts'), "import './screen';");
  writeFileSync(join(smokeDataDirectory, 'app.ts'), "import './page';");
} else if (devDataDirectory) {
  if (!isAbsolute(devDataDirectory)) throw new Error('BRANCHLOOM_DEV_USER_DATA muss ein absoluter Pfad sein.');
  mkdirSync(devDataDirectory, { recursive: true });
  app.setPath('userData', devDataDirectory);
  if (testProfile) app.setPath('sessionData', devDataDirectory);
} else {
  // Keep the existing Jarvis Studio profile when upgrading to Branchloom.
  // Changing the Electron/package name must not make projects appear to vanish.
  const dataDirectory = profileForDistribution(app.getPath('appData'), app.isPackaged, distributionOrigin);
  mkdirSync(dataDirectory, { recursive: true });
  app.setPath('userData', dataDirectory);
  if (app.isPackaged && distributionOrigin) app.setPath('sessionData', dataDirectory);
}

// Electron accepts this only before it is ready.
const graphics = new GraphicsAcceleration(app.getPath('userData'), () => app.disableHardwareAcceleration());

// A second normal app process must not reopen the live SQLite profile and
// mistake its running PTYs for sessions interrupted by a restart. Isolated
// developer/smoke profiles are kept independent for tests.
const sharedProfileInstance = !smokeDataDirectory && (!devDataDirectory || testProfile !== null || reminderTest());
const reminderCheck = sharedProfileInstance && isReminderCheck(process.argv);
const ownsSharedProfile = !sharedProfileInstance || claimReminderProfile();
let reminderDesktop: ReminderDesktop | null = null;
let pendingJoinLink = !smoke && isTeamJoinLaunch(process.argv);
if (sharedProfileInstance && ownsSharedProfile && !reminderCheck) {
  app.on('second-instance', (_event, argv) => {
    if (isReminderCheck(argv)) { void reminderDesktop?.startedByWindows().catch(() => undefined); return; }
    // The window is gone already. Whoever opens the app again gets a new one as soon as this one has ended.
    if (appClosing.decided) { if (!reopening) { reopening = true; app.relaunch({ args: argv.slice(1) }); } return; }
    if (isTeamJoinLaunch(argv)) {
      if (!window || window.isDestroyed() || window.webContents.isLoadingMainFrame()) pendingJoinLink = true;
      else window.webContents.send('studio:open-team-invitation');
    }
    if (!window || window.isDestroyed()) return;
    if (window.isMinimized()) window.restore();
    window.show();
    window.focus();
  });
}

function mustStore(): StudioStore {
  if (!store) throw new Error('Store is not ready');
  return store;
}

/** Results came into the project and finished their cards, or left it again, or a member changed the board or handed something over. That decides about the cards
 * behind them, and the window shows the board as it is now. Without a card it only looks again. */
function boardChanged(db: StudioStore, projectId: string, cardIds: readonly string[] = ['']): void {
  queueEngine.onBoardChanged(projectId);
  if (!window || window.isDestroyed()) return;
  for (const cardId of cardIds) window.webContents.send('studio:session-event',
    { sessionId: db.latestSession(cardId)?.id ?? '', cardId, type: 'evidence', data: 'Card moved with its result' } satisfies SessionEvent);
}

function installIpc(): void {
  const db = mustStore();
  const reserve = new DeviceReserve(db.db);
  app.once('before-quit', () => reserve.dispose());
  const visualChecks = new VisualCheckService(db);
  const designDelivery = new CardCheckDeliveryService(db, visualChecks, sessionId =>
    runner?.hasLiveProcess(sessionId) === true && agentCardMetadataBridge?.hasDesignGrant(sessionId) === true);
  agentCardMetadataBridge?.setDesignDelivery(designDelivery);
  const disclosures = new CardDisclosureCheckService(db);
  const specialists = new CardSpecialistService(db, visualChecks, disclosures);
  const disclosureTimer = setInterval(() => {
    if (!window || window.isDestroyed() || window.webContents.isCrashed()) return;
    void disclosures.runNext().catch(() => console.error('[Branchloom] Lokale Datenschutzprüfung nicht verfügbar.'));
  }, 5_000);
  disclosureTimer.unref();
  // Every service below ends itself with its own listener. That is many, but not a leak.
  app.setMaxListeners(40);
  app.once('before-quit', () => clearInterval(disclosureTimer));
  const gitSessions = new Map<string,{ fingerprint: string; abort: AbortController; api: ProjectRepositories }>();
  const clearTeamSessions = () => {
    googleCalendar.close();
    for (const entry of gitSessions.values()) entry.abort.abort();
    gitSessions.clear();
  };
  app.once('before-quit', () => { specialists.dispose(); visualChecks.dispose(); disclosures.dispose(); deviceManager.dispose(); clearTeamSessions(); });
  app.on('browser-window-created', (_event, candidate) => {
    const cancelReview = () => {
      if (candidate === window) {
        clearTeamSessions();
        cardFiles.clear();
        previewControls.revoke();
        suggestions.stop();
        specialists.cancel(); visualChecks.dispose(); disclosures.cancel(); deviceManager.cancel(); teamTerminal.cancel();
      }
    };
    candidate.webContents.on('did-start-navigation', (_event, _url, isInPlace, isMainFrame) => {
      if (isMainFrame && !isInPlace) cancelReview();
    });
    candidate.webContents.on('render-process-gone', cancelReview);
    candidate.on('close', cancelReview);
    // destroy() may bypass the cancelable close event.
    candidate.once('closed', () => { if (candidate === window) { googleCalendar.close(); teamTerminal.cancel(); } });
  });
  const userDataDirectory = app.getPath('userData');
  const cardFiles = new CardFiles(db, join(userDataDirectory, 'card-images'));
  cardFiles.sweep();
  sweepCreationFiles(db); new OwnFiles(db).sweep();
  const teamConnections = new TeamConnectionStore(userDataDirectory,
    new TeamSecretStorage(userDataDirectory, safeStorage, 'team-connections'));
  const memberWorkerControllers = new Map<string, AbortController>();
  endMemberRuns = async () => {
    // One that is just starting is stopped in the next round.
    for (const until = Date.now() + 10_000; memberWorkerControllers.size && Date.now() < until;) {
      for (const controller of memberWorkerControllers.values()) controller.abort();
      await new Promise(resolve => setTimeout(resolve, 50));
    }
  };
  const cloudAccounts = new CloudAccountClient(teamConnections, cloudOrigin, fetch, workspaceId =>
    [...memberWorkerControllers.keys()].some(key => key.startsWith(workspaceId + ':')));
  const identity = new PersonalAccountClient(userDataDirectory,
    new TeamSecretStorage(userDataDirectory, safeStorage, 'personal-account'), cloudOrigin, teamConnections, cloudAccounts);
  const teamRemoteClient = new TeamRemoteClient(teamConnections,
    new TeamJoinAttemptStore(userDataDirectory,
      new TeamSecretStorage(userDataDirectory, safeStorage, 'team-join-attempt')), fetch,
    new TeamDraftOutboxStore(userDataDirectory,
      new TeamSecretStorage(userDataDirectory, safeStorage, 'team-draft-outbox')),
    undefined,
    new TeamWhiteboardOutboxStore(userDataDirectory,
      new TeamSecretStorage(userDataDirectory, safeStorage, 'team-whiteboard-outbox')),
    new TeamProjectMessageOutboxStore(userDataDirectory,
      new TeamSecretStorage(userDataDirectory, safeStorage, 'team-project-message-outbox')),
    new TeamCardCreateOutboxStore(userDataDirectory,
      new TeamSecretStorage(userDataDirectory, safeStorage, 'team-card-create-outbox')));
  const teamChatDrafts = new TeamChatDrafts(userDataDirectory,
    new TeamSecretStorage(userDataDirectory, safeStorage, 'team-chat-drafts'), teamConnections);
  const googleCalendar = desktopCalendar(app, userDataDirectory, safeStorage, teamConnections, teamRemoteClient,
    url => shell.openExternal(url));
  const reminders = reminderDesktop = createReminderDesktop(teamConnections, teamRemoteClient, db.db, sharedProfileInstance && !distributionOrigin && !testProfile, (target) => {
    if (!window || window.isDestroyed()) return false;
    if (window.isMinimized()) window.restore();
    window.show();
    window.focus();
    if (window.webContents.isLoadingMainFrame()) return false;
    window.webContents.send('studio:open-team-reminder', target);
    return true;
  });
  app.once('before-quit', () => reminders.dispose());
  const suggestions = new WorkflowPlanSuggestions(db, teamRemoteClient);
  app.once('before-quit', () => suggestions.stop());
  const deviceManager = new DeviceManagerService(db, teamConnections, teamRemoteClient, cloudOrigin);
  const teamMemberDevice = new TeamMemberDevice(db.db);
  const supplements = new RunSupplementChannels();
  const teamProofPreview = new TeamProofPreview(db.db, teamRemoteClient, () => teamMemberDevice.deviceId(), proofRgb);
  const memberReportOutbox = new TeamMemberReportOutboxStore(userDataDirectory,
    new TeamSecretStorage(userDataDirectory, safeStorage, 'team-member-report-outbox'));
  const memberBundleOutbox = new TeamMemberBundleOutboxStore(userDataDirectory,
    new TeamSecretStorage(userDataDirectory, safeStorage, 'team-member-bundle-outbox'));
  const memberResultSharing = new TeamMemberResultSharing({ connections: teamConnections,
    device: teamMemberDevice, outbox: memberBundleOutbox, remote: teamRemoteClient,
    worktreeBase: db.worktreeBase, appDataDirectory: userDataDirectory });
  const gitUploads = new GitUploads(db, repositoryId => { if (window && !window.isDestroyed()) window.webContents.send('studio:git-upload', repositoryId); },
    { ask: async url => (await net.fetch(url, { credentials: 'omit', signal: AbortSignal.timeout(8_000) })).status });
  // What Git had done already when the app closed belongs to the upload as well.
  recoverTakeBacks(db, { moved: (root, before, after) => gitUploads.note(root, before, after) });
  gitUploads.start();
  app.once('before-quit', () => gitUploads.stop());
  const memberTransferStore = new TeamMemberTransferStore(db.db, userDataDirectory);
  const teamResults = new TeamResults({ store: db, remote: teamRemoteClient, device: teamMemberDevice, transfers: memberTransferStore,
    hostedOwner: projectId => teamLocalService!.hostedProjectOwner(projectId), changed: (projectId, cardId) => boardChanged(db, projectId, [cardId]),
    adopted: (root, before, after) => gitUploads.note(root, before, after) });
  teamResults.recoverTakeBacks();
  let memberReportRecoveryActive = false;
  const replayPendingMemberReports = async (): Promise<void> => {
    if (memberReportRecoveryActive) return;
    memberReportRecoveryActive = true;
    try {
      const deviceId = teamMemberDevice.deviceId();
      const reports = await memberReportOutbox.list();
      const projects = new Map(reports.filter((report) => report.deviceId === deviceId)
        .map((report) => [`${report.workspaceId}:${report.projectId}`, report]));
      for (const report of projects.values()) await recoverTeamMemberReports({
        workspaceId: report.workspaceId, projectId: report.projectId, deviceId,
        connections: teamConnections, outbox: memberReportOutbox, remote: teamRemoteClient,
      });
    } catch { /* Keep protected reports for a later retry or manual inspection. */ }
    finally { memberReportRecoveryActive = false; }
  };
  const memberRunNotes = new MemberRunNotes(db.db);
  const lostMemberRuns = new LostMemberRuns({ notes: memberRunNotes, connections: teamConnections, outbox: memberReportOutbox, remote: teamRemoteClient,
    work: note => interruptedWork(localMemberWorktreePath(db.worktreeBase, note.projectId, note.runId), note.baseCommit, note), freed: note => teamChatAgent.cutOff(note) });
  const settleMemberRuns = async (): Promise<void> => {
    await replayPendingMemberReports();
    await lostMemberRuns.look().catch(() => undefined);
  };
  setTimeout(() => { void settleMemberRuns(); }, 1_000).unref();
  setInterval(() => { void settleMemberRuns(); }, 30_000).unref();
  const memberActivity = new TeamMemberActivityBuffer();
  teamLocalService = new TeamLocalService(db, teamConnections);
  apiContractHttp = new ApiContractHttp(db);
  const trello = new TrelloConnection(app.getPath('userData'), safeStorage);
  trelloSignIn = new TrelloSignIn(trello, trelloPublicAppKey(app.getAppPath()), (url) => shell.openExternal(url));
  let workflowEngine: WorkflowEngine;
  let previewedPackage: { file: string; fingerprint: string } | null = null;
  let previewedVault: { projectId: string; root: string; fingerprint: string; token: string } | null = null;
  const packageContent = (file: string): { json: string; fingerprint: string } => {
    if (statSync(file).size > PROJECT_PACKAGE_LIMIT) throw new Error('Projektpaket ist größer als 8 MiB.');
    const json = readFileSync(file, 'utf8');
    parseProjectPackage(json);
    return { json, fingerprint: createHash('sha256').update(json).digest('hex') };
  };
  const designProofCollector = new DesignProofCollector(db, boundedPng);
  agentBrowserBridge?.setProofCollector(designProofCollector);
  const eventNotices = createEventNotices(db, userDataDirectory, () => window);
  app.once('before-quit', () => eventNotices.dispose());
  const showLimitChange = (session: Pick<Session, 'id' | 'cardId'>) => {
    const event: SessionEvent = { sessionId: session.id, cardId: session.cardId, type: 'evidence', data: 'Usage limit decision changed' };
    if (window && !window.isDestroyed()) window.webContents.send('studio:session-event', event);
    eventNotices.changed();
  };
  /** A run ended or somebody made a choice, so another setting may be missing now, or none. */
  const setupChanged = () => { if (window && !window.isDestroyed()) window.webContents.send('studio:setup-hints'); };
  const studioProgram = () => chosenStudio(app.isPackaged ? undefined : process.env.BRANCHLOOM_DEV_ROBLOX_STUDIO);
  const developmentFiles = join(userDataDirectory, 'studio-development');
  const robloxStudio = new RobloxStudio(db.db, { developmentFiles, writerDirectory: join(app.getPath('appData'), 'Branchloom', 'studio-writers'), find: studioProgram, onChange: () => placeFree(),
    wanted: () => designAutomation.waitsForStudio() || [...slotLine(db.db).values()].some(wait => wait.reason === 'studio'), backups: join(userDataDirectory, 'roblox-copies'),
    own: run => [...blockTools(db, run), ...modelTools(db, run, studioImportsChanged)], keep: (run, shots) => keepStudioPictures(db.db, run, shots, smallerPicture) });
  const studioBridge = new RobloxStudioBridge(robloxStudio);
  void studioBridge.start().catch(error => console.error('[Branchloom] optional bridge to Roblox Studio unavailable', error));
  app.once('before-quit', () => { studioBridge.close(); robloxStudio.dispose(); });
  /** Nobody sits at the terminal when a column starts the agent. */
  const ownWay = (agentId: string) => worksAlone(db.agent(agentId)) ? { mode: 'one-shot' as const } : {};
  /** A person starts this card now, so it does not wait in a line until Studio has answered. */
  const askStudio = async (cardId: string) => {
    if (cardStudio(db.db, { projectId: db.card(cardId).projectId, cardId }).uses) await robloxStudio.look(10_000);
  };
  /** If it cannot start now, it stays on its card and says that it was not sent. */
  const sendWaiting = async (session: Session) => {
    if (!messageWaitsFor(db, session)) return;
    try { await askStudio(session.cardId); sendWaitingMessage(db, runner!, session); } catch { /* The person decides there. */ }
  };
  const studioImportsChanged = () => {
    if (window && !window.isDestroyed()) window.webContents.send('studio:imports-changed');
  };
  const skillLibrary = new SkillService(db, teamRemoteClient, url => shell.openExternal(url));
  skillLibrary.onCatalogChanged = studioImportsChanged;
  const extensions = new DeviceExtensions(db, () => [...withdrawnReleases, ...savedSkillCatalog(db.db).catalog.withdrawn.plugins],
    () => savedSkillCatalog(db.db).catalog.releases);
  const projectExtensions = new ProjectExtensions(db, teamRemoteClient, skillLibrary, extensions);
  if (!smoke) {
    const lookDaily = () => { void skillLibrary.daily().catch(() => undefined); };
    const timer = setInterval(lookDaily, 6 * 60 * 60_000);
    app.once('before-quit', () => clearInterval(timer));
    lookDaily();
  }
  const runEvents = new OutputEvents((event) => { if (window && !window.isDestroyed()) window.webContents.send('studio:session-event', event); });
  runner = new SessionRunner(db, (event: SessionEvent) => {
    runEvents.send(event);
    if (event.type === 'state') eventNotices.changed();
    if (event.type === 'state' && event.state !== 'running') { leftoverMonitor?.look(); setupChanged(); }
  }, async (session, finalMessage) => {
    if (db.db.open && db.db.prepare("SELECT 1 FROM agents WHERE id=? AND kind='codex'").get(session.agentId))
      await reserve.afterRun();
    if (!db.db.open) return;
    // Without a saved wait the run is an ordinary failure.
    const waits = await usageLimitMonitor?.runEnded(session).catch(() => false);
    if (!db.db.open) return;
    designAutomation.ending(session);
    workflowEngine.onSessionFinished(session, finalMessage);
    // What the person wrote meanwhile comes before a review or the next card.
    await sendWaiting(session);
    if (!db.db.open) return;
    designAutomation.ended(session);
    teamReviewAutomation.advance();
    queueEngine.onSessionFinished(session);
    if (waits) showLimitChange(session);
    else if (session.state === 'failed') eventNotices.changed();
  }, agentCardMetadataBridge, agentBrowserBridge, undefined, teamAgentBridge, designProofCollector, () => placeFree(), studioBridge,
  projectId => { void skillLibrary.prepare({ projectId }).catch(() => undefined); }, studioImportsChanged);
  teamLocalService.setAgentStarter((cardId, agentId) => runner!.start({ cardId, agentId, useWorktree: true, ...ownWay(agentId) }));
  workflowEngine = new WorkflowEngine(db, runner, () => net.isOnline());
  app.prependOnceListener('before-quit', () => workflowEngine.rounds.dispose());
  const devRunner = new DevEnvironmentRunner(db);
  devEnvironmentRunner = devRunner;
  const previewPorts = cardPreviewPorts(db, devRunner);
  agentBrowserBridge?.setPreviewPorts(previewPorts.cardOn);
  const teamCardQuestions = new TeamCardQuestions(db.db);
  const teamPages = new TeamCardPages(db.db, previewPorts, () => browser, async workspaceId => (await teamConnections.get(workspaceId))?.memberId ?? null);
  const pages = cardPages = joinCardPages(new CardPages(db, devRunner, previewPorts, () => browser), teamPages);
  teamConnections.watch(workspaceId => { void teamPages.connectionChanged(workspaceId); });
  const previewControls = installPreviewControls(db, agentBrowserBridge, devRunner, id => runner?.hasLiveProcess(id) === true);
  // Reviews of team cards come before new cards, like those of the own ones.
  const placeFree = () => { teamReviewAutomation.advance(); queueEngine.resumeWaiting(); };
  const designReviews = new DesignReviews(db, { pages: new PagePictures(db, devRunner), onFree: projectId => { placeFree(); queueEngine.onBoardChanged(projectId); } });
  app.once('before-quit', () => designReviews.dispose());
  const teamRunReviews = new TeamRunReviews(db, { remote: teamRemoteClient, device: teamMemberDevice, onFree: placeFree });
  const teamReviewAutomation = new TeamReviewAutomation(db, teamRunReviews, (start, rework) => startMemberWorker(start, undefined, undefined, undefined, rework));
  const teamChatAgent = new TeamChatAgent(db, teamRemoteClient, (scope, runId) => teamRunReviews.handover(scope, runId), (start, rework) => startMemberWorker(start, undefined, undefined, undefined, rework));
  teamChatAgent.start();
  app.once('before-quit', () => { teamChatAgent.stop(); teamReviewAutomation.dispose(); teamRunReviews.dispose(); });
  const cardTests = new CardTests(db, { onFree: projectId => { placeFree(); queueEngine.onBoardChanged(projectId); } });
  app.once('before-quit', () => cardTests.dispose());
  const designAutomation = new DesignAutomation(db, designReviews, cardTests, input => runner!.start(input));
  queueEngine = new ProjectQueueEngine(db, workflowEngine, () => net.isOnline(), undefined,
    (current, projectId, workflowId, cardId) => runAutomaticQueueQa(current, devRunner, projectId, workflowId, cardId), runner, designAutomation);
  teamLocalService.onBoardChanged(projectId => boardChanged(db, projectId));
  recoveryMonitor = new SessionRecoveryMonitor(db, () => net.isOnline(), (sessionId) => runner?.hasLiveProcess(sessionId) ?? false,
    (projectId) => queueEngine.pauseForConnectionLoss(projectId), () => queueEngine.resumeIdleAfterReconnect());
  recoveryMonitor.start();
  answerPauseMonitor = new AnswerPauseMonitor(db, runner);
  answerPauseMonitor.start();
  usageLimitMonitor = new UsageLimitMonitor(db, runner, { beforeResume: async sessionId => { await leftoverMonitor?.assertGone(sessionId); },
    routes: { workflows: workflowEngine, queue: queueEngine, online: () => net.isOnline() }, onChange: showLimitChange });
  usageLimitMonitor.start();
  const stopSession = (sessionId: string) => {
    runner?.stop(sessionId);
    const stopped = db.session(sessionId);
    workflowEngine.onSessionFinished(stopped);
    queueEngine.onSessionFinished(stopped);
  };
  const projectChecks = new ProjectChecks(db, createProjectCheckBoard(db, teamRemoteClient,
    (projectId, cardId) => boardChanged(db, projectId, [cardId])), join(app.getPath('appData'), 'Branchloom', 'studio-writers'));
  teamConnections.watch(workspaceId => projectChecks.connectionChanged(workspaceId));
  app.once('before-quit', () => projectChecks.dispose());
  const managerWatch = new ManagerWatch(db, { takesPoints: cardId => designAutomation.takesPoints(cardId), complete: (cardId, missing) => designAutomation.complete(cardId, missing),
    launch: input => runner!.start(input), retry: input => { queueEngine.retryCard(input); }, stop: stopSession, boardChanged: projectId => queueEngine.onBoardChanged(projectId), sign: sessionId => runner?.lastSign(sessionId) ?? null },
  { online: () => net.isOnline(), onReport: () => {
    // The board shows new cards and what is missing at once, not only with its next look.
    const event: SessionEvent = { sessionId: '', cardId: '', type: 'evidence', data: 'Manager report saved' };
    if (window && !window.isDestroyed()) window.webContents.send('studio:session-event', event);
    eventNotices.changed();
  } });
  app.once('before-quit', () => managerWatch.dispose());
  managerWatch.start();
  leftoverMonitor = new LeftoverMonitor(db, sessionId => runner?.hasLiveProcess(sessionId) ?? false);
  leftoverMonitor.look();
  void linkInterruptedConversations(db).catch(() => { /* Without a proven conversation the person chooses it. */ });
  commandRunner = new CommandTerminalRunner(db, (event: CommandTerminalEvent) => {
    if (window && !window.isDestroyed()) window.webContents.send('studio:command-terminal-event', event);
  });
  const devGuide = new GuidedDevEnvironment(db, devRunner);
  devAccountBrowser = new DevAccountBrowser(db, devRunner, () => window);

  const updateActivity = new ReleaseUpdateActivity();
  const bind = <K extends keyof StudioAPI>(name: K, handler: (...args: never[]) => unknown): void => {
    ipcMain.handle(`studio:${String(name)}`, (event, ...args: unknown[]) => {
      if (!window || event.sender !== window.webContents || event.senderFrame !== window.webContents.mainFrame) throw new Error('Ungültiger IPC-Absender.');
      return updateActivity.invoke(name, args[0], () => withModelCalls(db.db, name, args[0], () => (handler as (...values: unknown[]) => unknown)(...args)));
    });
  };
  bind('codexReserve', (input?: Parameters<StudioAPI['codexReserve']>[0]) => reserve.details(input));
  questionOpen = answerQuestions(() => window);
  bind('releaseUpdateState', () => releaseUpdater.snapshot());
  bind('hostedTeamProject', (projectId: string) => teamLocalService!.hostedProject(projectId));
  // A final board poll can race service disposal during shutdown.
  bind('hostedTeamMemberActivity', async (projectId: string) =>
    teamLocalService ? teamLocalService.hostedMemberActivity(projectId) : null);
  bind('hostedProjectMembers', (projectId: string) => teamLocalService!.hostedProjectMembers(projectId));
  bind('hostedCardAssigneeOptions', (input: Parameters<StudioAPI['hostedCardAssigneeOptions']>[0]) =>
    teamLocalService!.hostedCardAssigneeOptions(input.projectId, input.cardId));
  bind('assignHostedCard', (input: Parameters<StudioAPI['assignHostedCard']>[0]) => teamLocalService!.assignHostedCard(input));
  bind('teamProjectLink', (projectId: string) => {
    const row = db.db.prepare('SELECT workspace_id AS workspaceId FROM team_projects WHERE project_id = ?')
      .get(projectId) as { workspaceId: string } | undefined;
    return row ?? null;
  });
  bind('teamManagerDeputy', (input: Parameters<StudioAPI['teamManagerDeputy']>[0]) => deviceManager.deputy(input));
  bind('changeTeamManagerDeputy', (input: Parameters<StudioAPI['changeTeamManagerDeputy']>[0]) => deviceManager.deputy(input, input));
  bind('deviceManagerSettings', (input: Parameters<StudioAPI['deviceManagerSettings']>[0]) => deviceManager.settings(input));
  bind('cloudPrivateChat', (input: Parameters<StudioAPI['cloudPrivateChat']>[0]) => deviceManager.cloudPrivateChat(input));
  bind('teamChatManager', (input: Parameters<StudioAPI['teamChatManager']>[0]) => deviceManager.teamChat.handle(input));
  bind('teamRuleSuggestions', (input: Parameters<StudioAPI['teamRuleSuggestions']>[0]) => deviceManager.teamChat.ruleSuggestions(input));
  bind('teamChatGoalDrafts', (input: Parameters<StudioAPI['teamChatGoalDrafts']>[0]) => deviceManager.teamChat.goalDrafts(input));
  bind('teamDecisions', (input: Parameters<StudioAPI['teamDecisions']>[0]) => deviceManager.teamChat.decisions(input));
  bind('decideForTeam', (input: Parameters<StudioAPI['decideForTeam']>[0]) => deviceManager.teamChat.decide(input));
  bind('decideTeamRuleSuggestion', (input: Parameters<StudioAPI['decideTeamRuleSuggestion']>[0]) => deviceManager.teamChat.decideRule(input));
  deviceManager.teamChat.start();
  bind('teamChatAgent', (input: Parameters<StudioAPI['teamChatAgent']>[0]) => teamChatAgent.handle(input));
  bind('saveDeviceManager', (input: Parameters<StudioAPI['saveDeviceManager']>[0]) => deviceManager.save(input));
  bind('teamRunSupplement', async (input: Parameters<StudioAPI['teamRunSupplement']>[0]) => {
    checkSupplementAction(input);
    if (input.action === 'offer') {
      const { workspaceId, projectId, expectedMemberId: memberId } = input;
      const current = await deviceManager.settings({ workspaceId, projectId, memberId });
      if (!current.agentId || !current.profiles.some(profile => profile.id === current.agentId) || current.deputy?.id !== input.assignmentId ||
        current.assignmentRevision !== input.assignmentRevision) throw Error(supplementDenied);
    }
    return supplements.member(teamRemoteClient, input);
  });
  bind('previewDeviceManager', (input: Parameters<StudioAPI['previewDeviceManager']>[0]) => deviceManager.preview(input));
  bind('startDeviceManager', (input: Parameters<StudioAPI['startDeviceManager']>[0]) => deviceManager.start(input));
  bind('stopDeviceManager', (input: Parameters<StudioAPI['stopDeviceManager']>[0]) => deviceManager.stop(input));
  bind('managerReviewTask', (input: Parameters<StudioAPI['managerReviewTask']>[0]) => deviceManager.reviewTask(input));
  bind('deviceManagerFollowup', (input: Parameters<StudioAPI['deviceManagerFollowup']>[0]) =>
    deviceManager.followup(input, () => !!window && !window.isDestroyed() && !window.isMinimized() &&
      window.isVisible() && window.isFocused() && !window.webContents.isCrashed()));
  app.on('browser-window-created', (_event, candidate) => {
    const leave = () => { if (candidate === window) deviceManager.leaveFollowup(); };
    candidate.on('blur', leave);
    candidate.on('hide', leave);
    candidate.on('minimize', leave);
  });
  bind('teamManagerCoordination', (input: Parameters<StudioAPI['teamManagerCoordination']>[0]) => teamRemoteClient.teamManagerCoordination(input));
  bind('changeTeamWorkArea', (input: Parameters<StudioAPI['changeTeamWorkArea']>[0]) => teamRemoteClient.changeTeamWorkArea(input));
  bind('analyzeTeamCoordination', (input: Parameters<StudioAPI['analyzeTeamCoordination']>[0]) => teamRemoteClient.analyzeTeamCoordination(input));
  bind('teamCoordination', (input: Parameters<StudioAPI['teamCoordination']>[0]) => teamRemoteClient.teamCoordination(input));
  bind('saveTeamCoordination', (input: Parameters<StudioAPI['saveTeamCoordination']>[0]) => teamRemoteClient.saveTeamCoordination(input));
  bind('hostedTeamMemberReceipts', (projectId: string) => hostedMemberReceipts(projectId,
    (id) => teamLocalService!.hostedProjectOwner(id), memberTransferStore));
  bind('openHostedTeamMemberReview', async (input: Parameters<StudioAPI['openHostedTeamMemberReview']>[0]) => {
    return openHostedMemberReview(input, (id) => teamLocalService!.hostedProjectOwner(id), memberTransferStore,
      () => importTeamMemberResultForReview({ transferStore: memberTransferStore,
      transferId: input.transferId, hostCheckoutPath: db.project(input.projectId).path,
      appDataDirectory: userDataDirectory }), (path) => shell.openPath(path));
  });
  bind('previewHostedTeamMemberReviewDiff', async (input: Parameters<StudioAPI['previewHostedTeamMemberReviewDiff']>[0]) => {
    const receipt = await hostedMemberReceiptForReview(input,
      (id) => teamLocalService!.hostedProjectOwner(id), memberTransferStore);
    return previewImportedTeamMemberReviewDiff({ receipt,
      hostCheckoutPath: db.project(input.projectId).path,
      appDataDirectory: userDataDirectory, view: input.view });
  });
  bind('expandHostedTeamMemberReviewDiff', async (input: Parameters<StudioAPI['expandHostedTeamMemberReviewDiff']>[0]) => {
    const receipt = await hostedMemberReceiptForReview(input,
      (id) => teamLocalService!.hostedProjectOwner(id), memberTransferStore);
    return expandImportedTeamMemberReviewDiff({ receipt,
      hostCheckoutPath: db.project(input.projectId).path,
      appDataDirectory: userDataDirectory, scope: input.scope, ignoreWhitespace: input.ignoreWhitespace,
      fingerprint: input.fingerprint, paths: input.paths });
  });
  bind('picturesOfHostedTeamMemberReview', async (input: Parameters<StudioAPI['picturesOfHostedTeamMemberReview']>[0]) => {
    const receipt = await hostedMemberReceiptForReview(input,
      (id) => teamLocalService!.hostedProjectOwner(id), memberTransferStore);
    return picturesOfImportedTeamMemberReview({ receipt,
      hostCheckoutPath: db.project(input.projectId).path,
      appDataDirectory: userDataDirectory, scope: input.scope, ignoreWhitespace: input.ignoreWhitespace,
      fingerprint: input.fingerprint, paths: input.paths });
  });
  // A last read from the board can arrive after before-quit has disposed the service.
  bind('hostedTeamMemberRunForCard', async (input: Parameters<StudioAPI['hostedTeamMemberRunForCard']>[0]) =>
    teamLocalService ? teamLocalService.memberRunForCard(input.projectId, input.cardId) : null);
  bind('hostedTeamMemberRunCollisions', (input: Parameters<StudioAPI['hostedTeamMemberRunCollisions']>[0]) =>
    teamLocalService!.memberRunCollisions(input.projectId, input.runId));
  bind('resolveHostedTeamMemberRun', (input: Parameters<StudioAPI['resolveHostedTeamMemberRun']>[0]) =>
    teamLocalService!.resolveMemberRun(input.projectId, input.runId, input.reason));
  bind('requestHostedTeamMemberRunStop', (input: Parameters<StudioAPI['requestHostedTeamMemberRunStop']>[0]) =>
    teamLocalService!.requestMemberRunStop(input.projectId, input.runId, input.mutationId));
  bind('createLocalTeamWorkspace', (input: Parameters<StudioAPI['createLocalTeamWorkspace']>[0]) => teamLocalService!.create(input));
  bind('localTeamDirectory', () => teamLocalService!.ownedDirectory());
  bind('ownedTeamWorkspaces', () => teamLocalService!.ownedWorkspaces());
  bind('addProjectToTeamWorkspace', (input: Parameters<StudioAPI['addProjectToTeamWorkspace']>[0]) => teamLocalService!.addProject(input.projectId, input.workspaceId));
  bind('inviteTeamMember', (input: Parameters<StudioAPI['inviteTeamMember']>[0]) => teamLocalService!.invite(input.projectId, input.role, input.transport, input.lanOrigin));
  bind('openTeamLanGuide', async () => { await shell.openExternal('https://github.com/mschr703/branchloom/blob/main/docs/TEAM_LAN_HTTPS.md'); });
  bind('openCommunityPage', async (page: unknown) => {
    await shell.openExternal(communityPageUrl(page));
  });
  bind('teamTailnetStatus', (projectId: string) => teamLocalService!.tailnetStatus(projectId));
  bind('probeTeamTailnet', () => probeTeamTailnet());
  bind('testTeamTailnet', (projectId: string) => testTailnetListener(async () =>
    (await teamLocalService!.tailnetStatus(projectId)).coordinatorUrl));
  bind('enableTeamTailnet', (projectId: string) => teamLocalService!.enableTailnet(projectId));
  bind('disableTeamTailnet', (projectId: string) => teamLocalService!.disableTailnet(projectId));
  bind('revokeTeamMember', (input: Parameters<StudioAPI['revokeTeamMember']>[0]) => teamLocalService!.revoke(input.projectId, input.memberId));
  bind('setTeamProjectAccess', (input: Parameters<StudioAPI['setTeamProjectAccess']>[0]) => teamLocalService!.setProjectAccess(input.projectId, input.memberId, input.access));
  bind('setTeamCapabilityGrant', (input: Parameters<StudioAPI['setTeamCapabilityGrant']>[0]) => teamLocalService!.setCapabilityGrant(input.projectId, input.memberId, input.capability, input.grant));
  bind('teamConnections', () => teamConnections.list());
  bind('graphicsAcceleration', (enabled?: boolean) => graphics.change(enabled));
  bind('eventNotices', () => eventNotices.status());
  bind('saveEventNotices', (input: Parameters<StudioAPI['saveEventNotices']>[0]) => eventNotices.save(input));
  bind('pendingTeamJoin', () => teamRemoteClient.pendingJoin());
  bind('cloudAccountOrigin', (scope?: 'distribution') => scope === 'distribution' ? distributionOrigin : cloudOrigin);
  bind('windowsDisplayLanguage', () => process.platform === 'win32' ? app.getPreferredSystemLanguages()[0] ?? null : null);
  bind('personalAccountSupported', () => identity.supported());
  bind('personalDeviceSessions', (accountId: string) => identity.sessions(accountId));
  bind('revokePersonalSession', (input: Parameters<StudioAPI['revokePersonalSession']>[0]) => identity.revoke(input));
  bind('personalMfa', (input: Parameters<StudioAPI['personalMfa']>[0]) => identity.mfa(input));
  bind('personalGithub', (input: Parameters<StudioAPI['personalGithub']>[0]) => identity.github(input));
  bind('openGithubVerification', () => shell.openExternal(githubVerification));
  bind('changePersonalPassword', (input: Parameters<StudioAPI['changePersonalPassword']>[0]) => identity.password(input));
  bind('personalAccount', (input: Parameters<StudioAPI['personalAccount']>[0]) => {
    if (input?.action === 'logout') { deviceManager.cancel(); teamTerminal.cancel(); clearTeamSessions(); }
    return identity.account(input);
  });
  bind('endedPersonalAccount', () => identity.ended());
  bind('dismissEndedPersonalAccount', () => identity.dismissEnded());
  bind('inspectAccountInvitation', (accountId: string, code: string) => identity.inspect(accountId, code));
  bind('openMembership', (input: Parameters<StudioAPI['openMembership']>[0]) => {
    googleCalendar.close();
    return identity.open(input);
  });
  bind('previewCloudInvitation', (code: string) => cloudAccounts.previewInvitation(code));
  bind('cloudCoreInfo', (scope: Parameters<StudioAPI['cloudCoreInfo']>[0]) => cloudAccounts.updates.info(scope));
  bind('cancelCloudDesktop', (requestId: string) => cloudAccounts.updates.cancel(requestId));
  bind('saveCloudDesktop', async (input: Parameters<StudioAPI['saveCloudDesktop']>[0]) => {
    const parent = window;
    if (!parent || parent.isDestroyed()) throw new Error('CLOUD_UNAVAILABLE');
    const page = parent.webContents;
    const cancel = () => cloudAccounts.updates.cancel(input.requestId);
    parent.once('closed', cancel);
    page.once('render-process-gone', cancel);
    page.once('did-start-loading', cancel);
    try {
      return await cloudAccounts.updates.save(input, async defaultPath => {
        if (parent.isDestroyed() || parent !== window) return null;
        const result = await dialog.showSaveDialog(parent, {
          defaultPath, filters: [{ name: 'Branchloom ZIP', extensions: ['zip'] }],
        });
        return result.canceled || parent.isDestroyed() || parent !== window ? null : result.filePath ?? null;
      }, progress => {
        if (!page.isDestroyed() && parent === window) page.send('studio:desktop-transfer', progress);
      });
    } finally {
      parent.removeListener('closed', cancel);
      page.removeListener('render-process-gone', cancel);
      page.removeListener('did-start-loading', cancel);
    }
  });
  bind('cloudTeamCapacity', (workspaceId: string) => cloudAccounts.capacity(workspaceId));
  bind('teamProjectDirectory', (input: Parameters<StudioAPI['teamProjectDirectory']>[0]) => cloudAccounts.teamProjectDirectory(input));
  bind('createManagedTeamProject', (input: Parameters<StudioAPI['createManagedTeamProject']>[0]) => cloudAccounts.createManagedTeamProject(input));
  bind('changeManagedProjectAccess', (input: Parameters<StudioAPI['changeManagedProjectAccess']>[0]) => cloudAccounts.changeManagedProjectAccess(input));
  bind('changeManagedProjectArchive', (input: Parameters<StudioAPI['changeManagedProjectArchive']>[0]) => cloudAccounts.changeManagedProjectArchive(input));
  bind('cloudDeviceSessions', (workspaceId: string) => cloudAccounts.sessions(workspaceId));
  bind('revokeCloudSession', (input: Parameters<StudioAPI['revokeCloudSession']>[0]) => cloudAccounts.revoke(input));
  bind('issueCloudRecovery', (input: Parameters<StudioAPI['issueCloudRecovery']>[0]) => cloudAccounts.issueRecovery(input));
  bind('recoverCloudPassword', async (input: Parameters<StudioAPI['recoverCloudPassword']>[0]) => {
    googleCalendar.close();
    await cloudAccounts.recover(input);
    clearTeamSessions();
    deviceManager.cancel();
    teamTerminal.cancel();
  });
  bind('changeCloudPassword', (input: Parameters<StudioAPI['changeCloudPassword']>[0]) => cloudAccounts.password(input));
  bind('connectCloudAccount', (input: Parameters<StudioAPI['connectCloudAccount']>[0]) => {
    clearTeamSessions();
    deviceManager.cancel();
    teamTerminal.cancel();
    return cloudAccounts.connect(input);
  });
  bind('disconnectCloudAccount', (workspaceId: string) => {
    clearTeamSessions();
    deviceManager.cancel(workspaceId);
    teamTerminal.cancel(workspaceId);
    return cloudAccounts.disconnect(workspaceId);
  });
  bind('inspectTeamInviteCode', (inviteCode: string) => {
    if (cloudOrigin && cloudCode.test(inviteCode)) return { coordinatorUrl: cloudOrigin };
    return { coordinatorUrl: checkedCoordinatorUrl(readTeamInviteCode(inviteCode).coordinatorUrl) };
  });
  bind('joinTeam', (input: Parameters<StudioAPI['joinTeam']>[0]) => teamRemoteClient.beginJoin(
    'inviteCode' in input ? { ...readTeamInviteCode(input.inviteCode), displayName: input.displayName } : input));
  bind('connectHostedOwner', (input: Parameters<StudioAPI['connectHostedOwner']>[0]) => teamRemoteClient.connectHostedOwner(input));
  bind('inviteHostedMember', (input: Parameters<StudioAPI['inviteHostedMember']>[0]) => teamRemoteClient.inviteHostedMember(input));
  bind('teamInvitations', (input: Parameters<StudioAPI['teamInvitations']>[0]) => teamRemoteClient.teamInvitations(input));
  bind('revokeTeamInvitation', (input: Parameters<StudioAPI['revokeTeamInvitation']>[0]) => teamRemoteClient.revokeTeamInvitation(input));
  bind('revokeHostedMember', (input: Parameters<StudioAPI['revokeHostedMember']>[0]) => teamRemoteClient.revokeHostedMember(input));
  bind('leaveTeam', async (input: Parameters<StudioAPI['leaveTeam']>[0]) => {
    if ([...memberWorkerControllers.keys()].some(key => key.startsWith(input.workspaceId + ':'))) throw new Error('Stoppe zuerst deine laufenden Agenten in diesem Team.');
    await teamRemoteClient.leaveTeam(input, { removeLocal: true });
    clearTeamSessions();
    deviceManager.cancel(input.workspaceId);
    teamTerminal.cancel(input.workspaceId);
  });
  bind('resumeTeamJoin', () => teamRemoteClient.resumeJoin());
  bind('cancelTeamJoin', () => teamRemoteClient.cancelPendingJoin());
  bind('teamWorkspace', (workspaceId: string) => teamPages.watch(workspaceId, teamRemoteClient.workspace(workspaceId)));
  bind('teamProjectProfile', (input: Parameters<StudioAPI['teamProjectProfile']>[0]) => teamRemoteClient.projectProfile(input));
  const localProfiles = new LocalProjectProfiles(db);
  bind('localProjectProfile', (input: Parameters<StudioAPI['localProjectProfile']>[0]) => localProfiles.handle(input));
  bind('teamMemberProfile', (input: Parameters<StudioAPI['teamMemberProfile']>[0]) => teamRemoteClient.memberProfile(input));
  bind('saveTeamMemberProfile', (input: Parameters<StudioAPI['saveTeamMemberProfile']>[0]) =>
    teamRemoteClient.memberProfile(input, input.change));
  bind('teamProjectMembers', (input: Parameters<StudioAPI['teamProjectMembers']>[0]) => teamRemoteClient.projectMembers(input));
  bind('teamProjectPresence', (input: Parameters<StudioAPI['teamProjectPresence']>[0]) => teamRemoteClient.projectPresence(input));
  bind('setTeamProjectPresence', async (input: Parameters<StudioAPI['setTeamProjectPresence']>[0]) => {
    // Cleanup can follow a completed sign-out. No session remains to send the final presence event.
    if (input?.view === null && !await teamConnections.get(input.workspaceId)) return [];
    const people = await teamRemoteClient.setProjectPresence(input);
    if (input.view !== null) void providerReporter.visit(input.workspaceId, input.projectId);
    return people;
  });
  const providerReporter = new TeamProviderReporter(teamRemoteClient,
    { id: () => teamMemberDevice.deviceId(), kinds: () => setUpProviders(locateAgents()), usage: ownCodexUsage(db.db) }, db.db);
  bind('setTeamProviderSharing', (input: Parameters<StudioAPI['setTeamProviderSharing']>[0]) => providerReporter.choose(input, input.shown));
  bind('teamUsageSharing', (input: Parameters<StudioAPI['teamUsageSharing']>[0]) => providerReporter.usage(input));
  bind('setTeamUsageSharing', (input: Parameters<StudioAPI['setTeamUsageSharing']>[0]) => providerReporter.shareUsage(input, input.on));
  bind('teamGithubDeadlines', (input: Parameters<StudioAPI['teamGithubDeadlines']>[0]) => teamRemoteClient.githubDeadlines(input));
  bind('noteTeamGithubDeadline', (input: Parameters<StudioAPI['noteTeamGithubDeadline']>[0]) => teamRemoteClient.noteGithubDeadline(input));
  bind('changeTeamMemberRole', (input: Parameters<StudioAPI['changeTeamMemberRole']>[0]) => teamRemoteClient.changeMemberRole(input));
  bind('changeTeamMemberColor', (input: Parameters<StudioAPI['changeTeamMemberColor']>[0]) => teamRemoteClient.changeMemberColor(input));
  bind('teamBoard', async (input: Parameters<StudioAPI['teamBoard']>[0]) => {
    const board = await teamRemoteClient.board({ ...input, cards: input.cards ?? 'all' });
    void replayPendingMemberReports();
    return board;
  });
  bind('createTeamCard', (input: Parameters<StudioAPI['createTeamCard']>[0]) => teamRemoteClient.createCard(input));
  bind('insertTeamCardBefore', (input: Parameters<StudioAPI['insertTeamCardBefore']>[0]) => teamRemoteClient.insertCardBefore(input));
  bind('pendingTeamCardCreate', (input: Parameters<StudioAPI['pendingTeamCardCreate']>[0]) => teamRemoteClient.pendingCardCreate(input));
  bind('acknowledgeTeamCardCreate', (input: Parameters<StudioAPI['acknowledgeTeamCardCreate']>[0]) => teamRemoteClient.acknowledgeCardCreate(input));
  bind('googleCalendarAvailable', () => googleCalendar.available);
  bind('googleCalendar', (input: Parameters<StudioAPI['googleCalendar']>[0]) =>
    cloudAccounts.changingSession && input?.action !== 'close' ? { ok: false, issue: 'busy' } : googleCalendar.run(input));
  bind('localCalendar', (input: Parameters<StudioAPI['localCalendar']>[0]) => localCalendar(db, input));
  bind('teamCalendarEvents', (input: Parameters<StudioAPI['teamCalendarEvents']>[0]) =>
    teamRemoteClient.calendarEvents(input));
  bind('saveTeamCalendarEvent', async (input: Parameters<StudioAPI['saveTeamCalendarEvent']>[0]) => {
    const result = await teamRemoteClient.saveCalendarEvent(input);
    reminders.changed(result.event);
    return result;
  });
  bind('backgroundReminders', () => reminders.status());
  bind('saveBackgroundReminders', (input: Parameters<StudioAPI['saveBackgroundReminders']>[0]) => reminders.save(input));
  bind('teamManagerSettings', (workspaceId: string, expectedMemberId?: string) => teamRemoteClient.teamManagerSettings(workspaceId, expectedMemberId));
  bind('saveTeamManagerSettings', (input: Parameters<StudioAPI['saveTeamManagerSettings']>[0]) =>
    teamRemoteClient.saveTeamManagerSettings(input));
  bind('teamMemberRunEvents', (input: Parameters<StudioAPI['teamMemberRunEvents']>[0]) =>
    teamRemoteClient.memberRunEvents(input));
  bind('teamCardRunEvents', (input: Parameters<StudioAPI['teamCardRunEvents']>[0]) =>
    teamRemoteClient.cardRunEvents(input));
  bind('teamActiveMemberRuns', (input: Parameters<StudioAPI['teamActiveMemberRuns']>[0]) =>
    teamRemoteClient.activeMemberRuns(input));
  bind('teamManagerBrief', (input: Parameters<StudioAPI['teamManagerBrief']>[0]) =>
    teamRemoteClient.teamManagerBrief(input));
  bind('listTeamManagerReplies', (input: Parameters<StudioAPI['listTeamManagerReplies']>[0]) =>
    teamRemoteClient.listTeamManagerReplies(input));
  bind('teamManagerReplySource', (input: Parameters<StudioAPI['teamManagerReplySource']>[0]) =>
    teamRemoteClient.teamManagerReplySource(input));
  bind('requestTeamManagerReply', (input: Parameters<StudioAPI['requestTeamManagerReply']>[0]) =>
    teamRemoteClient.requestTeamManagerReply(input));
  async function repositories(scope: RepoScope) {
    const { workspaceId, projectId, expectedMemberId } = scope;
    const { memberId, fingerprint } = await teamRemoteClient.checkoutSession(workspaceId);
    if (memberId !== expectedMemberId) throw Error('Team account changed.');
    const key = JSON.stringify([workspaceId,projectId]);
    const prior = gitSessions.get(key);
    if (prior?.fingerprint === fingerprint) return prior.api;
    prior?.abort.abort();
    const abort = new AbortController();
    const api = new ProjectRepositories(db.db,teamRemoteClient,async () => {
      if (!window || window.isDestroyed() || abort.signal.aborted) throw Error('Session closed.');
      const choice = await dialog.showOpenDialog(window,{ properties:['openDirectory','createDirectory'] });
      return choice.canceled || abort.signal.aborted ? null : choice.filePaths[0] ?? null;
    },githubFromDevice({
      signal:abort.signal, openDevice: async url => { if (!abort.signal.aborted) await shell.openExternal(url); },
      showCode:async code => {
        if (!window || window.isDestroyed() || abort.signal.aborted) return false;
        const reply = await dialog.showMessageBox(window, { type:'info', title:'Branchloom · GitHub',
          message:'github.com/login/device', detail:code, buttons:['GitHub','Cancel'], cancelId:1, defaultId:0 });
        return reply.response === 0 && !abort.signal.aborted;
      },
    }));
    gitSessions.set(key,{ fingerprint,abort,api });
    return api;
  }
  bind('projectRepositories', async (input: Parameters<StudioAPI['projectRepositories']>[0]) =>
    (await repositories(input)).execute(input));
  const pickTeamFolder = async () => {
    if (!window || window.isDestroyed()) throw new Error('Das Fenster ist nicht mehr verfügbar.');
    const choice = await dialog.showOpenDialog(window, { title: 'Projektordner mit Git auswählen', properties: ['openDirectory'] });
    return choice.canceled ? null : choice.filePaths[0] ?? null;
  };
  const agentSetup = new TeamAgentSetupService(teamRemoteClient, teamMemberDevice, userDataDirectory, pickTeamFolder,
    db.db, (input): boolean | 'worker' => [...memberWorkerControllers.keys()].some(key => key.startsWith(`${input.workspaceId}:${input.projectId}:`))
    ? 'worker' : teamTerminal.usesCheckout(input), teamResults.importApproved);
  const correctionRecovery = new TeamCorrectionRecovery({
    remote: teamRemoteClient, device: teamMemberDevice, db: db.db, appData: userDataDirectory,
    pickFolder: pickTeamFolder, importApproved: teamResults.importApproved,
    requireIdle: (scope, memberId) => agentSetup.requireIdle(scope, memberId),
  });
  const stateFetch = new TeamStateFetch(db, agentSetup);
  const inputRenewals = new LocalTeamInputRenewals(teamRemoteClient, teamMemberDevice, () => cloudAccounts.changingSession);
  teamMemberDevice.onCheckoutChange = scope => {
    inputRenewals.checkoutChanged(scope);
    stateFetch.checkoutChanged(scope);
  };
  stateFetch.start();
  app.once('before-quit', () => stateFetch.stop());
  const teamTerminal = new TeamTerminalService(agentSetup, teamRemoteClient, teamMemberDevice, event => {
    if (window && !window.isDestroyed() && !window.webContents.isDestroyed() && !window.webContents.isCrashed())
      window.webContents.send('studio:team-terminal-event', event);
  });
  // Also covers an expired account session, a new membership and any later way to change a connection.
  teamConnections.watch(workspaceId => { void teamTerminal.recheck(workspaceId); });
  app.once('before-quit', () => teamTerminal.dispose());
  bind('previewTeamTerminal', (input: Parameters<StudioAPI['previewTeamTerminal']>[0]) => teamTerminal.preview(input));
  bind('startTeamTerminal', (input: Parameters<StudioAPI['startTeamTerminal']>[0]) => teamTerminal.start(input));
  bind('writeTeamTerminal', (input: Parameters<StudioAPI['writeTeamTerminal']>[0]) => teamTerminal.write(input));
  bind('resizeTeamTerminal', (input: Parameters<StudioAPI['resizeTeamTerminal']>[0]) => teamTerminal.resize(input));
  bind('stopTeamTerminal', (input: Parameters<StudioAPI['stopTeamTerminal']>[0]) => teamTerminal.stop(input));
  const followPilot = new TeamFollowPilot(teamRemoteClient, teamMemberDevice, id => db.agent(id),
    (input, follow, controller) => startMemberWorker(input, undefined, controller, follow));
  app.once('before-quit', () => followPilot.dispose());
  const repairPilot = new TeamRepairPilot(teamRemoteClient, teamMemberDevice, db.worktreeBase, id => db.agent(id), startMemberWorker);
  app.once('before-quit', () => repairPilot.dispose());
  const jointResults = new TeamJointService(db.db, teamRemoteClient, teamMemberDevice, db.worktreeBase,
    userDataDirectory, path => shell.openPath(path));
  const jointTimer = setInterval(() => { void jointResults.watch.tick(); }, 10_000);
  jointTimer.unref();
  app.once('before-quit', () => { clearInterval(jointTimer); jointResults.watch.dispose(); });
  bind('teamJointWatch', (input: Parameters<StudioAPI['teamJointWatch']>[0]) => jointResults.watchState(input));
  bind('scheduleTeamJointCheck', (input: Parameters<StudioAPI['scheduleTeamJointCheck']>[0]) => jointResults.schedule(input));
  bind('cancelTeamJointCheck', (input: Parameters<StudioAPI['cancelTeamJointCheck']>[0]) => jointResults.cancel(input));
  bind('setTeamResultSharing', (input: Parameters<StudioAPI['setTeamResultSharing']>[0]) => teamRemoteClient.setTeamResultSharing(input));
  bind('teamJointOverview', (input: Parameters<StudioAPI['teamJointOverview']>[0]) => jointResults.overview(input));
  bind('previewTeamJointShare', (input: Parameters<StudioAPI['previewTeamJointShare']>[0]) => jointResults.preview(input));
  bind('confirmTeamJointShare', (input: Parameters<StudioAPI['confirmTeamJointShare']>[0]) => jointResults.confirm(input));
  bind('withdrawTeamJointShare', (input: Parameters<StudioAPI['withdrawTeamJointShare']>[0]) => jointResults.withdraw(input));
  bind('prepareTeamJointResult', (input: Parameters<StudioAPI['prepareTeamJointResult']>[0]) => jointResults.build(input));
  bind('publishTeamJointReport', (input: Parameters<StudioAPI['publishTeamJointReport']>[0]) => jointResults.publish(input));
  bind('setTeamJointCheckStatus', (input: Parameters<StudioAPI['setTeamJointCheckStatus']>[0]) => jointResults.setCheckStatus(input));
  bind('checkTeamJointResult', (input: Parameters<StudioAPI['checkTeamJointResult']>[0]) => jointResults.check(input));
  bind('previewTeamJointProject', (input: Parameters<StudioAPI['previewTeamJointProject']>[0]) => jointResults.projectPreview(input));
  bind('sendTeamJointNote', (input: Parameters<StudioAPI['sendTeamJointNote']>[0]) => jointResults.sendNote(input));
  bind('cardSpecialists', (cardId: string) => specialists.preview(cardId));
  bind('setCardSpecialists', (input: Parameters<StudioAPI['setCardSpecialists']>[0]) => specialists.setRoles(input));
  bind('startCardSpecialists', (input: Parameters<StudioAPI['startCardSpecialists']>[0]) => specialists.start(input));
  bind('stopCardSpecialists', (cardId: string) => specialists.stop(cardId));
  bind('localTeamUsage', (input: Parameters<StudioAPI['localTeamUsage']>[0]) => readLocalTeamUsage(db, teamRemoteClient, teamMemberDevice.deviceId(), input));
  bind('teamRepairView', (input: Parameters<StudioAPI['teamRepairView']>[0]) => repairPilot.read(input));
  bind('setTeamRepairWindow', (input: Parameters<StudioAPI['setTeamRepairWindow']>[0]) => repairPilot.window(input));
  bind('authorizeTeamRepair', (input: Parameters<StudioAPI['authorizeTeamRepair']>[0]) => repairPilot.authorize(input));
  bind('cancelTeamRepair', (input: Parameters<StudioAPI['cancelTeamRepair']>[0]) => repairPilot.stop(input));
  bind('setJointBranchConsent', (input: Parameters<StudioAPI['setJointBranchConsent']>[0]) => jointResults.branchConsent(input));
  bind('prepareJointBranch', (input: Parameters<StudioAPI['prepareJointBranch']>[0]) => jointResults.prepareBranch(input));
  bind('createJointBranch', (input: Parameters<StudioAPI['createJointBranch']>[0]) => jointResults.createBranch(input));
  bind('releaseTeamCards', (input: Parameters<StudioAPI['releaseTeamCards']>[0]) => inputRenewals.release(input));
  bind('changeTeamRunOrder', (input: Parameters<StudioAPI['changeTeamRunOrder']>[0]) => teamRemoteClient.changeTeamRunOrder(input));
  bind('teamFollowView', (input: Parameters<StudioAPI['teamFollowView']>[0]) => followPilot.read(input));
  bind('teamFollowActivity', (input: Parameters<StudioAPI['teamFollowActivity']>[0]) => followPilot.activity(input));
  bind('startTeamFollow', (input: Parameters<StudioAPI['startTeamFollow']>[0]) => followPilot.authorize(input));
  bind('stopTeamFollow', (input: Parameters<StudioAPI['stopTeamFollow']>[0]) => followPilot.stop(input));
  bind('prepareReviewBase', (input: Parameters<StudioAPI['prepareReviewBase']>[0]) => jointResults.prepareReviewBase(input));
  bind('promoteReviewBase', (input: Parameters<StudioAPI['promoteReviewBase']>[0]) => jointResults.promoteReviewBase(input));
  bind('useLocalReviewBase', (input: Parameters<StudioAPI['useLocalReviewBase']>[0]) =>
    agentSetup.useLocalReviewBase(input));
  bind('manageOwnerCopy', (input: Parameters<StudioAPI['manageOwnerCopy']>[0]) =>
    agentSetup.manageOwnerCopy(input));
  bind('recoverTeamCorrection', (input: Parameters<StudioAPI['recoverTeamCorrection']>[0]) =>
    correctionRecovery.handle(input));
  bind('teamHandoffPreview', (input: Parameters<StudioAPI['teamHandoffPreview']>[0]) => teamRemoteClient.teamHandoffPreview(input));
  bind('reviewBaseHistory', (input: Parameters<StudioAPI['reviewBaseHistory']>[0]) => teamRemoteClient.reviewBaseHistory(input));
  bind('reviewBaseSharing', (input: Parameters<StudioAPI['reviewBaseSharing']>[0]) => jointResults.reviewBaseSharing(input));
  bind('setReviewBaseSharing', (input: Parameters<StudioAPI['setReviewBaseSharing']>[0]) => jointResults.setReviewBaseSharing(input));
  bind('stageReviewBase', (input: Parameters<StudioAPI['stageReviewBase']>[0]) => jointResults.stageReviewBase(input));
  bind('openTeamJointResult', (input: Parameters<StudioAPI['openTeamJointResult']>[0]) => jointResults.open(input));
  bind('teamMemberReviewRoute', (input: Parameters<StudioAPI['teamMemberReviewRoute']>[0]) => teamRemoteClient.teamMemberReviewRoute(input));
  bind('saveTeamMemberReviewRoute', (input: Parameters<StudioAPI['saveTeamMemberReviewRoute']>[0]) => teamRemoteClient.saveTeamMemberReviewRoute(input));
  bind('teamAgentSetup', async (input: Parameters<StudioAPI['teamAgentSetup']>[0]) => {
    let base = await agentSetup.read(input);
    if (input.upload && base.uploaded === false && base.checkoutPath) {
      // Its own upload may be on the way right now.
      await gitUploads.settled(base.checkoutPath);
      base = await agentSetup.read(input);
    }
    if (!base.repositoryRequired) return stateFetch.after(input, base);
    const scope = { ...input, expectedMemberId:input.expectedMemberId ?? (await teamRemoteClient.checkoutSession(input.workspaceId)).memberId };
    const selected = await (await repositories(scope)).selected(scope,false).catch(() => null);
    if (!selected) return { repositoryRequired:true, kind:'unset' as const, canManage:false, commit:null, revision:0,
      ready:false, localCommit:null, checkoutPath:null };
    return { kind:'commit' as const, canManage:false, revision:selected.repo.revision, repositoryName:selected.repo.fullName,
      commit:selected.checkout.commit, localCommit:selected.checkout.commit, checkoutPath:selected.checkout.path, ready:true };
  });
  bind('fetchTeamProjectState', async (input: Parameters<StudioAPI['fetchTeamProjectState']>[0]) => stateFetch.after(input, await agentSetup.fetchShared(input)));
  bind('canStopTeamStateFollow', (input: Parameters<StudioAPI['canStopTeamStateFollow']>[0]) =>
    withFollowMember(teamRemoteClient, input, () => stateFetch.canStopFollowing(input)));
  bind('stopTeamStateFollow', (input: Parameters<StudioAPI['stopTeamStateFollow']>[0]) =>
    withFollowMember(teamRemoteClient, input, () => stateFetch.stopFor(input)));
  bind('setTeamStateFollow', (input: Parameters<StudioAPI['setTeamStateFollow']>[0]) =>
    withFollowMember(teamRemoteClient, input, () => stateFetch.set(input, input.on, input.packets, input.packetTarget)));
  bind('chooseTeamAgentFolder', async (input: Parameters<StudioAPI['chooseTeamAgentFolder']>[0]) => { const setup = await agentSetup.choose(input); return setup && stateFetch.after(input, setup); });
  bind('prepareTeamAgentCheckout', (input: Parameters<StudioAPI['prepareTeamAgentCheckout']>[0]) => agentSetup.prepare(input));
  bind('publishTeamAgentBase', (input: Parameters<StudioAPI['publishTeamAgentBase']>[0]) => agentSetup.publish(input));
  bind('setTeamAgentStart', (input: Parameters<StudioAPI['setTeamAgentStart']>[0]) => teamRemoteClient.setTeamAgentStart(input));
  bind('changeAgentRequest', (input: Parameters<StudioAPI['changeAgentRequest']>[0]) => teamRemoteClient.changeAgentRequest(input));
  bind('teamMemberCheckout', async (input: Parameters<StudioAPI['teamMemberCheckout']>[0]) =>
    (await agentSetup.localCheckout(input)).checkoutPath);
  bind('chooseTeamMemberCheckout', (input: Parameters<StudioAPI['chooseTeamMemberCheckout']>[0]) =>
    agentSetup.chooseLegacy(input));
  bind('teamMemberRunForCard', async (input: Parameters<StudioAPI['teamMemberRunForCard']>[0]) => {
    const run = await teamRemoteClient.memberRunForCard(input), member = run?.stopRequestedAt && await teamConnections.get(input.workspaceId);
    if (run && member) lostMemberRuns.seen(run, { deviceId: teamMemberDevice.deviceId(), memberId: member.memberId });
    return run;
  });
  bind('requestTeamMemberRunStop', async (input: Parameters<StudioAPI['requestTeamMemberRunStop']>[0]) => {
    const asked = await teamRemoteClient.requestMemberRunStop(input);
    // The run may have lost its Branchloom, and then only this look can end it.
    void lostMemberRuns.look().catch(() => undefined);
    return asked;
  });
  bind('previewTeamMemberResult', (input: Parameters<StudioAPI['previewTeamMemberResult']>[0]) =>
    previewConnectedTeamResult(teamRemoteClient, teamMemberDevice.deviceId(), db.worktreeBase, input));
  bind('previewOwnResultDiff', (input: Parameters<StudioAPI['previewOwnResultDiff']>[0]) =>
    previewOwnResultDiff(teamRemoteClient, teamMemberDevice.deviceId(), db.worktreeBase, input));
  bind('expandOwnResultDiff', (input: Parameters<StudioAPI['expandOwnResultDiff']>[0]) =>
    expandOwnResultDiff(teamRemoteClient, teamMemberDevice.deviceId(), db.worktreeBase, input));
  bind('teamResults', (input: Parameters<StudioAPI['teamResults']>[0]) => teamResults.list(input));
  bind('openTeamResult', (input: Parameters<StudioAPI['openTeamResult']>[0]) => teamResults.look(input));
  bind('expandTeamResult', (input: Parameters<StudioAPI['expandTeamResult']>[0]) => teamResults.expand(input));
  bind('picturesOfTeamResult', (input: Parameters<StudioAPI['picturesOfTeamResult']>[0]) => teamResults.pictures(input));
  bind('testTeamResult', (input: Parameters<StudioAPI['testTeamResult']>[0]) => teamResults.test(input));
  bind('stopTeamResultTest', async (input: Parameters<StudioAPI['stopTeamResultTest']>[0]) => teamResults.stopTest(input));
  bind('setTeamResultTestScript', (input: Parameters<StudioAPI['setTeamResultTestScript']>[0]) => teamResults.setScript(input.target, input.script));
  bind('adoptTeamResult', (input: Parameters<StudioAPI['adoptTeamResult']>[0]) => teamResults.adopt(input));
  bind('declineTeamResult', (input: Parameters<StudioAPI['declineTeamResult']>[0]) => teamResults.decline(input));
  bind('shareTeamProjectState', async (input: Parameters<StudioAPI['shareTeamProjectState']>[0]) => {
    const setup = await agentSetup.shareHead(input);
    await teamResults.shared(input);
    return setup;
  });
  bind('prepareTeamMemberResultShare', (input: Parameters<StudioAPI['prepareTeamMemberResultShare']>[0]) =>
    memberResultSharing.prepare(input));
  bind('pendingTeamMemberResultShare', (input: Parameters<StudioAPI['pendingTeamMemberResultShare']>[0]) =>
    memberResultSharing.pending(input));
  bind('sendTeamMemberResultShare', (input: Parameters<StudioAPI['sendTeamMemberResultShare']>[0]) =>
    memberResultSharing.send(input));
  bind('checkTeamMemberResultShareReceipt', (input: Parameters<StudioAPI['checkTeamMemberResultShareReceipt']>[0]) =>
    memberResultSharing.checkReceipt(input));
  bind('cancelTeamMemberResultShare', (input: Parameters<StudioAPI['cancelTeamMemberResultShare']>[0]) =>
    memberResultSharing.cancel(input));
  bind('pendingTeamMemberReportForCard', async (input: Parameters<StudioAPI['pendingTeamMemberReportForCard']>[0]) => {
    const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
    if (![input.workspaceId, input.projectId, input.cardId].every((value) => uuid.test(value)))
      throw new Error('Invalid pending member report target.');
    const connection = await teamConnections.get(input.workspaceId);
    if (!connection) return null;
    const reports = await memberReportOutbox.list({ workspaceId: input.workspaceId,
      projectId: input.projectId, actorId: connection.memberId, deviceId: teamMemberDevice.deviceId() });
    const report = reports.find((item) => item.cardId === input.cardId);
    if (report) return { runId: report.runId, state: report.state };
    const lost = lostMemberRuns.forCard({ ...input, actorId: connection.memberId });
    return lost && { runId: lost.runId, interrupted: lost.state };
  });
  bind('teamMemberRunCollisions', (input: Parameters<StudioAPI['teamMemberRunCollisions']>[0]) =>
    teamRemoteClient.memberRunCollisions(input));
  bind('localTeamMemberActivity', async (input: Parameters<StudioAPI['localTeamMemberActivity']>[0]) => {
    const connection = await teamConnections.get(input.workspaceId);
    if (!connection) return {};
    return memberActivity.forMember({ ...input, actorId: connection.memberId });
  });
  const ownReplay = (input: Parameters<StudioAPI['previewTeamMemberStart']>[0]) =>
    readOwnReplay(input, teamRemoteClient, db.worktreeBase, teamMemberDevice.deviceId(), target => memberResultSharing.pending(target));
  async function startMemberWorker(input: Parameters<StudioAPI['startTeamMemberAgent']>[0],
    correction?: MemberCorrection, controller = new AbortController(), follow?: MemberFollow, rework?: MemberRework) {
    const key = `${input.workspaceId}:${input.projectId}:${input.cardId}`;
    if (memberWorkerControllers.has(key)) throw new Error('A local team worker is already running on this card.');
    const { agent, effort } = memberRunAgent(correction?.localOnly ? null : db.agent(input.agentId), input);
    const inStudio = agent !== null && !correction && memberUsesStudio(db.db, input, agent, input.readOnly);
    const selected = inStudio ? studioPlace(db.db, input.projectId) : null;
    checkStudioTarget(input.expectedStudioKey, selected);
    if (inStudio) {
      await robloxStudio.look(10_000);
      checkStudioTarget(selected?.key, agent && memberUsesStudio(db.db, input, agent, input.readOnly) ? studioPlace(db.db, input.projectId) : null);
      if (memberWorkerControllers.has(key)) throw new Error('A local team worker is already running on this card.');
    }
    if (cloudAccounts.changingSession) throw new Error('Das Konto wird gerade aktualisiert. Bitte versuche es erneut.');
    const release = holdMemberRun(db.db, { workspaceId: input.workspaceId, projectId: input.projectId, cardId: input.cardId }, agent !== null);
    let studio: MemberStudio | undefined;
    try { studio = inStudio ? studioBridge.member(input) : undefined; } catch (error) { release(); throw error; }
    memberWorkerControllers.set(key, controller);
    // Whoever corrects points of a review goes on with a result the chat already knows.
    const own = !correction && !follow && (!rework || rework.answer !== undefined);
    if (!rework || rework.answer) teamReviewAutomation.begins(input.cardId);
    let ended: TeamMemberWorkerResult | null = null;
    try {
      const { checkoutPath: legacyPath, actor } = await agentSetup.localCheckout(input);
      if (actor.memberId !== input.expectedMemberId) throw new Error('Das Teamkonto hat sich geändert. Bitte neu laden.');
      const selectionScope = { workspaceId:input.workspaceId,projectId:input.projectId,expectedMemberId:actor.memberId };
      // Workflow steps and follow-ups keep the shared checkout confirmed for their original run.
      const selected = correction || follow || input.workflowStep ? null : await (await repositories(selectionScope)).selected(selectionScope, true);
      const checkoutPath = selected?.checkout.path ?? legacyPath;
      if (!checkoutPath) throw new Error('Choose a local Git checkout before starting your agent.');
      const assertCurrent = async () => { await teamRemoteClient.checkoutSession(input.workspaceId, actor); };
      const roleContext = agent && !correction && !follow ? cardRoleContext(db, { projectId: input.projectId,
        team: { workspaceId: input.workspaceId, expectedMemberId: actor.memberId } }, agent.id, input.cardId,
        !input.workflowStep) : '';
      const team = { workspaceId: input.workspaceId, expectedMemberId: actor.memberId };
      if (agent) await projectExtensions.beforeStart({ ...team, projectId: input.projectId });
      const skills = agent && !correction && !follow ? startSkills(db, { projectId: input.projectId, team }, agent, true) : undefined;
      const pictures = agent ? startPictures(db, input, agent.kind) : undefined;
      const made = agent && !correction && !follow ? await creations.forStart({ projectId: input.projectId, team, cardId: input.cardId }, agent.kind, { asks: input.readOnly !== true }) : undefined, material = { found: [] as FoundNeed[], given: false };
      if (made?.waits.length && !input.readOnly) throw new Error(needsMissing(made.waits));
      const blocks = agent && !input.readOnly ? startBlocks(db, input, agent.kind, { write: true, inGame: studio !== undefined }) : undefined;
      const knowledge = input.knowledge && !correction && !follow
        ? await chosenRunKnowledge(teamRemoteClient, selectionScope, input.cardId, input.knowledge) : '';
      const decisions = agent && !correction && !follow ? await teamDecisionsFor(db.db, teamRemoteClient, { workspaceId: input.workspaceId, projectId: input.projectId, memberId: actor.memberId }) : undefined;
      const questionOwner = { workspaceId: input.workspaceId, projectId: input.projectId, memberId: actor.memberId };
      const chatTitle = own && agent && !input.workflowStep ? await teamChatAgent.concerns({ ...input, memberId: actor.memberId }, input.cardId) : null;
      let report: ChatReport | null = null, agentStarted = false;
      const result = await runTeamMemberWorker({ remote: teamRemoteClient, correction, follow, rework, roleContext, skills, pictures, creations: made, blocks, decisions, ...(chatTitle && { chat: true as const, onReport: said => { report = said; },
        watch: (runId, look) => teamChatAgent.watch({ workspaceId: input.workspaceId, projectId: input.projectId, memberId: actor.memberId, runId, cardId: input.cardId, title: chatTitle, agent: agent!.name }, look) }), knowledge, knowledgeSources: input.knowledge, leaveOut: input.leaveOut, expectedRules: input.expectedRules,
        expectedMemberTask: input.expectedMemberTask, replayOnly: input.replayOnly, readReplay: ownReplay(input),
        ...(input.expectedMemberTask && { currentProgram: () => ({ agent: memberRunAgent(db.agent(input.agentId), input).agent,
          commands: claudeCommands(db.db, input.projectId).allowed }) }),
        ...(!input.readOnly && { asked: words => teamCardQuestions.questions(questionOwner, input.cardId, words) }),
        onStartPackage: (run, receipt) => { agentStarted = true; teamCardQuestions.began(questionOwner, input.cardId); material.given = receipt.parts.some(({ id }) => id === 'creations'); recordLocalTeamStart(db, run, receipt); },
        ...(made?.part && !input.readOnly && { onMissing: found => { material.found = found; } }),
        onModels: taken => {
          const { fresh, line } = keepCardModels(db, { projectId: input.projectId, team }, input.cardId, taken);
          if (fresh) studioImportsChanged();
          return line;
        },
        ...(selected && { repository:selected.repo }),
        ...(!selected && input.allowSupplements === true && { allowSupplements: true, supplements }),
        ...(input.readOnly === true && { readOnly: true as const }), commands: claudeCommands(db.db, input.projectId).allowed, studio,
        workflowStep: input.workflowStep,
        designProofCollector: selected ? undefined : designProofCollector,
        checkoutSession: { memberId: actor.memberId, fingerprint: actor.fingerprint, assertCurrent },
        workspaceId: input.workspaceId, projectId: input.projectId, cardId: input.cardId, expectedRevision: input.expectedRevision,
        deviceId: teamMemberDevice.deviceId(), mutationId: randomUUID(), checkoutPath,
        worktreeBase: db.worktreeBase, agent, effort, signal: controller.signal, reportOutbox: memberReportOutbox,
        checkoutChoice: root => checkoutChoice(db, root),
        trace: memberRunNotes.trace({ kind: agent?.kind ?? null, chat: chatTitle && agent ? { title: chatTitle, agent: agent.name, agentId: input.agentId,
          ...(input.model && { model: input.model }), ...(input.effort && { effort: input.effort }), repository: selected !== null } : null }),
        onUsage: (run, usage, context, launch) => recordLocalTeamUsage(db, run, usage, context, launch),
        onClaudeSignIn: signIn => noteClaudeRun(db.db, { projectId: input.projectId, signIn, filesOnly: agent !== null && !input.readOnly && lacksCommands(db.db, input.projectId, agent) }),
        onCoordinatedResult: (run, group, paths) => jointResults.record(run, group, paths),
        onEvent: (event) => {
          memberActivity.append({ workspaceId: input.workspaceId, projectId: input.projectId,
            cardId: input.cardId, ...event });
          if (window && !window.isDestroyed()) window.webContents.send('studio:team-member-worker-event',
            { workspaceId: input.workspaceId, projectId: input.projectId, cardId: input.cardId, ...event });
        },
      });
      await assertCurrent();
      if (made?.part) await creations.ran({ projectId: input.projectId, team, cardId: input.cardId }, { found: material.found, built: material.given && !input.readOnly && result.state === 'succeeded' ? made.built : [] });
      // A run that somebody stopped on purpose is no news. Work with an open question is not finished yet, so nobody reviews it.
      const said = chatTitle && agent && agentStarted && !result.stopped ? teamChatAgent.ended({ workspaceId: input.workspaceId, projectId: input.projectId, memberId: actor.memberId, cardId: input.cardId, title: chatTitle,
        agent, profile: { agentId: input.agentId, model: input.model, effort: input.effort }, result, report, repository: selected !== null }) : null;
      if (agentStarted && own && !input.readOnly && said !== 'question') ended = result;
      return result;
    } finally {
      // The run gives it back itself. This is for one that never came that far.
      await studio?.finish().catch(() => null);
      memberWorkerControllers.delete(key); release();
      if (ended) teamReviewAutomation.finished(input, ended);
      placeFree();
      setupChanged();
    }
  }
  bind('previewTeamMemberStart', (input: Parameters<StudioAPI['previewTeamMemberStart']>[0]) => previewMemberStart(db, teamRemoteClient, input,
    async (scope) => (await (await repositories(scope)).selected(scope, false))?.repo, async (scope) => (await agentSetup.localCheckout(scope)).checkoutPath,
    async scope => await teamChatAgent.concerns({ ...scope, memberId: scope.expectedMemberId }, input.cardId) !== null,
    ({ workspaceId, projectId, expectedMemberId }, cardId, kind) => creations.forStart({ projectId, team: { workspaceId, expectedMemberId }, cardId }, kind, { look: true, asks: input.readOnly !== true }),
    ({ workspaceId, projectId, expectedMemberId }) => teamDecisionsFor(db.db, teamRemoteClient, { workspaceId, projectId, memberId: expectedMemberId }),
    ({ workspaceId, projectId, expectedMemberId }, words) => teamCardQuestions.questions({ workspaceId, projectId, memberId: expectedMemberId }, input.cardId, words), ownReplay(input)));
  bind('teamRunHandoff', async (input: Parameters<StudioAPI['teamRunHandoff']>[0]) => (await teamRemoteClient.cardBrief({ ...input, withTask: true }))?.task?.previous ?? null);
  bind('deleteTeamRunHandoff', (input: Parameters<StudioAPI['deleteTeamRunHandoff']>[0]) => teamRemoteClient.deleteMemberRunNotes(input));
  bind('startTeamMemberAgent', (input: Parameters<StudioAPI['startTeamMemberAgent']>[0]) => startMemberWorker(input));
  bind('stopTeamMemberAgent', (input: Parameters<StudioAPI['stopTeamMemberAgent']>[0]) => {
    const controller = memberWorkerControllers.get(`${input.workspaceId}:${input.projectId}:${input.cardId}`);
    if (!controller) return false;
    controller.abort();
    return true;
  });
  bind('openTeamMemberWorktree', async (input: Parameters<StudioAPI['openTeamMemberWorktree']>[0]) => {
    const actor = await teamRemoteClient.checkoutSession(input.workspaceId);
    const path = await agentSetup.ownedWorktree(input, db.worktreeBase);
    if (!path) return null;
    await teamRemoteClient.checkoutSession(input.workspaceId, actor);
    const error = await shell.openPath(path);
    if (error) throw new Error('Der lokale Worktree konnte nicht geöffnet werden.');
    await teamRemoteClient.checkoutSession(input.workspaceId, actor);
    return path;
  });
  bind('setTeamCardPriority', (input: Parameters<StudioAPI['setTeamCardPriority']>[0]) => teamRemoteClient.setCardPriority(input));
  bind('setTeamCardTitle', (input: Parameters<StudioAPI['setTeamCardTitle']>[0]) => teamRemoteClient.setCardTitle(input));
  bind('setTeamCardPlanning', (input: Parameters<StudioAPI['setTeamCardPlanning']>[0]) => teamRemoteClient.setCardPlanning(input));
  bind('teamCardPlanningRequests', (input: Parameters<StudioAPI['teamCardPlanningRequests']>[0]) => teamRemoteClient.cardPlanningRequests(input));
  bind('pendingCardPlanningDecisions', (input: Parameters<StudioAPI['pendingCardPlanningDecisions']>[0]) =>
    teamRemoteClient.pendingCardPlanningDecisions(input));
  bind('teamCardPlanningSource', (input: Parameters<StudioAPI['teamCardPlanningSource']>[0]) => teamRemoteClient.cardPlanningSource(input));
  bind('proposeTeamCardPlanning', (input: Parameters<StudioAPI['proposeTeamCardPlanning']>[0]) => teamRemoteClient.proposeCardPlanning(input));
  bind('decideTeamCardPlanning', (input: Parameters<StudioAPI['decideTeamCardPlanning']>[0]) => teamRemoteClient.decideCardPlanning(input));
  bind('assignTeamCard', (input: Parameters<StudioAPI['assignTeamCard']>[0]) => teamRemoteClient.assignCard(input));
  bind('setTeamPhaseRules', (input: Parameters<StudioAPI['setTeamPhaseRules']>[0]) => teamRemoteClient.changePhaseRules(input));
  bind('setTeamCardBase', (input: Parameters<StudioAPI['setTeamCardBase']>[0]) => teamRemoteClient.setCardBase(input));
  bind('teamBaseBranches', (input: Parameters<StudioAPI['teamBaseBranches']>[0]) => agentSetup.baseBranches(input));
  bind('checkTeamProjectPath', (input: Parameters<StudioAPI['checkTeamProjectPath']>[0]) => agentSetup.projectPath(input));
  bind('teamAgentRules', (input: Parameters<StudioAPI['teamAgentRules']>[0]) => teamRemoteClient.agentRules(input));
  bind('setTeamAgentRules', (input: Parameters<StudioAPI['setTeamAgentRules']>[0]) => teamRemoteClient.setAgentRules(input));
  bind('setTeamCardPaths', (input: Parameters<StudioAPI['setTeamCardPaths']>[0]) => teamRemoteClient.setCardPaths(input));
  bind('setTeamCardAgent', (input: Parameters<StudioAPI['setTeamCardAgent']>[0]) => teamRemoteClient.setCardAgent(input));
  bind('changeTeamBoard', (input: Parameters<StudioAPI['changeTeamBoard']>[0]) => teamRemoteClient.changeBoard(input));
  bind('changeTeamColumn', (input: Parameters<StudioAPI['changeTeamColumn']>[0]) => teamRemoteClient.changeBoardColumn(input));
  bind('reorderTeamColumn', (input: Parameters<StudioAPI['reorderTeamColumn']>[0]) => teamRemoteClient.reorderBoardColumn(input));
  bind('changeTeamLabels', (input: Parameters<StudioAPI['changeTeamLabels']>[0]) => teamRemoteClient.changeLabels(input));
  bind('applyTeamColumnPlan', (input: Parameters<StudioAPI['applyTeamColumnPlan']>[0]) => teamRemoteClient.applyColumnPlan(input));
  bind('teamCardArchive', (input: Parameters<StudioAPI['teamCardArchive']>[0]) => teamRemoteClient.cardArchive(input));
  bind('changeTeamCardArchive', (input: Parameters<StudioAPI['changeTeamCardArchive']>[0]) => teamRemoteClient.changeCardArchive(input));
  bind('reviewTeamCardArchive', (input: Parameters<StudioAPI['reviewTeamCardArchive']>[0]) => teamRemoteClient.reviewCardArchive(input));
  bind('teamCardTrash', (input: Parameters<StudioAPI['teamCardTrash']>[0]) => teamRemoteClient.cardTrash(input));
  bind('teamCardTrashEffects', (input: Parameters<StudioAPI['teamCardTrashEffects']>[0]) => teamRemoteClient.cardTrashEffects(input));
  bind('teamCardDescription', (input: Parameters<StudioAPI['teamCardDescription']>[0]) => teamRemoteClient.cardDescription(input));
  bind('teamCardDescriptionVersion', (input: Parameters<StudioAPI['teamCardDescriptionVersion']>[0]) => teamRemoteClient.cardDescriptionVersion(input));
  bind('acceptTeamCardDescription', (input: Parameters<StudioAPI['acceptTeamCardDescription']>[0]) => teamRemoteClient.acceptCardDescription(input));
  bind('teamCardChanges', (input: Parameters<StudioAPI['teamCardChanges']>[0]) => teamRemoteClient.cardChanges(input));
  bind('changeTeamCard', (input: Parameters<StudioAPI['changeTeamCard']>[0]) => teamRemoteClient.cardChange(input));
  bind('changeTeamCardTrash', (input: Parameters<StudioAPI['changeTeamCardTrash']>[0]) => teamRemoteClient.changeCardTrash(input));
  bind('moveTeamCard', (input: Parameters<StudioAPI['moveTeamCard']>[0]) => teamRemoteClient.moveCard(input));
  bind('teamCardBrief', (input: Parameters<StudioAPI['teamCardBrief']>[0]) => teamRemoteClient.cardBrief(input));
  bind('teamCardDraft', (input: Parameters<StudioAPI['teamCardDraft']>[0]) => teamRemoteClient.cardDraft(input));
  bind('teamWhiteboard', (input: Parameters<StudioAPI['teamWhiteboard']>[0]) => teamRemoteClient.whiteboard(input));
  const whiteboardProfiles = { store: db, remote: teamRemoteClient, manager: deviceManager };
  bind('whiteboardManager', (input: Parameters<StudioAPI['whiteboardManager']>[0]) => whiteboardManager(whiteboardProfiles, input));
  bind('suggestTeamCardPlaces', (input: Parameters<StudioAPI['suggestTeamCardPlaces']>[0]) => suggestTeamCardPlaces(teamRemoteClient, input, { store: db, whiteboardProfiles }));
  bind('localOllamaModels', () => localOllamaModels());
  bind('discussTeamWhiteboardSelection', (input: Parameters<StudioAPI['discussTeamWhiteboardSelection']>[0]) =>
    discussTeamWhiteboardSelection(teamRemoteClient, input, { store: db, whiteboardProfiles }));
  bind('shareTeamWhiteboardAiDraft', (input: Parameters<StudioAPI['shareTeamWhiteboardAiDraft']>[0]) =>
    shareTeamWhiteboardAiDraft(teamRemoteClient, input));
  bind('listTeamPlanRequests', (input: Parameters<StudioAPI['listTeamPlanRequests']>[0]) => teamRemoteClient.listPlanRequests(input));
  bind('previewTeamPlanBundle', (input: Parameters<StudioAPI['previewTeamPlanBundle']>[0]) =>
    teamRemoteClient.previewTeamPlanBundle(input));
  bind('listTeamPlanBundles', (input: Parameters<StudioAPI['listTeamPlanBundles']>[0]) =>
    teamRemoteClient.listTeamPlanBundles(input));
  bind('submitTeamPlanBundle', (input: Parameters<StudioAPI['submitTeamPlanBundle']>[0]) =>
    teamRemoteClient.submitTeamPlanBundle(input));
  bind('acceptTeamPlanBundle', (input: Parameters<StudioAPI['acceptTeamPlanBundle']>[0]) =>
    teamRemoteClient.acceptTeamPlanBundle(input));
  bind('decideTeamPlanBundle', (input: Parameters<StudioAPI['decideTeamPlanBundle']>[0]) =>
    teamRemoteClient.decideTeamPlanBundle(input));
  bind('listTeamProjectMessages', (input: Parameters<StudioAPI['listTeamProjectMessages']>[0]) => teamRemoteClient.listProjectMessages(input));
  bind('setTeamDiscussionTyping', (input: Parameters<StudioAPI['setTeamDiscussionTyping']>[0]) => teamRemoteClient.setDiscussionTyping(input));
  bind('teamDiscussionPage', (input: Parameters<StudioAPI['teamDiscussionPage']>[0]) => teamRemoteClient.discussionPage(input));
  bind('listTeamManagerQuestions', (input: Parameters<StudioAPI['listTeamManagerQuestions']>[0]) =>
    teamRemoteClient.listManagerQuestions(input, deviceManager));
  bind('answerTeamManagerQuestion', (input: Parameters<StudioAPI['answerTeamManagerQuestion']>[0]) =>
    teamRemoteClient.answerManagerQuestion(input, deviceManager));
  bind('listTeamTopicMutes', (input: Parameters<StudioAPI['listTeamTopicMutes']>[0]) => teamRemoteClient.listTeamTopicMutes(input));
  bind('setTeamTopicMute', (input: Parameters<StudioAPI['setTeamTopicMute']>[0]) => teamRemoteClient.setTeamTopicMute(input));
  bind('postTeamProjectMessage', (input: Parameters<StudioAPI['postTeamProjectMessage']>[0]) => teamRemoteClient.postProjectMessage(input));
  bind('pendingTeamProjectMessages', (input: Parameters<StudioAPI['pendingTeamProjectMessages']>[0]) =>
    teamRemoteClient.pendingProjectMessages(input));
  bind('discardTeamProjectMessage', (input: Parameters<StudioAPI['discardTeamProjectMessage']>[0]) =>
    teamRemoteClient.discardProjectMessage(input));
  bind('teamChatDrafts', (input: Parameters<StudioAPI['teamChatDrafts']>[0]) => teamChatDrafts.read(input));
  bind('saveTeamChatDraft', (input: Parameters<StudioAPI['saveTeamChatDraft']>[0]) => teamChatDrafts.save(input));
  bind('previewTeamPlanRequest', (input: Parameters<StudioAPI['previewTeamPlanRequest']>[0]) => teamRemoteClient.previewPlanRequest(input));
  bind('submitTeamPlanRequest', (input: Parameters<StudioAPI['submitTeamPlanRequest']>[0]) => teamRemoteClient.submitPlanRequest(input));
  bind('decideTeamPlanRequest', (input: Parameters<StudioAPI['decideTeamPlanRequest']>[0]) => teamRemoteClient.decidePlanRequest(input));
  bind('mutateTeamWhiteboard', (input: Parameters<StudioAPI['mutateTeamWhiteboard']>[0]) => teamRemoteClient.mutateWhiteboard(input));
  bind('pendingTeamWhiteboardMutations', (input: Parameters<StudioAPI['pendingTeamWhiteboardMutations']>[0]) =>
    teamRemoteClient.pendingWhiteboardMutations(input));
  bind('discardTeamWhiteboardMutation', (input: Parameters<StudioAPI['discardTeamWhiteboardMutation']>[0]) =>
    teamRemoteClient.discardWhiteboardMutation(input));
  bind('previewTeamWhiteboardPromotion', (input: Parameters<StudioAPI['previewTeamWhiteboardPromotion']>[0]) =>
    teamRemoteClient.previewWhiteboardPromotion(input));
  bind('acceptTeamWhiteboardPromotion', (input: Parameters<StudioAPI['acceptTeamWhiteboardPromotion']>[0]) =>
    teamRemoteClient.acceptWhiteboardPromotion(input));
  bind('setTeamWhiteboardSelection', (input: Parameters<StudioAPI['setTeamWhiteboardSelection']>[0]) =>
    teamRemoteClient.setWhiteboardSelection(input));
  bind('startTeamWhiteboardWatch', (input: Parameters<StudioAPI['startTeamWhiteboardWatch']>[0]) => {
    if (!input || typeof input.watchId !== 'string' || !/^[0-9a-f-]{36}$/i.test(input.watchId) ||
      teamWhiteboardWatches.has(input.watchId) || teamWhiteboardWatches.size >= 20)
      throw new Error('Invalid team Whiteboard watch.');
    const controller = new AbortController();
    teamWhiteboardWatches.set(input.watchId, controller);
    const send = (payload: TeamWhiteboardWindowEvent) => {
      if (window && !window.isDestroyed()) window.webContents.send('studio:team-whiteboard-event', payload);
    };
    void (async () => {
      while (!controller.signal.aborted) {
        try {
          let connected = false;
          await teamRemoteClient.streamWhiteboard(input, (event) => {
            if (!connected) { connected = true; send({ watchId: input.watchId, type: 'connected' }); }
            send({ watchId: input.watchId, event });
          }, controller.signal);
        } catch (error) {
          if (controller.signal.aborted) break;
          const message = error instanceof Error ? error.message : 'Team Whiteboard stream is unavailable.';
          send({ watchId: input.watchId, type: 'error', message });
          const lower = message.toLowerCase();
          if (lower.includes('revoked') || lower.includes('not saved') || lower.includes('invalid')) break;
        }
        if (controller.signal.aborted) break;
        await new Promise<void>((resolve) => {
          const timer = setTimeout(resolve, 2_000);
          controller.signal.addEventListener('abort', () => { clearTimeout(timer); resolve(); }, { once: true });
        });
      }
      teamWhiteboardWatches.delete(input.watchId);
    })();
  });
  bind('stopTeamWhiteboardWatch', (watchId: string) => {
    teamWhiteboardWatches.get(watchId)?.abort();
    teamWhiteboardWatches.delete(watchId);
  });
  const boardWatches = teamBoardWatches = new TeamBoardWatches(
    (input, onEvent, signal) => teamRemoteClient.streamBoard(input, onEvent, signal),
    (event) => { if (window && !window.isDestroyed()) window.webContents.send('studio:team-board-event', event); });
  bind('startTeamBoardWatch', (input: Parameters<StudioAPI['startTeamBoardWatch']>[0]) => boardWatches.start(input));
  bind('stopTeamBoardWatch', (watchId: string) => boardWatches.stop(watchId));
  // An old editor must never submit unsent updates under the next saved account.
  function pinnedDraft<T extends { expectedMemberId: string }>(input: T): T {
    if (typeof input?.expectedMemberId !== 'string' || !input.expectedMemberId)
      throw new Error('Team account changed before the request was sent.');
    return input;
  }
  bind('updateTeamCardDraft', (input: Parameters<StudioAPI['updateTeamCardDraft']>[0]) => teamRemoteClient.updateCardDraft(pinnedDraft(input)));
  bind('stageTeamCardDraftUpdate', (input: Parameters<StudioAPI['stageTeamCardDraftUpdate']>[0]) => teamRemoteClient.stageCardDraftUpdate(pinnedDraft(input)));
  bind('pendingTeamCardDraftUpdates', (input: Parameters<StudioAPI['pendingTeamCardDraftUpdates']>[0]) => teamRemoteClient.pendingCardDraftUpdates(input));
  bind('resumeTeamCardDraftUpdates', (input: Parameters<StudioAPI['resumeTeamCardDraftUpdates']>[0]) => teamRemoteClient.resumeCardDraftUpdates(pinnedDraft(input)));
  bind('startTeamDraftWatch', (input: Parameters<StudioAPI['startTeamDraftWatch']>[0]) => {
    pinnedDraft(input);
    if (!input || typeof input.watchId !== 'string' || !/^[0-9a-f-]{36}$/i.test(input.watchId) ||
      teamDraftWatches.has(input.watchId) || teamDraftWatches.size >= 20) throw new Error('Invalid team draft watch.');
    const controller = new AbortController();
    teamDraftWatches.set(input.watchId, controller);
    const send = (payload: TeamDraftWindowEvent) => {
      if (window && !window.isDestroyed()) window.webContents.send('studio:team-draft-event', payload);
    };
    void (async () => {
      while (!controller.signal.aborted) {
        try {
          let connected = false;
          await teamRemoteClient.streamCardDraft(input, (event) => {
            if (!connected) { connected = true; send({ watchId: input.watchId, type: 'connected' }); }
            send({ watchId: input.watchId, event });
          }, controller.signal);
        } catch (error) {
          if (controller.signal.aborted) break;
          const message = error instanceof Error ? error.message : 'Team event stream is unavailable.';
          send({ watchId: input.watchId, type: 'error', message });
          const terminal = message.toLowerCase();
          if (terminal.includes('revoked') || terminal.includes('not saved') || terminal.includes('invalid') ||
            terminal.includes('account changed')) break;
        }
        if (controller.signal.aborted) break;
        await new Promise<void>((resolve) => {
          const timer = setTimeout(resolve, 2_000);
          controller.signal.addEventListener('abort', () => { clearTimeout(timer); resolve(); }, { once: true });
        });
      }
      teamDraftWatches.delete(input.watchId);
    })();
  });
  bind('stopTeamDraftWatch', (watchId: string) => {
    teamDraftWatches.get(watchId)?.abort();
    teamDraftWatches.delete(watchId);
  });
  bind('installReleaseUpdate', () => releaseUpdater.update());
  bind('laterReleaseUpdate', () => releaseUpdater.later());
  bind('releaseNews', () => releaseNews.state());
  bind('releaseNewsSeen', () => releaseNews.markSeen());
  const transfers = new TeamPlanTransfer(db, cloudAccounts, teamMemberDevice, undefined, teamRemoteClient);
  bind('previewTeamTransfer', (input: Parameters<StudioAPI['previewTeamTransfer']>[0]) => transfers.preview(input));
  bind('confirmTeamTransfer', (input: Parameters<StudioAPI['confirmTeamTransfer']>[0]) => transfers.confirm(input));
  bind('transferContext', (projectId: string) => transfers.previewContext(projectId));
  bind('giveTransferContext', (input: Parameters<StudioAPI['giveTransferContext']>[0]) => transfers.giveContext(input));
  bind('pendingTeamTransfers', () => transfers.pending());
  bind('cancelTeamTransfer', (input: Parameters<StudioAPI['cancelTeamTransfer']>[0]) => transfers.cancel(input));
  bind('transferredProjects', () => transfers.backups());
  bind('projects', () => transfers.localProjects());
  bind('projectOrganization', () => db.projectOrganization());
  bind('createProjectGroup', (name: string) => db.createProjectGroup(name));
  bind('renameProjectGroup', (input: { groupId: string; name: string }) => db.renameProjectGroup(input));
  bind('deleteProjectGroup', (groupId: string) => db.deleteProjectGroup(groupId));
  bind('assignProjectGroup', (input: { projectId: string; groupId: string | null }) => db.assignProjectGroup(input));
  bind('setProjectSort', (sort: 'name' | 'newest') => db.setProjectSort(sort));
  bind('componentCatalog', (projectId: string) => scanProjectComponents(db.project(projectId).path));
  bind('componentRecommendations', (cardId: string) => componentRecommendations(db, cardId));
  bind('cardComponentChoiceState', (cardId: string) => cardComponentChoiceState(db, cardId));
  bind('projectComponentLibrary', (projectId: string) => projectComponentLibrary(db, projectId));
  bind('addCardComponentChoice', (input: Parameters<StudioAPI['addCardComponentChoice']>[0]) => addCardComponentChoice(db, input));
  bind('removeCardComponentChoice', (input: Parameters<StudioAPI['removeCardComponentChoice']>[0]) => removeCardComponentChoice(db, input));
  bind('addCardComponentVariant', (input: Parameters<StudioAPI['addCardComponentVariant']>[0]) => addCardComponentVariant(db, input));
  bind('removeCardComponentVariant', (input: Parameters<StudioAPI['removeCardComponentVariant']>[0]) => removeCardComponentVariant(db, input));
  bind('cardComponentVariantScreenshot', (input: Parameters<StudioAPI['cardComponentVariantScreenshot']>[0]) => cardComponentVariantScreenshot(db, input));
  bind('usageSessions', (input: Parameters<StudioAPI['usageSessions']>[0]) => db.usageSessions(input));
  bind('createProject', (input: { name: string; path: string }) => db.createProject(input));
  const chooseProjectFolder = async () => {
    if (!window || window.isDestroyed()) throw new Error('Das Projektfenster ist nicht verfügbar.');
    const choice = await dialog.showOpenDialog(window, { properties: ['openDirectory'] });
    return choice.canceled ? null : choice.filePaths[0] ?? null;
  };
  bind('chooseProjectFolder', chooseProjectFolder);
  bind('projectGitSetup', projectGitSetup(db, chooseProjectFolder));
  const copyFilters = [{ name: 'Branchloom · JSON', extensions: ['json'] }];
  bind('saveTeamPlanCopy', async (input: Parameters<StudioAPI['saveTeamPlanCopy']>[0]) => {
    const parent = window;
    if (!parent || parent.isDestroyed()) throw new Error('PLAN_COPY_FILE');
    const target = checkedSnapshotTarget(input);
    const session = await teamRemoteClient.checkoutSession(target.workspaceId).catch(() => { throw new Error('PLAN_COPY_ACCESS'); });
    if (session.memberId !== target.expectedMemberId || parent.isDestroyed()) throw new Error('PLAN_COPY_ACCESS');
    const choice = await dialog.showSaveDialog(parent, {
      filters: copyFilters, defaultPath: 'branchloom-' + new Date().toISOString().replace(/[:.]/g, '-') + '.json',
    });
    if (choice.canceled || !choice.filePath || parent.isDestroyed()) return null;
    const plan = await teamRemoteClient.teamPlanSnapshot(target, session).catch(error => {
      throw new Error(error instanceof Error && error.message === SNAPSHOT_TOO_LARGE ? 'PLAN_COPY_LIMIT' : 'PLAN_COPY_ACCESS');
    });
    if (parent.isDestroyed()) return null;
    try { return savePlanFile(choice.filePath, plan); }
    catch (error) {
      throw new Error((error as NodeJS.ErrnoException).code === 'EEXIST' ? 'PLAN_COPY_EXISTS' : 'PLAN_COPY_FILE');
    }
  });
  bind('openTeamPlanCopy', async () => {
    const parent = window;
    if (!parent || parent.isDestroyed()) throw new Error('PLAN_COPY_FILE');
    const choice = await dialog.showOpenDialog(parent, { properties: ['openFile'], filters: copyFilters });
    if (choice.canceled || !choice.filePaths[0] || parent.isDestroyed()) return null;
    try { return openPlanFile(choice.filePaths[0]); } catch { throw new Error('PLAN_COPY_FILE'); }
  });
  bind('exportProjectPackage', async (projectId: string) => {
    if (!window || window.isDestroyed()) throw new Error('Das Exportfenster ist nicht verfügbar.');
    const data = db.exportProjectPackage(projectId);
    const content = JSON.stringify(data, null, 2) + '\n';
    if (Buffer.byteLength(content, 'utf8') > PROJECT_PACKAGE_LIMIT) throw new Error('Projektpaket ist größer als 8 MiB.');
    const choice = await dialog.showSaveDialog(window, { title: 'Projektpaket speichern', defaultPath: 'branchloom-project.json', filters: [{ name: 'Branchloom Projektpaket', extensions: ['json'] }] });
    if (choice.canceled || !choice.filePath) return null;
    try { writeFileSync(choice.filePath, content, { encoding: 'utf8', flag: 'wx' }); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'EEXIST') throw new Error('Die Datei existiert bereits. Wähle einen neuen Dateinamen.');
      throw error;
    }
    return { file: choice.filePath, columns: data.columns.length, cards: data.cards.length, notes: data.notes.length, workflows: data.workflows.length };
  });
  bind('previewProjectPackage', async () => {
    if (!window || window.isDestroyed()) throw new Error('Das Importfenster ist nicht verfügbar.');
    previewedPackage = null;
    const choice = await dialog.showOpenDialog(window, { title: 'Projektpaket auswählen', properties: ['openFile'], filters: [{ name: 'Branchloom Projektpaket', extensions: ['json'] }] });
    if (choice.canceled || !choice.filePaths[0]) return null;
    const file = choice.filePaths[0];
    const { json, fingerprint } = packageContent(file);
    const data = parseProjectPackage(json);
    previewedPackage = { file, fingerprint };
    return { fingerprint, name: data.name, columns: data.columns.length, cards: data.cards.length, notes: data.notes.length,
      workflows: data.workflows.length, version: data.version, templates: data.templates.length, links: data.links.length };
  });
  bind('importProjectPackage', (input: { fingerprint: string; name: string; path: string }) => {
    if (!previewedPackage || input.fingerprint !== previewedPackage.fingerprint) throw new Error('Projektpaket erneut auswählen.');
    const { json, fingerprint } = packageContent(previewedPackage.file);
    if (fingerprint !== previewedPackage.fingerprint) throw new Error('Projektpaket wurde nach der Vorschau verändert. Bitte erneut auswählen.');
    const created = db.importProjectPackage({ name: input.name, path: input.path, json });
    previewedPackage = null;
    return created;
  });
  bind('snapshot', (projectId: string, held?: Record<string, string | null>) => db.db.transaction(() => {
    runEvents.release();
    const snapshot = db.snapshot(projectId, held);
    return { ...snapshot, sessions: markReviews(db.db, markStandstills(db.db, markClaudeTerminals(db.db, markLimitWaits(db.db, markPausedSessions(db.db, snapshot.sessions))))), workflows: markLimitedWorkflows(db.db, markWaitingWorkflows(db.db, reviewedWorkflows(db, projectId, snapshot.workflows))),
      cardWaits: cardWaits(db, projectId),
      ...(localProject(db, projectId) && { goals: projectGoals(db.db, projectId), splitParents: [...dividedCards(db.db, projectId).keys()] }),
      directLinks: directWorkflowLinks(db, projectId, true), manualIssues: workflowManualIssues(db, projectId),
      basisRestrictions: basisResumeRestrictions(db, snapshot.sessions) };
  })());
  bind('apiContractOverview', (projectId: string) => apiContractOverview(db, projectId));
  bind('previewApiContract', (input: Parameters<StudioAPI['previewApiContract']>[0]) => previewApiContract(db, input));
  bind('saveApiContract', async (input: Parameters<StudioAPI['saveApiContract']>[0]) => {
    const version = saveApiContract(db, input);
    await apiContractHttp!.stop(input.projectId);
    return version;
  });
  bind('bindCardApiContract', (input: Parameters<StudioAPI['bindCardApiContract']>[0]) => bindCardApiContract(db, input));
  bind('checkApiContractResponse', (input: Parameters<StudioAPI['checkApiContractResponse']>[0]) => checkApiContractResponse(db, input));
  bind('apiContractMockState', (projectId: string) => apiContractHttp!.state(projectId));
  bind('startApiContractMock', (input: Parameters<StudioAPI['startApiContractMock']>[0]) => apiContractHttp!.start(input));
  bind('stopApiContractMock', (projectId: string) => apiContractHttp!.stop(projectId));
  bind('checkApiContractEndpoint', (input: Parameters<StudioAPI['checkApiContractEndpoint']>[0]) => apiContractHttp!.check(input));
  bind('apiContractLiveChecks', (projectId: string) => apiContractHttp!.checks(projectId));
  bind('requirementConflictBoard', (projectId: string) => requirementConflictBoard(db, projectId));
  bind('addRequirementClaim', (input: Parameters<StudioAPI['addRequirementClaim']>[0]) => addRequirementClaim(db, input));
  bind('refreshRequirementClaim', (input: Parameters<StudioAPI['refreshRequirementClaim']>[0]) => refreshRequirementClaim(db, input));
  bind('removeRequirementClaim', (input: Parameters<StudioAPI['removeRequirementClaim']>[0]) => removeRequirementClaim(db, input));
  bind('resolveRequirementConflict', (input: Parameters<StudioAPI['resolveRequirementConflict']>[0]) => resolveRequirementConflict(db, input));
  bind('projectChangelog', (input: Parameters<StudioAPI['projectChangelog']>[0]) => projectChangelog(db, input.projectId, input.period, new Date(), input.scope ?? 'head', input.cardId));
  bind('setChangelogReversalIntent', (input: Parameters<StudioAPI['setChangelogReversalIntent']>[0]) => setChangelogReversalIntent(db, input));
  bind('listMilestones', (projectId: string) => listMilestones(db, projectId));
  bind('createMilestone', (input: Parameters<StudioAPI['createMilestone']>[0]) => createMilestone(db, input));
  bind('createMilestoneWithPreview', (input: Parameters<StudioAPI['createMilestoneWithPreview']>[0]) => createMilestoneWithPreview(db, input));
  bind('milestonePreviewImage', (input: Parameters<StudioAPI['milestonePreviewImage']>[0]) => milestonePreviewImage(db, input));
  bind('compareMilestone', (input: Parameters<StudioAPI['compareMilestone']>[0]) => compareMilestone(db, input));
  bind('checkoutMilestone', (input: Parameters<StudioAPI['checkoutMilestone']>[0]) => checkoutMilestone(db, input));
  bind('ideas', (projectId: string) => listIdeas(db, projectId));
  bind('previewIdeaMatches', (input: Parameters<StudioAPI['previewIdeaMatches']>[0]) => previewIdeaMatches(db, input));
  bind('linkIdeaMatch', (input: Parameters<StudioAPI['linkIdeaMatch']>[0]) => linkIdeaMatch(db, input));
  bind('unlinkIdeaMatch', (input: Parameters<StudioAPI['unlinkIdeaMatch']>[0]) => unlinkIdeaMatch(db, input));
  bind('splitIdea', (input: Parameters<StudioAPI['splitIdea']>[0]) => splitIdea(db, input));
  bind('ideaTransfer', (input: Parameters<StudioAPI['ideaTransfer']>[0]) => ideaTransfer(db, input));
  bind('orderIdea', (input: Parameters<StudioAPI['orderIdea']>[0]) => orderIdea(db, input));
  bind('undoIdeaSplit', (input: Parameters<StudioAPI['undoIdeaSplit']>[0]) => undoIdeaSplit(db, input));
  bind('saveIdea', (input: Parameters<StudioAPI['saveIdea']>[0]) => saveIdea(db, input));
  bind('brainstormIdeas', (input: Parameters<StudioAPI['brainstormIdeas']>[0]) => brainstormIdeas(db, input, teamRemoteClient));
  bind('shareBrainstormFeature', (input: Parameters<StudioAPI['shareBrainstormFeature']>[0]) => shareBrainstormFeature(teamRemoteClient, input));
  bind('discussIdea', (input: Parameters<StudioAPI['discussIdea']>[0]) => {
    if (smokeChatIdea) {
      if (input.turns.length !== 1 || input.turns[0]?.role !== 'user' ||
        input.turns[0].text !== 'Ich habe Idee X, adde die · BRANCHLOOM_CHAT_IDEA_SMOKE')
        throw new Error('Unexpected idea discussion in the synthetic smoke.');
      return discussIdea(db, input, async (invocation) => {
        const anchor = db.snapshot(input.projectId).cards.find((card) => card.title === 'Review setup flow');
        if (!anchor || !invocation.stdin?.includes(anchor.id))
          throw new Error('Synthetic idea executor did not receive the current canonical board card.');
        if (!invocation.args.includes('read-only') || !invocation.stdin?.includes('BRANCHLOOM_CHAT_IDEA_SMOKE'))
          throw new Error('Synthetic idea executor did not receive the bounded read-only request.');
        writeFileSync(join(smokeDataDirectory!, 'chat-idea-executor-called'), 'synthetic response');
        writeFileSync(invocation.outputPath, JSON.stringify({ reply: 'Welche Ansicht soll die Idee zuerst zeigen?',
          suggestedTitle: 'Idee X im Projektplan', suggestedBody: 'Planung für Idee X klären.',
          suggestedCategory: 'backlog', suggestedPlacement: { columnId: anchor.columnId, afterCardId: anchor.id } }));
      });
    }
    return discussIdea(db, input);
  });
  bind('previewIdeaSelection', (input: Parameters<StudioAPI['previewIdeaSelection']>[0]) => previewIdeaSelection(db, input));
  bind('discussIdeaSelection', (input: Parameters<StudioAPI['discussIdeaSelection']>[0]) => discussIdeaSelection(db, input));
  bind('previewIdeaSynthesis', (input: Parameters<StudioAPI['previewIdeaSynthesis']>[0]) => previewIdeaSynthesis(db, input));
  bind('saveIdeaSynthesis', (input: Parameters<StudioAPI['saveIdeaSynthesis']>[0]) => saveIdeaSynthesis(db, input));
  bind('previewIdeaCardConversion', (input: Parameters<StudioAPI['previewIdeaCardConversion']>[0]) => previewIdeaCardConversion(db, input));
  bind('convertIdeaToCard', (input: Parameters<StudioAPI['convertIdeaToCard']>[0]) => convertIdeaToCard(db, input));
  bind('teamIdeas', (input: Parameters<StudioAPI['teamIdeas']>[0]) => sharedIdeas(db, teamRemoteClient, input));
  bind('teamIdeaText', (input: Parameters<StudioAPI['teamIdeaText']>[0]) => teamRemoteClient.teamIdeaText(input));
  bind('orderTeamIdea', (input: Parameters<StudioAPI['orderTeamIdea']>[0]) => teamRemoteClient.orderTeamIdea(input));
  bind('splitTeamIdea', (input: Parameters<StudioAPI['splitTeamIdea']>[0]) => teamRemoteClient.splitTeamIdea(input));
  bind('undoTeamIdeaSplit', (input: Parameters<StudioAPI['undoTeamIdeaSplit']>[0]) => teamRemoteClient.undoTeamIdeaSplit(input));
  bind('teamTransfer', (input: Parameters<StudioAPI['teamTransfer']>[0]) => sharedTransfer(db, teamRemoteClient, input));
  bind('previewTeamTrelloIdeas', (input: Parameters<StudioAPI['previewTeamTrelloIdeas']>[0]) => previewTeamTrelloIdeas(teamRemoteClient, input, trello));
  bind('acceptTeamTrelloIdeas', (input: Parameters<StudioAPI['acceptTeamTrelloIdeas']>[0]) => acceptTeamTrelloIdeas(teamRemoteClient, input, trello));
  bind('previewTrelloIdeas', (input: Parameters<StudioAPI['previewTrelloIdeas']>[0]) => previewTrelloIdeas(db, input));
  bind('acceptTrelloIdeas', (input: Parameters<StudioAPI['acceptTrelloIdeas']>[0]) => acceptTrelloIdeas(db, input));
  bind('compareTrelloIdea', (input: Parameters<StudioAPI['compareTrelloIdea']>[0]) => compareTrelloIdea(db, input));
  bind('applyTrelloIdeaSource', (input: Parameters<StudioAPI['applyTrelloIdeaSource']>[0]) => applyTrelloIdeaSource(db, input));
  const steps = new WhiteboardHistory(db);
  bind('whiteboard', (projectId: string) => ({ ...whiteboardSnapshot(db, projectId), history: steps.state(projectId), hiddenCardIds: hiddenWhiteboardCards(db, projectId) }));
  bind('hideWhiteboardCards', (input: Parameters<StudioAPI['hideWhiteboardCards']>[0]) => hideWhiteboardCards(db, input));
  bind('suggestCardPlaces', (input: Parameters<StudioAPI['suggestCardPlaces']>[0]) => suggestCardPlaces(db, input));
  bind('stepWhiteboard', (input: Parameters<StudioAPI['stepWhiteboard']>[0]) => steps.step(input));
  bind('applyWhiteboardChanges', (input: Parameters<StudioAPI['applyWhiteboardChanges']>[0]) =>
    steps.record(input.projectId, () => applyWhiteboardChanges(db, input)));
  bind('whiteboardCardNodeLinks', (cardId: string) => whiteboardCardNodeLinks(db, cardId));
  bind('whiteboardFreeLines', (projectId: string) => whiteboardFreeLines(db, projectId));
  bind('createWhiteboardFreeLine', (input: Parameters<StudioAPI['createWhiteboardFreeLine']>[0]) => steps.record(input.projectId, () => createWhiteboardFreeLine(db, input)));
  bind('updateWhiteboardFreeLine', (input: Parameters<StudioAPI['updateWhiteboardFreeLine']>[0]) => steps.record(input.projectId, () => updateWhiteboardFreeLine(db, input)));
  bind('deleteWhiteboardFreeLine', (input: Parameters<StudioAPI['deleteWhiteboardFreeLine']>[0]) => steps.record(input.projectId, () => deleteWhiteboardFreeLine(db, input)));
  bind('discussWhiteboardSelection', (input: Parameters<StudioAPI['discussWhiteboardSelection']>[0]) => discussWhiteboardSelection(db, input));
  bind('discussWhiteboardLevel', (input: Parameters<StudioAPI['discussWhiteboardLevel']>[0]) => discussWhiteboardLevel(db, input));
  bind('discussTeamWhiteboardLevel', (input: Parameters<StudioAPI['discussTeamWhiteboardLevel']>[0]) => discussTeamWhiteboardLevel(teamRemoteClient, input, { store: db, whiteboardProfiles }));
  bind('themeTokens', (projectId: string) => scanThemeTokens(db, projectId));
  bind('previewThemeTokenEdit', (input: Parameters<StudioAPI['previewThemeTokenEdit']>[0]) => previewThemeTokenEdit(db, input));
  bind('applyThemeTokenEdit', (input: Parameters<StudioAPI['applyThemeTokenEdit']>[0]) => applyThemeTokenEdit(db, input));
  bind('whiteboardImpact', (input: Parameters<StudioAPI['whiteboardImpact']>[0]) => analyzeWhiteboardImpact(db, input));
  bind('createCardFromWhiteboardImpact', (input: Parameters<StudioAPI['createCardFromWhiteboardImpact']>[0]) => steps.settle(input.projectId, () => createCardFromWhiteboardImpact(db, input)));
  bind('previewRepoMap', (projectId: string) => previewRepoMap(db, projectId));
  bind('acceptRepoMap', (input: Parameters<StudioAPI['acceptRepoMap']>[0]) => steps.record(input.projectId, () => acceptRepoMap(db, input)));
  bind('syncWhiteboardCards', (input: Parameters<StudioAPI['syncWhiteboardCards']>[0]) => steps.record(input.projectId, () => syncWhiteboardCards(db, input)));
  bind('createWhiteboardNode', (input: Parameters<StudioAPI['createWhiteboardNode']>[0]) => steps.record(input.projectId, () => createWhiteboardNode(db, input)));
  const chooseWhiteboardPng = async (): Promise<{ png: Buffer; title: string } | null> => {
    if (!window || window.isDestroyed()) throw new Error('The image picker is not available.');
    const choice = await dialog.showOpenDialog(window, { title: 'Bild für das Whiteboard auswählen', properties: ['openFile'],
      filters: [{ name: 'PNG image', extensions: ['png'] }] });
    if (choice.canceled || !choice.filePaths[0]) return null;
    const path = choice.filePaths[0];
    const info = lstatSync(path);
    if (!info.isFile() || info.size < 33 || info.size > MAX_WHITEBOARD_IMAGE_SOURCE_BYTES)
      throw new Error('Choose a regular PNG file no larger than 4 MiB.');
    // Read through a bounded descriptor: the file may change between the dialog and this check.
    const descriptor = openSync(path, 'r');
    let bytes: Buffer;
    try {
      const current = fstatSync(descriptor);
      if (!current.isFile() || current.size < 33 || current.size > MAX_WHITEBOARD_IMAGE_SOURCE_BYTES)
        throw new Error('Choose a regular PNG file no larger than 4 MiB.');
      bytes = Buffer.alloc(current.size);
      for (let offset = 0; offset < bytes.length;) {
        const read = readSync(descriptor, bytes, offset, bytes.length - offset, offset);
        if (read < 1) throw new Error('The selected PNG changed while it was being read.');
        offset += read;
      }
    } finally { closeSync(descriptor); }
    return { png: boundedPng(bytes), title: basename(path).replace(/\.png$/i, '').replace(/\s+/g, ' ').trim().slice(0, 120) || 'Bild' };
  };
  bind('chooseWhiteboardImage', async (input: Parameters<StudioAPI['chooseWhiteboardImage']>[0]) => {
    db.project(input.projectId);
    const picked = input.transferredPng === undefined ? await chooseWhiteboardPng()
      : { png: boundedPng(transferredWhiteboardBytes(db, input.projectId, input.transferredPng)), title: 'Bild' };
    return picked ? steps.record(input.projectId, () => createWhiteboardImage(db, { ...input, ...picked })) : null;
  });
  bind('whiteboardImage', (input: Parameters<StudioAPI['whiteboardImage']>[0]) => whiteboardImageDataUrl(db, input));
  bind('replaceWhiteboardImage', async (input: Parameters<StudioAPI['replaceWhiteboardImage']>[0]) => {
    whiteboardImageDataUrl(db, input);
    const picked = await chooseWhiteboardPng();
    return picked ? steps.record(input.projectId, () => replaceWhiteboardImage(db, { ...input, png: picked.png }), [input.nodeId]) : null;
  });
  bind('updateWhiteboardNode', (input: Parameters<StudioAPI['updateWhiteboardNode']>[0]) => steps.record(input.projectId, () => updateWhiteboardNode(db, input)));
  bind('acceptWhiteboardNodeDraft', (input: Parameters<StudioAPI['acceptWhiteboardNodeDraft']>[0]) => steps.record(input.projectId, () => acceptWhiteboardNodeDraft(db, input)));
  bind('previewWhiteboardTaskPromotion', (input: Parameters<StudioAPI['previewWhiteboardTaskPromotion']>[0]) => previewWhiteboardTaskPromotion(db, input));
  bind('promoteWhiteboardNodeToCard', (input: Parameters<StudioAPI['promoteWhiteboardNodeToCard']>[0]) => steps.settle(input.projectId, () => promoteWhiteboardNodeToCard(db, input)));
  bind('openWhiteboardMaterialUrl', (input: Parameters<StudioAPI['openWhiteboardMaterialUrl']>[0]) => shell.openExternal(whiteboardMaterialUrl(db, input)));
  bind('createWhiteboardSection', (input: Parameters<StudioAPI['createWhiteboardSection']>[0]) => steps.record(input.projectId, () => createWhiteboardSection(db, input)));
  bind('updateWhiteboardSection', (input: Parameters<StudioAPI['updateWhiteboardSection']>[0]) => steps.record(input.projectId, () => updateWhiteboardSection(db, input)));
  bind('deleteWhiteboardSection', (input: Parameters<StudioAPI['deleteWhiteboardSection']>[0]) => steps.record(input.projectId, () => deleteWhiteboardSection(db, input)));
  bind('deleteWhiteboardNode', (input: Parameters<StudioAPI['deleteWhiteboardNode']>[0]) => steps.record(input.projectId, () => deleteWhiteboardNode(db, input), [input.id]));
  bind('moveWhiteboardItems', (input: Parameters<StudioAPI['moveWhiteboardItems']>[0]) => steps.record(input.projectId, () => moveWhiteboardItems(db, input)));
  bind('createWhiteboardEdge', (input: Parameters<StudioAPI['createWhiteboardEdge']>[0]) => steps.record(input.projectId, () => createWhiteboardEdge(db, input)));
  bind('acceptWhiteboardEdgeDraft', (input: Parameters<StudioAPI['acceptWhiteboardEdgeDraft']>[0]) => steps.record(input.projectId, () => acceptWhiteboardEdgeDraft(db, input)));
  bind('previewWhiteboardEdgeDependency', (input: Parameters<StudioAPI['previewWhiteboardEdgeDependency']>[0]) => previewWhiteboardEdgeDependency(db, input));
  bind('confirmWhiteboardEdgeDependency', (input: Parameters<StudioAPI['confirmWhiteboardEdgeDependency']>[0]) => {
    const saved = steps.settle(input.projectId, () => confirmWhiteboardEdgeDependency(db, input));
    queueEngine.onBoardChanged(saved.projectId);
    return saved;
  });
  bind('updateWhiteboardEdge', (input: Parameters<StudioAPI['updateWhiteboardEdge']>[0]) => steps.record(input.projectId, () => updateWhiteboardEdge(db, input)));
  bind('createCardFromWhiteboardEdge', (input: Parameters<StudioAPI['createCardFromWhiteboardEdge']>[0]) => steps.settle(input.projectId, () => createCardFromWhiteboardEdge(db, input)));
  bind('deleteWhiteboardEdge', (input: Parameters<StudioAPI['deleteWhiteboardEdge']>[0]) => {
    steps.record(input.projectId, () => deleteWhiteboardEdge(db, input));
    queueEngine.onBoardChanged(input.projectId);
  });
  bind('createColumn', (input: Parameters<StudioAPI['createColumn']>[0]) => db.createColumn(input));
  bind('updateColumn', (input: Parameters<StudioAPI['updateColumn']>[0]) => db.updateColumn(input));
  bind('reorderColumn', (input: Parameters<StudioAPI['reorderColumn']>[0]) => db.reorderColumn(input));
  bind('applyColumnPlan', (input: Parameters<StudioAPI['applyColumnPlan']>[0]) => db.applyColumnPlan(input));
  bind('saveProjectLabel', (input: Parameters<StudioAPI['saveProjectLabel']>[0]) => db.saveProjectLabel(input));
  bind('deleteProjectLabel', (input: Parameters<StudioAPI['deleteProjectLabel']>[0]) => db.deleteProjectLabel(input));
  bind('deleteColumn', (id: string) => db.deleteColumn(id));
  bind('createCard', (input: Parameters<StudioAPI['createCard']>[0]) => {
    const card = cardFiles.createCard(input);
    queueEngine.onBoardChanged(card.projectId);
    return card;
  });
  bind('stageCardFile', (input: { path: string } | { image: Uint8Array }) =>
    'path' in input ? cardFiles.stage(input.path) : cardFiles.stageImage(input.image));
  bind('releaseCardFiles', (ids: string[]) => cardFiles.release(ids));
  bind('designTaskCandidate', (input: Parameters<StudioAPI['designTaskCandidate']>[0]) => designTaskCandidate(db, input));
  bind('createCardFromDesignRequest', (input: Parameters<StudioAPI['createCardFromDesignRequest']>[0]) => createCardFromDesignRequest(db, input));
  bind('updateCard', (input: Parameters<StudioAPI['updateCard']>[0]) => db.updateCard(input));
  bind('setCardCompleted', (input: Parameters<StudioAPI['setCardCompleted']>[0]) => db.setCardCompleted(input));
  bind('cardScheduleEvents', (cardId: string) => db.cardScheduleEvents(cardId));
  bind('taskRevisionHistory', (input: Parameters<StudioAPI['taskRevisionHistory']>[0]) => taskRevisionHistory(db, input));
  bind('cardConversation', (input: Parameters<StudioAPI['cardConversation']>[0]) => cardConversation(db, runner, input));
  bind('createConversationCard', (input: Parameters<StudioAPI['createConversationCard']>[0]) => createConversationCard(db, input));
  bind('sendCardMessage', async (input: Parameters<StudioAPI['sendCardMessage']>[0]) => {
    await askStudio(input.cardId);
    if (!runner) throw new Error('Agent runner is unavailable');
    return sendCardMessage(db, runner, input);
  });
  bind('takeBackCardMessage', (input: Parameters<StudioAPI['takeBackCardMessage']>[0]) => takeBackCardMessage(db, runner, input));
  bind('previewTaskRevisionCleanup', (input: Parameters<StudioAPI['previewTaskRevisionCleanup']>[0]) => previewTaskRevisionCleanup(db, input));
  bind('confirmTaskRevision', (input: Parameters<StudioAPI['confirmTaskRevision']>[0]) => confirmTaskRevision(db, input));
  bind('submitTaskRevision', (input: Parameters<StudioAPI['submitTaskRevision']>[0]) => {
    if (!runner) throw new Error('Agent runner is unavailable');
    return submitTaskRevision(db, runner, input);
  });
  bind('agentCardMetadataEnabled', (projectId: string) => agentCardMetadataEnabled(db, projectId));
  bind('agentCardMetadataAvailable', () => agentCardMetadataBridge?.available === true);
  bind('setAgentCardMetadataEnabled', (input: Parameters<StudioAPI['setAgentCardMetadataEnabled']>[0]) => {
    const enabled = setAgentCardMetadataEnabled(db, input);
    if (!enabled) agentCardMetadataBridge?.revokeProject(input.projectId);
    return enabled;
  });
  bind('agentCardMetadataAudit', (projectId: string) => agentCardMetadataAudit(db, projectId));
  bind('agentBrowserPolicy', (projectId: string) => agentBrowserPolicy(db, projectId));
  bind('agentBrowserSteps', (cardId: string) => agentBrowserSteps(db, cardId));
  bind('projectCodexWorkflowAccess', (projectId: string) => projectCodexWorkflowAccess(db, projectId));
  bind('setProjectCodexWorkflowAccess', (input: Parameters<StudioAPI['setProjectCodexWorkflowAccess']>[0]) => setProjectCodexWorkflowAccess(db, input));
  bind('claudeCommands', (projectId: string) => claudeCommands(db.db, projectId));
  bind('setClaudeCommands', (input: Parameters<StudioAPI['setClaudeCommands']>[0]) => {
    const saved = setClaudeCommands(db.db, input);
    setupChanged();
    return saved;
  });
  bind('projectStudio', async ({ projectId, look }: Parameters<StudioAPI['projectStudio']>[0]) => {
    if (look === true) await robloxStudio.look();
    return robloxStudio.project(projectId);
  });
  bind('setProjectStudio', (input: Parameters<StudioAPI['setProjectStudio']>[0]) => {
    if (input?.shared && input.place && !robloxStudio.project(input.projectId).open
      .some(choice => choice.saved && choice.key.startsWith('file:') && choice.key === input.place?.key && choice.name === input.place.name))
      throw new Error('Wähle die offene Entwicklungskopie dieses Projekts in Roblox Studio aus.');
    setProjectStudio(db.db, input);
    studioImportsChanged();
    // Whoever takes the game out again does not want to hear about it.
    if (!input.place) settleSetupHint(db.db, { projectId: input.projectId, kind: 'studio', how: 'dismissed' });
    setupChanged();
    // Cards that waited for the other game, or for Studio at all, may start now.
    placeFree();
    return robloxStudio.project(input.projectId);
  });
  bind('cardStudio', (input: Parameters<StudioAPI['cardStudio']>[0]) => cardStudio(db.db, input));
  bind('setCardStudio', (input: Parameters<StudioAPI['setCardStudio']>[0]) => {
    const saved = setCardStudio(db.db, input);
    placeFree();
    return saved;
  });
  bind('agentBrowserAvailable', () => agentBrowserBridge?.available === true);
  bind('agentPreviewLaunch', ({ cardId, agentId }: Parameters<StudioAPI['agentPreviewLaunch']>[0]) =>
    agentBrowserBridge?.reviewPreview(cardId, agentId) ?? null);
  bind('agentPreviewCommand', (input: Parameters<StudioAPI['agentPreviewCommand']>[0]) => previewControls.user(input));
  bind('agentPreviewImage', async (input: Parameters<StudioAPI['agentPreviewImage']>[0]) =>
    'data:image/png;base64,' + (await previewControls.image(input)).toString('base64'));
  bind('setAgentBrowserPolicy', (input: Parameters<StudioAPI['setAgentBrowserPolicy']>[0]) => {
    const policy = setAgentBrowserPolicy(db, input);
    agentBrowserBridge?.revokeProject(input.projectId);
    return policy;
  });
  bind('devEnvironmentProfile', (projectId: string) => devEnvironmentProfile(db, projectId));
  bind('saveDevEnvironmentProfile', (input: Parameters<StudioAPI['saveDevEnvironmentProfile']>[0]) => saveDevEnvironmentProfile(db, input));
  bind('devEnvironmentAudit', (input: Parameters<StudioAPI['devEnvironmentAudit']>[0]) => devEnvironmentAudit(db, input.projectId, input.cardId));
  bind('inspectDevEnvironment', (input: Parameters<StudioAPI['inspectDevEnvironment']>[0]) => devGuide.inspect(input));
  bind('adviseDevEnvironment', (input: Parameters<StudioAPI['adviseDevEnvironment']>[0]) => devGuide.advise(input));
  bind('applyGuidedDevEnvironment', (input: Parameters<StudioAPI['applyGuidedDevEnvironment']>[0]) => devGuide.apply(input));
  bind('cardDevEnvironment', (cardId: string) => devEnvironmentRunner?.card(cardId) ?? null);
  bind('verifyCardDevEnvironment', (input: Parameters<StudioAPI['verifyCardDevEnvironment']>[0]) =>
    devRunner.readyPreview(input.cardId, input.expectedRunId));
  bind('cardPage', (cardId: string) => pages.state(cardId));
  bind('openCardPage', (input: Parameters<StudioAPI['openCardPage']>[0]) => pages.open(input));
  bind('markCardPage', (input: Parameters<StudioAPI['markCardPage']>[0]) => {
    if (!browser) throw new Error('Die Webvorschau ist nicht verfügbar.');
    return markCardPage({ card: id => teamCardOf(id) ?? db.card(id), worktree: id => db.cardWorktree(id)?.path ?? null, run: id => teamCardOf(id) ? null : devRunner.card(id), point: id => qaGitPoint(db, db.card(id)), browser }, input);
  });
  bind('cancelPageMark', () => browser?.cancelMark());
  const pageWindows = new PageWindows({ browser: () => browser, pages });
  bind('cardPageWindow', (input: Parameters<StudioAPI['cardPageWindow']>[0]) => pageWindows.run(input));
  bind('setProjectStartPage', (input: Parameters<StudioAPI['setProjectStartPage']>[0]) => pages.setHome(input));
  bind('openCardPreview', (input: Parameters<StudioAPI['openCardPreview']>[0]) => openCardPreview(db, devRunner, browser, input));
  bind('startCardDevEnvironment', async (input: Parameters<StudioAPI['startCardDevEnvironment']>[0]) => {
    const run = await startApprovedDevEnvironment(db, devRunner, input);
    if (run) devAccountBrowser?.closeCard(input.cardId);
    return run;
  });
  bind('stopCardDevEnvironment', (runId: string) => {
    const run = devEnvironmentRunner?.stop(runId);
    if (run) {
      previewControls.stopPreview(run.id);
      devAccountBrowser?.closeCard(run.cardId);
    }
    return run;
  });
  bind('devAccountOverview', (input: Parameters<StudioAPI['devAccountOverview']>[0]) => devAccountOverview(db, input));
  bind('createDevAccount', (input: Parameters<StudioAPI['createDevAccount']>[0]) => createDevAccount(db, input));
  bind('assignDevAccount', (input: Parameters<StudioAPI['assignDevAccount']>[0]) => {
    const result = assignDevAccount(db, input);
    devAccountBrowser?.closeCard(input.cardId);
    return result;
  });
  bind('openDevAccount', (cardId: string) => devAccountBrowser?.open(cardId));
  bind('probeDevAccount', (cardId: string) => devAccountBrowser?.probe(cardId));
  bind('devAccountSavedLoginStatus', (cardId: string) => devAccountBrowser?.savedLoginStatus(cardId));
  bind('saveDevAccountLogin', (cardId: string) => devAccountBrowser?.saveLogin(cardId));
  bind('devAccountSeedConfig', (cardId: string) => devAccountBrowser?.seedConfig(cardId));
  bind('saveDevAccountSeedConfig', (input: Parameters<StudioAPI['saveDevAccountSeedConfig']>[0]) => devAccountBrowser?.saveSeedConfig(input));
  bind('lastDevAccountSeedAttempt', (input: Parameters<StudioAPI['lastDevAccountSeedAttempt']>[0]) => devAccountBrowser?.lastSeedAttempt(input.cardId, input.targetId));
  bind('checkDevAccountSeed', (input: Parameters<StudioAPI['checkDevAccountSeed']>[0]) => devAccountBrowser?.checkSeed(input.cardId, input.targetId));
  bind('createDevAccountSeed', (input: Parameters<StudioAPI['createDevAccountSeed']>[0]) => devAccountBrowser?.createSeed(input.cardId, input.targetId, input.checkId));
  bind('forgetDevAccountSession', async (input: Parameters<StudioAPI['forgetDevAccountSession']>[0]) => {
    devAccountForProject(db, input.projectId, input.accountId);
    await devAccountBrowser?.forget(input.accountId);
  });
  bind('cardSplitLinks', (cardId: string) => cardSplitLinks(db, cardId));
  bind('previewCardSplit', (input: Parameters<StudioAPI['previewCardSplit']>[0]) => previewCardSplit(db, input));
  bind('createCardSplit', (input: Parameters<StudioAPI['createCardSplit']>[0]) => createCardSplit(db, input));
  bind('cardCriteria', (cardId: string) => cardCriteria(db, cardId));
  bind('criteriaOverview', (input: Parameters<StudioAPI['criteriaOverview']>[0]) => criteriaOverview(db, input));
  bind('proposeCriteria', (input: Parameters<StudioAPI['proposeCriteria']>[0]) => {
    requireProjectRecipient(db, input.recipientKey);
    return proposeCriteria(db, input);
  });
  bind('acceptCriteria', (input: Parameters<StudioAPI['acceptCriteria']>[0]) => acceptCriteria(db, input));
  bind('dismissCriteria', (input: Parameters<StudioAPI['dismissCriteria']>[0]) => dismissCriteria(db, input));
  bind('projectCheck', (input: Parameters<StudioAPI['projectCheck']>[0]) => projectChecks.request(input));
  bind('managerWatch', (projectId: string) => managerWatch.overview(projectId));
  bind('saveManagerWatch', (input: Parameters<StudioAPI['saveManagerWatch']>[0]) => managerWatch.save(input));
  bind('stopManagerWatch', (projectId: string) => managerWatch.stop(projectId));
  bind('lookManagerWatch', (input: Parameters<StudioAPI['lookManagerWatch']>[0]) => { void managerWatch.look(input); return managerWatch.overview(input.projectId); });
  bind('startManagerCard', async (cardId: string) => { await askStudio(cardId); managerWatch.startCard(cardId); });
  bind('readManagerWatch', (input: Parameters<StudioAPI['readManagerWatch']>[0]) => managerWatch.read(input));
  bind('cardWatchCheck', (cardId: string) => cardWatchCheck(db, cardId));
  bind('cardProof', (cardId: string) => cardProof(db, cardId));
  bind('createCardCriterion', (input: Parameters<StudioAPI['createCardCriterion']>[0]) => createCardCriterion(db, input));
  bind('updateCardCriterion', (input: Parameters<StudioAPI['updateCardCriterion']>[0]) => updateCardCriterion(db, input));
  bind('deleteCardCriterion', (input: Parameters<StudioAPI['deleteCardCriterion']>[0]) => deleteCardCriterion(db, input));
  bind('linkCardCriterionEvidence', (input: Parameters<StudioAPI['linkCardCriterionEvidence']>[0]) => linkCardCriterionEvidence(db, input));
  bind('unlinkCardCriterionEvidence', (input: Parameters<StudioAPI['unlinkCardCriterionEvidence']>[0]) => unlinkCardCriterionEvidence(db, input));
  bind('setCardArchived', async (input: Parameters<StudioAPI['setCardArchived']>[0]) => {
    if (input.expected?.team) {
      const owner = await teamLocalService!.hostedProjectOwner(input.expected.projectId);
      if (owner?.workspaceId !== input.expected.team.workspaceId) throw Error('Teamzugriff nicht mehr bestätigt.');
    }
    const card = db.setCardArchived(input);
    queueEngine.onBoardChanged(card.projectId);
    return card;
  });
  bind('previewCardDeletion', (id: string) => db.previewCardDeletion(id));
  bind('deleteCard', (id: string) => db.deleteCard(id));
  bind('localCardTrashCount', (projectId: string) => localTrashCount(db.db, db.project(projectId).id));
  bind('localCardTrashEffects', (input: Parameters<StudioAPI['localCardTrashEffects']>[0]) => localTrashEffects(db, input));
  bind('localCardTrash', (input: Parameters<StudioAPI['localCardTrash']>[0]) => {
    const result = localCardTrash(db, input);
    if (input.action !== 'list') queueEngine.onBoardChanged(result.projectId);
    if (input.action === 'purge') { cardFiles.sweep(0); sweepCardPictures(db); }
    return result;
  });
  bind('teamCardReferences', ({ request, ...scope }: Parameters<StudioAPI['teamCardReferences']>[0]) =>
    teamRemoteClient.cardReferences({ ...scope, projectId: request?.projectId }, request));
  bind('cardKnowledge', ({ request, team }: Parameters<StudioAPI['cardKnowledge']>[0]) => team
    ? teamRemoteClient.cardKnowledge({ ...team, projectId: request?.projectId }, request) : localCardKnowledge(db, request));
  bind('teamRunKnowledge', ({ request, ...scope }: Parameters<StudioAPI['teamRunKnowledge']>[0]) =>
    teamRemoteClient.runKnowledge({ ...scope, projectId: request?.projectId }, request));
  bind('localCardReferences', (input: Parameters<StudioAPI['localCardReferences']>[0]) => {
    const result = localCardReferences(db, input);
    if (input.action === 'convert' || input.action === 'restore') queueEngine.onBoardChanged(result.projectId);
    return result;
  });
  bind('copyCardId', async (input: { projectId: string; cardId: string }) => {
    const card = db.card(input.cardId);
    if (card.projectId !== input.projectId) throw new Error('Die Karte gehört nicht zum gewählten Projekt.');
    await clipboard.writeText(card.id);
    if (await clipboard.readText() !== card.id) throw new Error('Karten-ID konnte nicht kopiert werden.');
  });
  bind('cardAttachments', (cardId: string) => db.cardAttachments(cardId));
  bind('chooseCardAttachments', async (cardId: string) => {
    if (db.card(cardId).archivedAt) throw new Error('Archivierte Karte zuerst wiederherstellen.');
    if (!window || window.isDestroyed()) throw new Error('Das Dateifenster ist nicht verfügbar.');
    const choice = await dialog.showOpenDialog(window, { title: 'Dateien mit Karte verknüpfen', properties: ['openFile', 'multiSelections'] });
    return choice.canceled || !choice.filePaths.length ? null : db.addCardAttachments(cardId, choice.filePaths);
  });
  bind('openCardAttachment', async (input: { cardId: string; attachmentId: string }) => {
    const path = db.attachmentPathForCard(input);
    const error = await shell.openPath(path);
    if (error) throw new Error(`Datei konnte nicht geöffnet werden: ${error}`);
  });
  bind('removeCardAttachment', (input: { cardId: string; attachmentId: string }) => cardFiles.removeAttachment(input));
  bind('cardContextReferences', (cardId: string) => cardContextReferences(db, cardId));
  bind('cardContextCandidateFromAttachment', (input: Parameters<StudioAPI['cardContextCandidateFromAttachment']>[0]) => cardContextCandidateFromAttachment(db, input));
  bind('cardContextCandidateFromWhiteboardNode', (input: Parameters<StudioAPI['cardContextCandidateFromWhiteboardNode']>[0]) => cardContextCandidateFromWhiteboardNode(db, input));
  bind('addCardContextReferenceFromWhiteboardNode', (input: Parameters<StudioAPI['addCardContextReferenceFromWhiteboardNode']>[0]) => addCardContextReferenceFromWhiteboardNode(db, input));
  bind('cardContextCandidateFromDesignSelection', (input: Parameters<StudioAPI['cardContextCandidateFromDesignSelection']>[0]) => cardContextCandidateFromDesignSelection(db, input));
  bind('addCardContextReferenceFromDesignSelection', (input: Parameters<StudioAPI['addCardContextReferenceFromDesignSelection']>[0]) => addCardContextReferenceFromDesignSelection(db, input));
  bind('addCardContextReference', (input: Parameters<StudioAPI['addCardContextReference']>[0]) => addCardContextReference(db, input));
  bind('previewCardContextReference', (input: Parameters<StudioAPI['previewCardContextReference']>[0]) => previewCardContextReference(db, input));
  bind('removeCardContextReference', (input: Parameters<StudioAPI['removeCardContextReference']>[0]) => removeCardContextReference(db, input));
  bind('moveCard', async (input: Parameters<StudioAPI['moveCard']>[0]) => {
    const column = db.column(input.columnId);
    if (agentForEntry(db, input.id, column)) await askStudio(input.id);
    const before = db.card(input.id);
    const autoAgentId = agentForEntry(db, before.id, column);
    const useWorktree = Boolean(autoAgentId) && startsInOwnFolder(db, before.id);
    if (autoAgentId) {
      checkPlanCardInputs(db, before.id, useWorktree);
      assertPredecessorCode(db, before.id, useWorktree);
    }
    const moved = db.moveCard(input);
    if (autoAgentId) {
      try { runner?.start({ cardId: moved.id, agentId: autoAgentId, useWorktree, ...ownWay(autoAgentId) }); }
      catch (error) {
        // A failed launch must not make the board look as though an agent ran.
        db.moveCard({ id: moved.id, columnId: before.columnId, approval: { cardUpdatedAt: db.card(moved.id).updatedAt, sessionId: db.latestSession(moved.id)?.id ?? null } });
        throw error;
      }
    }
    queueEngine.onBoardChanged(moved.projectId);
    return moved;
  });
  bind('setCardAgentChoice', (input: Parameters<StudioAPI['setCardAgentChoice']>[0]) => teamLocalService!.setCardAgent(input));
  bind('bulkUpdateCards', (input: Parameters<StudioAPI['bulkUpdateCards']>[0]) => db.bulkUpdateCards(input));
  bind('reorderCard', (input: Parameters<StudioAPI['reorderCard']>[0]) => db.reorderCard(input));
  bind('agents', () => keptAgents(db.agents()));
  const locateAgents = passiveAgentLookup(() => keptAgents(db.agents()));
  bind('locateAgents', locateAgents);
  bind('detectAgents', (input: Parameters<StudioAPI['detectAgents']>[0]) => {
    locateAgents.clear();
    return detectAgents(keptAgents(db.agents()), process.env, input);
  });
  const programAction = agentProgramActions({
    profile: id => db.agent(id),
    guide: url => shell.openExternal(url),
    confirm: async options => {
      const parent = window;
      if (!parent || parent.isDestroyed()) return false;
      const { response } = await dialog.showMessageBox(parent, options);
      return response === 1 && parent === window && !parent.isDestroyed();
    },
  });
  bind('agentProgramAction', programAction);
  const setupHints = new SetupHints(db, {
    studioInstalled: () => typeof studioProgram() === 'object',
    signedIn: async () => {
      const profile = db.agents().find(agent => agent.enabled && agent.kind === 'claude');
      return !!profile && await programAction({ action: 'loginStatus', kind: 'claude', profileId: profile.id }) === 'signedIn';
    },
    team: scope => teamSetupFacts(scope, teamRemoteClient, input => agentSetup.read(input)),
  });
  deviceManager.missingSettings = scope => setupHints.missing(scope);
  bind('robloxProject', (projectId: string) => setupHints.robloxProject(projectId));
  bind('setupHints', (scope: Parameters<StudioAPI['setupHints']>[0]) => setupHints.open(scope));
  bind('settleSetupHint', (input: Parameters<StudioAPI['settleSetupHint']>[0]) => { settleSetupHint(db.db, input); setupChanged(); });
  bind('chooseAgentProgram', async () => {
    const parent = window;
    if (!parent || parent.isDestroyed()) return null;
    const selection = await dialog.showOpenDialog(parent, {
      properties: ['openFile'],
      filters: process.platform === 'win32' ? [{ name: 'CLI', extensions: ['exe', 'cmd'] }] : [],
    });
    if (selection.canceled || !selection.filePaths[0] || parent !== window || parent.isDestroyed()) return null;
    return checkedProgramPath(selection.filePaths[0]);
  });
  bind('agentCapabilityEvidence', () => db.agentCapabilityEvidence());
  bind('sessionRecovery', (sessionId: string) => recoveryMonitor?.state(sessionId));
  bind('directReviewRoute', (projectId: string) => directReviewRoute(db, projectId));
  bind('setDirectReviewRoute', (input: Parameters<StudioAPI['setDirectReviewRoute']>[0]) => setDirectReviewRoute(db, input));
  bind('markDirectSessionForReview', (input: Parameters<StudioAPI['markDirectSessionForReview']>[0]) => markDirectSessionForReview(db, input));
  bind('cardRunGate', (cardId: string) => ({ ...cardRunGate(db, cardId), startWaits: waitingStart(db, cardId) }));
  bind('setProjectRunCapacity', (input: Parameters<StudioAPI['setProjectRunCapacity']>[0]) => {
    const capacity = setProjectRunCapacity(db, input);
    queueEngine.resumeWaiting();
    // A running queue takes the new number at once. Fewer places never stop a card.
    queueEngine.onBoardChanged(input.projectId);
    return capacity;
  });
  bind('deviceRuns', () => deviceRunOverviewBeside(db));
  bind('setDeviceRunLimit', (input: Parameters<StudioAPI['setDeviceRunLimit']>[0]) => {
    setDeviceRunLimit(db.db, input?.limit);
    queueEngine.resumeWaiting();
    return deviceRunOverviewBeside(db);
  });
  bind('setAnswerPauseMinutes', (input: Parameters<StudioAPI['setAnswerPauseMinutes']>[0]) => {
    setAnswerPauseMinutes(db.db, input?.minutes);
    return deviceRunOverviewBeside(db);
  });
  bind('linkWorkflowCards', (input: Parameters<StudioAPI['linkWorkflowCards']>[0]) => linkWorkflowCards(db, input));
  bind('setCardRunDependencies', (input: Parameters<StudioAPI['setCardRunDependencies']>[0]) => {
    const gate = setCardRunDependencies(db, input);
    queueEngine.onBoardChanged(gate.projectId);
    return gate;
  });
  bind('changeCardWait', (input: Parameters<StudioAPI['changeCardWait']>[0]) => {
    const gate = changeCardWait(db, input);
    queueEngine.onBoardChanged(gate.projectId);
    return gate;
  });
  bind('releaseCardWaits', async (input: Parameters<StudioAPI['releaseCardWaits']>[0]) => {
    const released = await teamLocalService!.releaseCardWaits(input);
    queueEngine.onBoardChanged(released.projectId);
    return released;
  });
  bind('approveCardDependency', (input: Parameters<StudioAPI['approveCardDependency']>[0]) => {
    const gate = approveCardDependency(db, input);
    queueEngine.onBoardChanged(gate.projectId);
    return gate;
  });
  const cancelReviewer = (id: string) => { for (const reviews of [specialists, visualChecks, designReviews, teamRunReviews, deviceManager]) reviews.cancelReviewer(id); };
  bind('saveAgent', (input: Omit<AgentPreset, 'id'> & { id?: string }) => {
    const saved = db.saveAgent(input);
    if (input.id) cancelReviewer(input.id);
    return saved;
  });
  bind('removeAgent', (input: Parameters<StudioAPI['removeAgent']>[0]) => {
    const result = removeAgent(db, input.id);
    if (result.removed) cancelReviewer(input.id);
    return result;
  });
  bind('restoreAgent', (input: Parameters<StudioAPI['restoreAgent']>[0]) => restoreAgent(db, input.id));
  bind('previewCardMemory', (input: Parameters<StudioAPI['previewCardMemory']>[0]) => previewCardMemoryForCheckout(db, input));
  bind('previewCardStart', async ({ cardId, agentId, prompt, mode, useWorktree, memory, expectedStudioKey, previewApproval, leaveOut }: Parameters<StudioAPI['previewCardStart']>[0]) => {
    const memoryGit = memory === undefined ? undefined : await inspectSelectedCardMemory(db, cardId, useWorktree === true, memory);
    return runner?.previewStart({ cardId, agentId, prompt, mode, useWorktree, memory, memoryGit, expectedStudioKey, previewApproval, leaveOut, directCardStart: true });
  });
  const startCard = async (input: Parameters<StudioAPI['startSession']>[0], guard: ReturnType<typeof requestedStart>) => {
    const { cardId, agentId, model, effort, prompt, mode, useWorktree, memory, expectedStudioKey, previewApproval, leaveOut, expectedRules } = input;
    await leftoverMonitor?.refresh(cardId);
    if (mode === 'one-shot') await askStudio(cardId);
    guard.check();
    if (useWorktree === true) await prepareCardFolder(db, cardId, guard);
    const memoryGit = memory === undefined ? undefined : await inspectSelectedCardMemory(db, cardId, useWorktree === true, memory);
    if (mode === 'one-shot' && (useWorktree || memory !== undefined)) {
      guard.signal?.throwIfAborted();
      await askStudio(cardId);
    }
    return guard.launch(() => runner?.start({ cardId, agentId, model, effort, prompt, mode, useWorktree, memory, memoryGit, expectedStudioKey, previewApproval, leaveOut, expectedRules, directCardStart: true }));
  };
  bind('startSession', (input: Parameters<StudioAPI['startSession']>[0]) => startCard(input, requestedStart(db, input)));
  bind('startWhenFree', (input: Parameters<StudioAPI['startWhenFree']>[0]) => startWhenFree(db, input, guard => startCard(input, guard),
    projectId => { placeFree(); queueEngine.onBoardChanged(projectId); }));
  bind('endStartWait', (cardId: string) => endStartWait(db, cardId));
  bind('resumeCodexSession', async (input: { sessionId: string; picker?: boolean }) => {
    const session = db.session(input.sessionId);
    // A one-shot run goes on as the next run of its workflow step and never in a terminal.
    if (session.codexEphemeral && limitWait(db.db, session.id)) {
      return resumeLimitedStep(db, { workflows: workflowEngine, queue: queueEngine }, session, async id => {
        await leftoverMonitor?.assertGone(id);
        if (id === session.id) await askStudio(session.cardId);
      });
    }
    await leftoverMonitor?.assertGone(input.sessionId);
    return runner && continueCodexSession(db, runner, input);
  });
  bind('endLeftoverProcess', async (input: Parameters<StudioAPI['endLeftoverProcess']>[0]) => {
    await leftoverMonitor?.end(input);
    return deviceRunOverviewBeside(db);
  });
  bind('endAnswerPause', (input: Parameters<StudioAPI['endAnswerPause']>[0]) => endAnswerPause(db, input));
  bind('setLimitContinue', (input: Parameters<StudioAPI['setLimitContinue']>[0]) => {
    setLimitContinue(db.db, input?.enabled);
    return deviceRunOverviewBeside(db);
  });
  const keepAwake = new KeepAwake(db.db, powerSaveBlocker);
  app.once('before-quit', () => keepAwake.dispose());
  bind('setKeepAwake', (input: Parameters<StudioAPI['setKeepAwake']>[0]) => {
    setKeepAwake(db.db, input?.enabled);
    keepAwake.check();
    return deviceRunOverviewBeside(db);
  });
  bind('planLimitContinue', (input: Parameters<StudioAPI['planLimitContinue']>[0]) => planLimitContinue(db, input));
  bind('endLimitWait', (input: Parameters<StudioAPI['endLimitWait']>[0]) => endLimitWait(db, input));
  bind('acknowledgeInterruptedSession', (input: { projectId: string; sessionId: string }) => db.acknowledgeInterruptedSession(input));
  bind('sendSession', (input: { sessionId: string; text: string }) => runner?.send(input));
  bind('writeSessionInput', (input: { sessionId: string; data: string }) => { runEvents.typed(input.sessionId); return runner?.writeRaw(input); });
  bind('resizeSession', (input: { sessionId: string; cols: number; rows: number }) => runner?.resize(input));
  bind('stopSession', stopSession);
  bind('commandTerminals', (projectId: string) => db.commandTerminals(projectId));
  bind('commandTerminalTargets', (projectId: string) => db.cardWorktreesForProject(projectId).slice(-100).map((item) => ({ cardId: item.cardId, cardTitle: db.card(item.cardId).title, branch: item.branch, path: item.path })));
  bind('startCommandTerminal', (input: Parameters<StudioAPI['startCommandTerminal']>[0]) => commandRunner?.start(input));
  bind('writeCommandTerminal', (input: Parameters<StudioAPI['writeCommandTerminal']>[0]) => commandRunner?.write(input));
  bind('resizeCommandTerminal', (input: Parameters<StudioAPI['resizeCommandTerminal']>[0]) => commandRunner?.resize(input));
  bind('stopCommandTerminal', (terminalId: string) => commandRunner?.stop(terminalId));
  bind('searchSessionTranscripts', (input: { projectId: string; query: string }) => db.searchSessionTranscripts(input.projectId, input.query));
  bind('refreshProjectMemoryIndex', (projectId: string, force?: boolean) => refreshProjectMemoryIndex(db, projectId, force));
  bind('searchProjectMemoryIndex', (input: Parameters<StudioAPI['searchProjectMemoryIndex']>[0]) => searchProjectMemoryIndex(db, input));
  const localKnowledge = new LocalKnowledge(db);
  bind('localKnowledgeModels', () => localKnowledge.models());
  bind('openOllamaPage', async (page: unknown) => { await shell.openExternal(ollamaPageUrl(page)); });
  bind('localKnowledgeSearchModels', () => localKnowledge.searchModels());
  bind('searchLocalKnowledge', (input: Parameters<StudioAPI['searchLocalKnowledge']>[0]) => localKnowledge.search(input));
  bind('askLocalKnowledge', (input: Parameters<StudioAPI['askLocalKnowledge']>[0]) => localKnowledge.ask(input));
  bind('stopLocalKnowledge', (input: Parameters<StudioAPI['stopLocalKnowledge']>[0]) => localKnowledge.stop(input));
  bind('projectMemoryMapSources', (projectId: string) => projectMemoryMapSources(db, projectId));
  bind('readProjectMemorySource', (input: Parameters<StudioAPI['readProjectMemorySource']>[0]) => readProjectMemorySource(db, input));
  bind('sessionForProject', (input: { projectId: string; sessionId: string }) => { runEvents.release(); return db.sessionForProject(input.projectId, input.sessionId); });
  bind('sessionRawLog', (input: Parameters<StudioAPI['sessionRawLog']>[0]) => db.sessionRawLogForProject(input.projectId, input.cardId, input.sessionId));
  bind('runHandoffs', (input: Parameters<StudioAPI['runHandoffs']>[0]) => runHandoffs(db, input));
  bind('editRunHandoff', (input: Parameters<StudioAPI['editRunHandoff']>[0]) => editRunHandoff(db, input));
  bind('deleteRunHandoff', (input: Parameters<StudioAPI['deleteRunHandoff']>[0]) => deleteRunHandoff(db, input));
  bind('sessionRunEvidence', (input: Parameters<StudioAPI['sessionRunEvidence']>[0]) =>
    localRunEvidence(db, input, id => runner?.currentCodexMessage(id) ?? null));
  bind('linkSessionQa', (input: Parameters<StudioAPI['linkSessionQa']>[0]) => linkSessionQa(db, input));
  bind('unlinkSessionQa', (input: Parameters<StudioAPI['unlinkSessionQa']>[0]) => unlinkSessionQa(db, input));
  bind('previewAgentHandoff', (input: Parameters<StudioAPI['previewAgentHandoff']>[0]) => previewAgentHandoff(db, input));
  bind('startAgentHandoff', (input: Parameters<StudioAPI['startAgentHandoff']>[0]) => { if (!runner) throw new Error('Agentenlauf ist nicht verfügbar.'); return startAgentHandoff(db, runner, input); });
  bind('agentHandoffReceipt', (input: Parameters<StudioAPI['agentHandoffReceipt']>[0]) => agentHandoffReceipt(db, input));
  bind('workflowPlans', (projectId: string) => workflowPlans(db, projectId));
  bind('workflowRound', (input: Parameters<StudioAPI['workflowRound']>[0]) => workflowEngine.rounds.request(input));
  bind('saveWorkflowPlan', (input: Parameters<StudioAPI['saveWorkflowPlan']>[0]) => saveWorkflowPlan(db, input));
  bind('deleteWorkflowPlan', (input: Parameters<StudioAPI['deleteWorkflowPlan']>[0]) => deleteWorkflowPlan(db, input));
  bind('applyWorkflowPlan', (input: Parameters<StudioAPI['applyWorkflowPlan']>[0]) => applyWorkflowPlan(db, input));
  bind('confirmWorkflowPlanProfile', (input: Parameters<StudioAPI['confirmWorkflowPlanProfile']>[0]) => confirmWorkflowPlanProfile(db, input));
  bind('confirmManualPlanResult', (input: Parameters<StudioAPI['confirmManualPlanResult']>[0]) => confirmManualPlanResult(db, input));
  bind('endWorkflowPlanRun', (input: Parameters<StudioAPI['endWorkflowPlanRun']>[0]) => endWorkflowPlanRun(db, input));
  bind('discardWorkflowPlanRun', (input: Parameters<StudioAPI['discardWorkflowPlanRun']>[0]) => discardWorkflowPlanRun(db, input));
  bind('updateDraftWorkflow', (input: Parameters<StudioAPI['updateDraftWorkflow']>[0]) => {
    const result = db.updateDraftWorkflow(input);
    queueEngine.onBoardChanged(result.projectId);
    return result;
  });
  bind('saveQueueRoute', (input: Parameters<StudioAPI['saveQueueRoute']>[0]) => db.saveQueueRoute(input));
  bind('deleteDraftWorkflow', (id: string) => {
    const projectId = db.deleteDraftWorkflow(id);
    queueEngine.onBoardChanged(projectId);
    return projectId;
  });
  bind('setWorkflowState', async (input: Parameters<StudioAPI['setWorkflowState']>[0]) => {
    if (input.state === 'paused') {
      const queue = db.projectQueue(db.workflow(input.id).projectId);
      if (queue.state === 'running' && queueWorkflowIds(queue).includes(input.id)) return queueEngine.pauseCard(input.id);
    }
    const workflow = await workflowEngine.setStateFromView(input, leftoverMonitor?.assertGone.bind(leftoverMonitor));
    if (input.state === 'running') queueEngine.continueAfterLimit(workflow.projectId);
    queueEngine.onBoardChanged(workflow.projectId);
    return workflow;
  });
  bind('setWorkflowStepHaltpoint', (input: Parameters<StudioAPI['setWorkflowStepHaltpoint']>[0]) => workflowEngine.setStepHaltpoint(input));
  bind('workflowRunEvidence', (input: Parameters<StudioAPI['workflowRunEvidence']>[0]) => workflowRunEvidence(db, input));
  bind('queueStartPreview', (input: Parameters<StudioAPI['queueStartPreview']>[0]) => queueStartPreviewBeside(db, input));
  bind('setProjectQueue', (input: Parameters<StudioAPI['setProjectQueue']>[0]) => startReviewedProjectQueue(db, queueEngine, input));
  bind('setQueueContinueBlocked', (input: Parameters<StudioAPI['setQueueContinueBlocked']>[0]) => db.setQueueContinueBlocked(input));
  bind('setQueueAutoResumeIdle', (input: Parameters<StudioAPI['setQueueAutoResumeIdle']>[0]) => db.setQueueAutoResumeIdle(input));
  bind('setQueueAutoResumeAfterRestart', (input: Parameters<StudioAPI['setQueueAutoResumeAfterRestart']>[0]) => db.setQueueAutoResumeAfterRestart(input));
  bind('setQueueAutoTest', (input: Parameters<StudioAPI['setQueueAutoTest']>[0]) => db.setQueueAutoTest(input));
  bind('setQueueAutoQa', (input: Parameters<StudioAPI['setQueueAutoQa']>[0]) => db.setQueueAutoQa(input));
  bind('setQueueAutoIntegrateUnreviewed', (input: Parameters<StudioAPI['setQueueAutoIntegrateUnreviewed']>[0]) => db.setQueueAutoIntegrateUnreviewed(input));
  bind('setQueueAutoApproveRouteSteps', (input: Parameters<StudioAPI['setQueueAutoApproveRouteSteps']>[0]) => db.setQueueAutoApproveRouteSteps(input));
  bind('setProjectRunPause', (input: Parameters<StudioAPI['setProjectRunPause']>[0]) => {
    const state = setProjectRunPause(db, input);
    if (input.paused) {
      trialApps.cancel(input.projectId);
      boardReviewService.cancelProject(input.projectId);
      projectPlanningService.cancelProject(input.projectId);
      specialists.cancelProject(input.projectId);
      visualChecks.cancelProject(input.projectId);
      designReviews.cancelProject(input.projectId);
      teamRunReviews.cancelProject(input.projectId);
      cardTests.cancelProject(input.projectId);
      disclosures.cancelProject(input.projectId);
      deviceManager.cancelProject(input.projectId);
      suggestions.stop(input.projectId);
      queueEngine.cancelProjectRetry(input.projectId);
    }
    return state;
  });
  bind('queueCandidates', (projectId: string) => db.runnableQueueCandidates(projectId, 5));
  bind('queueOutlook', (projectId: string) => queueOutlookBeside(db, projectId));
  bind('queueWidth', (projectId: string) => queueWidth(db, projectId));
  bind('queueResults', (projectId: string) => queueResults(db, projectId));
  bind('retryQueueCard', (input: Parameters<StudioAPI['retryQueueCard']>[0]) => queueEngine.retryCard(input));
  bind('skipQueuedCard', (input: Parameters<StudioAPI['skipQueuedCard']>[0]) => db.skipQueuedCard(input));
  bind('workflowAgentSettings', (check?: 'codex' | 'private') =>
    ({ ...(check === 'private' ? projectChatSettings(db) : db.workflowAgentSettings()), ...(check && standardPrograms()) }));
  const skills = new ReviewSkillsService(db, teamRemoteClient, scope => {
    if (scope.team) deviceManager.cancelProject(scope.projectId);
    else specialists.cancelProject(scope.projectId);
  }, fetch, scope => deviceManager.settings(scope));
  bind('reviewSkills', (request: Parameters<StudioAPI['reviewSkills']>[0]) => skills.handle(request));
  bind('conversationAgent', (scope: Parameters<StudioAPI['conversationAgent']>[0]) => conversationAgent(db, teamRemoteClient, scope));
  bind('saveConversationAgent', (input: Parameters<StudioAPI['saveConversationAgent']>[0]) =>
    conversationAgent(db, teamRemoteClient, input.scope, input.agentId, input));
  bind('saveWorkflowAgentSettings', (input: WorkflowAgentSettings) => db.saveWorkflowAgentSettings(input));
  bind('codexModels', () => codexModels());
  bind('suggestWorkflowPlan', (input: Parameters<StudioAPI['suggestWorkflowPlan']>[0]) => suggestions.suggest(input));
  bind('cancelWorkflowPlanSuggestion', (requestId: string) => suggestions.cancel(requestId));
  bind('proposeWorkflow', (input: { projectId: string; request: string }) => proposeWorkflow(db, input));
  bind('proposeReviewedWorkflow', async (input: { projectId: string; request: string }) => {
    const plan = saveReviewedPlan(db, { ...input, proposal: await proposeWorkflow(db, input) });
    eventNotices.planned(plan.id);
    return plan;
  });
  bind('reviseReviewedPlan', (input: Parameters<StudioAPI['reviseReviewedPlan']>[0]) => reviseReviewedPlan(db, input));
  bind('reviewedPlans', (projectId: string) => listReviewedPlans(db, projectId));
  bind('planComments', (planId: string) => listPlanComments(db, planId));
  bind('createPlanComment', (input: Parameters<StudioAPI['createPlanComment']>[0]) => createPlanComment(db, input));
  bind('acceptReviewedPlan', (input: Parameters<StudioAPI['acceptReviewedPlan']>[0]) => acceptReviewedPlan(db, input));
  bind('discussTaskDraft', (input: Parameters<StudioAPI['discussTaskDraft']>[0]) => discussTaskDraft(db, input));
  const personalPrompts = new PersonalPrompts(db, teamRemoteClient, new TeamSecretStorage(userDataDirectory, safeStorage, 'personal-prompts'));
  bind('teamPrompts', (input: Parameters<StudioAPI['teamPrompts']>[0]) => {
    if (process.platform === 'linux' && ['basic_text','unknown'].includes(safeStorage.getSelectedStorageBackend()))
      return { error: 'unavailable' as const };
    return desktopTeamPrompts(personalPrompts, teamRemoteClient, input);
  });
  bind('personalPrompts', (input: Parameters<StudioAPI['personalPrompts']>[0]) => {
    if (process.platform === 'linux' && ['basic_text','unknown'].includes(safeStorage.getSelectedStorageBackend()))
      return { error: 'unavailable' as const };
    return personalPrompts.handle(input);
  });
  bind('discussProject', async (input: Parameters<StudioAPI['discussProject']>[0]) => {
    // Only the isolated focused smoke answers its exact synthetic prompt without a model.
    if (smokeChatCanvas && input.turns.length === 1 && input.turns[0]?.role === 'user'
      && input.turns[0].text === 'Kanban BRANCHLOOM_CHAT_CANVAS_SMOKE') {
      const { index, sources } = await projectChatSources(db, input.projectId, 'status');
      const source = sources.find((item) => item.kind === 'task' && item.title === 'Canvas smoke source');
      if (!source) throw new Error('Synthetic chat source was not indexed.');
      return { answer: `The saved source is task:${source.sourceId}.`, sources: [source], index,
        suggestion: { kind: 'canvas' as const, title: 'Draft from chat', body: 'Review the saved source.', steps: ['Inspect source'] } };
    }
    requireProjectRecipient(db, input.recipientKey);
    return discussProject(db, input, undefined, () => setupHints.missing({ projectId: input.projectId }));
  });
  bind('listProjectChatThreads', (projectId: string) => listProjectChatThreads(db, projectId));
  bind('getProjectChatThread', (input: Parameters<StudioAPI['getProjectChatThread']>[0]) => getProjectChatThread(db, input));
  bind('saveProjectChatThread', (input: Parameters<StudioAPI['saveProjectChatThread']>[0]) => saveProjectChatThread(db, input));
  bind('deleteProjectChatThread', (input: Parameters<StudioAPI['deleteProjectChatThread']>[0]) => deleteProjectChatThread(db, input));
  bind('acceptWorkflowProposal', (input: { projectId: string; proposal: WorkflowProposal }) => db.acceptWorkflowProposal(input));
  bind('previewTrelloImport', (input: { projectId: string; json: string }) => db.previewTrelloImport(input));
  bind('acceptTrelloImport', (input: Parameters<StudioAPI['acceptTrelloImport']>[0]) => db.acceptTrelloImport(input));
  bind('trelloConnectionStatus', () => trello.status());
  bind('trelloSignInAvailable', () => trelloSignIn?.available() ?? false);
  bind('signInWithTrello', () => trelloSignIn!.run());
  bind('cancelTrelloSignIn', () => trelloSignIn?.cancel());
  bind('openTrelloAppAdmin', async () => { await shell.openExternal('https://trello.com/apps/admin'); });
  bind('openTrelloAuthorization', async (key: string) => { await shell.openExternal(trello.authorizationUrl(key)); });
  bind('connectTrello', (input: { key: string; token: string }) => trello.connect(input));
  bind('disconnectTrello', () => trello.disconnect());
  bind('trelloBoards', () => trello.boards());
  bind('previewTrelloBoard', async (input: { projectId: string; boardId: string }) => db.previewTrelloImport({ projectId: input.projectId, json: await trello.boardJson(input.boardId) }));
  bind('acceptTrelloBoard', async (input: Parameters<StudioAPI['acceptTrelloBoard']>[0]) => db.acceptTrelloImport({ projectId: input.projectId, columnId: input.columnId, columnByListId: input.columnByListId, labelNames: input.labelNames, fingerprint: input.fingerprint, sourceIds: input.sourceIds, json: await trello.boardJson(input.boardId) }));
  bind('previewTrelloBoardIdeas', async (input: Parameters<StudioAPI['previewTrelloBoardIdeas']>[0]) => previewTrelloIdeas(db, { projectId: input.projectId, json: await trello.boardJson(input.boardId) }));
  bind('acceptTrelloBoardIdeas', async (input: Parameters<StudioAPI['acceptTrelloBoardIdeas']>[0]) => acceptTrelloIdeas(db, { projectId: input.projectId, category: input.category, fingerprint: input.fingerprint, sourceIds: input.sourceIds, json: await trello.boardJson(input.boardId) }));
  bind('compareTrelloBoardIdea', async (input: Parameters<StudioAPI['compareTrelloBoardIdea']>[0]) => compareTrelloIdea(db, { projectId: input.projectId, sourceId: input.sourceId, json: await trello.boardJson(input.boardId) }));
  bind('applyTrelloBoardIdeaSource', async (input: Parameters<StudioAPI['applyTrelloBoardIdeaSource']>[0]) => applyTrelloIdeaSource(db, { projectId: input.projectId, sourceId: input.sourceId, fingerprint: input.fingerprint, localSignature: input.localSignature, copyTitle: input.copyTitle, copyBody: input.copyBody, json: await trello.boardJson(input.boardId) }));
  bind('reviewCardWorktree', (cardId: string) => reviewCardWorktree(db, cardId));
  bind('reviewCardBasis', (input: Parameters<StudioAPI['reviewCardBasis']>[0]) => reviewCardBasis(db, input));
  bind('advanceCardBasis', (input: Parameters<StudioAPI['advanceCardBasis']>[0]) => advanceCardBasis(db, input));
  bind('openCardWorktree', async (input: { projectId: string; cardId: string }) => {
    const path = verifiedCardWorktreePath(db, input);
    if (!path) throw new Error('Für diese Karte gibt es keinen gespeicherten Git-Worktree.');
    const error = await shell.openPath(path);
    if (error) throw new Error(`Git-Worktree konnte nicht geöffnet werden: ${error}`);
  });
  bind('previewCardWorktreeCleanup', (cardId: string) => previewCardWorktreeCleanup(db, cardId));
  const gitFetches = new GitFetchSchedule(db);
  gitFetches.start();
  const folderCleanup = new FolderCleanupSchedule(db);
  folderCleanup.start();
  app.once('before-quit', () => { gitFetches.stop(); folderCleanup.stop(); endCardScripts(); });
  bind('gitDefaults', (projectId: string) => gitDefaults(db, projectId));
  bind('saveGitDefaults', (input: Parameters<StudioAPI['saveGitDefaults']>[0]) => saveGitDefaults(db, input));
  bind('cardWorkspace', (cardId: string) => cardWorkspaceView(db, cardId));
  bind('setCardWorkspace', (input: Parameters<StudioAPI['setCardWorkspace']>[0]) => teamLocalService!.setCardWorkspace(input));
  bind('setPhaseRules', (input: Parameters<StudioAPI['setPhaseRules']>[0]) => setPhaseRules(db, input));
  bind('phasePreview', (input: Parameters<StudioAPI['phasePreview']>[0]) => phasePreview(db, input));
  bind('approvePhaseStart', (input: Parameters<StudioAPI['approvePhaseStart']>[0]) => approvePhaseStart(db, runner!, input));
  bind('cardFolders', (projectId: string) => cardFolders(db, projectId));
  bind('removeCardFolder', (input: Parameters<StudioAPI['removeCardFolder']>[0]) => removeCardFolder(db, input));
  bind('cardPullRequest', (cardId: string) => cardPullRequest(db, cardId));
  bind('readCardPullRequest', (cardId: string) => readCardPullRequest(db, cardId));
  bind('linkCardPullRequest', (input: Parameters<StudioAPI['linkCardPullRequest']>[0]) => linkCardPullRequest(db, input));
  bind('openCardPullRequest', async (input: Parameters<StudioAPI['openCardPullRequest']>[0]) => { await shell.openExternal(pullRequestUrl(db, input)); });
  bind('cardScripts', (projectId: string) => cardScripts(db, projectId));
  bind('reviewCardScript', (input: Parameters<StudioAPI['reviewCardScript']>[0]) => reviewCardScript(db, input));
  bind('approveCardScript', (input: Parameters<StudioAPI['approveCardScript']>[0]) => approveCardScript(db, input));
  bind('removeCardScript', (input: Parameters<StudioAPI['removeCardScript']>[0]) => removeCardScript(db, input));
  bind('runningCardScript', (cardId: string) => runningCardScript(cardId));
  bind('endCardScript', (cardId: string) => endCardScript(cardId));
  bind('folderExtras', (projectId: string) => folderExtras(db, projectId));
  bind('previewFolderExtra', (input: Parameters<StudioAPI['previewFolderExtra']>[0]) => previewFolderExtra(db, input));
  bind('saveFolderExtras', (input: Parameters<StudioAPI['saveFolderExtras']>[0]) => saveFolderExtras(db, input));
  const currentUploadFolder = ({ projectId, workspaceId, memberId }: GitUploadScope) =>
    workspaceId === undefined ? db.project(projectId).path : teamMemberDevice.checkout(workspaceId, projectId, memberId);
  const uploadFolder = (scope: GitUploadScope): string => {
    const path = currentUploadFolder(scope);
    if (!path) throw new Error('Choose the project folder on this device first.');
    return path;
  };
  bind('gitUpload', (input: Parameters<StudioAPI['gitUpload']>[0]) => input.notice ? gitUploads.news(currentUploadFolder(input)) : gitUploads.view(uploadFolder(input), input.look === true));
  bind('setGitUpload', (input: Parameters<StudioAPI['setGitUpload']>[0]) => gitUploads.set(uploadFolder(input), input.on, input.place));
  bind('uploadGitNow', (input: Parameters<StudioAPI['uploadGitNow']>[0]) => gitUploads.upload(uploadFolder(input), input.own === true));
  bind('fetchGitRemote', async (projectId: string) => { await fetchRemote(db, projectId); return gitDefaults(db, projectId); });
  bind('previewPrDraft', (cardId: string, language?: string) => previewPrDraft(db, cardId, language));
  bind('previewCardDiff', (cardId: string, view: Parameters<StudioAPI['previewCardDiff']>[1]) => previewCardDiff(db, cardId, view));
  bind('expandCardDiff', (input: Parameters<StudioAPI['expandCardDiff']>[0]) => expandCardDiff(db, input));
  bind('runResults', (input: Parameters<StudioAPI['runResults']>[0]) => runResults(db, input));
  bind('previewRunDiff', (input: Parameters<StudioAPI['previewRunDiff']>[0]) => previewRunDiff(db, input));
  bind('expandRunDiff', (input: Parameters<StudioAPI['expandRunDiff']>[0]) => expandRunDiff(db, input));
  bind('listReviewComments', (cardId: string) => listReviewComments(db, cardId));
  bind('createReviewComment', (input: Parameters<StudioAPI['createReviewComment']>[0]) => createReviewComment(db, input));
  bind('reviewInboxItems', (input: Parameters<StudioAPI['reviewInboxItems']>[0]) => reviewInboxItems(db, input));
  bind('agentQuestions', (projectId: string) => agentQuestions(db, projectId));
  bind('agentQuestionDecisionCount', (projectId: string) => agentQuestionDecisionCount(db, projectId));
  bind('answerAgentQuestions', (input: Parameters<StudioAPI['answerAgentQuestions']>[0]) => {
    const answers = answerAgentQuestions(db, input, (sessionId, text) => {
      if (!runner) throw new Error('Agent runner is unavailable.');
      runner.send({ sessionId, text });
    }, workflowId => {
      const again = queueRetry(db.workflow(workflowId));
      if (db.db.prepare('SELECT 1 FROM queue_runs WHERE workflow_id = ?').get(workflowId)) queueEngine.retryCard(again);
      else workflowEngine.setState({ id: workflowId, state: 'running', expected: again.expected });
    });
    const revised = input.expectedAnswerId && answers[0];
    if (revised) {
      const wait = limitWaits(db.db).find(item => item.cardId === revised.cardId);
      if (wait) showLimitChange({ id: wait.sessionId, cardId: wait.cardId });
    }
    return answers;
  });
  bind('globalInboxItems', (input: Parameters<StudioAPI['globalInboxItems']>[0]) => globalInboxItems(db, input));
  bind('acknowledgeReviewInboxComment', (input: Parameters<StudioAPI['acknowledgeReviewInboxComment']>[0]) => acknowledgeReviewInboxComment(db, input));
  bind('acknowledgeQaInboxReport', (input: Parameters<StudioAPI['acknowledgeQaInboxReport']>[0]) => acknowledgeQaInboxReport(db, input));
  bind('acknowledgeGuestInboxComment', (input: Parameters<StudioAPI['acknowledgeGuestInboxComment']>[0]) => acknowledgeGuestInboxComment(db, input));
  bind('reviewRules', (projectId: string) => listReviewRules(db, projectId));
  bind('createReviewRuleFromComment', (input: Parameters<StudioAPI['createReviewRuleFromComment']>[0]) => createReviewRuleFromComment(db, input));
  bind('addStarterRules', (input: Parameters<StudioAPI['addStarterRules']>[0]) => addStarterRules(db, input));
  bind('updateReviewRule', (input: Parameters<StudioAPI['updateReviewRule']>[0]) => updateReviewRule(db, input));
  bind('deleteReviewRule', (input: Parameters<StudioAPI['deleteReviewRule']>[0]) => deleteReviewRule(db, input));
  bind('projectDecisions', (projectId: string) => projectDecisions(db, projectId));
  bind('keepDecision', (input: Parameters<StudioAPI['keepDecision']>[0]) => keepDecision(db, input));
  bind('decideDecisionDraft', (input: Parameters<StudioAPI['decideDecisionDraft']>[0]) => decideDecisionDraft(db, input));
  bind('restoreDecision', (input: Parameters<StudioAPI['restoreDecision']>[0]) => restoreDecision(db, input));
  bind('ruleSuggestions', (projectId: string) => openRuleSuggestions(db, projectId));
  bind('decideRuleSuggestion', (input: Parameters<StudioAPI['decideRuleSuggestion']>[0]) => decideRuleSuggestion(db, input));
  bind('reviewCardConflicts', (cardId: string) => reviewCardWorktreeConflicts(db, cardId));
  bind('reviewProjectConflicts', (projectId: string) => reviewProjectConflicts(db, projectId));
  bind('integrationQueue', (projectId: string) => integrationQueue(db, projectId));
  bind('integrationResultFolder', (projectId: string) => integrationResultFolder(db, projectId));
  const projectPlanningService = new ProjectPlanningService(db, teamRemoteClient, deviceManager, undefined, () => eventNotices.look());
  eventNotices.follow(() => projectPlanningService.finished());
  bind('projectPlanning', (input: Parameters<StudioAPI['projectPlanning']>[0]) => projectPlanningService.handle(input));
  const boardReviewService = new BoardReviewService(db, teamRemoteClient);
  configureReleaseUpdater(() => updateActivity.idle(memberWorkerControllers, projectPlanningService,
    boardReviewService, deviceManager, disclosures, teamTerminal, googleCalendar));
  app.once('before-quit', () => { projectPlanningService.dispose(); boardReviewService.dispose(); });
  const roles = new CustomRoles(db, teamRemoteClient);
  const designChecks = new DesignChecks(db, designReviews, designAutomation, cardTests);
  bind('designCheck', async (input: DesignCheckRequest) => {
    if (input.action === 'rework') await askStudio(input.cardId);
    return designChecks.handle(input);
  });
  bind('teamCardCheck', (input: Parameters<StudioAPI['teamCardCheck']>[0]) => teamReviewAutomation.handle(input));
  bind('boardReviews', (input: Parameters<StudioAPI['boardReviews']>[0]) => boardReviewService.handle(input));
  bind('teamExtensions', (input: Parameters<StudioAPI['teamExtensions']>[0]) => projectExtensions.handle(input));
  const deviceTools = new DeviceTools(join(userDataDirectory, 'portable-tools'), async items => {
    if (!window || window.isDestroyed()) return false;
    const plugin = items.some(item => item.id === 'rojo-plugin');
    const de = app.getLocale().startsWith('de');
    const question = await dialog.showMessageBox(window, {
      type: 'question', title: 'Branchloom',
      message: de ? 'Auf diesem Gerät einrichten?' : 'Set up on this device?',
      detail: [...items.map(t => t.name + ' ' + t.version + ' · ' + t.source + ' · ' + (t.bytes / 1e6).toFixed(1) + ' MB'),
        de ? 'Portable Werkzeuge werden heruntergeladen und zur Versionsprüfung gestartet.' : 'Portable tools are downloaded and run for a version check.',
        ...(plugin ? [de ? 'Studio kann das installierte Rojo-Plugin beim nächsten Start ausführen.' : 'Studio can run the installed Rojo plugin on next launch.'] : [])].join('\n'),
      buttons: de ? ['Abbrechen', 'Installieren'] : ['Cancel', 'Install'], cancelId: 0, defaultId: 0,
    });
    return question.response === 1;
  }, file => shell.showItemInFolder(file));
  deviceTools.prepareRojo(async () => {
    if (!window || window.isDestroyed()) return [];
    const result = await dialog.showOpenDialog(window, { title: 'Rojo · ModuleScripts', properties: ['openFile','multiSelections'],
      filters: [{ name: 'Luau', extensions: ['lua','luau'] }] });
    return result.canceled ? [] : result.filePaths;
  }, async (files, target) => {
    if (!window || window.isDestroyed()) return false;
    const de = app.getLocale().startsWith('de');
    return (await dialog.showMessageBox(window, { type: 'question', title: 'Rojo',
      message: de ? 'Diese Module für 10 Minuten lokal bereitstellen?' : 'Serve these modules locally for 10 minutes?',
      detail: [files.join(', '), 'ServerStorage / ' + target, de
        ? 'Nur auf diesem Gerät. Im Studio-Plugin ausschließlich mit einer Entwicklungskopie verbinden. Vor dem Abgleich alle Änderungen prüfen.'
        : 'Only on this device. Connect the Studio plugin to a development copy only. Check all changes before syncing.'].join('\n'),
      buttons: de ? ['Abbrechen', 'Lokal starten'] : ['Cancel', 'Start locally'], cancelId: 0, defaultId: 0 })).response === 1;
  });
  app.once('before-quit', () => deviceTools.close());
  bind('deviceTools', async (request: Parameters<StudioAPI['deviceTools']>[0]) => {
    if (request?.action !== 'copyStudio') return deviceTools.handle(request);
    // Older copy requests came only from the team settings.
    const { projectId, shared = true } = request, parent = window;
    const report = await deviceTools.handle({ action: 'inspect' });
    if (!parent || typeof projectId !== 'string' || !projectId.trim() || projectId.length > 100 ||
      typeof shared !== 'boolean') return { ...report, failure: 'failed' as const };
    const current = () => window === parent && !parent.isDestroyed() &&
      claudeCommands(db.db, projectId).shared === shared && (shared || localProject(db, projectId));
    try {
      if (!current()) return { ...report, failure: 'changed' as const };
      const pick = await dialog.showOpenDialog(parent, {
        title: app.getLocale().startsWith('de') ? 'Gespeichertes Spiel für die Entwicklungskopie wählen' : 'Choose a saved game to make a development copy',
        filters: [{ name: 'Roblox Studio', extensions: ['rbxl', 'rbxlx'] }], properties: ['openFile'],
      });
      if (pick.canceled || !pick.filePaths[0]) return { ...report, failure: 'cancelled' as const };
      if (!current()) return { ...report, failure: 'changed' as const };
      const path = await createStudioDevelopmentFile(developmentFiles, projectId, pick.filePaths[0], { shared, current });
      if (!current()) return { ...report, failure: 'changed' as const };
      shell.showItemInFolder(path);
      return { ...report, studioCopy: basename(path) };
    } catch { return { ...report, failure: 'failed' as const }; }
  });
  bind('skillLibrary', (request: Parameters<StudioAPI['skillLibrary']>[0]) => skillLibrary.handle(request));
  bind('customRoles', (request: Parameters<StudioAPI['customRoles']>[0]) => roles.handle(request));
  const resultModels = new ResultModelService(db, agentSetup, undefined, undefined,
    () => extensions.enabled('studio-models'), teamRemoteClient);
  bind('extensionCatalog', () => extensions.catalog());
  bind('changeExtension', (change: Parameters<StudioAPI['changeExtension']>[0]) => {
    const next = extensions.change(change);
    if (change.id === 'studio-models') { resultModels.clearStudio(); studioImportsChanged(); }
    return next;
  });
  bind('repositoryReport', (projectId: string) => extensions.report(projectId));
  bind('resultWebsiteFrame', async ({ projectId, head, mobile }: Parameters<StudioAPI['resultWebsiteFrame']>[0]) => {
    const root = db.project(projectId).path;
    const verify = async () => {
      if (root !== db.project(projectId).path || await repositoryHead(root) !== head) throw Error('Project changed');
    };
    await verify();
    const { files } = await staticSnapshot(root, head);
    const frame = await captureJointPage(files, 'index.html', mobile ? 'mobile' : 'desktop', false);
    await verify();
    return frame;
  });
  bind('resultStudioTargets', (scope: Parameters<StudioAPI['resultStudioTargets']>[0]) => resultModels.list(scope));
  bind('resultModels', (input: Parameters<StudioAPI['resultModels']>[0]) => resultModels.read(input));
  bind('projectStaticPreviewStatus', async (projectId: string) => {
    const state = await projectStaticPreviewManager!.status(projectId);
    if (state && state.state !== 'live') closeProjectStaticPreviewWindow(projectId, state.id);
    return state;
  });
  const localBatch = async (id: string) => {
    // A read of the history must never start a stopped host.
    if (!id || typeof id !== 'string' || db.db.prepare('SELECT 1 FROM team_projects WHERE project_id=?').get(id) ||
      await teamLocalService!.hostedProject(id)) throw Error('Nur für lokale Projekte.');
  };
  bind('resultBatchCandidates', async (id: string) => { await localBatch(id); return batchWorker(db, { action: 'list', projectId: id }); });
  bind('resultBatchHistory', async (id: string) => { await localBatch(id); return resultBatchHistory(db, id); });
  bind('workflowRoundTrialPage', async (input: Parameters<StudioAPI['workflowRoundTrialPage']>[0]) => {
    await localBatch(input.projectId);
    const page = await workflowRoundTrialPage(db, input);
    await localBatch(input.projectId);
    return page;
  });
  const trialFeedback = new TrialFeedback(db, boundedPng);
  bind('workflowRoundResults', async (input: Parameters<StudioAPI['workflowRoundResults']>[0]) => {
    const read = trialFeedback.requestRound(input.projectId);
    const report = workflowRoundResults(db, input);
    if (!report?.trial?.id) return report;
    await localBatch(input.projectId);
    return read(workflowRoundResults(db, { ...input, activationId: report.id }));
  });
  bind('lastResultTrial', async (id: string) => {
    const read = trialFeedback.requestReport(id);
    await localBatch(id);
    return read();
  });
  bind('testResultBatch', async (input: Parameters<StudioAPI['testResultBatch']>[0]) => {
    const read = trialFeedback.requestReport(input.projectId);
    await localBatch(input.projectId);
    const report = await batchWorker(db, { action: 'test', input });
    await localBatch(input.projectId);
    const current = read();
    if (!('id' in report) || !current || current.id !== report.id) throw Error('Prüfstand geändert.');
    return current;
  });
  const trialApps = new TrialApps(db, localBatch, () => window);
  app.once('before-quit', () => trialApps.cancel());
  bind('trialAppAvailable', (input: Parameters<StudioAPI['trialAppAvailable']>[0]) => trialApps.available(input));
  bind('openTrialApp', (input: Parameters<StudioAPI['openTrialApp']>[0]) => trialApps.open(input));
  bind('resultTrialPage', async (input: Parameters<StudioAPI['resultTrialPage']>[0]) => {
    await localBatch(input.projectId);
    const result = await resultTrialPage(db, input);
    await localBatch(input.projectId);
    return trialFeedback.opened(result);
  });
  bind('saveTrialFeedback', async (input: Parameters<StudioAPI['saveTrialFeedback']>[0]) => {
    await localBatch(input.projectId);
    return trialFeedback.save(input);
  });
  bind('previewResultBatch', async (input: Parameters<StudioAPI['previewResultBatch']>[0]) => {
    await localBatch(input.projectId);
    return batchWorker(db, { action: 'preview', input });
  });
  bind('integrateResultBatch', async (input: Parameters<StudioAPI['integrateResultBatch']>[0]) => {
    await localBatch(input.projectId);
    const receipt = await batchWorker(db, { action: 'apply', input });
    boardChanged(db, input.projectId, input.cardIds);
    return receipt;
  });
  bind('adoptResultInTurn', async (input: Parameters<StudioAPI['adoptResultInTurn']>[0]) => {
    await localBatch(input.projectId);
    const receipt = await batchWorker(db, { action: 'turn', input });
    boardChanged(db, input.projectId, [input.cardId]);
    void finishAttempts(db, [input.cardId]).catch(() => undefined);
    return receipt;
  });
  const presentation = new LivePresentation(teamLocalService!, teamRemoteClient, teamMemberDevice, jointResults,
    async (projectId, source) => {
      const current = projectStaticPreviewWindows.get(projectId);
      const verify = async () => {
        const status = await projectStaticPreviewManager!.status(projectId);
        if (!current || projectStaticPreviewWindows.get(projectId) !== current || current.id !== source.id ||
          current.window.isDestroyed() || current.window.webContents.isLoading() ||
          status?.state !== 'live' || status.id !== source.id || status.head !== source.commit ||
          !current.window.webContents.getURL().startsWith(projectStaticPreviewManager!.url(projectId, source.id) || 'invalid:')) {
          throw Error('Vorschau nicht mehr verfügbar.');
        }
      };
      await verify();
      const frame = await current!.window.webContents.capturePage();
      await verify();
      if (frame.isEmpty()) throw Error('Leere Aufnahme.');
      const { width, height } = frame.getSize();
      return (Math.max(width, height) > 1024 ? frame.resize(width > height ? { width: 1024 } : { height: 1024 }) : frame).toPNG();
    });
  bind('livePresentation', (input: Parameters<StudioAPI['livePresentation']>[0]) => presentation.request(input));
  bind('liveDevicePage', (input: Parameters<StudioAPI['liveDevicePage']>[0]) => presentation.devicePage(input));
  bind('openResultDirectory', (projectId: string) => openResultDirectory(db, projectId, path => shell.openPath(path)));
  bind('projectStaticPreviewAvailability', (projectId: string) => projectStaticPreviewManager!.availability(projectId));
  bind('startProjectStaticPreview', async (projectId: string) => {
    closeProjectStaticPreviewWindow(projectId);
    return projectStaticPreviewManager!.start(projectId);
  });
  bind('stopProjectStaticPreview', async (projectId: string) => {
    closeProjectStaticPreviewWindow(projectId);
    return projectStaticPreviewManager!.stop(projectId);
  });
  bind('openProjectStaticPreview', async (projectId: string) => {
    const state = await projectStaticPreviewManager!.status(projectId);
    const url = projectStaticPreviewManager!.url(projectId, state?.id);
    if (state?.state !== 'live' || !url) throw new Error('Diese Projektvorschau ist nicht mehr live.');
    closeProjectStaticPreviewWindow(projectId);
    const source = new URL(url);
    const place = new WindowPlace(app.getPath('userData'), 'project-preview', screen);
    const preview = new BrowserWindow({ parent: window ?? undefined, show: false, ...place.options({ width: 1180, height: 780 }),
      minWidth: 480, minHeight: 420, autoHideMenuBar: true, title: 'Statische Projektvorschau',
      webPreferences: { partition: `branchloom-static-${state.id}`, sandbox: true,
        contextIsolation: true, nodeIntegration: false, javascript: false, webSecurity: true } });
    const ownUrl = (target: string): boolean => {
      try { const parsed = new URL(target); return parsed.origin === source.origin && parsed.pathname.startsWith(source.pathname); }
      catch { return false; }
    };
    preview.webContents.session.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
    preview.webContents.session.setPermissionCheckHandler(() => false);
    preview.webContents.session.on('will-download', (event) => event.preventDefault());
    preview.webContents.session.webRequest.onBeforeRequest({ urls: ['<all_urls>'] },
      (details, callback) => callback({ cancel: !ownUrl(details.url) }));
    preview.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    preview.webContents.on('will-navigate', (event, target) => { if (!ownUrl(target)) event.preventDefault(); });
    preview.webContents.on('will-redirect', (event, target) => { if (!ownUrl(target)) event.preventDefault(); });
    preview.once('ready-to-show', () => {
      if (preview.isDestroyed()) return;
      // Maximizing also shows a window, so this has to wait for the first picture.
      if (!smoke) place.follow(preview);
      preview.show();
    });
    preview.on('closed', () => { if (projectStaticPreviewWindows.get(projectId)?.window === preview) projectStaticPreviewWindows.delete(projectId); });
    projectStaticPreviewWindows.set(projectId, { id: state.id, window: preview });
    try {
      await preview.loadURL(url);
      const screenshotDir = smokeChangelog ? process.env.BRANCHLOOM_CHANGELOG_SCREENSHOT_DIR : undefined;
      if (screenshotDir && isAbsolute(screenshotDir)) {
        mkdirSync(screenshotDir, { recursive: true });
        await new Promise<void>((done) => setTimeout(done, 200));
        writeFileSync(join(screenshotDir, 'static-preview-window.png'), (await preview.capturePage()).toPNG());
      }
    }
    catch { closeProjectStaticPreviewWindow(projectId, state.id); throw new Error('Die statische Projektvorschau konnte nicht geöffnet werden.'); }
  });
  bind('integrationPolicy', (projectId: string) => integrationPolicy(db, projectId));
  bind('setIntegrationPolicy', (input: Parameters<StudioAPI['setIntegrationPolicy']>[0]) => setIntegrationPolicy(db, input));
  bind('manualRevisionFiles', (cardId: string) => manualRevisionFiles(db, cardId));
  bind('manualRevisions', (cardId: string) => manualRevisions(db, cardId));
  bind('captureManualRevision', (input: Parameters<StudioAPI['captureManualRevision']>[0]) => captureManualRevision(db, input));
  bind('previewManualRevision', (id: string) => previewManualRevision(db, id));
  bind('setManualRevisionConflictChoice', (input: Parameters<StudioAPI['setManualRevisionConflictChoice']>[0]) => setManualRevisionConflictChoice(db, input));
  bind('applyManualRevision', (input: Parameters<StudioAPI['applyManualRevision']>[0]) => applyManualRevision(db, input));
  const requireMemberIntegrationOwner = async (cardId: string): Promise<void> => {
    const projectId = memberIntegrationProject(db, cardId);
    if (projectId && !await teamLocalService!.hostedProjectOwner(projectId)) {
      throw new Error('Only the current project owner can integrate a member result.');
    }
  };
  bind('enqueueIntegration', (cardId: string) => enqueueIntegration(db, cardId));
  bind('saveCardWork', (input: Parameters<StudioAPI['saveCardWork']>[0]) => saveCardWork(db, input));
  bind('startCardMerge', (input: Parameters<StudioAPI['startCardMerge']>[0]) => startCardMerge(db, input));
  bind('stopCardMerge', (input: Parameters<StudioAPI['stopCardMerge']>[0]) => stopCardMerge(db, input));
  bind('withdrawIntegration', (cardId: string) => { withdrawIntegration(db, cardId); void sweepAttempts(db).catch(() => undefined); });
  bind('releaseIntegration', (cardId: string) => releaseIntegration(db, cardId));
  bind('enqueueHostedTeamMemberIntegration', async (input: Parameters<StudioAPI['enqueueHostedTeamMemberIntegration']>[0]) => {
    await hostedMemberReceiptForReview(input,
      (id) => teamLocalService!.hostedProjectOwner(id), memberTransferStore);
    return enqueueMemberIntegration(db, input);
  });
  bind('prepareIntegration', async (cardId: string) => {
    await requireMemberIntegrationOwner(cardId);
    return prepareIntegration(db, cardId);
  });
  bind('divergentIntegration', (cardId: string) => divergentIntegration(db, cardId));
  bind('joinDivergentIntegration', (cardId: string) => joinDivergentIntegration(db, cardId));
  bind('divergentIntegrationDiff', (cardId: string) => divergentIntegrationDiff(db, cardId));
  bind('openDivergentIntegration', async (cardId: string) => {
    const attempt = divergentIntegration(db, cardId);
    if (!attempt || attempt.state === 'missing') throw new Error('The assigned integration worktree is unavailable.');
    const error = await shell.openPath(attempt.path);
    if (error) throw new Error(error);
  });
  bind('leftIntegrations', (cardId: string) => {
    const left = leftIntegrations(db, cardId);
    void sweepAttempts(db).catch(() => undefined);
    return left;
  });
  bind('openLeftIntegration', async (input: Parameters<StudioAPI['openLeftIntegration']>[0]) => {
    const error = await shell.openPath(leftIntegrationPath(db, input));
    if (error) throw new Error(error);
  });
  bind('removeLeftIntegration', (input: Parameters<StudioAPI['removeLeftIntegration']>[0]) => {
    const removed = removeLeftIntegration(db, input);
    if (removed) void sweepAttempts(db).catch(() => undefined);
    return removed;
  });
  bind('approveIntegration', async (input: Parameters<StudioAPI['approveIntegration']>[0]) => {
    await requireMemberIntegrationOwner(input.cardId);
    const result = approveIntegration(db, input);
    if (result.state === 'integrated') {
      boardChanged(db, result.projectId, [result.cardId]);
      void finishAttempts(db, [result.cardId]).catch(() => undefined);
    } else queueEngine.onBoardChanged(result.projectId);
    return result;
  });
  bind('lookAtTakeBack', async (input: Parameters<StudioAPI['lookAtTakeBack']>[0]) => input.workspaceId === undefined ? lookAtTakeBack(db, input) : teamResults.lookAtTakeBack(input));
  bind('expandTakeBack', async (input: Parameters<StudioAPI['expandTakeBack']>[0]) => input.workspaceId === undefined ? expandTakeBack(db, input) : teamResults.expandTakeBack(input));
  bind('picturesOfTakeBack', async (input: Parameters<StudioAPI['picturesOfTakeBack']>[0]) => input.workspaceId === undefined ? picturesOfTakeBack(db, input) : teamResults.picturesOfTakeBack(input));
  bind('testTakeBack', (input: Parameters<StudioAPI['testTakeBack']>[0]) => input.workspaceId === undefined ? testTakeBack(db, input) : teamResults.testTakeBack(input));
  bind('stopTakeBackTest', async (input: Parameters<StudioAPI['stopTakeBackTest']>[0]) => stopTakeBackTest(input));
  bind('takeBack', async (input: Parameters<StudioAPI['takeBack']>[0]) => {
    if (input.workspaceId !== undefined) return teamResults.takeBack(input);
    await requireMemberIntegrationOwner(input.cardId);
    const done = takeBack(db, input, { moved: (root, before, after) => gitUploads.note(root, before, after) });
    boardChanged(db, input.projectId, [input.cardId]);
    return done;
  });
  bind('integrationEvidence', (cardId: string) => integrationEvidence(db, cardId));
  bind('setIntegrationTestScript', (input: Parameters<StudioAPI['setIntegrationTestScript']>[0]) => setIntegrationTestScript(db, input));
  bind('attestIntegrationReview', async (input: Parameters<StudioAPI['attestIntegrationReview']>[0]) => {
    await requireMemberIntegrationOwner(input.cardId);
    return attestIntegrationReview(db, input);
  });
  bind('previewIntegrationTestScript', async (cardId: string) => {
    await requireMemberIntegrationOwner(cardId);
    return previewIntegrationTestScript(db, cardId);
  });
  bind('stopIntegrationTest', (cardId: string) => stopIntegrationTest(cardId));
  bind('runIntegrationTest', async (cardId: string, expectedScriptHash?: string,
    expectedMember?: import('../shared/integration-queue').ExpectedMemberIntegration) => {
    await requireMemberIntegrationOwner(cardId);
    return runIntegrationTest(db, cardId, undefined, expectedScriptHash, undefined, expectedMember);
  });
  bind('saveNote', (input: { projectId: string; id?: string; title: string; body: string; tags: string[]; links: string[] }) => db.saveNote(input));
  bind('memoryGitCandidates', (projectId: string) => memoryGitCandidates(db, projectId));
  bind('memoryGitSource', (input: Parameters<StudioAPI['memoryGitSource']>[0]) => memoryGitSource(db, input));
  bind('attachMemoryGitSource', (input: Parameters<StudioAPI['attachMemoryGitSource']>[0]) => attachMemoryGitSource(db, input));
  bind('removeMemoryGitSource', (input: Parameters<StudioAPI['removeMemoryGitSource']>[0]) => removeMemoryGitSource(db, input));
  bind('deleteNote', (id: string) => db.deleteNote(id));
  bind('exportMemoryVault', async (projectId: string) => {
    const snapshot = db.snapshot(projectId);
    if (!snapshot.notes.length) throw new Error('Dieses Projekt hat noch keine Memory-Notizen.');
    if (!window || window.isDestroyed()) throw new Error('Das Exportfenster ist nicht verfügbar.');
    const selection = await dialog.showOpenDialog(window, {
      title: 'Ordner für Memory-Export auswählen',
      buttonLabel: 'Neuen Exportordner hier anlegen',
      properties: ['openDirectory', 'createDirectory'],
    });
    if (selection.canceled || !selection.filePaths[0]) return null;
    const current = db.snapshot(projectId);
    return exportMemoryVaultToDirectory(current.notes, selection.filePaths[0], current.project.name);
  });
  bind('previewMemoryVaultImport', async (projectId: string) => {
    db.project(projectId);
    if (!window || window.isDestroyed()) throw new Error('Das Importfenster ist nicht verfügbar.');
    previewedVault = null;
    const selection = await dialog.showOpenDialog(window, {
      title: 'Markdown-Vault-Ordner auswählen',
      properties: ['openDirectory'],
    });
    if (selection.canceled || !selection.filePaths[0]) return null;
    const scanned = scanMemoryVault(selection.filePaths[0], db.snapshot(projectId).notes.map((item) => item.title));
    const token = randomUUID();
    previewedVault = { projectId, root: scanned.root, fingerprint: scanned.fingerprint, token };
    return { token, directoryName: basename(scanned.root), files: scanned.files, eligible: scanned.files.filter((item) => item.eligible).length };
  });
  bind('acceptMemoryVaultImport', (input: { projectId: string; token: string; keys: string[] }) => {
    if (!previewedVault || previewedVault.projectId !== input.projectId || previewedVault.token !== input.token) throw new Error('Vault bitte erneut auswählen.');
    if (!Array.isArray(input.keys) || !input.keys.length || input.keys.length > 200 || new Set(input.keys).size !== input.keys.length) throw new Error('Ungültige Dateiauswahl.');
    const scanned = scanMemoryVault(previewedVault.root, db.snapshot(input.projectId).notes.map((item) => item.title));
    if (scanned.fingerprint !== previewedVault.fingerprint) throw new Error('Vault-Dateien wurden seit der Vorschau geändert. Bitte erneut auswählen.');
    const entries = input.keys.map((key) => {
      const file = scanned.parsed.get(key);
      if (!file) throw new Error(`Datei nicht importierbar: ${String(key).slice(0, 100)}`);
      return file;
    });
    const count = db.importMemoryVaultNotes(input.projectId, entries);
    previewedVault = null;
    return { count };
  });
  const tellWindow = (channel: string, ...values: unknown[]) => { if (window && !window.isDestroyed()) window.webContents.send(channel, ...values); };
  const speech = startSpeech({ locked: () => tellWindow('studio:device-locked'), setup: setup => tellWindow('studio:speech-setup', setup) },
    testProfile ? join(app.getPath('userData'), 'speech-models') : undefined);
  app.once('will-quit', () => speech.dispose());
  feedback = startFeedback({ store: db, remote: teamRemoteClient, extensions, studio: robloxStudio, speech, window: () => window, tell: tellWindow, boardChanged: projectId => queueEngine.onBoardChanged(projectId) });
  bind('feedbackRound', (input: Parameters<StudioAPI['feedbackRound']>[0]) => feedback!.handle(input));
  bind('createFeedbackCards', (input: Parameters<StudioAPI['createFeedbackCards']>[0]) => feedback!.create(input));
  bind('feedbackPicture', (input: Parameters<StudioAPI['feedbackPicture']>[0]) => feedback!.picture(input));
  bind('cardFeedback', (input: Parameters<StudioAPI['cardFeedback']>[0]) => feedback!.cardPictures(input));
  bind('removeCardFeedbackPicture', (input: Parameters<StudioAPI['removeCardFeedbackPicture']>[0]) => feedback!.removeCardPicture(input));
  const starterPack = new StarterPack({ store: db, remote: teamRemoteClient, boardChanged: projectId => queueEngine.onBoardChanged(projectId) });
  bind('createWorkflow', (input: Parameters<StudioAPI['createWorkflow']>[0]) => starterPack.createWorkflow(input));
  bind('starterCards', (input: Parameters<StudioAPI['starterCards']>[0]) => starterPack.submit(input));
  bind('teamWorkflowPlans', (input: Parameters<StudioAPI['teamWorkflowPlans']>[0]) => starterPack.teamWorkflowPlans(input));
  bind('taskTransfer', (input: Parameters<StudioAPI['taskTransfer']>[0]) => starterPack.taskTransfer(input));
  const goals = new ProjectGoals(db, projectId => queueEngine.onBoardChanged(projectId));
  bind('projectGoals', (call: Parameters<StudioAPI['projectGoals']>[0]) => goals.handle(call));
  bind('cardQuestions', (call: Parameters<StudioAPI['cardQuestions']>[0]) => call.team ? handleTeamCardQuestions(db, teamCardQuestions, teamRemoteClient, { ...call, team: call.team }, undefined, scope => teamDecisionsFor(db.db, teamRemoteClient, scope)) : handleCardQuestions(db, call));
  sweepBlockFolders(db);
  const blocks = new BlockDesk({ store: db, remote: teamRemoteClient, extensions, studio: robloxStudio, boardChanged: projectId => queueEngine.onBoardChanged(projectId),
    checkout: async ({ projectId, team }) => (await agentSetup.localCheckout({ projectId, ...team })).checkoutPath,
    choose: async (kind, start) => {
      if (!window) throw new Error('Das Hauptfenster ist nicht verfügbar.');
      const choice = await dialog.showOpenDialog(window, { ...(start && { defaultPath: start }), properties: kind === 'folder' ? ['openDirectory'] : ['openFile', 'multiSelections', 'showHiddenFiles'] });
      return choice.canceled ? null : choice.filePaths;
    } });
  bind('buildingBlocks', () => blocks.list());
  bind('buildingBlock', (id: string) => blocks.details(id));
  bind('changeBuildingBlock', (input: Parameters<StudioAPI['changeBuildingBlock']>[0]) => blocks.change(input));
  bind('collectBlock', (call: Parameters<StudioAPI['collectBlock']>[0]) => blocks.collect(call));
  bind('blockFile', (input: Parameters<StudioAPI['blockFile']>[0]) => blocks.file(input));
  bind('saveBuildingBlock', (input: Parameters<StudioAPI['saveBuildingBlock']>[0]) => blocks.save(input));
  bind('cardBlocks', (input: Parameters<StudioAPI['cardBlocks']>[0]) => blocks.card(input));
  bind('useBuildingBlock', (input: Parameters<StudioAPI['useBuildingBlock']>[0]) => blocks.use(input));
  bind('speechSetup', () => speech.setup());
  bind('loadSpeechModel', speech.load);
  bind('cancelSpeechModel', speech.cancel);
  bind('removeSpeechModel', speech.remove);
  bind('openSpeechModelPage', speech.open);
  bind('prepareTranscription', (...[language, model]: Parameters<StudioAPI['prepareTranscription']>) => speech.dictation.prepare(language, model));
  bind('transcribe', (...[audio, language, id, model, detect]: Parameters<StudioAPI['transcribe']>) => {
    if (!(audio instanceof Uint8Array) || audio.byteLength === 0 || audio.byteLength > 8 * 1024 * 1024) throw new Error('Die Audioaufnahme muss zwischen 1 Byte und 8 MiB groß sein.');
    return speech.dictation.transcribe(audio, language, id, model, detect);
  });
  bind('previewTranscription', (...[audio, language, model, detect]: Parameters<StudioAPI['previewTranscription']>) => speech.dictation.preview(audio, language, model, detect));
  bind('cancelTranscription', (id: string) => speech.dictation.cancel(id));
  bind('browserState', () => browser?.state());
  bind('browserUse', (owner: Parameters<StudioAPI['browserUse']>[0]) => { if (owner?.kind === 'project') db.project(owner.projectId); return browser?.use(owner); });
  bind('browserForget', async (input: Parameters<StudioAPI['browserForget']>[0]) => {
    const state = await browser?.forget(input);
    cardPages?.forget(input.owner);
    return state;
  });
  bind('browserEarlier', (input: Parameters<StudioAPI['browserEarlier']>[0]) => browser?.earlier(input));
  bind('browserNavigate', (address: string) => browser?.navigate(address));
  bind('browserBack', () => browser?.back());
  bind('browserForward', () => browser?.forward());
  bind('browserReload', () => browser?.reload());
  bind('browserCapture', () => browser?.captureActive());
  bind('browserOpenExternal', () => browser?.openActiveExternally());
  bind('browserNewTab', () => browser?.newTab());
  bind('browserSelectTab', (id: string) => browser?.selectTab(id));
  bind('browserCloseTab', (id: string) => browser?.closeTab(id));
  bind('setSearchShortcuts', (combos: string[]) => browser?.setSearchShortcuts(combos));
  bind('browserSetVisible', (visible: boolean) => browser?.setVisible(visible === true));
  bind('browserSetBounds', (bounds: { x: number; y: number; width: number; height: number } | null) => browser?.setBounds(bounds));
  bind('browserCreateDiagnosticCard', (input: Parameters<StudioAPI['browserCreateDiagnosticCard']>[0]) => {
    if (!browser) throw new Error('Browser nicht verfügbar.');
    browser.requireProject(input.projectId);
    return createDiagnosticCard(db, input, browser.diagnostic(input.diagnosticId));
  });
  bind('startBugCapture', (projectId: string) => { db.project(projectId); if (!browser) throw new Error('Browser nicht verfügbar.'); return browser.startBugCapture(projectId); });
  bind('markBugResize', () => { if (!browser) throw new Error('Browser nicht verfügbar.'); return browser.markBugResize(); });
  bind('stopBugCapture', () => { if (!browser) throw new Error('Browser nicht verfügbar.'); return browser.stopBugCapture(); });
  bind('discardBugCapture', () => { if (!browser) throw new Error('Browser nicht verfügbar.'); return browser.discardBugCapture(); });
  bind('saveBugScenario', async (input: Parameters<StudioAPI['saveBugScenario']>[0]) => {
    if (!browser) throw new Error('Browser nicht verfügbar.');
    const scenario = await saveBugScenario(db, devRunner, browser.bugCaptureForToken(input.token), input);
    browser?.clearBugCapture(input.token);
    return scenario;
  });
  bind('bugScenarios', (cardId: string) => bugScenarios(db, cardId));
  bind('bugScenarioRuns', (scenarioId: string) => bugScenarioRuns(db, scenarioId));
  bind('runBugScenario', (scenarioId: string) => runBugScenario(db, devRunner, scenarioId));
  bind('designInvitationsEnabled', (projectId: string) => designInvitationsEnabled(db, projectId));
  bind('designProofs', (projectId: string) => designProofs(db, projectId));
  bind('removeLocalProof', async ({ team, projectId, runId }: Parameters<StudioAPI['removeLocalProof']>[0]) => {
    if (!team) return removeLocalProof(db, projectId, runId);
    const snapshot = await teamRemoteClient.teamDesign(team);
    if (snapshot.memberId !== team.expectedMemberId || snapshot.projectId !== projectId) throw new Error('Das Teamkonto hat sich geändert.');
    return removeLocalProof(db, projectId, runId, { workspaceId: snapshot.workspaceId, memberId: snapshot.memberId });
  });
  bind('sharedProofs', (input: Parameters<StudioAPI['sharedProofs']>[0]) => teamRemoteClient.sharedProofs(input));
  bind('hostedDesignProofs', (input: Parameters<StudioAPI['hostedDesignProofs']>[0]) => teamLocalService!.hostedDesignProofs(input));
  bind('hostedDesignProofImage', (input: Parameters<StudioAPI['hostedDesignProofImage']>[0]) => teamLocalService!.hostedDesignProofImage(input));
  bind('sharedProofImage', (input: Parameters<StudioAPI['sharedProofImage']>[0]) => teamRemoteClient.sharedProofImage(input));
  bind('previewTeamProof', (input: Parameters<StudioAPI['previewTeamProof']>[0]) => teamProofPreview.preview(input));
  bind('publishTeamProof', (input: Parameters<StudioAPI['publishTeamProof']>[0]) => teamProofPreview.publish(input));
  bind('cancelTeamProof', (input: Parameters<StudioAPI['cancelTeamProof']>[0]) => teamProofPreview.cancel(input));
  bind('removeTeamProof', (input: Parameters<StudioAPI['removeTeamProof']>[0]) => teamProofPreview.remove(input));
  bind('teamDesignProofs', async (scope: Parameters<StudioAPI['teamDesignProofs']>[0]) => {
    const snapshot = await teamRemoteClient.teamDesign(scope);
    if (snapshot.memberId !== scope.expectedMemberId) throw new Error('Das Teamkonto hat sich geändert.');
    return designProofs(db, snapshot.projectId, { workspaceId: snapshot.workspaceId, memberId: snapshot.memberId });
  });
  bind('teamDesignGuide', (scope: Parameters<StudioAPI['teamDesignGuide']>[0]) => teamRemoteClient.teamDesign(scope));
  bind('discussTeamDesign', (input: Parameters<StudioAPI['discussTeamDesign']>[0]) => discussTeamDesign(db, teamRemoteClient, input));
  bind('decideTeamDesign', async (input: Parameters<StudioAPI['decideTeamDesign']>[0]) => {
    const result = await teamRemoteClient.teamDesign(input, input);
    if (!result.ownerGuide) throw new Error('Designregeln konnten nicht gespeichert werden.');
    return result.ownerGuide;
  });
  bind('designGuide', async (projectId: string) => {
    await teamLocalService!.hostedProjectOwner(projectId);
    return designGuide(db, projectId);
  });
  bind('discussDesign', async (input: Parameters<StudioAPI['discussDesign']>[0]) => {
    await teamLocalService!.hostedProjectOwner(input.projectId);
    return discussDesign(db, input);
  });
  bind('decideDesignGuide', async (input: Parameters<StudioAPI['decideDesignGuide']>[0]) => {
    await teamLocalService!.hostedProjectOwner(input.projectId);
    return decideDesignGuide(db, input);
  });
  const projectStyles = new ProjectStyleService({ store: db, remote: teamRemoteClient, owner: projectId => teamLocalService!.hostedProjectOwner(projectId) });
  bind('projectStyle', (input: Parameters<StudioAPI['projectStyle']>[0]) => projectStyles.handle(input));
  bind('stylePicture', (input: Parameters<StudioAPI['stylePicture']>[0]) => projectStyles.picture(input));
  bind('cardStyle', (input: Parameters<StudioAPI['cardStyle']>[0]) => projectStyles.card(input));
  const creations = new CreationService({ store: db, extensions, remote: teamRemoteClient, owner: projectId => teamLocalService!.hostedProjectOwner(projectId), raster: rasterIcon, browse: url => shell.openExternal(url), changed: projectId => queueEngine.onBoardChanged(projectId),
    committed: (root, before, after) => gitUploads.note(root, before, after) });
  app.once('before-quit', () => creations.dispose());
  bind('creations', (input: Parameters<StudioAPI['creations']>[0]) => creations.handle(input));
  bind('cardCreations', (input: Parameters<StudioAPI['cardCreations']>[0]) => creations.card(input));
  const placement = new StudioPlacement(robloxStudio, creations, () => extensions.enabled('studio-models'));
  const insert = new TeamModelInsert(robloxStudio, creations, teamRemoteClient, () => extensions.enabled('studio-models'));
  bind('mountCreation', (input: Parameters<StudioAPI['mountCreation']>[0]) =>
    (input?.action === 'inspect' ? input.live === true : typeof input?.token === 'string' && input.token.startsWith('team:'))
      ? insert.request(input) : placement.request(input));
  bind('previewCreation', (input: Parameters<StudioAPI['previewCreation']>[0]) =>
    previewCreation(creations, input, () => extensions.enabled('studio-models')));
  bind('saveCreation', (input: Parameters<StudioAPI['saveCreation']>[0]) => saveCreationFile(creations, input, window, smoke ? smokeDataDirectory : null));
  bind('addCreationFile', (input: Parameters<StudioAPI['addCreationFile']>[0]) => addCreationFile(creations, input, window));
  bind('creationContent', (input: Parameters<StudioAPI['creationContent']>[0]) => creations.content(input));
  bind('setDesignInvitationsEnabled', (input: Parameters<StudioAPI['setDesignInvitationsEnabled']>[0]) => setDesignInvitationsEnabled(db, input));
  bind('dismissDesignInvitation', (input: Parameters<StudioAPI['dismissDesignInvitation']>[0]) => dismissDesignInvitation(db, input));
  bind('checkCardDisclosure', (cardId: string) => disclosures.check(cardId));
  bind('cardDisclosureCurrent', (input: Parameters<StudioAPI['cardDisclosureCurrent']>[0]) => disclosures.current(input));
  bind('stopCardDisclosure', (cardId: string) => disclosures.cancelCard(cardId));
  bind('cardDisclosureMonitor', (input: Parameters<StudioAPI['cardDisclosureMonitor']>[0]) => disclosures.monitor(input));
  bind('setDisclosureMonitorEnabled', (input: Parameters<StudioAPI['setDisclosureMonitorEnabled']>[0]) => disclosures.setMonitor(input));
  bind('dismissDisclosureNotice', (input: Parameters<StudioAPI['dismissDisclosureNotice']>[0]) => dismissDisclosureNotice(db, input));
  bind('previewDesignDelivery', (input: Parameters<StudioAPI['previewDesignDelivery']>[0]) => designDelivery.preview(input));
  bind('submitDesignDelivery', (input: Parameters<StudioAPI['submitDesignDelivery']>[0]) => designDelivery.submit(input));
  bind('cancelDesignDelivery', (input: Parameters<StudioAPI['cancelDesignDelivery']>[0]) => designDelivery.cancel(input));
  bind('cardProofReview', (cardId: string) => cardProofReview(db, cardId));
  bind('previewVisualCheck', (input: Parameters<StudioAPI['previewVisualCheck']>[0]) => visualChecks.preview(input));
  bind('startVisualCheck', (input: Parameters<StudioAPI['startVisualCheck']>[0]) => visualChecks.start(input));
  bind('stopVisualCheck', (input: Parameters<StudioAPI['stopVisualCheck']>[0]) => visualChecks.stop(input));
  bind('cardQaReports', (cardId: string) => cardQaReports(db, cardId));
  bind('runCardQa', (input: Parameters<StudioAPI['runCardQa']>[0]) => runCardQa(db, input));
  bind('runCardQaBatch', (input: Parameters<StudioAPI['runCardQaBatch']>[0]) => runCardQaBatch(db, input));
  bind('cardQaScreenshot', (input: Parameters<StudioAPI['cardQaScreenshot']>[0]) => cardQaScreenshot(db, input));
  const explanations = new RunExplanations({ store: db, remote: teamRemoteClient, ownDiff: target => previewOwnResultDiff(teamRemoteClient, teamMemberDevice.deviceId(), db.worktreeBase, target) });
  bind('runExplanation', (input: Parameters<StudioAPI['runExplanation']>[0]) => explanations.handle(input));
  bind('resultPictures', (input: Parameters<StudioAPI['resultPictures']>[0]) => resultPictures(db, input));
  bind('resultPicture', (input: Parameters<StudioAPI['resultPicture']>[0]) => resultPicture(db, input, smallerPicture));
  bind('listProjectQaCaptures', (projectId: string) => listProjectQaCaptures(db, projectId));
  bind('startTeamReviewRoom', async (input: Parameters<StudioAPI['startTeamReviewRoom']>[0]) => {
    teamReviewHttp ??= new TeamReviewHttp(db);
    await teamReviewHttp.start();
    const created = createTeamReviewRoom(db, input);
    return { room: created.room, invite: created.invite, reviewerSecret: created.reviewerSecret, url: teamReviewHttp.reviewUrl(created.reviewerSecret) };
  });
  bind('teamReviewRooms', (cardId: string) => teamReviewRooms(db, cardId));
  bind('teamReviewInvites', (roomId: string) => teamReviewInvites(db, roomId));
  bind('teamReviewComments', (roomId: string) => teamReviewComments(db, roomId));
  bind('teamReviewRevision', (roomId: string) => teamReviewRevision(db, roomId));
  bind('teamReviewImage', (roomId: string) => `data:image/png;base64,${teamReviewImage(db, roomId).toString('base64')}`);
  bind('newTeamReviewInvite', async (input: Parameters<StudioAPI['newTeamReviewInvite']>[0]) => {
    teamReviewHttp ??= new TeamReviewHttp(db);
    await teamReviewHttp.start();
    const created = createTeamReviewInvite(db, input);
    return { invite: created.invite, reviewerSecret: created.reviewerSecret, url: teamReviewHttp.reviewUrl(created.reviewerSecret) };
  });
  bind('newTailnetTeamReviewInvite', async (input: Parameters<StudioAPI['newTailnetTeamReviewInvite']>[0]) => {
    const ip = await activeTailnetIPv4();
    if (tailnetReviewIp && tailnetReviewIp !== ip) { tailnetReviewHttp?.close(); tailnetReviewHttp = null; }
    tailnetReviewHttp ??= new TeamReviewHttp(db, ip, new Set());
    tailnetReviewIp = ip;
    await tailnetReviewHttp.start();
    const created = createTeamReviewInvite(db, input);
    tailnetReviewHttp.allowSecret(created.reviewerSecret);
    return { invite: created.invite, reviewerSecret: created.reviewerSecret, url: tailnetReviewHttp.reviewUrl(created.reviewerSecret) };
  });
  bind('revokeTeamReviewInvite', (input: Parameters<StudioAPI['revokeTeamReviewInvite']>[0]) => revokeTeamReviewInvite(db, input));
  bind('closeTeamReviewRoom', (roomId: string) => closeTeamReviewRoom(db, roomId));
  bind('openTeamReviewInvite', async (input: Parameters<StudioAPI['openTeamReviewInvite']>[0]) => {
    resolveTeamReviewInvite(db, input.secret);
    const listener = input.transport === 'local' ? teamReviewHttp : input.transport === 'tailnet' ? tailnetReviewHttp : null;
    if (!listener) throw new Error('Review listener is not running.');
    await shell.openExternal(listener.reviewUrl(input.secret));
  });
  bind('copyTeamReviewInvite', (input: Parameters<StudioAPI['copyTeamReviewInvite']>[0]) => {
    resolveTeamReviewInvite(db, input.secret);
    const listener = input.transport === 'local' ? teamReviewHttp : input.transport === 'tailnet' ? tailnetReviewHttp : null;
    if (!listener) throw new Error('Review listener is not running.');
    clipboard.writeText(listener.reviewUrl(input.secret));
  });
  bind('createTeamBoardInvite', async (input: Parameters<StudioAPI['createTeamBoardInvite']>[0]) => {
    db.project(input.projectId);
    let listener: TeamBoardHttp;
    if (input.transport === 'local') {
      teamBoardHttp ??= new TeamBoardHttp(db);
      listener = teamBoardHttp;
    } else if (input.transport === 'tailnet') {
      const ip = await activeTailnetIPv4();
      if (tailnetBoardIp && tailnetBoardIp !== ip) { tailnetBoardHttp?.close(); tailnetBoardHttp = null; }
      tailnetBoardHttp ??= new TeamBoardHttp(db, ip);
      tailnetBoardIp = ip;
      listener = tailnetBoardHttp;
    } else throw new Error('Choose a local or Tailscale board link.');
    await listener.start();
    const created = createTeamBoardInvite(db, input);
    listener.allowSecret(created.secret);
    return { ...created, url: listener.url(created.secret) };
  });
  bind('teamBoardInvites', (projectId: string) => teamBoardInvites(db, projectId));
  bind('teamBoardComments', (projectId: string) => teamBoardComments(db, projectId));
  bind('teamBoardCardComments', (input: Parameters<StudioAPI['teamBoardCardComments']>[0]) => teamBoardCardComments(db, input));
  bind('revokeTeamBoardInvite', (input: Parameters<StudioAPI['revokeTeamBoardInvite']>[0]) => revokeTeamBoardInvite(db, input));
  bind('openTeamBoardInvite', async (input: Parameters<StudioAPI['openTeamBoardInvite']>[0]) => {
    resolveTeamBoardInvite(db, input.secret);
    const listener = input.transport === 'local' ? teamBoardHttp : input.transport === 'tailnet' ? tailnetBoardHttp : null;
    if (!listener) throw new Error('Board listener is not running.');
    await shell.openExternal(listener.url(input.secret));
  });
  bind('copyTeamBoardInvite', (input: Parameters<StudioAPI['copyTeamBoardInvite']>[0]) => {
    resolveTeamBoardInvite(db, input.secret);
    const listener = input.transport === 'local' ? teamBoardHttp : input.transport === 'tailnet' ? tailnetBoardHttp : null;
    if (!listener) throw new Error('Board listener is not running.');
    clipboard.writeText(listener.url(input.secret));
  });
  bind('qaCoverageRoutes', (projectId: string) => qaCoverageRoutes(db, projectId));
  bind('saveQaCoverageRoute', (input: Parameters<StudioAPI['saveQaCoverageRoute']>[0]) => saveQaCoverageRoute(db, input));
  bind('removeQaCoverageRoute', (input: Parameters<StudioAPI['removeQaCoverageRoute']>[0]) => removeQaCoverageRoute(db, input));
  bind('runQaCoverageCell', (input: Parameters<StudioAPI['runQaCoverageCell']>[0]) => runQaCoverageCell(db, input));
  bind('previewQaFixCard', (input: Parameters<StudioAPI['previewQaFixCard']>[0]) => previewQaFixCard(db, input));
  bind('createQaFixCard', (input: Parameters<StudioAPI['createQaFixCard']>[0]) => createQaFixCard(db, input));
  bind('designSelections', (projectId: string) => designSelections(db, projectId));
  bind('listProjectWireframes', (projectId: string) => listProjectWireframes(db, projectId));
  bind('cardWireframe', (input: Parameters<StudioAPI['cardWireframe']>[0]) => cardWireframe(db, input));
  bind('exportWireframePng', async (input: Parameters<StudioAPI['exportWireframePng']>[0]) => {
    if (!window || window.isDestroyed()) throw new Error('Das Exportfenster ist nicht verfügbar.');
    const card = db.card(input.cardId);
    if (card.projectId !== input.projectId) throw new Error('Karte gehört zu einem anderen Projekt.');
    db.project(input.projectId);
    const image = checkedWireframePng(input);
    if (nativeImage.createFromBuffer(image).isEmpty()) throw new Error('Das PNG-Bild lässt sich nicht lesen.');
    if (smoke && smokeDataDirectory) {
      const file = join(smokeDataDirectory, `wireframe-${input.artboard}.png`);
      writeWireframePngExclusive(file, image);
      return { file };
    }
    const choice = await dialog.showSaveDialog(window, { title: 'Zeichenfläche als PNG speichern', defaultPath: wireframeExportFilename(card.title, input.artboard), filters: [{ name: 'PNG-Bild', extensions: ['png'] }] });
    if (choice.canceled || !choice.filePath) return null;
    if (db.card(input.cardId).projectId !== input.projectId) throw new Error('Karte gehört inzwischen zu einem anderen Projekt.');
    writeWireframePngExclusive(choice.filePath, image);
    return { file: choice.filePath };
  });
  bind('saveCardWireframe', async (input: Parameters<StudioAPI['saveCardWireframe']>[0]) => {
    if (smoke) await new Promise((resolve) => setTimeout(resolve, 180));
    return saveCardWireframe(db, input);
  });
  bind('approveCardWireframe', (input: Parameters<StudioAPI['approveCardWireframe']>[0]) => approveCardWireframe(db, input));
  bind('proposeCardWireframe', (input: Parameters<StudioAPI['proposeCardWireframe']>[0]) => proposeCardWireframe(db, input));
  bind('listWireframeComponents', (projectId: string) => listWireframeComponents(db, projectId));
  bind('saveWireframeComponent', (input: Parameters<StudioAPI['saveWireframeComponent']>[0]) => saveWireframeComponent(db, input));
  bind('removeWireframeComponent', (input: Parameters<StudioAPI['removeWireframeComponent']>[0]) => removeWireframeComponent(db, input));
  bind('designStateRoutes', (projectId: string) => designStateRoutes(db, projectId));
  bind('saveDesignStateRoute', (input: Parameters<StudioAPI['saveDesignStateRoute']>[0]) => saveDesignStateRoute(db, input));
  bind('removeDesignStateRoute', (input: Parameters<StudioAPI['removeDesignStateRoute']>[0]) => removeDesignStateRoute(db, input));
  bind('openDesignStateRoute', (input: Parameters<StudioAPI['openDesignStateRoute']>[0]) => {
    if (!designInspector) throw new Error('Design-Vorschau ist nicht verfügbar.');
    if (designInspector.state().themePreview) throw new Error('Setze zuerst die flüchtige Theme-Vorschau zurück.');
    const route = designStateRoute(db, input);
    return designInspector.start({ projectId: input.projectId, url: route.url });
  });
  bind('designInspectionState', () => designInspector?.state());
  bind('designInspectionApplyThemePreview', (input: Parameters<StudioAPI['designInspectionApplyThemePreview']>[0]) => designInspector?.applyThemePreview(input));
  bind('designInspectionResetThemePreview', (projectId: string) => designInspector?.resetThemePreview(projectId));
  bind('designInspectionApplyElementPreview', (input: Parameters<StudioAPI['designInspectionApplyElementPreview']>[0]) => designInspector?.applyElementPreview(input));
  bind('designInspectionResetElementPreview', (projectId: string) => designInspector?.resetElementPreview(projectId));
  bind('designInspectionStart', (input: Parameters<StudioAPI['designInspectionStart']>[0]) => designInspector?.start(input));
  bind('designInspectionArm', (projectId: string) => designInspector?.arm(projectId));
  bind('designInspectionSelectSelector', (input: Parameters<StudioAPI['designInspectionSelectSelector']>[0]) => designInspector?.selectSelector(input.projectId, input.selector));
  bind('designInspectionCheckA11y', (input: Parameters<StudioAPI['designInspectionCheckA11y']>[0]) => designInspector?.checkA11y(input.projectId, input.selectionId));
  bind('designInspectionSetBounds', (bounds: Parameters<StudioAPI['designInspectionSetBounds']>[0]) => designInspector?.setBounds(bounds));
  bind('designInspectionSetVisible', (visible: boolean) => designInspector?.setVisible(visible === true));
  bind('designViewportCapture', (projectId: string) => designInspector?.captureViewports(projectId));
  bind('designViewportCancel', (projectId: string) => designInspector?.cancelViewportCapture(projectId));
  bind('previewOutputErrors', (input: Parameters<StudioAPI['previewOutputErrors']>[0]) => previewOutputErrors(db, input));
  bind('createOutputErrorCard', (input: Parameters<StudioAPI['createOutputErrorCard']>[0]) => createOutputErrorCard(db, input));
}

async function runF06VisibleSmoke(smokeWindow: BrowserWindow, smokeStore: StudioStore, milestoneProjectId: string): Promise<void> {
  // Exercise the card's visible revision controls against a live, synthetic CLI.
  // Capture what the interactive process reads. A terminal echo can wrap, redraw or omit parts of the input.
  const f06Script = join(smokeDataDirectory!, 'f06-agent.cjs'), f06Input = join(smokeDataDirectory!, 'f06-input.txt');
  writeFileSync(f06Script, [
    "const { appendFileSync } = require('node:fs');",
    'process.stdin.setRawMode(true);',
    "process.stdin.on('data', chunk => appendFileSync(process.argv[2], chunk));",
  ].join('\n'));
  const f06Agent = smokeStore.saveAgent({ name: 'F06 synthetic CLI', kind: 'custom', command: 'node',
    args: [f06Script, f06Input], model: null, enabled: true });
  const f06Card = smokeStore.createCard({ projectId: milestoneProjectId, columnId: smokeStore.snapshot(milestoneProjectId).columns[0]!.id,
    title: 'Export CSV and PDF', description: 'Create PDF and CSV reports.' });
  const f06Worktree = ensureCardWorktree(smokeStore, f06Card.id);
  mkdirSync(join(f06Worktree.cwd, 'src'), { recursive: true });
  const f06Source = join(f06Worktree.cwd, 'src', 'f06-export.ts');
  const f06SourceContent = "export const reportFormat = 'PDF';\n";
  writeFileSync(f06Source, f06SourceContent);
  execFileSync('git', ['-C', f06Worktree.cwd, 'add', '--', 'src/f06-export.ts'], { windowsHide: true });
  execFileSync('git', ['-C', f06Worktree.cwd, '-c', 'user.name=Synthetic', '-c', 'user.email=synthetic@example.invalid',
    'commit', '-qm', 'Add synthetic PDF report'], { windowsHide: true });
  const f06SourceHash = createHash('sha256').update(f06SourceContent).digest('hex');
  const f06Session = runner!.start({ cardId: f06Card.id, agentId: f06Agent.id, useWorktree: true });
  if (smokeStore.session(f06Session.id).state !== 'running') throw new Error('F06 synthetic CLI did not start.');
  const readTurn = async (after: number, label: string) => {
    for (let attempt = 0; attempt < 160; attempt++) {
      const input = existsSync(f06Input) ? readFileSync(f06Input, 'utf8').slice(after) : '';
      if (input.endsWith('\r')) return input;
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    throw new Error(`F06 live CLI did not receive the complete ${label} and Enter.`);
  };
  const original = await readTurn(0, 'original task');
  if (!original.includes('Create PDF and CSV reports.')) throw new Error('F06 live CLI received the wrong original scope.');
  await new Promise<void>((resolve) => { smokeWindow.webContents.once('did-finish-load', () => resolve()); smokeWindow.webContents.reload(); });
  const f06Revision = await smokeWindow.webContents.executeJavaScript(`(async () => {
    const cardId = ${JSON.stringify(f06Card.id)};
    const projectId = ${JSON.stringify(milestoneProjectId)};
    const sourceHash = ${JSON.stringify(f06SourceHash)};
    const wait = async (predicate, label) => {
      for (let i = 0; i < 300; i++) { const result = await predicate(); if (result) return result; await new Promise((resolve) => setTimeout(resolve, 50)); }
      throw new Error('F06 UI smoke timed out: ' + label);
    };
    const project = await wait(() => document.querySelector('.sidebar-projects .project-switcher-trigger:not(.is-compact)'), 'project picker');
    project.click();
    const choice = await wait(() => [...document.querySelectorAll('.project-switcher-panel .project-switcher-project > button:first-child')]
      .find((item) => item.getAttribute('aria-label') === 'Meilenstein-Vorschau auswählen'), 'milestone project');
    choice.click();
    await wait(() => document.querySelector('.sidebar-projects .project-switcher-trigger')?.getAttribute('aria-label') === 'Projekt auswählen: Meilenstein-Vorschau', 'selected project');
    const nav = [...document.querySelectorAll('nav[aria-label="Hauptnavigation"] button')]
      .find((item) => item.querySelector('.nav-label')?.textContent?.trim() === 'Board');
    if (!nav) throw new Error('F06 board navigation missing.');
    nav.click();
    const card = await wait(() => document.getElementById('board-card-' + cardId), 'visible card');
    card.click();
    const panel = await wait(() => document.querySelector('.card-drawer .task-revisions'), 'revision panel');
    panel.querySelector('summary')?.click();
    // Opening the panel schedules its own history read. Another IPC response
    // cannot tell us whether the visible editor has accepted that history.
    await wait(() => {
      const title = panel.querySelector('form input');
      const [description, reason] = panel.querySelectorAll('form textarea');
      return panel.isConnected && panel.open && title?.value === ${JSON.stringify(f06Card.title)}
        && description?.value === ${JSON.stringify(f06Card.description)} && reason?.value === ''
        && [title, description, reason].every(field => !field.readOnly && !field.disabled);
    }, 'editable revision form');
    const inputSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
    const textSetter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set;
    const title = panel.querySelector('input');
    const [description, reason] = panel.querySelectorAll('textarea');
    if (!inputSetter || !textSetter || !title || !description || !reason) throw new Error('F06 revision controls missing.');
    const changes = [
      [title, inputSetter, 'Export CSV only'],
      [description, textSetter, 'Create CSV reports. F06_SCOPE_CHANGED_ONLY'],
      [reason, textSetter, 'PDF export was removed from the request.'],
    ];
    for (const [field, setter, value] of changes) {
      setter.call(field, value);
      field.dispatchEvent(new Event('input', { bubbles: true }));
      await new Promise(resolve => setTimeout(resolve, 0));
      if (!field.isConnected || field.value !== value) throw new Error('F06 editor did not retain the requested input.');
    }
    const confirm = await wait(() => changes.every(([field, , value]) => field.isConnected && field.value === value)
      && panel.querySelector('button[type="submit"]:not(:disabled)'), 'confirm revision');
    confirm.click();
    const history = await wait(async () => {
      const value = await window.studio.taskRevisionHistory({ projectId, cardId });
      return value.revisions[0]?.delivery === 'prepared' ? value : null;
    }, 'prepared revision');
    const revision = history.revisions[0];
    if (revision.fromTitle !== 'Export CSV and PDF' || revision.toTitle !== 'Export CSV only'
      || revision.reason !== 'PDF export was removed from the request.' || revision.sourceSessionId !== ${JSON.stringify(f06Session.id)})
      throw new Error('F06 old/new/reason or source session was not persisted.');
    const row = await wait(() => panel.querySelector('.task-revision'), 'visible revision');
    if (!row.textContent?.includes('Bereitgestellt') || !row.textContent.includes(revision.reason)) throw new Error('F06 prepared status or reason not visible.');
    row.querySelector('details summary')?.click();
    if (!row.textContent?.includes('Export CSV and PDF') || !row.textContent.includes('F06_SCOPE_CHANGED_ONLY'))
      throw new Error('F06 comparison omitted old or new scope.');
    const inspect = await wait(() => [...row.querySelectorAll('button')]
      .find((button) => button.textContent?.includes('Bereinigung prüfen') && !button.disabled), 'cleanup inspection button');
    inspect.click();
    const match = await wait(() => row.querySelector('.task-cleanup-matches li'), 'source cleanup evidence');
    if (!match.textContent?.includes('src/f06-export.ts:1') || !match.textContent.includes(sourceHash.slice(0, 12))
      || match.querySelector('code[title]')?.getAttribute('title') !== sourceHash)
      throw new Error('F06 cleanup evidence omitted file, line or complete hash.');
    if (row.querySelector('.task-cleanup-preview button')) throw new Error('F06 cleanup preview offered an automatic action.');
    const submit = await wait(() => [...row.querySelectorAll('button')]
      .find((button) => button.textContent?.includes('An diesen laufenden Agenten senden') && !button.disabled), 'send to source session');
    submit.click();
    await wait(async () => (await window.studio.taskRevisionHistory({ projectId, cardId })).revisions[0]?.delivery === 'submitted', 'submitted revision');
    await wait(() => row.textContent?.includes('An Terminal geschrieben'), 'visible submitted status');
    return revision.id;
  })()`);
  const revised = await readTurn(original.length, 'revised task');
  if (revised !== [
    'Task revision 1, confirmed by the user. The new scope supersedes the earlier one.',
    'Current title: Export CSV only',
    'Current description: Create CSV reports. F06_SCOPE_CHANGED_ONLY',
    'Reason: PDF export was removed from the request.',
    'Check existing work before removing it. Please explain what still applies and what needs another check.',
  ].join('\n') + '\r') throw new Error('F06 live CLI received a different revision.');
  await new Promise<void>((resolve) => { smokeWindow.webContents.once('did-finish-load', () => resolve()); smokeWindow.webContents.reload(); });
  await smokeWindow.webContents.executeJavaScript(`(async () => {
    const projectId = ${JSON.stringify(milestoneProjectId)};
    const cardId = ${JSON.stringify(f06Card.id)};
    const revisionId = ${JSON.stringify(f06Revision)};
    const wait = async (predicate, label) => {
      for (let i = 0; i < 300; i++) { const result = await predicate(); if (result) return result; await new Promise((resolve) => setTimeout(resolve, 50)); }
      throw new Error('F06 reload timed out: ' + label);
    };
    const picker = await wait(() => document.querySelector('.sidebar-projects .project-switcher-trigger:not(.is-compact)'), 'project picker');
    picker.click();
    const choice = await wait(() => [...document.querySelectorAll('.project-switcher-panel .project-switcher-project > button:first-child')]
      .find((item) => item.getAttribute('aria-label') === 'Meilenstein-Vorschau auswählen'), 'milestone project');
    choice.click();
    await wait(() => document.querySelector('.sidebar-projects .project-switcher-trigger')?.getAttribute('aria-label') === 'Projekt auswählen: Meilenstein-Vorschau', 'selected project');
    const nav = await wait(() => [...document.querySelectorAll('nav[aria-label="Hauptnavigation"] button')]
      .find((item) => item.querySelector('.nav-label')?.textContent?.trim() === 'Board'), 'Board navigation');
    nav.click();
    const card = await wait(() => document.getElementById('board-card-' + cardId), 'reloaded card');
    card.click();
    const panel = await wait(() => document.querySelector('.card-drawer .task-revisions'), 'reloaded revision panel');
    panel.querySelector('summary')?.click();
    const row = await wait(() => panel.querySelector('.task-revision'), 'reloaded revision');
    if (!row.textContent?.includes('An Terminal geschrieben') || !row.textContent.includes('PDF export was removed from the request.'))
      throw new Error('F06 delivery or reason disappeared after renderer reload.');
    const persisted = (await window.studio.taskRevisionHistory({ projectId, cardId })).revisions[0];
    if (persisted?.id !== revisionId || persisted.targetSessionId !== ${JSON.stringify(f06Session.id)})
      throw new Error('F06 persisted delivery points to another session.');
    return true;
  })()`);
  const f06Second = confirmTaskRevision(smokeStore, { projectId: milestoneProjectId, cardId: f06Card.id,
    expectedContentRevision: taskRevisionHistory(smokeStore, { projectId: milestoneProjectId, cardId: f06Card.id }).contentRevision,
    title: 'Export CSV with header', description: 'Create CSV reports with headers.', reason: 'The consumer needs headers.' }).revisions[0]!;
  runner!.stop(f06Session.id);
  if (smokeStore.session(f06Session.id).state !== 'stopped') throw new Error('F06 old CLI did not stop.');
  let rejectedStoppedDelivery = false;
  try { submitTaskRevision(smokeStore, runner!, { projectId: milestoneProjectId, cardId: f06Card.id,
    revisionId: f06Second.id, sessionId: f06Session.id }); }
  catch (error) { rejectedStoppedDelivery = String(error).includes('no longer running'); }
  if (!rejectedStoppedDelivery || taskRevisionHistory(smokeStore, { projectId: milestoneProjectId, cardId: f06Card.id }).revisions[0]?.delivery !== 'prepared')
    throw new Error('F06 stopped session accepted or changed a prepared revision.');
  await new Promise<void>((resolve) => { smokeWindow.webContents.once('did-finish-load', () => resolve()); smokeWindow.webContents.reload(); });
  await smokeWindow.webContents.executeJavaScript(`(async () => {
    const cardId = ${JSON.stringify(f06Card.id)};
    const wait = async (predicate, label) => {
      for (let i = 0; i < 300; i++) { const result = await predicate(); if (result) return result; await new Promise((resolve) => setTimeout(resolve, 50)); }
      throw new Error('F06 stopped-state UI timed out: ' + label);
    };
    const picker = await wait(() => document.querySelector('.sidebar-projects .project-switcher-trigger:not(.is-compact)'), 'project picker');
    picker.click();
    const choice = await wait(() => [...document.querySelectorAll('.project-switcher-panel .project-switcher-project > button:first-child')]
      .find((item) => item.getAttribute('aria-label') === 'Meilenstein-Vorschau auswählen'), 'milestone project');
    choice.click();
    await wait(() => document.querySelector('.sidebar-projects .project-switcher-trigger')?.getAttribute('aria-label') === 'Projekt auswählen: Meilenstein-Vorschau', 'selected project');
    const nav = await wait(() => [...document.querySelectorAll('nav[aria-label="Hauptnavigation"] button')]
      .find((item) => item.querySelector('.nav-label')?.textContent?.trim() === 'Board'), 'Board navigation');
    nav.click();
    const card = await wait(() => document.getElementById('board-card-' + cardId), 'revised card');
    card.click();
    const panel = await wait(() => document.querySelector('.card-drawer .task-revisions'), 'revision panel');
    panel.querySelector('summary')?.click();
    const current = await wait(() => panel.querySelector('.task-revision'), 'prepared revision');
    if (!current.textContent?.includes('Bereitgestellt') || !current.textContent.includes('The consumer needs headers.')
      || !current.textContent.includes('Der ursprüngliche Lauf ist nicht mehr aktiv'))
      throw new Error('F06 stopped-session state is not explained in the card.');
    if ([...current.querySelectorAll('button')].some((button) => button.textContent?.includes('An diesen laufenden Agenten senden')))
      throw new Error('F06 stopped session still offers delivery.');
    return true;
  })()`);
}

async function runDesignPreviewSmoke(smokeWindow: BrowserWindow, smokeStore: StudioStore, projectPath: string): Promise<void> {
  const desktopScreenshot = process.env.BRANCHLOOM_DESIGN_PREVIEW_SCREENSHOT;
  const narrowScreenshot = process.env.BRANCHLOOM_DESIGN_PREVIEW_MOBILE_SCREENSHOT;
  if (!desktopScreenshot || !narrowScreenshot) throw new Error('Design preview requires desktop and narrow screenshot destinations.');
  const project = smokeStore.createProject({ name: 'Design sample', path: projectPath });
  const column = smokeStore.snapshot(project.id).columns[0];
  if (!column) throw new Error('Synthetic design project has no board column.');
  const card = smokeStore.createCard({ projectId: project.id, columnId: column.id,
    title: 'Workspace navigation', description: 'A synthetic card for visual review.' });
  await new Promise<void>((resolve, reject) => {
    smokeWindow.webContents.once('did-finish-load', () => resolve());
    smokeWindow.webContents.once('did-fail-load', (_event, _code, detail) => reject(new Error(detail)));
    smokeWindow.webContents.reload();
  });
  await smokeWindow.webContents.executeJavaScript(`(async () => {
    const wait = async (predicate, label) => {
      for (let attempt = 0; attempt < 120; attempt += 1) { const found = predicate(); if (found) return found; await new Promise((resolve) => setTimeout(resolve, 50)); }
      throw new Error('Design preview timed out: ' + label);
    };
    const select = await wait(() => document.querySelector('#project-select'), 'project selector');
    const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')?.set;
    if (!(select instanceof HTMLSelectElement) || !setter) throw new Error('Project selector is unavailable.');
    setter.call(select, ${JSON.stringify(project.id)});
    select.dispatchEvent(new Event('change', { bubbles: true }));
    const nav = await wait(() => [...document.querySelectorAll('nav[aria-label="Hauptnavigation"] button')].find((button) => button.querySelector('.nav-label')?.textContent?.trim() === 'Design'), 'Design navigation');
    nav.click();
    const cardButton = await wait(() => [...document.querySelectorAll('.design-overview-start-cards button')].find((button) => button.textContent?.includes(${JSON.stringify(card.title)})), 'synthetic card in Design overview');
    cardButton.click();
    const starter = await wait(() => [...document.querySelectorAll('.task-wireframe-start-actions button')].find((button) => button.textContent?.includes('Fenstergerüst vorbereiten') && !button.disabled), 'starter wireframe');
    starter.click();
    await wait(() => document.querySelector('.design-inspection.wireframe-focus .task-wireframe-canvas'), 'focused artboard');
    const firstLayer = await wait(() => document.querySelector('.task-wireframe-layers li button'), 'editable layer');
    firstLayer.click();
    await wait(() => document.querySelector('.task-wireframe-geometry'), 'selected properties');
    document.querySelector('.design-inspection.wireframe-focus')?.scrollTo(0, 0);
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    return true;
  })()`);
  const originalSize = smokeWindow.getSize();
  try {
    smokeWindow.setSize(1440, 900);
    await new Promise((resolve) => setTimeout(resolve, 150));
    writeFileSync(desktopScreenshot, (await smokeWindow.capturePage()).toPNG());
    smokeWindow.setSize(430, 760);
    await smokeWindow.webContents.executeJavaScript(`(() => { document.querySelector('.design-inspection.wireframe-focus')?.scrollTo(0, 0); return new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))); })()`);
    await new Promise((resolve) => setTimeout(resolve, 150));
    writeFileSync(narrowScreenshot, (await smokeWindow.capturePage()).toPNG());
    smokeWindow.setContentSize(1440, 900);
    await new Promise<void>(resolve => {
      smokeWindow.webContents.once('did-finish-load', () => resolve());
      smokeWindow.webContents.reload();
    });
    await smokeDesignGuide(smokeWindow, smokeStore, project.id, dirname(desktopScreenshot));
  } finally {
    smokeWindow.setSize(originalSize[0]!, originalSize[1]!);
  }
}

async function runBoardActualSmoke(smokeWindow: BrowserWindow, smokeStore: StudioStore, projectPath: string): Promise<void> {
  const outputDirectory = process.env.BRANCHLOOM_BOARD_ACTUAL_OUTPUT;
  if (!outputDirectory || !isAbsolute(outputDirectory)) throw new Error('Actual Board smoke needs an absolute screenshot directory.');
  mkdirSync(outputDirectory, { recursive: true });
  const projectRoot = join(projectPath, 'board-project');
  mkdirSync(projectRoot, { recursive: true });
  writeFileSync(join(projectRoot, 'README.md'), '# Synthetic Board project\n');
  execFileSync('git', ['init', '-q', projectRoot], { windowsHide: true });
  execFileSync('git', ['-C', projectRoot, 'add', 'README.md'], { windowsHide: true });
  execFileSync('git', ['-C', projectRoot, '-c', 'user.name=Synthetic', '-c', 'user.email=synthetic@example.invalid',
    'commit', '-qm', 'Initial synthetic Board project'], { windowsHide: true });
  const project = smokeStore.createProject({ name: 'Board sample', path: projectRoot });
  const columns = smokeStore.snapshot(project.id).columns;
  const first = columns[0]; const second = columns[1];
  if (!first || !second) throw new Error('Actual Board smoke needs two columns.');
  const examples = [
    { columnId: first.id, title: 'Review the account flow', description: 'Check the first setup path with a new profile.', priority: 'high' as const, labels: ['Onboarding'] },
    { columnId: first.id, title: 'Write the setup guide', description: 'Explain local CLI sign-in and the review step.', priority: 'medium' as const, labels: ['Docs'] },
    { columnId: second.id, title: 'Inspect the board layout', description: 'Verify the narrow table and card details.', priority: 'low' as const, labels: ['Interface'] },
  ];
  const created = examples.map((item) => smokeStore.createCard({ projectId: project.id, ...item }));
  smokeStore.updateCard({ id: created[0]!.id, plannedDueDate: '2026-12-09', planningArea: 'Onboarding',
    nextStep: 'Check the setup path in the running app' });
  smokeStore.updateCard({ id: created[1]!.id, planningArea: 'Docs', nextStep: 'Review the setup instructions' });
  smokeStore.updateCard({ id: created[2]!.id, planningArea: 'Interface' });
  await new Promise<void>((resolve, reject) => {
    smokeWindow.webContents.once('did-finish-load', () => resolve());
    smokeWindow.webContents.once('did-fail-load', (_event, _code, detail) => reject(new Error(detail)));
    smokeWindow.webContents.reload();
  });
  await smokeWindow.webContents.executeJavaScript(`(async () => {
    const wait = async (predicate, label) => {
      for (let attempt = 0; attempt < 120; attempt += 1) {
        const found = predicate(); if (found) return found;
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      throw new Error('Actual Board timed out: ' + label);
    };
    const select = await wait(() => document.querySelector('#project-select'), 'project selector');
    const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')?.set;
    if (!(select instanceof HTMLSelectElement) || !setter) throw new Error('Project selector unavailable.');
    setter.call(select, ${JSON.stringify(project.id)});
    select.dispatchEvent(new Event('change', { bubbles: true }));
    await wait(() => document.querySelectorAll('.board-card-wrap .task-card').length === 3, 'real Kanban cards');
    return true;
  })()`);
  const variants = [
    { file: 'kanban-light.png', width: 1440, height: 900, layout: 'kanban', theme: 'light' },
    { file: 'table-light.png', width: 1440, height: 900, layout: 'table', theme: 'light' },
    { file: 'table-dark.png', width: 1440, height: 900, layout: 'table', theme: 'dark' },
    { file: 'table-narrow.png', width: 430, height: 760, layout: 'table', theme: 'light' },
  ] as const;
  for (const variant of variants) {
    smokeWindow.setSize(variant.width, variant.height);
    const result = await smokeWindow.webContents.executeJavaScript(`(async () => {
      document.documentElement.dataset.theme = ${JSON.stringify(variant.theme)};
      const desired = ${JSON.stringify(variant.layout)};
      const button = [...document.querySelectorAll('.board-layout-switch button')]
        .find((item) => item.textContent?.trim() === (desired === 'table' ? 'Tabelle' : 'Kanban'));
      if (!(button instanceof HTMLButtonElement)) throw new Error('Board layout control missing.');
      button.click();
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      const table = document.querySelector('.planner-table-view');
      const rows = table?.querySelectorAll('tbody tr').length ?? 0;
      const cards = document.querySelectorAll('.board-card-wrap .task-card').length;
      const overflow = Math.max(document.documentElement.scrollWidth, document.body.scrollWidth) - document.documentElement.clientWidth;
       const controls = desired === 'table' ? [...document.querySelectorAll('.board-group-switch button, .board-table-sort select, .board-filter-options > summary')] : [];
       const controlOverlap = controls.some((control, index) => {
         const a = control.getBoundingClientRect();
         return controls.slice(index + 1).some((other) => {
           const b = other.getBoundingClientRect();
           return Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1
             && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1;
         });
       });
       return { rows, cards, overflow, controlOverlap, layout: desired, theme: document.documentElement.dataset.theme };
    })()`);
     if (result.overflow > 1 || result.controlOverlap || result.theme !== variant.theme ||
      (variant.layout === 'table' ? result.rows !== 3 || result.cards !== 0 : result.cards !== 3)) {
      throw new Error(`Actual Board ${variant.file} failed: ${JSON.stringify(result)}`);
    }
    await new Promise((resolve) => setTimeout(resolve, 120));
    writeFileSync(join(outputDirectory, variant.file), (await smokeWindow.capturePage()).toPNG());
    if (variant.layout === 'kanban') {
      const panResult = await smokeWindow.webContents.executeJavaScript(`(() => {
        const scroll = document.querySelector('.board-scroll');
        if (!(scroll instanceof HTMLElement) || scroll.scrollWidth - scroll.clientWidth < 150) throw new Error('Kanban has no horizontal scroll range.');
        const bounds = scroll.getBoundingClientRect();
        const x = bounds.left + Math.min(500, bounds.width / 2);
        const y = bounds.bottom - 100;
        const blank = document.elementFromPoint(x, y);
        if (!scroll.contains(blank) || !blank.matches('.board-scroll, .board-columns, .column-body')) throw new Error('No empty Kanban surface next to the cards.');
        const capture = scroll.setPointerCapture;
        const hasCapture = scroll.hasPointerCapture;
        scroll.setPointerCapture = () => {};
        scroll.hasPointerCapture = () => false;
        scroll.scrollLeft = 0;
        try {
          const pointer = (type, clientX) => new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: 71, pointerType: 'mouse', button: 0, clientX, clientY: y });
          blank.dispatchEvent(pointer('pointerdown', x));
          scroll.dispatchEvent(pointer('pointermove', x - 180));
          scroll.dispatchEvent(pointer('pointerup', x - 180));
          return { scrollLeft: scroll.scrollLeft, panning: scroll.classList.contains('is-panning'), dragPreview: Boolean(document.querySelector('.board-drag-preview')) };
        } finally {
          scroll.setPointerCapture = capture;
          scroll.hasPointerCapture = hasCapture;
        }
      })()`);
      if (panResult.scrollLeft < 150 || panResult.panning || panResult.dragPreview) throw new Error(`Kanban background pan failed: ${JSON.stringify(panResult)}`);
    }
  }
  // The profile also names the cloud access, here in the longest words it has. On every page the search field stays in the middle, ends before the first control and keeps room for its own words.
  for (const page of ['Whiteboard', 'Board']) for (const width of [1200, 1240, 1300, 1440]) {
    smokeWindow.setSize(width, 900);
    const header = await smokeWindow.webContents.executeJavaScript(`(async () => {
      const board = ${page === 'Board'}, shown = () => !!document.querySelector('.topbar .topbar-search-slot') && !document.querySelector('.topbar .project-pause-button') === board;
      if (!shown()) [...document.querySelectorAll('nav[aria-label="Hauptnavigation"] button')].find((item) => item.querySelector('.nav-label')?.textContent?.trim() === ${JSON.stringify(page)})?.click();
      for (let attempt = 0; attempt < 120 && !shown(); attempt += 1) await new Promise((resolve) => setTimeout(resolve, 50));
      const field = document.querySelector('.topbar-search-slot'), profile = field?.parentElement.lastElementChild;
      if (!shown() || !profile?.matches('.account-trigger, .topbar-profile')) throw new Error('Project header missing.');
      const looks = profile.className, plan = document.createElement('span');
      plan.className = 'cloud-plan-badge'; plan.innerHTML = '<svg width="13" height="13"></svg><span>Облако, бета</span>';
      profile.classList.add('topbar-profile', 'has-cloud-plan'); profile.append(plan);
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      const box = field.getBoundingClientRect(), bar = field.closest('.topbar').getBoundingClientRect();
      const covered = [...field.parentElement.children].filter((item) => item !== field && item.checkVisibility() && item.getBoundingClientRect().left < box.right)
        .map((item) => item.className || item.tagName);
      plan.remove(); profile.className = looks;
      return { page: ${JSON.stringify(page)}, width: innerWidth, field: Math.round(box.width), offCenter: Math.round((box.left + box.right - bar.left - bar.right) / 2), covered };
    })()`);
    if (header.covered.length || header.offCenter || header.field < 200) throw new Error(`The header leaves the project search no room: ${JSON.stringify(header)}`);
  }
  smokeWindow.setSize(1440, 900);
  await smokeWindow.webContents.executeJavaScript(`(async () => {
    const wait = async (predicate, label) => {
      for (let attempt = 0; attempt < 120; attempt += 1) {
        const found = predicate(); if (found) return found;
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      throw new Error('Actual Board timed out: ' + label);
    };
    // Long enough for everything that slides in.
    const settled = () => new Promise((resolve) => setTimeout(resolve, 400));
    const show = async (name) => (await wait(() => [...document.querySelectorAll('nav[aria-label="Hauptnavigation"] button')]
      .find((item) => item.querySelector('.nav-label')?.textContent?.trim() === name), name + ' navigation')).click();
    (await wait(() => document.querySelector('.planner-table-view tr[data-card-id=${JSON.stringify(created[0]!.id)}] .planner-table-task button'), 'card in the table')).click();
    const card = await wait(() => document.querySelector('.card-drawer .drawer-content'), 'open card');
    await settled();
    card.scrollTop = card.scrollHeight;
    await settled();
    if (card.scrollTop < 40) throw new Error('The open card is too short to scroll.');
    // The tabs stay at the upper edge. In a gap above them the text of the card would show again.
    const tabs = card.querySelector('.card-tabs-bar').getBoundingClientRect(), edge = card.getBoundingClientRect().top;
    if (!document.elementFromPoint(tabs.left + 30, edge + 4)?.closest('.card-tabs-bar')) throw new Error('The card shows its text above the tabs: ' + [edge, tabs.top]);
    document.querySelector('.card-drawer .drawer-header button[aria-label="Karte schließen"]').click();
    await show('Whiteboard');
    const tray = await wait(() => document.querySelector('[data-wb-inbox="toggle"]'), 'tray of the whiteboard');
    if (tray.getAttribute('aria-expanded') !== 'true') tray.click();
    (await wait(() => document.querySelector('.wb-inbox [data-wb-board-map="preview"]'), 'placement by column')).click();
    const panel = await wait(() => document.querySelector('.wb-board-map-panel:has([data-wb-board-map="sync"])'), 'cards for the placement');
    await settled();
    // This panel is wider than the tray that holds it. It lies in front of the tools.
    const box = panel.getBoundingClientRect(), covered = [];
    for (let x = box.left + 8; x < box.right - 4; x += 16) for (let y = box.top + 8; y < box.bottom - 4; y += 16)
      if (!document.elementFromPoint(x, y)?.closest('.wb-board-map-panel')) covered.push([Math.round(x), Math.round(y)]);
    if (covered.length) throw new Error('Whiteboard tools cover the placement by column at ' + covered.length + ' places: ' + JSON.stringify(covered.slice(0, 3)));
    await show('Board');
    await wait(() => document.querySelector('.planner-table-view'), 'table after the whiteboard');
    return true;
  })()`);
  await smokeWindow.webContents.executeJavaScript(`(async () => {
    const wait = async (predicate, label) => {
      for (let attempt = 0; attempt < 120; attempt += 1) {
        const found = predicate(); if (found) return found;
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      throw new Error('Actual Board timed out: ' + label);
    };
    const cardId = ${JSON.stringify(created[0]!.id)};
    const row = await wait(() => document.querySelector('.planner-table-view tr[data-card-id="' + cardId + '"]'), 'planned card row');
    const edit = row.querySelector('.planner-table-edit-trigger');
    if (!(edit instanceof HTMLButtonElement)) throw new Error('Inline planner edit control is missing.');
    edit.click();
    const form = await wait(() => document.querySelector('.planner-table-edit-row form'), 'inline planner form');
    const inputs = form.querySelectorAll('input');
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
    if (inputs.length !== 3 || !setter) throw new Error('Inline planner inputs are missing.');
    setter.call(inputs[0], 'Review'); inputs[0].dispatchEvent(new Event('input', { bubbles: true }));
    setter.call(inputs[1], 'Confirm the setup path'); inputs[1].dispatchEvent(new Event('input', { bubbles: true }));
    setter.call(inputs[2], '2026-12-10'); inputs[2].dispatchEvent(new Event('input', { bubbles: true }));
    const save = await wait(() => form.querySelector('button[type="submit"]:not(:disabled)'), 'inline planner save');
    save.click();
    await wait(() => document.querySelector('.planner-table-view tr[data-card-id="' + cardId + '"][data-area="Review"]'), 'saved planning area');
    if (!document.querySelector('.planner-table-view tr[data-card-id="' + cardId + '"]')?.textContent?.includes('Confirm the setup path'))
      throw new Error('Saved next step is not visible in the table.');
    const priority = document.querySelector('.planner-table-view tr[data-card-id="' + cardId + '"] .planner-table-priority-select');
    const prioritySetter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')?.set;
    if (!(priority instanceof HTMLSelectElement) || !prioritySetter) throw new Error('Inline table priority is missing.');
    prioritySetter.call(priority, 'urgent'); priority.dispatchEvent(new Event('change', { bubbles: true }));
    for (let attempt = 0; attempt < 120; attempt += 1) {
      if ((await window.studio.snapshot(${JSON.stringify(project.id)})).cards.find((item) => item.id === cardId)?.priority === 'urgent') break;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    return true;
  })()`);
  const savedPlan = smokeStore.card(created[0]!.id);
  if (savedPlan.planningArea !== 'Review' || savedPlan.nextStep !== 'Confirm the setup path' || savedPlan.plannedDueDate !== '2026-12-10' || savedPlan.priority !== 'urgent'
    || smokeStore.snapshot(project.id).sessions.length !== 0) {
    throw new Error('Inline table edit did not persist the card plan.');
  }
  await new Promise<void>((resolve, reject) => {
    smokeWindow.webContents.once('did-finish-load', () => resolve());
    smokeWindow.webContents.once('did-fail-load', (_event, _code, detail) => reject(new Error(detail)));
    smokeWindow.webContents.reload();
  });
  await smokeWindow.webContents.executeJavaScript(`(async () => {
    const cardId = ${JSON.stringify(created[0]!.id)};
    const projectId = ${JSON.stringify(project.id)};
    const wait = async (predicate, label) => {
      for (let attempt = 0; attempt < 120; attempt += 1) {
        const found = predicate(); if (found) return found;
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      throw new Error('Actual Board timed out after reload: ' + label);
    };
    const select = await wait(() => document.querySelector('#project-select'), 'project selector');
    const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')?.set;
    if (!(select instanceof HTMLSelectElement) || !setter) throw new Error('Project selector unavailable after reload.');
    setter.call(select, projectId); select.dispatchEvent(new Event('change', { bubbles: true }));
    const table = await wait(() => document.querySelector('.planner-table-view'), 'table after reload');
    const row = await wait(() => table.querySelector('tr[data-card-id="' + cardId + '"][data-area="Review"]'), 'saved area after reload');
    if (!row.textContent?.includes('Confirm the setup path')) throw new Error('Saved next step missing after reload.');
    if (row.querySelector('time')?.getAttribute('datetime') !== '2026-12-10') throw new Error('Saved date missing after reload.');
    if (row.querySelector('.planner-table-priority-select')?.value !== 'urgent') throw new Error('Saved priority missing after reload.');
    return true;
  })()`);
  await smokeWindow.webContents.executeJavaScript(`(async () => {
    const row = document.querySelector('.planner-table-view tr[data-card-id=${JSON.stringify(created[0]!.id)}]');
    const edit = row?.querySelector('.planner-table-edit-trigger');
    if (!(edit instanceof HTMLButtonElement)) throw new Error('Planner edit missing after reload.');
    edit.click();
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    if (!document.querySelector('.planner-table-edit-row form')) throw new Error('Planner form missing after reload.');
    return true;
  })()`);
  writeFileSync(join(outputDirectory, 'table-editing.png'), (await smokeWindow.capturePage()).toPNG());
  smokeWindow.setSize(430, 760);
  const narrowEdit = await smokeWindow.webContents.executeJavaScript(`(async () => {
    const form = document.querySelector('.planner-table-edit-row form');
    if (!form) throw new Error('Narrow planner form is missing.');
    form.scrollIntoView({ block: 'center' });
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    return Math.max(document.documentElement.scrollWidth, document.body.scrollWidth) - document.documentElement.clientWidth;
  })()`);
  if (narrowEdit > 1) throw new Error(`Narrow planner form overflows by ${narrowEdit}px.`);
  writeFileSync(join(outputDirectory, 'table-editing-narrow.png'), (await smokeWindow.capturePage()).toPNG());
  await smokeWindow.webContents.executeJavaScript(`(async () => {
    const form = document.querySelector('.planner-table-edit-row form');
    form?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    if (document.querySelector('.planner-table-edit-row form')) throw new Error('Escape did not close the planner form.');
    return true;
  })()`);
  const agent = smokeStore.agents().find((item) => item.kind === 'codex');
  if (!agent) throw new Error('Actual Board smoke needs the default Codex agent.');
  const session = smokeStore.createSession({ cardId: created[0]!.id, agentId: agent.id });
  let launchGit = captureRunGit(projectRoot, 'project');
  if (!launchGit.head || launchGit.dirty === null) launchGit = captureRunGit(projectRoot, 'project');
  if (!launchGit.head || launchGit.dirty === null) throw new Error('Actual Board could not capture the fixture Git base.');
  recordSessionLaunch(smokeStore, { sessionId: session.id, agentName: agent.name, agentKind: agent.kind,
    mode: 'one-shot', configuredModel: null, configuredEffort: null, profileArgumentCount: 0,
    sources: ['card-text'], promptDelivery: 'argv', git: launchGit });
  smokeStore.appendOutput(session.id, 'Read the setup route and checked the visible form.\n');
  smokeStore.finishSession(session.id, 'exited', 0);
  writeFileSync(join(projectRoot, 'synthetic-result.txt'), 'Synthetic Board result\n');
  // This fixture has no running writer. Retry an unavailable Git snapshot once before testing the renderer.
  if (!await recordSessionGitResult(smokeStore, session.id, projectRoot)
    && !await recordSessionGitResult(smokeStore, session.id, projectRoot))
    throw new Error('Actual Board could not capture the fixture Git result before reload.');
  const savedGit = sessionRunEvidence(smokeStore, { projectId: project.id, sessionId: session.id }).gitResult;
  if (!savedGit?.files.includes('synthetic-result.txt') || savedGit.git.head !== launchGit.head)
    throw new Error('Actual Board did not persist the expected file on the original Git base.');
  await new Promise<void>((resolve, reject) => {
    smokeWindow.webContents.once('did-finish-load', () => resolve());
    smokeWindow.webContents.once('did-fail-load', (_event, _code, detail) => reject(new Error(detail)));
    smokeWindow.webContents.reload();
  });
  smokeWindow.setSize(1440, 900);
  await smokeWindow.webContents.executeJavaScript(`(async () => {
    const wait = async (predicate, label) => {
      for (let attempt = 0; attempt < 120; attempt += 1) {
        const found = predicate(); if (found) return found;
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      throw new Error('Actual Board timed out: ' + label);
    };
    const select = await wait(() => document.querySelector('#project-select'), 'project selector after reload');
    const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')?.set;
    if (!(select instanceof HTMLSelectElement) || !setter) throw new Error('Project selector unavailable.');
    setter.call(select, ${JSON.stringify(project.id)});
    select.dispatchEvent(new Event('change', { bubbles: true }));
    const toggle = await wait(() => document.querySelector('.board-session-toggle'), 'session dock');
    if (toggle.getAttribute('aria-expanded') !== 'false' ||
      !toggle.textContent?.includes('0 aktiv · 1 zuletzt') ||
      !toggle.getAttribute('aria-label')?.includes('1 zuletzt gespeicherter lokaler Lauf')) {
      throw new Error('Collapsed session dock did not count the saved finished run after reload.');
    }
    if (toggle.getAttribute('aria-expanded') !== 'true') toggle.click();
    const detail = await wait(() => document.querySelector('.board-session-detail'), 'saved session detail');
    if (!detail.textContent?.includes('Review the account flow') ||
      !detail.textContent?.includes('Read the setup route')) throw new Error('Session dock did not show the saved card and observed output.');
    const now = detail.querySelector('.board-session-now');
    const timeline = detail.querySelector('.board-session-timeline');
    const summary = timeline?.querySelector('summary');
    if (!now?.textContent?.includes('Read the setup route') || !(timeline instanceof HTMLDetailsElement)
      || !(summary instanceof HTMLElement) || timeline.open) throw new Error('Compact session activity is missing.');
    await wait(() => document.querySelector('.board-session-git-result')?.textContent?.includes('synthetic-result.txt'), 'saved Git result');
    summary.click();
    if (!timeline.open || !timeline.textContent?.includes('Prozess gestartet')) throw new Error('Session activity details did not open.');
    summary.click();
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    return true;
  })()`);
  writeFileSync(join(outputDirectory, 'sessions-light.png'), (await smokeWindow.capturePage()).toPNG());
  smokeWindow.setSize(430, 760);
  const narrowDock = await smokeWindow.webContents.executeJavaScript(`(async () => {
    const toggle = document.querySelector('.board-session-toggle');
    const detail = document.querySelector('.board-session-detail');
    if (!toggle || !detail) throw new Error('Narrow session dock is missing.');
    toggle.scrollIntoView({ block: 'start' });
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    toggle.click();
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const collapsedOverflow = Math.max(document.documentElement.scrollWidth, document.body.scrollWidth) - document.documentElement.clientWidth;
    const collapsedSummary = toggle.textContent;
    const summaryFits = toggle.querySelector('strong')?.getBoundingClientRect().right <= toggle.getBoundingClientRect().right;
    toggle.click();
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    return { overflow: Math.max(document.documentElement.scrollWidth, document.body.scrollWidth) - document.documentElement.clientWidth,
      detailWidth: detail.getBoundingClientRect().width, viewportWidth: document.documentElement.clientWidth,
      collapsedOverflow, collapsedSummary, summaryFits };
  })()`);
  if (narrowDock.overflow > 1 || narrowDock.collapsedOverflow > 1 || !narrowDock.summaryFits ||
    !narrowDock.collapsedSummary?.includes('0 aktiv · 1 zuletzt') || narrowDock.detailWidth > narrowDock.viewportWidth) {
    throw new Error(`Narrow session dock overflow: ${JSON.stringify(narrowDock)}`);
  }
  writeFileSync(join(outputDirectory, 'sessions-narrow.png'), (await smokeWindow.capturePage()).toPNG());
  const terminalSession = smokeStore.createSession({ cardId: created[0]!.id, agentId: agent.id });
  smokeStore.appendOutput(terminalSession.id, '\x1b[?1049h\x1b[2J\x1b[HBranchloom Agent\r\n\x1b[2;1HAlter Schritt\x1b[2;1H\x1b[2KGeprüfter Schritt\r\n\x1b[4;1HZum Speichern bereit.');
  smokeStore.finishSession(terminalSession.id, 'exited', 0);
  await new Promise<void>((resolve, reject) => {
    smokeWindow.webContents.once('did-finish-load', () => resolve());
    smokeWindow.webContents.once('did-fail-load', (_event, _code, detail) => reject(new Error(detail)));
    smokeWindow.webContents.reload();
  });
  smokeWindow.setSize(1440, 900);
  await smokeWindow.webContents.executeJavaScript(`(async () => {
    const wait = async (predicate, label) => {
      for (let attempt = 0; attempt < 120; attempt += 1) {
        const found = predicate(); if (found) return found;
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      throw new Error('Actual activity timed out: ' + label);
    };
    const select = await wait(() => document.querySelector('#project-select'), 'project selector');
    const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')?.set;
    if (!(select instanceof HTMLSelectElement) || !setter) throw new Error('Project selector unavailable.');
    setter.call(select, ${JSON.stringify(project.id)});
    select.dispatchEvent(new Event('change', { bubbles: true }));
    const historyNav = await wait(() => document.querySelector('.side-nav .nav-item[aria-label="Verlauf"]'), 'history navigation');
    historyNav.click();
    const activity = await wait(() => document.querySelector('[data-history-view="activity"]'), 'activity navigation');
    activity.click();
    await new Promise((resolve) => setTimeout(resolve, 150));
    const open = await wait(() => [...document.querySelectorAll('.activity-item button')].find((item) => item.textContent?.includes('Verlauf ansehen')), 'saved session action');
    open.click();
    await wait(() => document.querySelector('.activity-terminal-output .session-terminal .xterm-screen'), 'rendered terminal replay');
    const exportButton = await wait(() => [...document.querySelectorAll('.activity-transcript-dialog button')].find((item) => item.textContent?.includes('Ausschnitt als Text speichern') && !item.disabled), 'terminal text export');
    if (!exportButton || document.querySelector('.activity-transcript-output') || document.querySelector('.activity-transcript-switch')?.textContent?.includes('Codex-Rohereignisse'))
      throw new Error('Interactive terminal was presented as a raw text log.');
    return true;
  })()`);
  const transcriptStillOpen = await smokeWindow.webContents.executeJavaScript(`(async () => {
    await new Promise((resolve) => setTimeout(resolve, 1000));
    const dialog = document.querySelector('.activity-transcript-dialog');
    const terminal = dialog?.querySelector('.activity-terminal-output .session-terminal .xterm-screen');
    const bounds = dialog?.getBoundingClientRect();
    return Boolean(terminal && bounds && bounds.width > 100 && bounds.height > 100 && getComputedStyle(dialog).visibility === 'visible');
  })()`);
  if (!transcriptStillOpen) throw new Error('Saved terminal dialog closed before screenshot.');
  // After reload the hidden window can still hold a pre-reload frame.
  smokeWindow.webContents.setBackgroundThrottling(false);
  for (const [file, width, height, theme] of [
    ['activity-terminal.png', 1440, 900, 'light'],
    ['activity-terminal-dark.png', 1440, 900, 'dark'],
    ['activity-terminal-narrow.png', 430, 760, 'light'],
    ['activity-terminal-narrow-dark.png', 430, 760, 'dark'],
  ] as const) {
    smokeWindow.setSize(width, height);
    const result = await smokeWindow.webContents.executeJavaScript(`(async () => {
      document.documentElement.dataset.theme = ${JSON.stringify(theme)};
      await document.fonts.ready;
      const dialog = document.querySelector('.activity-transcript-dialog');
      const terminal = dialog?.querySelector('.activity-terminal-output .session-terminal');
      const actions = dialog?.querySelector('.dialog-actions');
      const backdrop = dialog?.closest('.modal-backdrop');
      if (!actions || !terminal || !backdrop || !terminal.querySelector('.xterm-screen'))
        throw new Error('Missing terminal replay or actions.');
      const button = actions.querySelector('button.primary-button');
      for (const animation of [...backdrop.getAnimations(), ...dialog.getAnimations()]) animation.finish();
      await new Promise(resolve => setTimeout(resolve, 120));
      const rect = button.getBoundingClientRect();
      return {
        overlap: terminal.getBoundingClientRect().bottom - actions.getBoundingClientRect().top,
        overflow: dialog.scrollWidth - dialog.clientWidth,
        clipped: dialog.scrollHeight - dialog.clientHeight,
        topCovered: backdrop.contains(document.elementFromPoint(innerWidth / 2, 20)),
        reachable: button.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2)),
      };
    })()`);
    if (result.overlap > 0.5 || result.overflow > 1 || result.clipped > 1 || !result.topCovered || !result.reachable)
      throw new Error(`Terminal layout failed for ${file}: ${JSON.stringify(result)}`);
    await smokeWindow.capturePage();
    smokeWindow.webContents.invalidate();
    await new Promise(resolve => setTimeout(resolve, 220));
    writeFileSync(join(outputDirectory, file), (await smokeWindow.capturePage()).toPNG());
  }
}

async function runBoardDesignPreviewSmoke(previewWindow: BrowserWindow): Promise<void> {
  const outputDirectory = process.env.BRANCHLOOM_BOARD_PREVIEW_OUTPUT;
  if (!outputDirectory || !isAbsolute(outputDirectory)) throw new Error('Board preview needs an absolute screenshot directory.');
  mkdirSync(outputDirectory, { recursive: true });
  await previewWindow.webContents.executeJavaScript(`(async () => {
    for (let attempt = 0; attempt < 100; attempt += 1) {
      if (document.querySelector('.board-study .study-task-row')) return true;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    throw new Error('Synthetic board preview did not render.');
  })()`);
  const variants = [
    { file: 'table-light-area.png', width: 1440, height: 900, view: 'table', group: 'area', theme: 'light' },
    { file: 'table-light-stage.png', width: 1440, height: 900, view: 'table', group: 'stage', theme: 'light' },
    { file: 'kanban-light.png', width: 1440, height: 900, view: 'kanban', group: 'stage', theme: 'light' },
    { file: 'table-dark-stage.png', width: 1440, height: 900, view: 'table', group: 'stage', theme: 'dark' },
    { file: 'kanban-dark.png', width: 1440, height: 900, view: 'kanban', group: 'stage', theme: 'dark' },
    { file: 'table-light-narrow.png', width: 430, height: 760, view: 'table', group: 'area', theme: 'light' },
    { file: 'table-dark-narrow.png', width: 430, height: 760, view: 'table', group: 'area', theme: 'dark' },
  ] as const;
  for (const variant of variants) {
    previewWindow.setSize(variant.width, variant.height);
    const result = await previewWindow.webContents.executeJavaScript(`(async () => {
      const click = (selector) => {
        const button = document.querySelector(selector);
        if (!(button instanceof HTMLButtonElement)) throw new Error('Missing preview control: ' + selector);
        button.click();
      };
      if (document.querySelector('.board-study')?.dataset.previewTheme !== ${JSON.stringify(variant.theme)}) click('[data-preview-action="theme"]');
      click('[data-preview-action="${variant.view}"]');
      await new Promise((resolve) => setTimeout(resolve, 40));
      if (${JSON.stringify(variant.view)} === 'table') click('[data-preview-action="group-${variant.group}"]');
      await new Promise((resolve) => setTimeout(resolve, 90));
      const root = document.querySelector('.board-study');
      const width = document.documentElement.clientWidth;
      const overflow = Math.max(document.documentElement.scrollWidth, document.body.scrollWidth) - width;
      const rows = document.querySelectorAll('.study-task-row').length;
      const cards = document.querySelectorAll('.study-kanban-card').length;
      const groupCount = document.querySelectorAll('.study-table-group').length;
      const search = document.querySelector('.study-local-search input');
      if (!(search instanceof HTMLInputElement)) throw new Error('Board search is missing.');
      search.focus();
      if (document.activeElement !== search) throw new Error('Board search cannot receive focus.');
      search.blur();
      return { theme: root?.dataset.previewTheme, view: root?.dataset.previewView, group: root?.dataset.previewGroup,
        overflow, rows, cards, groupCount, hasAgentDock: Boolean(document.querySelector('.study-agent-dock')) };
    })()`);
    if (result.theme !== variant.theme || result.view !== variant.view || result.overflow > 1 || !result.hasAgentDock || (variant.view === 'table' ? result.rows !== 8 || result.groupCount !== (variant.group === 'area' ? 3 : 4) : result.cards !== 8)) {
      throw new Error(`Board preview ${variant.file} failed: ${JSON.stringify(result)}`);
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
    writeFileSync(join(outputDirectory, variant.file), (await previewWindow.capturePage()).toPNG());
  }
  await previewWindow.webContents.executeJavaScript(`(async () => {
    if (document.querySelector('.study-table')?.textContent?.includes('Technischer Kontext')) throw new Error('Technical details leaked into table.');
    const row = document.querySelector('.study-task-row');
    if (!(row instanceof HTMLButtonElement)) throw new Error('Preview task is not keyboard reachable.');
    row.click();
    await new Promise((resolve) => setTimeout(resolve, 40));
    const drawer = document.querySelector('.study-detail[role="dialog"]');
    if (!drawer?.textContent?.includes('Technischer Kontext')) throw new Error('Task detail did not open.');
    if (document.activeElement?.getAttribute('aria-label') !== 'Details schließen') throw new Error('Drawer close control did not receive focus.');
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await new Promise((resolve) => setTimeout(resolve, 40));
    if (document.querySelector('.study-detail')) throw new Error('Escape did not close task detail.');
    return true;
  })()`);
}

function createWindow(): void {
  const place = new WindowPlace(app.getPath('userData'), 'main', screen);
  window = new BrowserWindow({
    ...place.options({ width: 1500, height: 930 }),
    minWidth: 420,
    minHeight: 650,
    show: !smoke,
    title: boardDesignPreview ? 'Branchloom · Board design preview' : testProfile ? `Branchloom · Testprofil ${testProfile}` : 'Branchloom',
    icon: join(__dirname, '..', '..', 'assets', 'branchloom.ico'),
    backgroundColor: '#f6f7f5',
    webPreferences: {
      preload: join(__dirname, 'preload.js'),
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      backgroundThrottling: !(smokeWhiteboard || smokeTeamWorkspace || smokeTeamExternal || boardActualSmoke),
    },
  });
  // Smoke runs measure fixed sizes and must not depend on an earlier run.
  if (!smoke) place.follow(window);
  // The bar only has the English menu that Electron brings along, with an exit that asks nobody. Its shortcuts keep working.
  if (process.platform !== 'darwin') window.setMenuBarVisibility(false);
  // On macOS the app and its agents go on without a window.
  if (!smoke && process.platform !== 'darwin') window.on('close', event => { if (!appClosing.mayClose()) event.preventDefault(); });
  // Windows is shutting down and waits for nobody.
  window.on('session-end', () => appClosing.allow());
  // The bar of a feedback round is a window too and would keep the app open. What was said so far is saved.
  window.on('closed', () => feedback?.recorder.stopRecording());
  // The page sets its own title. The window of a test profile must stay recognizable beside the usual one.
  if (testProfile) window.on('page-title-updated', event => event.preventDefault());
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  // A smoke run has to fail when its window does.
  if (!smoke) recoverWindow(window.webContents);
  window.webContents.on('did-finish-load', () => {
    reminderDesktop?.windowReady();
    if (!pendingJoinLink || !window || window.isDestroyed()) return;
    pendingJoinLink = false;
    window.webContents.send('studio:open-team-invitation');
  });
  // Only the app itself may load again, for example after a failure on screen.
  window.webContents.on('will-navigate', event => { if (event.url !== window?.webContents.getURL()) event.preventDefault(); });
  window.webContents.on('did-start-navigation', () => stopAllTeamDraftWatches());
  browser = new StudioBrowser(window, (state) => {
    if (window && !window.isDestroyed()) window.webContents.send('studio:browser-state', state);
  }, () => {
    if (window && !window.isDestroyed()) window.webContents.send('studio:browser-search-shortcut');
  }, new BrowserSessionPersistence(app.getPath('userData')), cardPages && { ...cardPreviewPorts(mustStore(), devEnvironmentRunner!), visited: (cardId, address) => cardPages?.visited(cardId, address) });
  designInspector = new DesignInspector(window, mustStore(), (selection) => {
    if (window && !window.isDestroyed()) window.webContents.send('studio:design-selection', selection);
  });
  // `npm start` runs the built renderer from source, while `npm run dev`
  // explicitly opts into Vite. Electron's app.isPackaged is false in both
  // source modes, so it cannot decide this on its own.
  if (boardDesignPreview) void window.loadFile(join(__dirname, '../../dist/renderer/index.html'), { query: { preview: 'board-design' } });
  else if (!app.isPackaged && process.env.JARVIS_STUDIO_DEV_SERVER === '1') void window.loadURL('http://127.0.0.1:5181');
  else void window.loadFile(join(__dirname, '../../dist/renderer/index.html'));
  if (boardActualSmoke) {
    window.webContents.once('did-finish-load', () => {
      void runBoardActualSmoke(window!, mustStore(), smokeDataDirectory!).then(() => {
        process.stdout.write(`STUDIO_SMOKE_BOARD_ACTUAL_OK ${process.env.BRANCHLOOM_BOARD_ACTUAL_OUTPUT}\n`);
        app.quit();
      }).catch((error: unknown) => { console.error('STUDIO_SMOKE_BOARD_ACTUAL_FAILED', error); app.exit(1); });
    });
  } else if (boardDesignPreviewSmoke) {
    window.webContents.once('did-finish-load', () => {
      void runBoardDesignPreviewSmoke(window!).then(() => {
        process.stdout.write(`STUDIO_SMOKE_BOARD_DESIGN_PREVIEW_OK ${process.env.BRANCHLOOM_BOARD_PREVIEW_OUTPUT}\n`);
        app.quit();
      }).catch((error: unknown) => { console.error('STUDIO_SMOKE_BOARD_DESIGN_PREVIEW_FAILED', error); app.exit(1); });
    });
  } else if (smokeDesignPreview) {
    window.webContents.once('did-finish-load', () => {
      void runDesignPreviewSmoke(window!, mustStore(), smokeDataDirectory!).then(() => {
        process.stdout.write('STUDIO_SMOKE_DESIGN_PREVIEW_OK\n');
        app.quit();
      }).catch((error: unknown) => { console.error('STUDIO_SMOKE_DESIGN_PREVIEW_FAILED', error); app.exit(1); });
    });
  } else if (smokeTeamWorkspace) {
    window.webContents.once('did-finish-load', () => {
      void runTeamWorkspaceVisibleSmoke(window!, mustStore(), smokeDataDirectory!, teamLocalService!).then(() => {
        process.stdout.write('STUDIO_SMOKE_TEAM_WORKSPACE_OK\n');
        app.quit();
      }).catch((error: unknown) => {
        // Do not lose the diagnostic to app.exit while stderr is a pipe on Windows.
        const detail = error instanceof Error ? error.stack ?? error.message : String(error);
        try { writeFileSync(2, 'STUDIO_SMOKE_TEAM_WORKSPACE_FAILED ' + detail.slice(0, 2500) + '\n'); }
        finally { app.exit(1); }
      });
    });
  } else if (brainstormSmoke) {
    window.webContents.once('did-finish-load', () => {
      void smokeBrainstorm(window!, mustStore(), smokeDataDirectory!).then(() => {
        process.stdout.write('STUDIO_SMOKE_BRAINSTORM_OK ' + smokeDataDirectory + '\n');
        app.exit(0);
      }).catch((error: unknown) => { console.error('STUDIO_SMOKE_BRAINSTORM_FAILED', error); app.exit(1); });
    });
  } else if (smokeIdeaSelection) {
    window.webContents.once('did-finish-load', () => {
      void runIdeaSelectionVisibleSmoke(window!, mustStore(), smokeDataDirectory!).then(() => {
        process.stdout.write('STUDIO_SMOKE_IDEA_SELECTION_OK\n');
        app.quit();
      }).catch((error: unknown) => { console.error('STUDIO_SMOKE_IDEA_SELECTION_FAILED', error); app.exit(1); });
    });
  } else if (smokeWhiteboard) {
    window.webContents.once('did-finish-load', () => {
      void runWhiteboardVisibleSmoke(window!, mustStore(), smokeDataDirectory!).then(() => {
        process.stdout.write('STUDIO_SMOKE_WHITEBOARD_OK\n');
        app.quit();
      }).catch((error: unknown) => { console.error('STUDIO_SMOKE_WHITEBOARD_FAILED', error); app.exit(1); });
    });
  } else if (smokeCardLifecycle) {
    window.webContents.once('did-finish-load', () => {
      void runCardLifecycleVisibleSmoke(window!, mustStore(), smokeDataDirectory!).then(() => {
        process.stdout.write('STUDIO_SMOKE_CARD_LIFECYCLE_OK\n');
        app.quit();
      }).catch((error: unknown) => { console.error('STUDIO_SMOKE_CARD_LIFECYCLE_FAILED', error); app.exit(1); });
    });
  } else if (smokeChatCanvas) {
    window.webContents.once('did-finish-load', () => {
      void runChatCanvasSmoke(window!, mustStore(), smokeDataDirectory!).then(() => {
        process.stdout.write('STUDIO_SMOKE_CHAT_CANVAS_OK\n');
        app.quit();
      }).catch((error: unknown) => { console.error('STUDIO_SMOKE_CHAT_CANVAS_FAILED', error); app.exit(1); });
    });
  } else if (smokeChatIdea) {
    window.webContents.once('did-finish-load', () => {
      void runChatIdeaSmoke(window!, mustStore(), smokeDataDirectory!).then(() => {
        process.stdout.write('STUDIO_SMOKE_CHAT_IDEA_OK\n');
        app.quit();
      }).catch((error: unknown) => { console.error('STUDIO_SMOKE_CHAT_IDEA_FAILED', error); app.exit(1); });
    });
  } else if (smokeMemoryLink) {
    window.webContents.once('did-finish-load', () => {
      void runMemoryLinkSmoke(window!, mustStore(), smokeDataDirectory!).then(() => {
        process.stdout.write('STUDIO_SMOKE_MEMORY_LINK_OK\n');
        app.quit();
      }).catch((error: unknown) => { console.error('STUDIO_SMOKE_MEMORY_LINK_FAILED', error); app.exit(1); });
    });
  } else if (smokeUsage) {
    window.webContents.once('did-finish-load', () => {
      void runUsageSmoke(window!, mustStore(), smokeDataDirectory!).then(() => {
        process.stdout.write('STUDIO_SMOKE_USAGE_OK\n');
        app.quit();
      }).catch((error: unknown) => { console.error('STUDIO_SMOKE_USAGE_FAILED', error); app.exit(1); });
    });
  } else if (smokeChangelog) {
    window.webContents.once('did-finish-load', () => {
      void runChangelogVisibleSmoke(window!, mustStore(), smokeDataDirectory!).then(() => {
        process.stdout.write('STUDIO_SMOKE_CHANGELOG_OK\n');
        app.quit();
      }).catch((error: unknown) => { console.error('STUDIO_SMOKE_CHANGELOG_FAILED', error); app.exit(1); });
    });
  } else if (smokeF01) {
    window.webContents.once('did-finish-load', () => {
      void runF01VisibleSmoke(window!, mustStore(), devEnvironmentRunner!, smokeDataDirectory!).then(() => {
        process.stdout.write('STUDIO_SMOKE_F01_OK\n');
        app.quit();
      }).catch((error: unknown) => { console.error('STUDIO_SMOKE_F01_FAILED', error); app.exit(1); });
    });
  } else if (smokeG02Auto) {
    window.webContents.once('did-finish-load', () => {
      void runG02AutoSmoke(window!, mustStore(), smokeDataDirectory!).then(() => {
        process.stdout.write('G02_AUTO_SMOKE_OK\n');
        app.quit();
      }).catch((error: unknown) => { console.error('G02_AUTO_SMOKE_FAILED', error); app.exit(1); });
    });
  } else if (smokeQueueAutoQa) {
    window.webContents.once('did-finish-load', () => {
      void runQueueAutoQaSmoke(mustStore(), devEnvironmentRunner!, smokeDataDirectory!).then(() => {
        process.stdout.write('STUDIO_SMOKE_QUEUE_AUTO_QA_OK\n');
        app.quit();
      }).catch((error: unknown) => { console.error('STUDIO_SMOKE_QUEUE_AUTO_QA_FAILED', error); app.exit(1); });
    });
  } else if (smokeF03) {
    window.webContents.once('did-finish-load', () => {
      void runF03Acceptance(window!, mustStore(), smokeDataDirectory!).then(() => {
        process.stdout.write('STUDIO_SMOKE_F03_OK\n');
        app.quit();
      }).catch((error) => {
        console.error('STUDIO_SMOKE_F03_FAILED', error);
        app.exit(1);
      });
    });
  } else if (smokeF06) {
    window.webContents.once('did-finish-load', () => {
      void (async () => {
        const projectPath = join(smokeDataDirectory!, 'f06-project');
        mkdirSync(projectPath);
        writeFileSync(join(projectPath, 'README.md'), '# Synthetic F06 project\n');
        execFileSync('git', ['init', '-q', projectPath], { windowsHide: true });
        execFileSync('git', ['-C', projectPath, 'add', 'README.md'], { windowsHide: true });
        execFileSync('git', ['-C', projectPath, '-c', 'user.name=Synthetic', '-c', 'user.email=synthetic@example.invalid',
          'commit', '-qm', 'Initial synthetic project'], { windowsHide: true });
        const smokeStore = mustStore();
        const project = smokeStore.createProject({ name: 'Meilenstein-Vorschau', path: projectPath });
        await runF06VisibleSmoke(window!, smokeStore, project.id);
        process.stdout.write('STUDIO_SMOKE_F06_OK\n');
        app.quit();
      })().catch((error) => { console.error('STUDIO_SMOKE_F06_FAILED', error); app.exit(1); });
    });
  } else if (g02StagedSmoke) {
    window.webContents.once('did-finish-load', () => {
      void runG02StagedSmoke(window!, mustStore(), smokeDataDirectory!).then(() => {
        process.stdout.write('G02_STAGED_SMOKE_OK\n');
        app.quit();
      }).catch((error: unknown) => { console.error('G02_STAGED_SMOKE_FAILED:', error); app.exit(1); });
    });
  } else if (g02Smoke) {
    window.webContents.once('did-finish-load', () => {
      void runG02VisibleSmoke(window!, mustStore(), smokeDataDirectory!).then(() => {
        process.stdout.write('G02_SMOKE_OK\n');
        app.quit();
      }).catch((error: unknown) => {
        console.error('G02_SMOKE_FAILED:', error);
        app.exit(1);
      });
    });
  } else if (smokeTeamExternal) {
    // The two-process harness drives this isolated renderer through CDP.
    // Keep it open until the harness finishes; never load the user's profile.
  } else if (smoke) {
    writeFileSync(join(smokeDataDirectory!, 'context.md'), '# BRANCHLOOM_CONTEXT_SMOKE\n');
    writeFileSync(join(smokeDataDirectory!, 'drop.md'), '# BRANCHLOOM_DROP_SMOKE\n');
    let smokePhase = 'STARTUP';
    const failSmoke = (error: unknown) => {
      console.error('STUDIO_SMOKE_FAILED: renderer/IPC/SQLite/Board [' + smokePhase + ']', error);
      app.exit(1);
    };
    let stateRouteHits = 0;
    const qaServerReady = new Promise<string>((resolve, reject) => {
      smokeQaServer = createServer((request, response) => {
        if (request.url?.startsWith('/stories/dialog/')) {
          const compact = request.url.startsWith('/stories/dialog/compact');
          response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
          response.end(`<!doctype html><title>Dialog variant</title><main><dialog open style="position:static;margin:2rem;padding:${compact ? '1rem' : '3rem'};max-width:${compact ? '280px' : '560px'}"><h1>${compact ? 'Compact settings' : 'Wide settings'}</h1><button>Save</button></dialog></main>`);
          return;
        }
        if (request.url?.startsWith('/?state=empty')) stateRouteHits++;
        response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        response.end('<!doctype html><title>Branchloom QA Smoke</title><style>:root{--smoke-ink:#243b32}body{min-width:1600px;background:#fff}#design-smoke-target{color:var(--smoke-ink);padding:8px}</style><img id="qa-observation-image"><button id="design-smoke-target">Synthetic design target</button><script>window.__designSmokeClicks=0;document.querySelector("#design-smoke-target").addEventListener("click",()=>window.__designSmokeClicks++);console.error("BRANCHLOOM_QA_SMOKE_ERROR")</script>');
      });
      smokeQaServer.once('error', reject);
      smokeQaServer.listen(0, '127.0.0.1', () => {
        const address = smokeQaServer?.address();
        if (!address || typeof address === 'string') reject(new Error('QA-Smoke-Server hat keinen TCP-Port.'));
        else resolve(`http://127.0.0.1:${address.port}/`);
      });
    });
    window.webContents.once('did-finish-load', () => { void qaServerReady.then((qaUrl) => {
      const script = `
        (async () => {
          for (let attempt = 0; attempt < 600 && !document.querySelector('.app-shell'); attempt++) {
            await new Promise((resolve) => setTimeout(resolve, 50));
          }
          if (!document.querySelector('.app-shell') || !document.body.textContent?.includes('Branchloom')) {
            throw new Error('Renderer hat die Oberfläche nicht aufgebaut: ' + document.body.textContent?.slice(0, 200));
          }
          if (!window.studio) throw new Error('Preload-API fehlt.');
          if ((await window.studio.projects()).length !== 0) throw new Error('Smoke-Datenordner ist nicht leer.');
          const project = await window.studio.createProject({ name: 'Smoke-Projekt', path: ${JSON.stringify(smokeDataDirectory)} });
          const initial = await window.studio.snapshot(project.id);
          const todo = initial.columns.find((column) => column.name === 'To Do');
          if (!todo || initial.columns.length < 3) throw new Error('Standardspalten fehlen.');
          const card = await window.studio.createCard({ projectId: project.id, columnId: todo.id, title: 'Smoke-Karte' });
          const wbFolder = await window.studio.createWhiteboardNode({ projectId: project.id, title: 'Smoke-Ordner', x: 10, y: 20, reference: { kind: 'folder', path: 'src' } });
          const wbCard = await window.studio.createWhiteboardNode({ projectId: project.id, title: 'Smoke-Aufgabe', x: 220, y: 20, reference: { kind: 'card', cardId: card.id } });
          await window.studio.createWhiteboardEdge({ projectId: project.id, sourceId: wbFolder.id, targetId: wbCard.id, label: 'gehört zu' });
          const directImpact = await window.studio.whiteboardImpact({ projectId: project.id, nodeId: wbFolder.id });
          if (directImpact.partial || directImpact.importers.length !== 1 || directImpact.importers[0].path !== 'screen.ts') throw new Error('Whiteboard-Änderungswirkung über IPC fehlt.');
          if (directImpact.transitiveImporters.length !== 2 || directImpact.transitiveImporters[0].path !== 'page.ts' || directImpact.transitiveImporters[0].chain[0].line !== 1 || directImpact.transitiveImporters[1].path !== 'app.ts') throw new Error('Whiteboard-Importkette über IPC fehlt.');
          await window.studio.reorderColumn({ id: initial.columns[1].id, direction: 'right' });
          await window.studio.updateColumn({ id: initial.columns[2].id, name: 'Smoke-Umbenannt' });
          const removable = await window.studio.createColumn({ projectId: project.id, name: 'Smoke-Leer' });
          await window.studio.deleteColumn(removable.id);
          const saved = await window.studio.snapshot(project.id);
          if (!saved.cards.some((item) => item.id === card.id && item.title === 'Smoke-Karte')) {
            throw new Error('Karte wurde nicht über IPC und SQLite gespeichert.');
          }
          if (saved.columns[2]?.id !== initial.columns[1].id) throw new Error('Spaltenreihenfolge wurde nicht gespeichert.');
          if (saved.columns[1]?.name !== 'Smoke-Umbenannt') throw new Error('Spaltenname wurde nicht gespeichert.');
          if (saved.columns.some((item) => item.id === removable.id)) throw new Error('Leere Spalte wurde nicht gelöscht.');
          const trelloIdeaJson = JSON.stringify({ name: 'Synthetisches Trello-Board', lists: [{ id: 'cccccccccccccccccccccccc', name: 'Ideen' }], cards: [{ id: 'bbbbbbbbbbbbbbbbbbbbbbbb', idList: 'cccccccccccccccccccccccc', name: 'Trello-Idee im Smoke', desc: 'Später planen', closed: false }] });
          const trelloIdeaPreview = await window.studio.previewTrelloIdeas({ projectId: project.id, json: trelloIdeaJson });
          if (trelloIdeaPreview.eligible !== 1 || (await window.studio.ideas(project.id)).length !== 0) throw new Error('Trello-Ideen-Vorschau schrieb vor Bestätigung oder war unvollständig.');
          const staged = await window.studio.acceptTrelloIdeas({ projectId: project.id, json: trelloIdeaJson, fingerprint: trelloIdeaPreview.fingerprint, sourceIds: ['bbbbbbbbbbbbbbbbbbbbbbbb'], category: 'backlog' });
          if (staged.created.length !== 1 || staged.created[0].cardId || (await window.studio.snapshot(project.id)).cards.length !== saved.cards.length) throw new Error('Trello-Idee wurde nicht ausschließlich im Ideenraum vorgemerkt.');
          if ((await window.studio.previewTrelloIdeas({ projectId: project.id, json: trelloIdeaJson })).duplicates !== 1) throw new Error('Trello-Idee wurde nach dem Import nicht als Duplikat erkannt.');
          const idea = await window.studio.saveIdea({ projectId: project.id, title: 'Smoke-Idee', body: 'Synthetische Notiz', category: 'backlog', turns: [] });
          if ((await window.studio.ideas(project.id))[0]?.id !== idea.id) throw new Error('Idee wurde nicht über IPC und SQLite gespeichert.');
          const ideaCardPreview = await window.studio.previewIdeaCardConversion({ projectId: project.id, ideaId: idea.id, columnId: saved.columns[1].id });
          if (ideaCardPreview.mode !== 'create') throw new Error('Ideenübernahme zeigte keine Neuanlage-Vorschau.');
          const ideaCard = await window.studio.convertIdeaToCard({ projectId: project.id, ideaId: idea.id, columnId: saved.columns[1].id, previewToken: ideaCardPreview.previewToken });
          if (ideaCard.title !== idea.title || (await window.studio.ideas(project.id))[0]?.cardId !== ideaCard.id) throw new Error('Idee wurde nicht bewusst in eine Karte übernommen.');
          if ((await window.studio.snapshot(project.id)).sessions.length !== 0) throw new Error('Ideenübernahme startete einen Agenten.');
          const changedTrelloIdeaJson = JSON.stringify({ name: 'Synthetisches Trello-Board', lists: [{ id: 'cccccccccccccccccccccccc', name: 'Ideen' }], cards: [{ id: 'bbbbbbbbbbbbbbbbbbbbbbbb', idList: 'cccccccccccccccccccccccc', name: 'Trello-Idee aktualisiert', desc: 'Neue Quelle', closed: false }] });
          const sourceComparison = await window.studio.compareTrelloIdea({ projectId: project.id, json: changedTrelloIdeaJson, sourceId: 'bbbbbbbbbbbbbbbbbbbbbbbb' });
          if (sourceComparison.sourceChange !== 'changed' || sourceComparison.localChange !== 'same') throw new Error('Trello-Quellenvergleich erkannte die neue Quelle nicht.');
          const sourceApplied = await window.studio.applyTrelloIdeaSource({ projectId: project.id, json: changedTrelloIdeaJson, sourceId: sourceComparison.sourceId, fingerprint: sourceComparison.fingerprint, localSignature: sourceComparison.localSignature, copyTitle: true, copyBody: false });
          if (sourceApplied.localTitle !== 'Trello-Idee aktualisiert' || sourceApplied.sourceChange !== 'changed' || !(await window.studio.ideas(project.id)).some((item) => item.id === staged.created[0].id && item.title === sourceApplied.localTitle)) throw new Error('Selektive Trello-Quellenübernahme änderte die lokale Idee nicht korrekt.');
          const candidates = await window.studio.queueCandidates(project.id);
          const initialRunGate = await window.studio.cardRunGate(card.id);
          if (initialRunGate.capacity !== 4 || initialRunGate.runningCount !== 0 || !initialRunGate.canStart) throw new Error('Parallele Startbedingungen fehlen im IPC.');
          if (await window.studio.setProjectRunCapacity({ projectId: project.id, capacity: 3 }) !== 3
            || (await window.studio.cardRunGate(card.id)).capacity !== 3) throw new Error('Projektkapazität wurde nicht gespeichert.');
          const extraDependency = await window.studio.setCardRunDependencies({ cardId: card.id, prerequisiteCardIds: [ideaCard.id] });
          if (extraDependency.dependencies.length !== 1 || extraDependency.canStart || extraDependency.dependencies[0]?.prerequisiteCardId !== ideaCard.id) {
            throw new Error('Zusätzlicher Kartenvorgänger wurde nicht über IPC gespeichert oder gesperrt.');
          }
          if (!(await window.studio.cardRunGate(card.id)).dependencies.some((item) => item.prerequisiteCardId === ideaCard.id)
            || !(await window.studio.setCardRunDependencies({ cardId: card.id, prerequisiteCardIds: [] })).canStart) {
            throw new Error('Kartenvorgänger wurde nicht über IPC entfernt oder der Start blieb gesperrt.');
          }
          if (candidates.length !== 1 || candidates[0].id !== card.id) throw new Error('Queue-Vorschau wich von der freien To-Do-Karte ab.');
          const draft = await window.studio.createWorkflow({ projectId: project.id, name: 'Smoke-Entwurf', cardIds: [card.id], steps: [{ id: 'smoke-step', columnId: saved.columns[2].id, agentId: null, requireApproval: false }] });
          if ((await window.studio.queueCandidates(project.id)).length !== 0) throw new Error('Karte mit Workflow-Entwurf blieb in der Queue.');
          const edited = await window.studio.updateDraftWorkflow({ id: draft.id, name: 'Smoke-Entwurf bearbeitet', cardIds: [card.id], steps: [{ id: 'smoke-step-edited', columnId: saved.columns[2].id, agentId: null, requireApproval: true }] });
          if (edited.name !== 'Smoke-Entwurf bearbeitet' || !edited.steps[0]?.requireApproval) throw new Error('Workflow-Entwurf wurde nicht bearbeitet.');
          await window.studio.deleteDraftWorkflow(draft.id);
          if ((await window.studio.queueCandidates(project.id))[0]?.id !== card.id) throw new Error('Gelöschter Entwurf gab die Karte nicht frei.');
          if (${process.platform === 'win32'}) {
            const terminal = await window.studio.startCommandTerminal({ projectId: project.id, shell: 'cmd' });
            await window.studio.writeCommandTerminal({ terminalId: terminal.id, data: 'set STUDIO_SMOKE_PREFIX=JARVIS_STUDIO_\\r' });
            await window.studio.writeCommandTerminal({ terminalId: terminal.id, data: 'echo %STUDIO_SMOKE_PREFIX%TERMINAL_OK\\r' });
            let echoed = false;
            let lastOutput = '';
            for (let attempt = 0; attempt < 600; attempt++) {
              const row = (await window.studio.commandTerminals(project.id)).find((item) => item.id === terminal.id);
              lastOutput = row?.output ?? '';
              if (row?.output.includes('JARVIS_STUDIO_TERMINAL_OK')) { echoed = true; break; }
              await new Promise((resolve) => setTimeout(resolve, 50));
            }
            await window.studio.stopCommandTerminal(terminal.id);
            if (!echoed) throw new Error('cmd-PTY gab keine Ausgabe zurück: ' + lastOutput.slice(-400));
            // The stop receipt comes before the PTY exits. Check the project pause only on a free folder.
            let terminalExited = false;
            for (let attempt = 0; attempt < 600; attempt++) {
              const row = (await window.studio.commandTerminals(project.id)).find((item) => item.id === terminal.id);
              if (row?.state === 'stopped' && Number.isInteger(row.exitCode)) { terminalExited = true; break; }
              await new Promise((resolve) => setTimeout(resolve, 50));
            }
            if (!terminalExited) throw new Error('Das gestoppte cmd-Terminal hat sein Prozessende nicht über IPC bestätigt.');
            const agent = await window.studio.saveAgent({
              name: 'Smoke-Agent', kind: 'custom', command: ${JSON.stringify(join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'cmd.exe'))},
              args: ['/C', 'echo JARVIS_STUDIO_AGENT_OK && echo Error: BRANCHLOOM_OUTPUT_TEST'], model: null, enabled: true,
            });
            const paused = await window.studio.setProjectRunPause({ projectId: project.id, paused: true });
            if (paused.state !== 'paused' || (await window.studio.snapshot(project.id)).runPause.state !== 'paused')
              throw new Error('Projektweite sichere Pause wurde nicht gespeichert.');
            let pauseBlocked = false;
            try { await window.studio.startSession({ cardId: card.id, agentId: agent.id, prompt: '' }); }
            catch (error) { pauseBlocked = String(error).includes('sicher angehalten'); }
            if (!pauseBlocked || (await window.studio.snapshot(project.id)).sessions.length !== 0)
              throw new Error('Projektpause hat einen echten Karten-Agentenstart nicht gesperrt.');
            await window.studio.setProjectRunPause({ projectId: project.id, paused: false });
            const syntheticToken = 'sk-' + 's'.repeat(24);
            const sessionsBeforeGuard = (await window.studio.snapshot(project.id)).sessions.length;
            let guardMessage = '';
            try { await window.studio.startSession({ cardId: card.id, agentId: agent.id, prompt: 'Check\\n' + syntheticToken }); }
            catch (error) { guardMessage = String(error); }
            if (!guardMessage.includes('Agentenauftrag, Zeile 2 (API-Schlüssel)') || guardMessage.includes(syntheticToken)
              || (await window.studio.snapshot(project.id)).sessions.length !== sessionsBeforeGuard) {
              throw new Error('Modellübergabe-Sperre über IPC gab Wert aus oder startete einen Agenten.');
            }
            const session = await window.studio.startSession({ cardId: card.id, agentId: agent.id, prompt: '' });
            let agentFinished = false;
            for (let attempt = 0; attempt < 600; attempt++) {
              const row = (await window.studio.snapshot(project.id)).sessions.find((item) => item.id === session.id);
              if (row?.state === 'exited' && row.output.includes('JARVIS_STUDIO_AGENT_OK')) { agentFinished = true; break; }
              if (row?.state === 'failed') throw new Error('Lokaler Smoke-Agent ist fehlgeschlagen: ' + row.output.slice(-400));
              await new Promise((resolve) => setTimeout(resolve, 50));
            }
            if (!agentFinished) throw new Error('Lokaler Smoke-Agent beendete seinen PTY-Lauf nicht.');
            const capabilityProof = await window.studio.agentCapabilityEvidence();
            if (!capabilityProof.some((item) => item.agentId === agent.id && item.sessionId === session.id && item.capability === 'start')) {
              throw new Error('Der echte Agenten-PTY-Start erschien nicht im Fähigkeitsbeleg.');
            }
            if (capabilityProof.some((item) => item.agentId === agent.id && item.capability !== 'start')) {
              throw new Error('Der reine Agentenstart behauptete weitere Fähigkeiten.');
            }
            const launchProof = await window.studio.sessionRunEvidence({ projectId: project.id, sessionId: session.id });
            if (launchProof.launch?.agentName !== 'Smoke-Agent' || launchProof.launch.sources.length !== 0 || launchProof.launch.promptDelivery !== 'none'
              || launchProof.launch.versionCheck !== 'unchecked' || launchProof.launch.git.scope !== 'project'
              || launchProof.linkedQa.length) throw new Error('Lokaler Agentenlauf hat keinen begrenzten Startbeleg: ' + JSON.stringify(launchProof));
            const recovery = await window.studio.sessionRecovery(session.id);
            if (recovery.process !== 'ended' || !['online', 'offline'].includes(recovery.signal) || !recovery.checkedAt) throw new Error('Lokaler Agentenlauf oder sein aktuelles Netzsignal fehlt im Wiederaufnahmebeleg.');
          }
          return true;
        })()
      `;
      void window!.webContents.executeJavaScript(script).then(() => {
        const smokeStore = mustStore();
        const smokeProject = smokeStore.projects()[0]!;
        const smokeSnapshot = smokeStore.snapshot(smokeProject.id);
        const smokeCard = smokeSnapshot.cards.find((item) => item.title === 'Smoke-Karte')!;
        const f07Agent = smokeStore.saveAgent({ name: 'F07 synthetic CLI', kind: 'custom',
          command: join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'cmd.exe'),
          args: ['/C', join(smokeDataDirectory!, 'f07-agent.cmd')], model: null, enabled: true });
        const f07Card = smokeStore.createCard({ projectId: smokeProject.id, columnId: smokeSnapshot.columns[0]!.id, title: 'BRANCHLOOM_F07_HALTPOINT_CARD' });
        const f07Flow = smokeStore.createWorkflow({ projectId: smokeProject.id, name: 'BRANCHLOOM_F07_HALTPOINT_FLOW', cardIds: [f07Card.id], steps: [
          { id: 'f07-first', columnId: smokeSnapshot.columns[1]!.id, agentId: f07Agent.id, requireApproval: false },
          { id: 'f07-second', columnId: smokeSnapshot.columns[2]!.id, agentId: f07Agent.id, requireApproval: false },
        ] });
        const f07SafeCard = smokeStore.createCard({ projectId: smokeProject.id, columnId: smokeSnapshot.columns[0]!.id, title: 'BRANCHLOOM_F07_SAFE_PAUSE_CARD' });
        const f07SafeFlow = smokeStore.createWorkflow({ projectId: smokeProject.id, name: 'BRANCHLOOM_F07_SAFE_PAUSE_FLOW', cardIds: [f07SafeCard.id], steps: [
          { id: 'f07-safe', columnId: smokeSnapshot.columns[1]!.id, agentId: f07Agent.id, requireApproval: false },
        ] });
        const evidenceCard = smokeStore.createCard({ projectId: smokeProject.id, columnId: smokeSnapshot.columns[2]!.id, title: 'BRANCHLOOM_WORKFLOW_EVIDENCE_CARD' });
        const evidenceAgent = smokeStore.agents().find((item) => item.kind === 'codex')!;
        const evidenceFlow = smokeStore.createWorkflow({ projectId: smokeProject.id, name: 'BRANCHLOOM_WORKFLOW_EVIDENCE_FLOW', cardIds: [evidenceCard.id], steps: [
          { id: 'synthetic-evidence-step', columnId: evidenceCard.columnId, agentId: evidenceAgent.id, requireApproval: false },
        ] });
        smokeStore.ensureWorkflowProgress(evidenceFlow.id, 0, [evidenceCard.id]);
        const evidenceSession = smokeStore.createSession({ cardId: evidenceCard.id, agentId: evidenceAgent.id });
        smokeStore.beginWorkflowCard(evidenceFlow.id, 0, evidenceCard.id, evidenceSession.id);
        smokeStore.finishSession(evidenceSession.id, 'exited', 0);
        smokeStore.finishWorkflowCard(evidenceSession.id, false);
        const designContextSelection = saveDesignSelection(smokeStore, smokeProject.id, `${qaUrl}?token=synthetic`, {
          selector: 'button#design-context', tag: 'button', text: 'Synthetic design context', styles: { color: 'rgb(36, 59, 50)' }, tokens: [],
        });
        smokeStore.addCardAttachments(smokeCard.id, [join(smokeDataDirectory!, 'drop.md')]);
        const smokePlan = saveReviewedPlan(smokeStore, { projectId: smokeProject.id, request: 'Synthetischen Review-Plan prüfen', proposal: {
          title: 'Smoke-Review-Plan', explanation: 'Nur ein lokaler UI-Test.',
          cards: [{ title: 'Smoke-Review-Aufgabe', description: 'Synthetisch.' }], columnIds: [smokeSnapshot.columns[0]!.id],
        } });
        createPlanComment(smokeStore, { planId: smokePlan.id, fingerprint: smokePlan.fingerprint, line: 1, body: 'BRANCHLOOM_PLAN_REVIEW_SMOKE' });
        smokeStore.db.prepare(`INSERT INTO review_comments (id,card_id,fingerprint,file_path,side,line,body,created_at)
          VALUES (?,?,?,?,?,?,?,?)`).run(randomUUID(), smokeCard.id, 'f'.repeat(64), 'src/synthetic.ts', 'new', 14, 'BRANCHLOOM_DIFF_REVIEW_SMOKE', new Date().toISOString());
        smokePhase = 'BOARD';
        const secondProjectPath = join(smokeProject.path, 'second-project');
        mkdirSync(secondProjectPath, { recursive: true });
        const smokeWindow = window!;
        smokeWindow.webContents.once('did-finish-load', () => {
          const boardScript = `
            (async () => {
              for (let attempt = 0; attempt < 600 && ![...document.querySelectorAll('.task-card')].some((item) => item.textContent?.includes('Smoke-Karte')); attempt++) {
                await new Promise((resolve) => setTimeout(resolve, 50));
              }
              if (![...document.querySelectorAll('.task-card')].some((item) => item.textContent?.includes('Smoke-Karte'))) {
                throw new Error('Gespeicherte Karte wurde nach Reload nicht im Board gerendert.');
              }
              const boardProject = (await window.studio.projects())[0];
              const switcher = document.querySelector('.sidebar-projects .project-switcher-trigger');
              if (!switcher || switcher.getAttribute('aria-label') !== 'Projekt auswählen: Smoke-Projekt') throw new Error('Visible project switcher is missing.');
              switcher.click();
              for (let attempt = 0; attempt < 20 && !document.querySelector('.project-switcher-panel'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              const switcherPanel = document.querySelector('.project-switcher-panel');
              if (!switcherPanel?.querySelector('input[aria-label="Projekte suchen"]')) throw new Error('Project switcher search is missing.');
              switcherPanel.querySelector('.project-switcher-toolbar button')?.click();
              for (let attempt = 0; attempt < 20 && !switcherPanel.querySelector('input[aria-label="Neue Gruppe"]'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              const groupInput = switcherPanel.querySelector('input[aria-label="Neue Gruppe"]');
              const groupSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
              if (!groupInput || !groupSetter) throw new Error('Project group cannot be created.');
              groupSetter.call(groupInput, 'Synthetic group'); groupInput.dispatchEvent(new Event('input', { bubbles: true }));
              switcherPanel.querySelector('.project-switcher-organize form')?.requestSubmit();
              let group;
              for (let attempt = 0; attempt < 100; attempt++) {
                group = (await window.studio.projectOrganization()).groups.find((item) => item.name === 'Synthetic group');
                if (group) break;
                await new Promise((resolve) => setTimeout(resolve, 50));
              }
              if (!group) throw new Error('Project group was not saved through the UI.');
              for (let attempt = 0; attempt < 20 && !switcherPanel.querySelector('.project-switcher-place-trigger'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              switcherPanel.querySelector('.project-switcher-place-trigger')?.click();
              for (let attempt = 0; attempt < 20 && !switcherPanel.querySelector('.project-switcher-place'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              [...switcherPanel.querySelectorAll('.project-switcher-place button')].find((item) => item.textContent === 'Synthetic group')?.click();
              for (let attempt = 0; attempt < 100 && (await window.studio.projectOrganization()).assignments[boardProject.id] !== group.id; attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              if ((await window.studio.projectOrganization()).assignments[boardProject.id] !== group.id) throw new Error('Group assignment was not saved through the UI.');
              document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
              for (let attempt = 0; attempt < 20 && document.querySelector('.project-switcher-panel'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              if (document.querySelector('.project-switcher-panel')) throw new Error('Project switcher did not close on Escape.');
              const evidenceSessionId = ${JSON.stringify(evidenceSession.id)};
              let baselineSessions = (await window.studio.snapshot(boardProject.id)).sessions;
              if (!baselineSessions.some((item) => item.id === evidenceSessionId)) throw new Error('Synthetische Workflow-Sitzung fehlt nach Reload.');
              if (${process.platform === 'win32'}) {
              const f07FlowId = ${JSON.stringify(f07Flow.id)};
              const f07CardId = ${JSON.stringify(f07Card.id)};
              const f07WorkflowNav = [...document.querySelectorAll('nav[aria-label="Hauptnavigation"] button')].find((item) => item.textContent?.includes('Workflows'));
              if (!f07WorkflowNav) throw new Error('F07: Workflow navigation is missing.');
              f07WorkflowNav.click();
              for (let attempt = 0; attempt < 100 && !document.querySelector('#workflow-' + f07FlowId + ' .workflow-haltpoint'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              const f07Article = document.getElementById('workflow-' + f07FlowId);
              const f07Set = [...(f07Article?.querySelectorAll('.workflow-haltpoint-actions button') ?? [])].find((item) => item.textContent?.includes('Haltepunkt setzen'));
              if (!f07Set) throw new Error('F07: The two-step workflow has no visible haltpoint action.');
              f07Set.click();
              for (let attempt = 0; attempt < 100 && !f07Article?.textContent?.includes('Haltepunkt angefordert'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              if (!f07Article?.textContent?.includes('Haltepunkt angefordert')) throw new Error('F07: Requested boundary is not shown.');
              const f07Start = [...f07Article.querySelectorAll('.workflow-actions button')].find((item) => item.textContent?.trim() === 'Starten');
              if (!f07Start) throw new Error('F07: The workflow cannot be started through the UI.');
              f07Start.click();
              for (let attempt = 0; attempt < 200 && !f07Article.textContent?.includes('Haltepunkt erreicht'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              const f07Reached = (await window.studio.snapshot(boardProject.id)).workflows.find((item) => item.id === f07FlowId);
              if (f07Reached?.state !== 'paused' || f07Reached.currentStep !== 1 || f07Reached.haltpoint?.state !== 'reached'
                || !f07Article.textContent?.includes('Nach Haltepunkt fortsetzen')
                || (await window.studio.snapshot(boardProject.id)).sessions.filter((item) => item.cardId === f07CardId).length !== 1)
                throw new Error('F07: The first real CLI step did not stop visibly before its successor: ' + JSON.stringify({ flow: f07Reached, article: f07Article.textContent?.slice(0, 500), sessions: (await window.studio.snapshot(boardProject.id)).sessions.filter((item) => item.cardId === f07CardId).map((item) => ({ state: item.state, exitCode: item.exitCode, output: item.output.slice(-250) })) }));
              [...document.querySelectorAll('nav[aria-label="Hauptnavigation"] button')].find((item) => item.textContent?.trim() === 'Board')?.click();
              for (let attempt = 0; attempt < 100 && !document.getElementById('board-card-' + f07CardId); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              document.getElementById('board-card-' + f07CardId)?.click();
              for (let attempt = 0; attempt < 100 && !document.querySelector('.card-drawer')?.textContent?.includes('Haltepunkt nach Schritt 1 erreicht'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              if (!document.querySelector('.card-drawer')?.textContent?.includes('Haltepunkt nach Schritt 1 erreicht')) throw new Error('F07: The affected card does not show the reached boundary.');
              document.querySelector('.card-drawer button[aria-label="Karte schließen"]')?.click();
              for (let attempt = 0; attempt < 100 && document.querySelector('.card-drawer'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              f07WorkflowNav.click();
              const f07SafeId = ${JSON.stringify(f07SafeFlow.id)};
              for (let attempt = 0; attempt < 100 && !document.getElementById('workflow-' + f07SafeId); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              const f07SafeStart = [...(document.getElementById('workflow-' + f07SafeId)?.querySelectorAll('.workflow-actions button') ?? [])].find((item) => item.textContent?.trim() === 'Starten');
              if (!f07SafeStart) throw new Error('F07: Safe-pause workflow cannot start through the UI.');
              f07SafeStart.click();
              for (let attempt = 0; attempt < 100 && !(await window.studio.snapshot(boardProject.id)).sessions.some((item) => item.cardId === ${JSON.stringify(f07SafeCard.id)} && item.state === 'running'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              if (!(await window.studio.snapshot(boardProject.id)).sessions.some((item) => item.cardId === ${JSON.stringify(f07SafeCard.id)} && item.state === 'running')) throw new Error('F07: The second CLI was not running before safe pause.');
              const f07Pause = document.querySelector('.project-pause-button');
              f07Pause?.click();
              for (let attempt = 0; attempt < 100 && !document.querySelector('.project-pause-status')?.textContent?.includes('Anhalten angefordert'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              if ((await window.studio.snapshot(boardProject.id)).runPause.state !== 'requested'
                || !document.querySelector('.project-pause-status')?.textContent?.includes('Anhalten angefordert')) throw new Error('F07: Active CLI is not shown as a requested pause.');
              for (let attempt = 0; attempt < 200 && !document.querySelector('.project-pause-status')?.textContent?.includes('Projekt angehalten'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              const f07Paused = await window.studio.snapshot(boardProject.id), f07Shown = document.querySelector('.project-pause-status')?.textContent;
              if (f07Paused.runPause.state !== 'paused' || !f07Shown?.includes('Projekt angehalten')) throw new Error('F07: Safe pause did not become visible after the CLI ended: ' + JSON.stringify({ pause: f07Paused.runPause, shown: f07Shown?.slice(0, 200),
                sessions: f07Paused.sessions.filter((item) => item.cardId === ${JSON.stringify(f07SafeCard.id)}).map((item) => ({ state: item.state, exitCode: item.exitCode, output: item.output.slice(-250) })) }));
              document.querySelector('.project-pause-button')?.click();
              for (let attempt = 0; attempt < 100 && (await window.studio.snapshot(boardProject.id)).runPause.state !== 'active'; attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              [...document.querySelectorAll('nav[aria-label="Hauptnavigation"] button')].find((item) => item.textContent?.trim() === 'Board')?.click();
              for (let attempt = 0; attempt < 100 && !document.getElementById('board-card-' + f07CardId); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              }
              baselineSessions = (await window.studio.snapshot(boardProject.id)).sessions;
              const pauseControl = document.querySelector('.project-pause-button');
              if (!pauseControl || pauseControl.disabled || pauseControl.getAttribute('aria-label') !== 'Sicher anhalten')
                throw new Error('Projektweite sichere Pause ist nicht als bedienbarer Schalter sichtbar.');
              pauseControl.click();
              for (let attempt = 0; attempt < 100 && !document.querySelector('.project-pause-status'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              if ((await window.studio.snapshot(boardProject.id)).runPause.state !== 'paused' || document.querySelector('.project-pause-status')?.textContent?.includes('Projekt angehalten') !== true)
                throw new Error('Projektpause wurde im Renderer nicht als angehalten angezeigt.');
              const resumeControl = document.querySelector('.project-pause-button');
              if (resumeControl?.getAttribute('aria-label') !== 'Projekt fortsetzen') throw new Error('Bewusstes Fortsetzen ist nicht sichtbar.');
              resumeControl.click();
              for (let attempt = 0; attempt < 100 && document.querySelector('.project-pause-status'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              if ((await window.studio.snapshot(boardProject.id)).runPause.state !== 'active' || document.querySelector('.project-pause-status'))
                throw new Error('Projektpause wurde nach bewusstem Fortsetzen nicht aufgehoben.');
              const baselineSessionIds = baselineSessions.map((item) => item.id).sort();
              const sessionsUnchanged = async () => JSON.stringify((await window.studio.snapshot(boardProject.id)).sessions.map((item) => item.id).sort()) === JSON.stringify(baselineSessionIds);
              const storedColumns = (await window.studio.snapshot(boardProject.id)).columns.map((item) => item.name);
              const renderedColumns = [...document.querySelectorAll('.board-column .column-title h3')].map((item) => item.textContent);
              if (JSON.stringify(renderedColumns) !== JSON.stringify(storedColumns)) throw new Error('Gespeicherte Spaltenreihenfolge wurde nach Reload nicht gerendert.');
              const bulkCard = (await window.studio.snapshot(boardProject.id)).cards.find((item) => item.title === 'Smoke-Karte');
              if (!bulkCard || bulkCard.priority !== 'none') throw new Error('Bulk-Priorität: Ausgangskarte fehlt.');
              if (${process.platform === 'win32'} && baselineSessions.filter((item) => item.cardId === bulkCard.id).length !== 1) throw new Error('Ursprünglicher lokaler Smoke-Lauf fehlt.');
              const keyboardCard = document.getElementById('board-card-' + bulkCard.id);
              if (!keyboardCard) throw new Error('Karten-Tastaturtest: Auslöser fehlt.');
              const quickTrigger = keyboardCard.parentElement?.querySelector('.card-quick-trigger');
              if (!(quickTrigger instanceof HTMLButtonElement)) throw new Error('Card quick-action trigger is missing.');
              const cardActions = () => document.getElementById('card-actions-' + bulkCard.id);
              quickTrigger.click();
              for (let attempt = 0; attempt < 100 && !cardActions(); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              const quickActions = cardActions();
              const hasSavedSession = baselineSessions.some((item) => item.cardId === bulkCard.id);
              if (!quickActions?.textContent?.includes('Karten-ID kopieren') || quickActions.textContent.includes('Worktree öffnen') || quickActions.textContent.includes('Sitzung ansehen') !== hasSavedSession) throw new Error('Card quick actions have the wrong options: ' + JSON.stringify({ text: quickActions?.textContent, hasSavedSession, cardId: bulkCard.id, sessions: baselineSessions.filter((item) => item.cardId === bulkCard.id).map((item) => ({ id: item.id, worktreePath: item.worktreePath })) }));
              quickActions.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
              for (let attempt = 0; attempt < 100 && (document.querySelector('.card-quick-actions') || document.activeElement !== quickTrigger); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              if (document.querySelector('.card-quick-actions') || document.activeElement !== quickTrigger) throw new Error('Card quick actions did not close on Escape and restore focus.');
              quickTrigger.click();
              for (let attempt = 0; attempt < 100 && !cardActions(); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              const copyAction = [...(cardActions()?.querySelectorAll('button') ?? [])].find((item) => item.textContent?.includes('Karten-ID kopieren'));
              copyAction?.click();
              for (let attempt = 0; attempt < 100 && (cardActions() || document.activeElement !== quickTrigger); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              if (cardActions() || document.activeElement !== quickTrigger || !document.querySelector('.board-page p.sr-only[role="status"]')?.textContent?.includes('Karten-ID')) throw new Error('Card ID was not copied or focus was not restored: ' + JSON.stringify({ open: Boolean(cardActions()), focus: document.activeElement?.getAttribute('aria-label'), announcement: document.querySelector('.board-page p.sr-only[role="status"]')?.textContent, error: document.querySelector('.card-quick-error')?.textContent }));
              if (hasSavedSession) {
                quickTrigger.click();
                for (let attempt = 0; attempt < 100 && !cardActions(); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
                const sessionAction = [...(cardActions()?.querySelectorAll('button') ?? [])].find((item) => item.textContent?.includes('Sitzung ansehen'));
                sessionAction?.click();
                for (let attempt = 0; attempt < 100 && !document.querySelector('.card-drawer'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
                if (![...document.querySelectorAll('.card-drawer .section-heading')].some((item) => item.textContent?.includes('Terminal')) || !document.querySelector('.card-drawer')?.contains(document.activeElement)) throw new Error('Quick action did not open the saved session in the card dialog.');
                document.querySelector('.card-drawer button[aria-label="Karte schließen"]')?.click();
                for (let attempt = 0; attempt < 100 && (document.querySelector('.card-drawer') || document.activeElement !== quickTrigger); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
                if (document.querySelector('.card-drawer') || document.activeElement !== quickTrigger) throw new Error('Closing the card dialog did not restore focus to the quick-action trigger.');
              }
              let foreignWorktreeBlocked = false;
              try { await window.studio.openCardWorktree({ projectId: 'foreign-project', cardId: bulkCard.id }); }
              catch (reason) { foreignWorktreeBlocked = String(reason).includes('gewählten Projekt'); }
              let foreignCopyBlocked = false;
              try { await window.studio.copyCardId({ projectId: 'foreign-project', cardId: bulkCard.id }); }
              catch (reason) { foreignCopyBlocked = String(reason).includes('gewählten Projekt'); }
              if (!foreignWorktreeBlocked || !foreignCopyBlocked || !(await sessionsUnchanged())) throw new Error('Cross-project card quick action was not rejected.');
              keyboardCard.focus();
              keyboardCard.click();
              for (let attempt = 0; attempt < 100 && !document.querySelector('.card-drawer[role="dialog"]'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              const keyboardDialog = document.querySelector('.card-drawer[role="dialog"]');
              const keyboardClose = keyboardDialog?.querySelector('button[aria-label="Karte schließen"]');
              if (!keyboardDialog || keyboardDialog.getAttribute('aria-modal') !== 'true' || keyboardDialog.getAttribute('aria-labelledby') !== keyboardDialog.querySelector('h2')?.id || document.activeElement !== keyboardClose) throw new Error('Karten-Tastaturtest: Dialogbezeichnung oder Anfangsfokus fehlt.');
              if (${process.platform === 'win32'}) {
                for (let attempt = 0; attempt < 100 && !keyboardDialog.querySelector('.session-recovery')?.textContent?.includes('Gerät meldet'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
                if (!keyboardDialog.querySelector('.session-recovery')?.textContent?.includes('Dieser Lauf ist beendet')) throw new Error('Gespeicherter Agentenlauf zeigt keinen belegten Wiederaufnahme-Status.');
              }
              const keyboardControls = [...keyboardDialog.querySelectorAll('button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), a[href], summary, [tabindex]:not([tabindex="-1"])')]
                .filter((item) => item.getClientRects().length > 0);
              const keyboardFirst = keyboardControls[0];
              const keyboardLast = keyboardControls.at(-1);
              const privateChat = [...keyboardDialog.querySelectorAll('.card-header-tools button')]
                .find(button => button.textContent.trim() === 'Privat besprechen');
              const reviewTrigger = keyboardDialog.querySelector('.card-overview-reviewers .card-check-trigger[aria-haspopup="dialog"]');
              const workChat = [...keyboardDialog.querySelectorAll('.card-header-tools button')]
                .find(button => button.textContent.trim() === 'Kartengespräch');
              const previewToggle = keyboardDialog.querySelector('.card-header-actions .card-preview-toggle');
              const expectedHeader = [workChat, privateChat, previewToggle, keyboardClose];
              const headerControls = keyboardControls.filter(item => item.closest('.drawer-header'));
              if (!keyboardLast || keyboardFirst === keyboardLast || headerControls.length !== expectedHeader.length ||
                expectedHeader.some((button, index) => !(button instanceof HTMLButtonElement) || button.type !== 'button' ||
                  button.tabIndex !== 0 || headerControls[index] !== button || keyboardControls[index] !== button))
                throw new Error('Karten-Tastaturtest: Erwartete Reihenfolge in der Kopfzeile: Kartengespräch, Privat besprechen, Vorschau, Schließen.');
              if (!keyboardControls.includes(reviewTrigger)) throw new Error('Karten-Tastaturtest: Zweitmeinung fehlt in der Zeile „Prüfer“.');
              for (const button of expectedHeader) {
                button.focus();
                if (document.activeElement !== button) throw new Error('Karten-Tastaturtest: Kein Fokus auf ' +
                  (button.getAttribute('aria-label') || button.textContent.trim()));
              }
              keyboardFirst.focus();
              keyboardFirst.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true, cancelable: true }));
              if (document.activeElement !== keyboardLast) throw new Error('Karten-Tastaturtest: Rückwärts-Tab verließ den Dialog.');
              keyboardLast.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }));
              if (document.activeElement !== keyboardFirst) throw new Error('Karten-Tastaturtest: Vorwärts-Tab kehrte nicht zum Dialoganfang zurück.');
              keyboardClose.focus();
              keyboardClose.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
              for (let attempt = 0; attempt < 100 && (document.querySelector('.card-drawer') || document.activeElement !== keyboardCard); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              if (document.querySelector('.card-drawer') || document.activeElement !== keyboardCard || !(await sessionsUnchanged())) throw new Error('Karten-Tastaturtest: Escape schloss nicht mit Fokus-Rückgabe oder startete einen Agenten.');
              keyboardCard.click();
              for (let attempt = 0; attempt < 100 && !document.querySelector('.card-drawer'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              const gateDialog = document.querySelector('.card-drawer');
              for (let attempt = 0; attempt < 100 && !gateDialog?.querySelector('[aria-label="Parallele Kartenläufe"]')?.textContent?.includes('0 von 3 Plätzen'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              if (!gateDialog?.querySelector('[aria-label="Parallele Kartenläufe"]')?.textContent?.includes('0 von 3 Plätzen')) throw new Error('Kartenansicht zeigt die gespeicherte Projektkapazität nicht.');
              const gateLabel = [...(gateDialog?.querySelectorAll('label') ?? [])].find((item) => item.textContent?.includes('Wireframe vor Agentenstart prüfen'));
              const gateToggle = gateLabel?.querySelector('input[type="checkbox"]');
              if (!(gateToggle instanceof HTMLInputElement) || gateToggle.checked) throw new Error('Optionale Karten-Wireframe-Freigabe fehlt oder ist standardmäßig aktiv.');
              gateToggle.click();
              for (let attempt = 0; attempt < 100 && !(await window.studio.snapshot(boardProject.id)).cards.find((item) => item.id === bulkCard.id)?.wireframeRequired; attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              if (!(await window.studio.snapshot(boardProject.id)).cards.find((item) => item.id === bulkCard.id)?.wireframeRequired) throw new Error('Wireframe-Pflicht wurde nicht gespeichert.');
              let gateBlocked = false;
              try { await window.studio.startSession({ cardId: bulkCard.id, agentId: ${JSON.stringify(evidenceAgent.id)}, prompt: 'Synthetischer gesperrter Start' }); }
              catch (reason) { gateBlocked = String(reason).includes('aktuell freigegebenen Wireframe'); }
              if (!gateBlocked || !(await sessionsUnchanged())) throw new Error('Karten-Wireframe-Pflicht ließ einen Agenten ohne Freigabe starten.');
              gateDialog?.querySelector('button[aria-label="Karte schließen"]')?.click();
              const bulkModeToggle = document.querySelector('.board-selection-toggle');
              if (!(bulkModeToggle instanceof HTMLButtonElement) || bulkModeToggle.getAttribute('aria-pressed') !== 'false') throw new Error('Bulk-Priorität: ruhiger Standardzustand fehlt.');
              bulkModeToggle.click();
              for (let attempt = 0; attempt < 100 && bulkModeToggle.getAttribute('aria-pressed') !== 'true'; attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              const bulkSelect = document.querySelector('.board-card-wrap input[aria-label="„Smoke-Karte“ für Sammelaktion auswählen"]');
              if (!bulkSelect) throw new Error('Bulk-Priorität: Kartenauswahl fehlt.');
              bulkSelect.click();
              for (let attempt = 0; attempt < 100 && !document.querySelector('.board-bulk-more'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              const bulkMore = document.querySelector('.board-bulk-more');
              if (!bulkMore) throw new Error('Bulk-Priorität: weitere Aktion fehlt.');
              bulkMore.querySelector('summary')?.click();
              const bulkPrioritySelect = bulkMore.querySelector('select[aria-label="Priorität für ausgewählte Karten"]');
              const bulkSelectSetter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')?.set;
              if (!bulkPrioritySelect || !bulkSelectSetter) throw new Error('Bulk-Priorität: Auswahlliste fehlt.');
              bulkSelectSetter.call(bulkPrioritySelect, 'high');
              bulkPrioritySelect.dispatchEvent(new Event('change', { bubbles: true }));
              let bulkCheckButton;
              for (let attempt = 0; attempt < 100; attempt++) {
                bulkCheckButton = [...document.querySelectorAll('.board-bulk-more button')].find((item) => item.textContent?.includes('Priorität prüfen'));
                if (bulkCheckButton && !bulkCheckButton.disabled) break;
                await new Promise((resolve) => setTimeout(resolve, 50));
              }
              if (!bulkCheckButton || bulkCheckButton.disabled || (await window.studio.snapshot(boardProject.id)).cards.find((item) => item.id === bulkCard.id)?.priority !== 'none') throw new Error('Bulk-Priorität: Vorschau fehlt oder schrieb vor Bestätigung.');
              bulkCheckButton.click();
              for (let attempt = 0; attempt < 100 && !document.querySelector('[aria-label="Prioritätsänderung bestätigen"]'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              const bulkConfirmation = document.querySelector('[aria-label="Prioritätsänderung bestätigen"]');
              for (let attempt = 0; attempt < 100 && (!bulkConfirmation?.textContent?.includes('1 Karte auf „Hoch“ setzen?') || !bulkConfirmation.textContent.includes('1 davon ändert sich.')); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              if (!bulkConfirmation?.textContent?.includes('1 Karte auf „Hoch“ setzen?') || !bulkConfirmation.textContent.includes('1 davon ändert sich.')) throw new Error('Bulk-Priorität: Bestätigung zeigt keine echte Änderung: ' + JSON.stringify({ text: bulkConfirmation?.textContent, selected: [...document.querySelectorAll('.board-card-wrap input[type="checkbox"]:checked')].map((item) => item.getAttribute('aria-label')), priority: (await window.studio.snapshot(boardProject.id)).cards.find((item) => item.id === bulkCard.id)?.priority }));
              bulkConfirmation.querySelector('button')?.click();
              for (let attempt = 0; attempt < 100 && (await window.studio.snapshot(boardProject.id)).cards.find((item) => item.id === bulkCard.id)?.priority !== 'high'; attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              if ((await window.studio.snapshot(boardProject.id)).cards.find((item) => item.id === bulkCard.id)?.priority !== 'high' || !(await sessionsUnchanged())) throw new Error('Bulk-Priorität: Bestätigung speicherte nicht atomar oder startete einen Agenten.');
              for (let attempt = 0; attempt < 100 && !document.querySelector('.board-bulk-result'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              if (!document.querySelector('.board-bulk-result')?.textContent?.includes('1 Karte hat jetzt Priorität „Hoch“')) throw new Error('Bulk-Priorität: sichtbarer Ergebnistext fehlt.');
              const ideasNavAfterReload = [...document.querySelectorAll('nav[aria-label="Hauptnavigation"] button')].find((item) => item.textContent?.includes('Ideenraum'));
              if (!ideasNavAfterReload) throw new Error('Ideenraum-Navigation fehlt.');
              ideasNavAfterReload.click();
              for (let attempt = 0; attempt < 200 && (document.querySelector('.ideas-page') === null ||
                document.querySelector('.ideas-shelf')?.textContent?.includes('Notizen werden geladen…') ||
                ![...document.querySelectorAll('.ideas-stage-filter button')].some((item) => item.textContent?.includes('Verarbeitet') && Number(item.querySelector('span')?.textContent) > 0)); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              const boardIdeasFilter = [...document.querySelectorAll('.ideas-stage-filter button')].find((item) => item.textContent?.includes('Verarbeitet'));
              if (!(boardIdeasFilter instanceof HTMLButtonElement)) throw new Error('Statusfilter für übernommene Ideen fehlt.');
              boardIdeasFilter.click();
              for (let attempt = 0; attempt < 200 && ![...document.querySelectorAll('.ideas-note-open')].some((item) => item.textContent?.includes('Smoke-Idee')); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              if (![...document.querySelectorAll('.ideas-note-open')].some((item) => item.textContent?.includes('Smoke-Idee'))) throw new Error('Gespeicherte Idee wurde nach Reload nicht angezeigt: ' + JSON.stringify({
                status: document.querySelector('.ideas-stage-filter')?.textContent, active: document.querySelector('.ideas-stage-filter [aria-current="true"]')?.textContent,
                notes: [...document.querySelectorAll('.ideas-note-open')].map((item) => item.textContent?.slice(0, 100)),
                shelf: document.querySelector('.ideas-shelf')?.textContent?.slice(0, 400),
              }));
              const smokeNote = [...document.querySelectorAll('.ideas-note')].find((item) => item.textContent?.includes('Smoke-Idee'));
              if (!smokeNote || smokeNote.querySelector('.ideas-note-foot button')?.textContent?.includes('Weiterdenken'))
                throw new Error('Übernommene Ursprungsnotiz bietet noch eine verändernde Diskussion an.');
              smokeNote.querySelector('button.ideas-note-open')?.click();
              for (let attempt = 0; attempt < 100 && !document.querySelector('.ideas-editor-head')?.textContent?.includes('Übernommene Notiz'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              if (!document.querySelector('.ideas-note-field textarea')?.disabled || !(await sessionsUnchanged()))
                throw new Error('Übernommene Ursprungsnotiz ist nicht unverändert erhalten.');
              const openIdeasFilter = [...document.querySelectorAll('.ideas-stage-filter button')].find((item) => item.textContent?.includes('Offen'));
              if (!(openIdeasFilter instanceof HTMLButtonElement)) throw new Error('Statusfilter für offene Ideen fehlt.');
              openIdeasFilter.click();
              for (let attempt = 0; attempt < 100 && ![...document.querySelectorAll('.ideas-note-open')].some((item) => item.textContent?.includes('Trello-Idee aktualisiert')); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              const openNote = [...document.querySelectorAll('.ideas-note')].find((item) => item.textContent?.includes('Trello-Idee aktualisiert'));
              const discussNote = [...(openNote?.querySelectorAll('.ideas-note-foot button') ?? [])].find((item) => item.textContent?.includes('Weiterdenken'));
              if (!openNote || !(discussNote instanceof HTMLButtonElement)) throw new Error('Tastaturweg zum Weiterdenken für offene Notizen fehlt.');
              discussNote.click();
              for (let attempt = 0; attempt < 100 && !document.querySelector('.ideas-open[aria-label="Trello-Idee aktualisiert"] .ideas-ask'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              if (document.querySelector('.ideas-ask textarea')?.disabled || !(await sessionsUnchanged())) throw new Error('Weiterdenken öffnete nicht nur die offene Notiz.');
              const leaveDiscussion = document.querySelector('.ideas-open-close');
              if (!(leaveDiscussion instanceof HTMLButtonElement)) throw new Error('Diskussion lässt sich vor dem Drop nicht schließen.');
              leaveDiscussion.click();
              for (let attempt = 0; attempt < 100 && document.querySelector('.ideas-open'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              if (document.querySelector('.ideas-open')) throw new Error('Die vorherige Diskussion blieb vor dem Drop offen.');
              const dragData = new DataTransfer();
              openNote.dispatchEvent(new DragEvent('dragstart', { bubbles: true, dataTransfer: dragData }));
              const discussionDrop = document.querySelector('.ideas-conversation');
              discussionDrop?.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: dragData }));
              discussionDrop?.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dragData }));
              for (let attempt = 0; attempt < 100 && !document.querySelector('.ideas-open[aria-label="Trello-Idee aktualisiert"] .ideas-ask'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              if (!document.querySelector('.ideas-open[aria-label="Trello-Idee aktualisiert"] .ideas-ask') || !(await sessionsUnchanged())) throw new Error('Offene Notiz ließ sich nicht lokal per Drop besprechen oder startete einen Agenten.');
              const ideaImport = document.querySelector('.ideas-heading button.ideas-trello-entry');
              const selectedTrelloIdea = [...document.querySelectorAll('.ideas-note-open')].find((item) => item.textContent?.includes('Trello-Idee aktualisiert'));
              if (!(ideaImport instanceof HTMLButtonElement) || !(selectedTrelloIdea instanceof HTMLButtonElement)) throw new Error('Aktualisierte Trello-Idee oder Import-Einstieg fehlt im Ideenraum.');
              selectedTrelloIdea.click();
              for (let attempt = 0; attempt < 100 && document.querySelector('.ideas-editor input')?.value !== 'Trello-Idee aktualisiert'; attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              if (document.querySelector('.ideas-editor input')?.value !== 'Trello-Idee aktualisiert') throw new Error('Vorgemerkte Trello-Idee wurde nicht geöffnet.');
              ideaImport.click();
              for (let attempt = 0; attempt < 100 && !document.querySelector('.trello-import-dialog'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              const ideaDialog = document.querySelector('.trello-import-dialog');
              if (!ideaDialog?.querySelector('#trello-import-title')?.textContent?.includes('Trello') || !ideaDialog.textContent?.includes('Ideen')) throw new Error('Trello-Ideen-Vorschau wurde nicht geöffnet.');
              const trelloIdeaFileTab = [...ideaDialog.querySelectorAll('.trello-source-tabs button')].find((item) => item.textContent?.includes('JSON-Datei'));
              if (!trelloIdeaFileTab) throw new Error('Trello-Ideen: JSON-Datei-Einstieg fehlt.');
              for (let attempt = 0; attempt < 100 && trelloIdeaFileTab.disabled; attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              trelloIdeaFileTab.click();
              for (let attempt = 0; attempt < 100 && !ideaDialog.querySelector('input[type="file"]'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              const ideaFile = ideaDialog.querySelector('input[type="file"]');
              if (!(ideaFile instanceof HTMLInputElement)) throw new Error('Trello-Ideen: Dateiauswahl fehlt.');
              const changedSource = JSON.stringify({ name: 'Synthetisches Trello-Board', lists: [{ id: 'cccccccccccccccccccccccc', name: 'Ideen' }], cards: [{ id: 'bbbbbbbbbbbbbbbbbbbbbbbb', idList: 'cccccccccccccccccccccccc', name: 'Trello-Idee aktualisiert', desc: 'Neue Quelle', closed: false }] });
              const trelloIdeaTransfer = new DataTransfer();
              trelloIdeaTransfer.items.add(new File([changedSource], 'synthetic-trello.json', { type: 'application/json' }));
              ideaFile.files = trelloIdeaTransfer.files;
              ideaFile.dispatchEvent(new Event('change', { bubbles: true }));
              for (let attempt = 0; attempt < 100 && !ideaDialog.querySelector('.trello-preview-item button'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              const trelloIdeaCompareButton = ideaDialog.querySelector('.trello-preview-item button');
              if (!(trelloIdeaCompareButton instanceof HTMLButtonElement) || !ideaDialog.textContent?.includes('Trello-Quelle geändert')) throw new Error('Trello-Ideen: Quelländerung wurde nicht sichtbar.');
              trelloIdeaCompareButton.click();
              for (let attempt = 0; attempt < 100 && !ideaDialog.querySelector('.trello-source-comparison'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              const comparisonPanel = ideaDialog.querySelector('.trello-source-comparison');
              if (!comparisonPanel?.textContent?.includes('Neue Quelle') || !comparisonPanel.textContent.includes('Später planen')) throw new Error('Trello-Ideen: Quellenvergleich zeigt die beiden Fassungen nicht.');
              const notesChoice = [...comparisonPanel.querySelectorAll('.trello-compare-actions label')].find((item) => item.textContent?.includes('Notizen aus Trello'));
              const notesInput = notesChoice?.querySelector('input');
              if (!(notesInput instanceof HTMLInputElement)) throw new Error('Trello-Ideen: Feldauswahl fehlt.');
              notesInput.click();
              const applySourceButton = [...comparisonPanel.querySelectorAll('button')].find((item) => item.textContent?.includes('Ausgewählte Felder übernehmen'));
              if (!(applySourceButton instanceof HTMLButtonElement) || applySourceButton.disabled) throw new Error('Trello-Ideen: bewusste Übernahme fehlt.');
              applySourceButton.click();
              for (let attempt = 0; attempt < 100 && !ideaDialog.querySelector('.trello-source-comparison [role="status"]'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              if (!ideaDialog.querySelector('.trello-source-comparison [role="status"]') || !(await window.studio.ideas(boardProject.id)).some((item) => item.title === 'Trello-Idee aktualisiert' && item.body.includes('Neue Quelle'))) throw new Error('Trello-Ideen: selektive Übernahme erreichte SQLite nicht.');
              for (let attempt = 0; attempt < 100 && !document.querySelector('.ideas-editor textarea')?.value.includes('Neue Quelle'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              if (!document.querySelector('.ideas-editor textarea')?.value.includes('Neue Quelle')) throw new Error('Trello-Ideen: geöffneter Editor blieb nach Quellenübernahme veraltet.');
              for (let attempt = 0; attempt < 100 && ideaDialog.querySelector('button[aria-label="Schließen"]')?.disabled; attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              ideaDialog.querySelector('button[aria-label="Schließen"]')?.click();
              for (let attempt = 0; attempt < 100 && document.querySelector('.trello-import-dialog'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              if (document.querySelector('.trello-import-dialog') || (await window.studio.ideas(boardProject.id)).length !== 2) throw new Error('Abbruch im Trello-Ideen-Dialog veränderte den Ideenraum.');
              [...document.querySelectorAll('.ideas-stage-filter button')].find((item) => item.textContent?.includes('Verarbeitet'))?.click();
              for (let attempt = 0; attempt < 100 && ![...document.querySelectorAll('.ideas-note-open')].some((item) => item.textContent?.includes('Smoke-Idee')); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              const localIdeaButton = [...document.querySelectorAll('.ideas-note-open')].find((item) => item.textContent?.includes('Smoke-Idee'));
              if (!(localIdeaButton instanceof HTMLButtonElement)) throw new Error('Lokale Idee für Duplikatvergleich fehlt.');
              const localIdea = (await window.studio.ideas(boardProject.id)).find((item) => item.title === 'Smoke-Idee');
              if (!localIdea) throw new Error('Gespeicherte Vergleichsidee fehlt.');
              await window.studio.updateCard({ id: bulkCard.id, title: 'Smoke-Idee', description: 'Smoke-Karte als Vergleichsquelle' });
              localIdeaButton.click();
              for (let attempt = 0; attempt < 100 && document.querySelector('.ideas-editor input')?.value !== 'Smoke-Idee'; attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              document.querySelector('.ideas-similar > summary')?.click();
              const matchCheck = [...document.querySelectorAll('.idea-match-panel button')].find((item) => item.textContent?.includes('Vorschläge prüfen'));
              if (!(matchCheck instanceof HTMLButtonElement) || matchCheck.disabled) throw new Error('Ähnlichkeitsprüfung ist nicht bewusst startbar.');
              matchCheck.click();
              for (let attempt = 0; attempt < 100 && !document.querySelector('.idea-match-pair'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              const matchPair = document.querySelector('.idea-match-pair');
              if (!matchPair?.textContent?.includes('Synthetische Notiz') || !matchPair.textContent.includes('Smoke-Karte')) throw new Error('Ideen-/Board-Vergleich zeigt die beiden Quellen nicht: ' + matchPair?.textContent?.slice(0, 300));
              const matchLink = [...document.querySelectorAll('.idea-match-actions button')].find((item) => item.textContent?.includes('Als dieselbe Idee verknüpfen'));
              if (!(matchLink instanceof HTMLButtonElement) || matchLink.disabled || (await window.studio.previewIdeaMatches({ projectId: boardProject.id, ideaId: localIdea.id })).links.length) throw new Error('Duplikat-Vorschau schrieb vor Bestätigung.');
              matchLink.click();
              for (let attempt = 0; attempt < 100 && !(await window.studio.previewIdeaMatches({ projectId: boardProject.id, ideaId: localIdea.id })).links.length; attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              const matched = await window.studio.previewIdeaMatches({ projectId: boardProject.id, ideaId: localIdea.id });
              if (matched.links[0]?.id !== bulkCard.id || !document.querySelector('.idea-match-links')?.textContent?.includes('Bereits verbunden') || !(await sessionsUnchanged())) throw new Error('Bewusste Duplikat-Verknüpfung wurde nicht gespeichert oder startete einen Agenten.');
              const unlinkMatch = [...document.querySelectorAll('.idea-match-links button')].find((item) => item.textContent?.includes('Lösen'));
              unlinkMatch?.click();
              for (let attempt = 0; attempt < 100 && (await window.studio.previewIdeaMatches({ projectId: boardProject.id, ideaId: localIdea.id })).links.length; attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              if ((await window.studio.previewIdeaMatches({ projectId: boardProject.id, ideaId: localIdea.id })).links.length) throw new Error('Duplikat-Verknüpfung ließ sich nicht lösen.');
              await window.studio.updateCard({ id: bulkCard.id, title: 'Smoke-Karte', description: bulkCard.description });
              [...document.querySelectorAll('nav[aria-label="Hauptnavigation"] button')].find((item) => item.textContent?.trim() === 'Board')?.click();
              for (let attempt = 0; attempt < 100 && !document.querySelector('.task-card'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              const boardTools = document.querySelector('details.board-more-tools:not(.board-team-tools)');
              const more = boardTools?.querySelector(':scope > summary');
              if (!more?.checkVisibility()) throw new Error('Weitere Aktionen im Board fehlen.');
              if (!boardTools.open) more.click();
              const discussion = [...boardTools.querySelectorAll('.board-more-tools-content button')].find((item) => item.textContent?.includes('Aufgabe vorbereiten'));
              if (!boardTools.open || !discussion?.checkVisibility() || discussion.disabled) throw new Error('Aufgabenklärung fehlt im Board.');
              discussion.click();
              for (let attempt = 0; attempt < 100 && !document.querySelector('[role="dialog"][aria-label="Aufgabe besprechen"]'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              if (!document.querySelector('[role="dialog"][aria-label="Aufgabe besprechen"]')) throw new Error('Aufgabenklärung öffnete sich nicht.');
              document.querySelector('[role="dialog"][aria-label="Aufgabe besprechen"] button[aria-label="Schließen"]')?.click();
              const projectChatNav = document.querySelector('.project-chat-launcher');
              if (!projectChatNav) throw new Error('Projektgespräch fehlt in der Navigation.');
              projectChatNav.click();
              const visible = (selector) => document.querySelector(selector)?.checkVisibility();
              for (let attempt = 0; attempt < 100 && !visible('.project-chat-agents:not([hidden]) .work-hub'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              if (!visible('.agent-feed-tab[aria-current="page"]') || !visible('.project-chat-agents:not([hidden]) .work-hub') || !(await sessionsUnchanged()))
                throw new Error('Das Projektgespräch startet nicht in der Agentenübersicht.');
              document.querySelector('.project-chat-scope button:first-child')?.click();
              for (let attempt = 0; attempt < 100 && !visible('.project-chat'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              if (!visible('.project-chat[aria-label="Projektgespräch"]') || !(await sessionsUnchanged())) throw new Error('Projektgespräch wurde nicht als lesende Arbeitsfläche geöffnet.');
              const conversationField = document.querySelector('.project-chat textarea');

              for (let attempt = 0; attempt < 100 && !document.querySelector('.project-chat-host.dock:not([hidden])'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              if (!document.querySelector('.project-chat-host.dock:not([hidden])') || !conversationField?.isConnected || !(await sessionsUnchanged())) throw new Error('Projektgespräch blieb beim Öffnen des Fensters nicht erhalten.');
              document.querySelector('.project-chat-close')?.click();
              for (let attempt = 0; attempt < 100 && !document.querySelector('.project-chat-host.dock[hidden]'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              const whiteboardNav = [...document.querySelectorAll('nav[aria-label="Hauptnavigation"] button')].find((item) => item.textContent?.includes('Whiteboard'));
              if (!whiteboardNav) throw new Error('Whiteboard-Navigation fehlt.');
              whiteboardNav.click();
              for (let attempt = 0; attempt < 100 && !document.querySelector('.wb-view'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              document.querySelector('.project-chat-launcher')?.click();
              for (let attempt = 0; attempt < 100 && !document.querySelector('.project-chat-host.dock:not([hidden])'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              if (!document.querySelector('.project-chat-host.dock:not([hidden])') || !conversationField?.isConnected) throw new Error('Projektgespräch ging beim Wechsel zum Whiteboard verloren.');
              document.querySelector('button[aria-label="Projektgespräch schließen"]')?.click();
              for (let attempt = 0; attempt < 100 && !document.querySelector('.project-chat-host.dock[hidden]'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              if (!document.querySelector('.project-chat-host.dock[hidden]') || !conversationField?.isConnected) throw new Error('Projektgespräch wurde beim Schließen unerwartet gelöscht: hidden=' + Boolean(document.querySelector('.project-chat-host.dock[hidden]')) + ', connected=' + conversationField?.isConnected + '.');
              let whiteboardReady = false;
              for (let attempt = 0; attempt < 300; attempt++) {
                whiteboardReady = Boolean(document.querySelector('.wb-canvas') && document.querySelector('.wb-node'));
                if (whiteboardReady) break;
                await new Promise((resolve) => setTimeout(resolve, 50));
              }
              const whiteboard = await window.studio.whiteboard(boardProject.id);
              if (!whiteboardReady || whiteboard.nodes.length !== 2 || whiteboard.edges.length !== 1) throw new Error('Whiteboard-Boxen oder Verbindungen wurden nach Reload nicht angezeigt/gespeichert.');
              const folderNode = [...document.querySelectorAll('.wb-node')].find((item) => item.textContent?.includes('Smoke-Ordner'));
              if (!folderNode) throw new Error('Whiteboard-Ordnerbox fehlt im Canvas.');
              folderNode.click();
              let impactButton;
              for (let attempt = 0; attempt < 100; attempt++) {
                impactButton = [...document.querySelectorAll('.wb-impact button')].find((item) => item.textContent?.includes('Direkte Imports prüfen'));
                if (impactButton && !impactButton.disabled) break;
                await new Promise((resolve) => setTimeout(resolve, 50));
              }
              if (!impactButton || impactButton.disabled) throw new Error('Whiteboard-Änderungswirkung fehlt im Inspector.');
              impactButton.click();
              for (let attempt = 0; attempt < 100 && !document.querySelector('.wb-impact-result'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              if (!document.querySelector('.wb-impact-result')?.textContent?.includes('screen.ts:1')) throw new Error('Whiteboard-Importbeleg fehlt im Inspector.');
              if (!document.querySelector('.wb-impact-result')?.textContent?.includes('page.ts:1') || !document.querySelector('.wb-impact-result')?.textContent?.includes('app.ts:1')) throw new Error('Whiteboard-Importkette fehlt im Inspector.');
              if (!document.querySelector('.wb-impact-result')?.textContent?.includes('Bezug: Ordner src')) throw new Error('Whiteboard-Importbeleg zeigt keinen geprüften Bezug.');
              const impactSessionsBefore = (await window.studio.snapshot(boardProject.id)).sessions.length;
              const impactDraftButton = document.querySelector('.wb-impact-result button[aria-label^="Kartenentwurf aus Import"]');
              if (!impactDraftButton) throw new Error('Whiteboard-Importbeleg bietet keinen Kartenentwurf.');
              impactDraftButton.click();
              for (let attempt = 0; attempt < 100 && !document.querySelector('form[aria-label="Karte aus Importbeleg"]'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              const impactForm = document.querySelector('form[aria-label="Karte aus Importbeleg"]');
              if (!impactForm?.querySelector('input') || !impactForm?.querySelector('textarea') || !impactForm.textContent?.includes('screen.ts:1')) throw new Error('Editierbarer Whiteboard-Import-Kartenentwurf fehlt.');
              const impactSubmit = impactForm.querySelector('button[type="submit"]');
              if (!impactSubmit || impactSubmit.disabled) throw new Error('Whiteboard-Import-Kartenentwurf konnte nicht bestätigt werden.');
              impactSubmit.click();
              let impactCard;
              for (let attempt = 0; attempt < 100; attempt++) {
                impactCard = (await window.studio.snapshot(boardProject.id)).cards.find((item) => item.title.includes('Änderung an src/widget.ts prüfen'));
                if (impactCard) break;
                await new Promise((resolve) => setTimeout(resolve, 50));
              }
              if (!impactCard?.description.includes('Whiteboard-Importbezug:') || !impactCard.description.includes('screen.ts:1 importiert src/widget.ts')) throw new Error('Whiteboard-Import-Karte ohne geprüften Quellenbezug.');
              if ((await window.studio.snapshot(boardProject.id)).sessions.length !== impactSessionsBefore) throw new Error('Whiteboard-Import-Karte startete einen Agenten.');
              for (let attempt = 0; attempt < 100 && !document.querySelector('.card-drawer'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              if (!document.querySelector('.card-drawer')) throw new Error('Neue Whiteboard-Import-Karte wurde nicht geöffnet.');
              document.querySelector('.card-drawer button[aria-label="Karte schließen"]')?.click();
              whiteboardNav.click();
              let folderAfterCard;
              for (let attempt = 0; attempt < 100; attempt++) {
                folderAfterCard = [...document.querySelectorAll('.wb-node')].find((item) => item.textContent?.includes('Smoke-Ordner'));
                if (folderAfterCard) break;
                await new Promise((resolve) => setTimeout(resolve, 50));
              }
              if (!folderAfterCard) throw new Error('Whiteboard nach Kartenanlage nicht erreichbar.');
              folderAfterCard.click();
              let impactButtonAgain;
              for (let attempt = 0; attempt < 100; attempt++) {
                impactButtonAgain = [...document.querySelectorAll('.wb-impact button')].find((item) => item.textContent?.includes('Direkte Imports prüfen'));
                if (impactButtonAgain && !impactButtonAgain.disabled) break;
                await new Promise((resolve) => setTimeout(resolve, 50));
              }
              if (!impactButtonAgain || impactButtonAgain.disabled) throw new Error('Whiteboard-Importprüfung nach Kartenanlage fehlt.');
              impactButtonAgain.click();
              for (let attempt = 0; attempt < 100 && !document.querySelector('.wb-impact-result'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              if (!document.querySelector('.wb-impact-result')) throw new Error('Whiteboard-Importprüfung nach Kartenanlage ohne Ergebnis.');
              const pathInput = [...document.querySelectorAll('.wb-inspector label')].find((item) => item.textContent?.includes('Relativer Ordnerpfad'))?.querySelector('input');
              const pathSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
              if (!pathInput || !pathSetter) throw new Error('Whiteboard-Pfadeditor fehlt.');
              pathSetter.call(pathInput, 'docs');
              pathInput.dispatchEvent(new Event('input', { bubbles: true }));
              for (let attempt = 0; attempt < 100 && document.querySelector('.wb-impact-result'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              if (document.querySelector('.wb-impact-result')) throw new Error('Veralteter Whiteboard-Importbeleg bleibt nach Pfadänderung sichtbar.');
              const linkedSource = (await window.studio.whiteboard(boardProject.id)).nodes.find((item) =>
                item.reference?.kind === 'card' && item.reference.cardId === bulkCard.id);
              let linkedNode;
              for (let attempt = 0; attempt < 100; attempt++) {
                linkedNode = [...document.querySelectorAll('.wb-node')].find((item) => item.getAttribute('data-id') === linkedSource?.id);
                if (linkedNode) break;
                await new Promise((resolve) => setTimeout(resolve, 50));
              }
              if (!linkedSource || !linkedNode?.textContent?.includes('Smoke-Karte')) throw new Error('Verknüpfte Whiteboard-Box fehlt im Canvas.');
              linkedNode.click();
              for (let attempt = 0; attempt < 100; attempt++) {
                if ((await window.studio.whiteboard(boardProject.id)).nodes.find((item) => item.id === folderAfterCard.getAttribute('data-id'))?.reference?.path === 'docs') break;
                await new Promise((resolve) => setTimeout(resolve, 50));
              }
              const savedFolderDraft = (await window.studio.whiteboard(boardProject.id)).nodes.find((item) => item.id === folderAfterCard.getAttribute('data-id'));
              if (savedFolderDraft?.reference?.path !== 'docs' || savedFolderDraft.planState !== 'draft')
                throw new Error('Automatisch gespeicherte Whiteboard-Änderung blieb nicht als Entwurf geschützt.');
              const savedFolderElement = [...document.querySelectorAll('.wb-node')].find((item) => item.getAttribute('data-id') === savedFolderDraft.id);
              if (!savedFolderElement) throw new Error('Gespeicherte Whiteboard-Box fehlt im Canvas.');
              savedFolderElement.click();
              let acceptFolder;
              for (let attempt = 0; attempt < 100; attempt++) {
                acceptFolder = [...document.querySelectorAll('.wb-inspector button')].find((item) => item.textContent?.includes('In Plan übernehmen'));
                if (acceptFolder && !acceptFolder.disabled) break;
                await new Promise((resolve) => setTimeout(resolve, 50));
              }
              if (!acceptFolder || acceptFolder.disabled) throw new Error('Bewusste Whiteboard-Planübernahme fehlt: ' + document.querySelector('.wb-inspector')?.textContent?.slice(0, 400));
              acceptFolder.click();
              for (let attempt = 0; attempt < 100; attempt++) {
                if ((await window.studio.whiteboard(boardProject.id)).nodes.find((item) => item.id === savedFolderDraft.id)?.planState === 'accepted') break;
                await new Promise((resolve) => setTimeout(resolve, 50));
              }
              if ((await window.studio.whiteboard(boardProject.id)).nodes.find((item) => item.id === savedFolderDraft.id)?.planState !== 'accepted')
                throw new Error('Whiteboard-Entwurf wurde nicht bewusst in den Plan übernommen.');
              linkedNode.click();
              let openLinkedCard;
              for (let attempt = 0; attempt < 100; attempt++) {
                openLinkedCard = [...document.querySelectorAll('.wb-inspector button')].find((item) => item.textContent?.includes('Karte öffnen'));
                if (openLinkedCard) break;
                await new Promise((resolve) => setTimeout(resolve, 50));
              }
              if (!openLinkedCard) throw new Error('Whiteboard-Kartenlink fehlt im Inspector.');
              openLinkedCard.click();
              for (let attempt = 0; attempt < 100 && !document.querySelector('.card-drawer'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              if (!document.querySelector('.card-drawer')?.textContent?.includes('Smoke-Karte')) throw new Error('Whiteboard-Kartenlink öffnete nicht die Karte.');
              const qaForm = document.querySelector('.card-drawer .card-qa-form');
              if (!qaForm) throw new Error('Karten-QA-Formular fehlt.');
              for (let attempt = 0; attempt < 100 && document.querySelector('.card-qa')?.textContent?.includes('Gespeicherte Prüfungen werden geladen'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              if (document.querySelector('.card-qa')?.textContent?.includes('Gespeicherte Prüfungen werden geladen')) throw new Error('Karten-QA-Berichte wurden nicht geladen.');
              const qaInput = qaForm.querySelector('input');
              if (!qaInput) throw new Error('Karten-QA-URL-Feld fehlt.');
              const qaValueSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
              if (!qaValueSetter) throw new Error('Browser-QA-Eingabe kann im Smoke nicht gesetzt werden.');
              qaValueSetter.call(qaInput, ${JSON.stringify(qaUrl)});
              qaInput.dispatchEvent(new Event('input', { bubbles: true }));
              const qaViewport = qaForm.querySelector('select');
              const viewportSetter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')?.set;
              if (!qaViewport || !viewportSetter) throw new Error('Karten-QA-Prüfgrößen fehlen.');
              viewportSetter.call(qaViewport, 'tablet');
              qaViewport.dispatchEvent(new Event('change', { bubbles: true }));
              const qaButton = qaForm.querySelector('button[type="submit"]');
              for (let attempt = 0; attempt < 100 && qaButton?.disabled; attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              if (!qaButton || qaButton.disabled) throw new Error('Karten-QA-Schaltfläche wurde nicht aktiv.');
              qaButton?.click();
              let qaReport;
              const qaCard = (await window.studio.snapshot(boardProject.id)).cards.find((item) => item.title === 'Smoke-Karte');
              if (!qaCard) throw new Error('QA-Smoke-Karte fehlt.');
              for (let attempt = 0; attempt < 500; attempt++) {
                qaReport = (await window.studio.cardQaReports(qaCard.id))[0];
                if (qaReport) break;
                await new Promise((resolve) => setTimeout(resolve, 50));
              }
              if (qaReport?.status !== 'failed' || qaReport.viewportWidth !== 768 || qaReport.viewportHeight !== 1024 || !qaReport.diagnostics.some((item) => item.message.includes('BRANCHLOOM_QA_SMOKE_ERROR')) || qaReport.pageCheck !== 'complete' || !qaReport.pageObservations.some((item) => item.kind === 'missing-image-alt') || !qaReport.pageObservations.some((item) => item.kind === 'horizontal-overflow')) throw new Error('Lokale Karten-QA hat Tablet-Viewport, Browserfehler oder DOM-Hinweise nicht gespeichert: ' + JSON.stringify({ report: qaReport, form: qaForm.textContent, value: qaInput.value, disabled: qaButton?.disabled, error: document.querySelector('.card-qa .inline-error')?.textContent }));
              for (let attempt = 0; attempt < 100 && !document.querySelector('.card-qa-report')?.textContent?.includes('BRANCHLOOM_QA_SMOKE_ERROR'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              if (!document.querySelector('.card-qa-report')?.textContent?.includes('BRANCHLOOM_QA_SMOKE_ERROR') || !document.querySelector('.card-qa-report')?.textContent?.includes('haben keinen Bildtext') || !document.querySelector('.card-qa-report')?.textContent?.includes('breiter als das Fenster') || !document.querySelector('.card-qa-report')?.textContent?.includes('Git im Projektordner')) throw new Error('Karten-QA-Bericht wurde nicht samt DOM- und Git-Belegen sichtbar gerendert.');
              const teamReview = document.querySelector('.card-qa-report .team-review-panel');
              if (!teamReview) throw new Error('Saved QA screenshot has no local review panel.');
              teamReview.querySelector('summary')?.click();
              const reviewInputs = teamReview.querySelectorAll('.team-review-form input');
              if (reviewInputs.length !== 2) throw new Error('Local review scenario or reviewer input is missing.');
              qaValueSetter.call(reviewInputs[0], 'Synthetic settings review');
              reviewInputs[0].dispatchEvent(new Event('input', { bubbles: true }));
              qaValueSetter.call(reviewInputs[1], 'Synthetic reviewer');
              reviewInputs[1].dispatchEvent(new Event('input', { bubbles: true }));
              teamReview.querySelector('.team-review-form button[type="submit"]')?.click();
              let sharedRoom;
              for (let attempt = 0; attempt < 100; attempt++) {
                sharedRoom = (await window.studio.teamReviewRooms(qaCard.id))[0];
                if (sharedRoom && teamReview.querySelector('.team-review-share input')?.value.startsWith('http://127.0.0.1:') && teamReview.textContent?.includes('Synthetic settings review')) break;
                await new Promise((resolve) => setTimeout(resolve, 50));
              }
              if (sharedRoom?.qaReportId !== qaReport.id || !teamReview.querySelector('.team-review-share input')?.value.startsWith('http://127.0.0.1:') || !teamReview.textContent?.includes('Synthetic settings review')) throw new Error('Local review did not save or show its scoped link: ' + JSON.stringify({ sharedRoom, visible: teamReview.textContent, link: teamReview.querySelector('.team-review-share input')?.value }));
              if (!(await window.studio.teamReviewImage(sharedRoom.id)).startsWith('data:image/png;base64,')) throw new Error('Local review did not keep its saved screenshot.');
              const runSession = (await window.studio.snapshot(boardProject.id)).sessions.find((item) => item.cardId === qaCard.id);
              if (!runSession) throw new Error('Agentenlauf für Laufbeleg fehlt.');
              const runPanel = document.querySelector('.card-drawer .session-evidence');
              if (!runPanel) throw new Error('Laufbeleg fehlt in der Kartenansicht.');
              runPanel.querySelector('summary')?.click();
              for (let attempt = 0; attempt < 100 && !runPanel.querySelector('.session-evidence-facts'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              if (!runPanel.textContent?.includes('Kein Starttext') || !runPanel.textContent?.includes('CLI-Version') || !runPanel.textContent?.includes('Kein verifizierter Git-HEAD')) throw new Error('Startquellen oder offene Nachweise fehlen im sichtbaren Laufbeleg.');
              runPanel.querySelector('.session-evidence-qa-head button')?.click();
              let runQaSelect;
              for (let attempt = 0; attempt < 100; attempt++) {
                runQaSelect = runPanel.querySelector('.session-evidence-qa form select');
                if (runQaSelect?.querySelector('option[value="' + qaReport.id + '"]')) break;
                await new Promise((resolve) => setTimeout(resolve, 50));
              }
              if (!runQaSelect?.querySelector('option[value="' + qaReport.id + '"]')) throw new Error('Gespeicherter QA-Bericht erschien nicht zur bewussten Laufzuordnung.');
              viewportSetter.call(runQaSelect, qaReport.id); runQaSelect.dispatchEvent(new Event('change', { bubbles: true }));
              const runQaForm = runPanel.querySelector('.session-evidence-qa form');
              for (let attempt = 0; attempt < 100 && runQaForm?.querySelector('button[type="submit"]')?.disabled; attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              runQaForm?.querySelector('button[type="submit"]')?.click();
              for (let attempt = 0; attempt < 100 && !(await window.studio.sessionRunEvidence({ projectId: boardProject.id, sessionId: runSession.id })).linkedQa.length; attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              const linkedRunQa = await window.studio.sessionRunEvidence({ projectId: boardProject.id, sessionId: runSession.id });
              if (linkedRunQa.linkedQa[0]?.reportId !== qaReport.id || linkedRunQa.linkedQa[0]?.status !== 'failed' || !runPanel.textContent?.includes('Mit Fehlern')) throw new Error('Fehlgeschlagene QA wurde dem Lauf nicht korrekt und sichtbar zugeordnet.');
              const handoff = document.querySelector('.card-drawer .agent-handoff');
              const agentSelect = document.querySelector('.card-drawer .card-agent-choice select') ?? [...document.querySelectorAll('.card-drawer label')].find((item) => item.textContent?.includes('Agent für diesen Start'))?.querySelector('select');
              const targetAgent = (await window.studio.snapshot(boardProject.id)).agents.find((item) => item.enabled && item.id !== runSession.agentId);
              if (!handoff || !agentSelect || !targetAgent) throw new Error('Agentenwechsel-Einstieg oder anderer Zielagent fehlt.');
              viewportSetter.call(agentSelect, targetAgent.id); agentSelect.dispatchEvent(new Event('change', { bubbles: true }));
              handoff.querySelector('summary')?.click();
              let prepareHandoff;
              for (let attempt = 0; attempt < 100; attempt++) {
                prepareHandoff = [...handoff.querySelectorAll('button')].find((item) => item.textContent?.includes('Kontextpaket vorbereiten'));
                if (prepareHandoff && !prepareHandoff.disabled) break;
                await new Promise((resolve) => setTimeout(resolve, 50));
              }
              if (!prepareHandoff || prepareHandoff.disabled) throw new Error('Kontextpaket ließ sich vor einem Agentenwechsel nicht vorbereiten.');
              const handoffSessionsBefore = (await window.studio.snapshot(boardProject.id)).sessions.length;
              prepareHandoff.click();
              for (let attempt = 0; attempt < 100 && !handoff.querySelector('.agent-handoff-preview'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              if (!handoff.querySelector('.agent-handoff-preview textarea') || !handoff.textContent?.includes('Gespeicherte Sitzung') || !handoff.textContent?.includes('Browser-QA') || (await window.studio.snapshot(boardProject.id)).sessions.length !== handoffSessionsBefore) throw new Error('Quellmarkierte, editierbare Kontextvorschau fehlte oder startete vor Bestätigung einen Agenten.');
              for (let attempt = 0; attempt < 100 && prepareHandoff.disabled; attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              if (prepareHandoff.disabled) throw new Error('Kontextvorschau blieb nach dem Laden gesperrt.');
              prepareHandoff.click();
              viewportSetter.call(agentSelect, runSession.agentId); agentSelect.dispatchEvent(new Event('change', { bubbles: true }));
              await new Promise((resolve) => setTimeout(resolve, 250));
              if (handoff.querySelector('.agent-handoff-preview') || (await window.studio.snapshot(boardProject.id)).sessions.length !== handoffSessionsBefore) throw new Error('Verspätete Kontextvorschau blieb nach Zielagentwechsel sichtbar oder startete einen Lauf.');
              const acceptance = document.querySelector('.card-drawer .card-acceptance');
              const acceptanceForm = acceptance?.querySelector('.card-acceptance-create');
              const acceptanceInput = acceptanceForm?.querySelector('input');
              if (!acceptanceForm || !acceptanceInput) throw new Error('Karten-Abnahmekriterienformular fehlt.');
              qaValueSetter.call(acceptanceInput, 'Mobile Navigation zeigt den Fehlerzustand');
              acceptanceInput.dispatchEvent(new Event('input', { bubbles: true }));
              for (let attempt = 0; attempt < 100 && acceptanceForm.querySelector('button[type="submit"]')?.disabled; attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              acceptanceForm.querySelector('button[type="submit"]')?.click();
              let acceptanceCriterion;
              for (let attempt = 0; attempt < 100; attempt++) {
                acceptanceCriterion = (await window.studio.cardCriteria(qaCard.id))[0];
                if (acceptanceCriterion && acceptance?.querySelector('summary')?.textContent === 'Fertig, wenn … (1)') break;
                await new Promise((resolve) => setTimeout(resolve, 50));
              }
              if (!acceptanceCriterion || acceptance?.querySelector('summary')?.textContent !== 'Fertig, wenn … (1)') throw new Error('Abnahmekriterium oder seine Zahl in der Überschrift fehlt.');
              let linkForm;
              let linkSelect;
              let linkNote;
              for (let attempt = 0; attempt < 100; attempt++) {
                const acceptanceDetails = acceptance.querySelector('.card-acceptance-edit');
                if (acceptanceDetails && !acceptanceDetails.open) acceptanceDetails.querySelector('summary')?.click();
                linkForm = acceptanceDetails?.querySelectorAll('form')[1];
                linkSelect = linkForm?.querySelector('select');
                linkNote = linkForm?.querySelector('input');
                if (linkSelect?.querySelector('option[value="qa:' + qaReport.id + '"]')) break;
                await new Promise((resolve) => setTimeout(resolve, 50));
              }
              if (!linkForm || !linkSelect || !linkNote || !linkSelect.querySelector('option[value="qa:' + qaReport.id + '"]')) throw new Error('Gespeicherter QA-Bericht fehlt als Karten-Prüfquelle: ' + JSON.stringify({ options: [...(linkSelect?.options ?? [])].map((option) => option.value), expected: qaReport.id, directReports: (await window.studio.cardQaReports(qaCard.id)).map((item) => item.id) }));
              viewportSetter.call(linkSelect, 'qa:' + qaReport.id);
              linkSelect.dispatchEvent(new Event('change', { bubbles: true }));
              qaValueSetter.call(linkNote, 'Der Bericht zeigt den Konsole-Fehler bei Tablet-Größe.');
              linkNote.dispatchEvent(new Event('input', { bubbles: true }));
              for (let attempt = 0; attempt < 100 && linkForm.querySelector('button[type="submit"]')?.disabled; attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              linkForm.querySelector('button[type="submit"]')?.click();
              for (let attempt = 0; attempt < 100 && !(await window.studio.cardCriteria(qaCard.id))[0]?.evidence.length; attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              const linkedAcceptance = (await window.studio.cardCriteria(qaCard.id))[0];
              if (linkedAcceptance?.evidence[0]?.sourceId !== qaReport.id || linkedAcceptance.evidence[0]?.sourceStatus !== 'failed' || !acceptance.textContent?.includes('Seite geprüft, Fehler gefunden') || !(await sessionsUnchanged())) throw new Error('QA-Verweis am Abnahmekriterium oder Agentenruhe fehlt.');
              const acceptanceSource = [...acceptance.querySelectorAll('.card-acceptance-evidence-actions button')].find((item) => item.textContent?.includes('Beleg ansehen'));
              if (!acceptanceSource) throw new Error('Verknüpfter QA-Bericht lässt sich nicht öffnen.');
              acceptanceSource.click();
              for (let attempt = 0; attempt < 100 && document.activeElement?.id !== 'card-qa-report-' + qaReport.id; attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              if (document.activeElement?.id !== 'card-qa-report-' + qaReport.id) throw new Error('QA-Verweis führte nicht zum zugeordneten Bericht.');
              const splitPanel = document.querySelector('.card-drawer .card-split');
              const splitOpen = [...(splitPanel?.querySelectorAll('button') ?? [])].find((item) => item.textContent?.includes('Teilkarten planen'));
              if (!splitOpen) throw new Error('Karten-Teilung ist in der Kartenansicht nicht erreichbar.');
              const beforeSplit = (await window.studio.snapshot(boardProject.id)).cards.length;
              splitOpen.click();
              for (let attempt = 0; attempt < 100 && !splitPanel?.querySelector('.card-split-editor'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              const splitEditor = splitPanel?.querySelector('.card-split-editor');
              const splitTitles = splitEditor?.querySelectorAll('.card-split-drafts input');
              const splitDescriptions = splitEditor?.querySelectorAll('.card-split-drafts textarea');
              const splitDependencies = splitEditor?.querySelectorAll('.card-split-drafts select');
              const splitTextSetter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set;
              if (!splitEditor || splitTitles?.length !== 2 || splitDescriptions?.length !== 2 || splitDependencies?.length !== 2 || !splitTextSetter) throw new Error('Bearbeitbarer Teilkarten-Entwurf fehlt.');
              qaValueSetter.call(splitTitles[0], 'BRANCHLOOM_SPLIT_PLAN'); splitTitles[0].dispatchEvent(new Event('input', { bubbles: true }));
              qaValueSetter.call(splitTitles[1], 'BRANCHLOOM_SPLIT_BUILD'); splitTitles[1].dispatchEvent(new Event('input', { bubbles: true }));
              splitTextSetter.call(splitDescriptions[1], 'Synthetische Umsetzung nach Planung.'); splitDescriptions[1].dispatchEvent(new Event('input', { bubbles: true }));
              viewportSetter.call(splitDependencies[1], '0'); splitDependencies[1].dispatchEvent(new Event('change', { bubbles: true }));
              const splitPreviewButton = [...splitEditor.querySelectorAll('button')].find((item) => item.textContent?.includes('Vorschau prüfen'));
              for (let attempt = 0; attempt < 100 && splitPreviewButton?.disabled; attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              if (!splitPreviewButton || splitPreviewButton.disabled) throw new Error('Teilungsvorschau blieb gesperrt.');
              splitPreviewButton.click();
              for (let attempt = 0; attempt < 100 && !splitPanel.querySelector('.card-split-preview'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              if (!splitPanel.querySelector('.card-split-preview')?.textContent?.includes('BRANCHLOOM_SPLIT_BUILD') || (await window.studio.snapshot(boardProject.id)).cards.length !== beforeSplit) throw new Error('Teilungsvorschau fehlt oder hat vor Bestätigung Karten angelegt.');
              const splitConfirm = [...splitPanel.querySelectorAll('.card-split-preview button')].find((item) => item.textContent?.includes('Teilkarten anlegen'));
              if (!splitConfirm) throw new Error('Expliziter Teilkarten-Übernahmeknopf fehlt.');
              splitConfirm.click();
              let splitCards;
              for (let attempt = 0; attempt < 100; attempt++) {
                splitCards = (await window.studio.snapshot(boardProject.id)).cards.filter((item) => item.title.startsWith('BRANCHLOOM_SPLIT_'));
                if (splitCards.length === 2 && splitPanel.textContent?.includes('BRANCHLOOM_SPLIT_BUILD')) break;
                await new Promise((resolve) => setTimeout(resolve, 50));
              }
              const splitLinks = await window.studio.cardSplitLinks(qaCard.id);
              if (splitCards?.length !== 2 || splitLinks.children.length !== 2 || splitLinks.children[1]?.dependsOnCardId !== splitCards.find((item) => item.title === 'BRANCHLOOM_SPLIT_PLAN')?.id || (await window.studio.cardSplitLinks(splitCards.find((item) => item.title === 'BRANCHLOOM_SPLIT_BUILD').id)).parent?.cardId !== qaCard.id || !(await sessionsUnchanged())) throw new Error('Teilung speicherte Eltern-/Abhängigkeitslinks nicht oder startete einen Agenten.');
              const fixButton = [...document.querySelectorAll('.card-qa-report .card-qa-fix-card button')].find((item) => item.textContent?.includes('Fixkarte vorbereiten'));
              if (!fixButton) throw new Error('QA-Fixkarten-Aktion fehlt im gespeicherten Fehlerbericht.');
              const countBeforeFix = (await window.studio.snapshot(boardProject.id)).cards.length;
              fixButton.click();
              for (let attempt = 0; attempt < 100 && !document.querySelector('.card-qa-fix-card form'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              const fixForm = document.querySelector('.card-qa-fix-card form');
              if (!fixForm || !(fixForm.querySelector('textarea')?.value ?? '').includes('BRANCHLOOM_QA_SMOKE_ERROR') || (await window.studio.snapshot(boardProject.id)).cards.length !== countBeforeFix) throw new Error('QA-Fixkarten-Entwurf oder unveränderte Karte vor Bestätigung fehlt.');
              const fixTitle = fixForm.querySelector('input');
              const fixDescription = fixForm.querySelector('textarea');
              const fixColumn = fixForm.querySelector('select');
              const textSetter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set;
              if (!fixTitle || !fixDescription || !fixColumn || !textSetter) throw new Error('QA-Fixkarten-Entwurf ist nicht editierbar.');
              qaValueSetter.call(fixTitle, 'BRANCHLOOM_QA_FIX_CARD'); fixTitle.dispatchEvent(new Event('input', { bubbles: true }));
              textSetter.call(fixDescription, 'Synthetischer Reproduktionsschritt'); fixDescription.dispatchEvent(new Event('input', { bubbles: true }));
              const planningColumn = (await window.studio.snapshot(boardProject.id)).columns.find((item) => item.name === 'Planning');
              if (!planningColumn) throw new Error('Manuelle Planning-Spalte fehlt.');
              viewportSetter.call(fixColumn, planningColumn.id); fixColumn.dispatchEvent(new Event('change', { bubbles: true }));
              fixForm.querySelector('button[type="submit"]')?.click();
              let qaFixCard;
              for (let attempt = 0; attempt < 100; attempt++) {
                qaFixCard = (await window.studio.snapshot(boardProject.id)).cards.find((item) => item.title === 'BRANCHLOOM_QA_FIX_CARD');
                if (qaFixCard) break;
                await new Promise((resolve) => setTimeout(resolve, 50));
              }
              if (!qaFixCard || qaFixCard.columnId !== planningColumn.id || !qaFixCard.description.includes('Synthetischer Reproduktionsschritt') || !qaFixCard.description.includes(qaReport.id) || !(await sessionsUnchanged())) throw new Error('Bestätigte QA-Fixkarte, Quellenbezug oder Agentenruhe fehlt.');
              const screenshotButton = [...document.querySelectorAll('.card-qa-screenshot button')].find((item) => item.textContent?.includes('Screenshot ansehen'));
              if (!screenshotButton) throw new Error('QA-Screenshot-Knopf fehlt.');
              screenshotButton.click();
              for (let attempt = 0; attempt < 100 && !document.querySelector('.card-qa-screenshot img[src^="data:image/png;base64,"]'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              const screenshotImage = document.querySelector('.card-qa-screenshot img[src^="data:image/png;base64,"]');
              if (!screenshotImage) throw new Error('QA-Screenshot wurde nach Klick nicht im Kartenbericht geöffnet.');
              await screenshotImage.decode();
              if (!screenshotImage.naturalWidth || screenshotImage.naturalWidth > 768 || screenshotImage.naturalHeight > 1024) throw new Error('QA-Screenshot überschreitet die gewählte Prüfgröße.');
              for (let attempt = 0; attempt < 100 && qaButton.disabled; attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              if (qaButton.disabled) throw new Error('Zweiter QA-Lauf konnte nicht gestartet werden.');
              viewportSetter.call(qaViewport, 'mobile');
              qaViewport.dispatchEvent(new Event('change', { bubbles: true }));
              qaButton.click();
              let comparisonReports;
              for (let attempt = 0; attempt < 300; attempt++) {
                comparisonReports = await window.studio.cardQaReports(qaCard.id);
                if (comparisonReports.length >= 2) break;
                await new Promise((resolve) => setTimeout(resolve, 50));
              }
              if (comparisonReports?.length !== 2 || !comparisonReports.every((item) => item.screenshotAvailable) || comparisonReports[0].viewportWidth !== 390 || comparisonReports[0].viewportHeight !== 844) throw new Error('Zwei QA-Screenshots oder Mobile-Viewport fehlen.');
              for (let attempt = 0; attempt < 100 && document.querySelector('.card-qa-screenshot img'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              if (document.querySelector('.card-qa-screenshot img')) throw new Error('Eingeklappter QA-Bericht hielt den geladenen Screenshot im DOM.');
              let comparisonSelects;
              for (let attempt = 0; attempt < 100; attempt++) {
                comparisonSelects = [...document.querySelectorAll('.card-qa-comparison select')];
                if (comparisonSelects.length === 2) break;
                await new Promise((resolve) => setTimeout(resolve, 50));
              }
              if (comparisonSelects?.length !== 2) throw new Error('Visual-Diff-Auswahl fehlt.');
              const selectValueSetter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')?.set;
              if (!selectValueSetter) throw new Error('Visual-Diff-Auswahl kann im Smoke nicht gesetzt werden.');
              selectValueSetter.call(comparisonSelects[0], comparisonReports[1].id);
              comparisonSelects[0].dispatchEvent(new Event('change', { bubbles: true }));
              selectValueSetter.call(comparisonSelects[1], comparisonReports[0].id);
              comparisonSelects[1].dispatchEvent(new Event('change', { bubbles: true }));
              const compareButton = [...document.querySelectorAll('.card-qa-comparison button')].find((item) => item.textContent?.includes('Visuell vergleichen'));
              for (let attempt = 0; attempt < 100 && compareButton?.disabled; attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              if (!compareButton || compareButton.disabled) throw new Error('Visual-Diff-Vergleich wurde nicht aktiv.');
              compareButton.click();
              for (let attempt = 0; attempt < 100 && document.querySelectorAll('.card-qa-comparison-images img').length !== 2; attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              const comparedImages = [...document.querySelectorAll('.card-qa-comparison-images img')];
              if (comparedImages.length !== 2) throw new Error('Visual-Diff zeigte nicht beide gespeicherten Bilder.');
              await Promise.all(comparedImages.map((image) => image.decode()));
              if (document.querySelector('.card-qa-overlay-toggle')) throw new Error('Unterschiedliche Viewports boten fälschlich eine Überlagerung an.');
              if (!document.querySelector('.card-qa-comparison-view')?.textContent?.includes('Viewport: 768 × 1024 px') || !document.querySelector('.card-qa-comparison-view')?.textContent?.includes('Viewport: 390 × 844 px') || !document.querySelector('.card-qa-comparison-view')?.textContent?.includes('Git im Projektordner') || !document.querySelector('.card-qa-comparison-view')?.textContent?.includes('keinem Commit nachweislich zugeordnet') || !document.querySelector('.card-qa-comparison-view')?.textContent?.includes('Keine Pixelbewertung')) throw new Error('Visual-Diff-Quellen, Prüfgrößen, Git-Belege oder Grenzen fehlen.');
              [...document.querySelectorAll('.card-qa-comparison-images button')].find((item) => item.textContent?.includes('Screenshot A vergrößern'))?.click();
              for (let attempt = 0; attempt < 100 && !document.querySelector('.card-qa-comparison-images figure.expanded'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              if (!document.querySelector('.card-qa-comparison-images figure.expanded')) throw new Error('Visual-Diff-Vergrößerung fehlt.');
              [...document.querySelectorAll('.card-qa-comparison-view button')].find((item) => item.textContent?.includes('Vergleich schließen'))?.click();
              for (let attempt = 0; attempt < 100 && document.querySelector('.card-qa-comparison-images img'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              if (document.querySelector('.card-qa-comparison-images img') || document.activeElement !== compareButton) throw new Error('Geschlossener Visual-Diff hielt Bilder oder Fokus nicht korrekt.');
              const matrix = document.querySelector('.card-qa-viewport-matrix');
              const matrixButton = [...(matrix?.querySelectorAll('button') ?? [])].find((item) => item.textContent?.includes('Gespeicherte Größen ansehen'));
              if (!matrix || !matrixButton || !matrix.textContent?.includes('Prüfgrößen einer Route')) throw new Error('Gespeicherte QA-Prüfgrößen fehlen.');
              if (matrix.querySelector('img')) throw new Error('QA-Prüfgrößen luden Bilder ohne ausdrücklichen Klick.');
              matrixButton.click();
              for (let attempt = 0; attempt < 100 && matrix.querySelectorAll('.card-qa-viewport-matrix-grid img').length !== 2; attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              const matrixImages = [...matrix.querySelectorAll('.card-qa-viewport-matrix-grid img')];
              if (matrixImages.length !== 2 || !matrix.textContent?.includes('Kein Screenshot dieser Größe für die Route gespeichert.') || !matrix.textContent?.includes('1280 × 800 px') || !matrix.textContent?.includes('768 × 1024 px') || !matrix.textContent?.includes('390 × 844 px') || !matrix.textContent?.includes('Keine gleichzeitige Live-Vorschau')) throw new Error('QA-Prüfgrößen zeigen nicht die zwei gespeicherten Aufnahmen, die Desktop-Lücke und die Grenzen.');
              if (matrix.querySelectorAll('time').length !== 2 || !matrix.textContent?.includes(${JSON.stringify(qaUrl)})) throw new Error('QA-Prüfgrößen zeigen Quelle und Zeiten nicht.');
              await Promise.all(matrixImages.map((item) => item.decode()));
              [...matrix.querySelectorAll('button')].find((item) => item.textContent?.includes('Größenansicht schließen'))?.click();
              for (let attempt = 0; attempt < 100 && matrix.querySelector('img'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              if (matrix.querySelector('img') || document.activeElement !== matrixButton) throw new Error('QA-Prüfgrößen hielten Bilder oder Fokus nach Schließen.');
              const qaExtra = qaForm.querySelector('textarea');
              const qaExtraSetter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set;
              if (!qaExtra || !qaExtraSetter) throw new Error('Mehrfach-Routenfeld fehlt im Karten-QA-Formular.');
              qaExtraSetter.call(qaExtra, ${JSON.stringify(`${qaUrl}second\n${qaUrl}third`)});
              qaExtra.dispatchEvent(new Event('input', { bubbles: true }));
              for (let attempt = 0; attempt < 100 && !qaButton.textContent?.includes('3 Seiten prüfen'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              if (!qaButton.textContent?.includes('3 Seiten prüfen')) throw new Error('Mehrfach-Routenlauf wurde nicht angeboten.');
              qaButton.click();
              let batchReports;
              for (let attempt = 0; attempt < 500; attempt++) {
                batchReports = await window.studio.cardQaReports(qaCard.id);
                if (batchReports.length === 5 && document.querySelector('.card-qa [role="status"]')?.textContent?.includes('3 von 3 Seiten geprüft')) break;
                await new Promise((resolve) => setTimeout(resolve, 50));
              }
              if (batchReports?.length !== 5 || !batchReports.some((item) => item.requestedUrl.endsWith('/second')) || !batchReports.some((item) => item.requestedUrl.endsWith('/third')) || !document.querySelector('.card-qa [role="status"]')?.textContent?.includes('3 von 3 Seiten geprüft')) throw new Error('Mehrfach-Routenlauf speicherte oder zeigte nicht alle drei QA-Berichte.');
              if (!(await sessionsUnchanged())) throw new Error('Mehrfach-Routenlauf startete einen Agenten.');
              const matchingMobile = batchReports.find((item) => item.id !== comparisonReports[0].id && item.requestedUrl === ${JSON.stringify(qaUrl)} && item.viewportWidth === 390 && item.viewportHeight === 844 && item.screenshotAvailable);
              if (!matchingMobile) throw new Error('Zweiter gespeicherter Mobile-Screenshot derselben Route fehlt.');
              const matchingSelects = [...document.querySelectorAll('.card-qa-comparison select')];
              if (matchingSelects.length !== 2) throw new Error('Vergleichsauswahl nach mehreren Routen fehlt.');
              selectValueSetter.call(matchingSelects[0], comparisonReports[0].id);
              matchingSelects[0].dispatchEvent(new Event('change', { bubbles: true }));
              selectValueSetter.call(matchingSelects[1], matchingMobile.id);
              matchingSelects[1].dispatchEvent(new Event('change', { bubbles: true }));
              const matchingCompare = [...document.querySelectorAll('.card-qa-comparison button')].find((item) => item.textContent?.includes('Visuell vergleichen'));
              for (let attempt = 0; attempt < 100 && matchingCompare?.disabled; attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              if (!(matchingCompare instanceof HTMLButtonElement) || matchingCompare.disabled) throw new Error('Gleichgroßer Vergleich wurde nicht aktiv.');
              matchingCompare.click();
              let overlayToggle;
              for (let attempt = 0; attempt < 100; attempt++) {
                overlayToggle = document.querySelector('.card-qa-overlay-toggle');
                if (overlayToggle) break;
                await new Promise((resolve) => setTimeout(resolve, 50));
              }
              if (!(overlayToggle instanceof HTMLButtonElement)) throw new Error('Gleichgroße gespeicherte Bilder boten keine Überlagerung an.');
              overlayToggle.click();
              let slider;
              for (let attempt = 0; attempt < 100 && !slider; attempt++) { slider = document.querySelector('input[aria-label="Anteil von Screenshot B"]'); if (!slider) await new Promise((resolve) => setTimeout(resolve, 50)); }
              const rangeSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
              if (!(slider instanceof HTMLInputElement) || !rangeSetter) throw new Error('Tastaturbedienbarer QA-Bildregler fehlt.');
              slider.focus();
              rangeSetter.call(slider, '70'); slider.dispatchEvent(new Event('input', { bubbles: true })); slider.dispatchEvent(new Event('change', { bubbles: true }));
              for (let attempt = 0; attempt < 100 && !document.querySelector('.card-qa-overlay-stage')?.getAttribute('aria-label')?.includes('70 Prozent'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              if (!document.querySelector('.card-qa-overlay-stage')?.getAttribute('aria-label')?.includes('70 Prozent') || !document.querySelector('.card-qa-comparison-view')?.textContent?.includes('Viewport: 390 × 844 px')) throw new Error('Bildregler oder Quellenmetadaten wurden nicht sichtbar aktualisiert.');
              overlayToggle.click();
              for (let attempt = 0; attempt < 100 && document.querySelector('.card-qa-overlay-stage'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              if (document.querySelector('.card-qa-overlay-stage')) throw new Error('Geschlossene Überlagerung hielt Bilder im DOM.');
              [...document.querySelectorAll('.card-qa-comparison-view button')].find((item) => item.textContent?.includes('Vergleich schließen'))?.click();
              const contextForm = document.querySelector('.card-drawer .card-context-form');
              const contextInput = contextForm?.querySelector('input');
              if (!contextForm || !contextInput) throw new Error('Karten-Kontextformular fehlt.');
              qaValueSetter.call(contextInput, 'context.md');
              contextInput.dispatchEvent(new Event('input', { bubbles: true }));
              const submitReadyContext = async (label) => {
                let button;
                for (let attempt = 0; attempt < 100; attempt++) {
                  button = contextForm.querySelector('button[type="submit"]');
                  if (button && button.isConnected && !button.disabled) break;
                  await new Promise((resolve) => setTimeout(resolve, 50));
                }
                if (!button || !button.isConnected || button.disabled) throw new Error('Karten-Kontextschaltfläche wurde nicht aktiv: ' + label + ' / ' + (contextForm.closest('.card-context')?.querySelector('[role="alert"]')?.textContent ?? contextForm.textContent?.slice(-200) ?? ''));
                button.click();
              };
              await submitReadyContext('Projektdatei');
              let contextRefs;
              for (let attempt = 0; attempt < 100; attempt++) {
                contextRefs = await window.studio.cardContextReferences(qaCard.id);
                if (contextRefs.length) break;
                await new Promise((resolve) => setTimeout(resolve, 50));
              }
              if (contextRefs?.[0]?.target !== 'context.md') throw new Error('Projektdatei wurde nicht als Kartenkontext gespeichert.');
              let contextPreviewButton;
              for (let attempt = 0; attempt < 100; attempt++) {
                contextPreviewButton = document.querySelector('.card-context-list button.secondary-button');
                if (contextPreviewButton) break;
                await new Promise((resolve) => setTimeout(resolve, 50));
              }
              if (!contextPreviewButton) throw new Error('Gespeicherter Kontextbezug wurde nicht im Kartendrawer angezeigt.');
              contextPreviewButton.click();
              for (let attempt = 0; attempt < 100 && !document.querySelector('.card-context-preview')?.textContent?.includes('BRANCHLOOM_CONTEXT_SMOKE'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              if (!document.querySelector('.card-context-preview')?.textContent?.includes('BRANCHLOOM_CONTEXT_SMOKE')) throw new Error('Begrenzte Projektdatei-Vorschau wurde nicht angezeigt.');
              let dragSource;
              for (let attempt = 0; attempt < 100; attempt++) {
                dragSource = document.querySelector('.card-attachment-name[draggable="true"]');
                if (dragSource) break;
                await new Promise((resolve) => setTimeout(resolve, 50));
              }
              const dropTarget = document.querySelector('.card-context');
              if (!dragSource || !dropTarget) throw new Error('Kartenanhang oder Kontext-Dropziel fehlt.');
              const transfer = new DataTransfer();
              dragSource.dispatchEvent(new DragEvent('dragstart', { bubbles: true, cancelable: true, dataTransfer: transfer }));
              dropTarget.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: transfer }));
              dropTarget.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: transfer }));
              for (let attempt = 0; attempt < 100 && contextInput.value !== 'drop.md'; attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              if (contextInput.value !== 'drop.md' || !dropTarget.textContent?.includes('Projektdatei „drop.md“ vorbereitet')) throw new Error('Drag-and-drop füllte den geprüften Kontextentwurf nicht.');
              if ((await window.studio.cardContextReferences(qaCard.id)).length !== 1) throw new Error('Drop speicherte den Kontext ohne Bestätigung.');
              await submitReadyContext('Anhang');
              for (let attempt = 0; attempt < 100 && (await window.studio.cardContextReferences(qaCard.id)).length !== 2; attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              if (!(await window.studio.cardContextReferences(qaCard.id)).some((item) => item.target === 'drop.md')) throw new Error('Bestätigter Drop wurde nicht als Kartenkontext gespeichert.');
              const whiteboardContextNode = await window.studio.createWhiteboardNode({ projectId: boardProject.id, title: 'Smoke-Dateibox', x: 30, y: 30, reference: { kind: 'file', path: 'src/widget.ts' } });
              const whiteboardDetails = document.querySelector('.card-context-whiteboard');
              whiteboardDetails?.querySelector('summary')?.click();
              let whiteboardSource;
              for (let attempt = 0; attempt < 100; attempt++) {
                whiteboardSource = [...document.querySelectorAll('.card-context-whiteboard-source[draggable="true"]')].find((item) => item.textContent?.includes('Smoke-Dateibox'));
                if (whiteboardSource) break;
                await new Promise((resolve) => setTimeout(resolve, 50));
              }
              if (!whiteboardSource || !whiteboardDetails?.textContent?.includes('src/widget.ts')) throw new Error('Whiteboard-Dateibox fehlt als Kartenkontextquelle: ' + whiteboardDetails?.outerHTML.slice(0, 1200));
              const whiteboardTransfer = new DataTransfer();
              whiteboardSource.dispatchEvent(new DragEvent('dragstart', { bubbles: true, cancelable: true, dataTransfer: whiteboardTransfer }));
              if (whiteboardTransfer.getData('application/x-branchloom-whiteboard-file') !== whiteboardContextNode.id) throw new Error('Whiteboard-Drag enthält nicht die gespeicherte Box-ID.');
              dropTarget.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: whiteboardTransfer }));
              dropTarget.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: whiteboardTransfer }));
              for (let attempt = 0; attempt < 100 && contextInput.value !== 'src/widget.ts'; attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              if (contextInput.value !== 'src/widget.ts' || !dropTarget.textContent?.includes('Whiteboard-Datei „src/widget.ts“ vorbereitet')) throw new Error('Whiteboard-Drop füllte den geprüften Dateientwurf nicht.');
              if ((await window.studio.cardContextReferences(qaCard.id)).length !== 2) throw new Error('Whiteboard-Drop speicherte ohne Bestätigung.');
              await submitReadyContext('Whiteboard-Datei');
              for (let attempt = 0; attempt < 100 && (await window.studio.cardContextReferences(qaCard.id)).length !== 3; attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              if (!(await window.studio.cardContextReferences(qaCard.id)).some((item) => item.target === 'src/widget.ts')) throw new Error('Bestätigte Whiteboard-Datei wurde nicht gespeichert.');
              const whiteboardKeyboardButton = [...whiteboardDetails.querySelectorAll('button')].find((item) => item.textContent?.includes('Vorbereiten'));
              if (!whiteboardKeyboardButton) throw new Error('Whiteboard-Datei hat keine Tastaturalternative.');
              whiteboardKeyboardButton.click();
              for (let attempt = 0; attempt < 100 && !dropTarget.textContent?.includes('Whiteboard-Datei „src/widget.ts“ vorbereitet'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              if ((await window.studio.cardContextReferences(qaCard.id)).length !== 3 || !(await sessionsUnchanged())) throw new Error('Whiteboard-Tastaturvorbereitung änderte Daten oder startete einen Agenten.');
              const contextFolderNode = await window.studio.createWhiteboardNode({ projectId: boardProject.id, title: 'Smoke-Ordnerbox', x: 40, y: 40, reference: { kind: 'folder', path: 'src' } });
              [...whiteboardDetails.querySelectorAll('button')].find((item) => item.textContent?.includes('Whiteboard neu laden'))?.click();
              let folderSource;
              for (let attempt = 0; attempt < 100; attempt++) {
                folderSource = [...whiteboardDetails.querySelectorAll('.card-context-whiteboard-source[draggable="true"]')].find((item) => item.textContent?.includes('Smoke-Ordnerbox'));
                if (folderSource) break;
                await new Promise((resolve) => setTimeout(resolve, 50));
              }
              if (!folderSource?.textContent?.includes('Ordner · src')) throw new Error('Whiteboard-Ordnerbox fehlt als Kartenkontextquelle.');
              const folderTransfer = new DataTransfer();
              folderSource.dispatchEvent(new DragEvent('dragstart', { bubbles: true, cancelable: true, dataTransfer: folderTransfer }));
              if (folderTransfer.getData('application/x-branchloom-whiteboard-file') !== contextFolderNode.id) throw new Error('Whiteboard-Ordner-Drag enthält nicht nur die Box-ID.');
              dropTarget.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: folderTransfer }));
              for (let attempt = 0; attempt < 100 && (contextInput.value !== 'src' || !dropTarget.textContent?.includes('Whiteboard-Ordner „src“ vorbereitet')); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              if (contextInput.value !== 'src' || !dropTarget.textContent?.includes('Whiteboard-Ordner „src“ vorbereitet') || dropTarget.querySelector('select')?.value !== 'folder') throw new Error('Ordner-Drop füllte den geprüften Entwurf nicht.');
              if ((await window.studio.cardContextReferences(qaCard.id)).length !== 3) throw new Error('Ordner-Drop speicherte ohne Bestätigung.');
              await submitReadyContext('Whiteboard-Ordner');
              for (let attempt = 0; attempt < 100 && (await window.studio.cardContextReferences(qaCard.id)).length !== 4; attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              const folderRefs = await window.studio.cardContextReferences(qaCard.id);
              const folderRef = folderRefs.find((item) => item.kind === 'folder' && item.target === 'src');
              if (!folderRef?.available) throw new Error('Bestätigte Whiteboard-Ordnerquelle wurde nicht gespeichert: ' + JSON.stringify({
                refs: folderRefs.map((item) => ({ kind: item.kind, target: item.target, available: item.available })),
                formError: dropTarget.querySelector('[role="alert"]')?.textContent?.slice(0, 240) ?? null,
              }));
              const folderListItem = [...dropTarget.querySelectorAll('.card-context-list li')].find((item) => item.textContent?.includes('Projektordner, Inhalt nicht gelesen'));
              folderListItem?.querySelector('button.secondary-button')?.click();
              for (let attempt = 0; attempt < 100 && !folderListItem?.textContent?.includes('Inhalte wurden nicht gelesen'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              if (!folderListItem?.textContent?.includes('Inhalte wurden nicht gelesen')) throw new Error('Ordner-Vorschau las Inhalte oder fehlte.');
              const folderKeyboardButton = [...whiteboardDetails.querySelectorAll('li')].find((item) => item.textContent?.includes('Smoke-Ordnerbox'))?.querySelector('button');
              if (!folderKeyboardButton) throw new Error('Whiteboard-Ordner hat keine Tastaturalternative.');
              folderKeyboardButton.click();
              for (let attempt = 0; attempt < 100 && !dropTarget.textContent?.includes('Whiteboard-Ordner „src“ vorbereitet'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              if ((await window.studio.cardContextReferences(qaCard.id)).length !== 4 || !(await sessionsUnchanged())) throw new Error('Ordner-Tastaturvorbereitung änderte Daten oder startete einen Agenten.');
              const designContextDetails = [...dropTarget.querySelectorAll('details.card-context-whiteboard')].find((item) => item.querySelector('summary')?.textContent?.includes('Design-Belege'));
              designContextDetails?.querySelector('summary')?.click();
              let designContextSource;
              for (let attempt = 0; attempt < 100; attempt++) {
                designContextSource = [...(designContextDetails?.querySelectorAll('.card-context-whiteboard-source[draggable="true"]') ?? [])].find((item) => item.textContent?.includes('button#design-context'));
                if (designContextSource) break;
                await new Promise((resolve) => setTimeout(resolve, 50));
              }
              if (!designContextSource) throw new Error('Gespeicherter Design-Beleg fehlt als Kartenquelle.');
              const designContextTransfer = new DataTransfer();
              designContextSource.dispatchEvent(new DragEvent('dragstart', { bubbles: true, cancelable: true, dataTransfer: designContextTransfer }));
              if (designContextTransfer.getData('application/x-branchloom-design-selection') !== ${JSON.stringify(designContextSelection.id)}) throw new Error('Design-Drag enthielt nicht nur die gespeicherte Beleg-ID.');
              dropTarget.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: designContextTransfer }));
              for (let attempt = 0; attempt < 100 && (dropTarget.querySelector('select')?.value !== 'design' || !dropTarget.textContent?.includes('Design-Beleg „button · button#design-context“ vorbereitet')); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              const designContextNote = contextForm.querySelector('input[placeholder="Was soll am Element geändert werden?"]');
              if (dropTarget.querySelector('select')?.value !== 'design' || !designContextNote || !dropTarget.textContent?.includes('Die Seite wurde nicht geladen')) throw new Error('Design-Drop füllte den Belegentwurf nicht.');
              if ((await window.studio.cardContextReferences(qaCard.id)).length !== 4) throw new Error('Design-Drop speicherte ohne Bestätigung.');
              qaValueSetter.call(designContextNote, 'Smoke-Auftrag am Knopf'); designContextNote.dispatchEvent(new Event('input', { bubbles: true }));
              for (let attempt = 0; attempt < 100 && contextForm.querySelector('input[placeholder="Was soll am Element geändert werden?"]')?.value !== 'Smoke-Auftrag am Knopf'; attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              await submitReadyContext('Design-Beleg');
              for (let attempt = 0; attempt < 100 && (await window.studio.cardContextReferences(qaCard.id)).length !== 5; attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              const designContextRef = (await window.studio.cardContextReferences(qaCard.id)).find((item) => item.kind === 'design');
              if (!designContextRef?.available || designContextRef.target !== ${JSON.stringify(designContextSelection.id)} || designContextRef.note !== 'Smoke-Auftrag am Knopf') throw new Error('Design-Beleg oder editierte Notiz wurde nicht bestätigt.');
              const designContextItem = [...dropTarget.querySelectorAll('.card-context-list li')].find((item) => item.textContent?.includes('Gespeicherter Design-Beleg'));
              designContextItem?.querySelector('button.secondary-button')?.click();
              for (let attempt = 0; attempt < 100 && !designContextItem?.textContent?.includes('Selektor: button#design-context'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              if (!designContextItem?.textContent?.includes('Auftrag: Smoke-Auftrag am Knopf') || designContextItem.textContent.includes('token=synthetic')) throw new Error('Design-Kontextvorschau fehlt oder zeigt Query-Werte.');
              const designContextKeyboard = [...(designContextDetails?.querySelectorAll('button') ?? [])].find((item) => item.textContent?.includes('Vorbereiten'));
              if (!designContextKeyboard) throw new Error('Design-Beleg hat keine Tastaturalternative.');
              designContextKeyboard.click();
              for (let attempt = 0; attempt < 100 && !dropTarget.textContent?.includes('Design-Beleg „button · button#design-context“ vorbereitet'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              if ((await window.studio.cardContextReferences(qaCard.id)).length !== 5 || !(await sessionsUnchanged())) throw new Error('Design-Tastaturvorbereitung änderte Daten oder startete einen Agenten.');
              const outputPanel = document.querySelector('.card-drawer .output-errors');
              for (let attempt = 0; attempt < 100 && !outputPanel?.querySelector('form'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              const outputForm = outputPanel?.querySelector('form');
              if (!outputForm?.textContent?.includes('BRANCHLOOM_OUTPUT_TEST')) throw new Error('Gespeicherter Agentenfehler erschien nicht zur Auswahl.');
              outputForm.querySelector('button[type="submit"]')?.click();
              let outputCard;
              for (let attempt = 0; attempt < 100; attempt++) {
                outputCard = (await window.studio.snapshot(boardProject.id)).cards.find((item) => item.title.includes('BRANCHLOOM_OUTPUT_TEST'));
                if (outputCard) break;
                await new Promise((resolve) => setTimeout(resolve, 50));
              }
              if (!outputCard?.description.includes('BRANCHLOOM_OUTPUT_TEST')) throw new Error('Ausgewählter Agentenfehler wurde nicht als Karte gespeichert.');
              if (!(await sessionsUnchanged())) throw new Error('Fehlerkarten-Anlage startete einen weiteren Agenten.');
              document.querySelector('.card-drawer button[aria-label="Karte schließen"]')?.click();
              [...document.querySelectorAll('nav[aria-label="Hauptnavigation"] button')].find((item) => item.textContent?.includes('Whiteboard'))?.click();
              let connectionIndex;
              for (let attempt = 0; attempt < 100; attempt++) {
                connectionIndex = document.querySelector('.wb-connection-index summary');
                if (connectionIndex) break;
                await new Promise((resolve) => setTimeout(resolve, 50));
              }
              connectionIndex?.click();
              let edgeListButton;
              for (let attempt = 0; attempt < 100; attempt++) {
                edgeListButton = document.querySelector('.wb-connection-index button, .wb-edge-list-item');
                if (edgeListButton) break;
                await new Promise((resolve) => setTimeout(resolve, 50));
              }
              if (!edgeListButton) throw new Error('Whiteboard-Verbindung fehlt in der zugänglichen Auswahl.');
              edgeListButton.click();
              let suggestCard;
              for (let attempt = 0; attempt < 100; attempt++) {
                suggestCard = [...document.querySelectorAll('.wb-inspector button')].find((item) => item.textContent?.includes('Kartenentwurf aus Verbindung'));
                if (suggestCard) break;
                await new Promise((resolve) => setTimeout(resolve, 50));
              }
              if (!suggestCard) throw new Error('Kartenentwurf aus Whiteboard-Verbindung fehlt.');
              suggestCard.click();
              let cardDraft;
              for (let attempt = 0; attempt < 100; attempt++) {
                cardDraft = document.querySelector('.wb-card-form');
                if (cardDraft) break;
                await new Promise((resolve) => setTimeout(resolve, 50));
              }
              if (!cardDraft?.querySelector('input')?.value.includes('→') || !cardDraft.querySelector('select')?.value) throw new Error('Editierbarer Whiteboard-Kartenentwurf fehlt.');
              const beforeCardCount = (await window.studio.snapshot(boardProject.id)).cards.length;
              const createFromEdge = [...cardDraft.querySelectorAll('button')].find((item) => item.textContent?.includes('Karte anlegen'));
              if (!createFromEdge) throw new Error('Ausdrückliche Kartenanlage fehlt.');
              createFromEdge.click();
              let createdEdgeCard;
              for (let attempt = 0; attempt < 100; attempt++) {
                createdEdgeCard = (await window.studio.whiteboard(boardProject.id)).edges[0]?.cardId;
                if (createdEdgeCard) break;
                await new Promise((resolve) => setTimeout(resolve, 50));
              }
              const afterCardSnapshot = await window.studio.snapshot(boardProject.id);
              if (!createdEdgeCard || afterCardSnapshot.cards.length !== beforeCardCount + 1 || !afterCardSnapshot.cards.find((item) => item.id === createdEdgeCard)?.description.includes('Whiteboard-Bezug:')) throw new Error('Whiteboard-Karte wurde nicht mit Quellenbezug gespeichert.');
              for (let attempt = 0; attempt < 100 && !document.querySelector('.card-drawer'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              if (!document.querySelector('.card-drawer')) throw new Error('Neue Whiteboard-Karte wurde nicht geöffnet.');
              document.querySelector('.card-drawer button[aria-label="Karte schließen"]')?.click();
              const workflowNav = [...document.querySelectorAll('nav[aria-label="Hauptnavigation"] button')].find((item) => item.textContent?.includes('Workflows'));
              if (!workflowNav) throw new Error('Workflow-Navigation fehlt.');
              workflowNav.click();
              // A stopped queue reads candidates only after the user expands its rules.
              // Use the disclosure on each visit. Never enable the queue to inspect it.
              const hasFreeSmokeCard = () => [...document.querySelectorAll('details#workflow-queue[open] .queue-preview[data-queue="next"] ol > li')]
                .some((row) => row.getClientRects().length > 0 && row.textContent?.trim() === 'Smoke-Karte');
              const inspectStoppedQueue = async () => {
                const before = (await window.studio.snapshot(boardProject.id)).sessions.map(item => item.id).sort();
                let opened;
                for (let attempt = 0; attempt < 300; attempt++) {
                  const panel = document.querySelector('details#workflow-queue');
                  const toggle = panel?.querySelector(':scope > summary');
                  if (panel && toggle?.getClientRects().length && !panel.open && panel !== opened) {
                    opened = panel;
                    toggle.click();
                  }
                  if (hasFreeSmokeCard()) {
                    const after = await window.studio.snapshot(boardProject.id);
                    if (after.queue.state !== 'off' || JSON.stringify(after.sessions.map(item => item.id).sort()) !== JSON.stringify(before))
                      throw new Error('Das Prüfen der nächsten Karte hat die Automatik oder einen Lauf gestartet.');
                    return;
                  }
                  await new Promise((resolve) => setTimeout(resolve, 50));
                }
                throw new Error(document.querySelector('details#workflow-queue[open]')
                  ? 'Nächste freie To-Do-Karte wurde im Workflow nicht angezeigt.'
                  : 'Regeln der ausgeschalteten Automatik ließen sich nicht öffnen.');
              };
              await inspectStoppedQueue();
              const evidenceFlowId = ${JSON.stringify(evidenceFlow.id)};
              const evidenceCardId = ${JSON.stringify(evidenceCard.id)};
              const evidenceFromIpc = await window.studio.workflowRunEvidence({ projectId: boardProject.id, workflowId: evidenceFlowId });
              if (evidenceFromIpc.rows.length !== 1 || evidenceFromIpc.rows[0].cardId !== evidenceCardId || evidenceFromIpc.rows[0].state !== 'needs_review' || evidenceFromIpc.rows[0].session?.id !== evidenceSessionId || evidenceFromIpc.rows[0].session?.exitCode !== 0) throw new Error('Gespeicherter Workflow-Verlauf fehlt nach Neustart im lesenden IPC.');
              let evidencePanelButton;
              for (let attempt = 0; attempt < 100; attempt++) {
                evidencePanelButton = document.querySelector('#workflow-' + evidenceFlowId + ' .workflow-evidence > button');
                if (evidencePanelButton) break;
                await new Promise((resolve) => setTimeout(resolve, 50));
              }
              if (!evidencePanelButton) throw new Error('Workflow-Verlaufsknopf fehlt nach Neustart.');
              evidencePanelButton.click();
              for (let attempt = 0; attempt < 100 && !document.querySelector('#workflow-' + evidenceFlowId + ' .workflow-evidence-list'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              const evidencePanel = document.querySelector('#workflow-' + evidenceFlowId + ' .workflow-evidence-panel');
              if (!evidencePanel?.textContent?.includes('Prüfung nötig') || !evidencePanel.textContent.includes('Exit-Code: 0') || ![...evidencePanel.querySelectorAll('button')].some((item) => item.textContent?.includes('Karte öffnen')) || ![...evidencePanel.querySelectorAll('button')].some((item) => item.textContent?.includes('Verlauf öffnen'))) throw new Error('Persistierter Schritt- und Sitzungsbeleg wurde im Workflow nicht gerendert.');
              const evidenceCardButton = [...evidencePanel.querySelectorAll('button')].find((item) => item.textContent?.includes('Karte öffnen'));
              evidenceCardButton.click();
              for (let attempt = 0; attempt < 100 && !document.querySelector('.card-drawer')?.textContent?.includes('BRANCHLOOM_WORKFLOW_EVIDENCE_CARD'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              if (!document.querySelector('.card-drawer')?.textContent?.includes('BRANCHLOOM_WORKFLOW_EVIDENCE_CARD')) throw new Error('Workflow-Verlauf öffnete die zugehörige Karte nicht.');
              document.querySelector('.card-drawer button[aria-label="Karte schließen"]')?.click();
              workflowNav.click();
              for (let attempt = 0; attempt < 100 && !document.querySelector('#workflow-' + evidenceFlowId + ' .workflow-evidence > button'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              document.querySelector('#workflow-' + evidenceFlowId + ' .workflow-evidence > button')?.click();
              for (let attempt = 0; attempt < 100 && !document.querySelector('#workflow-' + evidenceFlowId + ' .workflow-evidence-links'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              const evidenceSessionButton = [...document.querySelectorAll('#workflow-' + evidenceFlowId + ' .workflow-evidence-links button')].find((item) => item.textContent?.includes('Verlauf öffnen'));
              if (!evidenceSessionButton) throw new Error('Workflow-Sitzungsnavigation fehlt.');
              evidenceSessionButton.click();
              for (let attempt = 0; attempt < 100 && !document.querySelector('.activity-transcript-dialog')?.textContent?.includes('BRANCHLOOM_WORKFLOW_EVIDENCE_CARD'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              if (!document.querySelector('.activity-transcript-dialog')?.textContent?.includes('BRANCHLOOM_WORKFLOW_EVIDENCE_CARD')) throw new Error('Workflow-Verlauf öffnete den gespeicherten Agentenlauf nicht.');
              document.querySelector('.activity-transcript-dialog button[aria-label="Verlauf schließen"]')?.click();
              workflowNav.click();
              await inspectStoppedQueue();
              const workflowProject = (await window.studio.projects())[0];
              const workflowSnapshot = await window.studio.snapshot(workflowProject.id);
              const workflowCard = workflowSnapshot.cards.find((item) => item.title === 'Smoke-Karte');
              const workflowStepColumn = workflowSnapshot.columns.find((item) => item.name === 'Smoke-Umbenannt');
              if (!workflowCard || !workflowStepColumn) throw new Error('Workflow-Smoke-Daten fehlen.');
              const deleteDraft = await window.studio.createWorkflow({ projectId: workflowProject.id, name: 'Zu löschender Entwurf', cardIds: [workflowCard.id], steps: [{ id: 'delete-smoke-step', columnId: workflowStepColumn.id, agentId: null, requireApproval: false }] });
              document.querySelector('button[aria-label="Aktualisieren"]')?.click();
              let deleteButton;
              for (let attempt = 0; attempt < 300; attempt++) {
                deleteButton = [...document.querySelectorAll('#workflow-' + deleteDraft.id + ' button')].find((item) => item.textContent?.includes('Entwurf löschen'));
                if (deleteButton) break;
                await new Promise((resolve) => setTimeout(resolve, 50));
              }
              if (!deleteButton) throw new Error('Entwurf-Löschknopf fehlt.');
              const editButton = [...document.querySelectorAll('#workflow-' + deleteDraft.id + ' button')].find((item) => item.textContent?.includes('Entwurf bearbeiten'));
              if (!editButton) throw new Error('Entwurf-Bearbeitenknopf fehlt.');
              editButton.click();
              let editDialog;
              for (let attempt = 0; attempt < 300; attempt++) {
                editDialog = [...document.querySelectorAll('.dialog.wide')].find((item) => item.textContent?.includes('Workflow-Entwurf bearbeiten'));
                if (editDialog) break;
                await new Promise((resolve) => setTimeout(resolve, 50));
              }
              if (!editDialog || editDialog.querySelector('input[placeholder="Zum Beispiel: Implementieren und prüfen"]')?.value !== 'Zu löschender Entwurf') throw new Error('Entwurf-Bearbeitenformular wurde nicht vorausgefüllt.');
              editDialog.querySelector('button[aria-label="Schließen"]')?.click();
              for (let attempt = 0; attempt < 300 && document.querySelector('.dialog.wide'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              deleteButton.click();
              let confirmDelete;
              for (let attempt = 0; attempt < 300; attempt++) {
                confirmDelete = document.querySelector('[role="dialog"][aria-label="Workflow-Entwurf löschen"] .danger-button');
                if (confirmDelete) break;
                await new Promise((resolve) => setTimeout(resolve, 50));
              }
              if (!confirmDelete) throw new Error('Bestätigung für Workflow-Entwurf fehlt.');
              confirmDelete.click();
              let draftDeleted = false;
              for (let attempt = 0; attempt < 300; attempt++) {
                draftDeleted = !(await window.studio.snapshot(workflowProject.id)).workflows.some((item) => item.id === deleteDraft.id);
                if (draftDeleted && hasFreeSmokeCard()) break;
                await new Promise((resolve) => setTimeout(resolve, 50));
              }
              if (!draftDeleted || !hasFreeSmokeCard()) throw new Error('Workflow-Entwurf wurde nicht sichtbar gelöscht und Karte nicht freigegeben.');
              if (${process.platform === 'win32'}) {
                document.querySelector('.side-nav .nav-item[aria-label="Verlauf"]')?.click();
                for (let attempt = 0; attempt < 100 && !document.querySelector('[data-history-view="activity"]'); attempt++) await new Promise(resolve => setTimeout(resolve, 50));
                const activityNav = document.querySelector('[data-history-view="activity"]');
                if (!activityNav) throw new Error('Aktivitätsnavigation fehlt.');
                activityNav.click();
                let openTranscript;
                for (let attempt = 0; attempt < 300; attempt++) {
                  openTranscript = [...document.querySelectorAll('.activity-item')].find((item) => item.querySelector('h3')?.textContent?.includes('Smoke-Karte') && [...item.querySelectorAll('button')].some((button) => button.textContent?.includes('Verlauf ansehen')))?.querySelector('button');
                  if (openTranscript) break;
                  await new Promise((resolve) => setTimeout(resolve, 50));
                }
                if (!openTranscript) throw new Error('Agentenlauf fehlt in der Aktivitätsansicht.');
                openTranscript.click();
                let transcriptDialog;
                for (let attempt = 0; attempt < 100; attempt++) {
                  transcriptDialog = document.querySelector('.activity-transcript-dialog');
                  if (transcriptDialog) break;
                  await new Promise((resolve) => setTimeout(resolve, 50));
                }
                const transcriptClose = transcriptDialog?.querySelector('button[aria-label="Verlauf schließen"]');
                const transcriptLast = transcriptDialog?.querySelector('.dialog-actions button:last-child');
                if (!transcriptDialog || transcriptDialog.getAttribute('aria-modal') !== 'true' || !transcriptClose || !transcriptLast || document.activeElement !== transcriptClose) throw new Error('Agentenverlauf hat keinen benannten Dialog mit Anfangsfokus.');
                transcriptClose.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true, cancelable: true }));
                if (document.activeElement !== transcriptLast) throw new Error('Rückwärts-Tab verließ den Agentenverlauf.');
                transcriptLast.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }));
                if (document.activeElement !== transcriptClose) throw new Error('Vorwärts-Tab verließ den Agentenverlauf.');
                transcriptDialog.focus();
                transcriptDialog.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true, cancelable: true }));
                if (document.activeElement !== transcriptLast) throw new Error('Rückwärts-Tab vom Dialograhmen verließ den Agentenverlauf.');
                transcriptClose.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
                for (let attempt = 0; attempt < 100 && (document.querySelector('.activity-transcript-dialog') || document.activeElement !== openTranscript); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
                if (document.querySelector('.activity-transcript-dialog') || document.activeElement !== openTranscript) throw new Error('Escape gab den Fokus nicht an den Agentenverlauf-Auslöser zurück.');
                openTranscript.click();
                // A fresh xterm instance reconstructs the screen asynchronously after every open.
                // Clicking its disabled Memory action is a no-op, even when the dialog already has focus.
                let saveNote;
                for (let attempt = 0; attempt < 300; attempt++) {
                  saveNote = [...document.querySelectorAll('.activity-transcript-dialog button:enabled')]
                    .find((item) => item.checkVisibility() && item.textContent?.includes('In Memory speichern'));
                  if (saveNote) break;
                  await new Promise((resolve) => setTimeout(resolve, 50));
                }
                if (!saveNote) throw new Error('Memory-Übernahme im Agentenverlauf ist nicht bereit: ' + JSON.stringify({
                  terminal: Boolean(document.querySelector('.activity-terminal-output .xterm-screen')),
                  disabled: [...document.querySelectorAll('.activity-transcript-dialog button:disabled')]
                    .some((item) => item.textContent?.includes('In Memory speichern')),
                }));
                const sourceSession = workflowSnapshot.sessions.find((item) => item.cardId === workflowCard.id &&
                  item.state === 'exited' && item.output.includes('JARVIS_STUDIO_AGENT_OK'));
                if (!sourceSession) throw new Error('Der beendete Smoke-Lauf fehlt im Projekt.');
                saveNote.click();
                let savedNote = false;
                for (let attempt = 0; attempt < 300; attempt++) {
                  const current = await window.studio.snapshot(workflowProject.id);
                  savedNote = current.notes.some((note) => note.title === 'Agentenlauf: Smoke-Karte' && note.tags.includes('agentenlauf') &&
                    note.body.includes('Sitzung: ' + sourceSession.id + '\\n') && note.body.includes('JARVIS_STUDIO_AGENT_OK'));
                  if (savedNote && document.querySelector('nav[aria-label="Hauptnavigation"] button[aria-current="page"] .nav-label')?.textContent === 'Memory'
                    && [...document.querySelectorAll('.memory-item')].some((item) => item.textContent?.includes('Agentenlauf: Smoke-Karte'))) break;
                  await new Promise((resolve) => setTimeout(resolve, 50));
                }
                if (!savedNote || document.querySelector('nav[aria-label="Hauptnavigation"] button[aria-current="page"] .nav-label')?.textContent !== 'Memory'
                  || ![...document.querySelectorAll('.memory-item')].some((item) => item.textContent?.includes('Agentenlauf: Smoke-Karte')))
                  throw new Error('Agentenlauf wurde nicht sichtbar als lokale Memory-Notiz gespeichert: ' + JSON.stringify({
                    savedNote, activeView: document.querySelector('.side-nav [aria-current="page"] .nav-label')?.textContent,
                    transcriptOpen: Boolean(document.querySelector('.activity-transcript-dialog')),
                    visibleNoteCount: document.querySelectorAll('.memory-item').length,
                  }));
                document.querySelector('.memory-areas [data-area="sources"]')?.click();
                for (let attempt = 0; attempt < 100 && !document.querySelector('.knowledge-index-view-tabs'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
                [...document.querySelectorAll('.knowledge-index-view-tabs button')].find((item) => item.textContent?.includes('Beziehungen'))?.click();
                for (let attempt = 0; attempt < 100 && !document.querySelector('.knowledge-map-view'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
                let linkedFileVisible = false;
                for (let excerpt = 0; excerpt < 20 && !linkedFileVisible; excerpt++) {
                  for (let attempt = 0; attempt < 100 && document.querySelector('.knowledge-map-source-status'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
                  const fileEntry = [...document.querySelectorAll('.knowledge-map-list button')].find((item) => item.textContent?.trim() === 'src/widget.ts');
                  if (fileEntry) {
                    fileEntry.click();
                    for (let attempt = 0; attempt < 100 && document.querySelector('.knowledge-map-inspector h3')?.textContent !== 'src/widget.ts'; attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
                    linkedFileVisible = document.querySelector('.knowledge-map-inspector h3')?.textContent === 'src/widget.ts'
                      && Boolean(document.querySelector('.knowledge-map-inspector .knowledge-map-related button'));
                    break;
                  }
                  const nextExcerpt = document.querySelector('button[aria-label="Weitere Aufgaben zeigen"]');
                  if (!(nextExcerpt instanceof HTMLButtonElement) || nextExcerpt.disabled) break;
                  nextExcerpt.click();
                }
                if (!linkedFileVisible || !document.querySelector('.knowledge-map-node.source')) throw new Error('Gespeicherter Datei-Kartenbezug erschien nicht in der Memory-Beziehungskarte: ' + JSON.stringify({
                  hasMap: Boolean(document.querySelector('.knowledge-map-view')),
                  activeTab: [...document.querySelectorAll('.knowledge-index-view-tabs button')].find((item) => item.getAttribute('aria-pressed') === 'true')?.textContent,
                  entries: document.querySelector('.knowledge-map-list')?.textContent?.slice(0, 700),
                  status: document.querySelector('.knowledge-map-source-status')?.textContent,
                }));
                const arrangement = document.querySelector('.knowledge-map-arrangements[aria-label="Kartenanordnung"]');
                const networkButton = [...(arrangement?.querySelectorAll('button') ?? [])].find((button) => button.textContent?.trim() === 'Netz');
                const structureButton = [...(arrangement?.querySelectorAll('button') ?? [])].find((button) => button.textContent?.trim() === 'Struktur');
                if (!(networkButton instanceof HTMLButtonElement) || !(structureButton instanceof HTMLButtonElement)
                  || networkButton.getAttribute('aria-pressed') !== 'true' || !document.querySelector('.knowledge-map-layout.network')) {
                  throw new Error('Die belegte Memory-Netzansicht ist nicht als Standard erreichbar.');
                }
                const sourceListBefore = document.querySelector('.knowledge-map-list')?.textContent;
                structureButton.click();
                for (let attempt = 0; attempt < 100 && !document.querySelector('.knowledge-map-layout.structure .knowledge-map-node.source'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
                if (structureButton.getAttribute('aria-pressed') !== 'true' || !document.querySelector('.knowledge-map-layout.structure .knowledge-map-node.source')
                  || document.querySelector('.knowledge-map-list')?.textContent !== sourceListBefore) {
                  throw new Error('Der Wechsel zur Memory-Strukturansicht verlor die belegte Quellenliste.');
                }
                networkButton.click();
                for (let attempt = 0; attempt < 100 && !document.querySelector('.knowledge-map-layout.network .knowledge-map-node.source'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
                if (networkButton.getAttribute('aria-pressed') !== 'true' || document.querySelector('.knowledge-map-list')?.textContent !== sourceListBefore
                  || document.querySelector('.knowledge-map-inspector h3')?.textContent !== 'src/widget.ts') {
                  throw new Error('Der Memory-Netzwechsel verlor Quellbeleg oder Auswahl.');
                }
                document.querySelector('.memory-areas [data-area="notes"]')?.click();
                let sourceButton;
                for (let attempt = 0; attempt < 300; attempt++) {
                  sourceButton = [...document.querySelectorAll('.memory-modebar button')].find((item) => item.textContent?.includes('Quellverlauf öffnen'));
                  if (sourceButton) break;
                  await new Promise((resolve) => setTimeout(resolve, 50));
                }
                if (!sourceButton) throw new Error('Quellverlauf-Link fehlt an der Memory-Notiz.');
                sourceButton.click();
                let sourceOpened = false;
                for (let attempt = 0; attempt < 300; attempt++) {
                  sourceOpened = Boolean(document.querySelector('[data-history-view="activity"][aria-current="page"]'))
                    && Boolean(document.querySelector('.activity-transcript-dialog')?.textContent?.includes('JARVIS_STUDIO_AGENT_OK'));
                  if (sourceOpened) break;
                  await new Promise((resolve) => setTimeout(resolve, 50));
                }
                if (!sourceOpened) throw new Error('Quellverlauf wurde nicht aus Memory geöffnet.');
                const sourceClose = document.querySelector('.activity-transcript-dialog button[aria-label="Verlauf schließen"]');
                sourceClose?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
                const activitySearch = document.querySelector('input[aria-label="Aktivität durchsuchen"]');
                for (let attempt = 0; attempt < 100 && (document.querySelector('.activity-transcript-dialog') || document.activeElement !== activitySearch); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
                if (!activitySearch || document.querySelector('.activity-transcript-dialog') || document.activeElement !== activitySearch) throw new Error('Externer Quellverlauf gab den Fokus nicht an die Aktivitätssuche zurück.');
              }
              const decisionsNav = [...document.querySelectorAll('nav[aria-label="Hauptnavigation"] button')].find((item) => item.textContent?.includes('Entscheidungen'));
              if (!decisionsNav) throw new Error('Review-Inbox-Navigation fehlt.');
              decisionsNav.click();
              for (let attempt = 0; attempt < 100 && !document.querySelector('.decision-review-section')?.textContent?.includes('BRANCHLOOM_PLAN_REVIEW_SMOKE'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              const planInboxButton = [...document.querySelectorAll('.decision-review-item')].find((item) => item.textContent?.includes('BRANCHLOOM_PLAN_REVIEW_SMOKE'))?.querySelector('button.secondary-button');
              if (!planInboxButton) throw new Error('Plan-Kommentar fehlt in der Review-Inbox.');
              planInboxButton.click();
              for (let attempt = 0; attempt < 100 && (document.activeElement?.id !== 'workflow-plan-review' || !document.querySelector('#workflow-plan-review')?.textContent?.includes('BRANCHLOOM_PLAN_REVIEW_SMOKE')); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              if (document.activeElement?.id !== 'workflow-plan-review' || !document.querySelector('#workflow-plan-review')?.textContent?.includes('BRANCHLOOM_PLAN_REVIEW_SMOKE')) throw new Error('Plan-Navigation setzte den Tastaturfokus nicht auf den gespeicherten Plan: ' + JSON.stringify({ active: document.activeElement?.outerHTML?.slice(0, 250), plan: document.querySelector('#workflow-plan-review')?.textContent?.slice(-300), view: document.querySelector('.topbar-title h1')?.textContent }));
              const decisionsNavAfterPlan = [...document.querySelectorAll('nav[aria-label="Hauptnavigation"] button')].find((item) => item.textContent?.includes('Entscheidungen'));
              if (!decisionsNavAfterPlan) throw new Error('Rückweg zur Review-Inbox fehlt.');
              decisionsNavAfterPlan.click();
              for (let attempt = 0; attempt < 100 && !document.querySelector('.decision-review-section')?.textContent?.includes('BRANCHLOOM_DIFF_REVIEW_SMOKE'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              const diffInboxButton = [...document.querySelectorAll('.decision-review-item')].find((item) => item.textContent?.includes('BRANCHLOOM_DIFF_REVIEW_SMOKE'))?.querySelector('button.secondary-button');
              if (!diffInboxButton) throw new Error('Diff-Kommentar fehlt in der Review-Inbox.');
              diffInboxButton.click();
              for (let attempt = 0; attempt < 100 && !(document.activeElement?.classList.contains('review-diff-comment') && document.activeElement?.textContent?.includes('BRANCHLOOM_DIFF_REVIEW_SMOKE')); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              if (document.querySelector('nav[aria-label="Hauptnavigation"] button[aria-current="page"] .nav-label')?.textContent?.trim() !== 'Board' || !document.activeElement?.classList.contains('review-diff-comment') || !document.activeElement?.textContent?.includes('BRANCHLOOM_DIFF_REVIEW_SMOKE')) throw new Error('Diff-Kommentar wurde ohne Worktree nicht geöffnet und fokussiert: ' + JSON.stringify({ view: document.querySelector('nav[aria-label="Hauptnavigation"] button[aria-current="page"] .nav-label')?.textContent?.trim(), active: document.activeElement?.outerHTML?.slice(0, 250), drawer: document.querySelector('.card-drawer')?.textContent?.slice(-350), review: document.querySelector('.review-diff')?.textContent?.slice(-350) }));
              const decisionsNavAfterDiff = [...document.querySelectorAll('nav[aria-label="Hauptnavigation"] button')].find((item) => item.textContent?.includes('Entscheidungen'));
              if (!decisionsNavAfterDiff) throw new Error('Rückweg zur QA-Inbox fehlt.');
              decisionsNavAfterDiff.click();
              let qaInboxItem;
              for (let attempt = 0; attempt < 100; attempt++) {
                qaInboxItem = document.querySelector('.decision-review-item[data-qa-report-id="' + qaReport.id + '"]');
                if (qaInboxItem?.textContent?.includes('BRANCHLOOM_QA_SMOKE_ERROR')) break;
                await new Promise((resolve) => setTimeout(resolve, 50));
              }
              if (!qaInboxItem?.textContent?.includes('BRANCHLOOM_QA_SMOKE_ERROR') || !qaInboxItem.textContent.includes('Route: http://127.0.0.1:')) throw new Error('Echter fehlgeschlagener Browser-QA-Bericht fehlt mit Route und Diagnose in der Inbox.');
              qaInboxItem.querySelector('button.secondary-button')?.click();
              for (let attempt = 0; attempt < 100 && document.activeElement?.id !== 'card-qa-report-' + qaReport.id; attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              if (document.querySelector('nav[aria-label="Hauptnavigation"] button[aria-current="page"] .nav-label')?.textContent?.trim() !== 'Board' || document.activeElement?.id !== 'card-qa-report-' + qaReport.id || !document.activeElement?.textContent?.includes('BRANCHLOOM_QA_SMOKE_ERROR')) throw new Error('QA-Inbox öffnete und fokussierte den konkreten Kartenbericht nicht.');
              const decisionsNavAfterQa = [...document.querySelectorAll('nav[aria-label="Hauptnavigation"] button')].find((item) => item.textContent?.includes('Entscheidungen'));
              if (!decisionsNavAfterQa) throw new Error('Rückweg zur QA-Quittierung fehlt.');
              decisionsNavAfterQa.click();
              for (let attempt = 0; attempt < 100 && !document.querySelector('.decision-review-item[data-qa-report-id="' + qaReport.id + '"]'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              document.querySelector('.decision-review-item[data-qa-report-id="' + qaReport.id + '"] .decision-subaction')?.click();
              for (let attempt = 0; attempt < 100 && (await window.studio.reviewInboxItems({ projectId: boardProject.id })).items.some((item) => item.id === qaReport.id); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              if ((await window.studio.reviewInboxItems({ projectId: boardProject.id })).items.some((item) => item.id === qaReport.id) || !(await window.studio.cardQaReports(qaCard.id)).some((item) => item.id === qaReport.id)) throw new Error('QA-Quittierung entfernte nicht nur den Inbox-Eintrag.');
              if (!(await sessionsUnchanged())) throw new Error('QA-Inbox startete einen weiteren Agenten.');
              const originalVisibility = Object.getOwnPropertyDescriptor(document, 'visibilityState');
              const liveProjectComment = await window.studio.createPlanComment({ planId: ${JSON.stringify(smokePlan.id)}, fingerprint: ${JSON.stringify(smokePlan.fingerprint)}, line: 1, body: 'BRANCHLOOM_LIVE_PROJECT_INBOX' });
              if (document.querySelector('.decision-review-section')?.textContent?.includes('BRANCHLOOM_LIVE_PROJECT_INBOX')) throw new Error('Projekt-Inbox wurde ohne Aktualisierung verändert.');
              Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
              document.dispatchEvent(new Event('visibilitychange'));
              for (let attempt = 0; attempt < 100 && !document.querySelector('.decision-review-section')?.textContent?.includes('BRANCHLOOM_LIVE_PROJECT_INBOX'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              if (!document.querySelector('.decision-review-section')?.textContent?.includes('BRANCHLOOM_LIVE_PROJECT_INBOX') || !(await window.studio.reviewInboxItems({ projectId: boardProject.id })).items.some((item) => item.id === liveProjectComment.id)) throw new Error('Projekt-Inbox lud neuen gespeicherten Kommentar nicht sichtbar nach.');
              const globalButton = [...document.querySelectorAll('.decision-scope button')].find((item) => item.textContent?.includes('Alle Projekte'));
              if (!globalButton) throw new Error('Projektübergreifender Inbox-Modus fehlt.');
              globalButton.click();
              let globalPlan;
              for (let attempt = 0; attempt < 100; attempt++) {
                globalPlan = [...document.querySelectorAll('.cross-project-inbox .decision-item')].find((item) => item.textContent?.includes('BRANCHLOOM_PLAN_REVIEW_SMOKE'));
                if (globalPlan) break;
                await new Promise((resolve) => setTimeout(resolve, 50));
              }
              if (!globalPlan?.querySelector('.decision-kind')?.textContent?.startsWith(boardProject.name + ' · ')) throw new Error('Projektzuordnung fehlt in der globalen Inbox.');
              if (document.querySelector('.cross-project-inbox [data-global-inbox-id="qa:' + qaReport.id + '"]')) throw new Error('Quittierte QA steht noch in der globalen Inbox.');
              const liveGlobalComment = await window.studio.createPlanComment({ planId: ${JSON.stringify(smokePlan.id)}, fingerprint: ${JSON.stringify(smokePlan.fingerprint)}, line: 1, body: 'BRANCHLOOM_LIVE_GLOBAL_INBOX' });
              if (document.querySelector('.cross-project-inbox')?.textContent?.includes('BRANCHLOOM_LIVE_GLOBAL_INBOX')) throw new Error('Globale Inbox wurde ohne Aktualisierung verändert.');
              document.dispatchEvent(new Event('visibilitychange'));
              for (let attempt = 0; attempt < 100 && !document.querySelector('.cross-project-inbox')?.textContent?.includes('BRANCHLOOM_LIVE_GLOBAL_INBOX'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              if (!document.querySelector('.cross-project-inbox')?.textContent?.includes('BRANCHLOOM_LIVE_GLOBAL_INBOX') || !(await window.studio.globalInboxItems()).items.some((item) => item.id === 'plan:' + liveGlobalComment.id)) throw new Error('Globale Inbox lud neuen gespeicherten Kommentar nicht sichtbar nach.');
              if (originalVisibility) Object.defineProperty(document, 'visibilityState', originalVisibility); else delete document.visibilityState;
              const refreshedGlobalPlan = [...document.querySelectorAll('.cross-project-inbox .decision-item')].find((item) => item.textContent?.includes('BRANCHLOOM_PLAN_REVIEW_SMOKE'));
              const refreshedPlanButton = refreshedGlobalPlan?.querySelector('button.secondary-button');
              if (!refreshedPlanButton?.isConnected) throw new Error('Plan-Knopf fehlt nach der Aktualisierung der globalen Inbox.');
              refreshedPlanButton.click();
              for (let attempt = 0; attempt < 200 && (document.activeElement?.id !== 'workflow-plan-review' || !document.activeElement?.textContent?.includes('BRANCHLOOM_PLAN_REVIEW_SMOKE')); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              if (document.activeElement?.id !== 'workflow-plan-review' || !document.activeElement?.textContent?.includes('BRANCHLOOM_PLAN_REVIEW_SMOKE')) throw new Error('Globale Inbox öffnete den konkreten Plan nicht: ' + JSON.stringify({ active: document.activeElement?.outerHTML?.slice(0, 250), plan: document.querySelector('#workflow-plan-review')?.textContent?.slice(-300), view: document.querySelector('.topbar-title h1')?.textContent }));
              if (!(await sessionsUnchanged())) throw new Error('Globale Inbox startete einen Agenten.');
              document.querySelector('.project-actions summary')?.click();
              [...document.querySelectorAll('.project-actions-menu button')].find((item) => item.textContent?.includes('Codeordner hinzufügen'))?.click();
              const projectForm = 'dialog.project-folder-modal[open] form.dialog';
              for (let attempt = 0; attempt < 100 && !document.querySelector(projectForm); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              const form = document.querySelector(projectForm);
              const name = form?.querySelector('input[placeholder="Mein Projekt"]');
              const folder = form?.querySelector('#new-project-folder');
              const inputSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
              if (!(form instanceof HTMLFormElement) || !(name instanceof HTMLInputElement)
                  || !(folder instanceof HTMLInputElement) || name === folder || !inputSetter) throw new Error('Zweitprojekt-Dialog fehlt.');
              inputSetter.call(name, 'Smoke-Zweitprojekt'); name.dispatchEvent(new Event('input', { bubbles: true }));
              inputSetter.call(folder, ${JSON.stringify(secondProjectPath)}); folder.dispatchEvent(new Event('input', { bubbles: true }));
              form.requestSubmit();
              let secondProject;
              for (let attempt = 0; attempt < 100; attempt++) {
                secondProject = (await window.studio.projects()).find((project) => project.name === 'Smoke-Zweitprojekt');
                if (secondProject && document.querySelector('#project-select')?.value === secondProject.id) break;
                await new Promise((resolve) => setTimeout(resolve, 50));
              }
              if (!secondProject || document.querySelector('#project-select')?.value !== secondProject.id) throw new Error('Zweitprojekt wurde nicht sichtbar ausgewählt.');
              const secondSnapshot = await window.studio.snapshot(secondProject.id);
              const secondCard = await window.studio.createCard({ projectId: secondProject.id, columnId: secondSnapshot.columns[0].id, title: 'Zweitprojekt-Aufgabe' });
              const secondWorkflow = await window.studio.createWorkflow({ projectId: secondProject.id, name: 'BRANCHLOOM_GLOBAL_OTHER_PROJECT', cardIds: [secondCard.id],
                steps: [{ id: 'second-approval', columnId: secondSnapshot.columns[0].id, agentId: null, requireApproval: true }] });
              let invalidCompletionRejected = false;
              try { await window.studio.setWorkflowState({ id: secondWorkflow.id, state: 'done' }); }
              catch (error) { invalidCompletionRejected = String(error).includes('nur gestartet oder pausiert'); }
              if (!invalidCompletionRejected || (await window.studio.snapshot(secondProject.id)).workflows.find((item) => item.id === secondWorkflow.id)?.state !== 'draft') throw new Error('Direkter Abschluss eines ungestarteten Workflows wurde nicht abgewiesen.');
              await window.studio.setWorkflowState({ id: secondWorkflow.id, state: 'running' });
              if ((await window.studio.snapshot(secondProject.id)).workflows.find((item) => item.id === secondWorkflow.id)?.state !== 'paused') throw new Error('Zweitprojekt-Workflow erreichte die Freigabepause nicht.');
              const projectSelect = document.querySelector('#project-select');
              const selectSetter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')?.set;
              if (!projectSelect || !selectSetter) throw new Error('Projektwahl fehlt.');
              selectSetter.call(projectSelect, boardProject.id); projectSelect.dispatchEvent(new Event('change', { bubbles: true }));
              for (let attempt = 0; attempt < 100 && document.querySelector('#project-select')?.value !== boardProject.id; attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              const decisionsAgain = [...document.querySelectorAll('nav[aria-label="Hauptnavigation"] button')].find((item) => item.textContent?.includes('Entscheidungen'));
              decisionsAgain?.click();
              for (let attempt = 0; attempt < 100 && !document.querySelector('.decision-scope'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              [...document.querySelectorAll('.decision-scope button')].find((item) => item.textContent?.includes('Alle Projekte'))?.click();
              let otherItem;
              for (let attempt = 0; attempt < 100; attempt++) {
                otherItem = [...document.querySelectorAll('.cross-project-inbox .decision-item')].find((item) => item.textContent?.includes('BRANCHLOOM_GLOBAL_OTHER_PROJECT'));
                if (otherItem) break;
                await new Promise((resolve) => setTimeout(resolve, 50));
              }
              if (!otherItem?.querySelector('.decision-kind')?.textContent?.startsWith('Smoke-Zweitprojekt · ') || otherItem.getAttribute('data-global-inbox-id') !== 'workflow:' + secondWorkflow.id) throw new Error('Projektübergreifende Quelle ist falsch zugeordnet.');
              otherItem.querySelector('button.secondary-button')?.click();
              for (let attempt = 0; attempt < 100 && (document.querySelector('#project-select')?.value !== secondProject.id || !document.querySelector('.workflow-list')?.textContent?.includes('BRANCHLOOM_GLOBAL_OTHER_PROJECT')); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              if (document.querySelector('#project-select')?.value !== secondProject.id || !document.querySelector('.workflow-list')?.textContent?.includes('BRANCHLOOM_GLOBAL_OTHER_PROJECT')) throw new Error('Projektwechsel öffnete nicht die exakte Workflow-Quelle.');
              const pausedStep = document.querySelector('#workflow-' + secondWorkflow.id + ' .route-step.paused[aria-current="step"]');
              if (!pausedStep?.textContent?.includes('Hier pausiert')) throw new Error('Der pausierte Workflow-Schritt ist in der Oberfläche nicht erkennbar.');
              if ((await window.studio.snapshot(secondProject.id)).sessions.length !== 0) throw new Error('Projektwechsel startete einen Agenten.');
              selectSetter.call(projectSelect, boardProject.id); projectSelect.dispatchEvent(new Event('change', { bubbles: true }));
              for (let attempt = 0; attempt < 100 && document.querySelector('#project-select')?.value !== boardProject.id; attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              if (document.querySelector('#project-select')?.value !== boardProject.id) throw new Error('Smoke-Projekt wurde nicht wiederhergestellt.');
              const contractDraft = { method: 'GET', path: '/api/smoke-items', response: 'array', fields: [{ name: 'id', type: 'string', required: true }], error: { status: 404, code: 'NOT_FOUND', message: 'Missing' } };
              const contractPreview = await window.studio.previewApiContract({ projectId: boardProject.id, draft: contractDraft });
              await window.studio.saveApiContract({ projectId: boardProject.id, draft: contractDraft, fingerprint: contractPreview.fingerprint, expectedLatestRevision: contractPreview.expectedLatestRevision });
              document.querySelector('.header-tools summary')?.click();
              const agentsNav = document.querySelector('.header-tools[open] [aria-label="Agenten"]');
              if (!agentsNav) throw new Error('Agenten-Navigation für API-Vertrag fehlt.');
              agentsNav.click();
              for (let attempt = 0; attempt < 100 && !document.querySelector('.api-contract__http'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              const contractHttp = document.querySelector('.api-contract__http');
              if (!contractHttp?.textContent?.includes('Mock starten') || !contractHttp.textContent.includes('Endpoint jetzt prüfen')) throw new Error('API-Mock und Endpoint-Prüfung fehlen in der Oberfläche.');
              const contractCards = await window.studio.snapshot(boardProject.id);
              const freeCards = contractCards.cards.filter((card) => !card.archivedAt &&
                !contractCards.sessions.some((session) => session.cardId === card.id && session.state === 'running')).slice(0, 2);
              if (freeCards.length !== 2) throw new Error('F02 needs two free cards to verify the shared binding UI.');
              for (const card of freeCards) {
                let row;
                for (let attempt = 0; attempt < 100; attempt++) {
                  row = [...document.querySelectorAll('.api-contract__cards > div')].find((item) => item.querySelector('span')?.textContent === card.title);
                  if (row?.querySelector('button')?.textContent === 'Verbinden') break;
                  await new Promise((resolve) => setTimeout(resolve, 50));
                }
                const button = row?.querySelector('button');
                if (!button || button.textContent !== 'Verbinden' || button.disabled) throw new Error('F02 card binding control is unavailable.');
                button.click();
                for (let attempt = 0; attempt < 100 && !(await window.studio.apiContractOverview(boardProject.id)).bindings.some((binding) =>
                  binding.cardId === card.id && binding.revision === 1 && binding.current); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
                if (!(await window.studio.apiContractOverview(boardProject.id)).bindings.some((binding) =>
                  binding.cardId === card.id && binding.revision === 1 && binding.current)) throw new Error('F02 card did not receive the approved revision.');
              }
              if ((await window.studio.apiContractOverview(boardProject.id)).bindings.filter((binding) =>
                freeCards.some((card) => card.id === binding.cardId) && binding.revision === 1 && binding.current).length !== 2)
                throw new Error('F02 frontend and backend cards do not share the approved revision.');
              const mismatchedSample = document.querySelector('.api-contract__sample textarea');
              const setSample = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set;
              if (!mismatchedSample || !setSample) throw new Error('F02 response checker is missing.');
              setSample.call(mismatchedSample, '[{"id": 5}]');
              mismatchedSample.dispatchEvent(new Event('input', { bubbles: true }));
              const checkSample = [...document.querySelectorAll('.api-contract__sample button')].find((button) => button.textContent?.includes('Antwort prüfen'));
              for (let attempt = 0; attempt < 100 && checkSample?.disabled; attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              if (!checkSample || checkSample.disabled) throw new Error('F02 response checker did not accept a sample.');
              checkSample.click();
              for (let attempt = 0; attempt < 100 && !document.querySelector('.api-contract__result')?.textContent?.includes('$[0].id'); attempt++)
                await new Promise((resolve) => setTimeout(resolve, 50));
              if (!document.querySelector('.api-contract__result')?.textContent?.includes('$[0].id: erwartet Text, gefunden Zahl'))
                throw new Error('F02 did not show the exact mismatched field and expected type.');
              [...contractHttp.querySelectorAll('button')].find((button) => button.textContent?.includes('Mock starten'))?.click();
              for (let attempt = 0; attempt < 100 && !(await window.studio.apiContractMockState(boardProject.id)).running; attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              const mockState = await window.studio.apiContractMockState(boardProject.id);
              if (!mockState.running || !mockState.url?.includes('/api/smoke-items')) throw new Error('API-Mock startete nicht auf der gespeicherten Route.');
              for (let attempt = 0; attempt < 100 && !contractHttp.querySelector('.api-contract__http-address'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              [...contractHttp.querySelectorAll('button')].find((button) => button.textContent?.includes('Adresse für Check übernehmen'))?.click();
              for (let attempt = 0; attempt < 100 && contractHttp.querySelector('input[aria-label="Lokaler API-Server"]')?.value !== new URL(mockState.url).origin; attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              if (contractHttp.querySelector('input[aria-label="Lokaler API-Server"]')?.value !== new URL(mockState.url).origin) throw new Error('Mock-Adresse wurde nicht in den lokalen Check übernommen.');
              [...contractHttp.querySelectorAll('button')].find((button) => button.textContent?.includes('Endpoint jetzt prüfen'))?.click();
              for (let attempt = 0; attempt < 100 && !(await window.studio.apiContractLiveChecks(boardProject.id)).length; attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              const liveCheck = (await window.studio.apiContractLiveChecks(boardProject.id))[0];
              for (let attempt = 0; attempt < 100 && !contractHttp.textContent?.includes('Lokale Antwort erfüllt Revision 1'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              if (!liveCheck?.valid || liveCheck.status !== 200 || !contractHttp.textContent?.includes('Lokale Antwort erfüllt Revision 1')) throw new Error('Lokaler API-Endpoint-Check blieb ohne sichtbaren, passenden Beleg.');
              [...contractHttp.querySelectorAll('button')].find((button) => button.textContent?.includes('Mock stoppen'))?.click();
              for (let attempt = 0; attempt < 100 && (await window.studio.apiContractMockState(boardProject.id)).running; attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              if ((await window.studio.apiContractMockState(boardProject.id)).running) throw new Error('API-Mock wurde nicht gestoppt.');
              return true;
            })().catch((error) => ({ smokeError: error instanceof Error ? error.message : String(error) }))
          `;
          void smokeWindow.webContents.executeJavaScript(boardScript).then(async (boardResult) => {
            if (boardResult !== true) throw new Error(`Board smoke: ${boardResult?.smokeError ?? 'unknown failure'}`);
            if (process.platform === 'win32') {
            const lateSession = smokeStore.snapshot(smokeProject.id).sessions.find((item) => item.cardId === f07Card.id);
            if (!lateSession || lateSession.state !== 'exited') throw new Error('F07: Real CLI completion is missing before the late-event check.');
            const beforeLateCount = readFileSync(join(smokeDataDirectory!, 'f07-launches.txt'), 'utf8').trim().split(/\r?\n/).length;
            new WorkflowEngine(smokeStore, runner!).onSessionFinished(lateSession);
            if (smokeStore.snapshot(smokeProject.id).sessions.filter((item) => item.cardId === f07Card.id).length !== 1
              || readFileSync(join(smokeDataDirectory!, 'f07-launches.txt'), 'utf8').trim().split(/\r?\n/).length !== beforeLateCount)
              throw new Error('F07: Late completion launched the next step without explicit resume.');
            }
            smokePhase = 'CARD_QA';
            const qaSmokeResult = await smokeWindow.webContents.executeJavaScript(`(async () => {
              const projectId = ${JSON.stringify(smokeProject.id)};
              const cardId = ${JSON.stringify(smokeCard.id)};
              const route = ${JSON.stringify(qaUrl)};
              const nav = [...document.querySelectorAll('nav[aria-label="Hauptnavigation"] button')].find((item) => item.textContent?.trim() === 'Board');
              if (!nav) throw new Error('Board-Navigation für QA-Abdeckung fehlt.');
              nav.click();
              for (let attempt = 0; attempt < 100 && !document.querySelector('.column-settings-trigger'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              const settingsTrigger = document.querySelector('.column-settings-trigger');
              if (!(settingsTrigger instanceof HTMLButtonElement)) throw new Error('Spalteneinstellungen fehlen im Board-Kopf.');
              settingsTrigger.click();
              for (let attempt = 0; attempt < 100 && !document.querySelector('.column-manager-flow'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              const settingsSheet = document.querySelector('.column-manager');
              if (!settingsSheet?.querySelector('.column-settings select[aria-label^="Agent für"]') || !settingsSheet.textContent?.includes('Regeln dieser Spalte') || document.querySelector('.column-footer .column-settings')) throw new Error('Spaltenagent oder Regeln liegen nicht in den Spalteneinstellungen.');
              // A modal dialog reports Escape as a request to close.
              settingsSheet.dispatchEvent(new Event('cancel', { cancelable: true }));
              for (let attempt = 0; attempt < 100 && document.querySelector('.column-manager'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              if (document.querySelector('.column-manager')) throw new Error('Spalteneinstellungen schließen nicht mit Escape.');
              for (let attempt = 0; attempt < 100 && !document.querySelector('.qa-coverage > summary'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              let panel = document.querySelector('.qa-coverage');
              panel?.querySelector('summary')?.click();
              for (let attempt = 0; attempt < 100 && !panel?.querySelector('form select'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              for (let attempt = 0; attempt < 100 && !panel?.textContent?.includes('Noch keine Route ausgewählt'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              if (!panel?.textContent?.includes('Noch keine Route ausgewählt')) throw new Error('Leerer QA-Abdeckungszustand fehlt.');
              const form = panel?.querySelector('form');
              const cardSelect = form?.querySelector('select');
              const routeInput = form?.querySelector('input[type="url"]');
              const tablet = [...(form?.querySelectorAll('fieldset input') ?? [])][1];
              const selectSetter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')?.set;
              const inputSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
              if (!form || !cardSelect || !routeInput || !tablet || !selectSetter || !inputSetter) throw new Error('QA-Abdeckungsformular fehlt.');
              selectSetter.call(cardSelect, cardId); cardSelect.dispatchEvent(new Event('change', { bubbles: true }));
              inputSetter.call(routeInput, route); routeInput.dispatchEvent(new Event('input', { bubbles: true }));
              tablet.click();
              for (let attempt = 0; attempt < 100 && form.querySelector('button[type="submit"]')?.disabled; attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              form.querySelector('button[type="submit"]')?.click();
              let selected;
              for (let attempt = 0; attempt < 100; attempt++) {
                selected = (await window.studio.qaCoverageRoutes(projectId))[0];
                if (selected && panel?.querySelector('tbody tr')) break;
                await new Promise((resolve) => setTimeout(resolve, 50));
              }
              if (!selected || JSON.stringify(selected.viewports) !== JSON.stringify(['desktop', 'tablet'])
                || selected.cells[0]?.state !== 'missing' || selected.cells[1]?.report?.status !== 'failed'
                || !panel?.textContent?.includes('Kein Bericht') || !panel.textContent.includes('Fehler gefunden')) {
                throw new Error('QA-Abdeckungsmatrix zeigte gewählte Größen, Lücke und Fehler nicht korrekt.');
              }
              const sessionsBefore = (await window.studio.snapshot(projectId)).sessions.length;
              let runButton;
              for (let attempt = 0; attempt < 100; attempt++) {
                runButton = panel.querySelector('tbody tr td:nth-child(2) .qa-coverage-cell button.secondary-button');
                if (runButton && !runButton.disabled) break;
                await new Promise((resolve) => setTimeout(resolve, 50));
              }
              if (!runButton || runButton.disabled) throw new Error('Gezielter QA-Start für fehlende Zelle fehlt.');
              runButton.click();
              for (let attempt = 0; attempt < 500; attempt++) {
                selected = (await window.studio.qaCoverageRoutes(projectId))[0];
                if (selected?.cells[0]?.report && panel?.querySelector('tbody tr td:nth-child(2)')?.textContent?.includes('Fehler gefunden')) break;
                await new Promise((resolve) => setTimeout(resolve, 50));
              }
              if (selected?.cells[0]?.report?.status !== 'failed' || (await window.studio.snapshot(projectId)).sessions.length !== sessionsBefore) throw new Error('Gezielter QA-Lauf speicherte keinen Fehlerbericht oder startete einen Agenten.');
              const otherProject = (await window.studio.projects()).find((item) => item.name === 'Smoke-Zweitprojekt');
              const projectSelect = document.querySelector('#project-select');
              if (!otherProject || !projectSelect) throw new Error('Projektwechsel für QA-Abdeckung fehlt.');
              selectSetter.call(projectSelect, otherProject.id); projectSelect.dispatchEvent(new Event('change', { bubbles: true }));
              for (let attempt = 0; attempt < 100 && !document.querySelector('.qa-coverage[data-project-id="' + otherProject.id + '"]'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              const otherPanel = document.querySelector('.qa-coverage');
              otherPanel?.querySelector('summary')?.click();
              for (let attempt = 0; attempt < 100 && !otherPanel?.textContent?.includes('Noch keine Route ausgewählt'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              if (!otherPanel?.textContent?.includes('Noch keine Route ausgewählt') || otherPanel.textContent.includes(route)) throw new Error('QA-Abdeckung zeigte eine Route aus einem fremden Projekt.');
              selectSetter.call(projectSelect, projectId); projectSelect.dispatchEvent(new Event('change', { bubbles: true }));
              for (let attempt = 0; attempt < 100 && !document.querySelector('.qa-coverage[data-project-id="' + projectId + '"]'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              panel = document.querySelector('.qa-coverage');
              panel?.querySelector('summary')?.click();
              for (let attempt = 0; attempt < 100 && !panel?.querySelector('tbody tr'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              if (!panel?.textContent?.includes(route)) throw new Error('Gespeicherte QA-Abdeckung fehlte nach dem Projektwechsel.');
              const tabletLink = panel.querySelector('tbody tr td:nth-child(3) .qa-coverage-cell button.text-button');
              const tabletReportId = selected.cells[1]?.report?.id;
              tabletLink?.click();
              for (let attempt = 0; attempt < 100 && document.activeElement?.id !== 'card-qa-report-' + tabletReportId; attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              if (!tabletReportId || document.activeElement?.id !== 'card-qa-report-' + tabletReportId) throw new Error('QA-Abdeckungszelle öffnete den Quellenbericht nicht.');
              return true;
            })().catch((error) => ({ smokeError: error instanceof Error ? error.message : String(error) }))`);
            if (qaSmokeResult !== true) throw new Error(`QA smoke: ${qaSmokeResult?.smokeError ?? 'unknown failure'}`);
            execFileSync('git', ['init', '-q', smokeDataDirectory!], { windowsHide: true });
            execFileSync('git', ['-C', smokeDataDirectory!, 'add', '--', 'src/theme.css'], { windowsHide: true });
            execFileSync('git', ['-C', smokeDataDirectory!, '-c', 'user.name=Branchloom Smoke', '-c', 'user.email=smoke@example.invalid', 'commit', '-qm', 'Synthetic smoke theme'], { windowsHide: true });
            smokePhase = 'CHANGELOG';
            const changelogSmokeResult = await smokeWindow.webContents.executeJavaScript(`(async () => {
              const project = (await window.studio.projects())[0];
              const report = await window.studio.projectChangelog({ projectId: project.id, period: 'week', scope: 'saved-worktrees' });
              if (report.state !== 'ready' || report.scope !== 'saved-worktrees' || report.checkedWorktrees !== 0 || report.issues.length || !report.commits.some((item) => item.subject === 'Synthetic smoke theme' && item.sources?.[0]?.kind === 'project-head')) throw new Error('Changelog-IPC lieferte den synthetischen Git-Commit nicht.');
              const nav = document.querySelector('.side-nav .nav-item[aria-label="Verlauf"]');
              if (!nav) throw new Error('Changelog-Navigation fehlt.');
              nav.click();
              for (let attempt = 0; attempt < 100 && !document.querySelector('.changelog-page select'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              const source = [...document.querySelectorAll('.changelog-controls label')].find((item) => item.textContent?.includes('Quellen'))?.querySelector('select');
              if (!source || source.value !== 'head') throw new Error('Changelog-Quellwahl fehlt oder Standard wurde verändert.');
              const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')?.set;
              if (!setter) throw new Error('Changelog-Quellwahl ist nicht bedienbar.');
              setter.call(source, 'saved-worktrees'); source.dispatchEvent(new Event('change', { bubbles: true }));
              for (let attempt = 0; attempt < 300 && !document.querySelector('.changelog-worktree-summary'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              const commitRow = document.querySelector('.changelog-commits-row');
              if (!commitRow?.checkVisibility() || !commitRow.textContent?.includes('Synthetic smoke theme'))
                throw new Error('Der geprüfte Commit fehlt in der sichtbaren Commitliste.');
              // Git timestamps have second precision. Same-second session events can precede
              // this commit in the seven-row feed, even though Git already lists it first.
              const inTimeline = () => document.querySelector('.changelog-timeline')?.textContent?.includes('Synthetic smoke theme');
              const more = document.querySelector('.cl-feed .cl-more');
              if (!inTimeline() && more?.checkVisibility()) {
                more.click();
                for (let attempt = 0; attempt < 100 && !inTimeline(); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              }
              if (!document.querySelector('.changelog-worktree-summary')?.textContent?.includes('0 gespeicherte') || !document.querySelector('.changelog-groups')?.textContent?.includes('Synthetic smoke theme') || !document.querySelector('.changelog-timeline')?.textContent?.includes('Synthetic smoke theme')) throw new Error('Changelog-Worktree-Ansicht zeigte den geprüften Commit nicht im zeitlichen Überblick.');
              return true;
            })().catch((error) => ({ smokeError: error instanceof Error ? error.message : String(error) }))`);
            if (changelogSmokeResult !== true) throw new Error(`Changelog smoke: ${changelogSmokeResult?.smokeError ?? 'unknown failure'}`);
            smokePhase = 'DESIGN';
            const designSmokeScript = `(async () => {
              const nav = [...document.querySelectorAll('nav[aria-label="Hauptnavigation"] button')].find((item) => item.textContent?.trim() === 'Design');
              if (!nav) throw new Error('Design-Navigation fehlt.');
              nav.click();
              for (let attempt = 0; attempt < 100 && !document.querySelector('.design-overview-first-draft')?.textContent?.includes('Der erste Entwurf beginnt hier.'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              const designOverview = document.querySelector('.design-overview');
              if (!designOverview?.querySelector('.design-overview-first-draft') || !designOverview.textContent?.includes('Der erste Entwurf beginnt hier.')) throw new Error('Design-Projektübersicht zeigt keinen ehrlichen Leerzustand.');
              for (let attempt = 0; attempt < 100 && !designOverview.querySelector('.design-overview-capture img'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              const projectCapture = designOverview.querySelector('.design-overview-capture img');
              if (!(projectCapture instanceof HTMLImageElement) || !projectCapture.src.startsWith('data:image/png;base64,') || !designOverview.textContent?.includes('App-Aufnahmen') || !designOverview.textContent?.includes('Smoke-Karte')) throw new Error('Gespeicherter QA-Screenshot erschien nicht als belegte Projektaufnahme im Designbereich.');
              await projectCapture.decode();
              if (!projectCapture.naturalWidth || !projectCapture.naturalHeight) throw new Error('Design-Projektaufnahme ist kein dekodierbares Bild.');
              const draftTab = document.querySelector('[data-design-view="draft"]');
              if (!(draftTab instanceof HTMLButtonElement)) throw new Error('Design-Entwurf ist nicht erreichbar.');
              draftTab.click();
              for (let attempt = 0; attempt < 100 && document.querySelector('.design-workspace-draft')?.hasAttribute('hidden'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              if (document.querySelector('.design-workspace-draft')?.hasAttribute('hidden')) throw new Error('Design-Entwurf blieb versteckt.');
              for (let attempt = 0; attempt < 100 && !document.querySelector('.task-wireframe-source select'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              let wireframe = document.querySelector('.task-wireframe');
              const cardSelect = wireframe?.querySelector('.task-wireframe-source select');
              const selectSetter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')?.set;
              if (!(cardSelect instanceof HTMLSelectElement) || !selectSetter) throw new Error('Aufgaben-Wireframe-Auswahl fehlt.');
              selectSetter.call(cardSelect, ${JSON.stringify(smokeCard.id)}); cardSelect.dispatchEvent(new Event('change', { bubbles: true }));
              let starter;
              for (let attempt = 0; attempt < 200; attempt++) {
                wireframe = document.querySelector('.task-wireframe');
                starter = [...(wireframe?.querySelectorAll('button') ?? [])].find((button) => button.textContent?.includes('Fenstergerüst vorbereiten'));
                if (wireframe?.querySelector('.task-wireframe-source select')?.value === ${JSON.stringify(smokeCard.id)} && wireframe.textContent?.includes(${JSON.stringify(`Für „${smokeCard.title}“ gibt es noch keinen Wireframe.`)}) && starter instanceof HTMLButtonElement && starter.isConnected && !starter.disabled) break;
                starter = undefined;
                await new Promise((resolve) => setTimeout(resolve, 50));
              }
              if (!(starter instanceof HTMLButtonElement)) throw new Error('Kartenbezogener Entwurfsstart für die ausgewählte Karte fehlt. Auswahl: ' + wireframe?.querySelector('.task-wireframe-source select')?.value + '; sichtbarer Zustand: ' + (wireframe?.textContent?.trim().slice(-320) ?? 'keine Wireframe-Ansicht'));
              if (![...(wireframe?.querySelectorAll('button') ?? [])].some((button) => button.textContent?.includes('Mit Agent vorschlagen'))) throw new Error('Optionaler Agentenvorschlag fehlt.');
              const beforeSessions = (await window.studio.snapshot(${JSON.stringify(smokeProject.id)})).sessions.length;
              for (let attempt = 0; attempt < 200; attempt++) {
                wireframe = document.querySelector('.task-wireframe');
                starter = [...(wireframe?.querySelectorAll('button') ?? [])].find((button) => button.textContent?.includes('Fenstergerüst vorbereiten'));
                if (starter instanceof HTMLButtonElement && starter.isConnected && !starter.disabled && wireframe?.querySelector('.task-wireframe-source select')?.value === ${JSON.stringify(smokeCard.id)} && wireframe.textContent?.includes(${JSON.stringify(`Für „${smokeCard.title}“ gibt es noch keinen Wireframe.`)})) break;
                starter = undefined;
                await new Promise((resolve) => setTimeout(resolve, 50));
              }
              if (!(starter instanceof HTMLButtonElement)) throw new Error('Wireframe-Startknopf wurde nach dem Sitzungs-Snapshot ausgetauscht oder die Karte gewechselt.');
              starter.click();
              for (let attempt = 0; attempt < 200; attempt++) {
                wireframe = document.querySelector('.task-wireframe');
                if (wireframe?.querySelector('.task-wireframe-canvas')) break;
                await new Promise((resolve) => setTimeout(resolve, 50));
              }
              if (!wireframe?.querySelector('.task-wireframe-canvas')) throw new Error('Fenstergerüst erschien nach dem Startklick nicht auf der Zeichenfläche. Auswahl: ' + wireframe?.querySelector('.task-wireframe-source select')?.value + '; Startknopf verbunden: ' + starter.isConnected + '; sichtbarer Zustand: ' + (wireframe?.textContent?.trim().slice(-320) ?? 'keine Wireframe-Ansicht'));
              const focusToggle = wireframe.querySelector('.task-wireframe-focus-toggle');
              if (!(focusToggle instanceof HTMLButtonElement) || focusToggle.disabled) throw new Error('Wireframe-Arbeitsmodus fehlt.');
              focusToggle.focus();
              for (let attempt = 0; attempt < 100; attempt++) {
                if (document.querySelector('.design-inspection.wireframe-focus') && document.querySelector('.design-inspection-tools[hidden]') && document.activeElement === focusToggle && wireframe.querySelector('.task-wireframe-canvas')) break;
                await new Promise((resolve) => setTimeout(resolve, 50));
              }
              if (!document.querySelector('.design-inspection.wireframe-focus') || !document.querySelector('.design-inspection-tools[hidden]') || document.activeElement !== focusToggle || !wireframe.querySelector('.task-wireframe-canvas')) throw new Error('Fokusmodus verdeckte den Entwurf oder verlor die Tastaturbedienung: ' + JSON.stringify({ focused: document.activeElement?.outerHTML?.slice(0, 160), toggleConnected: focusToggle.isConnected, pressed: focusToggle.getAttribute('aria-pressed'), hidden: !!document.querySelector('.design-inspection-tools[hidden]'), canvas: !!wireframe.querySelector('.task-wireframe-canvas') }));
              const overview = wireframe.querySelector('.task-wireframe-overview');
              const previews = overview?.querySelectorAll('button');
              if (previews?.length !== 3 || !overview?.textContent?.includes('Noch kein Entwurf') || !overview.textContent.includes('960 × 600') || wireframe.querySelector('.task-wireframe-artboard-switch')) throw new Error('Drei Mini-Zeichenflächen oder deren Maße fehlen im Fokusmodus.');
              const mobilePreview = [...previews].find((button) => button.getAttribute('aria-label')?.startsWith('Mobile,'));
              const desktopPreview = [...previews].find((button) => button.getAttribute('aria-label')?.startsWith('Desktop,'));
              if (!(mobilePreview instanceof HTMLButtonElement) || !(desktopPreview instanceof HTMLButtonElement)) throw new Error('Mini-Zeichenflächen sind nicht per Tastatur erreichbar.');
              mobilePreview.focus(); mobilePreview.click();
              for (let attempt = 0; attempt < 100 && !wireframe.querySelector('.task-wireframe-variant-empty'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              if (mobilePreview.getAttribute('aria-pressed') !== 'true' || !wireframe.querySelector('.task-wireframe-variant-empty')) throw new Error('Fehlende Mobile-Zeichenfläche wurde nicht bewusst zum Bearbeiten geöffnet.');
              desktopPreview.click();
              for (let attempt = 0; attempt < 100 && wireframe.querySelector('.task-wireframe-variant-empty'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              if (desktopPreview.getAttribute('aria-pressed') !== 'true' || !wireframe.querySelector('.task-wireframe-canvas')) throw new Error('Desktop-Zeichenfläche wurde nach Überblick nicht wieder editierbar.');
              focusToggle.click();
              for (let attempt = 0; attempt < 100 && document.querySelector('.design-inspection.wireframe-focus'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              if (document.querySelector('.design-inspection.wireframe-focus') || document.querySelector('.design-workspace-draft[hidden]') || !document.querySelector('.design-inspection-tools[hidden]')) throw new Error('Verkleinern sollte den ungespeicherten Entwurf sichtbar lassen.');
              const previewMode = [...document.querySelectorAll('.design-workspace-modes button')].find((button) => button.textContent?.includes('Laufende App prüfen'));
              if (!(previewMode instanceof HTMLButtonElement)) throw new Error('Live-Vorschau-Tab fehlt nach dem Fokusmodus.');
              previewMode.click();
              for (let attempt = 0; attempt < 100 && document.querySelector('.design-inspection-tools[hidden]'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              if (!document.querySelector('.design-workspace-draft[hidden]') || document.querySelector('.design-inspection-tools[hidden]')) throw new Error('Wechsel zur Live-Inspektion verbarg den Entwurf nicht.');
              document.querySelector('[data-design-view="overview"]')?.click();
              for (let attempt = 0; attempt < 100 && !document.querySelector('[data-design-view="draft"]')?.offsetWidth; attempt++) await new Promise(resolve => setTimeout(resolve, 50));
              const draftMode = document.querySelector('[data-design-view="draft"]');
              if (!(draftMode instanceof HTMLButtonElement)) throw new Error('Entwurfs-Tab fehlt nach dem Fokusmodus.');
              draftMode.click();
              for (let attempt = 0; attempt < 100 && document.querySelector('.design-workspace-draft[hidden]'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              if (document.querySelector('.design-workspace-draft[hidden]') || !document.querySelector('.design-inspection-tools[hidden]')) throw new Error('Entwurf wurde vor der weiteren Bearbeitung nicht sichtbar geöffnet.');
              wireframe = document.querySelector('.design-workspace-draft .task-wireframe');
              if (!wireframe?.isConnected || !wireframe.querySelector('.task-wireframe-canvas')) throw new Error('Sichtbarer Entwurf wurde nach dem Ansichtswechsel nicht wiedergefunden.');
              const inlineTitle = [...wireframe.querySelectorAll('.task-wireframe-element')].find((item) => item.textContent?.includes('Smoke-Karte'));
              if (!(inlineTitle instanceof HTMLButtonElement)) throw new Error('Textobjekt für direkte Bearbeitung fehlt.');
              inlineTitle.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
              for (let attempt = 0; attempt < 100 && !wireframe.querySelector('[data-wireframe-inline-editor]'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              let inlineInput = wireframe.querySelector('[data-wireframe-inline-editor]');
              const inlineSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
              if (!(inlineInput instanceof HTMLInputElement) || !inlineSetter || document.activeElement !== inlineInput) throw new Error('Doppelklick öffnete keinen fokussierten Texteditor auf der Zeichenfläche.');
              inlineSetter.call(inlineInput, 'Abgebrochener Text'); inlineInput.dispatchEvent(new Event('input', { bubbles: true }));
              inlineInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
              for (let attempt = 0; attempt < 100 && wireframe.querySelector('[data-wireframe-inline-editor]'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              if (inlineTitle.textContent?.includes('Abgebrochener Text') || !inlineTitle.textContent?.includes('Smoke-Karte')) throw new Error('Escape verwarf den direkten Textentwurf nicht.');
              inlineTitle.focus(); inlineTitle.dispatchEvent(new KeyboardEvent('keydown', { key: 'F2', bubbles: true }));
              for (let attempt = 0; attempt < 100 && !wireframe.querySelector('[data-wireframe-inline-editor]'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              inlineInput = wireframe.querySelector('[data-wireframe-inline-editor]');
              if (!(inlineInput instanceof HTMLInputElement)) throw new Error('F2 öffnete den Texteditor nicht.');
              inlineSetter.call(inlineInput, 'Direkt geändert'); inlineInput.dispatchEvent(new Event('input', { bubbles: true }));
              inlineInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
              for (let attempt = 0; attempt < 100 && !inlineTitle.textContent?.includes('Direkt geändert'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              if (!inlineTitle.textContent?.includes('Direkt geändert') || wireframe.querySelector('[data-wireframe-inline-editor]') || (await window.studio.cardWireframe({ projectId: ${JSON.stringify(smokeProject.id)}, cardId: ${JSON.stringify(smokeCard.id)} })) !== null) throw new Error('Direkte Textänderung fehlte oder wurde ohne Speichern persistiert.');
              // Reopen before the previous edit's animation-frame focus restore can
              // take focus away from the newly mounted input.
              inlineTitle.focus(); inlineTitle.dispatchEvent(new KeyboardEvent('keydown', { key: 'F2', bubbles: true }));
              for (let attempt = 0; attempt < 100 && !wireframe.querySelector('[data-wireframe-inline-editor]'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              const reopenedInput = wireframe.querySelector('[data-wireframe-inline-editor]');
              if (!(reopenedInput instanceof HTMLInputElement)) throw new Error('Schnelles erneutes Öffnen des Texteditors fehlte.');
              await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
              if (document.activeElement !== reopenedInput) throw new Error('Ein älterer Fokus-Restore verdrängte den erneut geöffneten Texteditor: ' + document.activeElement?.outerHTML?.slice(0, 160));
              reopenedInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
              for (let attempt = 0; attempt < 100 && wireframe.querySelector('[data-wireframe-inline-editor]'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              if (wireframe.querySelector('[data-wireframe-inline-editor]') || !inlineTitle.textContent?.includes('Direkt geändert')) throw new Error('Schnelles erneutes Öffnen und Verwerfen änderte den Text.');
              const inlineUndo = wireframe.querySelector('.task-wireframe-history button[aria-label="Rückgängig"]');
              if (!(inlineUndo instanceof HTMLButtonElement)) throw new Error('Rückgängig für direkte Textänderung fehlt.');
              inlineUndo.click();
              for (let attempt = 0; attempt < 100 && !inlineTitle.textContent?.includes('Smoke-Karte'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              if (!inlineTitle.textContent?.includes('Smoke-Karte')) throw new Error('Direkte Textänderung ließ sich nicht in einem Schritt rückgängig machen.');
              inlineTitle.focus(); inlineTitle.dispatchEvent(new KeyboardEvent('keydown', { key: 'F2', bubbles: true }));
              for (let attempt = 0; attempt < 100 && !wireframe.querySelector('[data-wireframe-inline-editor]'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              inlineInput = wireframe.querySelector('[data-wireframe-inline-editor]');
              if (!(inlineInput instanceof HTMLInputElement)) throw new Error('Direkter Texteditor fehlt beim erneuten Öffnen.');
              inlineSetter.call(inlineInput, 'X'.repeat(130)); inlineInput.dispatchEvent(new Event('input', { bubbles: true }));
              for (let attempt = 0; attempt < 100 && inlineInput.value.length !== 120; attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              if (inlineInput.value.length !== 120) throw new Error('Direkte Textbearbeitung begrenzte die Eingabe nicht auf 120 Zeichen.');
              for (let attempt = 0; attempt < 100 && document.activeElement !== inlineInput; attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              if (document.activeElement !== inlineInput) throw new Error('Direkter Texteditor erhielt vor Blur keinen Tastaturfokus.');
              inlineInput.blur(); inlineInput.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
              for (let attempt = 0; attempt < 100 && inlineTitle.textContent?.length !== 120; attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              if (inlineTitle.textContent?.length !== 120) throw new Error('Textänderung beim Verlassen des Felds wurde nicht übernommen: ' + JSON.stringify({ text: inlineTitle.textContent?.slice(0, 30), length: inlineTitle.textContent?.length, editor: Boolean(wireframe.querySelector('[data-wireframe-inline-editor]')), inputLength: inlineInput.value.length, active: document.activeElement?.tagName }));
              inlineUndo.click();
              for (let attempt = 0; attempt < 100 && !inlineTitle.textContent?.includes('Smoke-Karte'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              if (!inlineTitle.textContent?.includes('Smoke-Karte')) throw new Error('Textänderung nach Verlassen des Felds ließ sich nicht rückgängig machen.');
              const premature = await window.studio.cardWireframe({ projectId: ${JSON.stringify(smokeProject.id)}, cardId: ${JSON.stringify(smokeCard.id)} });
              if (premature !== null) throw new Error('Fenstergerüst wurde vor dem ausdrücklichen Speichern in SQLite angelegt.');
              const canvasStage = wireframe.querySelector('.task-wireframe-canvas');
              const shrinkView = wireframe.querySelector('button[aria-label="Ansicht verkleinern"]');
              const growView = wireframe.querySelector('button[aria-label="Ansicht vergrößern"]');
              const gridView = [...wireframe.querySelectorAll('.task-wireframe-view-controls button')].find((button) => button.textContent?.includes('8 px Raster'));
              const viewPort = wireframe.querySelector('.task-wireframe-canvas-viewport');
              if (!(canvasStage instanceof HTMLElement) || !(shrinkView instanceof HTMLButtonElement) || !(growView instanceof HTMLButtonElement) || !(gridView instanceof HTMLButtonElement) || !(viewPort instanceof HTMLElement)) throw new Error('Wireframe-Ansichtssteuerung fehlt.');
              const widthBeforeZoom = canvasStage.getBoundingClientRect().width;
              shrinkView.click();
              for (let attempt = 0; attempt < 100 && canvasStage.getBoundingClientRect().width >= widthBeforeZoom; attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              if (canvasStage.getBoundingClientRect().width >= widthBeforeZoom) throw new Error('Wireframe-Zoom verkleinerte die Zeichenfläche nicht.');
              growView.click(); growView.click(); growView.click();
              for (let attempt = 0; attempt < 100 && viewPort.scrollWidth <= viewPort.clientWidth; attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              if (viewPort.scrollWidth <= viewPort.clientWidth || viewPort.tabIndex !== 0) throw new Error('Vergrößerte Zeichenfläche ist nicht scrollbar oder per Tastatur erreichbar.');
              gridView.click();
              for (let attempt = 0; attempt < 100 && !canvasStage.classList.contains('has-grid'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              if (!canvasStage.classList.contains('has-grid') || gridView.getAttribute('aria-pressed') !== 'true' || (await window.studio.cardWireframe({ projectId: ${JSON.stringify(smokeProject.id)}, cardId: ${JSON.stringify(smokeCard.id)} })) !== null) throw new Error('Rasteransicht wurde nicht aktiviert oder speicherte vorzeitig.');
              const firstLayer = wireframe.querySelectorAll('.task-wireframe-layers li button')[0];
              const secondLayer = wireframe.querySelectorAll('.task-wireframe-layers li button')[1];
              if (!(firstLayer instanceof HTMLButtonElement) || !(secondLayer instanceof HTMLButtonElement)) throw new Error('Wireframe-Ebenen für Mehrfachauswahl fehlen.');
              const stageRect = canvasStage.getBoundingClientRect();
              if (!stageRect.width || !stageRect.height) throw new Error('Wireframe-Zeichenfläche hat keine messbaren Maße für die Rahmenauswahl.');
              const originalCapture = canvasStage.setPointerCapture.bind(canvasStage);
              const originalHasCapture = canvasStage.hasPointerCapture.bind(canvasStage);
              const originalRelease = canvasStage.releasePointerCapture.bind(canvasStage);
              let syntheticCaptured = false;
              canvasStage.setPointerCapture = () => { syntheticCaptured = true; };
              canvasStage.hasPointerCapture = () => syntheticCaptured;
              canvasStage.releasePointerCapture = () => { syntheticCaptured = false; };
              const stagePointer = (type, x, y, shiftKey = false) => canvasStage.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerId: 42, pointerType: 'mouse', button: 0, buttons: type === 'pointerup' ? 0 : 1, clientX: x, clientY: y, shiftKey }));
              try {
                stagePointer('pointerdown', stageRect.right - 2, stageRect.bottom - 2);
                stagePointer('pointermove', stageRect.left + 2, stageRect.top + 2);
                for (let attempt = 0; attempt < 100 && !wireframe.querySelector('.task-wireframe-marquee'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
                if (!wireframe.querySelector('.task-wireframe-marquee')) throw new Error('Rahmenauswahl wurde beim Ziehen nicht angezeigt.');
                stagePointer('pointerup', stageRect.left + 2, stageRect.top + 2);
                for (let attempt = 0; attempt < 100 && wireframe.querySelectorAll('.task-wireframe-element[aria-pressed="true"]').length < 2; attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
                if (wireframe.querySelectorAll('.task-wireframe-element[aria-pressed="true"]').length < 2 || wireframe.querySelector('.task-wireframe-marquee') || (await window.studio.cardWireframe({ projectId: ${JSON.stringify(smokeProject.id)}, cardId: ${JSON.stringify(smokeCard.id)} })) !== null) throw new Error('Rahmenauswahl markierte die Elemente nicht oder speicherte vorzeitig.');
                stagePointer('pointerdown', stageRect.right - 2, stageRect.bottom - 2);
                canvasStage.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Escape' }));
                if (wireframe.querySelector('.task-wireframe-marquee') || wireframe.querySelectorAll('.task-wireframe-element[aria-pressed="true"]').length < 2) throw new Error('Escape brach die Rahmenauswahl nicht ohne Änderung ab.');
                stagePointer('pointerdown', stageRect.right - 2, stageRect.bottom - 2);
                stagePointer('pointerup', stageRect.right - 2, stageRect.bottom - 2);
                for (let attempt = 0; attempt < 100 && wireframe.querySelector('.task-wireframe-element[aria-pressed="true"]'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
                if (wireframe.querySelector('.task-wireframe-element[aria-pressed="true"]')) throw new Error('Klick auf freie Zeichenfläche hob die Auswahl nicht auf.');

                const drawEllipse = wireframe.querySelector('[data-wireframe-draw-kind="ellipse"]');
                if (!(drawEllipse instanceof HTMLButtonElement)) throw new Error('Direktes Ellipsenwerkzeug fehlt.');
                const countBeforeDrawing = wireframe.querySelectorAll('.task-wireframe-element').length;
                drawEllipse.click();
                for (let attempt = 0; attempt < 100 && drawEllipse.getAttribute('aria-pressed') !== 'true'; attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
                if (drawEllipse.getAttribute('aria-pressed') !== 'true') throw new Error('Zeichenwerkzeug wurde nicht aktiviert.');
                const drawStartX = stageRect.left + stageRect.width * .68;
                const drawStartY = stageRect.top + stageRect.height * .66;
                const drawEndX = stageRect.left + stageRect.width * .83;
                const drawEndY = stageRect.top + stageRect.height * .86;
                stagePointer('pointerdown', drawStartX, drawStartY);
                stagePointer('pointermove', drawEndX, drawEndY);
                for (let attempt = 0; attempt < 100 && !wireframe.querySelector('.task-wireframe-drawing-preview.kind-ellipse'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
                if (!wireframe.querySelector('.task-wireframe-drawing-preview.kind-ellipse')) throw new Error('Direktes Zeichnen zeigte keine Formvorschau.');
                stagePointer('pointerup', drawEndX, drawEndY);
                for (let attempt = 0; attempt < 100 && wireframe.querySelectorAll('.task-wireframe-element').length !== countBeforeDrawing + 1; attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
                if (wireframe.querySelectorAll('.task-wireframe-element').length !== countBeforeDrawing + 1 || !wireframe.querySelector('.task-wireframe-element.kind-ellipse[aria-pressed="true"]') || wireframe.querySelector('.task-wireframe-drawing-preview') || (await window.studio.cardWireframe({ projectId: ${JSON.stringify(smokeProject.id)}, cardId: ${JSON.stringify(smokeCard.id)} })) !== null) throw new Error('Direktes Zeichnen erzeugte keine ungespeicherte ausgewählte Ellipse.');
                const drawingUndo = wireframe.querySelector('.task-wireframe-history button[aria-label="Rückgängig"]');
                if (!(drawingUndo instanceof HTMLButtonElement) || drawingUndo.disabled) throw new Error('Direktes Zeichnen lieferte keinen Rückgängig-Schritt.');
                drawingUndo.click();
                for (let attempt = 0; attempt < 100 && wireframe.querySelectorAll('.task-wireframe-element').length !== countBeforeDrawing; attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
                if (wireframe.querySelectorAll('.task-wireframe-element').length !== countBeforeDrawing) throw new Error('Direkte Form ließ sich nicht mit einem Schritt rückgängig machen.');
                stagePointer('pointerdown', drawStartX, drawStartY);
                stagePointer('pointermove', drawEndX, drawEndY);
                canvasStage.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Escape' }));
                if (wireframe.querySelector('.task-wireframe-drawing-preview') || wireframe.querySelectorAll('.task-wireframe-element').length !== countBeforeDrawing) throw new Error('Escape brach die noch ungespeicherte Zeichengeste nicht ab.');
                stagePointer('pointerdown', drawStartX, drawStartY);
                stagePointer('pointermove', drawStartX + 3, drawStartY + 3);
                stagePointer('pointerup', drawStartX + 3, drawStartY + 3);
                if (wireframe.querySelectorAll('.task-wireframe-element').length !== countBeforeDrawing) throw new Error('Ein kleiner Zeigerzug erzeugte versehentlich eine Form.');
                canvasStage.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Escape' }));
                for (let attempt = 0; attempt < 100 && drawEllipse.getAttribute('aria-pressed') !== 'false'; attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
                if (drawEllipse.getAttribute('aria-pressed') !== 'false') throw new Error('Zeichenwerkzeug ließ sich nicht per Escape verlassen.');
              } finally {
                canvasStage.setPointerCapture = originalCapture;
                canvasStage.hasPointerCapture = originalHasCapture;
                canvasStage.releasePointerCapture = originalRelease;
              }
              firstLayer.click(); secondLayer.dispatchEvent(new MouseEvent('click', { bubbles: true, ctrlKey: true }));
              for (let attempt = 0; attempt < 100 && !wireframe.querySelector('.task-wireframe-multi'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              const centerSelection = [...wireframe.querySelectorAll('.task-wireframe-align-grid button')].find((button) => button.textContent?.includes('Mitte X'));
              if (!(centerSelection instanceof HTMLButtonElement) || firstLayer.getAttribute('aria-pressed') !== 'true' || secondLayer.getAttribute('aria-pressed') !== 'true') throw new Error('Mehrfachauswahl oder Ausrichtungssteuerung fehlt.');
              centerSelection.click();
              const titleElement = [...wireframe.querySelectorAll('.task-wireframe-element')].find((item) => item.textContent?.includes('Smoke-Karte'));
              for (let attempt = 0; attempt < 100 && titleElement?.style.left === '4.375%'; attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              if (!(titleElement instanceof HTMLElement) || titleElement.style.left === '4.375%') throw new Error('Mehrfachauswahl wurde nicht ausgerichtet.');
              const alignmentUndo = wireframe.querySelector('.task-wireframe-history button[aria-label="Rückgängig"]');
              if (!(alignmentUndo instanceof HTMLButtonElement)) throw new Error('Ausrichtung wurde nicht als Bearbeitungsschritt gespeichert.');
              alignmentUndo.click();
              for (let attempt = 0; attempt < 100 && titleElement.style.left !== '4.375%'; attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              if (titleElement.style.left !== '4.375%') throw new Error('Mehrfachausrichtung ließ sich nicht rückgängig machen.');
              const groupFirst = wireframe.querySelectorAll('.task-wireframe-layers li button')[2];
              const groupSecond = wireframe.querySelectorAll('.task-wireframe-layers li button')[3];
              if (!(groupFirst instanceof HTMLButtonElement) || !(groupSecond instanceof HTMLButtonElement)) throw new Error('Bewegliche Gruppenebenen fehlen.');
              groupFirst.click();
              for (let attempt = 0; attempt < 100 && groupFirst.getAttribute('aria-pressed') !== 'true'; attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              groupSecond.dispatchEvent(new MouseEvent('click', { bubbles: true, ctrlKey: true }));
              for (let attempt = 0; attempt < 100 && (groupFirst.getAttribute('aria-pressed') !== 'true' || groupSecond.getAttribute('aria-pressed') !== 'true'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              const groupButton = [...wireframe.querySelectorAll('.task-wireframe-group-actions button')].find((button) => button.textContent?.includes('Gruppieren'));
              if (!(groupButton instanceof HTMLButtonElement) || groupButton.disabled) throw new Error('Gruppieren fehlt für die Mehrfachauswahl.');
              groupButton.click();
              for (let attempt = 0; attempt < 100 && !groupFirst.textContent?.includes('Gruppe'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              groupFirst.click();
              for (let attempt = 0; attempt < 100 && wireframe.querySelectorAll('.task-wireframe-element[aria-pressed="true"]').length < 2; attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              if (wireframe.querySelectorAll('.task-wireframe-element[aria-pressed="true"]').length !== 2 || !groupSecond.textContent?.includes('Gruppe')) throw new Error('Klick auf ein Gruppenmitglied wählte nicht die ganze Gruppe: ' + JSON.stringify({ selected: [...wireframe.querySelectorAll('.task-wireframe-layers li button[aria-pressed="true"]')].map((item) => item.textContent), first: groupFirst.textContent, second: groupSecond.textContent }));
              const groupCount = wireframe.querySelectorAll('.task-wireframe-element').length;
              groupFirst.dispatchEvent(new KeyboardEvent('keydown', { key: 'd', ctrlKey: true, bubbles: true }));
              for (let attempt = 0; attempt < 100 && wireframe.querySelectorAll('.task-wireframe-element').length !== groupCount + 2; attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              if (wireframe.querySelectorAll('.task-wireframe-element').length !== groupCount + 2 || wireframe.querySelectorAll('.task-wireframe-element[aria-pressed="true"]').length !== 2) throw new Error('Strg+D duplizierte die Gruppe nicht vollständig.');
              alignmentUndo.click();
              for (let attempt = 0; attempt < 100 && wireframe.querySelectorAll('.task-wireframe-element').length !== groupCount; attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              const groupedItem = wireframe.querySelectorAll('.task-wireframe-element')[2];
              const groupedBefore = groupedItem?.getBoundingClientRect();
              if (!(groupedItem instanceof HTMLElement) || !groupedBefore) throw new Error('Gruppiertes Element fehlt für den Zieh-Test.');
              const originalGroupCapture = groupedItem.setPointerCapture.bind(groupedItem);
              groupedItem.setPointerCapture = () => {};
              const groupPositions = [...wireframe.querySelectorAll('.task-wireframe-element')].slice(2, 4).map((item) => item.style.left);
              try {
                const x = groupedBefore.left + Math.min(12, groupedBefore.width / 2);
                const y = groupedBefore.top + Math.min(12, groupedBefore.height / 2);
                groupedItem.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerId: 43, pointerType: 'mouse', button: 0, buttons: 1, clientX: x, clientY: y }));
                groupedItem.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, pointerId: 43, pointerType: 'mouse', button: 0, buttons: 1, clientX: x + 24, clientY: y + 16 }));
                groupedItem.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 43, pointerType: 'mouse', button: 0, buttons: 0, clientX: x + 24, clientY: y + 16 }));
                for (let attempt = 0; attempt < 100 && [...wireframe.querySelectorAll('.task-wireframe-element')].slice(2, 4).some((item, index) => item.style.left === groupPositions[index]); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
                if ([...wireframe.querySelectorAll('.task-wireframe-element')].slice(2, 4).some((item, index) => item.style.left === groupPositions[index])) throw new Error('Ziehen eines Gruppenmitglieds bewegte nicht die ganze Gruppe.');
              } finally { groupedItem.setPointerCapture = originalGroupCapture; }
              alignmentUndo.click();
              for (let attempt = 0; attempt < 100 && [...wireframe.querySelectorAll('.task-wireframe-element')].slice(2, 4).some((item, index) => item.style.left !== groupPositions[index]); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              groupFirst.click();
              for (let attempt = 0; attempt < 100 && ![...wireframe.querySelectorAll('.task-wireframe-multi button')].some((item) => item.textContent?.includes('Gruppe bearbeiten')); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              const enterGroup = [...wireframe.querySelectorAll('.task-wireframe-multi button')].find((item) => item.textContent?.includes('Gruppe bearbeiten'));
              if (!(enterGroup instanceof HTMLButtonElement)) throw new Error('Gruppeninhalt ist nicht zugänglich.');
              enterGroup.click();
              for (let attempt = 0; attempt < 100 && !wireframe.querySelector('.task-wireframe-group-path'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              const groupX = wireframe.querySelector('.task-wireframe-geometry input');
              const groupTextSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
              if (!(groupX instanceof HTMLInputElement) || !groupTextSetter || wireframe.querySelectorAll('.task-wireframe-element[aria-pressed="true"]').length !== 1) throw new Error('Gruppenbearbeitung wählte kein einzelnes Mitglied.');
              const memberBefore = groupX.value;
              const siblingBefore = wireframe.querySelectorAll('.task-wireframe-element')[3]?.style.left;
              groupTextSetter.call(groupX, String(Number(memberBefore) + 5)); groupX.dispatchEvent(new Event('input', { bubbles: true }));
              for (let attempt = 0; attempt < 100 && groupX.value !== String(Number(memberBefore) + 5); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              if (groupX.value !== String(Number(memberBefore) + 5) || wireframe.querySelectorAll('.task-wireframe-element')[3]?.style.left !== siblingBefore || (await window.studio.cardWireframe({ projectId: ${JSON.stringify(smokeProject.id)}, cardId: ${JSON.stringify(smokeCard.id)} })) !== null) throw new Error('Mitgliedsgeometrie wurde nicht isoliert und ungespeichert bearbeitet.');
              alignmentUndo.click();
              for (let attempt = 0; attempt < 100 && groupX.value !== memberBefore; attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              if (groupX.value !== memberBefore || !wireframe.querySelector('.task-wireframe-group-path')) throw new Error('Gruppenmitglied ließ sich nicht lokal rückgängig machen.');
              const member = wireframe.querySelectorAll('.task-wireframe-element')[2];
              const memberLeft = member?.style.left;
              if (!(member instanceof HTMLButtonElement)) throw new Error('Gruppenmitglied ist nicht per Tastatur erreichbar.');
              member.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
              for (let attempt = 0; attempt < 100 && member.style.left === memberLeft; attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              if (member.style.left === memberLeft || wireframe.querySelectorAll('.task-wireframe-element')[3]?.style.left !== siblingBefore) throw new Error('Pfeiltaste bewegte nicht nur das gewählte Gruppenmitglied.');
              alignmentUndo.click();
              for (let attempt = 0; attempt < 100 && member.style.left !== memberLeft; attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              if (member.style.left !== memberLeft) throw new Error('Pfeiltastenbewegung des Gruppenmitglieds ließ sich nicht rückgängig machen.');
              groupFirst.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
              for (let attempt = 0; attempt < 100 && wireframe.querySelector('.task-wireframe-group-path'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              if (wireframe.querySelector('.task-wireframe-group-path') || wireframe.querySelectorAll('.task-wireframe-element[aria-pressed="true"]').length !== 2) throw new Error('Escape verließ die Gruppe nicht mit Vollgruppenauswahl.');
              alignmentUndo.click();
              for (let attempt = 0; attempt < 100 && groupFirst.textContent?.includes('Gruppe'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              if (groupFirst.textContent?.includes('Gruppe')) throw new Error('Gruppierung ließ sich nicht rückgängig machen.');
              wireframe.querySelectorAll('.task-wireframe-layers li button')[1]?.click();
              for (let attempt = 0; attempt < 100 && !wireframe.querySelector('input[aria-label="Text des ausgewählten Elements"]'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              const text = wireframe.querySelector('input[aria-label="Text des ausgewählten Elements"]');
              const textSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
              if (!(text instanceof HTMLInputElement) || !textSetter) throw new Error('Wireframe-Eigenschaften fehlen.');
              textSetter.call(text, 'Geprüfter Entwurf'); text.dispatchEvent(new Event('input', { bubbles: true }));
              for (let attempt = 0; attempt < 100 && ![...wireframe.querySelectorAll('.task-wireframe-element')].some((item) => item.textContent?.includes('Geprüfter Entwurf')); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              const boardNav = [...document.querySelectorAll('nav[aria-label="Hauptnavigation"] button')].find((item) => item.textContent?.trim() === 'Board');
              if (!boardNav) throw new Error('Board-Navigation fehlt beim Wireframe.');
              boardNav.click();
              for (let attempt = 0; attempt < 100 && document.querySelector('.task-wireframe'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              nav.click();
              for (let attempt = 0; attempt < 100 && !document.querySelector('.design-workspace-modes'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              const resumedDraftTab = document.querySelector('[data-design-view="draft"]');
              if (!(resumedDraftTab instanceof HTMLButtonElement)) throw new Error('Gespeicherter Entwurf ist nach der Rückkehr nicht erreichbar.');
              resumedDraftTab.click();
              for (let attempt = 0; attempt < 100 && document.querySelector('.design-workspace-draft')?.hasAttribute('hidden'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              if (document.querySelector('.design-workspace-draft')?.hasAttribute('hidden')) throw new Error('Design-Entwurf blieb nach der Rückkehr verborgen.');
              for (let attempt = 0; attempt < 100 && !document.querySelector('.task-wireframe-canvas'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              wireframe = document.querySelector('.task-wireframe');
              if (!wireframe?.textContent?.includes('Ungespeicherter Entwurf aus dieser App-Sitzung wiederhergestellt') || ![...wireframe.querySelectorAll('.task-wireframe-element')].some((item) => item.textContent?.includes('Geprüfter Entwurf')) || (await window.studio.cardWireframe({ projectId: ${JSON.stringify(smokeProject.id)}, cardId: ${JSON.stringify(smokeCard.id)} })) !== null) throw new Error('Ungespeicherter Wireframe ging beim Ansichtswechsel verloren oder wurde vorzeitig gespeichert.');
              wireframe.querySelectorAll('.task-wireframe-layers li button')[1]?.click();
              for (let attempt = 0; attempt < 100 && !wireframe.querySelector('.task-wireframe-geometry input'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              const xField = wireframe.querySelector('.task-wireframe-geometry input');
              if (!(xField instanceof HTMLInputElement)) throw new Error('Wireframe-X-Eingabe fehlt.');
              textSetter.call(xField, ''); xField.dispatchEvent(new Event('input', { bubbles: true }));
              for (let attempt = 0; attempt < 100 && xField.value !== ''; attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              if (xField.value !== '') throw new Error('Wireframe-X-Feld lässt sich nicht leeren.');
              textSetter.call(xField, '60'); xField.dispatchEvent(new Event('input', { bubbles: true }));
              for (let attempt = 0; attempt < 100 && [...wireframe.querySelectorAll('.task-wireframe-element')].find((item) => item.textContent?.includes('Geprüfter Entwurf'))?.style.left !== '6.25%'; attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              if ([...wireframe.querySelectorAll('.task-wireframe-element')].find((item) => item.textContent?.includes('Geprüfter Entwurf'))?.style.left !== '6.25%') throw new Error('Ersetzte Wireframe-X-Koordinate wurde nicht übernommen.');
              const element = [...wireframe.querySelectorAll('.task-wireframe-element')].find((item) => item.textContent?.includes('Geprüfter Entwurf'));
              if (!(element instanceof HTMLButtonElement)) throw new Error('Editierter Text erschien nicht auf der Fläche.');
              element.focus(); element.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
              for (let attempt = 0; attempt < 100 && wireframe.querySelector('.task-wireframe-geometry input')?.value !== '61'; attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              const resizeHandle = wireframe.querySelector('.task-wireframe-resize');
              if (!(resizeHandle instanceof HTMLButtonElement) || resizeHandle.disabled) throw new Error('Wireframe-Größengriff fehlt.');
              resizeHandle.focus(); resizeHandle.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', shiftKey: true, bubbles: true }));
              for (let attempt = 0; attempt < 100 && wireframe.querySelectorAll('.task-wireframe-geometry input')[2]?.value !== '630'; attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              if (wireframe.querySelectorAll('.task-wireframe-geometry input')[2]?.value !== '630') throw new Error('Tastatur-Größenänderung wurde nicht übernommen.');
              const undo = wireframe.querySelector('.task-wireframe-history button[aria-label="Rückgängig"]');
              const redo = wireframe.querySelector('.task-wireframe-history button[aria-label="Wiederholen"]');
              if (!(undo instanceof HTMLButtonElement) || !(redo instanceof HTMLButtonElement)) throw new Error('Wireframe-Verlauf fehlt.');
              undo.click();
              for (let attempt = 0; attempt < 100 && wireframe.querySelectorAll('.task-wireframe-geometry input')[2]?.value !== '620'; attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              if (wireframe.querySelectorAll('.task-wireframe-geometry input')[2]?.value !== '620') throw new Error('Größenänderung ließ sich nicht rückgängig machen.');
              redo.click();
              for (let attempt = 0; attempt < 100 && wireframe.querySelectorAll('.task-wireframe-geometry input')[2]?.value !== '630'; attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              if (wireframe.querySelectorAll('.task-wireframe-geometry input')[2]?.value !== '630') throw new Error('Größenänderung ließ sich nicht wiederholen.');
              const layerForward = [...wireframe.querySelectorAll('.task-wireframe-layer-order button')].find((button) => button.textContent?.includes('Eine Ebene vor'));
              if (!(layerForward instanceof HTMLButtonElement) || layerForward.disabled) throw new Error('Ebenensteuerung fehlt.');
              layerForward.click();
              for (let attempt = 0; attempt < 100 && wireframe.querySelectorAll('.task-wireframe-layers li button')[2]?.textContent?.includes('Geprüfter Entwurf') !== true; attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              if (wireframe.querySelectorAll('.task-wireframe-layers li button')[2]?.textContent?.includes('Geprüfter Entwurf') !== true) throw new Error('Ebenenreihenfolge wurde nicht geändert.');
              const fontSize = wireframe.querySelector('input[aria-label="Schriftgröße in Pixel"]');
              if (!(fontSize instanceof HTMLInputElement)) throw new Error('Schriftgröße fehlt in der Eigenschaftenleiste.');
              textSetter.call(fontSize, '20'); fontSize.dispatchEvent(new Event('input', { bubbles: true }));
              for (let attempt = 0; attempt < 100 && fontSize.value !== '20'; attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              const activeStage = wireframe.querySelector('.task-wireframe-canvas');
              const activeGrowView = wireframe.querySelector('button[aria-label="Ansicht vergrößern"]');
              const activeShrinkView = wireframe.querySelector('button[aria-label="Ansicht verkleinern"]');
              if (!(activeStage instanceof HTMLElement) || !(activeGrowView instanceof HTMLButtonElement) || !(activeShrinkView instanceof HTMLButtonElement)) throw new Error('Aktuelle Wireframe-Zeichenfläche oder Zoomsteuerung fehlt.');
              const scaledFont = (target, stage, artboardWidth) => Math.abs(parseFloat(getComputedStyle(target).fontSize) - 20 * stage.clientWidth / artboardWidth) < 1;
              if (fontSize.value !== '20' || !element.style.fontSize.endsWith('cqw') || !scaledFont(element, activeStage, 960)) throw new Error('Schriftgröße wurde nicht in Artboard-Pixeln auf die Canvas-Breite skaliert: ' + JSON.stringify({ value: fontSize.value, style: element.style.fontSize, computed: getComputedStyle(element).fontSize, stageWidth: activeStage.clientWidth, containerType: getComputedStyle(activeStage).containerType, connected: activeStage.isConnected, wireframeConnected: wireframe.isConnected, draftHidden: document.querySelector('.design-workspace-draft')?.hasAttribute('hidden'), sameStage: document.querySelector('.design-workspace-draft .task-wireframe-canvas') === activeStage, rectWidth: activeStage.getBoundingClientRect().width }));
              const wrap = wireframe.querySelector('.task-wireframe-canvas-wrap');
              if (!(wrap instanceof HTMLElement)) throw new Error('Wireframe-Canvas-Container fehlt.');
              const originalStageWidth = activeStage.clientWidth;
              wrap.style.maxWidth = Math.round(originalStageWidth * .75) + 'px';
              for (let attempt = 0; attempt < 100 && (activeStage.clientWidth >= originalStageWidth || !scaledFont(element, activeStage, 960)); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              if (activeStage.clientWidth >= originalStageWidth || !scaledFont(element, activeStage, 960)) throw new Error('Schriftgröße folgt einer schmaleren Desktop-Zeichenfläche nicht: ' + JSON.stringify({ originalWidth: originalStageWidth, currentWidth: activeStage.clientWidth, computed: getComputedStyle(element).fontSize, expected: 20 * activeStage.clientWidth / 960 }));
              wrap.style.maxWidth = '';
              for (let attempt = 0; attempt < 100 && (activeStage.clientWidth !== originalStageWidth || !scaledFont(element, activeStage, 960)); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              if (activeStage.clientWidth !== originalStageWidth || !scaledFont(element, activeStage, 960)) throw new Error('Schriftgröße wurde nach Desktop-Resize nicht wiederhergestellt: ' + JSON.stringify({ originalWidth: originalStageWidth, currentWidth: activeStage.clientWidth, computed: getComputedStyle(element).fontSize, expected: 20 * activeStage.clientWidth / 960 }));
              const glyph = document.createRange(); glyph.selectNodeContents(element);
              const glyphHeight100 = glyph.getBoundingClientRect().height;
              activeGrowView.click();
              let glyphHeight125 = 0;
              for (let attempt = 0; attempt < 100; attempt++) {
                glyphHeight125 = glyph.getBoundingClientRect().height;
                if (wireframe.querySelector('.task-wireframe-view-controls output')?.textContent?.trim() === '125 %' && glyphHeight100 && Math.abs(glyphHeight125 / glyphHeight100 - 1.25) <= .08) break;
                await new Promise((resolve) => setTimeout(resolve, 50));
              }
              if (!glyphHeight100 || Math.abs(glyphHeight125 / glyphHeight100 - 1.25) > .08) throw new Error('Schriftgröße folgt dem Zoom nicht proportional: ' + JSON.stringify({ before: glyphHeight100, after: glyphHeight125, expectedRatio: 1.25, zoom: wireframe.querySelector('.task-wireframe-view-controls output')?.textContent?.trim() }));
              activeShrinkView.click();
              for (let attempt = 0; attempt < 100 && wireframe.querySelector('.task-wireframe-view-controls output')?.textContent?.trim() !== '100 %'; attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              if (wireframe.querySelector('.task-wireframe-view-controls output')?.textContent?.trim() !== '100 %') throw new Error('Wireframe-Zoom kehrte nicht zur Ausgangsstufe zurück.');
              const navigationView = wireframe.querySelector('.task-wireframe-canvas-viewport');
              if (!(navigationView instanceof HTMLElement)) throw new Error('Wireframe-Ansicht für direkte Navigation fehlt.');
              const pointerRect = activeStage.getBoundingClientRect();
              const pointerX = pointerRect.left + pointerRect.width / 2;
              const pointerY = pointerRect.top + Math.min(pointerRect.height / 2, 100);
              navigationView.dispatchEvent(new WheelEvent('wheel', { bubbles: true, cancelable: true, ctrlKey: true, deltaY: -1, clientX: pointerX, clientY: pointerY }));
              for (let attempt = 0; attempt < 100 && wireframe.querySelector('.task-wireframe-view-controls output')?.textContent?.trim() !== '125 %'; attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
              const zoomedRect = activeStage.getBoundingClientRect();
              if (wireframe.querySelector('.task-wireframe-view-controls output')?.textContent?.trim() !== '125 %' || Math.abs(zoomedRect.left + zoomedRect.width / 2 - pointerX) > 4) throw new Error('Strg + Mausrad zoomte nicht um den Zeiger: ' + JSON.stringify({ zoom: wireframe.querySelector('.task-wireframe-view-controls output')?.textContent?.trim(), anchorBefore: pointerX, anchorAfter: zoomedRect.left + zoomedRect.width / 2 }));
              navigationView.scrollLeft = Math.max(1, (navigationView.scrollWidth - navigationView.clientWidth) / 2);
              const scrollBeforePan = navigationView.scrollLeft;
              const originalViewCapture = navigationView.setPointerCapture.bind(navigationView);
              const originalViewHasCapture = navigationView.hasPointerCapture.bind(navigationView);
              const originalViewRelease = navigationView.releasePointerCapture.bind(navigationView);
              let viewCaptured = false;
              navigationView.setPointerCapture = () => { viewCaptured = true; };
              navigationView.hasPointerCapture = () => viewCaptured;
              navigationView.releasePointerCapture = () => { viewCaptured = false; };
              try {
                navigationView.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerId: 73, pointerType: 'mouse', button: 1, buttons: 4, clientX: pointerX, clientY: pointerY }));
                navigationView.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, pointerId: 73, pointerType: 'mouse', button: 1, buttons: 4, clientX: pointerX + 35, clientY: pointerY }));
                if (!viewCaptured || navigationView.scrollLeft >= scrollBeforePan - 20 || wireframe.querySelector('.task-wireframe-marquee')) throw new Error('Mittlere Maustaste verschob die Ansicht nicht unabhängig vom Auswahlrahmen: ' + JSON.stringify({ captured: viewCaptured, before: scrollBeforePan, after: navigationView.scrollLeft }));
                navigationView.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 73, pointerType: 'mouse', button: 1, buttons: 0, clientX: pointerX + 35, clientY: pointerY }));
                if (viewCaptured) throw new Error('Ansichtsverschiebung gab den Zeiger nicht frei.');
                navigationView.scrollLeft = Math.max(1, (navigationView.scrollWidth - navigationView.clientWidth) / 2);
                const selectedBeforePan = [...wireframe.querySelectorAll('.task-wireframe-element[aria-pressed="true"]')].map((item) => item.getAttribute('data-wireframe-id'));
                activeStage.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: ' ', code: 'Space' }));
                const beforeSpacePan = navigationView.scrollLeft;
                activeStage.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerId: 74, pointerType: 'mouse', button: 0, buttons: 1, clientX: pointerX, clientY: pointerY }));
                activeStage.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, pointerId: 74, pointerType: 'mouse', button: 0, buttons: 1, clientX: pointerX + 30, clientY: pointerY }));
                activeStage.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 74, pointerType: 'mouse', button: 0, buttons: 0, clientX: pointerX + 30, clientY: pointerY }));
                activeStage.dispatchEvent(new KeyboardEvent('keyup', { bubbles: true, key: ' ', code: 'Space' }));
                if (navigationView.scrollLeft >= beforeSpacePan - 20 || wireframe.querySelector('.task-wireframe-marquee') || JSON.stringify(selectedBeforePan) !== JSON.stringify([...wireframe.querySelectorAll('.task-wireframe-element[aria-pressed="true"]')].map((item) => item.getAttribute('data-wireframe-id')))) throw new Error('Leertaste + Ziehen verschob die Ansicht nicht ohne Auswahländerung.');
              } finally {
                navigationView.setPointerCapture = originalViewCapture;
                navigationView.hasPointerCapture = originalViewHasCapture;
                navigationView.releasePointerCapture = originalViewRelease;
              }
              activeShrinkView.click();
              for (let attempt = 0; attempt < 100 && wireframe.querySelector('.task-wireframe-view-controls output')?.textContent?.trim() !== '100 %'; attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              if (wireframe.querySelector('.task-wireframe-view-controls output')?.textContent?.trim() !== '100 %') throw new Error('Ansicht kehrte nach direkter Navigation nicht zur Ausgangsstufe zurück.');
              undo.click();
              for (let attempt = 0; attempt < 100 && element.style.fontSize !== ''; attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              if (element.style.fontSize !== '') throw new Error('Stiländerung ließ sich nicht rückgängig machen.');
              redo.click();
              for (let attempt = 0; attempt < 100 && !element.style.fontSize.endsWith('cqw'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              if (!scaledFont(element, activeStage, 960)) throw new Error('Skalierte Schriftgröße ließ sich nicht wiederholen.');
              const textColor = [...wireframe.querySelectorAll('.task-wireframe-color-control')].find((control) => control.textContent?.includes('Textfarbe'))?.querySelector('input[type="checkbox"]');
              if (!(textColor instanceof HTMLInputElement)) throw new Error('Textfarbensteuerung fehlt.');
              textColor.click();
              for (let attempt = 0; attempt < 100 && element.style.color !== 'var(--text)'; attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              if (element.style.color !== 'var(--text)') throw new Error('Semantische Textfarbe wurde nicht sichtbar übernommen.');
              const themeBefore = document.documentElement.dataset.theme;
              const computedBefore = getComputedStyle(element).color;
              const themeButton = document.querySelector('.theme-toggle');
              if (!(themeButton instanceof HTMLButtonElement)) throw new Error('Theme-Schalter fehlt.');
              themeButton.click();
              for (let attempt = 0; attempt < 100 && (document.documentElement.dataset.theme === themeBefore || getComputedStyle(element).color === computedBefore || element.style.color !== 'var(--text)'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              if (document.documentElement.dataset.theme === themeBefore || getComputedStyle(element).color === computedBefore || element.style.color !== 'var(--text)') throw new Error('Wireframe-Textfarbe folgt dem Themewechsel nicht: ' + JSON.stringify({ themeBefore, themeAfter: document.documentElement.dataset.theme, computedBefore, computedAfter: getComputedStyle(element).color, inlineColor: element.style.color }));
              themeButton.click();
              for (let attempt = 0; attempt < 100 && (document.documentElement.dataset.theme !== themeBefore || getComputedStyle(element).color !== computedBefore); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              if (document.documentElement.dataset.theme !== themeBefore || getComputedStyle(element).color !== computedBefore) throw new Error('Wireframe-Textfarbe wurde nach Theme-Rückkehr nicht wiederhergestellt: ' + JSON.stringify({ themeBefore, themeAfter: document.documentElement.dataset.theme, computedBefore, computedAfter: getComputedStyle(element).color }));
              const addEllipse = [...wireframe.querySelectorAll('.task-wireframe-toolbar button')].find((item) => item.textContent?.trim() === 'Ellipse');
              const addLine = [...wireframe.querySelectorAll('.task-wireframe-toolbar button')].find((item) => item.textContent?.trim() === 'Linie');
              if (!(addEllipse instanceof HTMLButtonElement) || !(addLine instanceof HTMLButtonElement)) throw new Error('Formenwerkzeuge fehlen.');
              addEllipse.click();
              for (let attempt = 0; attempt < 100 && !wireframe.querySelector('.task-wireframe-element.kind-ellipse'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              const ellipse = wireframe.querySelector('.task-wireframe-element.kind-ellipse');
              if (!(ellipse instanceof HTMLButtonElement) || getComputedStyle(ellipse).borderRadius !== '50%' || ellipse.textContent !== '') throw new Error('Ellipse erschien nicht als editierbare Form.');
              addLine.click();
              for (let attempt = 0; attempt < 100 && (!wireframe.querySelector('.task-wireframe-element.kind-line svg line') || !wireframe.querySelector('select[aria-label="Linienrichtung"]')); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              const line = wireframe.querySelector('.task-wireframe-element.kind-line');
              const direction = wireframe.querySelector('select[aria-label="Linienrichtung"]');
              const lineSelectSetter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')?.set;
              if (!(line instanceof HTMLButtonElement) || !(direction instanceof HTMLSelectElement) || !lineSelectSetter || !line.querySelector('svg line')) throw new Error('Linie oder Linienrichtung fehlt.');
              lineSelectSetter.call(direction, 'rising'); direction.dispatchEvent(new Event('change', { bubbles: true }));
              for (let attempt = 0; attempt < 100 && line.querySelector('svg line')?.getAttribute('y1') !== '98'; attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              if (line.querySelector('svg line')?.getAttribute('y1') !== '98' || (await window.studio.cardWireframe({ projectId: ${JSON.stringify(smokeProject.id)}, cardId: ${JSON.stringify(smokeCard.id)} })) !== null) throw new Error('Linienrichtung wurde nicht lokal geändert oder ungefragt gespeichert.');
              line.scrollIntoView({ block: 'center', inline: 'center' });
              const lineBounds = line.getBoundingClientRect();
              const clearPoint = { x: lineBounds.left + lineBounds.width * .1, y: lineBounds.top + lineBounds.height * .5 };
              const strokePoint = { x: lineBounds.left + lineBounds.width * .5, y: lineBounds.top + lineBounds.height * .5 };
              const behindLine = document.elementFromPoint(clearPoint.x, clearPoint.y);
              const onLine = document.elementFromPoint(strokePoint.x, strokePoint.y);
              if (!(behindLine instanceof Element) || !behindLine.closest('.task-wireframe-element.kind-ellipse') || !(onLine instanceof Element) || !onLine.classList.contains('task-wireframe-line-hit')) throw new Error('Linien-Hitfläche verdeckt die darunterliegende Ellipse oder verfehlt den sichtbaren Strich: ' + JSON.stringify({ behind: behindLine?.outerHTML.slice(0, 100), onLine: onLine?.outerHTML.slice(0, 100), bounds: lineBounds.toJSON() }));
              ellipse.focus(); ellipse.dispatchEvent(new KeyboardEvent('keydown', { key: 'F2', bubbles: true }));
              line.focus(); line.dispatchEvent(new KeyboardEvent('keydown', { key: 'F2', bubbles: true }));
              line.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
              if (wireframe.querySelector('[data-wireframe-inline-editor]')) throw new Error('Formen öffneten irrtümlich einen Inline-Texteditor.');
              const mobileArtboard = [...wireframe.querySelectorAll('.task-wireframe-artboard-switch button')].find((button) => button.textContent?.includes('Mobile'));
              if (!(mobileArtboard instanceof HTMLButtonElement)) throw new Error('Mobile-Wireframe-Auswahl fehlt.');
              mobileArtboard.click();
              for (let attempt = 0; attempt < 100 && !wireframe.querySelector('.task-wireframe-variant-empty'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              if (wireframe.querySelector('.task-wireframe-canvas')) throw new Error('Fehlende Mobile-Variante wurde als fertiges Layout dargestellt.');
              const copyArtboard = [...wireframe.querySelectorAll('.task-wireframe-variant-empty button')].find((button) => button.textContent?.includes('Desktop als Ausgangspunkt kopieren'));
              if (!(copyArtboard instanceof HTMLButtonElement)) throw new Error('Startkopie für Mobile fehlt.');
              copyArtboard.click();
              for (let attempt = 0; attempt < 100 && !wireframe.querySelector('.task-wireframe-canvas-wrap[data-artboard="mobile"]'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              if (wireframe.querySelectorAll('.task-wireframe-element').length !== 8) throw new Error('Mobile-Startkopie hat die Formen nicht übernommen.');
              const mobileStage = wireframe.querySelector('.task-wireframe-canvas');
              const mobileTitle = [...wireframe.querySelectorAll('.task-wireframe-element')].find((item) => item.textContent?.includes('Geprüfter Entwurf'));
              if (!(mobileStage instanceof HTMLElement) || !(mobileTitle instanceof HTMLElement) || !scaledFont(mobileTitle, mobileStage, 390)) throw new Error('Mobile-Schriftgröße passt nicht zur eigenen Artboard-Breite.');
              const exportButton = wireframe.querySelector('.task-wireframe-export');
              if (!(exportButton instanceof HTMLButtonElement) || exportButton.disabled) throw new Error('PNG-Export für Mobile fehlt.');
              exportButton.click();
              for (let attempt = 0; attempt < 100 && !wireframe.textContent?.includes('Mobile-PNG gespeichert:'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              if (!wireframe.textContent?.includes('Mobile-PNG gespeichert:') || (await window.studio.cardWireframe({ projectId: ${JSON.stringify(smokeProject.id)}, cardId: ${JSON.stringify(smokeCard.id)} })) !== null) throw new Error('PNG-Export gelang nicht oder speicherte ungefragt die Kartenrevision: ' + JSON.stringify({ notice: wireframe.querySelector('.task-wireframe-notice')?.textContent, error: wireframe.querySelector('.inline-error')?.textContent, disabled: wireframe.querySelector('.task-wireframe-export')?.hasAttribute('disabled') }));

              wireframe.querySelectorAll('.task-wireframe-layers li button')[2]?.click();
              for (let attempt = 0; attempt < 100 && !wireframe.querySelector('.task-wireframe-duplicate'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              const duplicate = wireframe.querySelector('.task-wireframe-duplicate');
              if (!(duplicate instanceof HTMLButtonElement) || duplicate.disabled) throw new Error('Wireframe-Duplizieren fehlt für ein ausgewähltes Mobile-Element.');
              duplicate.click();
              for (let attempt = 0; attempt < 100 && wireframe.querySelectorAll('.task-wireframe-element').length !== 9; attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              if (wireframe.querySelectorAll('.task-wireframe-element').length !== 9 || wireframe.querySelectorAll('.task-wireframe-element[aria-pressed="true"]').length !== 1) throw new Error('Duplikat wurde nicht als neues ausgewähltes Mobile-Element eingefügt.');
              undo.click();
              for (let attempt = 0; attempt < 100 && wireframe.querySelectorAll('.task-wireframe-element').length !== 8; attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              if (wireframe.querySelectorAll('.task-wireframe-element').length !== 8) throw new Error('Duplizieren ließ sich nicht in einem Schritt rückgängig machen.');
              redo.click();
              for (let attempt = 0; attempt < 100 && wireframe.querySelectorAll('.task-wireframe-element').length !== 9; attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              if (wireframe.querySelectorAll('.task-wireframe-element').length !== 9) throw new Error('Duplizieren ließ sich nicht wiederholen.');
              undo.click();
              for (let attempt = 0; attempt < 100 && wireframe.querySelectorAll('.task-wireframe-element').length !== 8; attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              const mobileLayer = wireframe.querySelectorAll('.task-wireframe-layers li button')[2];
              if (!(mobileLayer instanceof HTMLButtonElement)) throw new Error('Mobile-Ebene für Tastaturduplikat fehlt.');
              mobileLayer.click();
              for (let attempt = 0; attempt < 100 && mobileLayer.getAttribute('aria-pressed') !== 'true'; attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              if (mobileLayer.getAttribute('aria-pressed') !== 'true' || !wireframe.querySelector('.task-wireframe-duplicate')) throw new Error('Mobile-Auswahl für Tastaturduplikat wurde nicht übernommen.');
              mobileLayer.dispatchEvent(new KeyboardEvent('keydown', { key: 'd', ctrlKey: true, bubbles: true }));
              for (let attempt = 0; attempt < 100 && wireframe.querySelectorAll('.task-wireframe-element').length !== 9; attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              if (wireframe.querySelectorAll('.task-wireframe-element').length !== 9) throw new Error('Strg+D duplizierte die ausgewählte Ebene nicht.');
              for (let attempt = 0; attempt < 100 && document.activeElement !== wireframe.querySelector('.task-wireframe-layers li button[aria-pressed="true"]'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              if (document.activeElement !== wireframe.querySelector('.task-wireframe-layers li button[aria-pressed="true"]')) throw new Error('Tastaturfokus folgte dem neuen Duplikat nicht.');
              undo.click();
              for (let attempt = 0; attempt < 100 && wireframe.querySelectorAll('.task-wireframe-element').length !== 8; attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              if (wireframe.querySelectorAll('.task-wireframe-element').length !== 8) throw new Error('Tastaturduplikat ließ sich nicht rückgängig machen.');
              wireframe.querySelectorAll('.task-wireframe-layers li button')[2]?.click();
              for (let attempt = 0; attempt < 100 && !wireframe.querySelector('.task-wireframe-geometry input'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              const mobileX = wireframe.querySelector('.task-wireframe-geometry input');
              if (!(mobileX instanceof HTMLInputElement)) throw new Error('Mobile-Eigenschaften fehlen.');
              textSetter.call(mobileX, '70'); mobileX.dispatchEvent(new Event('input', { bubbles: true }));
              for (let attempt = 0; attempt < 100 && mobileX.value !== '70'; attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              if (mobileX.value !== '70') throw new Error('Mobile-Koordinate wurde nicht editiert.');
              if ((await window.studio.cardWireframe({ projectId: ${JSON.stringify(smokeProject.id)}, cardId: ${JSON.stringify(smokeCard.id)} })) !== null) throw new Error('Mobile-Bearbeitung speicherte den Entwurf vor dem ausdrücklichen Klick.');
              const desktopArtboard = [...wireframe.querySelectorAll('.task-wireframe-artboard-switch button')].find((button) => button.textContent?.includes('Desktop'));
              if (!(desktopArtboard instanceof HTMLButtonElement)) throw new Error('Desktop-Wireframe-Auswahl fehlt.');
              desktopArtboard.click();
              for (let attempt = 0; attempt < 100 && !wireframe.querySelector('.task-wireframe-canvas-wrap[data-artboard="desktop"]'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              wireframe.querySelectorAll('.task-wireframe-layers li button')[2]?.click();
              for (let attempt = 0; attempt < 100 && wireframe.querySelector('.task-wireframe-geometry input')?.value !== '61'; attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              if (wireframe.querySelector('.task-wireframe-geometry input')?.value !== '61') throw new Error('Mobile-Bearbeitung änderte Desktop-Koordinaten.');
              for (let attempt = 0; attempt < 100 && ![...wireframe.querySelectorAll('.task-wireframe-actions button')].some((button) => button.textContent?.includes('Entwurf speichern') && !button.disabled); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              const save = [...wireframe.querySelectorAll('.task-wireframe-actions button')].find((button) => button.textContent?.includes('Entwurf speichern'));
              if (!(save instanceof HTMLButtonElement) || save.disabled) throw new Error('Entwurf ist nicht speicherbar.');
              save.click();
              for (let attempt = 0; attempt < 100 && !wireframe.querySelector('input[aria-label="Text des ausgewählten Elements"]')?.disabled; attempt++) await new Promise((resolve) => setTimeout(resolve, 1));
              const lockedText = wireframe.querySelector('input[aria-label="Text des ausgewählten Elements"]');
              if (!(lockedText instanceof HTMLInputElement) || !lockedText.disabled) throw new Error('Wireframe-Eingabe blieb während Speichern bedienbar.');
              textSetter.call(lockedText, 'Späte Eingabe'); lockedText.dispatchEvent(new Event('input', { bubbles: true }));
              let stored;
              for (let attempt = 0; attempt < 100 && !stored; attempt++) { stored = await window.studio.cardWireframe({ projectId: ${JSON.stringify(smokeProject.id)}, cardId: ${JSON.stringify(smokeCard.id)} }); if (!stored) await new Promise((resolve) => setTimeout(resolve, 50)); }
              if (!stored || stored.elements.find((item) => item.id === 'window-title')?.text !== 'Geprüfter Entwurf' || stored.elements.find((item) => item.id === 'window-title')?.x !== 61 || stored.elements.find((item) => item.id === 'window-title')?.width !== 630 || stored.elements.find((item) => item.id === 'window-title')?.style?.fontSize !== 20 || stored.elements.find((item) => item.id === 'window-title')?.style?.textColor !== '@foreground' || stored.elements[2]?.id !== 'window-title' || !stored.elements.some((item) => item.kind === 'ellipse') || !stored.elements.some((item) => item.kind === 'line' && item.lineDirection === 'rising') || !stored.artboards.mobile?.some((item) => item.kind === 'line' && item.lineDirection === 'rising') || stored.artboards.mobile?.find((item) => item.id === 'window-title')?.x !== 70 || stored.artboards.mobile?.find((item) => item.id === 'window-title')?.style?.fontSize !== 20 || stored.approvedRevision !== null) throw new Error('Wireframe-Text, Geometrie, Formen, getrennte Mobile-Variante oder Freigabezustand wurden nicht gespeichert.');
              const approve = [...wireframe.querySelectorAll('.task-wireframe-actions button')].find((button) => button.textContent?.includes('Für Agenten freigeben'));
              for (let attempt = 0; attempt < 100 && approve?.disabled; attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              if (!(approve instanceof HTMLButtonElement) || approve.disabled) throw new Error('Gespeicherter Entwurf ist nicht freigebbar.');
              approve.click();
              for (let attempt = 0; attempt < 100 && (await window.studio.cardWireframe({ projectId: ${JSON.stringify(smokeProject.id)}, cardId: ${JSON.stringify(smokeCard.id)} }))?.approvedRevision !== 1; attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              if ((await window.studio.cardWireframe({ projectId: ${JSON.stringify(smokeProject.id)}, cardId: ${JSON.stringify(smokeCard.id)} }))?.approvedRevision !== 1 || (await window.studio.snapshot(${JSON.stringify(smokeProject.id)})).sessions.length !== beforeSessions) throw new Error('Entwurfsfreigabe startete einen Agenten oder blieb nicht gespeichert.');
              const approvedElement = [...wireframe.querySelectorAll('.task-wireframe-element')].find((item) => item.textContent?.includes('Geprüfter Entwurf'));
              if (!(approvedElement instanceof HTMLButtonElement)) throw new Error('Freigegebenes Element fehlt.');
              approvedElement.focus(); approvedElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
              for (let attempt = 0; attempt < 100 && wireframe.querySelector('.task-wireframe-geometry input')?.value !== '60'; attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              if (wireframe.querySelector('.task-wireframe-geometry input')?.value !== '60') throw new Error('Freigegebener Entwurf ließ sich nicht lokal ändern.');
              undo.click();
              for (let attempt = 0; attempt < 100 && (wireframe.querySelector('.task-wireframe-geometry input')?.value !== '61' || !save.disabled); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              if (wireframe.querySelector('.task-wireframe-geometry input')?.value !== '61' || !save.disabled || !wireframe.querySelector('.task-wireframe-actions span')?.textContent?.includes('Version 1 · freigegeben') || (await window.studio.cardWireframe({ projectId: ${JSON.stringify(smokeProject.id)}, cardId: ${JSON.stringify(smokeCard.id)} }))?.approvedRevision !== 1) throw new Error('Rückgängig auf gespeicherten Stand ließ Freigabe oder Speicherzustand nicht unverändert.');
              const library = wireframe.querySelector('.task-wireframe-components');
              if (!(library instanceof HTMLDetailsElement)) throw new Error('Projekt-Bausteinbibliothek fehlt im Wireframe-Editor.');
              library.open = true;
              const componentName = library.querySelector('input[aria-label="Name des Designbausteins"]');
              const componentSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
              if (!(componentName instanceof HTMLInputElement) || !componentSetter) throw new Error('Bausteinname fehlt.');
              componentSetter.call(componentName, 'Geprüfter Kopf');
              componentName.dispatchEvent(new Event('input', { bubbles: true }));
              const saveComponent = [...library.querySelectorAll('button')].find((item) => item.textContent?.includes('Auswahl speichern'));
              for (let attempt = 0; attempt < 100 && saveComponent?.disabled; attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              if (!(saveComponent instanceof HTMLButtonElement) || saveComponent.disabled) throw new Error('Ausgewähltes Element lässt sich nicht als Baustein speichern.');
              saveComponent.click();
              let savedComponent;
              for (let attempt = 0; attempt < 100 && !savedComponent; attempt++) { savedComponent = (await window.studio.listWireframeComponents(${JSON.stringify(smokeProject.id)}))[0]; if (!savedComponent) await new Promise((resolve) => setTimeout(resolve, 50)); }
              if (savedComponent?.name !== 'Geprüfter Kopf' || savedComponent?.elements.length !== 1 || (await window.studio.cardWireframe({ projectId: ${JSON.stringify(smokeProject.id)}, cardId: ${JSON.stringify(smokeCard.id)} }))?.approvedRevision !== 1) throw new Error('Baustein-Speicherung änderte den Kartenentwurf oder bewahrte die Auswahl nicht.');
              const componentMobile = [...wireframe.querySelectorAll('.task-wireframe-artboard-switch button')].find((item) => item.textContent?.includes('Mobile'));
              if (!(componentMobile instanceof HTMLButtonElement)) throw new Error('Mobile-Zeichenfläche für Baustein fehlt.');
              componentMobile.click();
              for (let attempt = 0; attempt < 100 && !wireframe.querySelector('.task-wireframe-canvas-wrap[data-artboard="mobile"]'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              const insertComponent = [...library.querySelectorAll('button')].find((item) => item.textContent?.includes('Einfügen'));
              for (let attempt = 0; attempt < 100 && insertComponent?.disabled; attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              if (!(insertComponent instanceof HTMLButtonElement) || insertComponent.disabled) throw new Error('Baustein lässt sich auf Mobile nicht einfügen.');
              insertComponent.click();
              for (let attempt = 0; attempt < 100 && wireframe.querySelectorAll('.task-wireframe-element').length !== 9; attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              if (wireframe.querySelectorAll('.task-wireframe-element').length !== 9 || !wireframe.querySelector('.task-wireframe-element[aria-pressed="true"]')) throw new Error('Baustein-Kopie wurde nicht sichtbar eingefügt und ausgewählt.');
              undo.click();
              for (let attempt = 0; attempt < 100 && wireframe.querySelectorAll('.task-wireframe-element').length !== 8; attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              if (wireframe.querySelectorAll('.task-wireframe-element').length !== 8 || (await window.studio.cardWireframe({ projectId: ${JSON.stringify(smokeProject.id)}, cardId: ${JSON.stringify(smokeCard.id)} }))?.approvedRevision !== 1) throw new Error('Baustein-Einfügen ließ sich nicht rückgängig machen oder änderte Freigabe.');
              desktopArtboard.click();
              for (let attempt = 0; attempt < 100 && !wireframe.querySelector('.task-wireframe-canvas-wrap[data-artboard="desktop"]'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              const liveDesignMode = [...document.querySelectorAll('.design-workspace-modes button')].find((item) => item.textContent?.includes('Laufende App prüfen'));
              if (!(liveDesignMode instanceof HTMLButtonElement)) throw new Error('Live-Design-Ansicht fehlt.');
              liveDesignMode.click();
              for (let attempt = 0; attempt < 100 && document.querySelector('.design-inspection-tools')?.hasAttribute('hidden'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              for (let attempt = 0; attempt < 100 && !document.querySelector('.design-inspection-toolbar'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              const input = document.querySelector('.design-inspection-toolbar input');
              const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
              if (!input || !setter) throw new Error('Design-URL-Eingabe fehlt.');
              setter.call(input, ${JSON.stringify(qaUrl)});
              input.dispatchEvent(new Event('input', { bubbles: true }));
              const button = document.querySelector('.design-inspection-toolbar button[type="submit"]');
              for (let attempt = 0; attempt < 100 && button?.disabled; attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              if (!button || button.disabled) throw new Error('Design-Vorschau-Knopf blieb gesperrt.');
              button.click();
              for (let attempt = 0; attempt < 300 && !(await window.studio.designInspectionState()).ready; attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              if (!(await window.studio.designInspectionState()).ready) throw new Error('Lokale Design-Vorschau wurde nicht geladen: ' + document.querySelector('.design-inspection .inline-error')?.textContent);
              document.querySelector('.design-inspection-viewport')?.scrollIntoView({ block: 'center' });
              await new Promise((resolve) => setTimeout(resolve, 150));
              const visibleRect = document.querySelector('.design-inspection-viewport')?.getBoundingClientRect();
              if (!visibleRect) throw new Error('Sichtbare Design-Vorschau fehlt.');
              await window.studio.designInspectionSetBounds({ x: visibleRect.x, y: visibleRect.y, width: visibleRect.width, height: visibleRect.height });
              return true;
            })().catch((error) => ({ smokeError: error instanceof Error ? error.message : String(error) }))`;
            new Function(designSmokeScript);
            const designSmokeResult = await smokeWindow.webContents.executeJavaScript(designSmokeScript);
            if (designSmokeResult !== true) throw new Error(`Design smoke: ${designSmokeResult?.smokeError ?? 'unknown failure'}`);
            if (!designInspector!.smokeLayoutState().attached) {
              const observation = await smokeWindow.webContents.executeJavaScript(`(() => ({ rect: document.querySelector('.design-inspection-viewport')?.getBoundingClientRect().toJSON(), window: [innerWidth, innerHeight], scrollTop: document.querySelector('.view-area')?.scrollTop, hidden: document.querySelector('.design-inspection-tools')?.hasAttribute('hidden') }))()`);
              throw new Error('Geladene native Design-Vorschau wurde vor dem Fokuswechsel nicht eingeblendet: ' + JSON.stringify({ observation, native: designInspector!.smokeLayoutState() }));
            }
            await smokeWindow.webContents.executeJavaScript(`(async () => {
              document.querySelector('[data-design-view="overview"]')?.click();
              for (let attempt = 0; attempt < 100 && !document.querySelector('[data-design-view="draft"]')?.offsetWidth; attempt++) await new Promise(resolve => setTimeout(resolve, 50));
              const draftTab = document.querySelector('[data-design-view="draft"]');
              if (!(draftTab instanceof HTMLButtonElement)) throw new Error('Entwurfs-Tab fehlt vor dem Fokuswechsel.');
              draftTab.click();
              for (let attempt = 0; attempt < 100 && document.querySelector('.design-workspace-draft[hidden]'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              if (document.querySelector('.design-workspace-draft[hidden]')) throw new Error('Wireframe blieb vor dem Fokuswechsel verborgen.');
              const liveFocus = document.querySelector('.task-wireframe-focus-toggle');
              for (let attempt = 0; attempt < 100 && liveFocus?.disabled; attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              if (!(liveFocus instanceof HTMLButtonElement) || liveFocus.disabled) throw new Error('Arbeitsmodus blieb bei geladener Live-Vorschau gesperrt.');
              liveFocus.focus(); liveFocus.click();
              for (let attempt = 0; attempt < 100 && !document.querySelector('.design-inspection-tools[hidden]'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              for (let attempt = 0; attempt < 100 && !(document.activeElement instanceof HTMLButtonElement && document.activeElement.matches('.task-wireframe-focus-toggle[aria-pressed="true"]')); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              if (!(await window.studio.designInspectionState()).ready || !document.querySelector('.design-inspection.wireframe-focus') || !(document.activeElement instanceof HTMLButtonElement && document.activeElement.matches('.task-wireframe-focus-toggle[aria-pressed="true"]'))) throw new Error('Fokusmodus schloss die Live-Vorschau oder verlor den Rückweg: ' + JSON.stringify({ ready: (await window.studio.designInspectionState()).ready, focusMode: Boolean(document.querySelector('.design-inspection.wireframe-focus')), focused: document.activeElement?.outerHTML?.slice(0, 200), toggleConnected: liveFocus.isConnected, hidden: Boolean(document.querySelector('.design-inspection-tools[hidden]')) }));
              await new Promise((resolve) => setTimeout(resolve, 100));
              return true;
            })()`);
            if (designInspector!.smokeLayoutState().attached) throw new Error('Native Live-Vorschau verdeckt die Wireframe-Arbeitsfläche im Fokusmodus.');
            await smokeWindow.webContents.executeJavaScript(`(async () => {
              const liveFocus = document.querySelector('.task-wireframe-focus-toggle');
              if (!(liveFocus instanceof HTMLButtonElement)) throw new Error('Arbeitsmodus-Rückweg fehlt.');
              liveFocus.click();
              for (let attempt = 0; attempt < 100 && document.querySelector('.design-inspection.wireframe-focus'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              if (document.querySelector('.design-workspace-draft[hidden]')) throw new Error('Entwurf wurde beim Verkleinern verborgen.');
              const previewMode = [...document.querySelectorAll('.design-workspace-modes button')].find((button) => button.textContent?.includes('Laufende App prüfen'));
              if (!(previewMode instanceof HTMLButtonElement)) throw new Error('Live-Vorschau-Tab fehlt nach dem Fokusmodus.');
              previewMode.click();
              for (let attempt = 0; attempt < 100 && document.querySelector('.design-inspection-tools[hidden]'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              if (!(await window.studio.designInspectionState()).ready || !document.querySelector('.design-inspection-toolbar')) throw new Error('Live-Vorschau wurde beim Rückweg nicht erhalten.');
              document.querySelector('.design-inspection-viewport')?.scrollIntoView({ block: 'center' });
              await new Promise((resolve) => setTimeout(resolve, 150));
              const restoredRect = document.querySelector('.design-inspection-viewport')?.getBoundingClientRect();
              if (!restoredRect) throw new Error('Zurückgekehrte Design-Vorschau fehlt.');
              await window.studio.designInspectionSetBounds({ x: restoredRect.x, y: restoredRect.y, width: restoredRect.width, height: restoredRect.height });
              return true;
            })()`);
            if (!designInspector!.smokeLayoutState().attached) throw new Error('Native Live-Vorschau wurde nach dem Fokusmodus nicht wieder eingeblendet: ' + JSON.stringify(designInspector!.smokeLayoutState()));
            await smokeWindow.webContents.executeJavaScript(`(async () => {
              const pick = [...document.querySelectorAll('.design-inspection-toolbar button')].find((item) => item.textContent?.includes('Element auswählen'));
              for (let attempt = 0; attempt < 100 && pick?.disabled; attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              if (!pick || pick.disabled) throw new Error('Design-Auswahl blieb gesperrt.');
              pick.click();
              for (let attempt = 0; attempt < 100 && !(await window.studio.designInspectionState()).armed; attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              if (!(await window.studio.designInspectionState()).armed) throw new Error('Design-Auswahl wurde nicht aktiviert: ' + JSON.stringify({ state: await window.studio.designInspectionState(), rect: document.querySelector('.design-inspection-viewport')?.getBoundingClientRect().toJSON(), error: document.querySelector('.design-inspection .inline-error')?.textContent }));
              return true;
            })()`);
            const wireframeContext = approvedCardWireframeContext(smokeStore, { projectId: smokeProject.id, cardId: smokeCard.id });
            if (!wireframeContext.includes('Geprüfter Entwurf') || !wireframeContext.includes('"fontSize":20') || !wireframeContext.includes('"lineDirection":"rising"') || !wireframeContext.includes('"kind":"ellipse"')) throw new Error('Freigegebener Wireframe-Kontext mit Gestaltung und Formen fehlt für den nächsten Agentenstart.');
            await smokeWindow.webContents.executeJavaScript(`(async () => {
              document.querySelector('[data-design-view="overview"]')?.click();
              for (let attempt = 0; attempt < 100 && !document.querySelector('[data-design-view="draft"]')?.offsetWidth; attempt++) await new Promise(resolve => setTimeout(resolve, 50));
              const draftTab = document.querySelector('[data-design-view="draft"]');
              if (!(draftTab instanceof HTMLButtonElement)) throw new Error('Entwurfs-Tab fehlt für die Interaktionsprüfung.');
              draftTab.click();
              for (let attempt = 0; attempt < 100 && document.querySelector('.design-workspace-draft[hidden]'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              if (document.querySelector('.design-workspace-draft[hidden]')) throw new Error('Interaktionsentwurf blieb während der Prüfung verborgen.');
              const editor = document.querySelector('.task-wireframe');
              const add = [...(editor?.querySelectorAll('.wireframe-interaction button') ?? [])].find((item) => item.textContent?.includes('Klick → Fläche anlegen'));
              if (!(add instanceof HTMLButtonElement) || add.disabled) throw new Error('Interaktionseditor fehlt oder hat keine gültigen Ziele.');
              add.click();
              for (let attempt = 0; attempt < 100 && !editor?.querySelector('.wireframe-interaction-preview'); attempt++) await new Promise((resolve) => setTimeout(resolve, 30));
              const preview = editor?.querySelector('.wireframe-interaction-preview');
              const trigger = preview?.querySelector('button');
              const panel = preview?.querySelector('.wireframe-interaction-panel');
              if (!(trigger instanceof HTMLButtonElement) || !(panel instanceof HTMLElement)) throw new Error('Interaktionsvorschau fehlt.');
              if (!trigger.checkVisibility({ visibilityProperty: true })) throw new Error('Interaktionsknopf ist nicht sichtbar.');
              trigger.focus();
              if (document.activeElement !== trigger) throw new Error('Interaktionsknopf ist nicht fokussierbar.');
              trigger.click();
              for (let attempt = 0; attempt < 100 && (!panel.classList.contains('is-open') || document.activeElement !== panel); attempt++) await new Promise((resolve) => setTimeout(resolve, 30));
              if (!panel.isConnected) throw new Error('Interaktionsvorschau wurde beim Öffnen ersetzt.');
              if (!panel.classList.contains('is-open')) throw new Error('Klick öffnete die Vorschau nicht.');
              if (document.activeElement !== panel) throw new Error('Geöffnete Vorschau hat den Tastaturfokus verloren.');
              panel.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
              for (let attempt = 0; attempt < 100 && (panel.classList.contains('is-open') || document.activeElement !== trigger); attempt++) await new Promise((resolve) => setTimeout(resolve, 30));
              if (panel.classList.contains('is-open') || document.activeElement !== trigger) throw new Error('Escape schloss die Fläche nicht mit Fokusrückgabe.');
              const reduced = editor?.querySelector('.wireframe-interaction-reduced input');
              if (!(reduced instanceof HTMLInputElement)) throw new Error('Reduzierte Bewegung fehlt.');
              reduced.click();
              for (let attempt = 0; attempt < 100 && preview.style.getPropertyValue('--interaction-duration') !== '0ms'; attempt++) await new Promise((resolve) => setTimeout(resolve, 30));
              if (preview.style.getPropertyValue('--interaction-duration') !== '0ms') throw new Error('Reduzierte Vorschau hat keine 0-ms-Dauer.');
              const addMidpoint = [...(editor?.querySelectorAll('.wireframe-interaction button') ?? [])].find((item) => item.textContent?.includes('Zwischenpunkt hinzufügen'));
              if (!(addMidpoint instanceof HTMLButtonElement)) throw new Error('Bearbeitbarer Zwischenpunkt fehlt.');
              addMidpoint.click();
              for (let attempt = 0; attempt < 100 && !panel.classList.contains('has-midpoint'); attempt++) await new Promise((resolve) => setTimeout(resolve, 30));
              if (!panel.classList.contains('at-50') || !editor?.querySelector('.wireframe-interaction-timeline-legend')?.textContent?.includes('120 ms')) throw new Error('Zwischenpunkt erschien nicht auf der Zeitspur.');
              const midpointSelect = editor?.querySelector('select[aria-label="Zwischenpunkt Zeitpunkt"]');
              const setSelect = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')?.set;
              if (!(midpointSelect instanceof HTMLSelectElement) || !setSelect) throw new Error('Zwischenpunkt-Zeitwahl fehlt.');
              setSelect.call(midpointSelect, '75'); midpointSelect.dispatchEvent(new Event('change', { bubbles: true }));
              for (let attempt = 0; attempt < 100 && !panel.classList.contains('at-75'); attempt++) await new Promise((resolve) => setTimeout(resolve, 30));
              if (!panel.classList.contains('at-75') || !editor?.querySelector('.wireframe-interaction-timeline-legend')?.textContent?.includes('180 ms')) throw new Error('Zwischenpunkt-Zeit wurde nicht übernommen.');
              reduced.click();
              for (let attempt = 0; attempt < 100 && preview.style.getPropertyValue('--interaction-duration') !== '240ms'; attempt++) await new Promise((resolve) => setTimeout(resolve, 30));
              trigger.click();
              for (let attempt = 0; attempt < 100 && !panel.classList.contains('is-open'); attempt++) await new Promise((resolve) => setTimeout(resolve, 30));
              if (!getComputedStyle(panel).animationName.includes('wireframe-enter-three-quarter')) throw new Error('Zwischenpunkt wird nicht animiert.');
              panel.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
              for (let attempt = 0; attempt < 100 && panel.classList.contains('is-open'); attempt++) await new Promise((resolve) => setTimeout(resolve, 30));
              if ((await window.studio.cardWireframe({ projectId: ${JSON.stringify(smokeProject.id)}, cardId: ${JSON.stringify(smokeCard.id)} }))?.interaction) throw new Error('Interaktion wurde ohne Speichern persistiert.');
              const save = [...(editor?.querySelectorAll('.task-wireframe-actions button') ?? [])].find((item) => item.textContent?.includes('Entwurf speichern'));
              if (!(save instanceof HTMLButtonElement) || save.disabled) throw new Error('Interaktion konnte nicht gespeichert werden.');
              save.click();
              for (let attempt = 0; attempt < 100 && (await window.studio.cardWireframe({ projectId: ${JSON.stringify(smokeProject.id)}, cardId: ${JSON.stringify(smokeCard.id)} }))?.revision !== 2; attempt++) await new Promise((resolve) => setTimeout(resolve, 30));
              const stored = await window.studio.cardWireframe({ projectId: ${JSON.stringify(smokeProject.id)}, cardId: ${JSON.stringify(smokeCard.id)} });
              if (stored?.revision !== 2 || stored.approvedRevision !== null || stored.interaction?.durationMs !== 240 || stored.interaction?.midpoint?.atPercent !== 75) throw new Error('Interaktion wurde nicht als neue unfreigegebene Revision gespeichert.');
              return true;
            })()`);
            if (approvedCardWireframeContext(smokeStore, { projectId: smokeProject.id, cardId: smokeCard.id })) throw new Error('Interaktionsänderung gab sich vorzeitig an Agenten weiter.');
            await smokeWindow.webContents.executeJavaScript(`(async () => {
              const editor = document.querySelector('.task-wireframe');
              const approve = [...(editor?.querySelectorAll('.task-wireframe-actions button') ?? [])].find((item) => item.textContent?.includes('Für Agenten freigeben'));
              for (let attempt = 0; attempt < 100 && approve?.disabled; attempt++) await new Promise((resolve) => setTimeout(resolve, 30));
              if (!(approve instanceof HTMLButtonElement) || approve.disabled) throw new Error('Interaktionsrevision konnte nicht freigegeben werden.');
              approve.click();
              for (let attempt = 0; attempt < 100 && (await window.studio.cardWireframe({ projectId: ${JSON.stringify(smokeProject.id)}, cardId: ${JSON.stringify(smokeCard.id)} }))?.approvedRevision !== 2; attempt++) await new Promise((resolve) => setTimeout(resolve, 30));
              const reload = editor?.querySelector('button[aria-label="Gespeicherten Entwurf neu laden"]');
              if (!(reload instanceof HTMLButtonElement)) throw new Error('Interaktion kann nicht neu geladen werden.');
              reload.click();
              for (let attempt = 0; attempt < 100 && !editor?.querySelector('.wireframe-interaction-fields'); attempt++) await new Promise((resolve) => setTimeout(resolve, 30));
              if (!editor?.querySelector('.wireframe-interaction-fields')) throw new Error('Interaktion erschien nach Neuladen nicht.');
              return true;
            })()`);
            if (!approvedCardWireframeContext(smokeStore, { projectId: smokeProject.id, cardId: smokeCard.id }).includes('"midpoint":{"atPercent":75')) throw new Error('Freigegebener Zwischenpunkt fehlt im Agentenkontext.');
            await smokeWindow.webContents.executeJavaScript(`(async () => {
              for (let attempt = 0; attempt < 100 && !document.querySelector('.task-wireframe select[aria-label="Interaktion Auslösung"]'); attempt++) await new Promise((resolve) => setTimeout(resolve, 30));
              const editor = document.querySelector('.task-wireframe');
              const mode = editor?.querySelector('select[aria-label="Interaktion Auslösung"]');
              const preview = editor?.querySelector('.wireframe-interaction-preview');
              const trigger = preview?.querySelector('button');
              const panel = preview?.querySelector('.wireframe-interaction-panel');
              const setSelect = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')?.set;
              if (!(mode instanceof HTMLSelectElement) || !(preview instanceof HTMLElement) || !(trigger instanceof HTMLButtonElement) || !(panel instanceof HTMLElement) || !setSelect) throw new Error('Interaktions-Auswahl oder Vorschau fehlt.');
              setSelect.call(mode, 'hover'); mode.dispatchEvent(new Event('change', { bubbles: true }));
              for (let attempt = 0; attempt < 100 && (editor?.querySelector('select[aria-label="Interaktion Auslösung"]')?.value !== 'hover' || !editor?.querySelector('.wireframe-interaction-track-label')?.textContent?.includes('Zeigerkontakt')); attempt++) await new Promise((resolve) => setTimeout(resolve, 30));
              if (editor?.querySelector('select[aria-label="Interaktion Auslösung"]')?.value !== 'hover' || !editor?.querySelector('.wireframe-interaction-track-label')?.textContent?.includes('Zeigerkontakt')) throw new Error('Hover-Modus wurde nicht übernommen.');
              trigger.dispatchEvent(new PointerEvent('pointerover', { bubbles: true, pointerType: 'mouse' }));
              for (let attempt = 0; attempt < 100 && (!panel.classList.contains('is-open') || document.activeElement !== panel); attempt++) await new Promise((resolve) => setTimeout(resolve, 30));
              if (!panel.classList.contains('is-open') || document.activeElement !== panel) throw new Error('Zeigerkontakt öffnete die Fläche nicht mit Panel-Fokus.');
              preview.dispatchEvent(new PointerEvent('pointerout', { bubbles: true, pointerType: 'mouse', relatedTarget: document.body }));
              for (let attempt = 0; attempt < 100 && (panel.classList.contains('is-open') || document.activeElement !== trigger); attempt++) await new Promise((resolve) => setTimeout(resolve, 30));
              if (panel.classList.contains('is-open') || document.activeElement !== trigger) throw new Error('Verlassen der Hover-Vorschau schloss die Fläche nicht mit Fokusrückgabe.');
              setSelect.call(mode, 'focus'); mode.dispatchEvent(new Event('change', { bubbles: true }));
              for (let attempt = 0; attempt < 100 && (editor?.querySelector('select[aria-label="Interaktion Auslösung"]')?.value !== 'focus' || !editor?.querySelector('.wireframe-interaction-track-label')?.textContent?.includes('Fokus')); attempt++) await new Promise((resolve) => setTimeout(resolve, 30));
              if (editor?.querySelector('select[aria-label="Interaktion Auslösung"]')?.value !== 'focus' || !editor?.querySelector('.wireframe-interaction-track-label')?.textContent?.includes('Fokus')) throw new Error('Fokus-Modus wurde nicht übernommen.');
              const outside = mode;
              outside.focus(); trigger.focus();
              // Hidden Electron smoke windows can update activeElement without firing focusin.
              // Deliver the browser event that React uses for the focus trigger.
              trigger.dispatchEvent(new FocusEvent('focusin', { bubbles: true, relatedTarget: outside }));
              for (let attempt = 0; attempt < 100 && (!panel.classList.contains('is-open') || document.activeElement !== panel); attempt++) await new Promise((resolve) => setTimeout(resolve, 30));
              if (!panel.classList.contains('is-open') || document.activeElement !== panel) throw new Error('Tastaturfokus öffnete die Fläche nicht: ' + JSON.stringify({ mode: mode.value, track: editor?.querySelector('.wireframe-interaction-track-label')?.textContent, active: document.activeElement?.outerHTML.slice(0, 230), panelOpen: panel.classList.contains('is-open') }));
              outside.focus();
              panel.dispatchEvent(new FocusEvent('focusout', { bubbles: true, relatedTarget: outside }));
              for (let attempt = 0; attempt < 100 && panel.classList.contains('is-open'); attempt++) await new Promise((resolve) => setTimeout(resolve, 30));
              if (panel.classList.contains('is-open') || document.activeElement !== outside) throw new Error('Tab aus der Fokus-Vorschau erzeugte eine Fokusfalle.');
              trigger.focus(); trigger.dispatchEvent(new FocusEvent('focusin', { bubbles: true, relatedTarget: outside }));
              for (let attempt = 0; attempt < 100 && document.activeElement !== panel; attempt++) await new Promise((resolve) => setTimeout(resolve, 30));
              panel.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
              for (let attempt = 0; attempt < 100 && (panel.classList.contains('is-open') || document.activeElement !== trigger); attempt++) await new Promise((resolve) => setTimeout(resolve, 30));
              if (panel.classList.contains('is-open') || document.activeElement !== trigger) throw new Error('Escape gab Fokus nicht zurück oder öffnete die Fläche erneut.');
              trigger.dispatchEvent(new FocusEvent('focusin', { bubbles: true, relatedTarget: panel }));
              await new Promise((resolve) => setTimeout(resolve, 100));
              if (panel.classList.contains('is-open')) throw new Error('Fokus-Auslöser öffnete nach Escape sofort wieder.');
              const stored = await window.studio.cardWireframe({ projectId: ${JSON.stringify(smokeProject.id)}, cardId: ${JSON.stringify(smokeCard.id)} });
              if (stored?.revision !== 2 || stored.interaction?.trigger !== 'click') throw new Error('Trigger-Wechsel überschrieb die freigegebene Click-Fassung vor dem Speichern.');
              return true;
            })()`);
            await smokeWindow.webContents.executeJavaScript(`(async () => {
              const previewTab = [...document.querySelectorAll('.design-workspace-modes button')].find((button) => button.textContent?.includes('Laufende App prüfen'));
              if (!(previewTab instanceof HTMLButtonElement)) throw new Error('Live-Vorschau-Tab fehlt nach der Interaktionsbearbeitung.');
              previewTab.click();
              for (let attempt = 0; attempt < 100 && document.querySelector('.design-inspection-tools[hidden]'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              if (document.querySelector('.design-inspection-tools[hidden]')) throw new Error('Live-Vorschau blieb für die Design-Auswahl verborgen.');
              return true;
            })()`);
            await designInspector!.smokeClick('#design-smoke-target');
            let saved = false;
            for (let attempt = 0; attempt < 100; attempt++) {
              const items = designSelections(smokeStore, smokeProject.id);
              if (items[0]?.selector.includes('#design-smoke-target') && items[0]?.styles.color && items[0]?.tokens.some((token) => token.name === '--smoke-ink')) { saved = true; break; }
              await new Promise((resolve) => setTimeout(resolve, 50));
            }
            if (!saved) throw new Error('Design-Klick speicherte Selektor, berechneten Stil oder CSS-Variable nicht.');
            smokePhase = 'PREVIEW';
            const visible = await smokeWindow.webContents.executeJavaScript(`(async () => {
              for (let attempt = 0; attempt < 100 && !document.querySelector('.design-inspection-evidence')?.textContent?.includes('#design-smoke-target'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              return document.querySelector('.design-inspection-evidence')?.textContent?.includes('#design-smoke-target') && document.querySelector('.design-inspection-evidence')?.textContent?.includes('rgb(');
            })()`);
            if (!visible) throw new Error('Design-Auswahl erschien nicht sichtbar in der App.');
            await smokeWindow.webContents.executeJavaScript(`(async () => {
              const evidence = document.querySelector('.design-inspection-evidence li');
              const entry = evidence?.querySelector('.design-voice-entry button');
              if (!entry || entry.disabled) throw new Error('Design-Wunsch ist nicht bedienbar.');
              const before = (await window.studio.snapshot(${JSON.stringify(smokeProject.id)})).cards.length;
              const beforeSessions = (await window.studio.snapshot(${JSON.stringify(smokeProject.id)})).sessions.map((item) => item.id).sort();
              entry.click();
              for (let attempt = 0; attempt < 100 && !evidence?.querySelector('.design-voice-task'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              let form = evidence?.querySelector('.design-voice-task');
              if (!form?.textContent?.includes('Wunsch aufnehmen') || !form.textContent.includes('Quelle: http://127.0.0.1:')) throw new Error('Design-Entwurf zeigt Aufnahme oder Quelle nicht.');
              [...form.querySelectorAll('button')].find((item) => item.textContent?.includes('Verwerfen'))?.click();
              for (let attempt = 0; attempt < 100 && evidence?.querySelector('.design-voice-task'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              if (evidence?.querySelector('.design-voice-task') || (await window.studio.snapshot(${JSON.stringify(smokeProject.id)})).cards.length !== before) throw new Error('Verworfener Design-Entwurf speicherte eine Karte.');
              entry.click();
              for (let attempt = 0; attempt < 100 && !evidence?.querySelector('.design-voice-task'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              form = evidence?.querySelector('.design-voice-task');
              const save = form?.querySelector('button[type="submit"]');
              if (!save?.disabled || (await window.studio.snapshot(${JSON.stringify(smokeProject.id)})).cards.length !== before) throw new Error('Design-Wunsch wurde vor Bestätigung gespeichert.');
              const textarea = form.querySelector('textarea');
              const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set;
              if (!textarea || !setter) throw new Error('Design-Transkript ist nicht editierbar.');
              setter.call(textarea, 'Make the selected button easier to see.');
              textarea.dispatchEvent(new Event('input', { bubbles: true }));
              for (let attempt = 0; attempt < 100 && save.disabled; attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              if (save.disabled) throw new Error('Design-Wunsch blieb nach editierbarem Text gesperrt.');
              form.requestSubmit();
              for (let attempt = 0; attempt < 100 && !form.textContent?.includes('Karte mit diesem Design-Beleg gespeichert'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              if (!form.textContent?.includes('Karte mit diesem Design-Beleg gespeichert')) throw new Error('Design-Karte wurde nicht sichtbar bestätigt: ' + form.textContent);
              const snapshot = await window.studio.snapshot(${JSON.stringify(smokeProject.id)});
              const card = snapshot.cards.find((item) => item.description === 'Make the selected button easier to see.');
              if (!card || snapshot.cards.length !== before + 1 || JSON.stringify(snapshot.sessions.map((item) => item.id).sort()) !== JSON.stringify(beforeSessions)) throw new Error('Design-Karte fehlte oder startete einen Agenten.');
              const refs = await window.studio.cardContextReferences(card.id);
              if (refs.length !== 1 || refs[0].kind !== 'design' || !refs[0].available) throw new Error('Design-Karte hat keinen überprüften Beleg.');
              return true;
            })()`);
            await smokeWindow.webContents.executeJavaScript(`(async () => {
              const evidence = document.querySelector('.design-inspection-evidence li');
              const check = [...(evidence?.querySelectorAll('button') ?? [])].find((item) => item.textContent?.includes('Kontrast und Zielgröße prüfen'));
              if (!check || check.disabled) throw new Error('Die freiwillige Elementprüfung ist nicht bedienbar.');
              check.click();
              for (let attempt = 0; attempt < 100 && !evidence?.querySelector('.design-a11y-result') && !evidence?.querySelector('.inline-error'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              const report = evidence?.querySelector('.design-a11y-result');
              if (!report?.textContent?.includes('Textkontrast') || !report.textContent.includes('Interaktives Ziel') || !report.textContent.includes('CSS-px') || !report.textContent.includes('4,5:1')) throw new Error('Live-Elementmessung fehlt: ' + (evidence?.textContent ?? '').slice(-600));
              return true;
            })()`);
            if (designSelections(smokeStore, smokeProject.id).length !== 2) throw new Error('Die lesende Elementprüfung veränderte gespeicherte Belege.');
            await smokeWindow.webContents.executeJavaScript(`(async () => {
              document.querySelector('.design-inspection-selector summary')?.click();
              const field = document.querySelector('.design-inspection-selector input');
              const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
              if (!field || !setter) throw new Error('CSS-Selektor-Eingabe fehlt.');
              setter.call(field, '#design-smoke-target');
              field.dispatchEvent(new Event('input', { bubbles: true }));
              const button = document.querySelector('.design-inspection-selector button');
              for (let attempt = 0; attempt < 100 && button?.disabled; attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              if (!button || button.disabled) throw new Error('Tastatur-Auswahl blieb gesperrt.');
              button.click();
              return true;
            })()`);
            for (let attempt = 0; attempt < 100 && designSelections(smokeStore, smokeProject.id).length < 3; attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
            if (designSelections(smokeStore, smokeProject.id).length !== 3) throw new Error('CSS-Selektor-Auswahl speicherte keinen weiteren Beleg.');
            await smokeWindow.webContents.executeJavaScript(`(async () => {
              document.querySelector('.theme-tokens-head button')?.click();
              for (let attempt = 0; attempt < 100 && !document.querySelector('.theme-tokens-list button:last-child'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              const item = [...document.querySelectorAll('.theme-tokens-list li')].find((node) => node.textContent?.includes('--smoke-ink'));
              if (!item) throw new Error('Versionierter Smoke-Token fehlt im sichtbaren Design-Panel.');
              [...item.querySelectorAll('button')].find((button) => button.textContent?.includes('Testen'))?.click();
              for (let attempt = 0; attempt < 100 && !document.querySelector('.theme-tokens-preview input'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              const field = document.querySelector('.theme-tokens-preview input');
              const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
              if (!field || !setter) throw new Error('Theme-Playground-Eingabe fehlt.');
              setter.call(field, '#aabbcc');
              field.dispatchEvent(new Event('input', { bubbles: true }));
              for (let attempt = 0; attempt < 100 && document.querySelector('.theme-tokens-preview button[type="submit"]')?.disabled; attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              document.querySelector('.theme-tokens-preview button[type="submit"]')?.click();
              for (let attempt = 0; attempt < 100 && !(await window.studio.designInspectionState()).themePreview; attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              if ((await window.studio.designInspectionState()).themePreview?.value !== '#aabbcc') throw new Error('Theme-Vorschau wurde nicht angewendet: ' + document.querySelector('.theme-tokens-preview')?.textContent);
              return true;
            })()`);
            const changedTheme = await designInspector!.smokeThemeValue('#design-smoke-target', '--smoke-ink');
            if (changedTheme.inline !== '#aabbcc' || changedTheme.computed !== 'rgb(170, 187, 204)') throw new Error('Theme-Vorschau änderte den berechneten Stil nicht: ' + JSON.stringify(changedTheme));
            await smokeWindow.webContents.executeJavaScript(`(async () => {
              [...document.querySelectorAll('.theme-tokens-preview button')].find((button) => button.textContent?.includes('Zurücksetzen'))?.click();
              for (let attempt = 0; attempt < 100 && (await window.studio.designInspectionState()).themePreview; attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              if ((await window.studio.designInspectionState()).themePreview) throw new Error('Theme-Vorschau blieb nach Zurücksetzen aktiv.');
              return true;
            })()`);
            const resetTheme = await designInspector!.smokeThemeValue('#design-smoke-target', '--smoke-ink');
            if (resetTheme.inline || resetTheme.computed !== 'rgb(36, 59, 50)') throw new Error('Theme-Vorschau wurde nicht rückgängig gemacht: ' + JSON.stringify(resetTheme));
            await smokeWindow.webContents.executeJavaScript(`(async () => {
              const panel = document.querySelector('.design-state-routes');
              const projectId = ${JSON.stringify(smokeProject.id)};
              const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
              if (!panel || !setter) throw new Error('Design-Zustandsrouten fehlen.');
              for (let attempt = 0; attempt < 100 && !panel.querySelector('form input'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              const field = panel.querySelector('form input');
              const save = [...panel.querySelectorAll('form button')].find((item) => item.textContent?.includes('Route speichern'));
              if (!field || !save) throw new Error('Design-Zustandsroute ist nicht editierbar.');
              setter.call(field, ${JSON.stringify(qaUrl)}); field.dispatchEvent(new Event('input', { bubbles: true }));
              for (let attempt = 0; attempt < 100 && save.disabled; attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              if (save.disabled) throw new Error('Normal-Route blieb unbestätigbar.');
              save.click();
              for (let attempt = 0; attempt < 100 && !(await window.studio.designStateRoutes(projectId)).some((item) => item.kind === 'normal'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              if (!(await window.studio.designStateRoutes(projectId)).some((item) => item.kind === 'normal')) throw new Error('Normal-Route wurde nicht gespeichert.');
              const empty = [...panel.querySelectorAll('.design-state-routes-tabs button')].find((item) => item.textContent?.includes('Empty'));
              if (!empty) throw new Error('Empty-Auswahl fehlt.');
              empty.click();
              for (let attempt = 0; attempt < 100 && !panel.querySelector('form label')?.textContent?.includes('Empty'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              const emptyUrl = ${JSON.stringify(qaUrl + '?state=empty')};
              setter.call(field, emptyUrl); field.dispatchEvent(new Event('input', { bubbles: true }));
              for (let attempt = 0; attempt < 100 && save.disabled; attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              if (save.disabled) throw new Error('Empty-Route blieb unbestätigbar.');
              save.click();
              for (let attempt = 0; attempt < 100 && !(await window.studio.designStateRoutes(projectId)).some((item) => item.kind === 'empty'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              const routes = await window.studio.designStateRoutes(projectId);
              if (routes.length !== 2 || routes.find((item) => item.kind === 'empty')?.url !== emptyUrl) throw new Error('Designzustände wurden nicht getrennt gespeichert.');
              const open = [...panel.querySelectorAll('form button')].find((item) => item.textContent?.includes('Gespeicherte Route öffnen'));
              for (let attempt = 0; attempt < 100 && open?.disabled; attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              if (!open || open.disabled) throw new Error('Gespeicherte Empty-Route blieb unöffnbar.');
              open.click();
              for (let attempt = 0; attempt < 100 && !panel.textContent?.includes('Empty geöffnet'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              if (!panel.textContent?.includes('Empty geöffnet') || document.querySelector('.design-inspection-toolbar input')?.value !== emptyUrl) throw new Error('Gespeicherte Empty-Route wurde nicht sichtbar geöffnet: ' + JSON.stringify({ notice: panel.textContent?.slice(-500), toolbarUrl: document.querySelector('.design-inspection-toolbar input')?.value, expected: emptyUrl, preview: document.querySelector('.design-inspection-state')?.textContent }));
              return true;
            })()`);
            if (stateRouteHits !== 1) throw new Error('Empty-Route wurde nicht genau einmal vom lokalen Server geladen: ' + stateRouteHits);
            await smokeWindow.webContents.executeJavaScript(`(async () => {
              const canvas = document.querySelector('.design-viewport-canvas');
              const button = [...(canvas?.querySelectorAll('button') ?? [])].find((item) => item.textContent?.includes('Größen aufnehmen'));
              if (!canvas || !button || button.disabled || canvas.querySelector('img')) throw new Error('Design-Größenaufnahme ist nicht ausdrücklich startbar.');
              button.click();
              for (let attempt = 0; attempt < 800 && canvas.querySelectorAll('img').length !== 3 && !canvas.querySelector('.inline-error'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              const images = [...canvas.querySelectorAll('img')];
              if (images.length !== 3 || !canvas.textContent?.includes('1280 × 800 px') || !canvas.textContent?.includes('768 × 1024 px') || !canvas.textContent?.includes('390 × 844 px') || !canvas.textContent?.includes(${JSON.stringify(qaUrl)})) throw new Error('Drei Design-Größen fehlen: ' + canvas.textContent?.slice(0, 800));
              await Promise.all(images.map((image) => image.decode()));
              if (!images.every((image) => image.naturalWidth > 0)) throw new Error('Design-Aufnahmen sind keine lesbaren Bilder.');
              [...canvas.querySelectorAll('button')].find((item) => item.textContent?.includes('Aufnahmen schließen'))?.click();
              for (let attempt = 0; attempt < 100 && canvas.querySelector('img'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              if (canvas.querySelector('img') || document.activeElement !== button) throw new Error('Design-Aufnahmen blieben nach Schließen sichtbar oder der Fokus ging verloren.');
              return true;
            })()`);
            if (readFileSync(join(smokeDataDirectory!, 'src', 'theme.css'), 'utf8') !== ':root { --smoke-ink: #243b32; }\n' || designSelections(smokeStore, smokeProject.id).length !== 3) throw new Error('Theme-Vorschau änderte Quelldatei oder gespeicherte Auswahl.');
            await smokeWindow.webContents.executeJavaScript(`(async () => {
              document.querySelector('.theme-tokens-preview button[type="submit"]')?.click();
              for (let attempt = 0; attempt < 100 && (await window.studio.designInspectionState()).themePreview?.value !== '#aabbcc'; attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              let reviewButton;
              for (let attempt = 0; attempt < 100; attempt++) {
                reviewButton = [...document.querySelectorAll('.theme-tokens-preview button')].find((button) => button.textContent?.includes('Dateiänderung prüfen'));
                if (reviewButton instanceof HTMLButtonElement && !reviewButton.disabled) break;
                await new Promise((resolve) => setTimeout(resolve, 50));
              }
              if (!(reviewButton instanceof HTMLButtonElement) || reviewButton.disabled) throw new Error('CSS-Diff-Aktion blieb nicht bereit: ' + document.querySelector('.theme-tokens .inline-error')?.textContent);
              reviewButton.click();
              for (let attempt = 0; attempt < 100 && !document.querySelector('.theme-tokens-edit-review')?.textContent?.includes('--smoke-ink: #aabbcc'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              if (!document.querySelector('.theme-tokens-edit-review')?.textContent?.includes('--smoke-ink: #aabbcc')) throw new Error('CSS-Änderungsdiff fehlt: ' + document.querySelector('.theme-tokens .inline-error')?.textContent);
              return true;
            })()`);
            if (readFileSync(join(smokeDataDirectory!, 'src', 'theme.css'), 'utf8') !== ':root { --smoke-ink: #243b32; }\n') throw new Error('CSS-Datei wurde schon bei der Diff-Prüfung geschrieben.');
            await smokeWindow.webContents.executeJavaScript(`(async () => {
              [...document.querySelectorAll('.theme-tokens-edit-review button')].find((button) => button.textContent?.includes('In CSS übernehmen'))?.click();
              for (let attempt = 0; attempt < 100 && !document.querySelector('.theme-tokens-edit-result'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              if (!document.querySelector('.theme-tokens-edit-result')?.textContent?.includes('#aabbcc')) throw new Error('CSS-Übernahme wurde nicht sichtbar bestätigt: ' + document.querySelector('.theme-tokens .inline-error')?.textContent);
              for (let attempt = 0; attempt < 100 && document.querySelector('.theme-tokens-edit-result button')?.disabled; attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              document.querySelector('.theme-tokens-edit-result button')?.click();
              for (let attempt = 0; attempt < 100 && !document.querySelector('.theme-tokens-edit-review')?.textContent?.includes('#243b32'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              if (!document.querySelector('.theme-tokens-edit-review')?.textContent?.includes('#243b32')) throw new Error('Rücknahme-Diff fehlt: ' + document.querySelector('.theme-tokens .inline-error')?.textContent);
              return true;
            })()`);
            if (readFileSync(join(smokeDataDirectory!, 'src', 'theme.css'), 'utf8') !== ':root { --smoke-ink: #aabbcc; }\n') throw new Error('CSS-Datei wurde vor Rücknahmebestätigung verändert.');
            await smokeWindow.webContents.executeJavaScript(`(async () => {
              [...document.querySelectorAll('.theme-tokens-edit-review button')].find((button) => button.textContent?.includes('Rücknahme bestätigen'))?.click();
              for (let attempt = 0; attempt < 100 && document.querySelector('.theme-tokens-edit-result'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              if (document.querySelector('.theme-tokens-edit-result') || !document.querySelector('.theme-tokens')?.textContent?.includes('zurückgenommen')) throw new Error('Rücknahme wurde nicht sichtbar bestätigt: ' + document.querySelector('.theme-tokens .inline-error')?.textContent);
              return true;
            })()`);
            if (readFileSync(join(smokeDataDirectory!, 'src', 'theme.css'), 'utf8') !== ':root { --smoke-ink: #243b32; }\n') throw new Error('CSS-Rücknahme stellte die Quelldatei nicht wieder her.');
            await smokeWindow.webContents.executeJavaScript(`[...document.querySelectorAll('nav[aria-label="Hauptnavigation"] button')].find((item) => item.textContent?.trim() === 'Board')?.click()`);
            for (let attempt = 0; attempt < 100 && designInspector?.state().ready; attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
            if (designInspector?.state().ready) throw new Error('Design-Vorschau blieb nach Ansichtswechsel offen.');
            smokePhase = 'MEMORY';
            const previousContentSize = smokeWindow.getContentSize();
            smokeWindow.setMinimumSize(390, 650);
            smokeWindow.setContentSize(390, 800);
            await smokeWindow.webContents.executeJavaScript(`(async () => {
              const nav = [...document.querySelectorAll('nav[aria-label="Hauptnavigation"] button')].find((item) => item.textContent?.trim() === 'Design');
              if (!(nav instanceof HTMLButtonElement)) throw new Error('Design-Navigation für schmale Fokusansicht fehlt.');
              nav.click();
              for (let attempt = 0; attempt < 100 && !document.querySelector('.task-wireframe-focus-toggle'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              const focus = document.querySelector('.task-wireframe-focus-toggle');
              for (let attempt = 0; attempt < 100 && focus?.disabled; attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              if (!(focus instanceof HTMLButtonElement) || focus.disabled) throw new Error('Kartenentwurf war in der schmalen Ansicht nicht wieder erreichbar.');
              focus.click();
              for (let attempt = 0; attempt < 100 && !document.querySelector('.design-inspection.wireframe-focus'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              const surface = document.querySelector('.design-inspection.wireframe-focus');
              const canvas = surface?.querySelector('.task-wireframe-canvas-viewport');
              const properties = surface?.querySelector('.task-wireframe-properties');
              const overview = surface?.querySelector('.task-wireframe-overview');
              if (innerWidth !== 390 || !surface || !canvas || !properties || !overview || surface.scrollWidth > innerWidth + 1 || overview.getBoundingClientRect().right > innerWidth + 1 || canvas.getBoundingClientRect().right > innerWidth + 1 || properties.getBoundingClientRect().top < canvas.getBoundingClientRect().bottom) throw new Error('Fokusansicht oder Zeichenflächenüberblick überläuft bei 390 px oder stapelt den Inspector nicht unter die Zeichenfläche.');
              if (parseFloat(getComputedStyle(properties.querySelector('label')).fontSize) < 12) throw new Error('Inspector-Text ist in der Fokusansicht zu klein.');
              focus.click();
              for (let attempt = 0; attempt < 100 && document.querySelector('.design-inspection.wireframe-focus'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              if (!document.querySelector('.design-inspection-toolbar')) throw new Error('Design-Inspektion fehlt nach schmaler Fokusansicht.');
              return true;
            })()`);
            smokeWindow.setContentSize(previousContentSize[0]!, previousContentSize[1]!);
            smokeWindow.setMinimumSize(420, 650);
            await smokeWindow.webContents.executeJavaScript(`[...document.querySelectorAll('nav[aria-label="Hauptnavigation"] button')].find((item) => item.textContent?.trim() === 'Board')?.click()`);
            const milestonePath = join(smokeDataDirectory!, 'milestone-preview-project');
            mkdirSync(milestonePath);
            writeFileSync(join(milestonePath, 'README.md'), '# Synthetic milestone preview\n');
            mkdirSync(join(milestonePath, 'src'));
            writeFileSync(join(milestonePath, 'src', 'widget.ts'), 'export const milestoneWidget = 1;\n');
            execFileSync('git', ['init', '-q', milestonePath], { windowsHide: true });
            execFileSync('git', ['-C', milestonePath, 'add', 'README.md', 'src/widget.ts'], { windowsHide: true });
            execFileSync('git', ['-C', milestonePath, '-c', 'user.name=Branchloom Smoke', '-c', 'user.email=smoke@example.invalid', 'commit', '-qm', 'Synthetic preview milestone'], { windowsHide: true });
            const milestoneProjectId = await smokeWindow.webContents.executeJavaScript(`(async () => {
              const milestoneProject = await window.studio.createProject({ name: 'Meilenstein-Vorschau', path: ${JSON.stringify(milestonePath)} });
              const item = await window.studio.createMilestoneWithPreview({ projectId: milestoneProject.id, label: 'Synthetische Vorschau', url: ${JSON.stringify(`${qaUrl}?token=synthetic`)} });
              if (!item.previewAvailable || item.previewSource !== ${JSON.stringify(qaUrl)} || (await window.studio.listMilestones(milestoneProject.id))[0]?.id !== item.id) throw new Error('Screenshot wurde nicht am lokalen Git-Meilenstein gespeichert.');
              const image = await window.studio.milestonePreviewImage({ projectId: milestoneProject.id, milestoneId: item.id });
              if (!image.startsWith('data:image/png;base64,iVBORw0KGgo')) throw new Error('Gespeicherter Vorschau-PNG fehlt.');
              return milestoneProject.id;
            })()`);
            await new Promise<void>((resolve) => { smokeWindow.webContents.once('did-finish-load', () => resolve()); smokeWindow.webContents.reload(); });
            await smokeWindow.webContents.executeJavaScript(`(async () => {
              for (let attempt = 0; attempt < 100 && !document.querySelector('#project-select'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              const select = document.querySelector('#project-select');
              if (!(select instanceof HTMLSelectElement)) throw new Error('Projektauswahl fehlt.');
              const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')?.set;
              if (!setter) throw new Error('Projektauswahl kann nicht gesetzt werden.');
              setter.call(select, ${JSON.stringify(milestoneProjectId)}); select.dispatchEvent(new Event('change', { bubbles: true }));
              for (let attempt = 0; attempt < 100 && !document.querySelector('#project-select option:checked')?.textContent?.includes('Meilenstein-Vorschau'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              document.querySelector('.side-nav .nav-item[aria-label="Verlauf"]')?.click();
              for (let attempt = 0; attempt < 100 && !document.querySelector('[data-history-view="milestones"]'); attempt++) await new Promise(resolve => setTimeout(resolve, 50));
              document.querySelector('[data-history-view="milestones"]')?.click();
              for (let attempt = 0; attempt < 100 && !document.querySelector('.milestones-item'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              if (!document.querySelector('.milestones-item')?.textContent?.includes('Synthetische Vorschau')) throw new Error('Meilenstein fehlt in der Zeitmaschine.');
              const inputSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
              const label = document.querySelector('.milestones-create > label input');
              const url = document.querySelector('.milestones-preview-option input');
              if (!inputSetter || !(label instanceof HTMLInputElement) || !(url instanceof HTMLInputElement)) throw new Error('Optionale Vorschau-Eingaben fehlen.');
              inputSetter.call(label, 'Sichtbarer UI-Meilenstein'); label.dispatchEvent(new Event('input', { bubbles: true }));
              inputSetter.call(url, ${JSON.stringify(`${qaUrl}?token=synthetic`)}); url.dispatchEvent(new Event('input', { bubbles: true }));
              for (let attempt = 0; attempt < 100 && document.querySelector('.milestones-create button[type="submit"]')?.disabled; attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              document.querySelector('.milestones-create button[type="submit"]')?.click();
              let created;
              for (let attempt = 0; attempt < 300; attempt++) {
                created = [...document.querySelectorAll('.milestones-item')].find((button) => button.textContent?.includes('Sichtbarer UI-Meilenstein'));
                if (created?.textContent?.includes('Vorschau')) break;
                await new Promise((resolve) => setTimeout(resolve, 50));
              }
              if (!created?.textContent?.includes('Vorschau')) throw new Error('UI-Anlage mit lokalem Screenshot fehlgeschlagen: ' + JSON.stringify({
                feedback: document.querySelector('.milestones-feedback')?.textContent,
                items: [...document.querySelectorAll('.milestones-item')].map((item) => item.textContent?.slice(0, 200)),
              }));
              created.click();
              for (let attempt = 0; attempt < 100 && !document.querySelector('.milestones-comparison'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              const show = [...document.querySelectorAll('.milestones-preview-result button')].find((button) => button.textContent?.includes('Vorschau ansehen'));
              if (!(show instanceof HTMLButtonElement)) throw new Error('Vorschau-Knopf fehlt.');
              show.click();
              for (let attempt = 0; attempt < 100 && !document.querySelector('.milestones-preview-result img'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              if (!document.querySelector('.milestones-preview-result img')?.getAttribute('src')?.startsWith('data:image/png;base64,')) throw new Error('Screenshot ist in der Zeitmaschine nicht sichtbar.');
              const selectors = [...document.querySelectorAll('.milestones-image-compare-controls select')];
              if (selectors.length !== 2 || document.querySelector('.milestones-image-compare-grid img')) throw new Error('Bildvergleich lädt ohne bewusste Auswahl oder ist nicht verfügbar.');
              const options = [...selectors[0].options].filter((option) => option.value);
              if (options.length !== 2) throw new Error('Es werden nicht genau zwei synthetische Vorschauaufnahmen zur Wahl angeboten.');
              const selectSetter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')?.set;
              if (!selectSetter) throw new Error('Vergleichsauswahl kann nicht gesetzt werden.');
              selectSetter.call(selectors[0], options[1].value); selectors[0].dispatchEvent(new Event('change', { bubbles: true }));
              selectSetter.call(selectors[1], options[0].value); selectors[1].dispatchEvent(new Event('change', { bubbles: true }));
              const imageCompare = document.querySelector('.milestones-image-compare-controls button');
              for (let attempt = 0; attempt < 100 && imageCompare?.disabled; attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              if (!(imageCompare instanceof HTMLButtonElement) || imageCompare.disabled) throw new Error('Vergleichsknopf wurde nach Auswahl nicht aktiviert.');
              imageCompare.focus();
              if (document.activeElement !== imageCompare) throw new Error('Vergleichsknopf ist nicht per Tastatur fokussierbar.');
              imageCompare.click();
              for (let attempt = 0; attempt < 100 && document.querySelectorAll('.milestones-image-compare-grid img').length !== 2; attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              const comparedImages = [...document.querySelectorAll('.milestones-image-compare-grid img')];
              if (comparedImages.length !== 2 || !comparedImages.every((image) => image.getAttribute('src')?.startsWith('data:image/png;base64,') && image.getAttribute('alt'))) throw new Error('Vorher/Nachher-Bilder oder Bildbeschreibungen fehlen.');
              await Promise.all(comparedImages.map((image) => image.decode()));
              return true;
            })()`);
            process.stdout.write('STUDIO_SMOKE_MEMORY_START\n');
            const memoryNote = smokeStore.saveNote({ projectId: milestoneProjectId, title: 'Commit-Beleg Smoke', body: 'Synthetische Git-Quelle', tags: [], links: [] });
            const memoryHead = execFileSync('git', ['-C', milestonePath, 'rev-parse', 'HEAD'], { encoding: 'utf8', windowsHide: true }).trim();
            await new Promise<void>((resolve) => { smokeWindow.webContents.once('did-finish-load', () => resolve()); smokeWindow.webContents.reload(); });
            await smokeWindow.webContents.executeJavaScript(`(async () => {
              for (let attempt = 0; attempt < 100 && !document.querySelector('#project-select'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              const select = document.querySelector('#project-select');
              if (!(select instanceof HTMLSelectElement)) throw new Error('Projektauswahl fehlt bei Memory-Git-Quelle.');
              const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')?.set;
              if (!setter) throw new Error('Projektauswahl ist nicht bedienbar.');
              setter.call(select, ${JSON.stringify(milestoneProjectId)}); select.dispatchEvent(new Event('change', { bubbles: true }));
              for (let attempt = 0; attempt < 100 && !document.querySelector('#project-select option:checked')?.textContent?.includes('Meilenstein-Vorschau'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              [...document.querySelectorAll('nav[aria-label="Hauptnavigation"] button')].find((button) => button.textContent?.trim() === 'Memory')?.click();
              const mapped = () => [...document.querySelectorAll('.knowledge-atlas [role="option"][data-kind="note"]')].some((point) => point.getAttribute('aria-label')?.includes('Commit-Beleg Smoke'));
              for (let attempt = 0; attempt < 100 && !mapped(); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              if (!mapped()) throw new Error('Memory öffnet nicht mit der Karte des Projekts, oder die gespeicherte Notiz fehlt darauf.');
              document.querySelector('.memory-areas [data-area="graph"]')?.click();
              for (let attempt = 0; attempt < 100 && !document.querySelector('.memory-graph'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              if (!document.querySelector('.memory-graph .graph-node') || !document.querySelector('.memory-list')) throw new Error('Der Notizgraph zeigt die gespeicherten Notizen nicht.');
              document.querySelector('.memory-areas [data-area="sources"]')?.click();
              for (let attempt = 0; attempt < 100 && !document.querySelector('.knowledge-index-sources')?.textContent?.includes('Commits'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              const index = document.querySelector('.project-knowledge-index');
              if (!index || document.querySelector('.memory-list') || !document.querySelector('.memory-areas [data-area="sources"][aria-current="page"]')) throw new Error('Automatischer Projektindex öffnet sich nicht getrennt von den Notizen.');
              let found;
              for (let attempt = 0; attempt < 100; attempt++) {
                found = await window.studio.searchProjectMemoryIndex({ projectId: ${JSON.stringify(milestoneProjectId)}, query: 'milestone', kind: 'commit' });
                if (found.hits.some((hit) => hit.kind === 'commit' && hit.gitRef === ${JSON.stringify(memoryHead)})) break;
                await new Promise((resolve) => setTimeout(resolve, 50));
              }
              if (!found?.hits.some((hit) => hit.kind === 'commit' && hit.gitRef === ${JSON.stringify(memoryHead)})) throw new Error('Gespeicherter Git-Commit fehlt im lokalen Projektindex: ' + JSON.stringify(found?.status));
              const graphSources = await window.studio.projectMemoryMapSources(${JSON.stringify(milestoneProjectId)});
              if (graphSources.gitRef !== ${JSON.stringify(memoryHead)} || graphSources.headCommit?.sourceId !== ${JSON.stringify(memoryHead)}
                || !graphSources.codeFiles.some((file) => file.path === 'src/widget.ts')) throw new Error('Memory-Karte nennt keinen belegten Git-Stand mit Quelldatei.');
              const gitLayer = [...document.querySelectorAll('.knowledge-map-layers button')].find((button) => button.textContent?.trim() === 'Git-Quellen');
              if (!(gitLayer instanceof HTMLButtonElement)) throw new Error('Git-Quellen-Ebene fehlt in der Memory-Karte.');
              gitLayer.click();
              for (let attempt = 0; attempt < 100 && !document.querySelector('.knowledge-map-list')?.textContent?.includes('src/widget.ts'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              if (!document.querySelector('.knowledge-map-list')?.textContent?.includes('src/widget.ts')) throw new Error('Indexierte Datei fehlt in der sichtbaren Memory-Karte.');
              const fileList = document.querySelector('.knowledge-map-list');
              if (!(fileList instanceof HTMLDetailsElement)) throw new Error('Memory-Quellenliste fehlt.');
              fileList.open = true;
              const fileNode = [...document.querySelectorAll('.knowledge-map-list button')].find((button) => button.textContent?.includes('src/widget.ts'));
              if (!(fileNode instanceof HTMLButtonElement)) throw new Error('Indexierte Datei ist nicht per Tastatur auswählbar.');
              fileNode.focus();
              if (document.activeElement !== fileNode) throw new Error('Indexierte Datei ist nicht per Tastatur fokussierbar.');
              fileNode.click();
              for (let attempt = 0; attempt < 100 && !document.querySelector('.knowledge-map-source-preview')?.textContent?.includes('milestoneWidget'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              if (!document.querySelector('.knowledge-map-source-preview')?.textContent?.includes('milestoneWidget')) throw new Error('Datei-Quellbeleg fehlt im Memory-Inspector.');
              const source = await window.studio.readProjectMemorySource({ projectId: ${JSON.stringify(milestoneProjectId)}, kind: 'commit', sourceId: ${JSON.stringify(memoryHead)} });
              if (!source?.body.includes('Synthetic preview milestone')) throw new Error('Git-Quellbeleg lässt sich nicht projektbezogen öffnen.');
              document.querySelector('.memory-areas [data-area="notes"]')?.click();
              let note;
              for (let attempt = 0; attempt < 100; attempt++) {
                note = [...document.querySelectorAll('.memory-item')].find((item) => item.textContent?.includes('Commit-Beleg Smoke'));
                if (note) break;
                await new Promise((resolve) => setTimeout(resolve, 50));
              }
              if (!(note instanceof HTMLButtonElement)) throw new Error('Synthetische Memory-Notiz fehlt.');
              note.click();
              let choose;
              for (let attempt = 0; attempt < 100; attempt++) {
                choose = undefined;
                const selected = document.querySelector('.memory-item.selected');
                const preview = document.querySelector('.memory-preview h2');
                if (selected?.textContent?.includes('Commit-Beleg Smoke') && preview?.textContent === 'Commit-Beleg Smoke') {
                  choose = [...document.querySelectorAll('.memory-git-source button')].find((button) => button.textContent?.includes('Commit auswählen'));
                }
                if (choose && !choose.disabled) break;
                await new Promise((resolve) => setTimeout(resolve, 50));
              }
              if (!(choose instanceof HTMLButtonElement)) throw new Error('Git-Quellenauswahl fehlt: ' + JSON.stringify({ selected: document.querySelector('.memory-item.selected')?.textContent?.slice(0, 100), preview: document.querySelector('.memory-preview h2')?.textContent, source: document.querySelector('.memory-git-source')?.textContent?.slice(0, 160), page: Boolean(document.querySelector('.memory-page')) }));
              if (choose.disabled) throw new Error('Git-Quellenauswahl blieb gesperrt.');
              choose.click();
              for (let attempt = 0; attempt < 100 && !document.querySelector('.memory-git-source-chooser input[type="radio"]'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              const candidate = document.querySelector('.memory-git-source-chooser input[type="radio"]');
              if (!(candidate instanceof HTMLInputElement)) throw new Error('Geprüfter Git-Commit fehlt in der Auswahl.');
              candidate.click();
              const attach = [...document.querySelectorAll('.memory-git-source-chooser button')].find((button) => button.textContent?.includes('Quelle verknüpfen'));
              if (!(attach instanceof HTMLButtonElement)) throw new Error('Bestätigung der Git-Quelle fehlt.');
              for (let attempt = 0; attempt < 100 && attach.disabled; attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              attach.click();
              for (let attempt = 0; attempt < 100 && !document.querySelector('.memory-git-source-record')?.textContent?.includes(${JSON.stringify(memoryHead)}); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              if (!document.querySelector('.memory-git-source-record')?.textContent?.includes('Commit ist in der aktuellen Projekt-Historie')
                || !document.querySelector('.memory-git-source-record')?.textContent?.includes('Der Notizinhalt wurde nicht geprüft')) throw new Error('Git-Quelle oder begrenzter Prüfhinweis wurde nicht sichtbar bestätigt: ' + document.querySelector('.memory-git-source')?.textContent?.slice(0, 500));
              const saved = await window.studio.memoryGitSource({ projectId: ${JSON.stringify(milestoneProjectId)}, noteId: ${JSON.stringify(memoryNote.id)} });
              if (saved?.hash !== ${JSON.stringify(memoryHead)} || saved.state !== 'in-history' || saved.fileReview !== 'unchanged') throw new Error('Git-Quelle und Dateiprüfung wurden nicht in SQLite bestätigt.');
              return true;
            })()`);
            process.stdout.write('STUDIO_SMOKE_MEMORY_MAP_OK\n');
            await new Promise<void>((resolve) => { smokeWindow.webContents.once('did-finish-load', () => resolve()); smokeWindow.webContents.reload(); });
            await smokeWindow.webContents.executeJavaScript(`(async () => {
              for (let attempt = 0; attempt < 100 && !document.querySelector('#project-select'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              const select = document.querySelector('#project-select');
              const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')?.set;
              if (!(select instanceof HTMLSelectElement) || !setter) throw new Error('Projektauswahl fehlt nach Memory-Neustart.');
              setter.call(select, ${JSON.stringify(milestoneProjectId)}); select.dispatchEvent(new Event('change', { bubbles: true }));
              for (let attempt = 0; attempt < 100 && !document.querySelector('#project-select option:checked')?.textContent?.includes('Meilenstein-Vorschau'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              [...document.querySelectorAll('nav[aria-label="Hauptnavigation"] button')].find((button) => button.textContent?.trim() === 'Memory')?.click();
              for (let attempt = 0; attempt < 100 && !document.querySelector('.memory-areas [data-area="notes"]'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              document.querySelector('.memory-areas [data-area="notes"]')?.click();
              let note;
              for (let attempt = 0; attempt < 100; attempt++) {
                note = [...document.querySelectorAll('.memory-item')].find((item) => item.textContent?.includes('Commit-Beleg Smoke'));
                if (note) break;
                await new Promise((resolve) => setTimeout(resolve, 50));
              }
              if (!(note instanceof HTMLButtonElement)) throw new Error('Memory-Notiz fehlt nach Reload.');
              note.click();
              for (let attempt = 0; attempt < 100; attempt++) {
                const record = document.querySelector('.memory-git-source-record')?.textContent;
                if (record?.includes(${JSON.stringify(memoryHead)}) && record.includes('Commit ist in der aktuellen Projekt-Historie')
                  && record.includes('Der Notizinhalt wurde nicht geprüft')) break;
                await new Promise((resolve) => setTimeout(resolve, 50));
              }
              const record = document.querySelector('.memory-git-source-record')?.textContent;
              if (!record?.includes(${JSON.stringify(memoryHead)}) || !record.includes('Commit ist in der aktuellen Projekt-Historie')
                || !record.includes('Der Notizinhalt wurde nicht geprüft')) throw new Error('Git-Quelle wurde nach Reload nicht erneut geprüft: ' + JSON.stringify({ selected: document.querySelector('.memory-item.selected')?.textContent?.slice(0, 100), preview: document.querySelector('.memory-preview h2')?.textContent, source: document.querySelector('.memory-git-source')?.textContent?.slice(0, 220), page: Boolean(document.querySelector('.memory-page')) }));
              return true;
            })()`);
            smokePhase = 'WORKTREE';
            const cleanupCard = smokeStore.createCard({ projectId: milestoneProjectId, columnId: smokeStore.snapshot(milestoneProjectId).columns[0]!.id, title: 'Worktree-Aufräumprüfung Smoke' });
            const cleanupWorktree = ensureCardWorktree(smokeStore, cleanupCard.id);
            await smokeWindow.webContents.executeJavaScript(`(async () => {
              for (let attempt = 0; attempt < 100 && !document.querySelector('#project-select'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              const select = document.querySelector('#project-select');
              const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')?.set;
              if (!(select instanceof HTMLSelectElement) || !setter) throw new Error('Terminal-Worktree: Projektauswahl fehlt.');
              setter.call(select, ${JSON.stringify(milestoneProjectId)}); select.dispatchEvent(new Event('change', { bubbles: true }));
              for (let attempt = 0; attempt < 100 && !document.querySelector('#project-select option:checked')?.textContent?.includes('Meilenstein-Vorschau'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              document.querySelector('.project-terminal-launcher')?.click();
              let target;
              for (let attempt = 0; attempt < 100; attempt++) {
                target = document.querySelector('select[aria-label="Terminal-Arbeitsordner auswählen"]');
                if (target?.querySelector('option[value="${cleanupCard.id}"]')) break;
                await new Promise((resolve) => setTimeout(resolve, 50));
              }
              if (!(target instanceof HTMLSelectElement) || !target.querySelector('option[value="${cleanupCard.id}"]')) throw new Error('Gespeicherter Karten-Worktree fehlt in der Terminal-Auswahl.');
              setter.call(target, ${JSON.stringify(cleanupCard.id)}); target.dispatchEvent(new Event('change', { bubbles: true }));
              const shell = document.querySelector('select[aria-label="Shell auswählen"]');
              if (!(shell instanceof HTMLSelectElement)) throw new Error('Terminal-Shell-Auswahl fehlt.');
              setter.call(shell, 'cmd'); shell.dispatchEvent(new Event('change', { bubbles: true }));
              const start = [...document.querySelectorAll('.command-terminal-start button')].find((button) => button.textContent?.includes('Terminal starten'));
              if (!(start instanceof HTMLButtonElement)) throw new Error('Terminal-Startknopf fehlt.');
              start.click();
              let terminal;
              for (let attempt = 0; attempt < 100; attempt++) {
                terminal = (await window.studio.commandTerminals(${JSON.stringify(milestoneProjectId)}))[0];
                if (terminal?.state === 'running') break;
                await new Promise((resolve) => setTimeout(resolve, 50));
              }
              if (!terminal || terminal.cardId !== ${JSON.stringify(cleanupCard.id)} || terminal.worktreePath !== ${JSON.stringify(cleanupWorktree.path)}) throw new Error('Terminal startete nicht im gewählten Karten-Worktree.');
              await window.studio.writeCommandTerminal({ terminalId: terminal.id, data: 'cd\\r' });
              let output = '';
              for (let attempt = 0; attempt < 100; attempt++) {
                output = (await window.studio.commandTerminals(${JSON.stringify(milestoneProjectId)})).find(item => item.id === terminal.id)?.output ?? '';
                if (output.includes(${JSON.stringify(cleanupWorktree.cwd)})) break;
                await new Promise((resolve) => setTimeout(resolve, 50));
              }
              await window.studio.stopCommandTerminal(terminal.id);
              if (!output.includes(${JSON.stringify(cleanupWorktree.cwd)})) throw new Error('Terminal-PTY meldete nicht den gespeicherten Worktree als Arbeitsordner.');
              if (!document.querySelector('.command-terminal-history')?.textContent?.includes('Worktree-Aufräumprüfung Smoke')) throw new Error('Terminal-Verlauf zeigt die Kartenherkunft nicht.');
              // A stop request only closes the UI session. Wait for this exact
              // PTY before trying the same worktree and before later cleanup.
              async function confirmedExit(id) {
                for (let attempt = 0; attempt < 600; attempt++) {
                  const row = (await window.studio.commandTerminals(${JSON.stringify(milestoneProjectId)})).find(item => item.id === id);
                  if (row?.state === 'stopped' && !row.exitPending && Number.isInteger(row.exitCode)) return;
                  await new Promise(resolve => setTimeout(resolve, 50));
                }
                throw new Error('Das Karten-Terminal hat sein Prozessende nicht bestätigt.');
              }
              await confirmedExit(terminal.id);
              let nextStart;
              for (let attempt = 0; attempt < 100; attempt++) {
                nextStart = [...document.querySelectorAll('.command-terminal-start button')].find((button) => button.textContent?.includes('Terminal starten'));
                if (nextStart && !nextStart.disabled) break;
                await new Promise(resolve => setTimeout(resolve, 50));
              }
              if (!(nextStart instanceof HTMLButtonElement) || nextStart.disabled) throw new Error('Terminal-Start blieb nach Stop gesperrt.');
              nextStart.click();
              setter.call(select, ${JSON.stringify(smokeProject.id)}); select.dispatchEvent(new Event('change', { bubbles: true }));
              let delayed;
              for (let attempt = 0; attempt < 100; attempt++) {
                delayed = (await window.studio.commandTerminals(${JSON.stringify(milestoneProjectId)})).find(item => item.id !== terminal.id && item.state === 'running');
                if (delayed) break;
                await new Promise((resolve) => setTimeout(resolve, 50));
              }
              if (!delayed || delayed.id === terminal.id || delayed.state !== 'running') throw new Error('Verzögerter Terminal-Start für Projekt A fehlt.');
              if (delayed.cardId !== ${JSON.stringify(cleanupCard.id)} || delayed.worktreePath !== ${JSON.stringify(cleanupWorktree.path)} || delayed.shell !== terminal.shell) throw new Error('Das zweite Terminal hat den gewählten Kartenordner oder die Shell gewechselt.');
              for (let attempt = 0; attempt < 100 && document.querySelector('#project-select')?.value !== ${JSON.stringify(smokeProject.id)}; attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              if (document.querySelector('#project-select')?.value !== ${JSON.stringify(smokeProject.id)} || document.querySelector('.command-terminal-history')?.textContent?.includes('Worktree-Aufräumprüfung Smoke')) throw new Error('Terminal aus Projekt A erschien nach Projektwechsel in Projekt B.');
              await window.studio.stopCommandTerminal(delayed.id);
              await confirmedExit(delayed.id);
              return true;
            })()`);
            await new Promise<void>((resolve) => { smokeWindow.webContents.once('did-finish-load', () => resolve()); smokeWindow.webContents.reload(); });
            await smokeWindow.webContents.executeJavaScript(`(async () => {
              for (let attempt = 0; attempt < 100 && !document.querySelector('#project-select'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              const select = document.querySelector('#project-select');
              if (!(select instanceof HTMLSelectElement)) throw new Error('Projektauswahl fehlt bei Worktree-Prüfung.');
              const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')?.set;
              if (!setter) throw new Error('Projektauswahl ist nicht bedienbar.');
              setter.call(select, ${JSON.stringify(milestoneProjectId)}); select.dispatchEvent(new Event('change', { bubbles: true }));
              for (let attempt = 0; attempt < 100 && !document.querySelector('#project-select option:checked')?.textContent?.includes('Meilenstein-Vorschau'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              [...document.querySelectorAll('nav[aria-label="Hauptnavigation"] button')].find((button) => button.textContent?.trim() === 'Board')?.click();
              let card;
              for (let attempt = 0; attempt < 100; attempt++) {
                card = [...document.querySelectorAll('.task-card')].find((item) => item.textContent?.includes('Worktree-Aufräumprüfung Smoke'));
                if (card) break;
                await new Promise((resolve) => setTimeout(resolve, 50));
              }
              if (!(card instanceof HTMLElement)) throw new Error('Worktree-Karte fehlt im Board.');
              card.click();
              for (let attempt = 0; attempt < 100 && !document.querySelector('.card-drawer'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              // The tools for Git come with the tab of the changes, which a person opens first.
              [...document.querySelectorAll('.card-drawer .card-tabs-bar [role="tab"]')].find((tab) => tab.textContent?.includes('Änderungen'))?.click();
              let review;
              for (let attempt = 0; attempt < 100; attempt++) {
                review = [...document.querySelectorAll('.card-drawer button')].find((button) => button.textContent?.includes('Git-Stand prüfen'));
                if (review) break;
                await new Promise((resolve) => setTimeout(resolve, 50));
              }
              if (!(review instanceof HTMLButtonElement)) throw new Error('Git-Stand-Knopf fehlt.');
              review.click();
              let cleanup;
              for (let attempt = 0; attempt < 300; attempt++) {
                cleanup = [...document.querySelectorAll('.card-drawer button')].find((button) => button.textContent?.includes('Aufräumbarkeit prüfen'));
                if (cleanup) break;
                await new Promise((resolve) => setTimeout(resolve, 50));
              }
              if (!(cleanup instanceof HTMLButtonElement)) throw new Error('Lesende Aufräumaktion fehlt: ' + JSON.stringify({
                drawer: document.querySelector('.card-drawer')?.textContent?.slice(-1000),
                reviewButton: review.textContent, reviewDisabled: review.disabled,
              }));
              for (let attempt = 0; attempt < 100 && cleanup.disabled; attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              if (cleanup.disabled) throw new Error('Lesende Aufräumaktion blieb gesperrt: ' + document.querySelector('.card-drawer')?.textContent?.slice(0, 500));
              cleanup.click();
              for (let attempt = 0; attempt < 300 && !document.querySelector('[aria-label="Lesende Worktree-Aufräumprüfung"]'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              const panel = document.querySelector('[aria-label="Lesende Worktree-Aufräumprüfung"]');
              if (!panel?.textContent?.includes('Commit im Ziel: belegt') || !panel.textContent?.includes('entfernt hier weder Dateien noch Git-Branches')) throw new Error('Worktree-Aufräumprüfung zeigt Belege oder Löschgrenze nicht: ' + panel?.textContent?.slice(0, 1000) + ' / ' + document.querySelector('.card-drawer')?.textContent?.slice(0, 500));
              const api = await window.studio.previewCardWorktreeCleanup(${JSON.stringify(cleanupCard.id)});
              if (!api || api.path !== ${JSON.stringify(cleanupWorktree.path)} || !api.mergedIntoTarget || api.blockers.length) throw new Error('Worktree-Aufräumprüfung liefert falschen IPC-Stand.');
              return true;
            })()`);
            if (!statSync(cleanupWorktree.path).isDirectory() || smokeStore.cardWorktree(cleanupCard.id)?.path !== cleanupWorktree.path) throw new Error('Lesende Aufräumprüfung veränderte den Worktree.');
            await smokeWindow.webContents.executeJavaScript(`(async () => {
              const status = await window.studio.trelloConnectionStatus();
              if (status.connected) throw new Error('Synthetisches Smoke-Profil enthält unerwartet Trello-Zugangsdaten.');
              document.querySelector('.card-drawer button[aria-label="Karte schließen"]')?.click();
              document.querySelector('.board-more-tools summary')?.click();
              const open = [...document.querySelectorAll('.board-more-tools-content button')].find((button) => button.textContent?.includes('Trello'));
              if (!(open instanceof HTMLButtonElement)) throw new Error('Trello-Importknopf fehlt im Board.');
              open.click();
              for (let attempt = 0; attempt < 100 && !document.querySelector('.trello-import-dialog'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              const dialog = document.querySelector('.trello-import-dialog');
              const connectTab = [...dialog.querySelectorAll('button')].find((button) => button.textContent?.trim() === 'Trello verbinden');
              for (let attempt = 0; attempt < 100 && connectTab?.disabled; attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              connectTab?.click();
              for (let attempt = 0; attempt < 100 && !dialog.textContent.includes('Lesefreigabe im Browser öffnen'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              if (!dialog.textContent.includes('Lesefreigabe im Browser öffnen')) throw new Error('Trello-Verbindungsansicht fehlt.');
              const fileTab = [...dialog.querySelectorAll('button')].find((button) => button.textContent?.trim() === 'JSON-Datei');
              if (!(fileTab instanceof HTMLButtonElement)) throw new Error('JSON-Alternative fehlt.');
              for (let attempt = 0; attempt < 100 && fileTab.disabled; attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              fileTab.click();
              for (let attempt = 0; attempt < 100 && !dialog.querySelector('input[type="file"]'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              if (!dialog.querySelector('input[type="file"]')) throw new Error('JSON-Dateiauswahl fehlt.');
              dialog.querySelector('button[aria-label="Schließen"]')?.click();
              for (let attempt = 0; attempt < 100 && document.querySelector('.trello-import-dialog'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              if (document.querySelector('.trello-import-dialog')) throw new Error('Trello-Import schloss nicht.');
              return true;
            })()`);
            const nativeOpenDialog = dialog.showOpenDialog;
            let packagePickerOpened = false;
            try {
              dialog.showOpenDialog = (async (...args: unknown[]) => {
                if ((args.at(-1) as { title?: string })?.title !== 'Projektpaket auswählen') throw new Error('Unexpected native dialog during project import check.');
                packagePickerOpened = true;
                return { canceled: true, filePaths: [] };
              }) as typeof dialog.showOpenDialog;
              await smokeWindow.webContents.executeJavaScript(`(() => {
                document.querySelector('.project-actions summary')?.click();
                const menu = document.querySelector('.project-actions-menu')?.getBoundingClientRect();
                if (!menu || !document.elementFromPoint(menu.right - 4, menu.top + menu.height / 2)?.closest('.project-actions-menu')) throw new Error('The project menu is cut off at the edge of the sidebar.');
                const action = [...document.querySelectorAll('.project-actions-menu button')].find((item) => item.textContent?.includes('Branchloom-Paket (.json) importieren'));
                if (!(action instanceof HTMLButtonElement)) throw new Error('Direct JSON package action is missing.');
                action.click();
                if (document.querySelector('.project-import-choice')) throw new Error('A redundant import choice opened.');
              })()`);
              for (let attempt = 0; attempt < 100 && !packagePickerOpened; attempt++) await new Promise((resolve) => setTimeout(resolve, 10));
              if (!packagePickerOpened) throw new Error('JSON package action did not open the native file picker.');
            } finally { dialog.showOpenDialog = nativeOpenDialog; }
            let folderPickerOpened = false;
            try {
              dialog.showOpenDialog = (async (...args: unknown[]) => {
                const options = args.at(-1) as { properties?: string[] };
                if (options.properties?.length !== 1 || options.properties[0] !== 'openDirectory') throw new Error('Project folder picker used unexpected native dialog options.');
                folderPickerOpened = true;
                return { canceled: false, filePaths: [smokeProject.path] };
              }) as typeof dialog.showOpenDialog;
              await smokeWindow.webContents.executeJavaScript(`(async () => {
                const add = document.querySelector('button[aria-label="Codeordner hinzufügen"]');
                if (!(add instanceof HTMLButtonElement)) throw new Error('Project add action is missing.');
                add.click();
                for (let attempt = 0; attempt < 100 && !document.querySelector('#new-project-folder'); attempt++) await new Promise((resolve) => setTimeout(resolve, 20));
                const choose = [...document.querySelectorAll('.project-folder-field button')].find((button) => button.textContent?.includes('Ordner auswählen'));
                if (!(choose instanceof HTMLButtonElement)) throw new Error('Native folder choice is missing in the project form.');
                choose.click();
              })()`);
              for (let attempt = 0; attempt < 100 && !folderPickerOpened; attempt++) await new Promise((resolve) => setTimeout(resolve, 20));
              if (!folderPickerOpened) throw new Error('Project folder choice did not reach the native dialog.');
              await smokeWindow.webContents.executeJavaScript(`(async () => {
                for (let attempt = 0; attempt < 100 && document.querySelector('#new-project-folder')?.value !== ${JSON.stringify(smokeProject.path)}; attempt++) await new Promise((resolve) => setTimeout(resolve, 20));
                if (document.querySelector('#new-project-folder')?.value !== ${JSON.stringify(smokeProject.path)}) throw new Error('Chosen folder did not populate the project form.');
                const form = document.querySelector('dialog.project-folder-modal[open] form.dialog');
                if (!form?.querySelector('input[placeholder="Mein Projekt"]')?.value) throw new Error('Chosen folder did not suggest a project name.');
                const cancel = [...form.querySelectorAll('.dialog-actions button[type="button"]')].find((button) => button.textContent?.trim() === 'Abbrechen');
                if (!(cancel instanceof HTMLButtonElement)) throw new Error('Project form cancel action is missing.');
                cancel.click();
              })()`);
            } finally { dialog.showOpenDialog = nativeOpenDialog; }
            // F08: a real Electron session must keep two synthetic local logins apart.
            const identityServerPath = join(smokeDataDirectory!, 'f08-identity-server.cjs');
            writeFileSync(identityServerPath, `const http = require('node:http');
const port = Number(process.argv[2]);
const accounts = new Map();
http.createServer((request, response) => {
  if (request.url === '/api/me') {
    const found = /(?:^|; )f08=(admin|user)(?:;|$)/.exec(request.headers.cookie || '');
    response.writeHead(found ? 200 : 401, { 'Content-Type': 'application/json' });
    response.end(found ? JSON.stringify({ subject: found[1] + '-fixture', role: found[1] }) : '{}');
  } else if (request.url?.startsWith('/__branchloom/accounts')) {
    const admin = /(?:^|; )f08=admin(?:;|$)/.test(request.headers.cookie || '');
    if (!admin) { response.writeHead(403); response.end(); return; }
    if (request.method === 'GET') {
      const subject = new URL(request.url, 'http://localhost').searchParams.get('subject');
      const role = new URL(request.url, 'http://localhost').searchParams.get('role');
      response.writeHead(200, { 'Content-Type': 'application/json' });
      response.end(JSON.stringify({ subject, role, exists: accounts.get(subject) === role }));
    } else if (request.method === 'POST') {
      let body = '';
      request.on('data', (part) => { body += part; });
      request.on('end', () => {
        const input = JSON.parse(body);
        const created = !accounts.has(input.subject);
        accounts.set(input.subject, input.role);
        response.writeHead(created ? 201 : 200, { 'Content-Type': 'application/json' });
        response.end(JSON.stringify({ ...input, exists: true, created }));
      });
    } else { response.writeHead(405); response.end(); }
  } else if (request.url?.startsWith('/login?as=')) {
    const role = new URL(request.url, 'http://localhost').searchParams.get('as');
    response.writeHead(200, { 'Set-Cookie': 'f08=' + role + '; Path=/; SameSite=Strict', 'Content-Type': 'text/html' });
    response.end('<title>BRANCHLOOM_F08_READY</title>Signed in');
  } else { response.writeHead(200, { 'Content-Type': 'text/html' }); response.end('<title>BRANCHLOOM_F08_READY</title>'); }
}).listen(port, '127.0.0.1');
`);
            // Keep the synthetic project outside the profile worktree directory.
            // The earlier smoke project is the profile root itself.
            const f08ProjectRoot = join(smokeDataDirectory!, 'f08-source');
            mkdirSync(f08ProjectRoot);
            writeFileSync(join(f08ProjectRoot, 'README.md'), '# Synthetic account preview\n');
            execFileSync('git', ['init', '-q', f08ProjectRoot], { windowsHide: true });
            execFileSync('git', ['-C', f08ProjectRoot, 'add', '--', 'README.md'], { windowsHide: true });
            execFileSync('git', ['-C', f08ProjectRoot, '-c', 'user.name=Branchloom Smoke', '-c', 'user.email=smoke@example.invalid', 'commit', '-qm', 'Synthetic account preview'], { windowsHide: true });
            smokePhase = 'LOCAL_ACCOUNTS';
            const f08Project = smokeStore.createProject({ name: 'Smoke accounts', path: f08ProjectRoot });
            const f08Card = smokeStore.createCard({ projectId: f08Project.id, columnId: smokeStore.snapshot(f08Project.id).columns[0]!.id, title: 'Synthetic account card' });
            const f08Other = smokeStore.createCard({ projectId: f08Project.id, columnId: smokeStore.snapshot(f08Project.id).columns[0]!.id, title: 'Synthetic second account card' });
            const f08Profile = saveDevEnvironmentProfile(smokeStore, { projectId: f08Project.id, executable: 'node', args: [identityServerPath, '{port}', '127.0.0.1'], healthPath: '/', healthMarker: 'BRANCHLOOM_F08_READY' });
            if (!f08Profile) throw new Error('Synthetic F08 preview profile was not saved.');
            let f08FirstRun = await devEnvironmentRunner!.start(f08Card.id);
            let f08SecondRun = await devEnvironmentRunner!.start(f08Other.id);
            for (let attempt = 0; attempt < 100 && (f08FirstRun.state === 'starting' || f08SecondRun.state === 'starting'); attempt++) {
              await new Promise((resolve) => setTimeout(resolve, 100));
              f08FirstRun = devEnvironmentRunner!.card(f08Card.id)!;
              f08SecondRun = devEnvironmentRunner!.card(f08Other.id)!;
            }
            if (f08FirstRun.state !== 'ready' || f08SecondRun.state !== 'ready') {
              throw new Error(`Synthetic F08 previews did not become ready: ${f08FirstRun.state} ${f08FirstRun.output.slice(-300)} / ${f08SecondRun.state} ${f08SecondRun.output.slice(-300)}`);
            }
            const firstAccount = createDevAccount(smokeStore, { projectId: f08Project.id, service: 'Smoke shop', environment: 'local', role: 'admin', subject: 'admin-fixture', probePath: '/api/me' });
            const secondAccount = createDevAccount(smokeStore, { projectId: f08Project.id, service: 'Smoke shop', environment: 'local', role: 'user', subject: 'user-fixture', probePath: '/api/me' });
            for (const [cardId, accountId] of [[f08Card.id, firstAccount.id], [f08Other.id, secondAccount.id]] as const) {
              const overview = devAccountOverview(smokeStore, { projectId: f08Project.id, cardId });
              assignDevAccount(smokeStore, { projectId: f08Project.id, cardId, accountId, expectedCardRevision: overview.cardRevision });
            }
            // F01 guided setup: source evidence, a visible card click and a real local server.
            mkdirSync(join(milestonePath, 'node_modules', 'vite', 'bin'), { recursive: true });
            writeFileSync(join(milestonePath, 'package.json'), JSON.stringify({ name: 'smoke-guided-app', scripts: { dev: 'vite' }, devDependencies: { vite: '^7.0.0' } }));
            writeFileSync(join(milestonePath, 'index.html'), '<!doctype html><title>Smoke Guided App</title>');
            writeFileSync(join(milestonePath, 'variant.txt'), 'base');
            writeFileSync(join(milestonePath, 'node_modules', 'vite', 'bin', 'vite.js'), `const http=require('node:http'); const fs=require('node:fs');
const port=Number(process.argv[process.argv.indexOf('--port')+1]);
http.createServer((_request,response)=>{response.writeHead(200,{'Content-Type':'text/html'});response.end('<title>Smoke Guided App</title>'+fs.readFileSync('variant.txt','utf8'))}).listen(port,'127.0.0.1');`);
            execFileSync('git', ['-C', milestonePath, 'add', '-f', 'package.json', 'index.html', 'variant.txt', 'node_modules/vite/bin/vite.js'], { windowsHide: true });
            execFileSync('git', ['-C', milestonePath, '-c', 'user.name=Branchloom Smoke', '-c', 'user.email=smoke@example.invalid', 'commit', '-qm', 'Synthetic guided preview app'], { windowsHide: true });
            const guidedCard = smokeStore.createCard({ projectId: milestoneProjectId, columnId: smokeStore.snapshot(milestoneProjectId).columns[0]!.id, title: 'Guided preview smoke card' });
            const guidedOther = smokeStore.createCard({ projectId: milestoneProjectId, columnId: smokeStore.snapshot(milestoneProjectId).columns[0]!.id, title: 'Other preview smoke card' });
            writeFileSync(join(ensureCardWorktree(smokeStore, guidedCard.id).cwd, 'variant.txt'), 'Variant A');
            writeFileSync(join(ensureCardWorktree(smokeStore, guidedOther.id).cwd, 'variant.txt'), 'Variant B');
            const guidedInspection = inspectDevEnvironment(smokeStore, devEnvironmentRunner!, { projectId: milestoneProjectId, cardId: guidedCard.id });
            if (guidedInspection.candidates.length !== 1 || !guidedInspection.evidence.some((item) => item.id === 'html-title')) throw new Error('F01 guided Git HEAD evidence is missing.');
            const guidedProfile = saveDevEnvironmentProfile(smokeStore, guidedInspection.candidates[0]!.profile);
            if (devEnvironmentAudit(smokeStore, milestoneProjectId, guidedCard.id)[0]?.profileFingerprint !== guidedProfile.fingerprint) throw new Error('F01 profile save receipt is missing.');
            await new Promise<void>((resolve) => { smokeWindow.webContents.once('did-finish-load', () => resolve()); smokeWindow.webContents.reload(); });
            await smokeWindow.webContents.executeJavaScript(`(async () => {
              for (let attempt = 0; attempt < 100 && !document.querySelector('#project-select'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              const select = document.querySelector('#project-select');
              const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')?.set;
              if (!(select instanceof HTMLSelectElement) || !setter) throw new Error('F08 project switch is missing.');
              setter.call(select, ${JSON.stringify(f08Project.id)});
              select.dispatchEvent(new Event('change', { bubbles: true }));
              [...document.querySelectorAll('nav[aria-label="Hauptnavigation"] button')].find((item) => item.textContent?.trim() === 'Board')?.click();
              let card;
              for (let attempt = 0; attempt < 100 && !card; attempt++) {
                card = [...document.querySelectorAll('.task-card')].find((item) => item.textContent?.includes('Synthetic account card'));
                if (!card) await new Promise((resolve) => setTimeout(resolve, 50));
              }
              if (!(card instanceof HTMLElement)) throw new Error('F08 synthetic card did not render on the board.');
              card.click();
              for (let attempt = 0; attempt < 100 && !document.querySelector('.card-drawer .dev-account-panel'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              const panel = document.querySelector('.card-drawer .dev-account-panel');
              if (!panel?.textContent?.includes('Testkonto')) throw new Error('F08 card drawer has no account section.');
              panel.querySelector('summary')?.click();
              for (let attempt = 0; attempt < 100 && !panel.querySelector('.dev-account-actions'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              if (!panel.textContent?.includes('Smoke shop · local · admin') || !panel.textContent.includes('Anmeldefenster öffnen') || !panel.textContent.includes('Zugang prüfen')) throw new Error('F08 assigned account controls are missing in the card drawer.');
              const probe = [...panel.querySelectorAll('button')].find((item) => item.textContent?.trim() === 'Zugang prüfen');
              if (!(probe instanceof HTMLButtonElement) || probe.disabled) throw new Error('F08 identity-check action is unavailable for a ready preview.');
              probe.click();
              for (let attempt = 0; attempt < 100 && !panel.textContent?.includes('Anmeldung abgelaufen oder fehlt'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              if (!panel.textContent?.includes('Anmeldung abgelaufen oder fehlt')) throw new Error('F08 visible identity check did not report missing login.');
              return true;
            })()`);
            const f08Initial = await smokeWindow.webContents.executeJavaScript(`(async () => {
              const first = await window.studio.probeDevAccount(${JSON.stringify(f08Card.id)});
              const second = await window.studio.probeDevAccount(${JSON.stringify(f08Other.id)});
              if (first.state !== 'login-required' || second.state !== 'login-required') throw new Error('F08 synthetic sessions unexpectedly share a login.');
              await window.studio.openDevAccount(${JSON.stringify(f08Card.id)});
              await window.studio.openDevAccount(${JSON.stringify(f08Other.id)});
              return true;
            })()`);
            if (!f08Initial) throw new Error('F08 account IPC did not open both assigned windows.');
            const accountWindows = BrowserWindow.getAllWindows().filter((item) => item.getParentWindow() === smokeWindow);
            if (accountWindows.length !== 2) throw new Error('F08 did not open distinct visible account windows.');
            // The target page can replace BrowserWindow's title after load.
            // Identify each account window by its distinct managed preview origin.
            const adminWindow = accountWindows.find((item) => new URL(item.webContents.getURL()).origin === new URL(f08FirstRun.url).origin);
            const userWindow = accountWindows.find((item) => new URL(item.webContents.getURL()).origin === new URL(f08SecondRun.url).origin);
            if (!adminWindow || !userWindow || adminWindow.webContents.session === userWindow.webContents.session) throw new Error('F08 account partitions are not isolated.');
            await adminWindow.loadURL(`${f08FirstRun.url}login?as=admin`);
            const f08Admin = await devAccountBrowser!.probe(f08Card.id);
            const f08UnloggedUser = await devAccountBrowser!.probe(f08Other.id);
            if (f08Admin.state !== 'verified' || f08UnloggedUser.state !== 'login-required') throw new Error('F08 real-session login isolation failed.');
            await smokeWindow.webContents.executeJavaScript(`(async () => {
              const panel = () => document.querySelector('.card-drawer .dev-account-panel');
              if (!panel()) throw new Error('F08 account panel is missing for protected-login action.');
              const button = (label) => [...(panel()?.querySelectorAll('button') ?? [])].find((item) => item.textContent?.trim() === label);
              for (let attempt = 0; attempt < 200 && button('Zugang prüfen')?.disabled; attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              const probe = button('Zugang prüfen');
              if (!probe || probe.disabled) throw new Error('F08 identity-check button did not become ready after login.');
              probe.click();
              let save;
              for (let attempt = 0; attempt < 600; attempt++) {
                save = button('Anmeldung für Neustart speichern');
                if (panel()?.textContent?.includes('Konto und Rolle bestätigt') && save && !save.disabled) break;
                await new Promise((resolve) => setTimeout(resolve, 50));
              }
              if (!panel()?.textContent?.includes('Konto und Rolle bestätigt') || !save || save.disabled)
                throw new Error('F08 protected-login opt-in did not become available after identity verification: ' + panel()?.textContent?.slice(0, 500));
              save.click();
              for (let attempt = 0; attempt < 200 && !panel()?.textContent?.includes('Login-Cookies dieses Kontos geschützt'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              if (!panel()?.textContent?.includes('Login-Cookies dieses Kontos geschützt')) throw new Error('F08 protected-login save did not report success: ' + panel()?.textContent?.slice(0, 500));
              return true;
            })()`);
            if (devAccountBrowser!.savedLoginStatus(f08Card.id).state !== 'saved') throw new Error('F08 protected-login state was not stored.');
            devAccountBrowser!.saveSeedConfig({ cardId: f08Card.id, path: '/__branchloom/accounts' });
            await smokeWindow.webContents.executeJavaScript(`(async () => {
              const panel = document.querySelector('.card-drawer .dev-account-panel');
              if (!panel) throw new Error('F08 seed panel is missing.');
              const button = (label) => [...panel.querySelectorAll('button')].find((item) => item.textContent?.trim() === label);
              button('Status aktualisieren')?.click();
              for (let attempt = 0; attempt < 100 && button('Zielkonto prüfen')?.disabled; attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              const section = [...panel.querySelectorAll('details')].find((item) => item.querySelector('summary')?.textContent === 'Testkonto in dieser App anlegen');
              if (!section) throw new Error('F08 visible seed section is missing.');
              section.open = true;
              const check = button('Zielkonto prüfen');
              if (!check || check.disabled) throw new Error('F08 visible seed lookup is unavailable.');
              check.click();
              for (let attempt = 0; attempt < 100 && (!panel.textContent?.includes('Zielkonto fehlt') || !button('Jetzt anlegen') || button('Jetzt anlegen')?.disabled); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              if (!panel.textContent?.includes('Zielkonto fehlt')) throw new Error('F08 visible seed lookup did not see the missing target.');
              const create = button('Jetzt anlegen');
              if (!create || create.disabled) throw new Error('F08 separate creation confirmation is missing.');
              create.click();
              for (let attempt = 0; attempt < 100 && !panel.textContent?.includes('Ziel-App hat die Kontoanlage bestätigt'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              if (!panel.textContent?.includes('Ziel-App hat die Kontoanlage bestätigt')) throw new Error('F08 visible seed creation was not confirmed.');
              return true;
            })()`);
            if (devAccountBrowser!.lastSeedAttempt(f08Card.id, secondAccount.id)?.state !== 'created' || (await devAccountBrowser!.checkSeed(f08Card.id, secondAccount.id)).state !== 'exists') throw new Error('F08 target account did not persist in the live preview.');
            await userWindow.loadURL(`${f08SecondRun.url}login?as=user`);
            if ((await devAccountBrowser!.probe(f08Other.id)).state !== 'verified') throw new Error('F08 second real-session login failed.');
            await devAccountBrowser!.forget(firstAccount.id);
            if ((await devAccountBrowser!.probe(f08Card.id)).state !== 'login-required' || (await devAccountBrowser!.probe(f08Other.id)).state !== 'verified') throw new Error('F08 forget cleared the wrong account session.');
            const grantRevision = devAccountOverview(smokeStore, { projectId: f08Project.id, cardId: f08Other.id }).cardRevision;
            assignDevAccount(smokeStore, { projectId: f08Project.id, cardId: f08Other.id, accountId: null, expectedCardRevision: grantRevision });
            devAccountBrowser!.closeCard(f08Other.id);
            try { await devAccountBrowser!.probe(f08Other.id); throw new Error('F08 revoked account remained available.'); }
            catch (reason) { if (!(reason instanceof Error) || !reason.message.includes('No development account')) throw reason; }
            devEnvironmentRunner!.stop(f08FirstRun.id);
            devEnvironmentRunner!.stop(f08SecondRun.id);
            devAccountBrowser!.closeAll();
            await new Promise<void>((resolve) => { smokeWindow.webContents.once('did-finish-load', () => resolve()); smokeWindow.webContents.reload(); });
            await smokeWindow.webContents.executeJavaScript(`(async () => {
              for (let attempt = 0; attempt < 100 && !document.querySelector('.project-switcher-trigger:not(.is-compact)'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              const trigger = document.querySelector('.project-switcher-trigger:not(.is-compact)');
              if (!(trigger instanceof HTMLButtonElement)) throw new Error('F01 guided project picker is missing.');
              trigger.click();
              for (let attempt = 0; attempt < 100 && !document.querySelector('.project-switcher-panel'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              const projectButton = [...document.querySelectorAll('.project-switcher-panel .project-switcher-project > button:first-child')]
                .find((item) => item.textContent?.includes('Meilenstein-Vorschau'));
              if (!(projectButton instanceof HTMLButtonElement)) throw new Error('F01 guided project is missing from the visible picker.');
              projectButton.click();
              for (let attempt = 0; attempt < 100 && document.querySelector('#project-select')?.value !== ${JSON.stringify(milestoneProjectId)}; attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              if (document.querySelector('#project-select')?.value !== ${JSON.stringify(milestoneProjectId)}) throw new Error('F01 visible project switch did not select the target project.');
              [...document.querySelectorAll('nav[aria-label="Hauptnavigation"] button')].find((item) => item.textContent?.trim() === 'Board')?.click();
              let card;
              for (let attempt = 0; attempt < 100 && !card; attempt++) {
                card = [...document.querySelectorAll('.task-card')].find((item) => item.textContent?.includes('Guided preview smoke card'));
                if (!card) await new Promise((resolve) => setTimeout(resolve, 50));
              }
              if (!(card instanceof HTMLElement)) throw new Error('F01 guided card is not visible: ' + JSON.stringify({
                project: document.querySelector('#project-select')?.value, tasks: [...document.querySelectorAll('.task-card')].slice(0, 8).map((item) => item.textContent?.slice(0, 80)),
                board: document.querySelector('.board-view')?.textContent?.slice(0, 300),
              }));
              card.click();
              for (let attempt = 0; attempt < 100 && !document.querySelector('.card-drawer .card-dev-env'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              const panel = document.querySelector('.card-drawer .card-dev-env');
              // The section stands there before the saved command has been read.
              const compare = () => [...(panel?.querySelectorAll('button') ?? [])].find((item) => item.textContent?.trim() === 'Mit dem Projekt vergleichen');
              for (let attempt = 0; attempt < 100 && !compare(); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              const inspect = compare();
              if (!(inspect instanceof HTMLButtonElement)) throw new Error('F01 guided inspection action is missing.');
              inspect.click();
              for (let attempt = 0; attempt < 100 && !panel?.querySelector('.card-dev-env-guide'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
              if (!panel?.querySelector('.card-dev-env-guide')?.textContent?.includes('Der gespeicherte Startbefehl passt zum Projekt.') || !panel.textContent.includes('Agent fragen')) throw new Error('F01 guided evidence did not render.');
              const start = [...panel.querySelectorAll('button')].find((item) => item.textContent?.includes('Vorschau starten'));
              if (!(start instanceof HTMLButtonElement) || start.disabled) throw new Error('F01 explicit start action is missing.');
              start.click();
              for (let attempt = 0; attempt < 100 && !panel.textContent?.includes('Bereit'); attempt++) await new Promise((resolve) => setTimeout(resolve, 100));
              if (!panel.textContent?.includes('Bereit')) throw new Error('F01 synthetic preview did not become ready through the card action.');
              const audit = await window.studio.devEnvironmentAudit({ projectId: ${JSON.stringify(milestoneProjectId)}, cardId: ${JSON.stringify(guidedCard.id)} });
              if (!audit.some((item) => item.kind === 'start' && item.outcome === 'started')) throw new Error('F01 start approval receipt is missing.');
              const preview = [...panel.querySelectorAll('button')].find((item) => item.textContent?.includes('Vorschau öffnen'));
              if (!(preview instanceof HTMLButtonElement)) throw new Error('F01 ready preview action is missing.');
              const cardRun = await window.studio.cardDevEnvironment(${JSON.stringify(guidedCard.id)});
              if (!cardRun || cardRun.state !== 'ready') throw new Error('F01 card run changed before browser action.');
              preview.click();
              let state;
              for (let attempt = 0; attempt < 100; attempt++) {
                state = await window.studio.browserState();
                if (state.url === cardRun.url) break;
                await new Promise((resolve) => setTimeout(resolve, 50));
              }
              if (state?.url !== cardRun.url) throw new Error('F01 card action opened the wrong browser tab.');
              return true;
            })()`);
            const guidedRun = devEnvironmentRunner!.card(guidedCard.id);
            if (!guidedRun || guidedRun.state !== 'ready' || !guidedRun.managed || !(await (await fetch(guidedRun.url)).text()).includes('Variant A')) throw new Error('F01 guided card preview opened the wrong app.');
            const otherRun = await startApprovedDevEnvironment(smokeStore, devEnvironmentRunner!, { cardId: guidedOther.id, expectedProfileFingerprint: guidedProfile.fingerprint });
            for (let attempt = 0; attempt < 100 && devEnvironmentRunner!.card(guidedOther.id)?.state === 'starting'; attempt++) await new Promise((resolve) => setTimeout(resolve, 100));
            if (devEnvironmentRunner!.card(guidedOther.id)?.state !== 'ready' || guidedRun.port === otherRun.port
              || !(await (await fetch(otherRun.url)).text()).includes('Variant B')) throw new Error('F01 second card did not reuse the profile on a distinct preview.');
            devEnvironmentRunner!.stop(guidedRun.id);
            if (!(await (await fetch(otherRun.url)).text()).includes('Variant B')) throw new Error('F01 stopping the first card stopped the second preview.');
            devEnvironmentRunner!.stop(otherRun.id);
            if (!await safeStorage.isAsyncEncryptionAvailable()) throw new Error('Trello-Smoke: Windows-Verschlüsselung ist nicht verfügbar.');
            const sealed = await safeStorage.encryptStringAsync('branchloom-trello-smoke');
            if ((await safeStorage.decryptStringAsync(sealed)).result !== 'branchloom-trello-smoke') throw new Error('Trello-Smoke: Windows-Verschlüsselung konnte nicht lesen.');
            const png = nativeImage.createFromBuffer(readFileSync(join(smokeDataDirectory!, 'wireframe-mobile.png')));
            const pixels = png.toBitmap();
            let hasDrawing = false;
            for (let offset = 4; offset < pixels.length; offset += 4) {
              if (pixels[offset] !== pixels[0] || pixels[offset + 1] !== pixels[1] || pixels[offset + 2] !== pixels[2]) { hasDrawing = true; break; }
            }
            if (png.isEmpty() || png.getSize().width !== 390 || png.getSize().height !== 844 || !hasDrawing) throw new Error('PNG-Export enthielt keine gezeichnete Mobile-Fläche.');
            writeFileSync(join(smokeDataDirectory!, 'src', 'SettingsDialog.tsx'), 'export function SettingsDialog() { return <dialog open>Settings</dialog>; }\n');
            execFileSync('git', ['-C', smokeDataDirectory!, 'add', '--', 'src/SettingsDialog.tsx'], { windowsHide: true });
            const f10Card = smokeStore.createCard({ projectId: smokeProject.id, columnId: smokeSnapshot.columns[0]!.id, title: 'Build settings dialog', description: 'Choose an existing settings dialog component.' });
            await new Promise<void>((resolve) => { smokeWindow.webContents.once('did-finish-load', () => resolve()); smokeWindow.webContents.reload(); });
            await smokeWindow.webContents.executeJavaScript(`(async () => {
              const cardId = ${JSON.stringify(f10Card.id)};
              const projectId = ${JSON.stringify(smokeProject.id)};
              const origin = ${JSON.stringify(qaUrl)};
              const wait = async (predicate, label) => {
                for (let i = 0; i < 300; i++) { const value = await predicate(); if (value) return value; await new Promise((resolve) => setTimeout(resolve, 50)); }
                throw new Error('F10 UI smoke timed out: ' + label);
              };
              const trigger = await wait(() => document.querySelector('.sidebar-projects .project-switcher-trigger:not(.is-compact)'), 'visible project picker');
              trigger.click();
              const projectChoice = await wait(() => [...document.querySelectorAll('.project-switcher-panel .project-switcher-project > button:first-child')].find((item) => item.getAttribute('aria-label') === 'Smoke-Projekt auswählen'), 'project picker choice');
              projectChoice.click();
              await wait(() => document.querySelector('.sidebar-projects .project-switcher-trigger')?.getAttribute('aria-label') === 'Projekt auswählen: Smoke-Projekt', 'selected project');
              const nav = [...document.querySelectorAll('nav[aria-label="Hauptnavigation"] button')].find((item) => item.textContent?.trim() === 'Board');
              if (!nav) throw new Error('F10 board navigation missing.');
              nav.click();
              const task = await wait(() => document.getElementById('board-card-' + cardId), 'card');
              task.click();
              const panel = await wait(() => document.querySelector('.card-drawer .card-component-choice'), 'component panel');
              panel.querySelector('summary')?.click();
              const suggest = await wait(() => [...panel.querySelectorAll('button')].find((button) => button.textContent?.includes('Aus Kartentext vorschlagen') && !button.disabled), 'suggest button');
              suggest.click();
              const suggestion = await wait(() => [...panel.querySelectorAll('.card-component-choice__suggestions li')].find((item) => item.textContent?.includes('SettingsDialog')), 'source-backed suggestion');
              if (!suggestion.textContent?.includes('src/SettingsDialog.tsx') || !suggestion.textContent.includes('SHA-256')) throw new Error('F10 suggestion source evidence missing.');
              suggestion.querySelector('button')?.click();
              const purpose = await wait(() => panel.querySelector('.card-component-choice__confirm input'), 'manual confirmation');
              const setInput = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
              if (!setInput) throw new Error('F10 input setter missing.');
              setInput.call(purpose, 'Use the existing settings dialog'); purpose.dispatchEvent(new Event('input', { bubbles: true }));
              const confirm = await wait(() => [...panel.querySelectorAll('.card-component-choice__confirm button')].find((button) => !button.disabled), 'confirm button');
              confirm.click();
              await wait(async () => (await window.studio.cardComponentChoiceState(cardId)).choices.length === 1, 'stored choice');
              for (const [label, path] of [['Compact', 'compact'], ['Wide', 'wide']]) {
                const capture = await wait(() => [...panel.querySelectorAll('button')].find((button) => button.textContent?.includes('Beispielroute als Variante erfassen') && !button.disabled), 'capture variant');
                capture.click();
                const form = await wait(() => panel.querySelector('.card-component-choice__variant-form'), 'variant form');
                const inputs = form.querySelectorAll('input');
                if (inputs.length !== 2) throw new Error('F10 variant form inputs missing.');
                setInput.call(inputs[0], label); inputs[0].dispatchEvent(new Event('input', { bubbles: true }));
                setInput.call(inputs[1], origin + 'stories/dialog/' + path); inputs[1].dispatchEvent(new Event('input', { bubbles: true }));
                const submit = await wait(() => form.querySelector('button[type="submit"]:not(:disabled)'), 'variant submit');
                submit.click();
                await wait(async () => (await window.studio.cardComponentChoiceState(cardId)).choices[0]?.variants.some((item) => item.label === label), 'captured ' + label);
              }
              const state = await window.studio.cardComponentChoiceState(cardId);
              if (state.choices[0]?.variants.length !== 2 || !panel.textContent?.includes('Compact') || !panel.textContent.includes('Wide')) throw new Error('F10 two saved variants are not shown on the card.');
              const view = [...panel.querySelectorAll('.card-component-choice__snapshot button')][0];
              view?.click();
              await wait(() => panel.querySelector('.card-component-choice__snapshot img'), 'rendered screenshot');
              return true;
            })()`);

            const f10ReuseCard = smokeStore.createCard({ projectId: smokeProject.id, columnId: smokeSnapshot.columns[0]!.id, title: 'Reuse settings dialog' });
            await new Promise<void>((resolve) => { smokeWindow.webContents.once('did-finish-load', () => resolve()); smokeWindow.webContents.reload(); });
            await smokeWindow.webContents.executeJavaScript(`(async () => {
              const cardId = ${JSON.stringify(f10ReuseCard.id)};
              const wait = async (predicate, label) => { for (let i = 0; i < 300; i++) { const result = await predicate(); if (result) return result; await new Promise((resolve) => setTimeout(resolve, 50)); } throw new Error('F10 library UI smoke timed out: ' + label); };
              const picker = await wait(() => document.querySelector('.sidebar-projects .project-switcher-trigger:not(.is-compact)'), 'project picker');
              picker.click();
              const project = await wait(() => [...document.querySelectorAll('.project-switcher-panel .project-switcher-project > button:first-child')].find((item) => item.getAttribute('aria-label') === 'Smoke-Projekt auswählen'), 'project');
              project.click();
              await wait(() => document.querySelector('.sidebar-projects .project-switcher-trigger')?.getAttribute('aria-label') === 'Projekt auswählen: Smoke-Projekt', 'selected project');
              const nav = await wait(() => [...document.querySelectorAll('nav[aria-label="Hauptnavigation"] button')].find((item) => item.textContent?.trim() === 'Board'), 'board navigation');
              nav.click();
              const task = await wait(() => document.getElementById('board-card-' + cardId), 'card');
              task.click();
              const panel = await wait(() => document.querySelector('.card-drawer .card-component-choice'), 'component panel');
              panel.querySelector('summary')?.click();
              const libraryButton = await wait(() => [...panel.querySelectorAll('button')].find((item) => item.textContent?.includes('Im Projekt verwendet')), 'library button');
              libraryButton.click();
              const source = await wait(() => [...panel.querySelectorAll('.card-component-choice__library li')].find((item) => item.textContent?.includes('SettingsDialog')), 'source row');
              if (!source.textContent?.includes('src/SettingsDialog.tsx') || !source.textContent.includes('SHA-256') || !source.textContent.includes('Compact') || !source.textContent.includes('Wide')) throw new Error('F10 project library omitted source or QA evidence.');
              const snapshot = [...source.querySelectorAll('button')].find((item) => item.textContent?.includes('Gerenderte Variante ansehen'));
              snapshot?.click();
              await wait(() => source.querySelector('.card-component-choice__snapshot img'), 'QA screenshot');
              const inspect = [...source.querySelectorAll('button')].find((item) => item.textContent?.includes('Für diese Karte prüfen'));
              if (!(inspect instanceof HTMLButtonElement) || inspect.disabled) throw new Error('F10 source cannot be inspected for another card.');
              inspect.click();
              const purpose = await wait(() => panel.querySelector('.card-component-choice__confirm input'), 'purpose');
              const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
              if (!setter) throw new Error('F10 input setter missing.');
              setter.call(purpose, 'Reuse the reviewed settings dialog'); purpose.dispatchEvent(new Event('input', { bubbles: true }));
              const confirm = await wait(() => [...panel.querySelectorAll('.card-component-choice__confirm button')].find((item) => !item.disabled), 'confirmation');
              confirm.click();
              const state = await wait(async () => { const current = await window.studio.cardComponentChoiceState(cardId); return current.choices.length ? current : null; }, 'saved choice');
              if (state.choices[0]?.name !== 'SettingsDialog' || state.choices[0]?.variants.length !== 0) throw new Error('F10 reuse copied old QA variants or saved the wrong source.');
              return true;
            })()`);
            await runF06VisibleSmoke(smokeWindow, smokeStore, milestoneProjectId);

            const f04SourceCard = smokeStore.createCard({ projectId: smokeProject.id, columnId: smokeSnapshot.columns[0]!.id, title: 'F04 source navigation' });
            const f04CandidateCard = smokeStore.createCard({ projectId: smokeProject.id, columnId: smokeSnapshot.columns[0]!.id, title: 'F04 candidate navigation' });
            const f04SourceText = 'Navigation must be visible at widths up to 768 px.';
            const f04CandidateText = 'Navigation must not be visible at widths up to 768 px.';
            const f04SourceCriterion = createCardCriterion(smokeStore, { cardId: f04SourceCard.id, text: f04SourceText }).at(-1)!;
            addRequirementClaim(smokeStore, { projectId: smokeProject.id, cardId: f04SourceCard.id, criterionId: f04SourceCriterion.id,
              component: 'Navigation', scope: 'Widths up to 768 px', property: 'Visibility', stance: 'required',
              expectedCardRevision: requirementConflictBoard(smokeStore, smokeProject.id).cardRevisions[f04SourceCard.id]! });
            const f04CandidateCriterion = createCardCriterion(smokeStore, { cardId: f04CandidateCard.id, text: f04CandidateText }).at(-1)!;
            await new Promise<void>((resolve) => { smokeWindow.webContents.once('did-finish-load', () => resolve()); smokeWindow.webContents.reload(); });
            await smokeWindow.webContents.executeJavaScript(`(async () => {
              const projectId = ${JSON.stringify(smokeProject.id)};
              const sourceId = ${JSON.stringify(f04SourceCard.id)};
              const candidateId = ${JSON.stringify(f04CandidateCard.id)};
              const criterionId = ${JSON.stringify(f04CandidateCriterion.id)};
              const sourceText = ${JSON.stringify(f04SourceText)};
              const candidateText = ${JSON.stringify(f04CandidateText)};
              const wait = async (predicate, label) => { for (let i = 0; i < 300; i++) { const result = await predicate(); if (result) return result; await new Promise((resolve) => setTimeout(resolve, 50)); } throw new Error('F04 UI smoke timed out: ' + label); };
              const picker = await wait(() => document.querySelector('.sidebar-projects .project-switcher-trigger:not(.is-compact)'), 'visible project picker');
              picker.click();
              const project = await wait(() => [...document.querySelectorAll('.project-switcher-panel .project-switcher-project > button:first-child')].find((item) => item.getAttribute('aria-label') === 'Smoke-Projekt auswählen'), 'project');
              project.click();
              await wait(() => document.querySelector('.sidebar-projects .project-switcher-trigger')?.getAttribute('aria-label') === 'Projekt auswählen: Smoke-Projekt', 'selected project');
              const nav = await wait(() => [...document.querySelectorAll('nav[aria-label="Hauptnavigation"] button')].find((item) => item.querySelector('.nav-label')?.textContent?.trim() === 'Entscheidungen'), 'decisions navigation');
              nav.click();
              const panel = await wait(() => document.querySelector('.requirement-conflicts'), 'conflict panel');
              const hint = await wait(() => [...panel.querySelectorAll('.requirement-conflicts__suggestions article')].find((item) => item.textContent?.includes(candidateText)), 'new criterion hint');
              if (!hint.textContent?.includes(sourceText) || !hint.textContent.includes('Vermuteter Bereich: Widths up to 768 px') || !hint.textContent.includes('Unsicher:')) throw new Error('F04 hint omitted source, scope or uncertainty.');
              [...hint.querySelectorAll('button')].find((item) => item.textContent?.includes('Regelmarkierung prüfen'))?.click();
              const setup = await wait(() => panel.querySelector('.requirement-conflicts__setup[open]'), 'review form');
              await wait(() => setup.querySelectorAll('select')[1]?.value === criterionId, 'candidate criterion selected');
              const mark = await wait(() => setup.querySelector('button[type="submit"]:not(:disabled)'), 'mark rule button');
              mark.click();
              const conflict = await wait(async () => (await window.studio.requirementConflictBoard(projectId)).conflicts.find((item) =>
                [item.left.cardId, item.right.cardId].includes(sourceId) && [item.left.cardId, item.right.cardId].includes(candidateId)), 'classified conflict');
              const row = await wait(() => [...panel.querySelectorAll('.requirement-conflicts__item')].find((item) => item.textContent?.includes(candidateText)), 'visible conflict');
              if (!row.textContent?.includes(sourceText)) throw new Error('F04 conflict omitted source statement.');
              [...row.querySelectorAll('button')].find((item) => item.textContent?.includes('Hinweis entscheiden'))?.click();
              const form = await wait(() => row.querySelector('.requirement-conflicts__resolve'), 'decision form');
              const choice = form.querySelector('select');
              const reason = form.querySelector('input');
              const selectSetter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')?.set;
              const inputSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
              if (!choice || !reason || !selectSetter || !inputSetter) throw new Error('F04 decision controls missing.');
              selectSetter.call(choice, 'dismissed'); choice.dispatchEvent(new Event('change', { bubbles: true }));
              inputSetter.call(reason, 'Different navigation instances in this synthetic scenario.'); reason.dispatchEvent(new Event('input', { bubbles: true }));
              const submit = await wait(() => form.querySelector('button[type="submit"]:not(:disabled)'), 'decision submit');
              submit.click();
              await wait(async () => (await window.studio.requirementConflictBoard(projectId)).conflicts.find((item) => item.pairKey === conflict.pairKey)?.decision?.status === 'dismissed', 'saved dismissal');
              if ((await window.studio.cardCriteria(sourceId)).find((item) => item.id === conflict.left.criterionId || item.id === conflict.right.criterionId)?.text !== sourceText ||
                (await window.studio.cardCriteria(candidateId)).find((item) => item.id === criterionId)?.text !== candidateText) throw new Error('F04 decision changed a source statement.');
              return true;
            })()`);

            const f05Root = join(smokeDataDirectory!, 'f05-question-project');
            mkdirSync(f05Root, { recursive: true });
            const f05AgentPath = join(f05Root, 'question-agent.cjs');
            writeFileSync(join(f05Root, 'README.md'), 'Synthetic shared-question acceptance project.\n');
            writeFileSync(f05AgentPath, [
              "const { randomUUID } = require('node:crypto');",
              '(async () => {',
              '  const response = await fetch(process.env.BRANCHLOOM_AGENT_QUESTION_URL, {',
              "    method: 'POST', headers: { Authorization: 'Bearer ' + process.env.BRANCHLOOM_AGENT_QUESTION_TOKEN, 'Content-Type': 'application/json' },",
              "    body: JSON.stringify({ requestId: randomUUID(), question: 'Can members edit archived projects?' })",
              '  });',
              "  if (!response.ok) throw new Error('Question tool returned ' + response.status);",
              "  console.log('F05_QUESTION_POSTED');",
              "  let received = '';",
              "  process.stdin.on('data', (chunk) => { received += String(chunk); if (received.includes('Archived projects are read-only.')) { console.log('F05_ANSWER_RECEIVED'); process.exit(0); } });",
              '  process.stdin.resume();',
              "})().catch((error) => { console.error(error.message); process.exit(1); });",
            ].join('\n'));
            execFileSync('git', ['init', '-q', f05Root], { windowsHide: true });
            execFileSync('git', ['-C', f05Root, 'add', 'README.md', 'question-agent.cjs'], { windowsHide: true });
            execFileSync('git', ['-C', f05Root, '-c', 'user.name=Branchloom Smoke', '-c', 'user.email=smoke@example.invalid', 'commit', '-qm', 'Synthetic F05 project'], { windowsHide: true });
            smokePhase = 'QUESTIONS';
            const f05Project = smokeStore.createProject({ name: 'F05 Fragenprojekt', path: f05Root });
            setProjectRunCapacity(smokeStore, { projectId: f05Project.id, capacity: 3 });
            const f05Agent = smokeStore.saveAgent({ name: 'F05 synthetic question agent', kind: 'custom', command: 'node', args: [f05AgentPath], model: null, enabled: true });
            const f05Column = smokeStore.snapshot(f05Project.id).columns[0]!.id;
            const f05Cards = ['Frontend', 'Backend', 'Unrelated'].map((title) => smokeStore.createCard({ projectId: f05Project.id, columnId: f05Column, title }));
            const f05Runs = f05Cards.map((card) => runner!.start({ cardId: card.id, agentId: f05Agent.id, prompt: '', mode: 'one-shot', useWorktree: true }));
            let f05Questions = agentQuestions(smokeStore, f05Project.id);
            for (let attempt = 0; attempt < 200 && f05Questions.length < 3; attempt++) {
              await new Promise((resolve) => setTimeout(resolve, 100));
              f05Questions = agentQuestions(smokeStore, f05Project.id);
            }
            if (f05Questions.length !== 3 || f05Runs.some((run) => smokeStore.session(run.id).state !== 'running')) {
              throw new Error('F05 three live CLI questions were not available for the visible inbox test.');
            }
            await new Promise<void>((resolve) => { smokeWindow.webContents.once('did-finish-load', () => resolve()); smokeWindow.webContents.reload(); });
            await smokeWindow.webContents.executeJavaScript(`(async () => {
              const projectId = ${JSON.stringify(f05Project.id)};
              const firstIds = ${JSON.stringify(f05Questions.filter((item) => f05Cards.slice(0, 2).some((card) => card.id === item.cardId)).map((item) => item.id))};
              const thirdId = ${JSON.stringify(f05Questions.find((item) => item.cardId === f05Cards[2]!.id)!.id)};
              const wait = async (predicate, label) => {
                for (let i = 0; i < 300; i++) { const result = await predicate(); if (result) return result; await new Promise((resolve) => setTimeout(resolve, 50)); }
                throw new Error('F05 UI smoke timed out: ' + label);
              };
              const picker = await wait(() => document.querySelector('.sidebar-projects .project-switcher-trigger:not(.is-compact)'), 'project picker');
              picker.click();
              const choice = await wait(() => [...document.querySelectorAll('.project-switcher-panel .project-switcher-project > button:first-child')].find((item) => item.getAttribute('aria-label') === 'F05 Fragenprojekt auswählen'), 'question project');
              choice.click();
              await wait(() => document.querySelector('.sidebar-projects .project-switcher-trigger')?.getAttribute('aria-label') === 'Projekt auswählen: F05 Fragenprojekt', 'selected question project');
              const nav = await wait(() => [...document.querySelectorAll('nav[aria-label="Hauptnavigation"] button')].find((item) => item.querySelector('.nav-label')?.textContent?.trim() === 'Entscheidungen'), 'Decisions navigation');
              nav.click();
              const panel = await wait(() => document.querySelector('.agent-questions'), 'question inbox');
              const suggestion = await wait(() => panel.querySelector('.agent-question-suggestions button'), 'sourced question suggestion');
              suggestion.click();
              const compose = await wait(() => panel.querySelector('.agent-question-compose'), 'recipient review');
              await wait(() => compose.querySelectorAll('.agent-question-recipients li').length === 3, 'three suggested recipients');
              const omit = compose.querySelector('button[aria-label="Frage von Unrelated abwählen"]');
              if (!omit) throw new Error('F05 unrelated recipient cannot be removed.');
              omit.click();
              await wait(() => compose.querySelectorAll('.agent-question-recipients li').length === 2, 'two reviewed recipients');
              if (!firstIds.every((id) => panel.querySelector('[data-agent-question-id="' + id + '"] input[type="checkbox"]')?.checked)
                || panel.querySelector('[data-agent-question-id="' + thirdId + '"] input[type="checkbox"]')?.checked) throw new Error('F05 recipient selection is incorrect.');
              const answer = compose.querySelector('textarea');
              const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set;
              if (!answer || !setter) throw new Error('F05 answer editor missing.');
              setter.call(answer, 'Archived projects are read-only.'); answer.dispatchEvent(new Event('input', { bubbles: true }));
              const send = await wait(() => [...compose.querySelectorAll('button')].find((item) => item.textContent?.includes('Einmal beantworten') && !item.disabled), 'answer button');
              send.click();
              const saved = await wait(async () => {
                const rows = await window.studio.agentQuestions(projectId);
                return firstIds.every((id) => rows.find((item) => item.id === id)?.delivery === 'delivered') ? rows : null;
              }, 'two delivered answers');
              if (saved.find((item) => item.id === thirdId)?.answer !== null || saved.find((item) => item.id === thirdId)?.delivery !== 'open'
                || saved.filter((item) => firstIds.includes(item.id)).some((item) => item.answer !== 'Archived projects are read-only.' || item.answerSource !== 'user')
                || new Set(saved.filter((item) => firstIds.includes(item.id)).map((item) => item.answerId)).size !== 1) {
                throw new Error('F05 answer did not stay scoped to two original questions.');
              }
              await wait(() => firstIds.every((id) => panel.querySelector('[data-agent-question-id="' + id + '"]')?.textContent?.includes('An diese Sitzung zugestellt')), 'visible delivery status');
              return true;
            })()`);
            await smokeWindow.webContents.executeJavaScript(`(async () => {
              const projectId = ${JSON.stringify(f05Project.id)};
              const questionId = ${JSON.stringify(f05Questions.find((item) => item.cardId === f05Cards[2]!.id)!.id)};
              const wait = async (predicate, label) => {
                for (let i = 0; i < 100; i++) { const result = await predicate(); if (result) return result; await new Promise((resolve) => setTimeout(resolve, 50)); }
                throw new Error('F05 single-answer UI smoke timed out: ' + label);
              };
              const panel = await wait(() => document.querySelector('.agent-questions'), 'question inbox');
              const row = await wait(() => panel.querySelector('[data-agent-question-id="' + questionId + '"]'), 'remaining question');
              const choose = [...row.querySelectorAll('button')].find((button) => button.textContent?.trim() === 'Antworten');
              if (!choose) throw new Error('F05 single question answer action missing.');
              choose.click();
              const compose = await wait(() => panel.querySelector('.agent-question-compose'), 'single recipient review');
              await wait(() => compose.querySelectorAll('.agent-question-recipients li').length === 1, 'one exact recipient');
              const answer = compose.querySelector('textarea');
              const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set;
              if (!answer || !setter) throw new Error('F05 single answer editor missing.');
              setter.call(answer, 'Archived projects are read-only.'); answer.dispatchEvent(new Event('input', { bubbles: true }));
              const send = await wait(() => [...compose.querySelectorAll('button')].find((button) => button.textContent?.includes('Antwort senden') && !button.disabled), 'single send action');
              send.click();
              await wait(async () => (await window.studio.agentQuestions(projectId)).find((item) => item.id === questionId)?.delivery === 'delivered', 'single answer delivered');
              return true;
            })()`);
            for (let attempt = 0; attempt < 100 && f05Runs.some((run) => smokeStore.session(run.id).state === 'running'); attempt++) {
              await new Promise((resolve) => setTimeout(resolve, 100));
            }
            if (f05Runs.some((run) => smokeStore.session(run.id).state !== 'exited' || !smokeStore.session(run.id).output.includes('F05_ANSWER_RECEIVED'))) {
              throw new Error('F05 live CLI recipients did not acknowledge the terminal message.');
            }
            await runF03Acceptance(smokeWindow, smokeStore, smokeDataDirectory!);
            process.stdout.write('STUDIO_SMOKE_OK\n');
            app.quit();
          }).catch(failSmoke);
        });
        smokeWindow.webContents.reload();
      }).catch(failSmoke);
    }).catch(failSmoke); });
    window.webContents.once('did-fail-load', (_event, code, description) => {
      console.error(`STUDIO_SMOKE_FAILED (${code}): ${description}`);
      app.exit(1);
    });
  }
  window.on('closed', () => { stopAllTeamDraftWatches(); devAccountBrowser?.closeAll(); designInspector?.dispose(); designInspector = null; browser?.dispose(); browser = null; window = null; });
}

function configureReleaseUpdater(deviceIdle: () => boolean): void {
  // Forge ZIPs and source runs have no NSIS update feed. Only an installed
  // package containing electron-builder's update configuration can update.
  const supported = process.platform === 'win32' && app.isPackaged && !distributionOrigin && !smoke && !devDataDirectory
    && existsSync(join(process.resourcesPath, 'app-update.yml'));
  if (supported) {
    autoUpdater.autoDownload = false;
    autoUpdater.autoInstallOnAppQuit = false;
    autoUpdater.allowPrerelease = false;
    autoUpdater.allowDowngrade = false;
    autoUpdater.disableWebInstaller = true;
  }
  releaseUpdater = new ReleaseUpdateController(supported ? {
    check: async () => { await autoUpdater.checkForUpdates(); },
    download: async () => { await autoUpdater.downloadUpdate(); },
    // The user explicitly chose Update in Branchloom. Keep NSIS silent here so
    // the branded in-app progress surface hands off directly to the new app.
    install: () => {
      // Windows must not start a reminder check from files that the installer is replacing.
      void Promise.resolve(reminderDesktop?.pause(new Date(Date.now() + 10 * 60_000))).catch(() => undefined)
        .then(() => { appClosing.allow(); autoUpdater.quitAndInstall(true, true); });
    },
    onAvailable: (callback) => { autoUpdater.on('update-available', (info) => callback(info.version)); },
    onCurrent: (callback) => { autoUpdater.on('update-not-available', callback); },
    onProgress: (callback) => { autoUpdater.on('download-progress', (info) => callback(info.percent)); },
    onError: (callback) => { autoUpdater.on('error', callback); },
  } : null, app.getVersion(), (state) => {
    if (window && !window.isDestroyed()) window.webContents.send('studio:release-update-state', state);
  }, () => {
    if (!store || !deviceIdle()) return false;
    return !store.db.prepare(`SELECT 1 FROM sessions WHERE state = 'running'
      UNION ALL SELECT 1 FROM command_terminals WHERE state = 'running'
      UNION ALL SELECT 1 FROM dev_environment_runs WHERE state IN ('starting','ready')
      UNION ALL SELECT 1 FROM workflows WHERE state = 'running'
      UNION ALL SELECT 1 FROM project_queues WHERE state = 'running' LIMIT 1`).get();
  }, async () => !!window && !window.isDestroyed() && hasUnsaved(window, questionOpen));
  if (supported) {
    releaseStartTimer = setTimeout(() => { void releaseUpdater.check(); }, 8_000);
    releaseStartTimer.unref();
    releaseCheckTimer = setInterval(() => { void releaseUpdater.check(); }, 6 * 60 * 60 * 1_000);
    releaseCheckTimer.unref();
  }
}

if (ownsSharedProfile && reminderCheck) void app.whenReady().then(checkRemindersWithoutWindow);
else if (ownsSharedProfile) app.whenReady().then(async () => {
  const directory = app.getPath('userData');
  mkdirSync(directory, { recursive: true });
  const profile = join(directory, 'studio.sqlite');
  const firstStart = !existsSync(profile);
  // Development builds can change the startup migrations without changing the app version.
  const build = app.isPackaged ? app.getVersion() : app.getVersion() + '-' + statSync(require.resolve('./store')).mtimeMs;
  await protectLocalProfile(directory, build);
  store = new StudioStore(profile);
  releaseNews = new ReleaseNews(store.db, app.getVersion(), firstStart);
  recoverCardMerges(store);
  projectStaticPreviewManager = new ProjectStaticPreviewManager(store);
  agentCardMetadataBridge = new AgentCardMetadataBridge(store, (sessionId, cardId, kind) => {
    if (window && !window.isDestroyed()) window.webContents.send('studio:session-event', {
      sessionId, cardId, type: 'state', data: kind === 'question' ? 'Agent question recorded' : kind === 'handoff' ? 'Handoff recorded' : kind === 'rules' ? 'Rule suggested' : 'Card metadata updated', state: 'running',
    } satisfies SessionEvent);
  }, 0, (error) => console.error('[Branchloom] optional agent card metadata bridge unavailable', error), (sessionId, found) => runner?.noteMissing(sessionId, found), (sessionId, found) => runner?.noteRules(sessionId, found) ?? 0);
  void agentCardMetadataBridge.start().catch(() => undefined);
  agentBrowserBridge = new AgentBrowserBridge(store, inspectAgentBrowserPage);
  agentBrowserBridge.setLiveBrowser(new AgentBrowserLive());
  teamAgentBridge = new TeamAgentBridge();
  await teamAgentBridge.start().catch(() => console.error('[Branchloom] team coordination bridge unavailable'));
  void agentBrowserBridge.start().catch((error) => console.error('[Branchloom] optional agent browser bridge unavailable', error));
  installIpc();
  void teamLocalService?.resumeSavedHost().catch((error: unknown) =>
    console.error('[Branchloom] saved local team coordinator could not restart', error));
  try { finishEarlierAdoptions(store); }
  catch (error) { console.error('[Branchloom] cards adopted earlier could not be finished', error); }
  if (process.platform !== 'darwin') addZoomKeys();
  createWindow();
  if (!firstStart) {
    try { pruneLocalBackups(directory); }
    catch { console.warn('[Branchloom] could not rotate local database backups'); }
  }
  queueEngine.resumeIdleAfterRestart();
  // Folders of earlier adoptions, for example after the app was closed in between.
  setTimeout(() => { if (store) void finishAttempts(store).catch(() => undefined); }, 30_000).unref();
  integrationAutoTimer = setInterval(() => {
    if (!store) return;
    try {
      const adopted = advanceAutomaticIntegrations(store);
      if (adopted.length) void finishAttempts(store, adopted.map(item => item.cardId)).catch(() => undefined);
      for (const item of adopted) boardChanged(store, item.projectId, [item.cardId]);
      queueEngine.checkWaiting();
    }
    catch (error) { console.error('[Branchloom] automatic integration scan failed', error); }
  }, 10_000);
  integrationAutoTimer.unref();
  app.on('activate', () => { if (!window) createWindow(); });
}).catch(async (error: unknown) => {
  console.error('[Branchloom] startup failed', error);
  try {
    if (!smoke) await showProfileRecovery(app.getPath('userData'));
  } finally { app.quit(); }
});
else app.quit();

app.on('before-quit', () => {
  for (const projectId of [...projectStaticPreviewWindows.keys()]) closeProjectStaticPreviewWindow(projectId);
  projectStaticPreviewManager?.dispose();
  projectStaticPreviewManager = null;
  stopAllTeamDraftWatches();
  void teamLocalService?.close();
  teamLocalService = null;
  teamReviewHttp?.close();
  teamReviewHttp = null;
  tailnetReviewHttp?.close();
  tailnetReviewHttp = null;
  tailnetReviewIp = null;
  teamBoardHttp?.close();
  teamBoardHttp = null;
  tailnetBoardHttp?.close();
  tailnetBoardHttp = null;
  tailnetBoardIp = null;
  if (releaseStartTimer) clearTimeout(releaseStartTimer);
  if (releaseCheckTimer) clearInterval(releaseCheckTimer);
  if (integrationAutoTimer) clearInterval(integrationAutoTimer);
  trelloSignIn?.cancel();
  trelloSignIn = null;
  smokeQaServer?.close();
  smokeQaServer = null;
  queueEngine?.dispose();
  recoveryMonitor?.dispose();
  recoveryMonitor = null;
  answerPauseMonitor?.dispose();
  answerPauseMonitor = null;
  usageLimitMonitor?.dispose();
  usageLimitMonitor = null;
  leftoverMonitor?.dispose();
  leftoverMonitor = null;
  browser?.dispose();
  browser = null;
  designInspector?.dispose();
  designInspector = null;
  runner?.dispose();
  runner = null;
  agentCardMetadataBridge?.close();
  agentCardMetadataBridge = null;
  agentBrowserBridge?.close();
  agentBrowserBridge = null;
  teamAgentBridge?.close();
  teamAgentBridge = null;
  commandRunner?.dispose();
  commandRunner = null;
  devEnvironmentRunner?.dispose();
  devEnvironmentRunner = null;
  cardPages = null;
  devAccountBrowser?.dispose();
  devAccountBrowser = null;
  apiContractHttp?.dispose();
  apiContractHttp = null;
});

app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
app.on('will-quit', () => {
  // The final renderer polls and the before-quit cancellation handlers still use the store.
  // Close it once every window is gone, before removing any disposable profile.
  feedback?.recorder.dispose();
  store?.close();
  store = null;
  if (smokeDataDirectory) {
    try { rmSync(smokeDataDirectory, { recursive: true, force: true }); } catch { /* OS may still hold a cache file briefly. */ }
  }
});
