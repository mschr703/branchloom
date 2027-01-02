import type { LanguagePreference } from '../language';
import { AskForAgents } from './AgentRequest';
import { BoardTools } from './BoardTools';
import { PlanFromBoard, type BoardPlan } from './PlanFromBoard';
import { StarterPackButton } from './StarterPack';
import { ActiveFilters, FilterBar } from './FilterMenu';
import { boardLabels, boardCount } from '../board-language';
import { TypedText, useTypedFields } from '../typed-text';
import { failureText, isTransportOutage, isUnanswered } from '../failure-text';
import { teamAccessDenied } from '../../shared/team-access';
import { JoinAgain } from './JoinAgain';
import { teamFailure } from '../team-failure';
import { memberRunReport } from '../member-run-report';
import { ColumnCards } from './ColumnCards';
import { BoardSizeButton } from './BoardSizeSettings';
import { BoardStatusLine, BoardStatusMenu } from './BoardStatusMenu';
import { BoardGlide } from './BoardGlide';
import { BoardViewGlide } from './BoardViewGlide';
import { ColumnFrame } from './ColumnFrame';
import { CardWidthHandle } from './PanelSizeHandle';
import { useBoardSize } from '../board-size';
import { requireProjectMember } from '../project-member';
import { teamCardNumbers } from '../team-card-numbers';
import { AgentIdentity, agentKindName } from './AgentIdentity';
import { levelName } from './AgentSetup';
import { CardPriorityMark } from './CardPriorityMark';
import { cardAgentCopy } from './card-agent-language';
import { MemberRunModel } from './MemberRunModel';
import { TeamCardAgentControl } from './TeamCardAgentControl';
import { TeamCardBaseControl } from './TeamCardBase';
import { TeamCardPaths } from './TeamCardPaths';
import { memberStart, teamAgentName, teamAgentOf } from '../team-card-agent-view';
import type { ColumnEffort, PendingMemberReport } from '../../shared/types';
import { AgentAvailability, useAgentAvailability } from './AgentAvailability';
import { TeamAgentSetupPanel } from './TeamAgentSetupPanel';
import { LocalTeamUsage } from './LocalTeamUsage';
import { SettledQuestions, TeamCardStart } from './TeamCardStart';
import { REPLAY_CHANGED, REPLAY_FOLDER, type StartPartChoice } from '../../shared/start-package';
import { replayProblem, replayText } from './team-replay-language';
import { ClaudeCommandChoice } from './ClaudeCommands';
import { useCardStartTarget } from './CardStartTarget';
import { startTargetText } from './start-target-language';
import { runRights } from '../../shared/agent-run-rights';
import { TeamRunHandoff } from './TeamRunHandoff';
import { MemberAgentProfile } from './MemberAgentProfile';
import { useCallback, useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState, type ReactNode } from 'react';
import { useChatBesideCard } from './useChatPlacement';
import { BoardCardLabels } from './BoardCardLabels';
import { ProjectLabelsContext } from './LabelMark';
import { ProjectLabelManager } from './ProjectLabelManager';
import { TeamCardLabels } from './TeamCardLabels';
import { projectLabelText } from './project-label-language';
import type { TeamLabel, TeamLabelAction } from '../../shared/team-labels';
import { AlignLeft, ClipboardCheck, Columns3, Files, GitBranch, History, LockKeyhole, MessageCircle, Pencil, Pin, Plus, RefreshCw, Search, Tag, X } from 'lucide-react';
import type { CollaborativeTeamBoard, TeamProjectMember } from '../../main/team-remote-client';
import type { TeamMemberRun, TeamMemberRunEvent, TeamMemberRunSummary as MemberRunState } from '../../main/team-workspace';
import type { TeamMemberCollisionAssessment } from '../../main/team-member-collisions';
import type { TeamCardPlanningDecision } from '../../main/team-card-planning-requests';
import type { AgentPreset } from '../../shared/types';
import type { TeamPresenceMember } from '../../shared/team-presence';
import { ViewBoundary } from './ViewBoundary';
import { BoardPresenceJump, boardCardPresence, CardPresenceLines, CardRunReport, OpenCardActivity, OpenCardPeople, reportedCardState } from './RemoteTeamCardActivity';
import { readMemberAgentPreference, saveMemberAgentPreference } from '../member-agent-preference';
import { publishBoardCardLocation } from '../team-presence-location';
import { effectiveTeamBoardAssigneeFilter, readTeamBoardAssigneeFilter, saveTeamBoardAssigneeFilter,
  teamBoardAssigneeMatches, type TeamBoardAssigneeFilter } from '../team-board-assignee-filter';
import { boardPreferenceStorage, readBoardGrouping, readBoardLayout, readBoardTableSort, saveBoardGrouping, saveBoardLayout, saveBoardTableSort, type BoardLayout, type BoardTableSort } from '../board-view-preference';
import { queueTakesFrom } from '../../shared/queue-route';
import { TeamCardCreateControl, type TeamCardCreateHandle } from './TeamCardCreateControl';
import { useTeamBoardMetadataFilters } from './TeamBoardMetadataFilters';
import { planningLimitation, ProjectPlanningButton } from './ProjectPlanning';
import { BoardMessage, BoardMessages } from './BoardMessage';
import { BoardReviews, ReviewCardLink, ReviewMarks, ReviewRail, ReviewTarget, ReviewToggle } from './BoardReviews';
import { useBoardReviewData } from './useBoardReviewData';
import { useTeamBoardSelection } from './TeamBoardSelection';
import { useTeamBoardPositions, TeamCardActions } from './TeamBoardPositions';
import { useTeamBoardMoves } from './TeamBoardMoves';
import { useTeamBoardLive } from '../use-team-board-live';
import { BoardScroll } from './BoardScroll';
import { OfflineHelp } from './OfflineHelp';
import { ColumnGrip, ColumnOrder } from './ColumnGrip';
import { BoardAgentExchange } from './BoardAgentExchange';
import { CardTabs } from './CardTabs';
import { cardDetailLabels } from './card-detail-language';
import { detailCopy } from './TeamCardBrief';
import { cardSectionCopy } from './card-sections-language';
import { TeamCardDescription } from './TeamCardDescription';
import { CardFeedback } from './CardFeedback';
import { CardPictures } from './ResultPictures';
import { CardBlocks } from './CardBlocks';
import { CardStyle } from './CardStyle';
import { aimCreation, showCreation } from '../creation-aim';
import { CardCreations } from './CardCreations';
import { useTeamCardPreview } from './TeamCardPreview';
import { TeamDescriptionHistory } from './TeamDescriptionHistory';
import { TeamQuestionHint } from './TeamQuestionHint';
import { TeamCoordinationPanel } from './TeamCoordinationPanel';
import { TeamCardPlanLinks } from './TeamCardPlanLinks';
import { TeamCardProofLink } from './TeamCardProofLink';
import { TeamCardPriorityControl } from './TeamCardPriorityControl';
import { TeamCardTitleControl } from './TeamCardTitleControl';
import { TeamCardPlanningControl } from './TeamCardPlanningControl';
import { QuickTeamArchive, TeamCardArchive } from './TeamCardArchive';
import { sharedTrash, trashSharedCard, type TrashChange } from '../card-trash-source';
import { shownText } from '../marked-text-language';
import { CardTrashButton, TrashChangeDialog, trashDone } from './CardTrash';
import { cardTrashText } from './card-trash-language';
import { localArchiveText } from './local-archive-language';
import { archiveLabels } from './team-archive-language';
import { TeamCardPlanningRequests } from './TeamCardPlanningRequests';
import { TeamCardColumnControl } from './TeamCardColumnControl';
import { TeamColumnSettings } from './TeamColumnSettingsSheet';
import { ColumnManager, columnSettingsButton } from './ColumnManager';
import { columnManagerText } from './column-manager-language';
import { ColumnIndicator } from './ColumnSymbol';
import { TeamCardAssigneeControl } from './TeamCardAssigneeControl';
import { TeamCardAssigneeIdentity } from './TeamCardAssigneeIdentity';
import { endedRuns, type EndedRun } from '../team-ended-runs';
import { TeamMemberRunSummary } from './TeamMemberRunSummary';
import { TeamRunSupplement } from './TeamRunSupplement';
import { DirectRunSupplement } from './DirectRunSupplement';
import { ReviewTaskSource } from './ReviewTaskSource';
import { supplementLabels } from './team-run-supplement-language';
import { TeamMemberStopControl } from './TeamMemberStopControl';
import { OwnResultNotice, TeamMemberResultPreview, type HandoverRights } from './TeamMemberResultPreview';
import { TeamResultAdoption, TeamResultNotice } from './TeamResultAdoption';
import { useTeamResultText } from './team-result-language';
import { adoptedRun, forgetAdoptedRun, missingCorrectionReceipt, rememberAdoptedRun } from '../sent-results';
import { useOwnResultText } from './own-result-language';
import { TeamStartArea } from './TeamStartArea';
import { TeamStepStart } from './TeamStepStart';
import { canOnlyRead } from '../../shared/phase-rules';
import { readsOnly } from '../team-phase-view';
import { bringIntoView } from '../bring-into-view';
import { PhaseMark } from './PhaseRules';
import { phaseRulesCopy } from './phase-rules-language';
import { TeamPhaseNotice, TeamPhaseRulesSettings } from './TeamPhaseRules';
import { TeamFollowNotice, TeamFollowStart } from './TeamFollowStart';
import { TeamManagerAttention } from './TeamManagerAttention';
import { codeLimitFor, codeLimitText, type CodeLimit } from '../team-code-limit';
import { TeamAreaPanel, AreaStartNotice, useAreaExpiry } from './TeamWorkAreas';
import { areasForMember } from '../team-work-areas';
import type { TeamWorkAreas } from '../../shared/team-work-areas';
import { TeamRepairControl } from './TeamRepairControl';
import { CardReleaseStrip, CardWaitsDialog, CardWaitsField, CardWaitsLine } from './CardWaits';
import { shownWaitStage } from '../card-waits';
import { useTeamCardWaits } from '../team-card-waits';
import { teamReferenceId, TeamReferenceMark, TeamReferenceNotice, TeamReferences, useTeamCardReferences } from './TeamCardReferences';
import { ReferenceFace } from './ReferenceFace';
import { TeamRunKnowledge } from './TeamRunKnowledge';
import type { ReferenceChoice } from '../../shared/card-reference';
import { TeamJointResults } from './TeamJointResults';
import { TeamMemberActivityDock } from './TeamMemberActivityDock';
import { TeamPlannerTableView } from './TeamPlannerTableView';
import type { LinkedTeamReview, TeamReviewFocus } from '../team-card-focus';
import './team-workspace-view.css';
import { BoardDependencyTrace } from './BoardDependencyTrace';
import './remote-team-board.css';
import './team-card-details.css';
import { BoardLayoutSwitch } from './BoardLayoutSwitch';
import { ariaShortcut } from '../shortcuts';
import { viewName } from '../project-views';
import { useTeamNews } from '../team-news';
import { CardTalkNews, cardNewsId } from './CardTalkNews';
import { projectChatText } from './project-chat-language';

const errorText = failureText;
const isActive = (run: Pick<TeamMemberRun, 'state'> | null) => run !== null && ['reserved', 'dispatching', 'running'].includes(run.state);
type CardPart = 'details' | 'changes' | 'talk' | 'review' | 'history';

const noLabels: TeamLabel[] = [];

interface RemoteTeamBoardProps {
  onSourceCard?: (id: string | null, closed?: boolean) => boolean;
  firstPlan?: BoardPlan;
  onOpenAgents?: () => void;
  onOpenProjectSettings?: () => void;
  registerLeaveGuard?: (guard: () => boolean) => () => void;
  language?: LanguagePreference;
  expectedMemberId?: string;
  workspaceId: string; projectId: string; projectName: string;
  teamPresence?: TeamPresenceMember[];
  /** The team server refused the board. The app looks at once whether the whole access is gone. */
  onRefused?: () => void;
  /** A draft waits in the conversation until the person sends it. */
  onOpenChat?: (cardId: string | null, draft?: string) => void;
  /** The team conversation of a card, shown in the card itself. */
  talk?: (cardId: string, active: boolean, openChat?: (cardId: string | null, draft?: string) => void | false) => ReactNode;
  onOpenBrowser?: () => void;
  onOpenHistory?: (cardId: string) => void;
  onReturnToWorkflow?: (cardId: string) => void;
  onOpenDesignProofs?: (cardId: string, memberId: string) => void;
  onTeam: (nodeId?: string) => void; onOpenWhiteboard?: () => void;
  focusCardId?: string; focusToken?: number; /** Leads to the start of an agent on that card. */ focusStart?: boolean;
  teamReviewFocus?: LinkedTeamReview | null;
  /** The prompt list belongs to the app, its button to the board's own actions. */
  prompts?: ReactNode;
  onStarterPack?: () => void;
}

export function SharedCardSummary({ card, ended, members, memberId, observedAt, people, offline = false, language = 'de' }: {
  language?: LanguagePreference; ended?: EndedRun;
  card: CollaborativeTeamBoard['cards'][number]; members: TeamProjectMember[] | null; memberId?: string | null; observedAt: string;
  people?: TeamPresenceMember[]; offline?: boolean;
}) {
  const t = boardLabels(language);
  const report = reportedCardState(card, observedAt, offline);
  const showReport = Boolean(card.completedAt || ended || card.lastResult || card.memberRun || card.runningSince || card.coordination?.openQuestions);
  return <>
    <span className="task-card-kicker"><span>#{card.id.slice(0, 6)}</span><CardTalkNews cardId={card.id} language={language} /><CardPriorityMark priority={card.priority} label={t(card.priority)} /></span>
    <strong>{shownText(language, card.title)}</strong>
    <BoardCardLabels labels={card.labels} id={'team-labels-' + card.id} />
    <TeamQuestionHint language={language} cardId={card.id} link={card.coordination} />
    {!offline && card.phase?.wait && <span className="joint-report-hint"><LockKeyhole size={13} aria-hidden="true" /> {phaseRulesCopy(language, true)(card.phase.wait === 'start' ? 'tileStart' : 'tileWaits')}</span>}
    {!offline && card.supplement && ['offered','review','rework'].includes(card.supplement.state) &&
      <span className="joint-report-hint">{supplementLabels(language)(card.supplement.state)}</span>}
    {!offline && card.coordination?.reportSharedAt && <span className="joint-report-hint">
      <Files size={13} aria-hidden="true" /> {t('sharedReport')} </span>}
    {card.planningArea || card.nextStep ? <span className="remote-card-plan" title={[card.planningArea, card.nextStep].flatMap(text => text ? shownText(language, text) : []).join(' · ')}>{card.planningArea ? <span className="card-plan-area">{shownText(language, card.planningArea)}</span> : null}{card.nextStep ? <span>{shownText(language, card.nextStep)}</span> : null}</span> : null}
    <CardPresenceLines language={language} cardId={card.id} people={people} members={members} />
    {card.agent && <span className="remote-card-fixed-agent"><Pin size={12} aria-hidden="true" /><span>{agentKindName(card.agent.kind, language)} · {cardAgentCopy(language)('fixedShort')}</span></span>}
    {(showReport || card.assigneeMemberId) && <span className="task-card-footer" data-report={report}>
      {showReport && <span className="task-card-agent-state" data-freshness={report === 'running' ? 'fresh' : report === 'uncertain' ? 'stale' : undefined}>
        <CardRunReport language={language} card={card} ended={ended} observedAt={observedAt} offline={offline} members={members} memberId={memberId} />
      </span>}
      {card.assigneeMemberId && <span id={`team-card-assignee-${card.id}`}><TeamCardAssigneeIdentity language={language} memberId={card.assigneeMemberId} members={members} /></span>}
    </span>}
  </>;
}

/** Never carry a previous project's cards, controls or drafts into a new project. */
export function RemoteTeamBoardView(props: RemoteTeamBoardProps) {
  return <RemoteProjectBoard key={JSON.stringify([props.workspaceId, props.projectId, props.expectedMemberId])} {...props} />;
}

function RemoteProjectBoard(props: RemoteTeamBoardProps) {
  const [session, setSession] = useState<{ epoch: number; cardId?: string }>({ epoch: 0 });
  const restart = useCallback((cardId?: string) => setSession((current) => ({ epoch: current.epoch + 1, cardId })), []);
  return <MemberBoard key={session.epoch} {...props} initialCardId={session.cardId} restart={restart} />;
}

function MemberBoard({ firstPlan, language = 'de', workspaceId, projectId, expectedMemberId: pinnedReader, projectName, onTeam, onOpenChat, talk, onOpenBrowser, onOpenHistory, onOpenWhiteboard, teamPresence, onRefused, onOpenAgents, onOpenProjectSettings,
  focusCardId, focusToken, focusStart, onReturnToWorkflow, onSourceCard, prompts, onStarterPack, teamReviewFocus, initialCardId, restart, registerLeaveGuard, onOpenDesignProofs }: RemoteTeamBoardProps & {
    initialCardId?: string; restart: (cardId?: string) => void;
  }) {
  const t = boardLabels(language), detailText = cardDetailLabels(language);
  const targetText = startTargetText.speak(language);
  const [board, setBoard] = useState<CollaborativeTeamBoard | null>(null);
  const [areas, setAreas] = useState<TeamWorkAreas>();
  /** Undefined is closed, null shows all columns, an ID starts at that column. */
  const [managedColumn, setManagedColumn] = useState<string | null>();
  const [areaRefresh, setAreaRefresh] = useState(0);
  const [rights, setRights] = useState<{ archived?: boolean; canEditDraft: boolean; canManageTask: boolean; canStartAgent: boolean;
    canShareResult: boolean; canProposePlan: boolean; canAcceptPlan: boolean; canCreateCard: boolean; codeLimit?: CodeLimit;
    noResultPickup?: true; memberCorrections?: boolean; ownerCorrectionPickup?: boolean;
    /** Owner reviews submitted results and the team's shared version. */ adoptsHere?: boolean } | null>(null);
  const [canRequestStop, setCanRequestStop] = useState(false);
  const [canApplyPlanning, setCanApplyPlanning] = useState(false);
  const [checkoutPath, setCheckoutPath] = useState<string | null>(null);
  /** Model and level that differ from the team's choice for the next run of this card. */
  const [runSetup, setRunSetup] = useState<{ model?: string; effort?: ColumnEffort | '' }>({});
  /** A deliberate profile for one card with a fixed agent. The saved habit stays. */
  const [runProfile, setRunProfile] = useState<{ card: string; id: string } | null>(null);
  /** The one start the person opted in for. Any other card, agent or model asks again. */
  const [supplementFor, setSupplementFor] = useState('');
  const [replayChoice, setReplayChoice] = useState<string>();
  const [knowledgeChoice, setKnowledgeChoice] = useState<ReferenceChoice[]>([]);
  const [agentList, setAgentList] = useState<AgentPreset[] | 'error' | null>(null);
  const [preferredAgentId, setPreferredAgentId] = useState<string | null>(null);
  const [memberRun, setMemberRun] = useState<MemberRunState | null>(null);
  const [pendingReports, setPendingReports] = useState<Record<string, PendingMemberReport | null>>({});
  const [collisionAssessment, setCollisionAssessment] = useState<TeamMemberCollisionAssessment | null>(null);
  const [members, setMembers] = useState<TeamProjectMember[] | null>(null);
  const memberNames = useMemo(() => Object.fromEntries((members ?? []).map((member) => [member.id, member.displayName])), [members]);
  const [rosterError, setRosterError] = useState('');
  const [ownMemberId, setOwnMemberId] = useState<string | null>(null);
  const [busyWorkerCards, setBusyWorkerCards] = useState<string[]>([]);
  const [workerActivity, setWorkerActivity] = useState<Record<string, { actorId: string; runId: string; output: string; raw: string; state: string }>>({});
  const [workerErrors, setWorkerErrors] = useState<Record<string, string>>({});
  const [ownRunError, setOwnRunError] = useState('');
  const [runEvents, setRunEvents] = useState<TeamMemberRunEvent[]>([]);
  const [runEventsError, setRunEventsError] = useState(false);
  const latestEvents = useMemo(() => runEvents.slice(-30), [runEvents]);
  const lastRuns = useMemo(() => board ? endedRuns(board, runEvents) : new Map<string, EndedRun>(), [board, runEvents]);
  const [teamEditing, setTeamEditing] = useState(false);
  const [titleEditing, setTitleEditing] = useState(false);
  const [planningEditing, setPlanningEditing] = useState(false);
  const [quickArchive, setQuickArchive] = useState<{ memberId: string; cardId: string } | null>(null);
  const [trash, setTrash] = useState<{ memberId: string; cardId: string; change: TrashChange } | null>(null);
  const [supplementEditing, setSupplementEditing] = useState(false);
  const [draftPending, setDraftPending] = useState(false);
  const [chosenPart, setChosenPart] = useState<{ card: string; part: CardPart }>();
  /** The card whose run somebody came for, a new object for every time. */
  const [runJump, setRunJump] = useState<{ card: string; start?: true } | null>(null);
  const jumped = useRef<typeof runJump>(null);
  /** The card whose start was pressed in the chat and waits for an answer here. */
  const [cameToStart, setCameToStart] = useState<{ card: string } | null>(null);
  /** Another number reads again what this device has sent. */
  const [, setSentRuns] = useState(0);
  const ownText = useOwnResultText(), resultText = useTeamResultText();
  const [typedFields, countTyped] = useTypedFields();
  const hasDraft = teamEditing || titleEditing || planningEditing || supplementEditing || typedFields > 0;
  const [selectedId, setSelectedId] = useState<string | null>(initialCardId ?? null);
  const [proposalFocusCardId, setProposalFocusCardId] = useState<string | null>(null);
  const [reviewFocus, setReviewFocus] = useState<TeamReviewFocus | null>(null);
  const [unlisted, setUnlisted] = useState<'gone' | 'notOnBoard'>();
  const [previousResult, setPreviousResult] = useState<{ link: typeof reviewFocus; reader: string;
    result: NonNullable<CollaborativeTeamBoard['cards'][number]['lastResult']> | null }>();
  const [pendingPlanning, setPendingPlanning] = useState<TeamCardPlanningDecision[]>([]);
  const [pendingPlanningCoverage, setPendingPlanningCoverage] = useState<'loading' | 'complete' | 'truncated' | 'error'>('loading');
  const [query, setQuery] = useState('');
  const [boardLayout, setBoardLayout] = useState<BoardLayout>('kanban');
  const [groupBy, setGroupBy] = useState<'area' | 'stage'>('area');
  const [tableSort, setTableSort] = useState<BoardTableSort>('board');
  const [assigneeFilter, setAssigneeFilter] = useState<TeamBoardAssigneeFilter>('all');
  const pendingViewChoices = useRef<{ layout?: BoardLayout; grouping?: 'area' | 'stage';
    sort?: BoardTableSort; assignee?: TeamBoardAssigneeFilter }>({});
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [reloadToken, setReloadToken] = useState(0);

  const [workflowCard, setWorkflowCard] = useState<string>();
  const focusedCard = useRef(initialCardId);
  const sessionMember = useRef<string | null>(pinnedReader ?? null);
  const boardRead = useRef(0);
  const cardsRead = useRef<CollaborativeTeamBoard['cards']>([]);
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  const boardPending = useRef(false);
  const [focusNotice, setFocusNotice] = useState('');
  const selectCard = useCallback((id: string | null) => {
    onSourceCard?.(id);
    setWorkflowCard(undefined);
    focusedCard.current = id ?? undefined;
    setSelectedId(id); setReplayChoice(undefined); setProposalFocusCardId(null); setReviewFocus(null); setChosenPart(undefined);
    setUnlisted(undefined); setPreviousResult(undefined);
    setFocusNotice(''); setNotice('');
  }, [onSourceCard]);

  useEffect(() => {
    const target = teamReviewFocus?.cardId ?? focusCardId;
    if (!target) return;
    selectCard(target);
    if (focusCardId && !teamReviewFocus && onReturnToWorkflow) setWorkflowCard(focusCardId);
    if (teamReviewFocus) setReviewFocus(teamReviewFocus);
    else setRunJump(focusStart ? { card: target, start: true } : null);
  }, [focusToken, focusCardId, teamReviewFocus?.cardId, teamReviewFocus?.requestId, teamReviewFocus?.proposal, teamReviewFocus?.token, selectCard]);

  const news = useTeamNews();
  /** Answers with `false` when the person stays for other changes on the card. */
  const openChat = onOpenChat && ((cardId: string | null, draft?: string): void | false =>
    hasDraft && !window.confirm(t('discard')) ? false : onOpenChat(cardId, draft));
  const talkAbout = onOpenChat && rights?.canEditDraft && !rights.archived && !(error && isTransportOutage(error)) ? onOpenChat : undefined;
  const preview = useTeamCardPreview({ workspaceId, projectId, memberId: ownMemberId, card: board?.cards.find(card => card.id === selectedId) }, {
    talk: talkAbout && selectedId ? text => talkAbout(selectedId, text) : undefined,
    full: onOpenBrowser && (() => { if ((!hasDraft || window.confirm(t('discard'))) && mayLeave.current()) onOpenBrowser(); }) });
  const mayLeave = useRef(preview.mayLeave);
  mayLeave.current = preview.mayLeave;
  const switchDetail = useCallback((target: string | null): void | false => {
    if (target !== selectedId && (hasDraft && !window.confirm(t('discard')) || !mayLeave.current())) return false;
    if (!target && selectedId) onSourceCard?.(selectedId, true);
    selectCard(target);
    // The drawer can open a filtered card directly. Only a card outside the snapshot needs a focused read.
    if (target && !board?.cards.some((card) => card.id === target)) setReloadToken((value) => value + 1);
  }, [hasDraft, selectedId, selectCard, board, language, onSourceCard]);
  const closeDetails = useCallback(() => { switchDetail(null); }, [switchDetail]);
  const onOpenTeam = () => { if (switchDetail(null) !== false) onTeam(); };
  /** Opens the changes of a card where they can be taken over or released, and its details where there are none. */
  const openResult = (cardId: string) => {
    if (switchDetail(cardId) === false) return;
    const requestId = board?.cards.find(card => card.id === cardId)?.lastResult?.transferId ?? lastRuns.get(cardId)?.runId;
    if (requestId) setReviewFocus({ cardId, requestId, proposal: false });
  };

  useEffect(() => { setPreferredAgentId(null); }, [workspaceId, projectId, ownMemberId]);

  // The host's board data is shared; each member's view choice stays on their own device.
  const viewPreferenceId = ownMemberId ? `team:${workspaceId}:${projectId}:${ownMemberId}` : null;
  useEffect(() => {
    if (!viewPreferenceId) return;
    const storage = boardPreferenceStorage();
    const pending = pendingViewChoices.current;
    setBoardLayout(pending.layout ?? readBoardLayout(storage, viewPreferenceId));
    setGroupBy(pending.grouping ?? readBoardGrouping(storage, viewPreferenceId));
    setTableSort(pending.sort ?? readBoardTableSort(storage, viewPreferenceId));
    setAssigneeFilter(pending.assignee ?? readTeamBoardAssigneeFilter(storage, viewPreferenceId));
    if (pending.layout) saveBoardLayout(storage, viewPreferenceId, pending.layout);
    if (pending.grouping) saveBoardGrouping(storage, viewPreferenceId, pending.grouping);
    if (pending.sort) saveBoardTableSort(storage, viewPreferenceId, pending.sort);
    if (pending.assignee) saveTeamBoardAssigneeFilter(storage, viewPreferenceId, pending.assignee);
    pendingViewChoices.current = {};
  }, [viewPreferenceId]);
  const tableGuard = useRef<() => boolean>(() => true);
  const [tableSaving, setTableSaving] = useState(false);
  const guardTable = useCallback((guard: () => boolean, saving: boolean) => {
    tableGuard.current = guard;
    setTableSaving(saving);
    return () => { tableGuard.current = () => true; setTableSaving(false); };
  }, []);
  useLayoutEffect(() => registerLeaveGuard?.(() =>
    (!hasDraft || window.confirm(t('discard'))) && mayLeave.current() && tableGuard.current()),
  [hasDraft, language, registerLeaveGuard]);
  const chooseBoardLayout = (next: BoardLayout) => {
    if (boardLayout !== next && !tableGuard.current()) return;
    setBoardLayout(next);
    if (viewPreferenceId) saveBoardLayout(boardPreferenceStorage(), viewPreferenceId, next);
    else pendingViewChoices.current.layout = next;
  };
  const chooseGrouping = (next: 'area' | 'stage') => {
    setGroupBy(next);
    if (viewPreferenceId) saveBoardGrouping(boardPreferenceStorage(), viewPreferenceId, next);
    else pendingViewChoices.current.grouping = next;
  };
  const chooseTableSort = (next: BoardTableSort) => {
    setTableSort(next);
    if (viewPreferenceId) saveBoardTableSort(boardPreferenceStorage(), viewPreferenceId, next);
    else pendingViewChoices.current.sort = next;
  };
  const chooseAssigneeFilter = (next: TeamBoardAssigneeFilter) => {
    setAssigneeFilter(next);
    if (viewPreferenceId) saveTeamBoardAssigneeFilter(boardPreferenceStorage(), viewPreferenceId, next);
    else pendingViewChoices.current.assignee = next;
  };

  useEffect(() => {
    let active = true;
    let loading = false;
    let cursor = 0;
    setRunEvents([]); setRunEventsError(false);
    const load = async () => {
      if (loading) return;
      loading = true;
      try {
        const afterSequence = cursor;
        const page = await window.studio.teamMemberRunEvents({ workspaceId, projectId, afterSequence });
        if (!active) return;
        // A group completion can attach a review receipt to an earlier success. Use the
        // next scheduled poll for one bounded snapshot, never re-arm from a snapshot.
        const added = page.events.filter(event => event.sequence > afterSequence);
        const refreshReceipts = afterSequence > 0 && added.some(event => event.kind === 'succeeded');
        cursor = refreshReceipts ? 0 : (added.at(-1)?.sequence ?? afterSequence);
        if (!afterSequence) setRunEvents(added);
        else if (added.length) setRunEvents(current => [...current, ...added].slice(-100));
        setRunEventsError(false);
      } catch (reason) {
        if (!active) return;
        if (!isTransportOutage(errorText(reason))) { cursor = 0; setRunEvents([]); }
        setRunEventsError(true);
      } finally { loading = false; }
    };
    void load();
    const timer = setInterval(() => { if (!document.hidden) void load(); }, 3_000);
    return () => { active = false; clearInterval(timer); };
  }, [workspaceId, projectId]);

  useEffect(() => {
    setWorkerActivity({});
    return window.studio.onTeamMemberWorkerEvent((event) => {
      if (event.workspaceId !== workspaceId || event.projectId !== projectId) return;
      setWorkerActivity((current) => {
        const previous = current[event.cardId];
        const prior = previous?.actorId === event.actorId && previous.runId === event.runId
          ? previous : { actorId: event.actorId, runId: event.runId, output: '', raw: '', state: '' };
        const next = event.type === 'output'
          ? { ...prior, output: (prior.output + event.data).slice(-12_000) }
          : event.type === 'raw' ? { ...prior, raw: (prior.raw + event.data).slice(-12_000) }
            : { ...prior, state: event.data.slice(0, 300) };
        // The transcript is local and ephemeral. Keep only the latest eight cards.
        return Object.fromEntries([...Object.entries(current).filter(([id]) => id !== event.cardId),
          [event.cardId, next]].slice(-8));
      });
    });
  }, [workspaceId, projectId]);

  useEffect(() => {
    if (!ownMemberId) return;
    let live = true;
    void window.studio.localTeamMemberActivity({ workspaceId, projectId }).then((saved) => {
      if (!live) return;
      setWorkerActivity((current) => {
        const next = { ...saved };
        for (const [cardId, recent] of Object.entries(current)) {
          const earlier = saved[cardId];
          if (recent.actorId !== ownMemberId) continue;
          if (earlier && earlier.runId !== recent.runId) { next[cardId] = recent; continue; }
          next[cardId] = earlier ? {
            ...earlier,
            output: recent.output.length >= earlier.output.length ? recent.output : earlier.output,
            raw: recent.raw.length >= earlier.raw.length ? recent.raw : earlier.raw,
            state: recent.state || earlier.state,
          } : recent;
        }
        return next;
      });
    }).catch(() => undefined);
    return () => { live = false; };
  }, [workspaceId, projectId, ownMemberId]);

  // Without a connection the names stay, like the board itself. An expired permission or any other answer removes them.
  const loseRoster = (reason: unknown) => {
    if (!isTransportOutage(errorText(reason))) setMembers(null);
    setRosterError(teamFailure(reason, language));
  };
  useEffect(() => {
    let live = true;
    let pending = false;
    setMembers(null); setRosterError('');
    if (!ownMemberId) return;
    const loadRoster = async () => {
      if (pending || !live) return;
      pending = true;
      try {
        const value = await window.studio.teamProjectMembers({ workspaceId, projectId, expectedMemberId: ownMemberId });
        if (live) { setMembers(value); setRosterError(''); }
      } catch (reason) {
        if (live) loseRoster(reason);
      } finally { pending = false; }
    };
    void loadRoster();
    const timer = setInterval(() => { if (!document.hidden) void loadRoster(); }, 5_000);
    const onVisibility = () => { if (!document.hidden) void loadRoster(); };
    document.addEventListener('visibilitychange', onVisibility);
    return () => { live = false; clearInterval(timer); document.removeEventListener('visibilitychange', onVisibility); };
  }, [workspaceId, projectId, ownMemberId]);

  const selected = board?.cards.find((card) => card.id === selectedId);
  const visibleMemberRun = memberRun?.projectId === projectId && memberRun.cardId === selected?.id ? memberRun : null;
  const requested = reviewFocus?.cardId === selectedId && !reviewFocus.proposal ? reviewFocus.requestId : undefined;
  const resultsAllowed = !!rights && !rights.archived && !rights.codeLimit;
  const exact = !!requested && !!selected && [selected.lastResult?.transferId, selected.lastResult?.runId,
    lastRuns.get(selected.id)?.runId, visibleMemberRun?.id].includes(requested);
  // An older decision can still describe the current team version. Never replace
  // that link with the latest run, or reconstruct a card which left the board.
  const lookBack = !!requested && reviewFocus?.token !== undefined && !exact && !!(selected || unlisted) && resultsAllowed && rights?.adoptsHere &&
    rights.memberCorrections && !rights.noResultPickup && !error && !!ownMemberId && typeof window.studio.teamResults === 'function';
  const listedForReview = !!selected;
  const linkedDelivery = lookBack && previousResult && previousResult.link === reviewFocus && previousResult.reader === ownMemberId
    ? previousResult : undefined;
  const previous = linkedDelivery?.result && (!linkedDelivery.result.outdated || listedForReview) ? linkedDelivery.result : undefined;
  const resultLink = !!requested && reviewFocus?.proposal === false;
  const unavailableLink = resultLink && !exact && (!lookBack || linkedDelivery?.result === null);
  useEffect(() => {
    let active = true;
    function unavailable() {
      if (!active) return;
      setPreviousResult(lookBack && reviewFocus && ownMemberId && !unlisted
        ? { link: reviewFocus, reader: ownMemberId, result: null } : undefined);
      if (unlisted) { selectCard(null); setFocusNotice(t(unlisted)); }
    }
    if (!lookBack || !reviewFocus || !ownMemberId) { unavailable(); return; }
    void window.studio.teamResults({ workspaceId, projectId, expectedMemberId: ownMemberId }).then(results => {
      if (!active) return;
      const found = results.find(({ manifest }) => manifest?.transferId === reviewFocus.requestId &&
        manifest.cardId === reviewFocus.cardId && manifest.projectId === projectId && manifest.workspaceId === workspaceId);
      const deferred = listedForReview && found?.outdated === true && found.decision === null;
      if (!found?.correction || found.state !== 'quarantined' || (!deferred && found.decision !== 'adopted') || found.missing || found.removed ||
          !found.manifest.memberId || !found.manifest.runId) return unavailable();
      const { memberId, runId, transferId } = found.manifest;
      setPreviousResult({ link: reviewFocus, reader: ownMemberId,
        result: { transferId, runId, memberId, receivedAt: found.receivedAt, decision: found.decision, ...(deferred && { outdated: true as const }) } });
    }).catch(unavailable);
    return () => { active = false; };
  }, [lookBack, listedForReview, reviewFocus, unlisted, ownMemberId, workspaceId, projectId, selectCard, language]);
  const detail = useRef<HTMLDialogElement>(null);
  const detailTitle = useRef<HTMLHeadingElement>(null);
  const detailOpen = Boolean((selected || previous) && rights && board);
  const besideChat = useChatBesideCard(detailOpen);
  // A modal stays above the global search and makes background controls inert.
  // Refreshes must not reopen the sheet, scroll it or steal the editing focus.
  useLayoutEffect(() => {
    const node = detail.current;
    if (!detailOpen || !node) return;
    if (besideChat && typeof node.show === 'function') node.show();
    else if (!besideChat && typeof node.showModal === 'function') node.showModal();
    else node.open = true;
    return () => { if (node.open) node.close?.(); };
  }, [detailOpen, besideChat]);
  // A link in a nested results dialog can switch cards without remounting this sheet.
  const previousDetail = useRef<string | undefined>(undefined);
  useLayoutEffect(() => {
    if (previousDetail.current && selected?.id && previousDetail.current !== selected.id) {
      const sheet = detail.current?.querySelector('aside');
      if (sheet) sheet.scrollTop = 0;
      detailTitle.current?.focus({ preventScroll: true });
    }
    previousDetail.current = selected?.id;
  }, [selected?.id]);
  // A linked request opens the review part. Any other card, and the same card later on, starts with its details.
  const asked = !!selectedId && (reviewFocus?.cardId === selectedId || proposalFocusCardId === selectedId);
  const partKey = JSON.stringify([selectedId, asked && (reviewFocus?.requestId ?? 'proposal'), asked && reviewFocus?.token, asked && reviewFocus?.proposal]);
  const comesForResult = exact || !!previous;
  const wantedPart = chosenPart?.card === partKey ? chosenPart.part : comesForResult ? 'changes' : asked && !resultLink ? 'review' : 'details';
  const choosePart = (next: CardPart) => { setNotice(''); setChosenPart({ card: partKey, part: next }); };
  const executionTitle = useRef<HTMLHeadingElement>(null);
  const showExecution = () => { choosePart('details'); setRunJump(selectedId ? { card: selectedId } : null); };
  const showStart = () => { choosePart('details'); setRunJump(selectedId ? { card: selectedId, start: true } : null); };
  useLayoutEffect(() => {
    // Somebody who comes from a full window waits here until the board was read.
    if (!runJump || jumped.current === runJump || selected?.id !== runJump.card || !executionTitle.current) return;
    jumped.current = runJump;
    executionTitle.current.focus({ preventScroll: true });
    return bringIntoView(executionTitle.current);
  }, [runJump, selected?.id]);
  const agents = Array.isArray(agentList) ? agentList : [];
  const sharedAgent = board && selected ? teamAgentOf(board, selected) : null;
  const agentKey = JSON.stringify([ownMemberId, selectedId, selected?.agent?.at]);
  const start = memberStart(agents, preferredAgentId, runProfile?.card === agentKey ? runProfile.id : null, sharedAgent);
  const { profile } = start;
  const selectedAgentId = profile?.id ?? '';
  const runModel = runSetup.model ?? start.model, runEffort = runSetup.effort ?? start.effort;
  useEffect(() => { setRunSetup({}); }, [workspaceId, projectId, agentKey, selectedAgentId, start.model, start.effort, rights?.canStartAgent]);
  useEffect(() => {
    setAgentList(null); setOwnRunError('');
    if (!selectedId || !selected || !ownMemberId) return;
    let live = true;
    let unanswered = false, reading = false;
    setMemberRun(null); setCollisionAssessment(null);
    const load = async () => {
      reading = true;
      try {
        const [available, run, pending] = await Promise.all([
          rights?.canStartAgent ? window.studio.agents().catch(() => null) : [],
          window.studio.teamMemberRunForCard({ workspaceId, projectId, cardId: selectedId }),
          window.studio.pendingTeamMemberReportForCard({ workspaceId, projectId, cardId: selectedId }).catch(() => null),
        ]);
        if (!live) return;
        const enabled = available?.filter((agent) => agent.enabled);
        setAgentList(enabled ?? 'error');
        setOwnRunError('');
        unanswered = false;
        if (enabled && rights?.canStartAgent) {
          const saved = readMemberAgentPreference(boardPreferenceStorage(), workspaceId, projectId, ownMemberId);
          setPreferredAgentId((current) => {
            const requested = current ?? saved;
            // Keep a saved reference even when its profile disappears. Never
            // substitute another provider or fill an empty choice by list order.
            return requested;
          });
        }
        setMemberRun(run);
        setPendingReports((current) => ({ ...current, [selectedId]: pending }));
        if (run && !rights?.codeLimit) {
          const assessment = await window.studio.teamMemberRunCollisions({ workspaceId, projectId, runId: run.id })
            .catch(() => null);
          if (live) setCollisionAssessment(assessment);
        }
      } catch (reason) {
        if (live) {
          unanswered = isUnanswered(failureText(reason));
          setAgentList('error');
          setOwnRunError(memberRunReport(language, failureText(reason)));
        }
      } finally { reading = false; }
    };
    void load();
    const timer = setInterval(() => {
      if (document.hidden || reading) return;
      // Nothing is known yet, so everything is asked again and not only the run.
      if (unanswered) return void load();
      void Promise.all([
        window.studio.teamMemberRunForCard({ workspaceId, projectId, cardId: selectedId }),
        window.studio.pendingTeamMemberReportForCard({ workspaceId, projectId, cardId: selectedId }).catch(() => null),
      ]).then(async ([run, pending]) => {
        const assessment = run && !rights?.codeLimit ? await window.studio.teamMemberRunCollisions({ workspaceId, projectId,
          runId: run.id }).catch(() => null) : null;
        if (live) { setMemberRun(run); setPendingReports((current) => ({ ...current, [selectedId]: pending })); setCollisionAssessment(assessment); }
      }).catch(() => undefined);
    }, 3_000);
    return () => { live = false; clearInterval(timer); };
  }, [workspaceId, projectId, selectedId, selected?.id, ownMemberId, rights?.canStartAgent, rights?.codeLimit, reloadToken]);

  useEffect(() => {
    if (!selectedId) return;
    const close = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing || event.repeat) return;
      const owner = event.target instanceof Element ? event.target.closest('dialog[open]') : null;
      if (owner !== detail.current && (owner || besideChat)) return;
      event.preventDefault();
      closeDetails();
    };
    document.addEventListener('keydown', close);
    return () => document.removeEventListener('keydown', close);
  }, [selectedId, closeDetails, besideChat]);

  const reportRefusal = useRef(onRefused);
  useLayoutEffect(() => { reportRefusal.current = onRefused; });
  // Use the same authorized snapshot for deep links, post-write refreshes and polling.
  // A focused card can be outside the loaded part, even immediately after creation.
  const readBoard = useCallback(async (target = focusedCard.current) => {
    if (!mounted.current) return null;
    const generation = ++boardRead.current;
    const expectedMemberId = sessionMember.current;
    boardPending.current = true;
    try {
      // Show an outage immediately, but let either read reject access before the other finishes.
      const keepOffline = (reason: unknown) => {
        const message = errorText(reason);
        if (!isTransportOutage(message)) throw reason;
        if (generation === boardRead.current && boardPending.current) setError(message);
        return reason instanceof Error ? reason : new Error(message);
      };
      const [next, access] = await Promise.all([
        window.studio.teamBoard({ workspaceId, projectId, focusCardId: target,
          ...(expectedMemberId ? { expectedMemberId } : {}) }).catch(keepOffline),
        window.studio.teamWorkspace(workspaceId).then((workspace) => {
          const project = workspace.projects.find((item) => item.id === projectId);
          if (!project) throw new Error(t('denied'));
          requireProjectMember(workspace.member, workspaceId, pinnedReader);
          const admin = workspace.member.role === 'owner' || workspace.member.role === 'admin';
          const canCreateCard = admin && project.canAcceptPlan;
          const canManageAsAdmin = admin && project.canManageTask;
          const adoptsHere = workspace.member.role === 'owner' && !!(workspace.resultPickup || workspace.noResultPickup);
          // A pinned board can reject before the workspace identifies the new account.
          if (generation === boardRead.current && expectedMemberId && expectedMemberId !== workspace.member.id) {
            boardRead.current++;
            restart(focusedCard.current);
            return { workspace, project, canCreateCard, canManageAsAdmin, adoptsHere };
          }
          // A workspace read alone can narrow cached permissions. Grants need a fresh board too.
          if (generation === boardRead.current && boardPending.current) {
            setRights((current) => current && {
              archived: current.archived || project.archived,
              canEditDraft: current.canEditDraft && project.canEditDraft,
              canManageTask: current.canManageTask && project.canManageTask,
              canStartAgent: current.canStartAgent && project.canStartAgent,
              canShareResult: current.canShareResult && project.canShareResult,
              canProposePlan: current.canProposePlan && project.canProposePlan,
              canAcceptPlan: current.canAcceptPlan && project.canAcceptPlan,
              canCreateCard: current.canCreateCard && canCreateCard,
              codeLimit: codeLimitFor(workspace.member, project) ?? current.codeLimit,
              noResultPickup: current.noResultPickup ?? workspace.noResultPickup, adoptsHere: current.adoptsHere && adoptsHere,
              memberCorrections: current.memberCorrections && !!workspace.resultPickup && !!(workspace.memberCorrections || project.memberCorrections),
              ownerCorrectionPickup: current.ownerCorrectionPickup && workspace.ownerCorrectionPickup === true,
            });
            if (!canManageAsAdmin) { setCanRequestStop(false); setCanApplyPlanning(false); }
          }
          return { workspace, project, canCreateCard, canManageAsAdmin, adoptsHere };
        }).catch(keepOffline),
      ]);
      if (generation !== boardRead.current) return null;
      if (next instanceof Error) throw next;
      if (access instanceof Error) throw access;
      const { workspace, project, canCreateCard, canManageAsAdmin, adoptsHere } = access;
      sessionMember.current = workspace.member.id;
      const wasThere = cardsRead.current.some((card) => card.id === target);
      cardsRead.current = next.cards;
      setBoard(next); setRights({ ...project, canCreateCard, codeLimit: codeLimitFor(workspace.member, project),
        noResultPickup: workspace.noResultPickup, memberCorrections: !!workspace.resultPickup && !!(workspace.memberCorrections || project.memberCorrections),
        ownerCorrectionPickup: workspace.ownerCorrectionPickup === true, adoptsHere });
      setCanRequestStop(canManageAsAdmin);
      setCanApplyPlanning(canManageAsAdmin);
      setOwnMemberId(workspace.member.id); setError('');
      if (target && focusedCard.current === target)
        setUnlisted(next.cards.some(card => card.id === target) ? undefined : wasThere ? 'gone' : 'notOnBoard');
      return { board: next, memberId: workspace.member.id,
        mayRenew: workspace.resultPickup && (workspace.memberCorrections || project.memberCorrections) && !workspace.noResultPickup &&
          project.canStartAgent && project.canShareResult && !project.archived };
    } catch (reason) {
      if (generation !== boardRead.current) return null;
      const message = errorText(reason);
      setError(message);
      // Keep the encrypted draft mounted for transport outages only.
      if (!isTransportOutage(message)) {
        cardsRead.current = [];
        setBoard(null); setRights(null); setCanRequestStop(false); setCanApplyPlanning(false);
        setOwnMemberId(null); selectCard(null); setMembers(null); setQuery('');
        reportRefusal.current?.();
      }
      throw reason;
    } finally { if (generation === boardRead.current) boardPending.current = false; }
  }, [workspaceId, projectId, pinnedReader, selectCard, restart, language]);

  const readDue = useTeamBoardLive({ workspaceId, projectId, reading: boardPending,
    read: () => { void readBoard().catch(() => { /* Displayed by readBoard. */ }); } });
  useEffect(() => {
    const load = () => { void readBoard().catch(() => { /* Displayed by readBoard. */ }); };
    load();
    const timer = setInterval(() => { if (!document.hidden && !boardPending.current && readDue()) load(); }, 3_000);
    return () => { boardRead.current++; clearInterval(timer); };
  }, [readBoard, readDue, reloadToken, focusToken, focusCardId, teamReviewFocus?.cardId, teamReviewFocus?.requestId, teamReviewFocus?.proposal, teamReviewFocus?.token]);

  useEffect(() => {
    if (!ownMemberId) return;
    const onVisibility = () => {
      if (!document.hidden) void readBoard().catch(() => { /* Displayed by readBoard. */ });
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, [ownMemberId, readBoard]);

  const reload = async () => {
    if (!mounted.current || !ownMemberId || ownMemberId !== sessionMember.current) return;
    const boardRequest = readBoard();
    const generation = boardRead.current;
    const [next, showRoster] = await Promise.all([
      boardRequest,
      window.studio.teamProjectMembers({ workspaceId, projectId, expectedMemberId: ownMemberId }).then(
        (value) => () => { setMembers(value); setRosterError(''); },
        (reason: unknown) => () => loseRoster(reason)),
    ]);
    if (!next || generation !== boardRead.current) return;
    showRoster();
  };
  const openCreated = async (cardId: string) => {
    const next = await readBoard(cardId);
    if (!next || next.memberId !== ownMemberId || !next.board.cards.some((card) => card.id === cardId))
      throw new Error(t('newCardMissing'));
    selectCard(cardId);
    setNotice(t('newCardCreated'));
  };
  useEffect(() => {
    publishBoardCardLocation(projectId, selected?.id ?? null);
    return () => publishBoardCardLocation(projectId, null);
  }, [projectId, selected?.id]);
  const workerBusy = Boolean(selected && busyWorkerCards.includes(selected.id));
  const workerError = selected ? workerErrors[selected.id] ?? '' : '';
  const pendingReport = selected ? pendingReports[selected.id] ?? null : null;
  const selectedWorkerActivity = selected && workerActivity[selected.id]?.actorId === ownMemberId &&
    (!selected.memberRun || (selected.memberRun.actorId === ownMemberId &&
      workerActivity[selected.id]?.runId === selected.memberRun.runId))
    ? workerActivity[selected.id] : null;
  const handedOver = previous ?? selected?.lastResult;
  const ownResult = resultsAllowed && visibleMemberRun?.state === 'succeeded' && visibleMemberRun.exitCode === 0 &&
    visibleMemberRun.actorId === ownMemberId && (!requested || requested === visibleMemberRun.id ||
      requested === handedOver?.transferId && handedOver.memberId === ownMemberId && handedOver.runId === visibleMemberRun.id)
    ? visibleMemberRun : null;
  const opensOwnRun = visibleMemberRun?.actorId === ownMemberId && (visibleMemberRun?.state === 'succeeded' || visibleMemberRun?.state === 'failed');
  const cutOff = pendingReport && pendingReport.runId === visibleMemberRun?.id ? pendingReport.interrupted : undefined;
  // The sentence about the closed app says more than the line about the ended run, so only one of them shows.
  const cutFreed = cutOff === 'freed' && !!selected && !selected.memberRun && !selected.runningSince && !selected.completedAt;
  const effectiveAssigneeFilter = effectiveTeamBoardAssigneeFilter(assigneeFilter, ownMemberId,
    members?.map((member) => member.id) ?? null);
  const offline = Boolean(error && isTransportOutage(error));
  const owner = members?.find(member => member.role === 'owner');
  // A workflow can depend on a group without the card itself being a joint contribution.
  // Only a supported server and an eligible own run can replace the owner's local review.
  const ownerTransfers = !!rights?.adoptsHere && !!rights.memberCorrections && !rights.noResultPickup && !board?.repositoryBases;
  const ownerCorrection = ownerTransfers ? ownResult?.ownerCorrection : undefined;
  const memberCorrections = !!rights?.memberCorrections && (!rights.adoptsHere || !!ownerCorrection);
  const correctionBlocker = (): HandoverRights['correctionBlocker'] => {
    if (!memberCorrections) return;
    if (ownerCorrection === 'group' || selected?.coordination) return 'group';
    if (board?.repositoryBases) return 'repository';
    if (ownResult?.readOnly) return 'readOnly';
    if (ownResult?.baseBranch || selected?.base) return 'branch';
  };
  const handover: HandoverRights = { ownerCorrection, owner: rights?.adoptsHere || owner?.id === ownMemberId ? null : owner?.displayName ?? ownText('Owner'),
    mayShare: !!rights?.canShareResult, noPickup: !!rights?.noResultPickup, offline, memberCorrections,
    ownerId: owner?.id, ownerCorrectionPickup: rights?.ownerCorrectionPickup && !rights.adoptsHere,
    earlierCorrection: memberCorrections && !rights?.adoptsHere && ownResult?.earlierCorrection,
    missingReceipt: memberCorrections && board && selected && ownResult && ownMemberId
      ? missingCorrectionReceipt(board, selected, ownMemberId, ownResult.id) : undefined,
    canUseCopy: !!rights?.canStartAgent && !rights.archived, correctionBlocker: correctionBlocker() };
  // An old board or a temporary loss of visibility is not consent to replace a result.
  const verifyRenewal = async (at: string) => {
    if (!selected || !ownResult || !ownMemberId) return false;
    const fresh = await readBoard(selected.id);
    if (!fresh?.mayRenew || fresh.memberId !== ownMemberId || focusedCard.current !== selected.id) return false;
    const card = fresh.board.cards.find(item => item.id === selected.id);
    return !!card && missingCorrectionReceipt(fresh.board, card, ownMemberId, ownResult.id) === at;
  };
  const ownDelivery = ownerTransfers && handedOver?.memberId === ownMemberId;
  const delivery = resultsAllowed && rights?.adoptsHere && !rights.noResultPickup &&
    (handedOver?.memberId !== ownMemberId || ownDelivery) ? handedOver : undefined;
  // Even when a newer base makes the local run stale, an existing receipt identifies its exact review.
  const received = delivery && (requested ? requested === delivery.transferId || requested === delivery.runId
    : delivery.decision === null || !ownResult || (ownDelivery && delivery.runId === ownResult.id) ||
      Date.parse(delivery.receivedAt) > Date.parse(ownResult.updatedAt)) ? delivery : undefined;
  const adoptable = received?.transferId ?? (rights?.adoptsHere && !ownerCorrection ? ownResult?.id : undefined);
  const adoptTarget = useMemo(() => adoptable && selectedId && ownMemberId ? { workspaceId, projectId, cardId: selectedId, expectedMemberId: ownMemberId,
    ...(received ? { transferId: adoptable } : { runId: adoptable }) } : null, [workspaceId, projectId, selectedId, ownMemberId, adoptable, !received]);
  const maker = received ? memberNames[received.memberId] ?? resultText('Ein Mitglied') : null;
  const ownReview = !!received && ownDelivery;
  const ownTransfer = ownReview && !previous ? received : undefined;
  const senderRun = ownTransfer?.runId ?? (!adoptTarget ? ownResult?.id : undefined);
  const adopted = received ? received.decision : ownResult && adoptedRun(ownResult.id) ? 'adopted' : null;
  // The next phase and the next step of a workflow follow the run at once, and a result that was turned down needs another one.
  const startsAfresh = visibleMemberRun?.state === 'succeeded' && !visibleMemberRun.phaseMove && !selected?.workflowStep && adopted !== 'declined';
  /** The team server knows better than this device what became of an own result. */
  const delivered = ownResult && handedOver?.memberId === ownMemberId && handedOver?.runId === ownResult.id ? handedOver : undefined;
  // The changes go away together with the result, for example when another run begins.
  const part = wantedPart === 'changes' && !ownResult && !received ? 'details' : wantedPart;
  // Reconcile an interrupted upload against its receipt before leaving the sender's view.
  const review = adoptTarget && <TeamResultAdoption key={rights?.memberCorrections && received
    ? received.transferId + ':' + (received.decision ?? 'pending') : adoptable} target={adoptTarget} name={ownReview && !received?.outdated ? null : maker}
    declined={adopted === 'declined'} outdated={received?.outdated} active={part === 'changes'}
    offline={offline || Boolean(received?.outdated && (!rights?.memberCorrections || error))}
    onDecided={() => {
      if (!received) rememberAdoptedRun(ownResult!.id, new Date().toISOString());
      if (previous?.outdated) setPreviousResult(current => current && current.result === previous
        ? { ...current, result: { ...previous, decision: 'declined', outdated: undefined } } : current);
      setSentRuns(value => value + 1); void reload().catch(() => undefined);
    }}
    onTakenBack={() => { if (!received) forgetAdoptedRun(ownResult!.id); setSentRuns(value => value + 1); void reload().catch(() => undefined); }} onOpenCard={switchDetail} onOpenTeam={onOpenTeam} />;
  // Without a board there is nothing to search, filter or switch. Only a new attempt remains.
  const refused = Boolean(error && !offline && !board);
  const explained = teamFailure(error, language);
  const refusal = /Team action is not permitted/.test(error) || error === t('denied') ? t('denied')
    : explained === error ? t('unreachable') + error : explained;
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(''), 6_000);
    return () => clearTimeout(timer);
  }, [notice]);
  const lookup = useAgentAvailability(selected && ownMemberId && rights?.canStartAgent && !offline ? agents : [],
    JSON.stringify([workspaceId, projectId, ownMemberId, selected?.id]), true);
  const reads = Boolean(board && selected && readsOnly(board.columns, selected.columnId));
  const cannotRead = reads && Boolean(profile && !canOnlyRead(profile.kind));
  const programBlocked = lookup.blocked(profile) || cannotRead;
  // The task names what Claude Code may do, so its preview follows the choice.
  const [claudeRuns, setClaudeRuns] = useState(false);
  const [studioChoices, countStudioChoice] = useReducer((count: number) => count + 1, 0);
  const agentField = useRef<HTMLSelectElement>(null);
  const stepHintId = selected?.workflowBound && !selected.workflowStep ? 'workflow-step-hint-' + selected.id : undefined;
  const launching = useRef(new Set<string>());
  const target = useCardStartTarget({ language, projectId, cardId: selected?.id, agent: profile, reads, member: true,
    active: !offline && !!ownMemberId && !!rights?.canStartAgent && !rights.archived && !isActive(visibleMemberRun),
    revision: JSON.stringify([ownMemberId, claudeRuns]), disabled: workerBusy || offline, onChange: countStudioChoice,
    onAgent: agents.length > 1 ? () => agentField.current?.focus() : onOpenAgents, onSettings: onOpenProjectSettings });
  const supplementKey = JSON.stringify([ownMemberId, selected?.id, selected?.revision, profile?.id, runModel, runEffort]);
  const openRequests = pendingPlanning.filter(item => item.cardId === selectedId).length;
  const create = useRef<TeamCardCreateHandle>(null);
  const [createReady, setCreateReady] = useState(false);
  const editable = Boolean(board && ownMemberId && rights && !rights.archived && !error);
  const canAskForAgents = rights?.canStartAgent === false && rights.canEditDraft && !offline && !workerBusy &&
    board?.projectPauseState === 'active' && members?.some(member => member.id === ownMemberId &&
      member.projectAccess === 'edit' && member.canEditDraft && member.canStartAgent === false &&
      (member.role === 'developer' || member.role === 'editor'));
  const visibleAreas = editable && ownMemberId && areasForMember(areas, { workspaceId, projectId, memberId: ownMemberId });
  useAreaExpiry(visibleAreas || undefined);
  const reviews = useBoardReviewData(editable && ownMemberId ?
    { projectId, team: { workspaceId, expectedMemberId: ownMemberId } } : null, board?.cards ?? [], language,
    board?.projectPauseState !== 'active', canApplyPlanning && !!rights?.canManageTask, !!rights?.canStartAgent);
  const references = useTeamCardReferences({ workspaceId, projectId, memberId: ownMemberId, language, queueRunning: board?.queueState === 'running',
    canDecide: editable && !offline && canApplyPlanning && !!rights?.canManageTask && rights.canAcceptPlan, onSaved: setFocusNotice });
  // A later failed attempt may point back to the successful contribution. It does
  // not become a result itself. The worker rechecks that original run and its outbox.
  const retry = visibleMemberRun && ['failed', 'cancelled', 'expired'].includes(visibleMemberRun.state) &&
    visibleMemberRun.exitCode === null && !visibleMemberRun.stopRequestedAt && !visibleMemberRun.changedPaths.length
    ? visibleMemberRun.replaySource : undefined;
  const sourceRun = retry?.state === 'succeeded' && retry.exitCode === 0 && retry.changedPaths.length && retry.runId !== visibleMemberRun?.id
    ? retry.runId : ownResult && senderRun === ownResult.id && !ownResult.stopRequestedAt && ownResult.changedPaths?.length && memberCorrections
      ? ownResult.id : undefined;
  const replayKey = selected && ownMemberId && sourceRun && visibleMemberRun?.workspaceId === workspaceId &&
    visibleMemberRun.actorId === ownMemberId && !visibleMemberRun.codeHidden && !visibleMemberRun.readOnly && !visibleMemberRun.baseBranch &&
    resultsAllowed && rights?.memberCorrections && !rights.noResultPickup && rights.canShareResult && rights.canStartAgent && !handover.correctionBlocker &&
    !board?.repositoryBases && board?.projectPauseState === 'active' && !error && !reads && !pendingReport && !selected.completedAt &&
    !selected.memberRun && !selected.runningSince && !selected.workflowStep && !selected.workflowBound && !selected.coordination && !selected.base &&
    !references.ids.has(selected.id) && !target.request.expectedStudioKey && !ownRunError &&
    (!selected.assigneeMemberId || selected.assigneeMemberId === ownMemberId) &&
    JSON.stringify([workspaceId, projectId, ownMemberId, selected.id, selected.revision, visibleMemberRun.id, sourceRun, delivered?.transferId, delivered?.decision, delivered?.outdated]);
  const replayRunId = replayKey && replayKey === replayChoice && part === 'details' ? sourceRun : undefined;
  useLayoutEffect(() => { if (!replayRunId) setReplayChoice(undefined); }, [replayRunId]);
  const compareContribution = replayKey && !workerBusy ? () => {
    setSupplementFor(''); setReplayChoice(replayKey); showStart();
  } : undefined;
  const decidesOrder = canApplyPlanning && !!rights?.canAcceptPlan && !rights.archived;
  /** The one that the manager may ask about before the agent of this member begins. */
  const askedCard = selected && ownMemberId && !references.ids.has(selected.id) ? { id: selected.id, projectId, title: selected.title, team: { workspaceId, expectedMemberId: ownMemberId, expectedRevision: selected.revision } } : undefined;
  const waits = useTeamCardWaits({ workspaceId, projectId, memberId: ownMemberId, board, references: references.ids, names: memberNames,
    offline: !!error, canDecide: decidesOrder, canRenew: ownerTransfers && !!rights?.canStartAgent && !rights.codeLimit, reload });
  const waitCard = (cardId: string | null) => waits?.snapshot.cards.find(item => item.id === cardId);
  const [waitsFor, setWaitsFor] = useState<string | null>(null);
  const waitsTarget = decidesOrder ? waitCard(waitsFor) : undefined;
  useEffect(() => { if (waitsFor && !waitsTarget) setWaitsFor(null); }, [waitsFor, waitsTarget]);
  const openWaits = (cardId: string) => decidesOrder ? () => setWaitsFor(cardId) : undefined;
  const assigneeLabel = effectiveAssigneeFilter === 'all' ? '' : effectiveAssigneeFilter === 'unassigned'
    ? t('unassigned') : effectiveAssigneeFilter === 'member:' + ownMemberId ? t('mine')
    : members?.find(item => 'member:' + item.id === effectiveAssigneeFilter)?.displayName ?? t('responsibility');
  const metadata = useTeamBoardMetadataFilters(board?.cards, language, reviews, {
    active: { field: t('responsibility'), name: assigneeLabel, clear: () => chooseAssigneeFilter('all') },
    control: <label className="remote-team-assignee-filter"><span>{t('responsibility')}</span><select value={effectiveAssigneeFilter} onChange={(event) => chooseAssigneeFilter(event.target.value as TeamBoardAssigneeFilter)} aria-label={t('byOwner')} title={t('personalView')}><option value="all">{t('allCards')}</option>{board && rights && ownMemberId ? <option value={`member:${ownMemberId}`}>{t('mine')}</option> : null}<option value="unassigned">{t('unassigned')}</option>{board && rights && ownMemberId ? members?.filter((member) => member.id !== ownMemberId).map((member) => <option key={member.id} value={`member:${member.id}`}>{member.displayName}</option>) : null}</select></label>,
  }, references.ids);
  const chooseAgent = (agentId: string) => {
    if (!ownMemberId || !rights?.canStartAgent || offline || workerBusy) return;
    if (sharedAgent?.source === 'card') return setRunProfile({ card: agentKey, id: agentId });
    setPreferredAgentId(agentId);
    saveMemberAgentPreference(boardPreferenceStorage(), workspaceId, projectId, ownMemberId, agentId);
  };
  const presence = boardCardPresence(offline ? undefined : teamPresence, ownMemberId);
  const isRunning = (card: CollaborativeTeamBoard['cards'][number]) => board && reportedCardState(card, board.observedAt, offline) === 'running';
  const running = board?.cards.filter(isRunning) ?? [];
  const runLabel = (card: CollaborativeTeamBoard['cards'][number]) => (card.memberRun?.actorName ?? t('host')) + ' · ' + card.title;
  const search = query.trim().toLocaleLowerCase();
  const matches = (value: string | undefined) => value?.toLocaleLowerCase().includes(search);
  const filtered = Boolean(query || metadata.active);
  /** What the column is for says enough. Only an empty board needs a word of its own, and that once. */
  const emptyText = (column: { id: string; purpose?: string | null }) => filtered ? t('noCards') : column.purpose ?? (!board?.cards.length && column.id === board?.columns[0]?.id ? t('empty') : null);
  const matching = board?.cards.filter((card) => reviews.matches(card.id) && metadata.matches(card) && teamBoardAssigneeMatches(card.assigneeMemberId, effectiveAssigneeFilter)
    && (!search || reviews.matchesQuery(card.id, search) || matches(card.title) || card.labels?.some(matches) || (card.assigneeMemberId && matches(memberNames[card.assigneeMemberId]))
      || (isRunning(card) && matches(card.memberRun?.actorName))
      || presence.get(card.id)?.some((person) => matches(person.displayName)))) ?? [];
  const [moving, setMoving] = useState(false);
  const [labelsOpen, setLabelsOpen] = useState(false);
  const boardSize = useBoardSize();
  const canManage = editable && !!rights?.canManageTask, queueRuns = board?.queueState === 'running';
  const showSettings = Boolean(board?.supportsColumnSettings && ownMemberId && canApplyPlanning && rights?.canManageTask && !rights.archived);
  const hasColumnPlan = Boolean(board?.supportsColumnPlan && board.columnOrderRevision && board.columns.length && ownMemberId) &&
    typeof window.studio.applyTeamColumnPlan === 'function';
  const labels = board?.supportsLabels && ownMemberId && !offline && typeof window.studio.changeTeamLabels === 'function' ? board.labels ?? noLabels : null;
  const labelRights = !rights?.canManageTask || rights.archived ? 'none' : canApplyPlanning ? 'all' : 'create';
  const changeLabels = (action: TeamLabelAction) => window.studio.changeTeamLabels({ workspaceId, projectId, expectedMemberId: ownMemberId!, ...action });
  const archiveScope = board?.supportsCardArchive && ownMemberId && rights?.canManageTask && rights.canAcceptPlan &&
    canApplyPlanning && !rights.archived && !offline && typeof window.studio.changeTeamCardArchive === 'function' &&
    typeof window.studio.teamCardArchive === 'function'
    ? { workspaceId, projectId, expectedMemberId: ownMemberId } : null;
  const canArrange = canManage && !queueRuns && !!board?.supportsBoardChanges && typeof window.studio.changeTeamBoard === 'function';
  const positions = useTeamBoardPositions({ workspaceId, projectId, memberId: ownMemberId, language, reload,
    enabled: canArrange });
  const selection = useTeamBoardSelection({
    scopeKey: JSON.stringify([viewPreferenceId, search, effectiveAssigneeFilter, metadata.scopeKey]),
    visibleCards: matching, filtered, columns: board?.columns ?? [], language, busyCardIds: busyWorkerCards,
    enabled: canArrange, busy: moving || positions.busy, onMove: positions.move,
  });
  const { drag, movable, allowed, control, feedback: moveFeedback, onKeyDown, openMove, moveNow, movedId } = useTeamBoardMoves({
    workspaceId, projectId, memberId: ownMemberId, board, language, reload, openCardId: selectedId,
    enabled: canManage && !selection.selecting && !positions.busy && !tableSaving,
    canStart: !!rights?.canStartAgent, busyCardIds: busyWorkerCards, onSending: setMoving,
  });
  // Members with a say use the same menu. It sends their change to the admins instead of applying it.
  const suggests = !!board?.supportsCardArchive && !!rights?.canProposePlan && !canApplyPlanning && !rights.archived && !offline &&
    editable && typeof window.studio.reviewTeamCardArchive === 'function';
  const changeScope = archiveScope ?? (suggests && ownMemberId ? { workspaceId, projectId, expectedMemberId: ownMemberId } : null);
  const hasTrash = !!board?.supportsCardTrash && typeof window.studio.changeTeamCardTrash === 'function' &&
    typeof window.studio.teamCardTrash === 'function' && typeof window.studio.teamCardTrashEffects === 'function';
  const changeLock = (card: CollaborativeTeamBoard['cards'][number]) => !archiveScope ? undefined :
    board?.queueState === 'running' ? localArchiveText[language].queue :
    card.runningSince || card.memberRun || busyWorkerCards.includes(card.id) ? localArchiveText[language].busy :
    selectedId && hasDraft ? cardTrashText[language].dirty : undefined;
  const cardChanges = (card: CollaborativeTeamBoard['cards'][number]) => {
    const { archiveStamp, id: cardId } = card;
    if (!changeScope || !archiveStamp) return {};
    const memberId = changeScope.expectedMemberId;
    return { propose: !archiveScope, locked: changeLock(card),
      archive: () => setQuickArchive({ memberId, cardId }),
      trash: hasTrash ? () => setTrash({ memberId, cardId,
        change: trashSharedCard(changeScope, { ...card, archiveStamp }, !archiveScope) }) : undefined };
  };
  const quickTarget = quickArchive && changeScope?.expectedMemberId === quickArchive.memberId
    ? board?.cards.find(card => card.id === quickArchive.cardId) : null;
  useEffect(() => {
    if (quickArchive && !quickTarget?.archiveStamp) setQuickArchive(null);
  }, [quickTarget, quickArchive]);
  useEffect(() => {
    if (trash && changeScope?.expectedMemberId !== trash.memberId) setTrash(null);
  }, [trash, changeScope?.expectedMemberId]);
  /** A card that left the board closes with it. A suggestion leaves the card open. */
  function cardChanged(cardId: string, message: string) {
    if (!archiveScope && selectedId) setNotice(message);
    else {
      if (focusedCard.current === cardId) selectCard(null);
      setFocusNotice(message);
    }
    void reload().catch(() => undefined);
  }
  const canSwap = (card?: CollaborativeTeamBoard['cards'][number]) => canArrange && !!card &&
    !card.runningSince && !card.memberRun && !busyWorkerCards.includes(card.id) && matching.includes(card);
  useEffect(() => {
    if (!rights?.canAcceptPlan || !canApplyPlanning || offline) {
      setPendingPlanning([]); setPendingPlanningCoverage('loading'); return;
    }
    let active = true;
    let loading = false;
    setPendingPlanningCoverage('loading');
    const load = async () => {
      if (!active || loading) return;
      loading = true;
      try {
        const result = await window.studio.pendingCardPlanningDecisions({ workspaceId, projectId });
        if (active) { setPendingPlanning(result.items); setPendingPlanningCoverage(result.truncated ? 'truncated' : 'complete'); }
      } catch { if (active) { setPendingPlanning([]); setPendingPlanningCoverage('error'); } }
      finally { loading = false; }
    };
    void load();
    const timer = setInterval(() => { if (!document.hidden) void load(); }, 8_000);
    return () => { active = false; clearInterval(timer); };
  }, [workspaceId, projectId, rights?.canAcceptPlan, canApplyPlanning, offline, reloadToken]);
  const refresh = <button className="text-button" type="button" onClick={() => setReloadToken((value) => value + 1)}>{t('refresh')}</button>;
  return <ProjectLabelsContext.Provider value={board?.labels ?? noLabels}><TeamReferences value={references}><BoardReviews model={reviews} cards={board?.cards ?? []} visible={matching} columns={board?.columns ?? []}
    preferenceId={viewPreferenceId} blocked={selection.selecting || positions.busy || moving || tableSaving}>
    <div className="board-page remote-team-board" aria-label={t('sharedBoard')}>
    {board && boardLayout === 'kanban' && !selected && !drag.draggingCardId &&
      <BoardDependencyTrace shared projectId={projectId} cards={board.cards} language={language} onOpenCard={selectCard} />}
    <div className="board-project-masthead"><div className="board-project-identity"><h2>{board?.projectName ?? projectName}</h2>
      <span>{rights?.archived ? t('sharedArchived') : t('sharedProject')}{!refused && ' · '}{board ? <>
        {boardCount(language, 'cards', board.totalCards ?? board.cards.length, board.totalCards === undefined && board.truncated)}
        {' · '}{boardCount(language, 'columns', board.columns.length)}
      </> : !refused && t('connection')}</span>
      {boardSize.statusBar && !offline && running.length > 0 ? <BoardStatusLine words={boardCount(language, 'reported', running.length)} count={running.length}>
        {running.slice(0, 2).map((card, at) => {
          const label = runLabel(card);
          return <button type="button" key={card.id} className={at ? 'board-live-second' : undefined} title={label} onClick={() => selectCard(card.id)}>{label}</button>;
        })}</BoardStatusLine> : null}</div>
      {board && ownMemberId && !error && !rights?.archived && <BoardAgentExchange language={language}
        workspaceId={workspaceId} projectId={projectId} expectedMemberId={ownMemberId} cards={board.cards}
        events={runEventsError ? [] : latestEvents} observedAt={board.observedAt}
        animate={boardLayout === 'kanban' && !selected && !drag.draggingCardId} onOpenCard={selectCard} />}
      {/* The window has its own answer to a silent team server. Taking it away would drop what somebody checked or wrote there. */}
      {board && ownMemberId && !rights?.archived && !rights?.codeLimit && <TeamJointResults workspaceId={workspaceId} projectId={projectId} memberId={ownMemberId}
          board={board} members={members} key={ownMemberId} onCard={selectCard} />}
      <div className="board-header-tools">
        <BoardStatusMenu language={language} unit="reported" runs={boardSize.statusBar || offline ? [] : running.map(card => ({ id: card.id,
          label: runLabel(card), open: () => selectCard(card.id) }))} />
        {prompts}
        <BoardTools language={language} team>
          <button type="button" className="secondary-button" onClick={event => {
            event.currentTarget.closest('details')!.open = false; onTeam();
          }}>{t('rights')}</button>
          {board && ownMemberId && presence.size > 0 && <BoardPresenceJump language={language} key={'presence:' + ownMemberId} board={board}
        presence={presence} members={members} onOpenCard={switchDetail} />}
        </BoardTools>
        {board && <BoardTools language={language} pendingArchive={!!archiveScope && board?.pendingArchiveRequests}
            pendingTrash={!!archiveScope && hasTrash && board?.pendingTrashRequests}>
            {hasColumnPlan && <button type="button" className="secondary-button" aria-haspopup="dialog" onClick={event => {
              event.currentTarget.closest('details')!.open = false;
              setManagedColumn(null);
            }}><Columns3 size={16} aria-hidden />{columnManagerText(language)('title')}</button>}
            {labels && <button type="button" className="secondary-button" aria-haspopup="dialog" onClick={event => {
              event.currentTarget.closest('details')!.open = false;
              setLabelsOpen(true);
            }}><Tag size={16} aria-hidden />{projectLabelText(language)('title')}</button>}
            <BoardSizeButton language={language} />
            {onStarterPack && ownMemberId && !offline && rights?.canCreateCard && !rights.archived && <StarterPackButton menu onOpen={onStarterPack} />}
            {archiveScope && <TeamCardArchive key={'archive:' + archiveScope.expectedMemberId} scope={archiveScope} language={language}
              disabled={!canManage || queueRuns || selection.selecting || positions.busy || moving} pending={board?.pendingArchiveRequests}
              onSaved={() => { void reload().catch(() => undefined); }} />}
            {archiveScope && hasTrash && <CardTrashButton key={'trash:' + archiveScope.expectedMemberId} team language={language}
              source={sharedTrash(archiveScope, item => (item.archived ? t('archive') + ' · ' : '') + item.columnName)}
              pending={board?.pendingTrashRequests} disabled={selection.selecting || positions.busy || moving}
              waiting={canManage && !queueRuns ? undefined : localArchiveText[language].queue}
              onChanged={() => { void reload().catch(() => undefined); }} />}
            {editable && ownMemberId && rights &&
              <ProjectPlanningButton boardMenu limitation={planningLimitation(canApplyPlanning, rights)} scope={{ projectId, team: { workspaceId, expectedMemberId: ownMemberId } }}
                language={language} disabled={selection.selecting || positions.busy || moving || tableSaving} onApplied={reload} />}
          </BoardTools>}
      </div>
      {board && rights && ownMemberId && (rights.canCreateCard || (!offline && rights.canProposePlan && onOpenWhiteboard)) ?
        <TeamCardCreateControl expectedMemberId={ownMemberId} workspaceId={workspaceId} projectId={projectId} board={board}
          ref={create} language={language} offline={offline} onAvailabilityChange={setCreateReady}
          projectName={projectName} canDescribe={rights.canStartAgent} canStart={rights.canStartAgent}
          canCreate={rights.canCreateCard && !rights.archived} canPropose={rights.canProposePlan && !rights.archived}
          onOpenWhiteboard={() => onOpenWhiteboard?.()} onCreated={openCreated} onLabelsChanged={reload} /> : null}
    </div>
    {board && ownMemberId && <TeamFollowNotice key={'follow:' + ownMemberId + projectId} workspaceId={workspaceId}
      projectId={projectId} memberId={ownMemberId} cards={board.cards} onOpenCard={switchDetail} />}
    {!offline && board?.projectPauseState !== 'active' && board ? <p className="remote-team-board-pause" role="status">
      {board.projectPauseState === 'requested'
        ? t('requestedHint')
        : t('pausedHint')}</p> : null}
    {!refused && <div className={`board-filters${boardLayout === 'table' ? ' is-table' : ''}`} role="search" aria-label={t('filters')}>
      <BoardLayoutSwitch language={language} value={boardLayout} onChange={chooseBoardLayout} saving={tableSaving} />
      <label className="board-search"><Search size={16} aria-hidden="true" /><input value={query} onChange={(event) => setQuery(event.currentTarget.value)} placeholder={t('peopleSearch')} aria-label={t('search')} title={t('peopleHint')} /></label>
      {boardLayout === 'table' ? <div className="board-group-switch" role="group" aria-label={t('group')}><button type="button" aria-pressed={groupBy === 'area'} onClick={() => chooseGrouping('area')}>{t('area')}</button><button type="button" aria-pressed={groupBy === 'stage'} onClick={() => chooseGrouping('stage')}>{t('stage')}</button></div> : null}
      {boardLayout === 'table' ? <label className="board-table-sort"><span>{t('sort')}</span><select value={tableSort} onChange={(event) => chooseTableSort(event.target.value as BoardTableSort)} aria-label={t('sortTeam')} title={t('sortHint')}><option value="board">{t('boardOrder')}</option><option value="due">{t('dueSoon')}</option></select></label> : null}
      <FilterBar active={filtered && <ActiveFilters language={language} count={matching.length} active={metadata.activeFilters}
        reset={() => { setQuery(''); for (const filter of metadata.activeFilters) filter.clear(); }} />}>{metadata.controls}<ReviewToggle /></FilterBar>
      {board && ownMemberId && <TeamManagerAttention members={members} canManage={!!rights?.canCreateCard}
        onWorkAreas={editable ? setAreas : undefined} areaRefresh={areaRefresh}
        roleRevision={members?.find(member => member.id === ownMemberId)?.roleRevision} key={ownMemberId + projectId} workspaceId={workspaceId}
        projectId={projectId} memberId={ownMemberId} board={board} offline={offline} onOpenCard={switchDetail} />}
      {selection.toggle}
      <button className="text-button board-refresh" type="button" title={t('refresh')} onClick={() => setReloadToken((value) => value + 1)}><RefreshCw size={16} aria-hidden="true" /><span className="sr-only">{t('refresh')}</span></button></div>}
    {error ? <p className="inline-error remote-team-board-error" role="alert">{offline
      ? <OfflineHelp language={language} key={ownMemberId} workspaceId={workspaceId} memberId={ownMemberId} reason={error} showsEarlier={Boolean(board)} />
      : refusal}</p> : null}
    {refused && <div className="remote-team-board-refused">{teamAccessDenied(error) && <JoinAgain />}{refresh}</div>}
    {control}
    {managedColumn !== undefined && hasColumnPlan && board && ownMemberId && <ColumnManager team key={'columns:' + ownMemberId + projectId} language={language}
      source={projectName} queue={board.queueState ?? 'off'} revision={board.columnOrderRevision!} focusId={managedColumn ?? undefined}
      locked={!showSettings ? 'readOnly' : editable ? undefined : 'offline'}
      columns={board.columns.map(column => ({ ...column, cards: board.cards.filter(card => card.columnId === column.id).length }))}
      save={async columns => {
        try {
          await window.studio.applyTeamColumnPlan({ workspaceId, projectId, expectedMemberId: ownMemberId, expectedOrder: board.columnOrderRevision!, columns });
        } finally { await reload(); }
      }}
      details={board.supportsPhaseRules && typeof window.studio.setTeamPhaseRules === 'function' ? columnId => <TeamPhaseRulesSettings language={language}
        scope={{ workspaceId, projectId, expectedMemberId: ownMemberId }} columns={board.columns} cards={board.cards} column={board.columns.find(column => column.id === columnId)!}
        teamAgents={Boolean(board.teamColumnAgents)} canEdit={showSettings && editable} reload={reload} /> : undefined}
      onClose={() => setManagedColumn(undefined)} returnTo={() => columnSettingsButton(managedColumn)} />}
    {labelsOpen && board?.labels && ownMemberId && <ProjectLabelManager key={'labels:' + ownMemberId + projectId} place="team" labels={board.labels} rights={labelRights}
      project={board.projectName} language={language}
      save={async ({ id, name, color, revision }) => { try { await changeLabels({ action: 'save', id, name, color, revision }); } finally { await reload(); } }}
      remove={async ({ id, revision, cards }) => { try { await changeLabels({ action: 'delete', id, revision, cards }); } finally { await reload(); } }}
      onClose={() => setLabelsOpen(false)} returnTo={() => columnSettingsButton()} />}
    <ReviewRail />
    {selection.toolbar}
    {waits && <CardReleaseStrip key={'waits:' + ownMemberId} language={language} {...waits} onOpenCard={switchDetail} />}
    {board && !error && selectedId && !selected && !previous && <p className="inline-note" role="status">{t('loadingCard')}</p>}
    {!board && !error ? <p className="content-message" role="status">{t('loadingBoard')}</p> : null}
    {board ? <>{boardLayout === 'table' ? <TeamPlannerTableView checkbox={selection.checkbox} board={{ ...board, cards: matching }} allCards={board.cards} waits={waits?.snapshot} members={members} presence={presence} groupBy={groupBy} sortBy={tableSort} language={language}
      key={ownMemberId} registerLeaveGuard={guardTable}
      actions={(changeScope || canManage) && !selection.selecting && !positions.busy && !moving && !tableSaving ? card => <span className="team-table-card-actions">
        <TeamCardActions card={card} language={language} move={movable(card) ? () => openMove(card) : undefined} waits={openWaits(card.id)} {...cardChanges(card)} />
      </span> : undefined}
      edit={board.supportsTableEdits && ownMemberId && rights?.canManageTask && !rights.archived ? {
        workspaceId, projectId, expectedMemberId: ownMemberId, canPlan: canApplyPlanning, reload,
        locked: offline || selection.selecting || positions.busy || moving || board.queueState === 'running',
      } : undefined}
      canPropose={Boolean(rights?.canProposePlan && !(rights.canAcceptPlan && canApplyPlanning) && !offline)}
      canReview={Boolean(rights?.canAcceptPlan && canApplyPlanning && !offline)}
      pendingRequests={rights?.canAcceptPlan && canApplyPlanning && !offline ? pendingPlanning : []}
      reviewCoverage={pendingPlanningCoverage}
      onOpenProposal={(cardId) => { selectCard(cardId); setProposalFocusCardId(cardId); }}
      onReviewRequest={(cardId, requestId) => { selectCard(cardId); setReviewFocus({ cardId, requestId, proposal: true }); }}
      onOpenCard={selectCard} /> : <ColumnOrder columns={board.columns} language={language} revision={board.columnOrderRevision}
        scope={JSON.stringify([workspaceId, projectId, ownMemberId])}
        enabled={canManage && !queueRuns && canApplyPlanning && !!ownMemberId && !offline && !moving && !selection.selecting &&
          !positions.busy && !drag.draggingCardId && !hasDraft && !tableSaving && typeof window.studio.reorderTeamColumn === 'function'}
        move={async ({ id, targetColumnId, expectedOrder }) => {
          if (!ownMemberId) return false;
          const receipt = await window.studio.reorderTeamColumn({ workspaceId, projectId, expectedMemberId: ownMemberId,
            columnId: id, targetColumnId, expectedOrder });
          await reload();
          return receipt.columnId === id && receipt.targetColumnId === targetColumnId && receipt.columnOrderRevision !== expectedOrder;
        }}>
      <BoardScroll language={language} scrollRef={drag.boardScroll} columnsLabel={t('sharedColumns')}>{board.columns.map((column) => {
      const cards = matching.filter((card) => card.columnId === column.id);
      const full = board.cards.filter(card => card.columnId === column.id);
      const showCreate = editable && rights?.canCreateCard && !column.startsAgent;
      const addHere = () => create.current?.openInColumn(column.id);
      const columnAgent = column.startsAgent ? 'automatic' : column.agent && 'manual';
      const isTarget = drag.dropTargetColumnId === column.id && allowed(column.id);
      return <ColumnFrame column={column} language={language} dropTarget={isTarget} dragging={!!drag.draggingCardId}
        empty={!full.length && !board.truncated} keepOpen={managedColumn === column.id || (!board.cards.length && column === board.columns[0])} data-column-id={column.id} data-board-count={cards.length || undefined} data-tint={column.tint ?? 'default'}
        data-run-mode={columnAgent === 'manual' ? 'manual-agent' : columnAgent ?? 'manual'} key={column.id} aria-label={t('columnTitle', column.name)}
        onDragOver={event => {
          if (!drag.allowDrop(column.id) || !event.dataTransfer.types.includes('text/card-id')) return;
          event.preventDefault();
          event.dataTransfer.dropEffect = 'move';
        }} onDrop={event => void drag.onDrop(event, column.id)}>
        <header className="column-header"><div className="column-heading"><div className="column-title"><ColumnGrip column={column} /><ColumnIndicator symbol={column.symbol} agent={columnAgent} label={columnAgent ? t(columnAgent === 'automatic' ? 'auto' : 'onDemand') : board.supportsCardAgents ? t('noColumnAgent') : undefined} /><h3 title={column.purpose}>{column.name}</h3><PhaseMark team language={language} rules={column.rules} /><span className="count-pill">{cards.length}</span></div></div>
          {(showSettings || showCreate) && <div className="column-header-actions">
            {showSettings && ownMemberId && (hasColumnPlan ? <button className="column-settings-trigger" type="button" aria-label={t('configure', column.name)}
              aria-haspopup="dialog" aria-expanded={managedColumn === column.id} title={t('configureColumn')} onClick={() => setManagedColumn(column.id)}>
              <Pencil size={16} aria-hidden="true" /></button> : <TeamColumnSettings language={language} column={column} offline={!editable}
              queueOff={board.queueState === 'off'} scope={{ workspaceId, projectId, expectedMemberId: ownMemberId }} reload={reload} />)}
            {showCreate && <button type="button" className="column-header-add" aria-label={t('newCardIn', column.name)}
              title={t('newCardIn', column.name)} disabled={!createReady} onClick={addHere}><Plus size={16} aria-hidden /></button>}
          </div>}
        </header>
        <div className="column-body"><ColumnCards cards={cards} show={[selectedId, movedId, ...positions.movedIds]} language={language}>{card => {
          const report = reportedCardState(card, board.observedAt, offline);
          const people = presence.get(card.id);
          const shown = waitCard(card.id);
          const describedBy = [card.labels?.length ? 'team-labels-' + card.id : null,
            references.ids.has(card.id) ? teamReferenceId(card.id) : null,
            shown && shownWaitStage(waits!.snapshot, shown) ? 'board-card-waits-' + card.id : null,
            card.assigneeMemberId ? `team-card-assignee-${card.id}` : null,
            card.coordination?.openQuestions ? `team-question-${card.id}` : null,
            news[card.id] ? cardNewsId(card.id) : null,
            people?.length ? `team-card-presence-${card.id}` : null].filter(Boolean).join(' ');
          const canMove = movable(card);
          const index = full.indexOf(card);
          const previous = full[index - 1], next = full[index + 1];
          const canReorder = canSwap(card);
          return <ReviewTarget card={card} key={card.id}>{review => <div {...review.target} className={`board-card-wrap${drag.draggingCardId === card.id ? ' is-drag-origin' : ''}`} data-card-id={card.id}>
            {selection.checkbox(card)}
            <ReferenceFace scope={references.ids.has(card.id) ? viewPreferenceId : null} storage={boardPreferenceStorage}
              card={card} language={language} reviewing={!!review.check}>{folded =>
            <button type="button" id={`board-card-${card.id}`} className={`task-card${report === 'running' ? ' is-running' : ''}`}
              draggable={canMove} aria-keyshortcuts={canMove ? ariaShortcut('moveCard') : undefined} onKeyDown={e => onKeyDown(e, card)}
              onDragStart={e => drag.beginCardDrag(e, card)} onDragEnd={drag.finishCardDrag}
              onPointerDown={e => drag.beginTouchCardDrag(e, card)} onPointerMove={e => drag.moveTouchCardDrag(e, card)}
              onPointerUp={e => void drag.endTouchCardDrag(e, card)} onPointerCancel={e => drag.cancelTouchCardDrag(e, card)}
              onLostPointerCapture={e => drag.cancelTouchCardDrag(e, card)}
              data-priority={card.priority} data-run-state={report} aria-label={t('openCard', card.title, column.name)}
              data-folded={folded || undefined} aria-describedby={folded ? teamReferenceId(card.id) : describedBy || undefined} aria-pressed={selectedId === card.id} onClick={() => { if (drag.cardClickAllowed(card.id)) selectCard(card.id); }} {...review.button}>
              {review.check}
              <TeamReferenceMark cardId={card.id} />
              {folded ? <strong title={shownText(language, card.title)}>{shownText(language, card.title)}</strong> : <>
              {shown && <CardWaitsLine language={language} snapshot={waits!.snapshot} card={shown} />}
              <SharedCardSummary language={language} card={card} ended={lastRuns.get(card.id)} members={members} memberId={ownMemberId} observedAt={board.observedAt} people={people} offline={offline} />
              </>}
            </button>}</ReferenceFace>
            <ReviewMarks id={card.id} />
            {editable && !selection.selecting && !moving && !positions.busy &&
              <TeamCardActions key={JSON.stringify([card.revision, previous?.id, next?.id])}
                card={card} language={language} move={canMove ? () => openMove(card) : undefined}
                waits={openWaits(card.id)} {...cardChanges(card)}
                previous={canReorder && canSwap(previous) ? previous : undefined}
                next={canReorder && canSwap(next) ? next : undefined}
                reorder={(other, direction) => void positions.reorder(card, other, direction, column.name)} />}
          </div>}</ReviewTarget>;
        }}</ColumnCards>{firstPlan && !filtered && !board.cards.length && column === board.columns[0] && ownMemberId && !offline && rights?.canEditDraft && !rights.archived
            ? <PlanFromBoard language={language} team discuss={firstPlan.discuss}
              openDraft={planningLimitation(canApplyPlanning, rights) ? undefined : firstPlan.openDraft} />
            : cards.length === 0 && emptyText(column) ? <p className="empty-column">{emptyText(column)}</p> : null}
          {onStarterPack && !filtered && !board.cards.length && column === board.columns[0] && ownMemberId && !offline && rights?.canCreateCard && <StarterPackButton onOpen={onStarterPack} />}</div>
        {showCreate && <footer className="column-footer">
          <button type="button" className="column-add-task" aria-label={t('addCardIn', column.name)}
            disabled={!createReady} onClick={addHere}><Plus size={17} aria-hidden /> {t('addTaskFooter')}</button>
        </footer>}
      </ColumnFrame>;
    })}</BoardScroll><BoardGlide cards={board.cards} {...drag.glide} /></ColumnOrder>}
      <BoardViewGlide layout={boardLayout} view={JSON.stringify([search, metadata.activeFilters.map(item => item.name), groupBy, tableSort])} />
      <TeamMemberActivityDock cards={board.cards} recentMemberRuns={board.recentMemberRuns} events={latestEvents}
      eventsError={runEventsError} observedAt={board.observedAt} ownMemberId={ownMemberId} offline={offline}
      localActivity={workerActivity} onOpenCard={selectCard} />
      {board.truncated ? <p className="remote-team-board-limit">{board.totalCards === undefined
        ? t('partialBoardOld', board.cards.length) : t('partialBoard', board.cards.length, board.totalCards)}</p> : null}</> : null}
    {changeScope && board && quickTarget?.archiveStamp &&
      <QuickTeamArchive scope={changeScope} language={language} disabled={!!changeLock(quickTarget)} propose={!archiveScope}
        card={{ ...quickTarget, archiveStamp: quickTarget.archiveStamp,
          columnName: board.columns.find(column => column.id === quickTarget.columnId)?.name ?? '—' }}
        close={() => setQuickArchive(null)} onSaved={() => {
          setQuickArchive(null);
          cardChanged(quickTarget.id, archiveScope ? t('archivedOne') : archiveLabels(language)('sent'));
        }} />}
    {waits && waitsTarget && <CardWaitsDialog key={'waits:' + waitsTarget.id} language={language} {...waits} card={waitsTarget} onClose={() => setWaitsFor(null)}
      returnTo={() => [...document.querySelectorAll<HTMLElement>('.card-quick-trigger')].find(item => item.closest<HTMLElement>('[data-card-id]')?.dataset.cardId === waitsTarget.id) ?? null} />}
    {trash && <TrashChangeDialog team change={trash.change} language={language}
      close={stale => { setTrash(null); if (stale) void reload().catch(() => undefined); }}
      done={() => { setTrash(null); cardChanged(trash.cardId, trashDone(trash.change.intent, language)); }} />}
    {selected && rights && board ? <TypedText.Provider value={countTyped}><dialog ref={detail} className="remote-team-card-backdrop" role="dialog"
      aria-modal={besideChat ? undefined : true} aria-label={t('cardTitle', shownText(language, selected.title))}
      onCancel={event => { if (event.target === event.currentTarget) { event.preventDefault(); closeDetails(); } }}
      onMouseDown={(event) => { if (event.target === event.currentTarget) closeDetails(); }}>
      {preview.pane}
      <aside className="remote-team-card-detail">
      <header><div>
        {onReturnToWorkflow && workflowCard === selected.id && selected.workflowBound && !offline &&
          ownMemberId && pinnedReader === ownMemberId && <button type="button" className="text-button return-to-workflow"
            onClick={() => onReturnToWorkflow(selected.id)}>{detailText('backToWorkflow')}</button>}
        <small>{t('sharedId')}{teamCardNumbers(board.cards).get(selected.id)?.slice(1)}{!matching.includes(selected) && t('outside')} · {board.columns.find(column => column.id === selected.columnId)?.name}
        {selected.assigneeMemberId && memberNames[selected.assigneeMemberId] && <> · <bdi>{memberNames[selected.assigneeMemberId]}</bdi></>}</small><h3 ref={detailTitle} tabIndex={-1}>{shownText(language, selected.title)}</h3>
        <div className="remote-card-headline">{preview.tools}
          <OpenCardPeople language={language} people={presence.get(selected.id)} members={members} /></div>
      </div><span className="remote-card-head-actions">
        {!moving && !positions.busy && !selection.selecting && <TeamCardActions key={'actions:' + selected.id} card={selected} language={language}
          move={movable(selected) ? () => openMove(selected) : undefined} {...cardChanges(selected)} />}
        <button className="icon-button" type="button" onClick={closeDetails} aria-label={t('closeCard')}><X size={18} aria-hidden /></button></span></header>
      <TeamReferenceNotice cardId={selected.id} revision={selected.revision} />
      {unavailableLink && <p className="inline-note" role="status">{resultText('Dieses Ergebnis ist nicht mehr verfügbar.')}
        {resultsAllowed && <button type="button" className="text-button" onClick={() => setReviewFocus(null)}>
          {resultText('Aktuelle Karte anzeigen')}</button>}</p>}
      {(ownResult || received) && !selected.memberRun && !selected.runningSince && (!selected.completedAt || received?.decision === null || delivered?.outdated)
        ? adoptTarget ? <TeamResultNotice key={adoptable} name={maker} ownCorrection={ownReview} decision={adopted} outdated={received?.outdated} open={part === 'changes'} onOpen={() => choosePart('changes')} />
          : <OwnResultNotice key={ownResult!.id} runId={ownResult!.id} rights={handover} received={delivered} open={part === 'changes'} onOpen={() => choosePart('changes')} />
        : !offline && !cutFreed && <OpenCardActivity language={language} key={`activity:${selected.id}`} card={selected} ended={lastRuns.get(selected.id)} observedAt={board.observedAt}
          members={members} memberId={ownMemberId} onOpenRun={showExecution} />}
      {cutFreed && <div className="remote-open-card-activity"><div className="remote-open-card-run">
        <span role="status">{t('cutFreed')}</span>
        {rights.canStartAgent && !offline && <button type="button" className="text-button" onClick={showExecution}>{detailText('toExecution')}</button>}
      </div></div>}
      <ViewBoundary place="card" about={selected.id}><CardTabs key={selected.id} label={detailText('tabs')} more={detailText('more')} selected={part} onSelect={choosePart} tabs={[
        { id: 'details', label: detailText('details'), icon: AlignLeft, content: <>
          {!selected.completedAt && <TeamPhaseNotice key={'phase:' + selected.id} language={language} columns={board.columns} card={selected} reference={references.ids.has(selected.id)}
            approve={movable(selected) ? to => moveNow(selected, to) : undefined} reachable={allowed}
            start={rights.canStartAgent && !offline ? showStart : undefined} />}
          {ownResult && <CardPictures key={'pictures:' + ownResult.id} scope={{ projectId, team: { workspaceId, memberId: ownResult.actorId } }} cardId={selected.id} runId={ownResult.id} language={language} />}
          {ownMemberId && <TeamCardDescription key={ownMemberId} scope={{ workspaceId, projectId, expectedMemberId: ownMemberId, cardId: selected.id }}
            revision={selected.revision} language={language} readable={!rights.archived} offline={offline} mayStart={rights.canStartAgent}
            mayAccept={rights.canAcceptPlan && canApplyPlanning}
            reviewable={!offline && !!board.supportsDescriptionReview && typeof window.studio.teamCardDescription === 'function'}
            cardTitle={selected.title} canEdit={rights.canEditDraft} projectMembers={members} onPending={setDraftPending}
            onAccepted={() => { setNotice(detailText('accepted')); void reload().catch(() => undefined); }}
            onCardChanged={() => void reload().catch((reason: unknown) => setError(errorText(reason)))} />}
          {rights.canStartAgent && !rights.archived && !offline && !references.ids.has(selected.id) && !selected.completedAt &&
            !selected.runningSince && !selected.memberRun && !visibleMemberRun && !workerBusy && selected.phase?.wait !== 'start' &&
            <div className="card-overview-step"><button type="button" className="secondary-button" onClick={showStart}>{targetText('Start vorbereiten')}</button></div>}
          <CardFeedback cardId={selected.id} workspaceId={workspaceId} />
          {ownMemberId && !selected.completedAt && !rights.archived && <CardStyle projectId={projectId} team={{ workspaceId, expectedMemberId: ownMemberId }} cardId={selected.id}
            mayChange={(rights.canStartAgent || rights.canManageTask) && !offline} />}
          {ownMemberId && !selected.completedAt && !rights.archived && <CardCreations projectId={projectId} team={{ workspaceId, expectedMemberId: ownMemberId }} cardId={selected.id} title={selected.title}
            onCreate={aimCreation} onShow={id => showCreation(projectId, id)} onBuild={rights.canStartAgent && !offline ? showStart : undefined} />}
          {ownMemberId && !selected.completedAt && !rights.archived && rights.canStartAgent && <CardBlocks projectId={projectId} team={{ workspaceId, expectedMemberId: ownMemberId }} cardId={selected.id}
            title={selected.title} revision={selected.revision} offline={offline} />}
          {!selected.reviewSource && selected.nextStep && <div className="remote-card-next">
            <h4>{detailCopy(language)('next')}</h4><bdi>{shownText(language, selected.nextStep)}</bdi>
          </div>}
          <div className="team-card-fields">
            {ownMemberId && <TeamCardAssigneeControl key={`assignee:${ownMemberId}:${selected.id}`} workspaceId={workspaceId} projectId={projectId}
              expectedMemberId={ownMemberId} card={selected} members={members} rosterError={offline || members ? '' : rosterError}
              canManageTask={rights.canManageTask && !offline} onReload={reload} />}
            {ownMemberId && rights.canManageTask && !offline ? <><TeamCardPriorityControl key={`priority:${selected.id}`} workspaceId={workspaceId} projectId={projectId} expectedMemberId={ownMemberId ?? undefined} card={selected} onReload={reload} onSaved={() => setNotice(t('savedPriority'))} />
              <TeamCardColumnControl expectedMemberId={ownMemberId} canStartAgent={!!rights.canStartAgent}
                disabled={!canManage || !!selected.runningSince || !!selected.memberRun || workerBusy || moving || positions.busy}
                key={`column:${selected.id}`} workspaceId={workspaceId} projectId={projectId} card={selected} columns={board.columns.filter(column => column.id === selected.columnId || rights.canStartAgent || !queueTakesFrom(board.queueState, column))} onReload={reload} onSaved={(state) => setNotice(state === 'started' ? t('columnStarted') : state ? t('columnCheck') : t('columnSaved'))} /></> : selected.priority !== 'none' && <dl className="team-card-fact">
              <dt>{t('priority')}</dt><dd>{t(selected.priority)}</dd></dl>}
          </div>
          {labels && labelRights !== 'none' ? <TeamCardLabels key={'labels:' + selected.id} card={selected} catalog={labels} language={language} change={changeLabels} reload={reload} />
            : !!selected.labels?.length && <div className="team-card-labels"><BoardCardLabels labels={selected.labels} expanded /></div>}
          {selected.reviewSource && <ReviewTaskSource source={selected.reviewSource} board={board}
            nextStep={selected.nextStep} openCard={offline ? undefined : switchDetail} />}
          {waits && <CardWaitsField key={'waits:' + selected.id} language={language} {...waits} card={waitCard(selected.id)!} onOpenCard={offline ? undefined : switchDetail} />}
          <section className="remote-card-execution" aria-labelledby={'execution-' + selected.id}>
            <h4 id={'execution-' + selected.id} ref={executionTitle} tabIndex={-1}>{rights.canStartAgent && !visibleMemberRun ? t('runHere') : detailText('execution')}</h4>
            {visibleMemberRun ? <TeamMemberRunSummary run={visibleMemberRun} actorName={memberNames[visibleMemberRun.actorId] ?? selected.memberRun?.actorName} collisionAssessment={collisionAssessment}
              cardTitle={(id) => { const card = board.cards.find((item) => item.id === id); return card && shownText(language, card.title); }} /> : null}
            {visibleMemberRun ? <TeamMemberStopControl key={`${selected.id}:${visibleMemberRun.id}`} run={visibleMemberRun} canRequest={canRequestStop && !offline}
              requestStop={(runId, mutationId) => window.studio.requestTeamMemberRunStop({ workspaceId, projectId, runId, mutationId })}
              onRequested={(nextRun) => { setMemberRun((current) => current?.id === nextRun.id && current.cardId === selected.id ? nextRun : current);
                void reload().catch((reason: unknown) => setError(errorText(reason))); }} /> : null}
            {rights.canStartAgent && ownMemberId && !offline && agentList && !isActive(visibleMemberRun) && <TeamRunHandoff key={`handoff:${ownMemberId}:${selected.id}`}
              open={startsAfresh || runJump?.card === selected.id} scope={{ workspaceId, projectId, expectedMemberId: ownMemberId }} cardId={selected.id} cardRevision={selected.revision} revision={`${visibleMemberRun?.id}:${visibleMemberRun?.state}:${selected.runningSince}`}
              canDelete={(runId) => canRequestStop || (runId === visibleMemberRun?.id && visibleMemberRun.actorId === ownMemberId)} />}
            {cutOff ? cutOff !== 'freed' && <p className="inline-note" role="status">{t(cutOff === 'waiting' ? 'cutWaiting' : visibleMemberRun?.stopRequestedAt ? 'cutStopping' : 'cutWorking')}</p>
              : pendingReport?.state ? <p className="inline-note" role="status">{pendingReport.state === 'succeeded' ? t('localEnd') : t('localFailed')} {t('pendingReport', pendingReport.runId.slice(0, 8))}</p> : null}
            {ownMemberId && !rights.archived && canApplyPlanning && rights.canStartAgent && rights.canManageTask && rights.canAcceptPlan &&
              <DirectRunSupplement scope={{ workspaceId, projectId, memberId: ownMemberId }} card={selected} board={board}
                disabled={moving || titleEditing || planningEditing || teamEditing} offline={offline}
                onEditing={setSupplementEditing} onSent={() => void reload().catch(() => undefined)} />}
            {ownMemberId && <TeamRunSupplement workspaceId={workspaceId} projectId={projectId} expectedMemberId={ownMemberId}
              cardId={selected.id} link={selected.supplement} offline={offline} onChanged={() => void reload()} />}
            {reads && selected.coordination && rights.canStartAgent && <p className="field-help">{phaseRulesCopy(language, true)('noFollow')}</p>}
            {selected.coordination && ownMemberId && <TeamRepairControl workspaceId={workspaceId} projectId={projectId}
              memberId={ownMemberId} cardId={selected.id} groupId={selected.coordination.id} profile={profile}
              hasCheckout={Boolean(checkoutPath)} offline={offline} disabled={reads || board.projectPauseState !== 'active'}
              onOpenCard={switchDetail} />}
            {canAskForAgents &&
              <AskForAgents scope={{ workspaceId, projectId }} memberId={ownMemberId!} ownerName={members?.find(member => member.role === 'owner')?.displayName}
                request={members?.find(member => member.id === ownMemberId)?.agentRequest} />}
            {!rights.canStartAgent && canRequestStop && ownMemberId && selected.coordination &&
              selected.runGate?.dependencies.length === 1 && <TeamFollowStart
                key={`follow:${ownMemberId}:${selected.id}`} workspaceId={workspaceId} projectId={projectId} memberId={ownMemberId}
                card={selected} cards={board.cards} offline={offline} canStartAgent={false} hasCheckout={false}
                paused={board.projectPauseState !== 'active'} modelOverride="" />}
            {!rights.canStartAgent && !canAskForAgents && !rights.archived && !offline && !selected.completedAt && !selected.memberRun && !selected.runningSince &&
              <p className="field-help">{targetText('Auf dieser Karte darfst du keinen Agenten starten. Bitte frag die Projektleitung.')}</p>}
            {rights.canStartAgent ? <section className="remote-member-worker" aria-label={t('ownAgent')}>
              <TeamStartArea key={'start:' + selected.id} working={workerBusy || isActive(visibleMemberRun)} folded={startsAfresh} asked={runJump?.card === selected.id && runJump.start ? runJump : cameToStart?.card === selected.id ? cameToStart : null}
                settled={askedCard && <SettledQuestions card={askedCard} revision={`${visibleMemberRun?.id}:${visibleMemberRun?.state}`} language={language} />} run={<>
                {(workerBusy || opensOwnRun) && <div className="remote-member-worker-actions">
                  {workerBusy && <button type="button" className="secondary-button" onClick={() => void window.studio.stopTeamMemberAgent({ workspaceId, projectId, cardId: selected.id })}>{t('stop')}</button>}
                  {opensOwnRun && <button type="button" className="text-button" onClick={async () => {
                    try {
                      const path = await window.studio.openTeamMemberWorktree({ workspaceId, projectId, cardId: selected.id, runId: visibleMemberRun!.id });
                      if (!path) setWorkerErrors((current) => ({ ...current, [selected.id]: t('missingTree') }));
                    } catch (reason) { setWorkerErrors((current) => ({ ...current, [selected.id]: memberRunReport(language, failureText(reason)) })); }
                  }}>{t('openWorktree')}</button>}</div>}
                {ownMemberId && visibleMemberRun && visibleMemberRun.actorId === ownMemberId && !offline &&
                  typeof window.studio.localTeamUsage === 'function' && <LocalTeamUsage key={visibleMemberRun.id}
                    workspaceId={workspaceId} projectId={projectId} expectedMemberId={ownMemberId}
                    cardId={selected.id} runId={visibleMemberRun.id} refreshKey={visibleMemberRun.state} />}
                {selectedWorkerActivity?.state ? <p className="inline-note" role="status">{memberRunReport(language, selectedWorkerActivity.state)}</p> : null}
                {selectedWorkerActivity?.output ? <pre className="remote-member-worker-output" aria-label={t('localOutput')}>{selectedWorkerActivity.output}</pre> : null}</>}>
              {visibleAreas && <AreaStartNotice data={visibleAreas} board={board} card={selected} language={language} />}
              {visibleMemberRun && !startsAfresh && <div className="remote-member-worker-heading"><strong>{t('runHere')}</strong></div>}
              <TeamAgentSetupPanel key={`${workspaceId}:${projectId}:${ownMemberId}`} workspaceId={workspaceId} memberId={ownMemberId ?? undefined}
                projectId={projectId} compact disabled={offline || workerBusy} onCheckoutChange={setCheckoutPath} onOpenTeam={onOpenTeam} />
              {retry && compareContribution && !replayRunId && <button type="button" className="secondary-button" onClick={compareContribution}>
                {replayText.text(language, 'Vorherigen Beitrag erneut vergleichen')}</button>}
              {stepHintId && <p className="field-help" role="status" id={stepHintId}>{detailText('runWithoutStep')}</p>}
              {agentList === null ? <p className="inline-note" role="status">{t('checkingAgents')}</p>
                : agentList === 'error' ? <p className="inline-error" role="alert">{t('agentsError')}{' '}
                  <button type="button" className="text-button" onClick={() => setReloadToken((current) => current + 1)}>{t('recheck')}</button></p>
                : !agents.length ? <p className="inline-note" role="status">{t('noProfiles')}{' '}
                  {onOpenAgents && <button className="text-button" type="button" onClick={onOpenAgents}>{targetText('Agent einrichten')}</button>}</p>
                : <label className="remote-member-worker-agent">{t('localAgent')}<select ref={agentField} aria-describedby={stepHintId} value={selectedAgentId} disabled={workerBusy || offline} onChange={(event) => {
                const agentId = event.currentTarget.value;
                if (agents.some((agent) => agent.id === agentId)) chooseAgent(agentId);
              }}>
                {!profile && <option value="" disabled>{t('pickAgent')}</option>}
                {agents.map((agent) => <option key={agent.id} value={agent.id}>{lookup.label(agent)}</option>)}</select>
                {profile ? <AgentIdentity agent={profile} /> : preferredAgentId && sharedAgent?.source !== 'card' &&
                  <small role="status">{t('missingProfile')}</small>}</label>}
              {!offline && <AgentAvailability key={profile?.id} agent={profile} lookup={lookup} team disabled={workerBusy} />}
              {ownMemberId && Array.isArray(agentList) && <MemberAgentProfile key={ownMemberId + '/' + selected.id}
                disabled={workerBusy || offline} onSaved={saved => {
                  setAgentList(current => Array.isArray(current) ? [...current, saved] : current);
                  chooseAgent(saved.id);
                }} />}
              {start.missing && <p className="field-help" role="status">{cardAgentCopy(language)('setUpHere', { agent: agentKindName(start.missing, language) })}</p>}
              {start.several && <p className="field-help" role="status">{cardAgentCopy(language)('several', { agent: teamAgentName(language, sharedAgent!.setting) })}</p>}
              {start.differs && <p className="field-help" role="status">{cardAgentCopy(language)('differs', { agent: teamAgentName(language, sharedAgent!.setting) })}</p>}
              {cannotRead && <p className="field-help" role="status">{phaseRulesCopy(language, true)('onlySome')}</p>}
              {profile && profile.kind !== 'custom' && <MemberRunModel key={selected.id + profile.id} language={language} profile={profile} model={runModel} effort={runEffort}
                disabled={workerBusy || offline} onModel={(model, effort) => setRunSetup({ model, effort })}
                onEffort={effort => setRunSetup(current => ({ ...current, effort }))} />}
              {profile?.kind === 'claude' && !reads && runRights({ kind: 'claude', args: profile.args ?? [] }, true).type === 'commands' &&
                <ClaudeCommandChoice projectId={projectId} language={language} disabled={workerBusy} onChange={setClaudeRuns} />}
              {!replayRunId && ownMemberId && profile?.kind === 'codex' && profile.enabled && board.supportsRunSupplements && !offline &&
                !workerBusy && !selected.memberRun && !selected.runningSince && !selected.completedAt &&
                (!selected.assigneeMemberId || selected.assigneeMemberId === ownMemberId) &&
                profile.args?.every(arg => arg === '--ignore-user-config' || arg === '--skip-git-repo-check') &&
                <label className="run-supplement-choice">
                  <input type="checkbox" checked={supplementFor === supplementKey} onChange={(event) => setSupplementFor(event.currentTarget.checked ? supplementKey : '')} />{supplementLabels(language)('opt')}
                </label>}
              {ownMemberId && !selected.workflowStep && selected.coordination && selected.runGate?.dependencies.length === 1 && <TeamFollowStart
                key={`follow:${ownMemberId}:${selected.id}`} workspaceId={workspaceId} projectId={projectId} memberId={ownMemberId}
                card={selected} cards={board.cards} profile={programBlocked ? undefined : profile} offline={offline} canStartAgent={!reads} hasCheckout={Boolean(checkoutPath)}
                paused={board.projectPauseState !== 'active'} modelOverride={runModel.trim()} effort={runEffort} />}
              {ownMemberId && !references.ids.has(selected.id) && <TeamRunKnowledge key={`knowledge:${ownMemberId}:${selected.id}:${visibleMemberRun?.id}`}
                workspaceId={workspaceId} projectId={projectId} memberId={ownMemberId} cardId={selected.id} revision={selected.revision}
                language={language} disabled={workerBusy} offline={offline} failure={workerError} onChoice={setKnowledgeChoice} />}
              <TeamStepStart workspaceId={workspaceId} projectId={projectId} memberId={ownMemberId} cardId={selected.id}
                revision={selected.revision} language={language} step={selected.workflowStep} profileId={selectedAgentId ?? ''}
                model={runModel + runEffort} disabled={offline || workerBusy || board.projectPauseState !== 'active'}>
              {workflowStep => {
              const locked = references.ids.has(selected.id) || workflowStep === null || offline || selected.runGate?.canStart === false || board.projectPauseState !== 'active' || !ownMemberId || !checkoutPath || !selectedAgentId || programBlocked || workerBusy || isActive(visibleMemberRun) || rights.archived || target.blocked;
              const choice = { ...(profile && profile.kind !== 'custom' && runModel.trim() ? { model: runModel.trim() } : {}), ...(runEffort && { effort: runEffort }) };
              const launch = async (leaveOut?: StartPartChoice[], expectedRules?: string, expectedMemberTask?: string, comparedRunId?: string, replayOnly?: true) => {
                if (!ownMemberId || locked || launching.current.has(selected.id) || comparedRunId !== replayRunId || (replayOnly && !replayRunId) ||
                  (replayRunId && (!expectedMemberTask || workflowStep || reads || target.request.expectedStudioKey))) return;
                launching.current.add(selected.id);
                const actorIdAtStart = ownMemberId;
                const allowSupplements = !replayRunId && supplementFor === supplementKey;
                setSupplementFor('');
                setBusyWorkerCards((current) => [...new Set([...current, selected.id])]);
                setWorkerErrors((current) => ({ ...current, [selected.id]: '' }));
                try {
                  const result = await window.studio.startTeamMemberAgent({ workspaceId, projectId, cardId: selected.id,
                    expectedRevision: selected.revision, expectedMemberId: actorIdAtStart, agentId: selectedAgentId, ...target.request,
                    ...(workflowStep && { workflowStep }),
                    ...(allowSupplements && { allowSupplements: true as const }),
                    ...(reads && { readOnly: true as const }),
                    ...(!replayOnly && knowledgeChoice.length > 0 && { knowledge: knowledgeChoice }),
                    ...(leaveOut?.length && { leaveOut }), ...(expectedRules && { expectedRules }),
                    ...(expectedMemberTask && { expectedMemberTask }), ...(replayRunId && { replayRunId }), ...(replayOnly && { replayOnly }), ...choice });
                  if (replayRunId) setReplayChoice(current => current === replayKey ? undefined : current);
                  setWorkerActivity((current) => {
                    const previous = current[selected.id];
                    const base = previous?.actorId === actorIdAtStart && previous.runId === result.runId
                      ? previous : { actorId: actorIdAtStart, runId: result.runId, output: '', raw: '', state: '' };
                    return { ...current, [selected.id]: { ...base,
                      state: result.startError ? result.startError
                        : result.state === 'failed' ? t('runFailed') + (result.reportConfirmed ? '' : t('pendingHost'))
                        : result.reportConfirmed ? t('hostCheck')
                        : t('hostPending') } };
                  });
                  setMemberRun(await window.studio.teamMemberRunForCard({ workspaceId, projectId, cardId: selected.id }));
                  setPendingReports((current) => ({ ...current, [selected.id]: null }));
                  const pending = await window.studio.pendingTeamMemberReportForCard({ workspaceId, projectId, cardId: selected.id });
                  setPendingReports((current) => ({ ...current, [selected.id]: pending }));
                } catch (reason) {
                  const message = failureText(reason);
                  setWorkerErrors(current => ({ ...current, [selected.id]: replayRunId && (message === REPLAY_CHANGED || message === REPLAY_FOLDER)
                    ? replayProblem(language, message) : memberRunReport(language, message) }));
                }
                finally { launching.current.delete(selected.id); setBusyWorkerCards((current) => current.filter((id) => id !== selected.id)); }
              };
              return <TeamCardStart language={language} disabled={workerBusy} revision={JSON.stringify([visibleMemberRun?.id, claudeRuns, studioChoices, checkoutPath, selected.runGate?.dependencies.map(({ prerequisiteCardId, status }) => [prerequisiteCardId, status])])} agreement={Boolean(selected.coordination)}
                replay={replayRunId ? { runId: replayRunId, cancel: () => { setReplayChoice(undefined); if (!retry) choosePart('changes'); } } : undefined}
                fallback={detailText('receives')} note={draftPending ? detailText('notDraft') : ''}
                code={{ owner: handover.owner, fixed: !!selected.base, here: !!checkoutPath, onOpen: openResult }}
                asked={askedCard ? { card: askedCard, locked, agent: profile, start: (...args) => void launch(...args), came: () => setCameToStart({ card: selected.id }), active: !offline && !reads && !workerBusy && !selected.completedAt && !isActive(visibleMemberRun) } : undefined}
                request={workflowStep === null || offline || !ownMemberId || !profile || programBlocked || target.blocked || references.ids.has(selected.id) || workerBusy || isActive(visibleMemberRun) ? null
                  : { workspaceId, projectId, cardId: selected.id, expectedRevision: selected.revision, expectedMemberId: ownMemberId, agentId: profile.id, ...target.request, ...choice,
                    ...(workflowStep && { workflowStep }), ...(replayRunId ? { replayRunId } : supplementFor === supplementKey && { allowSupplements: true as const }),
                    ...(reads && { readOnly: true as const }), ...(knowledgeChoice.length > 0 && { knowledge: knowledgeChoice }) }}>
              {start => <>
                {!offline && !checkoutPath && <p className="field-help">{targetText('Der lokale Projektordner ist noch nicht bereit. Oben siehst du den aktuellen Stand.')}</p>}
                {checkoutPath && target.target(targetText('Arbeitskopie auf diesem Gerät'))}
                <div className="remote-member-worker-actions"><button type="button" className="primary-button" disabled={locked || start.blocked} onClick={start.press}>{start.decisionLabel ?? target.start ?? t(visibleMemberRun?.state === 'failed' ? 'launchAgain' : 'launch')}</button></div>
              </>}</TeamCardStart>;
              }}
              </TeamStepStart>
              </TeamStartArea>
              {workerError || ownRunError ? <p className="inline-error" role="alert">{workerError || ownRunError}</p> : null}
            </section> : null}
          </section>
          <details className="team-card-more">
            <summary>{detailText('furtherDetails')}</summary>
            {board.supportsCardAgents && ownMemberId && <TeamCardAgentControl key={`agent:${ownMemberId}:${selected.id}`} language={language} workspaceId={workspaceId}
              projectId={projectId} expectedMemberId={ownMemberId} card={selected} columns={board.columns} members={members}
              canManageTask={rights.canManageTask && !offline} onReload={reload} />}
            {board.supportsCardBases && ownMemberId && <TeamCardBaseControl key={`base:${ownMemberId}:${selected.id}`} language={language} workspaceId={workspaceId}
              projectId={projectId} expectedMemberId={ownMemberId} card={selected} members={members} checkout={offline ? null : checkoutPath} repositoryBases={board.repositoryBases}
              canManageTask={rights.canManageTask && !offline} onReload={reload} />}
            {board.supportsAgentContext && ownMemberId && rights.canStartAgent && !rights.archived && <TeamCardPaths key={`paths:${ownMemberId}:${selected.id}`} workspaceId={workspaceId}
              projectId={projectId} expectedMemberId={ownMemberId} card={selected} canManageTask={rights.canManageTask} offline={offline} onReload={reload} />}
            <TeamCardPlanningControl onEditing={setPlanningEditing} key={`planning:${ownMemberId}:${selected.id}`} workspaceId={workspaceId} projectId={projectId}
              card={selected} expectedMemberId={ownMemberId ?? undefined} canApply={canApplyPlanning} offline={offline} onReload={reload} onSaved={() => setNotice(t('savedPlan'))} />
            {rights.canAcceptPlan && canApplyPlanning && ownMemberId ? <TeamCardTitleControl expectedMemberId={ownMemberId}
              onEditing={setTitleEditing} key={`title:${ownMemberId}:${selected.id}`}
              workspaceId={workspaceId} projectId={projectId} card={selected} offline={offline} onReload={reload}
              onSaved={() => setNotice(t('savedTitle'))} /> : null}
            <TeamCardPlanLinks workspaceId={workspaceId} projectId={projectId} cardId={selected.id} offline={offline}
              onOpenNode={(nodeId) => onTeam(nodeId)} />
            {visibleAreas && <TeamAreaPanel key={`areas:${visibleAreas.memberId}:${selected.id}`} data={visibleAreas} board={board}
              card={selected} language={language} openCard={switchDetail} disabled={hasDraft || moving || positions.busy}
              request={rights.canProposePlan} manage={canApplyPlanning && rights.canManageTask && rights.canAcceptPlan}
              changed={(result, message) => {
                if (focusedCard.current === selected.id) setNotice(message);
                setAreas(result); setAreaRefresh(value => value + 1);
              }} />}
          </details>
        </> },
        ...ownResult || received ? [{ id: 'changes' as const, label: cardSectionCopy(language)('changes'), icon: GitBranch,
          content: senderRun ? <TeamMemberResultPreview key={senderRun} workspaceId={workspaceId} projectId={projectId}
            cardId={selected.id} runId={senderRun}
            replay={!retry && ownMemberId && compareContribution ? { memberId: ownMemberId, compare: compareContribution } : undefined}
            onOpenGroup={selected.coordination && !rights.archived && !rights.codeLimit ? () => choosePart('review') : undefined}
            onOpenMembers={onOpenTeam} ownerReview={review}
            rights={handover} received={ownTransfer ?? delivered} active={part === 'changes'} verifyRenewal={verifyRenewal}
            onSent={() => {
              setSentRuns(value => value + 1);
              if ((ownerCorrection || ownTransfer) && focusedCard.current === selected.id) void reload().catch(() => undefined);
            }} /> : review }] : [],
        { id: 'talk', label: detailText('talk'), icon: MessageCircle, count: selected.coordination?.openQuestions, news: news[selected.id], newsLabel: projectChatText[language].newTeamMessages + ' · ' + news[selected.id],
          countLabel: detailText('open', selected.coordination?.openQuestions), empty: detailText('talkEmpty'), content: <>
          {talk ? talk(selected.id, part === 'talk', openChat) : openChat && !rights.archived && <button className="secondary-button remote-card-part-action" type="button" disabled={offline}
            onClick={() => openChat(selected.id)}>
            <MessageCircle size={15} aria-hidden="true" /> {t('discuss')}</button>}
          <TeamCoordinationPanel key={`coordination:${ownMemberId}:${selected.id}`} canManage={!!rights?.canCreateCard} expectedMemberId={ownMemberId ?? undefined} workspaceId={workspaceId} projectId={projectId} cardId={selected.id}
            cards={board.cards} offline={offline} initiallyOpen={Boolean(selected.coordination?.openQuestions)} onEditing={setTeamEditing} onOpenCard={switchDetail} />
        </> },
        { id: 'review', label: detailText('review'), icon: ClipboardCheck, count: openRequests,
          countLabel: detailText('open', openRequests), empty: detailText('reviewEmpty'), content: <>
          <TeamCardPlanningRequests key={`planning-requests:${selected.id}`} workspaceId={workspaceId}
            projectId={projectId} card={selected} canPropose={rights.canProposePlan} canDecide={rights.canAcceptPlan && canApplyPlanning}
            offline={offline} onReload={reload} focusProposal={proposalFocusCardId === selected.id}
            focusRequestId={reviewFocus?.cardId === selected.id && !comesForResult && !resultLink ? reviewFocus.requestId : null}
            focusToken={reviewFocus?.cardId === selected.id ? reviewFocus.token : undefined} />
          <div className="remote-card-evidence">
            <ReviewCardLink id={selected.id} worked={Boolean(visibleMemberRun)} />
            {onOpenDesignProofs && ownMemberId && !offline && !rights.archived && !rights.codeLimit && <TeamCardProofLink key={ownMemberId + selected.id}
              workspaceId={workspaceId} projectId={projectId} expectedMemberId={ownMemberId} cardId={selected.id} revision={selected.revision}
              active={part === 'review'} language={language} onOpen={() => onOpenDesignProofs(selected.id, ownMemberId)} />}
          </div>
          {rights.codeLimit && (selected.coordination || visibleMemberRun) && <p className="remote-card-code-limit">{codeLimitText(language, rights.codeLimit)}</p>}
          {selected.coordination && ownMemberId && !rights.archived && !rights.codeLimit && <TeamJointResults workspaceId={workspaceId} projectId={projectId} memberId={ownMemberId}
              board={board} members={members} key={`results:${ownMemberId}:${selected.id}`} groupId={selected.coordination.id} onCard={switchDetail} />}
        </> },
        { id: 'history', label: viewName('changelog', language), icon: History, content: <>
          {ownMemberId && !offline && board.supportsDescriptionReview && typeof window.studio.teamCardDescription === 'function' &&
            <TeamDescriptionHistory key={ownMemberId} scope={{ workspaceId, projectId, expectedMemberId: ownMemberId, cardId: selected.id }}
              revision={selected.revision} active={part === 'history'} language={language} />}
          {onOpenHistory && !offline && <button className="text-button remote-card-part-action" type="button" onClick={() => onOpenHistory(selected.id)}>
            <History size={15} aria-hidden="true" /> {detailText('results')}</button>}
        </> },
      ]} /></ViewBoundary>
      {(offline || notice || moveFeedback) && <div className="remote-card-notice">{moveFeedback}
        {offline && <p className="inline-note" role="status">{t('draftsOffline')}</p>}
        {notice && !offline && <p className="inline-note" role="status">{notice}</p>}</div>}
    </aside><CardWidthHandle language={language} /></dialog></TypedText.Provider> : previous && adoptTarget && maker !== null ?
      <dialog ref={detail} className="remote-team-card-backdrop" aria-modal={besideChat ? undefined : true}
        aria-label={resultText('Ergebnis von {0}', maker)} onCancel={event => { event.preventDefault(); closeDetails(); }}>
        <aside className="remote-team-card-detail">
          <header><h3>{resultText('Ergebnis von {0}', maker)}</h3>
            <button type="button" className="icon-button" aria-label={t('closeCard')} onClick={closeDetails}><X size={18} aria-hidden /></button></header>
          <TeamResultAdoption key={previous.transferId} target={adoptTarget} name={ownReview ? null : maker} declined={false} active offline={offline} onOpenTeam={onOpenTeam} />
        </aside><CardWidthHandle language={language} />
      </dialog> : null}
    <BoardMessages>
      {!selected && moveFeedback}
      {positions.feedback}
      {focusNotice && <BoardMessage text={focusNotice} language={language} onClose={() => setFocusNotice('')} />}
    </BoardMessages>
  </div></BoardReviews></TeamReferences></ProjectLabelsContext.Provider>;
}
