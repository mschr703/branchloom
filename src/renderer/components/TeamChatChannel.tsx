import { useLayoutEffect, useState, type ComponentProps } from 'react';
import { PrivateManagerChat } from './PrivateManagerChat';
import { TeamProjectDiscussion, type ManagerDraft } from './TeamProjectDiscussion';
import type { TeamProjectMessage } from '../../shared/team-project-discussion';

type Props = ComponentProps<typeof TeamProjectDiscussion> & {
  deviceMode?: 'inline' | 'manage';
  deviceDeputyRevision?: number;
  onPrivateChange?: (active: boolean) => void;
  onPrivateWork?: (held: boolean) => void;
  onRecheck?: () => void;
  onOpenCard?: (id: string) => void;
};

/** Keep one channel composer while switching to the verified owner's private manager. */
export function TeamChatChannel(props: Props) {
  return <MemberChannel key={JSON.stringify([props.workspaceId, props.projectId, props.memberId])} {...props} />;
}

function MemberChannel({ deviceMode, deviceDeputyRevision, onPrivateChange, onPrivateWork, onDeviceManager, onRecheck, onOpenCard, ...channel }: Props) {
  const { active, workspaceId, projectId, memberId, canAskManager, canPost, focusTopic, deviceDeputy } = channel;
  const [device, setDevice] = useState<{ name?: string; version: number }>();
  const [question, setQuestion] = useState<{ source?: TeamProjectMessage; topicCardId?: string }>();
  const [draft, setDraft] = useState<ManagerDraft>();
  const [version, setVersion] = useState(0);
  const available = !!(active && (canAskManager || deviceDeputy) && deviceMode);
  const inPrivate = !!(available && deviceMode === 'inline' && question);
  useLayoutEffect(() => {
    setDevice(undefined);
    setQuestion(undefined);
    if (!available || !window.studio.supportsDeviceManager?.()) return;
    let live = true;
    void window.studio.deviceManagerSettings({ workspaceId, projectId, memberId }).then(settings => {
      if (!live) return;
      if (settings.workspaceId !== workspaceId || settings.projectId !== projectId || settings.memberId !== memberId ||
        settings.deputy?.id !== deviceDeputy?.id || settings.assignmentRevision !== deviceDeputyRevision ||
        (deviceDeputy && (!settings.deputy?.active || settings.deputy.deputyId !== memberId ||
          settings.deputy.ownerId !== deviceDeputy.ownerId || settings.deputy.expiresAt !== deviceDeputy.expiresAt ||
          settings.deputy.expiresAt <= Date.now()))) { setDraft(undefined); return; }
      const name = settings.profiles.find(profile => profile.id === settings.agentId)?.name;
      if (!name) setDraft(undefined);
      setDevice({ name, version });
    }).catch(() => { if (live) setDraft(undefined); });
    return () => { live = false; };
  }, [available, workspaceId, projectId, memberId, focusTopic?.token, version, deviceDeputy?.id, deviceDeputyRevision]);
  useLayoutEffect(() => { setDraft(undefined); }, [focusTopic?.token, canAskManager, canPost, deviceMode, deviceDeputy?.id, deviceDeputyRevision]);
  useLayoutEffect(() => {
    if (!inPrivate) { onPrivateChange?.(false); return; }
    onPrivateChange?.(true);
    return () => onPrivateChange?.(false);
  }, [inPrivate, onPrivateChange]);

  const back = () => {
    setQuestion(undefined);
    setVersion(value => value + 1);
    onRecheck?.();
  };
  const source = question?.source;
  return <>
    {inPrivate && <PrivateManagerChat workspaceId={workspaceId} projectId={projectId} memberId={memberId}
      onManage={onDeviceManager} onOpenCard={onOpenCard} onBack={back} deputy={deviceDeputy}
      onPrivateWork={onPrivateWork} onManagerNavigate={channel.onManagerNavigate}
      deputyRevision={deviceDeputyRevision}
      topicCardId={source?.topicCardId ?? question?.topicCardId} initialQuestion={source?.body.replace(/\s+/gu, ' ').trim()}
      onPrepareReply={source && canPost ? answer => {
        setDraft({ source, memberId, workspaceId, answer });
        back();
      } : undefined} />}
    <TeamProjectDiscussion {...channel} active={active && !inPrivate} onOpenCard={onOpenCard} deviceDeputyRevision={deviceDeputyRevision}
      onDeviceManager={available && device ? (deviceMode === 'inline' ? () => setQuestion({}) : onDeviceManager) : undefined}
      onDiscussCard={available && device && deviceMode === 'inline' ? topicCardId => setQuestion({ topicCardId }) : undefined}
      onDiscussMessage={available && device?.name && deviceMode === 'inline' ? message => setQuestion({ source: message }) : undefined}
      deviceManagerName={device?.name} managerDraft={device?.version === version && device.name ? draft : undefined}
      onDraftHandled={() => setDraft(undefined)} />
  </>;
}
