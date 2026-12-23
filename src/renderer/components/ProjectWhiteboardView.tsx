import { lazy, Suspense, useEffect, useState } from 'react';
import type { ProjectSnapshot } from '../../shared/types';
import type { Mutate } from './shared';
import type { SketchRequest } from '../chat-sketch-layout';
import type { CollaborativeTeamBoard } from '../../main/team-remote-client';
import { TeamSharedWhiteboard } from './TeamSharedWhiteboard';
import { failureText } from '../failure-text';
import { useWhiteboardPhrases } from './whiteboard-phrases-language';

const LocalWhiteboardView = lazy(() => import('./WhiteboardView').then((module) => ({ default: module.WhiteboardView })));
type Hosted = { workspaceId: string; memberId: string; canEdit: boolean; canProposePlan: boolean; canAcceptPlan: boolean; board: CollaborativeTeamBoard | null };
type Route = { kind: 'loading' } | { kind: 'local' } | { kind: 'hosted'; value: Hosted } | { kind: 'error'; message: string };

/** A hosted project must never enter the local-only Whiteboard editor. */
export function ProjectWhiteboardView({ snapshot, mutate, onOpenCard, onOpenIdea, onOpenAgents, openNodeId, registerLeaveGuard, sketch, onSketchClosed }: {
  snapshot: ProjectSnapshot; mutate: Mutate; onOpenCard: (id: string) => void; onOpenIdea?: (id: string) => void; onOpenAgents?: () => void; openNodeId?: string | null;
  registerLeaveGuard?: (guard: () => boolean) => () => void;
  /** Only a local whiteboard shows a sketch from the private chat. */
  sketch?: SketchRequest | null; onSketchClosed?: () => void;
}) {
  const t = useWhiteboardPhrases();
  const projectId = snapshot.project.id;
  const [route, setRoute] = useState<Route>({ kind: 'loading' });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    setRoute({ kind: 'loading' });
    void (async () => {
      try {
        const linked = await window.studio.teamProjectLink(projectId);
        if (!active) return;
        if (!linked) { setRoute({ kind: 'local' }); return; }
        const hosted = await window.studio.hostedTeamProject(projectId);
        if (!hosted || hosted.workspaceId !== linked.workspaceId) throw new Error('Team-Verknüpfung kann nicht bestätigt werden. Bitte Workspace-Zugang erneuern.');
        const [workspace, board] = await Promise.all([
          window.studio.teamWorkspace(hosted.workspaceId),
          window.studio.teamBoard({ workspaceId: hosted.workspaceId, projectId }),
        ]);
        if (!active) return;
        const project = workspace.projects.find((item) => item.id === projectId);
        if (!project) throw new Error('Projektzugang nicht verfügbar.');
        if (!workspace.member?.id) throw new Error('Team-Mitglied konnte nicht bestätigt werden.');
        setRoute({ kind: 'hosted', value: { workspaceId: hosted.workspaceId, memberId: workspace.member.id, canEdit: project.canEditDraft,
          canProposePlan: project.canProposePlan, canAcceptPlan: project.canAcceptPlan, board } });
      } catch (reason) { if (active) setRoute({ kind: 'error', message: failureText(reason) }); }
    })();
    return () => { active = false; };
  }, [projectId, attempt]);
  if (route.kind === 'loading') return <p className="content-message" role="status">{t('Whiteboard wird geöffnet…')}</p>;
  if (route.kind === 'error') return <div className="content-message" role="alert"><p>{t('Gemeinsames Whiteboard nicht erreichbar: {0}', t.message(route.message))}</p>
    <button type="button" className="secondary-button" onClick={() => setAttempt((value) => value + 1)}>{t('Erneut versuchen')}</button></div>;
  if (route.kind === 'hosted') return <TeamSharedWhiteboard key={`${route.value.workspaceId}:${projectId}:${route.value.memberId}`} workspaceId={route.value.workspaceId}
    projectId={projectId} memberId={route.value.memberId} board={route.value.board} canEdit={route.value.canEdit} canProposePlan={route.value.canProposePlan} canAcceptPlan={route.value.canAcceptPlan}
    onOpenCard={onOpenCard} openNodeId={openNodeId} registerLeaveGuard={registerLeaveGuard} />;
  return <Suspense fallback={<p className="content-message" role="status">{t('Whiteboard wird geladen…')}</p>}>
    <LocalWhiteboardView snapshot={snapshot} mutate={mutate} onOpenCard={onOpenCard} onOpenIdea={onOpenIdea} onOpenAgents={onOpenAgents} openNodeId={openNodeId} registerLeaveGuard={registerLeaveGuard} sketch={sketch} onSketchClosed={onSketchClosed} />
  </Suspense>;
}
