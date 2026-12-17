import { useUiLanguage } from '../ui-language';
import { previewLabels } from './design-preview-language';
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
  const t = previewLabels(useUiLanguage());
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
    return <section className="shared-design" aria-label={t('team')}>{error
      ? <div role="alert" className="inline-error">{error}
        <button type="button" className="secondary-button" onClick={recheck}>{t('refresh')}</button>
      </div> : <p role="status">{t('loadingRules')}</p>}</section>;
  }
  const scope = { workspaceId, projectId, expectedMemberId: snapshot.memberId };
  const identity = JSON.stringify([workspaceId, projectId, snapshot.memberId]);
  const showProofs = proofReader === identity;
  // Use the acknowledged decision until the next access refresh has caught up.
  const approved = snapshot.ownerGuide && decision?.identity === identity && decision.revision > snapshot.ownerGuide.revision
    ? decision.approved : snapshot.approved;
  return <section className="shared-design" aria-label={t('team')}>
    <nav className="design-workspace-modes" aria-label={t('choose')}>
      <button type="button" aria-pressed={!showProofs} onClick={() => setProofReader(undefined)}>
        {snapshot.ownerGuide ? t('agentRules') : t('rules')}
      </button>
      <button type="button" aria-pressed={showProofs} onClick={() => setProofReader(identity)}>{t('cardCaptures')}</button>
      {showProofs && <button type="button" aria-label={t('refreshCaptures')} title={t('refreshCaptures')}
        onClick={() => { recheck(); setProofRefresh(value => value + 1); }}><RefreshCw size={16} aria-hidden /></button>}
    </nav>
    <div hidden={showProofs}>
      {snapshot.ownerGuide ? <DesignGuidePanel key={identity}
          projectId={projectId} initial={snapshot.ownerGuide} team={{ workspaceId, expectedMemberId: scope.expectedMemberId }}
          onOpenAgents={onOpenAgents} registerLeaveGuard={registerLeaveGuard} onRefresh={recheck} actions={{
            load: async () => {
              const result = await window.studio.teamDesignGuide(scope);
              if (!result.ownerGuide) throw new Error(t('denied'));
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
          <h2>{t('rules')}</h2>
          {snapshot.approved ? <>
            <p>{t('forAgents')} {snapshot.approved.revision}</p>
            <p>{snapshot.approved.text}</p>
            {snapshot.approved.requestScreenshot && <p>{t('requested')}</p>}
          </> : <p>{t('noRules')}</p>}
          <button type="button" className="secondary-button" onClick={recheck}><RefreshCw size={15} aria-hidden /> {t('refresh')}</button>
        </div>}
    </div>
    {showProofs && <TeamDesignProofs scope={scope} projectName={snapshot.projectName}
      teamRuleRevision={approved?.revision ?? null} ownerView={Boolean(snapshot.ownerGuide)}
      reviewAllowed={Boolean(approved?.requestScreenshot && approved.allowOwnerReview && approved.workspaceId === workspaceId)}
      onOpenCard={onOpenCard} refresh={proofRefresh} />}
  </section>;
}
