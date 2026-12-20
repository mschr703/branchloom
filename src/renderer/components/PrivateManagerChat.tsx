import { useUiLanguage } from '../ui-language';
import { teamManagerText } from './team-manager-language';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ArrowLeft, Settings2 } from 'lucide-react';
import type { CollaborativeTeamBoard } from '../../main/team-remote-client';
import { DeviceTeamManager } from './DeviceTeamManager';
import { managerEntry, type ManagerNavigate } from './ManagerNavigation';

type Props = {
  workspaceId: string; projectId: string; memberId: string;
  onBack: () => void;
  onManage?: () => void;
  initialQuestion?: string;
  topicCardId?: string | null;
  deputy?: import('../../shared/team-manager-deputy').DeputyAssignment;
  deputyRevision?: number;
  onPrepareReply?: (answer: string) => void;
  onOpenCard?: (id: string) => void;
  onPrivateWork?: (held: boolean) => void;
  onManagerNavigate?: ManagerNavigate;
};

/** A private question is never submitted through the team composer or copied from its draft. */
export function PrivateManagerChat({ workspaceId, projectId, memberId, onBack, onManage, onOpenCard, initialQuestion, topicCardId, onPrepareReply, deputy, deputyRevision, onPrivateWork, onManagerNavigate }: Props) {
  const language = useUiLanguage();
  const t = teamManagerText[language];
  const [held, setHeld] = useState(false);
  useLayoutEffect(() => {
    onPrivateWork?.(held);
    return () => onPrivateWork?.(false);
  }, [held, onPrivateWork]);
  const [board, setBoard] = useState<CollaborativeTeamBoard | null>(null);
  const [failed, setFailed] = useState(false);
  const back = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    back.current?.focus();
    let live = true;
    let pending = false;
    const load = async () => {
      if (!live || pending) return;
      pending = true;
      try {
        const [access, next] = await Promise.all([
          window.studio.teamWorkspace(workspaceId),
          window.studio.teamBoard({ workspaceId, projectId, expectedMemberId: memberId,
            ...(topicCardId ? { focusCardId: topicCardId } : {}) }),
        ]);
        if (!live) return;
        const project = access.projects.find(item => item.id === projectId);
        if (!project?.canManageTask || project.archived || !project.canAcceptPlan || !project.canStartAgent ||
          access.member.id !== memberId || access.member.workspaceId !== workspaceId ||
          access.member.role !== (deputy ? 'admin' : 'owner') || access.member.revokedAt !== null ||
          (deputy && (!deputyRevision || deputy.deputyId !== memberId || !deputy.active || deputy.expiresAt <= Date.now()))) throw Error();
        setBoard(next); setFailed(false);
      } catch {
        if (live) { setBoard(null); setFailed(true); }
      } finally { pending = false; }
    };
    void load();
    const refresh = () => { if (!document.hidden) void load(); };
    const timer = setInterval(refresh, 8000);
    document.addEventListener('visibilitychange', refresh);
    return () => { live = false; clearInterval(timer); document.removeEventListener('visibilitychange', refresh); };
  }, [workspaceId, projectId, memberId, deputy?.id, deputy?.expiresAt, deputyRevision, topicCardId]);

  return <section className="manager-in-chat" aria-label={t.privateChat}>
    <nav>
      <button ref={back} className="text-button" type="button"
        onClick={() => { if (!held || window.confirm(managerEntry[language].leave)) onBack(); }}>
        <ArrowLeft size={16} aria-hidden />{t.backChat}</button>
      {onManage && <button className="text-button" type="button" onClick={onManage}>
        <Settings2 size={15} aria-hidden />{t.manage}</button>}
    </nav>
    {initialQuestion && <p className="manager-source-line">{t.fromTeam}</p>}
    {board ? <DeviceTeamManager initialQuestion={initialQuestion} topicCardId={topicCardId} onPrepareReply={onPrepareReply} board={board} workspaceId={workspaceId} projectId={projectId}
      profileAssignment={deputy && deputyRevision ? { id: deputy.id, revision: deputyRevision } : undefined}
      memberId={memberId} onOpenCard={onOpenCard} onPrivateWork={setHeld} onManagerNavigate={onManagerNavigate} />
      : failed ? <p role="alert">{t.accessError}</p>
        : <p role="status">{t.checkingAccess}</p>}
  </section>;
}
