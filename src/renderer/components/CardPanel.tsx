import { AgentIdentity } from './AgentIdentity';
import { AgentAvailability, useAgentAvailability } from './AgentAvailability';
import { boardCount, boardLabels } from '../board-language';
import { viewName } from '../project-views';
import { dictationLanguage } from '../dictation-language';
import { languageLocale } from '../language';
import { workCopy } from './work-chat-copy';
import { useUiLanguage } from '../ui-language';
import { cardAgentLabel, cardDiagnostic, cardPanelCopy } from './card-panel-language';
import { trashRequest } from '../../shared/card-trash';
import { CardReferenceNotice } from './CardReference';
import { cardTrashText } from './card-trash-language';
import { SessionTerminal } from './LazySessionTerminal';
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useChatBesideCard } from './useChatPlacement';
import { Archive, Bot, CircleStop, LockKeyhole, Mic, MicOff, Play, Plus, RotateCcw, Send, Terminal, Trash2, UsersRound, X } from 'lucide-react';
import type { Card, CardPriority, ProjectSnapshot, Session, WorktreeReview } from '../../shared/types';
import type { WorktreeCleanupPreview } from '../../shared/worktree-cleanup';
import type { ConflictRadarResult } from '../../shared/conflict-radar';
import { CARD_PRIORITIES } from '../../shared/card-metadata';
import type { Mutate } from './shared';
import { ReviewCardLink } from './BoardReviews';
import { CardChecks } from './CardChecks';
import { CardAttachments } from './CardAttachments';
import { CardContextPanel } from './CardContextPanel';
import { CardMemoryPicker } from './CardMemoryPicker';
import { CARD_MEMORY_STALE, type CardMemorySelection } from '../../shared/card-memory';
import { CardComponentChoicePanel } from './CardComponentChoicePanel';
import { CardAcceptancePanel } from './CardAcceptancePanel';
import { CardGuestFeedback } from './CardGuestFeedback';
import { CardRequirementStatus } from './CardRequirementStatus';
import { CardSplitPanel } from './CardSplitPanel';
import { SessionEvidencePanel } from './SessionEvidencePanel';
import { SessionRecoveryPanel } from './SessionRecoveryPanel';
import { AgentHandoffPanel } from './AgentHandoffPanel';
import { TaskRevisionPanel } from './TaskRevisionPanel';
import { CardSchedulePanel } from './CardSchedulePanel';
import { CardPlanningEditor } from './CardPlanningEditor';
import { ParallelRunPanel } from './ParallelRunPanel';
import type { CardRunGate } from '../../shared/parallel-runs';
import type { CardCriterionEvidenceKind } from '../../shared/card-acceptance';
import { CardQaPanel } from './CardQaPanel';
import { CardBugReplayPanel } from './CardBugReplayPanel';
import { roleCopy } from './role-copy';
import { PrDraftPanel } from './PrDraftPanel';
import { OutputErrorPanel } from './OutputErrorPanel';
import { ConflictRadarNotice } from './ConflictRadarNotice';
import { WorktreeBasis } from './WorktreeBasis';
import { BASIS_PICKER_UNAVAILABLE, BASIS_RESUME_STALE, BASIS_RESUME_UNCERTAIN } from '../../shared/worktree-basis';
import { basisCopy } from '../worktree-basis-language';
import { IntegrationQueuePanel } from './IntegrationQueuePanel';
import { CardDevEnvironmentPanel } from './CardDevEnvironmentPanel';
import { AgentPreviewPanel, usePreviewChoice } from './AgentPreviewPanel';
import { CardTeamDraftSection, type TeamReviewFocus } from './CardTeamDraftSection';
import { TeamCoordinationPanel } from './TeamCoordinationPanel';
import { TeamCardTitleControl } from './TeamCardTitleControl';
import { TeamCardColumnControl } from './TeamCardColumnControl';
import { TeamCardPriorityControl } from './TeamCardPriorityControl';
import { CardMemberRunSection } from './CardMemberRunSection';
import { CardOverview } from './CardOverview';
import { CardWhiteboardLinks } from './CardWhiteboardLinks';
import { CardIdeaSources } from './CardIdeaSources';
import { HostedCardAssigneeControl } from './HostedCardAssigneeControl';
import { ManualRevisionPanel } from './ManualRevisionPanel';
import { DevAccountPanel } from './DevAccountPanel';
import { startConflictRadarRefresh } from '../conflict-radar-schedule';
import { parallelStartWarning } from '../parallel-run-gate';
import { addCardLabel, labelSuggestions } from '../card-labels';
import { observedSessionActivity } from '../activity-transcript';
import { useSessionInputMode, type SessionInputMode } from '../session-input-mode';
import '../card-label-editor.css';
import './card-panel.css';

const ReviewDiffPanel = lazy(() => import('./ReviewDiffPanel').then((module) => ({ default: module.ReviewDiffPanel })));

interface Props {
  focusDisclosureReview?: { id: string; token: number } | null;
  onOpenWorkChat?: (cardId: string) => void;
  onOpenHistory?: (cardId: string) => void;
  onOpenPrivateChat?: (cardId: string) => void;
  onOpenTeamChat?: (cardId: string) => void;
  teamReviewFocus?: TeamReviewFocus | null;
  coordinationByCard?: Record<string, import('../../shared/team-coordination').TeamCoordinationLink>;
  onTeamCardChanged?: () => Promise<void>;
  card: Card; snapshot: ProjectSnapshot; mutate: Mutate; onClose: () => void; onOpenCard: (id: string) => void; onOpenIdea?: (id: string) => void; onOpenWhiteboard?: (nodeId: string) => void; onOpenDesign?: (cardId: string) => void; onOpenBrowser?: () => void; focusSession?: boolean; focusSessionId?: string | null; focusReviewComment?: { id: string; token: number } | null; focusQaSetup?: number; focusWorktree?: { target: 'basis' | 'integration'; token: number }; onOpenDesignOverview?: () => void; focusQaReport?: { id: string; token: number } | null; focusDesignReview?: { id: string; token: number } | null
}

/** Blank input uses the runner’s saved title and description. An explicit task replaces that default. */
export function directCardPrompt(input: string, saved: string, include: boolean,
  labels: Pick<typeof cardPanelCopy.de, 'description' | 'prompt'>) {
  const task = input.trim();
  const description = saved.trim();
  const alreadyIncluded = task.replace(/\r\n?/g, '\n').includes(description.replace(/\r\n?/g, '\n'));
  const prompt = task && description && include && !alreadyIncluded
    ? [labels.description, description, '', labels.prompt, task].join('\n') : task || undefined;
  return { prompt, tooLong: (prompt?.length ?? 0) > 30_000 };
}

/** Silence is a prompt to inspect a direct interactive run, never completion evidence. */
export function inactiveInteractiveMinutes(session: Session | null, inputMode: SessionInputMode, nowMs: number): number | null {
  if (!session || session.state !== 'running' || inputMode !== 'interactive') return null;
  const lastOutput = session.lastOutputAt ? Date.parse(session.lastOutputAt) : NaN;
  const since = Number.isFinite(lastOutput) ? lastOutput : Date.parse(session.startedAt);
  if (!Number.isFinite(since)) return null;
  const minutes = Math.floor((nowMs - since) / 60_000);
  return minutes >= 15 ? minutes : null;
}

export function CardConversationActions({ card, onOpenWorkChat, onOpenPrivateChat, onOpenTeamChat }:
  Pick<Props, 'card' | 'onOpenWorkChat' | 'onOpenPrivateChat' | 'onOpenTeamChat'>) {
  const language = useUiLanguage();
  const t = cardPanelCopy[language];
  if (card.archivedAt) return null;
  return <>
    {onOpenWorkChat && <button className="text-button" type="button" onClick={() => onOpenWorkChat(card.id)}>
      <Bot size={15} aria-hidden /> {workCopy(language)('chat')}</button>}
    {onOpenPrivateChat && <button className="text-button" type="button" onClick={() => onOpenPrivateChat(card.id)}>
      <LockKeyhole size={15} aria-hidden="true" /> {t.privateChat}</button>}
    {onOpenTeamChat && <button className="text-button" type="button" onClick={() => onOpenTeamChat(card.id)}>
      <UsersRound size={15} aria-hidden="true" /> {t.teamChat}</button>}
  </>;
}

export function CardPanel({ onOpenWorkChat, onOpenPrivateChat, onOpenTeamChat, onOpenHistory, coordinationByCard, card, snapshot, mutate, onClose, onOpenCard, onOpenIdea, onOpenWhiteboard, onOpenDesign, onOpenBrowser, focusSession, focusSessionId, focusReviewComment, focusQaReport, focusDesignReview, focusDisclosureReview, focusQaSetup, focusWorktree, onOpenDesignOverview, teamReviewFocus, onTeamCardChanged }: Props) {
  const language = useUiLanguage();
  const t = cardPanelCopy[language];
  const besideChat = useChatBesideCard(true);
  const board = boardLabels(language);
  const locale = languageLocale(language);
  const diagnostic = (message: string) => cardDiagnostic(language, message);
  const [title, setTitle] = useState(card.title);
  const [host, setHost] = useState<{ cardId: string; workspaceId: string | null } | null>(null);
  const [teamRevision, setTeamRevision] = useState<{ cardId: string; revision: number | null } | null>(null);
  const recordWorkspace = useCallback((workspaceId: string | null) => setHost({ cardId: card.id, workspaceId }), [card.id]);
  const recordRevision = useCallback((revision: number | null) => setTeamRevision({ cardId: card.id, revision }), [card.id]);
  const workspaceId = host?.cardId === card.id ? host.workspaceId : undefined;
  const revision = teamRevision?.cardId === card.id ? teamRevision.revision : null;
  const teamCards = useMemo(() => {
    if (!workspaceId || revision === null || card.archivedAt) return [];
    const running = new Map(snapshot.sessions.filter((session) => session.state === 'running')
      .map((session) => [session.cardId, session]));
    return snapshot.cards.filter((item) => item.projectId === card.projectId && !item.archivedAt)
      .map(({ id, title, planningArea }) => ({ id, title, planningArea, revision: snapshot.team?.revisions[id], coordination: coordinationByCard?.[id],
        runningSince: running.get(id)?.startedAt,
        localAgentId: running.get(id)?.agentId }));
  }, [workspaceId, revision, card.archivedAt, card.projectId, snapshot.cards, snapshot.sessions, snapshot.team, coordinationByCard]);
  const [teamEditing, setTeamEditing] = useState(false);
  function closePanel() {
    if (teamEditing && !window.confirm(t.discardTeam)) return false;
    onClose();
    return true;
  }
  const [teamNotice, setTeamNotice] = useState<{ cardId: string; text: 'prioritySaved' | 'columnStarted' | 'columnFailed' | 'columnPending' | 'columnSaved' } | null>(null);
  const refreshTeamCard = async () => { await onTeamCardChanged?.(); };
  const [description, setDescription] = useState(card.description);
  const [priority, setPriority] = useState<CardPriority>(card.priority);
  const [labels, setLabels] = useState(card.labels);
  const [labelDraft, setLabelDraft] = useState('');
  const [metadataError, setMetadataError] = useState('');
  const [agentId, setAgentId] = useState('');
  const [prompt, setPrompt] = useState('');
  const [includeDescription, setIncludeDescription] = useState(true);
  const promptField = useRef<HTMLTextAreaElement>(null);
  const [checkFocus, setCheckFocus] = useState<{ cardId: string; field: 'prompt' | 'qa' | 'replay' } | null>(null);
  const [memoryChoice, setMemoryChoice] = useState<{ key: string; selection: CardMemorySelection } | null>(null);
  const [memoryRevision, setMemoryRevision] = useState(0);
  const [memoryNotice, setMemoryNotice] = useState<'' | 'memoryChanged' | 'memoryStale' | 'memoryUnknown'>('');
  const [starting, setStarting] = useState(false);
  const [codexStartMode, setCodexStartMode] = useState<'one-shot' | 'interactive'>('one-shot');
  const [useWorktree, setUseWorktree] = useState(false);
  const [runGate, setRunGate] = useState<CardRunGate | null>(null);
  const [message, setMessage] = useState('');
  const [sessionChoice, setSessionChoice] = useState<string | null>(focusSessionId ?? null);
  const [clockNow, setClockNow] = useState(() => Date.now());
  const [recording, setRecording] = useState(false);
  const [transcribing, setTranscribing] = useState(false);
  const [voiceError, setVoiceError] = useState('');
  const [archiveError, setArchiveError] = useState('');
  const [archiveBusy, setArchiveBusy] = useState(false);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [deleteError, setDeleteError] = useState('');
  const [deletionPreview, setDeletionPreview] = useState<{ canDelete: boolean; reason: string | null } | null>(null);
  const [contextAttachmentRequest, setContextAttachmentRequest] = useState<{ cardId: string; attachmentId: string; token: number } | null>(null);
  const [worktreeReview, setWorktreeReview] = useState<WorktreeReview | null | undefined>(undefined);
  const [cleanupPreview, setCleanupPreview] = useState<WorktreeCleanupPreview | null | undefined>(undefined);
  const [worktreeBusy, setWorktreeBusy] = useState(false);
  const [worktreeError, setWorktreeError] = useState('');
  const cleanupRequest = useRef(0);
  const [showDiffReview, setShowDiffReview] = useState(false);
  const [directDesign, setDirectDesign] = useState<{ id: string; cardId: string; token: number } | null>(null);
  useEffect(() => { setDirectDesign(null); }, [card.id, focusDesignReview?.token, focusDisclosureReview?.token]);
  const [criterionQaFocus, setCriterionQaFocus] = useState<{ id: string; token: number } | null>(null);
  const [criterionReviewFocus, setCriterionReviewFocus] = useState<{ id: string; token: number } | null>(null);
  const [conflictRadar, setConflictRadar] = useState<ConflictRadarResult | null>(null);
  const [conflictBusy, setConflictBusy] = useState(false);
  const [conflictError, setConflictError] = useState('');
  const conflictRequest = useRef(0);
  const conflictInFlight = useRef(false);
  const conflictSessionKey = useRef('');
  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const drawerRef = useRef<HTMLElement | null>(null);
  const closeButtonRef = useRef<HTMLButtonElement | null>(null);
  const basisRef = useRef<HTMLDivElement | null>(null);
  const integrationRef = useRef<HTMLDivElement | null>(null);
  const sessionHeadingRef = useRef<HTMLDivElement | null>(null);
  const bugReplayRef = useRef<HTMLElement | null>(null);

  const lastCard = useRef(card);
  // Incoming team edits update untouched controls without discarding local input.
  useEffect(() => {
    const previous = lastCard.current;
    lastCard.current = card;
    if (previous.id !== card.id) return;
    if (previous.title !== card.title) setTitle((value) => value === previous.title ? card.title : value);
    if (previous.description !== card.description) setDescription((value) => value === previous.description ? card.description : value);
    if (previous.priority !== card.priority) setPriority((value) => value === previous.priority ? card.priority : value);
    if (previous.labels.join('\n') !== card.labels.join('\n'))
      setLabels((value) => value.join('\n') === previous.labels.join('\n') ? card.labels : value);
  }, [card]);
  useEffect(() => { cleanupRequest.current += 1; setTitle(card.title); setDescription(card.description); setPriority(card.priority); setLabels(card.labels); setLabelDraft(''); setMetadataError(''); setAgentId(''); setPrompt(''); setIncludeDescription(true); setCodexStartMode('one-shot'); setMessage(''); setUseWorktree(false); setDeleteError(''); setDeletionPreview(null); setWorktreeReview(undefined); setCleanupPreview(undefined); setWorktreeBusy(false); setWorktreeError(''); setShowDiffReview(false); setCriterionQaFocus(null); setCriterionReviewFocus(null); setConflictRadar(null); setConflictError(''); }, [card.id]);
  useEffect(() => {
    if (snapshot.team) return;
    let current = true;
    void window.studio.previewCardDeletion(card.id).then((preview) => {
      if (current) setDeletionPreview(preview);
    }).catch((reason) => {
      if (current) setDeleteError(reason instanceof Error ? reason.message : String(reason));
    });
    return () => { current = false; };
  }, [card.id, card.updatedAt, snapshot.team?.workspaceId]);
  // Wait for the native dialog to unmount. An inert drawer cannot accept focus.
  useEffect(() => {
    if (!checkFocus) return;
    setCheckFocus(null);
    if (checkFocus.cardId !== card.id) return;
    const field = checkFocus.field === 'prompt' ? promptField.current : checkFocus.field === 'replay' ? bugReplayRef.current
      : drawerRef.current?.querySelector<HTMLInputElement>('.card-qa input[type="url"]');
    field?.focus({ preventScroll: true });
    if (field && field === promptField.current) promptField.current.setSelectionRange(promptField.current.value.length, promptField.current.value.length);
    field?.scrollIntoView?.({ block: 'center' });
  }, [checkFocus, card.id]);
  useEffect(() => { setSessionChoice(focusSessionId ?? null); }, [card.id, focusSessionId]);
  useEffect(() => {
    if (focusWorktree) {
      const area = focusWorktree.target === 'basis' ? basisRef.current : integrationRef.current;
      area?.focus({ preventScroll: true });
      area?.scrollIntoView?.({ block: 'start' });
    } else if (focusQaSetup !== undefined) {
      const field = drawerRef.current?.querySelector<HTMLInputElement>('.card-qa input[type="url"]');
      field?.focus({ preventScroll: true });
      field?.scrollIntoView?.({ block: 'center' });
    } else if (focusSession && sessionHeadingRef.current) {
      sessionHeadingRef.current.scrollIntoView({ block: 'start' });
      sessionHeadingRef.current.focus();
    } else closeButtonRef.current?.focus();
  }, [card.id, focusSession, focusSessionId, focusQaSetup, focusWorktree?.token, focusWorktree?.target]);
  useEffect(() => { if (focusReviewComment) setShowDiffReview(true); }, [card.id, focusReviewComment?.id, focusReviewComment?.token]);
  useEffect(() => { setCriterionReviewFocus(null); }, [focusReviewComment?.token]);
  useEffect(() => { setCriterionQaFocus(null); }, [focusQaReport?.token]);
  useEffect(() => () => { recorderRef.current?.stop(); streamRef.current?.getTracks().forEach((track) => track.stop()); }, []);
  useEffect(() => () => { conflictRequest.current += 1; conflictInFlight.current = false; }, []);

  const sessions = useMemo(() => snapshot.sessions.filter((item) => item.cardId === card.id).sort((a, b) => b.startedAt.localeCompare(a.startedAt)), [snapshot.sessions, card.id]);
  const session = sessions.find((item) => item.id === sessionChoice) ?? sessions.find((item) => item.state === 'running') ?? sessions[0] ?? null;
  const basisRestriction = session && snapshot.basisRestrictions?.[session.id];
  const hasRunningSession = sessions.some((item) => item.state === 'running');
  const workflowHaltpoints = snapshot.workflows.filter((flow) => flow.cardIds.includes(card.id) && flow.haltpoint);
  useEffect(() => {
    // A drawer can stay open across periodic snapshots. Check at most once per
    // 30 seconds, while its current agent is running, without blocking renders.
    const key = `${card.id}:${session?.id ?? ''}:${session?.state ?? ''}`;
    if (conflictSessionKey.current !== key) {
      conflictSessionKey.current = key;
      conflictRequest.current += 1;
      conflictInFlight.current = false;
      setConflictRadar(null);
      setConflictError('');
      setConflictBusy(false);
    }
    const stop = startConflictRadarRefresh(session?.state === 'running', () => { void reviewConflicts(); });
    return stop;
  }, [card.id, session?.id, session?.state]);
  const sessionAgent = session ? snapshot.agents.find((item) => item.id === session.agentId) : null;
  const sessionInputMode = useSessionInputMode(card.projectId, session, sessionAgent?.kind);
  useEffect(() => {
    if (session?.state !== 'running' || sessionInputMode !== 'interactive') return;
    setClockNow(Date.now());
    const timer = window.setInterval(() => setClockNow(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, [session?.id, session?.state, sessionInputMode]);
  const inactiveMinutes = inactiveInteractiveMinutes(session, sessionInputMode, clockNow);
  const enabledAgents = snapshot.agents.filter((item) => item.enabled);
  const cardColumn = snapshot.columns.find((column) => column.id === card.columnId);
  const columnAgent = enabledAgents.find((item) => item.id === cardColumn?.agentId);
  const overviewSession = sessions.find((item) => item.state === 'running') ?? sessions[0] ?? null;
  const defaultAgentId = columnAgent?.id ?? '';
  const chosenAgentId = agentId || defaultAgentId;
  const chosenAgent = enabledAgents.find((item) => item.id === chosenAgentId);
  const lookup = useAgentAvailability(!card.archivedAt && !hasRunningSession ? enabledAgents : [],
    JSON.stringify(['local', card.projectId, card.id]));
  const unsavedCard = title.trim() !== card.title || description !== card.description || priority !== card.priority
    || Boolean(labelDraft.trim()) || labels.join('\n') !== card.labels.join('\n');
  const task = directCardPrompt(prompt, card.description, includeDescription, t);
  const memoryAvailable = !task.tooLong && chosenAgent && chosenAgent.kind !== 'custom' && !card.archivedAt && !hasRunningSession;
  const request = useMemo(() => ({
    projectId: card.projectId, cardId: card.id, agentId: chosenAgentId, prompt: task.prompt, useWorktree,
  }), [card.projectId, card.id, chosenAgentId, task.prompt, useWorktree]);
  // Never reuse an earlier choice after a recipient, task, or launch setting changes.
  const memoryKey = JSON.stringify([request, card.updatedAt, unsavedCard, chosenAgent?.kind, chosenAgent?.model,
    codexStartMode, useWorktree, hasRunningSession, memoryRevision]);
  const previewChoice = usePreviewChoice(card.id, chosenAgentId, JSON.stringify([memoryKey, chosenAgent]),
    Boolean(memoryAvailable && useWorktree && workspaceId === null && !unsavedCard), language, starting);
  const memory = memoryAvailable && !unsavedCard && memoryChoice?.key === memoryKey ? memoryChoice.selection : undefined;
  const chooseMemory = useCallback((selection: CardMemorySelection | null) => {
    setMemoryChoice(selection ? { key: memoryKey, selection } : null);
    setMemoryNotice('');
  }, [memoryKey]);
  useEffect(() => {
    if (memoryChoice && !memory) {
      setMemoryChoice(null);
      setMemoryNotice('memoryChanged');
    }
  }, [memoryChoice, memory]);
  useEffect(() => { setMemoryNotice(''); }, [card.id]);
  async function startAgent() {
    if (starting || task.tooLong || previewChoice.blocked || lookup.blocked(chosenAgent)) return;
    setStarting(true);
    setMemoryNotice('');
    setMemoryChoice(null);
    try {
      const session = await mutate(() => window.studio.startSession({
        cardId: card.id, agentId: chosenAgentId, prompt: request.prompt, useWorktree,
        ...(previewChoice.approval ? { previewApproval: previewChoice.approval } : {}),
        ...(chosenAgent?.kind === 'codex' ? { mode: codexStartMode } : {}),
        ...(memory ? { memory } : {}),
      }).catch((error: unknown) => {
        // Only this preflight failure proves there was no session. Electron prefixes IPC errors.
        if (memory && error instanceof Error && error.message.endsWith(CARD_MEMORY_STALE)) return 'stale' as const;
        throw error;
      }));
      if (lastCard.current.id !== card.id) return;
      if (session === 'stale') {
        setMemoryNotice('memoryStale');
      } else if (session && previewChoice.approval) {
        setSessionChoice(session.id);
        previewChoice.setOpened(session.id);
      } else if (!session && memory) {
        setMemoryNotice('memoryUnknown');
      }
    } finally { previewChoice.reset(); setMemoryRevision((n) => n + 1); setStarting(false); }
  }
  const acceptRunGate = useCallback((next: CardRunGate | null) => setRunGate(next), []);
  const parallelWarning = parallelStartWarning(runGate, useWorktree);
  const startBlocked = task.tooLong || !runGate || runGate.cardId !== card.id || !runGate.canStart || Boolean(parallelWarning) || lookup.blocked(chosenAgent);


  async function saveCard(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (card.archivedAt) return;
    let nextLabels = labels;
    try { if (labelDraft.trim()) nextLabels = addCardLabel(labels, labelDraft); }
    catch (reason) { setMetadataError(reason instanceof Error ? reason.message : String(reason)); return; }
    const saved = await mutate(() => window.studio.updateCard({
      id: card.id,
      ...(workspaceId === null && title.trim() !== card.title ? { title: title.trim() } : {}),
      ...(description !== card.description ? { description } : {}),
      ...(workspaceId === null && priority !== card.priority ? { priority } : {}),
      ...(nextLabels.join('\n') !== card.labels.join('\n') ? { labels: nextLabels } : {}),
    }));
    if (saved) { setLabels(nextLabels); setLabelDraft(''); setMetadataError(''); }
  }

  function addLabel() {
    try { setLabels(addCardLabel(labels, labelDraft)); setLabelDraft(''); setMetadataError(''); }
    catch (reason) { setMetadataError(reason instanceof Error ? reason.message : String(reason)); }
  }

  function openAcceptanceEvidence(kind: CardCriterionEvidenceKind, sourceId: string) {
    if (kind === 'qa') setCriterionQaFocus((old) => ({ id: sourceId, token: (old?.token ?? 0) + 1 }));
    else { setShowDiffReview(true); setCriterionReviewFocus((old) => ({ id: sourceId, token: (old?.token ?? 0) + 1 })); }
  }

  function resumeSession(sessionId: string, picker = false) {
    return mutate(() => window.studio.resumeCodexSession(picker ? { sessionId, picker } : { sessionId }).catch((error: unknown) => {
      if (error instanceof Error && error.message.endsWith(BASIS_PICKER_UNAVAILABLE)) throw new Error(basisCopy[language].picker);
      if (error instanceof Error && error.message.endsWith(BASIS_RESUME_STALE)) throw new Error(basisCopy[language].advanced);
      if (error instanceof Error && error.message.endsWith(BASIS_RESUME_UNCERTAIN)) throw new Error(basisCopy[language].inspect);
      throw error;
    }));
  }

  async function reviewWorktree() {
    const request = ++cleanupRequest.current;
    setWorktreeBusy(true); setWorktreeError(''); setCleanupPreview(undefined);
    try {
      const review = await window.studio.reviewCardWorktree(card.id);
      if (request !== cleanupRequest.current) return;
      setWorktreeReview(review);
      if (review) await reviewConflicts();
      else setConflictRadar(null);
    }
    catch (reason) { if (request === cleanupRequest.current) setWorktreeError(reason instanceof Error ? reason.message : String(reason)); }
    finally { if (request === cleanupRequest.current) setWorktreeBusy(false); }
  }

  async function checkCleanup() {
    const request = ++cleanupRequest.current;
    setWorktreeBusy(true); setWorktreeError(''); setCleanupPreview(undefined);
    try {
      const preview = await window.studio.previewCardWorktreeCleanup(card.id);
      if (request === cleanupRequest.current) setCleanupPreview(preview);
    }
    catch (reason) { if (request === cleanupRequest.current) setWorktreeError(reason instanceof Error ? reason.message : String(reason)); }
    finally { if (request === cleanupRequest.current) setWorktreeBusy(false); }
  }

  async function reviewConflicts() {
    if (conflictInFlight.current) return;
    conflictInFlight.current = true;
    const request = ++conflictRequest.current;
    setConflictBusy(true); setConflictError('');
    try {
      const result = await window.studio.reviewCardConflicts(card.id);
      if (request === conflictRequest.current) setConflictRadar(result);
    } catch (reason) {
      if (request === conflictRequest.current) {
        setConflictRadar(null);
        setConflictError(reason instanceof Error ? reason.message : String(reason));
      }
    } finally {
      if (request === conflictRequest.current) {
        conflictInFlight.current = false;
        setConflictBusy(false);
      }
    }
  }

  async function changeArchive(archived: boolean) {
    if (archived && !window.confirm(t.archiveQuestion.replace('{title}', () => card.title))) return;
    setArchiveBusy(true); setArchiveError('');
    const changed = await mutate(async () => {
      try { return await window.studio.setCardArchived({ id: card.id, archived }); }
      catch (reason) { setArchiveError(reason instanceof Error ? reason.message : String(reason)); throw reason; }
    });
    setArchiveBusy(false);
    if (changed) onClose();
  }

  const unsavedTrash = unsavedCard || !!prompt.trim() || !!message.trim();
  async function moveUnusedCard() {
    if (snapshot.team || unsavedTrash || deleteBusy) return;
    setDeleteBusy(true); setDeleteError('');
    try {
      const current = await window.studio.previewCardDeletion(card.id);
      setDeletionPreview(current);
      if (!current.canDelete) return;
      if (!window.confirm(t.deleteQuestion.replace('{title}', () => card.title))) return;
      const moved = await mutate(async () => {
        try { return await window.studio.localCardTrash(trashRequest(card)); }
        catch (reason) { setDeleteError(reason instanceof Error ? reason.message : String(reason)); throw reason; }
      });
      if (moved?.projectId === card.projectId && moved.items.some(item => item.id === card.id)) onClose();
    } catch (reason) {
      setDeleteError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setDeleteBusy(false);
    }
  }

  async function send(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!session || sessionInputMode !== 'interactive' || !message.trim()) return;
    const sent = await mutate(() => window.studio.sendSession({ sessionId: session.id, text: message.trim() }));
    if (sent !== null) setMessage('');
  }

  async function startRecording() {
    setVoiceError('');
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      setVoiceError(cardPanelCopy.de.noMic);
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;
      const preferred = ['audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus'].find((type) => MediaRecorder.isTypeSupported(type));
      const recorder = new MediaRecorder(stream, preferred ? { mimeType: preferred } : undefined);
      recorderRef.current = recorder;
      const chunks: Blob[] = [];
      recorder.ondataavailable = (event) => { if (event.data.size) chunks.push(event.data); };
      recorder.onerror = () => setVoiceError(cardPanelCopy.de.recordFailed);
      recorder.onstop = async () => {
        stream.getTracks().forEach((track) => track.stop());
        streamRef.current = null;
        setRecording(false);
        if (chunks.length === 0) { setVoiceError(cardPanelCopy.de.recordEmpty); return; }
        setTranscribing(true);
        try {
          const audio = new Uint8Array(await new Blob(chunks, { type: recorder.mimeType }).arrayBuffer());
          const text = await window.studio.transcribe(audio, dictationLanguage());
          setPrompt((old) => [old.trim(), text.trim()].filter(Boolean).join(' '));
        } catch (reason) {
          setVoiceError(reason instanceof Error ? reason.message : String(reason));
        } finally { setTranscribing(false); }
      };
      recorder.start(250);
      setRecording(true);
    } catch (reason) {
      streamRef.current?.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
      setVoiceError(reason instanceof Error ? reason.message : String(reason));
    }
  }

  return <div className="drawer-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) closePanel(); }}>
    <aside ref={drawerRef} className="card-drawer" role="dialog" aria-modal={besideChat ? undefined : true} aria-labelledby={`card-dialog-title-${card.id}`} onKeyDown={(event) => {
      if (event.key === 'Escape') { event.stopPropagation(); closePanel(); return; }
      if (event.key !== 'Tab' || besideChat) return;
      const controls = [...(drawerRef.current?.querySelectorAll<HTMLElement>('button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), a[href], summary, [tabindex]:not([tabindex="-1"])') ?? [])].filter((item) => item.getClientRects().length > 0);
      const first = controls[0];
      const last = controls.at(-1);
      if (!first || !last) return;
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
    }}><header className="drawer-header"><div><small title={card.id}>{t.card} #{card.id.slice(0, 6)} · {snapshot.columns.find((column) => column.id === card.columnId)?.name}{card.archivedAt ? ` · ${t.archived}` : ''}</small><h2 id={`card-dialog-title-${card.id}`}>{card.title}</h2><div className="card-header-tools">
          <CardConversationActions card={card} onOpenWorkChat={onOpenWorkChat} onOpenPrivateChat={onOpenPrivateChat} onOpenTeamChat={onOpenTeamChat} />
          {onOpenHistory && <button className="text-button" type="button" onClick={() => {
            const dirty = teamEditing || description !== card.description || title !== card.title || priority !== card.priority ||
              JSON.stringify(labels) !== JSON.stringify(card.labels) || labelDraft.trim() || prompt.trim();
            if (!dirty || window.confirm(board('discard'))) onOpenHistory(card.id);
          }}>{viewName('changelog', language)}</button>}
          <CardChecks key={card.id} card={card} agents={snapshot.agents} agentId={chosenAgentId}
            focusDesignReview={directDesign?.cardId === card.id ? directDesign : focusDesignReview}
            focusDisclosureReview={directDesign?.cardId === card.id ? null : focusDisclosureReview}
            focusReportId={(criterionQaFocus ?? focusQaReport)?.id} hasPrompt={Boolean(prompt.trim())}
            paused={snapshot.runPause?.state === 'paused' || snapshot.runPause?.state === 'requested'}
            onOpenQa={() => setCheckFocus({ cardId: card.id, field: 'qa' })}
            onOpenTests={workspaceId === null ? () => setCheckFocus({ cardId: card.id, field: 'replay' }) : undefined}
            onDraft={(question, target) => {
              if (lastCard.current.id !== card.id) return;
              setAgentId(target);
              setPrompt(old => old.includes(question) ? old : [old, question].filter(Boolean).join('\n\n'));
              setCheckFocus({ cardId: card.id, field: 'prompt' });
            }} />
          <button className="text-button card-replay-jump" type="button" onClick={() => { bugReplayRef.current?.scrollIntoView({ block: 'start', behavior: 'smooth' }); bugReplayRef.current?.focus({ preventScroll: true }); }}>{workspaceId === null ? roleCopy(language)('user') : t.replays}</button></div></div><button ref={closeButtonRef} className="icon-button" type="button" aria-label={t.close} onClick={closePanel}><X size={19} /></button></header>
      <div className="drawer-content">
        <CardReferenceNotice key={'reference-' + card.id} card={card} snapshot={snapshot} language={language} mutate={mutate} />
        <CardOverview card={card} column={cardColumn} columnAgent={columnAgent} latestSession={overviewSession}
          assigneeContent={<HostedCardAssigneeControl key={card.id} projectId={card.projectId} cardId={card.id} assigneeMemberId={card.assigneeMemberId}
            updatedAt={card.updatedAt} onRevision={recordRevision} />}
          reviewerContent={!card.archivedAt && <ReviewCardLink id={card.id} asFact />}
          whiteboardContent={onOpenWhiteboard ? <CardWhiteboardLinks cardId={card.id} onOpenWhiteboard={onOpenWhiteboard} /> : null}
          sourceContent={onOpenIdea ? <CardIdeaSources projectId={card.projectId} cardId={card.id} onOpenIdea={onOpenIdea} /> : null} />
        <CardPlanningEditor card={card} mutate={mutate} />
        <CardGuestFeedback projectId={card.projectId} cardId={card.id} />
        {!card.archivedAt ? <CardTeamDraftSection projectId={card.projectId} cardId={card.id} cardTitle={card.title}
          updatedAt={card.updatedAt} onWorkspace={recordWorkspace} teamReviewFocus={teamReviewFocus} onTeamCardChanged={onTeamCardChanged} />
          : teamReviewFocus?.cardId === card.id ? <p role="status">{t.archivedReview}</p> : null}
        {workspaceId && !card.archivedAt && revision !== null ? <TeamCoordinationPanel
          workspaceId={workspaceId} projectId={card.projectId} cardId={card.id} cards={teamCards}
          initiallyOpen={Boolean(coordinationByCard?.[card.id]?.openQuestions)} onEditing={setTeamEditing}
          onOpenCard={(id) => {
            if (description === card.description || window.confirm(t.discardDescription)) onOpenCard(id);
          }} /> : null}
        <CardMemberRunSection key={card.id} projectId={card.projectId} cardId={card.id} />
        {workspaceId && !card.archivedAt && revision !== null ? <TeamCardTitleControl key={`team-title-${card.id}`}
          workspaceId={workspaceId} projectId={card.projectId} card={{ id: card.id, title: card.title, revision }}
          onReload={refreshTeamCard} /> : null}
        <form className="stacked-form card-content-editor" onSubmit={(event) => void saveCard(event)}><fieldset className="archive-fieldset" disabled={Boolean(card.archivedAt)}>
          {!workspaceId ? <label>{t.title}<input value={title} disabled={workspaceId === undefined} required maxLength={160} onChange={(event) => setTitle(event.target.value)} /></label> : null}
          <label>{t.description}<textarea rows={5} value={description} onChange={(event) => setDescription(event.target.value)} placeholder={t.descriptionHint} /></label>
          <details className="card-detail-group card-metadata-group" data-team-revision={workspaceId ? revision : undefined}>
            <summary>{t.metadata}</summary>
            <div className="card-detail-group-content">
              {workspaceId && revision !== null ? <>
                <TeamCardPriorityControl workspaceId={workspaceId} projectId={card.projectId}
                  card={{ id: card.id, priority: card.priority, revision }} onReload={refreshTeamCard}
                  onSaved={() => setTeamNotice({ cardId: card.id, text: 'prioritySaved' })} />
                <TeamCardColumnControl canStartAgent key={`${card.id}:${card.columnId}`} workspaceId={workspaceId} projectId={card.projectId}
                  card={{ id: card.id, columnId: card.columnId, revision }}
                  columns={snapshot.columns.map((item) => ({ id: item.id, name: item.name, startsAgent: item.autoStart }))}
                  onReload={refreshTeamCard} onSaved={(state) => setTeamNotice({ cardId: card.id, text: state === 'started'
                    ? 'columnStarted' : state === 'failed'
                      ? 'columnFailed' : state
                        ? 'columnPending' : 'columnSaved' })} />
                {teamNotice?.cardId === card.id ? <p className="inline-note" role="status">{t[teamNotice.text]}</p> : null}
              </> : null}
              <div className="card-metadata-fields">
                {!workspaceId ? <label>{board('priority')}<select value={priority} disabled={workspaceId === undefined} onChange={(event) => setPriority(event.target.value as CardPriority)}>{CARD_PRIORITIES.map((item) => <option key={item.value} value={item.value}>{board(item.value)}</option>)}</select></label> : null}
            <div className="card-label-editor"><label htmlFor={`card-label-input-${card.id}`}>{t.labels}</label><div className="card-label-editor-list">{labels.map((label) => <span className="card-label-editor-chip" key={label}>{label}<button type="button" aria-label={t.removeLabel.replace('{label}', () => label)} onClick={() => setLabels((current) => current.filter((item) => item !== label))}><X size={12} aria-hidden="true" /></button></span>)}</div><div className="card-label-editor-add"><input id={`card-label-input-${card.id}`} aria-label={t.newLabel} list={`card-label-suggestions-${card.id}`} value={labelDraft} maxLength={32} onChange={(event) => { setLabelDraft(event.target.value); setMetadataError(''); }} onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); addLabel(); } }} placeholder={t.addOrSelect} /><button className="secondary-button small" type="button" disabled={!labelDraft.trim() || labels.length >= 12 && !labels.some((item) => item.toLocaleLowerCase('de-DE') === labelDraft.trim().toLocaleLowerCase('de-DE'))} onClick={addLabel}><Plus size={14} /> {t.add}</button></div><datalist id={`card-label-suggestions-${card.id}`}>{labelSuggestions(snapshot.cards, labels).map((label) => <option key={label} value={label} />)}</datalist><small>{t.labelLimit}</small>{metadataError ? <small role="alert" className="card-label-error">{diagnostic(metadataError)}</small> : null}</div>
          </div>
              {!workspaceId ? <label>{board('column')}<select value={card.columnId} disabled={workspaceId === undefined} onChange={(event) => void mutate(() => window.studio.moveCard({ id: card.id, columnId: event.target.value }))}>{[...snapshot.columns].sort((a, b) => a.position - b.position).map((column) => <option key={column.id} value={column.id}>{column.name}</option>)}</select></label> : null}
            </div>
          </details>
          <div className="form-row"><button className="secondary-button" type="submit">{t.save}</button></div>
        </fieldset></form>
        <div className="archive-controls">
          {card.archivedAt ? <><p>{t.archiveDate.replace('{date}', new Date(card.archivedAt).toLocaleString(locale))}</p><button className="secondary-button" type="button" disabled={archiveBusy} onClick={() => void changeArchive(false)}><RotateCcw size={15} /> {t.restore}</button></> : <button className="text-button archive-action" type="button" disabled={archiveBusy} onClick={() => void changeArchive(true)}><Archive size={15} /> {t.archive}</button>}
          {!snapshot.team && <>
            <button className="text-button card-delete-action" type="button" disabled={deleteBusy || unsavedTrash || !deletionPreview?.canDelete} onClick={() => void moveUnusedCard()}><Trash2 size={15} /> {t.deleteCard}</button>
            {deletionPreview && !deletionPreview.canDelete ? <p className="card-delete-reason" role="status">{deletionPreview.reason && diagnostic(deletionPreview.reason)}</p>
              : unsavedTrash && <p className="card-delete-reason" role="status">{cardTrashText[language].dirty}</p>}
          </>}
        </div>
        {archiveError ? <p className="inline-error" role="alert">{archiveError}</p> : null}
        {deleteError ? <p className="inline-error" role="alert">{deleteError}</p> : null}
        <details className="card-detail-group"><summary>{t.planning}</summary><div className="card-detail-group-content">
        <CardSchedulePanel card={card} mutate={mutate} />
        <label className="field-label"><span style={{ display: 'flex', alignItems: 'center', gap: 8 }}><input type="checkbox" style={{ width: 'auto' }} checked={card.wireframeRequired} disabled={Boolean(card.archivedAt) || session?.state === 'running'} onChange={(event) => void mutate(() => window.studio.updateCard({ id: card.id, wireframeRequired: event.target.checked }))} /> {t.wireframe}</span></label>
        <p className="field-help">{t.wireframeHint}</p>
        {onOpenDesign ? <button type="button" className="secondary-button" onClick={() => { if (closePanel()) onOpenDesign(card.id); }}>{t.openWireframe}</button> : null}
        <div className="drawer-divider" />
        <CardAttachments key={`attachments-${card.id}`} card={card} onPrepareContext={(attachmentId) => setContextAttachmentRequest((previous) => ({ cardId: card.id, attachmentId, token: (previous?.token ?? 0) + 1 }))} />
        <div className="drawer-divider" />
        <CardContextPanel key={`context-${card.id}`} card={card} attachmentRequest={contextAttachmentRequest?.cardId === card.id ? contextAttachmentRequest : null} />
        <div className="drawer-divider" />
        <CardComponentChoicePanel key={`components-${card.id}`} cardId={card.id} projectId={card.projectId} archived={Boolean(card.archivedAt)} />
        <div className="drawer-divider" />
        <CardAcceptancePanel key={`acceptance-${card.id}`} card={card} onOpenEvidence={openAcceptanceEvidence} />
        <CardRequirementStatus projectId={card.projectId} cardId={card.id} onOpenCard={onOpenCard} />
        <div className="drawer-divider" />
        <CardSplitPanel key={`split-${card.id}`} card={card} columns={snapshot.columns} queue={snapshot.queue} mutate={mutate} onOpenCard={onOpenCard} />
        </div></details>
        <div className="section-heading"><Bot size={19} /><h3>{board('agent')}</h3></div>
        <p className="section-copy">{card.archivedAt ? t.archivedAgent : columnAgent ? <>{t.columnPrefix.replace('{column}', () => cardColumn?.name ?? '')}<AgentIdentity agent={columnAgent} />{t.columnSuffix}</> : cardColumn?.agentId ? t.columnUnavailable : t.noAgent}</p>
        {columnAgent ? <details className="card-agent-choice"><summary>{agentId ? <>{t.agentForRun}: {chosenAgent ? <AgentIdentity agent={chosenAgent} /> : t.changeAgent}</> : <>{t.currentAgent} <AgentIdentity agent={columnAgent} /></>}</summary><label className="field-label">{t.oneTimeAgent}<select value={chosenAgentId} disabled={Boolean(card.archivedAt)} onChange={(event) => setAgentId(event.target.value)}>{enabledAgents.map((item) => <option key={item.id} value={item.id}>{lookup.label(item, cardAgentLabel(language, item) + (item.model ? ` · ${item.model}` : ''))}</option>)}</select></label></details> : <label className="field-label">{t.agentForRun}<select value={chosenAgentId} disabled={Boolean(card.archivedAt)} onChange={(event) => setAgentId(event.target.value)}><option value="">{t.chooseAgent}</option>{enabledAgents.map((item) => <option key={item.id} value={item.id}>{lookup.label(item, cardAgentLabel(language, item) + (item.model ? ` · ${item.model}` : ''))}</option>)}</select></label>}
        <label className="field-label">{t.prompt}<textarea ref={promptField} rows={4} value={prompt} disabled={starting || Boolean(card.archivedAt)} onChange={(event) => setPrompt(event.target.value)} placeholder={t.promptHint} /></label>
        {request.prompt && !!card.description.trim() && <div className="card-prompt-context">
          <label><input type="checkbox" checked={includeDescription} disabled={starting || Boolean(card.archivedAt)}
            onChange={event => setIncludeDescription(event.currentTarget.checked)} />{t.includeDescription}</label>
          <details><summary>{t.taskPreview}</summary><pre>{request.prompt}</pre></details>
        </div>}
        {unsavedCard && <p className="field-help" role="status">{t.taskUnsaved}</p>}
        {task.tooLong && <p className="inline-error" role="alert">{t.taskTooLong}</p>}
        {chosenAgent?.kind === 'codex' ? <><label className="field-label">{t.codexMode}<select aria-label={t.codexMode} value={codexStartMode} disabled={Boolean(card.archivedAt)} onChange={(event) => setCodexStartMode(event.target.value as 'one-shot' | 'interactive')}><option value="one-shot">{t.oneShot}</option><option value="interactive">{t.interactive}</option></select></label><p className="field-help">{codexStartMode === 'one-shot' ? t.oneShotHint : t.interactiveHint}</p></> : null}
        <label className="field-label"><span style={{ display: 'flex', alignItems: 'center', gap: 8 }}><input type="checkbox" style={{ width: 'auto' }} checked={useWorktree} disabled={Boolean(card.archivedAt)} onChange={(event) => setUseWorktree(event.target.checked)} /> {t.useWorktree}</span></label>
        {!card.archivedAt && !hasRunningSession && <AgentAvailability key={chosenAgent?.id} agent={chosenAgent} lookup={lookup} disabled={starting} />}
        {previewChoice.option}
        <ParallelRunPanel key={`parallel-${card.id}`} card={card} cards={snapshot.cards} mutate={mutate} onGate={acceptRunGate} />
        {parallelWarning ? <p className="inline-note">{diagnostic(parallelWarning)}</p> : null}
        {memoryAvailable && !starting && (unsavedCard
          ? <p className="field-help">{t.saveForMemory}</p>
          : <CardMemoryPicker key={memoryKey} request={request} onChange={chooseMemory} />)}
        {memoryNotice && !hasRunningSession && <p className="inline-note" role="status">{t[memoryNotice]}</p>}
        <div className="agent-actions"><button className="primary-button" type="button" disabled={starting || Boolean(card.archivedAt) || !chosenAgent || hasRunningSession || startBlocked || previewChoice.blocked} onClick={() => void startAgent()}><Play size={16} /> {starting ? t.starting : t.start}</button><button type="button" className={recording ? 'voice-button recording' : 'voice-button'} disabled={Boolean(card.archivedAt) || transcribing} onClick={() => recording ? recorderRef.current?.stop() : void startRecording()} title={recording ? t.stopRecording : t.voice}>{recording ? <MicOff size={17} /> : <Mic size={17} />}{transcribing ? t.transcribing : recording ? t.stopRecording : t.speak}</button></div>
        <AgentHandoffPanel key={`handoff-${card.id}`} card={card} sourceSession={session} targetAgentId={chosenAgentId} useWorktree={useWorktree} queueRunning={snapshot.queue?.state === 'running'} mutate={mutate} />
        {voiceError ? <p className="inline-error" role="alert">{diagnostic(voiceError)}</p> : null}
        {enabledAgents.length === 0 ? <p className="inline-note">{t.noProfiles}</p> : null}
        <div className="drawer-divider" />
        <div ref={sessionHeadingRef} className="section-heading" tabIndex={-1}><Terminal size={19} /><h3>{t.terminal}</h3><span className={session?.state === 'running' ? 'session-state running' : 'session-state'}>{session?.state === 'running' ? t.running : session?.state === 'failed' ? t.failed : session?.state === 'exited' ? t.ended : session?.state === 'stopped' ? t.requested : t.noRun}</span></div>
        <TaskRevisionPanel card={card} session={session} inputMode={sessionInputMode} mutate={mutate} />
        {session && observedSessionActivity(session.output) ? <p className="card-observed-activity">{t.lastOutput}: {observedSessionActivity(session.output)}</p> : null}
        {sessions.length > 1 ? <label className="field-label">{t.selectSession}<select aria-label={t.selectSession} value={session?.id ?? ''} onChange={(event) => setSessionChoice(event.target.value)}>{sessions.map((item) => {
          const agent = snapshot.agents.find((preset) => preset.id === item.agentId);
          return <option key={item.id} value={item.id}>{agent ? cardAgentLabel(language, agent) : t.unknownAgent} · {new Date(item.startedAt).toLocaleString(locale)} · {item.state === 'running' ? t.running : item.state === 'failed' ? t.failed : item.state === 'stopped' ? t.requested : t.ended}</option>;
        })}</select></label> : null}
        {workflowHaltpoints.map((flow) => <p className="section-copy" role="status" key={flow.id}><strong>{flow.name}:</strong> {(flow.haltpoint!.state === 'reached' ? t.haltReached : t.haltRequested).replace('{step}', String(flow.haltpoint!.afterStepIndex + 1))}</p>)}
        {session ? <>
          <Suspense fallback={<div className="terminal-empty">{t.terminalLoading}</div>}><SessionTerminal key={session.id} session={session} allowInput={sessionInputMode === 'interactive'} ariaLabel={sessionInputMode === 'interactive' ? t.terminalInteractive : t.terminalReadonly} /></Suspense>
          {inactiveMinutes !== null ? <div className="card-session-inactivity" role="status"><div><strong>{t.inactive.replace('{minutes}', String(inactiveMinutes))}</strong><p>{t.inactiveHint}</p></div><button type="button" className="danger-button" onClick={() => void mutate(() => window.studio.stopSession(session.id))}><CircleStop size={15} /> {t.stop}</button></div> : null}
          <SessionRecoveryPanel key={`recovery-${session.id}-${basisRestriction ?? ''}`} session={session} card={card} columns={snapshot.columns} mutate={mutate} />
          {session.state === 'running' ? <div className="terminal-controls">{sessionInputMode === 'interactive'
            ? <form onSubmit={(event) => void send(event)}><input aria-label={t.message} value={message} onChange={(event) => setMessage(event.target.value)} placeholder={t.messageHint} /><button type="submit" className="icon-button" disabled={!message.trim()} aria-label={t.send}><Send size={17} /></button></form>
            : <p className="inline-note" role="status">{sessionInputMode === 'one-shot' ? t.readOnlyHint : t.modeUnknown}</p>}
            {inactiveMinutes === null ? <button type="button" className="danger-button" onClick={() => void mutate(() => window.studio.stopSession(session.id))}><CircleStop size={15} /> {t.stop}</button> : null}</div> : null}
          {sessionAgent?.kind === 'codex' && session.state !== 'running' && !hasRunningSession && !card.archivedAt ? <div className="resume-controls">
            {session.codexEphemeral ? <p className="section-copy">{t.ephemeral}</p>
              : basisRestriction && basisRestriction !== 'picker' ? <p className="section-copy">{basisCopy[language][basisRestriction]}</p> : <>
              {session.codexThreadId ? <p className="section-copy">{t.threadPrefix}<code>{session.codexThreadId}</code>{t.threadSuffix}</p>
                : !basisRestriction && <p className="section-copy">{t.threadUnknown}</p>}
              <div className="agent-actions">
                {session.codexThreadId ? <button className="primary-button" type="button" disabled={snapshot.queue.state === 'running'} onClick={() => void resumeSession(session.id)}><RotateCcw size={15} /> {t.resume}</button> : null}
                {basisRestriction ? <p className="section-copy">{basisCopy[language].picker}</p> :
                  <button className="secondary-button" type="button" disabled={snapshot.queue.state === 'running'} onClick={() => void resumeSession(session.id, true)}><RotateCcw size={15} /> {session.codexThreadId ? t.otherThread : t.chooseThread}</button>}
              </div>
              {snapshot.queue.state === 'running' ? <p className="inline-note">{t.pauseQueue}</p> : null}
            </>}
          </div> : null}
          {session.worktreePath ? <p className="run-meta">{t.gitWorktree}: <code>{session.worktreePath}</code>. {t.kept}</p> : null}<p className="run-meta">{t.started} {new Date(session.startedAt).toLocaleString(locale)} · {boardCount(language, 'runs', sessions.length)}</p>
          <SessionEvidencePanel key={`run-evidence-${card.id}`} sessions={sessions} archived={Boolean(card.archivedAt)} onOpenQa={(reportId) => setCriterionQaFocus((old) => ({ id: reportId, token: (old?.token ?? 0) + 1 }))} />
          {session.state !== 'running' ? <OutputErrorPanel key={session.id} projectId={card.projectId} sourceKind="session" sourceId={session.id} columns={snapshot.columns} onCreated={async (created) => { await mutate(async () => created); onOpenCard(created.id); }} /> : null}
        </> : <div className="terminal-empty">{t.noRuns}</div>}
        <div className="drawer-divider" />
        <CardDevEnvironmentPanel key={`dev-env-${card.id}`} cardId={card.id} projectId={card.projectId} archived={Boolean(card.archivedAt)} onOpenBrowser={() => { if (closePanel()) onOpenBrowser?.(); }} />
        {session && workspaceId === null && !card.archivedAt && session.worktreePath &&
          <AgentPreviewPanel key={session.id} cardId={card.id} cardTitle={card.title} sessionId={session.id}
            language={language} initiallyOpen={previewChoice.opened === session.id} />}
        <DevAccountPanel key={`dev-account-${card.id}`} cardId={card.id} projectId={card.projectId} />
        <div className="drawer-divider" />
        <CardQaPanel key={`qa-${card.id}`} card={card} onOpenDesignOverview={onOpenDesignOverview}
          onCheckDesign={id => setDirectDesign({ id, cardId: card.id, token: Date.now() })} focusReport={criterionQaFocus ?? focusQaReport} />
        <CardBugReplayPanel key={`bug-replay-${card.id}`} cardId={card.id} archived={Boolean(card.archivedAt)} sectionRef={bugReplayRef}
          localCard={workspaceId === null ? card : undefined} unsaved={workspaceId === null && unsavedCard} />
        <div className="drawer-divider" />
        <div className="section-heading" tabIndex={-1} ref={basisRef}><h3>{t.review}</h3></div>
        <p className="section-copy">{t.reviewHint}</p>
        <div className="agent-actions"><button className="secondary-button" type="button" disabled={worktreeBusy} onClick={() => void reviewWorktree()}>{worktreeBusy ? t.checking : t.checkGit}</button><button className="secondary-button" type="button" aria-expanded={showDiffReview} onClick={() => setShowDiffReview((open) => !open)}>{showDiffReview ? t.closeDiff : t.diff}</button><button className="secondary-button" type="button" disabled={conflictBusy || worktreeBusy} onClick={() => void reviewConflicts()}>{conflictBusy ? t.checking : t.compare}</button></div>
        {session?.state === 'running' ? <p className="run-meta">{t.refreshHint}</p> : null}
        {worktreeError ? <p className="inline-error" role="alert">{worktreeError}</p> : null}
        {conflictError ? <p className="inline-error" role="alert">{t.conflict}: {conflictError}</p> : null}
        {conflictRadar ? <ConflictRadarNotice result={conflictRadar} /> : null}
        {workspaceId === null && !card.archivedAt && <WorktreeBasis key={`${card.id}:${sessions[0]?.id}:${sessions[0]?.state}`} projectId={card.projectId} cardId={card.id}
          onAdvanced={() => {
            void mutate(async () => true);
            cleanupRequest.current += 1;
            conflictRequest.current += 1;
            conflictInFlight.current = false;
            setConflictBusy(false); setConflictError('');
            setWorktreeReview(undefined); setCleanupPreview(undefined); setWorktreeBusy(false);
            setWorktreeError(''); setConflictRadar(null); setShowDiffReview(false);
          }} />}
        {worktreeReview === null ? <p className="inline-note">{t.noWorktree}</p> : null}
        {worktreeReview ? <div className="stacked-form"><p className="section-copy"><strong>{worktreeReview.branch}</strong><br />{t.worktree}: <code>{worktreeReview.path}</code><br />{t.target}: <code>{worktreeReview.targetPath}</code> ({worktreeReview.targetBranch ?? t.detached})<br />{t.commits.replace('{ahead}', String(worktreeReview.ahead)).replace('{behind}', String(worktreeReview.behind))}</p>
          {worktreeReview.sourceStatus.length ? <><strong>{t.sourceChanges}</strong><pre className="terminal-output">{worktreeReview.sourceStatus.join('\n')}</pre></> : <p className="section-copy">{t.sourceClean}</p>}
          {worktreeReview.targetStatus.length ? <><strong>{t.targetChanges}</strong><pre className="terminal-output">{worktreeReview.targetStatus.join('\n')}</pre></> : null}
          {worktreeReview.uncommittedStat ? <><strong>{t.uncommitted}</strong><pre className="terminal-output">{worktreeReview.uncommittedStat}</pre></> : null}
          {worktreeReview.committedStat ? <><strong>{t.committed}</strong><pre className="terminal-output">{worktreeReview.committedStat}</pre></> : null}
          {worktreeReview.blockers.length ? <p className="inline-note">{t.mergeBlocked}: {worktreeReview.blockers.map(diagnostic).join(' ')}</p> : null}
          <button className="text-button" type="button" disabled={worktreeBusy} onClick={() => void checkCleanup()}>{t.checkCleanup}</button>
        </div> : null}
        <ManualRevisionPanel key={`manual-${card.id}`} cardId={card.id} />
        <div tabIndex={-1} ref={integrationRef}>
        <IntegrationQueuePanel card={card} cards={snapshot.cards} queueState={snapshot.queue.state} onIntegrated={() => void reviewWorktree()} onOpenDiff={() => {
          setShowDiffReview(true);
          let attempts = 0;
          const scrollToDiff = () => {
            const panel = document.querySelector('.review-diff');
            if (panel) panel.scrollIntoView({ block: 'start', behavior: 'smooth' });
            else if (attempts++ < 20) window.setTimeout(scrollToDiff, 50);
          };
          window.setTimeout(scrollToDiff, 0);
        }} />
        </div>
        {cleanupPreview === null ? <p className="inline-note">{t.noSavedWorktree}</p> : null}
        {cleanupPreview ? <section className="stacked-form" aria-label={t.readOnlyCleanup}>
          <h4>{t.cleanup}</h4>
          <p className="section-copy">{t.cleanupHint.replace('{date}', new Date(cleanupPreview.checkedAt).toLocaleString(locale))}</p>
          <p className="run-meta">{t.repository}: <code>{cleanupPreview.targetPath}</code><br />{t.worktree}: <code>{cleanupPreview.path}</code><br />{t.branch}: <code>{cleanupPreview.branch}</code> → <code>{cleanupPreview.targetBranch ?? t.detached}</code><br />{t.sourceHead}: <code>{cleanupPreview.sourceHead}</code><br />{t.targetHead}: <code>{cleanupPreview.targetHead}</code></p>
          <p className="section-copy">{t.workingTree}: {cleanupPreview.sourceClean ? t.clean : t.dirty} · {t.ignored}: {cleanupPreview.ignoredFilesPresent ? t.present : t.notFound} · {t.target}: {cleanupPreview.targetClean ? t.clean : t.dirty} · {t.merged}: {cleanupPreview.mergedIntoTarget ? t.confirmed : t.unconfirmed} · {t.activeAgent}: {cleanupPreview.activeSession ? t.yes : t.no}</p>
          {cleanupPreview.blockers.length ? <p className="inline-note">{t.blockers}: {cleanupPreview.blockers.map(diagnostic).join(' ')}</p> : <p className="inline-note">{t.clear}</p>}
        </section> : null}
        {showDiffReview ? <Suspense fallback={<p role="status">{t.loadingDiff}</p>}><ReviewDiffPanel key={`diff-${card.id}`} cardId={card.id} projectId={card.projectId} focusComment={criterionReviewFocus ?? focusReviewComment} /></Suspense> : null}
        <div className="drawer-divider" />
        <PrDraftPanel key={`pr-${card.id}`} cardId={card.id} />
      </div>
    </aside>
  </div>;
}
