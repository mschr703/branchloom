import { CardAgentSettings } from './CardAgentChoice';
import { RunAgentChoice, useRunSettings } from './RunAgentChoice';
import { RuleSuggestions } from './RuleSuggestions';
import { terminalSetup } from '../../shared/claude-setup';
import { useCardStartTarget } from './CardStartTarget';
import { startTargetText } from './start-target-language';
import { worksAlone } from '../../shared/agent-run-rights';
import { PhaseNotice } from './PhaseRules';
import { failureMessage } from '../failure-message';
import { agentOfCard, suggestedRunAgent } from '../../shared/card-agent-choice';
import { AgentAvailability, useAgentAvailability } from './AgentAvailability';
import { boardCount, boardLabels } from '../board-language';
import { TypedText, useTypedFields } from '../typed-text';
import { viewName } from '../project-views';
import { useVoiceClip } from '../use-voice-clip';
import { voiceText } from '../voice-language';
import { languageLocale } from '../language';
import { CardTalk } from './CardTalk';
import { workCopy } from './work-chat-copy';
import { shownFailure } from '../phrase-book';
import { cardRefusal } from '../review-refusal';
import { useUiLanguage } from '../ui-language';
import { cardAgentLabel, cardDiagnostic, cardPanelCopy } from './card-panel-language';
import { trashBoardCard, type TrashChange } from '../card-trash-source';
import { TrashChangeDialog } from './CardTrash';
import { CardReferenceNotice } from './CardReference';
import { CardStateSource } from './CardStateSource';
import { cardTrashText } from './card-trash-language';
import { SessionTerminal } from './LazySessionTerminal';
import { Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { useChatBesideCard } from './useChatPlacement';
import { useEscapeWithoutFocus } from '../use-escape';
import { useKeptFocus } from '../use-kept-focus';
import { AlignLeft, Archive, ArrowLeft, Bot, CircleStop, FlaskConical, GitBranch, LockKeyhole, Mic, MicOff, Play, RotateCcw, Send, Terminal, Trash2, UsersRound, X } from 'lucide-react';
import type { Card, CardPriority, ProjectSnapshot, Session, WorktreeReview } from '../../shared/types';
import type { WorktreeCleanupPreview } from '../../shared/worktree-cleanup';
import type { ConflictRadarResult } from '../../shared/conflict-radar';
import { CARD_PRIORITIES } from '../../shared/card-metadata';
import type { Mutate } from './shared';
import { ReviewCardLink } from './BoardReviews';
import { CardChecks, hasCardChecks } from './CardChecks';
import { CardAttachments } from './CardAttachments';
import { CardFeedback } from './CardFeedback';
import { CardPictures } from './ResultPictures';
import { CardBlocks } from './CardBlocks';
import { CardStyle } from './CardStyle';
import { aimCreation, showCreation } from '../creation-aim';
import { CardCreations } from './CardCreations';
import { CardContextPanel } from './CardContextPanel';
import { CardMemoryPicker } from './CardMemoryPicker';
import { useStartPreview } from './CardStartPreview';
import { CardQuestionNotes, useCardQuestions, useStartQuestions } from './StartQuestions';
import { CardStartWait } from './CardStartWait';
import { MissingPredecessorCode } from './MissingPredecessorCode';
import { CARD_MEMORY_STALE, type CardMemorySelection } from '../../shared/card-memory';
import { CardComponentChoicePanel } from './CardComponentChoicePanel';
import { CardAcceptancePanel } from './CardAcceptancePanel';
import { CardGuestFeedback } from './CardGuestFeedback';
import { CardRequirementStatus } from './CardRequirementStatus';
import { CardSplitPanel } from './CardSplitPanel';
import { RunHandoffPanel } from './RunHandoffPanel';
import { SessionEvidencePanel } from './SessionEvidencePanel';
import { SessionRecoveryPanel } from './SessionRecoveryPanel';
import { AgentHandoffPanel } from './AgentHandoffPanel';
import { TaskRevisionPanel, type RevisionDraft } from './TaskRevisionPanel';
import { CardSchedulePanel } from './CardSchedulePanel';
import { CardPlanningEditor } from './CardPlanningEditor';
import { CardWaitsField } from './CardWaits';
import { ParallelRunPanel } from './ParallelRunPanel';
import type { CardRunGate } from '../../shared/parallel-runs';
import type { CardCriterionEvidenceKind } from '../../shared/card-acceptance';
import { CardProjectTest } from './CardProjectTest';
import { CardPageTests } from './CardPageTests';
import { CardQaPanel } from './CardQaPanel';
import { CardBugReplayPanel } from './CardBugReplayPanel';
import { PrDraftPanel } from './PrDraftPanel';
import { CardScriptRun } from './CardScriptRun';
import { OutputErrorPanel } from './OutputErrorPanel';
import { ConflictRadarNotice } from './ConflictRadarNotice';
import { WorktreeBasis } from './WorktreeBasis';
import { BASIS_PICKER_UNAVAILABLE, BASIS_RESUME_STALE, BASIS_RESUME_UNCERTAIN } from '../../shared/worktree-basis';
import { START_TEXT_LIMIT, type WaitingStart } from '../../shared/start-package';
import { basisCopy } from '../worktree-basis-language';
import { CardColleagueResult, ColleagueResultNotice, colleagueResult } from './CardColleagueResult';
import { CardChanges } from './CardChanges';
import { CardRefusal } from './ReviewRefusal';
import { CardDevEnvironmentPanel } from './CardDevEnvironmentPanel';
import { useCardPreview } from './CardPreviewPane';
import { pageMarkCopy } from './page-mark-language';
import { AgentPreviewPanel, usePreviewChoice } from './AgentPreviewPanel';
import { CardTeamDraftSection, type TeamReviewFocus } from './CardTeamDraftSection';
import { TeamCoordinationPanel } from './TeamCoordinationPanel';
import { TeamCardTitleControl } from './TeamCardTitleControl';
import { TeamCardColumnControl } from './TeamCardColumnControl';
import { TeamCardPriorityControl } from './TeamCardPriorityControl';
import { CardMemberRunSection } from './CardMemberRunSection';
import { heldRunLabel } from './UsageLimit';
import { CardOverview } from './CardOverview';
import { CardWhiteboardLinks } from './CardWhiteboardLinks';
import { CardIdeaSources } from './CardIdeaSources';
import { HostedCardAssigneeControl } from './HostedCardAssigneeControl';
import { ManualRevisionPanel } from './ManualRevisionPanel';
import { DevAccountPanel } from './DevAccountPanel';
import { startConflictRadarRefresh } from '../conflict-radar-schedule';
import { startFolderConflict } from '../parallel-run-gate';
import { CardLabelField } from './CardLabelField';
import { observedSessionActivity } from '../activity-transcript';
import { useSessionInputMode, type SessionInputMode } from '../session-input-mode';
import { CardStartBlockers, letsGoInOptions, startsHere } from './CardStartBlockers';
import { CardWorkspaceSettings, StartFolderNote, useCardWorkspace } from './CardWorkspace';
import { cardWorkspaceCopy } from './card-workspace-language';
import { CardTabs } from './CardTabs';
import { cardSectionCopy } from './card-sections-language';
import { cardDetailLabels } from './card-detail-language';
import { CardWidthHandle } from './PanelSizeHandle';
import { ManagerCardNotice } from './ManagerCardNotice';
import './card-panel.css';

interface Props {
  registerRevisionGuard?: (guard: (nextCard?: string) => boolean) => () => void;
  onBackToWorkflow?: () => void;
  onOpenAgents?: () => void;
  onOpenProjectSettings?: () => void;
  focusDisclosureReview?: { id: string; token: number } | null;
  onOpenWorkChat?: (cardId: string) => void;
  onOpenHistory?: (cardId: string) => void;
  onOpenPrivateChat?: (cardId: string) => void;
  onOpenTeamChat?: (cardId: string) => void;
  teamReviewFocus?: TeamReviewFocus | null;
  coordinationByCard?: Record<string, import('../../shared/team-coordination').TeamCoordinationLink>;
  onTeamCardChanged?: () => Promise<void>;
  /** Set where this device hosts the team of the project and holds its owner access. */
  ownerMemberId?: string;
  card: Card; snapshot: ProjectSnapshot; mutate: Mutate; onClose: () => void; onOpenCard: (id: string) => void; /** Opens a card where its folder is merged into the project. */ onOpenWorktree?: (cardId: string) => void; onOpenIdea?: (id: string) => void; onOpenWhiteboard?: (nodeId: string) => void; onOpenDesign?: (cardId: string) => void; onOpenBrowser?: () => void; focusSession?: boolean; focusSessionId?: string | null; focusReviewComment?: { id: string; token: number } | null; focusQaSetup?: number; focusWorktree?: { target: 'basis' | 'integration' | 'adopt'; token: number; /** Waits in the prompt for the agent. */ draft?: string }; onOpenDesignOverview?: () => void; focusQaReport?: { id: string; token: number } | null; focusDesignReview?: { id: string; token: number } | null
}

type CardPart = 'details' | 'agent' | 'test' | 'changes';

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

/** Opens the folded Git tools first, if the place is in there. */
function showGitArea(area: HTMLElement | null) {
  area?.closest('details')?.setAttribute('open', '');
  area?.focus({ preventScroll: true });
  area?.scrollIntoView?.({ block: 'start' });
}

export function CardPanel({ registerRevisionGuard, onBackToWorkflow, onOpenAgents, onOpenProjectSettings, onOpenWorkChat, onOpenPrivateChat, onOpenTeamChat, onOpenHistory, coordinationByCard, card, snapshot, mutate, onClose, onOpenCard, onOpenWorktree = onOpenCard, onOpenIdea, onOpenWhiteboard, onOpenDesign, onOpenBrowser, focusSession, focusSessionId, focusReviewComment, focusQaReport, focusDesignReview, focusDisclosureReview, focusQaSetup, focusWorktree, onOpenDesignOverview, teamReviewFocus, onTeamCardChanged, ownerMemberId }: Props) {
  const language = useUiLanguage();
  const targetText = startTargetText.speak(language);
  const t = cardPanelCopy[language];
  const s = cardSectionCopy(language);
  const d = cardDetailLabels(language);
  const preview = useCardPreview(card, { onFull: onOpenBrowser && (() => { if (closePanel()) onOpenBrowser(); }), target: () => ({
    running: session?.state === 'running' && sessionInputMode === 'interactive' ? { name: sessionAgent?.name ?? t.unknownAgent,
      send: async (text) => await mutate(() => window.studio.sendSession({ sessionId: session.id, text })) !== null } : null,
    next: chosenAgent?.name ?? null,
    draft: (text) => { draftPrompt(text); setWritten(true); } }) });
  const besideChat = useChatBesideCard(true) || preview.open;
  const board = boardLabels(language);
  const locale = languageLocale(language);
  const diagnostic = (message: string) => cardDiagnostic(language, message);
  const [title, setTitle] = useState(card.title);
  const colleague = colleagueResult(snapshot, card.id);
  const missingDelivery = teamReviewFocus?.cardId === card.id && teamReviewFocus.proposal === false &&
    teamReviewFocus.requestId !== colleague?.transferId;
  const reviewsText = !missingDelivery && teamReviewFocus?.cardId === card.id &&
    (teamReviewFocus.proposal || teamReviewFocus.requestId !== colleague?.transferId);
  // A linked place opens the part it is in. Without one a card shows its running agent, otherwise its details.
  const linkedPart: CardPart | null = focusWorktree?.draft ? 'agent' : focusWorktree || focusReviewComment ? 'changes' : focusQaSetup !== undefined || focusQaReport ? 'test'
    : focusSession ? 'agent' : focusDesignReview || focusDisclosureReview || reviewsText || missingDelivery ? 'details' : teamReviewFocus?.cardId === card.id ? 'changes' : null;
  const link = JSON.stringify([card.id, linkedPart, focusSession, focusSessionId, focusQaSetup, focusWorktree?.token, focusReviewComment?.token,
    focusQaReport?.token, focusDesignReview?.token, focusDisclosureReview?.token, teamReviewFocus?.token]);
  const [part, setPart] = useState<{ cardId: string; link: string; id: CardPart; chosen?: boolean }>();
  let shownPart = part?.id ?? 'details';
  if (part?.link !== link) {
    if (linkedPart || part?.cardId !== card.id) shownPart = linkedPart
      ?? (snapshot.sessions.some((item) => item.cardId === card.id && item.state === 'running') ? 'agent' : 'details');
    setPart({ cardId: card.id, link, id: shownPart });
  }
  const openPart = (id: CardPart) => setPart({ cardId: card.id, link, id, chosen: true });
  /** The button that leads on goes away with its part of the card, so the keyboard moves on to the tab. */
  const followStep = (id: CardPart) => { flushSync(() => openPart(id)); drawerRef.current?.querySelector<HTMLElement>('.card-tabs-bar [aria-selected="true"]')?.focus(); };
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
  const [revisionDraft, setRevisionDraft] = useState<RevisionDraft>();
  const pending = revisionDraft?.cardId === card.id ? revisionDraft : undefined;
  const following = useRef(false);
  const [unsentComment, setUnsentComment] = useState(false);
  const [teamNotice, setTeamNotice] = useState<{ cardId: string; text: 'prioritySaved' | 'columnStarted' | 'columnFailed' | 'columnPending' | 'columnSaved' } | null>(null);
  const refreshTeamCard = async () => { await onTeamCardChanged?.(); };
  const [description, setDescription] = useState(card.description);
  const [priority, setPriority] = useState<CardPriority>(card.priority);
  const [labels, setLabels] = useState(card.labels);
  const [agentId, setAgentId] = useState('');
  const [prompt, setPrompt] = useState('');
  /** The person's own words for the next run, and no agent has them yet. What a button put there can be put there again. */
  const [written, setWritten] = useState(false);
  const voice = useVoiceClip(text => { setPrompt(old => [old.trim(), text].filter(Boolean).join(' ')); setWritten(true); }, language);
  const [includeDescription, setIncludeDescription] = useState(true);
  const [contextRevision, contextChanged] = useReducer((count: number) => count + 1, 0);
  const promptField = useRef<HTMLTextAreaElement>(null), descriptionField = useRef<HTMLTextAreaElement>(null);
  const [checkFocus, setCheckFocus] = useState<{ cardId: string; field: 'prompt' | 'qa' | 'replay' } | null>(null);
  function jumpTo(field: 'prompt' | 'qa' | 'replay') {
    openPart(field === 'prompt' ? 'agent' : 'test');
    setNextRunOpen(true);
    setCheckFocus({ cardId: card.id, field });
  }
  function draftPrompt(text: string) {
    setPrompt((old) => [old.trim(), text].filter(Boolean).join('\n\n'));
    jumpTo('prompt');
  }
  const [editing, setEditing] = useState(false);
  const [typedFields, countTyped] = useTypedFields();
  // The title of a team card is typed and saved in a field of its own.
  const [titleTyped, setTitleTyped] = useState(false);
  const [titleRound, dropTitle] = useReducer((round: number) => round + 1, 0);
  const [nextRun, setNextRun] = useState<{ cardId: string; open: boolean }>();
  const nextRunOpen = nextRun?.cardId === card.id && nextRun.open;
  const setNextRunOpen = (open: boolean) => setNextRun({ cardId: card.id, open });
  const [talking, setTalking] = useState(false);
  const [optionsChoice, setOptionsChoice] = useState<boolean | null>(null);
  const [memoryChoice, setMemoryChoice] = useState<{ key: string; selection: CardMemorySelection } | null>(null);
  const [memoryRevision, setMemoryRevision] = useState(0);
  const [memoryNotice, setMemoryNotice] = useState<'' | 'memoryChanged' | 'memoryStale' | 'memoryUnknown'>('');
  const [starting, setStarting] = useState(false);
  const launching = useRef(false);
  const [askedToWait, setAskedToWait] = useState<{ cardId: string } & WaitingStart>();
  const [modeChoice, setModeChoice] = useState<{ agentId: string; mode: 'one-shot' | 'interactive' } | null>(null);
  const [studioChoices, countStudioChoice] = useReducer((count: number) => count + 1, 0);
  const [runGate, setRunGate] = useState<CardRunGate | null>(null);
  const sessions = useMemo(() => snapshot.sessions.filter((item) => item.cardId === card.id).sort((a, b) => b.startedAt.localeCompare(a.startedAt)), [snapshot.sessions, card.id]);
  const hasRunningSession = sessions.some((item) => item.state === 'running');
  // What a review did not release can still be adopted, but the person has to read it before.
  const refused = hasRunningSession ? undefined : cardRefusal(snapshot, card.id, language);
  const place = runGate?.cardId === card.id ? runGate : null;
  // A start that waits for its place keeps what it was asked for, also after the card was closed.
  const waiting = hasRunningSession ? undefined : askedToWait?.cardId === card.id ? askedToWait : place?.startWaits;
  // After a run its result comes first, and the next start waits folded below it.
  const resultFirst = !hasRunningSession && !waiting && sessions[0]?.state === 'exited';
  // Looking up the next folder reads Git. Wait for the first expansion, then
  // keep the choice while the person checks details or folds their draft.
  const workspace = useCardWorkspace(card, JSON.stringify([snapshot.cardWorkspaces?.[card.id], ...sessions.map(item => item.id)]),
    !resultFirst || nextRun?.cardId === card.id);
  const useWorktree = workspace.own;
  function workInOwnFolder() {
    if (!workspace.view) return;
    const choice = { ...workspace.view.choice, folder: 'own' as const };
    void workspace.save(choice, () => mutate(() => window.studio.setCardWorkspace({ projectId: card.projectId, cardId: card.id, choice })));
  }
  /** Work that is not in the project yet lies in the folder of the card. A run that has to change it must not start anywhere else. */
  const [folderRequest, setFolderRequest] = useState<{ cardId: string; attempted: boolean }>();
  const stayInFolder = () => setFolderRequest({ cardId: card.id, attempted: false });
  const requiredFolder = folderRequest?.cardId === card.id ? folderRequest : undefined;
  const retryFolder = requiredFolder?.attempted && workspace.view?.existing && !workspace.own && !workspace.saving;
  /** Somebody began to adopt the result elsewhere, so the card says at once what is still in the way. */
  const adoption = focusWorktree?.target === 'adopt' && !focusWorktree.draft
    ? JSON.stringify([card.projectId, card.id, focusWorktree.token]) : undefined;
  useEffect(() => {
    if (!requiredFolder || !workspace.view || workspace.saving) return;
    if (!workspace.view.existing || workspace.own) {
      setFolderRequest(undefined);
    } else if (!requiredFolder.attempted) {
      // A refused save leaves the old folder selected. Wait for a deliberate retry.
      setFolderRequest({ ...requiredFolder, attempted: true });
      workInOwnFolder();
    }
  }, [requiredFolder, workspace.view, workspace.saving]);
  const [message, setMessage] = useState('');
  const [sessionChoice, setSessionChoice] = useState<string | null>(focusSessionId ?? null);
  const [clockNow, setClockNow] = useState(() => Date.now());
  const [archiveError, setArchiveError] = useState('');
  const [archiveBusy, setArchiveBusy] = useState(false);
  const [trash, setTrash] = useState<TrashChange>();
  const [contextAttachmentRequest, setContextAttachmentRequest] = useState<{ cardId: string; attachmentId: string; token: number } | null>(null);
  const [worktreeReview, setWorktreeReview] = useState<WorktreeReview | null | undefined>(undefined);
  const [cleanupPreview, setCleanupPreview] = useState<WorktreeCleanupPreview | null | undefined>(undefined);
  const [worktreeBusy, setWorktreeBusy] = useState(false);
  const [worktreeError, setWorktreeError] = useState('');
  const cleanupRequest = useRef(0);
  // The comparison is read when its part opens. From then on it stays, with any comment that is still being written.
  const [diffCard, setDiffCard] = useState<string | null>(null);
  const [diffRound, setDiffRound] = useState(0);
  if (shownPart === 'changes' && diffCard !== card.id) setDiffCard(card.id);
  const [directDesign, setDirectDesign] = useState<{ id: string; cardId: string; token: number } | null>(null);
  useEffect(() => { setDirectDesign(null); }, [card.id, focusDesignReview?.token, focusDisclosureReview?.token]);
  /** Which run of a member the card knows and how far it is. Empty without one. */
  const [memberRun, setMemberRun] = useState('');
  const [criterionQaFocus, setCriterionQaFocus] = useState<{ id: string; token: number } | null>(null);
  const [criterionReviewFocus, setCriterionReviewFocus] = useState<{ id: string; token: number } | null>(null);
  const [conflictRadar, setConflictRadar] = useState<ConflictRadarResult | null>(null);
  const [conflictBusy, setConflictBusy] = useState(false);
  const [conflictError, setConflictError] = useState('');
  const conflictRequest = useRef(0);
  const conflictInFlight = useRef(false);
  const conflictSessionKey = useRef('');
  const drawerRef = useRef<HTMLElement | null>(null);
  useKeptFocus(drawerRef);
  const closeButtonRef = useRef<HTMLButtonElement | null>(null);
  const basisRef = useRef<HTMLDivElement | null>(null);
  const integrationRef = useRef<HTMLDivElement | null>(null);
  const sessionHeadingRef = useRef<HTMLDivElement | null>(null);
  const bugReplayRef = useRef<HTMLElement | null>(null);
  /** With its card: another card can open in this window, and this address is not its own. */
  const [previewAt, setPreviewAt] = useState<{ cardId: string; url: string | null }>();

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
  useEffect(() => { setEditing(false); setNextRun(undefined); setFolderRequest(undefined); setTalking(false); setOptionsChoice(null); }, [card.id]);
  useEffect(() => { cleanupRequest.current += 1; setTitle(card.title); setDescription(card.description); setPriority(card.priority); setLabels(card.labels); setAgentId(''); setPrompt(''); setWritten(false); setIncludeDescription(true); setModeChoice(null); setMessage(''); setTrash(undefined); setWorktreeReview(undefined); setCleanupPreview(undefined); setWorktreeBusy(false); setWorktreeError(''); setCriterionQaFocus(null); setCriterionReviewFocus(null); setConflictRadar(null); setConflictError(''); }, [card.id]);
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
    if (focusWorktree?.draft) { draftPrompt(focusWorktree.draft); stayInFolder(); }
    else if (focusWorktree) {
      showGitArea(focusWorktree.target === 'basis' ? basisRef.current : integrationRef.current);
    } else if (focusQaSetup !== undefined) {
      const field = drawerRef.current?.querySelector<HTMLInputElement>('.card-qa input[type="url"]');
      field?.focus({ preventScroll: true });
      field?.scrollIntoView?.({ block: 'center' });
    } else if (focusSession && sessionHeadingRef.current) {
      sessionHeadingRef.current.scrollIntoView({ block: 'start' });
      sessionHeadingRef.current.focus();
    } else closeButtonRef.current?.focus();
  }, [card.id, focusSession, focusSessionId, focusQaSetup, focusWorktree?.token, focusWorktree?.target]);
  useEffect(() => { setCriterionReviewFocus(null); }, [focusReviewComment?.token]);
  useEffect(() => { setCriterionQaFocus(null); }, [focusQaReport?.token]);
  useEffect(() => () => { conflictRequest.current += 1; conflictInFlight.current = false; }, []);

  const session = sessions.find((item) => item.id === sessionChoice) ?? sessions.find((item) => item.state === 'running') ?? sessions[0] ?? null;
  const basisRestriction = session && snapshot.basisRestrictions?.[session.id];
  // Bind the incoming click before the comparison arrives. A hidden tab still reloads after a run.
  const newest = sessions[0];
  const adoptionSource = adoption && shownPart === 'changes' && !hasRunningSession && !colleague && !card.archivedAt
    ? JSON.stringify([newest?.id, newest?.startedAt, newest?.endedAt, newest?.state, newest?.worktreePath]) : null;
  const [pendingAdoption, setPendingAdoption] = useState<{ key: string; source: string | null }>();
  if (adoption && pendingAdoption?.key !== adoption) setPendingAdoption({ key: adoption, source: adoptionSource });
  else if (pendingAdoption?.source && pendingAdoption.source !== adoptionSource) setPendingAdoption({ ...pendingAdoption, source: null });
  const workflowHaltpoints = snapshot.workflows.filter((flow) => flow.cardIds.includes(card.id) && flow.haltpoint);
  const changesOpen = shownPart === 'changes';
  useEffect(() => {
    // A drawer can stay open across periodic snapshots. Check at most once per
    // 30 seconds, while its current agent is running, without blocking renders.
    // Only the changes show the result, and a running card opens on its agent.
    const key = `${card.id}:${session?.id ?? ''}:${session?.state ?? ''}`;
    if (conflictSessionKey.current !== key) {
      conflictSessionKey.current = key;
      conflictRequest.current += 1;
      conflictInFlight.current = false;
      setConflictRadar(null);
      setConflictError('');
      setConflictBusy(false);
    }
    const stop = startConflictRadarRefresh(session?.state === 'running' && changesOpen, reviewConflicts);
    return stop;
  }, [card.id, session?.id, session?.state, changesOpen]);
  const sessionAgent = session ? snapshot.agents.find((item) => item.id === session.agentId) : null;
  const sessionInputMode = useSessionInputMode(card.projectId, session, sessionAgent?.kind);
  useEffect(() => {
    if (session?.state !== 'running' || sessionInputMode !== 'interactive') return;
    setClockNow(Date.now());
    const timer = window.setInterval(() => setClockNow(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, [session?.id, session?.state, sessionInputMode]);
  const setup = session ? terminalSetup(session) : null;
  const inactiveMinutes = setup ? null : inactiveInteractiveMinutes(session, sessionInputMode, clockNow);
  const enabledAgents = snapshot.agents.filter((item) => item.enabled);
  const cardColumn = snapshot.columns.find((column) => column.id === card.columnId);
  const overviewSession = sessions.find((item) => item.state === 'running') ?? sessions[0] ?? null;
  const cardAgent = agentOfCard(snapshot, card);
  const defaultAgent = cardAgent && !cardAgent.problem ? cardAgent.agent : null;
  const chosenAgentId = agentId || (cardAgent?.problem ? '' : suggestedRunAgent(cardAgent?.agentId, enabledAgents,
    shownPart === 'agent' && !card.archivedAt ? snapshot.sessions : []));
  const chosenAgent = enabledAgents.find((item) => item.id === chosenAgentId);
  const run = useRunSettings(card, chosenAgent, cardAgent);
  const lookup = useAgentAvailability(!card.archivedAt && !hasRunningSession ? enabledAgents : [],
    JSON.stringify(['local', card.projectId, card.id]));
  const textChanged = title.trim() !== card.title || description !== card.description;
  const textOpen = !card.archivedAt && (editing || textChanged || titleTyped);
  const unsavedCard = textChanged || priority !== card.priority
    || labels.join('\n') !== card.labels.join('\n');
  // The saved card always goes along. Only what the person adds for this run travels from here.
  const ownText = prompt.trim() || undefined;
  const tooLong = (ownText?.length ?? 0) > START_TEXT_LIMIT;
  const folderKnown = !requiredFolder && (!resultFirst || Boolean(workspace.view && !workspace.saving));
  const memoryAvailable = folderKnown && !tooLong && chosenAgent && chosenAgent.kind !== 'custom' && !card.archivedAt && !hasRunningSession;
  const alone = chosenAgent ? worksAlone(chosenAgent) : false, choosesMode = chosenAgent?.kind === 'codex' || chosenAgent?.kind === 'claude';
  const startMode = modeChoice && modeChoice.agentId === chosenAgentId ? modeChoice.mode : chosenAgent?.kind === 'claude' && !alone ? 'interactive' : 'one-shot';
  const request = useMemo(() => ({
    projectId: card.projectId, cardId: card.id, agentId: chosenAgentId, prompt: ownText, useWorktree,
  }), [card.projectId, card.id, chosenAgentId, ownText, useWorktree]);
  // Never reuse an earlier choice after a recipient, task, or launch setting changes.
  const memoryKey = JSON.stringify([request, card.updatedAt, unsavedCard, chosenAgent?.kind, chosenAgent?.model,
    startMode, useWorktree, hasRunningSession, memoryRevision]);
  // A stopped run keeps its place until its agent has really ended.
  const runLabel = (run: Session) => heldRunLabel(language, run) ?? (run.state === 'running' ? t.running : run.state === 'failed' ? t.failed : run.state === 'exited' ? t.ended
    : place?.running.some(({ sessionId }) => sessionId === run.id) ? t.requested : t.stopped);
  const asked = starting || Boolean(waiting);
  const changeAgent = () => {
    flushSync(() => run.setOpen(true));
    drawerRef.current?.querySelector<HTMLSelectElement>('.card-agent-choice select')?.focus();
  };
  const target = useCardStartTarget({ language, projectId: card.projectId, cardId: card.id, agent: chosenAgent,
    active: !card.archivedAt && !hasRunningSession, reads: snapshot.phaseRules?.[card.columnId]?.access === 'read-only',
    interactive: startMode === 'interactive', disabled: asked, waitForSlot: place?.waitsForSlot, onChange: countStudioChoice, onAgent: changeAgent,
    onSettings: onOpenProjectSettings && (() => { if (closePanel()) onOpenProjectSettings(); }) });
  const lastWait = useRef<{ cardId: string; start: WaitingStart }>(undefined);
  useEffect(() => {
    const last = lastWait.current;
    lastWait.current = waiting && { cardId: card.id, start: waiting };
    if (waiting || hasRunningSession || last?.cardId !== card.id) return;
    // It did not start. Nobody has to write the same task again.
    setNextRunOpen(true);
    const { agentId: agent, prompt: text } = last.start;
    if (agent) setAgentId(agent);
    if (!text) return;
    setPrompt(old => old.includes(text) ? old : [text, old.trim()].filter(Boolean).join('\n\n'));
    setWritten(true);
  }, [card.id, waiting, hasRunningSession]);
  const previewChoice = usePreviewChoice(card.id, chosenAgentId, JSON.stringify([memoryKey, chosenAgent]),
    Boolean(memoryAvailable && useWorktree && workspaceId === null && !unsavedCard), language, asked);
  const memory = memoryAvailable && !unsavedCard && memoryChoice?.key === memoryKey ? memoryChoice.selection : undefined;
  const questionView = useCardQuestions(card, JSON.stringify([card.updatedAt, session?.id, session?.state, snapshot.cardQuestions?.[card.id]]));
  // Reading another start can involve Git in every preceding checkout.
  const hiddenFollowUp = !folderKnown || (resultFirst && (shownPart !== 'agent' || !nextRunOpen));
  const startPreview = useStartPreview(!chosenAgent || card.archivedAt || hasRunningSession || target.blocked || hiddenFollowUp ? null : {
    cardId: card.id, agentId: chosenAgentId, prompt: ownText, useWorktree, ...target.request,
    ...(previewChoice.approval ? { previewApproval: previewChoice.approval } : {}),
    ...(choosesMode ? { mode: startMode } : {}),
    ...(memory ? { memory } : {}),
    ...(ownText && !includeDescription ? { leaveOut: ['description'] } : {}),
  }, {
    revision: JSON.stringify([card.updatedAt, session?.id, session?.state, contextRevision, snapshot.cardWaits?.[card.id], studioChoices]),
    questions: questionView.questions,
  }, asked);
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
  const beforeStart = useStartQuestions<string[]>(card, questionView, { active: !card.archivedAt && !hasRunningSession, said: Boolean(ownText), agent: chosenAgent,
    // The code of an earlier card is the next thing the person decides about.
    start: (withoutCode) => { if (withoutCode || !missingCode.length) void startAgent(withoutCode); } });
  // The same for every way out of the card. A pressed start takes its task along, so that is not lost.
  const unsaved = textChanged || titleTyped || typedFields > 0 || (hasRunningSession && Boolean(message.trim())) || (written && Boolean(ownText) && !asked && !beforeStart.looking);
  const note = [teamEditing && t.discardTeam, preview.unsent && pageMarkCopy(language)('leave'), unsentComment && d('discardComment'),
    unsaved && board('discard')].filter(Boolean).join('\n\n');
  const mayDiscard = useCallback((question = '') => {
    const warning = [question, note].filter(Boolean).join('\n\n');
    return pending ? pending.discard(warning) : !warning || window.confirm(warning);
  }, [pending, note]);
  useLayoutEffect(() => {
    if (pending || note) return registerRevisionGuard?.(next => next === card.id || following.current || mayDiscard());
  }, [pending, note, card.id, mayDiscard, registerRevisionGuard]);
  // The target may check this same draft again during the synchronous navigation.
  function followLink(open: () => void) {
    if (!mayDiscard()) return;
    following.current = true;
    try { open(); } finally { following.current = false; }
  }
  function openRelated(id: string, open = onOpenCard) {
    if (id === card.id) open(id); else followLink(() => open(id));
  }
  function closePanel() {
    if (!mayDiscard()) return false;
    onClose();
    return true;
  }
  useEscapeWithoutFocus(closePanel);
  function pressStart(withoutCode?: string[]) {
    // The suggestion ends with its tab. Whoever pressed start has chosen this agent and may look elsewhere while the manager reads.
    if (beforeStart.holds(withoutCode)) setAgentId(chosenAgentId); else void startAgent(withoutCode);
  }
  async function startAgent(withoutCode?: string[]) {
    const { request: start } = startPreview;
    if (!start || heldBack || launching.current) return;
    launching.current = true;
    const waits = place?.waitsForSlot === true;
    if (waits) setAskedToWait({ ...start, ...run.request }); else setStarting(true);
    setMemoryNotice('');
    setMemoryChoice(null);
    try {
      const session = await mutate(() => window.studio[waits ? 'startWhenFree' : 'startSession']({ ...start, ...run.request, ...(withoutCode ? { withoutCode } : {}) }).catch((error: unknown) => {
        // Only this preflight failure proves there was no session. Electron prefixes IPC errors.
        if (memory && error instanceof Error && error.message.endsWith(CARD_MEMORY_STALE)) return 'stale' as const;
        // By now the person may be looking at another card.
        throw waits ? new Error(`${card.title}: ${failureMessage(error, language)}`) : error;
      }));
      if (lastCard.current.id !== card.id) return;
      if (session && session !== 'stale') setWritten(false);
      if (session === 'stale') {
        setMemoryNotice('memoryStale');
      } else if (session && previewChoice.approval) {
        setSessionChoice(session.id);
        previewChoice.setOpened(session.id);
      } else if (!session && memory && !waits) {
        setMemoryNotice('memoryUnknown');
      }
    } finally {
      launching.current = false;
      setAskedToWait(undefined); setStarting(false);
      if (lastCard.current.id === card.id) { previewChoice.reset(); startPreview.reset(); setMemoryRevision((n) => n + 1); }
    }
  }
  async function endWait() {
    if (await mutate(() => window.studio.endStartWait(card.id)) !== null) setRunGate(gate => gate && { ...gate, startWaits: undefined });
  }
  const programFound = lookup.status(chosenAgent) === 'found';
  const availability = !card.archivedAt && !hasRunningSession && <AgentAvailability key={chosenAgent?.id} agent={chosenAgent} lookup={lookup} disabled={asked} />;
  const acceptRunGate = useCallback((next: CardRunGate | null) => setRunGate(next), []);
  const folderConflict = card.archivedAt || hasRunningSession ? null : startFolderConflict(place, useWorktree);
  const startBlocked = tooLong || (startPreview.blocked && !startPreview.reading) || !place || !(place.canStart || place.waitsForSlot) || Boolean(folderConflict) || lookup.blocked(chosenAgent);
  const heldBack = asked || Boolean(card.archivedAt) || !chosenAgent || !folderKnown || !workspace.ready || hasRunningSession || startBlocked || previewChoice.blocked || run.blocked || target.blocked;
  // Nobody starts a version of the card that is still being read. A start pressed before the card changed goes on, unless the rules have changed as well.
  const cannotStart = heldBack || Boolean(startPreview.reading);
  // What a person can settle to let the agent start has to be visible. The reasons themselves stand beside the button.
  const needsFolder = workspace.failed || Boolean(workspace.view && !workspace.ready && !workspace.saving);
  const optionsOpen = optionsChoice ?? (!card.archivedAt && !hasRunningSession && (needsFolder || letsGoInOptions(place)));
  const workflowFollowUp = resultFirst && onBackToWorkflow && workspaceId === null && !snapshot.team && !talking
    && !card.archivedAt && !card.completedAt && !!sessions[0]?.worktreePath;
  // Nobody has to decide about a start that has to wait for more than a place.
  const missingCode = place && (place.canStart || place.waitsForSlot) ? startPreview.missing : [];
  const checkedFrom = useRef<{ id: string; button: HTMLButtonElement } | null>(null);
  const startButton = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    const from = checkedFrom.current;
    if (!from || startPreview.checking) return;
    checkedFrom.current = null;
    if (from.id !== card.id || from.button.isConnected || document.activeElement !== document.body) return;
    const target = drawerRef.current?.querySelector<HTMLButtonElement>('.missing-code .primary-button, .card-start-preview.inline-error button');
    (target ?? startButton.current)?.focus();
  }, [startPreview.checking, card.id]);
  const speakButtons = <><button type="button" className={voice.state === 'recording' ? 'voice-button recording' : 'voice-button'} disabled={Boolean(card.archivedAt) || voice.state === 'opening' || voice.state === 'working'} onClick={voice.toggle} title={voice.state === 'recording' ? t.stopRecording : t.voice}>{voice.state === 'recording' ? <MicOff size={17} /> : <Mic size={17} />}{voice.state === 'working' ? t.transcribing : voice.state === 'recording' ? t.stopRecording : t.speak}</button>
    {voice.state !== 'idle' && <button type="button" className="text-button" aria-label={voiceText(language).cancelRecording} onClick={voice.cancel}>{voiceText(language).cancel}</button>}</>;

  function editText() {
    flushSync(() => setEditing(true));
    descriptionField.current?.focus({ preventScroll: true });
  }
  function closeText() {
    setTitle(card.title); setDescription(card.description); setEditing(false); dropTitle();
    closeButtonRef.current?.focus();
  }

  async function saveCard(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (card.archivedAt || !textChanged) return;
    const saved = await mutate(() => window.studio.updateCard({
      id: card.id,
      ...(workspaceId === null && title.trim() !== card.title ? { title: title.trim() } : {}),
      ...(description !== card.description ? { description } : {}),
    }));
    if (saved !== null && lastCard.current.id === card.id) setEditing(false);
  }

  /** A choice counts at once. Only text waits for its button. */
  async function saveChoice(change: { priority: CardPriority } | { labels: string[] }) {
    if ('priority' in change) setPriority(change.priority); else setLabels(change.labels);
    if (await mutate(() => window.studio.updateCard({ id: card.id, ...change })) !== null || lastCard.current.id !== card.id) return;
    setPriority(lastCard.current.priority); setLabels(lastCard.current.labels);
  }

  function showQaReport(id: string) {
    openPart('test');
    setCriterionQaFocus((old) => ({ id, token: (old?.token ?? 0) + 1 }));
  }

  function openAcceptanceEvidence(kind: CardCriterionEvidenceKind, sourceId: string) {
    if (kind === 'qa') showQaReport(sourceId);
    else { openPart('changes'); setCriterionReviewFocus((old) => ({ id: sourceId, token: (old?.token ?? 0) + 1 })); }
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
    if (!mayDiscard(archived ? t.archiveQuestion.replace('{title}', () => card.title) : '')) return;
    setArchiveBusy(true); setArchiveError('');
    const changed = await mutate(async () => {
      try { return await window.studio.setCardArchived({ id: card.id, archived }); }
      catch (reason) { setArchiveError(reason instanceof Error ? reason.message : String(reason)); throw reason; }
    });
    setArchiveBusy(false);
    if (changed && drawerRef.current && lastCard.current.id === card.id) onClose();
  }

  const unsavedTrash = !!pending || unsentComment || preview.unsent || unsavedCard || teamEditing || titleTyped || typedFields > 0 || !!prompt.trim() || !!message.trim();
  const trashChange = trashBoardCard(mutate, snapshot, card, ownerMemberId);
  async function send(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const text = message.trim();
    if (!session || sessionInputMode !== 'interactive' || !text) return;
    // Empty at once, so a second Enter sends nothing and the next message can be typed. A refused one comes back.
    setMessage('');
    const sent = await mutate(() => window.studio.sendSession({ sessionId: session.id, text }));
    if (sent === null && lastCard.current.id === card.id) setMessage(next => next ? text + ' ' + next : text);
  }

  const runHandoff = <RunHandoffPanel key={`run-handoff-${card.id}`} projectId={card.projectId} cardId={card.id} archived={Boolean(card.archivedAt)}
    revision={`${sessions[0]?.id}:${sessions[0]?.state}:${memberRun}`} team={Boolean(snapshot.team)} />;
  const textEditor = <div className="card-text-editor" hidden={!textOpen}>
        {workspaceId && !card.archivedAt && revision !== null ? <TeamCardTitleControl key={`team-title-${card.id}-${titleRound}`}
          workspaceId={workspaceId} projectId={card.projectId} card={{ id: card.id, title: card.title, revision }}
          onReload={refreshTeamCard} onEditing={setTitleTyped} /> : null}
        <form className="stacked-form card-content-editor" onSubmit={(event) => void saveCard(event)}><fieldset className="archive-fieldset" disabled={Boolean(card.archivedAt)}>
          {!workspaceId ? <label>{t.title}<input value={title} disabled={workspaceId === undefined} required maxLength={160} onChange={(event) => setTitle(event.target.value)} /></label> : null}
          <label>{t.description}<textarea ref={descriptionField} rows={7} value={description} onChange={(event) => setDescription(event.target.value)} placeholder={t.descriptionHint} /></label>
          <div className="form-row"><button className="primary-button" type="submit" disabled={!textChanged}>{t.save}</button>
            <button className="text-button" type="button" onClick={closeText}>{s('cancel')}</button></div>
        </fieldset></form>
  </div>;
  const startArea = <details key="start" className="card-start" open={!hasRunningSession && (!(talking || resultFirst) || Boolean(waiting)) || nextRunOpen}>
        <summary hidden={!hasRunningSession && !talking && !resultFirst} onClick={(event) => {
          event.preventDefault();
          if (workflowFollowUp && !nextRunOpen) jumpTo('prompt');
          else setNextRunOpen(!nextRunOpen);
        }}>{s(hasRunningSession ? 'nextRun' : workflowFollowUp ? 'followUp' : 'freshRun')}</summary>
        <div className="card-start-content">
        {waiting && <CardStartWait start={waiting} agent={snapshot.agents.find(({ id }) => id === waiting.agentId)} base={cardAgent} text={t} onEnd={() => void endWait()} />}
        <div className="card-start-form" hidden={Boolean(waiting)}>
        <PhaseNotice key={`phase-${card.id}`} language={language} snapshot={snapshot} card={card} blocked={asked || hasRunningSession || !workspace.ready} mutate={mutate} />
        <RunAgentChoice language={language} agents={enabledAgents} chosen={chosenAgent} settings={run} disabled={asked || Boolean(card.archivedAt)} onAgent={setAgentId}
          label={(item) => lookup.label(item, cardAgentLabel(language, item) + (item.model ? ` · ${item.model}` : ''))}>{programFound && availability}</RunAgentChoice>
        {!programFound && availability}
        {!card.archivedAt && !hasRunningSession && !chosenAgent && <p className="field-help" role="status">
          {targetText(enabledAgents.length ? 'Wähle einen Agenten für diese Aufgabe.' : 'Für diese Aufgabe fehlt noch ein Agent.')}
          {onOpenAgents && <button className="text-button" type="button" onClick={() => { if (closePanel()) onOpenAgents(); }}>{targetText('Agent einrichten')}</button>}
        </p>}
        <label className="field-label">{t.prompt}<textarea ref={promptField} rows={4} value={prompt} disabled={asked || Boolean(card.archivedAt)} onChange={(event) => { setPrompt(event.target.value); setWritten(true); }} placeholder={t.promptHint} /></label>
        {ownText && !!card.description.trim() && <div className="card-prompt-context">
          <label><input type="checkbox" checked={includeDescription} disabled={asked || Boolean(card.archivedAt)}
            onChange={event => setIncludeDescription(event.currentTarget.checked)} />{t.includeDescription}</label>
        </div>}
        {unsavedCard && <p className="field-help" role="status">{t.taskUnsaved}</p>}
        <details className="card-detail-group card-start-options" open={optionsOpen}>
          <summary onClick={(event) => { event.preventDefault(); setOptionsChoice(!optionsOpen); }}>{s('options')}{workspace.view?.repository
            ? <small>{cardWorkspaceCopy(language)(useWorktree ? 'own' : 'project')}</small> : null}</summary>
          <div className="card-detail-group-content">
        {card.archivedAt ? <p className="section-copy">{t.archivedAgent}</p> : <CardAgentSettings key={`agent-${card.id}`} language={language} snapshot={snapshot} card={card} running={hasRunningSession} mutate={mutate} />}
        <CardWorkspaceSettings key={`workspace-${card.id}`} language={language} workspace={workspace} card={card} running={hasRunningSession} mutate={mutate} />
        {choosesMode ? <><label className="field-label">{chosenAgent.kind === 'claude' ? t.claudeMode : t.codexMode}<select name="start-mode" value={startMode} disabled={asked || Boolean(card.archivedAt)}
          onChange={(event) => setModeChoice({ agentId: chosenAgent.id, mode: event.target.value as 'one-shot' | 'interactive' })}>
          <option value="one-shot">{chosenAgent.kind === 'claude' ? t.claudeAlone : t.oneShot}</option><option value="interactive">{chosenAgent.kind === 'claude' ? t.claudeTerminal : t.interactive}</option></select></label>
          <p className="field-help">{startMode === 'one-shot' ? chosenAgent.kind === 'claude' ? t.claudeAloneHint : t.oneShotHint : chosenAgent.kind === 'claude' ? t.claudeTerminalHint : t.interactiveHint}</p></> : null}
        {previewChoice.option}
        <ParallelRunPanel key={`parallel-${card.id}`} card={card} waits={snapshot.cardWaits?.[card.id]} mutate={mutate} onGate={acceptRunGate} />
          </div>
        </details>
        {memoryAvailable && !asked && (unsavedCard
          ? <p className="field-help">{t.saveForMemory}</p>
          : <CardMemoryPicker key={memoryKey} request={request} onChange={chooseMemory} />)}
        {memoryNotice && !hasRunningSession && <p className="inline-note" role="status">{t[memoryNotice]}</p>}
        {resultFirst && nextRunOpen && !workspace.view && !workspace.failed &&
          <p className="field-help" role="status">{cardWorkspaceCopy(language)('checkingFolder')}</p>}
        {retryFolder && <p className="inline-error" role="alert">{cardWorkspaceCopy(language)('ownRequired')}{' '}
          <button type="button" className="text-button" onClick={() => { stayInFolder(); jumpTo('prompt'); }}>{cardWorkspaceCopy(language)('retryOwn')}</button>
        </p>}
        {startPreview.view}
        {folderKnown && workspace.view && target.target(cardWorkspaceCopy(language)(useWorktree ? 'own' : 'project'))}
        {needsFolder && !optionsOpen && <button type="button" className="text-button" onClick={() => setOptionsChoice(true)}>{cardWorkspaceCopy(language)('title')}</button>}
        {beforeStart.block(cannotStart) ?? (missingCode.length > 0 ? <MissingPredecessorCode missing={missingCode} disabled={cannotStart} starting={starting} startLabel={t.starting}
          checking={startPreview.checking} onCheck={button => {
            checkedFrom.current = { id: card.id, button };
            startPreview.refresh();
          }}
          onOpen={(id) => openRelated(id, onOpenWorktree)}
          onUpdate={() => { flushSync(() => openPart('changes')); showGitArea(basisRef.current); }}
          onStart={() => pressStart(missingCode.map(({ cardId }) => cardId))}>{speakButtons}</MissingPredecessorCode>
          : <div className="agent-actions"><button ref={startButton} className="primary-button" type="button" disabled={cannotStart} onClick={() => pressStart()}><Play size={16} /> {starting ? t.starting : place?.waitsForSlot ? t.startWhenFree : target.start ?? t.start}</button>{speakButtons}</div>)}
        {beforeStart.hint && !cannotStart && <p className="field-help">{beforeStart.hint}</p>}
        {!asked && !hasRunningSession && !card.archivedAt && <CardStartBlockers snapshot={snapshot} card={card} gate={place} onOpenCard={onOpenCard} />}
        {asked || !folderConflict || !workspace.view ? null : <StartFolderNote language={language} workspace={workspace} heldBy={folderConflict.heldBy} onOwnFolder={workInOwnFolder} />}
        {!asked && place?.waitsForSlot && !folderConflict ? <p className="field-help">{t.noPlace}{snapshot.queue?.state === 'running' && ` ${t.beforeQueue}`}</p> : null}
        </div>
        {starting && useWorktree ? <CardScriptRun cardId={card.id} /> : null}
        {session && <AgentHandoffPanel key={`handoff-${card.id}`} card={card} sourceSession={session} targetAgentId={chosenAgentId} useWorktree={useWorktree} queueRunning={snapshot.queue?.state === 'running'} mutate={mutate} />}
        {voice.error && <p className="inline-error" role="alert">{voice.error}</p>}
        </div>
  </details>;
  const runArea = <div key="run" className="card-run">
        <CardMemberRunSection key={card.id} projectId={card.projectId} cardId={card.id} onState={setMemberRun} />
        {resultFirst && runHandoff}
        {session ? <div ref={sessionHeadingRef} className="section-heading" tabIndex={-1}><Terminal size={19} /><h3>{t.terminal}</h3><span className={session?.state === 'running' && !setup ? `session-state ${session.standstill ? 'stuck' : 'running'}` : 'session-state'}>{session ? runLabel(session) : t.noRun}</span></div> : null}
        {session && <TaskRevisionPanel card={card} session={session} inputMode={sessionInputMode} onDraft={setRevisionDraft} archiving={archiveBusy} mutate={mutate} />}
        {session && !setup && observedSessionActivity(session.output) ? <p className="card-observed-activity">{t.lastOutput}: {observedSessionActivity(session.output)}</p> : null}
        {sessions.length > 1 ? <label className="field-label">{t.selectSession}<select aria-label={t.selectSession} value={session?.id ?? ''} onChange={(event) => setSessionChoice(event.target.value)}>{sessions.map((item) => {
          const agent = snapshot.agents.find((preset) => preset.id === item.agentId);
          return <option key={item.id} value={item.id}>{agent ? cardAgentLabel(language, agent) : t.unknownAgent} · {new Date(item.startedAt).toLocaleString(locale)} · {runLabel(item)}</option>;
        })}</select></label> : null}
        {workflowHaltpoints.map((flow) => <p className="section-copy" role="status" key={flow.id}><strong>{flow.name}:</strong> {(flow.haltpoint!.state === 'reached' ? t.haltReached : t.haltRequested).replace('{step}', String(flow.haltpoint!.afterStepIndex + 1))}</p>)}
        {session ? <>
          {setup ? <div className="card-session-inactivity before-work" role="status"><div><strong>{t.claudeWaits}</strong><p>{setup === 'trust' ? t.claudeTrust : t.claudeSetup}</p></div></div> : null}
          {/* Out of sight a terminal measures every sign as empty, again and again. That freezes the window. */}
          {shownPart === 'agent' && <Suspense fallback={<div className="terminal-empty">{t.terminalLoading}</div>}><SessionTerminal key={session.id} session={session} autoFocus={!focusWorktree && !part?.chosen} allowInput={sessionInputMode === 'interactive'} ariaLabel={sessionInputMode === 'interactive' ? t.terminalInteractive : t.terminalReadonly} /></Suspense>}
          {inactiveMinutes !== null ? <div className="card-session-inactivity" role="status"><div><strong>{t.inactive.replace('{minutes}', String(inactiveMinutes))}</strong><p>{t.inactiveHint}</p></div><button type="button" className="danger-button" onClick={() => void mutate(() => window.studio.stopSession(session.id))}><CircleStop size={15} /> {t.stop}</button></div> : null}
          <SessionRecoveryPanel key={`recovery-${session.id}-${basisRestriction ?? ''}`} session={session} card={card} columns={snapshot.columns} mutate={mutate} />
          {session.state === 'running' ? <div className="terminal-controls">{setup ? null : sessionInputMode === 'interactive'
            ? <form onSubmit={(event) => void send(event)}><input aria-label={t.message} value={message} onChange={(event) => setMessage(event.target.value)} placeholder={t.messageHint} /><button type="submit" className="icon-button" disabled={!message.trim()} aria-label={t.send}><Send size={17} /></button></form>
            : sessionInputMode === 'one-shot' && sessionAgent?.kind === 'claude' ? null
            : <p className="inline-note" role="status">{sessionInputMode === 'one-shot' ? t.readOnlyHint : t.modeUnknown}</p>}
            {inactiveMinutes === null ? <button type="button" className="danger-button" onClick={() => void mutate(() => window.studio.stopSession(session.id))}><CircleStop size={15} /> {t.stop}</button> : null}</div> : null}
          {sessionAgent?.kind === 'codex' && session.state !== 'running' && !hasRunningSession && !card.archivedAt && (!(session.answerPausedAt || session.limitWait) || basisRestriction) ? <div className="resume-controls">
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
          {!resultFirst && runHandoff}
          <SessionEvidencePanel key={`run-evidence-${card.id}`} sessions={sessions} archived={Boolean(card.archivedAt)} onOpenQa={showQaReport} />
          {session.state !== 'running' ? <OutputErrorPanel key={session.id} quiet projectId={card.projectId} sourceKind="session" sourceId={session.id} columns={snapshot.columns} onCreated={async (created) => { await mutate(async () => created); onOpenCard(created.id); }} /> : null}
        </> : <>{!memberRun && <div className="terminal-empty">{t.noRuns}</div>}{runHandoff}</>}
        {session && workspaceId === null && !card.archivedAt && session.worktreePath &&
          <AgentPreviewPanel key={session.id} cardId={card.id} cardTitle={card.title} sessionId={session.id}
            language={language} initiallyOpen={previewChoice.opened === session.id} />}
  </div>;
  // Shared cards have their own way to answer an agent.
  const talkArea = workspaceId === null && !snapshot.team && !card.archivedAt && sessions.some(item => snapshot.agents.some(agent => agent.id === item.agentId && agent.kind === 'claude'))
    && <CardTalk key={`talk-${card.id}`} snapshot={snapshot} card={card} refresh={async () => { await mutate(async () => null); }} onShown={setTalking} />;
  return <TypedText.Provider value={countTyped}><div className="drawer-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget && !closePanel()) event.preventDefault(); }}>
    {preview.pane}
    <aside ref={drawerRef} tabIndex={-1} className="card-drawer" role="dialog" aria-modal={besideChat ? undefined : true} aria-labelledby={`card-dialog-title-${card.id}`} onKeyDown={(event) => {
      if (event.key === 'Escape') { event.stopPropagation(); closePanel(); return; }
      if (event.key !== 'Tab' || besideChat) return;
      const controls = [...(drawerRef.current?.querySelectorAll<HTMLElement>('button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), a[href], summary, [tabindex]:not([tabindex="-1"])') ?? [])].filter((item) => item.getClientRects().length > 0);
      const first = controls[0];
      const last = controls.at(-1);
      if (!first || !last) return;
      if (event.shiftKey && (document.activeElement === first || document.activeElement === event.currentTarget)) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
    }}><header className="drawer-header"><div>
          {onBackToWorkflow && <button type="button" className="text-button return-to-workflow" onClick={() => {
            if (closePanel()) onBackToWorkflow();
          }}><ArrowLeft size={15} aria-hidden />{d('backToWorkflow')}</button>}
          <small title={card.id}>{t.card} #{card.id.slice(0, 6)} · {snapshot.columns.find((column) => column.id === card.columnId)?.name}{card.archivedAt ? ` · ${t.archived}` : ''}</small><h2 id={`card-dialog-title-${card.id}`}>{card.title}</h2><div className="card-header-tools">
          <CardConversationActions card={card} onOpenWorkChat={onOpenWorkChat} onOpenPrivateChat={onOpenPrivateChat} onOpenTeamChat={onOpenTeamChat} />
          </div></div><span className="card-header-actions">{preview.button}<button ref={closeButtonRef} className="icon-button" type="button" aria-label={t.close} onClick={closePanel}><X size={19} /></button></span></header>
      <div className="drawer-content">
        <ColleagueResultNotice card={card} result={colleague} working={hasRunningSession || /:(reserved|dispatching|running)$/.test(memberRun)} open={shownPart === 'changes'} onOpen={() => followStep('changes')} />
        <CardTabs label={d('tabs')} more={d('more')} selected={shownPart} onSelect={openPart} tabs={[
          { id: 'details', label: d('details'), icon: AlignLeft, content: <>
        <CardReferenceNotice key={'reference-' + card.id} card={card} snapshot={snapshot} language={language} mutate={mutate}
          ownerMemberId={ownerMemberId} onTeamChange={() => { void onTeamCardChanged?.().catch(() => undefined); }} />
        <CardStateSource cardId={card.id} sources={snapshot.stateSources} language={language} />
        <ManagerCardNotice key={'manager-' + card.id} snapshot={snapshot} card={card} blocked={asked || hasRunningSession} onStarted={() => mutate(async () => null)} />
        <CardOverview snapshot={snapshot} card={card} pictures={overviewSession && overviewSession.state !== 'running' && <CardPictures key={overviewSession.id} scope={{ projectId: card.projectId }} cardId={card.id} runId={overviewSession.id} language={language} />} onEdit={card.archivedAt || textOpen ? undefined : editText} editor={textEditor} editing={textOpen} column={cardColumn} columnAgent={defaultAgent ?? undefined} agentFixed={cardAgent?.source === 'card'} latestSession={overviewSession} onStep={overviewSession || !memberRun && !asked && startsHere(snapshot, card) ? followStep : undefined} onResumed={async () => { await mutate(async () => null); }}
          assigneeContent={(workspaceId !== null || snapshot.team || card.assigneeMemberId) && <HostedCardAssigneeControl key={card.id} projectId={card.projectId} cardId={card.id} assigneeMemberId={card.assigneeMemberId}
            updatedAt={card.updatedAt} onRevision={recordRevision} />}
          reviewerContent={!card.archivedAt && <ReviewCardLink id={card.id} asFact>
            {hasCardChecks() && <CardChecks key={card.id} card={card} agents={snapshot.agents} agentId={chosenAgentId}
              focusDesignReview={directDesign?.cardId === card.id ? directDesign : focusDesignReview}
              focusDisclosureReview={directDesign?.cardId === card.id ? null : focusDisclosureReview}
              focusReportId={(criterionQaFocus ?? focusQaReport)?.id} hasPrompt={Boolean(prompt.trim())}
              paused={snapshot.runPause?.state === 'paused' || snapshot.runPause?.state === 'requested'}
              onOpenQa={() => jumpTo('qa')}
              onOpenTests={workspaceId === null ? () => jumpTo('replay') : undefined}
              onDraft={(question, target) => {
                if (lastCard.current.id !== card.id) return;
                setAgentId(target);
                setPrompt(old => old.includes(question) ? old : [old, question].filter(Boolean).join('\n\n'));
                jumpTo('prompt');
              }} />}
          </ReviewCardLink>}
          whiteboardContent={onOpenWhiteboard ? <CardWhiteboardLinks cardId={card.id} onOpenWhiteboard={onOpenWhiteboard} /> : null}
          sourceContent={onOpenIdea ? <CardIdeaSources projectId={card.projectId} cardId={card.id} onOpenIdea={onOpenIdea} /> : null} />
        <CardQuestionNotes view={questionView} locked={Boolean(card.archivedAt) || hasRunningSession} note={beforeStart.follows} onAnswer={beforeStart.answer} />
        <CardFeedback cardId={card.id} description={card.description} locked={Boolean(card.archivedAt)} />
        {!card.archivedAt && <CardStyle projectId={card.projectId} cardId={card.id} mayChange />}
        {!card.archivedAt && <CardCreations projectId={card.projectId} cardId={card.id} title={card.title} host={workspaceId} runs={snapshot.sessions.some(item => item.cardId === card.id && item.state === 'running')}
          onCreate={aim => { if (closePanel()) aimCreation(aim); }} onShow={id => { if (closePanel()) showCreation(card.projectId, id); }} onBuild={() => jumpTo('prompt')} />}
        {!card.archivedAt && <CardBlocks projectId={card.projectId} cardId={card.id} title={card.title} description={card.description} />}
        <CardAcceptancePanel key={`acceptance-${card.id}`} card={card} agents={snapshot.agents} count={snapshot.criteriaCounts?.[card.id]} proofCount={snapshot.proofCounts?.[card.id]} run={sessions[0] && `${sessions[0].id} ${sessions[0].state}`} onOpenEvidence={openAcceptanceEvidence} onChanged={contextChanged} onSaved={() => mutate(async () => null)}>
          <CardRequirementStatus projectId={card.projectId} cardId={card.id} onOpenCard={onOpenCard} />
        </CardAcceptancePanel>
        <div className="card-metadata-group" data-team-revision={workspaceId ? revision : undefined}><fieldset className="archive-fieldset" disabled={Boolean(card.archivedAt)}>
              {workspaceId && revision !== null ? <><div className="card-metadata-fields">
                <TeamCardPriorityControl workspaceId={workspaceId} projectId={card.projectId}
                  card={{ id: card.id, priority: card.priority, revision }} onReload={refreshTeamCard}
                  onSaved={() => setTeamNotice({ cardId: card.id, text: 'prioritySaved' })} />
                <TeamCardColumnControl canStartAgent key={`${card.id}:${card.columnId}`} workspaceId={workspaceId} projectId={card.projectId}
                  expectedMemberId={async () => ownerMemberId ?? (await window.studio.hostedTeamMemberActivity(card.projectId))?.ownerMemberId}
                  card={{ id: card.id, columnId: card.columnId, revision }}
                  columns={snapshot.columns.map((item) => ({ id: item.id, name: item.name, startsAgent: item.autoStart }))}
                  onReload={refreshTeamCard} onSaved={(state) => setTeamNotice({ cardId: card.id, text: state === 'started'
                    ? 'columnStarted' : state === 'failed'
                      ? 'columnFailed' : state
                        ? 'columnPending' : 'columnSaved' })} /></div>
                {teamNotice?.cardId === card.id ? <p className="inline-note" role="status">{t[teamNotice.text]}</p> : null}
              </> : null}
          {!workspaceId && <div className="card-metadata-fields">
            <label>{board('priority')}<select value={priority} disabled={workspaceId === undefined} onChange={(event) => void saveChoice({ priority: event.target.value as CardPriority })}>{CARD_PRIORITIES.map((item) => <option key={item.value} value={item.value}>{board(item.value)}</option>)}</select></label>
            <label>{board('column')}<select value={card.columnId} disabled={workspaceId === undefined} onChange={(event) => void mutate(() => window.studio.moveCard({ id: card.id, columnId: event.target.value }))}>{[...snapshot.columns].sort((a, b) => a.position - b.position).map((column) => <option key={column.id} value={column.id}>{column.name}</option>)}</select></label>
          </div>}
          <CardLabelField key={'labels-' + card.id} labels={labels} catalog={snapshot.projectLabels ?? []} language={language} onChange={(next) => void saveChoice({ labels: next })}
            onCreate={async (name, color) => { await window.studio.saveProjectLabel({ projectId: card.projectId, id: null, name, color, revision: null }); await mutate(async () => null); return true; }} />
        </fieldset></div>
        <CardWaitsField key={`waits-${card.id}`} language={language} snapshot={snapshot} card={card} mutate={mutate}
          onOpenCard={(id) => openRelated(id)} />
        <CardGuestFeedback projectId={card.projectId} cardId={card.id} />
        {!card.archivedAt ? <CardTeamDraftSection projectId={card.projectId} cardId={card.id} cardTitle={card.title}
          updatedAt={card.updatedAt} onWorkspace={recordWorkspace} teamReviewFocus={reviewsText ? teamReviewFocus : null} onTeamCardChanged={onTeamCardChanged} />
          : reviewsText ? <p role="status">{t.archivedReview}</p> : null}
        {workspaceId && !card.archivedAt && revision !== null ? <TeamCoordinationPanel
          workspaceId={workspaceId} projectId={card.projectId} cardId={card.id} cards={teamCards}
          initiallyOpen={Boolean(coordinationByCard?.[card.id]?.openQuestions)} onEditing={setTeamEditing}
          onOpenCard={(id) => openRelated(id)} /> : null}
        <details className="card-detail-group"><summary>{s('planning')}</summary><div className="card-detail-group-content">
        <CardPlanningEditor card={card} mutate={mutate} />
        </div></details>
        <CardSchedulePanel card={card} mutate={mutate} />
        <details className="card-detail-group"><summary>{s('context')}</summary><div className="card-detail-group-content">
        <CardAttachments key={`attachments-${card.id}`} card={card} onPrepareContext={(attachmentId) => setContextAttachmentRequest((previous) => ({ cardId: card.id, attachmentId, token: (previous?.token ?? 0) + 1 }))} onChanged={contextChanged} />
        <div className="drawer-divider" />
        <CardContextPanel key={`context-${card.id}`} card={card} attachmentRequest={contextAttachmentRequest?.cardId === card.id ? contextAttachmentRequest : null} onChanged={contextChanged} />
        <CardComponentChoicePanel key={`components-${card.id}`} cardId={card.id} projectId={card.projectId} archived={Boolean(card.archivedAt)} onChanged={contextChanged} />
        </div></details>
        <details className="card-detail-group"><summary>{s('wireframe')}</summary><div className="card-detail-group-content">
        <label className="field-label"><span style={{ display: 'flex', alignItems: 'center', gap: 8 }}><input type="checkbox" style={{ width: 'auto' }} checked={card.wireframeRequired} disabled={Boolean(card.archivedAt) || session?.state === 'running'} onChange={(event) => void mutate(() => window.studio.updateCard({ id: card.id, wireframeRequired: event.target.checked }))} /> {t.wireframe}</span></label>
        <p className="field-help">{t.wireframeHint}</p>
        {onOpenDesign ? <button type="button" className="secondary-button" onClick={() => { if (closePanel()) onOpenDesign(card.id); }}>{t.openWireframe}</button> : null}
        </div></details>
        <details className="card-detail-group"><summary>{s('split')}</summary><div className="card-detail-group-content">
        <CardSplitPanel key={`split-${card.id}`} card={card} columns={snapshot.columns} queue={snapshot.queue} mutate={mutate} onOpenCard={onOpenCard} />
        </div></details>
        <div className="archive-controls">
          {onOpenHistory && <button className="text-button" type="button" onClick={() => followLink(() => onOpenHistory(card.id))}>{viewName('changelog', language)}</button>}
          {card.archivedAt ? <><p>{t.archiveDate.replace('{date}', new Date(card.archivedAt).toLocaleString(locale))}</p><button className="secondary-button" type="button" disabled={archiveBusy} onClick={() => void changeArchive(false)}><RotateCcw size={15} /> {t.restore}</button></> : <button className="text-button archive-action" type="button" disabled={archiveBusy} onClick={() => void changeArchive(true)}><Archive size={15} /> {t.archive}</button>}
          {trashChange && <>
            <button className="text-button card-delete-action" type="button" aria-haspopup="dialog" disabled={unsavedTrash} onClick={() => setTrash(trashChange)}><Trash2 size={15} /> {t.deleteCard}</button>
            {unsavedTrash && <p className="card-delete-reason" role="status">{cardTrashText[language].dirty}</p>}
            {trash && <TrashChangeDialog change={trash} language={language} team={!!snapshot.team}
              close={stale => { setTrash(undefined); if (stale && snapshot.team) void refreshTeamCard().catch(() => undefined); }}
              done={() => { onClose(); if (snapshot.team) void refreshTeamCard().catch(() => undefined); }} />}
          </>}
        </div>
        {archiveError ? <p className="inline-error" role="alert">{shownFailure(language, archiveError)}</p> : null}
          </> },
          { id: 'agent', label: board('agent'), icon: Bot, live: hasRunningSession ? heldRunLabel(language, overviewSession!) ?? board('agentRunning') : undefined, content: <div className="card-part">
            {talkArea}
            {!card.archivedAt && <RuleSuggestions key={`rules-${card.id}`} projectId={card.projectId} cardId={card.id} stamp={sessions[0] && `${sessions[0].id} ${sessions[0].state}`} />}
            {/* Keep the collapsed follow-up above the transcript when checking a workflow result. */}
            {hasRunningSession || (resultFirst && !workflowFollowUp) ? [runArea, startArea] : [startArea, runArea]}
          </div> },
          { id: 'test', label: s('test'), icon: FlaskConical, content: <div className="card-part">
        {shownPart === 'test' && typeof window.studio?.designCheck === 'function' && <CardProjectTest key={`test-${card.id}`} projectId={card.projectId} cardId={card.id}
          stamp={[card.updatedAt, card.completedAt, sessions[0]?.id, sessions[0]?.state].join()} shared={Boolean(snapshot.team) || workspaceId !== null} archived={Boolean(card.archivedAt)} />}
        <CardPageTests key={`page-tests-${card.id}`} projectId={card.projectId} asked={criterionQaFocus ?? focusQaReport} running={Boolean(preview.runId || (previewAt?.cardId === card.id && previewAt.url))}>
        <CardDevEnvironmentPanel key={`dev-env-${card.id}`} cardId={card.id} projectId={card.projectId} archived={Boolean(card.archivedAt)} startedRunId={preview.runId} onOpenBrowser={preview.show} onAddress={url => setPreviewAt({ cardId: card.id, url })} />
        <div className="drawer-divider" />
        <CardQaPanel key={`qa-${card.id}`} card={card} previewUrl={previewAt?.cardId === card.id ? previewAt.url : null} onOpenDesignOverview={onOpenDesignOverview}
          onCheckDesign={id => { openPart('details'); setDirectDesign({ id, cardId: card.id, token: Date.now() }); }} focusReport={criterionQaFocus ?? focusQaReport} />
        </CardPageTests>
        <div className="card-detail-groups card-test-more">
        <CardBugReplayPanel key={`bug-replay-${card.id}`} cardId={card.id} archived={Boolean(card.archivedAt)} sectionRef={bugReplayRef}
          localCard={workspaceId === null ? card : undefined} unsaved={workspaceId === null && unsavedCard} />
        <DevAccountPanel key={`dev-account-${card.id}`} cardId={card.id} projectId={card.projectId} />
        </div>
          </div> },
          { id: 'changes', label: s('changes'), icon: GitBranch, content: <div className="card-part">
        {colleague ? <CardColleagueResult key={colleague.transferId} snapshot={snapshot} card={card} result={colleague} ownerMemberId={ownerMemberId} active={shownPart === 'changes'}
          onChanged={() => void mutate(async () => null)} onOpenCard={onOpenCard} /> : diffCard === card.id ? <CardChanges key={card.id} onCommentDraft={setUnsentComment} card={card} snapshot={snapshot} refusal={refused && <CardRefusal {...refused} snapshot={snapshot} cardId={card.id} language={language} mutate={mutate} />} round={diffRound} running={hasRunningSession} areaRef={integrationRef}
          goOn={!!adoptionSource && pendingAdoption?.key === adoption && pendingAdoption?.source === adoptionSource}
          onGoingOn={() => setPendingAdoption(current => current && current.key === adoption ? { ...current, source: null } : current)}
          focusComment={criterionReviewFocus ?? focusReviewComment} onAdopted={() => void reviewWorktree()} onOpenCard={onOpenWorktree}
          loading={t.loadingDiff} onOpenPart={(id) => { if (id === 'test') openPart(id); else { jumpTo('prompt'); stayInFolder(); } }} onDraft={(text) => { draftPrompt(text); stayInFolder(); }}
          notice={conflictRadar?.state === 'overlap' ? <ConflictRadarNotice result={conflictRadar} /> : null}>
        <PrDraftPanel key={`pr-${card.id}`} cardId={card.id} />
        <details className="card-detail-group"><summary>{t.gitTools}</summary><div className="card-detail-group-content">
          <p className="section-copy">{t.reviewHint}</p>
          <div tabIndex={-1} ref={basisRef} role="group" aria-label={t.review}>
            {workspaceId === null && !card.archivedAt && <WorktreeBasis key={`${card.id}:${sessions[0]?.id}:${sessions[0]?.state}`} projectId={card.projectId} cardId={card.id}
              onAdvanced={() => {
                void mutate(async () => true);
                cleanupRequest.current += 1;
                conflictRequest.current += 1;
                conflictInFlight.current = false;
                setConflictBusy(false); setConflictError('');
                setWorktreeReview(undefined); setCleanupPreview(undefined); setWorktreeBusy(false);
                setWorktreeError(''); setConflictRadar(null); setDiffRound((round) => round + 1);
                startPreview.refresh();
              }} />}
          </div>
          <div className="agent-actions"><button className="secondary-button" type="button" disabled={worktreeBusy} onClick={() => void reviewWorktree()}>{worktreeBusy ? t.checking : t.checkGit}</button><button className="secondary-button" type="button" disabled={conflictBusy || worktreeBusy} onClick={() => void reviewConflicts()}>{conflictBusy ? t.checking : t.compare}</button></div>
          {session?.state === 'running' ? <p className="run-meta">{t.refreshHint}</p> : null}
          {worktreeError ? <p className="inline-error" role="alert">{shownFailure(language, worktreeError)}</p> : null}
          {conflictError ? <p className="inline-error" role="alert">{t.conflict}: {shownFailure(language, conflictError)}</p> : null}
          {conflictRadar && conflictRadar.state !== 'overlap' ? <ConflictRadarNotice result={conflictRadar} /> : null}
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
          {cleanupPreview === null ? <p className="inline-note">{t.noSavedWorktree}</p> : null}
          {cleanupPreview ? <section className="stacked-form" aria-label={t.readOnlyCleanup}>
            <h4>{t.cleanup}</h4>
            <p className="section-copy">{t.cleanupHint.replace('{date}', new Date(cleanupPreview.checkedAt).toLocaleString(locale))}</p>
            <p className="run-meta">{t.repository}: <code>{cleanupPreview.targetPath}</code><br />{t.worktree}: <code>{cleanupPreview.path}</code><br />{t.branch}: <code>{cleanupPreview.branch}</code> → <code>{cleanupPreview.targetBranch ?? t.detached}</code><br />{t.sourceHead}: <code>{cleanupPreview.sourceHead}</code><br />{t.targetHead}: <code>{cleanupPreview.targetHead}</code></p>
            <p className="section-copy">{t.workingTree}: {cleanupPreview.sourceClean ? t.clean : t.dirty} · {t.ignored}: {cleanupPreview.ignoredFilesPresent ? t.present : t.notFound} · {t.target}: {cleanupPreview.targetClean ? t.clean : t.dirty} · {t.merged}: {cleanupPreview.mergedIntoTarget ? t.confirmed : t.unconfirmed} · {t.activeAgent}: {cleanupPreview.activeSession ? t.yes : t.no}</p>
            {cleanupPreview.blockers.length ? <p className="inline-note">{t.blockers}: {cleanupPreview.blockers.map(diagnostic).join(' ')}</p> : <p className="inline-note">{t.clear}</p>}
          </section> : null}
        </div></details>
        </CardChanges> : null}
          </div> },
        ]} />
      </div>
      <CardWidthHandle language={language} />
    </aside>
  </div></TypedText.Provider>;
}
