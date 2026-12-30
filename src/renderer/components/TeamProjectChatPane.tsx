import { useUiLanguage } from '../ui-language';
import { shownFailure } from '../phrase-book';
import { projectChatText } from './project-chat-language';
import { isUnanswered } from '../failure-text';
import { requireProjectMember } from '../project-member';
import { useLayoutEffect, useRef, useState } from 'react';
import { TeamChatChannel } from './TeamChatChannel';
import type { TeamTopicFocus } from './TeamProjectDiscussion';
import type { CollaborativeTeamBoard } from '../../main/team-remote-client';
import type { TeamPresenceMember } from '../../shared/team-presence';
import type { ManagerNavigate } from './ManagerNavigation';
import { useTeamManagerDeputy } from './TeamManagerDeputy';
import type { ResultWay } from '../chat-card-state';
import type { OpenChatCard } from './ChatCards';

const messageOf = (reason: unknown) => reason instanceof Error ? reason.message : String(reason);
type Access = { workspaceId: string; projectId: string; memberId: string; deputyEligible: boolean; canPost: boolean; canPropose: boolean; canAskManager: boolean;
  canUseDescriptions: boolean; resultWay: Omit<ResultWay, 'people'>;
  focusToken?: number; focusBoard?: CollaborativeTeamBoard;
  deviceEligible: boolean; canDecide: boolean; canAddCards: boolean; archived: boolean; topicCards: Array<{ id: string; title: string }> };
function deviceEligible(project: { archived?: boolean; canAcceptPlan: boolean; canManageTask: boolean; canStartAgent: boolean }) {
  return !project.archived && project.canAcceptPlan && project.canManageTask && project.canStartAgent;
}
/** `here`: the team runs on this device, so its owner has every result right here. */
const resultWayOf = (workspace: { resultPickup?: true; noResultPickup?: true; memberCorrections?: true; member: { role: string } },
  project: { canShareResult: boolean; canStartAgent: boolean; archived?: boolean; memberCorrections?: true }, here: boolean): Access['resultWay'] => {
  const memberCorrections = workspace.resultPickup && (workspace.memberCorrections || project.memberCorrections) && !workspace.noResultPickup && workspace.member.role !== 'owner';
  const maySend = project.canShareResult && (!memberCorrections || (project.canStartAgent && !project.archived));
  return { pickup: workspace.resultPickup || here && workspace.member.role === 'owner' ? 'open' : workspace.noResultPickup ? 'closed' : undefined,
    maySend, ...(memberCorrections && maySend && { memberCorrections: true }) };
};
interface Props {
  projectId: string;
  remoteWorkspaceId?: string;
  expectedWorkspaceId?: string;
  expectedMemberId?: string;
  active: boolean;
  focusTopic?: TeamTopicFocus | null;
  onDeviceManager?: () => void;
  onPrivateChange?: (active: boolean) => void;
  onPrivateWork?: (held: boolean) => void;
  onQuestionWork?: (held: boolean) => void;
  onDraftWork?: (held: boolean) => void;
  onBoardDiscussion?: () => void;
  onManagerNavigate?: ManagerNavigate;
  /** Opens the private conversation with the manager. */ onAskPrivately?: (question: string, cardId: string | null) => void;
  onOpenCard?: OpenChatCard;
  /** Who has this project in front of them. Undefined while nobody knows. */
  viewers?: readonly TeamPresenceMember[];
  /** Shows only the conversation of this card, inside the card itself. */
  onlyCard?: string;
  /** Leads from the card to the whole team chat. Unsent text goes along. */
  onOpenChat?: (topicCardId: string | null, draft?: string) => void | false;
}

/** Never resolve a remote project through a potentially unrelated local project with the same ID. */
export function TeamProjectChatPane({ projectId, remoteWorkspaceId, expectedWorkspaceId, expectedMemberId, active, focusTopic, onDeviceManager, onPrivateChange, onOpenCard, onPrivateWork, onManagerNavigate, onAskPrivately, onQuestionWork, onDraftWork, onBoardDiscussion, viewers, onlyCard, onOpenChat }: Props) {
  const language = useUiLanguage();
  const t = projectChatText[language];
  const [access, setAccess] = useState<Access | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  const repeating = useRef(false);
  const handoff = useRef<{ token: number; projectId: string; workspaceId: string; memberId: string } | undefined>(undefined);

  useLayoutEffect(() => {
    if (!focusTopic?.intent && !focusTopic?.draft) handoff.current = undefined;
    if (!active) { setLoading(true); return; }
    let current = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    // An attempt after an outage runs in the background. The note stays until somebody answers.
    if (repeating.current) repeating.current = false;
    else { setLoading(true); setError(''); }
    const later = () => {
      timer = setTimeout(() => {
        if (document.hidden) { later(); return; }
        repeating.current = true; setRetry(value => value + 1);
      }, 4_000);
    };
    void (async () => {
      try {
        const workspaceId = remoteWorkspaceId ?? (await window.studio.teamProjectLink(projectId))?.workspaceId;
        if (!current) return;
        if (expectedWorkspaceId && workspaceId !== expectedWorkspaceId) throw new Error(t.accessChanged);
        if (!workspaceId) { setAccess(null); setError(''); setLoading(false); return; }
        const workspace = await window.studio.teamWorkspace(workspaceId);
        if (!current) return;
        const project = workspace.projects.find((item) => item.id === projectId);
        requireProjectMember(workspace.member, workspaceId, expectedMemberId);
        const memberId = workspace.member.id;
        if (!project || !memberId) throw new Error(t.unavailable);
        if (focusTopic?.intent || focusTopic?.draft) {
          const previous = handoff.current;
          if (previous?.token === focusTopic.token && (previous.workspaceId !== workspaceId ||
            previous.projectId !== projectId || previous.memberId !== memberId)) throw new Error(t.accessChanged);
          handoff.current = { token: focusTopic.token, workspaceId, projectId, memberId };
        }
        // The conversation of one card needs no other titles.
        const board = onlyCard ? undefined : await window.studio.teamBoard({ workspaceId, projectId, expectedMemberId: memberId,
          ...(focusTopic?.cardId ? { focusCardId: focusTopic.cardId } : {}) });
        if (!current) return;
        if (focusTopic?.intent || focusTopic?.draft) {
          // A work handoff may carry unsent text. Do not mount that draft for
          // a different reader or after a rights change during the board read.
          const checked = await window.studio.teamWorkspace(workspaceId);
          if (!current) return;
          requireProjectMember(checked.member, workspaceId, memberId);
          const now = checked.projects.find(row => row.id === projectId);
          if (!now || now.archived || checked.member.role !== workspace.member.role ||
            now.canEditDraft !== project.canEditDraft || now.canProposePlan !== project.canProposePlan ||
            deviceEligible(now) !== deviceEligible(project))
            throw new Error(t.accessChanged);
        }
        const owner = workspace.member.role === 'owner' && !project.archived;
        setAccess({ workspaceId, projectId, memberId, canPost: project.canEditDraft, canPropose: project.canProposePlan,
          focusToken: focusTopic?.token, focusBoard: focusTopic?.intent && !project.archived ? board : undefined,
          archived: !!project.archived, canDecide: (owner || workspace.member.role === 'admin') && project.canAcceptPlan, canAddCards: (owner || workspace.member.role === 'admin') && project.canManageTask,
          deputyEligible: workspace.member.role === 'admin' && deviceEligible(project), deviceEligible: deviceEligible(project),
          canAskManager: owner, canUseDescriptions: project.canStartAgent, resultWay: resultWayOf(workspace, project, !remoteWorkspaceId), topicCards: board?.cards.map(({ id, title }) => ({ id, title })) ?? [] });
        setError(''); setLoading(false);
      } catch (reason) {
        if (!current) return;
        const message = messageOf(reason);
        setAccess(null); setError(message); setLoading(false);
        // A refusal is an answer. Only a server that did not answer is asked again.
        if (isUnanswered(message)) later();
      }
    })();
    return () => { current = false; clearTimeout(timer); };
  }, [projectId, remoteWorkspaceId, expectedWorkspaceId, expectedMemberId, active, onlyCard, focusTopic?.token, retry]);

  // A conversation can remain open while the saved identity or the member's role changes.
  // Never substitute a different person into the existing composer.
  const workspaceId = access?.workspaceId;
  const memberId = access?.memberId;
  useLayoutEffect(() => {
    if (!active || loading || !workspaceId || !memberId) return;
    let current = true;
    let pending = false;
    const refresh = async () => {
      if (pending || document.hidden) return;
      pending = true;
      try {
        const workspace = await window.studio.teamWorkspace(workspaceId);
        if (!current) return;
        const project = workspace.projects.find(item => item.id === projectId);
        if (!project || workspace.member.revokedAt || workspace.member.id !== memberId ||
          (workspace.member.workspaceId && workspace.member.workspaceId !== workspaceId)) {
          setAccess(null);
          setError(t.accessChanged);
          return;
        }
        const owner = workspace.member.role === 'owner' && !project.archived;
        const eligible = deviceEligible(project);
        const deputyEligible = workspace.member.role === 'admin' && eligible;
        const canDecide = (owner || workspace.member.role === 'admin') && project.canAcceptPlan, canAddCards = (owner || workspace.member.role === 'admin') && project.canManageTask, resultWay = resultWayOf(workspace, project, !remoteWorkspaceId);
        setAccess(previous => previous?.workspaceId === workspaceId && previous.memberId === memberId &&
          (previous.canPost !== project.canEditDraft || previous.canPropose !== project.canProposePlan ||
          previous.archived !== !!project.archived || previous.canDecide !== canDecide || previous.canAddCards !== canAddCards || previous.canUseDescriptions !== project.canStartAgent || previous.resultWay.pickup !== resultWay.pickup || previous.resultWay.maySend !== resultWay.maySend ||
          previous.resultWay.memberCorrections !== resultWay.memberCorrections ||
            previous.canAskManager !== owner || previous.deputyEligible !== deputyEligible || previous.deviceEligible !== eligible)
          ? { ...previous, canPost: project.canEditDraft, canPropose: project.canProposePlan, canAskManager: owner,
            canUseDescriptions: project.canStartAgent, resultWay, deputyEligible, deviceEligible: eligible, canDecide, canAddCards, archived: !!project.archived } : previous);
      } catch {
        // The conversation independently blocks all actions after a failed authenticated read.
      } finally { pending = false; }
    };
    const timer = setInterval(refresh, 4_000);
    document.addEventListener('visibilitychange', refresh);
    return () => { current = false; clearInterval(timer); document.removeEventListener('visibilitychange', refresh); };
  }, [active, loading, workspaceId, projectId, memberId]);

  const deputy = useTeamManagerDeputy({ workspaceId: workspaceId ?? '', projectId, memberId: memberId ?? '' },
    Boolean(remoteWorkspaceId && remoteWorkspaceId === workspaceId && projectId === access?.projectId &&
      (!expectedMemberId || expectedMemberId === memberId) && active && !error && access.deputyEligible && window.studio.supportsDeviceManager?.()));
  return <section className="project-chat-team-pane" aria-label={t.teamProjectChat}>
    {loading && active ? <p role="status">{t.checkAccess}</p> : null}
    {error ? <p className="inline-error" role="alert">{shownFailure(language, error)} <button type="button" className="text-button"
      onClick={() => setRetry(value => value + 1)}>{t.retry}</button></p> : null}
    {!loading && !error && !access ? <p>{t.localHint}</p> : null}
    {access && access.projectId === projectId && (!remoteWorkspaceId || access.workspaceId === remoteWorkspaceId) &&
      (!expectedWorkspaceId || access.workspaceId === expectedWorkspaceId) && (!expectedMemberId || access.memberId === expectedMemberId) &&
      <div hidden={!active || loading} className="project-chat-authorized">
      <TeamChatChannel workspaceId={access.workspaceId} projectId={projectId} memberId={access.memberId}
        canPost={!access.archived && access.canPost} canPropose={!access.archived && access.canPropose} canAskManager={access.canAskManager}
        canUseDescriptions={!access.archived && access.canUseDescriptions} resultWay={access.resultWay}
        canPlanProject={access.canDecide && access.deviceEligible} canAddCards={!access.archived && access.canAddCards}
        onPrivateWork={onPrivateWork} onQuestionWork={onQuestionWork} onDraftWork={onDraftWork} onBoardDiscussion={onBoardDiscussion}
        onManagerNavigate={remoteWorkspaceId && !access.archived ? onManagerNavigate : undefined}
        onAskPrivately={access.archived ? undefined : onAskPrivately}
        localOwner={!remoteWorkspaceId && access.canAskManager}
        focusTopic={access.focusToken === focusTopic?.token ? focusTopic : null} focusBoard={access.focusBoard}
        deviceDeputy={deputy.acting} deviceMode={remoteWorkspaceId && access.deviceEligible ? (onPrivateChange ? 'inline' : 'manage') : undefined}
        deviceDeputyRevision={deputy.acting ? deputy.current?.revision : undefined}
        onDeviceManager={onDeviceManager} onPrivateChange={onPrivateChange}
        onRecheck={() => setRetry(value => value + 1)} onOpenCard={onOpenCard} viewers={viewers} onlyCard={onlyCard} onOpenChat={onOpenChat}
        topicCards={access.topicCards} active={active && !loading} />
    </div>}
  </section>;
}
