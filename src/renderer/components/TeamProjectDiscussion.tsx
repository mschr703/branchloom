import { useUiLanguage } from '../ui-language';
import { withShortcut } from '../shortcut-language';
import { isShortcut } from '../shortcuts';
import { TeamTyping, useTypingSignals, type TypingSnapshot } from './TeamTyping';
import { isAdviceProgram } from '../../shared/advice';
import { visibleActivity } from '../../shared/team-typing';
import { endedWithoutAnswer } from '../../shared/team-manager-failures';
import { teamManagerText } from './team-manager-language';
import { teamPeopleText } from './team-people-language';
import { languageLocale } from '../language';
import { Fragment, useCallback, useEffect, useLayoutEffect, useRef, useState, type FormEvent } from 'react';
import { ArrowDown, Bell, BellOff, Bot, Hash, LockKeyhole, MessageSquare, MessageSquarePlus, RefreshCw, Send, Settings2, UsersRound } from 'lucide-react';
import type { TeamManagerSettings } from '../../main/team-manager-settings';
import { Portrait } from './TeamProfile';
import { useChatPortraits } from './use-chat-portraits';
import { AgentSetupLine } from './AgentSetup';
import { TeamManagerDialog, teamManagerSetup } from './TeamManagerSettingsPanel';
import { ManagerNavigation, managerEntry, type ManagerNavigate } from './ManagerNavigation';
import { TEAM_MESSAGE_LIMIT } from '../../shared/team-message';
import { isManagerQuestion, markedForOwner, type TeamDiscussionCatalog, type TeamProjectMessage } from '../../shared/team-project-discussion';
import { ManagerQuestions, type QuestionFocus } from './ManagerQuestions';
import { managerDescriptionsText } from './manager-descriptions-language';
import { MessageText, ProtectedReply } from './ProtectedReply';
import { questionLabel } from './manager-question-language';
import type { TeamManagerReply } from '../../main/team-manager-replies';
import { TEAM_WHITEBOARD_AI_MESSAGE_PREFIX } from '../../shared/team-whiteboard-ai';
import { TeamCardRunUpdates } from './TeamCardRunUpdates';
import { TeamManagerReplyItem } from './TeamManagerReplyItem';
import { TeamReplySketch } from './TeamReplySketch';
import { TeamManagerReason } from './TeamManagerReason';
import { TeamCardChange } from './TeamCardChange';
import { useTeamCardChanges } from './use-team-card-changes';
import { shownFailure } from '../phrase-book';
import { isTransportOutage } from '../failure-text';
import { OfflineHelp } from './OfflineHelp';
import { managerReplyLabel } from './manager-reply-language';
import type { DeputyAssignment } from '../../shared/team-manager-deputy';
import { DeputyIdentity } from './TeamManagerDeputy';
import { TeamCoordinationPanel } from './TeamCoordinationPanel';
import { mentionsBoard } from './chat-board-context';
import { TeamChatPlanningDraft, type PlanningSource } from './TeamChatPlanningDraft';
import { ProjectPlanningButton } from './ProjectPlanning';
import { planningText } from './team-chat-planning-language';
import type { CollaborativeTeamBoard } from '../../main/team-remote-client';
import type { DeviceManagerSettings } from '../../shared/device-manager';
import { liveSupplement } from '../../shared/team-run-supplement';
import { DirectRunSupplement } from './DirectRunSupplement';
import './team-project-discussion.css';

const MAX_BODY = TEAM_MESSAGE_LIMIT;
const PICKER_PAGE = 50;
const pickerLabels = {
  de: { more: 'Weitere Karten anzeigen', partial: 'Die Suche umfasst nur einen Teil der Karten.' },
  en: { more: 'Show more cards', partial: 'Search covers only some cards.' },
  fr: { more: 'Afficher plus de cartes', partial: 'La recherche ne couvre qu’une partie des cartes.' },
  'zh-CN': { more: '显示更多卡片', partial: '仅搜索部分卡片。' },
  ru: { more: 'Показать ещё', partial: 'Поиск охватывает только часть карточек.' },
};
const topicLabels = {
  de: { start: 'Gespräch zu Karte starten', choose: 'Karte auswählen', search: 'Karte suchen', none: 'Keine passende Karte', draft: 'Entwurf' },
  en: { start: 'Start a card conversation', choose: 'Choose a card', search: 'Search cards', none: 'No matching cards', draft: 'Draft' },
  fr: { start: 'Discuter d’une carte', choose: 'Choisir une carte', search: 'Rechercher une carte', none: 'Aucune carte trouvée', draft: 'Brouillon' },
  'zh-CN': { start: '发起卡片对话', choose: '选择卡片', search: '搜索卡片', none: '没有匹配的卡片', draft: '草稿' },
  ru: { start: 'Начать обсуждение карточки', choose: 'Выбрать карточку', search: 'Найти карточку', none: 'Нет подходящих карточек', draft: 'Черновик' },
};
const ownerMention = '@Manager ';
const errorText = (reason: unknown): string => reason instanceof Error ? reason.message : String(reason);

function initials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  return words.length > 1 ? `${words[0]![0]}${words.at(-1)![0]}`.toLocaleUpperCase() : (words[0] ?? '?').slice(0, 2).toLocaleUpperCase();
}

export type ManagerDraft = { source: TeamProjectMessage; memberId: string; workspaceId: string; answer: string;
  sender: import('./DeviceTeamManager').ReplySource };
type PendingSend = { mutationId: string; body: string; topicCardId: string | null };
export type TeamTopicFocus = {
  cardId: string | null; token: number; runId?: string | null; intent?: 'revise' | 'why'; draft?: string;
};

/** A human conversation in one authenticated team project. AI Project Chat is separate. */
type DiscussionProps = {
  workspaceId: string; projectId: string; memberId: string; canPost: boolean; canPropose?: boolean; canAskManager?: boolean; localOwner?: boolean; active: boolean;
  /** Same right as opening an approved description. */ canUseDescriptions?: boolean;
  topicCards?: Array<{ id: string; title: string }>;
  onDeviceManager?: () => void;
  onManagerNavigate?: ManagerNavigate;
  onOpenCard?: (id: string) => void;
  canDecide?: boolean;
  canPlanProject?: boolean;
  onPlanApplied?: () => unknown;
  handoffs?: boolean;
  deviceDeputy?: DeputyAssignment;
  deviceDeputyRevision?: number;
  onQuestionWork?: (held: boolean) => void;
  onDraftWork?: (held: boolean) => void;
  onBoardDiscussion?: () => void;
  onDiscussCard?: (cardId: string) => void;
  onClarify?: (selection: import('../../shared/manager-agent-question').AgentQuestionSelection) => void;
  revealAgentQuestion?: import('../../shared/manager-agent-question').AgentQuestionRef;
  onRevealed?: () => void;
  deviceManagerName?: string;
  onDiscussMessage?: (message: TeamProjectMessage, mayProtect: boolean) => void;
  managerDraft?: ManagerDraft | null;
  onDraftHandled?: (result: 'ready' | 'retry' | 'denied') => void;
  focusTopic?: TeamTopicFocus | null;
  focusBoard?: CollaborativeTeamBoard;
  checkingDevice?: boolean;
  runSettings?: DeviceManagerSettings;
};

export function TeamProjectDiscussion(props: DiscussionProps) {
  return <MemberDiscussion key={JSON.stringify([props.workspaceId, props.projectId, props.memberId])} {...props} />;
}

function withoutManager(snapshot?: TypingSnapshot) {
  return snapshot?.activity.manager ? { ...snapshot, activity: { ...snapshot.activity, manager: false } } : snapshot;
}

const accountDenied = (reason: unknown) =>
  /Team access was revoked|Team action is not permitted|Team account changed/.test(errorText(reason));
/** The team server did not answer, so nothing was refused. */
const unanswered = (reason: unknown) => isTransportOutage(errorText(reason)) || /Coordinator request failed \(HTTP 5\d\d\)\.$/.test(errorText(reason));

function MemberDiscussion({ workspaceId, projectId, memberId, canPost, canPropose = false, canAskManager = false, canUseDescriptions = false, localOwner = canAskManager, active, topicCards: boardCards = [], focusTopic, onDeviceManager, deviceManagerName,
  focusBoard, checkingDevice, runSettings, canPlanProject, onPlanApplied,
  onDiscussMessage, onDiscussCard, onClarify, managerDraft, onDraftHandled, deviceDeputy, deviceDeputyRevision,
  onManagerNavigate, onOpenCard, canDecide, handoffs, onQuestionWork, onDraftWork, onBoardDiscussion, revealAgentQuestion, onRevealed }: DiscussionProps) {
  const language = useUiLanguage();
  const t = teamPeopleText[language];
  const describe = managerDescriptionsText.useText();
  const answerText = managerReplyLabel(language);
  const entryText = managerEntry[language];
  const q = questionLabel(language);
  const plan = planningText(language);
  const [supportsQuestions, setSupportsQuestions] = useState(false);
  const [questionFocus, setQuestionFocus] = useState<QuestionFocus>();
  const [protects, setProtects] = useState(false);
  const [protectedDraft, setProtectedDraft] = useState<{ source: TeamProjectMessage; prepared: string }>();
  const [messages, setMessages] = useState<TeamProjectMessage[]>([]);
  const [topicIds, setTopicIds] = useState<string[]>([]);
  const [catalog, setCatalog] = useState<TeamDiscussionCatalog>();
  const catalogVersion = useRef<string | undefined>(undefined);
  const topicCards = catalog?.cards ?? boardCards;
  const [pickerLimit, setPickerLimit] = useState(PICKER_PAGE);
  const [cardSearch, setCardSearch] = useState<string | null>(null);
  const searchTrigger = useRef<HTMLElement | null>(null);
  const [managerReplies, setManagerReplies] = useState<TeamManagerReply[]>([]);
  const cardChanges = useTeamCardChanges({ workspaceId, projectId, expectedMemberId: memberId }, active && managerReplies.some(reply => reply.change));
  const [planningSource, setPlanningSource] = useState<PlanningSource | null>(null);
  const [managerSelected, setManagerSelected] = useState<TeamProjectMessage | null>(null);
  const [managerQuestion, setManagerQuestion] = useState('Welche nächsten Schritte würdest du vorschlagen?');
  const [managerBusy, setManagerBusy] = useState(false);
  const [managerError, setManagerError] = useState('');
  const [useDescriptions, setUseDescriptions] = useState(true);
  const [mutedTopics, setMutedTopics] = useState<Array<string | null>>([]);
  const [body, setBody] = useState('');
  const [topicCardId, setTopicCardId] = useState<string | null>(focusTopic?.cardId ?? null);
  const [pending, setPending] = useState<PendingSend | null>(null);
  const [discardConfirm, setDiscardConfirm] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [muteBusy, setMuteBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [readError, setReadError] = useState('');
  const refused = Boolean(readError) && !unanswered(readError);
  const portraits = useChatPortraits(active && !readError && !loading, workspaceId, projectId, memberId, messages);
  const [manager, setManager] = useState<TeamManagerSettings | null>(null);
  const [managerUnavailable, setManagerUnavailable] = useState<'denied' | 'offline' | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [managerReload, setManagerReload] = useState(0);
  const generation = useRef(0);
  const [lastRead, setLastRead] = useState(-1);
  const fetchSequence = useRef(0);
  const managerSettledAt = useRef(0);
  const pendingRef = useRef<PendingSend | null>(null);
  const submittedDraft = useRef<string | null>(null);
  const managerAttempt = useRef<{ sourceMessageId: string; topicCardId: string | null;
    question: string; mutationId: string; expectedManagerId: string; expectedManagerRevision: number;
    describes: boolean } | null>(null);
  const drafts = useRef(new Map<string, string>());
  const bodyRef = useRef(body);
  bodyRef.current = body;
  const listRef = useRef<HTMLOListElement>(null);
  const nearBottom = useRef(true);
  const [readingEarlier, setReadingEarlier] = useState(false);
  const appliedFocus = useRef(focusTopic);
  const handled = useRef<number | undefined>(undefined);
  const [incoming, setIncoming] = useState<{ cardId: string | null; text: string }>();
  const [direct, setDirect] = useState<{ cardId: string; runId: string; revision: number; token: number; text: string }>();
  const [supplementEditing, setSupplementEditing] = useState(false);
  const polling = useRef(false);
  // Keep the scoped editor mounted across a settings outage. It hides the draft and
  // checks the exact source again before unlocking, even after an uncertain POST.
  const managerRole = Boolean(canAskManager || (deviceDeputy?.active && deviceDeputyRevision &&
    deviceDeputy.deputyId === memberId && deviceDeputy.expiresAt > Date.now()));
  const keepQuestion = Boolean(active && supportsQuestions && canPost && !accountDenied(readError) &&
    (!manager || manager.repliesSupported === false) && managerRole &&
    typeof window.studio.listTeamManagerQuestions === 'function' && typeof window.studio.answerTeamManagerQuestion === 'function');
  const mayAnswer = keepQuestion && manager?.repliesSupported === false;
  const answering = keepQuestion && !!(questionFocus || protectedDraft);
  const [activity, setActivity] = useState<TypingSnapshot>();
  const showActivity = active && !loading && !readError && activity && activity.topic === topicCardId ? activity : undefined;
  const typing = useTypingSignals({ workspaceId, projectId, memberId, topicCardId },
    !!showActivity && canPost && !answering && !busy && !pending && !managerDraft);
  useLayoutEffect(() => { setQuestionFocus(undefined); setProtectedDraft(undefined); }, [keepQuestion, deviceDeputy?.id, deviceDeputyRevision]);
  function checkQuestionAccess(reason: unknown, affected?: QuestionFocus) {
    if (!accountDenied(reason)) return;
    if (protectedDraft || affected?.usesDescriptions) setError(describe('Deine Rechte in diesem Projekt haben sich geändert. Der geschützte Entwurf wurde geschlossen.'));
    setProtectedDraft(undefined);
    setQuestionFocus(current => !affected || current === affected ? undefined : current);
  }

  useLayoutEffect(() => {
    if (!focusTopic || (canPost && pendingRef.current) || managerBusy || answering ||
      (appliedFocus.current?.token === focusTopic.token && appliedFocus.current.cardId === focusTopic.cardId)) return;
    appliedFocus.current = focusTopic;
    if (focusTopic.cardId === topicCardId) return;
    setNotice(''); setError(''); nearBottom.current = true;
    drafts.current.set(topicCardId ?? '', body);
    setBody(drafts.current.get(focusTopic.cardId ?? '') ?? '');
    setManagerSelected(null);
    setPlanningSource(null);
    setTopicCardId(focusTopic.cardId);
  }, [focusTopic?.token, focusTopic?.cardId, pending, managerBusy, canPost, answering]);

  useLayoutEffect(() => {
    setManager(null); setManagerUnavailable(null); setSettingsOpen(false);
    if (!active) return;
    let alive = true;
    let sequence = 0;
    const loadManager = async () => {
      const current = ++sequence;
      try {
        const settings = await window.studio.teamManagerSettings(workspaceId, memberId);
        if (!alive || current !== sequence) return;
        if (settings.workspaceId !== workspaceId) throw new Error('Team account changed.');
        setManager(settings); setManagerUnavailable(null);
      } catch (reason) {
        if (!alive || current !== sequence) return;
        checkQuestionAccess(reason);
        setManager(null); setManagerUnavailable(accountDenied(reason) ? 'denied' : 'offline');
      }
    };
    void loadManager();
    const timer = setInterval(() => { if (!document.hidden) void loadManager(); }, 10_000);
    const onChanged = (event: Event) => {
      if ((event as CustomEvent<{ workspaceId?: string }>).detail?.workspaceId === workspaceId) {
        setManager(null);
        void loadManager();
      }
    };
    const onVisible = () => { if (!document.hidden) void loadManager(); };
    window.addEventListener('branchloom:team-manager-settings-changed', onChanged);
    document.addEventListener('visibilitychange', onVisible);
    return () => { alive = false; clearInterval(timer);
      window.removeEventListener('branchloom:team-manager-settings-changed', onChanged);
      document.removeEventListener('visibilitychange', onVisible); };
  }, [workspaceId, memberId, active, canAskManager, managerReload]);

  const managerHostDisabled = manager?.repliesSupported === false || (!localOwner && manager?.repliesSupported !== true);
  const canConfigure = canAskManager && localOwner && !managerHostDisabled;
  const mayOrder = canPlanProject && active && !readError && typeof window.studio?.projectPlanning === 'function';
  const projectPlanning = mayOrder && !topicCardId;
  const managerDisabled = manager?.agentEnabled === false || (manager?.agentKind && !isAdviceProgram(manager.agentKind));
  const mayAskManager = Boolean(manager?.agentId && manager.agentName && !managerDisabled && !managerHostDisabled &&
    !readError && (canAskManager || (canPropose && manager.memberQuestionsEnabled)));
  const mayDescribe = mayAskManager && canUseDescriptions && manager?.descriptionsSupported === true;
  const describes = mayDescribe && useDescriptions;
  const descriptionChoice = mayDescribe && <label className="team-manager-describe">
    <input type="checkbox" checked={useDescriptions} disabled={busy || managerBusy}
      onChange={event => setUseDescriptions(event.currentTarget.checked)} />{answerText('describe')}</label>;

  useEffect(() => {
    if (!mayAskManager) setManagerSelected(null);
  }, [mayAskManager]);

  // A mention remains an ordinary, visible message. The private advisor cannot post on anyone’s behalf.
  const ownerQuestion = manager?.repliesSupported === false && !canAskManager && !deviceDeputy && canPost;
  // The outbox is shared with other windows. A pending send only overlays this window's draft.
  const composerBody = pending?.topicCardId === topicCardId ? pending.body : body;
  const trimmed = composerBody.trim();
  const marked = ownerQuestion && markedForOwner(composerBody);
  const incomplete = marked && (trimmed === ownerMention.trim() || trimmed.length > 600);
  // Flags are ordinary messages. Only index visible sources in this live topic,
  // never infer delivery, unread status or whether the owner has answered.
  const flagged = active && !loading && !readError && lastRead === generation.current &&
    manager?.repliesSupported === false && (canAskManager || deviceDeputy) && !mutedTopics.includes(topicCardId)
    ? messages.filter(message => message.projectId === projectId && message.topicCardId === topicCardId &&
      message.authorId !== memberId && markedForOwner(message.body) && message.body.trim().length > ownerMention.length &&
      Number.isFinite(Date.parse(message.createdAt))) : [];
  function focusMessage(id: string) {
    if (!messages.some(message => message.id === id)) return;
    const source = Array.from(listRef.current?.children ?? []).find(row => row.id === 'team-message-' + id);
    if (!(source instanceof HTMLElement)) return;
    nearBottom.current = false;
    setReadingEarlier(true);
    source.scrollIntoView?.({ block: 'center' });
    source.focus({ preventScroll: true });
  }
  function questionLink(id: string, label: string) {
    const text = label + ' #' + id.slice(0, 8);
    return messages.some(message => message.id === id)
      ? <button type="button" className="text-button" onClick={() => focusMessage(id)}>{text}</button> : text;
  }
  function toggleMention() {
    setBody(value => marked ? value.slice(ownerMention.length) : ownerMention + value);
    setError(''); setNotice('');
    requestAnimationFrame(() => document.getElementById('team-discussion-body')?.focus());
  }

  const [planDirty, setPlanDirty] = useState(false);
  const draftWork = active && (planDirty || supplementEditing || managerBusy || (!!managerSelected && !!managerQuestion.trim()));
  useLayoutEffect(() => {
    onDraftWork?.(draftWork);
    return () => onDraftWork?.(false);
  }, [draftWork, onDraftWork]);

  const managerInHeader = !managerHostDisabled && (mayAskManager || (canConfigure && !manager?.agentId));
  const managerControl = active && !readError && <div className="team-discussion-manager">
    {!managerInHeader && <span className="team-manager-heading">{!manager?.agentId && <Bot size={16} aria-hidden="true" />}{t.manager}</span>}
    {manager?.agentName && manager.agentId && <AgentSetupLine {...teamManagerSetup(manager)} />}
    {managerHostDisabled && deviceDeputy && <DeputyIdentity assignment={deviceDeputy} />}
    {manager?.repliesSupported === false && onDeviceManager ? <button type="button" disabled={answering}
      onClick={() => topicCardId && onDiscussCard ? onDiscussCard(topicCardId) : onDeviceManager()}>
      <LockKeyhole size={13} aria-hidden="true" />{deviceManagerName ? teamManagerText[language].privateAction.replace('{name}', () => deviceManagerName) : t.private}</button>
      : managerUnavailable ? <span>{t.noChoice}</span> : !manager ? <span>{t.loading}</span>
      : ownerQuestion ? <button type="button" onClick={toggleMention} aria-pressed={marked}
        disabled={busy || loading || Boolean(pending) || (!marked && composerBody.length + ownerMention.length > 600)}
        title={t.flagHint}>
        {marked ? t.unflag : t.flag}</button>
      : managerHostDisabled && !canAskManager && !canPost ? <span>{t.readOnly}</span>
      : managerHostDisabled ? <span>{t.noReplies}</span>
      : (manager.agentId || !canConfigure) && <TeamManagerReason settings={manager} owner={canAskManager}
        local={canConfigure} canPropose={canPropose} disabled={managerBusy || busy} />}
    {canConfigure && manager && <button className="team-manager-configure" type="button" aria-haspopup="dialog"
      aria-label={t.chooseManager} title={t.chooseManager} disabled={managerBusy || busy} onClick={() => setSettingsOpen(true)}>
      <Settings2 size={16} aria-hidden="true" />{!manager.agentId && t.chooseAgent}</button>}
    {managerUnavailable && <button type="button" onClick={() => setManagerReload((n) => n + 1)}>{t.reload}</button>}
    {!mayAnswer && flagged.length > 0 && <select className="manager-marked-questions" aria-label={entryText.marked} value=""
      onChange={event => focusMessage(event.currentTarget.value)}>
      <option value="" disabled>{entryText.marked} · {flagged.length}</option>
      {flagged.slice().reverse().map(message => <option key={message.id} value={message.id}>
        {message.authorName} · {new Date(message.createdAt).toLocaleString(languageLocale(language), { dateStyle: 'short', timeStyle: 'short' })} · {message.body.slice(ownerMention.length, ownerMention.length + 60)}
      </option>)}
    </select>}
    {onManagerNavigate && manager?.repliesSupported === false && !loading &&
      <ManagerNavigation scope={{ workspaceId, projectId, memberId }} navigate={onManagerNavigate}
        manager={!!onDeviceManager} handoffs={!!(deviceManagerName && handoffs)} decisions={!!canDecide}
        topic={topicCards.some(item => item.id === topicCardId) ? topicCardId : null} openCard={onOpenCard}
        blocked={busy || managerBusy || Boolean(pending || planningSource || body)} />}
  </div>;

  const hideConversation = useCallback((message: string) => {
    // A read started before access was denied cannot authorize this conversation again.
    ++fetchSequence.current;
    setActivity(undefined);
    setTopicIds([]); setCardSearch(null);
    setCatalog(undefined); catalogVersion.current = undefined;
    setMessages([]); setManagerReplies([]); setManagerSelected(null); setMutedTopics([]);
    setPlanningSource(null);
    setLoading(false); setReadError(message);
  }, []);

  /** Keeps what was read. Actions wait until a fresh read answers, which the next poll tries by itself. */
  const interrupt = useCallback((reason: unknown) => {
    setActivity(undefined);
    setLoading(false); setReadError(errorText(reason));
  }, []);

  function showFailure(reason: unknown, hint?: string) {
    if (accountDenied(reason)) hideConversation(errorText(reason));
    else if (unanswered(reason)) interrupt(reason);
    else setError([shownFailure(language, reason), hint].filter(Boolean).join(' '));
  }

  const finishSend = useCallback((attempt: PendingSend, notice: string) => {
    if (pendingRef.current && pendingRef.current.mutationId !== attempt.mutationId) return;
    if (submittedDraft.current === attempt.mutationId) {
      submittedDraft.current = null;
      drafts.current.delete(attempt.topicCardId ?? '');
      if (attempt.topicCardId === topicCardId) setBody('');
    }
    pendingRef.current = null; setPending(null); setDiscardConfirm(false); setError('');
    setNotice(notice);
  }, [topicCardId]);

  const load = useCallback(async () => {
    const scope = generation.current;
    const sequence = ++fetchSequence.current;
    try {
      const readScope = { workspaceId, projectId, expectedMemberId: memberId, topicCardId };
      const received = Date.now();
      const started = performance.now();
      const [page, mutes, replies] = await Promise.all([
        typeof window.studio.teamDiscussionPage === 'function' ? window.studio.teamDiscussionPage({
          ...readScope, ...(catalogVersion.current && { catalogVersion: catalogVersion.current }) }) :
          window.studio.listTeamProjectMessages(readScope).then(messages => ({
            messages, activity: undefined, supportsManagerQuestions: false, supportsProtectedMessages: false, topicCardIds: undefined, topicCatalog: undefined })),
        window.studio.listTeamTopicMutes({ workspaceId, projectId, expectedMemberId: memberId }),
        window.studio.listTeamManagerReplies({ workspaceId, projectId, expectedMemberId: memberId, topicCardId }).catch((reason: unknown) => {
          // A member may update before the coordinator host. Its older route
          // returns 404; keep the existing human conversation usable. All
          // authorization, transport, and malformed-response errors fail closed.
          if (/Coordinator request failed \(HTTP 404\)\.$/.test(errorText(reason))) return [];
          throw reason;
        }),
      ]);
      if (scope !== generation.current || sequence !== fetchSequence.current) return;
      const saved = await window.studio.pendingTeamProjectMessages({ workspaceId, projectId, expectedMemberId: memberId });
      if (scope !== generation.current || sequence !== fetchSequence.current) return;
      if (saved.some(item => item.workspaceId !== workspaceId || item.projectId !== projectId || item.memberId !== memberId)) {
        throw new Error('Team account changed.');
      }
      const queued = saved[0] ? { ...saved[0], topicCardId: saved[0].topicCardId ?? null } : null;
      if (canPost && queued && queued.topicCardId !== topicCardId) {
        appliedFocus.current = null;
        drafts.current.set(topicCardId ?? '', bodyRef.current);
        // The outbox may clear before the next read. Switch the draft with the topic now.
        setBody(drafts.current.get(queued.topicCardId ?? '') ?? '');
        setMessages([]); setLoading(true); setTopicCardId(queued.topicCardId ?? null);
        return;
      }
      const next = page.messages;
      const confirmed = queued && next.some((message) => !message.managerQuestionId && message.mutationId === queued.mutationId &&
        message.authorId === memberId && message.body === queued.body && message.topicCardId === topicCardId);
      let reconciled = false;
      if (confirmed) {
        try {
          await window.studio.discardTeamProjectMessage({ workspaceId, projectId, expectedMemberId: memberId, mutationId: queued.mutationId });
          reconciled = true;
        } catch (reason) {
          if (accountDenied(reason)) throw reason;
          // An in-flight POST owns this ID. Keep the authorized transcript visible;
          // a later refresh can clear the outbox after that POST settles.
        }
        if (scope !== generation.current || sequence !== fetchSequence.current) return;
      }
      setLastRead(scope);
      setSupportsQuestions(page.supportsManagerQuestions === true);
      setProtects(page.supportsProtectedMessages === true);
      const snapshot = page.activity ? { activity: visibleActivity(page.activity), topic: topicCardId, received, started } : undefined;
      // A poll started before a reply settled may still contain useful human activity.
      setActivity(sequence <= managerSettledAt.current ? withoutManager(snapshot) : snapshot);
      if (!page.topicCatalog || page.topicCatalog.cards) {
        catalogVersion.current = page.topicCatalog?.version;
        setCatalog(page.topicCatalog);
      }
      // Older coordinators have no topic index. Remember only conversations actually read
      // in this membership, without downloading or marking unrelated messages as read.
      if (page.topicCardIds) setTopicIds(page.topicCardIds);
      else if (topicCardId) setTopicIds(previous => {
        const remaining = previous.filter(id => id !== topicCardId);
        return next.length || replies.length ? [topicCardId, ...remaining] : remaining;
      });
      setMessages(next); setManagerReplies(replies); setMutedTopics(mutes); setLoading(false); setReadError('');
      setPlanningSource((current) => current && (current.messageId === null ? current.topicCardId === topicCardId : current.managerReplyId
        ? replies.some((reply) => reply.id === current.managerReplyId && reply.sourceMessageId === current.messageId && !reply.restricted)
        : next.some(message => message.id === current.messageId && message.authorId === current.authorId &&
          message.topicCardId === current.topicCardId && message.body === current.body)) ? current : null);
      setManagerSelected((current) => current && next.some((message) => message.id === current.id) ? current : null);
      if (managerAttempt.current?.topicCardId === topicCardId &&
        replies.some((reply) => reply.mutationId === managerAttempt.current?.mutationId)) {
        managerAttempt.current = null; setManagerSelected(null); setManagerError('');
        setActivity(withoutManager);
        setNotice(t.replySaved);
      }
      window.dispatchEvent(new CustomEvent('branchloom:team-discussion-read', {
        detail: { workspaceId, projectId, memberId, messageIds: next.map((message) => message.id) },
      }));
      const current = pendingRef.current;
      if (reconciled && queued) {
        finishSend(queued, t.confirmed);
      } else if (queued) {
        if (current?.mutationId !== queued.mutationId) setDiscardConfirm(false);
        pendingRef.current = queued; setPending(queued);
      } else if (current && current.topicCardId === topicCardId &&
        next.some(message => !message.managerQuestionId && message.mutationId === current.mutationId &&
          message.authorId === memberId && message.body === current.body && message.topicCardId === topicCardId)) {
        finishSend(current, t.confirmed);
      }
      return true;
    } catch (reason) {
      if (scope !== generation.current || sequence !== fetchSequence.current) return;
      // Keep local drafts until a fresh authorized read makes the composer available again.
      if (unanswered(reason)) interrupt(reason);
      else hideConversation(errorText(reason));
    }
  }, [workspaceId, projectId, memberId, topicCardId, canPost, hideConversation, interrupt, finishSend]);

  useLayoutEffect(() => {
    generation.current += 1;
    setBusy(false); setManagerBusy(false); setMuteBusy(false);
    // Drop the transcript even while hidden. A member can lose access before returning.
    setActivity(undefined);
    setMessages([]); setManagerReplies([]); setManagerSelected(null); setPlanningSource(null); setReadError('');
    setLoading(true);
    setCardSearch(null);
    if (!active) { setTopicIds([]); setCatalog(undefined); catalogVersion.current = undefined; return; }
    void load();
    return () => { generation.current += 1; };
  }, [active, load]);

  // While a signal is visible, leave room for both the sender's 2.4 s throttle and a refresh within 5 s.
  const refreshMs = showActivity?.activity.people.length || showActivity?.activity.manager ? 2_000 : 4_000;
  useEffect(() => {
    if (!active) return;
    const timer = setInterval(() => {
      if (document.hidden || polling.current) return;
      polling.current = true;
      void load().finally(() => { polling.current = false; });
    }, refreshMs);
    return () => clearInterval(timer);
  }, [active, load, refreshMs]);

  useLayoutEffect(() => {
    nearBottom.current = true;
    setReadingEarlier(false);
  }, [active, topicCardId, loading, refused]);

  // The manager has its own, slower clock. Ask again as soon as the conversation is back.
  useEffect(() => {
    if (!readError && managerUnavailable === 'offline') setManagerReload(n => n + 1);
  }, [readError]);

  useLayoutEffect(() => {
    if (nearBottom.current && listRef.current) listRef.current.scrollTop = listRef.current.scrollHeight;
  }, [messages, managerReplies, body, notice]);

  function jumpToLatest() {
    const list = listRef.current;
    if (!list) return;
    list.scrollTop = list.scrollHeight;
    nearBottom.current = true;
    setReadingEarlier(false);
    list.focus({ preventScroll: true });
  }

  async function send(event?: FormEvent, askAfter = false) {
    event?.preventDefault();
    if (!canPost || answering || busy || loading || readError || (!pendingRef.current && incomplete) || (askAfter && !mayAskManager)) return;
    const current = pendingRef.current;
    if (current?.body.startsWith(TEAM_WHITEBOARD_AI_MESSAGE_PREFIX)) return;
    const text = current?.body ?? body.trim();
    if (!text || text.length > MAX_BODY || (askAfter && text.length > 600)) return;
    const attempt = current ?? { mutationId: crypto.randomUUID(), body: text, topicCardId };
    if (attempt.topicCardId !== topicCardId) return;
    typing.current(false);
    if (!current && (topicCardId || mentionsBoard(text))) onBoardDiscussion?.();
    const scope = generation.current;
    if (!current) submittedDraft.current = attempt.mutationId;
    pendingRef.current = attempt; setPending(attempt); setBusy(true); setError(''); setNotice('');
    try {
      const result = await window.studio.postTeamProjectMessage({ workspaceId, projectId, expectedMemberId: memberId,
        mutationId: attempt.mutationId, body: attempt.body, topicCardId: attempt.topicCardId });
      if (scope !== generation.current) return;
      if (result.message.mutationId !== attempt.mutationId || result.message.projectId !== projectId ||
        result.message.authorId !== memberId || result.message.body !== attempt.body ||
        result.message.topicCardId !== attempt.topicCardId)
        throw new Error(t.otherMessage);
      finishSend(attempt, t.sent);
      const refreshed = await load();
      if (askAfter && refreshed && scope === generation.current) {
        setManagerSelected(result.message);
        setManagerQuestion(text);
        await requestManagerFor(result.message, text);
      }
    } catch (reason) {
      if (scope === generation.current) showFailure(reason, t.retryHint);
    } finally { if (scope === generation.current) setBusy(false); }
  }

  useEffect(() => {
    if (!managerDraft || !active || loading) return;
    if (accountDenied(readError) || managerUnavailable === 'denied' || !managerRole || !managerDraft.sender.current()) {
      onDraftHandled?.('denied'); return;
    }
    if (readError || managerUnavailable) { onDraftHandled?.('retry'); return; }
    if (!manager || lastRead !== generation.current) return;
    const { source, answer, sender: { usesDescriptions } } = managerDraft;
    if (usesDescriptions && !protects) { onDraftHandled?.('retry'); return; }
    const linked = isManagerQuestion(source.body) && (supportsQuestions || source.managerAnswerId !== undefined);
    const visible = messages.find(row => row.id === source.id);
    // Older marked messages need not be in the last page. Answer fetches the
    // exact source independently before exposing any text or enabling a post.
    const exact = managerDraft.memberId === memberId && managerDraft.workspaceId === workspaceId &&
      source.projectId === projectId && source.topicCardId === topicCardId &&
      (visible ? visible.authorId === source.authorId && visible.body === source.body &&
        visible.projectId === projectId && visible.topicCardId === topicCardId && visible.createdAt === source.createdAt &&
        visible.mutationId === source.mutationId : linked && mayAnswer);
    onDraftHandled?.('ready');
    if (!exact || manager.repliesSupported !== false || !canPost || busy || pending || bodyRef.current) {
      setNotice(t.draftChanged);
      return;
    }
    const prepared = entryText.proposal + '\n' + answer;
    if (prepared.length > MAX_BODY) { setNotice(t.draftChanged); return; }
    if (linked) {
      if (mayAnswer && source.authorId !== memberId && !mutedTopics.includes(source.topicCardId)) setQuestionFocus({ source, prepared, ...(usesDescriptions && { usesDescriptions }) });
      else setNotice(t.draftChanged);
      return;
    }
    if (usesDescriptions) {
      if (mayAnswer) setProtectedDraft({ source, prepared });
      else setNotice(t.draftChanged);
      return;
    }
    setBody(prepared);
    setNotice(t.inserted);
  }, [managerDraft, active, loading, lastRead, readError, workspaceId, memberId, projectId, topicCardId, messages,
    managerRole, canPost, pending, busy, onDraftHandled, supportsQuestions, protects,
    mayAnswer, manager, managerUnavailable, mutedTopics]);
  useLayoutEffect(() => {
    if (!managerDraft && active && notice === t.inserted) document.getElementById('team-discussion-body')?.focus();
  }, [managerDraft, active, notice, t.inserted]);

  const muted = mutedTopics.includes(topicCardId);
  const focusedCard = focusBoard?.cards.find(card => card.id === topicCardId);
  // Wait for this topic's authenticated transcript and outbox. A focus token is
  // consumed only once, including after a private-manager round trip or a poll.
  useLayoutEffect(() => {
    if (!focusTopic) { handled.current = undefined; return; }
    if (!active || loading || readError || lastRead !== generation.current ||
      focusTopic.cardId !== topicCardId || handled.current === focusTopic.token ||
      busy || pending || answering || managerDraft || managerBusy || planningSource) return;
    const { intent, runId, token } = focusTopic;
    if (intent === 'why') return;
    const draft = focusTopic.draft?.trim() ?? '';
    if (!intent && !draft) return;
    if (intent && (checkingDevice || (!manager && !managerUnavailable))) return;
    handled.current = token;
    setDirect(undefined);
    if (draft.length > (intent ? 600 : MAX_BODY) || (topicCardId && !topicCards.some(c => c.id === topicCardId)) ||
      (intent && (!topicCardId || !runId || !focusedCard || !focusBoard))) {
      setNotice(t.draftChanged); return;
    }
    let prepared = draft;
    if (intent && topicCardId && runId && focusedCard && focusBoard) {
      const privateManager = manager?.repliesSupported === false && managerRole && runSettings;
      const current = focusedCard.memberRun;
      if (canPost && privateManager && current?.runId === runId && liveSupplement(focusedCard, focusBoard.observedAt) &&
        focusBoard.projectPauseState === 'active' && focusBoard.queueState !== 'running' &&
        typeof window.studio.teamRunSupplement === 'function') {
        setDirect({ cardId: topicCardId, runId, revision: focusedCard.revision, token, text: draft });
        return;
      }
      if (canPropose && !focusedCard.completedAt) {
        setPlanningSource({ messageId: null, managerReplyId: null, topicCardId, runId, body: draft });
        return;
      }
      prepared = plan('reviseRun') + ' #' + runId + '\n' + draft;
    }
    if (!canPost || !prepared) return;
    if (bodyRef.current && bodyRef.current !== prepared) {
      setIncoming({ cardId: topicCardId, text: prepared });
      return;
    }
    setBody(prepared);
    document.getElementById('team-discussion-body')?.focus();
  }, [active, loading, readError, lastRead, focusTopic, topicCardId, busy, pending, answering, managerDraft, managerBusy,
    planningSource, checkingDevice, manager, managerUnavailable, canPost, canPropose, topicCards, focusedCard, focusBoard,
    managerRole, runSettings, plan, t.draftChanged]);
  const toggleMute = async () => {
    if (muteBusy || loading || readError) return;
    const scope = generation.current;
    setMuteBusy(true); setError('');
    try {
      const next = await window.studio.setTeamTopicMute({ workspaceId, projectId, expectedMemberId: memberId,
        topicCardId, muted: !muted });
      if (scope !== generation.current) return;
      if (next.topicCardId !== topicCardId || next.muted !== !muted)
        throw new Error(t.differentTopic);
      setMutedTopics((current) => next.muted ? [...new Set([...current, topicCardId])]
        : current.filter((value) => value !== topicCardId));
      window.dispatchEvent(new CustomEvent('branchloom:team-topic-mute-changed',
        { detail: { workspaceId, projectId } }));
    } catch (reason) {
      if (scope === generation.current) showFailure(reason);
    } finally { if (scope === generation.current) setMuteBusy(false); }
  };
  function clearManagerActivity() {
    managerSettledAt.current = fetchSequence.current;
    setActivity(withoutManager);
  }

  const requestManagerFor = async (selected: TeamProjectMessage, question: string) => {
    if (!mayAskManager || !manager?.agentId || managerBusy || loading || readError) return;
    if (!question || question.length > 600) return;
    const previous = managerAttempt.current;
    const attempt = previous && previous.sourceMessageId === selected.id && previous.topicCardId === topicCardId &&
      previous.question === question && previous.expectedManagerId === manager.agentId &&
      previous.expectedManagerRevision === manager.revision && previous.describes === describes ? previous : {
        sourceMessageId: selected.id, topicCardId, question, mutationId: crypto.randomUUID(),
        expectedManagerId: manager.agentId, expectedManagerRevision: manager.revision, describes,
      };
    managerAttempt.current = attempt;
    const scope = generation.current;
    setManagerBusy(true); setManagerError(''); setNotice('');
    try {
      const result = await window.studio.requestTeamManagerReply({ workspaceId, projectId, expectedMemberId: memberId,
        expectedManagerId: attempt.expectedManagerId, expectedManagerRevision: attempt.expectedManagerRevision,
        sourceMessageId: attempt.sourceMessageId, question: attempt.question,
        mutationId: attempt.mutationId, ...(attempt.describes && { includeDescriptions: true }) });
      if (scope !== generation.current) return;
      if (result.reply.projectId !== projectId || result.reply.sourceMessageId !== attempt.sourceMessageId ||
        result.reply.mutationId !== attempt.mutationId || result.reply.topicCardId !== topicCardId)
        throw new Error(t.differentReply);
      clearManagerActivity();
      await load();
    } catch (reason) {
      if (scope === generation.current) {
        if (accountDenied(reason)) { hideConversation(errorText(reason)); return; }
        if (managerAttempt.current !== attempt) return;
        clearManagerActivity();
        const detail = errorText(reason);
        if (detail.includes('Manager-Auswahl hat sich geändert')) {
          managerAttempt.current = null;
          setNotice(t.managerChanged);
          setManagerReload((n) => n + 1);
        } else if (detail.includes('member manager request already started')) {
          managerAttempt.current = null;
          setManagerError(t.managerAttemptStarted);
        } else if (endedWithoutAnswer(detail)) {
          managerAttempt.current = null;
          setManagerError(shownFailure(language, detail));
        } else setManagerError(`${shownFailure(language, detail)} ${t.managerCheckHistory}`);
      }
    } finally { if (scope === generation.current) setManagerBusy(false); }
  };
  const askManager = async () => {
    if (!managerSelected) return;
    if (topicCardId || mentionsBoard(managerQuestion)) onBoardDiscussion?.();
    await requestManagerFor(managerSelected, managerQuestion.trim());
  };
  const labels = topicLabels[language];
  const startLabel = canPost ? labels.start : labels.choose;
  const cardsById = new Map(topicCards.map(card => [card.id, card]));
  const conversations = new Set(topicIds);
  const onlyDrafts = canPost && !readError && !loading ? topicCards.filter(card => !conversations.has(card.id) &&
    (card.id === topicCardId ? (!pending && body.trim()) : drafts.current.get(card.id)?.trim())) : [];
  const topicOptions = [...topicIds.flatMap(id => cardsById.get(id) ?? []), ...onlyDrafts];
  const optionTitle = (card: { id: string; title: string }) =>
    conversations.has(card.id) ? card.title : `${labels.draft} · ${card.title}`;
  const topicBlocked = answering || (canPost && Boolean(pending)) || busy || managerBusy;
  const startAvailable = !readError && !!topicCards.length;
  const searchTerm = cardSearch?.trim().toLocaleLowerCase().replace(/^#/, '');
  const matches = !searchTerm ? topicCards : topicCards.filter(card =>
    card.title.toLocaleLowerCase().includes(searchTerm) || card.id.startsWith(searchTerm));
  const openPicker = (trigger: HTMLElement) => { searchTrigger.current = trigger; setPickerLimit(PICKER_PAGE); setCardSearch(''); };
  const closePicker = () => { setCardSearch(null); searchTrigger.current?.focus(); };
  const visibleMessageIds = new Set(messages.map((message) => message.id));
  const entries = [
    ...messages.map((message) => ({ kind: 'human' as const, id: message.id, time: message.createdAt, message })),
    ...managerReplies.map((reply) => ({ kind: 'manager' as const, id: reply.id, time: reply.createdAt, reply })),
  ].sort((a, b) => a.time.localeCompare(b.time) || a.id.localeCompare(b.id));
  const newestReply = managerReplies.at(-1)?.id;
  const dayOf = (value: string) => new Date(value).toLocaleDateString(languageLocale(language),
    { weekday: 'long', day: 'numeric', month: 'long' });
  const switchTopic = (next: string | null) => {
    if (cardSearch !== null) closePicker();
    if (next === topicCardId || topicBlocked) return;
    if (draftWork && !window.confirm(q('leaveChat'))) return;
    if (next) onBoardDiscussion?.();
    drafts.current.set(topicCardId ?? '', body);
    setManagerSelected(null); setPlanningSource(null); setDiscardConfirm(false);
    setDirect(undefined);
    setTopicCardId(next); setBody(drafts.current.get(next ?? '') ?? '');
    setNotice(''); setError(''); nearBottom.current = true;
  };
  if (!active || managerDraft) return null;
  const title = topicCardId ? cardsById.get(topicCardId)?.title ?? t.hiddenCard : t.general;
  const muteLabel = muted ? t.enable : t.mute;
  if (accountDenied(readError)) return <section className="team-project-discussion" aria-label={t.teamChat}>
    <p role="alert">{t.accessChanged}</p>
    <button className="text-button" type="button" onClick={() => void load()}>{t.check}</button>
  </section>;
  return <section className="team-project-discussion" aria-label={t.teamChat}>
    <div className="team-discussion-layout">
      <nav className="team-discussion-channels" aria-label={t.topics}>
        <p>{t.channels}</p>
        <button type="button" aria-current={topicCardId === null ? 'page' : undefined}
          disabled={topicBlocked} onClick={() => switchTopic(null)}>
          <Hash size={15} aria-hidden="true" /><span>{t.general}</span></button>
        <p>{t.cardChats}</p>
        {startAvailable && <button className="team-discussion-start" type="button" disabled={topicBlocked || loading}
          aria-expanded={cardSearch !== null} onClick={event => cardSearch === null ? openPicker(event.currentTarget) : closePicker()}>
          <MessageSquarePlus size={15} aria-hidden="true" />{startLabel}</button>}
        {topicOptions.map((card) => <button key={card.id} type="button"
          aria-current={topicCardId === card.id ? 'page' : undefined}
          disabled={topicBlocked} title={card.title}
          onClick={() => switchTopic(card.id)}><Hash size={15} aria-hidden="true" /><span>{optionTitle(card)}</span></button>)}
        {!topicCards.length && <small>{t.noCards}</small>}
      </nav>
      <div className="team-discussion-main">
        <header className="team-discussion-heading">
          <div className="team-discussion-topic">
            <Hash size={20} aria-hidden="true" />
            <h3 title={title}>{title}</h3>
            <label>{t.topic}<select value={topicCardId ?? ''} disabled={topicBlocked}
              onChange={event => event.currentTarget.value === 'pick' ? openPicker(event.currentTarget) : switchTopic(event.currentTarget.value || null)}>
              <option value="">{t.general}</option>
              {startAvailable && <option value="pick" disabled={loading}>{startLabel}</option>}
              {topicCardId && !topicOptions.some(card => card.id === topicCardId) && <option value={topicCardId}>{t.card} {title}</option>}
              {topicOptions.map(card => <option key={card.id} value={card.id}>{t.card} {optionTitle(card)}</option>)}</select></label>
          </div>
          {managerInHeader && managerControl}
          <button type="button" className="team-discussion-mute" aria-pressed={muted} aria-label={muteLabel} title={muteLabel}
            disabled={muteBusy || loading || Boolean(readError)} onClick={() => void toggleMute()}>
            {muted ? <BellOff size={16} aria-hidden="true" /> : <Bell size={16} aria-hidden="true" />}</button>
          <button type="button" className="team-discussion-refresh" onClick={() => void load()} disabled={loading}
            aria-label={t.refreshChat} title={t.refreshChat}><RefreshCw size={16} aria-hidden="true" /></button>
        </header>
        {cardSearch !== null && startAvailable && <div className="team-discussion-picker" role="search" aria-label={startLabel}
          onKeyDown={event => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); closePicker(); } }}>
          <input type="search" autoFocus aria-label={labels.search} placeholder={labels.search} value={cardSearch}
            onChange={event => { setPickerLimit(PICKER_PAGE); setCardSearch(event.currentTarget.value); }} />
          <button type="button" onClick={closePicker}>{t.cancel}</button>
          <div>{catalog?.truncated && <small>{pickerLabels[language].partial}</small>}
            {matches.length ? matches.slice(0, pickerLimit).map(card => <button key={card.id} type="button" title={card.title}
            disabled={topicBlocked} onClick={() => switchTopic(card.id)}>{card.title}<small>#{card.id.slice(0, 8)}</small></button>)
            : <span role="status">{labels.none}</span>}
            {matches.length > pickerLimit && <button type="button" onClick={() => setPickerLimit(n => n + PICKER_PAGE)}>
              {pickerLabels[language].more}</button>}
          </div>
        </div>}
        {!managerInHeader && managerControl}
        {answering && protectedDraft ? <ProtectedReply scope={{ workspaceId, projectId, expectedMemberId: memberId }} {...protectedDraft}
          ready={mayAnswer && !readError && !loading} onWork={onQuestionWork} onError={checkQuestionAccess}
          onClose={() => setProtectedDraft(undefined)}
          onSent={() => { setProtectedDraft(undefined); setNotice(t.sent); void load(); }} />
        : (mayAnswer || answering) && <ManagerQuestions scope={{ workspaceId, projectId, expectedMemberId: memberId,
          ...(deviceDeputy ? { assignmentId: deviceDeputy.id, assignmentRevision: deviceDeputyRevision } : {}) }}
          topic={topicCardId} muted={mutedTopics} messages={messages} ready={mayAnswer && !readError && !loading && lastRead === generation.current}
          blocked={!!(pending || busy || planningSource || muteBusy)} focus={questionFocus}
          select={focus => { if (focus) switchTopic(focus.source.topicCardId); setQuestionFocus(focus); }}
          onWork={onQuestionWork} onError={checkQuestionAccess} onAnswer={() => void load()} />}
    {topicCardId && !readError && !loading && <TeamCoordinationPanel workspaceId={workspaceId} projectId={projectId}
      expectedMemberId={memberId} cardId={topicCardId} cards={topicCards} canManage={false}
      discussion={manager?.repliesSupported === false && (canAskManager || deviceDeputy) && !answering &&
        !pending && !busy && !muteBusy && !planningSource
        ? { onAsk: onDiscussCard, onClarify: muted ? undefined : onClarify, muted: mutedTopics,
          reveal: muted ? undefined : revealAgentQuestion, onRevealed } : {}} />}
    {topicCardId && !readError ? <TeamCardRunUpdates expectedMemberId={memberId} workspaceId={workspaceId} projectId={projectId}
      cardId={topicCardId} active={active}
      focusRun={focusTopic?.cardId === topicCardId && focusTopic.runId
        ? { runId: focusTopic.runId, token: focusTopic.token } : null} /> : null}
    {readError ? <p className="team-discussion-error" role="alert">{isTransportOutage(readError)
      ? <OfflineHelp language={language} workspaceId={workspaceId} memberId={memberId} showsEarlier={entries.length > 0} />
      : `${t.chatOffline}: ${shownFailure(language, readError)}`}</p> : null}
    {loading ? <p className="team-discussion-empty" role="status">{t.loadingMessages}</p>
      : !readError && entries.length === 0 ? <div className="team-discussion-empty">
        <MessageSquare size={24} aria-hidden="true" />
        <strong>{t.empty}</strong>
        <span>{topicCardId ? t.about : t.shared}</span>
        {canPost && <span>{topicCardId ? t.next : t.question}</span>}
      </div> : null}
    {!loading && entries.length ? <ol className="team-discussion-messages" ref={listRef} tabIndex={0} aria-label={t.messages}
      title={topicCardId ? t.forCard : undefined}
      onScroll={(event) => {
        const list = event.currentTarget;
        const pinned = list.scrollHeight - list.scrollTop - list.clientHeight < 48;
        if (pinned !== nearBottom.current) { nearBottom.current = pinned; setReadingEarlier(!pinned); }
      }}>
      {!topicCardId && <li className="team-discussion-intro">{t.shared}</li>}
      {entries.map((entry, index) => { const previous = entries[index - 1];
        const image = entry.kind === 'human' && portraits.get(entry.message.authorId)?.picture;
        const projectGoal = projectPlanning && entry.kind === 'human' && entry.message.projectId === projectId &&
          entry.message.topicCardId === null && entry.message.body.trim();
        const day = dayOf(entry.time);
        const newDay = !previous || dayOf(previous.time) !== day;
        const compact = entry.kind === 'human' && previous?.kind === 'human' && !newDay &&
          previous.message.authorId === entry.message.authorId &&
          Date.parse(entry.time) - Date.parse(previous.time) < 5 * 60_000;
        return <Fragment key={`${entry.kind}:${entry.id}`}>
        {newDay ? <li className="team-discussion-day"><span>{day}</span></li> : null}
        {entry.kind === 'manager' ?
        <TeamManagerReplyItem key={`manager:${entry.id}`} reply={entry.reply} manager={manager} visibleMessageIds={visibleMessageIds}
          onOpenSource={(id) => {
            const source = document.getElementById(`team-message-${id}`);
            source?.scrollIntoView?.({ block: 'center' });
            source?.focus({ preventScroll: true });
          }}
          onLoadSource={(replyId, messageId, sourceTopicCardId) => window.studio.teamManagerReplySource({
            workspaceId, projectId, expectedMemberId: memberId, replyId, messageId, topicCardId: sourceTopicCardId })}
          onOpenCard={onOpenCard}
          change={<TeamCardChange reply={entry.reply} changes={cardChanges} newest={entry.id === newestReply} onOpenCard={onOpenCard} onChanged={onPlanApplied} />}
          sketch={<TeamReplySketch reply={entry.reply} newest={entry.id === newestReply} mayEdit={canPost} />}
          organize={entry.reply.organize && !readError && entry.id === newestReply && (mayOrder
            ? <ProjectPlanningButton organize className="secondary-button small" chatGoal={entry.reply.organize} scope={{ projectId, team: { workspaceId, expectedMemberId: memberId } }}
              onApplied={onPlanApplied} disabled={busy || !!pending || !!planningSource || managerBusy || muteBusy} />
            : <small>{answerText('organizeAdmin')}</small>)}
          onPropose={canPropose && !readError && !entry.reply.restricted ? () => setPlanningSource({ messageId: entry.reply.sourceMessageId,
            managerReplyId: entry.reply.id, topicCardId: entry.reply.topicCardId,
            author: entry.reply.agentName, body: entry.reply.body }) : undefined} />
        : <li tabIndex={-1} id={`team-message-${entry.id}`}
          className={`${entry.message.authorId === memberId ? 'is-own' : ''} ${compact ? 'is-compact' : ''} ${manager?.repliesSupported === false && markedForOwner(entry.message.body) ? 'team-owner-question' : ''}`}>
        <span className="team-discussion-avatar" aria-hidden="true">
          {image && !compact ? <Portrait value={image} /> : initials(entry.message.authorName)}
        </span>
        <div className="team-discussion-entry"><div className="team-discussion-meta"><strong>{entry.message.authorId === memberId ? t.you : entry.message.authorName}</strong>
          <time dateTime={entry.message.createdAt} title={new Date(entry.time).toLocaleString(languageLocale(language))}>
            {new Date(entry.time).toLocaleTimeString(languageLocale(language), { timeStyle: 'short' })}</time></div>
          <MessageText message={entry.message} />
          {entry.message.managerQuestionId && <small className="manager-question-link">
            {questionLink(entry.message.managerQuestionId, q('replyTo'))}</small>}
          {entry.message.managerAnswerId !== undefined && (manager?.repliesSupported === false || entry.message.managerAnswerId) &&
            <small className="manager-question-link">
            {q('source')} #{entry.id.slice(0, 8)} · {entry.message.managerAnswerId
              ? questionLink(entry.message.managerAnswerId, q('answered')) : q('unanswered')}</small>}
          {!answering && !readError && !entry.message.usesDescriptions && (mayAskManager || canPropose || projectGoal || onDiscussMessage || (mayAnswer && entry.message.managerAnswerId === null)) &&
            !entry.message.body.startsWith(TEAM_WHITEBOARD_AI_MESSAGE_PREFIX) && <div className="team-message-actions">
          {mayAnswer && entry.message.managerAnswerId === null && entry.message.authorId !== memberId && !muted &&
            <button type="button" className="team-manager-ask-link" disabled={busy || !!pending || !!planningSource || muteBusy}
              onClick={() => setQuestionFocus({ source: entry.message })}>{q('answer')}</button>}
          {onDiscussMessage && manager?.repliesSupported === false && (canAskManager || deviceDeputy) && canPost &&
            entry.message.projectId === projectId && entry.message.topicCardId === topicCardId && entry.message.body.length <= 600 &&
            <button type="button" className="team-manager-ask-link" disabled={busy || Boolean(pending) || Boolean(body)}
              title={body ? t.finish : t.privateCheck}
              onClick={() => onDiscussMessage(entry.message, protects)}>{t.discuss}</button>}
          {mayAskManager ?
            <button type="button" className="team-manager-ask-link" disabled={managerBusy}
              onClick={() => { const attempt = managerAttempt.current;
                if (!attempt || attempt.sourceMessageId !== entry.message.id || attempt.topicCardId !== topicCardId) {
                  managerAttempt.current = null;
                  setManagerQuestion('Welche nächsten Schritte würdest du vorschlagen?');
                } else setManagerQuestion(attempt.question);
                setManagerSelected(entry.message); setManagerError(''); }}>
              {t.askAbout}</button> : null}
          {projectGoal && <ProjectPlanningButton className="team-manager-ask-link" chatGoal={projectGoal}
            scope={{ projectId, team: { workspaceId, expectedMemberId: memberId } }} onApplied={onPlanApplied}
            disabled={busy || !!pending || !!planningSource || managerBusy || muteBusy} />}
          {canPropose ?
            <button type="button" className="team-manager-ask-link" onClick={() => setPlanningSource({
              messageId: entry.message.id, managerReplyId: null, topicCardId: entry.message.topicCardId,
              author: entry.message.authorName, authorId: entry.message.authorId, body: entry.message.body })}>{projectGoal ? plan('oneCard') : t.plan}</button> : null}</div>}
          </div></li>}</Fragment>; })}</ol> : null}
    {readingEarlier && entries.length > 0 && !loading && <div className="team-chat-jump">
      <button type="button" onClick={jumpToLatest}><ArrowDown size={14} aria-hidden />{t.latest}</button>
    </div>}
    {direct && canPost && runSettings && !readError && !loading && focusBoard && focusedCard &&
      direct.token === focusTopic?.token && direct.cardId === topicCardId && focusedCard.revision === direct.revision &&
      focusedCard.memberRun?.runId === direct.runId && managerRole && manager?.repliesSupported === false &&
      <DirectRunSupplement key={direct.token} initialText={direct.text} scope={{ workspaceId, projectId, memberId }}
        board={focusBoard} card={focusedCard} settings={runSettings} disabled={busy || !!pending || answering}
        onEditing={setSupplementEditing} />}
    {planningSource && canPropose && !readError ? <TeamChatPlanningDraft key={`${planningSource.messageId}:${planningSource.managerReplyId ?? ''}`}
      workspaceId={workspaceId} projectId={projectId} expectedMemberId={memberId} source={planningSource} onWork={setPlanDirty} onClose={() => setPlanningSource(null)} /> : null}
    {mayAskManager && managerSelected && !readError ? <div className="team-manager-ask" aria-label={t.askMessage}>
      <div><strong>{manager?.agentName} {t.ask}</strong><span>{t.source} {managerSelected.authorName} · {new Date(managerSelected.createdAt).toLocaleString(languageLocale(language), { dateStyle: 'short', timeStyle: 'short' })}</span></div>
      <p>{managerSelected.body}</p>
      <label htmlFor="team-manager-question">{t.askQuestion}</label>
      <textarea id="team-manager-question" value={managerQuestion} maxLength={600} rows={2}
        disabled={managerBusy || Boolean(readError)} onChange={(event) => { managerAttempt.current = null;
          setManagerQuestion(event.currentTarget.value); setManagerError(''); }} />
      {descriptionChoice}
      <div className="team-manager-ask-actions"><span>{describes ? answerText('describedPrivacy') : t.privacy}</span>
        <button type="button" onClick={() => { setManagerSelected(null); setManagerError(''); }} disabled={managerBusy}>{t.cancel}</button>
        <button type="button" onClick={() => void askManager()}
          disabled={managerBusy || !managerQuestion.trim() || Boolean(readError)}>
          {managerBusy ? t.answering : t.request}</button></div>
      {managerError ? <p className="team-discussion-error" role="alert">{managerError}</p> : null}
    </div> : null}
    {messages.length >= 100 ? <p className="team-discussion-limit">{t.limit}</p> : null}
    {!answering && <form className="team-discussion-compose" onSubmit={(event) => void send(event)}>
      {showActivity && <TeamTyping snapshot={showActivity} language={language} memberId={memberId} />}
      {canPost ? <>
      <label className="team-compose-label" htmlFor="team-discussion-body">
        <UsersRound size={15} aria-hidden="true" /><span>{t.everyone}{title}</span>
      </label>
      {incoming?.cardId === topicCardId && !loading && !pending && !readError && <div className="team-discussion-pending">
        <p><bdi>{incoming.text}</bdi></p>
        <button type="button" className="text-button" disabled={busy || body.length + incoming.text.length + 1 > MAX_BODY}
          onClick={() => { setBody([body, incoming.text].filter(Boolean).join('\n')); setIncoming(undefined); }}>
          {plan('append')}</button>
        <button className="text-button" type="button" onClick={() => setIncoming(undefined)}>{t.cancel}</button>
      </div>}
      <textarea id="team-discussion-body" value={composerBody} rows={2} maxLength={MAX_BODY}
        placeholder={t.compose} disabled={busy || loading || Boolean(readError) || Boolean(pending)}
        onBlur={() => typing.current(false)}
        onChange={event => {
          typing.current(!!event.currentTarget.value.trim());
          setBody(event.currentTarget.value); setError(''); setNotice('');
        }}
        onKeyDown={(event) => { if (isShortcut('send', event)) { event.preventDefault(); void send(); } }} />
      {!managerSelected && descriptionChoice}
      <div className="team-discussion-compose-actions">
        <span>{composerBody.length > 500 ? `${composerBody.length} / ${MAX_BODY}` : withShortcut('send', t.shortcut, language)}</span>
        {mayAskManager ? <button type="button" className="team-discussion-ask-button" aria-describedby="team-manager-disclosure"
          disabled={busy || managerBusy || loading || Boolean(readError) || Boolean(pending) || !trimmed || trimmed.length > 600}
          onClick={() => void send(undefined, true)}><Bot size={16} aria-hidden="true" />{t.askManager}</button> : null}
        <button type="submit" data-dictation-send="team" data-dictation-field="team-discussion-body" disabled={busy || loading || Boolean(readError) || Boolean(pending) || !trimmed || incomplete || trimmed.length > MAX_BODY}>
          <Send size={15} aria-hidden="true" />{busy ? t.sending : t.send}</button></div>
      {marked && <small className="team-manager-privacy">
        {trimmed.length > 600 ? t.shorten
          : t.ownerDecides}
      </small>}
      {mayAskManager && <small className="team-manager-privacy" id="team-manager-disclosure">
        {trimmed.length > 600 ? t.managerLimit :
          describes ? answerText('describedHint') : t.shareHint}
      </small>}
      </> : <p className="team-discussion-readonly">{t.needDraft}</p>}
      {pending ? <div className="team-discussion-pending" role="status"><p>{t.unknownResult}</p>
        <div><button type="button" disabled={busy} onClick={() => void load()}>{t.history}</button>
          {!canPost ? <p>{t.draftFor} {pending.topicCardId
            ? topicCards.find(card => card.id === pending.topicCardId)?.title ?? t.cardTopic
            : t.generalTopic}{t.draftWarning}</p>
            : !pending.body.startsWith(TEAM_WHITEBOARD_AI_MESSAGE_PREFIX) ?
            <button type="button" disabled={busy || Boolean(readError)} onClick={() => void send()}>{t.resend}</button> :
            <p>{t.checkSource}</p>}
          {discardConfirm ? <><button type="button" disabled={busy} className="team-discussion-discard" onClick={() => {
            const scope = generation.current;
            setBusy(true);
            void window.studio.discardTeamProjectMessage({ workspaceId, projectId, expectedMemberId: memberId, mutationId: pending.mutationId })
              .then(() => {
                if (pendingRef.current?.mutationId !== pending.mutationId) return;
                finishSend(pending, t.discarded);
              }).catch((reason) => {
                if (scope === generation.current) showFailure(reason);
              }).finally(() => { if (scope === generation.current) setBusy(false); });
          }}>{t.confirmDiscard}</button><button type="button" onClick={() => setDiscardConfirm(false)}>{t.cancel}</button></>
            : <button type="button" disabled={busy} onClick={() => setDiscardConfirm(true)}>{t.discard}</button>}</div></div> : null}
      {error ? <p className="team-discussion-error" role="alert">{error}</p> : null}
      {notice ? <p className="team-discussion-notice" role="status">{notice}</p> : null}
    </form>}
    {settingsOpen && canConfigure && active && !readError && <TeamManagerDialog key={workspaceId} workspaceId={workspaceId} expectedMemberId={memberId}
      onClose={() => setSettingsOpen(false)} />}
      </div>
    </div>
  </section>;
}
