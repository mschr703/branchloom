import { useLayoutEffect, useState } from 'react';
import { TeamProjectDiscussion } from './TeamProjectDiscussion';

const messageOf = (reason: unknown) => reason instanceof Error ? reason.message : String(reason);
type Access = { workspaceId: string; memberId: string; canPost: boolean; canPropose: boolean; canAskManager: boolean;
  topicCards: Array<{ id: string; title: string }> };

/** A team-scoped conversation in the global chat surface. Never forwards private chat turns. */
export function TeamProjectChatPane({ projectId, active }: { projectId: string; active: boolean }) {
  const [access, setAccess] = useState<Access | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useLayoutEffect(() => {
    if (!active) return;
    let current = true;
    setAccess(null); setLoading(true); setError('');
    void (async () => {
      try {
        const link = await window.studio.teamProjectLink(projectId);
        if (!link) { if (current) setLoading(false); return; }
        const workspace = await window.studio.teamWorkspace(link.workspaceId);
        const project = workspace.projects.find((item) => item.id === projectId);
        if (!project) throw new Error('Das Teamprojekt ist für dieses Mitglied nicht erreichbar.');
        const board = await window.studio.teamBoard({ workspaceId: link.workspaceId, projectId });
        if (current) {
          setAccess({ workspaceId: link.workspaceId, memberId: workspace.member.id,
            canPost: project.canEditDraft, canPropose: project.canProposePlan,
            canAskManager: workspace.member.role === 'owner',
            topicCards: board.cards.map((card) => ({ id: card.id, title: card.title })) });
          setLoading(false);
        }
      } catch (reason) { if (current) { setError(messageOf(reason)); setLoading(false); } }
    })();
    return () => { current = false; };
  }, [projectId, active]);

  return <section className="project-chat-team-pane" aria-label="Teamprojektgespräch">
    {loading && active ? <p role="status">Prüfe Teamzugriff …</p> : null}
    {error ? <p className="inline-error" role="alert">{error}</p> : null}
    {!loading && !error && !access ? <p>Dieses lokale Projekt ist noch keinem Team-Workspace zugeordnet. Teile es im Team-Bereich, um hier gemeinsam zu schreiben.</p> : null}
    {access ? <TeamProjectDiscussion key={`${projectId}:${access.workspaceId}:${access.memberId}`}
      workspaceId={access.workspaceId} projectId={projectId} memberId={access.memberId}
      canPost={access.canPost} canPropose={access.canPropose} canAskManager={access.canAskManager}
      topicCards={access.topicCards} active={active} /> : null}
  </section>;
}
