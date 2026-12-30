import { isQueueRoute } from '../../shared/queue-route';
import { QueueSwitchButton } from './QueueSwitch';
import { ProjectPlanningButton } from './ProjectPlanning';
import { canChangeReferences, CardReferenceDialog, ReferenceMark, type ReferenceAction } from './CardReference';
import { KnowledgeDialog, knowledgeSource } from './CardKnowledge';
import { knowledgeText } from './card-knowledge-language';
import { referenceText } from './card-reference-language';
import { ReferenceFace } from './ReferenceFace';
import { hostedTrashScope, localTrash, sharedTrash } from '../card-trash-source';
import { CardTrashButton } from './CardTrash';
import { TeamCardArchive } from './TeamCardArchive';
import { localArchiveText } from './local-archive-language';
import { cardTrashText } from './card-trash-language';
import { BoardTools } from './BoardTools';
import { PlanFromBoard, type BoardPlan } from './PlanFromBoard';
import { StarterPackButton } from './StarterPack';
import { useBoardAreaFilter } from './BoardAreaFilter';
import { BoardReviews, ReviewFilter, ReviewMarks, ReviewRail, ReviewToggle, useReviewTargets } from './BoardReviews';
import { useBoardReviewData } from './useBoardReviewData';
import { useBoardCardDrag } from '../use-board-card-drag';
import { boardLabels, boardCount } from '../board-language';
import { finishedCardRun } from '../finished-card-run';
import { BoardGlide } from './BoardGlide';
import { BoardViewGlide } from './BoardViewGlide';
import { ColumnCards } from './ColumnCards';
import { AgentIdentity, agentKindName, agentOptionLabel } from './AgentIdentity';
import { FixedAgentHint, FixedAgentMoved } from './CardAgentChoice';
import { CardReleaseStrip, CardWaitsLine } from './CardWaits';
import { WorkspaceMoveHint } from './CardWorkspace';
import { moveApproval, type PhaseApproval } from '../../shared/phase-rules';
import { PhaseMark, PhaseMoveHint } from './PhaseRules';
import { phaseRulesCopy } from './phase-rules-language';
import { cardAgentCopy } from './card-agent-language';
import { CardPriorityMark } from './CardPriorityMark';
import { agentOfCard } from '../../shared/card-agent-choice';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Archive, ArrowDown, ArrowRight, ArrowUp, CircleCheck, CircleHelp, Columns3, FileJson2, GripVertical, ListChecks, MapPin, MessageCircle, Pause, Pencil, Play, Plus, Search, Tag, X } from 'lucide-react';
import { columnNameKey, type ColumnPlanEntry } from '../../shared/column-plan';
import { LocalCardMenu, type LocalCardCommands } from './LocalCardMenu';
import type { Card, CardPriority, Column, ColumnEffort, ProjectSnapshot } from '../../shared/types';
import { cardQuestionText } from './card-questions-language';
import { TeamQuestionHint } from './TeamQuestionHint';
import { memberRunReportLabel } from '../member-run-freshness';
import type { HostedTeamMemberActivity } from '../../main/team-local-service';
import type { TeamPresenceMember } from '../../shared/team-presence';
import type { TeamProjectMember } from '../../main/team-remote-client';
import type { WorkflowRunEvidence } from '../../shared/workflow-evidence';
import { CARD_PRIORITIES } from '../../shared/card-metadata';
import { agentLevels } from '../../shared/column-settings';
import { AgentModelFields, levelNeedsProof, useCodexModels } from './AgentSetup';
import type { Mutate } from './shared';
import { CardPanel } from './CardPanel';
import type { TeamReviewFocus } from './CardTeamDraftSection';
import { TrelloImportPanel } from './TrelloImportPanel';
import { answerPauseCopy } from './answer-pause-language';
import { standstillLine } from './standstill-language';
import { heldRunLabel, limitReason, limitSummary } from './UsageLimit';
import { cardExcerpt } from './CardText';
import { LocalTaskComposer } from './LocalTaskComposer';
import { taskComposerText } from './task-composer-language';
import { TaskDraftAssistant, type TaskDraftState } from './TaskDraftAssistant';
import { QaCoveragePanel } from './QaCoveragePanel';
import { ColumnFlowSettings, ColumnRemoval } from './ColumnFlowSettings';
import { ColumnManager, columnSettingsButton } from './ColumnManager';
import { columnManagerText } from './column-manager-language';
import { ColumnIndicator } from './ColumnSymbol';
import { BoardDependencyTrace } from './BoardDependencyTrace';
import { HostedAgentExchange } from './BoardAgentExchange';
import { BoardSessionDock } from './BoardSessionDock';
import { BoardSizeButton } from './BoardSizeSettings';
import { BoardStatusLine, BoardStatusMenu } from './BoardStatusMenu';
import { ColumnFrame } from './ColumnFrame';
import { useBoardSize } from '../board-size';
import { shownWaitStage } from '../card-waits';
import { useInstantChoice } from '../use-instant-choice';
import { flushSync } from 'react-dom';
import { PlannerTableView } from './PlannerTableView';
import { BoardWorkflowMarkers } from './BoardWorkflowMarkers';
import { TeamCardAssigneeIdentity } from './TeamCardAssigneeIdentity';
import { ViewBoundary } from './ViewBoundary';
import { cardWorkflowSignal, type BoardWorkflowSignal } from '../board-workflow-signals';
import { filterBoardCards, type BoardVisibility } from '../board-filters';
import { cardPlanningArea } from '../planner-table-model';
import { languageLocale, type LanguagePreference } from '../language';
import { boardPreferenceStorage, readBoardGrouping, readBoardLayout, readBoardTableSort, saveBoardGrouping, saveBoardLayout, saveBoardTableSort, type BoardLayout, type BoardTableSort } from '../board-view-preference';
import { publishBoardCardLocation } from '../team-presence-location';
import '../board-metadata.css';
import '../board-bulk.css';
import '../column-order.css';
import '../column-settings.css';
import '../board-refine.css';
import '../board-card-actions.css';
import { BoardScroll } from './BoardScroll';
import { ColumnGrip, ColumnOrder } from './ColumnGrip';
import type { ProjectLabel } from '../../shared/project-labels';
import { BoardCardLabels } from './BoardCardLabels';
import { CardLabelAssignment } from './CardLabelAssignment';
import { ActiveFilters, FilterBar, FilterChoice, FilterMenu, PriorityMark, type ActiveFilter } from './FilterMenu';
import { NamedLabelMark, ProjectLabelsContext } from './LabelMark';
import { projectLabelText } from './project-label-language';
import { ProjectLabelManager } from './ProjectLabelManager';
import { BoardLayoutSwitch } from './BoardLayoutSwitch';
import { ariaShortcut, isShortcut } from '../shortcuts';
import { ShortcutKeys } from './ShortcutKeys';
import { useCardText } from './card-phrases-language';
import { pointProofText } from './point-proof-language';
import { managerWatchText } from './manager-watch-language';
import { shownResult } from '../team-ended-runs';
import { colleagueResult } from './CardColleagueResult';
import { resultReport } from './team-result-language';

interface Props {
  registerLeaveGuard?: (guard: () => boolean) => () => void;
  onOpenHistory?: (cardId: string) => void;
  teamReviewFocus?: TeamReviewFocus | null;
  onTeamCardChanged?: () => Promise<void>;
  onSourceCard?: (id: string | null, closed?: boolean) => boolean;
  /** The prompt list belongs to the app, its button to the board's own actions. */
  prompts?: ReactNode;
  onStarterPack?: () => void;
  firstPlan?: BoardPlan;
  onOpenAgents?: () => void;
  onOpenProjectSettings?: () => void;
  onReturnToWorkflow?: (id: string) => void;
  snapshot: ProjectSnapshot; mutate: Mutate; language?: LanguagePreference; openCard?: { id: string; token: number; reviewCommentId?: string; qaReportId?: string; designReviewId?: string; disclosureReviewId?: string; qaSetup?: boolean; worktree?: 'basis' | 'integration' | 'adopt'; draft?: string; fromWorkflowId?: string } | null; decisionCount?: number | null; decisionHasMore?: boolean; onNavigate?: (view: 'ideas' | 'workflows' | 'decisions') => void; onOpenQueue?: () => void; onOpenIdea?: (id: string) => void; onOpenWhiteboard?: (nodeId: string) => void; onOpenDesignOverview?: () => void; onOpenDesign?: (cardId: string) => void; onOpenBrowser?: () => void; onOpenQaReport?: (cardId: string, reportId: string) => void; teamPresence?: TeamPresenceMember[]; onOpenWorkChat?: (cardId: string) => void; onOpenPrivateChat?: (cardId: string) => void; onOpenTeamCard?: (cardId: string) => void; resumeTaskDraft?: TaskDraftState | null; onResumeTaskDraftConsumed?: () => void; onTaskDraftOpenAgents?: (draft: TaskDraftState) => void
}

export function isMoveShortcut(event: Pick<React.KeyboardEvent, 'key' | 'altKey' | 'ctrlKey' | 'metaKey' | 'shiftKey'>): boolean {
  return isShortcut('moveCard', event);
}

export function moveDestinations(columns: Column[], card: Card): Column[] {
  return card.archivedAt ? [] : columns.filter((column) => column.id !== card.columnId);
}

export function boardEmptyMessage(index: number, hasActiveCards: boolean, filtersActive: boolean, language: LanguagePreference = 'de'): string | null {
  const t = boardLabels(language);
  if (filtersActive) return t('noCards');
  if (hasActiveCards) return null;
  return index === 0 ? t('firstTask') : null;
}

const NO_LABELS: readonly ProjectLabel[] = [];

export function BoardView({ snapshot, registerLeaveGuard, onSourceCard, prompts, onStarterPack, firstPlan, onOpenAgents, onOpenProjectSettings, onReturnToWorkflow, mutate, language = 'de', openCard, teamReviewFocus, onTeamCardChanged, decisionCount, decisionHasMore, onNavigate, onOpenQueue, onOpenIdea, onOpenWhiteboard, onOpenDesign, onOpenDesignOverview, onOpenBrowser, onOpenQaReport, teamPresence, onOpenWorkChat, onOpenPrivateChat, onOpenTeamCard, onOpenHistory, resumeTaskDraft, onResumeTaskDraftConsumed, onTaskDraftOpenAgents }: Props) {
  const t = boardLabels(language);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const revisionGuard = useRef<((nextCard?: string) => boolean) | null>(null);
  const registerRevisionGuard = useCallback((guard: (nextCard?: string) => boolean) => {
    revisionGuard.current = guard;
    const release = registerLeaveGuard?.(() => revisionGuard.current?.() ?? true);
    return () => {
      release?.();
      if (revisionGuard.current === guard) revisionGuard.current = null;
    };
  }, [registerLeaveGuard]);
  const [fromWorkflow, setFromWorkflow] = useState<string | null>(null);
  const [reviewTarget, setReviewTarget] = useState<TeamReviewFocus | null>(null);
  const [checkTarget, setCheckTarget] = useState<
    { kind: 'design' | 'disclosure'; cardId: string; id: string; token: number }
    | { kind: 'worktree'; cardId: string; target: 'basis' | 'integration' | 'adopt'; token: number; draft?: string }
    | null>(null);
  const [boardLayout, setBoardLayout] = useState<BoardLayout>(() => readBoardLayout(boardPreferenceStorage(), snapshot.project.id));
  const [groupBy, setGroupBy] = useState<'area' | 'stage'>(() => readBoardGrouping(boardPreferenceStorage(), snapshot.project.id));
  const [tableSort, setTableSort] = useState<BoardTableSort>(() => readBoardTableSort(boardPreferenceStorage(), snapshot.project.id));
  const [focusSession, setFocusSession] = useState(false);
  const [focusSessionId, setFocusSessionId] = useState<string | null>(null);
  const [creatingIn, setCreatingIn] = useState<string | null>(null);
  const [title, setTitle] = useState('');
  /** The full form, opened with the column and title chosen so far. */
  const [composer, setComposer] = useState<{ columnId: string; title?: string } | null>(null);
  /** Undefined is closed, null shows all columns, an ID starts at that column. */
  const [managedColumn, setManagedColumn] = useState<string | null>();
  const [labelView, setLabelView] = useState<'list' | { cardIds: string[] }>();
  const [newColumn, setNewColumn] = useState('');
  const adding = useRef(false);
  const [showImport, setShowImport] = useState(false);
  const importedIdeas = useRef(false);
  const [showTaskDraft, setShowTaskDraft] = useState(Boolean(resumeTaskDraft));
  const resumedTaskDraft = useRef(resumeTaskDraft);
  useEffect(() => {
    if (!resumedTaskDraft.current) return;
    resumedTaskDraft.current = null;
    onResumeTaskDraftConsumed?.();
  }, [onResumeTaskDraftConsumed]);
  const [query, setQuery] = useState('');
  const [filterColumnId, setFilterColumnId] = useState('');
  const [visibility, setVisibility] = useState<BoardVisibility>('active');
  const [filterPriority, setFilterPriority] = useState<CardPriority | ''>('');
  const [filterLabel, setFilterLabel] = useState('');
  const [announcement, setAnnouncement] = useState('');
  const [movedCardId, setMovedCardId] = useState<string | null>(null);
  const [bulkNotice, setBulkNotice] = useState('');
  const boardSize = useBoardSize();
  const [runsShown, setRunsShown] = useState(false);
  const [bulkMode, setBulkMode] = useState(false);
  const [bulkIds, setBulkIds] = useState<Set<string>>(() => new Set());
  const [bulkDestinationId, setBulkDestinationId] = useState('');
  const [bulkPriority, setBulkPriority] = useState<CardPriority | ''>('');
  const [bulkBusy, setBulkBusy] = useState(false);
  const [bulkKnowledge, setBulkKnowledge] = useState<string[]>();
  const [bulkReference, setBulkReference] = useState<{ action: ReferenceAction; cardIds: string[] }>();
  const [confirmBulkArchive, setConfirmBulkArchive] = useState(false);
  const [confirmBulkPriority, setConfirmBulkPriority] = useState<{ cardIds: string[]; priority: CardPriority; changeCount: number } | null>(null);
  const [focusMoved, setFocusMoved] = useState<{ cardId: string; columnId: string } | null>(null);
  // Long columns keep showing a card that was just placed further down.
  const [placedIds, setPlacedIds] = useState<string[]>([]);
  const [workflowEvidence, setWorkflowEvidence] = useState<Record<string, WorkflowRunEvidence>>({});
  const [workflowEvidenceError, setWorkflowEvidenceError] = useState(false);
  const [workflowEvidenceRetry, setWorkflowEvidenceRetry] = useState(0);
  const [memberActivity, setMemberActivity] = useState<HostedTeamMemberActivity | null>(null);
  const reportedRuns = new Map<string, string>();
  // The host receives newest-first reports. Never infer a local session or a new assignment from a member report.
  for (const run of memberActivity?.runs ?? []) {
    if (memberActivity && !reportedRuns.has(run.cardId)) {
      const status = memberRunReportLabel(run.state, run.updatedAt, memberActivity.observedAt, run.stopRequestedAt, language);
      reportedRuns.set(run.cardId, `${boardLabels(language)('memberAgent', run.actorName)} · ${status}`);
    }
  }
  // What a member handed over says more than how the agent of that member ended.
  for (const card of snapshot.cards) {
    const lastResult = reportedRuns.has(card.id) ? undefined : colleagueResult(snapshot, card.id), ended = memberActivity?.recent?.find(run => run.cardId === card.id);
    if (lastResult && shownResult({ lastResult, completedAt: card.completedAt ?? null, memberRun: null, runningSince: null }, ended && { runId: ended.runId, at: ended.updatedAt }))
      reportedRuns.set(card.id, resultReport(language, lastResult.decision, lastResult.memberName, { mine: true }));
  }
  // How the agent of a member ended stays on the card until something newer happens to it.
  for (const run of memberActivity?.recent ?? []) {
    const card = snapshot.cards.find(item => item.id === run.cardId);
    if (reportedRuns.has(run.cardId) || !card || card.completedAt || snapshot.sessions.some(item => item.cardId === run.cardId && item.startedAt > run.updatedAt)) continue;
    reportedRuns.set(run.cardId, `${boardLabels(language)('memberAgent', run.actorName)} · ${boardLabels(language)(run.state === 'succeeded' ? 'runDone' : 'failed')}`);
  }
  const [memberActivityError, setMemberActivityError] = useState(false);
  const [memberRoster, setMemberRoster] = useState<{ projectId: string; members: TeamProjectMember[] | null } | null>(null);
  const focusBeforeDrawer = useRef<HTMLElement | null>(null);
  const activeWorkflows = snapshot.workflows.filter((item) => item.state === 'running' || item.state === 'paused');
  const workflowEvidenceKey = JSON.stringify([activeWorkflows.map((item) => [item.id, item.state, item.updatedAt, item.currentStep]), snapshot.sessions.map((item) => [item.id, item.state])]);
  const columns = useMemo(() => [...snapshot.columns].sort((a, b) => a.position - b.position), [snapshot.columns]);
  const reviews = useBoardReviewData({ projectId: snapshot.project.id }, snapshot.cards, language,
    (snapshot.runPause?.state ?? 'active') !== 'active', true, false, snapshot.teamResults);
  const references = useMemo(() => new Set(snapshot.references), [snapshot.references]);
  const area = useBoardAreaFilter(snapshot.cards, cardPlanningArea, language);
  const visibleCards = filterBoardCards(snapshot.cards, {
    query, columnId: filterColumnId, visibility, references, priority: filterPriority, label: filterLabel,
    matchesReviewer: reviews.matchesQuery,
  }).filter(card => reviews.matches(card.id) && area.matches(card));
  const projectLabels = snapshot.projectLabels ?? NO_LABELS;
  const labels = useMemo(() => {
    const unique = new Map<string, string>();
    for (const card of snapshot.cards) for (const label of card.labels) {
      const key = label.toLocaleLowerCase('de-DE');
      if (!unique.has(key)) unique.set(key, label);
    }
    return [...unique.values()].sort((a, b) => a.localeCompare(b, languageLocale(language)));
  }, [snapshot.cards, language]);
  const visibleColumns = filterColumnId ? columns.filter((column) => column.id === filterColumnId) : columns;
  const defaultCreateColumn = visibleColumns[0];
  const draftColumn = creatingIn ? columns.find((column) => column.id === creatingIn) : undefined;
  const archivedCount = snapshot.cards.filter((card) => card.archivedAt).length;
  const activeCardCount = snapshot.cards.length - archivedCount;
  const runningSessions = snapshot.sessions.filter((session) => session.state === 'running');
  const decisions = boardCount(language, 'decisions', decisionCount ?? 0);
  const openDecisionLabel = decisionHasMore ? t('atLeast', decisions) : decisions;
  const runPauseState = snapshot.runPause?.state ?? 'active';
  const hasActiveCards = snapshot.cards.some((card) => !card.archivedAt);
  const hasAssignedCards = snapshot.cards.some((card) => Boolean(card.assigneeMemberId));
  const projectMembers = memberRoster?.projectId === snapshot.project.id ? memberRoster.members : null;
  const statusName = (value: Exclude<BoardVisibility, 'active'>) => value === 'all' ? t('allCards')
    : value === 'archived' ? `${t('archive')} (${archivedCount})` : `${referenceText(language)('references')} (${references.size})`;
  const activeFilters: ActiveFilter[] = [
    { field: t('priority'), name: filterPriority && t(filterPriority), clear: () => setFilterPriority('') },
    { field: t('label'), name: filterLabel, clear: () => setFilterLabel('') },
    area.active,
    { field: t('column'), name: columns.find(column => column.id === filterColumnId)?.name ?? '', clear: () => setFilterColumnId('') },
    { field: t('status'), name: visibility === 'active' ? '' : statusName(visibility), clear: () => setVisibility('active') },
    reviews.active,
  ].filter(item => item.name);
  const filtersActive = Boolean(query.trim()) || activeFilters.length > 0;
  const selected = snapshot.cards.find((card) => card.id === selectedId) ?? null;
  const requestedCardAvailable = Boolean(openCard && snapshot.cards.some((card) => card.id === openCard.id));
  const requestedTeamCardAvailable = Boolean(teamReviewFocus && snapshot.cards.some((card) => card.id === teamReviewFocus.cardId));
  const columnOrder = new Map(columns.map((column, index) => [column.id, index]));
  const selectableCards = visibleCards.filter((card) => !card.archivedAt).sort((a, b) => (columnOrder.get(a.columnId) ?? 0) - (columnOrder.get(b.columnId) ?? 0) || compareCardOrder(a, b));
  const selectedBulkCards = selectableCards.filter((card) => bulkIds.has(card.id));
  const bulkDestination = columns.find((column) => column.id === bulkDestinationId);
  const knowledge = knowledgeSource(snapshot, memberActivity?.ownerMemberId);
  const bulkReferenceAction = selectedBulkCards.length && selectedBulkCards.every(card => references.has(card.id)) ? 'restore' : 'convert';
  const bulkMoveCount = selectedBulkCards.filter((card) => card.columnId !== bulkDestinationId).length;
  const bulkPriorityCount = bulkPriority ? selectedBulkCards.filter((card) => card.priority !== bulkPriority).length : 0;

  useEffect(() => {
    setBoardLayout(readBoardLayout(boardPreferenceStorage(), snapshot.project.id));
    setGroupBy(readBoardGrouping(boardPreferenceStorage(), snapshot.project.id));
    setTableSort(readBoardTableSort(boardPreferenceStorage(), snapshot.project.id));
    setComposer(null);
  }, [snapshot.project.id]);
  useEffect(() => {
    publishBoardCardLocation(snapshot.project.id, selected && !selected.archivedAt ? selected.id : null);
    return () => publishBoardCardLocation(snapshot.project.id, null);
  }, [snapshot.project.id, selected?.id, selected?.archivedAt]);
  const chooseBoardLayout = (layout: BoardLayout) => {
    if (layout !== boardLayout) { setCreatingIn(null); setTitle(''); }
    setBoardLayout(layout);
    saveBoardLayout(boardPreferenceStorage(), snapshot.project.id, layout);
    if (layout === 'table') { setBulkMode(false); setBulkIds(new Set()); }
  };
  const chooseGrouping = (grouping: 'area' | 'stage') => {
    setGroupBy(grouping);
    saveBoardGrouping(boardPreferenceStorage(), snapshot.project.id, grouping);
  };
  const chooseTableSort = (sortBy: BoardTableSort) => {
    setTableSort(sortBy);
    saveBoardTableSort(boardPreferenceStorage(), snapshot.project.id, sortBy);
  };

  useEffect(() => { if (filterLabel && !labels.some((label) => label.toLocaleLowerCase('de-DE') === filterLabel.toLocaleLowerCase('de-DE'))) setFilterLabel(''); }, [labels, filterLabel]);
  useEffect(() => {
    if (filterColumnId && !columns.some((column) => column.id === filterColumnId)) setFilterColumnId('');
    if (creatingIn && !draftColumn) setCreatingIn(null);
  }, [columns, filterColumnId, creatingIn, draftColumn]);
  useEffect(() => {
    let active = true;
    let loading = false;
    setMemberActivity(null); setMemberActivityError(false);
    const load = async () => {
      if (loading) return;
      loading = true;
      try {
        const next = await window.studio.hostedTeamMemberActivity(snapshot.project.id);
        if (active) { setMemberActivity(next); setMemberActivityError(false); }
      } catch {
        if (active) { setMemberActivity(null); setMemberActivityError(true); }
      } finally { loading = false; }
    };
    void load();
    const timer = setInterval(() => { if (!document.hidden) void load(); }, 3_000);
    return () => { active = false; clearInterval(timer); };
  }, [snapshot.project.id]);
  useEffect(() => {
    let active = true;
    let loading = false;
    setMemberRoster(null);
    if (!hasAssignedCards || !window.studio?.hostedProjectMembers) return;
    const load = async () => {
      if (loading) return;
      loading = true;
      try {
        const next = await window.studio.hostedProjectMembers(snapshot.project.id);
        if (active) setMemberRoster({ projectId: snapshot.project.id, members: next });
      } catch {
        // A failed owner/roster check must not retain a member name from an older read.
        if (active) setMemberRoster(null);
      } finally { loading = false; }
    };
    void load();
    const timer = setInterval(() => { if (!document.hidden) void load(); }, 5_000);
    return () => { active = false; clearInterval(timer); };
  }, [snapshot.project.id, hasAssignedCards]);
  useEffect(() => { setBulkIds(new Set()); setConfirmBulkArchive(false); setConfirmBulkPriority(null); setBulkNotice(''); }, [snapshot.project.id, query, filterColumnId, visibility, filterPriority, filterLabel, area.key, reviews.filter]);
  useEffect(() => { setBulkIds((previous) => new Set([...previous].filter((id) => selectableCards.some((card) => card.id === id)))); setConfirmBulkPriority(null); }, [snapshot.cards]);
  useEffect(() => { if (!columns.some((column) => column.id === bulkDestinationId)) setBulkDestinationId(columns[0]?.id ?? ''); }, [columns, bulkDestinationId]);
  useEffect(() => {
    let cancelled = false;
    setWorkflowEvidence({});
    setWorkflowEvidenceError(false);
    if (!activeWorkflows.length || !window.studio?.workflowRunEvidence) return;
    void Promise.allSettled(activeWorkflows.map((workflow) => window.studio.workflowRunEvidence({ projectId: snapshot.project.id, workflowId: workflow.id })))
      .then((results) => {
        if (cancelled) return;
        const next: Record<string, WorkflowRunEvidence> = {};
        results.forEach((result, index) => { if (result.status === 'fulfilled') next[activeWorkflows[index]!.id] = result.value; });
        setWorkflowEvidence(next);
        setWorkflowEvidenceError(results.some((result) => result.status === 'rejected' || (result.status === 'fulfilled' && result.value.moreAvailable)));
      });
    return () => { cancelled = true; };
  }, [snapshot.project.id, workflowEvidenceKey, workflowEvidenceRetry]);
  // A cross-view navigation can arrive before the refreshed snapshot contains
  // a newly created card. Open it when that card becomes available as well.
  const opened = useRef({ card: '', review: '' });
  const cardKey = openCard ? JSON.stringify([snapshot.project.id, openCard.id, openCard.token]) : '';
  const reviewKey = teamReviewFocus ? JSON.stringify([snapshot.project.id, teamReviewFocus.cardId, teamReviewFocus.requestId, teamReviewFocus.token]) : '';
  useEffect(() => {
    // A hosted review arrives with both targets. Consume the request even when
    // the person stays on this card, but wait for cards missing from the snapshot.
    const ordinary = requestedCardAvailable && opened.current.card !== cardKey;
    const review = requestedTeamCardAvailable && opened.current.review !== reviewKey ? teamReviewFocus : null;
    if (ordinary || !openCard) opened.current.card = cardKey;
    if (review || !teamReviewFocus) opened.current.review = reviewKey;
    const id = review?.cardId ?? (ordinary ? openCard?.id : null);
    if (!id || !openBoardCard(id)) return;
    if (review) setReviewTarget(review);
    if (!ordinary || !openCard || openCard.id !== id) return;
    if (openCard.fromWorkflowId && !snapshot.team) setFromWorkflow(openCard.fromWorkflowId);
    // Closing a results dialog can restore its navigation button before this effect runs.
    // The destination card is the return target for a cross-view request.
    focusBeforeDrawer.current = cardTrigger(openCard.id) ?? null;
    if (openCard.designReviewId) setCheckTarget({ kind: 'design', cardId: openCard.id, id: openCard.designReviewId, token: openCard.token });
    else if (openCard.disclosureReviewId) setCheckTarget({ kind: 'disclosure', cardId: openCard.id, id: openCard.disclosureReviewId, token: openCard.token });
    else if (openCard.worktree && (!snapshot.team || openCard.worktree === 'adopt'))
      setCheckTarget({ kind: 'worktree', cardId: openCard.id, target: openCard.worktree, token: openCard.token, draft: openCard.draft });
  }, [cardKey, reviewKey, requestedCardAvailable, requestedTeamCardAvailable]);
  function cardTrigger(id: string) {
    return document.getElementById(`board-card-${id}`) ??
      [...document.querySelectorAll<HTMLElement>('.planner-table-view tr[data-card-id]')]
        .find(row => row.dataset.cardId === id)?.querySelector<HTMLElement>('.planner-table-task > button');
  }
  useEffect(() => {
    if (!focusMoved || snapshot.cards.find((card) => card.id === focusMoved.cardId)?.columnId !== focusMoved.columnId) return;
    const target = cardTrigger(focusMoved.cardId);
    if (target) { target.focus(); setFocusMoved(null); }
  }, [focusMoved, snapshot.cards, visibleCards, filterColumnId]);

  /** Saving and reading the project again takes a moment. A second click in that time must not add the same once more. */
  async function addOnce<T>(create: () => Promise<T>): Promise<T | null> {
    if (adding.current) return null;
    adding.current = true;
    try { return await mutate(create); } finally { adding.current = false; }
  }

  async function addCard(event: React.FormEvent<HTMLFormElement>, columnId: string) {
    event.preventDefault();
    const created = await addOnce(() => window.studio.createCard({ projectId: snapshot.project.id, columnId, title: title.trim() }));
    if (created) showCreated(created.id, columnId);
  }

  function showCreated(cardId: string, columnId: string) {
    setCreatingIn(null); setTitle(''); setComposer(null);
    if (boardLayout === 'table') {
      setQuery(''); setFilterPriority(''); setFilterLabel(''); area.reset(); setVisibility('active');
      if (filterColumnId !== columnId) setFilterColumnId('');
    }
    openBoardCard(cardId);
  }

  function openBoardCard(cardId: string, showSession = false, sessionId: string | null = null) {
    if (revisionGuard.current && !revisionGuard.current(cardId)) return false;
    setReviewTarget(null);
    setCheckTarget(null);
    if (!selectedId) focusBeforeDrawer.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setFocusSession(showSession);
    setFocusSessionId(sessionId);
    setFromWorkflow(null);
    onSourceCard?.(cardId);
    setSelectedId(cardId);
    return true;
  }

  function openCardWorktree(cardId: string) {
    if (!openBoardCard(cardId)) return;
    setCheckTarget({ kind: 'worktree', cardId, target: 'integration', token: Date.now() });
  }

  function showBoardCard(cardId: string) {
    const card = snapshot.cards.find((item) => item.id === cardId);
    if (!card) return;
    setQuery(''); setFilterColumnId(''); setFilterPriority(''); setFilterLabel(''); area.reset();
    setVisibility(card.archivedAt ? 'archived' : 'active');
    setFocusMoved({ cardId, columnId: card.columnId });
  }

  function closeBoardCard() {
    // The drawer already confirmed. Its workflow return can change views before React unmounts it.
    revisionGuard.current = null;
    setReviewTarget(null);
    setCheckTarget(null);
    // Capture only this board's targets. The next frame may already belong to a different project.
    const targets = [focusBeforeDrawer.current, selectedId && cardTrigger(selectedId),
      document.querySelector<HTMLElement>('.board-search input')];
    focusBeforeDrawer.current = null;
    setFromWorkflow(null);
    setSelectedId(null);
    if (onSourceCard?.(selectedId, true)) return;
    requestAnimationFrame(() => {
      if (document.activeElement && document.activeElement !== document.body) return;
      for (const target of targets) {
        if (!target || target === document.body || !target.isConnected || target.closest('[hidden], [inert]') ||
          target.checkVisibility?.() === false) continue;
        target.focus();
        if (document.activeElement === target) break;
      }
    });
  }

  async function addColumn(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const created = await addOnce(() => window.studio.createColumn({ projectId: snapshot.project.id, name: newColumn.trim() }));
    if (created) setNewColumn('');
  }

  async function saveColumns(next: ColumnPlanEntry[]) {
    try {
      await window.studio.applyColumnPlan({ projectId: snapshot.project.id, workspaceId: snapshot.team?.workspaceId ?? null,
        expectedOrder: snapshot.columnOrderRevision!, columns: next });
    } finally { await mutate(async () => null); }
  }

  function columnFlow(columnId: string, onSelectCard: (cardId: string) => void) {
    const column = columns.find((item) => item.id === columnId)!;
    return <ColumnFlowSettings key={columnId} language={language} column={column} snapshot={snapshot} mutate={mutate} onSelectCard={onSelectCard}>
      <ColumnAgentSettings language={language} column={column} agents={snapshot.agents} mutate={mutate} />
    </ColumnFlowSettings>;
  }

  function columnRemoval(columnId: string) {
    const column = columns.find((item) => item.id === columnId)!;
    const deleteReason = columns.length <= 1 ? t('lastColumn') : snapshot.cards.some((item) => item.columnId === columnId) ? t('hasCards') :
      snapshot.trash?.columnIds.includes(columnId) ? cardTrashText[language].column :
      snapshot.workflows.some((item) => !(isQueueRoute(item) && (snapshot.queue?.state ?? 'off') === 'off') && item.steps.some((step) => step.columnId === columnId)) ? t('inWorkflow') :
      columnNameKey(column.name) === 'to do' && (snapshot.queue?.state ?? 'off') !== 'off' ? t('queueLock') : '';
    return <ColumnRemoval key={columnId} language={language} column={column} mutate={mutate} deleteReason={deleteReason} />;
  }

  async function moveCard(card: Card, columnId: string, approval?: PhaseApproval): Promise<boolean> {
    if (card.archivedAt || card.columnId === columnId) return false;
    const destination = columns.find((column) => column.id === columnId);
    if (!destination) return false;
    setPlacedIds([card.id]);
    const team = snapshot.team;
    const moved = team ? await mutate(async () => {
      const expectedMemberId = memberActivity?.ownerMemberId ?? (await window.studio.hostedTeamMemberActivity(snapshot.project.id))?.ownerMemberId;
      if (!expectedMemberId) return null;
      return window.studio.moveTeamCard({
        workspaceId: team.workspaceId, projectId: snapshot.project.id, expectedMemberId, cardId: card.id, columnId,
        mutationId: crypto.randomUUID(), expectedRevision: team.revisions[card.id]!, expectedAutoStart: destination.autoStart, ...(approval && { approval: { runId: approval.sessionId } }),
      });
    }) : await mutate(() => window.studio.moveCard({ id: card.id, columnId, approval }));
    if (!moved) { setAnnouncement(t('cannotMove', card.title)); return false; }
    setMovedCardId(card.id);
    const launch = 'agentLaunch' in moved ? moved.agentLaunch?.state : destination.autoStart && destination.agentId ? 'started' : null;
    const detail = launch === 'started' ? t('autoStarted')
      : launch === 'failed' ? t('startFailed') : launch ? t('startRequested') : '';
    setAnnouncement(t('moved', card.title, destination.name, detail));
    if (filterColumnId && filterColumnId !== columnId) setFilterColumnId('');
    setFocusMoved({ cardId: card.id, columnId });
    return true;
  }

  async function reorderCard(card: Card, direction: 'up' | 'down'): Promise<void> {
    if (card.archivedAt) return;
    setPlacedIds([card.id]);
    const changed = await mutate(() => window.studio.reorderCard({ id: card.id, direction }));
    setAnnouncement(changed
      ? t('reordered', card.title, columns.find((item) => item.id === card.columnId)?.name ?? t('column'), t(direction))
      : t('reorderFailed', card.title));
  }

  const { boardScroll, draggingCardId, dropTargetColumnId, beginCardDrag, finishCardDrag,
    beginTouchCardDrag, moveTouchCardDrag, endTouchCardDrag, cancelTouchCardDrag, cardClickAllowed, onDrop, glide
  } = useBoardCardDrag(snapshot.cards, moveCard, { bulkMode, enabled: boardLayout === 'kanban' });

  function toggleBulk(id: string) {
    setConfirmBulkArchive(false);
    setConfirmBulkPriority(null);
    setBulkNotice('');
    setBulkIds((previous) => {
      const next = new Set(previous);
      if (next.has(id)) next.delete(id); else if (next.size < 100) next.add(id);
      return next;
    });
  }

  /** Shows the current state afterwards, also when the change was refused because of a newer one. */
  async function changeLabels(action: () => Promise<unknown>) {
    try { await action(); } finally { await mutate(async () => null); }
  }
  function bulkRevisions(ids: string[]) {
    const team = snapshot.team;
    return team ? { expectedRevisions: Object.fromEntries(ids.map((id) => [id, team.revisions[id]!])) } : {};
  }

  async function applyBulk(action: 'move' | 'archive') {
    if (!selectedBulkCards.length || bulkBusy || snapshot.queue?.state === 'running') return;
    if (action === 'move' && (!bulkDestination || !bulkMoveCount)) return;
    const cardIds = selectedBulkCards.map((card) => card.id);
    setBulkBusy(true);
    setPlacedIds(cardIds);
    try {
      const changed = await mutate(() => window.studio.bulkUpdateCards(action === 'move'
        ? { projectId: snapshot.project.id, cardIds, ...bulkRevisions(cardIds), action, columnId: bulkDestinationId }
        : { projectId: snapshot.project.id, cardIds, ...bulkRevisions(cardIds), action }));
      if (!changed) return;
      setBulkIds(new Set());
      setConfirmBulkArchive(false);
      setConfirmBulkPriority(null);
      setBulkNotice(action === 'move'
        ? bulkMoveCount === 1 ? t('movedOne', bulkDestination?.name) : t('bulkMoved', boardCount(language, 'cards', bulkMoveCount), bulkDestination?.name)
        : changed.length === 1 ? t('archivedOne') : t('bulkArchived', boardCount(language, 'cards', changed.length)));
    } finally { setBulkBusy(false); }
  }

  async function applyBulkPriority() {
    const confirmation = confirmBulkPriority;
    if (!confirmation || bulkBusy || snapshot.queue?.state === 'running') return;
    setBulkBusy(true);
    try {
      const changed = await mutate(() => window.studio.bulkUpdateCards({ projectId: snapshot.project.id, cardIds: confirmation.cardIds, ...bulkRevisions(confirmation.cardIds), action: 'priority', priority: confirmation.priority }));
      if (!changed) return;
      setBulkIds(new Set());
      setConfirmBulkPriority(null);
      const label = t(confirmation.priority);
      setBulkNotice(changed.length === 1 ? t('priorityOne', label) : t('priorityChanged', boardCount(language, 'cards', changed.length), label));
    } finally { setBulkBusy(false); }
  }

  const hostedScope = hostedTrashScope(snapshot, memberActivity?.ownerMemberId);
  const refreshTeam = () => { void onTeamCardChanged?.().catch(() => undefined); };
  const trashPlace = (item: { archived: boolean; columnName: string }) => (item.archived ? t('archive') + ' · ' : '') + item.columnName;
  const cardCommands: LocalCardCommands = { snapshot, language, mutate, activity: memberActivity, bulk: bulkMode || bulkBusy,
    onOpenSession: id => openBoardCard(id, true), onAnnounce: setAnnouncement, onNotice: setBulkNotice, onTeamChange: refreshTeam };
  return <ProjectLabelsContext.Provider value={projectLabels}><BoardReviews model={reviews} cards={snapshot.cards} visible={visibleCards} columns={columns}
    preferenceId={snapshot.project.id} blocked={bulkMode || bulkBusy}>
    <div className="board-page">
    <div className="board-project-masthead">
      <div className="board-project-identity"><h2>{snapshot.project.name}</h2><span>{boardCount(language, 'cards', activeCardCount)} · {boardCount(language, 'columns', columns.length)}</span>
        {boardSize.statusBar && runningSessions.length > 0 ? <BoardStatusLine words={boardCount(language, 'agents', runningSessions.length)} count={runningSessions.length}>
          <span className="board-live-divider" aria-hidden="true" />
          {runningSessions.slice(0, 2).map((session, at) => {
            const card = snapshot.cards.find((item) => item.id === session.cardId);
            const agent = snapshot.agents.find((item) => item.id === session.agentId);
            return <button key={session.id} type="button" className={at ? 'board-live-run board-live-second' : 'board-live-run'} onClick={() => openBoardCard(session.cardId, true, session.id)}
              title={t('openAgent', agent?.name ?? t('agent'), card?.title ?? t('task'))}>{agent ? <AgentIdentity agent={agent} /> : t('agent')} <span aria-hidden="true">→</span> <span className="board-live-title">{card?.title ?? t('task')}</span></button>;
          })}
          {runningSessions.length > 2 ? <span className="board-live-second">+{runningSessions.length - 2} {t('more')}</span> : null}
          {decisionCount ? <button className="board-decision-link" type="button" aria-label={openDecisionLabel} onClick={() => onNavigate?.('decisions')}><span className="board-decision-full">{openDecisionLabel}</span><span className="board-decision-short" aria-hidden="true">{decisionCount}{decisionHasMore ? '+' : ''} {t('open')}</span><ArrowRight size={13} aria-hidden="true" /></button> : null}
        </BoardStatusLine> : null}</div>
      {memberActivity && snapshot.team && <HostedAgentExchange language={language} snapshot={snapshot}
        activity={memberActivity} animate={boardLayout === 'kanban' && !selected && !draggingCardId}
        onOpenCard={openBoardCard} />}
      <div className="board-header-tools">
      <BoardStatusMenu language={language} runs={boardSize.statusBar ? [] : runningSessions.map(session => ({ id: session.id,
        label: [snapshot.agents.find(agent => agent.id === session.agentId)?.name ?? t('agent'), snapshot.cards.find(card => card.id === session.cardId)?.title ?? t('task')].join(' · '),
        open: () => openBoardCard(session.cardId, true, session.id) }))}
        decisions={!boardSize.statusBar && decisionCount ? { label: openDecisionLabel, count: decisionCount, open: () => onNavigate?.('decisions') } : null}
        showRuns={boardSize.runs || runsShown ? undefined : () => {
          flushSync(() => setRunsShown(true));
          document.querySelector<HTMLElement>('.board-session-toggle')?.focus();
        }} />
      <QueueSwitchButton snapshot={snapshot} mutate={mutate} language={language} onOpenCard={openBoardCard} onOpenRules={onOpenQueue} />
      <button className="project-pause-button" type="button" aria-label={runPauseState === 'paused' ? t('resume') : runPauseState === 'requested' ? t('pauseRequested') : t('pause')} title={runPauseState === 'paused' ? t('resume') : t('pauseHint')} disabled={runPauseState === 'requested'} onClick={() => void mutate(() => window.studio.setProjectRunPause({ projectId: snapshot.project.id, paused: runPauseState === 'active' }))}>{runPauseState === 'paused' ? <Play size={15} aria-hidden="true" /> : <Pause size={15} aria-hidden="true" />}<span>{runPauseState === 'paused' ? t('resume') : runPauseState === 'requested' ? t('pauseRequested') : t('pause')}</span></button>
        {prompts}
        <BoardTools language={language} pendingArchive={!!hostedScope && memberActivity?.pendingArchiveRequests}
          pendingTrash={!!hostedScope && memberActivity?.pendingTrashRequests}>
          <button type="button" className="secondary-button" aria-haspopup="dialog" onClick={event => {
            event.currentTarget.closest('details')!.open = false;
            setManagedColumn(null);
          }}><Columns3 size={16} aria-hidden />{columnManagerText(language)('title')}</button>
          <button type="button" className="secondary-button" aria-haspopup="dialog" onClick={event => {
            event.currentTarget.closest('details')!.open = false;
            setLabelView('list');
          }}><Tag size={16} aria-hidden />{projectLabelText(language)('title')}</button>
          <BoardSizeButton language={language} />
          {onStarterPack && <StarterPackButton menu onOpen={onStarterPack} />}
          <button type="button" className="secondary-button" onClick={event => {
            event.currentTarget.closest('details')!.open = false;
            setVisibility(visibility === 'archived' ? 'active' : 'archived');
          }}><Archive size={16} aria-hidden />{visibility === 'archived' ? t('activeCards') : t('archive') + ' (' + archivedCount + ')'}</button>
        {!snapshot.team && <CardTrashButton key={'trash-' + snapshot.project.id} language={language} count={snapshot.trash?.count ?? 0}
          source={localTrash(snapshot.project.id, mutate, trashPlace)}
          disabled={bulkMode || bulkBusy} waiting={snapshot.queue?.state === 'running' ? localArchiveText[language].queue : undefined} />}
        {hostedScope && <>
          <TeamCardArchive scope={hostedScope} language={language} disabled={bulkMode || bulkBusy} reviewOnly
            pending={memberActivity?.pendingArchiveRequests} onSaved={refreshTeam} />
          <CardTrashButton team language={language} source={sharedTrash(hostedScope, trashPlace)} pending={memberActivity?.pendingTrashRequests}
            disabled={bulkMode || bulkBusy} waiting={snapshot.queue?.state === 'running' ? localArchiveText[language].queue : undefined}
            onChanged={refreshTeam} />
        </>}
        {!snapshot.team && <ProjectPlanningButton boardMenu scope={{ projectId: snapshot.project.id }} language={language} className="secondary-button"
          disabled={bulkMode || bulkBusy} onApplied={onTeamCardChanged} />}
        <button className="secondary-button" type="button" onClick={(event) => { event.currentTarget.closest('details')!.open = false; setShowTaskDraft(true); }} title={t('prepareHint')}><MessageCircle size={16} /> {t('prepare')}</button><button className="secondary-button" type="button" onClick={(event) => { event.currentTarget.closest('details')!.open = false; importedIdeas.current = false; setShowImport(true); }}><FileJson2 size={16} /> {t('trello')}</button><QaCoveragePanel key={snapshot.project.id} snapshot={snapshot} onOpenQaReport={onOpenQaReport ?? ((cardId) => openBoardCard(cardId))} />
        </BoardTools>
        {visibility !== 'archived' && defaultCreateColumn ? <button className="board-new-task primary-button" type="button" onClick={() => setComposer({ columnId: defaultCreateColumn.id })}><Plus size={16} aria-hidden="true" />{t('newCard')}</button> : null}
      </div>
    </div>
    {movedCardId && <FixedAgentMoved language={language} snapshot={snapshot} cardId={movedCardId} mutate={mutate} onClose={() => setMovedCardId(null)} />}
    <CardReleaseStrip key={'waits-' + snapshot.project.id} language={language} snapshot={snapshot} mutate={mutate} onOpenCard={openBoardCard} />
    <div className={`board-filters${boardLayout === 'table' ? ' is-table' : ''}`} role="search" aria-label={t('filters')}>
      <BoardLayoutSwitch value={boardLayout} onChange={chooseBoardLayout} language={language} />
      <label className="board-search"><Search size={16} aria-hidden="true" /><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder={t('searchHint')} aria-label={t('search')} aria-describedby="board-filter-help" /></label>
      {boardLayout === 'table' ? <div className="board-group-switch" role="group" aria-label={t('group')}><button type="button" aria-pressed={groupBy === 'area'} onClick={() => chooseGrouping('area')}>{t('area')}</button><button type="button" aria-pressed={groupBy === 'stage'} onClick={() => chooseGrouping('stage')}>{t('stage')}</button></div> : null}
      {boardLayout === 'table' ? <label className="board-table-sort"><span>{t('sort')}</span><select value={tableSort} onChange={(event) => chooseTableSort(event.target.value as BoardTableSort)} aria-label={t('sortTable')} title={t('sortHint')}><option value="board">{t('boardOrder')}</option><option value="due">{t('dueSoon')}</option></select></label> : null}
      <FilterBar active={filtersActive && <ActiveFilters language={language} count={visibleCards.length} active={activeFilters}
        reset={() => { setQuery(''); for (const filter of activeFilters) filter.clear(); }} />}>
      <FilterMenu language={language} count={activeFilters.length}>
        <FilterChoice language={language} name={t('priority')} label={t('byPriority')} value={filterPriority} onChange={setFilterPriority}
          options={CARD_PRIORITIES.map(({ value }) => ({ value, name: t(value), mark: <PriorityMark priority={value} /> }))} />
        <FilterChoice language={language} name={t('label')} label={t('byLabel')} value={filterLabel} onChange={setFilterLabel}
          options={labels.map(value => ({ value, name: value, mark: <NamedLabelMark name={value} /> }))} />
        {area.control}
        <FilterChoice language={language} name={t('column')} label={t('byColumn')} value={filterColumnId} onChange={setFilterColumnId}
          options={columns.map(({ id: value, name }) => ({ value, name }))} />
        <FilterChoice language={language} name={t('status')} label={t('byArchive')} value={visibility === 'active' ? '' : visibility}
          onChange={value => setVisibility(value || 'active')} options={(['archived', 'all', 'references'] as const)
            .filter(value => value !== 'references' || references.size || visibility === value).map(value => ({ value, name: statusName(value) }))} />
        <ReviewFilter model={reviews} />
      </FilterMenu>
      <ReviewToggle /></FilterBar>
      {boardLayout === 'kanban' && (selectableCards.length > 0 || filtersActive) ? <button className="board-selection-toggle secondary-button" type="button" aria-pressed={bulkMode} disabled={!bulkMode && !selectableCards.length} onClick={() => { setBulkMode((current) => !current); setBulkIds(new Set()); setConfirmBulkArchive(false); setConfirmBulkPriority(null); setBulkNotice(''); }}>{bulkMode ? t('selectDone') : t('selectCards')}</button> : null}
      {workflowEvidenceError ? <span className="board-workflow-error" role="status">{t('partialWorkflow')} <button type="button" onClick={() => setWorkflowEvidenceRetry((value) => value + 1)}>{t('reload')}</button></span> : null}
      <span id="board-filter-help" className="sr-only">{boardLayout === 'kanban'
        ? t('kanbanHelp')
        : t('tableHelp')}</span>
    </div>
    <ReviewRail />
    {bulkMode && (selectableCards.length > 0 || selectedBulkCards.length > 0) ? <div className="board-bulk-actions" aria-label={t('bulk')}>
      <label className="board-bulk-all"><input type="checkbox" checked={selectableCards.length > 0 && selectedBulkCards.length === selectableCards.length} disabled={selectableCards.length === 0 || selectableCards.length > 100 || bulkBusy} onChange={(event) => { setConfirmBulkArchive(false); setConfirmBulkPriority(null); setBulkNotice(''); setBulkIds(event.target.checked ? new Set(selectableCards.map((card) => card.id)) : new Set()); }} /> {t('selectVisible')}</label>
      <strong>{t('selected', selectedBulkCards.length)}</strong>
      {selectedBulkCards.length ? <><button className="secondary-button small" type="button" onClick={() => { setBulkIds(new Set()); setConfirmBulkArchive(false); setConfirmBulkPriority(null); setBulkNotice(''); }}>{t('clear')}</button>
        <label>{t('destination')} <select aria-label={t('bulkDestination')} value={bulkDestinationId} disabled={bulkBusy || snapshot.queue?.state === 'running'} onChange={(event) => setBulkDestinationId(event.target.value)}>{columns.map((column) => <option key={column.id} value={column.id}>{column.name}</option>)}</select></label>
        <button className="secondary-button small" type="button" disabled={!bulkDestination || !bulkMoveCount || bulkBusy || snapshot.queue?.state === 'running'} onClick={() => void applyBulk('move')}>{t('bulkMove')}</button>
        <button className="secondary-button small" type="button" disabled={bulkBusy || snapshot.queue?.state === 'running'} onClick={() => { setConfirmBulkPriority(null); setConfirmBulkArchive(true); }}>{t('bulkArchive')}</button>
        <details className="board-bulk-more">
          <summary>{t('moreAction')}</summary>
          <div className="board-bulk-more-body">
            <label>{t('priority')} <select aria-label={t('bulkPriority')} value={bulkPriority} disabled={bulkBusy || snapshot.queue?.state === 'running'} onChange={(event) => { setBulkPriority(event.target.value as CardPriority | ''); setConfirmBulkPriority(null); }}>
              <option value="">{t('choose')}</option>
              {CARD_PRIORITIES.map((item) => <option key={item.value} value={item.value}>{t(item.value)}</option>)}
            </select></label>
            <button className="secondary-button small" type="button" disabled={!bulkPriorityCount || bulkBusy || snapshot.queue?.state === 'running'} onClick={() => {
              if (!bulkPriority || !bulkPriorityCount) return;
              setConfirmBulkArchive(false);
              setConfirmBulkPriority({ cardIds: selectedBulkCards.map((card) => card.id), priority: bulkPriority, changeCount: bulkPriorityCount });
            }}>{t('reviewPriority')}</button>
            {bulkPriority && !bulkPriorityCount ? <span className="board-bulk-note">{t('samePriority')}</span> : null}
            <button className="secondary-button small" type="button" disabled={bulkBusy || snapshot.queue?.state === 'running'} aria-haspopup="dialog" onClick={() => {
              setConfirmBulkArchive(false); setConfirmBulkPriority(null); setBulkNotice('');
              setLabelView({ cardIds: selectedBulkCards.map(card => card.id) });
            }}>{projectLabelText(language)('assign')}</button>
            {canChangeReferences(snapshot, memberActivity?.ownerMemberId) && <button className="secondary-button small" type="button" disabled={bulkBusy} aria-haspopup="dialog" onClick={() => {
              setConfirmBulkArchive(false); setConfirmBulkPriority(null); setBulkNotice('');
              setBulkReference({ action: bulkReferenceAction, cardIds: selectedBulkCards.map(card => card.id) });
            }}>{referenceText(language)(bulkReferenceAction)} …</button>}
            {bulkReferenceAction === 'restore' && !!knowledge && <button className="secondary-button small" type="button" disabled={bulkBusy} aria-haspopup="dialog" onClick={() => {
              setConfirmBulkArchive(false); setConfirmBulkPriority(null); setBulkNotice('');
              setBulkKnowledge(selectedBulkCards.map(card => card.id));
            }}>{knowledgeText(language)('release')} …</button>}
          </div>
        </details>
      </> : null}
      {selectedBulkCards.length ? <span className="board-bulk-note">{t('noAuto')}</span> : null}
      {selectableCards.length > 100 ? <span role="status">{t('limit')}</span> : null}
      {snapshot.queue?.state === 'running' ? <span role="status">{t('pauseQueue')}</span> : null}
    </div> : null}
    {confirmBulkArchive && selectedBulkCards.length ? <BulkArchiveConfirmation language={language} count={selectedBulkCards.length} busy={bulkBusy} onConfirm={() => void applyBulk('archive')} onCancel={() => setConfirmBulkArchive(false)} /> : null}
    {confirmBulkPriority ? <BulkPriorityConfirmation language={language} selectedCount={confirmBulkPriority.cardIds.length} changeCount={confirmBulkPriority.changeCount} priorityLabel={t(confirmBulkPriority.priority)} busy={bulkBusy} onConfirm={() => void applyBulkPriority()} onCancel={() => setConfirmBulkPriority(null)} /> : null}
    {bulkKnowledge && knowledge && <KnowledgeDialog source={knowledge} cardIds={bulkKnowledge} language={language}
      onDone={(_, notice) => { setBulkIds(new Set()); setBulkNotice(notice); }} dismiss={() => setBulkKnowledge(undefined)} />}
    {bulkReference && <CardReferenceDialog snapshot={snapshot} {...bulkReference} language={language} mutate={mutate}
      ownerMemberId={memberActivity?.ownerMemberId} onTeamChange={refreshTeam}
      onDone={notice => { setBulkIds(new Set()); setBulkNotice(notice); }} dismiss={() => setBulkReference(undefined)} />}
    {bulkNotice ? <p className="board-bulk-result" role="status">{bulkNotice}</p> : null}
    <p className="sr-only" role="status" aria-live="polite">{announcement}</p>
    {boardLayout === 'kanban' ? <ColumnOrder columns={columns} language={language} revision={snapshot.columnOrderRevision}
      scope={JSON.stringify([snapshot.project.id, snapshot.team?.workspaceId])}
      enabled={!filterColumnId && !bulkMode && !bulkBusy && !draggingCardId && snapshot.queue?.state !== 'running' &&
        (!snapshot.team || !!memberActivity?.ownerMemberId) && typeof window !== 'undefined' && typeof window.studio?.reorderColumn === 'function'}
      move={async request => {
        const result = await mutate(() => window.studio.reorderColumn({ ...request, projectId: snapshot.project.id,
          workspaceId: snapshot.team?.workspaceId ?? null }));
        return result?.id === request.id && result.projectId === snapshot.project.id &&
          result.position === columns.find(item => item.id === request.targetColumnId)?.position;
      }}><BoardScroll language={language} scrollRef={boardScroll}>
      {visibleColumns.map((column, index) => <BoardColumn key={column.id} keepOpen={visibleColumns.length === 1 || (!hasActiveCards && index === 0)} show={[selectedId, focusMoved?.cardId, ...placedIds]} reportedRuns={reportedRuns} language={language} coordinationByCard={memberActivity?.coordinationByCard} column={column} columns={columns} cards={visibleCards.filter((card) => card.columnId === column.id).sort(compareCardOrder)} snapshot={snapshot} projectMembers={projectMembers} workflowEvidence={workflowEvidence} emptyMessage={firstPlan && !hasActiveCards && !filtersActive ? null : boardEmptyMessage(index, hasActiveCards, filtersActive, language)}
        emptyAction={index === 0 && !hasActiveCards && !filtersActive && visibility !== 'archived' ? <>
          {firstPlan && <PlanFromBoard language={language} {...firstPlan} />}
          {onStarterPack && <StarterPackButton onOpen={onStarterPack} />}</> : null} onSelect={openBoardCard} commands={cardCommands} onMove={moveCard} onReorder={reorderCard} settingsOpen={managedColumn === column.id} onSettings={() => setManagedColumn(column.id)} onDrop={onDrop} onCardDragStart={beginCardDrag} onCardDragEnd={finishCardDrag} onCardPointerDown={beginTouchCardDrag} onCardPointerMove={moveTouchCardDrag} onCardPointerUp={endTouchCardDrag} onCardPointerCancel={cancelTouchCardDrag} cardClickAllowed={cardClickAllowed} draggingCardId={draggingCardId} isDropTarget={dropTargetColumnId === column.id} onCreate={() => { setCreatingIn(column.id); setTitle(''); }} canCreate={visibility !== 'archived'} mutate={mutate} bulkMode={bulkMode} bulkIds={bulkIds} onToggleBulk={toggleBulk}>
        {creatingIn === column.id && visibility !== 'archived' ? <form className="new-card-form" onSubmit={(event) => void addCard(event, column.id)}><input autoFocus required maxLength={160} value={title} onChange={(event) => setTitle(event.target.value)} placeholder={t('taskName')} aria-label={t('newCard')} /><div className="inline-actions"><button className="primary-button small" type="submit">{t('addTask')}</button><button className="text-button" type="button" onClick={() => setComposer({ columnId: column.id, title })}>{taskComposerText(language)('more')}</button><button className="icon-button" type="button" onClick={() => setCreatingIn(null)} aria-label={t('cancel')}><X size={15} /></button></div></form> : null}
      </BoardColumn>)}
      {visibility !== 'archived' && !filterColumnId ? <form className="new-column-form" onSubmit={(event) => void addColumn(event)}><span><Plus size={17} /> {t('addColumn')}</span><input value={newColumn} onChange={(event) => setNewColumn(event.target.value)} placeholder={t('columnName')} aria-label={t('newColumn')} maxLength={80} required /><button className="secondary-button small" type="submit">{t('create')}</button></form> : null}
    </BoardScroll><BoardGlide cards={snapshot.cards} {...glide} /></ColumnOrder> : <div className="board-table-content">
      <PlannerTableView commands={cardCommands} reportedRuns={reportedRuns} coordinationByCard={memberActivity?.coordinationByCard} cards={visibleCards} columns={columns} sessions={snapshot.sessions} projectMembers={projectMembers}
        groupBy={groupBy} sortBy={tableSort} language={language} onOpenCard={openBoardCard}
        onSavePlanning={async (cardId, area, nextStep, plannedDueDate) => Boolean(await mutate(() => window.studio.updateCard({ id: cardId, planningArea: area, nextStep, plannedDueDate })))}
        onSavePriority={async (cardId, priority) => Boolean(await mutate(() => window.studio.updateCard({ id: cardId, priority })))} />
    </div>}
    <BoardViewGlide layout={boardLayout} view={JSON.stringify([query.trim(), activeFilters.map(item => item.name), groupBy, tableSort])} />
    <BoardDependencyTrace language={language} projectId={snapshot.project.id} cards={snapshot.cards} onOpenCard={openBoardCard} />
    {(boardSize.runs || runsShown) && <BoardSessionDock language={language} key={snapshot.project.id} snapshot={snapshot} memberActivity={memberActivity}
      memberActivityError={memberActivityError}
      teamPresence={teamPresence} workflowEvidence={workflowEvidence} startOpen={runsShown}
      onOpenSession={(cardId, sessionId) => openBoardCard(cardId, true, sessionId)}
      onOpenMemberCard={(cardId) => openBoardCard(cardId)} onShowCard={showBoardCard} onOpenTeamCard={onOpenTeamCard}
      onOpenQaReport={onOpenQaReport} />}
    {selected ? <ViewBoundary about={selected.id} place="card" onCloseCard={closeBoardCard}><CardPanel onOpenAgents={onOpenAgents} onOpenProjectSettings={onOpenProjectSettings} onOpenWorkChat={onOpenWorkChat} onOpenPrivateChat={onOpenPrivateChat} onOpenTeamChat={onOpenTeamCard} coordinationByCard={memberActivity?.coordinationByCard} card={selected} snapshot={snapshot} mutate={mutate}
      registerRevisionGuard={registerRevisionGuard} onOpenHistory={onOpenHistory}
      focusDesignReview={checkTarget?.cardId === selected.id && checkTarget.kind === 'design' ? checkTarget : null}
      focusDisclosureReview={checkTarget?.cardId === selected.id && checkTarget.kind === 'disclosure' ? checkTarget : null}
      teamReviewFocus={reviewTarget?.cardId === selected.id ? reviewTarget : null} onTeamCardChanged={onTeamCardChanged}
      ownerMemberId={memberActivity?.ownerMemberId}
      onBackToWorkflow={fromWorkflow && onReturnToWorkflow && !snapshot.team && snapshot.workflows.some(flow =>
        flow.id === fromWorkflow && flow.projectId === snapshot.project.id) ? () => onReturnToWorkflow(fromWorkflow) : undefined}
      onClose={closeBoardCard} onOpenCard={openBoardCard} onOpenWorktree={openCardWorktree} onOpenIdea={onOpenIdea} onOpenWhiteboard={onOpenWhiteboard} onOpenDesign={onOpenDesign} onOpenDesignOverview={onOpenDesignOverview} onOpenBrowser={onOpenBrowser} focusSession={focusSession} focusSessionId={focusSessionId} focusReviewComment={openCard?.id === selected.id && openCard.reviewCommentId ? { id: openCard.reviewCommentId, token: openCard.token } : null}
      focusWorktree={checkTarget?.cardId === selected.id && checkTarget.kind === 'worktree' && (!snapshot.team || checkTarget.target === 'adopt') && !selected.archivedAt
        ? checkTarget : undefined}
      focusQaSetup={openCard?.id === selected.id && openCard.qaSetup ? openCard.token : undefined} focusQaReport={openCard?.id === selected.id && openCard.qaReportId ? { id: openCard.qaReportId, token: openCard.token } : null} /></ViewBoundary> : null}
    {managedColumn !== undefined && columns.length > 0 && snapshot.columnOrderRevision ? <ColumnManager key={'columns-' + snapshot.project.id} language={language} source={snapshot.project.name} team={Boolean(snapshot.team)}
      queue={snapshot.queue?.state ?? 'off'} revision={snapshot.columnOrderRevision} focusId={managedColumn ?? undefined}
      columns={columns.map((column) => ({ ...column, startsAgent: column.autoStart && Boolean(column.agentId),
        cards: snapshot.cards.filter((card) => card.columnId === column.id && !card.archivedAt).length }))}
      save={saveColumns} details={(columnId, leave) => columnFlow(columnId, (cardId) => leave(() => { setManagedColumn(undefined); openBoardCard(cardId); }))} removal={columnRemoval}
      onClose={() => setManagedColumn(undefined)} returnTo={() => columnSettingsButton(managedColumn)} /> : null}
    {labelView === 'list' && <ProjectLabelManager labels={projectLabels} project={snapshot.project.name} language={language} place={snapshot.team ? 'host' : 'own'}
      save={change => changeLabels(() => window.studio.saveProjectLabel({ projectId: snapshot.project.id, ...change }))}
      remove={({ id, revision, cards }) => changeLabels(() => window.studio.deleteProjectLabel({ projectId: snapshot.project.id, id, revision, cards }))}
      onClose={() => setLabelView(undefined)} returnTo={() => columnSettingsButton()} />}
    {typeof labelView === 'object' && <CardLabelAssignment cards={snapshot.cards.filter(card => labelView.cardIds.includes(card.id)).map(card => card.labels)} catalog={projectLabels} language={language}
      apply={async (add, remove) => {
        const { cardIds } = labelView;
        await changeLabels(() => window.studio.bulkUpdateCards({ projectId: snapshot.project.id, cardIds, ...bulkRevisions(cardIds), action: 'labels', add, remove }));
        setBulkIds(new Set());
        setBulkNotice(projectLabelText(language)('applied', boardCount(language, 'cards', cardIds.length)));
      }} onClose={() => setLabelView(undefined)} returnTo={() => document.querySelector<HTMLElement>('.board-bulk-more > summary, .board-selection-toggle')} />}
    {composer && columns.length > 0 ? <LocalTaskComposer key={'new-' + snapshot.project.id} snapshot={snapshot} language={language} columnId={composer.columnId} title={composer.title}
      refresh={() => mutate(async () => null)} onClose={() => setComposer(null)} onCreated={showCreated} /> : null}
    {showTaskDraft ? <TaskDraftAssistant key={snapshot.project.id} snapshot={snapshot} mutate={mutate} initialDraft={resumedTaskDraft.current} onOpenAgents={onTaskDraftOpenAgents} onClose={() => setShowTaskDraft(false)} onCreated={(card) => { setShowTaskDraft(false); openBoardCard(card.id); }} /> : null}
    {showImport ? <TrelloImportPanel key={snapshot.project.id} projectId={snapshot.project.id} columns={columns} mutate={mutate} destination="ideas" onIdeasImported={async () => { importedIdeas.current = true; }} onBoardImported={() => { importedIdeas.current = false; setShowImport(false); }} onClose={() => { setShowImport(false); const goToIdeas = importedIdeas.current; importedIdeas.current = false; if (goToIdeas) onNavigate?.('ideas'); }} /> : null}
  </div></BoardReviews></ProjectLabelsContext.Provider>;
}

export function BulkArchiveConfirmation({ language = 'de', count, busy, onConfirm, onCancel }: { language?: LanguagePreference; count: number; busy: boolean; onConfirm: () => void; onCancel: () => void }) {
  const t = boardLabels(language);
  return <div className="board-bulk-confirm" role="group" aria-label={t('confirmArchive')}><strong>{t('archiveQuestion', boardCount(language, 'cards', count))}</strong><span>{t('restore')}</span><button className="primary-button small" type="button" disabled={busy} onClick={onConfirm}>{t('confirmArchive')}</button><button className="secondary-button small" type="button" disabled={busy} onClick={onCancel}>{t('cancel')}</button></div>;
}

export function BulkPriorityConfirmation({ language = 'de', selectedCount, changeCount, priorityLabel, busy, onConfirm, onCancel }: { language?: LanguagePreference; selectedCount: number; changeCount: number; priorityLabel: string; busy: boolean; onConfirm: () => void; onCancel: () => void }) {
  const t = boardLabels(language);
  return <div className="board-bulk-confirm" role="group" aria-label={t('confirmPriority')}>
    <strong>{t('priorityQuestion', boardCount(language, 'cards', selectedCount), priorityLabel)}</strong>
    <span>{t(changeCount === 1 ? 'changeOne' : 'changeMany', changeCount)}</span>
    <button className="primary-button small" type="button" disabled={busy} onClick={onConfirm}>{t('setPriority')}</button>
    <button className="secondary-button small" type="button" disabled={busy} onClick={onCancel}>{t('cancel')}</button>
  </div>;
}

function compareCardOrder(a: Card, b: Card): number {
  return a.position - b.position || a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id);
}

function BoardColumn({ keepOpen, show, reportedRuns, coordinationByCard, language, column, columns, cards, snapshot, projectMembers, workflowEvidence, emptyMessage, emptyAction, onSelect, commands, onMove, onReorder, settingsOpen, onSettings, onDrop, onCardDragStart, onCardDragEnd, onCardPointerDown, onCardPointerMove, onCardPointerUp, onCardPointerCancel, cardClickAllowed, draggingCardId, isDropTarget, onCreate, canCreate, mutate, bulkMode, bulkIds, onToggleBulk, children }: {
  keepOpen: boolean; show: (string | null | undefined)[];
  reportedRuns: ReadonlyMap<string, string>;
  coordinationByCard?: HostedTeamMemberActivity['coordinationByCard']; language: LanguagePreference;
  column: Column; columns: Column[]; cards: Card[]; snapshot: ProjectSnapshot; projectMembers: TeamProjectMember[] | null; workflowEvidence: Record<string, WorkflowRunEvidence>; emptyMessage: string | null; emptyAction: ReactNode; onSelect: (id: string) => void; commands: LocalCardCommands;
  onMove: (card: Card, columnId: string, approval?: PhaseApproval) => Promise<boolean>;
  onReorder: (card: Card, direction: 'up' | 'down') => Promise<void>;
  settingsOpen: boolean; onSettings: () => void;
  onDrop: (event: React.DragEvent<HTMLElement>, columnId: string) => void;
  onCardDragStart: (event: React.DragEvent<HTMLButtonElement>, card: Card) => void;
  onCardDragEnd: () => void;
  onCardPointerDown: (event: React.PointerEvent<HTMLButtonElement>, card: Card) => void;
  onCardPointerMove: (event: React.PointerEvent<HTMLButtonElement>, card: Card) => void;
  onCardPointerUp: (event: React.PointerEvent<HTMLButtonElement>, card: Card) => void;
  onCardPointerCancel: (event: React.PointerEvent<HTMLButtonElement>, card: Card) => void;
  cardClickAllowed: (cardId: string) => boolean;
  draggingCardId: string | null; isDropTarget: boolean;
  onCreate: () => void; canCreate: boolean; mutate: Mutate; bulkMode: boolean; bulkIds: Set<string>; onToggleBulk: (id: string) => void; children: React.ReactNode;
}) {
  const t = boardLabels(language);
  const activeOrder = snapshot.cards.filter((card) => card.columnId === column.id && !card.archivedAt).sort(compareCardOrder);
  const columnAgent = snapshot.agents.find((item) => item.id === column.agentId);
  return <ColumnFrame column={column} language={language} dropTarget={isDropTarget} dragging={!!draggingCardId}
    empty={!cards.length && !activeOrder.length} keepOpen={settingsOpen || !!children || keepOpen}
    data-column-id={column.id} data-board-count={cards.length || undefined} data-tint={column.tint ?? 'default'} data-run-mode={column.agentId ? column.autoStart ? 'automatic' : 'manual-agent' : 'manual'} onDragOver={(event) => { if (event.dataTransfer.types.includes('text/card-id')) { event.preventDefault(); event.dataTransfer.dropEffect = 'move'; } }} onDrop={(event) => onDrop(event, column.id)} aria-label={t('columnTitle', column.name)}>
    <header className="column-header"><div className="column-heading"><div className="column-title"><ColumnGrip column={column} /><ColumnIndicator symbol={column.symbol} agent={columnAgent && (column.autoStart ? 'automatic' : 'manual')} label={columnAgent ? column.autoStart ? t('auto') : t('onDemand') : t('noColumnAgent')} /><h3 title={column.purpose}>{column.name}</h3><PhaseMark language={language} rules={snapshot.phaseRules?.[column.id]} /><span className="count-pill">{cards.length}</span></div>{columnAgent ? <span className="column-run-summary"><AgentIdentity agent={columnAgent} /> · {column.autoStart ? t('onMove') : t('manual')}</span> : null}</div><div className="column-header-actions"><button className="column-settings-trigger" type="button" aria-label={t('configure', column.name)} aria-haspopup="dialog" aria-expanded={settingsOpen} title={t('configureColumn')} onClick={onSettings}><Pencil size={16} aria-hidden="true" /></button>{canCreate ? <button className="column-header-add" type="button" aria-label={t('newCardIn', column.name)} title={t('newCard')} onClick={onCreate}><Plus size={16} aria-hidden="true" /></button> : null}</div></header>
    <div className="column-body">
      <ColumnCards cards={cards} show={show} language={language}>{card => {
        const index = activeOrder.findIndex((item) => item.id === card.id);
        return <BoardCard key={card.id} reportedRun={reportedRuns.get(card.id)} language={language} coordination={coordinationByCard?.[card.id]} card={card} column={column} columns={columns} snapshot={snapshot} projectMembers={projectMembers} workflowSignal={cardWorkflowSignal(card.id, snapshot.workflows, workflowEvidence, language, card.title)} onSelect={onSelect} commands={commands} onMove={onMove} onReorder={onReorder} onCardDragStart={onCardDragStart} onCardDragEnd={onCardDragEnd} onCardPointerDown={onCardPointerDown} onCardPointerMove={onCardPointerMove} onCardPointerUp={onCardPointerUp} onCardPointerCancel={onCardPointerCancel} cardClickAllowed={cardClickAllowed} isDragOrigin={draggingCardId === card.id} bulkMode={bulkMode} bulkSelected={bulkIds.has(card.id)} onToggleBulk={onToggleBulk} previousTitle={index > 0 ? activeOrder[index - 1]?.title : undefined} nextTitle={index >= 0 ? activeOrder[index + 1]?.title : undefined} />;
      }}</ColumnCards>
      {children}
      {cards.length === 0 && !children && (emptyMessage || column.purpose) ? <p className="empty-column">{emptyMessage ?? column.purpose}</p> : null}
      {cards.length === 0 && !children && emptyAction}
    </div>
    <footer className="column-footer">{canCreate ? <button className="column-add-task" type="button" aria-label={t('addCardIn', column.name)} onClick={onCreate}><Plus size={17} /> {t('addTaskFooter')}</button> : null}</footer>
  </ColumnFrame>;
}

type ColumnAgentChoice = { agentId: string; model: string; effort: ColumnEffort | '' };
const sameColumnAgent = (a: ColumnAgentChoice, b: ColumnAgentChoice) => a.agentId === b.agentId && a.model.trim() === b.model.trim() && a.effort === b.effort;

/** Agent, model and level of one column. Every choice is saved at once, like the rules below it. */
export function ColumnAgentSettings({ language = 'de', column, agents, mutate }: { language?: LanguagePreference; column: Column; agents: ProjectSnapshot['agents']; mutate: Mutate }) {
  const t = boardLabels(language);
  const saved: ColumnAgentChoice = { agentId: column.agentId ?? '', model: column.model ?? '', effort: column.effort ?? '' };
  // A profile can change its program later. What that program cannot take is cleared with the next save.
  const fitting = (value: ColumnAgentChoice): ColumnAgentChoice => {
    const kind = agents.find((item) => item.id === value.agentId)?.kind;
    return { ...value, model: kind && kind !== 'custom' ? value.model : '', effort: value.effort && agentLevels(kind).includes(value.effort) ? value.effort : '' };
  };
  const choice = useInstantChoice<ColumnAgentChoice>({
    saved, same: sameColumnAgent,
    ready: (value) => !levelNeedsProof(agents.find((item) => item.id === value.agentId), value, null, codex.models, 'card-run'),
    send: ({ agentId, model, effort }) => mutate(() => window.studio.updateColumn({ id: column.id, agentId: agentId || null, autoStart: agentId ? column.autoStart : false, model: model.trim() || null, effort: effort || null })),
  });
  const value = fitting(choice.value), profile = agents.find((item) => item.id === value.agentId);
  const codex = useCodexModels(profile?.kind === 'codex');
  const outdated = !choice.changed && !sameColumnAgent(value, saved);

  return <form className="column-settings" onSubmit={(event) => { event.preventDefault(); void choice.settle(); }} onBlur={() => void choice.settle()}>
    <label>{t('agent')}<select aria-label={t('agentFor', column.name)} value={value.agentId} onChange={(event) => void choice.choose({ agentId: event.target.value, model: '', effort: '' })}><option value="">{t('noAgent')}</option>{agents.filter((item) => item.enabled || item.id === value.agentId).map((item) => <option key={item.id} value={item.id}>{agentOptionLabel(item, item.role, language)}</option>)}</select></label>
    {profile && <AgentModelFields profile={profile} model={value.model} effort={value.effort} codex={codex} place="card-run" name={column.name}
      onModel={(model, effort) => choice.type({ ...value, model, effort })} onEffort={(effort) => void choice.choose({ ...value, effort })} />}
    {profile && (profile.kind === 'custom' || !agentLevels(profile.kind).length) && <small>{t(profile.kind === 'custom' ? 'customModel' : 'noEffort')}</small>}
    {(choice.held || outdated) && <p role="status">{t('notSaved')}{outdated && <>{' '}<button className="text-button" type="button" onClick={() => void choice.choose(value)}>{t('saveAgent')}</button></>}</p>}
  </form>;
}

function BoardCard({ reportedRun, coordination, language, card, column, columns, snapshot, projectMembers, workflowSignal, onSelect, commands, onMove, onReorder, onCardDragStart, onCardDragEnd, onCardPointerDown, onCardPointerMove, onCardPointerUp, onCardPointerCancel, cardClickAllowed, isDragOrigin, bulkMode, bulkSelected, onToggleBulk, previousTitle, nextTitle }: {
  reportedRun?: string;
  coordination?: import('../../shared/team-coordination').TeamCoordinationLink; language: LanguagePreference;
  card: Card; column: Column; columns: Column[]; snapshot: ProjectSnapshot; projectMembers: TeamProjectMember[] | null; workflowSignal: BoardWorkflowSignal | null;
  onSelect: (id: string) => void; commands: LocalCardCommands; onMove: (card: Card, columnId: string, approval?: PhaseApproval) => Promise<boolean>;
  onReorder: (card: Card, direction: 'up' | 'down') => Promise<void>;
  onCardDragStart: (event: React.DragEvent<HTMLButtonElement>, card: Card) => void;
  onCardDragEnd: () => void; isDragOrigin: boolean;
  onCardPointerDown: (event: React.PointerEvent<HTMLButtonElement>, card: Card) => void;
  onCardPointerMove: (event: React.PointerEvent<HTMLButtonElement>, card: Card) => void;
  onCardPointerUp: (event: React.PointerEvent<HTMLButtonElement>, card: Card) => void;
  onCardPointerCancel: (event: React.PointerEvent<HTMLButtonElement>, card: Card) => void;
  cardClickAllowed: (cardId: string) => boolean;
  bulkMode: boolean; bulkSelected: boolean; onToggleBulk: (id: string) => void;
  previousTitle?: string; nextTitle?: string;
}) {
  const t = boardLabels(language);
  const review = useReviewTargets()(card);
  const destinations = moveDestinations(columns, card);
  const [moveOpen, setMoveOpen] = useState(false);
  const [movePosition, setMovePosition] = useState({ top: 0, left: 0 });
  const [destinationId, setDestinationId] = useState(destinations[0]?.id ?? '');
  const [moving, setMoving] = useState(false);
  const [reordering, setReordering] = useState(false);
  const cardButton = useRef<HTMLButtonElement>(null);
  const destinationSelect = useRef<HTMLSelectElement>(null);
  const sessions = snapshot.sessions.filter((session) => session.cardId === card.id);
  const reference = snapshot.references?.includes(card.id);
  const referenceId = reference ? 'board-reference-' + card.id : undefined;
  const viewId = !snapshot.team ? snapshot.project.id : commands.activity?.ownerMemberId
    ? `team:${snapshot.team.workspaceId}:${snapshot.project.id}:${commands.activity.ownerMemberId}` : null;
  const active = sessions.some((session) => session.state === 'running');
  const runningSession = sessions.find((session) => session.state === 'running');
  const waits = runningSession && heldRunLabel(language, runningSession);
  const latestSession = [...sessions].sort((a, b) => b.startedAt.localeCompare(a.startedAt))[0];
  const latestAgent = snapshot.agents.find((item) => item.id === latestSession?.agentId);
  const pause = latestSession?.answerPausedAt ? answerPauseCopy(language) : null;
  const limit = latestSession?.limitWait;
  const cardAgent = agentOfCard(snapshot, card);
  const assignedAgent = snapshot.agents.find((item) => item.id === (runningSession?.agentId ?? (card.archivedAt ? null : cardAgent?.agentId)));
  // An empty card stays quiet. Its last line is there for an agent, a run or something in their way.
  const manager = snapshot.managerCards?.[card.id], watchText = managerWatchText.useText(), points = snapshot.criteriaCounts?.[card.id], proof = snapshot.proofCounts?.[card.id], asks = snapshot.cardQuestions?.[card.id], cardWords = useCardText(), proofWords = pointProofText.useText();
  const hasRunLine = reference ? active || sessions.length > 0 : sessions.length > 0 ||
    Boolean(assignedAgent || reportedRun || snapshot.phaseWaits?.[card.id] || manager?.held) || cardAgent?.problem === 'unreleased';
  const finished = !assignedAgent || assignedAgent.id === latestSession?.agentId
    ? finishedCardRun(snapshot, card, latestSession, column.name) : undefined;
  const destination = destinations.find((item) => item.id === destinationId);
  const onEntry = destination ? agentOfCard(snapshot, card, destination.id) : null;
  const starts = Boolean(destination?.autoStart && destination.agentId) && !reference;
  // The fixed agent cannot start here. Nothing takes its place, so the card stays until that is settled.
  const blocked = starts && onEntry?.source === 'card' && onEntry.problem !== null;
  const approval = destination && moveApproval(snapshot, card, destination.id);

  useEffect(() => { if (moveOpen) destinationSelect.current?.focus(); }, [moveOpen]);
  useEffect(() => {
    if (!moveOpen) return;
    const closeOnScroll = () => setMoveOpen(false);
    document.addEventListener('scroll', closeOnScroll, true);
    window.addEventListener('resize', closeOnScroll);
    return () => { document.removeEventListener('scroll', closeOnScroll, true); window.removeEventListener('resize', closeOnScroll); };
  }, [moveOpen]);
  useEffect(() => { if (destinations.length && !destinations.some((item) => item.id === destinationId)) setDestinationId(destinations[0]!.id); }, [columns, card.columnId, card.archivedAt, destinationId]);

  function closeMove() {
    setMoveOpen(false);
    requestAnimationFrame(() => cardButton.current?.focus());
  }

  function openMove() {
    const rect = cardButton.current?.getBoundingClientRect();
    if (rect) {
      const height = 178;
      setMovePosition({
        top: rect.bottom + 6 + height <= window.innerHeight ? rect.bottom + 6 : Math.max(8, rect.top - height - 6),
        left: Math.max(8, Math.min(rect.left, window.innerWidth - 272)),
      });
    }
    setMoveOpen(true);
  }

  async function submitMove(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!destination || moving || blocked) return;
    setMoving(true);
    const moved = await onMove(card, destination.id, approval);
    setMoving(false);
    if (moved) setMoveOpen(false);
  }

  async function submitReorder(direction: 'up' | 'down') {
    if (reordering || card.archivedAt) return;
    setReordering(true);
    try { await onReorder(card, direction); }
    finally { setReordering(false); }
  }

  return <div className={`board-card-wrap${bulkMode ? ' is-selecting' : ''}${isDragOrigin ? ' is-drag-origin' : ''}`} data-card-id={card.id} {...review.target}>
    {!card.archivedAt && bulkMode ? <label className="board-bulk-card-select"><input type="checkbox" checked={bulkSelected} onChange={() => onToggleBulk(card.id)} aria-label={t('selectBulk', card.title)} /><span className="sr-only">{t('select')}</span></label> : null}
    <ReferenceFace scope={reference ? viewId : null} storage={boardPreferenceStorage} card={card} language={language} reviewing={!!review.check}>{folded =>
    <button ref={cardButton} data-folded={folded || undefined} id={`board-card-${card.id}`} type="button" draggable={!card.archivedAt} onDragStart={(event) => onCardDragStart(event, card)} onDragEnd={onCardDragEnd} onPointerDown={(event) => onCardPointerDown(event, card)} onPointerMove={(event) => onCardPointerMove(event, card)} onPointerUp={(event) => void onCardPointerUp(event, card)} onPointerCancel={(event) => onCardPointerCancel(event, card)} onLostPointerCapture={(event) => onCardPointerCancel(event, card)} className={`task-card${card.archivedAt ? ' archived' : ''}${active ? ' is-running' : ''}`} data-priority={card.priority} data-run-state={latestSession?.state ?? 'none'} data-standstill={runningSession?.standstill?.kind} aria-label={t('openCard', card.title, column.name) + (card.archivedAt ? t('archivedSuffix') : '') + (active ? t('runningSuffix') : '')} aria-describedby={folded ? referenceId : [referenceId, coordination?.openQuestions ? `team-question-${card.id}` : null, card.description ? `board-card-description-${card.id}` : null, workflowSignal ? `board-card-workflow-${card.id}` : null, shownWaitStage(snapshot, card) ? `board-card-waits-${card.id}` : null, card.assigneeMemberId ? `board-card-assignee-${card.id}` : null, !reference && (reportedRun || assignedAgent || latestAgent || manager?.held) ? `board-card-agent-${card.id}` : null].filter(Boolean).join(' ') || undefined} aria-keyshortcuts={destinations.length ? ariaShortcut('moveCard') : undefined} onKeyDown={(event) => { if (destinations.length && isMoveShortcut(event)) { event.preventDefault(); openMove(); } }} onClick={(event) => { if (cardClickAllowed(card.id)) onSelect(card.id); else event.preventDefault(); }} {...review.button}>
      {review.check}
      {reference && <ReferenceMark id={referenceId} language={language} />}
      {folded ? <strong title={card.title}>{card.title}</strong> : <>
      <span className="task-card-grip" aria-hidden="true">{card.archivedAt ? <Archive size={15} /> : <GripVertical size={15} />}</span>
      {workflowSignal ? <BoardWorkflowMarkers language={language} cardId={card.id} signal={workflowSignal} /> : null}
      <span className="task-card-kicker"><span title={t('cardId', card.id)}>#{card.id.slice(0, 6)}</span>{manager && <span className="task-card-manager">{watchText('Vom Manager')}</span>}{asks ? <span className="task-card-asks" title={cardQuestionText.text(language, '{0} {0|offene Frage|offene Fragen} vor dem Start', asks)}><CircleHelp size={13} aria-hidden="true" />{asks}</span> : null}{proof ? <span className="task-card-points" title={proofWords('Fundstellen für {0} von {1} {1|Punkt|Punkten}', proof.shown, proof.of)}><MapPin size={13} aria-hidden="true" />{proof.shown}/{proof.of}</span>
        : points ? <span className="task-card-points" title={cardWords('Fertig, wenn … ({0})', points)}><ListChecks size={13} aria-hidden="true" />{points}</span> : null}<CardPriorityMark priority={card.priority} label={t(card.priority)} /></span>
      <strong>{card.title}</strong>
      <TeamQuestionHint cardId={card.id} link={coordination} language={language} />
      <CardWaitsLine language={language} snapshot={snapshot} card={card} />
      {card.archivedAt ? <span className="task-card-archive-label">{t('archived')}</span> : null}
      <BoardCardLabels labels={card.labels} />
      {card.description ? <span className="task-card-description" id={`board-card-description-${card.id}`}>{cardExcerpt(card.description)}</span> : null}
      {card.assigneeMemberId ? <span id={`board-card-assignee-${card.id}`} className="task-card-assignee-row"><TeamCardAssigneeIdentity language={language} memberId={card.assigneeMemberId} members={projectMembers} /></span> : null}
      {hasRunLine ? <span className="task-card-footer">
        <span><span className="task-card-agent-state" title={runningSession?.standstill ? standstillLine(language, runningSession.standstill) : reportedRun ?? (limit ? limitReason(language, limit) : pause?.saved)} id={`board-card-agent-${card.id}`}>{active
          ? <>{assignedAgent ? <AgentIdentity agent={assignedAgent} /> : t('agent')} {waits ? `· ${waits}` : t('working')}</>
          : reference ? null
          : reportedRun ? reportedRun
          : limit ? <span className="task-card-limit">{limitSummary(language, limit)}</span>
          : pause ? <>{latestAgent ? <AgentIdentity agent={latestAgent} /> : t('agent')} · {pause.paused} · {pause.openQuestion}</>
          : snapshot.phaseWaits?.[card.id] ? <>{assignedAgent && <><AgentIdentity agent={assignedAgent} /> </>}{phaseRulesCopy(language)('tileWaits')}</>
          : manager?.held ? watchText('wartet auf deinen Start')
          : latestSession?.state === 'failed' || latestSession?.state === 'stopped'
            ? <>{latestAgent ? <AgentIdentity agent={latestAgent} /> : t('agent')} · {latestSession.state === 'failed' ? t('failed') : t('stopped')}</>
            : finished === 'finishedWaits' ? <span className="task-card-finished"><CircleCheck size={13} aria-hidden="true" />{t(finished)}</span>
            : finished ? t(finished)
            : cardAgent?.problem === 'unreleased' ? `${agentKindName(cardAgent.kind!, language)} · ${cardAgentCopy(language)('unreleasedShort')}`
            : assignedAgent ? <><AgentIdentity agent={assignedAgent} /> {cardAgent?.source === 'card' ? '· ' + cardAgentCopy(language)(cardAgent.problem ? 'unavailable' : 'fixedShort') : column.autoStart ? '· ' + t('onMove') : '· ' + t('ready')}</>
              : t('runDone')}</span></span>
        {!active && sessions.length > 0 ? <span className="task-card-run-count">{boardCount(language, 'runs', sessions.length)}</span> : null}
      </span> : null}
      </>}
    </button>}</ReferenceFace>
    <ReviewMarks id={card.id} />
    <LocalCardMenu card={card} commands={commands} disabled={moving || reordering || !!review.check}>{dismiss => <>
      {!card.archivedAt && destinations.length ? <button type="button" onClick={() => { dismiss(); openMove(); }}>{t('move')} <ShortcutKeys id="moveCard" language={language} /></button> : null}
      {!card.archivedAt && previousTitle ? <button type="button" disabled={reordering} onClick={() => { dismiss(); void submitReorder('up'); }}><ArrowUp size={15} aria-hidden="true" /> {t('before', previousTitle)}</button> : null}
      {!card.archivedAt && nextTitle ? <button type="button" disabled={reordering} onClick={() => { dismiss(); void submitReorder('down'); }}><ArrowDown size={15} aria-hidden="true" /> {t('after', nextTitle)}</button> : null}
    </>}</LocalCardMenu>
    {moveOpen && destination ? createPortal(<form className="card-move-form card-move-popover" style={movePosition} id={`board-move-${card.id}`} onSubmit={(event) => void submitMove(event)} onKeyDown={(event) => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); closeMove(); } }}><label htmlFor={`board-destination-${card.id}`}>{t('targetFor', card.title)}</label><select ref={destinationSelect} id={`board-destination-${card.id}`} value={destinationId} disabled={moving} onChange={(event) => setDestinationId(event.target.value)}>{destinations.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select><FixedAgentHint language={language} snapshot={snapshot} card={card} columnId={destination.id} />{starts && !blocked ? <WorkspaceMoveHint language={language} snapshot={snapshot} card={card} /> : null}<PhaseMoveHint language={language} snapshot={snapshot} card={card} column={destination} />{starts && !blocked ? <p className="card-move-warning" id={`board-move-warning-${card.id}`}>{t('autoWarning')} {onEntry?.agent ? <AgentIdentity agent={onEntry.agent} /> : t('columnAgent')}{t('autoSuffix')}</p> : null}<div className="card-move-actions"><button className="primary-button small" type="submit" disabled={moving || blocked} aria-describedby={starts && !blocked ? `board-move-warning-${card.id}` : undefined}>{approval ? phaseRulesCopy(language)('approveMove') : t('moveTo', destination.name)}</button><button className="secondary-button small" type="button" onClick={closeMove} disabled={moving}>{t('cancel')}</button></div></form>, document.body) : null}
  </div>;
}
