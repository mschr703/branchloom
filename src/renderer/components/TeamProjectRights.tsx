import { useUiLanguage } from '../ui-language';
import { teamProjectText } from './team-project-language';
import { teamAccessText } from './team-access-language';
import './team-agent-setup.css';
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
    { id: 'manage_task', label: t.taskManagement, confirm: t.confirmTasks, description: t.tasksHint },
    { id: 'start_agent', label: t.agentStart, confirm: t.confirmAgent, description: t.agentHint },
    { id: 'share_result', label: t.shareResults, confirm: t.confirmShare, description: t.shareHint },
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
    {grants.map(({ id: right, label, description, confirm }) => {
      if ((right === 'share_result' && role === 'viewer') || (planningOnly && right !== 'manage_task')) return null;
      if (role === 'admin') return <div key={right} className="team-workspace-extra-right"><strong>{label}</strong><small>{t.included}</small></div>;
      const given = member.extraCapabilities.includes(right), asked = !given && reviewing === right;
      // Switching on only asks and says what the right means. Switching off applies at once.
      return <div key={right} className="team-workspace-extra-right">
        <button type="button" className="team-agent-start" role="switch" aria-checked={given} aria-label={`${label}: ${displayName}`}
          title={asked ? undefined : description} disabled={busy}
          onClick={() => given ? onGrant(right, false) : onReview(asked ? null : { memberId: id, roleRevision, right })}><strong>{label}</strong><span aria-hidden="true" /></button>
        {asked && <div className="team-right-question" role="group" aria-label={label}>
          <p>{description}</p>
          <span className="team-workspace-confirm">
            <button type="button" disabled={busy} onClick={() => onGrant(right, true)}>{confirm}</button>
            <button type="button" disabled={busy} onClick={() => onReview(null)}>{t.cancel}</button>
          </span>
        </div>}
      </div>;
    })}
  </details>;
}
