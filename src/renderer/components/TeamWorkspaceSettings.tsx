import { useEffect, useState, type FormEvent } from 'react';
import { ArrowRight, KeyRound, UsersRound } from 'lucide-react';
import type { HostedTeamWorkspace, OwnedTeamWorkspace, TeamTailnetStatus } from '../../main/team-local-service';
import type { TeamProjectMember } from '../../main/team-remote-client';
import type { ActiveTeamInvitation } from '../../main/team-workspace';
import { makeTeamInviteCode } from '../../shared/team-invite-code';
import { CloudPasswordReset } from './CloudPasswordReset';
import { TeamCloudAccountFields, cloudAccountError, cloudInvite, readCloudCredentials, useCloudOrigin } from './TeamCloudAccount';
import { InvitationCodeField, InvitationSummary, CheckInvitationButton, useInvitationCheck } from './TeamInvitationCheck';
import { CopyInvite, InvitationCapacity, InviteRoleHint, useInvitationCapacity } from './TeamInvitation';
import { TeamAccountButton } from './TeamAccountDialog';
import './team-workspace-settings.css';

type InviteRole = 'admin' | 'editor' | 'developer' | 'viewer';
type FreshInvitation = { id: string; code: string; coordinatorUrl: string; expiresAt: string };
const messageOf = (reason: unknown) => reason instanceof Error ? reason.message : String(reason);

interface TeamAccessProps {
  projectId?: string;
  projectName?: string;
  workspaceId?: string;
  mode?: 'start' | 'invite' | 'rights';
  joinOnly?: boolean;
  onConnectionChange?: (workspaceId: string, projectId?: string) => void;
  onCreateProject?: () => void;
  onBusyChange?: (busy: boolean) => void;
  onSignedOut?: (workspaceId: string) => void;
}

export function TeamWorkspaceSettings({ projectId, projectName, workspaceId, mode = 'start', onConnectionChange,
  onCreateProject, onBusyChange, joinOnly, onSignedOut }: TeamAccessProps) {
  const [entry, setEntry] = useState<'join' | 'create'>('join');
  const start = mode === 'start';
  const [remote, setRemote] = useState(false);
  const [hosted, setHosted] = useState<HostedTeamWorkspace | null>(null);
  const [owned, setOwned] = useState<OwnedTeamWorkspace[]>([]);
  const [workspaceChoice, setWorkspaceChoice] = useState('');
  const [attachCandidate, setAttachCandidate] = useState<string | null>(null);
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
  const [signingIn, setSigningIn] = useState(false);
  const [recovering, setRecovering] = useState(false);
  const [rejoin, setRejoin] = useState(false);
  const seats = useInvitationCapacity(workspaceId, remote && mode === 'invite');
  const validUntil = (expiry: string) => new Date(Math.min(Date.parse(expiry),
    seats.capacity ? Date.parse(seats.capacity.endsAt) : Infinity)).toLocaleString('de-DE');
  const cloudOrigin = useCloudOrigin(start);
  const [savedCloud, setSavedCloud] = useState<{ workspaceId: string; displayName: string } | null>(null);
  useEffect(() => {
    let active = true;
    setSavedCloud(null);
    if (!start || !cloudOrigin || !window.studio.teamConnections) return;
    void window.studio.teamConnections().then(rows => {
      const record = rows.find(row => row.coordinatorUrl === cloudOrigin + '/cloud');
      if (active && record) setSavedCloud({ workspaceId: record.workspaceId, displayName: record.displayName });
    }).catch(() => undefined);
    return () => { active = false; };
  }, [start, cloudOrigin]);
  const cloud = signingIn || inviteCode.trim().startsWith('BLC1.');
  const reviewedOrigin = invitePreview?.code === inviteCode.trim() ? invitePreview.coordinatorUrl : null;
  const cloudProblem = !cloud || signingIn ? null
    : !cloudInvite.test(inviteCode.trim()) || inviteCodeError ? 'Bitte füge den vollständigen Cloud-Einladungscode ein.'
    : !reviewedOrigin ? 'Einladung wird geprüft…'
    : reviewedOrigin !== cloudOrigin ? 'Die Einladung passt nicht zum eingerichteten Cloud-Server.' : null;
  const check = useInvitationCheck(inviteCode.trim(), cloud && !signingIn && !cloudProblem ? reviewedOrigin : null);
  const [displayName, setDisplayName] = useState('');
  const [ownerCoordinatorUrl, setOwnerCoordinatorUrl] = useState('');
  const [ownerCredential, setOwnerCredential] = useState('');
  const [remoteMembers, setRemoteMembers] = useState<TeamProjectMember[]>([]);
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
  const [entryError, setEntryError] = useState({ join: '', create: '' });

  useEffect(() => {
    let active = true;
    setLoading(true); setError(''); setNotice(''); setInvitation(null); setRemote(false); setHosted(null);
    const load = async () => {
      if (start) {
        const [pending, teams, local] = await Promise.allSettled([window.studio.pendingTeamJoin(),
          window.studio.ownedTeamWorkspaces(), projectId ? window.studio.hostedTeamProject(projectId) : null]);
        if (!active) return;
        setEntryError({
          join: pending.status === 'rejected' ? messageOf(pending.reason) : '',
          create: teams.status === 'rejected' ? messageOf(teams.reason) : local.status === 'rejected' ? messageOf(local.reason) : '',
        });
        if (pending.status === 'fulfilled') setPendingJoin(pending.value);
        if (teams.status === 'fulfilled') { setOwned(teams.value); setWorkspaceChoice(teams.value[0]?.workspaceId ?? ''); }
        if (local.status === 'fulfilled') setHosted(local.value);
        return;
      }
      if (!workspaceId) throw new Error('Wähle zuerst ein Team aus.');
      const teams = await window.studio.ownedTeamWorkspaces();
      if (teams.some((item) => item.workspaceId === workspaceId)) {
        const local = projectId ? await window.studio.hostedTeamProject(projectId) : null;
        if (!local || local.projectId !== projectId || local.workspaceId !== workspaceId) throw new Error('Das Projekt gehört nicht zu diesem Team.');
        if (active) setHosted(local);
        if (mode === 'invite') {
          const state = await window.studio.teamTailnetStatus(local.projectId);
          if (active) setTailnet(state);
        }
      } else {
        const workspace = await window.studio.teamWorkspace(workspaceId);
        if (workspace.member.role !== 'owner') throw new Error('Nur der Owner kann das Team verwalten.');
        if (projectId && !workspace.projects.some((item) => item.id === projectId)) throw new Error('Kein Zugriff auf dieses Projekt.');
        if (mode === 'rights' && projectId) {
          const members = await window.studio.teamProjectMembers({ workspaceId, projectId });
          if (active) setRemoteMembers(members);
        }
        if (active) setRemote(true);
      }
    };
    void load().catch((reason: unknown) => { if (active) setError(messageOf(reason)); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [projectId, workspaceId, mode]);

  useEffect(() => { onBusyChange?.(busy); }, [busy, onBusyChange]);

  useEffect(() => {
    if (!hosted || !projectId || mode !== 'invite') return;
    let active = true;
    const timer = setInterval(() => {
      if (document.hidden) return;
      void window.studio.teamTailnetStatus(projectId).then((state) => { if (active) setTailnet(state); })
        .catch(() => undefined);
    }, 5_000);
    return () => { active = false; clearInterval(timer); };
  }, [hosted?.workspaceId, projectId, mode]);

  useEffect(() => {
    let active = true;
    if ((!hosted && !remote) || mode !== 'invite' || !workspaceId) { setLocalInvitations([]); return; }
    setLocalInvitations([]); setRevokeInviteCandidate(null);
    void window.studio.teamInvitations(workspaceId).then((rows) => {
      if (active) setLocalInvitations(rows);
    }).catch((reason: unknown) => { if (active) setError(messageOf(reason)); });
    return () => { active = false; };
  }, [hosted?.workspaceId, remote, workspaceId, mode]);

  // A code is shown only once. Never infer who joined from a change in seat count.
  const endsAt = seats.capacity?.endsAt;
  useEffect(() => {
    if (!invitation || !workspaceId || mode !== 'invite' || busy) return;
    let active = true;
    let checking = false;
    const deadline = Math.min(Date.parse(invitation.expiresAt), endsAt ? Date.parse(endsAt) : Infinity);
    function closeCode(message: string) {
      if (!active) return;
      active = false;
      setInvitation(null); setRevokeInviteCandidate(null); setNotice(message);
      setLocalInvitations(rows => rows.filter(row => row.id !== invitation!.id));
      seats.retry();
    }
    const expire = () => closeCode('Die Einladung ist abgelaufen.');
    const check = async () => {
      if (Date.now() >= deadline) { expire(); return; }
      if (!active || checking || document.hidden) return;
      checking = true;
      try {
        const rows = await window.studio.teamInvitations(workspaceId);
        if (!active) return;
        setLocalInvitations(rows);
        if (!rows.some(row => row.id === invitation.id)) closeCode('Der Code wurde eingelöst oder zurückgezogen.');
      } catch {
        // A transient failure does not invalidate a code. The local expiry still applies.
      } finally { checking = false; }
    };
    const timeout = deadline - Date.now();
    const expiry = timeout < 2_147_483_647 ? setTimeout(expire, Math.max(0, timeout)) : undefined;
    const poll = setInterval(check, 5_000);
    document.addEventListener('visibilitychange', check);
    return () => {
      active = false; clearTimeout(expiry); clearInterval(poll);
      document.removeEventListener('visibilitychange', check);
    };
  }, [invitation, workspaceId, mode, busy, endsAt]);

  useEffect(() => {
    let active = true;
    setInvitePreview(null); setInviteCodeError(false);
    if (!inviteCode.trim()) return;
    const code = inviteCode.trim();
    if (code.startsWith('BLC1.') && !cloudInvite.test(code)) return;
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
      onConnectionChange?.(next.workspaceId, projectId);
      setNotice('Team-Workspace auf diesem Gerät erstellt.');
    } catch (reason) { setError(messageOf(reason)); }
    finally { setBusy(false); }
  }

  async function addToWorkspace() {
    if (busy || !projectId || !owned.some((item) => item.workspaceId === workspaceChoice)) return;
    if (attachCandidate !== workspaceChoice) { setAttachCandidate(workspaceChoice); return; }
    setBusy(true); setError(''); setNotice('');
    try {
      await window.studio.addProjectToTeamWorkspace({ projectId, workspaceId: workspaceChoice });
      setAttachCandidate(null);
      onConnectionChange?.(workspaceChoice, projectId);
      setNotice('Projekt verknüpft. Mitglieder erhalten erst nach ausdrücklicher Projektfreigabe Zugang.');
    } catch (reason) { setError(messageOf(reason)); }
    finally { setBusy(false); }
  }

  async function invite() {
    if (busy || invitation || seats.full || seats.failed || seats.checking || !projectId || !workspaceId || mode !== 'invite' || (!remote && hosted?.workspaceId !== workspaceId)) return;
    setBusy(true); setError(''); setNotice(''); setInvitation(null);
    try {
      const created = remote ? await window.studio.inviteHostedMember({ workspaceId, projectId, role })
        : await window.studio.inviteTeamMember({ projectId: hosted!.projectId, role, transport: inviteTransport,
          ...(inviteTransport === 'lan' ? { lanOrigin: lanOrigin.trim() } : {}) });
      setInvitation({ id: created.inviteId, code: makeTeamInviteCode(created.coordinatorUrl, created.inviteSecret),
        coordinatorUrl: created.coordinatorUrl, expiresAt: created.expiresAt });
      setLocalInvitations(await window.studio.teamInvitations(workspaceId));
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
    if (busy || cloud || (!legacy && invitePreview?.code !== inviteCode.trim())) return;
    setBusy(true); setError(''); setNotice('');
    try {
      const joined = await window.studio.joinTeam(legacy
        ? { coordinatorUrl: coordinatorUrl.trim(), inviteSecret: inviteSecret.trim(), displayName: displayName.trim() }
        : { inviteCode: inviteCode.trim(), displayName: displayName.trim() });
      setPendingJoin(null); setInviteSecret(''); setInviteCode('');
      onConnectionChange?.(joined.workspaceId);
      setNotice('Team beigetreten.');
    } catch (reason) {
      setError(messageOf(reason));
      setPendingJoin(await window.studio.pendingTeamJoin().catch(() => null));
    } finally { setBusy(false); }
  }

  function resetJoin(login = false) {
    setRecovering(false); setSigningIn(login); setRejoin(false); setInviteCode(''); setDisplayName(''); setInviteSecret('');
    setOwnerCredential(''); setError(''); setNotice('');
  }

  async function connectAccount(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !cloud || !cloudOrigin || cloudProblem || check.busy) return;
    if (!signingIn && !check.preview) { await check.inspect(); return; }
    if (!signingIn && (!check.preview || Date.parse(check.preview.expiresAt) <= Date.now())) {
      setError('Diese Einladung ist abgelaufen. Bitte um einen neuen Code.'); return;
    }
    const form = event.currentTarget;
    const credentials = readCloudCredentials(form);
    if ('error' in credentials) { setError(credentials.error); return; }
    setBusy(true); setError(''); setNotice('');
    try {
      const saved = await window.studio.connectCloudAccount({
        ...credentials, ...(signingIn ? {} : { inviteCode: inviteCode.trim() }), ...(rejoin ? { rejoin: true } : {}),
      });
      resetJoin(); setPendingJoin(null);
      onConnectionChange?.(saved.workspaceId);
      setNotice(signingIn ? 'Angemeldet.' : rejoin ? 'Erneut beigetreten.' : 'Konto angelegt und Team beigetreten.');
    } catch (reason) {
      setError(cloudAccountError(reason, signingIn, rejoin));
      form.querySelectorAll<HTMLInputElement>('input[type="password"]').forEach(field => { field.value = ''; });
    } finally { setBusy(false); }
  }

  async function resume() {
    if (busy) return;
    setBusy(true); setError(''); setNotice('');
    try {
      const joined = await window.studio.resumeTeamJoin();
      setPendingJoin(null); setInviteSecret(''); setInviteCode('');
      onConnectionChange?.(joined.workspaceId);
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
      onConnectionChange?.(saved.workspaceId);
      setNotice('Owner-Zugang geschützt auf diesem Gerät gespeichert.');
    } catch (reason) { setError(messageOf(reason)); }
    finally { setOwnerCredential(''); setBusy(false); }
  }

  async function revokeRemote(memberId: string) {
    if (busy || !workspaceId || !projectId || !remote) return;
    setBusy(true); setError(''); setNotice('');
    try {
      await window.studio.revokeHostedMember({ workspaceId, memberId });
      setRemoteMembers(await window.studio.teamProjectMembers({ workspaceId, projectId }));
      setRemoteRevokeCandidate(null);
      setNotice('Zugriff widerrufen. Neue Anfragen werden abgewiesen.');
    } catch (reason) { setError(messageOf(reason)); }
    finally { setBusy(false); }
  }

  async function copyInvitation(code: string) {
    try { await navigator.clipboard.writeText(code); setError(''); setNotice('Einladungscode kopiert.'); return true; }
    catch { setError('Kopieren fehlgeschlagen. Markiere den Code und kopiere ihn manuell.'); return false; }
  }

  async function revokeInvitation(workspaceId: string, inviteId: string) {
    if (busy) return;
    setBusy(true); setError(''); setNotice('');
    try {
      await window.studio.revokeTeamInvitation({ workspaceId, inviteId });
      setLocalInvitations((rows) => rows.filter((row) => row.id !== inviteId));
      if (invitation?.id === inviteId) setInvitation(null);
      setRevokeInviteCandidate(null);
      setNotice('Einladung zurückgezogen. Der Code funktioniert nicht mehr.');
    } catch (reason) { setError(messageOf(reason)); }
    finally { setBusy(false); }
  }

  const roleLabel: Record<InviteRole, string> = { admin: 'Admin', editor: 'Mitglied',
    developer: 'Entwicklung', viewer: 'Ansicht' };
  function invitationList(rows: ActiveTeamInvitation[], workspaceId: string) {
    if (!rows.length) return null;
    return <div className="team-workspace-active-invites"><strong>Offene Einladungen</strong>
      <ul>{rows.map((row) => <li key={row.id}><span>{row.projectId ? '' : 'Älterer Teamcode · Projektstandards gelten · '}{roleLabel[row.role]} · bis {validUntil(row.expiresAt)}</span>
        {revokeInviteCandidate === row.id ? <span className="team-workspace-confirm">
          <button type="button" disabled={busy} onClick={() => void revokeInvitation(workspaceId, row.id)}>Zurückziehen bestätigen</button>
          <button type="button" disabled={busy} onClick={() => setRevokeInviteCandidate(null)}>Abbrechen</button>
        </span> : <button type="button" className="text-button" disabled={busy}
          onClick={() => setRevokeInviteCandidate(row.id)}>Code zurückziehen</button>}</li>)}</ul>
      <small>Hier stehen keine Geheimcodes. Ein zurückgezogener Code kann nicht mehr verwendet werden.</small>
    </div>;
  }

  return <section className="team-workspace-settings" aria-label="Teamzugang">
    {start ? <>
      {!joinOnly && <nav className="team-entry-switch" aria-label="Teamzugang wählen">
        <button type="button" aria-pressed={entry === 'join'} disabled={busy} onClick={() => {
          setEntry('join'); setError(''); setNotice('');
        }}><KeyRound size={16} />Beitreten</button>
        <button type="button" aria-pressed={entry === 'create'} disabled={busy} onClick={() => {
          setEntry('create'); resetJoin();
        }}><UsersRound size={17} />Team erstellen</button>
      </nav>}
      {!loading && entryError[entry] ? <p className="inline-error" role="alert">{entryError[entry]}</p> : null}
      {entry === 'join' && !loading && !entryError.join ? <div className="team-workspace-join">
      {savedCloud && !busy && <div className="team-saved-account">
        <span>Auf diesem Gerät gespeichert · <strong>{savedCloud.displayName}</strong></span>
        <TeamAccountButton {...savedCloud} onReconnected={onConnectionChange} onSignedOut={id => {
          resetJoin(); setSavedCloud(null); setNotice('Auf diesem Gerät abgemeldet.'); onSignedOut?.(id);
        }} />
      </div>}
      {pendingJoin ? <div className="team-workspace-pending"><p>Eine Einladung von {pendingJoin.coordinatorUrl} für {pendingJoin.displayName} wartet auf Wiederholung.</p>
        <button type="button" className="secondary-button" disabled={busy} onClick={() => void resume()}>Erneut verbinden</button>
        <button type="button" className="text-button" disabled={busy} onClick={() => void cancel()}>Verwerfen</button></div>
        : recovering && cloudOrigin ? <CloudPasswordReset onBusy={setBusy} onBack={() => resetJoin(true)}
          onDone={() => { resetJoin(true); setNotice('Passwort geändert. Melde dich mit deinem neuen Passwort an.'); }} />
        : <><form className="team-workspace-form team-workspace-code-join" data-cloud={cloud} method="post"
          noValidate={cloud} onSubmit={(event) => void (cloud ? connectAccount(event) : join(event))}>
          {!signingIn && !check.preview && <InvitationCodeField key={savedCloud?.workspaceId ?? 'no-account'} value={inviteCode} busy={busy} canPaste={Boolean(cloudOrigin)} onChange={value => {
            setInviteCode(value); setRejoin(false); setError(''); setNotice('');
            if (value.trim().startsWith('BLC1.')) { setOwnerCredential(''); setInviteSecret(''); setDisplayName(''); }
          }} />}
          {cloud ? !signingIn && !check.preview ? <CheckInvitationButton origin={cloudOrigin}
            blocked={Boolean(cloudProblem)} problem={cloudProblem || check.problem} busy={busy || check.busy} /> : <>
            {check.preview && <InvitationSummary preview={check.preview} onChange={() => resetJoin()} busy={busy} />}
            <TeamCloudAccountFields key={signingIn ? 'login' : String(rejoin)} origin={cloudOrigin}
              activation={check.preview?.role === 'owner'} rejoin={rejoin}
              onRejoin={value => { setRejoin(value); setError(''); }} signingIn={signingIn} busy={busy} problem={cloudProblem} />
          </> : !inviteCode.trim() && cloudOrigin ? null : <>
            <label>Dein Name<input value={displayName} onChange={(event) => setDisplayName(event.currentTarget.value)}
              maxLength={80} required autoComplete="name" placeholder="So sieht dich dein Team" /></label>
            {reviewedOrigin ? <p className="team-workspace-code-destination">Verbindung zu <strong>{reviewedOrigin}</strong>. Prüfe die Adresse, bevor du beitrittst.</p>
              : inviteCodeError ? <p className="team-workspace-code-error">Code nicht erkannt. Bitte vollständig einfügen.</p> : null}
            <button type="submit" className="primary-button" disabled={busy || !reviewedOrigin || !displayName.trim()}>Team beitreten <ArrowRight size={16} /></button>
          </>}
        </form>
        {!cloud && <p className="team-workspace-muted">Der Code gilt einmal. Prüfe vor dem Beitritt die Serveradresse.</p>}
        {cloudOrigin && <p className="team-cloud-switch">{!signingIn && 'Schon ein Konto? '}
          <button type="button" className="text-button" disabled={busy} aria-label={signingIn ? undefined : 'Mit Konto anmelden'}
            onClick={() => resetJoin(!signingIn)}>
            {signingIn ? 'Mit Einladung beitreten' : 'Anmelden'}
          </button>
          {signingIn && <button type="button" className="text-button" disabled={busy}
            onClick={() => { setError(''); setNotice(''); setRecovering(true); }}>Passwort vergessen?</button>}
        </p>}
        {!cloud && <details className="team-workspace-legacy"><summary>Ältere Einladung mit Adresse und Code</summary>
          <form className="team-workspace-form" onSubmit={(event) => void join(event, true)}>
            <label>Koordinator-Adresse<input value={coordinatorUrl} onChange={(event) => setCoordinatorUrl(event.currentTarget.value)}
              required placeholder="https://team.example.org" autoComplete="url" /></label>
            <label>Alter Einladungscode<input value={inviteSecret} onChange={(event) => setInviteSecret(event.currentTarget.value)}
              required autoComplete="off" /></label>
            <label>Dein Name<input value={displayName} onChange={(event) => setDisplayName(event.currentTarget.value)}
              maxLength={80} required autoComplete="name" /></label>
            <button type="submit" className="secondary-button" disabled={busy}>Mit älterer Einladung verbinden</button>
          </form>
        </details>}</>}
      </div> : null}
      {entry === 'create' && !loading && !entryError.create ? <>
      {!projectId ? <div className="team-entry-note"><p>Öffne zuerst ein Projekt, das du mit deinem Team teilen möchtest.</p>
        {onCreateProject ? <button type="button" className="secondary-button" onClick={onCreateProject}>Projekt hinzufügen</button> : null}</div>
        : hosted ? <p className="team-entry-note">Dieses Projekt gehört bereits zu „{hosted.name}“. Wähle ein anderes Projekt, um ein weiteres Team zu erstellen.</p>
        : <form className="team-workspace-form team-workspace-create" onSubmit={(event) => void create(event)}>
      <p className="team-workspace-muted">{projectName ? `„${projectName}“` : 'Dieses Projekt'} wird auf diesem Gerät gehostet. Du bestimmst, wen du einlädst.</p>
      <label>Teamname<input value={workspaceName} onChange={(event) => setWorkspaceName(event.currentTarget.value)} maxLength={80} required placeholder="Produktteam" /></label>
      <label>Dein Name<input value={ownerName} onChange={(event) => setOwnerName(event.currentTarget.value)} maxLength={80} required placeholder="Max" /></label>
      <button type="submit" className="primary-button" disabled={busy || !ownerName.trim() || !workspaceName.trim()}>Auf diesem Gerät erstellen <ArrowRight size={16} /></button>
    </form>}
    {!hosted && projectId && owned.length ? <details className="team-attach-disclosure">
      <summary>Projekt einem bestehenden Team hinzufügen</summary>
      <div className="team-workspace-attach">
      <p>Bestehende und spätere Mitglieder brauchen eine Freigabe für dieses Projekt. Neue Mitglieder kannst du direkt per Projektcode einladen.</p>
      <label>Team-Workspace<select value={workspaceChoice} disabled={busy} onChange={(event) => {
        setWorkspaceChoice(event.currentTarget.value); setAttachCandidate(null);
      }}>{owned.map((item) => <option key={item.workspaceId} value={item.workspaceId}>
        {item.name} · {item.projectCount} Projekte · {item.memberCount} Mitglieder</option>)}</select></label>
      {attachCandidate === workspaceChoice ? <span className="team-workspace-confirm">
        <button type="button" disabled={busy} onClick={() => void addToWorkspace()}>Projekt hinzufügen bestätigen</button>
        <button type="button" disabled={busy} onClick={() => setAttachCandidate(null)}>Abbrechen</button>
      </span> : <button type="button" className="secondary-button" disabled={busy} onClick={() => void addToWorkspace()}>Projekt hinzufügen</button>}
    </div></details> : null}
    </> : null}
    {!cloud && <details className="team-workspace-join team-workspace-owner-connect"><summary>Eigenen Teamserver verbinden</summary>
      <form className="team-workspace-form" onSubmit={(event) => void connectOwner(event)}>
        <label>HTTPS-Adresse<input value={ownerCoordinatorUrl} onChange={(event) => setOwnerCoordinatorUrl(event.currentTarget.value)}
          required maxLength={300} placeholder="https://team.example.org" autoComplete="url" /></label>
        <label>Owner-Zugangsschlüssel<input type="password" value={ownerCredential}
          onChange={(event) => setOwnerCredential(event.currentTarget.value)} required maxLength={64} autoComplete="off" /></label>
        <small>Nur mit deinem eigenen Koordinator verbinden. Der Schlüssel wird auf diesem Gerät verschlüsselt gespeichert.</small>
        <button type="submit" className="secondary-button" disabled={busy}>Owner-Zugang verbinden</button>
      </form>
    </details>}
    </> : null}
    {loading ? <p className="team-workspace-muted" role="status">Teamzugang wird geladen…</p> : null}
    {mode === 'rights' && hosted && hosted.workspaceId === workspaceId ? <div className="team-workspace-hosted">
      <div className="team-workspace-title"><strong>{hosted.name}</strong>
        <button type="button" className="text-button" disabled={busy} onClick={() => void refreshMembers()}>Mitglieder aktualisieren</button></div>
      <ul className="team-workspace-members">{hosted.members.filter((member) => !member.revokedAt).map((member) => <li key={member.id}>
        <div className="team-workspace-member-line"><span><strong>{member.displayName}</strong><small>{member.role === 'owner' ? 'Owner' : roleLabel[member.role]}</small></span>
        {member.role !== 'owner' ? revokeCandidate === member.id ? <span className="team-workspace-confirm">
          <button type="button" disabled={busy} onClick={() => void revoke(member.id)}>Entfernen aus dem ganzen Team bestätigen</button>
          <button type="button" disabled={busy} onClick={() => setRevokeCandidate(null)}>Abbrechen</button>
        </span> : <button type="button" className="text-button" disabled={busy} onClick={() => setRevokeCandidate(member.id)}>Aus Team entfernen</button> : null}</div>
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
    </div> : null}
    {mode === 'rights' && remote ? <section className="team-workspace-remote-owner">
        {projectId ? <><p className="team-workspace-muted">Mitglieder mit Zugang zu diesem Projekt. Ein Widerruf entfernt die Person aus dem ganzen Workspace und allen Projekten.</p>
          <ul className="team-workspace-members">{remoteMembers.map((member) => <li key={member.id}>
            <div className="team-workspace-member-line"><span><strong>{member.displayName}</strong><small>{member.role === 'owner' ? 'Owner' : roleLabel[member.role]}</small></span>
              {member.role !== 'owner' ? remoteRevokeCandidate === member.id ? <span className="team-workspace-confirm">
                <button type="button" disabled={busy} onClick={() => void revokeRemote(member.id)}>Entfernen aus dem ganzen Team bestätigen</button>
                <button type="button" disabled={busy} onClick={() => setRemoteRevokeCandidate(null)}>Abbrechen</button>
              </span> : <button type="button" className="text-button" disabled={busy}
                onClick={() => setRemoteRevokeCandidate(member.id)}>Aus Team entfernen</button> : null}</div>
          </li>)}</ul></> : null}
    </section> : null}
    {mode === 'invite' && workspaceId && (remote || hosted?.workspaceId === workspaceId) ? <div className="team-workspace-hosted">
      <p className="team-workspace-muted">Der Code gewährt nur Zugang zu {projectName ? `„${projectName}“` : 'diesem Projekt'}.</p>
      <InvitationCapacity state={seats} />
      <div className="team-workspace-invite"><label>Rolle<select aria-describedby="team-invite-role-hint" value={role} disabled={busy} onChange={(event) => {
        setRole(event.currentTarget.value as InviteRole); setInvitation(null); setNotice('');
      }}>
        <option value="editor">Mitglied · Entwürfe und Vorschläge</option><option value="developer">Entwicklung · Entwürfe</option>
        <option value="viewer">Ansicht · lesen</option><option value="admin">Admin · erweiterte Rechte</option>
      </select></label><InviteRoleHint role={role} />{!remote ? <label>Verbindung<select value={inviteTransport} disabled={busy} onChange={(event) => {
        setInviteTransport(event.currentTarget.value as 'local' | 'tailnet' | 'lan'); setInvitation(null);
      }}><option value="local">Dieser Rechner</option><option value="tailnet" disabled={!tailnet.enabled}>Anderes Gerät über Tailscale</option>
        <option value="lan">Lokales Netz mit HTTPS-Proxy</option>
      </select></label> : null}
      {!remote && inviteTransport === 'local' ? <p className="team-workspace-muted">Dieser Code funktioniert nur auf diesem Rechner. Für andere Geräte nutze Tailscale oder einen HTTPS-Proxy.</p> : null}
      {hosted && inviteTransport === 'lan' ? <div className="team-workspace-lan">
        <label>HTTPS-Adresse im lokalen Netz<input value={lanOrigin} disabled={busy}
          onChange={(event) => setLanOrigin(event.currentTarget.value)} placeholder="https://192.168.1.20:8443" /></label>
        <small>Der Proxy muss auf {hosted.coordinatorUrl} zeigen und ein auf beiden Geräten vertrauenswürdiges Zertifikat verwenden. Branchloom prüft die Verbindung vor der Einladung.</small>
        <button type="button" className="text-button" onClick={() => void window.studio.openTeamLanGuide()}>Einrichtung öffnen</button>
      </div> : null}
      {invitation ? <button type="button" className="text-button" disabled={busy} onClick={() => {
        setInvitation(null); setNotice('Der bisherige Code bleibt bis zum Einlösen, Zurückziehen oder Ablauf gültig.');
      }}>Weitere Person einladen</button> : <button type="button" className="primary-button" disabled={busy || seats.full || seats.failed || seats.checking}
        onClick={() => void invite()}>Einladung erstellen</button>}</div>
      {invitation ? <div className="team-workspace-invitation" role="status">
        <p>Ein Code für die eingeladene Person · einmalig gültig bis {validUntil(invitation.expiresAt)}.</p>
        <div className="team-workspace-code-row"><label>Einladungscode<input readOnly value={invitation.code}
          onFocus={(event) => event.currentTarget.select()} /></label>
          <CopyInvite key={invitation.id} copy={copyInvitation} code={invitation.code} /></div>
        <small>{cloudInvite.test(invitation.code)
          ? 'Mit diesem Code kann die eingeladene Person ein Cloud-Konto anlegen und dem Team beitreten.'
          : 'Der Code enthält die Serveradresse und berechtigt einmalig zum Beitritt.'} Gib ihn nur der eingeladenen Person. {remote ? '' : inviteTransport === 'tailnet'
          ? 'Der Tailscale-Zugang muss auf beiden Geräten aktiv bleiben.' : inviteTransport === 'lan'
            ? 'Das HTTPS-Zertifikat muss auf dem zweiten Gerät vertrauenswürdig sein.' : 'Dieser Code funktioniert nur auf diesem Rechner.'}</small>
      </div> : null}
      {invitationList(localInvitations.filter((item) => !item.projectId || item.projectId === projectId), workspaceId)}
      {!remote ? <details className="team-invite-network" open={tailnet.enabled || tailnet.reconnecting || undefined}>
        <summary>Tailscale für andere Geräte</summary>
      <div className="team-workspace-tailnet"><strong>Tailscale-Zugang</strong>
        <p>{tailnet.enabled ? `Aktiv auf ${tailnet.coordinatorUrl}. Nur Geräte in deinem Tailnet erreichen diesen Koordinator.`
          : tailnet.reconnecting ? 'Der Tailscale-Zugang ist derzeit nicht erreichbar. Branchloom versucht, den zuvor aktivierten Listener auf diesem Gerät wiederherzustellen; bis dahin sind keine neuen Einladungen über Tailscale möglich.'
            : 'Aus. Für ein zweites Gerät im selben Tailnet bewusst aktivieren. Die Freigabe endet beim Schließen von Branchloom.'}</p>
        <button type="button" className="secondary-button" disabled={busy} onClick={() => void toggleTailnet()}>
          {tailnet.enabled || tailnet.reconnecting ? 'Tailscale-Zugang beenden' : 'Tailscale-Zugang aktivieren'}</button>
      </div>
      </details> : null}
    </div> : null}
    {error ? <p className="inline-error" role="alert">{error}</p> : null}
    {notice ? <p className="inline-note" role="status">{notice}</p> : null}
  </section>;
}
