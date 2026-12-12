import { useEffect, useState, type FormEvent } from 'react';
import type { HostedTeamWorkspace, OwnedTeamWorkspace, TeamTailnetStatus } from '../../main/team-local-service';
import type { SavedTeamConnection } from '../../main/team-connection-store';
import type { TeamProjectMember } from '../../main/team-remote-client';
import type { ActiveTeamInvitation } from '../../main/team-workspace';
import { makeTeamInviteCode } from '../../shared/team-invite-code';
import './team-workspace-settings.css';

type InviteRole = 'admin' | 'editor' | 'developer' | 'viewer';
type FreshInvitation = { id: string; code: string; coordinatorUrl: string; expiresAt: string };
const messageOf = (reason: unknown) => reason instanceof Error ? reason.message : String(reason);

export function TeamWorkspaceSettings({ projectId, onConnectionChange }: { projectId?: string; onConnectionChange?: () => void }) {
  const [hosted, setHosted] = useState<HostedTeamWorkspace | null>(null);
  const [owned, setOwned] = useState<OwnedTeamWorkspace[]>([]);
  const [workspaceChoice, setWorkspaceChoice] = useState('');
  const [attachCandidate, setAttachCandidate] = useState<string | null>(null);
  const [connections, setConnections] = useState<SavedTeamConnection[]>([]);
  const [pendingJoin, setPendingJoin] = useState<{ coordinatorUrl: string; displayName: string } | null>(null);
  const [workspaceName, setWorkspaceName] = useState('');
  const [ownerName, setOwnerName] = useState('');
  const [role, setRole] = useState<InviteRole>('editor');
  const [invitation, setInvitation] = useState<FreshInvitation | null>(null);
  const [localInvitations, setLocalInvitations] = useState<ActiveTeamInvitation[]>([]);
  const [tailnet, setTailnet] = useState<TeamTailnetStatus>({ enabled: false, coordinatorUrl: null, reconnecting: false });
  const [inviteTransport, setInviteTransport] = useState<'local' | 'tailnet' | 'lan'>('local');
  const [lanOrigin, setLanOrigin] = useState('');
  const [coordinatorUrl, setCoordinatorUrl] = useState('');
  const [inviteSecret, setInviteSecret] = useState('');
  const [inviteCode, setInviteCode] = useState('');
  const [invitePreview, setInvitePreview] = useState<{ code: string; coordinatorUrl: string } | null>(null);
  const [inviteCodeError, setInviteCodeError] = useState(false);
  const [displayName, setDisplayName] = useState('');
  const [ownerCoordinatorUrl, setOwnerCoordinatorUrl] = useState('');
  const [ownerCredential, setOwnerCredential] = useState('');
  const [remoteOwnerChoice, setRemoteOwnerChoice] = useState('');
  const [remoteOwnerWorkspace, setRemoteOwnerWorkspace] = useState<Awaited<ReturnType<typeof window.studio.teamWorkspace>> | null>(null);
  const [remoteProjectChoice, setRemoteProjectChoice] = useState('');
  const [remoteMembers, setRemoteMembers] = useState<TeamProjectMember[]>([]);
  const [remoteRole, setRemoteRole] = useState<InviteRole>('editor');
  const [remoteInvitation, setRemoteInvitation] = useState<FreshInvitation | null>(null);
  const [remoteInvitations, setRemoteInvitations] = useState<ActiveTeamInvitation[]>([]);
  const [revokeInviteCandidate, setRevokeInviteCandidate] = useState<string | null>(null);
  const [remoteRevokeCandidate, setRemoteRevokeCandidate] = useState<string | null>(null);
  const [revokeCandidate, setRevokeCandidate] = useState<string | null>(null);
  const [grantCandidate, setGrantCandidate] = useState<string | null>(null);
  const [startCandidate, setStartCandidate] = useState<string | null>(null);
  const [shareCandidate, setShareCandidate] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  useEffect(() => {
    let active = true;
    setLoading(true); setError(''); setNotice(''); setInvitation(null);
    void Promise.all([projectId ? window.studio.hostedTeamProject(projectId) : Promise.resolve(null),
      window.studio.teamConnections(), window.studio.pendingTeamJoin(), window.studio.ownedTeamWorkspaces()])
      .then(([nextHosted, nextConnections, nextPending, nextOwned]) => {
        if (active) { setHosted(nextHosted); setConnections(nextConnections); setPendingJoin(nextPending);
          setOwned(nextOwned); setWorkspaceChoice(nextOwned[0]?.workspaceId ?? ''); if (nextHosted && projectId) {
            onConnectionChange?.();
            void window.studio.teamTailnetStatus(projectId).then((state) => { if (active) setTailnet(state); })
              .catch((reason: unknown) => { if (active) setError(messageOf(reason)); });
          } else setTailnet({ enabled: false, coordinatorUrl: null, reconnecting: false }); }
      })
      .catch((reason: unknown) => { if (active) setError(messageOf(reason)); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [projectId]);

  useEffect(() => {
    if (!hosted || !projectId) return;
    let active = true;
    const timer = setInterval(() => {
      if (document.hidden) return;
      void window.studio.teamTailnetStatus(projectId).then((state) => { if (active) setTailnet(state); })
        .catch(() => undefined);
    }, 5_000);
    return () => { active = false; clearInterval(timer); };
  }, [hosted?.workspaceId, projectId]);

  useEffect(() => {
    let active = true;
    if (!hosted) { setLocalInvitations([]); return; }
    setLocalInvitations([]); setRevokeInviteCandidate(null);
    void window.studio.teamInvitations(hosted.workspaceId).then((rows) => {
      if (active) setLocalInvitations(rows);
    }).catch((reason: unknown) => { if (active) setError(messageOf(reason)); });
    return () => { active = false; };
  }, [hosted?.workspaceId]);

  useEffect(() => {
    let active = true;
    setInvitePreview(null); setInviteCodeError(false);
    if (!inviteCode.trim()) return;
    const code = inviteCode.trim();
    void Promise.resolve().then(() => window.studio.inspectTeamInviteCode(code)).then((result) => {
      if (active) setInvitePreview({ code, coordinatorUrl: result.coordinatorUrl });
    }).catch(() => { if (active) setInviteCodeError(true); });
    return () => { active = false; };
  }, [inviteCode]);

  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !projectId) return;
    setBusy(true); setError(''); setNotice('');
    try {
      const next = await window.studio.createLocalTeamWorkspace({ projectId,
        workspaceName: workspaceName.trim(), ownerName: ownerName.trim() });
      setHosted(next); setConnections(await window.studio.teamConnections());
      onConnectionChange?.();
      setNotice('Team-Workspace auf diesem Gerät erstellt.');
    } catch (reason) { setError(messageOf(reason)); }
    finally { setBusy(false); }
  }

  async function addToWorkspace() {
    if (busy || !projectId || !owned.some((item) => item.workspaceId === workspaceChoice)) return;
    if (attachCandidate !== workspaceChoice) { setAttachCandidate(workspaceChoice); return; }
    setBusy(true); setError(''); setNotice('');
    try {
      setHosted(await window.studio.addProjectToTeamWorkspace({ projectId, workspaceId: workspaceChoice }));
      setAttachCandidate(null);
      onConnectionChange?.();
      setNotice('Projekt verknüpft. Mitglieder erhalten erst nach ausdrücklicher Projektfreigabe Zugang.');
    } catch (reason) { setError(messageOf(reason)); }
    finally { setBusy(false); }
  }

  async function invite() {
    if (busy || !projectId) return;
    setBusy(true); setError(''); setNotice(''); setInvitation(null);
    try {
      const created = await window.studio.inviteTeamMember({ projectId, role, transport: inviteTransport,
        ...(inviteTransport === 'lan' ? { lanOrigin: lanOrigin.trim() } : {}) });
      setInvitation({ id: created.inviteId, code: makeTeamInviteCode(created.coordinatorUrl, created.inviteSecret),
        coordinatorUrl: created.coordinatorUrl, expiresAt: created.expiresAt });
      setLocalInvitations(await window.studio.teamInvitations(hosted!.workspaceId));
      setNotice('Einladung erstellt. Der Code wird nur jetzt angezeigt.');
    } catch (reason) { setError(messageOf(reason)); }
    finally { setBusy(false); }
  }

  async function toggleTailnet() {
    if (busy || !projectId) return;
    setBusy(true); setError(''); setNotice(''); setInvitation(null);
    try {
      const next = tailnet.enabled || tailnet.reconnecting ? await window.studio.disableTeamTailnet(projectId)
        : await window.studio.enableTeamTailnet(projectId);
      setTailnet(next);
      if (!next.enabled) setInviteTransport('local');
      setNotice(next.enabled ? 'Tailscale-Teamzugang ist auf diesem Gerät aktiv.' : 'Tailscale-Teamzugang beendet.');
    } catch (reason) { setError(messageOf(reason)); }
    finally { setBusy(false); }
  }

  async function refreshMembers() {
    if (busy || !projectId) return;
    setBusy(true); setError('');
    try { setHosted(await window.studio.hostedTeamProject(projectId)); }
    catch (reason) { setError(messageOf(reason)); }
    finally { setBusy(false); }
  }

  async function revoke(memberId: string) {
    if (busy || !projectId) return;
    setBusy(true); setError(''); setNotice('');
    try {
      setHosted(await window.studio.revokeTeamMember({ projectId, memberId }));
      setNotice('Zugriff widerrufen. Neue Anfragen dieses Mitglieds werden abgewiesen.');
      setRevokeCandidate(null);
    } catch (reason) { setError(messageOf(reason)); }
    finally { setBusy(false); }
  }

  async function setProjectAccess(memberId: string, access: 'none' | 'read' | 'edit' | null) {
    if (busy || !projectId) return;
    setBusy(true); setError(''); setNotice('');
    try {
      setHosted(await window.studio.setTeamProjectAccess({ projectId, memberId, access }));
      setNotice('Projektzugang aktualisiert. Neue Team-Anfragen verwenden die aktuellen Rechte.');
    } catch (reason) { setError(messageOf(reason)); }
    finally { setBusy(false); }
  }

  async function setExtraGrant(memberId: string, capability: 'manage_task' | 'start_agent' | 'share_result', grant: boolean) {
    if (busy || !projectId) return;
    setBusy(true); setError(''); setNotice('');
    try {
      setHosted(await window.studio.setTeamCapabilityGrant({ projectId, memberId, capability, grant }));
      setGrantCandidate(null); setStartCandidate(null); setShareCandidate(null);
      const label = capability === 'start_agent' ? 'Agentenstart' : capability === 'share_result' ? 'Ergebnisweitergabe' : 'Aufgabensteuerung';
      setNotice(`${label} ${grant ? 'freigegeben' : 'entfernt'}.`);
    } catch (reason) { setError(messageOf(reason)); }
    finally { setBusy(false); }
  }

  async function join(event: FormEvent<HTMLFormElement>, legacy = false) {
    event.preventDefault();
    if (busy || (!legacy && invitePreview?.code !== inviteCode.trim())) return;
    setBusy(true); setError(''); setNotice('');
    try {
      const joined = await window.studio.joinTeam(legacy
        ? { coordinatorUrl: coordinatorUrl.trim(), inviteSecret: inviteSecret.trim(), displayName: displayName.trim() }
        : { inviteCode: inviteCode.trim(), displayName: displayName.trim() });
      setConnections(await window.studio.teamConnections()); setPendingJoin(null); setInviteSecret(''); setInviteCode('');
      onConnectionChange?.();
      setNotice(`Mit ${joined.displayName} als ${joined.role} verbunden. Du kannst jetzt einen gemeinsamen Kartenentwurf öffnen.`);
    } catch (reason) {
      setError(messageOf(reason));
      setPendingJoin(await window.studio.pendingTeamJoin().catch(() => null));
    } finally { setBusy(false); }
  }

  async function resume() {
    if (busy) return;
    setBusy(true); setError(''); setNotice('');
    try {
      await window.studio.resumeTeamJoin();
      setConnections(await window.studio.teamConnections()); setPendingJoin(null); setInviteSecret('');
      onConnectionChange?.();
      setNotice('Einladung fortgesetzt und Teamzugang gespeichert.');
    } catch (reason) { setError(messageOf(reason)); }
    finally { setBusy(false); }
  }

  async function cancel() {
    if (busy) return;
    setBusy(true); setError(''); setNotice('');
    try { await window.studio.cancelTeamJoin(); setPendingJoin(null); setNotice('Ausstehende Einladung verworfen.'); }
    catch (reason) { setError(messageOf(reason)); }
    finally { setBusy(false); }
  }

  async function connectOwner(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setBusy(true); setError(''); setNotice('');
    try {
      const saved = await window.studio.connectHostedOwner({ coordinatorUrl: ownerCoordinatorUrl.trim(),
        credential: ownerCredential.trim() });
      setConnections(await window.studio.teamConnections());
      setRemoteOwnerChoice(saved.workspaceId); setRemoteOwnerWorkspace(null); setRemoteInvitation(null);
      onConnectionChange?.();
      setNotice('Owner-Zugang geschützt auf diesem Gerät gespeichert.');
    } catch (reason) { setError(messageOf(reason)); }
    finally { setOwnerCredential(''); setBusy(false); }
  }

  async function openRemoteOwner(workspaceId: string) {
    if (busy || !workspaceId) return;
    setBusy(true); setError(''); setNotice(''); setRemoteInvitation(null); setRemoteRevokeCandidate(null);
    setRemoteInvitations([]); setRevokeInviteCandidate(null);
    try {
      const workspace = await window.studio.teamWorkspace(workspaceId);
      if (workspace.member.role !== 'owner') throw new Error('Dieser Zugang ist kein Owner-Zugang.');
      const firstProject = workspace.projects[0]?.id ?? '';
      const [members, invitations] = await Promise.all([
        firstProject ? window.studio.teamProjectMembers({ workspaceId, projectId: firstProject }) : Promise.resolve([]),
        window.studio.teamInvitations(workspaceId),
      ]);
      setRemoteOwnerChoice(workspaceId); setRemoteOwnerWorkspace(workspace);
      setRemoteProjectChoice(firstProject); setRemoteMembers(members); setRemoteInvitations(invitations);
    } catch (reason) { setError(messageOf(reason)); }
    finally { setBusy(false); }
  }

  async function selectRemoteProject(projectId: string) {
    if (busy || !remoteOwnerChoice) return;
    setBusy(true); setError(''); setRemoteInvitation(null); setRemoteRevokeCandidate(null);
    try {
      setRemoteMembers(await window.studio.teamProjectMembers({ workspaceId: remoteOwnerChoice, projectId }));
      setRemoteProjectChoice(projectId);
    } catch (reason) { setError(messageOf(reason)); }
    finally { setBusy(false); }
  }

  async function inviteRemote() {
    if (busy || !remoteOwnerChoice) return;
    setBusy(true); setError(''); setNotice(''); setRemoteInvitation(null);
    try {
      const created = await window.studio.inviteHostedMember({ workspaceId: remoteOwnerChoice, role: remoteRole });
      setRemoteInvitation({ id: created.inviteId, code: makeTeamInviteCode(created.coordinatorUrl, created.inviteSecret),
        coordinatorUrl: created.coordinatorUrl, expiresAt: created.expiresAt });
      setRemoteInvitations(await window.studio.teamInvitations(remoteOwnerChoice));
      setNotice('Einladung erstellt. Der Code wird nur jetzt angezeigt.');
    } catch (reason) { setError(messageOf(reason)); }
    finally { setBusy(false); }
  }

  async function revokeRemote(memberId: string) {
    if (busy || !remoteOwnerChoice || !remoteProjectChoice) return;
    setBusy(true); setError(''); setNotice('');
    try {
      await window.studio.revokeHostedMember({ workspaceId: remoteOwnerChoice, memberId });
      setRemoteMembers(await window.studio.teamProjectMembers({ workspaceId: remoteOwnerChoice,
        projectId: remoteProjectChoice }));
      setRemoteRevokeCandidate(null);
      setNotice('Zugriff widerrufen. Neue Anfragen werden abgewiesen.');
    } catch (reason) { setError(messageOf(reason)); }
    finally { setBusy(false); }
  }

  async function copyInvitation(code: string) {
    try { await navigator.clipboard.writeText(code); setError(''); setNotice('Einladungscode kopiert.'); }
    catch { setError('Kopieren fehlgeschlagen. Markiere den Code und kopiere ihn manuell.'); }
  }

  async function revokeInvitation(workspaceId: string, inviteId: string, remote: boolean) {
    if (busy) return;
    setBusy(true); setError(''); setNotice('');
    try {
      await window.studio.revokeTeamInvitation({ workspaceId, inviteId });
      if (remote) { setRemoteInvitations((rows) => rows.filter((row) => row.id !== inviteId));
        if (remoteInvitation?.id === inviteId) setRemoteInvitation(null); }
      else { setLocalInvitations((rows) => rows.filter((row) => row.id !== inviteId));
        if (invitation?.id === inviteId) setInvitation(null); }
      setRevokeInviteCandidate(null);
      setNotice('Einladung zurückgezogen. Der Code funktioniert nicht mehr.');
    } catch (reason) { setError(messageOf(reason)); }
    finally { setBusy(false); }
  }

  const remoteOwnerConnections = connections.filter((connection) => connection.role === 'owner' &&
    !owned.some((item) => item.workspaceId === connection.workspaceId));
  const reviewedOrigin = invitePreview?.code === inviteCode.trim() ? invitePreview.coordinatorUrl : null;
  const roleLabel: Record<InviteRole, string> = { admin: 'Admin', editor: 'Mitglied',
    developer: 'Entwicklung', viewer: 'Ansicht' };
  function invitationList(rows: ActiveTeamInvitation[], workspaceId: string, remote: boolean) {
    if (!rows.length) return null;
    return <div className="team-workspace-active-invites"><strong>Offene Einladungen</strong>
      <ul>{rows.map((row) => <li key={row.id}><span>{roleLabel[row.role]} · bis {new Date(row.expiresAt).toLocaleString('de-DE')}</span>
        {revokeInviteCandidate === row.id ? <span className="team-workspace-confirm">
          <button type="button" disabled={busy} onClick={() => void revokeInvitation(workspaceId, row.id, remote)}>Zurückziehen bestätigen</button>
          <button type="button" disabled={busy} onClick={() => setRevokeInviteCandidate(null)}>Abbrechen</button>
        </span> : <button type="button" className="text-button" disabled={busy}
          onClick={() => setRevokeInviteCandidate(row.id)}>Code zurückziehen</button>}</li>)}</ul>
      <small>Hier stehen keine Geheimcodes. Ein zurückgezogener Code kann nicht mehr verwendet werden.</small>
    </div>;
  }

  return <section className="team-workspace-settings" aria-label="Team-Workspace">
    <header><h3>Team-Workspace</h3><p>Projekte gemeinsam verwalten – auf diesem Gerät, über Tailscale oder über einen gehosteten Koordinator.</p></header>
    {loading ? <p className="team-workspace-muted">Teamzugang wird geladen…</p> : null}
    <details className="team-workspace-join" open={!connections.length ? true : undefined}><summary>Mit Einladung beitreten</summary>
      {pendingJoin ? <div className="team-workspace-pending"><p>Eine Einladung von {pendingJoin.coordinatorUrl} für {pendingJoin.displayName} wartet auf Wiederholung.</p>
        <button type="button" className="secondary-button" disabled={busy} onClick={() => void resume()}>Erneut verbinden</button>
        <button type="button" className="text-button" disabled={busy} onClick={() => void cancel()}>Verwerfen</button></div>
        : <><form className="team-workspace-form team-workspace-code-join" onSubmit={(event) => void join(event)}>
          <label>Einladungscode<input value={inviteCode} onChange={(event) => setInviteCode(event.currentTarget.value)}
            required maxLength={500} autoComplete="off" spellCheck={false} placeholder="BL1.…" /></label>
          <label>Dein Name<input value={displayName} onChange={(event) => setDisplayName(event.currentTarget.value)}
            maxLength={80} required autoComplete="name" /></label>
          {reviewedOrigin ? <p className="team-workspace-code-destination">Verbindung zu <strong>{reviewedOrigin}</strong>. Prüfe die Adresse, bevor du beitrittst.</p>
            : inviteCodeError ? <p className="team-workspace-code-error">Code nicht erkannt. Bitte vollständig einfügen.</p> : null}
          <button type="submit" className="secondary-button" disabled={busy || !reviewedOrigin}>Team beitreten</button>
        </form>
        <p className="team-workspace-muted">Der Code gilt nur einmal. Nutze einen Code von einer Person, der du vertraust.</p>
        <details className="team-workspace-legacy"><summary>Ältere Einladung mit Adresse und Code</summary>
          <form className="team-workspace-form" onSubmit={(event) => void join(event, true)}>
            <label>Koordinator-Adresse<input value={coordinatorUrl} onChange={(event) => setCoordinatorUrl(event.currentTarget.value)}
              required placeholder="https://team.example.org" autoComplete="url" /></label>
            <label>Alter Einladungscode<input value={inviteSecret} onChange={(event) => setInviteSecret(event.currentTarget.value)}
              required autoComplete="off" /></label>
            <label>Dein Name<input value={displayName} onChange={(event) => setDisplayName(event.currentTarget.value)}
              maxLength={80} required autoComplete="name" /></label>
            <button type="submit" className="secondary-button" disabled={busy}>Mit älterer Einladung verbinden</button>
          </form>
        </details></>}
    </details>
    {!loading && !hosted && projectId ? <form className="team-workspace-form team-workspace-create" onSubmit={(event) => void create(event)}>
      <label>Workspace-Name<input value={workspaceName} onChange={(event) => setWorkspaceName(event.currentTarget.value)} maxLength={80} required placeholder="Produktteam" /></label>
      <label>Dein Name<input value={ownerName} onChange={(event) => setOwnerName(event.currentTarget.value)} maxLength={80} required placeholder="Max" /></label>
      <button type="submit" className="secondary-button" disabled={busy}>Auf diesem Gerät erstellen</button>
    </form> : null}
    {!loading && !hosted && projectId && owned.length ? <div className="team-workspace-attach">
      <p>Dieses Projekt einem vorhandenen Workspace hinzufügen. Bestehende und spätere Mitglieder sehen es erst nach einer eigenen Projektfreigabe.</p>
      <label>Team-Workspace<select value={workspaceChoice} disabled={busy} onChange={(event) => {
        setWorkspaceChoice(event.currentTarget.value); setAttachCandidate(null);
      }}>{owned.map((item) => <option key={item.workspaceId} value={item.workspaceId}>
        {item.name} · {item.projectCount} Projekte · {item.memberCount} Mitglieder</option>)}</select></label>
      {attachCandidate === workspaceChoice ? <span className="team-workspace-confirm">
        <button type="button" disabled={busy} onClick={() => void addToWorkspace()}>Projekt hinzufügen bestätigen</button>
        <button type="button" disabled={busy} onClick={() => setAttachCandidate(null)}>Abbrechen</button>
      </span> : <button type="button" className="secondary-button" disabled={busy} onClick={() => void addToWorkspace()}>Projekt hinzufügen</button>}
    </div> : null}
    {hosted ? <div className="team-workspace-hosted">
      <div className="team-workspace-title"><strong>{hosted.name}</strong><span>{hosted.members.filter((member) => !member.revokedAt).length} Mitglieder · lokal erreichbar</span>
        <button type="button" className="text-button" disabled={busy} onClick={() => void refreshMembers()}>Mitglieder aktualisieren</button></div>
      <ul className="team-workspace-members">{hosted.members.filter((member) => !member.revokedAt).map((member) => <li key={member.id}>
        <div className="team-workspace-member-line"><span><strong>{member.displayName}</strong><small>{member.role}</small></span>
        {member.role !== 'owner' ? revokeCandidate === member.id ? <span className="team-workspace-confirm">
          <button type="button" disabled={busy} onClick={() => void revoke(member.id)}>Widerruf bestätigen</button>
          <button type="button" disabled={busy} onClick={() => setRevokeCandidate(null)}>Abbrechen</button>
        </span> : <button type="button" className="text-button" disabled={busy} onClick={() => setRevokeCandidate(member.id)}>Zugriff widerrufen</button> : null}</div>
        {member.role !== 'owner' ? <details className="team-workspace-member-rights"><summary>Projektrechte</summary>
          <label>Projektzugang<select value={member.projectAccess ?? 'inherit'} disabled={busy} onChange={(event) => void setProjectAccess(member.id,
            event.currentTarget.value === 'inherit' ? null : event.currentTarget.value as 'none' | 'read' | 'edit')}>
            <option value="inherit">{hosted.defaultMemberAccess === 'none' ? 'Projektstandard: kein Zugang' : 'Teamrolle übernehmen'}</option><option value="read">Nur lesen</option>
            {member.role !== 'viewer' ? <option value="edit">Teamrolle im Projekt nutzen</option> : null}
            <option value="none">Kein Zugang</option>
          </select></label>
          <div className="team-workspace-extra-right"><strong>Aufgabensteuerung</strong>
            <p>Erlaubt Priorität und Spaltenwechsel auf dem gemeinsamen Board. Agentenstart, Planfreigabe und Merge sind getrennte Rechte.</p>
            {member.role === 'admin' ? <small>Bereits durch die Admin-Rolle erlaubt.</small>
              : member.extraCapabilities.includes('manage_task')
                ? <button type="button" className="text-button" disabled={busy} onClick={() => void setExtraGrant(member.id, 'manage_task', false)}>Zusatzrecht entfernen</button>
                : grantCandidate === member.id ? <span className="team-workspace-confirm">
                  <button type="button" disabled={busy} onClick={() => void setExtraGrant(member.id, 'manage_task', true)}>Aufgabensteuerung bestätigen</button>
                  <button type="button" disabled={busy} onClick={() => setGrantCandidate(null)}>Abbrechen</button>
                </span> : <button type="button" className="text-button" disabled={busy} onClick={() => setGrantCandidate(member.id)}>Aufgabensteuerung erlauben</button>}
            {member.projectAccess === 'none' || member.projectAccess === 'read' ? <small>Dieses Zusatzrecht wirkt erst bei vollem Projektzugang.</small> : null}
          </div>
          <div className="team-workspace-extra-right"><strong>Agentenstart</strong>
            <p>Erlaubt einen Agentenlauf auf dem eigenen Gerät oder den Start deiner lokalen CLI durch einen Spaltenwechsel. Die Ergebnisweitergabe bleibt ein eigenes Recht. Für den Spaltenwechsel sind zusätzlich Aufgabensteuerung und voller Projektzugang nötig.</p>
            {member.role === 'admin' ? <small>Bereits durch die Admin-Rolle erlaubt.</small>
              : member.extraCapabilities.includes('start_agent')
                ? <button type="button" className="text-button" disabled={busy} onClick={() => void setExtraGrant(member.id, 'start_agent', false)}>Agentenstartrecht entfernen</button>
                : startCandidate === member.id ? <span className="team-workspace-confirm">
                  <button type="button" disabled={busy} onClick={() => void setExtraGrant(member.id, 'start_agent', true)}>Agentenstart bestätigen</button>
                  <button type="button" disabled={busy} onClick={() => setStartCandidate(null)}>Abbrechen</button>
                </span> : <button type="button" className="text-button" disabled={busy} onClick={() => setStartCandidate(member.id)}>Agentenstart erlauben</button>}
            {member.projectAccess === 'none' || member.projectAccess === 'read' ? <small>Dieses Zusatzrecht wirkt erst bei vollem Projektzugang.</small> : null}
          </div>
          {member.role !== 'viewer' ? <div className="team-workspace-extra-right"><strong>Ergebnisweitergabe</strong>
            <p>Erlaubt dem Mitglied, einen geprüften, committed Git-Stand nach eigenem Klick an diesen Team-Host zu senden. Agentenstart allein gibt dieses Recht nicht; der Host prüft den Code danach separat.</p>
            {member.role === 'admin' ? <small>Bereits durch die Admin-Rolle erlaubt.</small>
              : member.extraCapabilities.includes('share_result')
                ? <button type="button" className="text-button" disabled={busy} onClick={() => void setExtraGrant(member.id, 'share_result', false)}>Weitergaberecht entfernen</button>
                : shareCandidate === member.id ? <span className="team-workspace-confirm">
                  <button type="button" disabled={busy} onClick={() => void setExtraGrant(member.id, 'share_result', true)}>Weitergabe bestätigen</button>
                  <button type="button" disabled={busy} onClick={() => setShareCandidate(null)}>Abbrechen</button>
                </span> : <button type="button" className="text-button" disabled={busy} onClick={() => setShareCandidate(member.id)}>Ergebnisweitergabe erlauben</button>}
            {member.projectAccess === 'none' || member.projectAccess === 'read' ? <small>Dieses Zusatzrecht wirkt erst bei vollem Projektzugang.</small> : null}
          </div> : null}
        </details> : null}
      </li>)}</ul>
      <div className="team-workspace-tailnet"><strong>Tailscale-Zugang</strong>
        <p>{tailnet.enabled ? `Aktiv auf ${tailnet.coordinatorUrl}. Nur Geräte in deinem Tailnet erreichen diesen Koordinator.`
          : tailnet.reconnecting ? 'Der Tailscale-Zugang ist derzeit nicht erreichbar. Branchloom versucht, den zuvor aktivierten Listener auf diesem Gerät wiederherzustellen; bis dahin sind keine neuen Einladungen über Tailscale möglich.'
            : 'Aus. Für ein zweites Gerät im selben Tailnet bewusst aktivieren. Die Freigabe endet beim Schließen von Branchloom.'}</p>
        <button type="button" className="secondary-button" disabled={busy} onClick={() => void toggleTailnet()}>
          {tailnet.enabled || tailnet.reconnecting ? 'Tailscale-Zugang beenden' : 'Tailscale-Zugang aktivieren'}</button>
      </div>
      <div className="team-workspace-invite"><label>Rolle<select value={role} disabled={busy} onChange={(event) => setRole(event.currentTarget.value as InviteRole)}>
        <option value="editor">Mitglied · Entwürfe und Vorschläge</option><option value="developer">Entwicklung · Entwürfe</option>
        <option value="viewer">Ansicht · lesen</option><option value="admin">Admin · erweiterte Rechte</option>
      </select></label><label>Verbindung<select value={inviteTransport} disabled={busy} onChange={(event) => {
        setInviteTransport(event.currentTarget.value as 'local' | 'tailnet' | 'lan'); setInvitation(null);
      }}><option value="local">Dieser Rechner</option><option value="tailnet" disabled={!tailnet.enabled}>Anderes Gerät über Tailscale</option>
        <option value="lan">Lokales Netz mit HTTPS-Proxy</option>
      </select></label><button type="button" className="secondary-button" disabled={busy} onClick={() => void invite()}>Einladung erstellen</button></div>
      {inviteTransport === 'lan' ? <div className="team-workspace-lan">
        <label>HTTPS-Adresse im lokalen Netz<input value={lanOrigin} disabled={busy}
          onChange={(event) => setLanOrigin(event.currentTarget.value)} placeholder="https://192.168.1.20:8443" /></label>
        <small>Der Proxy muss auf {hosted.coordinatorUrl} zeigen und ein auf beiden Geräten vertrauenswürdiges Zertifikat verwenden. Branchloom prüft die Verbindung vor der Einladung.</small>
        <button type="button" className="text-button" onClick={() => void window.studio.openTeamLanGuide()}>Einrichtung öffnen</button>
      </div> : null}
      {invitation ? <div className="team-workspace-invitation" role="status">
        <p>Ein Code für die eingeladene Person · einmalig gültig bis {new Date(invitation.expiresAt).toLocaleString('de-DE')}.</p>
        <div className="team-workspace-code-row"><label>Einladungscode<input readOnly value={invitation.code}
          onFocus={(event) => event.currentTarget.select()} /></label>
          <button type="button" className="secondary-button" onClick={() => void copyInvitation(invitation.code)}>Code kopieren</button></div>
        <small>Der Code enthält die Serveradresse und berechtigt einmalig zum Beitritt. Gib ihn nur der eingeladenen Person. {inviteTransport === 'tailnet'
          ? 'Der Tailscale-Zugang muss auf beiden Geräten aktiv bleiben.' : inviteTransport === 'lan'
            ? 'Das HTTPS-Zertifikat muss auf dem zweiten Gerät vertrauenswürdig sein.' : 'Dieser Code funktioniert nur auf diesem Rechner.'}</small>
      </div> : null}
      {invitationList(localInvitations, hosted.workspaceId, false)}
    </div> : null}
    <details className="team-workspace-join team-workspace-owner-connect"><summary>Gehosteten Owner-Zugang verbinden</summary>
      <form className="team-workspace-form" onSubmit={(event) => void connectOwner(event)}>
        <label>HTTPS-Adresse<input value={ownerCoordinatorUrl} onChange={(event) => setOwnerCoordinatorUrl(event.currentTarget.value)}
          required maxLength={300} placeholder="https://team.example.org" autoComplete="url" /></label>
        <label>Owner-Zugangsschlüssel<input type="password" value={ownerCredential}
          onChange={(event) => setOwnerCredential(event.currentTarget.value)} required maxLength={64} autoComplete="off" /></label>
        <small>Nur mit deinem eigenen Koordinator verbinden. Der Schlüssel wird auf diesem Gerät verschlüsselt gespeichert.</small>
        <button type="submit" className="secondary-button" disabled={busy}>Owner-Zugang verbinden</button>
      </form>
    </details>
    {remoteOwnerConnections.length ? <section className="team-workspace-remote-owner" aria-label="Gehosteten Workspace verwalten">
      <div className="team-workspace-title"><strong>Gehosteten Workspace verwalten</strong></div>
      <div className="team-workspace-remote-choice"><label>Zugang<select value={remoteOwnerChoice} disabled={busy}
        onChange={(event) => { setRemoteOwnerChoice(event.currentTarget.value); setRemoteOwnerWorkspace(null);
          setRemoteInvitation(null); setRemoteRevokeCandidate(null); setRemoteMembers([]); }}>
        <option value="">Zugang wählen</option>{remoteOwnerConnections.map((item) =>
          <option key={item.workspaceId} value={item.workspaceId}>{item.displayName} · {item.coordinatorUrl}</option>)}</select></label>
        <button type="button" className="secondary-button" disabled={busy || !remoteOwnerChoice}
          onClick={() => void openRemoteOwner(remoteOwnerChoice)}>Aktualisieren</button></div>
      {remoteOwnerWorkspace ? <>
        {remoteOwnerWorkspace.projects.length ? <label className="team-workspace-remote-project">Projekt<select value={remoteProjectChoice}
          disabled={busy} onChange={(event) => void selectRemoteProject(event.currentTarget.value)}>
          {remoteOwnerWorkspace.projects.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
        </select></label> : <p className="team-workspace-muted">Dieser Zugang hat noch kein Projekt.</p>}
        <div className="team-workspace-invite"><label>Rolle<select value={remoteRole} disabled={busy}
          onChange={(event) => setRemoteRole(event.currentTarget.value as InviteRole)}>
          <option value="editor">Mitglied · Entwürfe und Vorschläge</option>
          <option value="developer">Entwicklung · Entwürfe</option><option value="viewer">Ansicht · lesen</option>
          <option value="admin">Admin · erweiterte Rechte</option>
        </select></label><button type="button" className="secondary-button" disabled={busy}
          onClick={() => void inviteRemote()}>Gehostete Einladung erstellen</button></div>
        {remoteInvitation ? <div className="team-workspace-invitation" role="status">
          <p>Ein Code für die eingeladene Person · einmalig gültig bis {new Date(remoteInvitation.expiresAt).toLocaleString('de-DE')}.</p>
          <div className="team-workspace-code-row"><label>Einladungscode<input readOnly value={remoteInvitation.code}
            onFocus={(event) => event.currentTarget.select()} /></label>
            <button type="button" className="secondary-button" onClick={() => void copyInvitation(remoteInvitation.code)}>Code kopieren</button></div>
          <small>Der Code enthält die Serveradresse und berechtigt einmalig zum Beitritt. Gib ihn nur der eingeladenen Person.</small>
        </div> : null}
        {invitationList(remoteInvitations, remoteOwnerChoice, true)}
        {remoteProjectChoice ? <><p className="team-workspace-muted">Mitglieder mit Zugang zu diesem Projekt. Ein Widerruf entfernt die Person aus dem ganzen Workspace und allen Projekten.</p>
          <ul className="team-workspace-members">{remoteMembers.map((member) => <li key={member.id}>
            <div className="team-workspace-member-line"><span><strong>{member.displayName}</strong><small>{member.role}</small></span>
              {member.role !== 'owner' ? remoteRevokeCandidate === member.id ? <span className="team-workspace-confirm">
                <button type="button" disabled={busy} onClick={() => void revokeRemote(member.id)}>Für ganzen Workspace bestätigen</button>
                <button type="button" disabled={busy} onClick={() => setRemoteRevokeCandidate(null)}>Abbrechen</button>
              </span> : <button type="button" className="text-button" disabled={busy}
                onClick={() => setRemoteRevokeCandidate(member.id)}>Aus Workspace entfernen</button> : null}</div>
          </li>)}</ul></> : null}
      </> : null}
    </section> : null}
    {connections.length ? <p className="team-workspace-muted">Gespeicherte Teamzugänge: {connections.length}. Karten- und Whiteboard-Entwürfe können gemeinsam bearbeitet werden; persönliche Agenten-Zugänge bleiben auf dem eigenen Gerät.</p> : null}
    {error ? <p className="inline-error" role="alert">{error}</p> : null}
    {notice ? <p className="inline-note" role="status">{notice}</p> : null}
  </section>;
}
