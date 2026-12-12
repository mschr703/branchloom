import { useEffect, useRef, useState } from 'react';
import type { SavedTeamConnection } from '../../main/team-connection-store';
import type { HostedTeamWorkspace } from '../../main/team-local-service';
import type { CollaborativeTeamBoard, TeamProjectMember } from '../../main/team-remote-client';
import type { TeamRole } from '../../main/team-workspace';
import { TEAM_MEMBER_COLORS, memberColor, type TeamMemberColor } from '../../shared/team-member-color';
import type { TeamPresenceMember } from '../../shared/team-presence';
import { memberRunReportLabel } from '../member-run-freshness';
import { viewName } from './WorkspaceNavigation';
import { TeamCardDraftEditor } from './TeamCardDraftEditor';
import { TeamCardPriorityControl } from './TeamCardPriorityControl';
import { TeamCardTitleControl } from './TeamCardTitleControl';
import { TeamCardPlanningRequests } from './TeamCardPlanningRequests';
import { TeamCardColumnControl } from './TeamCardColumnControl';
import { TeamCardAssigneeControl } from './TeamCardAssigneeControl';
import { TeamCardAssigneeIdentity } from './TeamCardAssigneeIdentity';
import { TeamWorkspaceSettings } from './TeamWorkspaceSettings';
import { TeamPresenceReporter } from './TeamPresenceReporter';
import { TeamMemberReviewInbox } from './TeamMemberReviewInbox';
import { TeamSharedWhiteboard } from './TeamSharedWhiteboard';
import { TeamCardPlanLinks } from './TeamCardPlanLinks';
import { TeamCardCreateControl } from './TeamCardCreateControl';
import { TeamPlanRequestInbox } from './TeamPlanRequestInbox';
import { TeamPlanBundleInbox } from './TeamPlanBundleInbox';
import { TeamProjectDiscussion } from './TeamProjectDiscussion';
import { TeamManagerSettingsPanel } from './TeamManagerSettingsPanel';
import { TeamManagerActivity } from './TeamManagerActivity';
import { TeamManagerDecisionOverview } from './TeamManagerDecisionOverview';
import { TeamCalendarView } from './TeamCalendarView';
import './team-workspace-view.css';
import './team-member-color.css';

const messageOf = (reason: unknown) => reason instanceof Error ? reason.message : String(reason);
const isTransportOutage = (message: string) => /(?:^|: )Coordinator is unavailable\.$/.test(message);
type RemoteWorkspace = { member: { displayName: string; role: string }; projects: Array<{ id: string; name: string; canEditDraft: boolean; canManageTask: boolean; canProposePlan: boolean; canAcceptPlan: boolean }> };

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

function projectMemberAccess(member: TeamProjectMember): string {
  if (member.canManageTask && member.canStartAgent) return 'Aufgaben & Agenten';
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
  useEffect(() => { setNext(current); setError(''); mutationId.current = null; },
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
  return <details className="team-member-color-control"><summary>Teamfarbe</summary>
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
  const changedAt = projectMember?.lastCardChangeAt ?? member.lastCardChangeAt;
  const changedCard = projectMember?.lastCardChangeCard === undefined
    ? member.lastCardChangeCard : projectMember.lastCardChangeCard;
  const editText = projectMember?.lastCardChangeAt === undefined && member.lastCardChangeAt === undefined
    ? <span>Kartenänderungen nicht verfügbar</span>
    : changedAt && Number.isFinite(Date.parse(changedAt))
    ? <><time dateTime={changedAt}>Letzte Kartenänderung: {new Date(changedAt).toLocaleString('de-DE')}</time>
      {changedCard ? <> · {onOpenCard ? <button type="button"
        className="text-button team-member-card-link team-member-last-change-link"
        onClick={() => onOpenCard(changedCard.id)} aria-label={`Zuletzt geänderte Karte ${changedCard.title} öffnen`}>
        {changedCard.title}</button> : changedCard.title}</> : null}</>
    : <span>Keine belegte Kartenänderung</span>;
  return <span className="team-member-evidence"><small>{presenceText}{openedCard ? <> · {onOpenCard ?
    <button type="button" className="text-button team-member-card-link" onClick={() => onOpenCard(openedCard.id)}
      aria-label={`${openedCard.title} öffnen`}>{openedCard.title}</button> : openedCard.title}</> : unloadedCardId ? <> · {onOpenCard ?
        <button type="button" className="text-button team-member-card-link" onClick={() => onOpenCard(unloadedCardId)}
          aria-label="Geöffnete Karte laden">Karte laden</button> : 'Karte geöffnet'}</> : null}</small>
    <small>{editText}</small></span>;
}

export function TeamMemberRoleControl({ member, workspaceId, onSaved }: {
  member: HostedMember; workspaceId: string; onSaved: () => void;
}) {
  const [nextRole, setNextRole] = useState<Exclude<TeamRole, 'owner'>>(member.role === 'owner' ? 'viewer' : member.role);
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const mutationId = useRef<string | null>(null);
  useEffect(() => {
    setNextRole(member.role === 'owner' ? 'viewer' : member.role);
    setConfirm(false); setError(''); mutationId.current = null;
  }, [member.role, member.roleRevision]);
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
  return <details className="team-member-role-control"><summary>Rolle ändern</summary>
    <label>Neue Rolle<select aria-label={`${member.displayName}: Rolle wählen`} value={nextRole}
      disabled={busy} onChange={(event) => { setNextRole(event.currentTarget.value as Exclude<TeamRole, 'owner'>); setConfirm(false); setError(''); mutationId.current = null; }}>
      {assignableRoles.map((role) => <option key={role} value={role}>{roleNames[role]}</option>)}
    </select></label>
    <p>Zusätzliche Projektrechte dieses Mitglieds werden bei einer Rollenänderung entfernt.</p>
    <button type="button" className="secondary-button" disabled={!changed || busy} onClick={() => void apply()}>
      {busy ? 'Speichert…' : confirm ? 'Rollenänderung bestätigen' : 'Änderung prüfen'}
    </button>
    {error ? <p className="inline-error" role="alert">{error} · Mitglieder aktualisieren und erneut prüfen.</p> : null}
  </details>;
}

export function TeamMemberOverview({ hosted, projectMembers, rosterError, currentMemberId, fallbackMember, onRefresh, workspaceId, projectId, onRoleChanged,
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
  presence?: TeamPresenceMember[];
  presenceState?: 'loading' | 'live' | 'unavailable';
  canAssignColors?: boolean;
  cards?: CollaborativeTeamBoard['cards'];
  onOpenCard?: (cardId: string) => void;
}) {
  const [sort, setSort] = useState<MemberSort>('role');
  const members = hosted ? sortTeamMembers(hosted.members, sort, hosted.defaultMemberAccess) : [];
  const visibleProjectMembers = projectMembers ? [...projectMembers].sort((a, b) => {
    const rank = sort === 'role' ? roleOrder[a.role] - roleOrder[b.role]
      : sort === 'access' ? (a.projectAccess === 'edit' ? 0 : 1) - (b.projectAccess === 'edit' ? 0 : 1) : 0;
    return rank || memberCollator.compare(a.displayName, b.displayName) || a.id.localeCompare(b.id);
  }) : null;
  return <section className="team-members-overview" aria-label="Mitglieder">
    <div className="team-section-heading"><div><h3>Mitglieder</h3><p>{hosted ? `${members.length} im Workspace · Rechte für dieses Projekt` : visibleProjectMembers ? `${visibleProjectMembers.length} mit Projektzugang` : 'Projektmitglieder werden geladen'}</p></div>
      {hosted || visibleProjectMembers ? <div className="team-members-controls"><label>Sortieren<select aria-label="Mitglieder sortieren" value={sort} onChange={(event) => setSort(event.currentTarget.value as MemberSort)}><option value="role">Rolle</option><option value="name">Name</option><option value="access">Projektzugang</option></select></label>{onRefresh ? <button type="button" className="text-button" onClick={onRefresh}>Aktualisieren</button> : null}</div> : null}</div>
    {hosted ? <ul className="team-members-list">{members.map((member) => {
      const projectMember = projectMembers?.find((item) => item.id === member.id);
      const hasProjectAccess = projectMembers ? Boolean(projectMember) : memberAccessLabel(member, hosted.defaultMemberAccess) !== 'Kein Projektzugang';
      return <li key={member.id}><span className="team-member-avatar" data-color={memberColor(member.id, member.colorKey)} aria-hidden="true">{memberMonogram(member.displayName)}</span><div className="team-member-identity"><strong>{member.displayName}</strong>{member.id === currentMemberId ? <small>Du</small> : null}
        {memberEvidence(member, projectMember, presence, presenceState, hasProjectAccess, cards, onOpenCard)}</div><span className="team-member-role">{roleNames[member.role] ?? member.role}{workspaceId && onRoleChanged && currentMemberId && member.id !== currentMemberId && member.role !== 'owner' ? <TeamMemberRoleControl member={member} workspaceId={workspaceId} onSaved={onRoleChanged} /> : null}
        {workspaceId && projectId && onRoleChanged && currentMemberId && hasProjectAccess && (member.id === currentMemberId || hosted.members.some((item) => item.id === currentMemberId && item.role === 'owner')) ?
          <TeamMemberColorControl member={member} workspaceId={workspaceId} projectId={projectId} onSaved={onRoleChanged} /> : null}</span><span className="team-member-access">{memberAccessLabel(member, hosted.defaultMemberAccess)}</span></li>;
    })}</ul> : visibleProjectMembers ? <ul className="team-members-list">{visibleProjectMembers.map((member) => <li key={member.id}>
      <span className="team-member-avatar" data-color={memberColor(member.id, member.colorKey)} aria-hidden="true">{memberMonogram(member.displayName)}</span>
      <div className="team-member-identity"><strong>{member.displayName}</strong>{member.id === currentMemberId ? <small>Du</small> : null}
        {memberEvidence(member, member, presence, presenceState, true, cards, onOpenCard)}</div>
      <span className="team-member-role">{roleNames[member.role] ?? member.role}
        {workspaceId && projectId && onRoleChanged && (canAssignColors || member.id === currentMemberId) && member.colorRevision !== undefined ?
          <TeamMemberColorControl key={`${workspaceId}:${projectId}:${member.id}`} member={member} workspaceId={workspaceId} projectId={projectId} onSaved={onRoleChanged} /> : null}</span>
      <span className="team-member-access">{projectMemberAccess(member)}</span>
    </li>)}</ul> : rosterError ? <p className="inline-error" role="alert">Mitgliederliste nicht erreichbar: {rosterError}</p>
      : fallbackMember ? <p className="team-workspace-muted">Mitglieder werden geladen…</p> : <p className="team-workspace-muted">Mitglieder werden geladen…</p>}
  </section>;
}

export function TeamWorkspaceCardRow({ card, observedAt, members, selected, onSelect }: {
  card: CollaborativeTeamBoard['cards'][number]; members: TeamProjectMember[] | null;
  observedAt: string; selected: boolean; onSelect: () => void;
}) {
  return <button type="button" className={selected ? 'team-workspace-card selected' : 'team-workspace-card'}
    onClick={onSelect} aria-pressed={selected}><span className="team-workspace-card-main"><strong>{card.title}</strong>
      <TeamCardAssigneeIdentity memberId={card.assigneeMemberId} members={members} /></span>
    <small>{card.memberRun ? `${card.memberRun.actorName} · ${memberRunReportLabel(card.memberRun.state, card.memberRun.updatedAt, observedAt, card.memberRun.stopRequestedAt)}` : card.runningSince ? 'Hostlauf gemeldet'
      : card.priority === 'none' ? 'Ohne Priorität' : card.priority}</small>
  </button>;
}

export function TeamWorkspaceView({ projectId, onOpenBoard, onSelectedProject, focusPlanRequest, focusDiscussion, focusCalendar, focusWhiteboard, chatOverlayProjectId }: { projectId?: string; onOpenBoard?: (target: { workspaceId: string; projectId: string; projectName: string }) => void; onSelectedProject?: (projectId: string | null) => void; focusPlanRequest?: { workspaceId: string; projectId: string; requestId: string } | null; focusDiscussion?: { workspaceId: string; projectId: string; topicCardId: string | null; runId?: string; token: number } | null; focusCalendar?: { workspaceId: string; projectId: string; eventId?: string; startsAt?: string; token: number } | null; focusWhiteboard?: { workspaceId: string; projectId: string; nodeId: string; token: number } | null; chatOverlayProjectId?: string | null }) {
  const settingsRef = useRef<HTMLDetailsElement>(null);
  const managerRef = useRef<HTMLDivElement>(null);
  const discussionRef = useRef<HTMLDivElement>(null);
  const lastCalendarScrollToken = useRef<number | null>(null);
  const [refreshToken, setRefreshToken] = useState(0);
  const [connections, setConnections] = useState<SavedTeamConnection[]>([]);
  const [workspaceId, setWorkspaceId] = useState('');
  const [loadedWorkspace, setWorkspace] = useState<RemoteWorkspace | null>(null);
  const [workspaceScope, setWorkspaceScope] = useState<string | null>(null);
  const [hosted, setHosted] = useState<HostedTeamWorkspace | null>(null);
  const [projectMembers, setProjectMembers] = useState<TeamProjectMember[] | null>(null);
  const [rosterError, setRosterError] = useState('');
  const [rosterScope, setRosterScope] = useState<string | null>(null);
  const [remoteProjectId, setRemoteProjectId] = useState('');
  const [loadedBoard, setBoard] = useState<CollaborativeTeamBoard | null>(null);
  const [boardScope, setBoardScope] = useState<string | null>(null);
  const boardReadGeneration = useRef(0);
  const focusedCardId = useRef<string | null>(null);
  const pendingFocusedCardId = useRef<string | null>(null);
  const [focusNotice, setFocusNotice] = useState('');
  const [cardId, setCardId] = useState('');
  const [error, setError] = useState('');
  const [actionNotice, setActionNotice] = useState('');
  const [presence, setPresence] = useState<TeamPresenceMember[]>([]);
  const [presenceState, setPresenceState] = useState<'loading' | 'live' | 'unavailable'>('loading');
  const [presenceScope, setPresenceScope] = useState<string | null>(null);
  const [workArea, setWorkArea] = useState<'cards' | 'whiteboard' | 'discussion' | 'calendar'>('cards');
  const [focusNodeId, setFocusNodeId] = useState<string | null>(null);
  const [managerRunFocus, setManagerRunFocus] = useState<{ workspaceId: string; projectId: string;
    cardId: string; runId: string; token: number } | null>(null);
  const [managerCalendarFocus, setManagerCalendarFocus] = useState<{ workspaceId: string; projectId: string;
    eventId: string | null; startsAt: string | null; token: string } | null>(null);
  const managerCalendarToken = useRef(0);
  const [planningReviewFocus, setPlanningReviewFocus] = useState<{ cardId: string; requestId: string;
    token: number } | null>(null);
  const workspace = workspaceScope === workspaceId ? loadedWorkspace : null;

  useEffect(() => { setPlanningReviewFocus(null); setManagerCalendarFocus(null); }, [workspaceId, remoteProjectId]);
  useEffect(() => { focusedCardId.current = null; pendingFocusedCardId.current = null; setFocusNotice(''); }, [workspaceId, remoteProjectId]);
  useEffect(() => { if (managerRunFocus && workArea === 'discussion')
    discussionRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'start' }); }, [managerRunFocus]);
  useEffect(() => { if (managerCalendarFocus && workArea === 'calendar' &&
    managerCalendarFocus.workspaceId === workspaceId && managerCalendarFocus.projectId === remoteProjectId)
    document.querySelector<HTMLElement>('[aria-label="Teamkalender"]')?.scrollIntoView?.({ block: 'start', behavior: 'smooth' });
  }, [managerCalendarFocus]);

  useEffect(() => {
    onSelectedProject?.(workspace?.projects.some((item) => item.id === remoteProjectId) ? remoteProjectId : null);
  }, [workspace, remoteProjectId, onSelectedProject]);
  useEffect(() => () => onSelectedProject?.(null), [onSelectedProject]);

  useEffect(() => {
    if (!focusDiscussion) return;
    setManagerRunFocus(null);
    setWorkspaceId(focusDiscussion.workspaceId);
    setRemoteProjectId(focusDiscussion.projectId);
    setWorkArea('discussion');
  }, [focusDiscussion?.token]);
  useEffect(() => {
    if (!focusCalendar) return;
    setManagerCalendarFocus(null);
    setWorkspaceId(focusCalendar.workspaceId);
    setRemoteProjectId(focusCalendar.projectId);
    setWorkArea('calendar');
  }, [focusCalendar?.token]);
  useEffect(() => {
    if (!focusWhiteboard) return;
    setWorkspaceId(focusWhiteboard.workspaceId);
    setRemoteProjectId(focusWhiteboard.projectId);
    setFocusNodeId(focusWhiteboard.nodeId);
    setWorkArea('whiteboard');
  }, [focusWhiteboard?.token]);
  useEffect(() => {
    if (!focusCalendar || workArea !== 'calendar' ||
      workspaceId !== focusCalendar.workspaceId || remoteProjectId !== focusCalendar.projectId ||
      !workspace?.projects.some((item) => item.id === focusCalendar.projectId) ||
      lastCalendarScrollToken.current === focusCalendar.token) return;
    const section = document.querySelector<HTMLElement>('[aria-label="Teamkalender"]');
    if (!section) return;
    lastCalendarScrollToken.current = focusCalendar.token;
    section.scrollIntoView?.({ block: 'start', behavior: 'smooth' });
  }, [focusCalendar?.token, workArea, workspaceId, remoteProjectId, workspace]);

  useEffect(() => {
    let active = true;
    void window.studio.teamConnections().then((items) => {
      if (!active) return;
      setConnections(items);
      setWorkspaceId((current) => focusPlanRequest && items.some((item) => item.workspaceId === focusPlanRequest.workspaceId) ? focusPlanRequest.workspaceId
        : items.some((item) => item.workspaceId === current) ? current : items[0]?.workspaceId ?? '');
    }).catch((reason: unknown) => { if (active) setError(messageOf(reason)); });
    return () => { active = false; };
  }, [refreshToken]);

  useEffect(() => {
    if (!workspaceId) { setWorkspace(null); setWorkspaceScope(null); setRemoteProjectId(''); return; }
    let active = true;
    setError(''); setActionNotice(''); setWorkspace(null); setWorkspaceScope(null); setBoard(null); setCardId('');
    const load = () => { void window.studio.teamWorkspace(workspaceId).then((next) => {
      if (!active) return;
      setWorkspace(next); setWorkspaceScope(workspaceId);
      setRemoteProjectId((current) => next.projects.some((item) => item.id === current) ? current
        : next.projects.find((item) => item.id === focusPlanRequest?.projectId)?.id
          ?? next.projects.find((item) => item.id === projectId)?.id ?? next.projects[0]?.id ?? '');
      setError('');
    }).catch((reason: unknown) => {
      if (!active) return;
      const message = messageOf(reason);
      setError(message);
      if (!isTransportOutage(message)) {
        boardReadGeneration.current++;
        focusedCardId.current = null; pendingFocusedCardId.current = null; setFocusNotice('');
        setWorkspace(null); setWorkspaceScope(null); setBoard(null); setProjectMembers(null); setCardId('');
      }
    }); };
    load();
    const timer = setInterval(() => { if (!document.hidden) load(); }, 5_000);
    return () => { active = false; clearInterval(timer); };
  }, [workspaceId, refreshToken]);

  const projectAuthorized = Boolean(workspace?.projects.some((item) => item.id === remoteProjectId));
  const acceptBoard = (next: CollaborativeTeamBoard) => {
    setBoard(next); setBoardScope(`${workspaceId}/${remoteProjectId}`); setError('');
    const target = pendingFocusedCardId.current;
    if (target) pendingFocusedCardId.current = null;
    const focused = target ?? focusedCardId.current;
    if (focused && !next.cards.some((card) => card.id === focused)) {
      focusedCardId.current = null;
      setCardId((current) => current === focused ? '' : current);
      setFocusNotice('Die geöffnete Karte ist nicht mehr verfügbar.');
      return;
    }
    if (!target) return;
    setFocusNotice(''); setCardId(target); setWorkArea('cards');
    requestAnimationFrame(() => document.querySelector('.team-workspace-detail')?.scrollIntoView?.({ behavior: 'smooth', block: 'start' }));
  };
  const reloadBoard = async (onLoaded?: (next: CollaborativeTeamBoard) => void) => {
    const generation = ++boardReadGeneration.current;
    try {
      const next = await window.studio.teamBoard({ workspaceId, projectId: remoteProjectId,
        focusCardId: focusedCardId.current ?? undefined });
      if (generation === boardReadGeneration.current) {
        acceptBoard(next); onLoaded?.(next);
      }
    } catch (reason) {
      if (generation === boardReadGeneration.current) {
        const message = messageOf(reason);
        setError(message);
        if (pendingFocusedCardId.current) setFocusNotice('Karte konnte nicht geladen werden. Verbindung und Projektzugang prüfen.');
        if (!isTransportOutage(message)) {
          boardReadGeneration.current++;
          focusedCardId.current = null; pendingFocusedCardId.current = null; setFocusNotice('');
          setBoard(null); setProjectMembers(null); setCardId('');
        }
      }
      throw reason;
    }
  };
  const selectVisibleCard = (targetCardId: string) => {
    if (focusedCardId.current && focusedCardId.current !== targetCardId) {
      focusedCardId.current = null;
      pendingFocusedCardId.current = null;
      setFocusNotice('');
      boardReadGeneration.current++;
    }
    setCardId(targetCardId);
    setWorkArea('cards');
  };
  useEffect(() => {
    if (!workspaceId || !remoteProjectId || !projectAuthorized) { boardReadGeneration.current++; setBoard(null); return; }
    let active = true;
    let loading = false;
    setBoard(null); setCardId(''); setActionNotice('');
    const load = () => {
      if (loading) return;
      loading = true;
      const generation = ++boardReadGeneration.current;
      void window.studio.teamBoard({ workspaceId, projectId: remoteProjectId,
        focusCardId: focusedCardId.current ?? undefined }).then((next) => {
        if (!active || generation !== boardReadGeneration.current) return;
        acceptBoard(next);
      }).catch((reason: unknown) => {
        if (!active || generation !== boardReadGeneration.current) return;
        const message = messageOf(reason);
        if (!isTransportOutage(message)) {
          boardReadGeneration.current++;
          focusedCardId.current = null; pendingFocusedCardId.current = null; setFocusNotice('');
          setError(message);
          setBoard(null); setProjectMembers(null); setCardId('');
        } else setError(message);
      }).finally(() => { loading = false; });
    };
    load();
    const timer = setInterval(() => { if (!document.hidden) load(); }, 3_000);
    const onVisibility = () => { if (!document.hidden) load(); };
    document.addEventListener('visibilitychange', onVisibility);
    return () => { active = false; clearInterval(timer); document.removeEventListener('visibilitychange', onVisibility); };
  }, [workspaceId, remoteProjectId, projectAuthorized]);

  useEffect(() => {
    if (!remoteProjectId || connections.find((item) => item.workspaceId === workspaceId)?.role !== 'owner') { setHosted(null); return; }
    let active = true;
    setHosted(null);
    void window.studio.hostedTeamProject(remoteProjectId).then((next) => { if (active) setHosted(next); })
      .catch((reason: unknown) => { if (active) setError(messageOf(reason)); });
    return () => { active = false; };
  }, [workspaceId, remoteProjectId, connections, refreshToken]);

  useEffect(() => {
    if (!workspaceId || !remoteProjectId) {
      setProjectMembers(null); setRosterError(''); setRosterScope(null); return;
    }
    let active = true;
    let pending = false;
    const scope = `${workspaceId}/${remoteProjectId}`;
    setProjectMembers(null); setRosterError(''); setRosterScope(null);
    const load = async () => {
      if (pending || !active) return;
      pending = true;
      try {
        const members = await window.studio.teamProjectMembers({ workspaceId, projectId: remoteProjectId });
        if (active) { setProjectMembers(members); setRosterError(''); setRosterScope(scope); }
      } catch (reason) {
        if (active) { setProjectMembers(null); setRosterError(messageOf(reason)); setRosterScope(scope); }
      } finally { pending = false; }
    };
    void load();
    const timer = setInterval(() => { if (!document.hidden) void load(); }, 5_000);
    const onVisibility = () => { if (!document.hidden) void load(); };
    document.addEventListener('visibilitychange', onVisibility);
    return () => { active = false; clearInterval(timer); document.removeEventListener('visibilitychange', onVisibility); };
  }, [workspaceId, remoteProjectId, connections, refreshToken]);

  useEffect(() => {
    if (!workspaceId || !remoteProjectId) { setPresence([]); setPresenceState('loading'); setPresenceScope(null); return; }
    let active = true;
    let pending = false;
    const scope = `${workspaceId}/${remoteProjectId}`;
    setPresence([]); setPresenceState('loading'); setPresenceScope(null);
    const load = async () => {
      if (pending || !active || document.hidden) return;
      pending = true;
      try {
        const members = await window.studio.teamProjectPresence({ workspaceId, projectId: remoteProjectId });
        if (active) { setPresence(members); setPresenceState('live'); setPresenceScope(scope); }
      } catch { if (active) { setPresence([]); setPresenceState('unavailable'); setPresenceScope(scope); } }
      finally { pending = false; }
    };
    void load();
    const timer = setInterval(() => { void load(); }, 4_000);
    const onVisibility = () => { if (!document.hidden) void load(); };
    document.addEventListener('visibilitychange', onVisibility);
    return () => { active = false; clearInterval(timer); document.removeEventListener('visibilitychange', onVisibility); };
  }, [workspaceId, remoteProjectId]);

  const currentScope = `${workspaceId}/${remoteProjectId}`;
  const board = boardScope === currentScope ? loadedBoard : null;
  const visibleProjectMembers = rosterScope === currentScope ? projectMembers : null;
  const visibleRosterError = rosterScope === currentScope ? rosterError : '';
  const visiblePresence = presenceScope === currentScope ? presence : [];
  const visiblePresenceState = presenceScope === currentScope ? presenceState : 'loading';
  const selectedCard = board?.cards.find((card) => card.id === cardId);
  const canCreateCard = Boolean(workspace?.projects.find((item) => item.id === remoteProjectId)?.canAcceptPlan &&
    (workspace?.member.role === 'owner' || workspace?.member.role === 'admin'));
  const activeCalendarFocus = managerCalendarFocus?.workspaceId === workspaceId &&
    managerCalendarFocus.projectId === remoteProjectId ? managerCalendarFocus :
    focusCalendar?.workspaceId === workspaceId && focusCalendar.projectId === remoteProjectId ? focusCalendar : null;
  const openManagerCalendar = (event?: { id: string; startsAt: string }) => {
    setManagerCalendarFocus({ workspaceId, projectId: remoteProjectId,
      eventId: event?.id ?? null, startsAt: event?.startsAt ?? null,
      token: `manager:${++managerCalendarToken.current}` });
    setWorkArea('calendar');
  };
  return <div className="team-workspace-page standard-page">
    <TeamPresenceReporter projectId={projectAuthorized ? remoteProjectId : null} workspaceId={workspaceId || null} view="team" />
    <header className="team-workspace-header"><div><h2>Team</h2><p>Mitglieder, Projektrechte und gemeinsame Entwürfe.</p></div>
      {connections.length ? <div className="team-workspace-header-actions">
        {workspace && remoteProjectId ? <button type="button" className="text-button"
          onClick={() => managerRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'start' })}>Manager &amp; Agenten</button> : null}
        <button type="button" className="secondary-button" onClick={() => { if (settingsRef.current) { settingsRef.current.open = true; settingsRef.current.scrollIntoView({ behavior: 'smooth', block: 'start' }); } }}>Einladen &amp; Rechte</button>
      </div> : null}</header>
    {error ? <p className="inline-error" role="alert">{error}</p> : null}
    {connections.length ? <div className="team-workspace-content">
      <div className="team-workspace-switches"><label>Workspace<select value={workspaceId} onChange={(event) => {
        setManagerRunFocus(null); setWorkspaceId(event.currentTarget.value); }}>
        {connections.map((item) => <option key={item.workspaceId} value={item.workspaceId}>{item.displayName} · {item.role}</option>)}</select></label>
        {workspace?.projects.length ? <label>Projekt<select value={remoteProjectId} onChange={(event) => {
          setManagerRunFocus(null); setRemoteProjectId(event.currentTarget.value); }}>
          {workspace.projects.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label> : null}
        {board ? <button type="button" className="text-button team-workspace-card-jump" onClick={() => {
          setWorkArea('cards');
          requestAnimationFrame(() => document.querySelector('.team-workspace-board-layout')?.scrollIntoView?.({ behavior: 'smooth', block: 'start' }));
        }}>Gemeinsame Arbeit · {board.cards.length}{board.truncated ? '+' : ''} Karten</button> : null}
        {workspace ? <span>{workspace.member.displayName} · {roleNames[workspace.member.role] ?? workspace.member.role}</span> : null}</div>
      {board && onOpenBoard && connections.find((item) => item.workspaceId === workspaceId)?.role !== 'owner' ?
        <button type="button" className="secondary-button team-open-shared-board" onClick={() => onOpenBoard({ workspaceId, projectId: remoteProjectId, projectName: board.projectName })}>Gemeinsames Board öffnen</button> : null}
      {focusNotice ? <p className="inline-note" role="status">{focusNotice}</p> : null}
      {workspace ? <TeamMemberOverview key={`members:${workspaceId}:${remoteProjectId}`} hosted={hosted?.workspaceId === workspaceId && hosted.projectId === remoteProjectId ? hosted : null} projectMembers={visibleProjectMembers} rosterError={visibleRosterError} currentMemberId={connections.find((item) => item.workspaceId === workspaceId)?.memberId} fallbackMember={workspace.member} workspaceId={workspaceId} projectId={remoteProjectId} onRoleChanged={() => setRefreshToken((value) => value + 1)} onRefresh={() => setRefreshToken((value) => value + 1)} presence={visiblePresence} presenceState={visiblePresenceState} canAssignColors={workspace.member.role === 'owner'} cards={board?.cards ?? []}
        onOpenCard={(targetCardId) => {
          if (board?.cards.some((card) => card.id === targetCardId)) {
            selectVisibleCard(targetCardId);
            requestAnimationFrame(() => document.querySelector('.team-workspace-detail')?.scrollIntoView?.({ behavior: 'smooth', block: 'start' }));
            return;
          }
          focusedCardId.current = targetCardId; pendingFocusedCardId.current = targetCardId;
          setFocusNotice('Geöffnete Karte wird geladen…');
          void reloadBoard().catch(() => { setFocusNotice('Karte konnte nicht geladen werden. Verbindung und Projektzugang prüfen.'); });
        }} /> : null}
      {workspace && remoteProjectId && ['owner', 'admin'].includes(workspace.member.role) &&
        workspace.projects.find((item) => item.id === remoteProjectId)?.canAcceptPlan === true ?
        <TeamManagerDecisionOverview key={`decisions:${workspaceId}:${remoteProjectId}`} workspaceId={workspaceId}
          projectId={remoteProjectId} onOpenNode={(nodeId) => { setFocusNodeId(nodeId); setWorkArea('whiteboard'); }}
          onOpenCard={(targetCardId, requestId) => {
            if (!board?.cards.some((card) => card.id === targetCardId)) return false;
            setPlanningReviewFocus((current) => ({ cardId: targetCardId, requestId,
              token: (current?.token ?? 0) + 1 }));
            selectVisibleCard(targetCardId); return true;
          }} /> : null}
      {workspace ? <div ref={managerRef}><TeamManagerSettingsPanel key={workspaceId} workspaceId={workspaceId} isOwner={workspace.member.role === 'owner'} />
      {remoteProjectId ? <TeamManagerActivity key={`activity:${workspaceId}:${remoteProjectId}`} workspaceId={workspaceId}
        projectId={remoteProjectId} visibleCards={board?.cards.map((card) => card.id) ?? []}
        isOwner={workspace.member.role === 'owner'}
        onOpenCard={selectVisibleCard}
        onOpenRun={(targetCardId, runId) => {
          setManagerRunFocus((current) => ({ workspaceId, projectId: remoteProjectId,
            cardId: targetCardId, runId, token: (current?.token ?? 0) + 1 }));
          setWorkArea('discussion');
        }}
        onOpenCalendar={() => openManagerCalendar()}
        onOpenCalendarEvent={(event) => openManagerCalendar(event)} /> : null}</div> : null}
      {workspace && remoteProjectId ? <TeamPlanRequestInbox key={`requests:${workspaceId}:${remoteProjectId}`} workspaceId={workspaceId} projectId={remoteProjectId} board={board}
        canDecide={workspace.projects.find((item) => item.id === remoteProjectId)?.canAcceptPlan === true}
        focusRequestId={focusPlanRequest?.workspaceId === workspaceId && focusPlanRequest?.projectId === remoteProjectId ? focusPlanRequest.requestId : null}
        onOpenNode={(nodeId) => { setFocusNodeId(nodeId); setWorkArea('whiteboard'); }} /> : null}
      {workspace && remoteProjectId ? <TeamPlanBundleInbox key={`bundles:${workspaceId}:${remoteProjectId}`} workspaceId={workspaceId} projectId={remoteProjectId} board={board}
        canDecide={workspace.projects.find((item) => item.id === remoteProjectId)?.canAcceptPlan === true}
        focusRequestId={focusPlanRequest?.workspaceId === workspaceId && focusPlanRequest?.projectId === remoteProjectId ? focusPlanRequest.requestId : null}
        onOpenNode={(nodeId) => { setFocusNodeId(nodeId); setWorkArea('whiteboard'); }} /> : null}
      {workspace && remoteProjectId ? <nav className="team-work-area-switch" aria-label="Gemeinsame Arbeit">
        <button type="button" aria-current={workArea === 'cards' ? 'page' : undefined} onClick={() => setWorkArea('cards')}>Karten</button>
        <button type="button" aria-current={workArea === 'whiteboard' ? 'page' : undefined} onClick={() => setWorkArea('whiteboard')}>Whiteboard</button>
        <button type="button" aria-current={workArea === 'discussion' ? 'page' : undefined} onClick={() => setWorkArea('discussion')}>Teamgespräch</button>
        <button type="button" aria-current={workArea === 'calendar' ? 'page' : undefined} onClick={() => setWorkArea('calendar')}>Kalender</button>
      </nav> : null}
      {workArea === 'calendar' && workspace && remoteProjectId ? <TeamCalendarView key={`calendar:${workspaceId}:${remoteProjectId}`}
        workspaceId={workspaceId} projectId={remoteProjectId}
        focusEvent={activeCalendarFocus?.eventId && activeCalendarFocus.startsAt ? { id: activeCalendarFocus.eventId,
          startsAt: activeCalendarFocus.startsAt, token: activeCalendarFocus.token } : null}
        canManage={['owner', 'admin'].includes(workspace.member.role) &&
          workspace.projects.find((item) => item.id === remoteProjectId)?.canManageTask === true}
        members={visibleProjectMembers} cards={board?.cards.map((card) => ({ id: card.id, title: card.title, completedAt: card.completedAt })) ?? []}
        boardObservedAt={board?.observedAt ?? null} boardTruncated={board?.truncated ?? false}
        onOpenCard={selectVisibleCard} /> : null}
      {workspace && remoteProjectId ? <div ref={discussionRef} hidden={workArea !== 'discussion'}>
        <TeamProjectDiscussion key={`${workspaceId}:${remoteProjectId}:${connections.find((item) => item.workspaceId === workspaceId)?.memberId ?? ''}`} workspaceId={workspaceId} projectId={remoteProjectId}
          memberId={connections.find((item) => item.workspaceId === workspaceId)?.memberId ?? ''}
          canPost={workspace.projects.find((item) => item.id === remoteProjectId)?.canEditDraft === true}
          canPropose={workspace.projects.find((item) => item.id === remoteProjectId)?.canProposePlan === true}
          canAskManager={workspace.member.role === 'owner'}
          topicCards={board?.cards.map((card) => ({ id: card.id, title: card.title })) ?? []}
          focusTopic={managerRunFocus?.workspaceId === workspaceId && managerRunFocus.projectId === remoteProjectId
            ? { cardId: managerRunFocus.cardId, runId: managerRunFocus.runId, token: managerRunFocus.token }
            : focusDiscussion?.workspaceId === workspaceId && focusDiscussion.projectId === remoteProjectId
              ? { cardId: focusDiscussion.topicCardId, runId: focusDiscussion.runId, token: focusDiscussion.token } : null}
          active={workArea === 'discussion' && remoteProjectId !== chatOverlayProjectId} />
      </div> : null}
      {workArea === 'whiteboard' && workspace && remoteProjectId ? <TeamSharedWhiteboard key={`${workspaceId}:${remoteProjectId}:${connections.find((item) => item.workspaceId === workspaceId)?.memberId ?? ''}`}
        workspaceId={workspaceId} projectId={remoteProjectId} memberId={connections.find((item) => item.workspaceId === workspaceId)?.memberId ?? ''} board={board}
        projectMembers={visibleProjectMembers}
        canEdit={workspace.projects.find((item) => item.id === remoteProjectId)?.canEditDraft === true}
        canProposePlan={workspace.projects.find((item) => item.id === remoteProjectId)?.canProposePlan === true}
        canAcceptPlan={workspace.projects.find((item) => item.id === remoteProjectId)?.canAcceptPlan === true}
        openNodeId={focusNodeId} onOpenCard={selectVisibleCard} /> : null}
      {workArea === 'cards' ? <>
      {hosted?.workspaceId === workspaceId && hosted.projectId === remoteProjectId ?
        <TeamMemberReviewInbox key={`review:${workspaceId}:${remoteProjectId}`} hosted={hosted} board={board} /> : null}
      {board ? <div className="team-workspace-board-layout"><div className="team-workspace-board" aria-label={`Gemeinsame Arbeit ${board.projectName}`}>
        <div className="team-workspace-board-heading"><div><h3>Gemeinsame Arbeit</h3><p>Dieselben Karten wie im Projekt-Board. Hier öffnest du einen gemeinsamen Entwurf.</p></div><span>{board.cards.length}{board.truncated ? '+' : ''} Karten · Stand {new Date(board.observedAt).toLocaleTimeString('de-DE')}</span></div>
        <TeamCardCreateControl key={`${workspaceId}:${remoteProjectId}`} workspaceId={workspaceId} projectId={remoteProjectId}
          board={board} canCreate={canCreateCard}
          canPropose={workspace?.projects.find((item) => item.id === remoteProjectId)?.canProposePlan === true}
          onOpenWhiteboard={() => setWorkArea('whiteboard')}
          onCreated={async (createdCardId) => {
            let visible = false;
            await reloadBoard((next) => { visible = next.cards.some((card) => card.id === createdCardId); });
            if (!visible) throw new Error(`Aufgabe angelegt, im begrenzten Team-Board aber noch nicht sichtbar. Kartenkennung: ${createdCardId}. Im Projekt-Board suchen oder später erneut prüfen.`);
            selectVisibleCard(createdCardId);
            setActionNotice('Aufgabe im gemeinsamen Board angelegt.'); }} />
        <div className="team-workspace-columns">{board.columns.filter((column) => board.cards.some((card) => card.columnId === column.id)).map((column) => <section key={column.id} aria-label={`Spalte ${column.name}`}>
          <h4>{column.name} <small>{board.cards.filter((card) => card.columnId === column.id).length}</small></h4>
          {board.cards.filter((card) => card.columnId === column.id).map((card) => <TeamWorkspaceCardRow key={card.id}
            card={card} observedAt={isTransportOutage(error) ? '' : board.observedAt} members={visibleProjectMembers} selected={cardId === card.id}
            onSelect={() => { setPlanningReviewFocus(null); selectVisibleCard(card.id); setActionNotice(''); }} />)}
        </section>)}</div></div>
        <div className="team-workspace-detail">{selectedCard ? <>
          {actionNotice ? <p className="inline-note" role="status">{actionNotice}</p> : null}
          {workspace && (workspace.member.role === 'owner' || workspace.member.role === 'admin') &&
            workspace.projects.find((item) => item.id === remoteProjectId)?.canAcceptPlan &&
            workspace.projects.find((item) => item.id === remoteProjectId)?.canManageTask &&
            !isTransportOutage(error) ? <TeamCardTitleControl key={`title:${selectedCard.id}`}
              workspaceId={workspaceId} projectId={remoteProjectId} card={selectedCard} onReload={reloadBoard}
              onSaved={() => setActionNotice('Titel gespeichert.')} /> : null}
          <TeamCardPlanLinks workspaceId={workspaceId} projectId={remoteProjectId} cardId={selectedCard.id}
            offline={isTransportOutage(error)} onOpenNode={(nodeId) => { setFocusNodeId(nodeId); setWorkArea('whiteboard'); }} />
          <TeamCardAssigneeControl key={`assignee:${selectedCard.id}:${selectedCard.revision}`}
            workspaceId={workspaceId} projectId={remoteProjectId} card={selectedCard}
            members={visibleProjectMembers} rosterError={visibleRosterError}
            canManageTask={workspace?.projects.find((item) => item.id === remoteProjectId)?.canManageTask === true}
            onReload={reloadBoard} />
          <TeamCardPlanningRequests key={`planning-requests:${selectedCard.id}`} workspaceId={workspaceId}
            projectId={remoteProjectId} card={selectedCard}
            focusRequestId={planningReviewFocus?.cardId === selectedCard.id ? planningReviewFocus.requestId : null}
            focusToken={planningReviewFocus?.cardId === selectedCard.id ? planningReviewFocus.token : 0}
            canPropose={workspace?.projects.find((item) => item.id === remoteProjectId)?.canProposePlan === true}
            canDecide={workspace?.projects.find((item) => item.id === remoteProjectId)?.canAcceptPlan === true &&
              workspace?.projects.find((item) => item.id === remoteProjectId)?.canManageTask === true &&
              (workspace.member.role === 'owner' || workspace.member.role === 'admin')}
            offline={isTransportOutage(error)}
            onReload={reloadBoard} />
          <TeamCardDraftEditor key={`${workspaceId}:${remoteProjectId}:${selectedCard.id}`}
            workspaceId={workspaceId} projectId={remoteProjectId} cardId={selectedCard.id} cardTitle={selectedCard.title}
            projectMembers={visibleProjectMembers}
            canEdit={workspace?.projects.find((item) => item.id === remoteProjectId)?.canEditDraft === true}
            onCardChanged={() => { void reloadBoard().catch(() => undefined); }} />
          {workspace?.projects.find((item) => item.id === remoteProjectId)?.canManageTask ? <TeamCardPriorityControl
            key={`${selectedCard.id}:${selectedCard.revision}`} workspaceId={workspaceId} projectId={remoteProjectId}
            card={selectedCard} onSaved={() => setActionNotice('Priorität gespeichert.')} onReload={reloadBoard} /> : null}
          {workspace?.projects.find((item) => item.id === remoteProjectId)?.canManageTask ? <TeamCardColumnControl
            key={`column:${selectedCard.id}:${selectedCard.revision}`} workspaceId={workspaceId} projectId={remoteProjectId}
            card={selectedCard} columns={board.columns} onSaved={(agentState) => setActionNotice(
              agentState === 'started' ? 'Spalte gespeichert. Agent im eigenen Worktree gestartet.' :
                agentState === 'failed' ? 'Spalte gespeichert. Agentenstart auf dem Host fehlgeschlagen; prüfe die Agent-Einstellungen und starte danach bewusst neu.' :
                  agentState ? 'Spalte gespeichert. Agentenstart ist noch ungeklärt; prüfe die Sitzungen.' :
                    'Spalte gespeichert. Kein Agent wurde gestartet.')} onReload={reloadBoard} /> : null}</>
          : <p>Wähle eine Karte, um den gemeinsamen Entwurf zu öffnen.</p>}</div></div> : null}
      {!board && !error ? <p className="team-workspace-muted">Gemeinsame Arbeit wird geladen…</p> : null}</> : null}
    </div> : null}
    <details ref={settingsRef} className="team-workspace-setup" open={!connections.length ? true : undefined}>
      <summary>{connections.length ? 'Workspace verwalten oder beitreten' : 'Workspace erstellen oder Einladung annehmen'}</summary>
      <TeamWorkspaceSettings projectId={projectId} onConnectionChange={() => setRefreshToken((value) => value + 1)} />
    </details>
  </div>;
}
