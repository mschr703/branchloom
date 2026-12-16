import { useState } from 'react';
import { RefreshCw } from 'lucide-react';
import type { DesignGuide } from '../../shared/design-guide';
import { useTeamConversationAccess, type ConversationAccessProps } from './useTeamConversationAccess';
import { DesignGuidePanel } from './DesignGuidePanel';
import { TeamDesignProofs } from './TeamDesignProofs';
import './design-inspection.css';

export function SharedDesignView(props: ConversationAccessProps & {
  onOpenAgents?: () => void; onOpenCard?: (cardId: string) => void;
}) {
  const { workspaceId, projectId, onOpenAgents, onOpenCard, registerLeaveGuard } = props;
  const { value: snapshot, refresh: recheck, error } = useTeamConversationAccess(props, async expectedMemberId => {
    const value = await window.studio.teamDesignGuide({ workspaceId, projectId, expectedMemberId });
    if (value.projectId !== projectId || value.workspaceId !== workspaceId) throw new Error();
    return value;
  });
  const [decision, setDecision] = useState<{ identity: string; revision: number; approved: DesignGuide['approved'] }>();
  const [proofReader, setProofReader] = useState<string>();
  const [proofRefresh, setProofRefresh] = useState(0);
  if (!snapshot || snapshot.workspaceId !== workspaceId || snapshot.projectId !== projectId) {
    return <section className="shared-design" aria-label="Teamdesign">{error
      ? <div role="alert" className="inline-error">{error}
        <button type="button" className="secondary-button" onClick={recheck}>Aktualisieren</button>
      </div> : <p role="status">Designregeln laden…</p>}</section>;
  }
  const scope = { workspaceId, projectId, expectedMemberId: snapshot.memberId };
  const identity = JSON.stringify([workspaceId, projectId, snapshot.memberId]);
  const showProofs = proofReader === identity;
  // Use the acknowledged decision until the next access refresh has caught up.
  const approved = snapshot.ownerGuide && decision?.identity === identity && decision.revision > snapshot.ownerGuide.revision
    ? decision.approved : snapshot.approved;
  return <section className="shared-design" aria-label="Teamdesign">
    <nav className="design-workspace-modes" aria-label="Design-Ansicht wählen">
      <button type="button" aria-pressed={!showProofs} onClick={() => setProofReader(undefined)}>
        {snapshot.ownerGuide ? 'Designagent & Regeln' : 'Projektregeln'}
      </button>
      <button type="button" aria-pressed={showProofs} onClick={() => setProofReader(identity)}>Kartenaufnahmen</button>
      {showProofs && <button type="button" aria-label="Kartenaufnahmen aktualisieren" title="Kartenaufnahmen aktualisieren"
        onClick={() => { recheck(); setProofRefresh(value => value + 1); }}><RefreshCw size={16} aria-hidden /></button>}
    </nav>
    <div hidden={showProofs}>
      {snapshot.ownerGuide ? <DesignGuidePanel key={identity}
          projectId={projectId} initial={snapshot.ownerGuide} team={{ workspaceId, expectedMemberId: scope.expectedMemberId }}
          onOpenAgents={onOpenAgents} registerLeaveGuard={registerLeaveGuard} onRefresh={recheck} actions={{
            load: async () => {
              const result = await window.studio.teamDesignGuide(scope);
              if (!result.ownerGuide) throw new Error('Zugriff auf den Entwurf fehlt.');
              return result.ownerGuide;
            },
            discuss: input => window.studio.discussTeamDesign({ ...input, ...scope }),
            decide: async input => {
              const next = await window.studio.decideTeamDesign({ ...input, ...scope });
              if (input.action === 'approve' || input.action === 'revoke')
                setDecision({ identity, revision: next.revision, approved: next.approved });
              return next;
            },
          }} /> : <div className="shared-design-rules">
          <h2>Projektregeln</h2>
          {snapshot.approved ? <>
            <p>Für Kartenagenten freigegeben · Version {snapshot.approved.revision}</p>
            <p>{snapshot.approved.text}</p>
            {snapshot.approved.requestScreenshot && <p>Bei sichtbaren Änderungen ist ein Screenshot angefordert.</p>}
          </> : <p>Der Owner hat noch keine Designregeln freigegeben.</p>}
          <button type="button" className="secondary-button" onClick={recheck}><RefreshCw size={15} aria-hidden /> Aktualisieren</button>
        </div>}
    </div>
    {showProofs && <TeamDesignProofs scope={scope} projectName={snapshot.projectName}
      teamRuleRevision={approved?.revision ?? null} ownerView={Boolean(snapshot.ownerGuide)}
      reviewAllowed={Boolean(approved?.requestScreenshot && approved.allowOwnerReview && approved.workspaceId === workspaceId)}
      onOpenCard={onOpenCard} refresh={proofRefresh} />}
  </section>;
}
