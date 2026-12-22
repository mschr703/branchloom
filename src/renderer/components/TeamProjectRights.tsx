import { useUiLanguage } from '../ui-language';
import { teamProjectText } from './team-project-language';
import { teamAccessText } from './team-access-language';
import type { HostedTeamMember, HostedTeamWorkspace } from '../../main/team-local-service';

export type ProjectGrant = 'manage_task' | 'start_agent' | 'share_result';
export type GrantReview = { memberId: string; roleRevision: number; right: ProjectGrant };

interface Props {
  member: HostedTeamMember;
  defaultAccess: HostedTeamWorkspace['defaultMemberAccess'];
  busy: boolean;
  onAccess: (access: HostedTeamMember['projectAccess']) => void;
  onGrant: (right: ProjectGrant, grant: boolean) => void;
  review: GrantReview | null;
  onReview: (value: GrantReview | null) => void;
}

export function TeamProjectRights({ member, defaultAccess, busy, onAccess, onGrant, review, onReview }: Props) {
  const language = useUiLanguage();
  const t = teamProjectText[language];
  const accessLabel = { none: t.noEntry, read: t.readOnlyLabel, edit: t.inherit };
  const grants = [
    { id: 'manage_task', label: t.taskManagement, remove: t.removeGrant, confirm: t.confirmTasks,
      description: t.tasksHint },
    { id: 'start_agent', label: t.agentStart, remove: t.removeAgent, confirm: t.confirmAgent,
      description: t.agentHint },
    { id: 'share_result', label: t.shareResults, remove: t.removeShare, confirm: t.confirmShare,
      description: t.shareHint },
  ] as const;
  const { id, displayName, role, roleRevision, projectAccess, planningOnly } = member;
  const access = projectAccess ?? defaultAccess;
  const active = access === 'edit';
  const reviewing = review?.memberId === id && review.roleRevision === roleRevision ? review.right : null;
  return <details className="team-workspace-member-rights" onToggle={event => {
    if (!event.currentTarget.open && reviewing) onReview(null);
  }}>
    <summary aria-label={`${t.rightsFor} ${displayName}`}>{t.rights}</summary>
    <label>{t.projectAccess}
      <select value={projectAccess ?? 'inherit'} disabled={busy} onChange={event => {
        onReview(null);
        const choice = event.currentTarget.value;
        onAccess(choice === 'inherit' ? null : choice as HostedTeamWorkspace['defaultMemberAccess']);
      }}>
        <option value="inherit">{t.defaultAccess} {accessLabel[defaultAccess]}</option>
        <option value="read">{t.readGrant}</option>
        {role !== 'viewer' ? <option value="edit">{t.roleGrant}</option>
          : projectAccess === 'edit' && <option value="edit" disabled>{t.viewerGrant}</option>}
        <option value="none">{t.deny}</option>
      </select>
    </label>
    <p className="team-access-rule">{t.immediate}
      {!active && ' ' + t.grantHelp}</p>
    {planningOnly && <p>{teamAccessText[language].plannerRole}</p>}
    {grants.map(({ id: right, label, description, remove, confirm }) => {
      if ((right === 'share_result' && role === 'viewer') || (planningOnly && right !== 'manage_task')) return null;
      return <div key={right} className="team-workspace-extra-right">
        <strong>{label}</strong>
        <p>{description}</p>
        {role === 'admin' ? <small>{t.included}</small>
          : member.extraCapabilities.includes(right)
            ? <button type="button" className="text-button" disabled={busy} aria-label={`${remove} ${t.forMember} ${displayName} · ${label}`}
              onClick={() => onGrant(right, false)}>{remove}</button>
            : reviewing === right ? <span className="team-workspace-confirm">
              <button type="button" disabled={busy} onClick={() => onGrant(right, true)}>{confirm}</button>
              <button type="button" disabled={busy} onClick={() => onReview(null)}>{t.cancel}</button>
            </span>
              : <button type="button" className="text-button" disabled={busy}
                onClick={() => onReview({ memberId: id, roleRevision, right })}>{language === 'de' ? `${label} ${t.allow}` : `${t.allow} · ${label}`}</button>}
      </div>;
    })}
  </details>;
}
