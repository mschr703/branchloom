import type { LanguagePreference } from '../language';
import { boardLabels } from '../board-language';
import type { TeamProjectMember } from '../../main/team-remote-client';
import { projectMemberColor } from '../../shared/team-member-color';
import './team-card-assignee-identity.css';
import './team-member-color.css';

/** Shows a saved human assignment, never the member who happens to run an agent. */
export function TeamCardAssigneeIdentity({ memberId, members, language = 'de' }: {
  language?: LanguagePreference;
  memberId: string | null;
  members: TeamProjectMember[] | null;
}) {
  if (!memberId) return null;
  const t = boardLabels(language);
  const member = members?.find((item) => item.id === memberId);
  const label = member?.displayName ?? (members ? t('memberGone') : t('unknownOwner'));
  const initials = member?.displayName.trim().split(/\s+/).slice(0, 2).map((part) => part[0]?.toLocaleUpperCase()).join('');
  return <span className="team-card-assignee-identity" aria-label={t('assigned', label)} title={t('assigned', label)}>
    {member ? <span className="team-card-assignee-monogram" data-color={projectMemberColor(member.id, members)} aria-hidden="true">{initials}</span> : null}
    <span className="team-card-assignee-name">{label}</span>
  </span>;
}
