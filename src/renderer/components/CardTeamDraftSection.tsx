import { useEffect, useState } from 'react';
import { TeamCardDraftEditor } from './TeamCardDraftEditor';

/** The owner can enter the same provisional draft that invited members see. */
export function CardTeamDraftSection({ projectId, cardId, cardTitle }: { projectId: string; cardId: string; cardTitle: string }) {
  const [workspaceId, setWorkspaceId] = useState<string | null>(null);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    let active = true;
    setWorkspaceId(null);
    setOpen(false);
    void window.studio.hostedTeamProject(projectId)
      .then((hosted) => { if (active) setWorkspaceId(hosted?.projectId === projectId ? hosted.workspaceId : null); })
      .catch(() => { if (active) setWorkspaceId(null); });
    return () => { active = false; };
  }, [projectId]);

  useEffect(() => { setOpen(false); }, [cardId]);

  if (!workspaceId) return null;
  return <details className="card-detail-group" open={open} onToggle={(event) => setOpen(event.currentTarget.open)}>
    <summary>Gemeinsamer Entwurf</summary>
    {open ? <div className="card-detail-group-content">
      <p>Vorläufige Teamnotizen. Die Kartenbeschreibung ändert sich dadurch nicht.</p>
      <TeamCardDraftEditor key={`${workspaceId}:${projectId}:${cardId}`} workspaceId={workspaceId}
        projectId={projectId} cardId={cardId} cardTitle={cardTitle} canEdit />
    </div> : null}
  </details>;
}
