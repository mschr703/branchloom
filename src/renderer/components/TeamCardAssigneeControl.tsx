import type { TeamProjectMember } from '../../main/team-remote-client';
import { useUiLanguage } from '../ui-language';
import { useCardChoice } from '../use-card-choice';
import { cardFieldLabels } from './team-card-fields-language';

interface Props {
  workspaceId: string;
  expectedMemberId: string;
  projectId: string;
  card: { id: string; revision: number; assigneeMemberId: string | null; workflowBound?: boolean };
  members: TeamProjectMember[] | null;
  rosterError: string;
  canManageTask: boolean;
  onReload: () => Promise<void>;
}

/** A human assignee is distinct from the configured column agent and the member running a CLI. */
export function TeamCardAssigneeControl({ workspaceId, expectedMemberId, projectId, card, members, rosterError,
  canManageTask, onReload }: Props) {
  const t = cardFieldLabels(useUiLanguage());
  const draft = useCardChoice({ cardId: card.id, revision: card.revision, current: card.assigneeMemberId, reload: onReload,
    send: (assigneeMemberId, request) => window.studio.assignTeamCard({ workspaceId, expectedMemberId, projectId, cardId: card.id, assigneeMemberId, ...request }) });
  const choice = draft.value ?? '';
  const editable = canManageTask && !!members;
  const notice = editable && card.workflowBound ? 'workflow-assignment-' + card.id : undefined;
  const currentMember = members?.find((member) => member.id === card.assigneeMemberId);
  const selectedMemberAvailable = !choice || Boolean(members?.some((member) => member.id === choice));
  const currentLabel = !card.assigneeMemberId ? t('nobodyAssigned')
    : currentMember ? currentMember.displayName : t(members ? 'assigneeGone' : 'assigneeUnknown');

  return <section className="team-card-assignee" aria-label={t('assigneeSection')}>
    {(!editable || (draft.pending && !draft.busy)) &&
      <div className="team-card-assignee-current"><strong>{t('assignee')}</strong><span>{currentLabel}</span></div>}
    {rosterError ? <p className="inline-error" role="alert">{t('rosterFailed', rosterError)}</p> : null}
    {notice && <p className="field-help" id={notice}>{t('workflowAssignment')}</p>}
    {editable ? <div className="team-card-assignee-edit">
      <label>{t(draft.pending && !draft.busy ? 'assignPerson' : 'assignee')}<select ref={draft.field} aria-label={t('assigneeField')} aria-describedby={notice} value={choice} disabled={draft.busy}
        onChange={(event) => void draft.pick(event.currentTarget.value || null)}>
        <option value="">{t('nobody')}</option>
        {card.assigneeMemberId && !currentMember ? <option value={card.assigneeMemberId} disabled>{t('memberGone')}</option> : null}
        {choice && choice !== card.assigneeMemberId && !selectedMemberAvailable
          ? <option value={choice} disabled>{t('choiceGone')}</option> : null}
        {members.map((member) => <option key={member.id} value={member.id}>{member.displayName}</option>)}
      </select></label>
      {draft.pending && !draft.busy && <button type="button" className="text-button" disabled={!selectedMemberAvailable}
        onClick={() => void draft.apply()}>{t(draft.uncertain ? 'resend' : 'assign')}</button>}
    </div> : null}
    {draft.problem ? <p className="inline-error" role="alert">{draft.problem} <button type="button" className="text-button"
      onClick={() => void draft.refresh()}>{t('reload')}</button></p> : null}
  </section>;
}
