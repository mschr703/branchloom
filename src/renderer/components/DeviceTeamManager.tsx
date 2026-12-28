import { ChatStamp, useOwnChatPortrait } from './ChatStamp';
import { mentionsBoard } from './chat-board-context';
import { useUiLanguage } from '../ui-language';
import { teamManagerText } from './team-manager-language';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ArrowUpRight, LockKeyhole, Square } from 'lucide-react';
import type { CollaborativeTeamBoard, TeamProjectMember } from '../../main/team-remote-client';
import { deviceManagerErrors as codes } from '../../shared/device-manager';
import type { DeviceManagerAnswer, DeviceManagerEffort, DeviceManagerPreview, DeviceManagerScope, DeviceManagerSettings } from '../../shared/device-manager';
import { memberRunFreshness } from '../../shared/member-run-freshness';
import { usesDescriptions } from '../../shared/device-manager-cli';
import { managerFactLines } from '../../shared/manager-memory';
import { includeTokens, type TokenTotals } from '../token-usage';
import { activityFormats, activityText, displayTokens } from './activity-language';
import { agentRoleName, withProgram } from './AgentIdentity';
import { claudeReason } from '../claude-reason';
import { AgentSetupLine, EffortSlider } from './AgentSetup';
import { ModelAnswerText } from './ModelAnswerText';
import { DescriptionChoice, SuppliedDescriptions } from './ManagerDescriptions';
import { managerDescriptionsText } from './manager-descriptions-language';
import { ManagerGap } from './ManagerGap';
import { MemberAgentProfile } from './MemberAgentProfile';
import { TeamManagerCoordination } from './TeamManagerCoordination';
import { DeputyIdentity } from './TeamManagerDeputy';
import { TeamSpecialistChoices, TeamSpecialistResults } from './TeamManagerSpecialists';
import { ManagerPlanAction, type PrerequisiteStatus } from './ManagerPlanAction';
import { ManagerMeeting } from './ManagerMeeting';
import { managerPlanLabels } from './manager-plan-language';
import { ProjectPlanningButton } from './ProjectPlanning';
import { ConversationPlanButton } from './ConversationPlan';
import { ManagerDelegationControls } from './ManagerDelegationControls';
import type { ManagerDelegation } from '../../shared/manager-delegation';
import { deputyLabels } from './team-manager-deputy-language';
import { DirectRunSupplement } from './DirectRunSupplement';
import { TeamRunSupplement } from './TeamRunSupplement';
import { ManagerMoments } from './ManagerMoments';
import { ManagerPrompts } from './ManagerPrompts';
import { ManagerFollowups } from './ManagerFollowups';
import { managerEntry, ManagerNavigation, type ManagerNavigate } from './ManagerNavigation';
import type { AgentQuestionAdvice, AgentQuestionSelection } from '../../shared/manager-agent-question';
import { agentQuestionLabel } from './agent-question-language';
import { momentCopy } from './manager-moment-language';
import type { ManagerFocus } from '../../shared/device-manager';
import type { TeamManagerCoordinationOverview } from '../../shared/team-manager-coordination';
import { ManagerAsk, ManagerCardHead, ManagerIdentity, type AskManager } from './TeamManagerCard';
import { managerCardText } from './team-manager-card-language';
import './device-team-manager.css';

export type ReplySource = { agentId: string; revision: number; current: () => boolean;
  /** Made from card descriptions. The team may only get it as a protected message. */ usesDescriptions?: true };

interface Props extends DeviceManagerScope {
  onBoardDiscussion?: () => void;
  onPlanApplied?: () => unknown;
  board: CollaborativeTeamBoard;
  members?: TeamProjectMember[];
  onPrivateAnswers?: (held: boolean) => void;
  onPrivateWork?: (held: boolean) => void;
  onFocusHandoffs?: () => void;
  onManagerNavigate?: ManagerNavigate;
  profileOnly?: boolean;
  profileAssignment?: { id: string; revision: number };
  initialQuestion?: string;
  runId?: string;
  agentQuestion?: AgentQuestionSelection;
  topicCardId?: string | null;
  onPrepareReply?: (answer: string, sender: ReplySource) => void;
  /** The team server shows such an answer only to members who may open descriptions. */
  mayProtect?: boolean;
  offline?: boolean;
  onEditing?: (editing: boolean) => void;
  /** Only in the team area. Simple questions then go to the private chat, and everything else waits in one section. */
  onAskPrivately?: AskManager;
  /** Stands between the manager and its tools in the team area. */ children?: ReactNode;
  onOpenCard?: (id: string) => void;
  onOpenRun?: (cardId: string, runId: string) => void;
}

function safeCode(reason: unknown) {
  return Object.values(codes).find(code => String(reason).includes(code)) ?? codes.unavailable;
}

// Include newly linked peers as well as the sources confirmed by Main. A topic can
// narrow the cards, never the identity, project state or authorization checks.
function sourceIds(board: CollaborativeTeamBoard, topicId: string, report: TeamManagerCoordinationOverview | null) {
  const topic = board.cards.find(c => c.id === topicId);
  const group = report?.groups.find(g => g.cardIds.includes(topicId));
  return new Set([topicId, ...(group?.cardIds ?? []),
    ...(topic?.runGate?.dependencies.map(d => d.prerequisiteCardId) ?? []),
    ...(topic?.coordination ? board.cards.filter(c => c.coordination?.id === topic.coordination!.id).map(c => c.id) : [])]);
}

function fingerprint(board: CollaborativeTeamBoard, topicId: string | null | undefined, report: TeamManagerCoordinationOverview | null) {
  const ids = topicId ? sourceIds(board, topicId, report) : null;
  const cards = ids ? board.cards.filter(c => ids.has(c.id)) : board.cards;
  const columns = new Set(cards.map(c => c.columnId));
  const groups = report?.groups.filter(g => !ids || g.cardIds.some(id => ids.has(id)));
  return JSON.stringify([board.projectName, board.truncated, board.projectPauseState, board.queueState, topicId,
    report && [report.workspaceId, report.projectId, report.canManage, report.truncated],
    groups?.map(g => [g.groupId, g.revision, g.cardIds, g.expectedCards, g.expectedMessages, g.state, g.runs, g.stale]),
    board.columns.filter(c => !ids || columns.has(c.id)).map(c => [c.id, c.name, c.startsAgent]),
    board.recentMemberRuns?.filter(r => !ids || ids.has(r.cardId)).map(r => [r.cardId, r.runId, r.actorId, r.state, r.updatedAt, r.exitCode]),
    cards.map(c => [c.id, c.revision, c.title, c.columnId, c.completedAt, c.coordination?.id, c.planningArea, c.nextStep, c.priority,
      c.coordination?.openQuestions, c.memberRun?.runId, c.memberRun?.actorId, c.memberRun?.actorName, c.memberRun?.state, c.memberRun?.stopRequestedAt,
      c.assigneeMemberId, c.plannedDueDate, c.labels, c.runGate, c.reviewSource, c.runningSince, c.memberRun && memberRunFreshness(c.memberRun.state, c.memberRun.updatedAt, board.observedAt)])]);
}
function same(scope: DeviceManagerScope, value: DeviceManagerScope) {
  return value.workspaceId === scope.workspaceId && value.projectId === scope.projectId && value.memberId === scope.memberId;
}
function Projection({ preview }: { preview: DeviceManagerPreview }) {
  const language = useUiLanguage();
  const t = teamManagerText[language];
  const clarify = agentQuestionLabel(language), describe = managerDescriptionsText.useText();
  return <div className="device-manager-preview">
    <strong>{t.preview} {!preview.cards.length ? t.questionOnly : preview.cards.length === 1 ? t.oneCard : preview.cards.length + ' ' + t.cards}</strong>
    <p className="device-manager-question">{preview.question}</p>
    {preview.agentQuestion && <strong>{clarify('topic')} · {preview.agentQuestion.topic === 'coordination'
      ? clarify('coordination') : preview.agentQuestion.topic === 'design' ? t.designReview : t.securityReview}</strong>}
    {preview.agentQuestionText && <p>{clarify('additional')} · <bdi>{preview.agentQuestionText}</bdi></p>}
    {preview.agentQuestion && preview.agentQuestion.topic !== 'coordination' && !preview.specialists?.length &&
      <p role="status">{clarify('unavailable')}</p>}
    {preview.truncated && <p role="status">{t.partial}</p>}
    {!!preview.memory?.length && <details className="manager-usage" open={preview.memory.length <= 3}>
      <summary>{t.memory}</summary>
      {managerFactLines(preview.memory, preview.cards.length).map((line, i) => <p key={i} lang="de">{line}</p>)}
    </details>}
    {preview.cards.length > 0 && <ol tabIndex={0} aria-label={t.cardsFor}>
      {preview.cards.map(card => <li key={card.number}>
        <span>#{card.number}</span><bdi>{card.title}</bdi>
        <span>{card.column} · {card.activity} · {card.linked ? t.linked : t.noLink}</span>
      </li>)}
    </ol>}
    <SuppliedDescriptions preview={preview} />
    <p>{usesDescriptions(preview.descriptions) ? describe('Der Agent erhält diese Frage, die Kartenübersicht und die Beschreibungen.')
      : preview.cards.length ? t.payload : t.payloadQuestion} {t.warning}</p>
  </div>;
}

function ConsultationUsage({ result, manager }: { result: DeviceManagerAnswer; manager: string }) {
  const language = useUiLanguage();
  const t = teamManagerText[language];
  const usage = activityText[language];
  const calls = [
    ...(result.specialists ?? []).map(({ task, reviewer, tokens }) => ({
      role: task.role === 'design' ? t.designReview : t.securityReview, name: reviewer.name, tokens,
    })),
    { role: t.teamManager, name: manager, tokens: result.managerTokens },
  ];
  const total = calls.reduce<TokenTotals | undefined>((sum, call) => includeTokens(sum, call.tokens), undefined);
  const complete = total?.measuredRuns === calls.length;
  return <details className="manager-usage">
    <summary>{total ? <>{usage.reported} · {complete
      ? activityFormats[language].numbers.format(total.inputTokens + total.outputTokens) + ' ' + usage.tokens
      : total.measuredRuns + ' ' + usage.of + ' ' + calls.length + ' ' + usage.measured}</> : usage.tokensUnknown}</summary>
    <dl>
      {calls.map(({ role, name, tokens }) => <div key={role}>
        <dt>{role} · <bdi>{name}</bdi></dt>
        <dd>{displayTokens(includeTokens(undefined, tokens), 1, language)}</dd>
      </div>)}
      {calls.length > 1 && total && <div>
        <dt>{complete ? t.adviceTotal : t.adviceSubtotal}</dt>
        <dd>{displayTokens(total, calls.length, language)}</dd>
      </div>}
    </dl>
    <p>{usage.tokenHint} {t.adviceContext}</p>
  </details>;
}

export function DeviceTeamManager(props: Props) {
  const t = teamManagerText[useUiLanguage()];
  if (props.board.projectPauseState !== 'active') return <><p className="team-workspace-muted" role="status">
    {t.paused}
  </p>{props.children}</>;
  return <Manager key={JSON.stringify([props.workspaceId, props.projectId, props.memberId, props.topicCardId, props.runId, props.agentQuestion?.ref,
    props.profileAssignment?.id, props.profileAssignment?.revision])} {...props} />;
}

function Manager({ workspaceId, projectId, memberId, board, members, onPrivateAnswers, profileOnly, profileAssignment, initialQuestion, topicCardId, agentQuestion, runId,
  onPrepareReply, onAskPrivately, children, mayProtect = false, onOpenCard, onOpenRun, onEditing, onPrivateWork, onFocusHandoffs, onManagerNavigate, onBoardDiscussion, onPlanApplied, offline = false }: Props) {
  const language = useUiLanguage();
  const entry = managerEntry[language];
  const plan = managerPlanLabels(language);
  const clarify = agentQuestionLabel(language);
  const [discipline, setDiscipline] = useState<AgentQuestionAdvice['topic']>('coordination');
  const [includeText, setIncludeText] = useState(false);
  const describe = managerDescriptionsText.useText();
  /** Off for a question from the team, because its answer is meant for everyone there. */
  const [withDescriptions, setWithDescriptions] = useState(!initialQuestion);
  const canDescribe = !agentQuestion && !runId && board.cards.length > 0;
  const t = teamManagerText[language];
  const { label } = momentCopy(language);
  const messages: Record<typeof codes[keyof typeof codes], string> = {
    [codes.denied]: t.denied,
    [codes.changed]: t.changed,
    [codes.input]: t.input,
    [codes.limit]: t.limit,
    [codes.cancelled]: t.cancelled,
    [codes.timeout]: t.timeout,
    [codes.busy]: t.busy,
    [codes.empty]: t.empty,
    [codes.profile]: t.profile,
    [codes.invalidAnswer]: t.invalidAnswer,
    [codes.unavailable]: t.unavailable,
    [codes.stop]: t.stopError,
    [codes.cleanup]: t.cleanup,
  };
  const scope = useMemo(() => ({ workspaceId, projectId, memberId }), [workspaceId, projectId, memberId]);
  const [settings, setSettings] = useState<DeviceManagerSettings | null>(null);
  const [agentId, setAgentId] = useState('');
  const [effort, setEffort] = useState<DeviceManagerEffort>();
  const [choosing, setChoosing] = useState(false);
  const [busy, setBusy] = useState<'load' | 'save' | 'preview' | 'run' | 'stop' | 'history' | null>('load');
  const [report, setReport] = useState<TeamManagerCoordinationOverview | null>(null);
  const [guided, setGuided] = useState<ManagerFocus>();
  const selectedTopic = topicCardId ?? guided?.cardId;
  const topic = selectedTopic ? board.cards.find(card => card.id === selectedTopic) : undefined;
  const defaultQuestion = agentQuestion ? clarify('prompt') : initialQuestion ?? (topicCardId ? t.cardHelp
    : board.cards.length ? label('defaultQuestion') : '');
  const [question, setQuestion] = useState(defaultQuestion);
  const [questionEdited, setQuestionEdited] = useState(false);
  const [projection, setProjection] = useState<DeviceManagerPreview | null>(null);
  // One view, one verified board version. History has no persistence, draft or model handoff.
  type Exchange = { question: string; manager: string; askedAt: string; at: string; result: DeviceManagerAnswer };
  const [exchange, setExchange] = useState<Exchange | null>(null);
  const answer = exchange?.result ?? null;
  const [history, setHistory] = useState<Exchange[]>([]);
  const [approvals, setApprovals] = useState<string[]>([]);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [automatic, setAutomatic] = useState(false);
  const [requests, setRequests] = useState(1);
  const [notice, setNotice] = useState('');
  const [editing, setEditing] = useState(false);
  const [drafting, setPlanning] = useState(false);
  const [prerequisite, setPrerequisite] = useState<PrerequisiteStatus>();
  const planning = drafting || prerequisite?.state === 'saving';
  const [following, setFollowing] = useState(false);
  useLayoutEffect(() => {
    onEditing?.(editing || planning);
    return () => onEditing?.(false);
  }, [editing, planning, onEditing]);
  const [changed, setChanged] = useState(false);
  const [retry, setRetry] = useState(0);
  const version = fingerprint(board, selectedTopic, report);
  const current = useRef(version);
  const sourceEpoch = useRef(0);
  const generation = useRef(0);
  const running = useRef(false);
  const pendingProfile = useRef<(DeviceManagerSettings['profiles'][number] & {
    revision: number; assignmentId?: string; assignmentRevision?: number;
  }) | null>(null);
  const profileChoice = useRef<HTMLSelectElement>(null);
  const focusProfile = useRef(false);
  const questionBox = useRef<HTMLTextAreaElement>(null);
  const previewPanel = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => { if (projection) previewPanel.current?.focus(); }, [projection]);
  useLayoutEffect(() => {
    if (!busy && focusProfile.current) { focusProfile.current = false; profileChoice.current?.focus(); }
  }, [busy, agentId]);
  const dirty = Boolean(settings && (agentId !== (settings.agentId ?? '') || effort !== settings.effort));
  const privateWork = Boolean(settings && (dirty || planning || editing || following || busy === 'run' || busy === 'stop' ||
    projection || answer || history.length ||
    (question.trim() && question !== defaultQuestion)));
  useLayoutEffect(() => {
    onPrivateWork?.(privateWork);
    return () => onPrivateWork?.(false);
  }, [privateWork, onPrivateWork]);
  const selected = settings?.profiles.find(p => p.id === agentId);
  const unsupported = !!effort && !selected?.efforts?.includes(effort);
  const available = selected && !choosing && !dirty && !unsupported && settings;
  const blocked = Boolean(busy || editing || planning || offline || following);
  const canPlan = !agentQuestion && !runId && board.supportsWorkflowPlans && board.projectPauseState === 'active' &&
    board.columns.some(column => column.startsAgent === false);
  const quota = settings && settings.attempts >= settings.limit;
  const clear = useCallback(() => {
    setProjection(null); setApprovals([]); setAutomatic(false); setExchange(null); setChanged(false); setNotice('');
    setPrerequisite(undefined);
    setHistoryOpen(false);
  }, []);
  const cancel = useCallback(() => {
    generation.current++;
    if (running.current) void window.studio.stopDeviceManager(scope).catch(() => undefined);
    running.current = false;
  }, [scope]);
  const denied = useCallback(() => {
    cancel(); clear(); setHistory([]); setSettings(null); setQuestion(''); setBusy(null); setNotice(messages[codes.denied]);
  }, [cancel, clear]);

  useLayoutEffect(() => cancel, [cancel]);
  useLayoutEffect(() => {
    if (report && (!report.canManage || report.canAnalyze || report.workspaceId !== workspaceId || report.projectId !== projectId)) denied();
  }, [report, workspaceId, projectId, denied]);
  useLayoutEffect(() => {
    if (version === current.current) return;
    current.current = version;
    ++sourceEpoch.current;
    setHistory([]); setHistoryOpen(false);
    if (projection || answer) {
      setProjection(null); setApprovals([]); setAutomatic(false); setExchange(null); setChanged(true);
    }
  }, [version, projection, answer]);

  useLayoutEffect(() => {
    if (offline) { clear(); setHistory([]); }
  }, [offline, clear]);
  const acceptSettings = useCallback((next: DeviceManagerSettings) => {
    if (!same(scope, next) || next.deputy?.id !== profileAssignment?.id ||
      next.assignmentRevision !== profileAssignment?.revision || (next.deputy && (!next.deputy.active ||
        next.deputy.deputyId !== scope.memberId || next.deputy.expiresAt <= Date.now()))) throw new Error(codes.denied);
    const { workspaceId, projectId, memberId, agentId, effort, revision, profiles, attempts, limit, deputy, assignmentRevision } = next;
    setSettings({ workspaceId, projectId, memberId, agentId, effort, revision, profiles, attempts, limit, deputy, assignmentRevision, delegation: next.delegation });
    setAgentId(agentId ?? ''); setEffort(effort); setChoosing(false);
  }, [scope, profileAssignment?.id, profileAssignment?.revision]);
  useEffect(() => {
    const key = ++generation.current;
    const created = pendingProfile.current;
    pendingProfile.current = null;
    setBusy('load');
    void window.studio.deviceManagerSettings(scope).then(next => {
      if (key !== generation.current) return;
      acceptSettings(next);
      // Saving a local profile neither grants manager access nor assigns it to a team.
      if (!created) return;
      if (next.revision !== created.revision || next.deputy?.id !== created.assignmentId ||
        next.assignmentRevision !== created.assignmentRevision) {
        setNotice(t.selectionChanged);
      } else if (!next.profiles.some(p => p.id === created.id && p.name === created.name && p.model === created.model)) {
        setNotice(t.profileLocal);
      } else {
        focusProfile.current = true;
        setAgentId(created.id); setEffort(undefined);
      }
    }).catch(reason => {
      if (key === generation.current) { setSettings(null); setNotice(claudeReason(language, reason) ?? messages[safeCode(reason)]); }
    }).finally(() => { if (key === generation.current) setBusy(null); });
    return () => { generation.current++; };
  }, [scope, retry, acceptSettings]);

  async function act(action: 'save' | 'preview' | 'run', followUp?: { focus: ManagerFocus; text: string }, policy?: ManagerDelegation | null) {
    if (!settings || blocked || running.current) return;
    if (action !== 'save' && (!available || quota || !(followUp?.text ?? question).trim())) return;
    if (action === 'run' && !projection) return;
    if (action !== 'save' && (selectedTopic && !topic || runId && (!topic || followUp || agentQuestion))) return;
    const key = ++generation.current;
    const epoch = sourceEpoch.current;
    clear(); setBusy(action);
    try {
      if (action === 'save') {
        const next = await window.studio.saveDeviceManager({ ...scope, expectedRevision: settings.revision, agentId: agentId || null,
          ...(policy === undefined && (effort ? { effort, effortModel: selected?.model ?? undefined }
            : settings.effort ? { effort: null } : {})),
          ...(policy !== undefined && { delegation: { confirmed: true as const, revision: settings.delegation?.revision ?? 0, policy } }),
          ...(settings.deputy && { assignmentId: settings.deputy.id, assignmentRevision: settings.assignmentRevision }) });
        if (key === generation.current) acceptSettings(next);
      } else if (action === 'preview') {
        const focus = followUp?.focus ?? (topic ? { cardId: topic.id, revision: topic.revision } : undefined);
        const requested = followUp?.text ?? question.trim();
        if (focus || mentionsBoard(requested)) onBoardDiscussion?.();
        const selected = agentQuestion && { ref: agentQuestion.ref, topic: discipline, includeText };
        const next = await window.studio.previewDeviceManager({ ...scope, question: requested, ...(focus ? { focus } : {}),
          ...(runId && { runId }),
          ...(canDescribe && withDescriptions && { descriptions: true as const }),
          ...(selected && { agentQuestion: selected }) });
        if (key !== generation.current) return;
        if (!same(scope, next) || next.deputy?.id !== settings.deputy?.id ||
          next.assignmentRevision !== settings.assignmentRevision) throw new Error(codes.denied);
        if (epoch !== sourceEpoch.current || version !== current.current || next.agentId !== agentId || next.revision !== settings.revision ||
          next.effort !== effort || next.profiles.find(p => p.id === agentId)?.model !== settings.profiles.find(p => p.id === agentId)?.model ||
          (next.descriptions && !(canDescribe && withDescriptions)) ||
          next.focus?.cardId !== focus?.cardId || next.focus?.revision !== focus?.revision ||
          next.runId !== runId || (runId && (next.question !== requested || next.cards.length !== 1 ||
            next.specialists?.length || next.specialistDecision || next.memory)) ||
          JSON.stringify(next.agentQuestion) !== JSON.stringify(selected) ||
          next.agentQuestionText !== (includeText ? agentQuestion?.text : undefined) ||
          (selected && (next.question !== requested || next.specialistDecision || next.specialists?.some(offer =>
            offer.cardId !== selected.ref.cardId || offer.sourceRunId !== selected.ref.runId || offer.reviewer.managerProfile ||
            offer.task.role !== selected.topic || offer.automaticReason)))) throw new Error(codes.changed);
        if (focus) {
          const ids = sourceIds(board, focus.cardId, report);
          if (next.focusSources?.[0]?.cardId !== focus.cardId || next.focusSources.length !== next.cards.length ||
            new Set(next.focusSources.map(card => card.cardId)).size !== next.cards.length || next.focusSources.some(source =>
            !ids.has(source.cardId) || !board.cards.some(card => card.id === source.cardId && card.revision === source.revision)))
            throw new Error(codes.changed);
        }
        if (followUp) {
          if (next.question !== requested) throw new Error(codes.changed);
          current.current = fingerprint(board, followUp.focus.cardId, report);
          setHistory([]);
          setGuided(followUp.focus); setQuestion(requested);
        }
        acceptSettings(next); setProjection(next);
      } else if (projection) {
        running.current = true;
        setRequests(1 + (automatic ? projection.specialists?.filter(item => item.automaticReason).length ?? 0 : approvals.length));
        const askedAt = new Date().toISOString();
        const next = await window.studio.startDeviceManager({ ...scope, question: projection.question, approval: projection.approval,
          ...(projection.runId && { runId: projection.runId }),
          ...((projection.descriptions || projection.descriptionsUnavailable) && { descriptions: true as const }),
          ...(projection.agentQuestion && { agentQuestion: projection.agentQuestion }),
          confirmed: true, ...(projection.focus ? { focus: projection.focus } : {}), ...(automatic ? { specialistDecision: projection.specialistDecision }
            : approvals.length ? { specialistApprovals: approvals } : {}) });
        if (key !== generation.current) return;
        if (!same(scope, next)) throw new Error(codes.denied);
        if (next.runId !== runId || (runId && (next.references.length !== 1 || next.references[0] !== topicCardId ||
          next.draft || next.proposals.length || next.specialists?.length)) ||
          !!next.usesDescriptions !== usesDescriptions(projection.descriptions)) throw new Error(codes.changed);
        setSettings({ ...settings, attempts: next.attempts, limit: next.limit, delegation: next.delegation });
        if (epoch === sourceEpoch.current && version === current.current) {
          const entry = { question: projection.question, manager: selected?.name ?? '', askedAt, at: new Date().toISOString(), result: next };
          setExchange(entry);
          if (selected) setHistory(previous => [entry, ...previous.slice(0, 4)]);
        } else setChanged(true);
      }
    } catch (reason) {
      if (key !== generation.current) return;
      const code = safeCode(reason);
      if (code === codes.denied) { denied(); return; }
      if ([codes.changed, codes.profile, codes.unavailable].some(item => item === code)) setHistory([]);
      setNotice(claudeReason(language, reason) ?? messages[code]);
      if (action === 'run' || [codes.profile, codes.limit, codes.changed].some(c => c === code)) setRetry(r => r + 1);
    } finally {
      if (key === generation.current) {
        running.current = false; setBusy(null);
      }
    }
  }

  async function showHistory() {
    if (historyOpen) { setHistoryOpen(false); return; }
    if (!settings || blocked || running.current) return;
    const key = ++generation.current;
    const epoch = sourceEpoch.current;
    setBusy('history');
    try {
      const currentSettings = await window.studio.deviceManagerSettings(scope);
      if (key !== generation.current) return;
      if (!same(scope, currentSettings) || currentSettings.deputy?.id !== settings.deputy?.id ||
        currentSettings.assignmentRevision !== settings.assignmentRevision)
        throw new Error(codes.denied);
      if (epoch !== sourceEpoch.current || version !== current.current || currentSettings.agentId !== settings.agentId ||
        currentSettings.revision !== settings.revision || currentSettings.effort !== effort || !currentSettings.profiles.some(item =>
          item.id === agentId && item.name === selected?.name && item.model === selected?.model)) throw new Error(codes.changed);
      setHistoryOpen(true);
    } catch (reason) {
      if (key !== generation.current) return;
      if (safeCode(reason) === codes.denied) { denied(); return; }
      clear(); setHistory([]); setNotice(t.accessError);
    } finally { if (key === generation.current) setBusy(null); }
  }

  async function stop() {
    if (!running.current || busy === 'stop') return;
    setBusy('stop');
    try { await window.studio.stopDeviceManager(scope); }
    catch { if (running.current) { setBusy('run'); setNotice(messages[codes.stop]); } }
  }

  const compact = !!onAskPrivately && !profileOnly && !agentQuestion && !runId && !topicCardId;
  // An event below asks for this section, and work inside it never disappears.
  const [tools, setTools] = useState(!!onFocusHandoffs);
  useLayoutEffect(() => { if (onFocusHandoffs) setTools(true); }, [!!onFocusHandoffs]);
  const inFlight = busy === 'run' || busy === 'stop';
  const previous = history.filter(entry => entry.result !== answer);
  const portrait = useOwnChatPortrait(!offline && !!settings && (!!exchange || !!history.length), workspaceId, projectId, memberId);
  const stageReply = onPrepareReply && settings && answer ? (text: string, usesDescriptions?: true) => {
    const request = generation.current;
    const epoch = sourceEpoch.current;
    onPrepareReply(text, { agentId, revision: settings.revision, ...(usesDescriptions && { usesDescriptions }),
      current: () => request === generation.current && epoch === sourceEpoch.current });
  } : undefined;
  const answers = answer?.references.filter(id => !answer.specialists?.some(reply => reply.cardId === id))
    .map(id => board.cards.find(c => c.id === id)).filter(c => c !== undefined) ?? [];
  const navigation = onManagerNavigate && settings && !offline &&
    <ManagerNavigation scope={scope} navigate={onManagerNavigate} manager decisions
      topic={topic?.id} openCard={onOpenCard}
      handoffs={!agentQuestion && !runId && !onOpenRun && !!available && !!board.cards.length && board.queueState !== 'running'} />;
  const order = !profileOnly && !agentQuestion && !runId && !offline && !projection && !selectedTopic &&
    <ProjectPlanningButton scope={{ projectId, team: { workspaceId, expectedMemberId: memberId } }} className={compact ? 'secondary-button' : undefined}
      disabled={blocked} onApplied={onPlanApplied} />;
  const change = available && !projection && <button type="button" className={compact ? 'secondary-button' : 'text-button'} disabled={blocked}
    onClick={() => {
      if ((answer || history.length) && !window.confirm(entry.change)) return;
      clear(); setHistory([]); setIncludeText(false); setChoosing(true);
    }}>{compact ? managerCardText.text(language, 'Agent ändern') : t.changeProfile}</button>;
  // While somebody chooses, the saved agent still answers.
  const saved = compact && settings ? settings.profiles.find(p => p.id === settings.agentId) : undefined;
  const setup = compact ? saved && <ManagerIdentity name={saved.name} kind={saved.kind} model={saved.model} effort={settings?.effort} />
    : available && <AgentSetupLine name={selected.name} kind={selected.kind} role="management" model={selected.model}
    modelFrom={selected.model ? 'profile' : undefined} effort={effort ?? null} />;
  const reading = !settings && (busy ? <p role="status">{t.loadingProfiles}</p>
        : <button type="button" className="text-button" onClick={() => { clear(); setRetry(r => r + 1); }}>{t.reload}</button>);
  const profile = settings && <>
    {(settings.profiles.length > 0 || settings.agentId) && !(compact && available) && <div className="device-manager-profile">
      {available ? <>
        {setup}
        {selected.role && selected.role !== 'management' && <span>{agentRoleName(selected.role, language)}</span>}
        {change}
      </> : <>
      <label>{compact ? managerCardText.text(language, 'Agent') : t.fixedProfile}
        <select ref={profileChoice} value={agentId} disabled={blocked || Boolean(projection)} onChange={event => {
          const id = event.currentTarget.value;
          clear(); setAgentId(id); setEffort(id === settings.agentId ? settings.effort : undefined);
        }}>
          <option value="">{t.noAgent}</option>
          {agentId && !selected && <option value={agentId} disabled>{t.missingProfile}</option>}
          {settings.profiles.map(p => <option key={p.id} value={p.id}>{withProgram(p.name, p.kind, language)}{p.role && <> · {agentRoleName(p.role, language)}</>}{p.model ? ' · ' + p.model : ''}</option>)}
        </select>
      </label>
      {selected && <EffortSlider className="device-manager-effort" label={t.managerEffort} defaultLabel={t.default}
        levels={selected.efforts ?? []} effort={effort ?? ''} invalid={unsupported} disabled={blocked || Boolean(projection)}
        onEffort={next => { clear(); setEffort(next ? selected.efforts?.find(value => value === next) : undefined); }} />}
      {dirty ? <button className="secondary-button small" type="button" disabled={blocked || unsupported}
        onClick={() => void act('save')}>{!agentId ? t.removeManager : agentId === settings.agentId ? t.save : t.selectManager}</button>
        : null}
      {choosing && <button type="button" className="text-button" disabled={blocked} onClick={() => {
        setChoosing(false); setAgentId(settings.agentId ?? ''); setEffort(settings.effort);
      }}>{t.cancel}</button>}
      {selected && (unsupported || !selected.efforts?.length) &&
        <p className="device-manager-effort-hint" role={unsupported ? 'alert' : undefined}>
          {unsupported ? t.effortChanged : selected.model ? t.noEfforts : t.noEffortModel}
        </p>}
      </>}
    </div>}
    {!offline && <ManagerGap agentId={settings.agentId} usable={settings.profiles.map(profile => profile.id)}
      disabled={blocked} onChanged={() => { clear(); setRetry(value => value + 1); }} />}
    {!settings.profiles.length ? <div className="device-manager-create">
      <p role="status">{busy === 'load' ? t.checking
        : t.needProfile}</p>
      {!offline && typeof window.studio.saveAgent === 'function' && <MemberAgentProfile forManager disabled={blocked}
        onSaved={({ id, name, kind, model }) => {
          pendingProfile.current = { id, name, kind, model, revision: settings.revision,
            assignmentId: settings.deputy?.id, assignmentRevision: settings.assignmentRevision };
          clear(); setRetry(value => value + 1);
        }} />}
    </div> : !available && !settings.deputy && <p>{t.privacy}</p>}
  </>;
  const moments = settings && available && report && !runId && !blocked && !projection && !answer && !initialQuestion && !guided && question === defaultQuestion &&
    <ManagerMoments key={settings.deputy?.id ?? memberId} scope={scope} settings={settings} report={report}
      board={board} topicId={topicCardId} onOpenCard={onOpenCard}
      onAsk={quota ? undefined : (focus, text) => { setTools(true); void act('preview', { focus, text }); }} />;
  const work = settings && <>
    {available && !settings.deputy && !projection && !agentQuestion && !runId &&
      <ManagerDelegationControls key={[settings.revision, settings.delegation?.revision].join('/')} settings={settings}
        disabled={blocked} save={policy => void act('save', undefined, policy)} />}
    {!board.cards.length && available && !profileOnly && !topicCardId && <>
      <p>{t.firstSteps}</p>
      <div className="device-manager-actions">
        {!question.trim() && !projection && !answer && <button type="button" className="text-button" disabled={blocked}
          onClick={() => { setQuestion(entry.question); questionBox.current?.focus(); }}>{entry.start}</button>}
        {onManagerNavigate && <button type="button" className="text-button" disabled={blocked}
          onClick={() => onManagerNavigate('board', scope)}>{entry.board}<ArrowUpRight size={14} aria-hidden /></button>}
      </div>
    </>}
    {!profileOnly && available && <>
      {onOpenRun && report && !offline && !editing && !planning && !busy && !projection && !answer && !selectedTopic &&
        board.queueState !== 'running' && typeof window.studio.deviceManagerFollowup === 'function' &&
        <ManagerFollowups key={[settings.revision, settings.delegation?.revision].join('/')} settings={settings} board={board} onOpenRun={onOpenRun} onBusy={setFollowing}
          members={members} onOpenCard={onOpenCard} onPrivateAnswers={onPrivateAnswers} onFocusHandoffs={onFocusHandoffs}
          onBudget={(attempts, delegation) => setSettings(current => current ? { ...current, attempts, delegation } : current)} />}
      {!compact && moments}
      {guided && !projection && <div><button type="button" className="text-button" disabled={blocked}
        onClick={() => { clear(); setGuided(undefined); setQuestion(defaultQuestion); }}>{label('clear')}</button></div>}
      {selectedTopic && (topic ? <div><strong><bdi>{topic.title}</bdi> · {t.revision} {topic.revision}</strong>
        {!agentQuestion && !runId && <p>{t.topicHint}</p>}</div> : <p role="alert">{t.topicMissing}</p>)}
      {agentQuestion && !projection && <div className="device-manager-profile agent-question-controls">
        <label>{clarify('topic')}
          <select disabled={blocked} value={discipline} onChange={event => {
            clear(); setDiscipline(event.currentTarget.value as AgentQuestionAdvice['topic']);
          }}>
            <option value="coordination">{clarify('coordination')}</option>
            <option value="design">{t.designReview}</option>
            <option value="disclosure">{t.securityReview}</option>
          </select>
        </label>
        <label><input type="checkbox" checked={includeText} disabled={blocked}
          onChange={event => { clear(); setIncludeText(event.currentTarget.checked); }} />{clarify('include')}</label>
        <p>{clarify('privacy')}</p>
      </div>}
      {!agentQuestion && !runId && topic && !projection && !answer && <>
        <DirectRunSupplement scope={scope} board={board} card={topic} settings={settings}
          disabled={Boolean(busy || editing || offline)} onEditing={setPlanning} />
        <TeamRunSupplement workspaceId={workspaceId} projectId={projectId} expectedMemberId={memberId}
          cardId={topic.id} link={topic.supplement} offline={offline} />
      </>}
      {!agentQuestion && !runId && !selectedTopic && !offline && !projection && !answer &&
        <ManagerPrompts scope={{projectId,team:{workspaceId,expectedMemberId:memberId}}}
          project={board.projectName} hasCards={board.cards.some(card => !card.completedAt)} partial={board.truncated}
          disabled={blocked || !!quota} text={question} pristine={!questionEdited && !initialQuestion && question === defaultQuestion}
          onDraft={text => { clear(); setQuestionEdited(true); setQuestion(text); questionBox.current?.focus(); }}
          onPlanApplied={onPlanApplied} />}
      {projection ? <div tabIndex={-1} ref={previewPanel}><Projection preview={projection} /></div> : <label>{t.projectQuestion}
        <textarea rows={2} ref={questionBox} maxLength={600} disabled={blocked}
          placeholder={board.cards.length ? t.cardQuestion : t.help}
          value={question} onChange={event => { clear(); setQuestionEdited(true); setQuestion(event.currentTarget.value); }} />
      </label>}
      {canDescribe && !projection && <DescriptionChoice checked={withDescriptions} disabled={blocked} shareable={mayProtect && !!onPrepareReply}
        onChange={checked => { clear(); setWithDescriptions(checked); }} />}
      {!agentQuestion && !runId && !offline && (!projection || answer) &&
        <ManagerMeeting scope={scope} question={question} cardId={selectedTopic} disabled={blocked}
          onEditing={setPlanning} />}
      {canPlan && !projection && !answer && (initialQuestion || question !== defaultQuestion) &&
        <ConversationPlanButton disabled={blocked} scope={{ projectId, team: { workspaceId, expectedMemberId: memberId } }}
          goal={question} />}
      {!!projection?.specialists?.length && <TeamSpecialistChoices offers={projection.specialists}
        delegationBlocked={projection.delegationBlocked}
        automatic={automatic} onAutomatic={value => { setApprovals([]); setAutomatic(value); }}
        selected={approvals} change={setApprovals} disabled={blocked}
        remaining={projection.limit - projection.attempts} />}
      <div className="device-manager-actions">
        {inFlight ? <>
          <button type="button" className="secondary-button small" onClick={() => void stop()} disabled={busy === 'stop'}>
            <Square size={13} aria-hidden="true" />{t.stop}</button>
          <span role="status">{busy === 'stop' ? t.stopping : requests > 1
            ? t.coordinating + ' · ' + t.upTo + ' ' + requests + ' ' + t.specialistCost
            : board.cards.length ? t.reviewing : t.answering}</span>
        </> : <>
          {projection ? <>
            <button type="button" className="primary-button small" disabled={blocked || Boolean(quota)}
              onClick={() => void act('run')}>{t.send}</button>
            <button type="button" className="text-button" disabled={blocked} onClick={() => {
              clear(); requestAnimationFrame(() => questionBox.current?.focus());
            }}>{t.editQuestion}</button>
          </> : <button type="button" className="secondary-button small"
            disabled={blocked || Boolean(quota) || !question.trim() || Boolean(selectedTopic && !topic)}
            onClick={() => void act('preview')}>{busy === 'preview' ? t.loadingData : t.previewAction}</button>}
          <span>{settings.attempts} {t.of} {settings.limit} {t.requests}</span>
        </>}
      </div>
      {quota && <div>
        <p role="status">{t.limitHint}</p>
        <button type="button" className="text-button" disabled={blocked} onClick={() => {
          setNotice(''); setRetry(r => r + 1);
        }}>{t.refreshLimit}</button>
      </div>}
      {!answer && prerequisite ? <div role="status" className="device-manager-actions">
        {prerequisite.state === 'created' ? <>
          <strong>{plan('created')} · #{prerequisite.cardId.slice(0, 8)}</strong>
          {onOpenCard && <button type="button" className="text-button"
            onClick={() => onOpenCard(prerequisite.cardId)}>{plan('open')}</button>}
        </> : prerequisite.state === 'saving' ? t.saving : plan(prerequisite.state)}
      </div> : changed && <p role="status">{t.cardsChanged}</p>}
      {!!previous.length && <section className="manager-consultations">
        <button type="button" className="text-button" disabled={blocked} aria-expanded={historyOpen}
          onClick={() => void showHistory()}>{t.adviceHistory} · {previous.length}</button>
        {busy === 'history' && <p role="status">{t.checkingAccess}</p>}
        {historyOpen && <>
          <p>{t.ephemeral}</p>
          {previous.map(({ question, manager, askedAt, at, result }, index) => <details key={at + index}>
          <summary><ChatStamp role="user" picture={portrait} at={askedAt} before={previous[index - 1]?.at} />{question}</summary>
          <ChatStamp role="manager" name={t.replyFrom + ' ' + manager} at={at} before={askedAt} />
          <p><ModelAnswerText text={result.answer} /></p>
          {!!result.specialists?.length && <TeamSpecialistResults replies={result.specialists}
            disabled={blocked} onOpenCard={onOpenCard} />}
          <p>{result.references.map(id => board.cards.find(card => card.id === id)?.title).filter(Boolean).join(' · ')}</p>
          <ConsultationUsage result={result} manager={manager} />
        </details>)}
          <button type="button" className="text-button" onClick={() => { setHistory([]); setHistoryOpen(false); }}>{t.clearHistory}</button>
        </>}
      </section>}
      {answer && <div className="device-manager-answer">
        {exchange && !agentQuestion && <><ChatStamp role="user" picture={portrait} at={exchange.askedAt} /><p dir="auto">{exchange.question}</p></>}
        <ChatStamp role="manager" name={t.replyFrom + ' ' + (exchange?.manager ?? selected.name)}
          at={exchange?.at} before={agentQuestion ? undefined : exchange?.askedAt} />
        <p role="status"><ModelAnswerText text={answer.answer} /></p>
        {canPlan &&
          <ConversationPlanButton disabled={blocked} scope={{ projectId, team: { workspaceId, expectedMemberId: memberId } }}
            goal={answer.usesDescriptions ? question : [question, answer.answer].join('\n\n')} />}
        {!agentQuestion && !runId && <ManagerPlanAction board={board} scope={scope} settings={settings} answer={answer} topicCardId={selectedTopic}
          onPrerequisite={update => setPrerequisite(previous => update.state === 'saving' ||
            previous?.mutationId === update.mutationId ? update : previous)}
          disabled={Boolean(busy || editing || offline)} onOpenCard={onOpenCard} onEditing={setPlanning} />}
        {!!answer.specialists?.length && <TeamSpecialistResults replies={answer.specialists} disabled={blocked}
          onOpenCard={onOpenCard} topicCardId={topicCardId} onPrepareReply={stageReply} />}
        {answer.usesDescriptions && !(mayProtect && stageReply) ? <p>{describe('Die Antwort nutzt Kartenbeschreibungen. Nicht alle im Team dürfen sie lesen, deshalb bleibt sie bei dir.')}</p> : stageReply && <div>
          <button type="button" className="secondary-button small" disabled={blocked}
            onClick={() => stageReply(answer.answer, answer.usesDescriptions)}>{t.draftReply}</button>
          <p>{answer.usesDescriptions ? describe('Den Text sehen im Team nur Mitglieder, die Agenten starten dürfen. Alle anderen sehen nur, dass es eine Antwort gibt.')
            : t.draftHint}</p>
        </div>}
        {answers.length > 0 && <div className="device-manager-sources">
          {answers.map(card => onOpenCard ? <button key={card.id} type="button" className="text-button"
              disabled={editing || planning} onClick={() => onOpenCard(card.id)}>{card.title}<ArrowUpRight size={14} aria-hidden="true" /></button>
            : <span key={card.id}>{card.title}</span>)}
        </div>}
        {!agentQuestion && !runId && board.cards.length > 0 && <p>{answer.proposals.length ? t.review
          : t.noProposal}</p>}
        <ConsultationUsage result={answer} manager={selected.name} />
      </div>}
    </>}
  </>;
  return <>
    {compact ? <>
      <section className="team-manager-card device-manager-card" aria-label={t.device}>
        <ManagerCardHead identity={setup} place={saved ? managerCardText.text(language, 'läuft auf diesem Gerät') : settings && managerCardText.text(language, 'Noch kein Agent gewählt')}>{order}{change}</ManagerCardHead>
        {settings?.deputy && <p><DeputyIdentity assignment={settings.deputy} /> · {deputyLabels(language)('personal')}</p>}
        <div className="device-manager">{profile}{reading}{notice && !tools && <p role="alert">{notice}</p>}</div>
        {!!settings?.profiles.length && !choosing && !offline && <ManagerAsk onAsk={onAskPrivately} disabled={blocked} hint={managerCardText.text(language, 'Nur du siehst Frage und Antwort.')} />}
        {moments && <div className="device-manager">{moments}</div>}
      </section>
      {children}
      <h3 className="manager-tools-title">{managerCardText.text(language, 'Werkzeuge und Einstellungen')}</h3>
      {available && <details className="manager-section" open={tools} onToggle={event => {
        if (event.target === event.currentTarget) setTools(event.currentTarget.open);
      }}>
        <summary>{managerCardText.text(language, 'Fachfragen und Vorschau')}</summary>
        <div className="device-manager">
          <header><p>{managerCardText.text(language, 'Vor dem Senden sehen, was der Agent erhält, oder Design und Sicherheit prüfen lassen.')}</p>{navigation}</header>
          {work}
          {notice && tools && <p role="alert">{notice}</p>}
        </div>
      </details>}
    </> : <section className="device-manager" aria-label={t.device}>
      <header>
        <h3>{profileOnly ? t.privateTeam : t.device}</h3>
        <span><LockKeyhole size={13} aria-hidden="true" /> {t.onlyYou}</span>
        {navigation}
      </header>
      {order}
      {settings?.deputy && <p><DeputyIdentity assignment={settings.deputy} /> · {deputyLabels(language)('personal')}</p>}
      {settings ? <>{profile}
        {profileOnly && available && <p>{t.openChat}{t.privateAction.replace('{name}', () => selected.name)}{t.privateSuffix}</p>}
        {work}</> : reading}
      {notice && <p role="alert">{notice}</p>}
    </section>}
    {!agentQuestion && !runId && !profileOnly && settings && board.cards.length > 0 && <TeamManagerCoordination workspaceId={workspaceId} projectId={projectId} memberId={memberId} standalone closed={compact}
      deviceSuggestions={answer?.proposals} board={board} offline={offline} refresh={0} onOverview={setReport}
        cardEditing={Boolean(busy || projection || choosing || planning || following)} onEditing={setEditing} onOpenCard={onOpenCard}
      onSelect={id => onOpenCard?.(id)} onSaved={() => { clear(); setHistory([]); }} onAccessDenied={denied} />}
  </>;
}
