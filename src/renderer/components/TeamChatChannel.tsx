import { useLayoutEffect, useState, type ComponentProps } from 'react';
import { PrivateManagerChat } from './PrivateManagerChat';
import { TeamProjectDiscussion, type ManagerDraft } from './TeamProjectDiscussion';
import type { TeamProjectMessage } from '../../shared/team-project-discussion';

type Props = ComponentProps<typeof TeamProjectDiscussion> & {
  deviceMode?: 'inline' | 'manage';
  onPrivateChange?: (active: boolean) => void;
  onRecheck?: () => void;
  onOpenCard?: (id: string) => void;
};

/** Keep one channel composer while switching to the verified owner's private manager. */
export function TeamChatChannel(props: Props) {
  return <MemberChannel key={JSON.stringify([props.workspaceId, props.projectId, props.memberId])} {...props} />;
}

function MemberChannel({ deviceMode, onPrivateChange, onDeviceManager, onRecheck, onOpenCard, ...channel }: Props) {
  const { active, workspaceId, projectId, memberId, canAskManager, canPost, focusTopic, deviceDeputy } = channel;
  const [device, setDevice] = useState<{ name?: string }>();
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
      if (live && settings.workspaceId === workspaceId && settings.projectId === projectId && settings.memberId === memberId)
        setDevice({ name: settings.profiles.find(profile => profile.id === settings.agentId)?.name });
    }).catch(() => { /* Keep the channel available if this device cannot supply a manager. */ });
    return () => { live = false; };
  }, [available, workspaceId, projectId, memberId, focusTopic?.token, version, deviceDeputy?.id]);
  useLayoutEffect(() => { setDraft(undefined); }, [focusTopic?.token, canAskManager, canPost, deviceDeputy?.id]);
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
      topicCardId={source?.topicCardId ?? question?.topicCardId} initialQuestion={source?.body.replace(/\s+/gu, ' ').trim()}
      onPrepareReply={source && canPost ? answer => {
        setDraft({ source, memberId, workspaceId, answer });
        back();
      } : undefined} />}
    <TeamProjectDiscussion {...channel} active={active && !inPrivate}
      onDeviceManager={available && device ? (deviceMode === 'inline' ? () => setQuestion({}) : onDeviceManager) : undefined}
      onDiscussCard={available && device && deviceMode === 'inline' ? topicCardId => setQuestion({ topicCardId }) : undefined}
      onDiscussMessage={available && device?.name && deviceMode === 'inline' ? message => setQuestion({ source: message }) : undefined}
      deviceManagerName={device?.name} managerDraft={draft} onDraftHandled={() => setDraft(undefined)} />
  </>;
}
