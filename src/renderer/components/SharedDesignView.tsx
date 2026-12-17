import { useUiLanguage } from '../ui-language';
import { previewLabels } from './design-preview-language';
import { guideLabels } from './design-guide-language';
import { useState } from 'react';
import { Images, ListChecks, MessageCircle, RefreshCw } from 'lucide-react';
import type { DesignGuide } from '../../shared/design-guide';
import { useTeamConversationAccess, type ConversationAccessProps } from './useTeamConversationAccess';
import { DesignGuidePanel } from './DesignGuidePanel';
import { TeamDesignProofs } from './TeamDesignProofs';
import './design-inspection.css';

export function SharedDesignView(props: ConversationAccessProps & {
  onOpenAgents?: () => void; onOpenCard?: (cardId: string) => void;
}) {
  const language = useUiLanguage();
  const t = previewLabels(language);
  const { workspaceId, projectId, onOpenAgents, onOpenCard, registerLeaveGuard } = props;
  const { value: snapshot, refresh: recheck, error } = useTeamConversationAccess(props, async expectedMemberId => {
    const value = await window.studio.teamDesignGuide({ workspaceId, projectId, expectedMemberId });
    if (value.projectId !== projectId || value.workspaceId !== workspaceId) throw new Error();
    return value;
  });
  const [decision, setDecision] = useState<{ identity: string; revision: number; approved: DesignGuide['approved'] }>();
  const [selection, setSelection] = useState<{ identity: string; view: 'chat' | 'rules' | 'proofs' }>();
  const [proofRefresh, setProofRefresh] = useState(0);
  if (!snapshot || snapshot.workspaceId !== workspaceId || snapshot.projectId !== projectId) {
    return <section className="shared-design" aria-label={t('team')}>{error
      ? <div role="alert" className="inline-error">{guideLabels(language)('access')}
        <button type="button" className="secondary-button" onClick={recheck}>{t('refresh')}</button>
      </div> : <p role="status">{t('loadingRules')}</p>}</section>;
  }
  const scope = { workspaceId, projectId, expectedMemberId: snapshot.memberId };
  const identity = JSON.stringify([workspaceId, projectId, snapshot.memberId]);
  const open = (view: 'chat' | 'rules' | 'proofs') => setSelection({ identity, view });
  const requested = selection?.identity === identity ? selection.view : 'chat';
  const view = requested === 'chat' && !snapshot.ownerGuide ? 'rules' : requested;
  const showProofs = view === 'proofs';
  // Use the acknowledged decision until the next access refresh has caught up.
  const approved = snapshot.ownerGuide && decision?.identity === identity && decision.revision > snapshot.ownerGuide.revision
    ? decision.approved : snapshot.approved;
  return <section className="shared-design" aria-label={t('team')} data-mode={view}>
    <nav className="design-workspace-modes" aria-label={t('choose')}>
      {snapshot.ownerGuide && <button type="button" data-design-view="chat" title={t('talk')} aria-pressed={view === 'chat'} onClick={() => open('chat')}>
        <MessageCircle size={16} aria-hidden />{t('chat')}</button>}
      <button type="button" data-design-view="rules" aria-pressed={view === 'rules'} onClick={() => open('rules')}>
        <ListChecks size={16} aria-hidden />{t('rules')}</button>
      <button type="button" data-design-view="proofs" aria-pressed={showProofs} onClick={() => open('proofs')}>
        <Images size={16} aria-hidden />{t('cardCaptures')}</button>
      {showProofs && <button type="button" aria-label={t('refreshCaptures')} title={t('refreshCaptures')}
        onClick={() => { recheck(); setProofRefresh(value => value + 1); }}><RefreshCw size={16} aria-hidden /></button>}
    </nav>
    <div hidden={showProofs}>
      {snapshot.ownerGuide ? <DesignGuidePanel key={identity}
          view={view === 'chat' ? 'chat' : 'rules'} onView={open} paused={snapshot.paused}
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
