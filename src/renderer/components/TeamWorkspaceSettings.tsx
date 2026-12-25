import { useUiLanguage } from '../ui-language';
import { githubCondition, teamAccessText, teamRoleName } from './team-access-language';
import { languageLocale } from '../language';
import { shownFailure } from '../phrase-book';
import { AccountActions } from './AccountEntry';
import { accountText } from './account-language';
import { DeviceConnection, deviceText, usableDeviceLink, useDeviceProbe } from './DeviceConnection';
import { useCallback, useContext, useEffect, useLayoutEffect, useRef, useState, type FormEvent } from 'react';
import { currentOwnerProject } from '../project-choice';
import { activityAccessDenied } from '../team-activity-timeline';
import { ArrowRight, KeyRound, UsersRound } from 'lucide-react';
import type { HostedTeamWorkspace, OwnedTeamWorkspace, TeamTailnetStatus } from '../../main/team-local-service';
import type { TeamProjectMember } from '../../main/team-remote-client';
import type { ActiveTeamInvitation, AssignableTeamRole } from '../../main/team-workspace';
import { cloudInvitePattern, cloudShortCodePattern, makeTeamInviteCode, normalizeCloudInviteCode } from '../../shared/team-invite-code';
import { CloudPasswordReset } from './CloudPasswordReset';
import { TeamCloudAccountFields, cloudAccountError, readCloudCredentials, useCloudOrigin } from './TeamCloudAccount';
import { InvitationCodeField, InvitationSummary, CheckInvitationButton, useCodeVisibility, useInvitationCheck } from './TeamInvitationCheck';
import { CopyInvite, InvitationCapacity, InviteGithub, InviteRoleHint, useInvitationCapacity } from './TeamInvitation';
import { TeamAccountButton } from './TeamAccountDialog';
import { useRepositoryAccess } from './RepositoryAccess';
import { TeamWithoutAccess, roleAccess, useWaitingMembers, type WaitingMember } from './TeamWithoutAccess';
import { TeamProjectRights, type GrantReview, type ProjectGrant } from './TeamProjectRights';
import { useTrashShareIssue } from './useTrashShareIssue';
import { teamOffers } from '../team-offers';
import './team-workspace-settings.css';

type FreshInvitation = { id: string; code: string; coordinatorUrl: string; expiresAt: string;
  role: AssignableTeamRole; githubRequired?: boolean };
function IssuedCode({ value }: { value: string }) {
  const t = teamAccessText[useUiLanguage()];
  const { visible, toggle } = useCodeVisibility();
  return <>
    <label>{cloudShortCodePattern.test(value) ? t.shortCode : t.invitationCode}
      <input type={visible ? 'text' : 'password'} readOnly value={value}
      autoComplete="off" spellCheck={false} onFocus={event => event.currentTarget.select()} /></label>
    {toggle}
  </>;
}

const messageOf = (reason: unknown) => reason instanceof Error ? reason.message : String(reason);
const readInvitations = (workspaceId: string, expectedMemberId: string | null) =>
  window.studio.teamInvitations(expectedMemberId ? { workspaceId, expectedMemberId } : workspaceId);

interface TeamAccessProps {
  projectId?: string;
  projectName?: string;
  workspaceId?: string;
  expectedMemberId?: string;
  mode?: 'start' | 'invite' | 'rights';
  joinOnly?: boolean;
  deviceOnly?: boolean;
  createOnly?: boolean;
  startLogin?: boolean;
  onAccountCode?: (code: string) => void;
  onRedeemBeta?: () => void;
  onConnectionChange?: (workspaceId: string, projectId?: string) => void;
  onCreateProject?: () => void;
  onBusyChange?: (busy: boolean) => void;
  onSignedOut?: (workspaceId: string) => void;
}

export function TeamWorkspaceSettings(props: TeamAccessProps) {
  const key = props.mode === 'invite' || props.mode === 'rights'
    ? JSON.stringify([props.mode, props.workspaceId, props.projectId, props.expectedMemberId]) : 'start';
  return <WorkspaceSettings key={key} {...props} />;
}

function WorkspaceSettings({ projectId, projectName, workspaceId, expectedMemberId, mode = 'start', onConnectionChange,
  onCreateProject, onBusyChange, joinOnly, deviceOnly, createOnly, startLogin, onAccountCode, onRedeemBeta, onSignedOut }: TeamAccessProps) {
  const identity = useContext(AccountActions);
  const language = useUiLanguage();
  const t = teamAccessText[language];
  const accessChanged = accountText(language)('changed');
  const [entry, setEntry] = useState<'join' | 'create'>(createOnly ? 'create' : 'join');
  const start = mode === 'start';
  const [remoteMemberId, setRemoteMemberId] = useState<string | null>(null);
  const remote = remoteMemberId !== null;
  const [hosted, setHosted] = useState<HostedTeamWorkspace | null>(null);
  const trashIssue = useTrashShareIssue(start && entry === 'create' && !hosted ? projectId : undefined, language);
  const [owned, setOwned] = useState<OwnedTeamWorkspace[]>([]);
  const [workspaceChoice, setWorkspaceChoice] = useState('');
  const [attachCandidate, setAttachCandidate] = useState<string | null>(null);
  const [pendingJoin, setPendingJoin] = useState<{ coordinatorUrl: string; displayName: string } | null>(null);
  const [workspaceName, setWorkspaceName] = useState('');
  const [ownerName, setOwnerName] = useState('');
  const [role, setRole] = useState<AssignableTeamRole>('editor');
  const [offers, setOffers] = useState(() => teamOffers({}));
  const [githubRequired, setGithubRequired] = useState(true);
  // Every change of role sets the condition again, so that it is only ever lifted on purpose.
  function chooseRole(next: AssignableTeamRole) { setRole(next); setGithubRequired(true); }
  const [invitation, setInvitation] = useState<FreshInvitation | null>(null);
  const inviteScope = useRef(0);
  useLayoutEffect(() => () => {
    inviteScope.current++;
    if (expectedMemberId) onBusyChange?.(false);
  }, [workspaceId, expectedMemberId, projectId, mode]);
  const [localInvitations, setLocalInvitations] = useState<ActiveTeamInvitation[]>([]);
  const [tailnet, setTailnet] = useState<TeamTailnetStatus>({ enabled: false, coordinatorUrl: null, reconnecting: false });
  const [transport, setInviteTransport] = useState<'local' | 'tailnet' | 'lan'>('local');
  const inviteTransport = deviceOnly ? 'tailnet' : transport;
  const d = deviceText(language);
  const probe = useDeviceProbe(deviceOnly && mode === 'invite' && hosted?.projectId === projectId ? projectId : undefined);
  const [tested, setTested] = useState<{ origin: string; ok: boolean }>();
  const listening = tailnet.enabled && !tailnet.reconnecting && usableDeviceLink(tailnet.coordinatorUrl);
  const deviceBlocked = inviteTransport === 'tailnet' && (!listening ||
    (deviceOnly && (remote || probe.status !== 'ready')) || tested?.ok === false);
  useEffect(() => {
    if (deviceOnly && probe.status !== 'ready' && probe.status !== 'checking') {
      setInvitation(null); setTested(undefined);
    }
  }, [deviceOnly, probe.status]);
  const [lanOrigin, setLanOrigin] = useState('');
  const [coordinatorUrl, setCoordinatorUrl] = useState('');
  const [inviteSecret, setInviteSecret] = useState('');
  const [inviteCode, setInviteCode] = useState('');
  const [invitePreview, setInvitePreview] = useState<{ code: string; coordinatorUrl: string } | null>(null);
  const [inviteCodeError, setInviteCodeError] = useState(false);
  const [signingIn, setSigningIn] = useState(Boolean(startLogin));
  const [recovering, setRecovering] = useState(false);
  const [rejoin, setRejoin] = useState(false);
  const seats = useInvitationCapacity(workspaceId, remote && mode === 'invite');
  const validUntil = (expiry: string) => new Date(Math.min(Date.parse(expiry),
    seats.capacity ? Date.parse(seats.capacity.endsAt) : Infinity)).toLocaleString(languageLocale(language));
  const cloudOrigin = useCloudOrigin(start);
  const publicJoin = !seats.failed && !seats.full && invitation && cloudInvitePattern.test(invitation.code) &&
    seats.capacity?.joinUrl === invitation.coordinatorUrl + '/join' ? seats.capacity.joinUrl : undefined;
  const [savedCloud, setSavedCloud] = useState<{ workspaceId: string; displayName: string } | null>(null);
  useEffect(() => {
    let active = true;
    setSavedCloud(null);
    if (!start || !cloudOrigin || !window.studio.teamConnections) return;
    void window.studio.teamConnections().then(rows => {
      const record = rows.find(row => !row.personal && row.coordinatorUrl === cloudOrigin + '/cloud');
      if (active && record) setSavedCloud({ workspaceId: record.workspaceId, displayName: record.displayName });
    }).catch(() => undefined);
    return () => { active = false; };
  }, [start, cloudOrigin]);
  const rawCode = inviteCode.trim();
  const cloudCode = normalizeCloudInviteCode(rawCode);
  const selfHosted = rawCode.startsWith('BL1.');
  const codeToCheck = selfHosted ? rawCode : cloudOrigin ? cloudCode : null;
  const cloud = signingIn || Boolean(cloudCode) || rawCode.startsWith('BLC1.') || Boolean(cloudOrigin && rawCode && !selfHosted);
  const reviewedOrigin = invitePreview?.code === codeToCheck ? invitePreview.coordinatorUrl : null;
  const cloudProblem = !cloudCode ? null
    : inviteCodeError ? t.codeError
    : reviewedOrigin && reviewedOrigin !== cloudOrigin ? t.serverMismatch : null;
  const verifiedOrigin = cloudCode && reviewedOrigin === cloudOrigin ? reviewedOrigin : null;
  const check = useInvitationCheck(cloudCode ?? '', verifiedOrigin);
  const [displayName, setDisplayName] = useState('');
  const [ownerCoordinatorUrl, setOwnerCoordinatorUrl] = useState('');
  const [ownerCredential, setOwnerCredential] = useState('');
  const [remoteMembers, setRemoteMembers] = useState<TeamProjectMember[]>([]);
  const [revokeInviteCandidate, setRevokeInviteCandidate] = useState<string | null>(null);
  const [remoteRevokeCandidate, setRemoteRevokeCandidate] = useState<string | null>(null);
  const [revokeCandidate, setRevokeCandidate] = useState<string | null>(null);
  const [grantCandidate, setGrantCandidate] = useState<GrantReview | null>(null);
  const [teamBusy, setBusy] = useState(false);
  const invitationOwner = remoteMemberId ?? hosted?.members?.find(member => member.role === 'owner' && !member.revokedAt)?.id ?? null;
  const git = useRepositoryAccess(!start && projectId && workspaceId && invitationOwner
    ? { workspaceId, projectId, expectedMemberId: invitationOwner } : undefined, teamBusy);
  const busy = teamBusy || git.busy;
  const waiting = useWaitingMembers(remoteMemberId && !start && !deviceOnly && workspaceId && projectId
    ? { workspaceId, projectId, expectedMemberId: remoteMemberId } : undefined);
  // A team on this device knows its members already.
  const waitingHere = hosted && !deviceOnly ? hosted.members.flatMap(({ id, displayName, role, planningOnly, projectAccess, revokedAt }) =>
    role === 'owner' || revokedAt || (projectAccess ?? hosted.defaultMemberAccess) !== 'none' ? []
      : [{ memberId: id, displayName, role, planningOnly }]) : null;
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [entryError, setEntryError] = useState({ join: '', create: '' });
  const clearAccess = useCallback(() => {
    inviteScope.current++;
    setRemoteMemberId(null); setHosted(null); setRemoteMembers([]); setRemoteRevokeCandidate(null);
    setInvitation(null); setLocalInvitations([]); setRevokeInviteCandidate(null);
    setNotice(''); setError(accessChanged); setBusy(false);
  }, [accessChanged]);

  useEffect(() => {
    let active = true;
    setLoading(true); setError(''); setNotice(''); setInvitation(null); setRemoteMemberId(null); setHosted(null);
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
      if (!workspaceId) throw new Error(t.selectTeam);
      const teams = await window.studio.ownedTeamWorkspaces();
      if (teams.some((item) => item.workspaceId === workspaceId)) {
        if (expectedMemberId !== undefined) throw new Error(t.wrongTeam);
        const local = projectId ? await window.studio.hostedTeamProject(projectId) : null;
        if (!local || local.projectId !== projectId || local.workspaceId !== workspaceId) throw new Error(t.wrongTeam);
        if (active) { setHosted(local); setOffers(teamOffers({ planningRole: true })); }
        if (mode === 'invite') {
          const state = await window.studio.teamTailnetStatus(local.projectId);
          if (active) setTailnet(state);
        }
      } else {
        if (mode === 'invite' && deviceOnly) throw new Error(t.ownerOnly);
        const workspace = await window.studio.teamWorkspace(workspaceId);
        if (workspace.member.role !== 'owner') throw new Error(t.ownerOnly);
        if (projectId && !workspace.projects.some((item) => item.id === projectId && !item.archived)) throw new Error(t.noProject);
        const actor = expectedMemberId ?? workspace.member.id;
        if (!actor || !projectId || !currentOwnerProject(workspace, workspaceId, projectId, actor))
          throw new Error(accessChanged);
        if (!active) return;
        if (mode === 'rights') {
          const members = await window.studio.teamProjectMembers({ workspaceId, projectId, expectedMemberId: actor });
          if (active) setRemoteMembers(members);
        }
        if (active) { setRemoteMemberId(actor); setOffers(teamOffers(workspace)); }
      }
    };
    void load().catch((reason: unknown) => { if (active) setError(!start && activityAccessDenied(reason) ? accessChanged : messageOf(reason)); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [projectId, workspaceId, expectedMemberId, mode, deviceOnly]);

  useEffect(() => { onBusyChange?.(busy); }, [busy, onBusyChange]);

  useEffect(() => {
    if (!hosted || !projectId || mode !== 'invite' || busy) return;
    let active = true;
    const timer = setInterval(() => {
      if (document.hidden) return;
      void window.studio.teamTailnetStatus(projectId).then(state => {
        if (!active) return;
        if (!state.enabled || state.coordinatorUrl !== tailnet.coordinatorUrl) {
          setTested(undefined);
          if (inviteTransport === 'tailnet') { setInvitation(null); setNotice(''); }
        }
        setTailnet(state);
      }).catch(() => {
        if (active && inviteTransport === 'tailnet') {
          setInvitation(null); setNotice(''); setError(d('testFailed'));
          setTailnet(last => ({ enabled: false, coordinatorUrl: null, reconnecting: last.enabled || last.reconnecting }));
        }
      });
    }, 5_000);
    return () => { active = false; clearInterval(timer); };
  }, [hosted?.workspaceId, projectId, mode, busy, inviteTransport, tailnet.coordinatorUrl]);

  useEffect(() => {
    let active = true;
    if ((!hosted && !remote) || mode !== 'invite' || !workspaceId) { setLocalInvitations([]); return; }
    setLocalInvitations([]); setRevokeInviteCandidate(null);
    const scope = inviteScope.current;
    void readInvitations(workspaceId, invitationOwner).then((rows) => {
      if (active && scope === inviteScope.current) setLocalInvitations(rows);
    }).catch((reason: unknown) => {
      if (!active || scope !== inviteScope.current) return;
      if (activityAccessDenied(reason)) clearAccess();
      else setError(messageOf(reason));
    });
    return () => { active = false; };
  }, [hosted?.workspaceId, remote, workspaceId, mode, invitationOwner, clearAccess]);

  // A code is shown only once. Never infer who joined from a change in seat count.
  const endsAt = seats.capacity?.endsAt;
  useEffect(() => {
    if ((!invitation && (!remote || !localInvitations.length)) || !workspaceId || mode !== 'invite' || busy) return;
    const scope = inviteScope.current;
    let active = true;
    let checking = false;
    const deadline = invitation ? Math.min(Date.parse(invitation.expiresAt), endsAt ? Date.parse(endsAt) : Infinity) : Infinity;
    function closeCode(message: string) {
      if (!active || !invitation || scope !== inviteScope.current) return;
      active = false;
      setInvitation(null); setRevokeInviteCandidate(null); setNotice(message);
      setLocalInvitations(rows => rows.filter(row => row.id !== invitation!.id));
      seats.retry();
    }
    const expire = () => closeCode(t.inviteExpired);
    const check = async () => {
      if (Date.now() >= deadline) { expire(); return; }
      if (!active || checking || document.hidden) return;
      checking = true;
      try {
        const rows = await readInvitations(workspaceId, invitationOwner);
        if (!active || scope !== inviteScope.current) return;
        setLocalInvitations(rows);
        if (invitation && !rows.some(row => row.id === invitation.id)) closeCode(t.inviteUsed);
      } catch (reason) {
        if (active && scope === inviteScope.current && activityAccessDenied(reason)) clearAccess();
        // A transient failure does not invalidate a code. The local expiry still applies.
      } finally { checking = false; }
    };
    const timeout = deadline - Date.now();
    const expiry = timeout < 2_147_483_647 ? setTimeout(expire, Math.max(0, timeout)) : undefined;
    const poll = invitation ? setInterval(check, 5_000) : undefined;
    document.addEventListener('visibilitychange', check);
    return () => {
      active = false; clearTimeout(expiry); if (poll) clearInterval(poll);
      document.removeEventListener('visibilitychange', check);
    };
  }, [invitation, workspaceId, mode, busy, endsAt, remote, invitationOwner, localInvitations.length, clearAccess]);

  useEffect(() => {
    let active = true;
    setInvitePreview(null); setInviteCodeError(false);
    if (!codeToCheck) return;
    void Promise.resolve().then(() => window.studio.inspectTeamInviteCode(codeToCheck)).then((result) => {
      if (active) setInvitePreview({ code: codeToCheck, coordinatorUrl: result.coordinatorUrl });
    }).catch(() => { if (active) setInviteCodeError(true); });
    return () => { active = false; };
  }, [codeToCheck]);

  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !projectId || trashIssue) return;
    setBusy(true); setError(''); setNotice('');
    try {
      const next = await window.studio.createLocalTeamWorkspace({ projectId,
        workspaceName: workspaceName.trim(), ownerName: ownerName.trim() });
      onConnectionChange?.(next.workspaceId, projectId);
      setNotice(t.created);
    } catch (reason) { setError(messageOf(reason)); }
    finally { setBusy(false); }
  }

  async function addToWorkspace() {
    if (busy || !projectId || trashIssue || !owned.some((item) => item.workspaceId === workspaceChoice)) return;
    if (attachCandidate !== workspaceChoice) { setAttachCandidate(workspaceChoice); return; }
    setBusy(true); setError(''); setNotice('');
    try {
      await window.studio.addProjectToTeamWorkspace({ projectId, workspaceId: workspaceChoice });
      setAttachCandidate(null);
      onConnectionChange?.(workspaceChoice, projectId);
      setNotice(t.linked);
    } catch (reason) { setError(messageOf(reason)); }
    finally { setBusy(false); }
  }

  async function invite() {
    if (busy || loading || deviceBlocked || invitation || seats.full || seats.failed || seats.checking || !projectId || !workspaceId ||
      mode !== 'invite' || (!remote && (hosted?.workspaceId !== workspaceId || hosted.projectId !== projectId))) return;
    const scope = ++inviteScope.current;
    setBusy(true); setError(''); setNotice(''); setInvitation(null);
    try {
      if (remoteMemberId) {
        const state = await window.studio.teamWorkspace(workspaceId);
        if (scope !== inviteScope.current) return;
        if (!currentOwnerProject(state, workspaceId, projectId, remoteMemberId)) {
          clearAccess(); return;
        }
        // Only create what was shown next to the role. A restarted service may offer something else.
        const now = teamOffers(state);
        if (now.planning !== offers.planning || now.github !== offers.github) {
          setOffers(now);
          chooseRole(role === 'planner' && !now.planning ? 'viewer' : role);
          setError(t.inviteChanged);
          return;
        }
      }
      const created: Awaited<ReturnType<typeof window.studio.inviteHostedMember>> = remoteMemberId ? await window.studio.inviteHostedMember({ workspaceId, projectId, role, expectedMemberId: remoteMemberId,
          ...(offers.github && { githubRequired }) })
        : await window.studio.inviteTeamMember({ projectId: hosted!.projectId, role, transport: inviteTransport,
          ...(inviteTransport === 'lan' ? { lanOrigin: lanOrigin.trim() } : {}) });
      if (scope !== inviteScope.current) return;
      // Check the saved account again before revealing the one-time code. An interrupted
      // list refresh alone must not lose a code that was already issued successfully.
      try {
        const rows = await readInvitations(workspaceId, invitationOwner);
        if (scope !== inviteScope.current) return;
        setLocalInvitations(rows);
      } catch (reason) {
        if (scope !== inviteScope.current) return;
        if (activityAccessDenied(reason)) { clearAccess(); return; }
        setError(messageOf(reason));
      }
      if (!remote && inviteTransport === 'tailnet' && (created.coordinatorUrl !== tailnet.coordinatorUrl ||
          !usableDeviceLink(created.coordinatorUrl))) {
        setError(d('testFailed'));
        return;
      }
      let code: string;
      if ('shortCode' in created) {
        if (!remote || !created.coordinatorUrl.startsWith('https://') || !created.coordinatorUrl.endsWith('/cloud') ||
          typeof created.shortCode !== 'string' || !cloudShortCodePattern.test(created.shortCode)) {
          setError(t.invalidShort);
          return;
        }
        code = created.shortCode;
      } else code = makeTeamInviteCode(created.coordinatorUrl, created.inviteSecret);
      setInvitation({ id: created.inviteId, code, role, githubRequired: created.githubRequired,
        coordinatorUrl: created.coordinatorUrl, expiresAt: created.expiresAt });
      setNotice(t.inviteCreated);
    } catch (reason) {
      if (scope !== inviteScope.current) return;
      if (activityAccessDenied(reason)) { clearAccess(); return; }
      setError(remote ? t.inviteUnknown : inviteTransport === 'tailnet' ? d('testFailed') : messageOf(reason));
    }
    finally { setBusy(false); }
  }

  async function toggleTailnet() {
    const stopping = tailnet.enabled || tailnet.reconnecting;
    if (busy || loading || !projectId || hosted?.projectId !== projectId || (deviceOnly && !stopping && probe.status !== 'ready')) return;
    setBusy(true); setError(''); setNotice(''); setInvitation(null);
    setTested(undefined);
    try {
      const next = stopping ? await window.studio.disableTeamTailnet(projectId)
        : await window.studio.enableTeamTailnet(projectId);
      setTailnet(next);
      setInviteTransport(!stopping || deviceOnly ? 'tailnet' : 'local');
      setNotice(next.enabled ? t.tailscaleOn : next.reconnecting ? t.reconnecting : t.tailscaleOff);
    } catch {
      setError(d('testFailed'));
      if (deviceOnly) probe.retry();
    }
    finally { setBusy(false); }
  }

  async function testTailnet() {
    if (busy || !projectId || hosted?.projectId !== projectId || !listening || !tailnet.coordinatorUrl) return;
    setBusy(true); setError(''); setNotice(''); setTested(undefined);
    try {
      const ok = await window.studio.testTeamTailnet(projectId).catch(() => false);
      if (!ok) { setInvitation(null); if (deviceOnly) probe.retry(); }
      setTested({ origin: tailnet.coordinatorUrl, ok });
    } finally { setBusy(false); }
  }

  async function refreshMembers() {
    if (busy || !projectId) return;
    setBusy(true); setError('');
    setGrantCandidate(null);
    try { setHosted(await window.studio.hostedTeamProject(projectId)); }
    catch (reason) { setError(messageOf(reason)); }
    finally { setBusy(false); }
  }

  async function revoke(memberId: string) {
    if (busy || !projectId) return;
    setBusy(true); setError(''); setNotice('');
    try {
      setHosted(await window.studio.revokeTeamMember({ projectId, memberId }));
      await git.afterRemoval({ memberId });
      setNotice(t.revoked);
      setRevokeCandidate(null);
    } catch (reason) { setError(messageOf(reason)); }
    finally { setBusy(false); }
  }

  async function giveAccess(member: WaitingMember) {
    setBusy(true); setError(''); setNotice('');
    try {
      if (hosted) {
        setHosted(await window.studio.setTeamProjectAccess({ projectId: hosted.projectId, memberId: member.memberId, access: roleAccess(member) }));
        return;
      }
      await waiting.give(member);
      if (mode === 'rights') await window.studio.teamProjectMembers({ workspaceId: workspaceId!, projectId: projectId!, expectedMemberId: remoteMemberId! })
        .then(setRemoteMembers, reason => setError(messageOf(reason)));
    } finally { setBusy(false); }
  }

  async function setProjectAccess(memberId: string, access: 'none' | 'read' | 'edit' | null) {
    if (busy || !projectId) return;
    setBusy(true); setError(''); setNotice('');
    try {
      setHosted(await window.studio.setTeamProjectAccess({ projectId, memberId, access }));
      setNotice(t.updated);
    } catch (reason) { setError(messageOf(reason)); }
    finally { setBusy(false); }
  }

  async function setExtraGrant(memberId: string, capability: ProjectGrant, grant: boolean) {
    if (busy || !projectId) return;
    setBusy(true); setError(''); setNotice('');
    try {
      setHosted(await window.studio.setTeamCapabilityGrant({ projectId, memberId, capability, grant }));
      setGrantCandidate(null);
      const label = capability === 'start_agent' ? t.agentStart : capability === 'share_result' ? t.shareResults : t.manageTasks;
      setNotice(`${label} ${grant ? t.granted : t.removed}.`);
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
      setNotice(t.joined);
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
    if (busy || !cloud || !cloudOrigin || cloudProblem || check.busy || (!signingIn && !verifiedOrigin)) return;
    if (!signingIn && !check.preview) {
      if (identity && cloudCode && typeof window.studio.personalAccountSupported === 'function') {
        setBusy(true); setError('');
        try {
          if (identity.personal || await window.studio.personalAccountSupported()) {
            resetJoin();
            if (onAccountCode) onAccountCode(cloudCode);
            else identity.open({ page: 'join', code: cloudCode });
            return;
          }
        } catch (reason) { setError(String(reason).includes('CLOUD_VERSION') ? t.versionMismatch : t.offline); return; }
        finally { setBusy(false); }
      }
      await check.inspect();
      return;
    }
    if (!signingIn && (!check.preview || Date.parse(check.preview.expiresAt) <= Date.now())) {
      setError(t.expired); return;
    }
    const form = event.currentTarget;
    const credentials = readCloudCredentials(form, language);
    if ('error' in credentials) { setError(credentials.error); return; }
    setBusy(true); setError(''); setNotice('');
    try {
      const saved = await window.studio.connectCloudAccount({
        ...credentials, ...(cloudCode ? { inviteCode: cloudCode } : {}), ...(rejoin ? { rejoin: true } : {}),
      });
      resetJoin(); setPendingJoin(null);
      onConnectionChange?.(saved.workspaceId);
      setNotice(signingIn ? t.signedIn : rejoin ? t.rejoined : t.registered);
    } catch (reason) {
      setError(cloudAccountError(reason, signingIn, rejoin, language));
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
      setNotice(t.resumed);
    } catch (reason) { setError(messageOf(reason)); }
    finally { setBusy(false); }
  }

  async function cancel() {
    if (busy) return;
    setBusy(true); setError(''); setNotice('');
    try { await window.studio.cancelTeamJoin(); setPendingJoin(null); setNotice(t.discarded); }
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
      setNotice(t.ownerSaved);
    } catch (reason) { setError(messageOf(reason)); }
    finally { setOwnerCredential(''); setBusy(false); }
  }

  async function revokeRemote(memberId: string) {
    if (busy || !workspaceId || !projectId || !remoteMemberId) return;
    const scope = ++inviteScope.current;
    setBusy(true); setError(''); setNotice('');
    try {
      await window.studio.revokeHostedMember({ workspaceId, memberId, expectedMemberId: remoteMemberId });
      if (scope !== inviteScope.current) return;
      await git.afterRemoval({ memberId });
      if (scope !== inviteScope.current) return;
      const members = await window.studio.teamProjectMembers({ workspaceId, projectId, expectedMemberId: remoteMemberId });
      if (scope !== inviteScope.current) return;
      setRemoteMembers(members);
      setRemoteRevokeCandidate(null);
      setNotice(t.remoteRevoked);
    } catch (reason) {
      if (scope !== inviteScope.current) return;
      if (activityAccessDenied(reason)) clearAccess();
      else setError(messageOf(reason));
    }
    finally { setBusy(false); }
  }

  async function copyInvitation(code: string) {
    try { await navigator.clipboard.writeText(code); setError(''); setNotice(code.includes('\n') ? t.inviteCopied : t.codeCopied); return true; }
    catch { setError(t.copyError); return false; }
  }

  async function revokeInvitation(workspaceId: string, inviteId: string) {
    if (busy) return;
    const scope = ++inviteScope.current;
    setBusy(true); setError(''); setNotice('');
    try {
      await window.studio.revokeTeamInvitation({ workspaceId, inviteId,
        ...(invitationOwner && { expectedMemberId: invitationOwner }) });
      if (scope !== inviteScope.current) return;
      await git.afterRemoval({ inviteId });
      if (scope !== inviteScope.current) return;
      setLocalInvitations((rows) => rows.filter((row) => row.id !== inviteId));
      if (invitation?.id === inviteId) setInvitation(null);
      setRevokeInviteCandidate(null);
      setNotice(t.inviteRevoked);
    } catch (reason) {
      if (scope !== inviteScope.current) return;
      if (activityAccessDenied(reason)) clearAccess();
      else setError(messageOf(reason));
    }
    finally { setBusy(false); }
  }

  function invitationList(rows: ActiveTeamInvitation[], workspaceId: string) {
    if (!rows.length) return null;
    return <div className="team-workspace-active-invites"><strong>{t.invites}</strong>
      <ul>{rows.map((row) => <li key={row.id}><span>{row.projectId ? '' : t.legacyHint + ' '}{teamRoleName(language, row)} {t.until} {validUntil(row.expiresAt)}
          {row.githubRequired !== undefined && <small>{githubCondition(language, row.githubRequired)}</small>}</span>
        {revokeInviteCandidate === row.id ? <span className="team-workspace-confirm">
          <button type="button" disabled={busy} onClick={() => void revokeInvitation(workspaceId, row.id)}>{t.confirmRevoke}</button>
          <button type="button" disabled={busy} onClick={() => setRevokeInviteCandidate(null)}>{t.cancel}</button>
        </span> : <button type="button" className="text-button" disabled={busy}
          onClick={() => { git.clearRemoval(); setRevokeInviteCandidate(row.id); }}>{t.revoke}</button>}
        {row.projectId === projectId && (revokeInviteCandidate === row.id ? git.revokePrompt({ inviteId: row.id })
          : git.history({ inviteId: row.id }))}</li>)}</ul>
      <small>{t.secretHint}</small>
    </div>;
  }

  const tailnetControls = mode === 'invite' && !remote && hosted && <div className="team-workspace-tailnet device-access">
    <strong>{t.tailscaleAccess}</strong>
    {deviceOnly && <>
      <p>{accountText(language)('awake')}</p>
      <DeviceConnection {...probe} disabled={busy} retry={() => { setError(''); setNotice(''); probe.retry(); }} />
    </>}
    {!listening && <p>{tailnet.reconnecting ? t.reconnecting : tailnet.enabled ? d('testFailed') : t.disabled}</p>}
    <div className="device-actions">
      <button type="button" className="secondary-button"
        disabled={busy || loading || (deviceOnly && !tailnet.enabled && !tailnet.reconnecting && probe.status !== 'ready')}
        onClick={() => void toggleTailnet()}>
        {tailnet.enabled || tailnet.reconnecting ? t.stopTailscale : t.startTailscale}
      </button>
      {listening && <button type="button" className="text-button" disabled={busy} onClick={() => void testTailnet()}>
        {d('test')}
      </button>}
    </div>
    {tested && tested.origin === tailnet.coordinatorUrl && <p role={tested.ok ? 'status' : 'alert'}>
      {tested.ok ? d('tested') : d('testFailed')}
    </p>}
    {listening && <p>{t.tailscaleStatus} {tailnet.coordinatorUrl}. {t.tailscaleOnly}</p>}
    <p>{d('scope')}</p>
  </div>;

  return <section className="team-workspace-settings" aria-label={t.access}>
    {start ? <>
      {!joinOnly && !createOnly && <nav className="team-entry-switch" aria-label={t.chooseAccess}>
        <button type="button" aria-pressed={entry === 'join'} disabled={busy} onClick={() => {
          setEntry('join'); setError(''); setNotice('');
        }}><KeyRound size={16} />{t.join}</button>
        <button type="button" aria-pressed={entry === 'create'} disabled={busy} onClick={() => {
          setEntry('create'); resetJoin();
        }}><UsersRound size={17} />{t.create}</button>
      </nav>}
      {!loading && entryError[entry] ? <p className="inline-error" role="alert">{shownFailure(language, entryError[entry])}</p> : null}
      {entry === 'join' && !loading && !entryError.join ? <div className="team-workspace-join">
      {savedCloud && !identity?.personal && !busy && <div className="team-saved-account">
        <span>{t.saved} <strong>{savedCloud.displayName}</strong></span>
        <TeamAccountButton {...savedCloud} onReconnected={onConnectionChange} onSignedOut={id => {
          resetJoin(); setSavedCloud(null); setNotice(t.signedOut); onSignedOut?.(id);
        }} />
      </div>}
      {pendingJoin ? <div className="team-workspace-pending"><p>{t.pending} {pendingJoin.coordinatorUrl} {t.forUser} {pendingJoin.displayName} {t.pendingRetry}</p>
        <button type="button" className="secondary-button" disabled={busy} onClick={() => void resume()}>{t.reconnect}</button>
        <button type="button" className="text-button" disabled={busy} onClick={() => void cancel()}>{t.discard}</button></div>
        : recovering && cloudOrigin ? <CloudPasswordReset onBusy={setBusy} onBack={() => resetJoin(true)}
          onDone={() => { resetJoin(true); setNotice(t.changed); }} />
        : <><form className="team-workspace-form team-workspace-code-join" data-cloud={cloud} method="post"
          noValidate={cloud} onSubmit={(event) => void (cloud ? connectAccount(event) : join(event))}>
          {!signingIn && !check.preview && <InvitationCodeField key={savedCloud?.workspaceId ?? 'no-account'} value={inviteCode} busy={busy} origin={cloudOrigin} canPaste={Boolean(cloudOrigin)} onChange={value => {
            setInviteCode(value); setRejoin(false); setError(''); setNotice('');
            if (normalizeCloudInviteCode(value) || value.trim().startsWith('BLC1.')) { setOwnerCredential(''); setInviteSecret(''); setDisplayName(''); }
          }} />}
          {cloud ? !signingIn && !check.preview ? <CheckInvitationButton origin={cloudOrigin} onRedeemBeta={onRedeemBeta}
            incompleteCode={cloudCode ? '' : rawCode} blocked={!verifiedOrigin} problem={cloudProblem || check.problem} busy={busy || check.busy} /> : <>
            {check.preview && <InvitationSummary preview={check.preview} onChange={() => resetJoin()} busy={busy} />}
            <TeamCloudAccountFields key={signingIn ? 'login' : String(rejoin)} origin={cloudOrigin}
              activation={check.preview?.role === 'owner'} rejoin={rejoin}
              onRejoin={value => { setRejoin(value); setError(''); }} signingIn={signingIn} busy={busy} problem={cloudProblem} />
          </> : !inviteCode.trim() && cloudOrigin ? null : <>
            <label>{t.yourName}<input value={displayName} onChange={(event) => setDisplayName(event.currentTarget.value)}
              maxLength={80} required autoComplete="name" placeholder={t.display} /></label>
            {reviewedOrigin ? <p className="team-workspace-code-destination">{t.connectingTo} <strong>{reviewedOrigin}</strong>{t.verifyAddress}</p>
              : inviteCodeError || (rawCode && !codeToCheck) ? <p className="team-workspace-code-error">{t.unrecognized}</p> : null}
            <button type="submit" className="primary-button" disabled={busy || !reviewedOrigin || !displayName.trim()}>{t.joinTeam} <ArrowRight size={16} /></button>
          </>}
        </form>
        {!cloud && <p className="team-workspace-muted">{cloudOrigin && !rawCode
          ? t.codeHelp
          : t.oneUse}</p>}
        {cloudOrigin && !identity?.personal && <p className="team-cloud-switch">{!signingIn && t.existingAccount + ' '}
          <button type="button" className="text-button" disabled={busy} aria-label={signingIn ? undefined : t.accountLogin}
            onClick={() => {
              if (!signingIn && identity && !startLogin && typeof window.studio.personalAccountSupported === 'function') identity.open({ page: 'login' });
              else resetJoin(!signingIn);
            }}>
            {signingIn ? t.joinByCode : t.login}
          </button>
          {signingIn && <button type="button" className="text-button" disabled={busy}
            onClick={() => { setError(''); setNotice(''); setRecovering(true); }}>{t.forgot}</button>}
        </p>}
        {!cloud && <details className="team-workspace-legacy"><summary>{t.oldInvite}</summary>
          <form className="team-workspace-form" onSubmit={(event) => void join(event, true)}>
            <label>{t.coordinator}<input value={coordinatorUrl} onChange={(event) => setCoordinatorUrl(event.currentTarget.value)}
              required placeholder="https://team.example.org" autoComplete="url" /></label>
            <label>{t.oldCode}<input value={inviteSecret} onChange={(event) => setInviteSecret(event.currentTarget.value)}
              required autoComplete="off" /></label>
            <label>{t.yourName}<input value={displayName} onChange={(event) => setDisplayName(event.currentTarget.value)}
              maxLength={80} required autoComplete="name" /></label>
            <button type="submit" className="secondary-button" disabled={busy}>{t.useOldInvite}</button>
          </form>
        </details>}</>}
      </div> : null}
      {entry === 'create' && !loading && !entryError.create ? <>
      {trashIssue && <p className="team-entry-note" role="status">{trashIssue}</p>}
      {!projectId ? <div className="team-entry-note"><p>{t.openProject}</p>
        {onCreateProject ? <button type="button" className="secondary-button" onClick={onCreateProject}>{t.addProject}</button> : null}</div>
        : hosted ? <p className="team-entry-note">{t.alreadyHosted}{hosted.name}{t.anotherProject}</p>
        : <form className="team-workspace-form team-workspace-create" onSubmit={(event) => void create(event)}>
      <p className="team-workspace-muted">{projectName ? t.quoted.replace('{0}', () => projectName) : t.thisProject} {t.localHost}</p>
      <label>{t.teamName}<input value={workspaceName} onChange={(event) => setWorkspaceName(event.currentTarget.value)} maxLength={80} required placeholder={t.exampleTeam} /></label>
      <label>{t.yourName}<input value={ownerName} onChange={(event) => setOwnerName(event.currentTarget.value)} maxLength={80} required placeholder="Max" /></label>
      <button type="submit" className="primary-button" disabled={busy || !!trashIssue || !ownerName.trim() || !workspaceName.trim()}>{t.createHere} <ArrowRight size={16} /></button>
    </form>}
    {!createOnly && !hosted && projectId && owned.length ? <details className="team-attach-disclosure">
      <summary>{t.attach}</summary>
      <div className="team-workspace-attach">
      <p>{t.attachHelp}</p>
      <label>{t.workspace}<select value={workspaceChoice} disabled={busy} onChange={(event) => {
        setWorkspaceChoice(event.currentTarget.value); setAttachCandidate(null);
      }}>{owned.map((item) => <option key={item.workspaceId} value={item.workspaceId}>
        {item.name} · {item.projectCount} {t.projects} {item.memberCount} {t.members}</option>)}</select></label>
      {attachCandidate === workspaceChoice ? <span className="team-workspace-confirm">
        <button type="button" disabled={busy || !!trashIssue} onClick={() => void addToWorkspace()}>{t.confirmAdd}</button>
        <button type="button" disabled={busy} onClick={() => setAttachCandidate(null)}>{t.cancel}</button>
      </span> : <button type="button" className="secondary-button" disabled={busy || !!trashIssue} onClick={() => void addToWorkspace()}>{t.addProject}</button>}
    </div></details> : null}
    </> : null}
    {!createOnly && !cloud && <details className="team-workspace-join team-workspace-owner-connect"><summary>{t.ownServer}</summary>
      <form className="team-workspace-form" onSubmit={(event) => void connectOwner(event)}>
        <label>{t.https}<input value={ownerCoordinatorUrl} onChange={(event) => setOwnerCoordinatorUrl(event.currentTarget.value)}
          required maxLength={300} placeholder="https://team.example.org" autoComplete="url" /></label>
        <label>{t.ownerKey}<input type="password" value={ownerCredential}
          onChange={(event) => setOwnerCredential(event.currentTarget.value)} required maxLength={64} autoComplete="off" /></label>
        <small>{t.keyHint}</small>
        <button type="submit" className="secondary-button" disabled={busy}>{t.ownerConnect}</button>
      </form>
    </details>}
    </> : null}
    {loading ? <p className="team-workspace-muted" role="status">{t.loadingAccess}</p> : null}
    {mode === 'rights' && workspaceId && projectId && (remote || hosted?.workspaceId === workspaceId) &&
      <p className="team-workspace-muted">{t.changeRoleHint}</p>}
    {mode === 'rights' && hosted && hosted.workspaceId === workspaceId ? <div className="team-workspace-hosted">
      <div className="team-workspace-title"><strong>{t.projectAccess}</strong>
        <button type="button" className="text-button" disabled={busy} onClick={() => void refreshMembers()}>{t.refreshMembers}</button></div>
      <ul className="team-workspace-members">{hosted.members.filter((member) => !member.revokedAt).map((member) => <li key={member.id}>
        <div className="team-workspace-member-line"><span><strong>{member.displayName}</strong><small>{teamRoleName(language, member)}</small></span>
        {member.role !== 'owner' ? revokeCandidate === member.id ? <span className="team-workspace-confirm">
          <button type="button" disabled={busy} onClick={() => void revoke(member.id)}>{t.confirmRemoval}</button>
          <button type="button" disabled={busy} onClick={() => setRevokeCandidate(null)}>{t.cancel}</button>
        </span> : <button type="button" className="text-button" disabled={busy}
          onClick={() => { git.clearRemoval(); setRevokeCandidate(member.id); }}>{t.removeMember}</button> : null}</div>
        {member.role !== 'owner' && (revokeCandidate === member.id ? git.revokePrompt({ memberId: member.id })
          : git.editor(member))}
        {member.role !== 'owner' && <TeamProjectRights member={member} defaultAccess={hosted.defaultMemberAccess}
          review={grantCandidate} onReview={setGrantCandidate} busy={busy}
          onAccess={access => void setProjectAccess(member.id, access)}
          onGrant={(right, grant) => void setExtraGrant(member.id, right, grant)} />}
      </li>)}</ul>
    </div> : null}
    {mode === 'rights' && remote ? <section className="team-workspace-remote-owner">
        {projectId ? <><p className="team-workspace-muted">{t.removalHint}</p>
          <ul className="team-workspace-members">{remoteMembers.map((member) => <li key={member.id}>
            <div className="team-workspace-member-line"><span><strong>{member.displayName}</strong><small>{teamRoleName(language, member)}</small></span>
              {member.role !== 'owner' ? remoteRevokeCandidate === member.id ? <span className="team-workspace-confirm">
                <button type="button" disabled={busy} onClick={() => void revokeRemote(member.id)}>{t.confirmRemoval}</button>
                <button type="button" disabled={busy} onClick={() => setRemoteRevokeCandidate(null)}>{t.cancel}</button>
              </span> : <button type="button" className="text-button" disabled={busy}
                onClick={() => { git.clearRemoval(); setRemoteRevokeCandidate(member.id); }}>{t.removeMember}</button> : null}</div>
            {member.role !== 'owner' && (remoteRevokeCandidate === member.id ? git.revokePrompt({ memberId: member.id })
              : git.editor({ ...member, needsGithub: offers.github }))}
          </li>)}</ul></> : null}
    </section> : null}
    {mode === 'rights' && remote && <TeamWithoutAccess heading={t.withoutAccess} members={waiting.members} failed={waiting.failed}
      busy={busy} onRetry={waiting.reload} onGive={giveAccess} />}
    {mode === 'invite' && workspaceId && ((remote && !deviceOnly) || (hosted?.workspaceId === workspaceId && hosted.projectId === projectId)) ? <div className="team-workspace-hosted">
      <TeamWithoutAccess heading={t.alreadyInTeam} next={t.inviteNew} members={waitingHere ?? waiting.members} failed={waiting.failed}
        busy={busy} onRetry={waiting.reload} onGive={giveAccess} />
      <p className="team-workspace-muted">{t.scopeHint} {projectName ? t.quoted.replace('{0}', () => projectName) : t.scopeProject}.</p>
      {deviceOnly && tailnetControls}
      <InvitationCapacity state={seats} />
      <div className="team-workspace-invite"><label>{t.role}<select aria-describedby="team-invite-role-hint" value={role} disabled={busy} onChange={(event) => {
        chooseRole(event.currentTarget.value as AssignableTeamRole); setInvitation(null); setNotice('');
      }}>
        <option value="editor">{t.editorOption}</option><option value="developer">{t.developerOption}</option>
        {offers.planning && <option value="planner">{t.plannerOption}</option>}
        <option value="viewer">{t.viewerOption}</option><option value="admin">{t.adminOption}</option>
      </select></label><InviteRoleHint role={role} />
      {offers.github && <InviteGithub role={role} required={githubRequired} disabled={busy}
        onChange={value => { setGithubRequired(value); setInvitation(null); setNotice(''); }} />}
      {!remote && !deviceOnly ? <label>{t.connection}<select value={inviteTransport} disabled={busy} onChange={(event) => {
        setInviteTransport(event.currentTarget.value as 'local' | 'tailnet' | 'lan'); setInvitation(null);
      }}><option value="local">{t.computer}</option><option value="tailnet" disabled={!listening}>{t.otherDevice}</option>
        <option value="lan">{t.lan}</option>
      </select></label> : null}
      {!remote && inviteTransport === 'local' ? <p className="team-workspace-muted">{t.localCode}</p> : null}
      {hosted && inviteTransport === 'lan' ? <div className="team-workspace-lan">
        <label>{t.lanAddress}<input value={lanOrigin} disabled={busy}
          onChange={(event) => setLanOrigin(event.currentTarget.value)} placeholder="https://192.168.1.20:8443" /></label>
        <small>{t.proxyTarget} {hosted.coordinatorUrl} {t.proxyHint}</small>
        <button type="button" className="text-button" onClick={() => void window.studio.openTeamLanGuide()}>{t.setup}</button>
      </div> : null}
      {git.afterJoin && <p className="team-workspace-muted">{git.afterJoin}</p>}
      {invitation ? <button type="button" className="text-button" disabled={busy} onClick={() => {
        setInvitation(null); setNotice(t.stillValid);
      }}>{t.inviteAnother}</button> : <button type="button" className="primary-button"
        disabled={busy || loading || deviceBlocked || seats.full || seats.failed || seats.checking}
        onClick={() => void invite()}>{t.createInvite}</button>}</div>
      {invitation ? <div className="team-workspace-invitation" role="status">
        <p><strong>{teamRoleName(language, invitation)}</strong>
          {invitation.githubRequired !== undefined && ' · ' + githubCondition(language, invitation.githubRequired)}</p>
        <p>{t.expires} {validUntil(invitation.expiresAt)}.</p>
        {publicJoin && <div className="team-public-invite">
          <div><strong>{t.byMessage}</strong><small>{t.webHelp}</small></div>
          <CopyInvite key={invitation.id + '-web'} copy={copyInvitation} code={invitation.code} joinUrl={publicJoin} />
        </div>}
        <div className="team-workspace-code-row" key={invitation.id}><IssuedCode value={invitation.code} />
          <CopyInvite copy={copyInvitation} code={invitation.code} /></div>
        {publicJoin ? <small>{t.privateCode}</small> : <small>{cloudInvitePattern.test(invitation.code)
          ? t.cloudCode
          : t.addressCode} {t.privateOnly} {remote ? '' : inviteTransport === 'tailnet'
          ? t.tailscaleHint : inviteTransport === 'lan'
            ? t.certificate : t.onlyHere}</small>}
      </div> : null}
      {invitationList(localInvitations.filter((item) => !item.projectId || item.projectId === projectId), workspaceId)}
      {!remote && !deviceOnly ? <details className="team-invite-network" open={tailnet.enabled || tailnet.reconnecting || undefined}>
        <summary>{t.tailscale}</summary>
        {tailnetControls}
      </details> : null}
    </div> : null}
    {git.feedback}
    {error ? <p className="inline-error" role="alert">{shownFailure(language, error)}</p> : null}
    {notice ? <p className="inline-note" role="status">{notice}</p> : null}
  </section>;
}
