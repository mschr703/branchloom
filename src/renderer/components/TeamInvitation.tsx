import { useEffect, useState } from 'react';
import { Check, Copy, RefreshCw, UsersRound } from 'lucide-react';
import type { CloudCapacity } from '../../shared/cloud-account';
import type { ActiveTeamInvitation } from '../../main/team-workspace';
import './team-invitation.css';

type InviteRole = ActiveTeamInvitation['role'];

export function useInvitationCapacity(workspaceId: string | undefined, remote: boolean) {
  const [state, setState] = useState<{ id: string; value: CloudCapacity | null; failed?: boolean } | null>(null);
  const [attempt, setAttempt] = useState(0);
  const supported = remote && Boolean(workspaceId && window.studio.cloudTeamCapacity);
  useEffect(() => {
    if (!supported || !workspaceId) { setState(null); return; }
    let live = true;
    let pending = false;
    const load = async () => {
      if (pending || !live) return;
      pending = true;
      try {
        const value = await window.studio.cloudTeamCapacity(workspaceId);
        if (live) setState({ id: workspaceId, value });
      } catch {
        if (live) setState(previous => ({ id: workspaceId,
          value: previous?.id === workspaceId ? previous.value : null, failed: true }));
      } finally { pending = false; }
    };
    void load();
    const refresh = () => { if (!document.hidden) void load(); };
    const timer = setInterval(refresh, 15_000);
    document.addEventListener('visibilitychange', refresh);
    return () => { live = false; clearInterval(timer); document.removeEventListener('visibilitychange', refresh); };
  }, [workspaceId, supported, attempt]);
  const current = supported && state?.id === workspaceId ? state : null;
  const capacity = current?.value;
  return { capacity, full: Boolean(capacity && capacity.used >= capacity.seats),
    checking: supported && !current, failed: current?.failed, retry: () => { setState(null); setAttempt(value => value + 1); } };
}

export function InvitationCapacity({ state }: { state: ReturnType<typeof useInvitationCapacity> }) {
  const { capacity, checking, failed, full } = state;
  if (checking) return <p role="status" className="team-workspace-muted">Teamzugang wird geprüft…</p>;
  if (failed) return <div className="team-invite-capacity">
    <span>Freie Plätze konnten nicht geprüft werden.
      {capacity && <small>Zuletzt bestätigt · {capacity.used} von {capacity.seats} Plätzen belegt</small>}</span><button type="button" className="text-button"
      onClick={state.retry}>Erneut prüfen</button>
  </div>;
  if (!capacity) return null;
  return <div className="team-invite-capacity" role="status">
    <UsersRound size={17} aria-hidden="true" />
    <div><strong>{capacity.used} von {capacity.seats} Plätzen belegt</strong>
      <small>{full ? 'Alle Plätze sind belegt. Verwalte den Teamzugriff, um einen Platz freizugeben.'
        : 'Ein Platz wird erst beim Beitritt belegt.'}</small>
      <small>Teamzugang bis {new Date(capacity.endsAt).toLocaleString('de-DE', {
        dateStyle: 'medium', timeStyle: 'short',
      })} Uhr (Ortszeit)</small>
    </div>
    <button className="icon-button" type="button" title="Aktualisieren" aria-label="Freie Plätze aktualisieren"
      onClick={state.retry}><RefreshCw size={15} /></button>
  </div>;
}

const descriptions: Record<InviteRole, string> = {
  viewer: 'Kann das Projekt ansehen. Keine Bearbeitung oder Agentenstarts.',
  editor: 'Kann Entwürfe bearbeiten und Pläne vorschlagen. Für eigene Agenten ist eine Freigabe nötig.',
  developer: 'Kann Entwürfe und Vorschläge beitragen. Den eigenen Agenten kannst du nach dem Beitritt freigeben.',
  admin: 'Kann Pläne bestätigen, Aufgaben verwalten, Agenten starten und Ergebnisse teilen.',
};

export function InviteRoleHint({ role }: { role: InviteRole }) {
  return <small className="team-invite-role-hint" id="team-invite-role-hint">{descriptions[role]}</small>;
}

export function CopyInvite({ code, copy, joinUrl }: { code: string; copy: (code: string) => Promise<boolean>; joinUrl?: string }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 3500);
    return () => clearTimeout(timer);
  }, [copied]);
  const label = joinUrl ? 'Einladung kopieren' : 'Code kopieren';
  return <button type="button" className={joinUrl ? 'primary-button team-copy-invitation' : 'secondary-button team-copy-invitation'}
    aria-label={label} onClick={async () => setCopied(await copy(joinUrl ? joinUrl + '\n' + code : code))}>
    {copied ? <Check size={16} aria-hidden="true" /> : <Copy size={16} aria-hidden="true" />}
    {copied ? 'Kopiert' : label}
  </button>;
}
