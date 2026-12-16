import { AgentIdentity, agentOptionLabel } from './AgentIdentity';
import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Archive, ArrowDown, ArrowRight, ArrowUp, Copy, FileJson2, FolderOpen, GripVertical, Layers2, MessageCircle, MoreHorizontal, Pause, Pencil, Play, Plus, Search, Terminal, X } from 'lucide-react';
import type { Card, CardPriority, Column, ColumnEffort, ProjectSnapshot } from '../../shared/types';
import { TeamQuestionHint } from './TeamQuestionHint';
import { memberRunReportLabel } from '../member-run-freshness';
import type { HostedTeamMemberActivity } from '../../main/team-local-service';
import type { TeamPresenceMember } from '../../shared/team-presence';
import type { TeamProjectMember } from '../../main/team-remote-client';
import type { WorkflowRunEvidence } from '../../shared/workflow-evidence';
import { CARD_PRIORITIES } from '../../shared/card-metadata';
import { COLUMN_EFFORTS } from '../../shared/column-settings';
import type { Mutate } from './shared';
import { CardPanel } from './CardPanel';
import type { TeamReviewFocus } from './CardTeamDraftSection';
import { TrelloImportPanel } from './TrelloImportPanel';
import { TaskDraftAssistant, type TaskDraftState } from './TaskDraftAssistant';
import { QaCoveragePanel } from './QaCoveragePanel';
import { ColumnSettingsSheet } from './ColumnSettingsSheet';
import { BoardDependencyTrace } from './BoardDependencyTrace';
import { BoardSessionDock } from './BoardSessionDock';
import { PlannerTableView } from './PlannerTableView';
import { BoardWorkflowMarkers } from './BoardWorkflowMarkers';
import { TeamCardAssigneeIdentity } from './TeamCardAssigneeIdentity';
import { cardWorkflowSignal, type BoardWorkflowSignal } from '../board-workflow-signals';
import { filterBoardCards, type BoardVisibility } from '../board-filters';
import type { LanguagePreference } from '../language';
import { boardPreferenceStorage, readBoardGrouping, readBoardLayout, readBoardTableSort, saveBoardGrouping, saveBoardLayout, saveBoardTableSort, type BoardLayout, type BoardTableSort } from '../board-view-preference';
import { publishBoardCardLocation } from '../team-presence-location';
import '../board-metadata.css';
import '../board-bulk.css';
import '../column-order.css';
import '../column-settings.css';
import '../board-refine.css';
import '../board-card-actions.css';
import { BoardScroll } from './BoardScroll';
import { BoardLayoutSwitch } from './BoardLayoutSwitch';

interface Props {
  teamReviewFocus?: TeamReviewFocus | null;
  onTeamCardChanged?: () => Promise<void>;
  snapshot: ProjectSnapshot; mutate: Mutate; language?: LanguagePreference; openCard?: { id: string; token: number; reviewCommentId?: string; qaReportId?: string; designReviewId?: string; disclosureReviewId?: string; qaSetup?: boolean } | null; decisionCount?: number | null; decisionHasMore?: boolean; onNavigate?: (view: 'ideas' | 'workflows' | 'decisions') => void; onOpenIdea?: (id: string) => void; onOpenWhiteboard?: (nodeId: string) => void; onOpenDesignOverview?: () => void; onOpenDesign?: (cardId: string) => void; onOpenBrowser?: () => void; onOpenQaReport?: (cardId: string, reportId: string) => void; teamPresence?: TeamPresenceMember[]; onOpenPrivateChat?: (cardId: string) => void; onOpenTeamCard?: (cardId: string) => void; resumeTaskDraft?: TaskDraftState | null; onResumeTaskDraftConsumed?: () => void; onTaskDraftOpenAgents?: (draft: TaskDraftState) => void
}

interface TouchCardDrag { pointerId: number; cardId: string; sourceColumnId: string; startX: number; startY: number; x: number; y: number; active: boolean }

export function isMoveShortcut(event: Pick<React.KeyboardEvent, 'key' | 'altKey' | 'ctrlKey' | 'metaKey' | 'shiftKey'>): boolean {
  return event.key.toLocaleLowerCase() === 'm' && !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey;
}

export function moveDestinations(columns: Column[], card: Card): Column[] {
  return card.archivedAt ? [] : columns.filter((column) => column.id !== card.columnId);
}

export function boardEmptyMessage(index: number, hasActiveCards: boolean, filtersActive: boolean): string | null {
  if (filtersActive) return 'Keine passenden Karten';
  if (hasActiveCards) return null;
  return index === 0 ? 'Erstelle unten deine erste Aufgabe. Verschiebe sie später zwischen den Spalten.' : null;
}

export function BoardView({ snapshot, mutate, language = 'de', openCard, teamReviewFocus, onTeamCardChanged, decisionCount, decisionHasMore, onNavigate, onOpenIdea, onOpenWhiteboard, onOpenDesign, onOpenDesignOverview, onOpenBrowser, onOpenQaReport, teamPresence, onOpenPrivateChat, onOpenTeamCard, resumeTaskDraft, onResumeTaskDraftConsumed, onTaskDraftOpenAgents }: Props) {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [reviewTarget, setReviewTarget] = useState<TeamReviewFocus | null>(null);
  const [checkTarget, setCheckTarget] = useState<{ kind: 'design' | 'disclosure'; cardId: string; id: string; token: number } | null>(null);
  const [boardLayout, setBoardLayout] = useState<BoardLayout>(() => readBoardLayout(boardPreferenceStorage(), snapshot.project.id));
  const [groupBy, setGroupBy] = useState<'area' | 'stage'>(() => readBoardGrouping(boardPreferenceStorage(), snapshot.project.id));
  const [tableSort, setTableSort] = useState<BoardTableSort>(() => readBoardTableSort(boardPreferenceStorage(), snapshot.project.id));
  const [focusSession, setFocusSession] = useState(false);
  const [focusSessionId, setFocusSessionId] = useState<string | null>(null);
  const [creatingIn, setCreatingIn] = useState<string | null>(null);
  const [title, setTitle] = useState('');
  const [newColumn, setNewColumn] = useState('');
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
  const [bulkNotice, setBulkNotice] = useState('');
  const [bulkMode, setBulkMode] = useState(false);
  const [bulkIds, setBulkIds] = useState<Set<string>>(() => new Set());
  const [bulkDestinationId, setBulkDestinationId] = useState('');
  const [bulkPriority, setBulkPriority] = useState<CardPriority | ''>('');
  const [bulkBusy, setBulkBusy] = useState(false);
  const [confirmBulkArchive, setConfirmBulkArchive] = useState(false);
  const [confirmBulkPriority, setConfirmBulkPriority] = useState<{ cardIds: string[]; priority: CardPriority; changeCount: number } | null>(null);
  const [focusMoved, setFocusMoved] = useState<{ cardId: string; columnId: string } | null>(null);
  const [draggingCardId, setDraggingCardId] = useState<string | null>(null);
  const [dropTargetColumnId, setDropTargetColumnId] = useState<string | null>(null);
  const dragPreview = useRef<HTMLElement | null>(null);
  const dragOffset = useRef({ x: 0, y: 0 });
  const dragLastPointerX = useRef(0);
  const dragSourceColumnId = useRef<string | null>(null);
  const touchDrag = useRef<TouchCardDrag | null>(null);
  const touchScrollFrame = useRef<number | null>(null);
  const suppressCardClick = useRef<{ cardId: string; until: number } | null>(null);
  const boardScroll = useRef<HTMLDivElement>(null);
  const landingFrom = useRef<{ cardId: string; columnId: string; left: number; top: number } | null>(null);
  const [workflowEvidence, setWorkflowEvidence] = useState<Record<string, WorkflowRunEvidence>>({});
  const [workflowEvidenceError, setWorkflowEvidenceError] = useState(false);
  const [workflowEvidenceRetry, setWorkflowEvidenceRetry] = useState(0);
  const [memberActivity, setMemberActivity] = useState<HostedTeamMemberActivity | null>(null);
  const reportedRuns = new Map<string, string>();
  // The host receives newest-first reports. Never infer a local session or a new assignment from a member report.
  for (const run of memberActivity?.runs ?? []) {
    if (memberActivity && !reportedRuns.has(run.cardId)) {
      const status = memberRunReportLabel(run.state, run.updatedAt, memberActivity.observedAt, run.stopRequestedAt, language === 'en');
      reportedRuns.set(run.cardId, `${status} · ${run.actorName}`);
    }
  }
  const [memberActivityError, setMemberActivityError] = useState(false);
  const [memberRoster, setMemberRoster] = useState<{ projectId: string; members: TeamProjectMember[] | null } | null>(null);
  const focusBeforeDrawer = useRef<HTMLElement | null>(null);
  const activeWorkflows = snapshot.workflows.filter((item) => item.state === 'running' || item.state === 'paused');
  const workflowEvidenceKey = JSON.stringify([activeWorkflows.map((item) => [item.id, item.state, item.updatedAt, item.currentStep]), snapshot.sessions.map((item) => [item.id, item.state])]);
  const columns = useMemo(() => [...snapshot.columns].sort((a, b) => a.position - b.position), [snapshot.columns]);
  const visibleCards = useMemo(() => filterBoardCards(snapshot.cards, { query, columnId: filterColumnId, visibility, priority: filterPriority, label: filterLabel }), [snapshot.cards, query, filterColumnId, visibility, filterPriority, filterLabel]);
  const labels = useMemo(() => {
    const unique = new Map<string, string>();
    for (const card of snapshot.cards) for (const label of card.labels) {
      const key = label.toLocaleLowerCase('de-DE');
      if (!unique.has(key)) unique.set(key, label);
    }
    return [...unique.values()].sort((a, b) => a.localeCompare(b, 'de-DE'));
  }, [snapshot.cards]);
  const visibleColumns = filterColumnId ? columns.filter((column) => column.id === filterColumnId) : columns;
  const archivedCount = snapshot.cards.filter((card) => card.archivedAt).length;
  const activeCardCount = snapshot.cards.length - archivedCount;
  const runningSessions = snapshot.sessions.filter((session) => session.state === 'running');
  const openDecisionLabel = `${decisionHasMore ? 'Mindestens ' : ''}${decisionCount ?? 0} ${decisionCount === 1 ? 'Entscheidung' : 'Entscheidungen'} offen`;
  const runPauseState = snapshot.runPause?.state ?? 'active';
  const hasActiveCards = snapshot.cards.some((card) => !card.archivedAt);
  const hasAssignedCards = snapshot.cards.some((card) => Boolean(card.assigneeMemberId));
  const projectMembers = memberRoster?.projectId === snapshot.project.id ? memberRoster.members : null;
  const filtersActive = Boolean(query.trim() || filterColumnId || filterPriority || filterLabel) || visibility !== 'active';
  const selected = snapshot.cards.find((card) => card.id === selectedId) ?? null;
  const requestedCardAvailable = Boolean(openCard && snapshot.cards.some((card) => card.id === openCard.id));
  const requestedTeamCardAvailable = Boolean(teamReviewFocus && snapshot.cards.some((card) => card.id === teamReviewFocus.cardId));
  const columnOrder = new Map(columns.map((column, index) => [column.id, index]));
  const selectableCards = visibleCards.filter((card) => !card.archivedAt).sort((a, b) => (columnOrder.get(a.columnId) ?? 0) - (columnOrder.get(b.columnId) ?? 0) || compareCardOrder(a, b));
  const selectedBulkCards = selectableCards.filter((card) => bulkIds.has(card.id));
  const bulkDestination = columns.find((column) => column.id === bulkDestinationId);
  const bulkMoveCount = selectedBulkCards.filter((card) => card.columnId !== bulkDestinationId).length;
  const bulkPriorityCount = bulkPriority ? selectedBulkCards.filter((card) => card.priority !== bulkPriority).length : 0;

  useEffect(() => {
    setBoardLayout(readBoardLayout(boardPreferenceStorage(), snapshot.project.id));
    setGroupBy(readBoardGrouping(boardPreferenceStorage(), snapshot.project.id));
    setTableSort(readBoardTableSort(boardPreferenceStorage(), snapshot.project.id));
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
  useEffect(() => { setBulkIds(new Set()); setConfirmBulkArchive(false); setConfirmBulkPriority(null); setBulkNotice(''); }, [snapshot.project.id, query, filterColumnId, visibility, filterPriority, filterLabel]);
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
  useEffect(() => {
    if (!openCard || !requestedCardAvailable) return;
    openBoardCard(openCard.id);
    if (openCard.designReviewId) setCheckTarget({ kind: 'design', cardId: openCard.id, id: openCard.designReviewId, token: openCard.token });
    else if (openCard.disclosureReviewId) setCheckTarget({ kind: 'disclosure', cardId: openCard.id, id: openCard.disclosureReviewId, token: openCard.token });
  }, [openCard?.id, openCard?.token, snapshot.project.id, requestedCardAvailable]);
  useEffect(() => {
    if (!teamReviewFocus || !requestedTeamCardAvailable) return;
    openBoardCard(teamReviewFocus.cardId);
    setReviewTarget(teamReviewFocus);
  }, [teamReviewFocus?.cardId, teamReviewFocus?.requestId, teamReviewFocus?.token, snapshot.project.id, requestedTeamCardAvailable]);
  useEffect(() => {
    if (!focusMoved || snapshot.cards.find((card) => card.id === focusMoved.cardId)?.columnId !== focusMoved.columnId) return;
    const button = document.getElementById(`board-card-${focusMoved.cardId}`);
    const tableRow = [...document.querySelectorAll<HTMLElement>('.planner-table-view tr[data-card-id]')]
      .find((row) => row.dataset.cardId === focusMoved.cardId);
    const target = button ?? tableRow?.querySelector<HTMLElement>('button');
    if (target) { target.focus(); setFocusMoved(null); }
  }, [focusMoved, snapshot.cards, visibleCards, filterColumnId]);
  useEffect(() => {
    const landing = landingFrom.current;
    if (!landing || snapshot.cards.find((card) => card.id === landing.cardId)?.columnId !== landing.columnId) return;
    landingFrom.current = null;
    const card = document.getElementById(`board-card-${landing.cardId}`);
    if (!card || !card.animate || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    const rect = card.getBoundingClientRect();
    card.animate([
      { transform: `translate(${landing.left - rect.left}px, ${landing.top - rect.top}px) rotate(-2deg) scale(1.025)`, opacity: 0.78 },
      { transform: 'translate(0, 0) rotate(0) scale(1)', opacity: 1 },
    ], { duration: 390, easing: 'cubic-bezier(.2, .85, .28, 1)' });
  }, [snapshot.cards]);
  useEffect(() => () => {
    dragPreview.current?.remove();
    if (touchScrollFrame.current !== null) cancelAnimationFrame(touchScrollFrame.current);
  }, []);
  useEffect(() => {
    if (!draggingCardId) return;
    const followDrag = (event: DragEvent) => {
      const preview = dragPreview.current;
      if (preview && (event.clientX || event.clientY)) {
        preview.style.left = `${event.clientX - dragOffset.current.x}px`;
        preview.style.top = `${event.clientY - dragOffset.current.y}px`;
        const tilt = Math.max(-3, Math.min(3, (event.clientX - dragLastPointerX.current) * .12));
        preview.style.setProperty('--drag-tilt', `${tilt}deg`);
        dragLastPointerX.current = event.clientX;
        const scroll = boardScroll.current;
        if (scroll) {
          const bounds = scroll.getBoundingClientRect();
          if (event.clientY >= bounds.top && event.clientY <= bounds.bottom) {
            if (event.clientX >= bounds.right - 46 && event.clientX <= bounds.right) scroll.scrollLeft += 22;
            else if (event.clientX >= bounds.left && event.clientX <= bounds.left + 46) scroll.scrollLeft -= 22;
          }
        }
      }
      const column = event.target instanceof Element ? event.target.closest<HTMLElement>('.board-column[data-column-id]') : null;
      const nextId = column?.dataset.columnId;
      setDropTargetColumnId(nextId && nextId !== dragSourceColumnId.current ? nextId : null);
    };
    document.addEventListener('dragover', followDrag);
    return () => document.removeEventListener('dragover', followDrag);
  }, [draggingCardId]);

  async function addCard(event: React.FormEvent<HTMLFormElement>, columnId: string) {
    event.preventDefault();
    const created = await mutate(() => window.studio.createCard({ projectId: snapshot.project.id, columnId, title: title.trim() }));
    if (created) {
      setCreatingIn(null); setTitle('');
      if (boardLayout === 'table') { setQuery(''); setFilterColumnId(''); setFilterPriority(''); setFilterLabel(''); setVisibility('active'); }
      openBoardCard(created.id);
    }
  }

  function openBoardCard(cardId: string, showSession = false, sessionId: string | null = null) {
    setReviewTarget(null);
    setCheckTarget(null);
    if (!selectedId) focusBeforeDrawer.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setFocusSession(showSession);
    setFocusSessionId(sessionId);
    setSelectedId(cardId);
  }

  function showBoardCard(cardId: string) {
    const card = snapshot.cards.find((item) => item.id === cardId);
    if (!card) return;
    setQuery(''); setFilterColumnId(''); setFilterPriority(''); setFilterLabel('');
    setVisibility(card.archivedAt ? 'archived' : 'active');
    setFocusMoved({ cardId, columnId: card.columnId });
  }

  function closeBoardCard() {
    setReviewTarget(null);
    setCheckTarget(null);
    const cardId = selectedId;
    const previous = focusBeforeDrawer.current;
    focusBeforeDrawer.current = null;
    setSelectedId(null);
    requestAnimationFrame(() => {
      if (previous?.isConnected) previous.focus();
      else {
        const cardButton = cardId ? document.getElementById(`board-card-${cardId}`) : null;
        (cardButton ?? document.querySelector<HTMLElement>('.board-search input'))?.focus();
      }
    });
  }

  async function addColumn(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const created = await mutate(() => window.studio.createColumn({ projectId: snapshot.project.id, name: newColumn.trim() }));
    if (created) setNewColumn('');
  }

  async function moveCard(card: Card, columnId: string): Promise<boolean> {
    if (card.archivedAt || card.columnId === columnId) return false;
    const destination = columns.find((column) => column.id === columnId);
    if (!destination) return false;
    const team = snapshot.team;
    const moved = team ? await mutate(() => window.studio.moveTeamCard({
      workspaceId: team.workspaceId, projectId: snapshot.project.id, cardId: card.id, columnId,
      mutationId: crypto.randomUUID(), expectedRevision: team.revisions[card.id]!,
    })) : await mutate(() => window.studio.moveCard({ id: card.id, columnId }));
    if (!moved) { setAnnouncement(`„${card.title}“ konnte nicht verschoben werden.`); return false; }
    const launch = 'agentLaunch' in moved ? moved.agentLaunch?.state : destination.autoStart && destination.agentId ? 'started' : null;
    const detail = launch === 'started' ? ' Der Spaltenagent wurde automatisch gestartet.'
      : launch === 'failed' ? ' Der Agentenstart ist fehlgeschlagen.' : launch ? ' Agentenstart angefordert.' : '';
    setAnnouncement(`„${card.title}“ wurde nach „${destination.name}“ verschoben.${detail}`);
    if (filterColumnId && filterColumnId !== columnId) setFilterColumnId('');
    setFocusMoved({ cardId: card.id, columnId });
    return true;
  }

  async function reorderCard(card: Card, direction: 'up' | 'down'): Promise<void> {
    if (card.archivedAt) return;
    const changed = await mutate(() => window.studio.reorderCard({ id: card.id, direction }));
    setAnnouncement(changed
      ? `„${card.title}“ wurde in „${columns.find((item) => item.id === card.columnId)?.name ?? 'der Spalte'}“ ${direction === 'up' ? 'nach oben' : 'nach unten'} gesetzt.`
      : `Die Reihenfolge von „${card.title}“ konnte nicht geändert werden.`);
  }

  async function reorderColumn(column: Column, direction: 'left' | 'right'): Promise<void> {
    const changed = await mutate(() => window.studio.reorderColumn({ id: column.id, direction }));
    setAnnouncement(changed
      ? `Spalte „${column.name}“ wurde nach ${direction === 'left' ? 'links' : 'rechts'} verschoben.`
      : `Die Reihenfolge von „${column.name}“ konnte nicht geändert werden.`);
  }

  function finishCardDrag() {
    if (touchScrollFrame.current !== null) cancelAnimationFrame(touchScrollFrame.current);
    touchScrollFrame.current = null;
    touchDrag.current = null;
    dragPreview.current?.remove();
    dragPreview.current = null;
    dragSourceColumnId.current = null;
    setDraggingCardId(null);
    setDropTargetColumnId(null);
  }

  function beginCardDrag(event: React.DragEvent<HTMLButtonElement>, card: Card) {
    if (card.archivedAt) return;
    if (touchDrag.current) { event.preventDefault(); return; }
    const source = event.currentTarget.closest<HTMLElement>('.board-card-wrap');
    event.dataTransfer.setData('text/card-id', card.id);
    event.dataTransfer.effectAllowed = 'move';
    if (!source) return;
    liftCard(source, card, event.clientX, event.clientY);
    const transparentImage = document.createElement('canvas');
    transparentImage.width = 1;
    transparentImage.height = 1;
    event.dataTransfer.setDragImage?.(transparentImage, 0, 0);
  }

  function liftCard(source: HTMLElement, card: Card, x: number, y: number) {
    const rect = source.getBoundingClientRect();
    const preview = source.cloneNode(true) as HTMLElement;
    preview.classList.add('board-drag-preview');
    preview.removeAttribute('data-card-id');
    preview.setAttribute('aria-hidden', 'true');
    preview.querySelectorAll('[id]').forEach((element) => element.removeAttribute('id'));
    preview.querySelectorAll('button, input').forEach((element) => element.setAttribute('tabindex', '-1'));
    preview.style.width = `${rect.width}px`;
    dragOffset.current = { x: x - rect.left, y: y - rect.top };
    dragLastPointerX.current = x;
    dragSourceColumnId.current = card.columnId;
    preview.style.left = `${rect.left}px`;
    preview.style.top = `${rect.top}px`;
    document.body.append(preview);
    dragPreview.current = preview;
    setDraggingCardId(card.id);
  }

  function touchDestination(x: number, y: number): string | null {
    const element = document.elementFromPoint?.(x, y);
    const column = element?.closest<HTMLElement>('.board-column[data-column-id]');
    const id = column?.dataset.columnId;
    return id && id !== touchDrag.current?.sourceColumnId ? id : null;
  }

  function moveTouchPreview(x: number, y: number) {
    const preview = dragPreview.current;
    if (preview) {
      preview.style.left = `${x - dragOffset.current.x}px`;
      preview.style.top = `${y - dragOffset.current.y}px`;
      const tilt = Math.max(-3, Math.min(3, (x - dragLastPointerX.current) * .12));
      preview.style.setProperty('--drag-tilt', `${tilt}deg`);
      dragLastPointerX.current = x;
    }
    setDropTargetColumnId(touchDestination(x, y));
  }

  function scrollTouchAtEdge() {
    touchScrollFrame.current = null;
    const drag = touchDrag.current;
    const scroll = boardScroll.current;
    if (!drag?.active || !scroll) return;
    const bounds = scroll.getBoundingClientRect();
    if (drag.y < bounds.top || drag.y > bounds.bottom) return;
    const direction = drag.x >= bounds.right - 42 && drag.x <= bounds.right ? 1 : drag.x >= bounds.left && drag.x <= bounds.left + 42 ? -1 : 0;
    if (!direction) return;
    const before = scroll.scrollLeft;
    scroll.scrollLeft += direction * 16;
    if (scroll.scrollLeft === before) return;
    setDropTargetColumnId(touchDestination(drag.x, drag.y));
    touchScrollFrame.current = requestAnimationFrame(scrollTouchAtEdge);
  }

  function beginTouchCardDrag(event: React.PointerEvent<HTMLButtonElement>, card: Card) {
    if (event.pointerType === 'mouse' || card.archivedAt || bulkMode || !event.isPrimary || touchDrag.current) return;
    touchDrag.current = { pointerId: event.pointerId, cardId: card.id, sourceColumnId: card.columnId,
      startX: event.clientX, startY: event.clientY, x: event.clientX, y: event.clientY, active: false };
    event.currentTarget.setPointerCapture?.(event.pointerId);
  }

  function moveTouchCardDrag(event: React.PointerEvent<HTMLButtonElement>, card: Card) {
    const drag = touchDrag.current;
    if (!drag || drag.pointerId !== event.pointerId || drag.cardId !== card.id) return;
    drag.x = event.clientX; drag.y = event.clientY;
    if (!drag.active) {
      const dx = drag.x - drag.startX;
      const dy = drag.y - drag.startY;
      if (Math.abs(dx) < 10 || Math.abs(dx) < Math.abs(dy)) return;
      const source = event.currentTarget.closest<HTMLElement>('.board-card-wrap');
      if (!source) return;
      drag.active = true;
      liftCard(source, card, drag.startX, drag.startY);
    }
    event.preventDefault();
    moveTouchPreview(drag.x, drag.y);
    if (touchScrollFrame.current === null) scrollTouchAtEdge();
  }

  async function endTouchCardDrag(event: React.PointerEvent<HTMLButtonElement>, card: Card) {
    const drag = touchDrag.current;
    if (!drag || drag.pointerId !== event.pointerId || drag.cardId !== card.id) return;
    if (!drag.active) { touchDrag.current = null; return; }
    event.preventDefault();
    suppressCardClick.current = { cardId: card.id, until: Date.now() + 500 };
    const columnId = touchDestination(event.clientX, event.clientY);
    const previewRect = dragPreview.current?.getBoundingClientRect();
    if (columnId) landingFrom.current = { cardId: card.id, columnId, left: previewRect?.left ?? event.clientX, top: previewRect?.top ?? event.clientY };
    finishCardDrag();
    if (columnId && !await moveCard(card, columnId)) landingFrom.current = null;
  }

  function cancelTouchCardDrag(event: React.PointerEvent<HTMLButtonElement>, card: Card) {
    const drag = touchDrag.current;
    if (drag?.pointerId !== event.pointerId || drag.cardId !== card.id) return;
    finishCardDrag();
  }

  function cardClickAllowed(cardId: string): boolean {
    const suppressed = suppressCardClick.current;
    if (!suppressed || suppressed.cardId !== cardId || Date.now() > suppressed.until) return true;
    suppressCardClick.current = null;
    return false;
  }

  async function onDrop(event: React.DragEvent<HTMLElement>, columnId: string) {
    if (!event.dataTransfer.types.includes('text/card-id')) return;
    event.preventDefault();
    const id = event.dataTransfer.getData('text/card-id');
    const card = snapshot.cards.find((item) => item.id === id);
    if (!card || card.archivedAt || card.columnId === columnId) { finishCardDrag(); return; }
    const previewRect = dragPreview.current?.getBoundingClientRect();
    landingFrom.current = { cardId: id, columnId, left: previewRect?.left ?? event.clientX, top: previewRect?.top ?? event.clientY };
    finishCardDrag();
    if (!await moveCard(card, columnId)) landingFrom.current = null;
  }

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

  function bulkRevisions(ids: string[]) {
    const team = snapshot.team;
    return team ? { expectedRevisions: Object.fromEntries(ids.map((id) => [id, team.revisions[id]!])) } : {};
  }

  async function applyBulk(action: 'move' | 'archive') {
    if (!selectedBulkCards.length || bulkBusy || snapshot.queue?.state === 'running') return;
    if (action === 'move' && (!bulkDestination || !bulkMoveCount)) return;
    const cardIds = selectedBulkCards.map((card) => card.id);
    setBulkBusy(true);
    try {
      const changed = await mutate(() => window.studio.bulkUpdateCards(action === 'move'
        ? { projectId: snapshot.project.id, cardIds, ...bulkRevisions(cardIds), action, columnId: bulkDestinationId }
        : { projectId: snapshot.project.id, cardIds, ...bulkRevisions(cardIds), action }));
      if (!changed) return;
      setBulkIds(new Set());
      setConfirmBulkArchive(false);
      setConfirmBulkPriority(null);
      setBulkNotice(action === 'move'
        ? `${bulkMoveCount} Karten wurden nach „${bulkDestination?.name}“ verschoben. Spaltenagenten wurden nicht gestartet.`
        : `${changed.length} Karten wurden archiviert.`);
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
      const label = CARD_PRIORITIES.find((item) => item.value === confirmation.priority)?.label ?? confirmation.priority;
      setBulkNotice(`${changed.length} ${changed.length === 1 ? 'Karte hat' : 'Karten haben'} jetzt Priorität „${label}“. Es wurden keine Agenten gestartet.`);
    } finally { setBulkBusy(false); }
  }

  return <div className="board-page">
    <div className="board-project-masthead">
      <div className="board-project-identity"><h2>{snapshot.project.name}</h2><span>{activeCardCount} {activeCardCount === 1 ? 'Aufgabe' : 'Aufgaben'} · {columns.length} {columns.length === 1 ? 'Spalte' : 'Spalten'}</span></div>
      <button className="project-pause-button" type="button" aria-label={runPauseState === 'paused' ? 'Projekt fortsetzen' : runPauseState === 'requested' ? 'Anhalten angefordert' : 'Sicher anhalten'} title={runPauseState === 'paused' ? 'Projekt fortsetzen' : runPauseState === 'requested' ? 'Anhalten angefordert' : 'Sicher anhalten'} disabled={runPauseState === 'requested'} onClick={() => void mutate(() => window.studio.setProjectRunPause({ projectId: snapshot.project.id, paused: runPauseState === 'active' }))}>{runPauseState === 'paused' ? <Play size={15} aria-hidden="true" /> : <Pause size={15} aria-hidden="true" />}<span>{runPauseState === 'paused' ? 'Projekt fortsetzen' : runPauseState === 'requested' ? 'Anhalten angefordert' : 'Sicher anhalten'}</span></button>
    </div>
    {runningSessions.length > 0 || Boolean(decisionCount) ? <div className="board-live-strip" role="status">{runningSessions.length > 0 ? <><span className="board-live-summary"><i aria-hidden="true" />{runningSessions.length} {runningSessions.length === 1 ? 'Agent aktiv' : 'Agenten aktiv'}</span><span className="board-live-divider" aria-hidden="true" />{runningSessions.slice(0, 2).map((session) => { const card = snapshot.cards.find((item) => item.id === session.cardId); const agent = snapshot.agents.find((item) => item.id === session.agentId); return <button key={session.id} type="button" onClick={() => openBoardCard(session.cardId, true, session.id)} title={`${agent?.name ?? 'Agent'}: ${card?.title ?? 'Aufgabe'} öffnen`}>{agent ? <AgentIdentity agent={agent} /> : 'Agent'} <span aria-hidden="true">→</span> {card?.title ?? 'Aufgabe'}</button>; })}{runningSessions.length > 2 ? <span>+{runningSessions.length - 2} weitere</span> : null}</> : null}{decisionCount ? <button className="board-decision-link" type="button" aria-label={openDecisionLabel} onClick={() => onNavigate?.('decisions')}><span className="board-decision-full">{openDecisionLabel}</span><span className="board-decision-short" aria-hidden="true">{decisionCount}{decisionHasMore ? '+' : ''} offen</span><ArrowRight size={13} aria-hidden="true" /></button> : null}</div> : null}
    <div className="board-toolbar board-header-actions">
      <nav className="board-view-tabs" data-planning-view="board" aria-label={language === 'en' ? 'Project views' : 'Projektansichten'}><span className="is-active" aria-current="page">Board</span><button type="button" onClick={() => onNavigate?.('ideas')}>{language === 'en' ? 'Ideas' : 'Ideenraum'}</button><button type="button" onClick={() => onNavigate?.('workflows')}>Workflows</button></nav>
      <div className="board-header-tools"><details className="board-more-tools"><summary><MoreHorizontal size={17} aria-hidden="true" /> Weitere Aktionen</summary><div className="board-more-tools-content"><button className="secondary-button" type="button" onClick={(event) => { event.currentTarget.closest('details')!.open = false; setShowTaskDraft(true); }} title="Mit einem Agenten aus einer Idee eine überprüfbare Aufgabe formulieren"><MessageCircle size={16} /> Aufgabe vorbereiten</button><button className="secondary-button" type="button" onClick={(event) => { event.currentTarget.closest('details')!.open = false; importedIdeas.current = false; setShowImport(true); }}><FileJson2 size={16} /> Trello-Ideen sammeln</button><QaCoveragePanel key={snapshot.project.id} snapshot={snapshot} onOpenQaReport={onOpenQaReport ?? ((cardId) => openBoardCard(cardId))} /></div></details>{visibility !== 'archived' && columns[0] ? <button className="board-new-task primary-button" type="button" onClick={() => { setCreatingIn(columns[0]!.id); setTitle(''); }}><Plus size={16} aria-hidden="true" />{language === 'en' ? 'New task' : 'Neue Aufgabe'}</button> : null}</div>
    </div>
    <div className={`board-filters${boardLayout === 'table' ? ' is-table' : ''}`} role="search" aria-label="Board-Filter">
      <BoardLayoutSwitch value={boardLayout} onChange={chooseBoardLayout} language={language} />
      <label className="board-search"><Search size={16} aria-hidden="true" /><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Karten suchen…" aria-label="Karten suchen" aria-describedby="board-filter-help" /></label>
      {boardLayout === 'table' ? <div className="board-group-switch" role="group" aria-label={language === 'en' ? 'Group tasks' : 'Aufgaben gruppieren'}><button type="button" aria-pressed={groupBy === 'area'} onClick={() => chooseGrouping('area')}>{language === 'en' ? 'Planning area' : 'Planungsbereich'}</button><button type="button" aria-pressed={groupBy === 'stage'} onClick={() => chooseGrouping('stage')}>{language === 'en' ? 'Work stage' : 'Bearbeitungsstufe'}</button></div> : null}
      {boardLayout === 'table' ? <label className="board-table-sort">{language === 'en' ? 'Sort' : 'Sortieren'}<select value={tableSort} onChange={(event) => chooseTableSort(event.target.value as BoardTableSort)} aria-label={language === 'en' ? 'Sort task table' : 'Aufgabentabelle sortieren'} title={language === 'en' ? 'View only; does not change board or agent order' : 'Nur Ansicht; ändert weder Board- noch Agentenreihenfolge'}><option value="board">{language === 'en' ? 'Board order' : 'Board-Reihenfolge'}</option><option value="due">{language === 'en' ? 'Due soon' : 'Nächster Termin'}</option></select></label> : null}
      <details className="board-filter-options"><summary>Filter{filterPriority || filterLabel || filterColumnId || visibility !== 'active' ? ' · aktiv' : ''}</summary><div className="board-filter-fields"><label><span>Priorität</span><select value={filterPriority} onChange={(event) => setFilterPriority(event.target.value as CardPriority | '')} aria-label="Priorität filtern"><option value="">Alle Prioritäten</option>{CARD_PRIORITIES.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}</select></label>
      <label><span>Label</span><select value={filterLabel} onChange={(event) => setFilterLabel(event.target.value)} aria-label="Label filtern"><option value="">Alle Labels</option>{labels.map((label) => <option key={label} value={label}>{label}</option>)}</select></label>
      <label><span>Spalte</span><select value={filterColumnId} onChange={(event) => setFilterColumnId(event.target.value)} aria-label="Spalte filtern"><option value="">Alle Spalten</option>{columns.map((column) => <option key={column.id} value={column.id}>{column.name}</option>)}</select></label>
      <label><span>Status</span><select value={visibility} onChange={(event) => setVisibility(event.target.value as BoardVisibility)} aria-label="Archivstatus filtern"><option value="active">Aktive Karten</option><option value="archived">Archiv ({archivedCount})</option><option value="all">Alle Karten</option></select></label>
      </div></details>
      {filtersActive ? <span className="board-filter-count" role="status" aria-live="polite">{visibleCards.length} Treffer</span> : null}
      {boardLayout === 'kanban' && selectableCards.length > 0 ? <button className="board-selection-toggle secondary-button" type="button" aria-pressed={bulkMode} onClick={() => { setBulkMode((current) => !current); setBulkIds(new Set()); setConfirmBulkArchive(false); setConfirmBulkPriority(null); setBulkNotice(''); }}>{bulkMode ? 'Auswahl beenden' : 'Karten auswählen'}</button> : null}
      {workflowEvidenceError ? <span className="board-workflow-error" role="status">Workflow-Verlauf nicht vollständig geladen. <button type="button" onClick={() => setWorkflowEvidenceRetry((value) => value + 1)}>Erneut laden</button></span> : null}
      <span id="board-filter-help" className="sr-only">{boardLayout === 'kanban'
        ? 'Karten mit Tab erreichen. Enter öffnet Details, M öffnet die Verschiebeauswahl. Pfeiltasten-Schaltflächen ändern die Reihenfolge innerhalb der vollständigen Spalte, auch wenn Karten ausgefiltert sind. Archivierte Karten bleiben an ihrem Platz.'
        : 'Aufgaben mit Tab erreichen. Enter öffnet die Kartendetails. Auf schmalen Fenstern stehen die Planungsfelder unter der Aufgabe.'}</span>
    </div>
    {bulkMode && (selectableCards.length > 0 || selectedBulkCards.length > 0) ? <div className="board-bulk-actions" aria-label="Sammelaktionen">
      <label className="board-bulk-all"><input type="checkbox" checked={selectableCards.length > 0 && selectedBulkCards.length === selectableCards.length} disabled={selectableCards.length === 0 || selectableCards.length > 100 || bulkBusy} onChange={(event) => { setConfirmBulkArchive(false); setConfirmBulkPriority(null); setBulkNotice(''); setBulkIds(event.target.checked ? new Set(selectableCards.map((card) => card.id)) : new Set()); }} /> Sichtbare aktive Karten auswählen</label>
      <strong>{selectedBulkCards.length} ausgewählt</strong>
      {selectedBulkCards.length ? <><button className="secondary-button small" type="button" onClick={() => { setBulkIds(new Set()); setConfirmBulkArchive(false); setConfirmBulkPriority(null); setBulkNotice(''); }}>Auswahl aufheben</button>
        <label>Zielspalte <select aria-label="Zielspalte für ausgewählte Karten" value={bulkDestinationId} disabled={bulkBusy || snapshot.queue?.state === 'running'} onChange={(event) => setBulkDestinationId(event.target.value)}>{columns.map((column) => <option key={column.id} value={column.id}>{column.name}</option>)}</select></label>
        <button className="secondary-button small" type="button" disabled={!bulkDestination || !bulkMoveCount || bulkBusy || snapshot.queue?.state === 'running'} onClick={() => void applyBulk('move')}>Ausgewählte verschieben</button>
        <button className="secondary-button small" type="button" disabled={bulkBusy || snapshot.queue?.state === 'running'} onClick={() => { setConfirmBulkPriority(null); setConfirmBulkArchive(true); }}>Ausgewählte archivieren</button>
        <details className="board-bulk-more">
          <summary>Weitere Aktion</summary>
          <div className="board-bulk-more-body">
            <label>Priorität <select aria-label="Priorität für ausgewählte Karten" value={bulkPriority} disabled={bulkBusy || snapshot.queue?.state === 'running'} onChange={(event) => { setBulkPriority(event.target.value as CardPriority | ''); setConfirmBulkPriority(null); }}>
              <option value="">Bitte wählen</option>
              {CARD_PRIORITIES.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
            </select></label>
            <button className="secondary-button small" type="button" disabled={!bulkPriorityCount || bulkBusy || snapshot.queue?.state === 'running'} onClick={() => {
              if (!bulkPriority || !bulkPriorityCount) return;
              setConfirmBulkArchive(false);
              setConfirmBulkPriority({ cardIds: selectedBulkCards.map((card) => card.id), priority: bulkPriority, changeCount: bulkPriorityCount });
            }}>Priorität prüfen</button>
            {bulkPriority && !bulkPriorityCount ? <span className="board-bulk-note">Alle ausgewählten Karten haben diese Priorität bereits.</span> : null}
          </div>
        </details>
      </> : null}
      {selectedBulkCards.length ? <span className="board-bulk-note">Sammelverschieben startet keine Spaltenagenten.</span> : null}
      {selectableCards.length > 100 ? <span role="status">Maximal 100 Karten pro Sammelaktion; bitte zuerst filtern.</span> : null}
      {snapshot.queue?.state === 'running' ? <span role="status">Warteschlange vor Sammelaktionen pausieren.</span> : null}
    </div> : null}
    {confirmBulkArchive && selectedBulkCards.length ? <BulkArchiveConfirmation count={selectedBulkCards.length} busy={bulkBusy} onConfirm={() => void applyBulk('archive')} onCancel={() => setConfirmBulkArchive(false)} /> : null}
    {confirmBulkPriority ? <BulkPriorityConfirmation selectedCount={confirmBulkPriority.cardIds.length} changeCount={confirmBulkPriority.changeCount} priorityLabel={CARD_PRIORITIES.find((item) => item.value === confirmBulkPriority.priority)?.label ?? confirmBulkPriority.priority} busy={bulkBusy} onConfirm={() => void applyBulkPriority()} onCancel={() => setConfirmBulkPriority(null)} /> : null}
    {bulkNotice ? <p className="board-bulk-result" role="status">{bulkNotice}</p> : null}
    <p className="sr-only" role="status" aria-live="polite">{announcement}</p>
    {boardLayout === 'kanban' ? <BoardScroll scrollRef={boardScroll}>
      {visibleColumns.map((column, index) => <BoardColumn key={column.id} reportedRuns={reportedRuns} english={language === 'en'} coordinationByCard={memberActivity?.coordinationByCard} column={column} columns={columns} cards={visibleCards.filter((card) => card.columnId === column.id).sort(compareCardOrder)} snapshot={snapshot} projectMembers={projectMembers} workflowEvidence={workflowEvidence} emptyMessage={boardEmptyMessage(index, hasActiveCards, filtersActive)} onSelect={openBoardCard} onOpenSession={(id) => openBoardCard(id, true)} onAnnounce={setAnnouncement} onMove={moveCard} onReorder={reorderCard} onReorderColumn={reorderColumn} onDrop={onDrop} onCardDragStart={beginCardDrag} onCardDragEnd={finishCardDrag} onCardPointerDown={beginTouchCardDrag} onCardPointerMove={moveTouchCardDrag} onCardPointerUp={endTouchCardDrag} onCardPointerCancel={cancelTouchCardDrag} cardClickAllowed={cardClickAllowed} draggingCardId={draggingCardId} isDropTarget={dropTargetColumnId === column.id} onCreate={() => { setCreatingIn(column.id); setTitle(''); }} canCreate={visibility !== 'archived'} mutate={mutate} bulkMode={bulkMode} bulkIds={bulkIds} onToggleBulk={toggleBulk}>
        {creatingIn === column.id && visibility !== 'archived' ? <form className="new-card-form" onSubmit={(event) => void addCard(event, column.id)}><input autoFocus required maxLength={160} value={title} onChange={(event) => setTitle(event.target.value)} placeholder="Aufgabe benennen…" aria-label="Neue Karte" /><div className="inline-actions"><button className="primary-button small" type="submit">Hinzufügen</button><button className="icon-button" type="button" onClick={() => setCreatingIn(null)} aria-label="Abbrechen"><X size={15} /></button></div></form> : null}
      </BoardColumn>)}
      {visibility !== 'archived' && !filterColumnId ? <form className="new-column-form" onSubmit={(event) => void addColumn(event)}><span><Plus size={17} /> Spalte hinzufügen</span><input value={newColumn} onChange={(event) => setNewColumn(event.target.value)} placeholder="Spaltenname" aria-label="Neue Spalte" maxLength={80} required /><button className="secondary-button small" type="submit">Erstellen</button></form> : null}
    </BoardScroll> : <div className="board-table-content">
      {creatingIn === columns[0]?.id && visibility !== 'archived' ? <form className="board-table-create" aria-label={language === 'en' ? 'Create task' : 'Aufgabe erstellen'} onSubmit={(event) => void addCard(event, columns[0]!.id)} onKeyDown={(event) => { if (event.key === 'Escape') { event.preventDefault(); setCreatingIn(null); setTitle(''); } }}>
        <label><span>{language === 'en' ? `New task in ${columns[0]!.name}` : `Neue Aufgabe in ${columns[0]!.name}`}</span><input autoFocus required maxLength={160} value={title} onChange={(event) => setTitle(event.target.value)} placeholder={language === 'en' ? 'Task name' : 'Aufgabe benennen…'} /></label>
        <button className="primary-button small" type="submit">{language === 'en' ? 'Add task' : 'Hinzufügen'}</button>
        <button className="text-button" type="button" onClick={() => { setCreatingIn(null); setTitle(''); }}>{language === 'en' ? 'Cancel' : 'Abbrechen'}</button>
      </form> : null}
      <PlannerTableView reportedRuns={reportedRuns} coordinationByCard={memberActivity?.coordinationByCard} cards={visibleCards} columns={columns} sessions={snapshot.sessions} projectMembers={projectMembers}
        groupBy={groupBy} sortBy={tableSort} language={language} onOpenCard={openBoardCard}
        onSavePlanning={async (cardId, area, nextStep, plannedDueDate) => Boolean(await mutate(() => window.studio.updateCard({ id: cardId, planningArea: area, nextStep, plannedDueDate })))}
        onSavePriority={async (cardId, priority) => Boolean(await mutate(() => window.studio.updateCard({ id: cardId, priority })))} />
    </div>}
    <BoardDependencyTrace projectId={snapshot.project.id} cards={snapshot.cards} onOpenCard={openBoardCard} />
    <BoardSessionDock key={snapshot.project.id} snapshot={snapshot} memberActivity={memberActivity}
      memberActivityError={memberActivityError}
      teamPresence={teamPresence} workflowEvidence={workflowEvidence}
      onOpenSession={(cardId, sessionId) => openBoardCard(cardId, true, sessionId)}
      onOpenMemberCard={(cardId) => openBoardCard(cardId)} onShowCard={showBoardCard} onOpenTeamCard={onOpenTeamCard}
      onOpenQaReport={onOpenQaReport} />
    {selected ? <CardPanel onOpenPrivateChat={onOpenPrivateChat} onOpenTeamChat={onOpenTeamCard} coordinationByCard={memberActivity?.coordinationByCard} card={selected} snapshot={snapshot} mutate={mutate}
      focusDesignReview={checkTarget?.cardId === selected.id && checkTarget.kind === 'design' ? checkTarget : null}
      focusDisclosureReview={checkTarget?.cardId === selected.id && checkTarget.kind === 'disclosure' ? checkTarget : null}
      teamReviewFocus={reviewTarget?.cardId === selected.id ? reviewTarget : null} onTeamCardChanged={onTeamCardChanged}
      onClose={closeBoardCard} onOpenCard={openBoardCard} onOpenIdea={onOpenIdea} onOpenWhiteboard={onOpenWhiteboard} onOpenDesign={onOpenDesign} onOpenDesignOverview={onOpenDesignOverview} onOpenBrowser={onOpenBrowser} focusSession={focusSession} focusSessionId={focusSessionId} focusReviewComment={openCard?.id === selected.id && openCard.reviewCommentId ? { id: openCard.reviewCommentId, token: openCard.token } : null} focusQaSetup={openCard?.id === selected.id && openCard.qaSetup ? openCard.token : undefined} focusQaReport={openCard?.id === selected.id && openCard.qaReportId ? { id: openCard.qaReportId, token: openCard.token } : null} /> : null}
    {showTaskDraft ? <TaskDraftAssistant key={snapshot.project.id} snapshot={snapshot} mutate={mutate} initialDraft={resumedTaskDraft.current} onOpenAgents={onTaskDraftOpenAgents} onClose={() => setShowTaskDraft(false)} onCreated={(card) => { setShowTaskDraft(false); openBoardCard(card.id); }} /> : null}
    {showImport ? <TrelloImportPanel key={snapshot.project.id} projectId={snapshot.project.id} columns={columns} mutate={mutate} destination="ideas" onIdeasImported={async () => { importedIdeas.current = true; }} onBoardImported={() => { importedIdeas.current = false; setShowImport(false); }} onClose={() => { setShowImport(false); const goToIdeas = importedIdeas.current; importedIdeas.current = false; if (goToIdeas) onNavigate?.('ideas'); }} /> : null}
  </div>;
}

export function BulkArchiveConfirmation({ count, busy, onConfirm, onCancel }: { count: number; busy: boolean; onConfirm: () => void; onCancel: () => void }) {
  return <div className="board-bulk-confirm" role="group" aria-label="Archivierung bestätigen"><strong>{count} Karten archivieren?</strong><span>Die Karten bleiben im Archiv wiederherstellbar.</span><button className="primary-button small" type="button" disabled={busy} onClick={onConfirm}>Archivierung bestätigen</button><button className="secondary-button small" type="button" disabled={busy} onClick={onCancel}>Abbrechen</button></div>;
}

export function BulkPriorityConfirmation({ selectedCount, changeCount, priorityLabel, busy, onConfirm, onCancel }: { selectedCount: number; changeCount: number; priorityLabel: string; busy: boolean; onConfirm: () => void; onCancel: () => void }) {
  return <div className="board-bulk-confirm" role="group" aria-label="Prioritätsänderung bestätigen">
    <strong>{selectedCount} {selectedCount === 1 ? 'Karte' : 'Karten'} auf „{priorityLabel}“ setzen?</strong>
    <span>{changeCount} davon {changeCount === 1 ? 'ändert sich' : 'ändern sich'}. Kein Agent wird gestartet.</span>
    <button className="primary-button small" type="button" disabled={busy} onClick={onConfirm}>Priorität setzen</button>
    <button className="secondary-button small" type="button" disabled={busy} onClick={onCancel}>Abbrechen</button>
  </div>;
}

function compareCardOrder(a: Card, b: Card): number {
  return a.position - b.position || a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id);
}

function BoardColumn({ reportedRuns, coordinationByCard, english, column, columns, cards, snapshot, projectMembers, workflowEvidence, emptyMessage, onSelect, onOpenSession, onAnnounce, onMove, onReorder, onReorderColumn, onDrop, onCardDragStart, onCardDragEnd, onCardPointerDown, onCardPointerMove, onCardPointerUp, onCardPointerCancel, cardClickAllowed, draggingCardId, isDropTarget, onCreate, canCreate, mutate, bulkMode, bulkIds, onToggleBulk, children }: {
  reportedRuns: ReadonlyMap<string, string>;
  coordinationByCard?: HostedTeamMemberActivity['coordinationByCard']; english: boolean;
  column: Column; columns: Column[]; cards: Card[]; snapshot: ProjectSnapshot; projectMembers: TeamProjectMember[] | null; workflowEvidence: Record<string, WorkflowRunEvidence>; emptyMessage: string | null; onSelect: (id: string) => void; onOpenSession: (id: string) => void; onAnnounce: (message: string) => void;
  onMove: (card: Card, columnId: string) => Promise<boolean>;
  onReorder: (card: Card, direction: 'up' | 'down') => Promise<void>;
  onReorderColumn: (column: Column, direction: 'left' | 'right') => Promise<void>;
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
  const [settingsOpen, setSettingsOpen] = useState(false);
  const settingsTrigger = useRef<HTMLButtonElement>(null);
  const renameLocked = column.name.trim().toLocaleLowerCase('de-DE') === 'to do' && (snapshot.queue?.state ?? 'off') !== 'off';
  const hasCards = snapshot.cards.some((item) => item.columnId === column.id);
  const inWorkflow = snapshot.workflows.some((item) => item.steps.some((step) => step.columnId === column.id));
  const deleteReason = columns.length <= 1 ? 'Letzte Spalte' : hasCards ? 'Spalte enthält aktive oder archivierte Karten' : inWorkflow ? 'Spalte wird in einem Workflow verwendet' : renameLocked ? 'To-Do-Spalte erst nach Ausschalten der Warteschlange löschen' : '';
  function closeSettings() {
    setSettingsOpen(false);
    requestAnimationFrame(() => settingsTrigger.current?.focus());
  }
  const activeOrder = snapshot.cards.filter((card) => card.columnId === column.id && !card.archivedAt).sort(compareCardOrder);
  const columnAgent = snapshot.agents.find((item) => item.id === column.agentId);
  return <section className={`board-column${isDropTarget ? ' is-drop-target' : ''}`} data-column-id={column.id} data-tint={column.tint ?? 'default'} data-run-mode={column.agentId ? column.autoStart ? 'automatic' : 'manual-agent' : 'manual'} onDragOver={(event) => { if (event.dataTransfer.types.includes('text/card-id')) { event.preventDefault(); event.dataTransfer.dropEffect = 'move'; } }} onDrop={(event) => onDrop(event, column.id)} aria-label={`Spalte ${column.name}`}>
    <header className="column-header"><div className="column-heading"><div className="column-title"><span className="column-indicator" role="img" aria-label={columnAgent ? column.autoStart ? 'Agent startet automatisch' : 'Agent startet auf Anfrage' : 'Ohne Spaltenagent'} title={columnAgent ? column.autoStart ? 'Agent startet automatisch' : 'Agent startet auf Anfrage' : 'Ohne Spaltenagent'}>{columnAgent ? column.autoStart ? <Play size={13} aria-hidden="true" /> : <Terminal size={14} aria-hidden="true" /> : <Layers2 size={14} aria-hidden="true" />}</span><h3>{column.name}</h3><span className="count-pill">{cards.length}</span></div>{columnAgent ? <span className="column-run-summary"><AgentIdentity agent={columnAgent} /> · {column.autoStart ? 'Start beim Verschieben' : 'Start auf Anfrage'}</span> : null}</div><div className="column-header-actions">{canCreate ? <button className="column-header-add" type="button" aria-label={`Neue Karte in ${column.name}`} title="Neue Karte" onClick={onCreate}><Plus size={16} aria-hidden="true" /></button> : null}<button ref={settingsTrigger} className="column-settings-trigger" type="button" aria-label={`Spalte ${column.name} einstellen`} aria-haspopup="dialog" aria-expanded={settingsOpen} title="Spalte einstellen" onClick={() => setSettingsOpen(true)}><Pencil size={16} aria-hidden="true" /></button></div></header>
    <div className="column-body">
      {cards.map((card) => {
        const index = activeOrder.findIndex((item) => item.id === card.id);
        return <BoardCard key={card.id} reportedRun={reportedRuns.get(card.id)} english={english} coordination={coordinationByCard?.[card.id]} card={card} column={column} columns={columns} snapshot={snapshot} projectMembers={projectMembers} workflowSignal={cardWorkflowSignal(card.id, snapshot.workflows, workflowEvidence)} onSelect={onSelect} onOpenSession={onOpenSession} onAnnounce={onAnnounce} onMove={onMove} onReorder={onReorder} onCardDragStart={onCardDragStart} onCardDragEnd={onCardDragEnd} onCardPointerDown={onCardPointerDown} onCardPointerMove={onCardPointerMove} onCardPointerUp={onCardPointerUp} onCardPointerCancel={onCardPointerCancel} cardClickAllowed={cardClickAllowed} isDragOrigin={draggingCardId === card.id} bulkMode={bulkMode} bulkSelected={bulkIds.has(card.id)} onToggleBulk={onToggleBulk} previousTitle={index > 0 ? activeOrder[index - 1]?.title : undefined} nextTitle={index >= 0 ? activeOrder[index + 1]?.title : undefined} />;
      })}
      {children}
      {cards.length === 0 && !children && emptyMessage ? <p className="empty-column">{emptyMessage}</p> : null}
    </div>
    <footer className="column-footer">{canCreate ? <button className="column-add-task" type="button" aria-label={`Karte in ${column.name} hinzufügen`} onClick={onCreate}><Plus size={17} /> Aufgabe hinzufügen</button> : null}</footer>
    {settingsOpen ? createPortal(<ColumnSettingsSheet column={column} columns={columns} snapshot={snapshot} mutate={mutate} onClose={closeSettings} onSelectCard={(id) => { setSettingsOpen(false); onSelect(id); }} onReorderColumn={onReorderColumn} renameLocked={renameLocked} deleteReason={deleteReason}><ColumnAgentSettings column={column} agents={snapshot.agents} mutate={mutate} /></ColumnSettingsSheet>, document.body) : null}
  </section>;
}

export function ColumnAgentSettings({ column, agents, mutate }: { column: Column; agents: ProjectSnapshot['agents']; mutate: Mutate }) {
  const [agentId, setAgentId] = useState(column.agentId ?? '');
  const [model, setModel] = useState(column.model ?? '');
  const [effort, setEffort] = useState<ColumnEffort | ''>(column.effort ?? '');
  useEffect(() => { setAgentId(column.agentId ?? ''); setModel(column.model ?? ''); setEffort(column.effort ?? ''); }, [column.id, column.agentId, column.model, column.effort]);
  const selectedAgent = agents.find((item) => item.id === agentId);
  const modelSupported = selectedAgent && selectedAgent.kind !== 'custom';
  const effortSupported = selectedAgent?.kind === 'codex' || selectedAgent?.kind === 'antigravity';
  const changed = agentId !== (column.agentId ?? '') || (modelSupported ? model : '') !== (column.model ?? '') || (effortSupported ? effort : '') !== (column.effort ?? '');

  async function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    await mutate(() => window.studio.updateColumn({ id: column.id, agentId: agentId || null, autoStart: agentId ? column.autoStart : false, model: modelSupported ? model.trim() || null : null, effort: effortSupported && effort ? effort : null }));
  }

  return <form className="column-settings" onSubmit={(event) => void save(event)}>
    <label>Agent<select aria-label={`Agent für ${column.name}`} value={agentId} onChange={(event) => { setAgentId(event.target.value); setModel(''); setEffort(''); }}><option value="">Manueller Schritt</option>{agents.filter((item) => item.enabled || item.id === agentId).map((item) => <option key={item.id} value={item.id}>{agentOptionLabel(item)}</option>)}</select></label>
    <label>Modell<input aria-label={`Modell für ${column.name}`} value={model} maxLength={200} disabled={!modelSupported} onChange={(event) => setModel(event.target.value)} placeholder={selectedAgent?.model || 'CLI-/Profilstandard'} /></label>
    <label>Effort<select aria-label={`Effort für ${column.name}`} value={effort} disabled={!effortSupported} onChange={(event) => setEffort(event.target.value as ColumnEffort | '')}><option value="">Modellstandard</option>{COLUMN_EFFORTS.filter((item) => selectedAgent?.kind !== 'antigravity' || item.value !== 'ultra').map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}</select></label>
    <small>{!selectedAgent ? 'Wähle einen Agenten. Modell und Effort bleiben sonst leer.' : selectedAgent.kind === 'custom' ? 'Eigene CLI: Modellargumente im Agentenprofil setzen.' : !effortSupported ? 'Effort ist für diesen CLI-Typ nicht verfügbar.' : `Verfügbare Effort-Stufen hängen vom gewählten ${selectedAgent.kind === 'antigravity' ? 'Antigravity' : 'Codex'}-Modell ab.`} Ein Workflow-Schritt mit einem anderen Agenten nutzt dessen Profilwerte.</small>
    <button className="secondary-button small" type="submit" disabled={!changed}>Agent-Einstellungen speichern</button>
  </form>;
}

function BoardCard({ reportedRun, coordination, english, card, column, columns, snapshot, projectMembers, workflowSignal, onSelect, onOpenSession, onAnnounce, onMove, onReorder, onCardDragStart, onCardDragEnd, onCardPointerDown, onCardPointerMove, onCardPointerUp, onCardPointerCancel, cardClickAllowed, isDragOrigin, bulkMode, bulkSelected, onToggleBulk, previousTitle, nextTitle }: {
  reportedRun?: string;
  coordination?: import('../../shared/team-coordination').TeamCoordinationLink; english: boolean;
  card: Card; column: Column; columns: Column[]; snapshot: ProjectSnapshot; projectMembers: TeamProjectMember[] | null; workflowSignal: BoardWorkflowSignal | null;
  onSelect: (id: string) => void; onOpenSession: (id: string) => void; onAnnounce: (message: string) => void; onMove: (card: Card, columnId: string) => Promise<boolean>;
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
  const destinations = moveDestinations(columns, card);
  const [moveOpen, setMoveOpen] = useState(false);
  const [movePosition, setMovePosition] = useState({ top: 0, left: 0 });
  const [destinationId, setDestinationId] = useState(destinations[0]?.id ?? '');
  const [moving, setMoving] = useState(false);
  const [reordering, setReordering] = useState(false);
  const [actionsOpen, setActionsOpen] = useState(false);
  const [actionsPosition, setActionsPosition] = useState({ top: 0, left: 0 });
  const [actionBusy, setActionBusy] = useState(false);
  const [actionError, setActionError] = useState('');
  const cardButton = useRef<HTMLButtonElement>(null);
  const actionsTrigger = useRef<HTMLButtonElement>(null);
  const actionsPanel = useRef<HTMLDivElement>(null);
  const destinationSelect = useRef<HTMLSelectElement>(null);
  const sessions = snapshot.sessions.filter((session) => session.cardId === card.id);
  const hasWorktree = sessions.some((session) => Boolean(session.worktreePath));
  const active = sessions.some((session) => session.state === 'running');
  const runningSession = sessions.find((session) => session.state === 'running');
  const latestSession = [...sessions].sort((a, b) => b.startedAt.localeCompare(a.startedAt))[0];
  const latestAgent = snapshot.agents.find((item) => item.id === latestSession?.agentId);
  const assignedAgent = snapshot.agents.find((item) => item.id === (runningSession?.agentId ?? (card.archivedAt ? null : column.agentId)));
  const destination = destinations.find((item) => item.id === destinationId);
  const destinationAgent = snapshot.agents.find((item) => item.id === destination?.agentId);
  const priority = CARD_PRIORITIES.find((item) => item.value === card.priority);

  useEffect(() => { if (moveOpen) destinationSelect.current?.focus(); }, [moveOpen]);
  useEffect(() => {
    if (!moveOpen) return;
    const closeOnScroll = () => setMoveOpen(false);
    document.addEventListener('scroll', closeOnScroll, true);
    window.addEventListener('resize', closeOnScroll);
    return () => { document.removeEventListener('scroll', closeOnScroll, true); window.removeEventListener('resize', closeOnScroll); };
  }, [moveOpen]);
  useEffect(() => {
    if (!actionsOpen) return;
    const dismiss = (event: PointerEvent) => {
      if (event.target instanceof Node && (actionsPanel.current?.contains(event.target) || actionsTrigger.current?.contains(event.target))) return;
      setActionsOpen(false);
    };
    document.addEventListener('pointerdown', dismiss);
    const dismissOnScroll = () => setActionsOpen(false);
    document.addEventListener('scroll', dismissOnScroll, true);
    window.addEventListener('resize', dismissOnScroll);
    actionsPanel.current?.querySelector('button')?.focus();
    return () => { document.removeEventListener('pointerdown', dismiss); document.removeEventListener('scroll', dismissOnScroll, true); window.removeEventListener('resize', dismissOnScroll); };
  }, [actionsOpen]);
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
    if (!destination || moving) return;
    setMoving(true);
    const moved = await onMove(card, destination.id);
    setMoving(false);
    if (moved) setMoveOpen(false);
  }

  async function submitReorder(direction: 'up' | 'down') {
    if (reordering || card.archivedAt) return;
    setReordering(true);
    try { await onReorder(card, direction); }
    finally { setReordering(false); }
  }

  function closeActions() {
    setActionsOpen(false);
    setActionError('');
    requestAnimationFrame(() => actionsTrigger.current?.focus());
  }

  async function copyCardId() {
    setActionError('');
    try {
      await window.studio.copyCardId({ projectId: snapshot.project.id, cardId: card.id });
      onAnnounce(`Karten-ID von „${card.title}“ kopiert.`);
      closeActions();
    } catch (reason) {
      setActionError(`Karten-ID konnte nicht kopiert werden: ${reason instanceof Error ? reason.message : String(reason)}`);
    }
  }

  async function openWorktree() {
    if (!hasWorktree || actionBusy) return;
    setActionError('');
    setActionBusy(true);
    try {
      await window.studio.openCardWorktree({ projectId: snapshot.project.id, cardId: card.id });
      onAnnounce(`Git-Worktree von „${card.title}“ geöffnet.`);
      closeActions();
    } catch (reason) {
      setActionError(`Git-Worktree konnte nicht geöffnet werden: ${reason instanceof Error ? reason.message : String(reason)}`);
    } finally { setActionBusy(false); }
  }

  return <div className={`board-card-wrap${bulkMode ? ' is-selecting' : ''}${isDragOrigin ? ' is-drag-origin' : ''}`} data-card-id={card.id}>
    {!card.archivedAt && bulkMode ? <label className="board-bulk-card-select"><input type="checkbox" checked={bulkSelected} onChange={() => onToggleBulk(card.id)} aria-label={`„${card.title}“ für Sammelaktion auswählen`} /><span className="sr-only">Auswählen</span></label> : null}
    <button ref={cardButton} id={`board-card-${card.id}`} type="button" draggable={!card.archivedAt} onDragStart={(event) => onCardDragStart(event, card)} onDragEnd={onCardDragEnd} onPointerDown={(event) => onCardPointerDown(event, card)} onPointerMove={(event) => onCardPointerMove(event, card)} onPointerUp={(event) => void onCardPointerUp(event, card)} onPointerCancel={(event) => onCardPointerCancel(event, card)} onLostPointerCapture={(event) => onCardPointerCancel(event, card)} className={`task-card${card.archivedAt ? ' archived' : ''}${active ? ' is-running' : ''}`} data-priority={card.priority} data-run-state={latestSession?.state ?? 'none'} aria-label={`Karte „${card.title}“ in „${column.name}“ öffnen${card.archivedAt ? ', archiviert' : ''}${active ? ', Agent läuft' : ''}`} aria-describedby={[coordination?.openQuestions ? `team-question-${card.id}` : null, card.description ? `board-card-description-${card.id}` : null, workflowSignal ? `board-card-workflow-${card.id}` : null, card.assigneeMemberId ? `board-card-assignee-${card.id}` : null, reportedRun || assignedAgent || latestAgent ? `board-card-agent-${card.id}` : null].filter(Boolean).join(' ') || undefined} aria-keyshortcuts={destinations.length ? 'M' : undefined} onKeyDown={(event) => { if (destinations.length && isMoveShortcut(event)) { event.preventDefault(); openMove(); } }} onClick={(event) => { if (cardClickAllowed(card.id)) onSelect(card.id); else event.preventDefault(); }}>
      <span className="task-card-grip" aria-hidden="true">{card.archivedAt ? <Archive size={15} /> : <GripVertical size={15} />}</span>
      {workflowSignal ? <BoardWorkflowMarkers cardId={card.id} signal={workflowSignal} /> : null}
      <span className="task-card-kicker"><span title={`Karten-ID: ${card.id}`}>#{card.id.slice(0, 6)}</span>{card.priority !== 'none' ? <span className={`task-card-priority-text priority-${card.priority}`}>{card.priority === 'low' ? <ArrowDown size={12} aria-hidden="true" /> : card.priority === 'medium' ? null : <ArrowUp size={12} aria-hidden="true" />}{priority?.label ?? card.priority}</span> : null}</span>
      <strong>{card.title}</strong>
      <TeamQuestionHint cardId={card.id} link={coordination} english={english} />
      {card.archivedAt ? <span className="task-card-archive-label">Archiviert</span> : null}
      {card.labels.length > 0 ? <span className="task-card-metadata">
        {card.labels.slice(0, 3).map((label) => <span className="card-label" key={label}>{label}</span>)}
        {card.labels.length > 3 ? <span className="card-label" title={card.labels.slice(3).join(', ')}>+{card.labels.length - 3}</span> : null}
      </span> : null}
      {card.description ? <span className="task-card-description" id={`board-card-description-${card.id}`}>{card.description}</span> : null}
      {card.assigneeMemberId ? <span id={`board-card-assignee-${card.id}`} className="task-card-assignee-row"><TeamCardAssigneeIdentity memberId={card.assigneeMemberId} members={projectMembers} /></span> : null}
      {!card.archivedAt || sessions.length > 0 ? <span className="task-card-footer">
        <span><span className="task-card-agent-state" title={reportedRun} id={`board-card-agent-${card.id}`}>{active
          ? <>{assignedAgent ? <AgentIdentity agent={assignedAgent} /> : 'Agent'} arbeitet</>
          : reportedRun ? reportedRun
          : latestSession?.state === 'failed' || latestSession?.state === 'stopped'
            ? <>{latestAgent ? <AgentIdentity agent={latestAgent} /> : 'Agent'} · {latestSession.state === 'failed' ? 'Lauf fehlgeschlagen' : 'Lauf gestoppt'}</>
            : assignedAgent ? <><AgentIdentity agent={assignedAgent} /> {column.autoStart ? '· Start beim Verschieben' : '· bereit'}</>
              : sessions.length ? 'Letzter Lauf beendet' : 'Kein Agent zugewiesen'}</span></span>
        {!active && sessions.length > 0 ? <span className="task-card-run-count">{sessions.length} Lauf{sessions.length === 1 ? '' : 'e'}</span> : null}
      </span> : null}
    </button>
    <button ref={actionsTrigger} className="card-quick-trigger" type="button" aria-label={`Schnellaktionen für „${card.title}“`} aria-expanded={actionsOpen} aria-controls={actionsOpen ? `card-actions-${card.id}` : undefined} onKeyDown={(event) => { if (actionsOpen && event.key === 'Escape') { event.preventDefault(); closeActions(); } }} onClick={() => { setActionError(''); if (!actionsOpen) { const rect = actionsTrigger.current?.getBoundingClientRect(); if (rect) { const height = 220; const top = rect.bottom + 5 + height <= window.innerHeight ? rect.bottom + 5 : Math.max(8, rect.top - height - 5); setActionsPosition({ top, left: Math.max(8, Math.min(rect.right - 220, window.innerWidth - 228)) }); } } setActionsOpen((open) => !open); }}><MoreHorizontal size={18} aria-hidden="true" /></button>
    {actionsOpen ? createPortal(<div ref={actionsPanel} className="card-quick-actions card-quick-popover" style={actionsPosition} id={`card-actions-${card.id}`} role="group" aria-label={`Schnellaktionen für „${card.title}“`} onKeyDown={(event) => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); closeActions(); } }}>
      {!card.archivedAt && destinations.length ? <button type="button" onClick={() => { setActionsOpen(false); openMove(); }}>Verschieben <kbd>M</kbd></button> : null}
      {!card.archivedAt && previousTitle ? <button type="button" disabled={reordering} onClick={() => { setActionsOpen(false); void submitReorder('up'); }}><ArrowUp size={15} aria-hidden="true" /> Vor „{previousTitle}“ setzen</button> : null}
      {!card.archivedAt && nextTitle ? <button type="button" disabled={reordering} onClick={() => { setActionsOpen(false); void submitReorder('down'); }}><ArrowDown size={15} aria-hidden="true" /> Hinter „{nextTitle}“ setzen</button> : null}
      {sessions.length ? <button type="button" onClick={() => { setActionsOpen(false); actionsTrigger.current?.focus(); onOpenSession(card.id); }}><Terminal size={15} aria-hidden="true" /> Sitzung ansehen</button> : null}
      {hasWorktree ? <button type="button" disabled={actionBusy} onClick={() => void openWorktree()}><FolderOpen size={15} aria-hidden="true" /> Worktree öffnen</button> : null}
      <button type="button" onClick={() => void copyCardId()}><Copy size={15} aria-hidden="true" /> Karten-ID kopieren</button>
      {actionError ? <p className="card-quick-error" role="alert">{actionError}</p> : null}
    </div>, document.body) : null}
    {moveOpen && destination ? createPortal(<form className="card-move-form card-move-popover" style={movePosition} id={`board-move-${card.id}`} onSubmit={(event) => void submitMove(event)} onKeyDown={(event) => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); closeMove(); } }}><label htmlFor={`board-destination-${card.id}`}>Zielspalte für „{card.title}“</label><select ref={destinationSelect} id={`board-destination-${card.id}`} value={destinationId} disabled={moving} onChange={(event) => setDestinationId(event.target.value)}>{destinations.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select>{destination.autoStart && destination.agentId ? <p className="card-move-warning" id={`board-move-warning-${card.id}`}>Beim Verschieben versucht Branchloom, {destinationAgent ? <AgentIdentity agent={destinationAgent} /> : 'den Spaltenagenten'} automatisch zu starten.</p> : null}<div className="card-move-actions"><button className="primary-button small" type="submit" disabled={moving} aria-describedby={destination.autoStart && destination.agentId ? `board-move-warning-${card.id}` : undefined}>Nach „{destination.name}“ verschieben</button><button className="secondary-button small" type="button" onClick={closeMove} disabled={moving}>Abbrechen</button></div></form>, document.body) : null}
  </div>;
}
