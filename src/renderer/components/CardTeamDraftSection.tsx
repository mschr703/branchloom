import { useEffect, useRef, useState } from 'react';
import type { CollaborativeTeamBoard } from '../../main/team-remote-client';
import type { LinkedTeamReview } from '../team-card-focus';
import { TeamCardDraftEditor } from './TeamCardDraftEditor';
import { TeamCardPlanningRequests } from './TeamCardPlanningRequests';
import { failureText } from '../failure-text';
import { teamFailure } from '../team-failure';
import { useUiLanguage } from '../ui-language';
import { cardProposalLabels } from './team-card-proposal-language';
import './card-team-draft.css';

export type TeamReviewFocus = LinkedTeamReview;
interface Props {
  projectId: string;
  cardId: string;
  cardTitle: string;
  updatedAt?: string;
  teamReviewFocus?: TeamReviewFocus | null;
  onWorkspace?: (workspaceId: string | null) => void;
  onTeamCardChanged?: () => Promise<void>;
}

interface TeamCardAccess {
  card: CollaborativeTeamBoard['cards'][number];
  canEdit: boolean;
  canDecide: boolean;
  canPropose: boolean;
}

/** Never mount the previous card's live editor under a new project or card. */
export function CardTeamDraftSection(props: Props) {
  return <HostedCard key={`${props.projectId}:${props.cardId}`} {...props} />;
}

function HostedCard(props: Props) {
  const language = useUiLanguage(), t = cardProposalLabels(language);
  const { projectId, cardId } = props;
  const focus = props.teamReviewFocus?.cardId === cardId ? props.teamReviewFocus : null;
  const [workspaceId, setWorkspaceId] = useState<string | null>(null);
  const [open, setOpen] = useState(Boolean(focus));
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  const summary = useRef<HTMLElement>(null);

  useEffect(() => {
    let active = true;
    setError('');
    // Lookup only. Opening a local card must not restart a coordinator the owner stopped.
    void window.studio.teamProjectLink(projectId).then((link) => {
      if (!active) return;
      const id = link?.workspaceId ?? null;
      setWorkspaceId(id);
      // Only a successful lookup can establish that local-only controls are safe to use.
      props.onWorkspace?.(id);
      if (!id && focus) setError(t('noTeam'));
    }).catch((reason) => { if (active) setError(teamFailure(reason, language)); });
    return () => { active = false; };
  }, [projectId, retry]);

  useEffect(() => {
    if (!focus) return;
    setOpen(true);
    summary.current?.focus({ preventScroll: true });
    summary.current?.scrollIntoView?.({ block: 'nearest' });
  }, [focus?.requestId, focus?.token, workspaceId]);

  if (error) return <p className="inline-error" role="alert">{t('accessFailed', error)}{' '}
    <button className="text-button" type="button" onClick={() => setRetry((value) => value + 1)}>{t('retry')}</button>
  </p>;
  if (!workspaceId) return null;
  return <details className="card-detail-group card-team-draft" open={open} onToggle={(event) => setOpen(event.currentTarget.open)}>
    <summary ref={summary}>{t('draft')}</summary>
    {open ? <TeamCardContent {...props} workspaceId={workspaceId} teamReviewFocus={focus} /> : null}
  </details>;
}

function TeamCardContent({ workspaceId, projectId, cardId, cardTitle, updatedAt, teamReviewFocus, onTeamCardChanged }: Props & { workspaceId: string }) {
  const language = useUiLanguage(), t = cardProposalLabels(language);
  const [access, setAccess] = useState<TeamCardAccess | null>(null);
  const [error, setError] = useState('');
  const [refreshError, setRefreshError] = useState('');
  const [revisionCheck, setRevisionCheck] = useState(0);

  useEffect(() => {
    let active = true;
    // The local Card has no content revision. Use the same focused read and rights as the team board.
    async function read() {
      try {
        const [workspace, board] = await Promise.all([
          window.studio.teamWorkspace(workspaceId),
          window.studio.teamBoard({ workspaceId, projectId, focusCardId: cardId }),
        ]);
        if (!active) return;
        const project = workspace.projects.find((item) => item.id === projectId);
        const card = board.cards.find((item) => item.id === cardId);
        if (!project || workspace.member.workspaceId !== workspaceId || workspace.member.revokedAt)
          throw new Error(t('accessGone'));
        if (!card) throw new Error(t('cardGone'));
        setAccess({
          card, canEdit: project.canEditDraft === true, canPropose: project.canProposePlan === true,
          canDecide: project.canAcceptPlan === true && project.canManageTask === true &&
            (workspace.member.role === 'owner' || workspace.member.role === 'admin'),
        });
        setError('');
      } catch (reason) {
        if (!active) return;
        const detail = failureText(reason);
        // Keep the protected offline draft on transport failure only. A denied read clears the displayed data.
        if (!/(?:^|: )Coordinator is unavailable\.$/.test(detail)) setAccess(null);
        setError(teamFailure(reason, language));
      }
    }
    void read();
    const onVisible = () => { if (!document.hidden) setRevisionCheck((value) => value + 1); };
    document.addEventListener('visibilitychange', onVisible);
    const timer = setInterval(onVisible, 15_000);
    return () => { active = false; clearInterval(timer); document.removeEventListener('visibilitychange', onVisible); };
  }, [workspaceId, projectId, cardId, updatedAt, revisionCheck]);

  async function reload() {
    setRevisionCheck((value) => value + 1);
    try { await onTeamCardChanged?.(); setRefreshError(''); }
    catch { setRefreshError(t('cardNotLoaded')); }
  }

  return <div className="card-detail-group-content">
    {error || refreshError ? <p className="inline-error" role="alert">{error || refreshError}{' '}
      <button type="button" className="text-button" onClick={() => void reload()}>{t('retry')}</button></p> : null}
    {!access && !error ? <p role="status">{t('accessChecking')}</p> : null}
    {access ? <>
      <p className="card-team-draft-hint">{t('draftHint')}</p>
      <TeamCardDraftEditor workspaceId={workspaceId} projectId={projectId} cardId={cardId} cardTitle={cardTitle}
        canEdit={access.canEdit} onCardChanged={() => void reload()} />
      <TeamCardPlanningRequests workspaceId={workspaceId} projectId={projectId} card={access.card}
        canPropose={access.canPropose} canDecide={access.canDecide} offline={Boolean(error)}
        focusRequestId={teamReviewFocus?.requestId} focusToken={teamReviewFocus?.token} onReload={reload} />
    </> : null}
  </div>;
}
