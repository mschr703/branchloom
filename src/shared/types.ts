import type { TeamAgentScope, TeamAgentSetup, PublishTeamAgentBase, TeamAgentStartGrant, TeamAgentStartResult } from './team-agent-setup';
import type { ConflictRadarResult, ProjectConflictRadarResult } from './conflict-radar';
import type { CardMemoryRequest, CardMemoryPreview } from './card-memory';
import type { DraftTurn, TaskDraftReply } from './task-draft';
import type { ProjectChatInput, ProjectChatReply } from './project-chat';
import type { CardDiffPreview, CardDiffView, CreateReviewComment, ExpandCardDiff, ExpandedCardDiff, ReviewComment } from './diff-review';
import type { ChangelogPeriod, ChangelogScope, ProjectChangelog } from './changelog';
import type { CommunityPage } from './community-page';
import type { ThemeTokenInventory, ThemeTokenDefinition, ThemeTokenEditPreview, ThemeTokenEditResult } from './theme-tokens';
import type { CreateReviewRuleFromComment, ReviewRule, UpdateReviewRule } from './review-rules';
import type { DecideDecisionDraft, KeepDecision, ProjectDecision, ProjectDecisions } from './decisions';
import type { DecideRuleSuggestion, RuleSuggestion } from './rule-suggestions';
import type { ReviewInboxPage, ReviewInboxQuery, AcknowledgeReviewInboxComment, AcknowledgeQaInboxReport, AcknowledgeGuestInboxComment } from './review-inbox';
import type { CreateOutputErrorCard, OutputErrorPreview, OutputErrorSourceKind } from './output-errors';
import type { WhiteboardImpact, WhiteboardDirectImporter } from './whiteboard-impact';
import type { DesignElementPreviewInput, DesignInspectionState, DesignSelection, ThemePreviewInput } from './design-inspection';
import type { WhiteboardDiscussionInput, WhiteboardDiscussionReply } from './whiteboard-discussion';
import type { DesignStateRoute, DesignStateRouteInput, DesignStateRouteKey } from './design-state-routes';
import type { DesignA11yCheck } from './design-a11y';
import type { DesignViewportResult } from './design-viewports';
import type { ComponentCatalog } from './component-catalog';
import type { ComponentRecommendationResult } from './component-recommendations';
import type { AddCardComponentChoice, AddCardComponentVariant, CardComponentChoiceState, ProjectComponentLibrary } from './card-component-choice';
import type { GlobalInboxPage, GlobalInboxQuery } from './global-inbox';
import type { QaGitEvidence } from './qa-git-evidence';
import type { CardCriterion, CardCriterionEvidenceKind } from './card-acceptance';
import type { IdeaMatchKind, IdeaMatchPreview } from './idea-matches';
import type { SessionRunEvidence } from './session-evidence';
import type { EditRunHandoff, RunHandoff } from './run-handoff';
import type { CardStartRequest, StartPackagePreview } from './start-package';
import type { AgentHandoffPreview, AgentHandoffReceipt, AgentHandoffSelection } from './agent-handoff';
import type { CardWireframe, CardWireframeKey, ProjectWireframeIndex, SaveCardWireframeInput, WireframeArtboard, WireframeProposal } from './card-wireframe';
import type { SaveWireframeComponentInput, WireframeComponent } from './wireframe-components';
import type { SessionRecoveryState } from './session-recovery';
import type { DirectReviewRoute } from './direct-auto-review';
import type { CardRunGate } from './parallel-runs';
import type { ProjectMemoryIndexStatus, ProjectMemorySearch, ProjectMemorySearchInput, ProjectMemorySourceDetail, ProjectMemorySourceInput } from './project-memory-index';
import type { ReleaseUpdateState } from './release-update';
import type { ReleaseNewsState } from './release-news';
import type { UsageSessionPage } from './usage';
import type { IntegrationItem } from './integration-queue';
import type { AgentQuestion, AnswerAgentQuestions } from './agent-questions';
import type { ConfirmTaskRevisionInput, TaskRevisionCleanupPreview, TaskRevisionHistory } from './task-revisions';
import type { CardConversation, CardConversationKey, CreateConversationCardInput, SendCardMessageInput, TakenBackCardMessage } from './card-conversation';

export type SessionState = 'running' | 'exited' | 'failed' | 'stopped';
export type WorkflowState = 'draft' | 'running' | 'paused' | 'done' | 'cancelled';
export type QueueState = 'off' | 'running' | 'paused';
export type CardPriority = 'none' | 'low' | 'medium' | 'high' | 'urgent';
export type ColumnEffort = 'low' | 'medium' | 'high' | 'xhigh' | 'max' | 'ultra';

export interface Project { id: string; name: string; path: string; createdAt: string }
export interface ProjectGroup { id: string; name: string }
export type ProjectSort = 'name' | 'newest';
export interface ProjectOrganization { groups: ProjectGroup[]; assignments: Record<string, string>; sort: ProjectSort }
export type WhiteboardReference = { kind: 'card'; cardId: string } | { kind: 'idea'; ideaId: string } | { kind: 'folder' | 'file'; path: string };
export type WhiteboardNodeShape = 'card' | 'step' | 'decision' | 'terminator' | 'document' | 'data' | 'note' | 'text';
export const MAX_WHITEBOARD_IMAGE_SOURCE_BYTES = 4 * 1024 * 1024;
export interface WhiteboardChecklistItem { id: string; text: string; done: boolean }
export interface WhiteboardNode { id: string; projectId: string; title: string; description: string; x: number; y: number; width: number | null; height: number | null; shape: WhiteboardNodeShape; reference: WhiteboardReference | null; linkedTask?: { cardId: string; columnId: string; columnName: string; archived: boolean } | null; sourceIdeaId?: string | null; materialUrl?: string | null; contentKind?: 'plain' | 'checklist' | 'image'; checklistItems?: WhiteboardChecklistItem[]; checklistError?: boolean; planState?: 'draft' | 'accepted'; sectionId?: string | null; /** The sub-board it lies on. Missing on the main board. */ boardId?: string; /** This box opens a level of its own. */ subBoard?: true; createdAt: string; updatedAt: string }
export interface WhiteboardTaskPromotionInput {
  projectId: string; nodeId: string; columnId: string;
  /** The reviewed selection explicitly includes accepting the local draft with its new card. */
  acceptDraft?: true;
}
export interface WhiteboardTaskPromotionPreview { projectId: string; nodeId: string; nodeUpdatedAt: string; mode: 'create' | 'link'; title: string; description: string; cardId: string | null; sourceIdeaId: string | null; columnId: string; columnName: string; synthesisSources?: IdeaCardConversionPreview['synthesisSources']; previewToken: string }
export interface IdeaCardConversionPreview { projectId: string; ideaId: string; ideaUpdatedAt: string; requestedColumnId: string; afterCardId?: string | null; placementLabel?: string; mode: 'create' | 'link'; title: string; description: string; cardId: string | null; columnId: string; columnName: string; archived: boolean; synthesisSources?: Array<{ id: string; title: string; reviewedUpdatedAt: string; currentUpdatedAt: string | null; currentDisposition: 'open' | 'processed' | 'merged' | 'missing' }>; previewToken: string }
export interface WhiteboardSection { id: string; projectId: string; title: string; x: number; y: number; width: number; height: number; layout?: 'column'; boardId?: string; createdAt: string; updatedAt: string }
export type WhiteboardLineStyle = 'solid' | 'dashed';
export type WhiteboardEndMarker = 'none' | 'arrow';
export interface WhiteboardEdge { id: string; projectId: string; sourceId: string; targetId: string; label: string; lineStyle: WhiteboardLineStyle; endMarker: WhiteboardEndMarker; planState?: 'draft' | 'accepted'; createdAt: string; updatedAt: string; cardId: string | null; runDependency?: { childCardId: string; prerequisiteCardId: string } | null }
export interface WhiteboardEdgeDependencyPreview { projectId: string; edgeId: string; edgeUpdatedAt: string; direction: 'source-before-target' | 'target-before-source'; sourceCardId: string; sourceTitle: string; targetCardId: string; targetTitle: string; childCardId: string; prerequisiteCardId: string; previewToken: string }
export interface WhiteboardFreeLine { id: string; projectId: string; x1: number; y1: number; x2: number; y2: number; lineStyle: WhiteboardLineStyle; endMarker: WhiteboardEndMarker; label: string; boardId?: string; createdAt: string; updatedAt: string }
export interface WhiteboardSnapshot { nodes: WhiteboardNode[]; edges: WhiteboardEdge[]; sections?: WhiteboardSection[]; history?: import('./whiteboard-history').WhiteboardHistoryState; /** Cards that do not wait for a place. */ hiddenCardIds?: string[] }
export interface WhiteboardCardNodeLinks { nodes: Array<{ id: string; planState: 'draft' | 'accepted' }>; total: number }
export type ColumnTint = 'default' | 'lilac' | 'blue' | 'sand' | 'coral';
export interface Column { id: string; projectId: string; name: string; position: number; autoStart: boolean; agentId: string | null; model: string | null; effort: ColumnEffort | null; tint?: ColumnTint; purpose?: string; symbol?: import('./column-plan').ColumnSymbol }
export interface Card { id: string; projectId: string; columnId: string; title: string; description: string; priority: CardPriority; labels: string[]; wireframeRequired: boolean; position: number; createdAt: string; updatedAt: string; archivedAt: string | null; assigneeMemberId: string | null; plannedDueDate?: string | null; completedAt?: string | null; planningArea?: string | null; nextStep?: string | null }
export type BulkCardAction = ({ projectId: string; cardIds: string[]; action: 'move'; columnId: string } | { projectId: string; cardIds: string[]; action: 'archive' } | { projectId: string; cardIds: string[]; action: 'priority'; priority: CardPriority } | { projectId: string; cardIds: string[]; action: 'labels'; /** IDs of project labels. */ add: string[]; remove: string[] }) & { expectedRevisions?: Record<string, number> };
export interface CardAttachment { id: string; cardId: string; name: string; size: number; addedAt: string; available: boolean; canOpen: boolean }
export type CardContextKind = 'file' | 'folder' | 'url' | 'design';
export interface CardDesignContextCandidate { selectionId: string; fingerprint: string; label: string; sourceUrl: string }
export interface CardContextReference { id: string; cardId: string; projectId: string; kind: CardContextKind; target: string; addedAt: string; available: boolean; label?: string | null; note?: string | null }
export interface CardContextPreview { id: string; kind: CardContextKind; target: string; text: string | null; truncated: boolean; note: string }
export const AGENT_ROLES = ['coding', 'planning', 'design', 'review', 'management', 'testing', 'research'] as const;
export type AgentRole = typeof AGENT_ROLES[number];
export interface AgentPreset { id: string; name: string; kind: 'codex' | 'claude' | 'gemini' | 'antigravity' | 'custom'; command: string; args: string[]; model: string | null; enabled: boolean; role?: AgentRole | null; /** Deleted by the person. Only kept to name finished runs. */ removed?: boolean }
export interface AgentDetection { kind: AgentPreset['kind']; command: string; available: boolean; version: string | null; status: 'ready' | 'found' | 'missing' | 'timeout' | 'error'; profileId?: string; /** What to run in a terminal to sign in. Names the whole path when the terminal may not know the program. */ login?: string }
export type AgentCapability = 'start' | 'input' | 'stop' | 'resume';
export interface AgentCapabilityEvidence { agentId: string; capability: AgentCapability; sessionId: string; observedAt: string }
export interface Session { id: string; projectId: string; cardId: string; agentId: string; state: SessionState; startedAt: string; endedAt: string | null; exitCode: number | null; output: string; lastOutputAt?: string | null; worktreePath?: string | null; codexThreadId?: string | null; codexEphemeral?: boolean; /** Claude Code in a terminal. It may ask the person something before it begins. */ claudeTerminal?: boolean; /** Paused by this app while a question waited. */ answerPausedAt?: string; /** Ended at the usage limit of its provider. */ limitWait?: import('./usage-limit').LimitWait; /** It runs, but nothing shows that it gets anywhere. */ standstill?: import('./standstill').Standstill; /** It only read the work of another run and judged it. */ review?: import('./session-review').SessionReview }
/** Decoded Codex JSONL terminal text, stored locally and fetched only on request. */
export interface SessionRawLog { projectId: string; cardId: string; sessionId: string; format: 'codex-jsonl'; text: string; truncatedCharacters: number }
export interface InterruptedSessionReview { sessionId: string; projectId: string; cardId: string; cardTitle: string; agentName: string; interruptedAt: string; worktreePath: string | null }
export type CommandShell = 'powershell' | 'cmd';
export interface CommandTerminal { exitPending?: boolean; id: string; projectId: string; shell: CommandShell; state: SessionState; startedAt: string; endedAt: string | null; exitCode: number | null; output: string; cardId: string | null; worktreePath: string | null }
export interface CommandTerminalTarget { cardId: string; cardTitle: string; branch: string; path: string }
export interface CommandTerminalEvent { exitPending?: boolean; terminalId: string; projectId: string; type: 'output' | 'state'; data: string; state?: SessionState }
export interface SessionSearchHit { sessionId: string; cardId: string; cardTitle: string; agentName: string; startedAt: string; snippet: string }
export interface WorkflowStep { id: string; columnId: string; agentId: string | null; requireApproval: boolean; model?: string | null; effort?: ColumnEffort | null; useWorktree?: boolean; parallel?: boolean; qualityReview?: boolean; /** An agent chosen for the card comes before the one of this step. */ cardAgentFirst?: boolean }
export interface WorkflowStepHaltpoint { id: string; afterStepIndex: number; stepId: string; state: 'requested' | 'reached'; requestedAt: string; reachedAt: string | null }
export interface Workflow {
  /** Snapshot only. For a finished multi-card workflow this is the last step. */
  stepCards?: import('./workflow-evidence').WorkflowStepCard[];
  /** A paused step still has an attached process. Never persisted. */
  waitingForExit?: true;
  cardReview?: { stamp: string; cardId: string; revision: number; criteria: string[] }; plan?: import('./workflow-plan').WorkflowPlanMember; id: string; projectId: string; name: string; cardIds: string[]; steps: WorkflowStep[]; state: WorkflowState; currentStep: number; haltpoint?: WorkflowStepHaltpoint; slotWait?: import('./device-runs').SlotWaitReason; limitWait?: import('./usage-limit').LimitWait; pauseReason?: 'approval' | 'manual' | 'review' | 'wireframe' | 'haltpoint' | 'user'; /** The independent review of the current step did not release these cards. */ refused?: import('./review-refusal').RefusedReview; startError?: { message: string; at: string }; queueSkip?: { reason: string; at: string }; /** The queue went on without this card. Its route can still be continued. */ queueHold?: { reason: string; at: string }; question?: { id: string; text: string; revision: number }; /** Its card was put back into To Do. The queue takes it again with a new route. */ queueReturned?: true; /** The route ended because the result of its card was adopted. Steps after that never ran. */ adoptedAt?: string; createdAt: string; updatedAt: string }
export interface ProjectQueue { projectId: string; state: QueueState; templateWorkflowId: string | null; activeWorkflowId: string | null; /** All routes the queue is working on. `activeWorkflowId` is the first of them. */ activeWorkflowIds?: string[]; pauseReason: string | null; completedCount: number; updatedAt: string | null; continueBlocked?: boolean; autoResumeIdle?: boolean; autoResumeAfterRestart?: boolean; autoTest?: boolean; autoQa?: boolean; autoIntegrateUnreviewed?: boolean; autoApproveRouteSteps?: boolean; runUntil?: string | null; requestStopAtDeadline?: true }
export interface ProjectRunPauseActivity { kind: 'agent' | 'team-agent' | 'integration-test' | 'integration'; id: string; cardId: string; title: string; startedAt: string }
export interface ProjectRunPause { projectId: string; state: 'active' | 'requested' | 'paused'; requestedAt: string | null; running: ProjectRunPauseActivity[] }
export interface WorkflowAgentSettings { agentId: string | null; model: string | null; effort: import('./device-manager').DeviceManagerEffort | null }
export interface WorkflowProposal { title: string; explanation: string; cards: Array<{ title: string; description: string }>; columnIds: string[] }
export interface MemoryNote { id: string; projectId: string; title: string; body: string; tags: string[]; links: string[]; directNoteIds?: string[]; createdAt: string; updatedAt: string }
export interface MemoryVaultExportResult { count: number; directory: string }
export interface MemoryVaultImportFile { key: string; title: string; tags: string[]; eligible: boolean; reason: string | null }
export interface MemoryVaultImportPreview { token: string; directoryName: string; files: MemoryVaultImportFile[]; eligible: number }
export interface MemoryVaultImportResult { count: number }
export interface ProjectPackagePreview {
  fingerprint: string; name: string; columns: number; cards: number; notes: number; workflows: number;
  version?: 1 | 2 | 3; templates?: number; links?: number;
}
export interface ProjectPackageExportResult { file: string; columns: number; cards: number; notes: number; workflows: number }
export interface ProjectSnapshot { workflowLimits?: { project: number; device: number | null }; /** Ended runs that come without their text, because the caller still has it. */ heldOutputs?: string[]; /** Own finished runs by card that wait for a person and that nothing else here asks about. */ finishedRuns?: Record<string, { sessionId: string; at: string }>; /** The newest result that a colleague handed over for a card, in a team whose server is this device. */ teamResults?: Record<string, import('../main/team-member-results').CardResult & { memberName: string }>; /** How many points say when a card is done. Cards without any are left out. */ criteriaCounts?: Record<string, number>; /** How many of its points the last run of a card could show. */ proofCounts?: Record<string, import('./run-proof').ProofCount>; /** How many questions of the manager wait for an answer before an agent begins. */ cardQuestions?: Record<string, number>; projectLabels?: import('./project-labels').ProjectLabel[]; columnOrderRevision?: string; references?: string[]; cardAgents?: Record<string, import('./card-agent-choice').CardAgentChoice>; earlierCardAgents?: Record<string, import('./card-agent-choice').CardAgentChoice>; cardWorkspaces?: Record<string, import('./card-workspace').CardWorkspaceChoice>; phaseRules?: Record<string, import('./team-phase-rules').TeamPhaseRules>; phaseWaits?: Record<string, import('./phase-rules').PhaseWait>; /** Cards in a column with approval whose last run was one of a team member. */ phaseRuns?: Record<string, string>; /** Those of them that a member's agent works on right now. */ phaseBusy?: string[]; /** Cards whose column a person confirmed with a passage of the card. Neither a run nor a check stands behind it. */ stateSources?: Record<string, { passage: string; at: string }>; /** Cards that the manager created by itself. */ managerCards?: Record<string, import('./manager-watch').ManagerCard>; /** What the person wants to reach, with the cards for it. */ goals?: import('./project-goal').ProjectGoal[]; /** Finished cards that miss something, by the last look of the manager. */ managerGaps?: Record<string, import('./manager-watch').ManagerGap>; trash?: { count: number; columnIds: string[] }; basisRestrictions?: Record<string, import('./worktree-basis').BasisResumeRestriction>; manualIssues?: import('./workflow-plan').WorkflowManualIssue[]; /** Local cards with active parts. Their own prerequisites still apply to direct starts. */ splitParents?: string[]; /** What each card waits for. Cards without a prerequisite are left out. */ cardWaits?: Record<string, import('./card-waits').CardWait[]>; directLinks?: import('./parallel-runs').WorkflowEdge[]; workflowRound?: import('./workflow-round').WorkflowRoundStatus; team?: { workspaceId: string; revisions: Record<string, number> }; project: Project; columns: Column[]; cards: Card[]; agents: AgentPreset[]; sessions: Session[]; interruptedSessions?: InterruptedSessionReview[]; workflows: Workflow[]; notes: MemoryNote[]; queue: ProjectQueue; runPause: ProjectRunPause }
export interface SessionEvent { sessionId: string; cardId: string; type: 'output' | 'state' | 'evidence'; data: string; state?: SessionState }
export interface BrowserBounds { x: number; y: number; width: number; height: number }
export interface BrowserTabState { id: string; url: string; title: string; loading: boolean; canGoBack: boolean; canGoForward: boolean; error: string | null; card?: { id: string; title: string }; /** The page is in a window of its own. */ window?: true }
export interface BrowserDiagnostic { id: string; kind: 'console' | 'load'; message: string; pageUrl: string; sourceUrl: string | null; line: number | null; capturedAt: string }
export interface BrowserState { tabs: BrowserTabState[]; activeTabId: string | null; url: string; title: string; loading: boolean; canGoBack: boolean; canGoForward: boolean; error: string | null; diagnostics: BrowserDiagnostic[]; space: import('./browser-space').BrowserSpaceState; /** The pages of all projects that are in windows of their own. */ windows?: BrowserTabState[] }
export interface BrowserCaptureResult { width: number; height: number }
export type CardQaPageObservation =
  | { kind: 'missing-title' }
  | { kind: 'missing-image-alt'; count: number; scanned: number }
  | { kind: 'horizontal-overflow'; pixels: number; clientWidth: number };
export type CardQaPageCheck = 'not-run' | 'complete' | 'partial' | 'unavailable';
export interface CardQaReport { id: string; cardId: string; projectId: string; requestedUrl: string; finalUrl: string | null; startedAt: string; endedAt: string; status: 'passed' | 'failed' | 'error'; diagnostics: BrowserDiagnostic[]; pageCheck: CardQaPageCheck; pageObservations: CardQaPageObservation[]; note: string | null; screenshotAvailable: boolean; viewportWidth: number; viewportHeight: number; gitEvidence: QaGitEvidence | null }
/** Saved local QA screenshots, shown as evidence rather than editable design drafts. */
export interface ProjectQaCapture { id: string; cardId: string; requestedUrl: string; endedAt: string; status: CardQaReport['status']; viewportWidth: number; viewportHeight: number }
export interface ProjectQaCaptureIndex { items: ProjectQaCapture[]; moreAvailable: boolean }
export type CardQaViewport = 'desktop' | 'tablet' | 'mobile';
export interface CardQaBatchResult { requested: number; reports: CardQaReport[]; error: string | null }
export interface TrelloImportCard { sourceId: string; title: string; description: string; labels: string[]; labelIds?: string[]; labelNote: string | null; listId: string | null; listName: string | null; archived: boolean; eligible: boolean; reason: string | null; importedCardId: string | null; importedIdeaId: string | null; sourceChange?: 'changed' | 'same' | 'unknown' }
export interface TrelloImportPreview { fingerprint: string; boardName: string | null; cards: TrelloImportCard[]; total: number; eligible: number; duplicates: number; labels?: import('./trello-labels').TrelloImportLabel[] }
export interface TrelloImportResult { created: Card[]; skippedDuplicateIds: string[] }
export interface TrelloIdeaImportResult { created: import('./ideas').Idea[]; skippedDuplicateIds: string[] }
export interface TrelloIdeaComparison {
  fingerprint: string; sourceId: string; ideaId: string; ideaCardId: string | null;
  sourceTitle: string; sourceBody: string; localTitle: string; localBody: string;
  baselineTitle: string | null; baselineBody: string | null; localUpdatedAt: string; localSignature: string;
  sourceChange: 'changed' | 'same' | 'unknown'; localChange: 'changed' | 'same' | 'unknown';
  eligible: boolean; reason: string | null;
}
export interface TrelloBoardSummary { id: string; name: string }
export interface TrelloConnectionStatus { connected: boolean; memberName: string | null }
export interface WorktreeReview { cardId: string; path: string; branch: string; targetPath: string; targetBranch: string | null; sourceHead: string; targetHead: string; sourceStatus: string[]; targetStatus: string[];
  /** Open files in the project folder that the work of the card would overwrite. */
  overlap: string[]; uncommittedStat: string; committedStat: string; ahead: number; behind: number; canFastForward: boolean; blockers: string[]; previewToken: string;
  /** Commit that is being merged into the folder of the card right now. */
  mergeHead?: string }
export interface PrDraftPreview { cardId: string; sourceHead: string; targetHead: string; text: string; reportCount: number }

export type TeamDraftWindowEvent = { watchId: string; event: import('../main/team-remote-client').TeamDraftStreamEvent }
  | { watchId: string; type: 'error' | 'connected'; message?: string };

type DraftEditorTarget = import('../main/team-draft-outbox').TeamDraftTarget & { expectedMemberId: string };
type DraftReadTarget = import('../main/team-draft-outbox').TeamDraftTarget & { expectedMemberId?: string };

/** Branchloom was closed or crashed while the agent of this device worked on a shared card. */
export interface InterruptedMemberRun {
  runId: string;
  /** The team does not know yet, the agent still works without Branchloom, or the card is free again. */
  state: 'waiting' | 'working' | 'freed';
}
/** The end of a run that only this device knows so far. */
export type PendingMemberReport = { runId: string; state: 'succeeded' | 'failed'; interrupted?: undefined } | { runId: string; state?: undefined; interrupted: InterruptedMemberRun['state'] };

export interface StudioAPI {
  projectRepositories(input: import('./project-repositories').RepoRequest): Promise<import('./project-repositories').RepoView>;
  teamJointWatch(input: import('./team-joint-result').JointProject):
    Promise<import('./team-joint-result').JointWatchState | null>;
  scheduleTeamJointCheck(input: import('./team-joint-result').JointWatchRequest):
    Promise<import('./team-joint-result').JointWatchState>;
  cancelTeamJointCheck(input: import('./team-joint-result').JointCancelWatch):
    Promise<void>;
  setTeamResultSharing(input: import('./team-joint-result').JointShareGrant):
    Promise<boolean>;
  teamJointOverview(input: import('./team-joint-result').JointScope):
    Promise<import('./team-joint-result').JointOverview>;
  previewTeamJointShare(input: import('./team-joint-result').JointTarget):
    Promise<import('./team-joint-result').JointSharePreview>;
  confirmTeamJointShare(input: import('./team-joint-result').JointConfirmShare):
    Promise<import('./team-joint-result').JointOverview>;
  withdrawTeamJointShare(input: import('./team-joint-result').JointWithdrawal):
    Promise<import('./team-joint-result').JointOverview>;
  prepareTeamJointResult(input: import('./team-joint-result').JointBuild):
    Promise<import('./team-joint-result').JointResult>;
  publishTeamJointReport(input: import('./team-joint-result').JointOpen):
    Promise<import('./team-joint-result').JointOverview>;
  setTeamJointCheckStatus(input: import('./team-joint-check-status').SetJointCheckStatus): Promise<import('./team-joint-result').JointOverview>;
  checkTeamJointResult(input: import('./team-joint-checks').JointCheckRequest): Promise<import('./team-joint-checks').JointChecks>;
  previewTeamJointProject(input: import('./team-joint-project').JointProjectRequest): Promise<import('./team-joint-project').JointProjectPreview>;
  sendTeamJointNote(input: import('./team-joint-project').JointNote): Promise<import('./team-joint-project').JointNoteResult>;
  cardSpecialists(cardId: string): Promise<import('./card-specialists').CardSpecialistPreview>;
  setCardSpecialists(input: import('./card-specialists').SetCardSpecialists): Promise<import('./card-specialists').CardSpecialistPreview>;
  startCardSpecialists(input: import('./card-specialists').StartCardSpecialists): Promise<import('./card-specialists').CardSpecialistPreview>;
  stopCardSpecialists(cardId: string): Promise<void>;
  localTeamUsage(input: import('./usage').LocalTeamUsageRequest): Promise<import('./usage').LocalTeamUsagePage>;
  teamRepairView(input: import('./team-repair').RepairScope): Promise<import('./team-repair').RepairView>;
  setTeamRepairWindow(input: import('./team-repair').RepairWindow): Promise<import('./team-repair').RepairView>;
  authorizeTeamRepair(input: import('./team-repair').RepairAuthorization): Promise<import('./team-repair').RepairView>;
  cancelTeamRepair(input: import('./team-repair').RepairStop): Promise<boolean>;
  setJointBranchConsent(input: import('./team-joint-result').JointBranchConsent): Promise<import('./team-joint-result').JointOverview>;
  prepareJointBranch(input: import('./team-joint-result').JointOpen): Promise<import('./team-joint-result').JointBranchPreview>;
  createJointBranch(input: import('./team-joint-result').JointBranchCreate): Promise<import('./team-joint-result').JointBranchCreated>;
  teamWorkflowPlans(input: import('./team-task-workflow').TeamWorkflowPlanCall): Promise<import('./team-workflow-plan').TeamPlanLibrary>;
  releaseTeamCards(input: import('./team-card-releases').TeamCardRelease): Promise<import('./team-card-releases').TeamCardReleaseResult>;
  changeTeamRunOrder(input: import('./team-run-order').TeamRunOrderChange): Promise<import('./team-run-order').TeamRunOrderResult>;
  insertTeamCardBefore(input: import('./team-run-order').TeamCardBefore): Promise<import('./team-run-order').TeamRunOrderResult>;
  teamFollowView(input: import('./team-follow').FollowScope): Promise<import('./team-follow').FollowView>;
  teamFollowActivity(input: import('./team-follow').FollowProject): Promise<import('./team-follow').FollowActivity | null>;
  startTeamFollow(input: import('./team-follow').FollowConsent): Promise<import('./team-follow').FollowView>;
  stopTeamFollow(input: import('./team-follow').FollowStop): Promise<boolean>;
  prepareReviewBase(input: import('./team-joint-result').JointOpen): Promise<import('./team-review-base').ReviewBasePreview>;
  promoteReviewBase(input: import('./team-review-base').ReviewBasePromote): Promise<import('./team-agent-setup').TeamAgentSetup>;
  useLocalReviewBase(input: import('./team-review-base').ReviewBaseLocal): Promise<import('./team-agent-setup').TeamAgentSetup>;
  manageOwnerCopy(input: import('./team-agent-setup').ManageOwnerCopy): Promise<{ members: import('./team-agent-setup').TeamCopyRecipient[] }>;
  recoverTeamCorrection(input: import('./team-agent-setup').RecoverTeamCorrection): Promise<import('./team-agent-setup').CorrectionRecovery | null>;
  teamHandoffPreview(input: import('./team-coordination').TeamCoordinationTarget & { expectedMemberId: string }): Promise<import('./team-handoff-preview').TeamHandoffPreview>;
  reviewBaseHistory(input: { workspaceId: string; projectId: string; expectedMemberId: string }): Promise<import('./team-review-base').ReviewBaseHistory>;
  reviewBaseSharing(input: import('./team-joint-result').JointOpen): Promise<import('./team-review-base').ReviewBaseSharing | null>;
  setReviewBaseSharing(input: import('./team-review-base').ReviewBaseConsent): Promise<import('./team-review-base').ReviewBaseSharing>;
  stageReviewBase(input: import('./team-review-base').ReviewBaseStage): Promise<import('./team-review-base').ReviewBaseStaged>;
  openTeamJointResult(input: import('./team-joint-result').JointOpen):
    Promise<boolean>;
  teamAgentSetup(input: TeamAgentScope & { upload?: boolean }): Promise<TeamAgentSetup>;
  /** Gets the shared commit from the remote of the person's own folder. Changes no branch and no file there. */
  fetchTeamProjectState(input: TeamAgentScope & { grantId?: string; packetTarget?: string }): Promise<TeamAgentSetup>;
  /** Whether this device gets a new shared state by itself, for the signed-in member and this project. */
  canStopTeamStateFollow(input: Required<TeamAgentScope>): Promise<boolean>;
  stopTeamStateFollow(input: Required<TeamAgentScope>): Promise<void>;
  setTeamStateFollow(input: TeamAgentScope & { on: boolean; packets?: boolean; packetTarget?: string }): Promise<TeamAgentSetup>;
  chooseTeamAgentFolder(input: TeamAgentScope & { forPublication?: boolean }): Promise<TeamAgentSetup | null>;
  prepareTeamAgentCheckout(input: TeamAgentScope): Promise<TeamAgentSetup>;
  publishTeamAgentBase(input: PublishTeamAgentBase): Promise<TeamAgentSetup>;
  setTeamAgentStart(input: TeamAgentStartGrant): Promise<TeamAgentStartResult>;
  changeAgentRequest(input: import('./team-agent-setup').TeamAgentRequestChange): Promise<{ request: import('./team-agent-setup').TeamAgentRequest | null }>;
  hostedTeamProject(projectId: string): Promise<import('../main/team-local-service').HostedTeamWorkspace | null>;
  hostedTeamMemberActivity(projectId: string): Promise<import('../main/team-local-service').HostedTeamMemberActivity | null>;
  hostedProjectMembers(projectId: string): Promise<import('../main/team-remote-client').TeamProjectMember[] | null>;
  hostedCardAssigneeOptions(input: { projectId: string; cardId: string }): Promise<import('../main/team-local-service').HostedCardAssigneeOptions | null>;
  assignHostedCard(input: { projectId: string; cardId: string; assigneeMemberId: string | null;
    expectedRevision: number; mutationId: string }): Promise<{ cardId: string; assigneeMemberId: string | null;
    revision: number; repeated: boolean }>;
  teamProjectLink(projectId: string): Promise<{ workspaceId: string } | null>;
  teamManagerCoordination(input: import('./team-manager-coordination').TeamManagerScope & { expectedMemberId?: string; includeWorkAreas?: true }): Promise<import('./team-manager-coordination').TeamManagerCoordinationOverview>;
  changeTeamWorkArea(input: import('./team-work-areas').AreaCommand): Promise<import('./team-work-areas').TeamWorkAreas>;
  analyzeTeamCoordination(input: import('./team-manager-coordination').TeamManagerAnalysis): Promise<import('./team-manager-coordination').TeamManagerProposal[]>;
  teamCoordination(input: import('./team-coordination').TeamCoordinationTarget): Promise<import('./team-coordination').TeamCoordinationSnapshot>;
  saveTeamCoordination(input: import('./team-coordination').TeamCoordinationSave): Promise<import('./team-coordination').TeamCoordinationSnapshot>;
  hostedTeamMemberReceipts(projectId: string): Promise<import('../main/team-member-transfer-store').MemberTransferReceipt[]>;
  previewHostedTeamMemberReviewDiff(input: { projectId: string; transferId: string; view?: CardDiffView }): Promise<import('../main/team-member-review-diff').TeamMemberReviewDiff>;
  expandHostedTeamMemberReviewDiff(input: { projectId: string; transferId: string } & Omit<ExpandCardDiff, 'cardId'>): Promise<ExpandedCardDiff>;
  picturesOfHostedTeamMemberReview(input: { projectId: string; transferId: string } & Omit<ExpandCardDiff, 'cardId'>): Promise<import('./diff-review').DiffPicture[]>;
  openHostedTeamMemberReview(input: { projectId: string; transferId: string }): Promise<import('../main/team-member-review-import').TeamMemberReviewImport>;
  hostedTeamMemberRunForCard(input: { projectId: string; cardId: string }): Promise<import('../main/team-workspace').TeamMemberRunSummary | null>;
  hostedTeamMemberRunCollisions(input: { projectId: string; runId: string }): Promise<import('../main/team-member-collisions').TeamMemberCollisionAssessment>;
  resolveHostedTeamMemberRun(input: { projectId: string; runId: string; reason: string }): Promise<import('../main/team-workspace').TeamMemberRunSummary>;
  requestHostedTeamMemberRunStop(input: { projectId: string; runId: string; mutationId: string }): Promise<{ run: import('../main/team-workspace').TeamMemberRunSummary; repeated: boolean }>;
  createLocalTeamWorkspace(input: { projectId: string; workspaceName: string; ownerName: string }): Promise<import('../main/team-local-service').HostedTeamWorkspace>;
  localTeamDirectory(): Promise<(import('../main/team-local-service').OwnedTeamWorkspace & { projects: { id: string; name: string }[] })[]>;
  ownedTeamWorkspaces(): Promise<import('../main/team-local-service').OwnedTeamWorkspace[]>;
  addProjectToTeamWorkspace(input: { projectId: string; workspaceId: string }): Promise<import('../main/team-local-service').HostedTeamWorkspace>;
  inviteTeamMember(input: { projectId: string; role: import('../main/team-workspace').AssignableTeamRole; transport?: 'local' | 'tailnet' | 'lan'; lanOrigin?: string }): Promise<{ inviteId: string; inviteSecret: string; coordinatorUrl: string; expiresAt: string }>;
  openTeamLanGuide(): Promise<void>;
  openCommunityPage(page: CommunityPage): Promise<void>;
  teamTailnetStatus(projectId: string): Promise<import('../main/team-local-service').TeamTailnetStatus>;
  probeTeamTailnet(): Promise<import('../main/team-review-tailnet').TailnetProbe>;
  testTeamTailnet(projectId: string): Promise<boolean>;
  enableTeamTailnet(projectId: string): Promise<import('../main/team-local-service').TeamTailnetStatus>;
  disableTeamTailnet(projectId: string): Promise<import('../main/team-local-service').TeamTailnetStatus>;
  revokeTeamMember(input: { projectId: string; memberId: string }): Promise<import('../main/team-local-service').HostedTeamWorkspace>;
  setTeamProjectAccess(input: { projectId: string; memberId: string; access: 'none' | 'read' | 'edit' | null }): Promise<import('../main/team-local-service').HostedTeamWorkspace>;
  setTeamCapabilityGrant(input: { projectId: string; memberId: string; capability: import('../main/team-workspace').TeamCapability; grant: boolean }): Promise<import('../main/team-local-service').HostedTeamWorkspace>;
  teamConnections(): Promise<import('../main/team-connection-store').SavedTeamConnection[]>;
  /** Reports, or changes for the next start of the app. */
  graphicsAcceleration(enabled?: boolean): Promise<import('./graphics').GraphicsState>;
  eventNotices(): Promise<import('./event-notices').EventNoticeStatus>;
  saveEventNotices(input: import('./event-notices').EventNoticeChange): Promise<import('./event-notices').EventNoticeStatus>;
  onEventNotice(callback: (signal: import('./event-notices').EventNoticeSignal) => void): () => void;
  /** Null when the clicked notification stood for several events. */
  onOpenEventNotice(callback: (target: import('./event-notices').EventNoticeTarget | null) => void): () => void;
  pendingTeamJoin(): Promise<{ coordinatorUrl: string; displayName: string } | null>;
  personalAccountSupported(): Promise<boolean>;
  personalDeviceSessions(accountId: string): Promise<import('./cloud-account').CloudSession[]>;
  revokePersonalSession(input: import('./account-security').PersonalSessionRevoke): Promise<void>;
  personalMfa(input: import('./account-security').PersonalMfaAction): Promise<import('./account-security').PersonalMfaResult>;
  personalGithub(input: import('./account-github').PersonalGithubAction): Promise<import('./account-github').PersonalGithubResult>;
  /** Opens GitHub's own page for entering a code. The address is fixed. */
  openGithubVerification(): Promise<void>;
  changePersonalPassword(input: import('./account-security').PersonalPasswordChange): Promise<void>;
  personalAccount(input: import('./personal-account').AccountAction): Promise<import('./personal-account').PersonalAccount | null>;
  /** Null unless the last session ended without a sign-out on this device. */
  endedPersonalAccount(): Promise<import('./personal-account').EndedAccount | null>;
  dismissEndedPersonalAccount(): Promise<void>;
  inspectAccountInvitation(accountId: string, code: string): Promise<import('./personal-account').AccountInvitation>;
  openMembership(input: import('./personal-account').OpenMembership): Promise<import('../main/team-connection-store').SavedTeamConnection>;
  cloudAccountOrigin(scope?: 'distribution'): Promise<string | null>;
  windowsDisplayLanguage(): Promise<string | null>;
  previewCloudInvitation(code: string): Promise<import('./cloud-account').CloudInvitationPreview>;
  cloudCoreInfo(scope: import('./cloud-account').CloudUpdateScope): Promise<import('./cloud-account').CloudCoreInfo | null>;
  saveCloudDesktop(input: import('./cloud-account').CloudDesktopDownload): Promise<'saved' | 'cancelled'>;
  cancelCloudDesktop(requestId: string): Promise<void>;
  onCloudDesktopProgress(callback: (progress: import('./cloud-account').CloudDesktopProgress) => void): () => void;
  cloudTeamCapacity(workspaceId: string): Promise<import('./cloud-account').CloudCapacity | null>;
  teamProjectDirectory(input: import('./cloud-account').CloudUpdateScope): Promise<import('./cloud-account').TeamProjectDirectory>;
  createManagedTeamProject(input: import('./cloud-account').ManagedTeamProjectCreate): Promise<{ id: string; name: string }>;
  changeManagedProjectAccess(input: import('./cloud-account').ManagedProjectAccessChange): Promise<import('./cloud-account').ManagedProjectAccess>;
  changeManagedProjectArchive(input: import('./cloud-account').ManagedProjectArchiveChange): Promise<import('./cloud-account').ManagedProjectArchive>;
  cloudDeviceSessions(workspaceId: string): Promise<import('./cloud-account').CloudSession[]>;
  revokeCloudSession(input: import('./cloud-account').CloudSessionRevoke): Promise<void>;
  issueCloudRecovery(input: import('./cloud-account').CloudRecoveryIssue): Promise<{ code: string }>;
  recoverCloudPassword(input: import('./cloud-account').CloudRecoveryReset): Promise<void>;
  changeCloudPassword(input: import('./cloud-account').CloudPasswordChange): Promise<void>;
  connectCloudAccount(input: import('../main/cloud-account-client').CloudAccountInput): Promise<import('../main/team-connection-store').SavedTeamConnection>;
  disconnectCloudAccount(workspaceId: string): Promise<void>;
  inspectTeamInviteCode(inviteCode: string): Promise<{ coordinatorUrl: string }>;
  joinTeam(input: { inviteCode: string; displayName: string } | { coordinatorUrl: string; inviteSecret: string; displayName: string }): Promise<import('../main/team-connection-store').SavedTeamConnection>;
  connectHostedOwner(input: { coordinatorUrl: string; credential: string }): Promise<import('../main/team-connection-store').SavedTeamConnection>;
  inviteHostedMember(input: { workspaceId: string; projectId?: string; expectedMemberId?: string; role: import('../main/team-workspace').AssignableTeamRole; githubRequired?: boolean }): Promise<{ inviteId: string; inviteSecret: string; shortCode?: string; githubRequired?: boolean; coordinatorUrl: string; expiresAt: string }>;
  teamInvitations(input: string | { workspaceId: string; expectedMemberId: string }): Promise<import('../main/team-workspace').ActiveTeamInvitation[]>;
  revokeTeamInvitation(input: { workspaceId: string; expectedMemberId?: string; inviteId: string }): Promise<void>;
  revokeHostedMember(input: { workspaceId: string; expectedMemberId?: string; memberId: string }): Promise<void>;
  resumeTeamJoin(): Promise<import('../main/team-connection-store').SavedTeamConnection>;
  cancelTeamJoin(): Promise<void>;
  /** Only a cloud says one of these: `resultPickup`, its owner fetches what a member sends. `noResultPickup`, nobody could. */
  teamWorkspace(workspaceId: string): Promise<{ member: import('../main/team-workspace').TeamMember; workspaceName?: string; resultPickup?: true; memberCorrections?: true; ownerCorrectionPickup?: true; noResultPickup?: true; planningRole?: true; githubInvites?: true; githubDeadlines?: true; githubDue?: string; projects: Array<{ id: string; name: string; archived?: boolean; memberCorrections?: true; canReadCode: boolean; canEditDraft: boolean; canManageTask: boolean; canStartAgent: boolean; canShareResult: boolean; canProposePlan: boolean; canAcceptPlan: boolean }> }>;
  teamProjectProfile(input: import('./team-project-profile').ProjectProfileInput): Promise<import('./team-project-profile').ProjectProfile>;
  /** Only for projects without a team. Shared ones use teamProjectProfile. */
  localProjectProfile(input: import('./local-project-profile').LocalProjectProfileInput): Promise<import('./team-project-profile').ProjectProfile>;
  teamMemberProfile(input: import('./team-profile').ProfileScope): Promise<import('./team-profile').MemberProfile>;
  saveTeamMemberProfile(input: import('./team-profile').ProfileScope & { change: import('./team-profile').ProfileChange }): Promise<import('./team-profile').MemberProfile>;
  teamProjectMembers(input: { workspaceId: string; projectId: string; expectedMemberId?: string }): Promise<import('../main/team-remote-client').TeamProjectMember[]>;
  teamProjectPresence(input: { workspaceId: string; projectId: string; expectedMemberId?: string }): Promise<import('./team-presence').TeamPresenceMember[]>;
  setTeamProjectPresence(input: { workspaceId: string; projectId: string; clientId: string; view: import('./team-presence').TeamPresenceView | null; cardId?: string | null }): Promise<import('./team-presence').TeamPresenceMember[]>;
  /** Whether the team sees which providers this person has set up. Only the person itself decides. */
  setTeamProviderSharing(input: import('./team-providers').ProviderScope & import('./team-providers').ProviderSharing): Promise<import('./team-providers').ProviderSharing>;
  /** The rest of the usage limits. Only this device can share it, and only after the person said so here. */
  teamUsageSharing(input: import('./team-providers').ProviderScope): Promise<import('./team-providers').UsageSharing>;
  setTeamUsageSharing(input: import('./team-providers').ProviderScope & { on: boolean }): Promise<import('./team-providers').UsageSharing>;
  teamGithubDeadlines(input: { workspaceId: string; expectedMemberId: string; change?: import('./team-github-deadline').GithubDeadlineChange }): Promise<import('./team-github-deadline').GithubDeadlineMember[]>;
  /** Tells the owner that this device showed the date to the person. */
  noteTeamGithubDeadline(input: { workspaceId: string; expectedMemberId: string; dueAt: string }): Promise<void>;
  changeTeamMemberRole(input: { workspaceId: string; projectScope?: { projectId: string; expectedMemberId: string };
    memberId: string; role: import('../main/team-workspace').AssignableTeamRole;
    expectedRevision: number; mutationId: string }): Promise<{ memberId: string; role: import('../main/team-workspace').AssignableTeamRole;
    revision: number; repeated: boolean }>;
  changeTeamMemberColor(input: { workspaceId: string; projectId: string; memberId: string; colorKey: import('../main/team-workspace').TeamMemberColor;
    expectedRevision: number; mutationId: string }): Promise<{ memberId: string; colorKey: import('../main/team-workspace').TeamMemberColor;
    revision: number; repeated: boolean }>;
  /** Every open card, unless a view asks for the bounded list that shared Whiteboard changes are checked against. */
  teamBoard(input: { workspaceId: string; projectId: string; focusCardId?: string; expectedMemberId?: string; cards?: 'first' }): Promise<import('../main/team-remote-client').CollaborativeTeamBoard>;
  teamMemberReviewRoute(input: import('./team-member-review-route').TeamMemberReviewScope):
    Promise<import('./team-member-review-route').TeamMemberReviewRoute>;
  saveTeamMemberReviewRoute(input: import('./team-member-review-route').SaveTeamMemberReviewRoute):
    Promise<import('./team-member-review-route').TeamMemberReviewRoute>;
  createTeamCard(input: { workspaceId: string; projectId: string; expectedMemberId: string; columnId: string; title: string;
    mutationId: string; details?: import('./new-card').TeamCardDetails }): Promise<{ cardId: string; repeated: boolean }>;
  pendingTeamCardCreate(input: { workspaceId: string; projectId: string; expectedMemberId: string }):
    Promise<import('../main/team-card-create-outbox').PendingTeamCardCreate | null>;
  acknowledgeTeamCardCreate(input: { workspaceId: string; projectId: string; expectedMemberId: string;
    mutationId: string; cardId: string }): Promise<void>;
  googleCalendarAvailable(): Promise<boolean>;
  googleCalendar(input: import('./google-calendar').GoogleCalendarRequest): Promise<import('./google-calendar').GoogleCalendarResult>;
  teamCalendarEvents(input: import('./team-calendar').TeamCalendarScope): Promise<import('./team-calendar').TeamCalendarSnapshot>;
  localCalendar(input: import('./local-calendar').LocalCalendarRequest): Promise<import('./local-calendar').LocalCalendarSnapshot>;
  saveTeamCalendarEvent(input: import('./team-calendar').TeamCalendarScope &
    import('./team-calendar').TeamCalendarMutationInput): Promise<import('./team-calendar').TeamCalendarMutationResult>;
  teamManagerDeputy(input: import('./device-manager').DeviceManagerScope): Promise<import('./team-manager-deputy').DeviceDeputy>;
  changeTeamManagerDeputy(input: import('./team-manager-deputy').DeputyCommand): Promise<import('./team-manager-deputy').DeviceDeputy>;
  supportsDeviceManager(): boolean;
  /** The Windows build, such as 19045 for Windows 10. Null on other systems. */
  windowsBuild(): number | null;
  cloudPrivateChat(input: import('./cloud-private-chat').PrivateChatRequest): Promise<import('./cloud-private-chat').PrivateChatView | null>;
  teamChatManager(input: import('./team-chat-manager').TeamChatManagerRequest): Promise<import('./team-chat-manager').TeamChatManagerView>;
  teamChatAgent(input: import('./team-chat-agent').TeamChatAgentRequest): Promise<import('./team-chat-agent').TeamChatAgentView>;
  deviceManagerSettings(input: import('./device-manager').DeviceManagerScope): Promise<import('./device-manager').DeviceManagerSettings>;
  saveDeviceManager(input: import('./device-manager').SaveDeviceManager): Promise<import('./device-manager').DeviceManagerSettings>;
  previewDeviceManager(input: import('./device-manager').DeviceManagerRequest): Promise<import('./device-manager').DeviceManagerPreview>;
  startDeviceManager(input: import('./device-manager').StartDeviceManager): Promise<import('./device-manager').DeviceManagerAnswer>;
  stopDeviceManager(input: import('./device-manager').DeviceManagerScope): Promise<void>;
  deviceManagerFollowup(input: import('./manager-followup').FollowupRequest): Promise<import('./manager-followup').FollowupView | null>;
  managerReviewTask(input: import('./manager-review-task').ManagerReviewTaskRequest):
    Promise<import('./manager-review-task').ReviewTaskPreview | import('./manager-review-task').ReviewTaskReceipt | null>;
  teamManagerSettings(workspaceId: string, expectedMemberId?: string): Promise<import('../main/team-manager-settings').TeamManagerSettings>;
  saveTeamManagerSettings(input: { workspaceId: string; expectedMemberId?: string; expectedRevision: number;
    agentId: string | null; model: string | null; effort: ColumnEffort | null;
    initiative: import('../main/team-manager-settings').TeamManagerInitiative;
    memberQuestionsEnabled?: boolean }):
    Promise<import('../main/team-manager-settings').TeamManagerSettings>;
  teamMemberRunEvents(input: { workspaceId: string; expectedMemberId?: string; projectId: string; afterSequence?: number;
    beforeSequence?: number }):
    Promise<{ events: import('../main/team-workspace').TeamMemberRunEvent[]; hasMore: boolean }>;
  teamCardRunEvents(input: { workspaceId: string; expectedMemberId?: string; projectId: string; cardId: string; beforeSequence?: number;
    runId?: string }):
    Promise<import('../main/team-workspace').TeamCardRunEventPage>;
  teamActiveMemberRuns(input: { workspaceId: string; expectedMemberId?: string; projectId: string }):
    Promise<import('../main/team-workspace').TeamActiveMemberRunPage>;
  teamManagerBrief(input: { workspaceId: string; projectId: string; expectedMemberId: string;
    language?: import('./answer-language').AnswerLanguage }): Promise<import('../main/team-manager-brief').TeamManagerBrief>;
  listTeamManagerReplies(input: { workspaceId: string; projectId: string; expectedMemberId: string; topicCardId: string | null }):
    Promise<import('../main/team-manager-replies').TeamManagerReply[]>;
  teamManagerReplySource(input: { workspaceId: string; projectId: string; expectedMemberId: string; replyId: string;
    messageId: string; topicCardId: string | null }): Promise<import('../main/team-manager-replies').TeamManagerReplySource>;
  requestTeamManagerReply(input: { workspaceId: string; projectId: string; expectedMemberId: string; sourceMessageId: string;
    question: string; mutationId: string; expectedManagerRevision?: number; expectedManagerId?: string;
    includeDescriptions?: boolean; language?: import('./answer-language').AnswerLanguage }):
    Promise<import('../main/team-manager-replies').TeamManagerReplyResult>;
  teamMemberCheckout(input: import('./team-agent-setup').TeamAgentScope): Promise<string | null>;
  chooseTeamMemberCheckout(input: import('./team-agent-setup').TeamAgentScope): Promise<string | null>;
  teamMemberRunForCard(input: { workspaceId: string; projectId: string; cardId: string }): Promise<import('../main/team-workspace').TeamMemberRunSummary | null>;
  requestTeamMemberRunStop(input: { workspaceId: string; projectId: string; runId: string; mutationId: string }): Promise<{ run: import('../main/team-workspace').TeamMemberRunSummary; repeated: boolean }>;
  previewTeamMemberResult(input: { workspaceId: string; projectId: string; cardId: string; runId: string; expectedMemberId?: string }): Promise<import('../main/team-member-result-preview').TeamMemberResultPreview>;
  /** Everything the folder of an own run holds. Only its member reads it, on the device of the run. */
  previewOwnResultDiff(input: import('../main/own-result-diff').OwnResultTarget & { view?: CardDiffView }): Promise<import('../main/own-result-diff').OwnResultDiff>;
  expandOwnResultDiff(input: import('../main/own-result-diff').OwnResultTarget & Omit<import('./diff-review').ExpandCardDiff, 'cardId'>): Promise<import('./diff-review').ExpandedCardDiff>;
  /** What members handed over in a cloud project. The owner gets everything, others only their own. */
  teamResults(input: TeamAgentScope): Promise<import('../main/team-member-results').MemberResult[]>;
  /** The way of a result into the project folder of the owner. Looking writes nothing in there. */
  openTeamResult(input: import('./team-result-adoption').TeamResultTarget & { view?: CardDiffView }): Promise<import('./team-result-adoption').TeamResultLook>;
  expandTeamResult(input: import('./team-result-adoption').TeamResultTarget & Omit<import('./diff-review').ExpandCardDiff, 'cardId'>): Promise<import('./diff-review').ExpandedCardDiff>;
  picturesOfTeamResult(input: import('./team-result-adoption').TeamResultTarget & Omit<import('./diff-review').ExpandCardDiff, 'cardId'>): Promise<import('./diff-review').DiffPicture[]>;
  testTeamResult(input: import('./team-result-adoption').TeamResultTarget & { token: string }): Promise<import('./team-result-adoption').TeamResultTest>;
  stopTeamResultTest(input: { token: string }): Promise<void>;
  setTeamResultTestScript(input: { target: import('./team-result-adoption').TeamResultTarget; script: string }): Promise<void>;
  adoptTeamResult(input: import('./team-result-adoption').TeamResultTarget & import('./team-result-adoption').AdoptTeamResult): Promise<import('./team-result-adoption').AdoptedTeamResult>;
  declineTeamResult(input: import('./team-result-adoption').TeamResultTarget & { transferId: string }): Promise<void>;
  /** What taking an adopted result back would do now, or bringing it back again. `null` when nothing of it is in the project. */
  lookAtTakeBack(input: import('./take-back').TakeBackTarget & { view?: CardDiffView }): Promise<import('./take-back').TakeBackLook | null>;
  expandTakeBack(input: import('./take-back').TakeBackTarget & Omit<import('./diff-review').ExpandCardDiff, 'cardId'>): Promise<import('./diff-review').ExpandedCardDiff>;
  picturesOfTakeBack(input: import('./take-back').TakeBackTarget & Omit<import('./diff-review').ExpandCardDiff, 'cardId'>): Promise<import('./diff-review').DiffPicture[]>;
  testTakeBack(input: import('./take-back').TakeBackTarget & { token: string }): Promise<import('./take-back').TakeBackTest>;
  stopTakeBackTest(input: { token: string }): Promise<void>;
  /** One more commit on top of the project. The history stays as it is. */
  takeBack(input: import('./take-back').TakeBackTarget & import('./take-back').TakeBackConsent): Promise<import('./take-back').TakenBack>;
  /** New runs of everybody start from the commit that the owner's project folder has now. */
  shareTeamProjectState(input: TeamAgentScope & { commit: string }): Promise<TeamAgentSetup>;
  prepareTeamMemberResultShare(input: { workspaceId: string; projectId: string; cardId: string; runId: string; confirmedHeadCommit: string; confirmedOpen?: string; confirmedFileSet?: string }): Promise<import('../main/team-member-transfer-store').MemberTransferManifest>;
  pendingTeamMemberResultShare(input: { workspaceId: string; projectId: string; cardId: string; runId: string }): Promise<import('../main/team-member-transfer-store').MemberTransferManifest | null>;
  sendTeamMemberResultShare(input: { workspaceId: string; projectId: string; cardId: string; runId: string; transferId: string; confirmedFileSet?: string; allowOwnerShare?: true }): Promise<import('../main/team-member-transfer-store').MemberTransferReceipt>;
  checkTeamMemberResultShareReceipt(input: { workspaceId: string; projectId: string; cardId: string; runId: string; transferId: string }): Promise<import('../main/team-member-transfer-store').MemberTransferReceipt | null>;
  cancelTeamMemberResultShare(input: { workspaceId: string; projectId: string; cardId: string; runId: string; transferId: string }): Promise<void>;
  pendingTeamMemberReportForCard(input: { workspaceId: string; projectId: string; cardId: string }): Promise<PendingMemberReport | null>;
  teamMemberRunCollisions(input: { workspaceId: string; projectId: string; runId: string }): Promise<import('../main/team-member-collisions').TeamMemberCollisionAssessment>;
  localTeamMemberActivity(input: { workspaceId: string; projectId: string }): Promise<Record<string, import('../main/team-member-activity-buffer').LocalTeamMemberActivity>>;
  /** The exact task a start would hand over, or null if the team server cannot tell it yet. Reserves nothing. */
  /** What the last run of a team card left, for people who may start agents. Null if there is nothing or the team server does not know it. */
  teamRunHandoff(input: { workspaceId: string; projectId: string; cardId: string; expectedMemberId: string; expectedRevision: number }): Promise<import('./team-earlier-run').TeamEarlierRun | null>;
  deleteTeamRunHandoff(input: { workspaceId: string; projectId: string; expectedMemberId: string; runId: string }): Promise<void>;
  previewTeamMemberStart(input: import('./start-package').MemberStartRequest): Promise<import('./start-package').StartPackagePreview | null>;
  startTeamMemberAgent(input: import('./start-package').MemberStartRequest & { model?: string; effort?: ColumnEffort }): Promise<import('../main/team-member-worker').TeamMemberWorkerResult>;
  teamRunSupplement(input: import('./team-run-supplement').SupplementAction): Promise<import('./team-run-supplement').SupplementReport>;
  stopTeamMemberAgent(input: { workspaceId: string; projectId: string; cardId: string }): Promise<boolean>;
  openTeamMemberWorktree(input: { workspaceId: string; projectId: string; cardId: string; runId: string }): Promise<string | null>;
  onTeamMemberWorkerEvent(callback: (event: { workspaceId: string; projectId: string; cardId: string;
    actorId: string; runId: string; type: 'state' | 'output' | 'raw'; data: string }) => void): () => void;
  setTeamCardPriority(input: { workspaceId: string; projectId: string; expectedMemberId?: string; cardId: string; priority: CardPriority;
    expectedRevision: number; mutationId: string }): Promise<{ cardId: string; revision: number; priority: CardPriority; repeated: boolean }>;
  setTeamCardTitle(input: { workspaceId: string; projectId: string; expectedMemberId?: string; cardId: string; title: string;
    expectedRevision: number; mutationId: string }): Promise<{ cardId: string; title: string; revision: number; repeated: boolean }>;
  setTeamCardPlanning(input: { workspaceId: string; projectId: string; expectedMemberId?: string; cardId: string;
    plannedDueDate?: string | null; expectedPlannedDueDate?: string | null;
    planningArea: string | null; nextStep: string | null; expectedRevision: number; mutationId: string }): Promise<{
      cardId: string; revision: number; planningArea: string | null; nextStep: string | null; plannedDueDate?: string | null; repeated: boolean }>;
  teamCardPlanningRequests(input: { workspaceId: string; projectId: string; cardId: string }):
    Promise<import('../main/team-card-planning-requests').TeamCardPlanningRequest[]>;
  pendingCardPlanningDecisions(input: { workspaceId: string; projectId: string }):
    Promise<import('../main/team-card-planning-requests').TeamCardPlanningDecisionList>;
  teamCardPlanningSource(input: { workspaceId: string; projectId: string; cardId: string; requestId: string }):
    Promise<import('../main/team-card-planning-requests').TeamCardPlanningSource>;
  proposeTeamCardPlanning(input: { workspaceId: string; expectedMemberId?: string; projectId: string; cardId: string;
    planningArea: string | null; nextStep: string | null; plannedDueDate?: string | null; rationale: string;
    baseRevision: number; mutationId: string; sourceMessageId?: string | null;
    sourceManagerReplyId?: string | null }): Promise<{
      request: import('../main/team-card-planning-requests').TeamCardPlanningRequest; repeated: boolean }>;
  decideTeamCardPlanning(input: { workspaceId: string; projectId: string; cardId: string;
    requestId: string; decision: 'accept' | 'reject'; reason: string;
    expectedRevision: number; mutationId: string }): Promise<{
      request: import('../main/team-card-planning-requests').TeamCardPlanningRequest; repeated: boolean }>;
  assignTeamCard(input: { workspaceId: string; expectedMemberId: string; projectId: string; cardId: string; assigneeMemberId: string | null;
    expectedRevision: number; mutationId: string }): Promise<{ cardId: string; assigneeMemberId: string | null;
    revision: number; repeated: boolean }>;
  setTeamPhaseRules(input: import('./team-phase-rules').TeamRulesChange): Promise<import('./team-phase-rules').TeamRulesReceipt>;
  setTeamCardBase(input: import('./team-card-base').TeamCardBaseChange): Promise<import('./team-card-base').TeamCardBaseReceipt>;
  /** Looks a file or folder up in the own project folder. Nothing about the folder leaves the device. */
  checkTeamProjectPath(input: { workspaceId: string; projectId: string; expectedMemberId: string; path: string; commit?: string }): Promise<import('./team-agent-context').CheckedProjectPath>;
  /** Rules a hosted project keeps for the agents of its members. */
  teamAgentRules(input: { workspaceId: string; projectId: string; expectedMemberId: string }): Promise<import('./team-agent-context').AgentRules>;
  setTeamAgentRules(input: import('./team-agent-context').AgentRulesChange): Promise<import('./team-agent-context').AgentRules>;
  setTeamCardPaths(input: import('./team-agent-context').CardPathsChange): Promise<import('./team-agent-context').CardPathsReceipt>;
  /** From the own checkout. `base` asks whether it is there and whether its branch moved on. */
  teamBaseBranches(input: { workspaceId: string; projectId: string; expectedMemberId?: string; base?: import('./team-card-base').TeamBaseSetting }): Promise<import('./team-card-base').TeamBaseBranches>;
  setTeamCardAgent(input: import('./team-card-agent').TeamCardAgentChange): Promise<import('./team-card-agent').TeamCardAgentReceipt>;
  changeTeamBoard(input: import('./team-board-change').TeamBoardChange): Promise<import('./team-board-change').TeamBoardReceipt>;
  changeTeamColumn(input: import('./team-board-column').TeamColumnChange): Promise<import('./team-board-column').TeamColumnReceipt>;
  reorderTeamColumn(input: import('./team-board-column').TeamColumnOrder): Promise<import('./team-board-column').TeamColumnOrderReceipt>;
  changeTeamLabels(input: import('./team-labels').TeamLabelCommand): Promise<import('./team-labels').TeamLabelReceipt>;
  applyTeamColumnPlan(input: import('./column-plan').TeamColumnPlan): Promise<import('./column-plan').ColumnPlanReceipt>;
  teamCardArchive(input: import('./team-card-archive').ArchiveQuery): Promise<import('./team-card-archive').TeamArchivePage>;
  changeTeamCardArchive(input: import('./team-card-archive').TeamArchiveChange): Promise<import('./team-card-archive').TeamArchiveReceipt>;
  reviewTeamCardArchive(input: import('./team-card-archive').TeamArchiveReview): Promise<import('./team-card-archive').TeamArchiveReceipt>;
  teamCardTrash(input: import('./team-card-archive').ArchiveQuery): Promise<import('./team-card-trash').TeamTrashPage>;
  teamCardTrashEffects(input: import('./team-card-trash').TrashEffectsQuery): Promise<import('./team-card-trash').TeamTrashEffects>;
  teamCardDescription(input: import('./team-card-description').DescriptionTarget): Promise<import('./team-card-description').DescriptionReview>;
  teamCardDescriptionVersion(input: import('./team-card-description').DescriptionVersionQuery): Promise<import('./team-card-description').DescriptionVersionText>;
  acceptTeamCardDescription(input: import('./team-card-description').DescriptionAccept): Promise<import('./team-card-description').DescriptionReceipt>;
  teamCardChanges(input: import('./team-card-archive').ArchiveScope): Promise<import('./team-card-change').TeamCardChanges>;
  changeTeamCard(input: import('./team-card-change').TeamCardChangeDecision): Promise<import('./team-card-change').TeamCardChangeResult>;
  changeTeamCardTrash(input: import('./team-card-trash').TeamTrashCommand): Promise<import('./team-card-trash').TeamTrashReceipt>;
  moveTeamCard(input: { workspaceId: string; expectedMemberId: string; projectId: string; cardId: string; columnId: string; expectedAutoStart?: boolean;
    expectedRevision: number; mutationId: string; approval?: { runId: string | null } }): Promise<{ cardId: string; columnId: string; revision: number;
    repeated: boolean; agentLaunch: import('../main/team-workspace').TeamAgentLaunch | null }>;
  teamCardBrief(input: import('./team-card-brief').TeamCardBriefRequest): Promise<import('./team-card-brief').TeamCardBrief | null>;
  teamCardDraft(input: DraftReadTarget): Promise<import('../main/team-card-draft').TeamCardDraft>;
  teamWhiteboard(input: { workspaceId: string; projectId: string; expectedMemberId?: string; levels?: boolean }): Promise<import('./team-whiteboard').TeamWhiteboardSnapshot>;
  whiteboardManager(input: import('./device-manager').DeviceManagerScope): Promise<import('./team-whiteboard-ai').WhiteboardManagerState>;
  localOllamaModels(): Promise<string[]>;
  discussTeamWhiteboardSelection(input: import('./team-whiteboard-ai').TeamWhiteboardAiInput):
    Promise<import('./team-whiteboard-ai').TeamWhiteboardAiReply>;
  shareTeamWhiteboardAiDraft(input: import('./team-whiteboard-ai').ShareTeamWhiteboardAiInput):
    Promise<import('./team-whiteboard-ai').ShareTeamWhiteboardAiResult>;
  listTeamPlanRequests(input: { workspaceId: string; projectId: string; expectedMemberId?: string }): Promise<import('./team-whiteboard').TeamPlanRequest[]>;
  previewTeamPlanBundle(input: { workspaceId: string; projectId: string } & import('./team-whiteboard').TeamPlanBundleInput): Promise<import('./team-whiteboard').TeamPlanBundlePreview>;
  listTeamPlanBundles(input: { workspaceId: string; projectId: string; expectedMemberId?: string }): Promise<import('./team-whiteboard').TeamPlanBundleRequest[]>;
  submitTeamPlanBundle(input: { workspaceId: string; projectId: string; previewToken: string;
    mutationId: string } & import('./team-whiteboard').TeamPlanBundleInput): Promise<import('./team-whiteboard').TeamPlanBundleResult>;
  acceptTeamPlanBundle(input: { workspaceId: string; projectId: string; previewToken: string;
    mutationId: string } & import('./team-whiteboard').TeamPlanBundleInput): Promise<import('./team-whiteboard').TeamPlanBundleResult>;
  decideTeamPlanBundle(input: { workspaceId: string; projectId: string; requestId: string;
    decision: 'approve' | 'reject'; reason: string; mutationId: string }): Promise<import('./team-whiteboard').TeamPlanBundleResult>;
  listTeamProjectMessages(input: { workspaceId: string; projectId: string; expectedMemberId: string; topicCardId?: string | null }):
    Promise<import('./team-project-discussion').TeamProjectMessage[]>;
  setTeamDiscussionTyping(input: import('./team-typing').TypingRequest): Promise<void>;
  teamDiscussionPage(input: { workspaceId: string; projectId: string; expectedMemberId: string; topicCardId: string | null; catalogVersion?: string }):
    Promise<import('./team-project-discussion').TeamDiscussionPage>;
  listTeamManagerQuestions(input: import('./team-project-discussion').ManagerQuestionQuery):
    Promise<import('./team-project-discussion').ManagerQuestionPage>;
  answerTeamManagerQuestion(input: import('./team-project-discussion').ManagerQuestionPost):
    Promise<import('./team-project-discussion').TeamProjectMessageResult>;
  listTeamTopicMutes(input: { workspaceId: string; projectId: string; expectedMemberId: string }): Promise<Array<string | null>>;
  setTeamTopicMute(input: { workspaceId: string; projectId: string; expectedMemberId: string; topicCardId: string | null;
    muted: boolean }): Promise<{ topicCardId: string | null; muted: boolean }>;
  postTeamProjectMessage(input: { workspaceId: string; projectId: string; expectedMemberId: string; mutationId: string; topicCardId?: string | null } &
    import('./team-project-discussion').MessageText):
    Promise<import('./team-project-discussion').TeamProjectMessageResult>;
  pendingTeamProjectMessages(input: { workspaceId: string; projectId: string; expectedMemberId: string }):
    Promise<import('../main/team-project-message-outbox').PendingTeamProjectMessage[]>;
  discardTeamProjectMessage(input: { workspaceId: string; projectId: string; expectedMemberId: string; mutationId: string }): Promise<void>;
  /** Only on this device. Nothing here reaches the team. */
  teamChatDrafts(input: import('./team-project-discussion').TeamChatDraftScope): Promise<import('./team-project-discussion').TeamChatDraft[]>;
  saveTeamChatDraft(input: import('./team-project-discussion').TeamChatDraftScope & import('./team-project-discussion').TeamChatDraft): Promise<void>;
  previewTeamPlanRequest(input: { workspaceId: string; projectId: string; expectedMemberId?: string; nodeId: string;
    targetColumnId: string; existingCardId?: string | null }): Promise<import('./team-whiteboard').TeamWhiteboardPromotionPreview>;
  submitTeamPlanRequest(input: { workspaceId: string; projectId: string; expectedMemberId?: string; nodeId: string;
    targetColumnId: string; sourceRevision: number; previewToken: string;
    mutationId: string; existingCardId?: string | null }): Promise<import('./team-whiteboard').TeamPlanRequestResult>;
  decideTeamPlanRequest(input: { workspaceId: string; projectId: string; requestId: string;
    decision: 'approve' | 'reject'; reason: string; mutationId: string }): Promise<import('./team-whiteboard').TeamPlanRequestResult>;
  mutateTeamWhiteboard(input: { workspaceId: string; projectId: string; mutationId: string; expectedMemberId?: string;
    operation: import('./team-whiteboard').TeamWhiteboardOperation }): Promise<import('./team-whiteboard').TeamWhiteboardMutationResult>;
  pendingTeamWhiteboardMutations(input: { workspaceId: string; projectId: string }):
    Promise<import('../main/team-whiteboard-outbox').PendingTeamWhiteboardMutation[]>;
  discardTeamWhiteboardMutation(input: { workspaceId: string; projectId: string; mutationId: string }): Promise<void>;
  previewTeamWhiteboardPromotion(input: { workspaceId: string; projectId: string; expectedMemberId?: string; nodeId: string;
    targetColumnId: string; existingCardId?: string | null }): Promise<import('./team-whiteboard').TeamWhiteboardPromotionPreview>;
  acceptTeamWhiteboardPromotion(input: { workspaceId: string; projectId: string; expectedMemberId?: string; nodeId: string;
    targetColumnId: string; previewToken: string; mutationId: string;
    existingCardId?: string | null }): Promise<import('./team-whiteboard').TeamWhiteboardPromotionResult>;
  setTeamWhiteboardSelection(input: { workspaceId: string; projectId: string; clientId: string;
    nodeIds: string[] }): Promise<import('./team-whiteboard').TeamWhiteboardSelectionMember[]>;
  startTeamWhiteboardWatch(input: { watchId: string; workspaceId: string; projectId: string; clientId: string }): Promise<void>;
  stopTeamWhiteboardWatch(watchId: string): Promise<void>;
  onTeamWhiteboardEvent(callback: (event: import('./team-whiteboard').TeamWhiteboardWindowEvent) => void): () => void;
  startTeamBoardWatch(input: import('./team-board-watch').TeamBoardWatchInput): Promise<void>;
  stopTeamBoardWatch(watchId: string): Promise<void>;
  onTeamBoardEvent(callback: (event: import('./team-board-watch').TeamBoardWatchEvent) => void): () => void;
  updateTeamCardDraft(input: DraftEditorTarget & import('../main/team-draft-outbox').PendingTeamDraftUpdate): Promise<import('../main/team-card-draft').TeamCardDraft & { repeated: boolean }>;
  stageTeamCardDraftUpdate(input: DraftEditorTarget & import('../main/team-draft-outbox').StagedTeamDraftUpdate): Promise<void>;
  pendingTeamCardDraftUpdates(input: DraftReadTarget): Promise<import('../main/team-draft-outbox').PendingTeamDraftUpdate[]>;
  resumeTeamCardDraftUpdates(input: DraftEditorTarget): Promise<number>;
  startTeamDraftWatch(input: DraftEditorTarget & { watchId: string }): Promise<void>;
  stopTeamDraftWatch(watchId: string): Promise<void>;
  onTeamDraftEvent(callback: (event: TeamDraftWindowEvent) => void): () => void;
  apiContractOverview(projectId: string): Promise<import('./api-contract').ApiContractOverview>;
  previewApiContract(input: { projectId: string; draft: import('./api-contract').ApiContractDraft }): Promise<import('./api-contract').ApiContractPreview>;
  saveApiContract(input: { projectId: string; draft: import('./api-contract').ApiContractDraft; fingerprint: string; expectedLatestRevision: number }): Promise<import('./api-contract').ApiContractVersion>;
  bindCardApiContract(input: { projectId: string; cardId: string; revision: number | null; expectedContentRevision: number }): Promise<import('./api-contract').ApiContractOverview>;
  checkApiContractResponse(input: { projectId: string; revision: number; status: number; responseText: string }): Promise<import('./api-contract').ApiContractCheck>;
  apiContractMockState(projectId: string): Promise<import('./api-contract').ApiContractMockState>;
  startApiContractMock(input: { projectId: string; revision: number }): Promise<import('./api-contract').ApiContractMockState>;
  stopApiContractMock(projectId: string): Promise<import('./api-contract').ApiContractMockState>;
  checkApiContractEndpoint(input: { projectId: string; revision: number; baseUrl: string }): Promise<import('./api-contract').ApiContractLiveCheck>;
  apiContractLiveChecks(projectId: string): Promise<import('./api-contract').ApiContractLiveCheck[]>;
  requirementConflictBoard(projectId: string): Promise<import('./requirement-conflicts').RequirementConflictBoard>;
  addRequirementClaim(input: { projectId: string; cardId: string; criterionId: string; component: string; scope: string; property: string; stance: import('./requirement-conflicts').RequirementStance; expectedCardRevision: number; expectedCriterionText?: string; suggestionEvidence?: import('./requirement-conflicts').RequirementSuggestionEvidence }): Promise<import('./requirement-conflicts').RequirementConflictBoard>;
  refreshRequirementClaim(input: { projectId: string; claimId: string; expectedCardRevision: number }): Promise<import('./requirement-conflicts').RequirementConflictBoard>;
  removeRequirementClaim(input: { projectId: string; claimId: string }): Promise<import('./requirement-conflicts').RequirementConflictBoard>;
  resolveRequirementConflict(input: { projectId: string; pairKey: string; fingerprint: string; status: 'chosen' | 'dismissed'; winnerClaimId?: string | null; reason: string }): Promise<import('./requirement-conflicts').RequirementConflictBoard>;
  releaseUpdateState(): Promise<ReleaseUpdateState>;
  installReleaseUpdate(): Promise<ReleaseUpdateState>;
  laterReleaseUpdate(): Promise<ReleaseUpdateState>;
  releaseNews(): Promise<ReleaseNewsState>;
  releaseNewsSeen(): Promise<void>;
  onReleaseUpdateState(callback: (state: ReleaseUpdateState) => void): () => void;
  agentCardMetadataEnabled(projectId: string): Promise<boolean>;
  agentCardMetadataAvailable(): Promise<boolean>;
  setAgentCardMetadataEnabled(input: { projectId: string; enabled: boolean }): Promise<boolean>;
  agentCardMetadataAudit(projectId: string): Promise<import('./agent-card-metadata').AgentCardMetadataAudit[]>;
  agentBrowserPolicy(projectId: string): Promise<import('./agent-browser').AgentBrowserPolicy>;
  agentBrowserSteps(cardId: string): Promise<import('./agent-browser').AgentBrowserStepRecord[]>;
  projectCodexWorkflowAccess(projectId: string): Promise<import('./project-agent-rights').ProjectCodexWorkflowAccess>;
  setProjectCodexWorkflowAccess(input: import('./project-agent-rights').SetProjectCodexWorkflowAccessInput): Promise<import('./project-agent-rights').ProjectCodexWorkflowAccess>;
  claudeCommands(projectId: string): Promise<import('./project-agent-rights').ClaudeCommands>;
  setClaudeCommands(input: import('./project-agent-rights').SetClaudeCommandsInput): Promise<import('./project-agent-rights').ClaudeCommands>;
  /** The first setting that is proven to be missing here, unless the person dismissed it. Changes nothing. */
  setupHints(scope: import('./setup-hints').SetupHintScope): Promise<import('./setup-hints').SetupHint[]>;
  settleSetupHint(input: import('./setup-hints').SettleSetupHintInput): Promise<void>;
  onSetupHints(callback: () => void): () => void;
  /** Whether this project is a Roblox game, as far as this device can prove it. */
  robloxProject(projectId: string): Promise<boolean>;
  /** With `look` Roblox Studio is asked first which games are open. That takes a few seconds. */
  projectStudio(input: { projectId: string; look: boolean }): Promise<import('./roblox-studio').ProjectStudio>;
  setProjectStudio(input: import('./roblox-studio').SetProjectStudioInput): Promise<import('./roblox-studio').ProjectStudio>;
  cardStudio(input: import('./roblox-studio').StudioCard): Promise<import('./roblox-studio').CardStudio>;
  setCardStudio(input: import('./roblox-studio').SetCardStudioInput): Promise<import('./roblox-studio').CardStudio>;
  agentBrowserAvailable(): Promise<boolean>;
  agentPreviewLaunch(input: { cardId: string; agentId: string }): Promise<import('./agent-preview').PreviewLaunch | null>;
  agentPreviewCommand(input: import('./agent-preview').PreviewCommand): Promise<import('./agent-preview').PreviewStatus>;
  agentPreviewImage(input: import('./agent-preview').PreviewImageRequest): Promise<string>;
  setAgentBrowserPolicy(input: import('./agent-browser').AgentBrowserPolicy): Promise<import('./agent-browser').AgentBrowserPolicy>;
  devEnvironmentProfile(projectId: string): Promise<import('./dev-environment').DevEnvironmentProfile | null>;
  saveDevEnvironmentProfile(input: import('./dev-environment').SaveDevEnvironmentProfile): Promise<import('./dev-environment').DevEnvironmentProfile>;
  devEnvironmentAudit(input: { projectId: string; cardId: string }): Promise<import('./dev-environment').DevEnvironmentAuditEvent[]>;
  inspectDevEnvironment(input: { projectId: string; cardId: string }): Promise<import('./dev-environment').DevEnvironmentInspection>;
  adviseDevEnvironment(input: { projectId: string; cardId: string; language?: import('./answer-language').AnswerLanguage }): Promise<import('./dev-environment').GuidedDevEnvironmentAdvice>;
  applyGuidedDevEnvironment(input: { adviceId: string; projectId: string; cardId: string }): Promise<import('./dev-environment').DevEnvironmentProfile>;
  cardDevEnvironment(cardId: string): Promise<import('./dev-environment').CardDevEnvironment | null>;
  verifyCardDevEnvironment(input: { cardId: string; expectedRunId: string }): Promise<import('./dev-environment').CardDevEnvironment>;
  openCardPreview(input: { cardId: string; expectedRunId: string }): Promise<import('./dev-environment').CardDevEnvironment>;
  cardPage(cardId: string): Promise<import('./card-page').CardPageState>;
  cardPageWindow(input: import('./page-window').CardPageWindowInput): Promise<BrowserState>;
  openCardPage(input: import('./card-page').OpenCardPageInput): Promise<import('./card-page').CardPageState>;
  markCardPage(input: import('./page-mark').PageMarkInput): Promise<import('./page-mark').PageMark | null>;
  cancelPageMark(): Promise<void>;
  setProjectStartPage(input: import('./card-page').StartPageInput): Promise<string | null>;
  startCardDevEnvironment(input: { cardId: string; expectedProfileFingerprint: string }): Promise<import('./dev-environment').CardDevEnvironment>;
  stopCardDevEnvironment(runId: string): Promise<import('./dev-environment').CardDevEnvironment>;
  devAccountOverview(input: { projectId: string; cardId: string }): Promise<import('./dev-account').DevAccountOverview>;
  createDevAccount(input: import('./dev-account').CreateDevAccount): Promise<import('./dev-account').DevAccount>;
  assignDevAccount(input: { projectId: string; cardId: string; accountId: string | null; expectedCardRevision: number }): Promise<import('./dev-account').DevAccountOverview>;
  openDevAccount(cardId: string): Promise<string>;
  probeDevAccount(cardId: string): Promise<import('./dev-account').DevAccountProbe>;
  forgetDevAccountSession(input: { projectId: string; accountId: string }): Promise<void>;
  devAccountSavedLoginStatus(cardId: string): Promise<import('./dev-account').DevAccountSavedLoginStatus>;
  saveDevAccountLogin(cardId: string): Promise<import('./dev-account').DevAccountSavedLoginStatus>;
  devAccountSeedConfig(cardId: string): Promise<import('./dev-account').DevAccountSeedConfig | null>;
  saveDevAccountSeedConfig(input: { cardId: string; path: string }): Promise<import('./dev-account').DevAccountSeedConfig>;
  lastDevAccountSeedAttempt(input: { cardId: string; targetId: string }): Promise<import('./dev-account').DevAccountSeedAttempt | null>;
  checkDevAccountSeed(input: { cardId: string; targetId: string }): Promise<import('./dev-account').DevAccountSeedCheck>;
  createDevAccountSeed(input: { cardId: string; targetId: string; checkId: string }): Promise<import('./dev-account').DevAccountSeedAttempt>;
  previewTeamTransfer(input: import('./team-plan-transfer').TransferSource): Promise<import('./team-plan-transfer').TransferPreview>;
  confirmTeamTransfer(input: import('./team-plan-transfer').TransferConfirmation): Promise<import('./team-plan-transfer').TransferResult>;
  /** What agents here get for a project that moved without it. Undefined if there is nothing. */
  transferContext(projectId: string): Promise<import('./team-plan-transfer').TransferContext | undefined>;
  giveTransferContext(input: { projectId: string; digest: string }): Promise<import('./team-agent-context').AgentContextReceipt>;
  pendingTeamTransfers(): Promise<import('./team-plan-transfer').TransferSource[]>;
  cancelTeamTransfer(input: import('./team-plan-transfer').TransferCancellation): Promise<void>;
  transferredProjects(): Promise<import('./team-plan-transfer').TransferredProject[]>;
  projects(): Promise<Project[]>;
  projectOrganization(): Promise<ProjectOrganization>;
  createProjectGroup(name: string): Promise<ProjectOrganization>;
  renameProjectGroup(input: { groupId: string; name: string }): Promise<ProjectOrganization>;
  deleteProjectGroup(groupId: string): Promise<ProjectOrganization>;
  assignProjectGroup(input: { projectId: string; groupId: string | null }): Promise<ProjectOrganization>;
  setProjectSort(sort: ProjectSort): Promise<ProjectOrganization>;
  componentCatalog(projectId: string): Promise<ComponentCatalog>;
  componentRecommendations(cardId: string): Promise<ComponentRecommendationResult>;
  cardComponentChoiceState(cardId: string): Promise<CardComponentChoiceState>;
  projectComponentLibrary(projectId: string): Promise<ProjectComponentLibrary>;
  addCardComponentChoice(input: AddCardComponentChoice): Promise<CardComponentChoiceState>;
  removeCardComponentChoice(input: { cardId: string; choiceId: string; expectedContentRevision: number }): Promise<CardComponentChoiceState>;
  addCardComponentVariant(input: AddCardComponentVariant): Promise<CardComponentChoiceState>;
  removeCardComponentVariant(input: { cardId: string; variantId: string; expectedContentRevision: number }): Promise<CardComponentChoiceState>;
  cardComponentVariantScreenshot(input: { cardId: string; variantId: string }): Promise<string>;
  createProject(input: { name: string; path: string }): Promise<Project>;
  chooseProjectFolder(): Promise<string | null>;
  projectGitSetup(input: import('./project-git-setup').ProjectGitSetupCall): Promise<import('./project-git-setup').ProjectGitSetupResult>;
  saveTeamPlanCopy(input: import('./team-plan-snapshot').TeamPlanSnapshotTarget):
    Promise<{ cards: number; nodes: number; omissions: import('./team-plan-snapshot').TeamPlanOmission[] } | null>;
  openTeamPlanCopy(): Promise<import('./team-plan-snapshot').TeamPlanSnapshot | null>;
  exportProjectPackage(projectId: string): Promise<ProjectPackageExportResult | null>;
  previewProjectPackage(): Promise<ProjectPackagePreview | null>;
  importProjectPackage(input: { fingerprint: string; name: string; path: string }): Promise<Project>;
  /** `held`: ended runs whose text the caller still has, each with the time of its last output. */
  snapshot(projectId: string, held?: Record<string, string | null>): Promise<ProjectSnapshot>;
  codexReserve(input?: import('./usage-reserve').ReserveChoice): Promise<import('./usage-reserve').ReserveDetails>;
  usageSessions(input: { projectId: string; since: string }): Promise<UsageSessionPage>;
  projectChangelog(input: { projectId: string; period: ChangelogPeriod; scope?: ChangelogScope; cardId?: string }): Promise<ProjectChangelog>;
  setChangelogReversalIntent(input: import('./changelog').ChangelogReversalDecision): Promise<import('./changelog').ChangelogReversal>;
  listMilestones(projectId: string): Promise<import('./milestones').ProjectMilestone[]>;
  createMilestone(input: { projectId: string; label: string }): Promise<import('./milestones').ProjectMilestone>;
  createMilestoneWithPreview(input: { projectId: string; label: string; url: string }): Promise<import('./milestones').ProjectMilestone>;
  milestonePreviewImage(input: { projectId: string; milestoneId: string }): Promise<string>;
  compareMilestone(input: { projectId: string; milestoneId: string }): Promise<import('./milestones').MilestoneComparison>;
  checkoutMilestone(input: { projectId: string; milestoneId: string; confirm: boolean }): Promise<import('./milestones').MilestoneCheckout>;
  ideas(projectId: string): Promise<import('./ideas').Idea[]>;
  brainstormIdeas(input: import('./brainstorm').BrainstormInput): Promise<import('./brainstorm').BrainstormReply>;
  shareBrainstormFeature(input: import('./brainstorm').ShareFeature): Promise<string>;
  previewIdeaMatches(input: { projectId: string; ideaId: string }): Promise<IdeaMatchPreview>;
  linkIdeaMatch(input: { projectId: string; ideaId: string; kind: IdeaMatchKind; sourceId: string; expectedSignature: string }): Promise<IdeaMatchPreview>;
  unlinkIdeaMatch(input: { projectId: string; ideaId: string; kind: IdeaMatchKind; sourceId: string }): Promise<IdeaMatchPreview>;
  splitIdea(input: import('./idea-split').IdeaSplitInput): Promise<import('./idea-split').IdeaSplitResult>;
  undoIdeaSplit(input: { projectId: string; ideaId: string }): Promise<void>;
  orderIdea(input: import('./ideas').IdeaOrderInput): Promise<void>;
  ideaTransfer(input: import('./idea-transfer').IdeaTransferRequest): Promise<import('./idea-transfer').IdeaTransfer | null>;
  saveIdea(input: { projectId: string; id?: string; createToken?: string; title: string; body: string; category: import('./ideas').IdeaCategory; turns: DraftTurn[]; placementDraft?: import('./ideas').IdeaPlacementDraft | null }): Promise<import('./ideas').Idea>;
  discussIdea(input: { projectId: string; ideaId?: string; turns: DraftTurn[]; title: string; body: string; category: import('./ideas').IdeaCategory; recipientKey?: string }): Promise<import('./ideas').IdeaReply>;
  previewIdeaSelection(input: { projectId: string; ideaIds: string[] }): Promise<import('./ideas').IdeaSelectionPreview>;
  discussIdeaSelection(input: { projectId: string; ideaIds: string[]; previewToken: string; turns: DraftTurn[] }): Promise<import('./ideas').IdeaReply>;
  previewIdeaSynthesis(input: { projectId: string; ideaIds: string[]; selectionPreviewToken: string; title: string; body: string; category: import('./ideas').IdeaCategory }): Promise<import('./ideas').IdeaSynthesisPreview>;
  saveIdeaSynthesis(input: { projectId: string; ideaIds: string[]; selectionPreviewToken: string; title: string; body: string; category: import('./ideas').IdeaCategory; previewToken: string }): Promise<import('./ideas').Idea>;
  previewIdeaCardConversion(input: { projectId: string; ideaId: string; columnId: string; afterCardId?: string | null }): Promise<IdeaCardConversionPreview>;
  convertIdeaToCard(input: { projectId: string; ideaId: string; columnId: string; afterCardId?: string | null; previewToken: string }): Promise<Card>;
  /** Undefined when the team server cannot list the collected ideas yet. */
  teamIdeas(input: import('./team-trello').TeamTrelloScope): Promise<import('./team-trello').TeamIdeaList | undefined>;
  teamIdeaText(input: import('./team-trello').TeamTrelloScope & { ideaId: string }): Promise<import('./team-trello').TeamIdeaText>;
  /** Only where the list says that this person may arrange it. */
  splitTeamIdea(input: import('./team-trello').TeamTrelloScope & Omit<import('./team-trello').TeamIdeaSplit, 'action' | 'confirmed'>): Promise<import('./idea-split').IdeaSplitResult>;
  undoTeamIdeaSplit(input: import('./team-trello').TeamTrelloScope & { ideaId: string }): Promise<void>;
  orderTeamIdea(input: import('./team-trello').TeamTrelloScope & Omit<import('./team-trello').TeamIdeaOrder, 'action'>): Promise<void>;
  teamTransfer(input: import('./team-trello').TeamTransferRequest): Promise<import('./idea-transfer').IdeaTransfer | null | undefined>;
  previewTeamTrelloIdeas(input: import('./team-trello').TeamTrelloInput): Promise<TrelloImportPreview>;
  acceptTeamTrelloIdeas(input: import('./team-trello').TeamTrelloAccept): Promise<{created:number; skipped:number}>;
  previewTrelloIdeas(input: { projectId: string; json: string }): Promise<TrelloImportPreview>;
  acceptTrelloIdeas(input: { projectId: string; json: string; fingerprint: string; sourceIds: string[]; category: import('./ideas').IdeaCategory }): Promise<TrelloIdeaImportResult>;
  compareTrelloIdea(input: { projectId: string; json: string; sourceId: string }): Promise<TrelloIdeaComparison>;
  applyTrelloIdeaSource(input: { projectId: string; json: string; sourceId: string; fingerprint: string; localSignature: string; copyTitle: boolean; copyBody: boolean }): Promise<TrelloIdeaComparison>;
  previewTrelloBoardIdeas(input: { projectId: string; boardId: string }): Promise<TrelloImportPreview>;
  acceptTrelloBoardIdeas(input: { projectId: string; boardId: string; fingerprint: string; sourceIds: string[]; category: import('./ideas').IdeaCategory }): Promise<TrelloIdeaImportResult>;
  compareTrelloBoardIdea(input: { projectId: string; boardId: string; sourceId: string }): Promise<TrelloIdeaComparison>;
  applyTrelloBoardIdeaSource(input: { projectId: string; boardId: string; sourceId: string; fingerprint: string; localSignature: string; copyTitle: boolean; copyBody: boolean }): Promise<TrelloIdeaComparison>;
  whiteboard(projectId: string): Promise<WhiteboardSnapshot>;
  stepWhiteboard(input: { projectId: string; direction: 'undo' | 'redo' }): Promise<void>;
  /** Saves all edits as one step, or none of them. */
  applyWhiteboardChanges(input: { projectId: string; changes: import('./whiteboard-changes').WhiteboardChange[] }): Promise<void>;
  whiteboardCardNodeLinks(cardId: string): Promise<WhiteboardCardNodeLinks>;
  whiteboardFreeLines(projectId: string): Promise<WhiteboardFreeLine[]>;
  createWhiteboardFreeLine(input: { projectId: string; x1: number; y1: number; x2: number; y2: number; lineStyle?: WhiteboardLineStyle; endMarker?: WhiteboardEndMarker; label?: string; boardId?: string | null }): Promise<WhiteboardFreeLine>;
  updateWhiteboardFreeLine(input: { projectId: string; id: string; expectedUpdatedAt: string; x1?: number; y1?: number; x2?: number; y2?: number; lineStyle?: WhiteboardLineStyle; endMarker?: WhiteboardEndMarker; label?: string }): Promise<WhiteboardFreeLine>;
  deleteWhiteboardFreeLine(input: { projectId: string; id: string; expectedUpdatedAt: string }): Promise<void>;
  discussWhiteboardSelection(input: WhiteboardDiscussionInput): Promise<WhiteboardDiscussionReply>;
  discussWhiteboardLevel(input: import('./whiteboard-talk').WhiteboardTalkInput): Promise<import('./whiteboard-talk').WhiteboardTalkReply>;
  discussTeamWhiteboardLevel(input: import('./whiteboard-talk').TeamWhiteboardTalkInput): Promise<import('./whiteboard-talk').WhiteboardTalkReply>;
  themeTokens(projectId: string): Promise<ThemeTokenInventory>;
  previewThemeTokenEdit(input: { projectId: string; token: ThemeTokenDefinition; value: string }): Promise<ThemeTokenEditPreview>;
  applyThemeTokenEdit(input: { projectId: string; token: ThemeTokenDefinition; value: string; reviewToken: string; confirm: boolean }): Promise<ThemeTokenEditResult>;
  whiteboardImpact(input: { projectId: string; nodeId: string }): Promise<WhiteboardImpact>;
  createCardFromWhiteboardImpact(input: { projectId: string; nodeId: string; referencePath: string; site: WhiteboardDirectImporter; columnId: string; title: string; description: string }): Promise<Card>;
  previewRepoMap(projectId: string): Promise<import('./repo-map').RepoMapProposal>;
  acceptRepoMap(input: { projectId: string; fingerprint: string; nodeIds: string[] }): Promise<import('./repo-map').RepoMapImportResult>;
  syncWhiteboardCards(input: { projectId: string; cardIds: string[] }): Promise<{ added: number }>;
  hideWhiteboardCards(input: { projectId: string; cardIds: string[]; hidden: boolean }): Promise<void>;
  suggestCardPlaces(input: import('./whiteboard-card-places').CardPlacesInput): Promise<import('./whiteboard-card-places').CardPlacesReply>;
  suggestTeamCardPlaces(input: import('./whiteboard-card-places').TeamCardPlacesInput): Promise<import('./whiteboard-card-places').CardPlacesReply>;
  createWhiteboardNode(input: { projectId: string; title: string; description?: string; x: number; y: number; width?: number | null; height?: number | null; shape?: WhiteboardNodeShape; reference?: WhiteboardReference | null; materialUrl?: string | null; contentKind?: 'plain' | 'checklist' | 'image'; checklistItems?: WhiteboardChecklistItem[]; sectionId?: string | null; planState?: 'draft' | 'accepted'; boardId?: string | null; subBoard?: boolean }): Promise<WhiteboardNode>;
  chooseWhiteboardImage(input: { projectId: string; x: number; y: number; sectionId?: string | null; boardId?: string | null; transferredPng?: Uint8Array }): Promise<WhiteboardNode | null>;
  whiteboardImage(input: { projectId: string; nodeId: string }): Promise<string>;
  replaceWhiteboardImage(input: { projectId: string; nodeId: string; expectedUpdatedAt: string }): Promise<WhiteboardNode | null>;
  updateWhiteboardNode(input: { projectId: string; id: string; title?: string; description?: string; x?: number; y?: number; width?: number | null; height?: number | null; shape?: WhiteboardNodeShape; reference?: WhiteboardReference | null; materialUrl?: string | null; contentKind?: 'plain' | 'checklist' | 'image'; checklistItems?: WhiteboardChecklistItem[]; sectionId?: string | null; expectedUpdatedAt?: string }): Promise<WhiteboardNode>;
  createWhiteboardSection(input: { projectId: string; title: string; x: number; y: number; width?: number; height?: number; layout?: 'column'; boardId?: string | null }): Promise<WhiteboardSection>;
  updateWhiteboardSection(input: { projectId: string; id: string; title?: string; x?: number; y?: number; width?: number; height?: number; expectedUpdatedAt?: string }): Promise<WhiteboardSection>;
  deleteWhiteboardSection(input: { projectId: string; id: string }): Promise<void>;
  acceptWhiteboardNodeDraft(input: { projectId: string; nodeId: string; expectedUpdatedAt: string }): Promise<WhiteboardNode>;
  previewWhiteboardTaskPromotion(input: WhiteboardTaskPromotionInput): Promise<WhiteboardTaskPromotionPreview>;
  promoteWhiteboardNodeToCard(input: WhiteboardTaskPromotionInput & { expectedUpdatedAt: string; previewToken: string }): Promise<Card>;
  openWhiteboardMaterialUrl(input: { projectId: string; nodeId: string }): Promise<void>;
  deleteWhiteboardNode(input: { projectId: string; id: string; contents?: number }): Promise<void>;
  moveWhiteboardItems(input: import('./whiteboard-move').WhiteboardMoveInput): Promise<void>;
  createWhiteboardEdge(input: { projectId: string; sourceId: string; targetId: string; label?: string; lineStyle?: WhiteboardLineStyle; endMarker?: WhiteboardEndMarker; planState?: 'draft' | 'accepted'; expectedSourceUpdatedAt?: string; expectedTargetUpdatedAt?: string }): Promise<WhiteboardEdge>;
  acceptWhiteboardEdgeDraft(input: { projectId: string; edgeId: string; expectedUpdatedAt: string }): Promise<WhiteboardEdge>;
  previewWhiteboardEdgeDependency(input: { projectId: string; edgeId: string; direction: 'source-before-target' | 'target-before-source' }): Promise<WhiteboardEdgeDependencyPreview>;
  confirmWhiteboardEdgeDependency(input: { projectId: string; edgeId: string; direction: 'source-before-target' | 'target-before-source'; previewToken: string }): Promise<WhiteboardEdge>;
  updateWhiteboardEdge(input: { projectId: string; id: string; label?: string; lineStyle?: WhiteboardLineStyle; endMarker?: WhiteboardEndMarker; expectedUpdatedAt?: string }): Promise<WhiteboardEdge>;
  createCardFromWhiteboardEdge(input: { projectId: string; edgeId: string; columnId: string; title: string; description: string }): Promise<Card>;
  deleteWhiteboardEdge(input: { projectId: string; id: string; expectedUpdatedAt?: string; confirmDependencyRemoval?: boolean }): Promise<void>;
  createColumn(input: { projectId: string; name: string; autoStart?: boolean; agentId?: string | null; model?: string | null; effort?: ColumnEffort | null }): Promise<Column>;
  updateColumn(input: { id: string; name?: string; autoStart?: boolean; agentId?: string | null; model?: string | null; effort?: ColumnEffort | null; tint?: ColumnTint }): Promise<Column>;
  reorderColumn(input: import('./team-board-column').LocalColumnMove): Promise<Column>;
  applyColumnPlan(input: import('./column-plan').ColumnPlan): Promise<import('./column-plan').ColumnPlanReceipt>;
  /** Creates a label, or renames and recolors one on all its cards. */
  saveProjectLabel(input: import('./project-labels').ProjectLabelChange): Promise<import('./project-labels').ProjectLabel>;
  /** Returns how many cards lost the label. */
  deleteProjectLabel(input: import('./project-labels').ProjectLabelRemoval): Promise<number>;
  deleteColumn(id: string): Promise<void>;
  createCard(input: { projectId: string; columnId: string; title: string; description?: string; priority?: CardPriority; labels?: string[];
    /** IDs of files chosen with stageCardFile. */ files?: string[] }): Promise<Card>;
  /** Remembers a dropped, chosen or pasted file on this device for a card that does not exist yet. */
  stageCardFile(file: File): Promise<import('./new-card').CardFileDraft>;
  releaseCardFiles(ids: string[]): Promise<void>;
  designTaskCandidate(input: { projectId: string; selectionId: string }): Promise<CardDesignContextCandidate>;
  createCardFromDesignRequest(input: { projectId: string; selectionId: string; expectedFingerprint: string; columnId: string; title: string; description: string }): Promise<Card>;
  updateCard(input: { id: string; title?: string; description?: string; priority?: CardPriority; labels?: string[]; wireframeRequired?: boolean; plannedDueDate?: string | null; planningArea?: string | null; nextStep?: string | null }): Promise<Card>;
  setCardCompleted(input: { id: string; completed: boolean }): Promise<Card>;
  cardScheduleEvents(cardId: string): Promise<import('./card-schedule').CardScheduleEvent[]>;
  taskRevisionHistory(input: { projectId: string; cardId: string }): Promise<TaskRevisionHistory>;
  cardConversation(input: CardConversationKey): Promise<CardConversation>;
  createConversationCard(input: CreateConversationCardInput): Promise<Card>;
  sendCardMessage(input: SendCardMessageInput): Promise<CardConversation>;
  takeBackCardMessage(input: CardConversationKey & { expectedText?: string; expectedSessionId?: string }): Promise<TakenBackCardMessage>;
  previewTaskRevisionCleanup(input: { projectId: string; cardId: string; revisionId: string }): Promise<TaskRevisionCleanupPreview>;
  confirmTaskRevision(input: ConfirmTaskRevisionInput): Promise<TaskRevisionHistory>;
  submitTaskRevision(input: { projectId: string; cardId: string; revisionId: string; sessionId: string }): Promise<TaskRevisionHistory>;
  cardSplitLinks(cardId: string): Promise<import('./card-split').CardSplitLinks>;
  previewCardSplit(input: import('./card-split').CardSplitInput): Promise<import('./card-split').CardSplitPreview>;
  createCardSplit(input: import('./card-split').CardSplitInput & { token: string; confirm: boolean }): Promise<import('./card-split').CardSplitResult>;
  cardCriteria(cardId: string): Promise<CardCriterion[]>;
  criteriaOverview(input: import('./criteria-proposals').CriteriaRequest): Promise<import('./criteria-proposals').CriteriaOverview>;
  projectCheck(input: import('./project-check').ProjectCheckRequest): Promise<import('./project-check').ProjectCheckView>;
  managerWatch(projectId: string): Promise<import('./manager-watch').WatchOverview>;
  saveManagerWatch(input: import('./manager-watch').WatchRequest): Promise<import('./manager-watch').WatchOverview>;
  stopManagerWatch(projectId: string): Promise<import('./manager-watch').WatchOverview>;
  lookManagerWatch(input: import('./manager-watch').WatchLook): Promise<import('./manager-watch').WatchOverview>;
  startManagerCard(cardId: string): Promise<void>;
  readManagerWatch(input: { projectId: string; upTo: number }): Promise<void>;
  cardWatchCheck(cardId: string): Promise<import('./manager-watch').CardWatchCheck | null>;
  cardProof(cardId: string): Promise<import('./run-proof').CardProof | null>;
  proposeCriteria(input: import('./criteria-proposals').CriteriaQuestion): Promise<import('./criteria-proposals').CriteriaAnswer>;
  acceptCriteria(input: import('./criteria-proposals').CriteriaAcceptance): Promise<void>;
  dismissCriteria(input: { projectId: string; cardIds: string[] }): Promise<void>;
  createCardCriterion(input: { cardId: string; text: string }): Promise<CardCriterion[]>;
  updateCardCriterion(input: { cardId: string; criterionId: string; text: string }): Promise<CardCriterion[]>;
  deleteCardCriterion(input: { cardId: string; criterionId: string }): Promise<CardCriterion[]>;
  linkCardCriterionEvidence(input: { cardId: string; criterionId: string; kind: CardCriterionEvidenceKind; sourceId: string; note: string }): Promise<CardCriterion[]>;
  unlinkCardCriterionEvidence(input: { cardId: string; criterionId: string; evidenceId: string }): Promise<CardCriterion[]>;
  moveCard(input: { id: string; columnId: string; approval?: import('./phase-rules').PhaseApproval }): Promise<Card>;
  /** Fixes an agent for one card, or lets the card follow its column again with null. */
  setCardAgentChoice(input: { projectId: string; cardId: string; choice: import('./card-agent-choice').CardAgentChoice | null; seenAt?: string | null }): Promise<import('./card-agent-choice').CardAgentChoice | null>;
  bulkUpdateCards(input: BulkCardAction): Promise<Card[]>;
  reorderCard(input: { id: string; direction: 'up' | 'down' }): Promise<Card>;
  setCardArchived(input: { id: string; archived: boolean; expected?: Pick<Card, 'projectId' | 'columnId' | 'title' | 'updatedAt' | 'archivedAt'> & {
    team: { workspaceId: string; revision: number } | null;
  } }): Promise<Card>;
  previewCardDeletion(id: string): Promise<{ canDelete: boolean; reason: string | null }>;
  localCardTrash(input: import('./card-trash').TrashRequest): Promise<import('./card-trash').CardTrash>;
  localCardTrashCount(projectId: string): Promise<number>;
  localCardTrashEffects(input: import('./card-trash').TrashEffectsRequest): Promise<import('./card-trash').LocalTrashEffects>;
  /** Undefined means that this team server cannot keep references yet. */
  teamCardReferences(input: { workspaceId: string; expectedMemberId: string; request: import('./card-reference').ReferenceRequest }): Promise<import('./card-reference').CardReferences | undefined>;
  /** `team` asks the team server. No answer means that it is too old for releases. */
  cardKnowledge(input: { request: import('./card-knowledge').KnowledgeRequest; team?: { workspaceId: string; expectedMemberId: string } }): Promise<import('./card-knowledge').CardKnowledge | undefined>;
  /** No answer means that this team server offers no project knowledge for a run. */
  teamRunKnowledge(input: { workspaceId: string; expectedMemberId: string; request: import('./run-knowledge').RunKnowledgeRequest }): Promise<import('./run-knowledge').RunKnowledge | undefined>;
  localCardReferences(input: import('./card-reference').ReferenceRequest): Promise<import('./card-reference').CardReferences>;
  deleteCard(id: string): Promise<void>;
  copyCardId(input: { projectId: string; cardId: string }): Promise<void>;
  cardAttachments(cardId: string): Promise<CardAttachment[]>;
  chooseCardAttachments(cardId: string): Promise<CardAttachment[] | null>;
  openCardAttachment(input: { cardId: string; attachmentId: string }): Promise<void>;
  removeCardAttachment(input: { cardId: string; attachmentId: string }): Promise<void>;
  cardContextReferences(cardId: string): Promise<CardContextReference[]>;
  cardContextCandidateFromAttachment(input: { cardId: string; attachmentId: string }): Promise<string>;
  cardContextCandidateFromWhiteboardNode(input: { cardId: string; nodeId: string }): Promise<{ kind: 'file' | 'folder'; target: string }>;
  addCardContextReferenceFromWhiteboardNode(input: { cardId: string; nodeId: string; expectedKind: 'file' | 'folder'; expectedTarget: string }): Promise<CardContextReference[]>;
  cardContextCandidateFromDesignSelection(input: { cardId: string; selectionId: string }): Promise<CardDesignContextCandidate>;
  addCardContextReferenceFromDesignSelection(input: { cardId: string; selectionId: string; expectedFingerprint: string; note: string }): Promise<CardContextReference[]>;
  addCardContextReference(input: { cardId: string; kind: CardContextKind; target: string }): Promise<CardContextReference[]>;
  previewCardContextReference(input: { cardId: string; referenceId: string }): Promise<CardContextPreview>;
  removeCardContextReference(input: { cardId: string; referenceId: string }): Promise<CardContextReference[]>;
  agents(): Promise<AgentPreset[]>;
  locateAgents(input?: import('./agent-program').AgentLookupRequest): Promise<AgentDetection[]>;
  detectAgents(input?: { profileIds: string[] }): Promise<AgentDetection[]>;
  agentProgramAction(input: import('./agent-program').AgentProgramRequest): Promise<import('./agent-program').ProgramOutcome>;
  chooseAgentProgram(): Promise<string | null>;
  agentCapabilityEvidence(): Promise<AgentCapabilityEvidence[]>;
  sessionRecovery(sessionId: string): Promise<SessionRecoveryState>;
  directReviewRoute(projectId: string): Promise<DirectReviewRoute>;
  setDirectReviewRoute(input: { projectId: string; enabled: boolean; targetColumnId: string | null; expectedRevision: number }): Promise<DirectReviewRoute>;
  markDirectSessionForReview(input: { projectId: string; cardId: string; sessionId: string; targetColumnId: string;
    expectedColumnId: string; expectedCardUpdatedAt: string }): Promise<Card>;
  cardRunGate(cardId: string): Promise<CardRunGate>;
  setProjectRunCapacity(input: { projectId: string; capacity: number }): Promise<number>;
  deviceRuns(): Promise<import('./device-runs').DeviceRunOverview>;
  /** Null removes the limit. Active runs continue in both cases. */
  setDeviceRunLimit(input: { limit: number | null }): Promise<import('./device-runs').DeviceRunOverview>;
  /** Null switches the pause off. */
  setAnswerPauseMinutes(input: { minutes: number | null }): Promise<import('./device-runs').DeviceRunOverview>;
  /** Leaves a paused run stopped instead of continuing it. */
  endAnswerPause(input: { projectId: string; sessionId: string }): Promise<void>;
  setLimitContinue(input: { enabled: boolean }): Promise<import('./device-runs').DeviceRunOverview>;
  setKeepAwake(input: { enabled: boolean }): Promise<import('./device-runs').DeviceRunOverview>;
  /** The person agrees to the continuation at the stated time. */
  planLimitContinue(input: { projectId: string; sessionId: string }): Promise<void>;
  endLimitWait(input: { projectId: string; sessionId: string }): Promise<void>;
  /** Ends the proven agent process of a run that this app no longer controls. */
  endLeftoverProcess(input: { projectId: string; sessionId: string }): Promise<import('./device-runs').DeviceRunOverview>;
  linkWorkflowCards(input: import('./parallel-runs').WorkflowCardLink): Promise<CardRunGate>;
  setCardRunDependencies(input: { cardId: string; prerequisiteCardIds: string[] }): Promise<CardRunGate>;
  changeCardWait(input: import('./card-waits').CardWaitChange): Promise<CardRunGate>;
  releaseCardWaits(input: import('./card-waits').CardWaitRelease): Promise<import('./card-waits').CardWaitReleased>;
  approveCardDependency(input: { cardId: string; prerequisiteCardId?: string; qaReportId: string; note: string }): Promise<CardRunGate>;
  saveAgent(input: Omit<AgentPreset, 'id'> & { id?: string }): Promise<AgentPreset>;
  /** Removes nothing while the profile is in use and says where. */
  removeAgent(input: { id: string }): Promise<{ removed: boolean; uses: import('./agent-removal').AgentUse[] }>;
  restoreAgent(input: { id: string }): Promise<AgentPreset>;
  previewCardMemory(input: CardMemoryRequest): Promise<CardMemoryPreview>;
  /** What this start would hand to the agent now. Reads only. */
  previewCardStart(input: CardStartRequest): Promise<StartPackagePreview>;
  startSession(input: CardStartRequest): Promise<Session>;
  /** Starts with the next free place, before a queue takes it. Null when the wait was ended with `endStartWait`. */
  startWhenFree(input: CardStartRequest): Promise<Session | null>;
  endStartWait(cardId: string): Promise<void>;
  resumeCodexSession(input: { sessionId: string; picker?: boolean }): Promise<Session>;
  acknowledgeInterruptedSession(input: { projectId: string; sessionId: string }): Promise<void>;
  sendSession(input: { sessionId: string; text: string }): Promise<void>;
  writeSessionInput(input: { sessionId: string; data: string }): Promise<void>;
  resizeSession(input: { sessionId: string; cols: number; rows: number }): Promise<void>;
  stopSession(sessionId: string): Promise<void>;
  commandTerminals(projectId: string): Promise<CommandTerminal[]>;
  commandTerminalTargets(projectId: string): Promise<CommandTerminalTarget[]>;
  startCommandTerminal(input: { projectId: string; shell: CommandShell; cardId?: string | null }): Promise<CommandTerminal>;
  writeCommandTerminal(input: { terminalId: string; data: string }): Promise<void>;
  resizeCommandTerminal(input: { terminalId: string; cols: number; rows: number }): Promise<void>;
  stopCommandTerminal(terminalId: string): Promise<void>;
  onCommandTerminalEvent(callback: (event: CommandTerminalEvent) => void): () => void;
  previewTeamTerminal(input: import('./team-terminal').TeamTerminalScope): Promise<import('./team-terminal').TeamTerminalPreview>;
  startTeamTerminal(input: import('./team-terminal').TeamTerminalStart): Promise<void>;
  writeTeamTerminal(input: import('./team-terminal').TeamTerminalTarget & { data: string }): Promise<void>;
  resizeTeamTerminal(input: import('./team-terminal').TeamTerminalTarget & { cols: number; rows: number }): Promise<void>;
  stopTeamTerminal(input: import('./team-terminal').TeamTerminalTarget): Promise<void>;
  onTeamTerminalEvent(callback: (event: import('./team-terminal').TeamTerminalEvent) => void): () => void;
  searchSessionTranscripts(input: { projectId: string; query: string }): Promise<SessionSearchHit[]>;
  refreshProjectMemoryIndex(projectId: string, force?: boolean): Promise<ProjectMemoryIndexStatus>;
  searchProjectMemoryIndex(input: ProjectMemorySearchInput): Promise<ProjectMemorySearch>;
  localKnowledgeModels(): Promise<import('./local-knowledge').KnowledgeModel[]>;
  openOllamaPage(page: import('./ollama-page').OllamaPage): Promise<void>;
  localKnowledgeSearchModels(): Promise<import('./local-knowledge').SearchModel[]>;
  searchLocalKnowledge(input: import('./local-knowledge').SemanticSearchRequest): Promise<import('./local-knowledge').SemanticSearchResult>;
  askLocalKnowledge(input: import('./local-knowledge').KnowledgeRequest): Promise<import('./local-knowledge').KnowledgeAnswer>;
  stopLocalKnowledge(input: import('./local-knowledge').KnowledgeTarget): Promise<void>;
  projectMemoryMapSources(projectId: string): Promise<import('./project-memory-index').ProjectMemoryMapSources>;
  readProjectMemorySource(input: ProjectMemorySourceInput): Promise<ProjectMemorySourceDetail | null>;
  sessionForProject(input: { projectId: string; sessionId: string }): Promise<Session>;
  sessionRawLog(input: { projectId: string; cardId: string; sessionId: string }): Promise<SessionRawLog | null>;
  /** The last runs of a card that left notes or changes, newest first. */
  runHandoffs(input: { projectId: string; cardId: string }): Promise<RunHandoff[]>;
  editRunHandoff(input: EditRunHandoff): Promise<RunHandoff[]>;
  deleteRunHandoff(input: { projectId: string; sessionId: string }): Promise<RunHandoff[]>;
  sessionRunEvidence(input: { projectId: string; sessionId: string; overviewCardId?: string }): Promise<SessionRunEvidence>;
  linkSessionQa(input: { projectId: string; sessionId: string; reportId: string }): Promise<SessionRunEvidence>;
  unlinkSessionQa(input: { projectId: string; sessionId: string; reportId: string }): Promise<SessionRunEvidence>;
  previewAgentHandoff(input: { projectId: string; cardId: string; sourceSessionId: string; targetAgentId: string; useWorktree: boolean }): Promise<AgentHandoffPreview>;
  startAgentHandoff(input: { preview: AgentHandoffPreview; selected: AgentHandoffSelection[] }): Promise<Session>;
  agentHandoffReceipt(input: { projectId: string; sessionId: string }): Promise<AgentHandoffReceipt | null>;
  workflowPlans(projectId: string): Promise<import('./workflow-plan').SavedWorkflowPlan[]>;
  workflowRoundTrialPage(input: import('./workflow-round-results').RoundTrialPage): Promise<import('./workflow-round-results').RoundTrialView>;
  workflowRoundResults(input: import('./workflow-round-results').RoundResultRequest): Promise<import('./workflow-round-results').WorkflowRoundResults | null>;
  workflowRound(input: import('./workflow-round').WorkflowRoundRequest): Promise<import('./workflow-round').WorkflowRoundPreview | null>;
  saveWorkflowPlan(input: import('./workflow-plan').SaveWorkflowPlan): Promise<import('./workflow-plan').SavedWorkflowPlan>;
  deleteWorkflowPlan(input: import('./workflow-plan').WorkflowPlanRef): Promise<void>;
  applyWorkflowPlan(input: import('./workflow-plan').ApplyWorkflowPlan): Promise<string>;
  confirmWorkflowPlanProfile(input: import('./workflow-plan').WorkflowProfileRequest): Promise<import('./workflow-plan').WorkflowProfileReview | null>;
  confirmManualPlanResult(input: import('./workflow-plan').WorkflowManualConfirmation): Promise<boolean>;
  endWorkflowPlanRun(input: import('./workflow-plan-end').WorkflowPlanEndRequest): Promise<import('./workflow-plan-end').WorkflowPlanEndReview>;
  discardWorkflowPlanRun(input: { projectId: string; runId: string }): Promise<string>;
  createWorkflow(input: { projectId: string; name: string; cardIds: string[]; steps: WorkflowStep[]; taskPlanId?: string }): Promise<Workflow>;
  updateDraftWorkflow(input: { id: string; name: string; cardIds: string[]; steps: WorkflowStep[] }): Promise<Workflow>;
  deleteDraftWorkflow(id: string): Promise<string>;
  /** Saves the route of the plain queue switch. The queue must be off. Nothing starts. */
  saveQueueRoute(input: import('./queue-route').QueueRouteInput): Promise<Workflow>;
  /** With `correct` the agent before the review works on what the review named, and the review follows again. */
  setWorkflowState(input: { id: string; state: 'running' | 'paused'; correct?: true; expected?: Pick<Workflow, 'state' | 'currentStep' | 'pauseReason' | 'updatedAt'> & { cardStamp?: string } }): Promise<Workflow>;
  setWorkflowStepHaltpoint(input: { id: string; afterStepIndex: number | null }): Promise<Workflow>;
  workflowRunEvidence(input: { projectId: string; workflowId: string }): Promise<import('./workflow-evidence').WorkflowRunEvidence>;
  queueStartPreview(input: { projectId: string; templateWorkflowId: string; durationHours: 0 | 1 | 4 | 8; endAt?: string; requestStopAtDeadline?: true }): Promise<import('./queue-start-review').QueueStartReview>;
  setProjectQueue(input: { projectId: string; state: QueueState; templateWorkflowId?: string; runUntil?: string | null;
    durationHours?: 0 | 1 | 4 | 8; endAt?: string; reviewToken?: string; requestStopAtDeadline?: true }): Promise<ProjectQueue>;
  setQueueContinueBlocked(input: { projectId: string; enabled: boolean }): Promise<ProjectQueue>;
  setQueueAutoResumeIdle(input: { projectId: string; enabled: boolean }): Promise<ProjectQueue>;
  setQueueAutoResumeAfterRestart(input: { projectId: string; enabled: boolean }): Promise<ProjectQueue>;
  setQueueAutoTest(input: { projectId: string; enabled: boolean; confirm: boolean }): Promise<ProjectQueue>;
  setQueueAutoQa(input: { projectId: string; enabled: boolean; confirm: boolean }): Promise<ProjectQueue>;
  setQueueAutoIntegrateUnreviewed(input: { projectId: string; enabled: boolean; confirm: boolean }): Promise<ProjectQueue>;
  setQueueAutoApproveRouteSteps(input: { projectId: string; enabled: boolean; confirm: boolean }): Promise<ProjectQueue>;
  setProjectRunPause(input: { projectId: string; paused: boolean }): Promise<ProjectRunPause>;
  queueCandidates(projectId: string): Promise<Card[]>;
  queueOutlook(projectId: string): Promise<import('./queue-cards').QueueOutlook>;
  /** Only how many cards run at once, for the board. The outlook asks Git about every card that waits. */
  queueWidth(projectId: string): Promise<import('./queue-cards').QueueWidth>;
  queueResults(projectId: string): Promise<import('./queue-results').QueueResults>;
  /** Starts the step of a queue card again that failed or was interrupted, also while the queue is paused or off. */
  retryQueueCard(input: import('./queue-cards').QueueRetry): Promise<Workflow>;
  skipQueuedCard(input: { projectId: string; workflowId: string; reason: string }): Promise<ProjectQueue>;
  workflowAgentSettings(check?: 'codex' | 'private'): Promise<WorkflowAgentSettings & Pick<import('./conversation-agent').ConversationProfile, 'codexStatus' | 'claudeStatus'> & { recipient?: import('./project-chat').ProjectChatRecipient | null }>;
  reviewSkills(request: import('./review-skills').SkillRequest): Promise<import('./review-skills').SkillResponse>;
  conversationAgent(scope: import('./conversation-agent').ConversationScope): Promise<import('./conversation-agent').ConversationProfile>;
  saveConversationAgent(input: import('./conversation-agent').ConversationChoice): Promise<import('./conversation-agent').ConversationProfile>;
  saveWorkflowAgentSettings(input: WorkflowAgentSettings): Promise<WorkflowAgentSettings>;
  /** Models and reasoning levels that the Codex CLI on this device currently advertises. */
  codexModels(): Promise<import('./codex-models').CodexModel[]>;
  suggestWorkflowPlan(input: import('./workflow-plan').WorkflowSuggestionInput): Promise<import('./workflow-plan').WorkflowSuggestion>;
  cancelWorkflowPlanSuggestion(requestId: string): Promise<void>;
  proposeWorkflow(input: { projectId: string; request: string }): Promise<WorkflowProposal>;
  proposeReviewedWorkflow(input: { projectId: string; request: string }): Promise<import('./plan-review').ReviewedPlan>;
  reviseReviewedPlan(input: { planId: string; fingerprint: string; proposal: WorkflowProposal }): Promise<import('./plan-review').ReviewedPlan>;
  reviewedPlans(projectId: string): Promise<import('./plan-review').ReviewedPlan[]>;
  planComments(planId: string): Promise<import('./plan-review').PlanComment[]>;
  createPlanComment(input: { planId: string; fingerprint: string; line: number; body: string }): Promise<import('./plan-review').PlanComment>;
  acceptReviewedPlan(input: { planId: string; fingerprint: string }): Promise<Workflow>;
  discussTaskDraft(input: { projectId: string; turns: DraftTurn[] }): Promise<TaskDraftReply>;
  teamPrompts(input: import('./team-prompts').TeamPromptInput): Promise<import('./team-prompts').TeamPromptResult>;
  personalPrompts(input: import('./personal-prompts').PersonalPromptRequest): Promise<import('./personal-prompts').PersonalPromptResult>;
  discussProject(input: ProjectChatInput): Promise<ProjectChatReply>;
  listProjectChatThreads(projectId: string): Promise<import('./project-chat').ProjectChatThreadSummary[]>;
  getProjectChatThread(input: import('./project-chat').ProjectChatThreadInput): Promise<import('./project-chat').ProjectChatThread>;
  saveProjectChatThread(input: import('./project-chat').SaveProjectChatThreadInput): Promise<import('./project-chat').ProjectChatThread>;
  deleteProjectChatThread(input: import('./project-chat').ProjectChatThreadInput): Promise<void>;
  acceptWorkflowProposal(input: { projectId: string; proposal: WorkflowProposal }): Promise<Workflow>;
  previewTrelloImport(input: { projectId: string; json: string }): Promise<TrelloImportPreview>;
  acceptTrelloImport(input: { projectId: string; columnId: string; columnByListId?: Record<string, string>; labelNames?: import('./trello-labels').TrelloLabelNames; json: string; fingerprint: string; sourceIds: string[] }): Promise<TrelloImportResult>;
  trelloConnectionStatus(): Promise<TrelloConnectionStatus>;
  trelloSignInAvailable(): Promise<boolean>;
  signInWithTrello(): Promise<TrelloConnectionStatus>;
  cancelTrelloSignIn(): Promise<void>;
  openTrelloAppAdmin(): Promise<void>;
  openTrelloAuthorization(key: string): Promise<void>;
  connectTrello(input: { key: string; token: string }): Promise<TrelloConnectionStatus>;
  disconnectTrello(): Promise<void>;
  trelloBoards(): Promise<TrelloBoardSummary[]>;
  previewTrelloBoard(input: { projectId: string; boardId: string }): Promise<TrelloImportPreview>;
  acceptTrelloBoard(input: { projectId: string; columnId: string; columnByListId?: Record<string, string>; labelNames?: import('./trello-labels').TrelloLabelNames; boardId: string; fingerprint: string; sourceIds: string[] }): Promise<TrelloImportResult>;
  reviewCardWorktree(cardId: string): Promise<WorktreeReview | null>;
  reviewCardBasis(input: import('./worktree-basis').CardBasisTarget): Promise<import('./worktree-basis').CardBasisPreview | null>;
  advanceCardBasis(input: import('./worktree-basis').CardBasisApproval): Promise<import('./worktree-basis').BasisOutcome>;
  openCardWorktree(input: { projectId: string; cardId: string }): Promise<void>;
  previewCardWorktreeCleanup(cardId: string): Promise<import('./worktree-cleanup').WorktreeCleanupPreview | null>;
  gitDefaults(projectId: string): Promise<import('./git-defaults').GitDefaultsView>;
  saveGitDefaults(input: import('./git-defaults').SaveGitDefaults): Promise<import('./git-defaults').GitDefaultsView>;
  cardWorkspace(cardId: string): Promise<import('./card-workspace').CardWorkspaceView>;
  setCardWorkspace(input: { projectId: string; cardId: string; choice: import('./card-workspace').CardWorkspaceChoice; base?: import('./card-workspace').SharedBaseChoice }): Promise<import('./card-workspace').CardWorkspaceView>;
  setPhaseRules(input: { projectId: string; columnId: string; rules: import('./phase-rules').PhaseRules; expected: import('./phase-rules').PhaseRules }): Promise<import('./phase-rules').PhaseRules>;
  phasePreview(input: { projectId: string; columnId: string; cardId: string | null }): Promise<import('./phase-rules').PhasePreview>;
  approvePhaseStart(input: { projectId: string; cardId: string; entry: string }): Promise<Session>;
  cardFolders(projectId: string): Promise<import('./worktree-removal').CardFoldersView>;
  removeCardFolder(input: import('./worktree-removal').RemoveCardFolder): Promise<import('./worktree-removal').RemovalOutcome>;
  cardPullRequest(cardId: string): Promise<import('./card-pull-request').CardPullRequest>;
  readCardPullRequest(cardId: string): Promise<import('./card-pull-request').CardPullRequestReading>;
  linkCardPullRequest(input: import('./card-pull-request').LinkCardPullRequest): Promise<import('./card-pull-request').CardPullRequestReading>;
  openCardPullRequest(input: import('./card-pull-request').OpenCardPullRequest): Promise<void>;
  cardScripts(projectId: string): Promise<import('./card-scripts').CardScriptsView>;
  reviewCardScript(input: import('./card-scripts').ReviewCardScript): Promise<import('./card-scripts').ScriptReview>;
  approveCardScript(input: import('./card-scripts').ApproveCardScript): Promise<import('./card-scripts').CardScriptsView>;
  removeCardScript(input: { projectId: string; repositoryId: string; kind: import('./card-scripts').ScriptKind }): Promise<import('./card-scripts').CardScriptsView>;
  runningCardScript(cardId: string): Promise<import('./card-scripts').RunningCardScript | null>;
  endCardScript(cardId: string): Promise<void>;
  folderExtras(projectId: string): Promise<import('./worktree-extras').FolderExtrasView>;
  previewFolderExtra(input: { projectId: string; path: string }): Promise<import('./worktree-extras').ExtraPreview>;
  saveFolderExtras(input: import('./worktree-extras').SaveFolderExtras): Promise<import('./worktree-extras').FolderExtrasView>;
  fetchGitRemote(projectId: string): Promise<import('./git-defaults').GitDefaultsView>;
  /** `look` also asks the remote whether everybody can read it. `notice` says nothing at all as long as the upload is off. */
  gitUpload(input: import('./git-upload').GitUploadScope & { look?: true; notice?: true }): Promise<import('./git-upload').GitUploadView | null>;
  /** `place` names the address and the branch that the person saw. */
  setGitUpload(input: import('./git-upload').GitUploadScope & { on: boolean; place?: string }): Promise<import('./git-upload').GitUploadView>;
  /** `own` also uploads commits that nobody adopted. */
  uploadGitNow(input: import('./git-upload').GitUploadScope & { own?: boolean }): Promise<import('./git-upload').GitUploadView>;
  onGitUpload(callback: (repositoryId: string) => void): () => void;
  previewPrDraft(cardId: string, language?: import('./answer-language').AnswerLanguage): Promise<PrDraftPreview | null>;
  previewCardDiff(cardId: string, view?: CardDiffView): Promise<CardDiffPreview | null>;
  expandCardDiff(input: ExpandCardDiff): Promise<ExpandedCardDiff>;
  runResults(input: { projectId: string; sessionIds: string[] }): Promise<import('./run-results').RunResult[]>;
  previewRunDiff(input: import('./run-results').RunDiffRequest): Promise<import('./run-results').RunDiffPreview | null>;
  expandRunDiff(input: import('./run-results').ExpandRunDiff): Promise<ExpandedCardDiff>;
  listReviewComments(cardId: string): Promise<ReviewComment[]>;
  createReviewComment(input: CreateReviewComment): Promise<ReviewComment>;
  reviewInboxItems(input: ReviewInboxQuery): Promise<ReviewInboxPage>;
  agentQuestions(projectId: string): Promise<AgentQuestion[]>;
  agentQuestionDecisionCount(projectId: string): Promise<number>;
  answerAgentQuestions(input: AnswerAgentQuestions): Promise<AgentQuestion[]>;
  globalInboxItems(input: GlobalInboxQuery): Promise<GlobalInboxPage>;
  acknowledgeReviewInboxComment(input: AcknowledgeReviewInboxComment): Promise<void>;
  acknowledgeQaInboxReport(input: AcknowledgeQaInboxReport): Promise<void>;
  acknowledgeGuestInboxComment(input: AcknowledgeGuestInboxComment): Promise<void>;
  reviewRules(projectId: string): Promise<ReviewRule[]>;
  createReviewRuleFromComment(input: CreateReviewRuleFromComment): Promise<ReviewRule>;
  addStarterRules(input: import('./review-rules').AddStarterRules): Promise<ReviewRule[]>;
  updateReviewRule(input: UpdateReviewRule): Promise<ReviewRule>;
  deleteReviewRule(input: { projectId: string; id: string }): Promise<void>;
  /** What the person decided in this project, what was replaced, and drafts from the chat with the manager. */
  projectDecisions(projectId: string): Promise<ProjectDecisions>;
  keepDecision(input: KeepDecision): Promise<ProjectDecision>;
  decideDecisionDraft(input: DecideDecisionDraft): Promise<ProjectDecision | null>;
  restoreDecision(input: { projectId: string; id: string }): Promise<void>;
  /** Drafts of rules that rest on corrections, newest first. */
  ruleSuggestions(projectId: string): Promise<RuleSuggestion[]>;
  /** Only here a draft becomes a rule. Null when it was dismissed. */
  decideRuleSuggestion(input: DecideRuleSuggestion): Promise<ReviewRule | null>;
  /** What the team decided in its chat, and what its manager drafted on this device. */
  teamDecisions(input: import('./team-decision').TeamDecisionScope): Promise<import('./team-decision').TeamDecisions>;
  /** Only owner and admins. It says so in the chat of the project. */
  decideForTeam(input: import('./team-decision').DecideForTeam): Promise<import('./team-decision').TeamDecisions>;
  /** The same out of the chat of a team. Only the device of its owner has them. */
  teamRuleSuggestions(input: import('./device-manager').DeviceManagerScope): Promise<RuleSuggestion[]>;
  /** What the drafts of goals in a team chat leave out. Only the device of its manager has it. */
  teamChatGoalDrafts(input: import('./device-manager').DeviceManagerScope): Promise<import('./team-chat-manager').TeamChatGoal[]>;
  /** The team server saves the rule and refuses everybody but the owner. */
  decideTeamRuleSuggestion(input: import('./rule-suggestions').DecideTeamRuleSuggestion): Promise<import('./team-agent-context').AgentRules | null>;
  reviewCardConflicts(cardId: string): Promise<ConflictRadarResult>;
  reviewProjectConflicts(projectId: string): Promise<ProjectConflictRadarResult>;
  integrationQueue(projectId: string): Promise<IntegrationItem[]>;
  integrationResultFolder(projectId: string): Promise<import('./integration-results').IntegrationResultFolder>;
  resultBatchCandidates(projectId: string): Promise<import('./result-batch').ResultBatchCard[]>;
  resultBatchHistory(projectId: string): Promise<import('./result-batch').ResultBatchReceipt[]>;
  previewResultBatch(input: import('./result-batch').ResultBatchComparison): Promise<import('./result-batch').ResultBatchPreview>;
  lastResultTrial(projectId: string): Promise<import('./result-batch').ResultTrial | null>;
  testResultBatch(input: import('./result-batch').ResultTrialApproval): Promise<import('./result-batch').ResultTrial>;
  trialAppAvailable(input: { projectId: string; id: string }): Promise<boolean>;
  openTrialApp(input: { projectId: string; id: string; language: import('./answer-language').AnswerLanguage }): Promise<void>;
  resultTrialPage(input: import('./result-batch').ResultTrialPage): Promise<import('./result-batch').ResultTrialView>;
  saveTrialFeedback(input: import('./result-batch').TrialFeedbackInput): Promise<import('./result-batch').TrialFeedbackReceipt>;
  integrateResultBatch(input: import('./result-batch').ResultBatchApproval): Promise<import('./result-batch').ResultBatchReceipt>;
  /** One card of a confirmed selection in a project without a test. */
  adoptResultInTurn(input: import('./result-batch').ResultTurn): Promise<import('./result-batch').ResultTurnReceipt>;
  livePresentation(input: import('./live-presentation').LiveRequest): Promise<import('./live-presentation').PreviewStatus>;
  liveDevicePage(input: import('./live-presentation').DevicePageRequest): Promise<import('./live-presentation').DevicePage>;
  resultWebsiteFrame(input: { projectId: string; head: string; mobile: boolean }): Promise<import('./team-joint-project').JointProjectFrame>;
  projectPlanning(input: import('./project-planning').ProjectPlanningRequest): Promise<import('./project-planning').ProjectPlanningState>;
  boardReviews(input: import('./board-reviews').BoardReviewRequest): Promise<import('./board-reviews').BoardReviewState>;
  designCheck<T extends import('./design-check').DesignCheckRequest>(input: T): Promise<import('./design-check').DesignCheckAnswer<T>>;
  teamCardCheck<T extends import('./team-card-check').TeamCheckRequest | import('./team-card-check').TeamSettingsRequest>(input: T): Promise<import('./team-card-check').TeamCheckAnswer<T>>;
  customRoles(input: import('./custom-roles').RoleRequest): Promise<import('./custom-roles').RoleLibrary>;
  /** What the project's members share. Reading or changing it never installs anything on a device. */
  teamExtensions(input: import('./team-extensions').TeamExtensionRequest): Promise<import('./team-extensions').TeamExtensionResult>;
  deviceTools(request: import('./device-tools').ToolAction): Promise<import('./device-tools').ToolStatusReport>;
  skillLibrary(request: import('./skill-library').SkillLibraryRequest): Promise<import('./skill-library').SkillLibraryResponse>;
  /** Ends the own membership. The team can only be joined again with a new invitation. */
  leaveTeam(input: { workspaceId: string; expectedMemberId: string }): Promise<void>;
  extensionCatalog(): Promise<import('./extensions').ExtensionState[]>;
  changeExtension(input: import('./extensions').ExtensionChange): Promise<import('./extensions').ExtensionState[]>;
  repositoryReport(projectId: string): Promise<import('./extensions').RepositoryStats>;
  resultStudioTargets(scope: import('./result-models').ModelScope): Promise<import('./result-models').StudioTarget[]>;
  resultModels(input: import('./result-models').ModelRequest): Promise<import('./result-models').ModelResults>;
  projectStaticPreviewStatus(projectId: string): Promise<import('./project-static-preview').ProjectStaticPreview | null>;
  openResultDirectory(projectId: string): Promise<void>;
  projectStaticPreviewAvailability(projectId: string): Promise<import('./project-static-preview').ProjectStaticPreviewAvailability>;
  startProjectStaticPreview(projectId: string): Promise<import('./project-static-preview').ProjectStaticPreview>;
  openProjectStaticPreview(projectId: string): Promise<void>;
  stopProjectStaticPreview(projectId: string): Promise<import('./project-static-preview').ProjectStaticPreview | null>;
  integrationPolicy(projectId: string): Promise<import('./integration-queue').IntegrationPolicy>;
  setIntegrationPolicy(input: { projectId: string; mode: 'manual' | 'automatic'; confirm: boolean }): Promise<import('./integration-queue').IntegrationPolicy>;
  manualRevisionFiles(cardId: string): Promise<string[]>;
  manualRevisions(cardId: string): Promise<import('./manual-revision').ManualRevision[]>;
  captureManualRevision(input: { cardId: string; path: string }): Promise<import('./manual-revision').ManualRevision>;
  previewManualRevision(id: string): Promise<import('./manual-revision').ManualMergePreview>;
  setManualRevisionConflictChoice(input: { revisionId: string; previewToken: string; conflictId: string;
    choice: 'manual' | 'agent' | 'custom' | null; customText?: string }): Promise<import('./manual-revision').ManualMergePreview>;
  applyManualRevision(input: { revisionId: string; previewToken: string; resolutionToken?: string; confirm: boolean }): Promise<import('./manual-revision').ManualRevision>;
  enqueueIntegration(cardId: string): Promise<IntegrationItem>;
  /** Commits the open work of a card on its own branch, so that it can be adopted. */
  saveCardWork(input: import('./integration-queue').SaveCardWork): Promise<import('./integration-queue').SavedCardWork>;
  startCardMerge(input: { cardId: string }): Promise<import('./diff-review').CardMerge | null>;
  stopCardMerge(input: { cardId: string }): Promise<void>;
  /** Takes a card out of the line that is not adopted yet. Nothing in Git changes. */
  withdrawIntegration(cardId: string): Promise<void>;
  /** Gives a place back that was only taken to look at the card. Answers whether there was one. */
  releaseIntegration(cardId: string): Promise<boolean>;
  enqueueHostedTeamMemberIntegration(input: { projectId: string; transferId: string }): Promise<IntegrationItem>;
  prepareIntegration(cardId: string): Promise<IntegrationItem>;
  divergentIntegration(cardId: string): Promise<import('./divergent-integration').DivergentIntegration | null>;
  /** Joins both states in a folder of their own. The project stays as it is. */
  joinDivergentIntegration(cardId: string): Promise<import('./divergent-integration').DivergentIntegration | null>;
  divergentIntegrationDiff(cardId: string): Promise<import('./divergent-integration').JoinedChange>;
  openDivergentIntegration(cardId: string): Promise<void>;
  leftIntegrations(cardId: string): Promise<import('./divergent-integration').LeftIntegration[]>;
  openLeftIntegration(input: { cardId: string; name: string }): Promise<void>;
  /** Answers `false` if the folder no longer is what the person saw. */
  removeLeftIntegration(input: { cardId: string; name: string; seen: string }): Promise<boolean>;
  /** `withoutTest` is the separate answer of a person to a joined result that nobody can test, `lastRun` the one to a last run that proves nothing. */
  approveIntegration(input: { cardId: string; confirm: boolean; withoutTest?: true; lastRun?: import('./integration-evidence').LastRunDoubt;
    expectedMember?: import('./integration-queue').ExpectedMemberIntegration }): Promise<IntegrationItem>;
  integrationEvidence(cardId: string): Promise<import('./integration-evidence').IntegrationEvidence>;
  setIntegrationTestScript(input: { projectId: string; scriptName: string }): Promise<string | null>;
  attestIntegrationReview(input: { cardId: string; confirm: boolean;
    expectedMember?: import('./integration-queue').ExpectedMemberIntegration }): Promise<import('./integration-evidence').IntegrationEvidence>;
  previewIntegrationTestScript(cardId: string): Promise<{ scriptName: string; scriptBody: string;
    preScript: string | null; postScript: string | null;
    scriptHash: string; sourceHead: string; targetHead: string; transferId: string | null }>;
  /** Ends a test that `runIntegrationTest` started. That call then answers with a failed test. */
  stopIntegrationTest(cardId: string): Promise<void>;
  runIntegrationTest(cardId: string, expectedScriptHash?: string,
    expectedMember?: import('./integration-queue').ExpectedMemberIntegration): Promise<import('./integration-evidence').IntegrationTestEvidence>;
  saveNote(input: { projectId: string; id?: string; title: string; body: string; tags: string[]; links: string[] }): Promise<MemoryNote>;
  memoryGitCandidates(projectId: string): Promise<import('./memory-git-source').MemoryGitCommit[]>;
  memoryGitSource(input: { projectId: string; noteId: string }): Promise<import('./memory-git-source').MemoryGitSource | null>;
  attachMemoryGitSource(input: { projectId: string; noteId: string; commit: string }): Promise<import('./memory-git-source').MemoryGitSource>;
  removeMemoryGitSource(input: { projectId: string; noteId: string }): Promise<void>;
  deleteNote(id: string): Promise<void>;
  exportMemoryVault(projectId: string): Promise<MemoryVaultExportResult | null>;
  previewMemoryVaultImport(projectId: string): Promise<MemoryVaultImportPreview | null>;
  acceptMemoryVaultImport(input: { projectId: string; token: string; keys: string[] }): Promise<MemoryVaultImportResult>;
  /** The look of a project. Pictures and drafts stay on this device, the chosen card goes to every agent that makes something visible. */
  projectStyle(input: import('./project-style').StyleCall): Promise<import('./project-style').ProjectStyleView>;
  stylePicture(input: import('./project-style').StyleScope & { pictureId: string }): Promise<Uint8Array>;
  cardStyle(input: import('./project-style').CardStyleCall): Promise<import('./project-style').CardStyleView>;
  creations(input: import('./creations').CreationCall): Promise<import('./creations').CreationsView>;
  cardCreations(input: import('./creations').CardCreationsCall): Promise<import('./creations').CardCreations>;
  /** Null when the person closed the file dialog. */
  mountCreation(input: import('./creations').MountRequest): Promise<import('./creations').MountResult>;
  previewCreation(input: import('./creations').CreationStudioCall): Promise<import('./creations').StudioPreviewResult>;
  saveCreation(input: import('./creations').CreationFileCall): Promise<{ file: string } | null>;
  /** The person chooses the file in a window of the system. Null when they change their mind. */
  addCreationFile(input: import('./creations').AddCreationFileCall): Promise<{ creationId: string } | null>;
  /** Null for a model and for a file on another device. */
  creationContent(input: import('./creations').CreationScope & { creationId: string }): Promise<{ type: string; bytes: Uint8Array } | null>;
  /** The speech models on this device. Only `loadSpeechModel` downloads anything. */
  feedbackRound(input: import('./feedback-round').FeedbackCall): Promise<import('./feedback-round').FeedbackView>;
  createFeedbackCards(input: import('./feedback-round').FeedbackCardsInput): Promise<import('./feedback-round').FeedbackCardsResult>;
  /** A picture of an open round or of a card. */
  feedbackPicture(input: { roundId: string; pictureId: string } | (import('./feedback-round').CardFeedbackScope & { pictureId: string })): Promise<Uint8Array>;
  cardFeedback(input: import('./feedback-round').CardFeedbackScope): Promise<import('./feedback-round').CardFeedbackPicture[]>;
  removeCardFeedbackPicture(input: import('./feedback-round').CardFeedbackScope & { pictureId: string }): Promise<import('./feedback-round').CardFeedbackPicture[]>;
  starterCards(input: import('./starter-pack').StarterCardsCall): Promise<import('./starter-pack').StarterCards>;
  taskTransfer(input: import('./idea-task-plan').TaskTransferRequest): Promise<import('./idea-task-plan').TaskTransfer | null>;
  /** Goals of an own project. Only a click of the person creates their cards, and that starts no agent. */
  projectGoals(call: import('./project-goal').GoalCall): Promise<import('./project-goal').GoalAnswer>;
  /** What the manager wants to know before an agent begins. Only `ask` reaches a model. */
  cardQuestions(call: import('./card-questions').CardQuestionCall): Promise<import('./card-questions').CardQuestions>;
  /** Saved work of the person for other projects. It stays on this device. */
  buildingBlocks(): Promise<import('./building-blocks').BuildingBlock[]>;
  buildingBlock(id: string): Promise<import('./building-blocks').BuildingBlockDetails>;
  changeBuildingBlock(input: import('./building-blocks').ChangeBlockInput): Promise<import('./building-blocks').BuildingBlock[]>;
  /** Collects files for a new block. Null when the person chose nothing. */
  collectBlock(call: import('./building-blocks').BlockDraftCall): Promise<import('./building-blocks').BlockDraft | null>;
  blockFile(input: import('./building-blocks').BlockFileInput): Promise<import('./building-blocks').BlockFileView>;
  saveBuildingBlock(input: import('./building-blocks').SaveBlockInput): Promise<import('./building-blocks').SaveBlockAnswer>;
  cardBlocks(input: import('./building-blocks').CardBlocksInput): Promise<import('./building-blocks').CardBlocks>;
  useBuildingBlock(input: import('./building-blocks').UseBlockInput): Promise<{ cardId: string }>;
  onStudioImportsChanged(callback: () => void): () => void;
  onFeedbackRound(callback: () => void): () => void;
  speechSetup(): Promise<import('./speech-models').SpeechSetup>;
  loadSpeechModel(id: import('./speech-models').SpeechModelId): Promise<void>;
  cancelSpeechModel(id: import('./speech-models').SpeechModelId): Promise<void>;
  removeSpeechModel(id: import('./speech-models').SpeechModelId): Promise<void>;
  openSpeechModelPage(id: import('./speech-models').SpeechModelId, page: 'origin' | 'license'): Promise<void>;
  onSpeechSetup(callback: (setup: import('./speech-models').SpeechSetup) => void): () => void;
  /** Opens the speech model while the person is still speaking. */
  prepareTranscription(language: import('./dictation-language').DictationLanguage, model?: import('./speech-models').SpeechModelId): Promise<void>;
  /** The id lets `cancelTranscription` end this recognition. The model is the one the person prefers. With `detect` it may hear another language than the named one. */
  transcribe(audio: Uint8Array, language?: import('./dictation-language').DictationLanguage, id?: string, model?: import('./speech-models').SpeechModelId, detect?: boolean): Promise<string>;
  /** The words so far, while the person is still speaking. */
  previewTranscription(audio: Uint8Array, language: import('./dictation-language').DictationLanguage, model?: import('./speech-models').SpeechModelId, detect?: boolean): Promise<import('./speech-models').SpeechPreview | null>;
  cancelTranscription(id: string): Promise<void>;
  /** The computer was locked or went to sleep. A recording must not go on behind that. */
  onDeviceLocked(callback: () => void): () => void;
  onSessionEvent(callback: (event: SessionEvent) => void): () => void;
  browserState(): Promise<BrowserState>;
  browserUse(owner: import('./browser-space').BrowserOwner): Promise<BrowserState>;
  browserForget(input: import('./browser-space').ForgetBrowserInput): Promise<BrowserState>;
  browserEarlier(input: import('./browser-space').EarlierBrowserInput): Promise<BrowserState>;
  browserNavigate(address: string): Promise<BrowserState>;
  browserBack(): Promise<BrowserState>;
  browserForward(): Promise<BrowserState>;
  browserReload(): Promise<BrowserState>;
  browserCapture(): Promise<BrowserCaptureResult>;
  browserOpenExternal(): Promise<void>;
  browserNewTab(): Promise<BrowserState>;
  browserSelectTab(id: string): Promise<BrowserState>;
  browserCloseTab(id: string): Promise<BrowserState>;
  browserSetVisible(visible: boolean): Promise<BrowserState>;
  browserSetBounds(bounds: BrowserBounds | null): Promise<BrowserState>;
  browserCreateDiagnosticCard(input: { projectId: string; columnId: string; diagnosticId: string; reproduction: string }): Promise<Card>;
  startBugCapture(projectId: string): Promise<void>;
  markBugResize(): Promise<void>;
  stopBugCapture(): Promise<import('./bug-replay').BugCaptureDraft>;
  discardBugCapture(): Promise<void>;
  saveBugScenario(input: { token: string; cardId: string; actions: import('./bug-replay').BugReplayAction[];
    expectation: { target: import('./bug-replay').BugReplayTarget; state: 'visible' | 'hidden' } }): Promise<import('./bug-replay').BugScenario>;
  bugScenarios(cardId: string): Promise<import('./bug-replay').BugScenario[]>;
  bugScenarioRuns(scenarioId: string): Promise<import('./bug-replay').BugReplayResult[]>;
  runBugScenario(scenarioId: string): Promise<import('./bug-replay').BugReplayResult>;
  designInvitationsEnabled(projectId: string): Promise<boolean>;
  designGuide(projectId: string): Promise<import('./design-guide').DesignGuide>;
  designProofs(projectId: string): Promise<import('./design-guide').DesignProof[]>;
  removeLocalProof(input: { projectId: string; runId: string; team?: import('./team-design-proofs').ProofScope }): Promise<void>;
  teamDesignProofs(input: import('./design-guide').TeamDesignScope): Promise<import('./design-guide').DesignProof[]>;
  sharedProofs(input: import('./team-design-proofs').ProofScope): Promise<import('./team-design-proofs').ProofList>;
  hostedDesignProofs(input: import('./team-design-proofs').HostedProofScope): Promise<import('./team-design-proofs').ProofList>;
  hostedDesignProofImage(input: import('./team-design-proofs').HostedProofKey): Promise<import('./team-design-proofs').ProofImage>;
  sharedProofImage(input: import('./team-design-proofs').ProofKey): Promise<import('./team-design-proofs').ProofImage>;
  previewTeamProof(input: import('./team-design-proofs').ProofKey): Promise<import('./team-design-proofs').ProofPreview>;
  publishTeamProof(input: string): Promise<import('./team-design-proofs').ProofList>;
  cancelTeamProof(input: string): Promise<void>;
  removeTeamProof(input: import('./team-design-proofs').ProofKey): Promise<import('./team-design-proofs').ProofList>;
  teamDesignGuide(input: import('./design-guide').TeamDesignScope): Promise<import('./design-guide').TeamDesignSnapshot>;
  discussTeamDesign(input: import('./design-guide').TeamDesignDiscussion): Promise<import('./design-guide').DesignReply>;
  decideTeamDesign(input: import('./design-guide').TeamDesignDecision): Promise<import('./design-guide').DesignGuide>;
  discussDesign(input: import('./design-guide').DesignDiscussion): Promise<import('./design-guide').DesignReply>;
  decideDesignGuide(input: import('./design-guide').DesignDecision): Promise<import('./design-guide').DesignGuide>;
  setDesignInvitationsEnabled(input: { projectId: string; enabled: boolean }): Promise<boolean>;
  dismissDesignInvitation(input: { projectId: string; cardId: string; reportId: string }): Promise<void>;
  checkCardDisclosure(cardId: string): Promise<import('./card-disclosure-check').CardDisclosureCheck>;
  cardDisclosureCurrent(input: import('./card-disclosure-check').CardDisclosureSource): Promise<boolean>;
  stopCardDisclosure(cardId: string): Promise<void>;
  cardDisclosureMonitor(input: { cardId: string; reviewId?: string }): Promise<import('./card-disclosure-check').CardDisclosureMonitor>;
  setDisclosureMonitorEnabled(input: { projectId: string; enabled: boolean }): Promise<boolean>;
  dismissDisclosureNotice(input: import('./card-disclosure-check').DisclosureNotice): Promise<void>;
  previewDesignDelivery(input: import('./card-checks').VisualCheckSource): Promise<import('./card-check-delivery').CardCheckDeliveryPreview | null>;
  submitDesignDelivery(input: import('./card-check-delivery').SubmitCardCheckDelivery): Promise<import('./card-check-delivery').CardCheckDeliveryReceipt>;
  cancelDesignDelivery(input: import('./card-check-delivery').CancelCardCheckDelivery): Promise<import('./card-check-delivery').CardCheckDeliveryReceipt>;
  cardProofReview(cardId: string): Promise<import('./card-checks').CardProofCheck>;
  previewVisualCheck(input: import('./card-checks').VisualCheckSource): Promise<import('./card-checks').VisualCheckPreview>;
  startVisualCheck(input: import('./card-checks').StartVisualCheck): Promise<import('./card-checks').VisualCheckPreview>;
  stopVisualCheck(input: import('./card-checks').VisualCheckSource): Promise<void>;
  cardQaReports(cardId: string): Promise<CardQaReport[]>;
  runCardQa(input: { cardId: string; url: string; viewport: CardQaViewport }): Promise<CardQaReport>;
  runCardQaBatch(input: { cardId: string; urls: string[]; viewport: CardQaViewport }): Promise<CardQaBatchResult>;
  cardQaScreenshot(input: { cardId: string; reportId: string }): Promise<string>;
  /** What an agent did in one run and why, in plain words. Only `ask` starts an agent. */
  runExplanation(input: import('./run-explanation').RunExplanationCall): Promise<import('./run-explanation').RunExplanationView>;
  /** What was photographed of these runs on this computer. Runs without a picture are left out. */
  resultPictures(input: import('./result-pictures').ResultPicturesInput): Promise<import('./result-pictures').CardPictures[]>;
  resultPicture(input: import('./result-pictures').ResultPictureInput): Promise<string>;
  listProjectQaCaptures(projectId: string): Promise<ProjectQaCaptureIndex>;
  startTeamReviewRoom(input: { projectId: string; cardId: string; qaReportId: string; scenario: string; reviewerName: string }): Promise<{ room: import('./team-review').TeamReviewRoom; invite: import('./team-review').TeamReviewInvite; reviewerSecret: string; url: string }>;
  teamReviewRooms(cardId: string): Promise<import('./team-review').TeamReviewRoom[]>;
  teamReviewInvites(roomId: string): Promise<import('./team-review').TeamReviewInvite[]>;
  teamReviewComments(roomId: string): Promise<import('./team-review').TeamReviewComment[]>;
  teamReviewRevision(roomId: string): Promise<import('./team-review').TeamReviewRevision>;
  teamReviewImage(roomId: string): Promise<string>;
  newTeamReviewInvite(input: { roomId: string; reviewerName: string }): Promise<{ invite: import('./team-review').TeamReviewInvite; reviewerSecret: string; url: string }>;
  newTailnetTeamReviewInvite(input: { roomId: string; reviewerName: string }): Promise<{ invite: import('./team-review').TeamReviewInvite; reviewerSecret: string; url: string }>;
  revokeTeamReviewInvite(input: { roomId: string; inviteId: string }): Promise<import('./team-review').TeamReviewInvite>;
  closeTeamReviewRoom(roomId: string): Promise<import('./team-review').TeamReviewRoom>;
  openTeamReviewInvite(input: { secret: string; transport: 'local' | 'tailnet' }): Promise<void>;
  copyTeamReviewInvite(input: { secret: string; transport: 'local' | 'tailnet' }): Promise<void>;
  createTeamBoardInvite(input: { projectId: string; displayName: string; transport: 'local' | 'tailnet'; canComment?: boolean }): Promise<{ invite: import('./team-board').TeamBoardInvite; secret: string; url: string }>;
  teamBoardInvites(projectId: string): Promise<import('./team-board').TeamBoardInvite[]>;
  teamBoardComments(projectId: string): Promise<import('./team-board').TeamBoardComment[]>;
  teamBoardCardComments(input: { projectId: string; cardId: string }): Promise<import('./team-board').TeamBoardComment[]>;
  revokeTeamBoardInvite(input: { projectId: string; inviteId: string }): Promise<import('./team-board').TeamBoardInvite>;
  openTeamBoardInvite(input: { secret: string; transport: 'local' | 'tailnet' }): Promise<void>;
  copyTeamBoardInvite(input: { secret: string; transport: 'local' | 'tailnet' }): Promise<void>;
  qaCoverageRoutes(projectId: string): Promise<import('./qa-coverage').QaCoverageRoute[]>;
  saveQaCoverageRoute(input: import('./qa-coverage').SaveQaCoverageRoute): Promise<import('./qa-coverage').QaCoverageRoute>;
  removeQaCoverageRoute(input: { projectId: string; routeId: string }): Promise<void>;
  runQaCoverageCell(input: { projectId: string; routeId: string; viewport: CardQaViewport }): Promise<CardQaReport>;
  previewQaFixCard(input: { projectId: string; sourceCardId: string; reportId: string }): Promise<import('./qa-fix-card').QaFixCardPreview>;
  createQaFixCard(input: import('./qa-fix-card').CreateQaFixCard): Promise<Card>;
  designSelections(projectId: string): Promise<DesignSelection[]>;
  listProjectWireframes(projectId: string): Promise<ProjectWireframeIndex>;
  cardWireframe(input: CardWireframeKey): Promise<CardWireframe | null>;
  exportWireframePng(input: { projectId: string; cardId: string; artboard: WireframeArtboard; dataUrl: string }): Promise<{ file: string } | null>;
  saveCardWireframe(input: SaveCardWireframeInput): Promise<CardWireframe>;
  approveCardWireframe(input: CardWireframeKey & { expectedRevision: number }): Promise<CardWireframe>;
  proposeCardWireframe(input: CardWireframeKey): Promise<WireframeProposal>;
  listWireframeComponents(projectId: string): Promise<WireframeComponent[]>;
  saveWireframeComponent(input: SaveWireframeComponentInput): Promise<WireframeComponent>;
  removeWireframeComponent(input: { projectId: string; id: string }): Promise<void>;
  designStateRoutes(projectId: string): Promise<DesignStateRoute[]>;
  saveDesignStateRoute(input: DesignStateRouteInput): Promise<DesignStateRoute>;
  removeDesignStateRoute(input: DesignStateRouteKey): Promise<void>;
  openDesignStateRoute(input: DesignStateRouteKey): Promise<DesignInspectionState>;
  designInspectionState(): Promise<DesignInspectionState>;
  designInspectionApplyThemePreview(input: ThemePreviewInput): Promise<DesignInspectionState>;
  designInspectionResetThemePreview(projectId: string): Promise<DesignInspectionState>;
  designInspectionApplyElementPreview(input: DesignElementPreviewInput): Promise<DesignInspectionState>;
  designInspectionResetElementPreview(projectId: string): Promise<DesignInspectionState>;
  designInspectionStart(input: { projectId: string; url: string }): Promise<DesignInspectionState>;
  designInspectionArm(projectId: string): Promise<DesignInspectionState>;
  designInspectionSelectSelector(input: { projectId: string; selector: string }): Promise<DesignSelection>;
  designInspectionCheckA11y(input: { projectId: string; selectionId: string }): Promise<DesignA11yCheck>;
  designInspectionSetBounds(bounds: BrowserBounds | null): Promise<DesignInspectionState>;
  designInspectionSetVisible(visible: boolean): Promise<DesignInspectionState>;
  designViewportCapture(projectId: string): Promise<DesignViewportResult>;
  designViewportCancel(projectId: string): Promise<void>;
  onDesignSelection(callback: (selection: DesignSelection) => void): () => void;
  previewOutputErrors(input: { projectId: string; sourceKind: OutputErrorSourceKind; sourceId: string }): Promise<OutputErrorPreview>;
  createOutputErrorCard(input: CreateOutputErrorCard): Promise<Card>;
  onBrowserState(callback: (state: BrowserState) => void): () => void;
  onBrowserSearchShortcut(callback: () => void): () => void;
  /** Which keys open the search while the web preview has the focus. */
  setSearchShortcuts(combos: string[]): Promise<void>;
  /** Holds the page until the person has answered. Null: nobody could be asked. */
  askQuestion(question: import('./question').Question): boolean | null;
  /** An update is about to close the window. The page says whether something in it may not be saved yet. */
  onUnsavedAsked(callback: () => boolean): () => void;
  /** The window should close while agents run. The page asks and gives the answer. Null: it could not ask. */
  onCloseAsked(callback: (agents: number) => boolean | null): void;
  onOpenTeamInvitation(callback: () => void): () => void;
}
