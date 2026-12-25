import { useLayoutEffect, useState, type ComponentProps } from 'react';
import { PrivateManagerChat } from './PrivateManagerChat';
import type { OpenChatCard } from './ChatCards';
import { TeamProjectDiscussion, type ManagerDraft } from './TeamProjectDiscussion';
import type { TeamProjectMessage } from '../../shared/team-project-discussion';
import { deviceManagerErrors as codes, type DeviceManagerSettings } from '../../shared/device-manager';
import { teamPeopleText } from './team-people-language';
import { teamManagerText } from './team-manager-language';
import { planningText } from './team-chat-planning-language';
import { useUiLanguage } from '../ui-language';

type Props = ComponentProps<typeof TeamProjectDiscussion> & {
  deviceMode?: 'inline' | 'manage';
  deviceDeputyRevision?: number;
  onPrivateChange?: (active: boolean) => void;
  onPrivateWork?: (held: boolean) => void;
  onRecheck?: () => void;
  /** `start` leads to the place on the card where an agent is started. */
  onOpenCard?: OpenChatCard;
};

/** Keep one channel composer while switching to the verified owner's private manager. */
export function TeamChatChannel(props: Props) {
  return <MemberChannel key={JSON.stringify([props.workspaceId, props.projectId, props.memberId])} {...props} />;
}

function MemberChannel({ deviceMode, deviceDeputyRevision, onPrivateChange, onPrivateWork, onDeviceManager, onRecheck, onOpenCard, ...channel }: Props) {
  const { active, workspaceId, projectId, memberId, canAskManager, canPost, focusTopic, deviceDeputy } = channel;
  const language = useUiLanguage();
  const t = teamPeopleText[language];
  const manager = teamManagerText[language];
  const plan = planningText(language);
  const [device, setDevice] = useState<{ name?: string; settings: DeviceManagerSettings }>();
  const manages = device?.settings.profiles.find(profile => profile.id === device.settings.agentId);
  const [checking, setChecking] = useState(false);
  const [question, setQuestion] = useState<{ source?: TeamProjectMessage; mayProtect?: boolean; topicCardId?: string;
    agent?: import('../../shared/manager-agent-question').AgentQuestionSelection }>();
  const [dismissed, setDismissed] = useState<number>();
  // Keep the private question out of the team composer even during errors and account rechecks.
  const run = focusTopic?.intent === 'why' && focusTopic.token !== dismissed ? focusTopic : undefined;
  const [transfer, setTransfer] = useState<{ draft: ManagerDraft; verified: boolean }>();
  const [retry, setRetry] = useState(false);
  const [reveal, setReveal] = useState<import('../../shared/manager-agent-question').AgentQuestionRef>();
  const [version, setVersion] = useState(0);
  const available = !!(active && (canAskManager || deviceDeputy) && deviceMode);
  const inPrivate = !!((active && run) || (available && deviceMode === 'inline' && question));
  const draft = inPrivate && !run && transfer?.verified ? transfer.draft : undefined;
  const sameManager = (settings: DeviceManagerSettings) =>
    settings.workspaceId === workspaceId && settings.projectId === projectId && settings.memberId === memberId &&
    settings.deputy?.id === deviceDeputy?.id && settings.assignmentRevision === deviceDeputyRevision &&
    (!deviceDeputy || (settings.deputy?.active && settings.deputy.deputyId === memberId &&
      settings.deputy.ownerId === deviceDeputy.ownerId && settings.deputy.expiresAt === deviceDeputy.expiresAt &&
      settings.deputy.expiresAt > Date.now()));
  useLayoutEffect(() => {
    if (focusTopic?.intent !== 'why') setDismissed(undefined);
    setDevice(undefined);
    setChecking(false);
    setQuestion(undefined);
    setTransfer(undefined); setRetry(false);
    if (!available || !window.studio.supportsDeviceManager?.()) return;
    let live = true;
    setChecking(true);
    void window.studio.deviceManagerSettings({ workspaceId, projectId, memberId }).then(settings => {
      if (!live || !sameManager(settings)) return;
      const name = settings.profiles.find(profile => profile.id === settings.agentId)?.name;
      setDevice({ name, settings });
    }).catch(() => undefined).finally(() => { if (live) setChecking(false); });
    return () => { live = false; };
  }, [available, workspaceId, projectId, memberId, focusTopic?.token, version, deviceDeputy?.id, deviceDeputyRevision]);
  useLayoutEffect(() => { setTransfer(undefined); setRetry(false); setReveal(undefined); },
    [focusTopic?.token, canAskManager, canPost, deviceMode, deviceDeputy?.id, deviceDeputyRevision]);
  useLayoutEffect(() => {
    if (!inPrivate) { onPrivateChange?.(false); return; }
    onPrivateChange?.(true);
    return () => onPrivateChange?.(false);
  }, [inPrivate, onPrivateChange]);

  const back = () => {
    if (run) setDismissed(run.token);
    setTransfer(undefined); setRetry(false);
    setReveal(question?.agent?.ref);
    setQuestion(undefined);
    setVersion(value => value + 1);
    onRecheck?.();
  };
  // Keep the paid private result mounted until a fresh, authorized channel
  // read can accept the draft. No message is sent by this transition.
  useLayoutEffect(() => {
    if (!transfer || transfer.verified || !inPrivate) return;
    let live = true;
    const { sender } = transfer.draft;
    void Promise.all([window.studio.teamWorkspace(workspaceId),
      window.studio.deviceManagerSettings({ workspaceId, projectId, memberId })]).then(([access, settings]) => {
      if (!live) return;
      const project = access.projects.find(item => item.id === projectId);
      const name = settings.profiles.find(profile => profile.id === sender.agentId)?.name;
      if (!sender.current() || access.member.id !== memberId || access.member.workspaceId !== workspaceId ||
        access.member.revokedAt !== null || access.member.role !== (deviceDeputy ? 'admin' : 'owner') ||
        !project?.canEditDraft || !project.canManageTask || !project.canAcceptPlan || !project.canStartAgent || project.archived ||
        !sameManager(settings) || !name || settings.agentId !== sender.agentId || settings.revision !== sender.revision) {
        back(); return;
      }
      setDevice({ name, settings });
      setTransfer({ ...transfer, verified: true });
    }).catch(reason => {
      if (!live) return;
      if (String(reason).includes(codes.denied) || /Team access was revoked|Team action is not permitted|Team account changed/.test(String(reason)))
        back();
      else { setTransfer(undefined); setRetry(true); }
    });
    return () => { live = false; };
  }, [transfer, inPrivate, workspaceId, projectId, memberId, deviceDeputy?.id, deviceDeputyRevision]);
  const source = !run ? question?.source : undefined;
  const runReady = run && run.cardId && run.runId && (run.draft?.length ?? 0) <= 600 &&
    channel.focusBoard?.cards.some(card => card.id === run.cardId) && available && deviceMode === 'inline' &&
    device?.name && sameManager(device.settings);
  return <>
    {inPrivate && (transfer || retry) && <p role="status">{transfer ? t.loading : t.draftRetry}</p>}
    {inPrivate && (run && !runReady ? <section className="manager-in-chat" aria-label={manager.privateChat}>
      <nav><button type="button" className="text-button" onClick={back}>{manager.backChat}</button></nav>
      {checking ? <p role="status">{manager.checkingAccess}</p> : <p role="alert">{plan('privateUnavailable')}</p>}
    </section> : <PrivateManagerChat key={run?.token} workspaceId={workspaceId} projectId={projectId} memberId={memberId}
      onManage={onDeviceManager} onOpenCard={onOpenCard} onBack={back} deputy={deviceDeputy}
      onPrivateWork={onPrivateWork} onBoardDiscussion={channel.onBoardDiscussion} onManagerNavigate={channel.onManagerNavigate}
      deputyRevision={deviceDeputyRevision} agentQuestion={run ? undefined : question?.agent}
      topicCardId={run?.cardId ?? source?.topicCardId ?? question?.topicCardId}
      initialRunId={run?.runId ?? undefined}
      initialQuestion={run ? run.draft?.trim() || plan('whyRun') : source?.body.replace(/\s+/gu, ' ').trim()}
      transferring={!!transfer} mayProtect={question?.mayProtect}
      onPrepareReply={source && canPost ? (answer, sender) => {
        setRetry(false);
        setTransfer({ draft: { source, memberId, workspaceId, answer, sender }, verified: false });
      } : undefined} />)}
    <TeamProjectDiscussion {...channel} active={active && (!inPrivate || !!draft)} onOpenCard={onOpenCard} deviceDeputyRevision={deviceDeputyRevision}
      checkingDevice={checking} runSettings={available && device?.name && sameManager(device.settings) ? device.settings : undefined}
      focusTopic={focusTopic?.intent === 'why' ? { cardId: focusTopic.cardId, token: focusTopic.token } : focusTopic}
      revealAgentQuestion={reveal} onRevealed={() => setReveal(undefined)}
      onDeviceManager={available && device ? (deviceMode === 'inline' ? () => setQuestion({}) : onDeviceManager) : undefined}
      onDiscussCard={available && device && deviceMode === 'inline' ? topicCardId => setQuestion({ topicCardId }) : undefined}
      onClarify={available && device && deviceMode === 'inline'
        ? agent => setQuestion({ agent, topicCardId: agent.ref.cardId }) : undefined}
      onDiscussMessage={available && device?.name && deviceMode === 'inline' ? (message, mayProtect) => setQuestion({ source: message, mayProtect }) : undefined}
      deviceManager={manages && { name: manages.name, kind: manages.kind, model: manages.model, effort: device!.settings.effort ?? null }} managerDraft={draft}
      onManagerChosen={() => setVersion(value => value + 1)}
      onDraftHandled={result => {
        setTransfer(undefined);
        if (result === 'retry') setRetry(true);
        else if (result === 'denied') back();
        else setQuestion(undefined);
      }} />
  </>;
}
