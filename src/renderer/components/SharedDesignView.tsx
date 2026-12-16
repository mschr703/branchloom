import { useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { useTeamConversationAccess, type ConversationAccessProps } from './useTeamConversationAccess';
import { DesignGuidePanel } from './DesignGuidePanel';
import { TeamDesignProofs } from './TeamDesignProofs';

export function SharedDesignView(props: ConversationAccessProps & { onOpenAgents?: () => void }) {
  const { workspaceId, projectId, onOpenAgents, registerLeaveGuard } = props;
  const { value: snapshot, refresh: recheck, error } = useTeamConversationAccess(props, async expectedMemberId => {
    const value = await window.studio.teamDesignGuide({ workspaceId, projectId, expectedMemberId });
    if (value.projectId !== projectId || value.workspaceId !== workspaceId) throw new Error();
    return value;
  });
  const [decision, setDecision] = useState<{ owner: string; revision: number; approved: number | null }>();
  const scope = snapshot?.workspaceId === workspaceId && snapshot.projectId === projectId
    ? { workspaceId, projectId, expectedMemberId: snapshot.memberId } : null;
  const owner = [workspaceId, projectId, scope?.expectedMemberId].join('/');
  // Use the acknowledged decision until the next access refresh has caught up.
  const ruleRevision = snapshot?.ownerGuide && decision?.owner === owner && decision.revision > snapshot.ownerGuide.revision
    ? decision.approved : snapshot?.approved?.revision ?? null;
  const refresh = <button type="button" className="secondary-button" onClick={recheck}>
    <RefreshCw size={15} aria-hidden /> Aktualisieren</button>;
  return <section className="shared-design" aria-label="Teamdesign">
    {error ? <div role="alert" className="inline-error">{error} {refresh}</div>
      : !scope || !snapshot ? <p role="status">Designregeln laden…</p>
        : snapshot.ownerGuide ? <DesignGuidePanel key={workspaceId + '/' + projectId + '/' + scope.expectedMemberId}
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
                setDecision({ owner, revision: next.revision, approved: next.approved?.revision ?? null });
              return next;
            },
          }} /> : <div className="shared-design-rules">
          <h2>Projektregeln</h2>
          {snapshot.approved ? <>
            <p>Für Kartenagenten freigegeben · Version {snapshot.approved.revision}</p>
            <p>{snapshot.approved.text}</p>
            {snapshot.approved.requestScreenshot && <p>Bei sichtbaren Änderungen ist ein Screenshot angefordert.</p>}
          </> : <p>Der Owner hat noch keine Designregeln freigegeben.</p>}
          {refresh}
        </div>}
    {scope && snapshot && <TeamDesignProofs scope={scope} projectName={snapshot.projectName}
      teamRuleRevision={ruleRevision} key={[owner, ruleRevision, Boolean(snapshot.ownerGuide)].join('/')} />}
  </section>;
}
