import { useUiLanguage } from '../ui-language';
import { teamManagerText } from './team-manager-language';
import { planningText } from './team-chat-planning-language';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ArrowLeft, Settings2 } from 'lucide-react';
import type { CollaborativeTeamBoard } from '../../main/team-remote-client';
import { DeviceTeamManager, type ReplySource } from './DeviceTeamManager';
import { managerEntry, type ManagerNavigate } from './ManagerNavigation';
import { questionEvidence, type AgentQuestionSelection, type AgentQuestionEvidence } from '../../shared/manager-agent-question';
import { agentQuestionLabel } from './agent-question-language';
import { languageLocale } from '../language';

type Props = {
  workspaceId: string; projectId: string; memberId: string;
  onBack: () => void;
  onManage?: () => void;
  initialQuestion?: string;
  initialRunId?: string;
  agentQuestion?: AgentQuestionSelection;
  topicCardId?: string | null;
  deputy?: import('../../shared/team-manager-deputy').DeputyAssignment;
  deputyRevision?: number;
  onPrepareReply?: (answer: string, sender: ReplySource) => void;
  mayProtect?: boolean;
  transferring?: boolean;
  onOpenCard?: (id: string) => void;
  onPrivateWork?: (held: boolean) => void;
  onBoardDiscussion?: () => void;
  onManagerNavigate?: ManagerNavigate;
};

/** A private question is never submitted through the team composer or copied from its draft. */
export function PrivateManagerChat({ workspaceId, projectId, memberId, onBack, onManage, onOpenCard, initialQuestion, initialRunId, topicCardId,
  onPrepareReply, mayProtect, deputy, deputyRevision, onPrivateWork, onBoardDiscussion, onManagerNavigate, agentQuestion, transferring }: Props) {
  const language = useUiLanguage();
  const t = teamManagerText[language];
  const label = agentQuestionLabel(language);
  const [evidence, setEvidence] = useState<AgentQuestionEvidence>();
  const [held, setHeld] = useState(false);
  useLayoutEffect(() => {
    onPrivateWork?.(held);
    return () => onPrivateWork?.(false);
  }, [held, onPrivateWork]);
  const [board, setBoard] = useState<CollaborativeTeamBoard | null>(null);
  const [failed, setFailed] = useState(false);
  const [planRevision, refreshPlan] = useState(0);
  const [runChanged, setRunChanged] = useState(false);
  const back = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    back.current?.focus();
    let live = true;
    let pending = false;
    const load = async () => {
      if (!live || pending) return;
      pending = true;
      try {
        const scope = { workspaceId, projectId, expectedMemberId: memberId };
        const [access, next, snapshot, muted, history] = await Promise.all([
          window.studio.teamWorkspace(workspaceId),
          window.studio.teamBoard({ workspaceId, projectId, expectedMemberId: memberId,
            ...(topicCardId ? { focusCardId: topicCardId } : {}) }),
          agentQuestion ? window.studio.teamCoordination({ ...scope, cardId: agentQuestion.ref.cardId }) : undefined,
          agentQuestion ? window.studio.listTeamTopicMutes(scope) : undefined,
          initialRunId && topicCardId ? window.studio.teamCardRunEvents({ ...scope, cardId: topicCardId, runId: initialRunId }) : undefined,
        ]);
        if (!live) return;
        const project = access.projects.find(item => item.id === projectId);
        if (!project?.canManageTask || project.archived || !project.canAcceptPlan || !project.canStartAgent ||
          access.member.id !== memberId || access.member.workspaceId !== workspaceId ||
          access.member.role !== (deputy ? 'admin' : 'owner') || access.member.revokedAt !== null ||
          (deputy && (!deputyRevision || deputy.deputyId !== memberId || !deputy.active || deputy.expiresAt <= Date.now()))) throw Error();
        if (initialRunId) {
          const card = next.cards.find(row => row.id === topicCardId);
          const same = card && (!card.memberRun || card.memberRun.runId === initialRunId) &&
            history?.events.length && history.events.every(row => row.projectId === projectId &&
              row.cardId === topicCardId && row.runId === initialRunId);
          if (!same) { setRunChanged(true); setBoard(null); return; }
        }
        setRunChanged(false);
        const current = agentQuestion && snapshot && muted && topicCardId === agentQuestion.ref.cardId
          ? questionEvidence(agentQuestion.ref, { workspaceId, projectId, memberId }, snapshot, next, muted) : undefined;
        setEvidence(current?.question.text === agentQuestion?.text ? current : undefined);
        setBoard(next); setFailed(false);
      } catch {
        if (live) { setEvidence(undefined); setBoard(null); setFailed(true); }
      } finally { pending = false; }
    };
    void load();
    const refresh = () => { if (!document.hidden) void load(); };
    const timer = setInterval(refresh, 8000);
    document.addEventListener('visibilitychange', refresh);
    return () => { live = false; clearInterval(timer); document.removeEventListener('visibilitychange', refresh); };
  }, [workspaceId, projectId, memberId, deputy?.id, deputy?.expiresAt, deputyRevision, topicCardId, initialRunId, agentQuestion, planRevision]);

  return <section className="manager-in-chat" aria-label={t.privateChat} inert={transferring}>
    <nav>
      <button ref={back} className="text-button" type="button"
        onClick={() => { if (!held || window.confirm(managerEntry[language].leave)) onBack(); }}>
        <ArrowLeft size={16} aria-hidden />{agentQuestion ? label('back') : t.backChat}</button>
      {onManage && <button className="text-button" type="button" onClick={onManage}>
        <Settings2 size={15} aria-hidden />{t.manage}</button>}
    </nav>
    {initialQuestion && !initialRunId && <p className="manager-source-line">{t.fromTeam}</p>}
    {board && initialRunId && <p className="manager-source-line">{planningText(language)('run')} <bdi>#{initialRunId}</bdi></p>}
    {agentQuestion && board && (evidence ? <section className="manager-agent-question" aria-label={label('source')}>
      <strong><bdi>{evidence.cards.find(card => card.id === evidence.question.cardId)?.title}</bdi>
        {' · '}{label('source')} #{evidence.question.runId.slice(0, 8)}</strong>
      <time dateTime={evidence.question.createdAt}>{new Date(evidence.question.createdAt).toLocaleString(languageLocale(language))}</time>
      <p><bdi>{evidence.question.text}</bdi></p>
      <p role="status">{label(evidence.status)}{evidence.answer?.fetchedAt && <time dateTime={evidence.answer.fetchedAt}>
        {new Date(evidence.answer.fetchedAt).toLocaleString(languageLocale(language))}</time>}</p>
      {evidence.answer && <p><strong><bdi>{evidence.cards.find(card => card.id === evidence.answer?.cardId)?.title}</bdi>
        {' · '}#{evidence.answer.runId.slice(0, 8)}</strong> <bdi>{evidence.answer.text}</bdi></p>}
      {onOpenCard && evidence.cards.filter(card => card.id !== topicCardId && card.active && !card.changed).map(card =>
        <button type="button" className="text-button" key={card.id} onClick={() => onOpenCard(card.id)}>
          {label('peer')} · <bdi>{card.title}</bdi></button>)}
    </section> : <p role="status">{label('changed')}</p>)}
    {board ? (!agentQuestion || evidence?.status === 'open') && <DeviceTeamManager initialQuestion={initialQuestion}
      topicCardId={topicCardId} runId={initialRunId} agentQuestion={agentQuestion}
      onPlanApplied={() => refreshPlan(revision => revision + 1)}
      onPrepareReply={agentQuestion || initialRunId ? undefined : onPrepareReply} mayProtect={mayProtect}
      board={board} workspaceId={workspaceId} projectId={projectId}
      profileAssignment={deputy && deputyRevision ? { id: deputy.id, revision: deputyRevision } : undefined}
      memberId={memberId} onOpenCard={onOpenCard} onPrivateWork={setHeld} onBoardDiscussion={onBoardDiscussion} onManagerNavigate={onManagerNavigate} />
      : runChanged ? <p role="alert">{label('changed')}</p> : failed ? <p role="alert">{t.accessError}</p>
        : <p role="status">{t.checkingAccess}</p>}
  </section>;
}
