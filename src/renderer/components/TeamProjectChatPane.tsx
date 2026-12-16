import { useLayoutEffect, useState } from 'react';
import { PrivateManagerChat } from './PrivateManagerChat';
import type { TeamProjectMessage } from '../../shared/team-project-discussion';
import { TeamProjectDiscussion, type ManagerDraft } from './TeamProjectDiscussion';

const messageOf = (reason: unknown) => reason instanceof Error ? reason.message : String(reason);
type Access = { workspaceId: string; memberId: string; canPost: boolean; canPropose: boolean; canAskManager: boolean;
  topicCards: Array<{ id: string; title: string }> };
interface Props {
  projectId: string;
  remoteWorkspaceId?: string;
  active: boolean;
  focusTopic?: { cardId: string; token: number } | null;
  onDeviceManager?: () => void;
  onPrivateChange?: (active: boolean) => void;
  onOpenCard?: (id: string) => void;
}

/** Never resolve a remote project through a potentially unrelated local project with the same ID. */
export function TeamProjectChatPane({ projectId, remoteWorkspaceId, active, focusTopic, onDeviceManager, onPrivateChange, onOpenCard }: Props) {
  const [access, setAccess] = useState<Access | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  const [source, setSource] = useState<TeamProjectMessage | null>(null);
  const [draft, setDraft] = useState<ManagerDraft | null>(null);
  const [privateOpen, setPrivateOpen] = useState(false);
  const [device, setDevice] = useState<{ name?: string } | null>(null);

  useLayoutEffect(() => {
    setPrivateOpen(false); setSource(null);
    if (!active) { setDraft(null); setLoading(true); return; }
    let current = true;
    setLoading(true); setError(''); setDevice(null);
    void (async () => {
      try {
        const workspaceId = remoteWorkspaceId ?? (await window.studio.teamProjectLink(projectId))?.workspaceId;
        if (!current) return;
        if (!workspaceId) { setAccess(null); setLoading(false); return; }
        const workspace = await window.studio.teamWorkspace(workspaceId);
        if (!current) return;
        const project = workspace.projects.find((item) => item.id === projectId);
        const memberId = workspace.member.id;
        if (!project || !memberId) throw new Error('Das Teamprojekt ist für dieses Mitglied nicht erreichbar.');
        const board = await window.studio.teamBoard({ workspaceId, projectId, expectedMemberId: memberId,
          ...(focusTopic ? { focusCardId: focusTopic.cardId } : {}) });
        if (!current) return;
        const owner = workspace.member.role === 'owner';
        setAccess({ workspaceId, memberId, canPost: project.canEditDraft, canPropose: project.canProposePlan,
          canAskManager: owner, topicCards: board.cards.map(({ id, title }) => ({ id, title })) });
        setLoading(false);
        if (owner && remoteWorkspaceId && window.studio.supportsDeviceManager?.()) {
          // The device API independently checks the connection, current owner and project permissions.
          const settings = await window.studio.deviceManagerSettings({ workspaceId, projectId, memberId }).catch(() => null);
          if (current && settings?.workspaceId === workspaceId && settings.projectId === projectId && settings.memberId === memberId)
            setDevice({ name: settings.profiles.find(profile => profile.id === settings.agentId)?.name });
        }
      } catch (reason) { if (current) { setAccess(null); setError(messageOf(reason)); setLoading(false); } }
    })();
    return () => { current = false; };
  }, [projectId, remoteWorkspaceId, active, focusTopic?.token, retry]);

  useLayoutEffect(() => { setDraft(null); }, [projectId, remoteWorkspaceId, focusTopic?.token, error]);

  const inPrivate = privateOpen && Boolean(device && access && active && !loading && remoteWorkspaceId);
  useLayoutEffect(() => { onPrivateChange?.(inPrivate); }, [inPrivate, onPrivateChange]);
  // A dock can remain open while the saved identity or the member's role changes.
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
        if (!project || workspace.member.id !== memberId) {
          setAccess(null); setDevice(null);
          setError('Das Teamkonto oder der Projektzugriff hat sich geändert. Prüfe den Zugang erneut.');
          return;
        }
        const owner = workspace.member.role === 'owner';
        if (!owner) setDevice(null);
        setAccess(previous => previous?.workspaceId === workspaceId && previous.memberId === memberId &&
          (previous.canPost !== project.canEditDraft || previous.canPropose !== project.canProposePlan || previous.canAskManager !== owner)
          ? { ...previous, canPost: project.canEditDraft, canPropose: project.canProposePlan, canAskManager: owner } : previous);
      } catch {
        // The conversation independently blocks all actions after a failed authenticated read.
      } finally { pending = false; }
    };
    const timer = setInterval(refresh, 4_000);
    document.addEventListener('visibilitychange', refresh);
    return () => { current = false; clearInterval(timer); document.removeEventListener('visibilitychange', refresh); };
  }, [active, loading, workspaceId, projectId, memberId]);

  return <section className="project-chat-team-pane" aria-label="Teamprojektgespräch">
    {loading && active ? <p role="status">Prüfe Teamzugriff …</p> : null}
    {error ? <p className="inline-error" role="alert">{error} <button type="button" className="text-button"
      onClick={() => setRetry(value => value + 1)}>Erneut versuchen</button></p> : null}
    {!loading && !error && !access ? <p>Dieses lokale Projekt ist noch keinem Team-Workspace zugeordnet. Teile es im Team-Bereich, um hier gemeinsam zu schreiben.</p> : null}
    {inPrivate && access && <PrivateManagerChat key={JSON.stringify([access.workspaceId, projectId, access.memberId])}
      workspaceId={access.workspaceId} projectId={projectId} memberId={access.memberId} onManage={onDeviceManager}
      initialQuestion={source?.body.replace(/\s+/gu, ' ').trim()}
      onPrepareReply={source && access.canPost ? answer => {
        setDraft({ source, memberId: access.memberId, workspaceId: access.workspaceId, answer });
        setPrivateOpen(false); setRetry(value => value + 1);
      } : undefined}
      onOpenCard={onOpenCard} onBack={() => { setPrivateOpen(false); setRetry(value => value + 1); }} />}
    {access && <div hidden={!active || loading || inPrivate} className="project-chat-authorized">
      <TeamProjectDiscussion key={JSON.stringify([projectId, access.workspaceId, access.memberId])}
        workspaceId={access.workspaceId} projectId={projectId} memberId={access.memberId}
        canPost={access.canPost} canPropose={access.canPropose} canAskManager={access.canAskManager}
        localOwner={!remoteWorkspaceId && access.canAskManager} focusTopic={focusTopic}
        onDeviceManager={device ? (onPrivateChange ? () => setPrivateOpen(true) : onDeviceManager) : undefined}
        onDiscussMessage={device?.name && onPrivateChange ? message => { setSource(message); setPrivateOpen(true); } : undefined}
        managerDraft={draft} onDraftHandled={() => setDraft(null)}
        deviceManagerName={device?.name} topicCards={access.topicCards} active={active && !loading && !inPrivate} />
    </div>}
  </section>;
}
