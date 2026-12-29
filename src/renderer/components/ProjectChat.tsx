import { ChatStamp } from './ChatStamp';
import { useUiLanguage } from '../ui-language';
import { feedCopy } from './agent-feed-copy';
import { agentLabels } from './agent-language';
import { projectChatText } from './project-chat-language';
import { languageLocale } from '../language';
import { Fragment, useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ArrowUpRight, ArrowUp, ChevronDown, History, Lightbulb, LockKeyhole, Plus, Trash2, Clock3 } from 'lucide-react';
import type { ProjectSnapshot } from '../../shared/types';
import type { DraftTurn } from '../../shared/task-draft';
import { currentIdeaPlacement, type IdeaCategory, type IdeaReply } from '../../shared/ideas';
import { recipientChanged, type ChatSource, type ProjectChatFinding, type ProjectChatInput, type ProjectChatRecipient, type ProjectChatRun, type ProjectChatReply, type ProjectChatSuggestion, type ProjectChatThreadSummary } from '../../shared/project-chat';
import type { PlanningScope } from '../../shared/project-planning';
import type { SketchRequest } from '../chat-sketch-layout';
import type { DraftQuestion } from '../../shared/card-questions';
import { prepareChatCanvasNode } from '../project-chat-canvas';
import { shownFailure } from '../phrase-book';
import { chatProblemText, type ChatProblem } from './chat-problem';
import { isQueueTimeCommand, parseQueueDeadline, queueDurationHours } from '../../shared/queue-deadline';
import { HostedDraftPreview } from './HostedDraftPreview';
import { agentSetup } from './AgentSetup';
import { ChatCardChange } from './ChatCardChange';
import { ChatCardSplit, splitHeading } from './ChatCardSplit';
import { QuestionStatus } from './QuestionStatus';
import { cardChangeText } from './chat-card-change-language';
import { IdeaAgentSetup, type AgentOffer } from './IdeaAgentSetup';
import { managerExamples, privateChatText } from './cloud-private-chat-language';
import { ModelAnswerText } from './ModelAnswerText';
import { SketchBoxes } from './SketchBoxes';
import { SketchTeamNote } from './TeamReplySketch';
import { teamSketchText } from './team-sketch-language';
import './project-chat.css';
import { mentionsBoard } from './chat-board-context';
import { ProjectChatInfo } from './ProjectChatInfo';
import { QuestionChoice } from './QuestionChoice';
import { CardCaptureCompare } from './ProjectResultCaptures';
import { ProjectPlanningButton } from './ProjectPlanning';
import { DecisionDrafts } from './DecisionDrafts';
import { RuleSuggestions } from './RuleSuggestions';
import { ManagerPrompts, useManagerPromptChoice } from './ManagerPrompts';
import { ManagerNews, ManagerWatchButton, ManagerWatchPanel, useManagerWatch, type WatchDraft } from './ManagerWatch';
import { managerWatchText } from './manager-watch-language';
import { watchOrderHours } from '../../shared/manager-watch';
import { ConversationPlanButton } from './ConversationPlan';
import { withShortcut } from '../shortcut-language';
import { ariaShortcut, sendsMessage } from '../shortcuts';
import { useChatPosition } from '../use-chat-position';
import { useKeepsFocus } from '../use-keeps-focus';
import type { GoalProposal, ProjectGoal } from '../../shared/project-goal';
import { GoalDraft } from './GoalDraft';
import { NextPlannedCard } from './NextPlannedCard';
import { ProjectGoalsButton, ProjectGoalsPanel, useProjectGoals } from './ProjectGoals';
import { goalText } from './project-goal-language';

interface Props {
  snapshot: ProjectSnapshot;
  onPlanApplied?: () => unknown;
  onOpenCard?: (cardId: string) => void;
  onOpenSession?: (sessionId: string) => void;
  onOpenNote?: (noteId: string) => void;
  onOpenIdea?: (ideaId: string, placement?: NonNullable<IdeaReply['suggestedPlacement']>) => void;
  onSaveTask?: (title: string, description: string, questions: DraftQuestion[]) => Promise<void>;
  workspaceId?: string;
  onSharedDraft?: (nodeId: string) => void;
  onSaveCanvas?: (title: string, description: string) => Promise<void>;
  /** Opens the whiteboard with a preview. `onSaved` follows once the person applied it there. */
  onShowSketch?: (request: Omit<SketchRequest, 'projectId'>) => Promise<void>;
  onQueueCommand?: (text: string) => boolean | void;
  onOpenAgents?: () => void;
  onBoardDiscussion?: () => void;
  followUp?: string;
  followRun?: ProjectChatRun;
  onFollowUpUsed?: () => void;
  active?: boolean;
  focusCard?: { cardId: string; token: number } | null;
  /** Where the chats of other projects wait until the person comes back. */
  openChats?: Map<string, OpenChat>;
}

interface ConversationTurn extends DraftTurn, ProjectChatFinding { sources?: ChatSource[]; indexedAt?: string | null; restored?: boolean; recipientKey?: string; rules?: string[]; decisions?: string[] }
interface ChatIdeaDraft { answer: IdeaReply; title: string; body: string;
  category: IdeaCategory; turns: DraftTurn[]; createToken: string; saveAttempted: boolean }
/** The draft of a goal as the person sees it. `goalId` is missing until it was saved for the first time. */
interface OpenGoal { goalId?: string; proposal: GoalProposal; unsaved?: true }
interface Proposal { draft: ProjectChatSuggestion; reply: ProjectChatReply; request: string }
type Outgoing = { text: string; sentAt: string; recipientKey?: string; run?: ProjectChatRun; about?: string; idea?: true;
  request?: ProjectChatInput; failure?: ChatProblem; restored?: true; /** Only while it is on its way. */ coming?: Promise<Arrival> };
/** What became of a question. It never rejects, because nobody may be here to see it. */
type Arrival = { sent: Outgoing; problem: ChatProblem } | { sent: Outgoing; reason: unknown; agent?: string } | { idea: ChatIdeaDraft }
  | { turns: ConversationTurn[]; answer: ProjectChatReply; request: string; goal?: OpenGoal; stored?: Promise<{ id: string }> };
/** What is open in the chat of a project and in no saved conversation yet. */
export interface OpenChat {
  turns: ConversationTurn[]; threadId: string | null; message: string; runScope?: ProjectChatRun; draftKey?: string; outgoing?: Outgoing;
  draft: ProjectChatSuggestion | null; draftReply: ProjectChatReply | null; draftEdited: boolean; saved: boolean;
  pendingSuggestion: Proposal | null; origin: { number: number; request: string };
  ideaDraft: ChatIdeaDraft | null; savedIdeaId: string | null; goalDraft: OpenGoal | null;
  /** The person wrote it or still waits for it, so a new window must not take it away. */
  unsent: boolean;
}

/** Planning and prompts share one owner check. A return to a previous thread needs a fresh result. */
function useChatPlanningScope(projectId: string, link: ProjectSnapshot['team'], threadId: string | null, wanted: boolean): PlanningScope | null | undefined {
  const workspaceId = link?.workspaceId;
  const request = useMemo(() => ({ projectId, workspaceId, threadId, wanted }), [projectId, workspaceId, threadId, wanted]);
  const [team, setTeam] = useState<{ request: typeof request; memberId: string | null }>();
  useEffect(() => {
    if (!request.wanted || !request.workspaceId) return;
    let valid = true;
    const show = (memberId: string | null) => { if (valid) setTeam({ request, memberId }); };
    void Promise.resolve().then(() => window.studio.hostedTeamMemberActivity?.(request.projectId))
      .then(row => show(row?.ownerMemberId ?? null), () => show(null));
    return () => { valid = false; };
  }, [request]);
  if (!link) return { projectId };
  if (!workspaceId || workspaceId.trim() !== workspaceId) return null;
  if (team?.request !== request) return undefined;
  const id = team.memberId;
  return typeof id === 'string' && id && id.trim() === id ? { projectId, team: { workspaceId, expectedMemberId: id } } : null;
}

const sourceCount = (turn: ConversationTurn) => (turn.sources?.length ?? 0) + (turn.overview?.length ?? 0);

/** Leave the next question in the conversation. The optional choices and all edits stay with the draft. */
function DraftReview({ title, question, children }: { title: string; question?: DraftQuestion; children: ReactNode }) {
  const t = projectChatText[useUiLanguage()];
  if (!question) return children;
  return <div className="project-chat-follow-up">
    <p dir="auto">{question.text}</p>
    <small>{t.replyHere}</small>
    <details><summary>{t.draft} · <bdi>{title}</bdi></summary>{children}</details>
  </div>;
}

/** Only what the person cannot see from the answer itself. The honest "not found" says it in words. */
function basisNote(turn: ConversationTurn, t: typeof projectChatText[keyof typeof projectChatText]) {
  if (turn.sources?.length || turn.overview?.length) return '';
  return turn.basis === 'general' ? t.generalBasis : turn.unproven && turn.basis !== 'missing' ? t.unprovenBasis : '';
}

export function ProjectChat({ snapshot, onPlanApplied, workspaceId, onSharedDraft, focusCard, onOpenCard, onOpenSession, onOpenIdea, onOpenNote, onSaveTask, onSaveCanvas, onShowSketch, onQueueCommand, onOpenAgents, onBoardDiscussion, followUp, followRun, onFollowUpUsed, active = true, openChats }: Props) {
  const language = useUiLanguage();
  const t = projectChatText[language];
  const onTeam = teamSketchText.useText();
  const phrase = privateChatText.useText();
  const locale = languageLocale(language);
  const kindName = { task: t.task, conversation: t.agentRun, commit: t.commit, code: t.code, idea: t.idea, decision: t.decision } as const;
  const overviewName = { board: t.boardOverview, ideas: t.ideasOverview, agents: t.agentsOverview, history: t.historyOverview } as const;
  const ideaCategories: Record<IdeaCategory, string> = { idea: t.idea, backlog: t.backlog, roadmap: t.roadmap };
  const projectId = snapshot.project.id;
  const [turns, setTurns] = useState<ConversationTurn[]>([]);
  const [message, updateMessage] = useState('');
  const [outgoing, setOutgoing] = useState<Outgoing>();
  const sending = useRef(false);
  const nextText = useRef('');
  const [recipient, setRecipient] = useState<ProjectChatRecipient | null>();
  const [recipientEpoch, reloadRecipient] = useState(0);
  const [draftKey, bindDraft] = useState<string>();
  const [historyKey, approveHistory] = useState<string>();
  const [runScope, setRunScope] = useState<ProjectChatRun>();
  function setMessage(text: string) {
    nextText.current = text;
    if (!text.trim()) { setRunScope(undefined); bindDraft(undefined); }
    else if (!message.trim()) bindDraft(recipient?.key);
    updateMessage(text);
  }
  // A feed link or example question can begin a draft while the profile is still loading. It has no
  // previous recipient, so it belongs to the first one shown. Every later change still needs consent.
  const showRecipient = useCallback((next: ProjectChatRecipient | null | undefined) => {
    setRecipient(next);
    if (next) bindDraft(key => key ?? next.key);
  }, []);
  const [agentReady, setAgentReady] = useState(false);
  /** Nobody has chosen an agent yet, but one can answer. Undefined while that is still being checked. */
  const [offer, setOffer] = useState<AgentOffer | null>();
  const [queueOnly, setQueueOnly] = useState(false);
  const [reply, setReply] = useState<ProjectChatReply | null>(null);
  const [draft, setDraft] = useState<ProjectChatSuggestion | null>(null);
  const [draftReply, setDraftReply] = useState<ProjectChatReply | null>(null);
  const [draftEdited, setDraftEdited] = useState(false);
  const [pendingSuggestion, setPendingSuggestion] = useState<Proposal | null>(null);
  /** The message behind the open draft. The number tells one proposal from the next. */
  const [origin, setOrigin] = useState({ number: 0, request: '' });
  function openProposal({ draft, reply, request }: Proposal) {
    // The draft of a goal is saved and can be opened again.
    closeGoal();
    setDraft(draft); setDraftReply(reply); setDraftEdited(false); setPendingSuggestion(null); setSaved(false);
    setOrigin(({ number }) => ({ number: number + 1, request }));
  }
  const goalPhrase = goalText.useText(), goalsId = useId(), goals = useProjectGoals(snapshot, onPlanApplied);
  const [goalDraft, setGoalDraft] = useState<OpenGoal | null>(null);
  const [goalsOpen, setGoalsOpen] = useState(false);
  const [goalNote, setGoalNote] = useState('');
  const [newCards, setNewCards] = useState<string[]>([]);
  function showGoal(next: OpenGoal) { setGoalDraft(next); setDraft(null); setDraftReply(null); setDraftEdited(false); setPendingSuggestion(null); setGoalNote(''); }
  const [ideaDraft, setIdeaDraft] = useState<ChatIdeaDraft | null>(null);
  const [savedIdeaId, setSavedIdeaId] = useState<string | null>(null);
  const [placementSaveNotice, setPlacementSaveNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<ChatProblem>();
  const [saved, setSaved] = useState(false);
  const [threadId, setThreadId] = useState<string | null>(null);
  const [threads, setThreads] = useState<ProjectChatThreadSummary[]>([]);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [pendingNavigation, setPendingNavigation] = useState<{ kind: 'new' } | { kind: 'open'; id: string } | null>(null);
  const [historyNote, setHistoryNote] = useState('');
  const savingCanvas = useRef<number | null>(null);
  const [reviewScope, setReviewScope] = useState<string | null>(null);
  const savingIdea = useRef<number | null>(null);
  const projectEpoch = useRef(0);
  const messageField = useRef<HTMLTextAreaElement>(null);
  const transcript = useRef<HTMLDivElement>(null);
  const [usedFocus, setUsedFocus] = useState<number | null>(null);
  const card = focusCard && usedFocus !== focusCard.token
    ? snapshot.cards.find(item => item.id === focusCard.cardId && !item.archivedAt) : null;
  const cardIntro = card ? `Zur Karte „${card.title}“ (#${card.id.slice(0, 6)}): ` : '';
  const historyAvailable = typeof window !== 'undefined' && typeof window.studio?.listProjectChatThreads === 'function';
  const queueRequest = Boolean(!runScope && onQueueCommand && isQueueTimeCommand(message));
  const watch = useManagerWatch({ projectId, orders: !snapshot.team && workspaceId === undefined, active, settled: !busy, turns });
  const watchId = useId(), watchPhrase = managerWatchText.useText();
  /** Undefined until the person decides: a question of the manager opens it by itself. */
  const [watchOpen, setWatchOpen] = useState<boolean>();
  const [watchDraft, setWatchDraft] = useState<WatchDraft>();
  const watchShown = !!watch.overview && (watchOpen ?? watch.overview.order?.state === 'asks');
  const watchHours = watch.overview && !runScope && !queueRequest ? watchOrderHours(message) : null;
  const locked = !agentReady && offer === null && !(queueOnly && onQueueCommand);
  useKeepsFocus(messageField, busy || locked);
  const mayAnswer = agentReady ? recipient !== null : !!offer;
  const scopedCard = runScope && snapshot.cards.find(row => row.id === runScope.cardId && row.projectId === projectId);
  const separateDraft = !!message.trim() && !!(followRun || runScope);
  const latest = turns.at(-1);
  const fromIdeas = latest?.organizeFrom === 'ideas';
  const showPrompts = active && mayAnswer && !runScope && !followRun && !queueRequest
    && (workspaceId === undefined || workspaceId === snapshot.team?.workspaceId);
  const planningScope = useChatPlanningScope(projectId, snapshot.team, threadId, active && (!!latest?.organize || showPrompts));
  const promptChoice = useManagerPromptChoice(message, planningScope === undefined ? undefined :
    JSON.stringify([projectId, threadId, planningScope?.team?.workspaceId, planningScope?.team?.expectedMemberId, recipient?.key]));
  // Legacy histories carry no recipient. Require consent before continuing them, too.
  const checkRecipient = !!recipient && ((!!message.trim() && draftKey !== recipient.key)
    || (!!latest && (historyKey ?? latest.recipientKey) !== recipient.key));
  const canDiscuss = mayAnswer && !checkRecipient;
  useLayoutEffect(() => { approveHistory(undefined); }, [projectId, threadId, turns.length, recipient?.key]);

  function chatError(reason: unknown, agent = recipient?.name): ChatProblem {
    if (!String(reason).includes(recipientChanged)) return { reason, agent: agent ?? agentLabels(language)('agent') };
    setAgentReady(false); setRecipient(null); reloadRecipient(value => value + 1);
    return { own: 'changedRecipient' };
  }
  function reportChatError(reason: unknown) { setProblem(chatError(reason)); }
  function beginSend(sent: Outgoing, retry?: Outgoing) {
    sending.current = true;
    setBusy(true); setProblem(undefined); setPendingNavigation(null); setOutgoing(sent);
    if (!retry || (retry.restored && message.trim() === sent.text && runScope === sent.run)) setMessage('');
    messageField.current?.focus({ preventScroll: true });
  }
  function failedSend(sent: Outgoing, failure: ChatProblem) {
    setOutgoing({ ...sent, failure, restored: !nextText.current ? true : undefined });
    // Never replace a follow-up, including one typed before the first recipient was saved.
    if (!nextText.current) {
      setMessage(sent.text); setRunScope(sent.run); bindDraft(sent.recipientKey);
    }
  }
  const sketch = onShowSketch ? draft?.sketch : undefined;
  let canvasProblem = '';
  if (draft?.kind === 'canvas') {
    try { prepareChatCanvasNode(projectId, draftReply, draft); }
    catch (reason) { canvasProblem = shownFailure(language, reason); }
  }

  const openNow = useRef<OpenChat>(undefined);
  useLayoutEffect(() => {
    // While a proposal is being saved, nobody knows yet whether it is still open.
    const settled = !busy || outgoing?.coming;
    openNow.current = settled && (unsent || goalDraft?.unsaved || (draft && !saved) || pendingSuggestion)
      ? { turns, threadId, message, runScope, draftKey, outgoing, draft, draftReply, draftEdited, saved, pendingSuggestion, origin,
        ideaDraft, savedIdeaId, goalDraft, unsent: Boolean(unsent || goalDraft?.unsaved) } : undefined;
  });
  useLayoutEffect(() => {
    projectEpoch.current++;
    const epoch = projectEpoch.current, back = openChats?.get(projectId), coming = back?.outgoing?.coming;
    openChats?.delete(projectId); openNow.current = back;
    sending.current = !!coming; setOutgoing(back?.outgoing);
    savingCanvas.current = null;
    setReviewScope(null);
    savingIdea.current = null;
    setQueueOnly(false); setUsedFocus(null); setTurns(back?.turns ?? []); setMessage(back?.message ?? ''); setReply(null); setDraft(back?.draft ?? null); setDraftReply(back?.draftReply ?? null);
    setDraftEdited(back?.draftEdited ?? false); setPendingSuggestion(back?.pendingSuggestion ?? null); setProblem(undefined); setSaved(back?.saved ?? false); setBusy(!!coming);
    setIdeaDraft(back?.ideaDraft ?? null); setSavedIdeaId(back?.savedIdeaId ?? null); setPlacementSaveNotice('');
    setThreadId(back?.threadId ?? null); setThreads([]); setConfirmDelete(false); setPendingNavigation(null); setHistoryNote('');
    setWatchOpen(undefined); setWatchDraft(undefined); setGoalDraft(back?.goalDraft ?? null); setGoalsOpen(false); setGoalNote('');
    if (back) { setRunScope(back.runScope); bindDraft(back.draftKey); setOrigin(back.origin); }
    if (historyAvailable) {
      if (!back) setBusy(true);
      void (async () => {
        try {
          const available = await window.studio.listProjectChatThreads(projectId);
          const latest = !back && available[0] ? await window.studio.getProjectChatThread({ projectId, id: available[0].id }) : null;
          if (epoch !== projectEpoch.current) return;
          setThreads(available);
          if (latest) { setThreadId(latest.id); setTurns(latest.turns.map((turn) => ({ ...turn, restored: true }))); setHistoryNote(t.savedHistory); }
        } catch (reason) {
          if (epoch === projectEpoch.current) setProblem({ reason });
        } finally { if (!back && epoch === projectEpoch.current) setBusy(false); }
      })();
    }
    if (coming) void receive(coming, back);
    return () => { projectEpoch.current++; if (openNow.current) openChats?.set(projectId, openNow.current); };
  }, [projectId]);
  const keepPlace = useChatPosition(transcript, '.project-chat-turn, .project-chat-idea-draft, .project-chat-follow-up, .project-chat-draft');
  useEffect(() => {
    const feed = transcript.current;
    if (!feed || !active) return;
    // A report says the most important first, so it is read from its beginning.
    if (outgoing) feed.scrollTop = feed.scrollHeight;
    else if (ideaDraft || draft || goalDraft || feed.querySelector('.manager-news:last-child')) {
      const current = feed.querySelector<HTMLElement>('.project-chat-turn:last-child, .project-chat-idea-draft, .project-chat-follow-up, .project-chat-draft');
      if (current) feed.scrollTop = Math.max(0, current.offsetTop - 20);
    } else feed.scrollTop = feed.scrollHeight;
    keepPlace();
  }, [turns, outgoing, watch.count, Boolean(ideaDraft), Boolean(draft), goalDraft?.goalId, active, keepPlace]);

  function newConversation() {
    projectEpoch.current++;
    sending.current = false; setOutgoing(undefined);
    setThreadId(null); setTurns([]); setMessage(''); setReply(null); setDraft(null); setDraftReply(null);
    setDraftEdited(false); setPendingSuggestion(null); setProblem(undefined); setSaved(false); setBusy(false);
    setIdeaDraft(null); setSavedIdeaId(null); setPlacementSaveNotice('');
    savingIdea.current = null; closeGoal();
    setConfirmDelete(false); setPendingNavigation(null); setHistoryNote(t.newHint);
  }

  const unsent = !!(message.trim() || outgoing || (draft && draftEdited && !saved) || (ideaDraft && !savedIdeaId));
  function navigateConversation(target: { kind: 'new' } | { kind: 'open'; id: string }) {
    if (busy) return;
    if (target.kind === 'open' && target.id === threadId) return;
    if (unsent) { setPendingNavigation(target); return; }
    if (target.kind === 'new') newConversation();
    else void openConversation(target.id);
  }

  async function openConversation(id: string) {
    if (!historyAvailable || id === threadId) return;
    const epoch = ++projectEpoch.current;
    setBusy(true); setProblem(undefined); setConfirmDelete(false);
    try {
      const loaded = await window.studio.getProjectChatThread({ projectId, id });
      if (epoch !== projectEpoch.current) return;
      setThreadId(loaded.id); setTurns(loaded.turns.map((turn) => ({ ...turn, restored: true }))); setMessage(''); setReply(null); setDraft(null); setDraftReply(null);
      setOutgoing(undefined);
      setDraftEdited(false); setPendingSuggestion(null); setSaved(false); setPendingNavigation(null); setHistoryNote(t.savedHistory);
      setIdeaDraft(null); setSavedIdeaId(null); setPlacementSaveNotice(''); closeGoal();
    } catch (reason) { if (epoch === projectEpoch.current) setProblem({ reason }); }
    finally { if (epoch === projectEpoch.current) setBusy(false); }
  }

  async function deleteConversation() {
    if (!historyAvailable || !threadId || !confirmDelete) return;
    const epoch = ++projectEpoch.current;
    setBusy(true); setProblem(undefined);
    try {
      await window.studio.deleteProjectChatThread({ projectId, id: threadId });
      const available = await window.studio.listProjectChatThreads(projectId);
      const latest = available[0] ? await window.studio.getProjectChatThread({ projectId, id: available[0].id }) : null;
      if (epoch !== projectEpoch.current) return;
      setThreads(available); setThreadId(latest?.id ?? null); setTurns(latest?.turns.map((turn) => ({ ...turn, restored: true })) ?? []);
      setOutgoing(undefined);
      setMessage(''); setReply(null); setDraft(null); setDraftReply(null); setDraftEdited(false);
      setPendingSuggestion(null); setSaved(false); setConfirmDelete(false); setPendingNavigation(null);
      setIdeaDraft(null); setSavedIdeaId(null); setPlacementSaveNotice(''); closeGoal();
      setHistoryNote(latest ? t.savedHistory : t.noHistory);
    } catch (reason) { if (epoch === projectEpoch.current) setProblem({ reason }); }
    finally { if (epoch === projectEpoch.current) setBusy(false); }
  }

  /** Changes of the person go along with the next message and survive a restart. */
  async function saveGoalDraft(open: OpenGoal | null) {
    if (!open?.unsaved) return open;
    const { goalId } = await goals.run({ action: 'propose', proposal: open.proposal, ...(open.goalId && { goalId: open.goalId }) });
    const saved: OpenGoal = { goalId, proposal: open.proposal };
    // Whoever went on typing meanwhile keeps that, and it still belongs to the same goal.
    setGoalDraft(current => current?.proposal === open.proposal ? saved : current && !current.goalId ? { ...current, goalId } : current);
    return saved;
  }
  const editing = goalDraft?.unsaved ? goalDraft : null;
  useEffect(() => {
    if (!editing) return;
    const timer = setTimeout(() => { void saveGoalDraft(editing).catch(reason => setProblem({ reason })); }, 400);
    return () => clearTimeout(timer);
  }, [editing]);

  function closeGoal() {
    if (editing) void saveGoalDraft(editing).catch(() => undefined);
    setGoalDraft(null); setGoalNote('');
  }

  async function createGoal(hold: boolean) {
    if (!goalDraft || busy) return;
    const epoch = projectEpoch.current;
    setBusy(true); setProblem(undefined);
    try {
      const open = await saveGoalDraft(goalDraft);
      const { created = 0, createdCardIds = [] } = await goals.run({ action: 'create', goalId: open!.goalId!, proposal: open!.proposal, ...(hold && { hold }) });
      if (epoch !== projectEpoch.current) return;
      setNewCards(createdCardIds);
      setGoalDraft(null);
      setGoalNote(!created ? goalPhrase('Ziel angelegt.') : goalPhrase(snapshot.queue.state === 'running' && !hold ? '{0} {0|Karte|Karten} angelegt. Die Automatik nimmt sie der Reihe nach.' : '{0} {0|Karte|Karten} angelegt. Kein Agent ist gestartet.', created));
    } catch (reason) { if (epoch === projectEpoch.current) setProblem({ reason }); }
    finally { if (epoch === projectEpoch.current) setBusy(false); }
  }

  async function discardGoal() {
    if (!goalDraft || busy) return;
    const { goalId } = goalDraft;
    setProblem(undefined);
    try { if (goalId) await goals.run({ action: 'discard', goalId }); setGoalDraft(null); }
    catch (reason) { setProblem({ reason }); }
  }

  async function ask(example?: string, about?: string, retry?: Outgoing) {
    const question = example ?? message.trim();
    if (busy || sending.current || !question || retry && retry.recipientKey !== recipient?.key) return;
    if (!example && queueRequest && onQueueCommand) {
      try {
        if (queueDurationHours(message) === null) parseQueueDeadline(message);
        if (onQueueCommand(message.trim()) === false) return;
        setQueueOnly(false); setMessage(''); setProblem(undefined);
      } catch (reason) { setProblem({ reason, during: 'queue' }); }
      return;
    }
    if (!example && watchHours !== null) {
      setWatchDraft({ goal: question, everyHours: watchHours }); setWatchOpen(true); setMessage(''); setProblem(undefined);
      return;
    }
    if (!canDiscuss) return;
    if (turns.length >= 200) { setProblem({ own: 'full' }); return; }
    if (mentionsBoard(question)) onBoardDiscussion?.();
    const run = retry ? retry.run : runScope;
    let sent: Outgoing = { text: question, sentAt: new Date().toISOString(), run, about, recipientKey: recipient?.key };
    const next: ConversationTurn[] = [...(run ? [] : turns.slice(-10)), { role: 'user', text: question }];
    while (next.length > 1 && next.reduce((size, turn) => size + turn.text.length, 0) > 16_000) next.splice(0, 2);
    const epoch = projectEpoch.current;
    await send(sent, async () => { try {
      const receiver = agentReady ? recipient : await offer!.take();
      sent = { ...sent, recipientKey: receiver?.key };
      // An earlier part of this conversation may have gone to somebody else. Then the person decides first.
      if (!agentReady && latest && (historyKey ?? latest.recipientKey) !== receiver?.key) return { sent, problem: { own: 'changedRecipient' } };
      const open = run || retry?.request ? null : goalDraft?.unsaved ? await saveGoalDraft(goalDraft) : goalDraft, goalId = about ?? open?.goalId;
      // The next draft may already refer to a different card. A retry sends exactly the reviewed request.
      const request: ProjectChatInput = retry?.request ?? { projectId, language, ...(run && { run }), ...(goalId && { goalId }),
        ...(receiver && { recipientKey: receiver.key }),
        ...(!run && !snapshot.team && card && { focusCardId: card.id }),
        ...(!run && !snapshot.team && draft?.split && !saved && { split: draft.split }),
        ...(!run && !snapshot.team && draft?.kind === 'task' && !saved && { taskDraft: { title: draft.title, body: draft.body, steps: draft.steps, questions: draft.questions } }),
        ...(!run && sketch && draft && !saved && { sketch: { title: draft.title, ...sketch } }),
        ...(!run && draft?.change && !saved && { change: { ...draft.change, body: draft.body } }),
        turns: next.map(({ role, text, basis }) => ({ role, text, ...(basis && { basis }) })) };
      sent = { ...sent, request };
      const answer = await window.studio.discussProject(request);
      const completed: ConversationTurn[] = [...turns, { role: 'user', text: question, sentAt: sent.sentAt },
        { role: 'assistant', text: answer.answer, sentAt: new Date().toISOString(), sources: answer.sources, indexedAt: answer.index.indexedAt,
          ...(answer.basis && { basis: answer.basis }), ...(answer.unproven && { unproven: true }), ...(answer.overview && { overview: answer.overview }), ...(answer.organize && { organize: answer.organize }),
          ...(answer.organizeFrom && { organizeFrom: answer.organizeFrom }), ...(answer.organizeIds && { organizeIds: answer.organizeIds }),
          ...(answer.rules?.length && { rules: answer.rules.map(({ id }) => id) }), ...(answer.decisions?.length && { decisions: answer.decisions.map(({ id }) => id) }),
          ...(receiver && { recipientKey: receiver.key }) }];
      const stored = historyAvailable ? (async () => window.studio.saveProjectChatThread({ projectId, id: threadId, turns: completed }))() : undefined;
      stored?.catch(() => undefined);
      const proposed = answer.suggestion?.goal;
      let goal: OpenGoal | undefined = proposed && { ...proposed, unsaved: true };
      // Whoever is in another project sees the draft of a goal later. It is still there after a restart, too.
      if (proposed && epoch !== projectEpoch.current) try {
        goal = { goalId: (await goals.run({ action: 'propose', ...proposed })).goalId, proposal: proposed.proposal };
      } catch { /* It is saved on the way back. */ }
      return { turns: completed, answer, request: question, goal, stored };
    } catch (reason) { return { sent, reason, agent: recipient?.name }; } }, retry);
  }

  /** The question goes on when another project is opened meanwhile. Only what it brings waits until the person is back. */
  async function send(sent: Outgoing, exchange: () => Promise<Arrival>, retry?: Outgoing) {
    const coming = exchange();
    beginSend({ ...sent, coming }, retry);
    await receive(coming);
  }

  /** Shows what became of a question, in the chat of its own project only. */
  async function receive(coming: Promise<Arrival>, open: Pick<OpenChat, 'draft' | 'draftEdited' | 'saved'> = { draft, draftEdited, saved }) {
    const epoch = projectEpoch.current, came = await coming;
    if (epoch !== projectEpoch.current) return;
    try {
      if ('idea' in came) {
        setIdeaDraft(came.idea); setPlacementSaveNotice(''); setConfirmDelete(false); setSavedIdeaId(null); setOutgoing(undefined);
        return;
      }
      if ('sent' in came) { failedSend(came.sent, 'problem' in came ? came.problem : chatError(came.reason, came.agent)); return; }
      const { turns, answer, request, goal, stored } = came;
      setOutgoing(undefined); setTurns(turns);
      setReply(answer);
      if (goal) {
        showGoal(goal); setGoalsOpen(false);
        // Saved at once, so it is still there after a restart.
        try { await saveGoalDraft(goal); } catch (reason) { if (epoch === projectEpoch.current) setProblem({ reason }); }
      } else if (answer.suggestion) {
        const proposal = { draft: answer.suggestion, reply: answer, request };
        if (open.draft && open.draftEdited && !open.saved) setPendingSuggestion(proposal);
        else openProposal(proposal);
      }
      if (stored) try {
        const { id } = await stored;
        if (epoch !== projectEpoch.current) return;
        setThreadId(id);
        const available = await window.studio.listProjectChatThreads(projectId);
        if (epoch !== projectEpoch.current) return;
        setThreads(available);
        setHistoryNote(t.local);
      } catch (reason) {
        if (epoch === projectEpoch.current) {
          setHistoryNote(t.temporary);
          setProblem({ reason, during: 'history' });
        }
      }
    } finally { if (epoch === projectEpoch.current) { sending.current = false; setBusy(false); } }
  }

  async function saveTask() {
    if (!onSaveTask || !draft || draft.kind !== 'task' || !draft.title.trim() || !draft.body.trim() || busy) return;
    setBusy(true); setProblem(undefined);
    const steps = draft.steps.map((step) => step.trim()).filter(Boolean);
    const description = [draft.body.trim(), steps.length ? `Schritte:\n${steps.map((step) => `- ${step}`).join('\n')}` : '']
      .filter(Boolean).join('\n\n');
    const epoch = projectEpoch.current;
    try { await onSaveTask(draft.title.trim(), description, draft.questions ?? []); if (epoch === projectEpoch.current) setSaved(true); }
    catch (reason) { if (epoch === projectEpoch.current) setProblem({ reason }); }
    finally { if (epoch === projectEpoch.current) setBusy(false); }
  }

  async function discussCurrentIdea(retry?: Outgoing) {
    const input = retry?.text ?? message.trim();
    if (busy || sending.current || !canDiscuss || !input || retry && retry.recipientKey !== recipient?.key) return;
    if (ideaDraft && !savedIdeaId) { setProblem({ own: 'reviewFirst' }); return; }
    if (mentionsBoard(input)) onBoardDiscussion?.();
    const turns: DraftTurn[] = [{ role: 'user', text: input }];
    const sent: Outgoing = { text: input, sentAt: new Date().toISOString(), recipientKey: recipient?.key, idea: true };
    await send(sent, async () => { try {
      const answer = await window.studio.discussIdea({ projectId, turns, title: '', body: '', category: 'idea',
        ...(recipient && { recipientKey: recipient.key }) });
      const title = answer.suggestedTitle.trim() || input.split(/\r?\n/).map((line) => line.trim()).find(Boolean)?.slice(0, 100) || '';
      return { idea: { answer, title, body: answer.suggestedBody.trim() || input,
        category: answer.suggestedCategory ?? 'idea', turns: [{ ...turns[0]!, sentAt: sent.sentAt },
          { role: 'assistant', text: answer.reply, sentAt: new Date().toISOString() }],
        createToken: crypto.randomUUID(), saveAttempted: false } };
    } catch (reason) { return { sent, reason, agent: recipient?.name }; } }, retry);
  }

  async function saveCurrentIdea() {
    if (busy || savingIdea.current !== null || !ideaDraft || savedIdeaId || !ideaDraft.title.trim()) return;
    const epoch = projectEpoch.current;
    savingIdea.current = epoch;
    setIdeaDraft({ ...ideaDraft, saveAttempted: true });
    setBusy(true); setProblem(undefined);
    try {
      const placement = ideaDraft.answer.suggestedPlacement;
      const placementDraft = placement && Array.isArray(placement.reviewedOrder) && placement.reviewedAnchorUpdatedAt
        && Array.isArray(placement.reviewedBoard)
        ? { columnId: placement.columnId, afterCardId: placement.afterCardId,
          reviewedOrder: placement.reviewedOrder, reviewedAnchorUpdatedAt: placement.reviewedAnchorUpdatedAt,
          reviewedBoard: placement.reviewedBoard }
        : null;
      const savedIdea = await window.studio.saveIdea({ projectId, title: ideaDraft.title.trim(),
        body: ideaDraft.body.trim(), category: ideaDraft.category, turns: ideaDraft.turns,
        createToken: ideaDraft.createToken, placementDraft });
      if (epoch !== projectEpoch.current) return;
      if (savedIdea.projectId !== projectId || savedIdea.cardId || !savedIdea.id) { setProblem({ own: 'missing' }); return; }
      setIdeaDraft((current) => current && current.createToken === ideaDraft.createToken
        ? { ...current, answer: { ...current.answer, suggestedPlacement: savedIdea.placementDraft ?? null } } : current);
      setPlacementSaveNotice(placementDraft && !savedIdea.placementDraft
        ? t.stale : '');
      setSavedIdeaId(savedIdea.id);
    } catch (reason) { if (epoch === projectEpoch.current) setProblem({ reason, during: 'idea' }); }
    finally { if (savingIdea.current === epoch) savingIdea.current = null;
      if (epoch === projectEpoch.current) setBusy(false); }
  }

  async function showSketch() {
    if (!onShowSketch || !draft || !sketch || busy || saved) return;
    const epoch = projectEpoch.current;
    setBusy(true); setProblem(undefined);
    try { await onShowSketch({ title: draft.title, body: draft.body, sketch, ...(workspaceId && { describes: true }), onSaved: () => { if (epoch === projectEpoch.current) setSaved(true); } }); }
    catch (reason) { if (epoch === projectEpoch.current) setProblem({ reason }); }
    finally { if (epoch === projectEpoch.current) setBusy(false); }
  }

  async function saveCanvas() {
    if (!onSaveCanvas || busy || saved || savingCanvas.current !== null) return;
    setProblem(undefined);
    let prepared;
    try { prepared = prepareChatCanvasNode(projectId, draftReply, draft); }
    catch (reason) { setProblem({ reason }); return; }
    const epoch = projectEpoch.current;
    savingCanvas.current = epoch;
    setBusy(true);
    try { await onSaveCanvas(prepared.title, prepared.description); if (epoch === projectEpoch.current) setSaved(true); }
    catch (reason) { if (epoch === projectEpoch.current) setProblem({ reason }); }
    finally { if (savingCanvas.current === epoch) savingCanvas.current = null; if (epoch === projectEpoch.current) setBusy(false); }
  }

  function openSource(hit: ChatSource) {
    if (hit.kind === 'idea') onOpenIdea?.(hit.sourceId);
    if (hit.kind === 'decision') onOpenNote?.(hit.sourceId);
    if (hit.kind === 'task' && hit.cardId) onOpenCard?.(hit.cardId);
    if (hit.kind === 'conversation' && hit.sessionId) onOpenSession?.(hit.sessionId);
  }

  // A feed link prepares a draft for deliberate sending. Keep any existing draft intact.
  const offered = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (!followUp) { offered.current = undefined; return; }
    const key = JSON.stringify([followRun?.cardId, followRun?.sessionId, followUp]);
    if (!active || busy || offered.current === key) return;
    offered.current = key;
    if (message) return;
    setMessage(followUp); setRunScope(followRun);
    onFollowUpUsed?.();
    messageField.current?.focus();
  }, [followUp, followRun, active, busy, message, onFollowUpUsed]);

  function suggestQuestion(question: string) {
    if (busy) return;
    setMessage(question);
    if (locked) messageField.current?.form?.querySelector<HTMLButtonElement>('.project-agent-trigger')?.click();
    else messageField.current?.focus();
  }

  /** After a restart or in another conversation the draft is still open. */
  const waitingGoal: ProjectGoal | undefined = goals.offered && !goalDraft && !goalsOpen && !draft && (!latest || latest.restored) ? goals.open.filter(goal => goal.draft).at(-1) : undefined;
  const proposedPlacement = ideaDraft?.answer.suggestedPlacement ?? null;
  const proposedAnchor = proposedPlacement ? snapshot.cards.find((card) => card.id === proposedPlacement.afterCardId
    && card.columnId === proposedPlacement.columnId && !card.archivedAt) : null;
  const proposedColumn = proposedPlacement ? snapshot.columns.find((column) => column.id === proposedPlacement.columnId && !column.autoStart) : null;
  const proposedOrderCurrent = currentIdeaPlacement(proposedPlacement, snapshot);
  const cardQuestion = !saved && draft?.kind === 'task' && !pendingSuggestion && !snapshot.team
    ? draft.questions?.find(item => !item.answer) : undefined;
  const goalQuestion = goalDraft?.proposal.parts.filter(part => !part.out && !part.cardId)
    .flatMap(part => part.questions ?? []).find(item => !item.answer);
  return <section className="project-chat" aria-label={t.chat} aria-description={snapshot.project.name}
    data-hold-reload={busy || unsent || goalDraft?.unsaved || undefined}>
    <header className="project-chat-heading">
      <h2 className="chat-sr-only">{t.privateChat}</h2>
      <div className="project-chat-heading-actions">

        {historyAvailable ? <div className="project-chat-history-controls">
          <label title={t.history}><History size={16} aria-hidden="true" /><select aria-label={t.open} value={threadId ?? ''} disabled={busy} onChange={(event) => navigateConversation(event.target.value ? { kind: 'open', id: event.target.value } : { kind: 'new' })}>
            <option value="">{t.newChat}</option>
            {threads.map((item) => <option key={item.id} value={item.id}>{item.title}</option>)}
          </select><ChevronDown size={14} aria-hidden="true" /></label>
          <button type="button" hidden={!busy && !threadId && !message && !turns.length && !draft && !ideaDraft}
            disabled={busy} onClick={() => navigateConversation({ kind: 'new' })}><Plus size={16} aria-hidden="true" />{t.newAction}</button>
          {threadId ? <button type="button" disabled={busy || Boolean(ideaDraft && !savedIdeaId)}
            title={ideaDraft && !savedIdeaId ? t.saveFirst : t.delete}
            onClick={() => { if (confirmDelete) void deleteConversation(); else setConfirmDelete(true); }}>{confirmDelete ? t.confirmDelete : <><Trash2 size={15} aria-hidden="true" /><span className="chat-sr-only">{t.delete}</span></>}</button> : null}
          {confirmDelete ? <button type="button" onClick={() => setConfirmDelete(false)}>{t.cancel}</button> : null}
        </div> : null}
        <ManagerWatchButton watch={watch} open={watchShown} controls={watchId} onToggle={() => { setWatchOpen(!watchShown); setWatchDraft(undefined); }} />
        <ProjectGoalsButton goals={goals} snapshot={snapshot} open={goalsOpen} controls={goalsId} onToggle={() => { setGoalsOpen(!goalsOpen); setGoalNote(''); }} />
        <ProjectChatInfo key={projectId + ':' + (threadId ?? '') + ':' + turns.length}
          active={active} reply={reply?.index.projectId === projectId ? reply : null}
          previous={latest?.role === 'assistant' ? latest : undefined} onOpenCard={onOpenCard} onOpenSession={onOpenSession} onOpenIdea={onOpenIdea} onOpenNote={onOpenNote} />
      </div>
      <div className="project-chat-notices">
        {pendingNavigation ? <div className="project-chat-navigation-warning" role="alert"><span>{ideaDraft && !savedIdeaId ? t.unsaved : draft && draftEdited && !saved ? t.notApplied : t.unsent}</span><button type="button" onClick={() => {
          const target = pendingNavigation; setPendingNavigation(null);
          if (target.kind === 'new') newConversation(); else void openConversation(target.id);
        }}>{t.discardSwitch}</button><button type="button" onClick={() => setPendingNavigation(null)}>{t.back}</button></div> : null}
        {historyNote ? <small className="project-chat-history-note chat-sr-only" role="status">{historyNote}</small> : null}
        {threads.length === 50 ? <small className="project-chat-history-note">{t.latest}</small> : null}
      </div>
    </header>
    {watchShown && <ManagerWatchPanel key={projectId + (watchDraft?.goal ?? '')} id={watchId} watch={watch} draft={watchDraft} onOpenCard={onOpenCard}
      agent={mayAnswer ? recipient?.name ?? offer?.agent.name : undefined} receiver={async () => (agentReady ? recipient : await offer!.take())!.key}
      onRecipientChanged={reportChatError} onOrdered={() => setWatchDraft(undefined)} onLeave={() => {
        if (watchDraft && !message) setMessage(watchDraft.goal);
        setWatchDraft(undefined); setWatchOpen(false); messageField.current?.focus();
      }} />}
    {goals.offered && goalsOpen && <ProjectGoalsPanel id={goalsId} snapshot={snapshot} goals={goals} disabled={busy} onOpenCard={onOpenCard}
      onWrite={() => { setGoalsOpen(false); suggestQuestion(message || `${goalPhrase('Mein Ziel:')} `); }}
      typing={Boolean(message.trim())} onAsk={canDiscuss && !message.trim() ? goal => { setGoalsOpen(false); void ask(goalPhrase('Was fehlt noch für das Ziel „{0}“?', goal.title), goal.id); } : undefined}
      onDraft={goal => { showGoal({ goalId: goal.id, proposal: goal.draft! }); setGoalsOpen(false); }} />}
    <div className="project-chat-layout">
      <div className="project-chat-main">
        <div className="project-chat-feed" ref={transcript}>
        <div className={`project-chat-transcript${turns.length ? '' : ' is-empty'}`} aria-live="polite">
          {turns.length ? turns.map((turn, index) => <Fragment key={index}><ManagerNews watch={watch} turn={index} label={t.projectAgent} onOpenCard={onOpenCard} /><article
            className={turn.role === 'user' ? 'project-chat-turn user' : 'project-chat-turn assistant'}
            aria-label={turn.role === 'user' ? t.you : t.projectAgent}>
            <ChatStamp role={turn.role === 'user' ? 'user' : 'manager'} name={turn.role === 'user' ? t.you : t.projectAgent}
              extra={turn.role === 'assistant' && recipient && turn.recipientKey === recipient.key && <bdi>{recipient.name}</bdi>}
              at={turn.sentAt} before={turns[index - 1]?.sentAt} />
            <p>{turn.role === 'assistant' ? <ModelAnswerText text={turn.text} /> : turn.text}</p>
            {turn.role === 'assistant' && basisNote(turn, t) && <small className="project-chat-basis">{basisNote(turn, t)}</small>}
            {turn.role === 'assistant' && sourceCount(turn) ? <details className="project-chat-turn-sources"><summary>{sourceCount(turn)} {sourceCount(turn) === 1 ? t.source : t.sources} <span className="chat-sr-only">{t.forAnswer}</span></summary><ul>{turn.overview?.map(id => <li key={id}>{overviewName[id]}</li>)}{turn.sources?.map((hit) => <li key={`${hit.kind}:${hit.sourceId}`}>
              {(hit.kind === 'task' && hit.cardId && onOpenCard) || (hit.kind === 'conversation' && hit.sessionId && onOpenSession) || (hit.kind === 'idea' && onOpenIdea) || (hit.kind === 'decision' && onOpenNote)
                ? <button type="button" onClick={() => openSource(hit)}>{kindName[hit.kind]} · {hit.title}<ArrowUpRight size={13} aria-hidden="true" /></button>
                : <span>{kindName[hit.kind]} · {hit.title}</span>}
              <code title={t.sourceId}>{hit.sourceId}</code>
            </li>)}</ul>{turn.indexedAt || turn.restored ? <small>{turn.indexedAt ? `${t.sourcesFrom} ${new Date(turn.indexedAt).toLocaleString(locale)} · ` : ''}{turn.restored ? t.restored : t.atReply}</small> : null}</details> : null}
            {turn === latest && turn.role === 'assistant' && turn.organize && planningScope !== undefined && !(fromIdeas && snapshot.team) && <div className="project-chat-organize">
              {planningScope ? <ProjectPlanningButton organize scope={fromIdeas ? { projectId, source: 'ideas' } : planningScope} chatGoal={turn.organize} chosen={turn.organizeIds ?? (fromIdeas ? 'all' : undefined)}
                className="secondary-button small" disabled={busy} onApplied={onPlanApplied} />
                : <small role="status">{t.organizeOffline}</small>}
            </div>}
            {turn.role === 'assistant' && turn.decisions?.length ? <DecisionDrafts projectId={projectId} ids={turn.decisions} onOpenCard={onOpenCard} /> : null}
            {turn.role === 'assistant' && turn.rules?.length ? <RuleSuggestions projectId={projectId} ids={turn.rules} /> : null}
          </article></Fragment>) : !outgoing && !ideaDraft && !draft && !goalDraft && !watch.count ? <div className="project-chat-empty">
            <h3>{phrase('Frag deinen Manager')}</h3>
            <p><LockKeyhole size={13} aria-hidden="true" />{t.privateHint}</p>
            <div className="project-chat-prompts" aria-label={t.examples}>
              {managerExamples.map(example => <button key={example} type="button" disabled={busy || !!message.trim() || offer === undefined && !agentReady}
                onClick={() => canDiscuss ? void ask(phrase(example)) : suggestQuestion(phrase(example))}>{phrase(example)}</button>)}
              {goals.offered && <button type="button" disabled={busy || !!message.trim() || offer === undefined && !agentReady} onClick={() => suggestQuestion(`${goalPhrase('Mein Ziel:')} `)}>{goalPhrase('Ein Ziel in Karten aufteilen')}</button>}
            </div>
            {!runScope && !snapshot.team && <ProjectPlanningButton scope={{ projectId }} disabled={busy} onApplied={onPlanApplied} />}
          </div> : null}
          <ManagerNews watch={watch} turn={turns.length} label={t.projectAgent} onOpenCard={onOpenCard} />
        </div>
        {!runScope && !queueRequest && !goalDraft && !goalNote && !draft?.split && <ConversationPlanButton scope={{ projectId }} disabled={busy}
          goal={ideaDraft ? [ideaDraft.title, ideaDraft.body].join('\n\n') : !turns.length ? '' : message.trim() ||
            (latest?.role === 'assistant' && !latest.restored && !latest.organize && !draft?.change && latest.basis !== 'talk' && !latest.sources?.some(row => row.sessionId)
              ? [turns.at(-2)?.text, latest.text].join('\n\n') : '')} />}
        {goalNote && <p className="project-chat-goal-open"><span role="status">{goalNote}</span>
          <NextPlannedCard snapshot={snapshot} ids={newCards} onOpenCard={onOpenCard} />
          <button type="button" className="text-button" onClick={() => { setGoalsOpen(true); setGoalNote(''); }}>{goalPhrase('Ziel ansehen')}</button></p>}
        {waitingGoal && <p className="project-chat-goal-open"><span>{goalPhrase('Der Entwurf für „{0}“ ist noch offen.', waitingGoal.draft!.title)}</span>
          <button type="button" className="text-button" disabled={busy} onClick={() => showGoal({ goalId: waitingGoal.id, proposal: waitingGoal.draft! })}>{goalPhrase('Ansehen')}</button></p>}
        {(draft || ideaDraft || goalDraft) && <aside className="project-chat-preview" aria-label={t.evidence}>
        {ideaDraft ? <div className="project-chat-idea-draft" aria-label={t.ideaPreview}>
          <div className="project-chat-draft-head"><h3>{t.ideaPreview}</h3><span>{savedIdeaId ? t.saved : t.draft}</span></div>
          <article className="project-chat-turn user" aria-label={t.you}>
            <ChatStamp role="user" name={t.you} at={ideaDraft.turns[0]?.sentAt} /><p dir="auto">{ideaDraft.turns[0]?.text}</p></article>
          <ChatStamp role="agent" name={t.workflowReply} at={ideaDraft.turns[1]?.sentAt} before={ideaDraft.turns[0]?.sentAt} />
          <p role="status"><ModelAnswerText text={ideaDraft.answer.reply} /></p>
          {proposedPlacement ? <p className="project-chat-idea-placement">{proposedAnchor && proposedColumn && proposedOrderCurrent
            ? t.placement.replace(/\{(card|column)\}/g, (_, key) => key === 'card' ? proposedAnchor.title : proposedColumn.name)
            : t.placementOld}</p> : null}
          {placementSaveNotice ? <p className="project-chat-idea-placement" role="status">{placementSaveNotice}</p> : null}
          <small>{t.ideaDisclosure}</small>
          <label>{t.title}<input value={ideaDraft.title} maxLength={160} disabled={busy || Boolean(savedIdeaId) || ideaDraft.saveAttempted} onChange={(event) => setIdeaDraft({ ...ideaDraft, title: event.target.value })} /></label>
          <label>{t.note}<textarea value={ideaDraft.body} maxLength={8_000} rows={5} disabled={busy || Boolean(savedIdeaId) || ideaDraft.saveAttempted} onChange={(event) => setIdeaDraft({ ...ideaDraft, body: event.target.value })} /></label>
          <label>{t.category}<select value={ideaDraft.category} disabled={busy || Boolean(savedIdeaId) || ideaDraft.saveAttempted} onChange={(event) => setIdeaDraft({ ...ideaDraft, category: event.target.value as IdeaCategory })}>
            {(Object.keys(ideaCategories) as IdeaCategory[]).map((value) => <option key={value} value={value}>{ideaCategories[value]}</option>)}</select></label>
          <small>{t.categoryHint}</small>
          {savedIdeaId ? <><p role="status">{t.noteSaved}</p>
            {onOpenIdea ? <><button type="button" className="text-button" onClick={() => {
              if (proposedAnchor && proposedColumn && proposedPlacement && proposedOrderCurrent) onOpenIdea(savedIdeaId, proposedPlacement);
              else onOpenIdea(savedIdeaId);
            }}>{t.openIdea} <ArrowUpRight size={14} aria-hidden="true" /></button><small>{t.reviewSimilar}</small></> : null}</>
            : <div className="project-chat-idea-actions"><button type="button" className="secondary-button" disabled={busy || !ideaDraft.title.trim()} onClick={() => void saveCurrentIdea()}>{ideaDraft.saveAttempted ? t.checkSave : t.saveInbox}</button>
              <button type="button" className="text-button" disabled={busy || ideaDraft.saveAttempted} onClick={() => { setIdeaDraft(null); setProblem(undefined); }}>{t.discardDraft}</button></div>}
        </div> : null}
        {draft ? <DraftReview title={draft.title} question={cardQuestion}><div className="project-chat-draft">
          <div className="project-chat-draft-head"><h3>{draft.split ? splitHeading(language) : draft.kind === 'task' ? t.cardProposal : draft.kind === 'change' ? cardChangeText.text(language, 'Änderung an einer Karte') : t.canvas}</h3><span>{(draft.change || draft.split) && saved ? t.saved : t.draft}</span></div>
          {pendingSuggestion ? <div className="project-chat-new-proposal" role="status"><p>{t.proposal} <strong>{pendingSuggestion.draft.title}</strong>{t.retained}</p><div><button type="button" className="text-button" onClick={() => openProposal(pendingSuggestion)}>{t.accept}</button><button type="button" className="text-button" onClick={() => setPendingSuggestion(null)}>{t.discard}</button></div></div> : null}
          {draft.split ? <ChatCardSplit key={origin.number} draft={draft} split={draft.split} snapshot={snapshot} disabled={busy}
            onEdit={next => { setDraft(next); setDraftEdited(true); }} onSaved={setSaved} onDiscard={() => { setDraft(null); setDraftEdited(false); }}
            onChanged={onPlanApplied} onOpenCard={onOpenCard} /> : draft.change ? <ChatCardChange key={origin.number} draft={draft} change={draft.change} request={origin.request} snapshot={snapshot} disabled={busy}
            onEdit={next => { setDraft(next); setDraftEdited(true); }} onSaved={setSaved} onDiscard={() => { setDraft(null); setDraftEdited(false); }}
            onChanged={onPlanApplied} onOpenCard={onOpenCard} /> : <>
          {sketch ? <>
            <p className="project-chat-canvas-note">{workspaceId ? <SketchTeamNote describes /> : t.sketchHint}</p>
            <div className="project-chat-idea-actions"><button type="button" className="secondary-button" disabled={busy || saved || !draft.title.trim()} onClick={() => void showSketch()}>{saved ? t.savedBoard : workspaceId ? onTeam('Auf dem Team-Whiteboard ansehen') : t.showSketch}</button>
              {onSaveCanvas && !saved && <button type="button" className="text-button" disabled={busy} onClick={() => { setDraft({ ...draft, sketch: undefined }); setDraftEdited(true); }}>{t.oneNote}</button>}</div>
          </> : <p>{t.editHint}</p>}
          {draftReply?.sources.length ? <p className="project-chat-draft-origin">{t.from} {draftReply.sources.map((source) => `${kindName[source.kind]} · ${source.title}`).join(', ')}</p> : null}
          <label>{t.title}<input value={draft.title} disabled={busy} maxLength={draft.kind === 'canvas' ? 120 : 160}
            onChange={(event) => { setDraft({ ...draft, title: event.target.value }); setDraftEdited(true); setSaved(false); }} /></label>
          <label>{t.description}<textarea rows={sketch ? 2 : 5} maxLength={8_000} disabled={busy} value={draft.body}
            onChange={(event) => { setDraft({ ...draft, body: event.target.value }); setDraftEdited(true); setSaved(false); }} /></label>
          {sketch ? <><h4>{sketch.boxes.length} {t.sketchBoxes}</h4>
            <SketchBoxes {...sketch} /></>
          : <label>{t.steps}<textarea rows={4} disabled={busy} value={draft.steps.join('\n')}
            onChange={(event) => { setDraft({ ...draft, steps: event.target.value.split('\n').slice(0, Math.max(8, draft.steps.length)) }); setDraftEdited(true); setSaved(false); }} /></label>}
          {draft.kind === 'task' && draft.questions?.map((question, place) => <QuestionChoice key={question.text} question={question} disabled={busy || saved}
            onAnswer={answer => { setDraft({ ...draft, questions: draft.questions!.map((item, index) => index === place ? { ...item, answer } : item) }); setDraftEdited(true); }} />)}
          {draft.kind === 'task' && onSaveTask ? <button type="button" className="secondary-button" disabled={busy || saved || !draft.title.trim() || !draft.body.trim()} onClick={() => void saveTask()}>{saved ? t.cardCreated : t.createCard}</button> : null}
          {draft.kind === 'canvas' && workspaceId && onSharedDraft && !sketch ? <>
            <p className="project-chat-canvas-note">{t.reviewWhiteboard}</p>
            {canvasProblem ? <p className="project-chat-canvas-problem" role="status">{canvasProblem}</p> : null}
            <button type="button" className="secondary-button" disabled={busy || saved || Boolean(canvasProblem)}
              onClick={() => setReviewScope(workspaceId)}>{saved ? t.shared : t.checkWhiteboard}</button>
            {active && reviewScope === workspaceId && !canvasProblem && <HostedDraftPreview workspaceId={workspaceId}
              projectId={projectId} title={draft.title} body={[draft.body, ...draft.steps.filter(step => step.trim()).map(step => '- ' + step)].join('\n')}
              onDismiss={() => setReviewScope(null)}
              onShared={id => { setSaved(true); setReviewScope(null); onSharedDraft(id); }} />}
          </> : draft.kind === 'canvas' && onSaveCanvas && !sketch ? <>
            <p className="project-chat-canvas-note">{t.whiteboardHint}</p>
            {canvasProblem ? <p className="project-chat-canvas-problem" role="status">{canvasProblem}</p> : null}
            <button type="button" className="secondary-button" disabled={busy || saved || Boolean(canvasProblem)} onClick={() => void saveCanvas()}>{saved ? t.savedBoard : t.saveBoard}</button>
          </> : null}
          </>}
        </div></DraftReview> : null}
        {goalDraft && <DraftReview title={goalDraft.proposal.title} question={goalQuestion}>
          <GoalDraft snapshot={snapshot} goal={goals.goals.find(goal => goal.id === goalDraft.goalId)} proposal={goalDraft.proposal} disabled={busy} onOpenCard={onOpenCard}
            onEdit={proposal => { setGoalDraft({ ...goalDraft, proposal, unsaved: true }); setProblem(undefined); }} onCreate={hold => void createGoal(hold)} onDiscard={() => void discardGoal()} />
        </DraftReview>}
        </aside>}
        {outgoing && <div className="project-chat-transcript project-chat-outgoing">
          <article className="project-chat-turn user" aria-label={t.you}>
            <ChatStamp role="user" name={t.you} at={outgoing.sentAt} before={turns.at(-1)?.sentAt} /><p dir="auto">{outgoing.text}</p></article>
          <QuestionStatus error={outgoing.failure && chatProblemText(outgoing.failure, language)}
            disabled={busy || !canDiscuss || outgoing.recipientKey !== recipient?.key}
            onRetry={() => outgoing.idea ? void discussCurrentIdea(outgoing) : void ask(outgoing.text, outgoing.about, outgoing)} />
        </div>}
        </div>
        {problem && <p className="inline-error" role="alert">{chatProblemText(problem, language)}</p>}
        <form className={locked ? 'project-chat-compose is-locked' : 'project-chat-compose'} onSubmit={event => { event.preventDefault(); void ask(); }}>
          {showPrompts && planningScope &&
            <ManagerPrompts key={JSON.stringify([projectId, threadId, planningScope.team?.workspaceId, planningScope.team?.expectedMemberId])}
              mode={snapshot.team ? 'host' : undefined} scope={planningScope} project={snapshot.project.name} choice={promptChoice}
              hasCards={snapshot.cards.some(row => !row.archivedAt && !row.completedAt)} partial={snapshot.cards.length > 300}
              disabled={busy || (!!snapshot.team && !canDiscuss)} text={message} onDraft={suggestQuestion} onPlanApplied={onPlanApplied} />}
          {runScope && <button className="project-chat-card-reference" type="button" disabled={busy}
            onClick={() => setRunScope(undefined)} title={scopedCard?.title}>{feedCopy(language)('runContext')} · #{runScope.sessionId.slice(0, 8)} ×</button>}
          {followUp && <button className="project-chat-card-reference" type="button"
            disabled={busy || separateDraft || followUp.length + message.length + 2 > 4_000} onClick={() => {
              suggestQuestion(message ? followUp + '\n\n' + message : followUp); setRunScope(followRun); onFollowUpUsed?.();
            }}>{feedCopy(language)(separateDraft ? 'previousDraft' : 'quote')}{followRun && ' · #' + followRun.sessionId.slice(0, 8)}</button>}
          {!runScope && card && focusCard && <button className="project-chat-card-reference" type="button"
            disabled={busy || cardIntro.length + message.length > 4_000} onClick={() => {
              suggestQuestion(cardIntro + message); setUsedFocus(focusCard.token);
            }}>{t.reference} {card.title}</button>}
          {active && (scopedCard || (!runScope && card)) && !snapshot.team && <CardCaptureCompare projectId={projectId} card={scopedCard || card!} language={language} />}
          {(recipient || offer) && !queueRequest && <div className="project-chat-destination">
            <small className="project-chat-muted">{t.recipient} · {agentSetup(recipient ?? { name: offer!.agent.name, kind: offer!.agent.kind, model: offer!.agent.model, effort: null }, language)}</small>
            {recipient && checkRecipient && <div role="alert">{t.checkRecipient}{' '}
              <button type="button" className="text-button" disabled={busy} onClick={() => {
                bindDraft(recipient.key); approveHistory(recipient.key); setProblem(undefined); messageField.current?.focus();
              }}>{t.confirmRecipient}</button>
            </div>}
          </div>}
          <div className="project-chat-input">
            <label htmlFor="project-chat-message" className="chat-sr-only">{t.question}</label>
            <textarea ref={messageField} id="project-chat-message" rows={1} maxLength={4_000}
              disabled={locked || busy && !sending.current} hidden={locked && !message} value={message}
              onChange={event => setMessage(event.target.value)} onKeyDown={event => {
                if (!sendsMessage(event)) return;
                event.preventDefault();
                // A key that is still held down from the list of prompts sends nothing.
                if (!event.repeat) event.currentTarget.form?.requestSubmit();
              }} placeholder={!agentReady && queueOnly ? t.queue : t.privatePlaceholder} />
            <div className="project-chat-tools">
              <IdeaAgentSetup key={recipientEpoch} agents={snapshot.agents} onReadyChange={setAgentReady} onOpenAgents={onOpenAgents} onRecipient={showRecipient} onOffer={setOffer}
                onConfigured={() => { setQueueOnly(false); messageField.current?.focus(); }}
                disabled={busy} context="project" active={active} />
              {!runScope && onQueueCommand && !agentReady && offer === null && <button type="button" className="project-chat-queue" title={t.queue}
                aria-label={t.queue} aria-pressed={queueOnly} disabled={busy}
                onClick={() => { setQueueOnly(!queueOnly); if (!queueOnly) requestAnimationFrame(() => messageField.current?.focus()); }}>
                <Clock3 size={16} aria-hidden="true" />
              </button>}
              <div className="project-chat-compose-actions" hidden={locked}>
                {agentReady && !runScope && !queueRequest && <button type="button" className="chat-discuss" disabled={busy || !canDiscuss || !message.trim()}
                  onClick={() => void discussCurrentIdea()}><Lightbulb size={15} aria-hidden="true" />{t.discuss}</button>}
                <button type="submit" data-dictation-send={queueRequest || watchHours !== null ? undefined : 'private'} data-dictation-field="project-chat-message" className="chat-send" title={queueRequest ? t.queue : withShortcut('send', t.shortcut, language) || t.ask}
                  aria-label={queueRequest ? t.queue : t.ask} aria-keyshortcuts={ariaShortcut('send')}
                  disabled={busy || !message.trim() || (!canDiscuss && !queueRequest && watchHours === null)}>
                  <ArrowUp size={16} strokeWidth={2.2} aria-hidden="true" />
                </button>
              </div>
            </div>
          </div>
          {queueRequest && <small className="project-chat-muted">{t.queue}</small>}
          {watchHours !== null && !busy && <small className="project-chat-muted project-chat-watch-hint" role="status">{watchPhrase('Daraus wird ein Auftrag. Du bestätigst ihn gleich.')}{' '}
            <button type="button" className="text-button" disabled={!canDiscuss} onClick={() => void ask(message.trim())}>{watchPhrase('Als normale Nachricht senden')}</button></small>}
        </form>
      </div>
    </div>
  </section>;
}
