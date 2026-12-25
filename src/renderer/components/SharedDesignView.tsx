import { useUiLanguage } from '../ui-language';
import { previewLabels } from './design-preview-language';
import { guideLabels } from './design-guide-language';
import { useRef, useState, type ReactNode } from 'react';
import { ArrowLeft, Images, ListChecks, MessageCircle, RefreshCw, Shapes } from 'lucide-react';
import { teamCardNumbers } from '../team-card-numbers';
import { useTeamProjectRead } from './useTeamProjectRead';
import type { ProofScope } from '../../shared/team-design-proofs';
import type { DesignGuide } from '../../shared/design-guide';
import { useTeamConversationAccess, type ConversationAccessProps } from './useTeamConversationAccess';
import { DesignGuidePanel } from './DesignGuidePanel';
import { ProjectStyle } from './ProjectStyle';
import { useAimedAt } from '../creation-aim';
import { CreationStudio } from './CreationStudio';
import { TeamDesignProofs } from './TeamDesignProofs';
import { codeLimitFor } from '../team-code-limit';
import './design-inspection.css';

/** A direct route must resolve the original card before mounting either capture list. */
function CardCaptures({ scope, cardId, onOpenCard, clear, children }: {
  scope: ProofScope; cardId: string; onOpenCard?: (id: string) => void; clear: () => void; children: ReactNode;
}) {
  const t = previewLabels(useUiLanguage());
  const { data: card, error, refresh } = useTeamProjectRead(scope, async (target, { project }) => {
    if (project.archived) throw Error();
    const board = await window.studio.teamBoard({ ...target, focusCardId: cardId });
    const item = board.cards.find(row => row.id === cardId);
    return item ? { title: item.title, label: teamCardNumbers(board.cards).get(item.id) } : null;
  });
  if (error) return <p role="alert" className="inline-error">{t('proofAccess')}{' '}
    <button className="text-button" type="button" onClick={refresh}>{t('refresh')}</button></p>;
  if (card === undefined) return <p role="status">{t('loadingCaptures')}</p>;
  return <>
    <div className="design-proof-filter">
      {card ? <>
        {onOpenCard && <button className="text-button" type="button" onClick={() => onOpenCard(cardId)}>
          <ArrowLeft size={15} aria-hidden />{t('backToCard')}</button>}
        <strong><bdi>{card.label}</bdi> · <bdi>{card.title}</bdi></strong>
      </> : <span role="status">{t('absentCard')}</span>}
      <button className="text-button" type="button" onClick={clear}>{t('allProofs')}</button>
    </div>
    {card && children}
  </>;
}

export function SharedDesignView(props: ConversationAccessProps & {
  onOpenAgents?: () => void; onOpenCard?: (cardId: string) => void;
  initialProofCardId?: string;
}) {
  const language = useUiLanguage();
  const t = previewLabels(language);
  const { workspaceId, projectId, onOpenAgents, onOpenCard, registerLeaveGuard } = props;
  const { value: snapshot, refresh: recheck, error } = useTeamConversationAccess(props, async expectedMemberId => {
    const [value, { member, projects }] = await Promise.all([
      window.studio.teamDesignGuide({ workspaceId, projectId, expectedMemberId }), window.studio.teamWorkspace(workspaceId)]);
    const project = projects.find(item => item.id === projectId);
    if (value.projectId !== projectId || value.workspaceId !== workspaceId || value.memberId !== member.id || !project) throw new Error();
    return { ...value, codeLimit: codeLimitFor(member, project) };
  });
  const [decision, setDecision] = useState<{ identity: string; revision: number; approved: DesignGuide['approved'] }>();
  const [selection, setSelection] = useState<{ identity: string; view: 'chat' | 'rules' | 'proofs' | 'style' | 'create' }>(), beforeStyle = useRef<'chat' | 'rules' | 'proofs' | 'create'>('chat'), [createOpened, setCreateOpened] = useState(false);
  const [proofRefresh, setProofRefresh] = useState(0), here = snapshot?.workspaceId === workspaceId && snapshot.projectId === projectId ? JSON.stringify([workspaceId, projectId, snapshot.memberId]) : undefined;
  useAimedAt(here ? projectId : '', () => { setCreateOpened(true); setSelection({ identity: here!, view: 'create' }); });
  const [allCards, setAllCards] = useState(false);
  if (!snapshot || snapshot.workspaceId !== workspaceId || snapshot.projectId !== projectId) {
    return <section className="shared-design" aria-label={t('team')}>{error
      ? <div role="alert" className="inline-error">{guideLabels(language)('access')}
        <button type="button" className="secondary-button" onClick={recheck}>{t('refresh')}</button>
      </div> : <p role="status">{t('loadingRules')}</p>}</section>;
  }
  const scope = { workspaceId, projectId, expectedMemberId: snapshot.memberId };
  const identity = JSON.stringify([workspaceId, projectId, snapshot.memberId]);
  const open = (view: 'chat' | 'rules' | 'proofs' | 'style' | 'create') => setSelection({ identity, view });
  const cardId = allCards ? undefined : props.initialProofCardId;
  const requested = selection?.identity === identity ? selection.view : cardId ? 'proofs' : 'chat';
  const view = requested === 'chat' && !snapshot.ownerGuide ? 'rules' : requested;
  const showProofs = view === 'proofs';
  // Use the acknowledged decision until the next access refresh has caught up.
  const approved = snapshot.ownerGuide && decision?.identity === identity && decision.revision > snapshot.ownerGuide.revision
    ? decision.approved : snapshot.approved;
  const proofs = showProofs && <TeamDesignProofs scope={scope} projectName={snapshot.projectName} cardId={cardId}
    teamRuleRevision={approved?.revision ?? null} ownerView={Boolean(snapshot.ownerGuide)} codeLimit={snapshot.codeLimit}
    reviewAllowed={Boolean(approved?.requestScreenshot && approved.allowOwnerReview && approved.workspaceId === workspaceId)}
    onOpenCard={onOpenCard} refresh={proofRefresh} />;
  return <section className="shared-design" aria-label={t('team')} data-mode={view}>
    <nav className="design-workspace-modes" aria-label={t('choose')}>
      <h2>{t('title')}</h2>
      {snapshot.ownerGuide && <button type="button" data-design-view="chat" title={t('talk')} aria-pressed={view === 'chat'} onClick={() => open('chat')}>
        <MessageCircle size={16} aria-hidden />{t('chat')}</button>}
      <button type="button" data-design-view="rules" aria-pressed={view === 'rules'} onClick={() => open('rules')}>
        <ListChecks size={16} aria-hidden />{t('rules')}</button>
      <button type="button" data-design-view="proofs" aria-pressed={showProofs} onClick={() => open('proofs')}>
        <Images size={16} aria-hidden />{t('cardCaptures')}</button>
      <button type="button" data-design-view="create" aria-pressed={view === 'create'} onClick={() => { setCreateOpened(true); open('create'); }}>
        <Shapes size={16} aria-hidden />{t('make')}</button>
      {showProofs && <button type="button" aria-label={t('refreshCaptures')} title={t('refreshCaptures')}
        onClick={() => { recheck(); setProofRefresh(value => value + 1); }}><RefreshCw size={16} aria-hidden /></button>}
    </nav>
    <ProjectStyle scope={{ projectId, team: { workspaceId, expectedMemberId: scope.expectedMemberId } }} open={view === 'style'} onOpenAgents={onOpenAgents}
      onOpen={() => { if (view !== 'style') beforeStyle.current = view; open('style'); }} onClose={() => open(beforeStyle.current)} />
    {createOpened && <div hidden={view !== 'create'}><CreationStudio scope={{ projectId, team: { workspaceId, expectedMemberId: scope.expectedMemberId } }} onOpenCard={onOpenCard} onOpenAgents={onOpenAgents} /></div>}
    <div hidden={showProofs || view === 'style' || view === 'create'}>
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
    {showProofs && cardId ? <CardCaptures key={JSON.stringify([identity, cardId, proofRefresh])} scope={scope}
      cardId={cardId} onOpenCard={onOpenCard} clear={() => { open('proofs'); setAllCards(true); }}>
      {proofs}
    </CardCaptures> : proofs}
  </section>;
}
