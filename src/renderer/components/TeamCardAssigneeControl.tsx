import { useRef, useState } from 'react';
import type { TeamProjectMember } from '../../main/team-remote-client';

interface Props {
  workspaceId: string;
  projectId: string;
  card: { id: string; revision: number; assigneeMemberId: string | null };
  members: TeamProjectMember[] | null;
  rosterError: string;
  canManageTask: boolean;
  onReload: () => Promise<void>;
}

/** A human assignee is distinct from the configured column agent and the member running a CLI. */
export function TeamCardAssigneeControl({ workspaceId, projectId, card, members, rosterError,
  canManageTask, onReload }: Props) {
  const [choice, setChoice] = useState(card.assigneeMemberId ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const pending = useRef<{ assigneeMemberId: string | null; mutationId: string } | null>(null);
  const currentMember = members?.find((member) => member.id === card.assigneeMemberId);
  const selectedMemberAvailable = !choice || Boolean(members?.some((member) => member.id === choice));
  const currentLabel = !card.assigneeMemberId ? 'Keine Person zugewiesen'
    : currentMember ? currentMember.displayName
      : members ? 'Zugewiesenes Mitglied nicht mehr verfügbar' : 'Zugewiesenes Mitglied derzeit nicht auflösbar';

  const apply = async () => {
    const assigneeMemberId = choice || null;
    if (busy || assigneeMemberId === card.assigneeMemberId || !members) return;
    const mutationId = pending.current?.assigneeMemberId === assigneeMemberId
      ? pending.current.mutationId : crypto.randomUUID();
    pending.current = { assigneeMemberId, mutationId };
    setBusy(true); setError('');
    try {
      await window.studio.assignTeamCard({ workspaceId, projectId, cardId: card.id,
        assigneeMemberId, expectedRevision: card.revision, mutationId });
      pending.current = null;
      await onReload();
    } catch (reason) {
      const message = reason instanceof Error ? reason.message : String(reason);
      setError(message.includes('changed') ? 'Die Karte wurde inzwischen geändert. Lade den aktuellen Stand vor einer neuen Zuweisung.'
        : message.includes('Coordinator is unavailable') ? 'Verbindung unterbrochen. Die Zuweisung kann erfolgt sein; erneutes Bestätigen verwendet dieselbe Änderungs-ID.'
          : message);
    } finally { setBusy(false); }
  };

  return <section className="team-card-assignee" aria-label="Zuständigkeit">
    <div className="team-card-assignee-current"><strong>Zuständig</strong><span>{currentLabel}</span></div>
    {rosterError ? <p className="inline-error" role="alert">Mitgliederliste nicht verfügbar: {rosterError}</p> : null}
    {canManageTask && members ? <div className="team-card-assignee-edit">
      <label>Person zuweisen<select aria-label="Zuständige Person" value={choice} disabled={busy}
        onChange={(event) => { setChoice(event.currentTarget.value); pending.current = null; setError(''); }}>
        <option value="">Niemand</option>
        {card.assigneeMemberId && !currentMember ? <option value={card.assigneeMemberId} disabled>Mitglied nicht mehr verfügbar</option> : null}
        {choice && choice !== card.assigneeMemberId && !selectedMemberAvailable
          ? <option value={choice} disabled>Auswahl nicht mehr verfügbar</option> : null}
        {members.map((member) => <option key={member.id} value={member.id}>{member.displayName}</option>)}
      </select></label>
      <button type="button" className="text-button" disabled={busy || !selectedMemberAvailable || (choice || null) === card.assigneeMemberId}
        onClick={() => void apply()}>{busy ? 'Speichert…' : 'Zuweisen'}</button>
    </div> : null}
    {error ? <p className="inline-error" role="alert">{error} <button type="button" className="text-button"
      onClick={() => void onReload()}>Aktuellen Stand laden</button></p> : null}
  </section>;
}
