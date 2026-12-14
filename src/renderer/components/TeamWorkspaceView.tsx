import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { HostedTeamWorkspace } from '../../main/team-local-service';
import type { CollaborativeTeamBoard, TeamProjectMember } from '../../main/team-remote-client';
import type { TeamRole } from '../../main/team-workspace';
import { TEAM_MEMBER_COLORS, memberColor, type TeamMemberColor } from '../../shared/team-member-color';
import type { TeamPresenceMember } from '../../shared/team-presence';
import { viewName } from './WorkspaceNavigation';
import { ArrowUpDown, MessagesSquare, Palette, KeyRound, RefreshCw, Search, Settings2, UserCog, UserPlus, Users, Workflow } from 'lucide-react';
import { TeamAccessDialog, TeamEntry } from './TeamAccess';
import { TeamAgentSetupPanel, TeamAgentStartControl } from './TeamAgentSetupPanel';
import { TeamMemberReviewInbox } from './TeamMemberReviewInbox';
import { TeamSharedWhiteboard } from './TeamSharedWhiteboard';
import { TeamPlanRequestInbox } from './TeamPlanRequestInbox';
import { TeamPlanBundleInbox } from './TeamPlanBundleInbox';
import { TeamProjectDiscussion } from './TeamProjectDiscussion';
import { TeamManagerSettingsPanel } from './TeamManagerSettingsPanel';
import { TeamManagerActivity } from './TeamManagerActivity';
import { TeamManagerDecisionOverview } from './TeamManagerDecisionOverview';
import { TeamCalendarView } from './TeamCalendarView';
import './team-workspace-view.css';
import './team-member-color.css';
import './team-hub.css';

const teamAreas = [
  ['members', 'Mitglieder', Users], ['discussion', 'Teamgespräch', MessagesSquare],
  ['manager', 'Manager & Agenten', Workflow],
] as const;
type TeamArea = typeof teamAreas[number][0];

const messageOf = (reason: unknown) => reason instanceof Error ? reason.message : String(reason);
const isTransportOutage = (message: string) => /(?:^|: )Coordinator is unavailable\.$/.test(message);
type RemoteWorkspace = { workspaceName?: string; member: { id: string; displayName: string; role: string }; projects: Array<{ id: string; name: string; canEditDraft: boolean; canManageTask: boolean; canProposePlan: boolean; canAcceptPlan: boolean; canStartAgent: boolean }> };

const roleNames: Record<string, string> = { owner: 'Owner', admin: 'Admin', editor: 'Mitglied', developer: 'Entwicklung', viewer: 'Ansicht' };
const accessNames: Record<string, string> = { none: 'Kein Projektzugang', read: 'Nur lesen', edit: 'Mitarbeiten' };
type HostedMember = HostedTeamWorkspace['members'][number];
type MemberSort = 'role' | 'name' | 'access';
const roleOrder: Record<HostedMember['role'], number> = { owner: 0, admin: 1, editor: 2, developer: 3, viewer: 4 };
const memberCollator = new Intl.Collator('de', { sensitivity: 'base', numeric: true });

function memberAccessLabel(member: HostedTeamWorkspace['members'][number], projectDefault: HostedTeamWorkspace['defaultMemberAccess']): string {
  const access = member.role === 'owner' ? 'edit' : member.projectAccess ?? projectDefault;
  if (access !== 'edit') return accessNames[access] ?? 'Kein Projektzugang';
  if (member.role === 'viewer') return member.extraCapabilities.some((capability) => capability !== 'read') ? 'Zusatzrechte' : 'Nur lesen';
  if (member.role === 'developer') return member.extraCapabilities.some((capability) => capability !== 'read' && capability !== 'edit_draft') ? 'Entwurf & Zusatzrechte' : 'Entwurf bearbeiten';
  return 'Mitarbeiten';
}

function accessOrder(member: HostedMember, projectDefault: HostedTeamWorkspace['defaultMemberAccess']): number {
  const access = memberAccessLabel(member, projectDefault);
  return access === 'Kein Projektzugang' ? 2 : access === 'Nur lesen' ? 1 : 0;
}

export function sortTeamMembers(members: HostedMember[], sort: MemberSort, projectDefault: HostedTeamWorkspace['defaultMemberAccess']): HostedMember[] {
  return members.filter((member) => !member.revokedAt).sort((a, b) => {
    const rank = sort === 'role' ? roleOrder[a.role] - roleOrder[b.role]
      : sort === 'access' ? accessOrder(a, projectDefault) - accessOrder(b, projectDefault) : 0;
    return rank || memberCollator.compare(a.displayName, b.displayName) || a.id.localeCompare(b.id);
  });
}

export function memberMonogram(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  return parts.length > 1 ? `${parts[0]![0]}${parts.at(-1)![0]}`.toLocaleUpperCase() : (parts[0] ?? '?').slice(0, 2).toLocaleUpperCase();
}

function projectMemberAccess(member: TeamProjectMember, showAgent = true): string {
  if (showAgent && member.canStartAgent) {
    if (member.canManageTask) return 'Aufgaben & Agenten';
    return member.canEditDraft ? 'Entwürfe & Agenten' : 'Agenten starten';
  }
  if (member.canManageTask) return 'Aufgaben verwalten';
  if (member.canEditDraft) return 'Entwürfe bearbeiten';
  return 'Nur lesen';
}

const assignableRoles: Array<Exclude<TeamRole, 'owner'>> = ['admin', 'editor', 'developer', 'viewer'];
const colorNames: Record<TeamMemberColor, string> = {
  stone: 'Stein', blue: 'Blau', green: 'Grün', amber: 'Ocker', violet: 'Violett', rose: 'Rosé',
};

export function TeamMemberColorControl({ member, workspaceId, projectId, onSaved }: {
  member: { id: string; displayName: string; colorKey?: TeamMemberColor; colorRevision?: number };
  workspaceId: string; projectId: string; onSaved: () => void;
}) {
  const current = memberColor(member.id, member.colorKey);
  const [next, setNext] = useState<TeamMemberColor>(current);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const mutationId = useRef<string | null>(null);
  useLayoutEffect(() => { setNext(current); setError(''); mutationId.current = null; },
    [workspaceId, projectId, member.id, current, member.colorRevision]);
  async function save() {
    if (busy || next === current) return;
    setBusy(true); setError('');
    try {
      mutationId.current ??= crypto.randomUUID();
      await window.studio.changeTeamMemberColor({ workspaceId, projectId, memberId: member.id, colorKey: next,
        expectedRevision: member.colorRevision ?? 0, mutationId: mutationId.current });
      mutationId.current = null; onSaved();
    } catch (reason) { setError(messageOf(reason)); }
    finally { setBusy(false); }
  }
  return <details name="member-options" className="team-member-color-control"><summary title={`Teamfarbe von ${member.displayName} ändern`}><Palette size={16} aria-hidden="true" /><span>Teamfarbe</span></summary>
    <label>{member.displayName}: Farbe<select value={next} disabled={busy}
      onChange={(event) => { setNext(event.currentTarget.value as TeamMemberColor); setError(''); mutationId.current = null; }}>
      {TEAM_MEMBER_COLORS.map((color) => <option key={color} value={color}>{colorNames[color]}</option>)}
    </select></label>
    <button type="button" className="secondary-button" disabled={busy || next === current} onClick={() => void save()}>{busy ? 'Speichert…' : 'Farbe speichern'}</button>
    {error ? <p className="inline-error" role="alert">{error} · Mitglieder aktualisieren und erneut versuchen.</p> : null}
  </details>;
}

function memberEvidence(member: { id: string; lastCardChangeAt?: string | null;
  lastCardChangeCard?: { id: string; title: string } | null }, projectMember: TeamProjectMember | undefined,
  presence: TeamPresenceMember[], presenceState: 'loading' | 'live' | 'unavailable', hasProjectAccess: boolean,
  cards: CollaborativeTeamBoard['cards'], onOpenCard?: (cardId: string) => void) {
  if (!hasProjectAccess) return <small>Kein Projektzugang</small>;
  const location = presenceState === 'live' ? presence.find((item) => item.memberId === member.id) : null;
  const openedCard = location?.cardId ? cards.find((card) => card.id === location.cardId) : undefined;
  const unloadedCardId = location?.cardId && !openedCard ? location.cardId : null;
  const presenceText = presenceState === 'unavailable' ? 'Live-Status nicht erreichbar'
    : presenceState === 'loading' ? 'Live-Status wird geladen…'
      : location ? `Online · ${viewName(location.view, 'de')}`
        : 'Keine aktuelle Ansicht gemeldet';
  const changedAt = projectMember?.lastCardChangeAt === undefined ? member.lastCardChangeAt : projectMember.lastCardChangeAt;
  const changedCard = projectMember?.lastCardChangeCard === undefined
    ? member.lastCardChangeCard : projectMember.lastCardChangeCard;
  const editText = projectMember?.lastCardChangeAt === undefined && member.lastCardChangeAt === undefined
    ? <span>Kartenänderungen nicht verfügbar</span>
    : changedAt && Number.isFinite(Date.parse(changedAt))
    ? <><time dateTime={changedAt} title={new Date(changedAt).toLocaleString('de-DE')}>Letzte Kartenänderung: {new Date(changedAt).toLocaleString('de-DE', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}</time>
      {changedCard && changedCard.id !== openedCard?.id ? <> · {onOpenCard ? <button type="button"
        className="text-button team-member-card-link team-member-last-change-link"
        onClick={() => onOpenCard(changedCard.id)} aria-label={`Zuletzt geänderte Karte ${changedCard.title} öffnen`}>
        {changedCard.title}</button> : changedCard.title}</> : null}</>
    : null;
  return <span className="team-member-evidence"><small>{presenceText}{openedCard ? <> · {onOpenCard ?
    <button type="button" className="text-button team-member-card-link" onClick={() => onOpenCard(openedCard.id)}
      aria-label={`${openedCard.title} öffnen`}>{openedCard.title}</button> : openedCard.title}</> : unloadedCardId ? <> · {onOpenCard ?
        <button type="button" className="text-button team-member-card-link" onClick={() => onOpenCard(unloadedCardId)}
          aria-label="Geöffnete Karte laden">Karte laden</button> : 'Karte geöffnet'}</> : null}</small>
    {editText ? <small>{editText}</small> : null}</span>;
}

export function TeamMemberRoleControl({ member, workspaceId, onSaved }: {
  member: HostedMember; workspaceId: string; onSaved: () => void;
}) {
  const [nextRole, setNextRole] = useState<Exclude<TeamRole, 'owner'>>(member.role === 'owner' ? 'viewer' : member.role);
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const mutationId = useRef<string | null>(null);
  useLayoutEffect(() => {
    setNextRole(member.role === 'owner' ? 'viewer' : member.role);
    setConfirm(false); setError(''); mutationId.current = null;
  }, [workspaceId, member.id, member.role, member.roleRevision]);
  const changed = nextRole !== member.role;
  async function apply() {
    if (!changed || busy) return;
    if (!confirm) { setConfirm(true); return; }
    setBusy(true); setError('');
    try {
      mutationId.current ??= crypto.randomUUID();
      await window.studio.changeTeamMemberRole({ workspaceId, memberId: member.id, role: nextRole,
        expectedRevision: member.roleRevision, mutationId: mutationId.current });
      mutationId.current = null; setConfirm(false); onSaved();
    } catch (reason) { setError(messageOf(reason)); setConfirm(false); }
    finally { setBusy(false); }
  }
  return <details name="member-options" className="team-member-role-control"><summary title={`Rolle von ${member.displayName} ändern`}><UserCog size={16} aria-hidden="true" /><span>Rolle ändern</span></summary>
    <label>Neue Rolle<select aria-label={`${member.displayName}: Rolle wählen`} value={nextRole}
      disabled={busy} onChange={(event) => { setNextRole(event.currentTarget.value as Exclude<TeamRole, 'owner'>); setConfirm(false); setError(''); mutationId.current = null; }}>
      {assignableRoles.map((role) => <option key={role} value={role}>{roleNames[role]}</option>)}
    </select></label>
    <p>Die neue Rolle gilt für das ganze Team. Zusätzliche Projektrechte dieses Mitglieds werden bei einer Rollenänderung entfernt.</p>
    <button type="button" className="secondary-button" disabled={!changed || busy} onClick={() => void apply()}>
      {busy ? 'Speichert…' : confirm ? 'Rollenänderung bestätigen' : 'Änderung prüfen'}
    </button>
    {error ? <p className="inline-error" role="alert">{error} · Mitglieder aktualisieren und erneut prüfen.</p> : null}
  </details>;
}

export function TeamMemberOverview({ hosted, projectMembers, rosterError, currentMemberId, fallbackMember, onRefresh, workspaceId, projectId, onRoleChanged, agentAccess,
  presence = [], presenceState = 'loading', canAssignColors = false, cards = [], onOpenCard }: {
  hosted: HostedTeamWorkspace | null;
  projectMembers?: TeamProjectMember[] | null;
  rosterError?: string;
  currentMemberId?: string;
  fallbackMember?: RemoteWorkspace['member'];
  onRefresh?: () => void;
  workspaceId?: string;
  projectId?: string;
  onRoleChanged?: () => void;
  agentAccess?: 'owner' | 'start' | 'ask';
  presence?: TeamPresenceMember[];
  presenceState?: 'loading' | 'live' | 'unavailable';
  canAssignColors?: boolean;
  cards?: CollaborativeTeamBoard['cards'];
  onOpenCard?: (cardId: string) => void;
}) {
  const [sort, setSort] = useState<MemberSort>('role');
  const [canManageAgents, setCanManageAgents] = useState(false);
  const members = hosted ? sortTeamMembers(hosted.members, sort, hosted.defaultMemberAccess) : [];
  const [query, setQuery] = useState('');
  const matches = (item: { displayName: string }) => item.displayName.toLocaleLowerCase('de').includes(query.trim().toLocaleLowerCase('de'));
  const visibleProjectMembers = projectMembers ? [...projectMembers].sort((a, b) => {
    const rank = sort === 'role' ? roleOrder[a.role] - roleOrder[b.role]
      : sort === 'access' ? (a.projectAccess === 'edit' ? 0 : 1) - (b.projectAccess === 'edit' ? 0 : 1) : 0;
    return rank || memberCollator.compare(a.displayName, b.displayName) || a.id.localeCompare(b.id);
  }) : null;
  const roster = hosted ? members : visibleProjectMembers;
  const count = roster?.length;
  const liveIds = new Set(presenceState === 'live' ? presence.map((item) => item.memberId) : []);
  const onlineCount = roster?.filter((member) => liveIds.has(member.id)).length;
  function projectAccess(member: TeamProjectMember) {
    if (!workspaceId || !projectId || !onRoleChanged || agentAccess !== 'owner' || !canManageAgents ||
      member.id === currentMemberId || member.projectAccess !== 'edit' || !member.canEditDraft ||
      (member.role !== 'developer' && member.role !== 'editor')) {
      return projectMemberAccess(member);
    }
    return <>{projectMemberAccess(member, false)}
      <TeamAgentStartControl key={`${workspaceId}:${projectId}:${member.id}:${member.roleRevision}`}
        workspaceId={workspaceId} projectId={projectId} member={member} onSaved={onRoleChanged} /></>;
  }
  return <section className="team-members-overview" aria-label="Mitglieder">
    {!hosted && workspaceId && projectId && agentAccess && (agentAccess === 'ask'
      ? <p className="team-agent-request">Frag den Team-Owner nach der Freigabe, wenn du eigene Agenten auf diesem Gerät starten möchtest.</p>
      : <TeamAgentSetupPanel key={`${currentMemberId}:${agentAccess}`} workspaceId={workspaceId} projectId={projectId}
        owner={agentAccess === 'owner'} onGrantsAvailable={setCanManageAgents} />)}
    <div className="team-section-heading">
      <h3>{count !== undefined ? `${count} ${count === 1 ? 'Mitglied' : 'Mitglieder'}` : 'Mitglieder'}</h3>
      {presenceState === 'live' && onlineCount !== undefined ?
        <span className="team-online-count" data-live={onlineCount > 0}>{onlineCount} online</span> : null}
      {roster ? <div className="team-members-controls">
        {(roster.length > 5 || query) ? <label className="team-member-search"><Search size={15} />
          <input type="search" aria-label="Mitglied suchen" placeholder="Mitglied suchen" value={query} onChange={(event) => setQuery(event.target.value)} />
        </label> : null}
        <label><ArrowUpDown size={14} aria-hidden="true" /><select aria-label="Mitglieder sortieren" value={sort}
          onChange={(event) => setSort(event.currentTarget.value as MemberSort)}>
          <option value="role">Rolle</option><option value="name">Name</option><option value="access">Projektzugang</option>
        </select></label>
        {onRefresh ? <button type="button" className="icon-button" title="Mitglieder aktualisieren" aria-label="Mitglieder aktualisieren"
          onClick={onRefresh}><RefreshCw size={15} /></button> : null}
      </div> : null}
    </div>
    {roster?.length ? <div className="team-member-columns" aria-hidden="true">
      <span>Name</span><span>Aktivität</span><span>Teamrolle</span><span>Projektzugang</span><span />
    </div> : null}
    {roster && query && !roster.some(matches) ? <p className="team-workspace-muted">Kein Mitglied gefunden.</p> : null}
    {hosted ? <ul className="team-members-list">{members.filter(matches).map((member) => {
      const projectMember = projectMembers?.find((item) => item.id === member.id);
      const hasProjectAccess = projectMembers ? Boolean(projectMember) : memberAccessLabel(member, hosted.defaultMemberAccess) !== 'Kein Projektzugang';
      const profile = projectMember ?? member;
      return <li key={member.id}>
        <span className="team-member-avatar" data-live={hasProjectAccess && liveIds.has(member.id)}
          data-color={memberColor(member.id, profile.colorKey)} aria-hidden="true">{memberMonogram(member.displayName)}</span>
        <div className="team-member-identity"><strong title={member.displayName}>{member.displayName}</strong>{member.id === currentMemberId ? <small>Du</small> : null}</div>
        {memberEvidence(member, projectMember, presence, presenceState, hasProjectAccess, cards, onOpenCard)}
        <span className="team-member-role">{roleNames[member.role] ?? member.role}</span>
        <span className="team-member-access">{memberAccessLabel(member, hosted.defaultMemberAccess)}</span>
        <div className="team-member-actions">
          {workspaceId && onRoleChanged && currentMemberId && member.id !== currentMemberId && member.role !== 'owner' ?
            <TeamMemberRoleControl member={member} workspaceId={workspaceId} onSaved={onRoleChanged} /> : null}
          {workspaceId && projectId && onRoleChanged && currentMemberId && hasProjectAccess && (member.id === currentMemberId ||
            hosted.members.some((item) => item.id === currentMemberId && item.role === 'owner')) ?
            <TeamMemberColorControl member={profile} workspaceId={workspaceId} projectId={projectId} onSaved={onRoleChanged} /> : null}
        </div>
      </li>;
    })}</ul> : visibleProjectMembers ? <ul className="team-members-list">{visibleProjectMembers.filter(matches).map((member) => <li key={member.id}>
      <span className="team-member-avatar" data-live={liveIds.has(member.id)} data-color={memberColor(member.id, member.colorKey)} aria-hidden="true">{memberMonogram(member.displayName)}</span>
      <div className="team-member-identity"><strong title={member.displayName}>{member.displayName}</strong>{member.id === currentMemberId ? <small>Du</small> : null}</div>
      {memberEvidence(member, member, presence, presenceState, true, cards, onOpenCard)}
      <span className="team-member-role">{roleNames[member.role] ?? member.role}</span>
      <span className="team-member-access">{projectAccess(member)}</span>
      <div className="team-member-actions">
        {workspaceId && projectId && onRoleChanged && (canAssignColors || member.id === currentMemberId) && member.colorRevision !== undefined ?
          <TeamMemberColorControl key={`${workspaceId}:${projectId}:${member.id}`} member={member} workspaceId={workspaceId} projectId={projectId} onSaved={onRoleChanged} /> : null}
      </div>
    </li>)}</ul> : rosterError ? <p className="inline-error" role="alert">Mitgliederliste nicht erreichbar: {rosterError}</p>
      : <p className="team-workspace-muted">{fallbackMember ? 'Mitglieder werden geladen…' : 'Mitgliederliste wird geladen…'}</p>}
  </section>;
}

type ProjectArea = 'team' | 'calendar' | 'whiteboard' | 'reviews';
interface Props {
  projectId?: string;
  projectName?: string;
  workspaceId?: string;
  localOwner?: boolean;
  area?: ProjectArea;
  onCreateProject?: () => void;
  onConnected?: (workspaceId: string, linkedProject?: string) => void;
  onSignedOut?: (workspaceId: string) => void;
  onOpenCard?: (cardId: string, requestId?: string) => void;
  onOpenWhiteboard?: (nodeId: string) => void;
  onOpenCalendar?: (event?: { id: string; startsAt: string }) => void;
  registerLeaveGuard?: (guard: () => boolean) => () => void;
  focusPlanRequest?: { workspaceId: string; projectId: string; requestId: string } | null;
  focusDiscussion?: { workspaceId: string; projectId: string; topicCardId: string | null; runId?: string; token: number } | null;
  focusCalendar?: { workspaceId: string; projectId: string; eventId?: string; startsAt?: string; token: number } | null;
  focusWhiteboard?: { workspaceId: string; projectId: string; nodeId: string; token: number } | null;
  chatOverlayProjectId?: string | null;
}

/** The project switcher owns this scope. Never silently substitute another saved team or the first accessible project. */
export function TeamWorkspaceView(props: Props) {
  if (!props.workspaceId) return props.area && props.area !== 'team' ? null :
    <div className="team-workspace-page standard-page">
      <TeamEntry key={props.projectId} projectId={props.projectId} projectName={props.projectName}
        onCreateProject={props.onCreateProject} onConnectionChange={props.onConnected} />
    </div>;
  return <ProjectCollaboration key={`${props.workspaceId}/${props.projectId}/${props.area}`}
    {...props} workspaceId={props.workspaceId} projectId={props.projectId ?? ''} />;
}

function ProjectCollaboration({ workspaceId, projectId, localOwner, area = 'team', onConnected, onSignedOut,
  onOpenCard, onOpenWhiteboard, onOpenCalendar, registerLeaveGuard, focusPlanRequest, focusDiscussion,
  focusCalendar, focusWhiteboard, chatOverlayProjectId }: Props & { workspaceId: string; projectId: string }) {
  const [access, setAccess] = useState<'start' | 'invite' | 'rights' | null>(null);
  const [workArea, setWorkArea] = useState<TeamArea>('members');
  const [cloud, setCloud] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [signOutError, setSignOutError] = useState('');
  useEffect(() => {
    if (localOwner || area !== 'team' || !onSignedOut || !window.studio.cloudAccountOrigin) return;
    let active = true;
    void window.studio.cloudAccountOrigin().then(async origin => {
      if (!origin || !active) return;
      const list = await window.studio.teamConnections();
      if (active) setCloud(list.some(row => row.workspaceId === workspaceId && row.coordinatorUrl === origin + '/cloud'));
    }).catch(() => undefined);
    return () => { active = false; };
  }, [workspaceId, localOwner, area, Boolean(onSignedOut)]);

  async function signOut() {
    if (signingOut || !cloud) return;
    setSigningOut(true); setSignOutError('');
    try {
      await window.studio.disconnectCloudAccount(workspaceId);
      onSignedOut?.(workspaceId);
    } catch (reason) {
      setSignOutError(String(reason).includes('CLOUD_ACTIVE')
        ? 'Beende zuerst deinen laufenden Team-Agenten.'
        : 'Abmelden fehlgeschlagen. Prüfe die Verbindung und versuche es erneut.');
    } finally { setSigningOut(false); }
  }
  const [workspace, setWorkspace] = useState<RemoteWorkspace | null>(null);
  const [hosted, setHosted] = useState<HostedTeamWorkspace | null>(null);
  const [board, setBoard] = useState<CollaborativeTeamBoard | null>(null);
  const [members, setMembers] = useState<TeamProjectMember[] | null>(null);
  const [presence, setPresence] = useState<TeamPresenceMember[]>([]);
  const [presenceState, setPresenceState] = useState<'loading' | 'live' | 'unavailable'>('loading');
  const [error, setError] = useState('');
  const [rosterError, setRosterError] = useState('');
  const [refreshToken, setRefreshToken] = useState(0);
  const refreshMembers = () => setRefreshToken((value) => value + 1);
  const [managerRunFocus, setManagerRunFocus] = useState<{ cardId: string; runId: string; token: number } | null>(null);
  const selectedProject = workspace?.projects.find((item) => item.id === projectId);
  const owner = workspace?.member.role === 'owner';
  const admin = owner || workspace?.member.role === 'admin';
  const teamName = workspace?.workspaceName ?? hosted?.name ?? 'Team';
  const memberId = workspace?.member.id ?? '';
  const currentMember = members?.find((item) => item.id === memberId);
  const agentAccess = localOwner || error || !currentMember || !selectedProject ? undefined
    : owner && currentMember.role === 'owner' ? 'owner'
    : selectedProject.canStartAgent && currentMember.canStartAgent && currentMember.projectAccess === 'edit' ? 'start'
    : currentMember.role === 'developer' || currentMember.role === 'editor' ? 'ask' : undefined;
  const isHere = (target: {workspaceId: string; projectId: string} | null | undefined) =>
    target?.workspaceId === workspaceId && target.projectId === projectId;

  useEffect(() => {
    if (isHere(focusDiscussion)) { setManagerRunFocus(null); setWorkArea('discussion'); }
  }, [focusDiscussion?.token]);

  useEffect(() => {
    let active = true;
    let pending = false;
    let previousRoster = '';
    const load = async () => {
      if (!active || pending) return;
      pending = true;
      try {
        const next = await window.studio.teamWorkspace(workspaceId);
        if (!active) return;
        if (!next.projects.some((item) => item.id === projectId)) {
          setWorkspace(next); setBoard(null); setMembers(null); setPresence([]); setHosted(null); setAccess(null);
          setError(projectId ? 'Dieses Projekt ist nicht mehr für dich freigegeben.' : '');
          return;
        }
        setWorkspace(next);
        const [boardResult, roster, locations] = await Promise.allSettled([
          window.studio.teamBoard({ workspaceId, projectId }), window.studio.teamProjectMembers({ workspaceId, projectId }),
          area === 'team' ? window.studio.teamProjectPresence({ workspaceId, projectId }) : Promise.resolve([]),
        ]);
        if (!active) return;
        if (boardResult.status === 'rejected') throw boardResult.reason;
        setBoard(boardResult.value); setError('');
        setPresence(locations.status === 'fulfilled' ? locations.value : []);
        setPresenceState(locations.status === 'fulfilled' ? 'live' : 'unavailable');
        if (roster.status === 'rejected') {
          setMembers(null); setHosted(null); setRosterError(messageOf(roster.reason)); previousRoster = '';
          return;
        }
        setMembers(roster.value); setRosterError('');
        // Only a successful authenticated read may refresh local owner-only grants.
        if (localOwner && next.member.role === 'owner' && (area === 'team' || area === 'reviews')) {
          const version = JSON.stringify(roster.value.map((row) =>
            [row.id, row.roleRevision, row.projectAccess, row.canManageTask, row.canStartAgent, row.canEditDraft]));
          if (version !== previousRoster) {
            const local = await window.studio.hostedTeamProject(projectId);
            if (!active) return;
            previousRoster = version;
            setHosted(local?.workspaceId === workspaceId && local.projectId === projectId ? local : null);
          }
        } else setHosted(null);
      } catch (reason) {
        if (!active) return;
        const message = messageOf(reason);
        setError(message); setPresence([]); setPresenceState('unavailable');
        if (!isTransportOutage(message)) {
          setWorkspace(null); setBoard(null); setHosted(null); setMembers(null); setAccess(null); previousRoster = '';
        }
      } finally { pending = false; }
    };
    void load();
    const refresh = () => { if (!document.hidden) void load(); };
    const timer = setInterval(refresh, 4_000);
    document.addEventListener('visibilitychange', refresh);
    return () => { active = false; clearInterval(timer); document.removeEventListener('visibilitychange', refresh); };
  }, [workspaceId, projectId, area, refreshToken, localOwner]);

  const openCard = (cardId: string) => onOpenCard?.(cardId);
  const openNode = (nodeId: string) => onOpenWhiteboard?.(nodeId);
  const calendar = isHere(focusCalendar) ? focusCalendar : null;
  const requestId = isHere(focusPlanRequest) ? focusPlanRequest!.requestId : null;
  const scoped = { workspaceId, projectId };
  const status = error ? <p className="inline-error" role="alert">{error}</p> : !workspace ?
    <p className="team-workspace-muted" role="status">Verbindung wird hergestellt…</p> : !selectedProject ?
    <p className="team-workspace-muted">Noch kein Projekt freigegeben. Der Team-Owner kann dir Zugriff geben.</p> : null;

  if (area === 'whiteboard') return <>
    {status}
    {selectedProject && memberId && <TeamSharedWhiteboard {...scoped} memberId={memberId} board={board}
      projectMembers={members} canEdit={selectedProject.canEditDraft} canProposePlan={selectedProject.canProposePlan}
      canAcceptPlan={selectedProject.canAcceptPlan} openNodeId={isHere(focusWhiteboard) ? focusWhiteboard!.nodeId : null}
      registerLeaveGuard={registerLeaveGuard} onOpenCard={openCard} />}
  </>;

  if (area === 'calendar') return <div className="standard-page team-project-calendar">
    {status}
    {selectedProject && <TeamCalendarView {...scoped} canManage={admin && selectedProject.canManageTask}
      focusEvent={calendar?.eventId && calendar.startsAt ? { id: calendar.eventId, startsAt: calendar.startsAt, token: calendar.token } : null}
      members={members} cards={board?.cards.map(({ id, title, completedAt }) => ({ id, title, completedAt })) ?? []}
      boardObservedAt={board?.observedAt ?? null} boardTruncated={board?.truncated ?? false} onOpenCard={openCard} />}
  </div>;

  if (area === 'reviews') return <div className="standard-page team-project-reviews">
    <h2>Teamfreigaben</h2>{status}
    {selectedProject && <>
      {admin && selectedProject.canAcceptPlan && <TeamManagerDecisionOverview {...scoped} onOpenNode={openNode}
        onOpenCard={(id, request) => {
          if (!onOpenCard) return false;
          onOpenCard(id, request); return true;
        }} />}
      <TeamPlanRequestInbox {...scoped} board={board} canDecide={selectedProject.canAcceptPlan} focusRequestId={requestId} onOpenNode={openNode} />
      <TeamPlanBundleInbox {...scoped} board={board} canDecide={selectedProject.canAcceptPlan} focusRequestId={requestId} onOpenNode={openNode} />
      {hosted && <TeamMemberReviewInbox hosted={hosted} board={board} />}
    </>}
  </div>;

  return <div className="team-workspace-page standard-page">
    <div className="team-workspace-content">
      <header className="team-workspace-header">
        <div className="team-heading"><h2>{teamName}</h2>
          {selectedProject && <div className="team-workspace-switches"><span>{selectedProject.name}</span></div>}
        </div>
        <div className="team-workspace-header-actions">
          {cloud && <button type="button" className="text-button team-cloud-logout" disabled={signingOut}
            title="Cloud-Konto auf diesem Gerät abmelden" onClick={() => void signOut()}>
            {signingOut ? 'Abmelden…' : 'Abmelden'}</button>}
          <button type="button" className="text-button team-add-access" title="Einladung einlösen" aria-label="Einladung einlösen"
            onClick={() => setAccess('start')}><KeyRound size={16} /><span>Einladung einlösen</span></button>
          {owner && selectedProject ? <button type="button" className="icon-button" title="Zugriff verwalten" aria-label="Zugriff verwalten"
            onClick={() => setAccess('rights')}><Settings2 size={17} /></button> : null}
          {owner && selectedProject ? <button type="button" className="primary-button" onClick={() => setAccess('invite')}><UserPlus size={16} />Einladen</button> : null}
        </div>
      </header>
      {signOutError && <p className="inline-error" role="alert">{signOutError}</p>}
      {status}
      {workspace && selectedProject && <>
        <nav className="team-work-area-switch" aria-label="Team">
          {teamAreas.map(([item, label, Icon]) => <button key={item} type="button" data-area={item}
            aria-current={workArea === item ? 'page' : undefined} onClick={() => setWorkArea(item)}>
            <Icon aria-hidden="true" size={16} />{label}</button>)}
        </nav>
        {workArea === 'members' && <TeamMemberOverview {...scoped} hosted={hosted} projectMembers={members}
          rosterError={rosterError} currentMemberId={memberId} fallbackMember={workspace.member}
          onRoleChanged={refreshMembers} onRefresh={refreshMembers} presence={presence} presenceState={presenceState}
          canAssignColors={owner} agentAccess={agentAccess} cards={board?.cards ?? []} onOpenCard={openCard} />}
        {workArea === 'manager' && <>
          <TeamManagerSettingsPanel workspaceId={workspaceId} isOwner={owner} localOwner={Boolean(localOwner)} />
          <TeamManagerActivity {...scoped} isOwner={owner} visibleCards={board?.cards.map((card) => card.id) ?? []}
            onOpenCard={openCard} onOpenRun={(cardId, runId) => {
              setManagerRunFocus((current) => ({ cardId, runId, token: (current?.token ?? 0) + 1 }));
              setWorkArea('discussion');
            }} onOpenCalendar={() => onOpenCalendar?.()} onOpenCalendarEvent={(event) => onOpenCalendar?.(event)} />
        </>}
        {memberId && <div hidden={workArea !== 'discussion'}>
          <TeamProjectDiscussion {...scoped} memberId={memberId} canPost={selectedProject.canEditDraft}
            canPropose={selectedProject.canProposePlan} canAskManager={owner} localOwner={Boolean(localOwner)}
            topicCards={board?.cards.map(({ id, title }) => ({ id, title })) ?? []}
            focusTopic={managerRunFocus ?? (focusDiscussion && isHere(focusDiscussion) ?
              { cardId: focusDiscussion.topicCardId, runId: focusDiscussion.runId, token: focusDiscussion.token } : null)}
            active={workArea === 'discussion' && projectId !== chatOverlayProjectId} />
        </div>}
      </>}
      {access && (access === 'start' || owner) ? <TeamAccessDialog key={access} mode={access} teamName={teamName}
        {...(access === 'start' ? { onConnectionChange: (id, project) => {
          setAccess(null); onConnected?.(id, project);
        } } : { workspaceId, projectId: selectedProject?.id, projectName: selectedProject?.name })}
        onDismiss={() => { if (access === 'rights') refreshMembers(); setAccess(null); }} /> : null}
    </div>
  </div>;
}
