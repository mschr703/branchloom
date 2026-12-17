import { requireProjectMember } from '../project-member';
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import type { HostedTeamWorkspace } from '../../main/team-local-service';
import type { CollaborativeTeamBoard, TeamProjectMember } from '../../main/team-remote-client';
import type { TeamRole } from '../../main/team-workspace';
import { TEAM_MEMBER_COLORS, memberColor, type TeamMemberColor } from '../../shared/team-member-color';
import type { TeamPresenceMember } from '../../shared/team-presence';
import { ArrowDown, ArrowUpDown, MessagesSquare, Palette, KeyRound, RefreshCw, Search, Settings2, UserCog, UserPlus, Users, Workflow } from 'lucide-react';
import { TeamPeopleActivity, useTeamPeopleActivity, type PeopleSnapshot } from './TeamPeopleActivity';
import { TeamAccessDialog, TeamEntry } from './TeamAccess';
export { TeamAccessDialog } from './TeamAccess';
import { TeamAccountButton } from './TeamAccountDialog';
import { ManagedTeamProjects } from './ManagedTeamProjects';
import { memberMonogram, ProfileButton, TeamPortrait } from './TeamProfile';
import { TeamAgentSetupPanel, TeamAgentStartControl } from './TeamAgentSetupPanel';
import { TeamMemberReviewInbox } from './TeamMemberReviewInbox';
import { TeamManagerAttention } from './TeamManagerAttention';
import { TeamProjectActivity } from './TeamProjectActivity';
import { TeamSharedWhiteboard } from './TeamSharedWhiteboard';
import { TeamPlanRequestInbox } from './TeamPlanRequestInbox';
import { TeamPlanBundleInbox } from './TeamPlanBundleInbox';
import { TeamChatChannel } from './TeamChatChannel';
import { DeviceTeamManager } from './DeviceTeamManager';
import { TeamManagerSettingsPanel } from './TeamManagerSettingsPanel';
import { TeamManagerActivity } from './TeamManagerActivity';
import { TeamJointResults, TeamShareSwitch } from './TeamJointResults';
import { LocalTeamUsage } from './LocalTeamUsage';
import { ManagerRunOrder } from './TeamRunDependencies';
import { TeamMemberReviewRoutePanel } from './TeamMemberReviewRoutePanel';
import { TeamManagerDecisionOverview } from './TeamManagerDecisionOverview';
import { TeamCalendarView } from './TeamCalendarView';
import './team-workspace-view.css';
import './team-member-color.css';
import './team-hub.css';
import './TeamPeople.css';

const teamAreas = [
  ['members', 'Mitglieder', Users], ['discussion', 'Teamgespräch', MessagesSquare],
  ['manager', 'Manager & Agenten', Workflow],
] as const;
type TeamArea = typeof teamAreas[number][0];

const messageOf = (reason: unknown) => reason instanceof Error ? reason.message : String(reason);
const isTransportOutage = (message: string) => /(?:^|: )Coordinator is unavailable\.$/.test(message);
type RemoteWorkspace = Awaited<ReturnType<Window['studio']['teamWorkspace']>>;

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

export { memberMonogram };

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
  return <details name="member-options" className="team-member-color-control"><summary aria-label={`Teamfarbe von ${member.displayName} ändern`} title={`Teamfarbe von ${member.displayName} ändern`}><Palette size={16} aria-hidden="true" /><span>Teamfarbe</span></summary>
    <label>{member.displayName}: Farbe<select value={next} disabled={busy}
      onChange={(event) => { setNext(event.currentTarget.value as TeamMemberColor); setError(''); mutationId.current = null; }}>
      {TEAM_MEMBER_COLORS.map((color) => <option key={color} value={color}>{colorNames[color]}</option>)}
    </select></label>
    <button type="button" className="secondary-button" disabled={busy || next === current} onClick={() => void save()}>{busy ? 'Speichert…' : 'Farbe speichern'}</button>
    {error ? <p className="inline-error" role="alert">{error} · Mitglieder aktualisieren und erneut versuchen.</p> : null}
  </details>;
}

const roleEffects = {
  viewer: 'Kann Projekte nur lesen.',
  developer: 'Kann Entwürfe bearbeiten und Pläne vorschlagen. Keine Agentenstarts oder Freigaben.',
  editor: 'Kann mitarbeiten und Pläne vorschlagen. Keine Agentenstarts oder Freigaben.',
  admin: 'Darf Karten verwalten, Agenten starten, Pläne freigeben und Ergebnisse teilen.',
};

export function TeamMemberRoleControl({ member, workspaceId, projectScope, onSaved }: {
  member: Pick<HostedMember, 'id' | 'displayName' | 'role' | 'roleRevision'>;
  workspaceId: string;
  projectScope?: { projectId: string; expectedMemberId: string };
  onSaved: () => void;
}) {
  const [nextRole, setNextRole] = useState<Exclude<TeamRole, 'owner'>>(member.role === 'owner' ? 'viewer' : member.role);
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const mutationId = useRef<string | null>(null);
  useLayoutEffect(() => {
    setNextRole(member.role === 'owner' ? 'viewer' : member.role);
    setConfirm(false); setError(''); mutationId.current = null;
  }, [workspaceId, projectScope?.projectId, projectScope?.expectedMemberId, member.id, member.role, member.roleRevision]);
  const changed = nextRole !== member.role;
  const control = useRef<HTMLDetailsElement>(null);
  useLayoutEffect(() => {
    if (!confirm) return;
    const reveal = () => control.current?.scrollIntoView?.({ block: 'nearest' });
    reveal();
    window.addEventListener('resize', reveal);
    return () => window.removeEventListener('resize', reveal);
  }, [confirm]);
  if (member.role === 'owner' || member.id === projectScope?.expectedMemberId) return null;
  async function apply() {
    if (!changed || busy) return;
    if (!confirm) { setConfirm(true); return; }
    setBusy(true); setError('');
    try {
      mutationId.current ??= crypto.randomUUID();
      await window.studio.changeTeamMemberRole({ workspaceId, projectScope, memberId: member.id, role: nextRole,
        expectedRevision: member.roleRevision, mutationId: mutationId.current });
      mutationId.current = null; setConfirm(false);
      if (control.current) control.current.open = false;
      onSaved();
    } catch (reason) { setError(messageOf(reason)); setConfirm(false); }
    finally { setBusy(false); }
  }
  return <details ref={control} name="member-options" className="team-member-role-control"
    onToggle={event => {
      if (event.currentTarget.open) event.currentTarget.scrollIntoView?.({ block: 'nearest' });
      else setConfirm(false);
    }}>
    <summary aria-label={`Rolle von ${member.displayName} ändern`} title={`Rolle von ${member.displayName} ändern`}><UserCog size={16} aria-hidden="true" /><span>Rolle ändern</span></summary>
    <label>Neue Rolle für {member.displayName}<select aria-label={`${member.displayName}: Rolle wählen`} value={nextRole}
      disabled={busy} onChange={(event) => { setNextRole(event.currentTarget.value as Exclude<TeamRole, 'owner'>); setConfirm(false); setError(''); mutationId.current = null; }}>
      {assignableRoles.map((role) => <option key={role} value={role}>{roleNames[role]}</option>)}
    </select></label>
    <p>Die Rolle gilt für das ganze Team. Beim Wechsel entfallen alle zusätzlichen Projektrechte.</p>
    {confirm && <div role="status" className="team-role-preview">
      <strong>{roleNames[member.role]} → {roleNames[nextRole]}</strong>
      <p>{roleEffects[nextRole]} {nextRole !== 'viewer' && 'Nur in Projekten mit Bearbeitungszugang.'}</p>
      {projectScope && member.role === 'viewer' && nextRole !== 'viewer' &&
        <p>Ein Projektcode für „Ansicht“ vergibt nur Leserechte. Diese bleiben beim Rollenwechsel bestehen.
          Für die Mitarbeit ist zusätzlich eine Freigabe zur Bearbeitung dieses Projekts nötig.</p>}
    </div>}
    <button type="button" className="secondary-button" disabled={!changed || busy} onClick={() => void apply()}>
      {busy ? 'Speichert…' : confirm ? 'Rollenänderung bestätigen' : 'Änderung prüfen'}
    </button>
    {error ? <p className="inline-error" role="alert">{error} · Mitglieder aktualisieren und erneut prüfen.</p> : null}
  </details>;
}

export function TeamMemberOverview({ hosted, projectMembers, rosterError, currentMemberId, fallbackMember, onRefresh,
  workspaceId, projectId, onRoleChanged, agentAccess, canAssignColors = false, onOpenCard, ...snapshot }: PeopleSnapshot & {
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
  canAssignColors?: boolean;
  onOpenCard?: (cardId: string) => void;
}) {
  const [sort, setSort] = useState<MemberSort | 'online'>('role');
  const [canManageAgents, setCanManageAgents] = useState(false);
  const [query, setQuery] = useState('');
  const setup = useRef<HTMLDivElement>(null);
  const setupId = useId();
  const activity = useTeamPeopleActivity(snapshot);
  const byId = new Map(projectMembers?.map((row) => [row.id, row]));
  const projectSetup = !hosted && workspaceId && projectId && agentAccess && agentAccess !== 'ask';
  const actor = currentMemberId ? byId.get(currentMemberId) : undefined;
  const remoteOwner = !hosted && !rosterError && !snapshot.boardUnavailable && agentAccess === 'owner' &&
    actor?.role === 'owner' && actor.projectAccess === 'edit' && projectId
    ? { projectId, expectedMemberId: actor.id } : undefined;
  const localOwner = hosted?.members.some((row) => row.id === currentMemberId && !row.revokedAt && row.role === 'owner');
  const directory = hosted ? sortTeamMembers(hosted.members, sort === 'online' ? 'name' : sort, hosted.defaultMemberAccess)
    : projectMembers ? [...projectMembers].sort((a, b) => {
      const rank = sort === 'role' ? roleOrder[a.role] - roleOrder[b.role]
        : sort === 'access' ? Number(b.projectAccess === 'edit') - Number(a.projectAccess === 'edit') : 0;
      return rank || memberCollator.compare(a.displayName, b.displayName) || a.id.localeCompare(b.id);
    }) : null;
  const people = directory?.map((member) => {
    const local = 'extraCapabilities' in member ? member : null;
    const project = byId.get(member.id);
    const localAccess = hosted && local ? memberAccessLabel(local, hosted.defaultMemberAccess) : null;
    // Local owners can see other workspace members. Project activity still needs current project access.
    const hasAccess = projectMembers ? Boolean(project) : localAccess !== 'Kein Projektzugang';
    const live = hasAccess && activity.locations.has(member.id);
    return { member, local, project, localAccess, hasAccess, live };
  });
  if (sort === 'online') people?.sort((a, b) => Number(b.live) - Number(a.live));
  const count = people?.length;
  const onlineCount = people?.filter((row) => row.live).length;
  const needle = query.trim().toLocaleLowerCase('de');
  const matches = people?.filter(({ member }) => member.displayName.toLocaleLowerCase('de').includes(needle));

  function projectAccess(member: TeamProjectMember) {
    if (!workspaceId || !projectId || !onRoleChanged || agentAccess !== 'owner' || !canManageAgents ||
      member.id === currentMemberId || member.projectAccess !== 'edit' || !member.canEditDraft ||
      (member.role !== 'developer' && member.role !== 'editor')) {
      if (remoteOwner && member.projectAccess === 'read' && member.role !== 'viewer' && member.role !== 'owner')
        return 'Nur lesen · Bearbeitungszugang separat freigeben';
      return projectMemberAccess(member);
    }
    return <><span className="team-grant-description">{projectMemberAccess(member, false)}</span>
      <TeamAgentStartControl key={`${workspaceId}:${projectId}:${member.id}:${member.roleRevision}`}
        workspaceId={workspaceId} projectId={projectId} member={member} onSaved={onRoleChanged} />
      {currentMemberId && <TeamShareSwitch workspaceId={workspaceId} projectId={projectId} memberId={currentMemberId}
        member={member} onSaved={onRoleChanged} />}</>;
  }

  return <section className="team-members-overview team-people" aria-label="Mitglieder" data-setup={Boolean(projectSetup)}>
    <div className="team-people-directory">
      <div className="team-section-heading">
        <h3>{count !== undefined ? `${count} ${count === 1 ? 'Mitglied' : 'Mitglieder'}` : 'Mitglieder'}</h3>
        {activity.status === 'live' && onlineCount !== undefined &&
          <span className="team-online-count" data-live={onlineCount > 0}>{onlineCount} online</span>}
        {projectSetup && <button type="button" className="text-button team-people-setup-jump" aria-controls={setupId}
          onClick={() => { setup.current?.focus(); setup.current?.scrollIntoView?.({ block: 'nearest' }); }}>
          Projektstand <ArrowDown size={14} aria-hidden="true" />
        </button>}
        <div className="team-members-controls">
          {people && (people.length > 5 || query) && <label className="team-member-search"><Search size={15} aria-hidden="true" />
            <input type="search" aria-label="Mitglied suchen" placeholder="Mitglied suchen" value={query} onChange={(event) => setQuery(event.target.value)} />
          </label>}
          {people && <label><ArrowUpDown size={14} aria-hidden="true" /><select title="Mitglieder sortieren" aria-label="Mitglieder sortieren" value={sort}
            onChange={(event) => setSort(event.currentTarget.value as typeof sort)}>
            <option value="role">Rolle</option><option value="name">Name</option><option value="access">Projektzugang</option>
            {(activity.status === 'live' || sort === 'online') &&
              <option value="online" disabled={activity.status !== 'live'}>Online zuerst</option>}
          </select></label>}
          {onRefresh && <button type="button" className="icon-button" title="Mitglieder aktualisieren" aria-label="Mitglieder aktualisieren"
            onClick={onRefresh}><RefreshCw size={15} aria-hidden="true" /></button>}
        </div>
      </div>
      {people && activity.status !== 'live' && <p className="team-workspace-muted team-people-connection" role="status">
        {activity.status === 'loading' ? 'Live-Status wird geladen…' : 'Live-Status nicht erreichbar'}
      </p>}
      {matches?.length ? <div className="team-member-columns" aria-hidden="true">
        <span>Name und Rolle</span><span>Aktivität im Projekt</span><span>Projektzugang</span><span />
      </div> : null}
      {matches && !matches.length && <p className="team-workspace-muted" role="status">
        {needle ? 'Kein Mitglied gefunden.' : 'Keine Mitglieder für dieses Projekt sichtbar.'}
      </p>}
      {matches ? <ul className="team-members-list">{matches.map(({ member, local, project, localAccess, hasAccess, live }) => {
        const profile = project ?? member;
        const self = member.id === currentMemberId;
        const scope = workspaceId && projectId && currentMemberId && hasAccess
          ? { workspaceId, projectId, memberId: member.id, expectedMemberId: currentMemberId } : undefined;
        const canColor = hasAccess && (local ? self || localOwner : (self || canAssignColors) && project?.colorRevision !== undefined);
        return <li key={member.id}>
          <span className="team-member-avatar" data-live={live}
            data-color={memberColor(member.id, profile.colorKey)} aria-hidden="true">{memberMonogram(member.displayName)}
            {scope && project?.hasProfilePicture && project.profileRevision !== undefined &&
              <TeamPortrait scope={scope} revision={project.profileRevision} />}
          </span>
          <div className="team-people-name">
            <div className="team-member-identity"><strong title={member.displayName}>{member.displayName}</strong>{self && <small>Du</small>}
              {self && scope && onRoleChanged && <ProfileButton compact scope={scope} onSaved={onRoleChanged} />}
            </div>
            <span className="team-member-role">{roleNames[member.role] ?? member.role}</span>
          </div>
          {hasAccess ? <TeamPeopleActivity member={profile} activity={activity} onOpenCard={onOpenCard} />
            : <span className="team-member-evidence" />}
          <div className="team-member-access">
            {!hasAccess ? 'Kein Projektzugang' : localAccess ?? (project && projectAccess(project))}
          </div>
          <div className="team-member-actions" onKeyDown={(event) => {
            if (event.key !== 'Escape') return;
            const details = event.currentTarget.querySelector<HTMLDetailsElement>('details[open]');
            if (details) { details.open = false; details.querySelector('summary')?.focus(); }
          }}>
            {local && localOwner && workspaceId && onRoleChanged && !self && local.role !== 'owner' &&
              <TeamMemberRoleControl member={local} workspaceId={workspaceId} onSaved={onRoleChanged} />}
            {remoteOwner && workspaceId && onRoleChanged && project && !self && project.role !== 'owner' &&
              <TeamMemberRoleControl key={`${workspaceId}:${remoteOwner.projectId}:${remoteOwner.expectedMemberId}:${project.id}:${project.roleRevision}`}
                member={project} workspaceId={workspaceId} projectScope={remoteOwner} onSaved={onRoleChanged} />}
            {workspaceId && projectId && onRoleChanged && canColor &&
              <TeamMemberColorControl key={`${workspaceId}:${projectId}:${member.id}`} member={profile}
                workspaceId={workspaceId} projectId={projectId} onSaved={onRoleChanged} />}
          </div>
        </li>;
      })}</ul> : rosterError ? <p className="inline-error" role="alert">Mitgliederliste nicht erreichbar: {rosterError}</p>
        : <p className="team-workspace-muted" role="status">{fallbackMember ? 'Mitglieder werden geladen…' : 'Mitgliederliste wird geladen…'}</p>}
      {!hosted && agentAccess === 'ask' &&
        <p className="team-agent-request">Frag den Team-Owner nach der Freigabe, wenn du eigene Agenten auf diesem Gerät starten möchtest.</p>}
    </div>
    {projectSetup && <div ref={setup} id={setupId} tabIndex={-1} className="team-people-setup">
      <TeamAgentSetupPanel key={`${currentMemberId}:${agentAccess}`} workspaceId={workspaceId} projectId={projectId} memberId={currentMemberId || undefined}
        owner={agentAccess === 'owner'} onGrantsAvailable={setCanManageAgents} />
    </div>}
  </section>;
}

type ProjectArea = 'team' | 'calendar' | 'whiteboard' | 'reviews' | 'activity';
interface Props {
  projectId?: string;
  projectName?: string;
  workspaceId?: string;
  expectedMemberId?: string;
  localOwner?: boolean;
  area?: ProjectArea;
  onCreateProject?: () => void;
  onEntryBusyChange?: (busy: boolean) => void;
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
  focusManager?: number;
  chatOverlayProjectId?: string | null;
}

/** The project switcher owns this scope. Never silently substitute another saved team or the first accessible project. */
export function TeamWorkspaceView(props: Props) {
  if (!props.workspaceId) return props.area && props.area !== 'team' ? null :
    <div className="team-workspace-page standard-page">
      <TeamEntry key={props.projectId} projectId={props.projectId} projectName={props.projectName}
        onBusyChange={props.onEntryBusyChange}
        onCreateProject={props.onCreateProject} onConnectionChange={props.onConnected} onSignedOut={props.onSignedOut} />
    </div>;
  return <ProjectCollaboration key={JSON.stringify([props.workspaceId, props.projectId, props.expectedMemberId, props.area])}
    {...props} workspaceId={props.workspaceId} projectId={props.projectId ?? ''} />;
}

function ProjectCollaboration({ workspaceId, projectId, expectedMemberId, localOwner, area = 'team', onConnected, onSignedOut,
  onOpenCard, onOpenWhiteboard, onOpenCalendar, registerLeaveGuard, focusPlanRequest, focusDiscussion,
  focusCalendar, focusWhiteboard, focusManager, chatOverlayProjectId }: Props & { workspaceId: string; projectId: string }) {
  const [access, setAccess] = useState<'start' | 'invite' | 'rights' | null>(null);
  const [workArea, setWorkArea] = useState<TeamArea>('members');
  const [managerEditing, setManagerEditing] = useState(false);
  const allowLeave = () => !managerEditing || window.confirm('Ungespeicherte Team-Absprache verwerfen?');
  useLayoutEffect(() => area === 'team' && managerEditing ? registerLeaveGuard?.(allowLeave) : undefined,
    [area, registerLeaveGuard, managerEditing]);
  const [cloud, setCloud] = useState<{ memberId: string; displayName: string; onDevice?: boolean } | null>(null);
  useEffect(() => {
    if (localOwner || area !== 'team' || !onSignedOut || !window.studio.cloudAccountOrigin) return;
    let active = true;
    void window.studio.cloudAccountOrigin().then(async origin => {
      if (!origin || !active) return;
      const list = await window.studio.teamConnections();
      const saved = list.find(row => row.workspaceId === workspaceId && row.coordinatorUrl === origin + '/cloud');
      if (!active || !saved || (expectedMemberId && saved.memberId !== expectedMemberId)) return;
      const profile = { memberId: saved.memberId, displayName: saved.displayName };
      setCloud(profile);
      if (saved.role === 'owner' && window.studio.supportsDeviceManager?.()) {
        const manager = await window.studio.teamManagerSettings(workspaceId, saved.memberId);
        if (active && manager.workspaceId === workspaceId && manager.repliesSupported === false)
          setCloud({ ...profile, onDevice: true });
      }
    }).catch(() => undefined);
    return () => { active = false; };
  }, [workspaceId, expectedMemberId, localOwner, area, Boolean(onSignedOut)]);

  const [workspace, setWorkspace] = useState<RemoteWorkspace | null>(null);
  const [hosted, setHosted] = useState<HostedTeamWorkspace | null>(null);
  const [board, setBoard] = useState<CollaborativeTeamBoard | null>(null);
  const [members, setMembers] = useState<TeamProjectMember[] | null>(null);
  const [presence, setPresence] = useState<TeamPresenceMember[]>([]);
  const [presenceState, setPresenceState] = useState<'loading' | 'live' | 'unavailable'>('loading');
  const [readStartedAt, setReadStartedAt] = useState<number>();
  const viewer = useRef<RemoteWorkspace['member'] | null>(null);
  const [error, setError] = useState('');
  const [rosterError, setRosterError] = useState('');
  const [refreshToken, setRefreshToken] = useState(0);
  const refreshMembers = () => setRefreshToken((value) => value + 1);
  const membersVisible = area === 'team' && workArea === 'members';
  const readPresence = useRef(membersVisible);
  useLayoutEffect(() => {
    if (readPresence.current === membersVisible) return;
    readPresence.current = membersVisible;
    setPresence([]); setPresenceState('loading');
    // Keep the roster timer running across tabs. On return, renew the snapshot
    // together because board reports and presence leases share one read start.
    if (membersVisible) setRefreshToken(value => value + 1);
  }, [membersVisible]);
  const [managerRunFocus, setManagerRunFocus] = useState<{ cardId: string; runId: string; token: number } | null>(null);
  const selectedProject = workspace?.projects.find((item) => item.id === projectId);
  const archived = selectedProject?.archived === true;
  const owner = workspace?.member.role === 'owner';
  const admin = owner || workspace?.member.role === 'admin';
  const teamName = workspace?.workspaceName ?? hosted?.name ?? 'Team';
  const memberId = workspace?.member.id ?? '';
  const currentMember = members?.find((item) => item.id === memberId);
  const managerOffline = Boolean(error || rosterError);
  const ownerPermission = currentMember?.role === 'owner' && currentMember.projectAccess === 'edit'
    && currentMember.canManageTask && currentMember.canStartAgent;
  const deviceManager = owner && !localOwner && cloud?.onDevice && cloud.memberId === memberId
    && selectedProject?.canAcceptPlan && selectedProject.canManageTask && selectedProject.canStartAgent
    && (ownerPermission || (managerEditing && !currentMember && isTransportOutage(rosterError)))
    && typeof window.studio.deviceManagerSettings === 'function';
  const agentAccess = localOwner || error || !currentMember || !selectedProject || archived ? undefined
    : owner && currentMember.role === 'owner' ? 'owner'
    : selectedProject.canStartAgent && currentMember.canStartAgent && currentMember.projectAccess === 'edit' ? 'start'
    : currentMember.role === 'developer' || currentMember.role === 'editor' ? 'ask' : undefined;
  const isHere = (target: {workspaceId: string; projectId: string} | null | undefined) =>
    target?.workspaceId === workspaceId && target.projectId === projectId;

  useEffect(() => {
    if (focusManager && area === 'team' && allowLeave()) setWorkArea('manager');
  }, [focusManager]);

  useEffect(() => {
    if (isHere(focusDiscussion) && allowLeave()) { setManagerRunFocus(null); setWorkArea('discussion'); }
  }, [focusDiscussion?.token]);

  useEffect(() => {
    let active = true;
    let pending = false;
    let previousRoster = '';
    const closeManagement = () => setAccess(value => value === 'start' ? value : null);
    const load = async () => {
      if (!active || pending) return;
      pending = true;
      try {
        const next = await window.studio.teamWorkspace(workspaceId);
        if (!active) return;
        requireProjectMember(next.member, workspaceId, expectedMemberId);
        if (viewer.current && (viewer.current.id !== next.member.id || viewer.current.role !== next.member.role)) {
          setBoard(null); setMembers(null); setHosted(null); setAccess(null); setRosterError('');
          setManagerRunFocus(null); setWorkArea('members');
          setPresence([]); setPresenceState('loading'); previousRoster = '';
        }
        viewer.current = next.member;
        if (next.projects.some(item => item.id === projectId && item.archived)) closeManagement();
        if (!next.projects.some((item) => item.id === projectId)) {
          setWorkspace(next); setBoard(null); setMembers(null); setPresence([]); setHosted(null); closeManagement();
          setPresenceState('loading'); previousRoster = '';
          setError(projectId ? 'Dieses Projekt ist nicht mehr für dich freigegeben.' : '');
          return;
        }
        setWorkspace(next);
        const startedAt = Date.now();
        const includePresence = readPresence.current;
        const readScope = { workspaceId, projectId, expectedMemberId: next.member.id };
        const [boardResult, roster, locations] = await Promise.allSettled([
          window.studio.teamBoard(readScope), window.studio.teamProjectMembers(readScope),
          includePresence ? window.studio.teamProjectPresence(readScope) : Promise.resolve([]),
        ]);
        if (!active) return;
        if (boardResult.status === 'rejected') throw boardResult.reason;
        setBoard(boardResult.value); setError('');
        setReadStartedAt(startedAt);
        if (includePresence && readPresence.current) {
          setPresence(locations.status === 'fulfilled' ? locations.value : []);
          setPresenceState(locations.status === 'fulfilled' ? 'live' : 'unavailable');
        }
        if (roster.status === 'rejected') {
          setMembers(null); setHosted(null); setRosterError(messageOf(roster.reason)); previousRoster = '';
          return;
        }
        setMembers(roster.value); setRosterError('');
        // Only a successful authenticated read may refresh local owner-only grants.
        if (localOwner && next.member.role === 'owner' && (area === 'team' || area === 'reviews')) {
          const version = JSON.stringify(roster.value.map((row) =>
            [row.id, row.roleRevision, row.profileRevision, row.projectAccess, row.canManageTask, row.canStartAgent, row.canEditDraft]));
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
          setWorkspace(null); setBoard(null); setHosted(null); setMembers(null); closeManagement(); previousRoster = '';
        }
      } finally { pending = false; }
    };
    void load();
    const refresh = () => { if (!document.hidden) void load(); };
    const timer = setInterval(refresh, 4_000);
    document.addEventListener('visibilitychange', refresh);
    return () => { active = false; clearInterval(timer); document.removeEventListener('visibilitychange', refresh); };
  }, [workspaceId, projectId, expectedMemberId, area, refreshToken, localOwner]);

  const openCard = (cardId: string) => onOpenCard?.(cardId);
  const openNode = (nodeId: string) => onOpenWhiteboard?.(nodeId);
  const calendar = isHere(focusCalendar) ? focusCalendar : null;
  const requestId = isHere(focusPlanRequest) ? focusPlanRequest!.requestId : null;
  const scoped = { workspaceId, projectId };
  const status = error ? <p className="inline-error" role="alert">{error}</p> : !workspace ?
    <p className="team-workspace-muted" role="status">Verbindung wird hergestellt…</p> : !selectedProject ?
    <p className="team-workspace-muted">Noch kein Projekt freigegeben. Der Team-Owner kann dir Zugriff geben.</p> : null;

  if (area === 'activity') return <>
    {status}
    {selectedProject && memberId && board && <TeamProjectActivity key={memberId} {...scoped}
      memberId={memberId} board={board} boardReadAt={readStartedAt} offline={Boolean(error)}
      onOpenCard={openCard} onReload={refreshMembers} canStartAgent={selectedProject.canStartAgent}
      results={!managerOffline && board.cards.some(c => c.coordination) && <TeamJointResults {...scoped}
        board={board} memberId={memberId} members={members} onCard={openCard} />}
      attention={overview => <TeamManagerAttention {...scoped} memberId={memberId} members={members} board={board}
        roleRevision={members?.find(member => member.id === memberId)?.roleRevision} canManage={!!admin && selectedProject.canAcceptPlan}
        offline={Boolean(error)} overview={overview} onOpenCard={openCard} />} />}
    {!status && !board && <p className="team-workspace-muted" role="status">Verlauf wird geladen …</p>}
  </>;
  if (area === 'whiteboard') return <>
    {status}
    {selectedProject && memberId && <TeamSharedWhiteboard key={memberId} {...scoped} memberId={memberId} board={board}
      projectMembers={members} canEdit={selectedProject.canEditDraft} canProposePlan={selectedProject.canProposePlan}
      canAcceptPlan={selectedProject.canAcceptPlan} openNodeId={isHere(focusWhiteboard) ? focusWhiteboard!.nodeId : null}
      registerLeaveGuard={registerLeaveGuard} onOpenCard={openCard} />}
  </>;

  if (area === 'calendar') return <div className="standard-page team-project-calendar">
    {status}
    {selectedProject && <TeamCalendarView key={memberId} currentMemberId={memberId} {...scoped} canManage={admin && selectedProject.canManageTask}
      registerLeaveGuard={registerLeaveGuard}
      focusEvent={calendar?.eventId && calendar.startsAt ? { id: calendar.eventId, startsAt: calendar.startsAt, token: calendar.token } : null}
      members={members} cards={board?.cards.map(({ id, title, completedAt }) => ({ id, title, completedAt })) ?? []}
      boardObservedAt={board?.observedAt ?? null} boardTruncated={board?.truncated ?? false} onOpenCard={openCard} />}
  </div>;

  if (area === 'reviews') return <div key={memberId} className="standard-page team-project-reviews">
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
    <div key={memberId} className="team-workspace-content">
      <header className="team-workspace-header">
        <div className="team-heading"><h2>{teamName}</h2>
          {selectedProject && <div className="team-workspace-switches"><span>{selectedProject.name}{archived && ' · Archiviert · Nur lesen'}</span></div>}
        </div>
        <div className="team-workspace-header-actions">
          {cloud && onSignedOut && (!memberId || memberId === cloud.memberId) && <TeamAccountButton workspaceId={workspaceId}
            profileScope={selectedProject && !archived && memberId ? { workspaceId, projectId, memberId, expectedMemberId: memberId } : undefined}
            onProfileSaved={refreshMembers} displayName={cloud.displayName} onSignedOut={onSignedOut} onReconnected={onConnected} />}
          <button type="button" className="text-button team-add-access" title="Einladung einlösen" aria-label="Einladung einlösen"
            onClick={() => setAccess('start')}><KeyRound size={16} /><span>Einladung einlösen</span></button>
          {owner && selectedProject && !archived ? <button type="button" className="text-button team-manage-access" title="Zugriff verwalten" aria-label="Zugriff verwalten"
            onClick={() => setAccess('rights')}><Settings2 size={16} aria-hidden="true" /><span>Zugriff</span></button> : null}
          {owner && selectedProject && !archived ? <button type="button" className="primary-button" onClick={() => setAccess('invite')}><UserPlus size={16} />Einladen</button> : null}
        </div>
      </header>
      {status}
      {workspace && selectedProject && <>
        <nav className="team-work-area-switch" aria-label="Team">
          {teamAreas.map(([item, label, Icon]) => <button key={item} type="button" data-area={item}
            aria-current={workArea === item ? 'page' : undefined} onClick={() => { if (item !== workArea && allowLeave()) setWorkArea(item); }}>
            <Icon aria-hidden="true" size={16} />{label}</button>)}
        </nav>
        {owner && !localOwner && (currentMember?.role === 'owner' && (archived || currentMember.projectAccess === 'edit') ||
          !currentMember && Boolean(rosterError)) &&
          <ManagedTeamProjects {...scoped} expectedMemberId={memberId} visible={membersVisible}
            offline={managerOffline} onChanged={refreshMembers} />}
        {workArea === 'members' && <TeamMemberOverview {...scoped} hosted={hosted} projectMembers={members}
          rosterError={rosterError} currentMemberId={memberId} fallbackMember={workspace.member}
          onRoleChanged={archived ? undefined : refreshMembers} onRefresh={refreshMembers} presence={presence} presenceState={presenceState}
          canAssignColors={owner && !archived} agentAccess={agentAccess} cards={board?.cards} recentMemberRuns={board?.recentMemberRuns}
          observedAt={board?.observedAt} readStartedAt={readStartedAt} boardUnavailable={Boolean(error)} onOpenCard={onOpenCard} />}
        {workArea === 'manager' && <>
          {board && memberId && !managerOffline && !archived && <TeamJointResults key={memberId} {...scoped} memberId={memberId}
            board={board} members={members} onCard={managerEditing ? undefined : onOpenCard} />}
          {archived ? <p className="team-workspace-muted">Öffne ein aktives Projekt, um den Team-Manager einzurichten.</p> : deviceManager ? board && (!managerOffline || managerEditing)
            ? <DeviceTeamManager key={memberId} {...scoped} memberId={memberId} board={board} onOpenCard={onOpenCard}
              offline={managerOffline} onEditing={setManagerEditing} />
            : <p className="team-workspace-muted" role="status">Für den Manager wird der aktuelle Teamzugriff benötigt.</p>
            : <TeamManagerSettingsPanel workspaceId={workspaceId} expectedMemberId={memberId} isOwner={owner} localOwner={Boolean(localOwner)} />}
          {board && !archived && <ManagerRunOrder key={selectedProject.id} cards={board.cards} offline={managerOffline}
            onOpenCard={!managerEditing && !managerOffline ? onOpenCard : undefined} />}
          {owner && memberId && !localOwner && !archived && typeof window.studio.teamMemberReviewRoute === 'function' &&
            <TeamMemberReviewRoutePanel key={memberId} {...scoped} memberId={memberId} offline={managerOffline} />}
          {board && memberId && !localOwner && !managerOffline && currentMember?.canStartAgent && selectedProject.canStartAgent &&
            typeof window.studio.localTeamUsage === 'function' && <LocalTeamUsage key={memberId} {...scoped}
              expectedMemberId={memberId} cardTitles={new Map(board.cards.map(item => [item.id, item.title]))}
              refreshKey={board.recentMemberRuns?.map(row => row.runId + row.state).join('|')} />}
          <TeamManagerActivity {...scoped} expectedMemberId={memberId} isOwner={owner && !archived} coordinationCards={board?.cards} visibleCards={board?.cards.map((card) => card.id) ?? []}
            onOpenCard={openCard} onOpenRun={(cardId, runId) => {
              if (!allowLeave()) return;
              setManagerRunFocus((current) => ({ cardId, runId, token: (current?.token ?? 0) + 1 }));
              setWorkArea('discussion');
            }} onOpenCalendar={() => onOpenCalendar?.()} onOpenCalendarEvent={(event) => onOpenCalendar?.(event)} />
        </>}
        {memberId && <div hidden={workArea !== 'discussion'}>
          <TeamChatChannel {...scoped} memberId={memberId} canPost={selectedProject.canEditDraft}
            canPropose={selectedProject.canProposePlan} canAskManager={owner && !archived} localOwner={Boolean(localOwner)}
            deviceMode={deviceManager && !managerOffline ? 'inline' : undefined}
            onDeviceManager={() => setWorkArea('manager')} onOpenCard={onOpenCard} onRecheck={refreshMembers}
            topicCards={board?.cards.map(({ id, title }) => ({ id, title })) ?? []}
            focusTopic={managerRunFocus ?? (focusDiscussion && isHere(focusDiscussion) ?
              { cardId: focusDiscussion.topicCardId, runId: focusDiscussion.runId, token: focusDiscussion.token } : null)}
            active={workArea === 'discussion' && projectId !== chatOverlayProjectId} />
        </div>}
      </>}
      {access && access !== 'start' && owner && selectedProject && !archived ? <TeamAccessDialog key={access} mode={access} teamName={teamName}
        workspaceId={workspaceId} projectId={selectedProject.id} projectName={selectedProject.name}
        onDismiss={() => { if (access === 'rights') refreshMembers(); setAccess(null); }} /> : null}
    </div>
    {/* A denied poll clears the member view but must not interrupt a new sign-in. */}
    {access === 'start' && <TeamAccessDialog mode="start" teamName={teamName} onSignedOut={onSignedOut}
      onConnectionChange={(id, project) => { setAccess(null); onConnected?.(id, project); }}
      onDismiss={() => setAccess(null)} />}
  </div>;
}
