import type { HostedTeamMember, HostedTeamWorkspace } from '../../main/team-local-service';

const accessLabel = { none: 'kein Zugang', read: 'nur lesen', edit: 'Teamrolle übernehmen' };
const grants = [
  { id: 'manage_task', label: 'Aufgabensteuerung', remove: 'Zusatzrecht entfernen', confirm: 'Aufgabensteuerung bestätigen',
    description: 'Erlaubt, Karten zu verschieben und die Priorität zu ändern. Planfreigaben und das Übernehmen von Code bleiben getrennt.' },
  { id: 'start_agent', label: 'Agentenstart', remove: 'Agentenstartrecht entfernen', confirm: 'Agentenstart bestätigen',
    description: 'Das Mitglied kann Agenten auf dem eigenen Gerät starten. Mit Aufgabensteuerung kann ein Spaltenwechsel auch deinen lokalen Agenten starten.' },
  { id: 'share_result', label: 'Ergebnisweitergabe', remove: 'Weitergaberecht entfernen', confirm: 'Weitergabe bestätigen',
    description: 'Das Mitglied kann einen geprüften Git-Commit nach Bestätigung an deinen Rechner senden. Du prüfst die Änderungen vor der Übernahme.' },
] as const;
export type ProjectGrant = typeof grants[number]['id'];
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
  const { id, displayName, role, roleRevision, projectAccess } = member;
  const access = projectAccess ?? defaultAccess;
  const active = access === 'edit';
  const reviewing = review?.memberId === id && review.roleRevision === roleRevision ? review.right : null;
  return <details className="team-workspace-member-rights" onToggle={event => {
    if (!event.currentTarget.open && reviewing) onReview(null);
  }}>
    <summary aria-label={`Projektrechte für ${displayName}`}>Projektrechte</summary>
    <label>Projektzugang
      <select value={projectAccess ?? 'inherit'} disabled={busy} onChange={event => {
        onReview(null);
        const choice = event.currentTarget.value;
        onAccess(choice === 'inherit' ? null : choice as HostedTeamWorkspace['defaultMemberAccess']);
      }}>
        <option value="inherit">Projektstandard: {accessLabel[defaultAccess]}</option>
        <option value="read">Eigene Freigabe: nur lesen</option>
        {role !== 'viewer' ? <option value="edit">Eigene Freigabe: Teamrolle nutzen</option>
          : projectAccess === 'edit' && <option value="edit" disabled>Eigene Freigabe: Rolle „Ansicht“</option>}
        <option value="none">Kein Zugang</option>
      </select>
    </label>
    <p className="team-access-rule">Die Auswahl gilt sofort für dieses Projekt.
      {!active && ' Zusatzrechte wirken erst bei vollem Projektzugang.'}</p>
    {grants.map(({ id: right, label, description, remove, confirm }) => {
      if (right === 'share_result' && role === 'viewer') return null;
      return <div key={right} className="team-workspace-extra-right">
        <strong>{label}</strong>
        <p>{description}</p>
        {role === 'admin' ? <small>In der Admin-Rolle enthalten.</small>
          : member.extraCapabilities.includes(right)
            ? <button type="button" className="text-button" disabled={busy} aria-label={`${remove} für ${displayName} · ${label}`}
              onClick={() => onGrant(right, false)}>{remove}</button>
            : reviewing === right ? <span className="team-workspace-confirm">
              <button type="button" disabled={busy} onClick={() => onGrant(right, true)}>{confirm}</button>
              <button type="button" disabled={busy} onClick={() => onReview(null)}>Abbrechen</button>
            </span>
              : <button type="button" className="text-button" disabled={busy}
                onClick={() => onReview({ memberId: id, roleRevision, right })}>{label} erlauben</button>}
      </div>;
    })}
  </details>;
}
