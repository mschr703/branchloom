import { useUiLanguage } from '../ui-language';
import { teamProjectText } from './team-project-language';
import { teamPeopleText } from './team-people-language';
import { languageLocale, russianCountForm, type LanguagePreference } from '../language';
import { requireProjectMember } from '../project-member';
import { AccountActions } from './AccountEntry';
import { accountText } from './account-language';
import { githubText } from './account-github-language';
import { githubDeadlineText } from './github-deadline-language';
import { TeamGithubDeadlines } from './TeamGithubDeadlines';
import { teamAccessText, teamRoleName } from './team-access-language';
import { shownFailure } from '../phrase-book';
import { teamFailure } from '../team-failure';
import { isTransportOutage, isUnanswered } from '../failure-text';
import { teamAccessDenied } from '../../shared/team-access';
import { useContext, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { HostedTeamWorkspace } from '../../main/team-local-service';
import type { CollaborativeTeamBoard, TeamProjectMember } from '../../main/team-remote-client';
import type { AssignableTeamRole } from '../../main/team-workspace';
import { TEAM_MEMBER_COLORS, memberColor, type TeamMemberColor } from '../../shared/team-member-color';
import type { TeamPresenceMember } from '../../shared/team-presence';
import { ArrowUpDown, MessagesSquare, MonitorSmartphone, MoreHorizontal, Palette, KeyRound, RefreshCw, Search, Settings2, UserCog, UserPlus, Users, Workflow } from 'lucide-react';
import { TeamPeopleActivity, useTeamPeopleActivity, type PeopleSnapshot } from './TeamPeopleActivity';
import { TeamAccessDialog, TeamEntry } from './TeamAccess';
import { MANAGER } from '../team-mentions';
import { teamOffers, type TeamOffers } from '../team-offers';
export { TeamAccessDialog } from './TeamAccess';
import { TeamAccountButton } from './TeamAccountDialog';
import { BoardTools } from './BoardTools';
import type { AskManager } from './TeamManagerCard';
import { ManagedTeamProjects } from './ManagedTeamProjects';
import { ProjectRepositories } from './ProjectRepositories';
import { TeamProjectProfile } from './TeamProjectProfile';
import { memberMonogram, ProfileButton, TeamPortrait } from './TeamProfile';
import { TeamMemberProviders } from './TeamMemberProviders';
import { StopTeamStateFollow, TeamAgentSetupPanel, TeamAgentStartControl } from './TeamAgentSetupPanel';
import { AskForAgents, TeamAgentRequests } from './AgentRequest';
import { TeamWaitingResults } from './TeamWaitingResults';
import { RuleSuggestions } from './RuleSuggestions';
import { TeamManagerAttention } from './TeamManagerAttention';
import { codeLimitFor } from '../team-code-limit';
import { TeamProjectActivity } from './TeamProjectActivity';
import { TeamSharedWhiteboard } from './TeamSharedWhiteboard';
import { TeamPlanRequestInbox } from './TeamPlanRequestInbox';
import { TeamPlanBundleInbox } from './TeamPlanBundleInbox';
import { TeamChatChannel } from './TeamChatChannel';
import { managerEntry, type ManagerNavigate } from './ManagerNavigation';
import { questionLabel } from './manager-question-language';
import type { DeviceManagerScope } from '../../shared/device-manager';
import { DeviceTeamManager } from './DeviceTeamManager';
import { planningLimitation, ProjectPlanningButton } from './ProjectPlanning';
import { taskLabels } from './review-task-language';
import { TeamManagerDeputyPanel, useTeamManagerDeputy } from './TeamManagerDeputy';
import { TeamManagerSettingsPanel } from './TeamManagerSettingsPanel';
import { TeamManagerActivity } from './TeamManagerActivity';
import { TeamJointResults, TeamShareSwitch } from './TeamJointResults';
import { LocalTeamUsage } from './LocalTeamUsage';
import { SharedUsagePanel } from './SharedUsagePanel';
import { ManagerRunOrder } from './TeamRunDependencies';
import { TeamMemberReviewRoutePanel } from './TeamMemberReviewRoutePanel';
import { decisionCopy } from './decision-language';
import { CreationDecisions } from './CreationDecisions';
import { DecisionParts } from './DecisionParts';
import { TeamManagerDecisionOverview } from './TeamManagerDecisionOverview';
import type { TeamCardRequest } from '../team-card-focus';
import { TeamDecisionDrafts, TeamDecisionList } from './TeamDecisions';
import { TeamCalendarView } from './TeamCalendarView';
import { TeamMemberRemoveButton, TeamMemberRemoveDialog } from './TeamMemberRemove';
import { JoinAgain } from './JoinAgain';
import './team-workspace-view.css';
import './team-member-color.css';
import './team-hub.css';
import './TeamPeople.css';

const teamAreas = [
  ['members', Users], ['discussion', MessagesSquare],
  ['manager', Workflow],
] as const;
type TeamArea = typeof teamAreas[number][0];

const messageOf = (reason: unknown) => reason instanceof Error ? reason.message : String(reason);
type RemoteWorkspace = Awaited<ReturnType<Window['studio']['teamWorkspace']>>;

type HostedMember = HostedTeamWorkspace['members'][number];
type MemberSort = 'role' | 'name' | 'access';
const roleOrder: Record<HostedMember['role'], number> = { owner: 0, admin: 1, editor: 2, developer: 3, viewer: 4 };
const memberCollator = (language: LanguagePreference) => new Intl.Collator(languageLocale(language), { sensitivity: 'base', numeric: true });

type Rights = Pick<TeamProjectMember, 'role' | 'canEditDraft' | 'canManageTask' | 'canStartAgent'>;

const localAccessOf = (member: HostedMember, projectDefault: HostedTeamWorkspace['defaultMemberAccess']) =>
  member.role === 'owner' ? 'edit' : member.projectAccess ?? projectDefault;

/** The rights of a person whom only the list on the host device knows. The same rules as in `permits` of the team server. */
function localRights(member: HostedMember, projectDefault: HostedTeamWorkspace['defaultMemberAccess']): Rights {
  const edit = localAccessOf(member, projectDefault) === 'edit';
  const can = (capability: HostedMember['extraCapabilities'][number], roles: HostedMember['role'][]) =>
    edit && (roles.includes(member.role) || member.extraCapabilities.includes(capability));
  return { role: member.role, canEditDraft: can('edit_draft', ['owner', 'admin', 'editor', 'developer']),
    canManageTask: can('manage_task', ['owner', 'admin']), canStartAgent: can('start_agent', ['owner', 'admin']) };
}

function accessOrder(member: HostedMember, projectDefault: HostedTeamWorkspace['defaultMemberAccess']): number {
  if (localAccessOf(member, projectDefault) === 'none') return 2;
  const { canEditDraft, canManageTask, canStartAgent } = localRights(member, projectDefault);
  return canEditDraft || canManageTask || canStartAgent ? 0 : 1;
}

export function sortTeamMembers(members: HostedMember[], sort: MemberSort, projectDefault: HostedTeamWorkspace['defaultMemberAccess'], language: LanguagePreference = 'de'): HostedMember[] {
  const collator = memberCollator(language);
  return members.filter((member) => !member.revokedAt).sort((a, b) => {
    const rank = sort === 'role' ? roleOrder[a.role] - roleOrder[b.role]
      : sort === 'access' ? accessOrder(a, projectDefault) - accessOrder(b, projectDefault) : 0;
    return rank || collator.compare(a.displayName, b.displayName) || a.id.localeCompare(b.id);
  });
}

export { memberMonogram };

/** What this person may do here, as one statement. With `own` a switch beside it says who may start agents. */
function rightsText(member: Rights, language: LanguagePreference, own = false): string {
  const t = teamProjectText[language];
  const agents = member.canStartAgent && !own;
  if (member.role === 'owner' && member.canManageTask && agents) return t.mayAll;
  if (member.canManageTask) return agents ? t.mayCardsAgents : t.mayCards;
  if (member.canEditDraft) return agents ? t.mayDraftsAgents : t.mayDrafts;
  return agents ? t.mayAgents : t.mayRead;
}

const assignableRoles: AssignableTeamRole[] = ['admin', 'editor', 'developer', 'planner', 'viewer'];
const codeRank = { viewer: 0, developer: 1, editor: 2, admin: 3 };
export function TeamMemberColorControl({ member, workspaceId, projectId, onSaved }: {
  member: { id: string; displayName: string; colorKey?: TeamMemberColor; colorRevision?: number };
  workspaceId: string; projectId: string; onSaved: () => void;
}) {
  const language = useUiLanguage();
  const t = teamProjectText[language];
  const colorNames: Record<TeamMemberColor, string> = {
    stone: t.stone, blue: t.blue, green: t.green, amber: t.amber, violet: t.violet, rose: t.rose,
  };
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
  return <details name="member-options" className="team-member-color-control"><summary aria-label={`${t.colorFor} ${member.displayName}${language === 'de' ? ' ändern' : ''}`} title={`${t.colorFor} ${member.displayName}${language === 'de' ? ' ändern' : ''}`}><Palette size={16} aria-hidden="true" /><span>{t.teamColor}</span></summary>
    <label>{member.displayName}{t.color}<select value={next} disabled={busy}
      onChange={(event) => { setNext(event.currentTarget.value as TeamMemberColor); setError(''); mutationId.current = null; }}>
      {TEAM_MEMBER_COLORS.map((color) => <option key={color} value={color}>{colorNames[color]}</option>)}
    </select></label>
    <button type="button" className="secondary-button" disabled={busy || next === current} onClick={() => void save()}>{busy ? t.savingColor : t.saveColor}</button>
    {error ? <p className="inline-error" role="alert">{shownFailure(language, error)} {t.refreshError}</p> : null}
  </details>;
}

export function TeamMemberRoleControl({ member, workspaceId, projectScope, offers, onSaved }: {
  member: Pick<HostedMember, 'id' | 'displayName' | 'role' | 'roleRevision' | 'planningOnly'> & Pick<TeamProjectMember, 'github'>;
  workspaceId: string;
  offers?: TeamOffers;
  projectScope?: { projectId: string; expectedMemberId: string };
  onSaved: () => void;
}) {
  const language = useUiLanguage();
  const t = teamProjectText[language];
  const g = githubText(language);
  const roleEffects = {
    viewer: t.viewerEffect,
    planner: teamAccessText[language].plannerRole,
    developer: t.developerEffect,
    editor: t.editorEffect,
    admin: t.adminEffect,
  };
  const currentRole = member.role === 'owner' ? 'viewer' : member.planningOnly ? 'planner' : member.role;
  const [nextRole, setNextRole] = useState<AssignableTeamRole>(currentRole);
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const mutationId = useRef<string | null>(null);
  useLayoutEffect(() => {
    setNextRole(currentRole);
    setConfirm(false); setError(''); mutationId.current = null;
  }, [workspaceId, projectScope?.projectId, projectScope?.expectedMemberId, member.id, currentRole, member.roleRevision]);
  const changed = nextRole !== currentRole;
  // The service has the last word. This only spares people a refusal that is certain.
  const waiting = Boolean(offers?.github && !member.github && changed && nextRole !== 'planner' &&
    (currentRole === 'planner' || codeRank[nextRole] > codeRank[currentRole]));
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
    if (!changed || waiting || busy) return;
    if (!confirm) { setConfirm(true); return; }
    setBusy(true); setError('');
    try {
      mutationId.current ??= crypto.randomUUID();
      await window.studio.changeTeamMemberRole({ workspaceId, projectScope, memberId: member.id, role: nextRole,
        expectedRevision: member.roleRevision, mutationId: mutationId.current });
      mutationId.current = null; setConfirm(false);
      if (control.current) control.current.open = false;
      onSaved();
    } catch (reason) { setError(teamFailure(reason, language)); setConfirm(false); }
    finally { setBusy(false); }
  }
  return <details ref={control} name="member-options" className="team-member-role-control"
    onToggle={event => {
      if (event.currentTarget.open) event.currentTarget.scrollIntoView?.({ block: 'nearest' });
      else setConfirm(false);
    }}>
    <summary aria-label={`${t.roleFor} ${member.displayName}${language === 'de' ? ' ändern' : ''}`} title={`${t.roleFor} ${member.displayName}${language === 'de' ? ' ändern' : ''}`}><UserCog size={16} aria-hidden="true" /><span>{t.changeRole}</span></summary>
    <label>{t.newRole} {member.displayName}<select aria-label={`${member.displayName}: ${t.chooseRole}`} value={nextRole}
      disabled={busy} onChange={(event) => { setNextRole(event.currentTarget.value as AssignableTeamRole); setConfirm(false); setError(''); mutationId.current = null; }}>
      {assignableRoles.filter(role => role !== 'planner' || offers?.planning || currentRole === 'planner')
        .map((role) => <option key={role} value={role}>{teamRoleName(language, { role })}</option>)}
    </select></label>
    <p>{t.roleWarning}</p>
    {confirm && <div role="status" className="team-role-preview">
      <strong>{teamRoleName(language, member)} → {teamRoleName(language, { role: nextRole })}</strong>
      <p>{roleEffects[nextRole]} {nextRole !== 'viewer' && t.editOnly}</p>
      {projectScope && member.role === 'viewer' && nextRole !== 'viewer' &&
        <p>{t.viewerWarning}</p>}
      {nextRole === 'planner' ? <p>{g('keepsAccess')}</p>
        : currentRole === 'planner' && nextRole !== 'viewer' && <p>{g('grantLater')}</p>}
    </div>}
    {waiting && <p role="status">{g('missing').replaceAll('{name}', member.displayName)}</p>}
    <button type="button" className="secondary-button" disabled={!changed || waiting || busy} onClick={() => void apply()}>
      {busy ? t.savingColor : confirm ? t.confirmRole : t.reviewChange}
    </button>
    {error ? <p className="inline-error" role="alert">{error} {t.reviewError}</p> : null}
  </details>;
}

export function TeamMemberOverview({ hosted, projectMembers, rosterError, currentMemberId, fallbackMember, onRefresh,
  workspaceId, projectId, onRoleChanged, agentAccess, canAssignColors = false, onOpenCard, onAskGrant, offers, ...snapshot }: PeopleSnapshot & {
  hosted: HostedTeamWorkspace | null;
  projectMembers?: TeamProjectMember[] | null;
  rosterError?: string;
  currentMemberId?: string;
  fallbackMember?: RemoteWorkspace['member'];
  onRefresh?: () => void;
  workspaceId?: string;
  projectId?: string;
  onRoleChanged?: () => void;
  /** Why this person can or cannot start agents here. */
  agentAccess?: 'owner' | 'start' | 'ask' | 'planning' | 'paused';
  offers?: TeamOffers;
  canAssignColors?: boolean;
  onOpenCard?: (cardId: string) => void;
  /** Prepares a message to the owner in the team chat. The person sends it. */
  onAskGrant?: () => void;
}) {
  const language = useUiLanguage();
  const t = teamProjectText[language];
  const g = githubText(language);
  const identity = useContext(AccountActions);
  const collator = memberCollator(language);
  const [sort, setSort] = useState<MemberSort | 'online'>('role');
  const [canManageAgents, setCanManageAgents] = useState(false);
  const [query, setQuery] = useState('');
  const [removing, setRemoving] = useState<{ id: string; displayName: string } | null>(null);
  const [removed, setRemoved] = useState<{ id: string; displayName: string } | null>(null);
  const removedNote = useRef<HTMLParagraphElement>(null);
  const activity = useTeamPeopleActivity(snapshot);
  const byId = new Map(projectMembers?.map((row) => [row.id, row]));
  const projectSetup = !hosted && workspaceId && projectId && (agentAccess === 'owner' || agentAccess === 'start');
  const actor = currentMemberId ? byId.get(currentMemberId) : undefined;
  const remoteOwner = !hosted && !rosterError && !snapshot.boardUnavailable && agentAccess === 'owner' &&
    actor?.role === 'owner' && actor.projectAccess === 'edit' && projectId
    ? { projectId, expectedMemberId: actor.id } : undefined;
  const localOwner = hosted?.members.some((row) => row.id === currentMemberId && !row.revokedAt && row.role === 'owner');
  const directory = hosted ? sortTeamMembers(hosted.members, sort === 'online' ? 'name' : sort, hosted.defaultMemberAccess, language)
    : projectMembers ? [...projectMembers].sort((a, b) => {
      const rank = sort === 'role' ? roleOrder[a.role] - roleOrder[b.role]
        : sort === 'access' ? Number(b.projectAccess === 'edit') - Number(a.projectAccess === 'edit') : 0;
      return rank || collator.compare(a.displayName, b.displayName) || a.id.localeCompare(b.id);
    }) : null;
  const people = directory?.map((member) => {
    const local = 'extraCapabilities' in member ? member : null;
    const project = byId.get(member.id);
    const rights = project ?? (hosted && local ? localRights(local, hosted.defaultMemberAccess) : undefined);
    // Local owners can see other workspace members. Project activity still needs current project access.
    const hasAccess = projectMembers ? Boolean(project) : !hosted || !local || localAccessOf(local, hosted.defaultMemberAccess) !== 'none';
    const live = hasAccess && activity.locations.has(member.id);
    return { member, local, project, rights, hasAccess, live };
  });
  const gone = removed && !directory?.some(member => member.id === removed.id) ? removed : null;
  // The row with the menu is gone now. Keep the keyboard next to the list.
  useEffect(() => { if (gone && document.activeElement === document.body) removedNote.current?.focus(); }, [gone]);
  if (sort === 'online') people?.sort((a, b) => Number(b.live) - Number(a.live));
  const count = people?.length;
  const onlineCount = people?.filter((row) => row.live).length;
  const needle = query.trim().toLocaleLowerCase(languageLocale(language));
  const matches = people?.filter(({ member }) => member.displayName.toLocaleLowerCase(languageLocale(language)).includes(needle));

  /** The owner gives the right to start agents to members who may at least edit drafts. */
  const grants = (member: TeamProjectMember) => Boolean(workspaceId && projectId && onRoleChanged && agentAccess === 'owner' && canManageAgents &&
    member.id !== currentMemberId && member.projectAccess === 'edit' && member.canEditDraft &&
    !member.planningOnly && !member.codePaused && (member.role === 'developer' || member.role === 'editor'));

  function projectAccess(member: TeamProjectMember) {
    if (remoteOwner && member.projectAccess === 'read' && member.role !== 'viewer' && member.role !== 'owner') return t.separate;
    const own = grants(member);
    return <><span>{rightsText(member, language, own)}</span>
      {own && <TeamAgentStartControl key={`${workspaceId}:${projectId}:${member.id}:${member.roleRevision}`}
        workspaceId={workspaceId!} projectId={projectId!} member={member} onSaved={onRoleChanged!} />}</>;
  }

  return <section className="team-members-overview team-people" aria-label={t.members}>
    <div className="team-people-directory">
      <div className="team-section-heading">
        <h3>{count !== undefined ? `${count} ${language === 'ru' ? russianCountForm(count, 'участник', 'участника', 'участников') : count === 1 ? t.member : t.members}` : t.members}</h3>
        {activity.status === 'live' && onlineCount !== undefined &&
          <span className="team-online-count" data-live={onlineCount > 0}>{onlineCount} {t.online}</span>}
        <div className="team-members-controls">
          {people && (people.length > 5 || query) && <label className="team-member-search"><Search size={15} aria-hidden="true" />
            <input type="search" aria-label={t.searchMember} placeholder={t.searchMember} value={query} onChange={(event) => setQuery(event.target.value)} />
          </label>}
          {people && (people.length > 5 || sort !== 'role') && <label><ArrowUpDown size={14} aria-hidden="true" /><select title={t.sortMembers} aria-label={t.sortMembers} value={sort}
            onChange={(event) => setSort(event.currentTarget.value as typeof sort)}>
            <option value="role">{t.role}</option><option value="name">{t.name}</option><option value="access">{t.projectRights}</option>
            {(activity.status === 'live' || sort === 'online') &&
              <option value="online" disabled={activity.status !== 'live'}>{t.onlineFirst}</option>}
          </select></label>}
          {onRefresh && <button type="button" className="icon-button" title={t.refreshMembers} aria-label={t.refreshMembers}
            onClick={onRefresh}><RefreshCw size={15} aria-hidden="true" /></button>}
        </div>
      </div>
      {gone && <p ref={removedNote} className="team-workspace-muted team-member-removed" role="status" tabIndex={-1}>
        {t.removedMember.replace('{name}', () => gone.displayName)}</p>}
      {people && activity.status !== 'live' && <p className="team-workspace-muted team-people-connection" role="status">
        {activity.status === 'loading' ? t.liveLoading : t.liveUnavailable}
      </p>}
      {matches?.length ? <div className="team-member-columns" aria-hidden="true">
        <span>{t.nameRole}</span><span>{t.activity}</span><span>{t.agents}</span><span>{t.projectRights}</span><span />
      </div> : null}
      {matches && !matches.length && <p className="team-workspace-muted" role="status">
        {needle ? t.noMatch : t.noneVisible}
      </p>}
      {matches ? <ul className="team-members-list">{matches.map(({ member, local, project, rights, hasAccess, live }) => {
        const profile = project ?? member;
        const self = member.id === currentMemberId;
        const scope = workspaceId && projectId && currentMemberId && hasAccess
          ? { workspaceId, projectId, memberId: member.id, expectedMemberId: currentMemberId } : undefined;
        const canColor = Boolean(workspaceId && projectId && onRoleChanged && hasAccess &&
          (local ? self || localOwner : (self || canAssignColors) && project?.colorRevision !== undefined));
        const roleHere = local && localOwner && workspaceId && onRoleChanged && !self && local.role !== 'owner';
        const roleRemote = remoteOwner && workspaceId && onRoleChanged && project && !self && project.role !== 'owner';
        const shares = Boolean(currentMemberId && project && grants(project));
        return <li key={member.id}>
          <span className="team-member-avatar" data-live={live}
            data-color={memberColor(member.id, profile.colorKey)} aria-hidden="true">{memberMonogram(member.displayName)}
            {scope && project?.hasProfilePicture && project.profileRevision !== undefined &&
              <TeamPortrait scope={scope} revision={project.profileRevision} />}
          </span>
          <div className="team-people-name">
            <div className="team-member-identity"><strong title={member.displayName}>{member.displayName}</strong>{self && <small>{t.you}</small>}
              {self && scope && onRoleChanged && <ProfileButton compact scope={scope} onSaved={onRoleChanged} />}
            </div>
            <span className="team-member-role">{teamRoleName(language, member)}</span>
            {project?.github && <small className="team-member-github">GitHub: <bdi>{project.github.login}</bdi></small>}
            {project?.githubDue && <small className="team-member-github">{githubDeadlineText(language)('until', {
              date: new Date(project.githubDue).toLocaleDateString(languageLocale(language), { dateStyle: 'medium' }) })}</small>}
          </div>
          {hasAccess ? <TeamPeopleActivity member={profile} activity={activity} onOpenCard={onOpenCard} />
            : <span className="team-member-evidence" />}
          <div className="team-member-agents">{hasAccess && project && <TeamMemberProviders member={project} onSaved={onRoleChanged}
            scope={self && workspaceId && projectId && onRoleChanged ? { workspaceId, projectId, expectedMemberId: member.id } : undefined} />}</div>
          <div className="team-member-access">
            {!hasAccess ? t.noProject : project ? projectAccess(project) : rights && rightsText(rights, language)}
            {hasAccess && project?.codePaused && !self && <small>{g('paused')}</small>}
          </div>
          <div className="team-member-actions">
            {(roleHere || roleRemote || canColor || shares) && <details name="member-menu" className="team-member-menu"
              onBlur={event => {
                if (!event.currentTarget.contains(event.relatedTarget) && event.relatedTarget) event.currentTarget.open = false;
              }}
              onKeyDown={event => {
                if (event.key !== 'Escape') return;
                // An open choice inside closes first, then the menu.
                const open = event.currentTarget.querySelector<HTMLDetailsElement>('details[open]') ?? event.currentTarget;
                if (open.open) { open.open = false; open.querySelector('summary')?.focus(); }
              }}>
              <summary aria-label={`${t.rowMenu} ${member.displayName}`} title={`${t.rowMenu} ${member.displayName}`}><MoreHorizontal size={17} aria-hidden="true" /></summary>
              <div className="team-member-menu-content">
                {roleHere && <TeamMemberRoleControl member={local} workspaceId={workspaceId} offers={offers} onSaved={onRoleChanged} />}
                {roleRemote && <TeamMemberRoleControl key={`${workspaceId}:${remoteOwner.projectId}:${remoteOwner.expectedMemberId}:${project.id}:${project.roleRevision}`}
                  member={project} workspaceId={workspaceId} projectScope={remoteOwner} offers={offers} onSaved={onRoleChanged} />}
                {canColor && <TeamMemberColorControl key={`${workspaceId}:${projectId}:${member.id}`} member={profile}
                  workspaceId={workspaceId!} projectId={projectId!} onSaved={onRoleChanged!} />}
                {shares && <TeamShareSwitch workspaceId={workspaceId!} projectId={projectId!} memberId={currentMemberId!}
                  member={project!} onSaved={onRoleChanged!} />}
                {(roleHere || roleRemote) && projectId && <TeamMemberRemoveButton onOpen={() => setRemoving({ id: member.id, displayName: member.displayName })} />}
              </div>
            </details>}
          </div>
        </li>;
      })}</ul> : rosterError ? <p className="inline-error" role="alert">{t.membersError} {shownFailure(language, rosterError)}</p>
        : <p className="team-workspace-muted" role="status">{fallbackMember ? t.membersLoading : t.rosterLoading}</p>}
      {matches?.some(({ project, hasAccess }) => hasAccess && project && !hosted && grants(project)) &&
        <p className="team-workspace-muted team-agent-meaning">{teamPeopleText[language].grantHint}</p>}
      {!hosted && agentAccess === 'ask' && workspaceId && projectId && currentMemberId && <AskForAgents scope={{ workspaceId, projectId }} memberId={currentMemberId}
        ownerName={projectMembers?.find(row => row.role === 'owner')?.displayName} request={actor?.agentRequest} onChat={onAskGrant} onChanged={onRefresh} />}
      {!hosted && agentAccess === 'planning' &&
        <div className="team-agent-request"><p>{teamAccessText[language].plannerHint}</p>
        </div>}
      {!hosted && agentAccess === 'paused' && <div className="team-agent-request">
        <p>{g('youArePaused')}</p>
        {identity && <button type="button" className="secondary-button" onClick={() => identity.open({ page: 'github' })}>{g('connect')}</button>}
      </div>}
    </div>
    {removing && workspaceId && projectId && currentMemberId && <TeamMemberRemoveDialog key={removing.id} member={removing} local={!!hosted}
      scope={{ workspaceId, projectId, expectedMemberId: currentMemberId }} onClose={() => setRemoving(null)}
      onRemoved={() => { setRemoved(removing); onRoleChanged?.(); }} />}
    {projectSetup && <div className="team-people-setup">
      <h3>{t.setup}</h3>
      <TeamAgentSetupPanel key={`${currentMemberId}:${agentAccess}`} workspaceId={workspaceId} projectId={projectId} memberId={currentMemberId || undefined}
        owner={agentAccess === 'owner'} onGrantsAvailable={setCanManageAgents} />
    </div>}
  </section>;
}

type ProjectArea = 'team' | 'calendar' | 'whiteboard' | 'reviews' | 'activity' | 'usage';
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
  onOpenCard?: (cardId: string, request?: TeamCardRequest) => void;
  onOpenDiscussion?: (target: { workspaceId: string; projectId: string; memberId: string;
    topicCardId: string | null; runId?: string; /** Text for the empty message field. */ draft?: string }) => void;
  onOpenWhiteboard?: (nodeId: string) => void;
  onOpenCalendar?: (event?: { id: string; startsAt: string }) => void;
  registerLeaveGuard?: (guard: () => boolean) => () => void;
  focusPlanRequest?: { workspaceId: string; projectId: string; requestId: string } | null;
  focusDiscussion?: { workspaceId: string; projectId: string; topicCardId: string | null; runId?: string; token: number } | null;
  focusCalendar?: { workspaceId: string; projectId: string; eventId?: string; startsAt?: string; token: number } | null;
  focusWhiteboard?: { workspaceId: string; projectId: string; nodeId: string; token: number } | null;
  focusManager?: number;
  handoffFocus?: DeviceManagerScope;
  onManagerNavigate?: ManagerNavigate;
  /** Opens the private conversation with the manager and, with `send`, asks there right away. */
  onAskManager?: AskManager;
  chatOverlayProjectId?: string | null;
  /** The team server refused this page. The app looks at once whether the whole access is gone. */
  onRefused?: () => void;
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

function ProjectCollaboration({ workspaceId, projectId, expectedMemberId, localOwner, area = 'team', onConnected, onSignedOut, onOpenDiscussion,
  onOpenCard, onOpenWhiteboard, onOpenCalendar, registerLeaveGuard, focusPlanRequest, focusDiscussion,
  focusCalendar, focusWhiteboard, focusManager, handoffFocus, onManagerNavigate, onAskManager, chatOverlayProjectId, onRefused }: Props & { workspaceId: string; projectId: string }) {
  const language = useUiLanguage();
  const t = teamProjectText[language];
  const [access, setAccess] = useState<'start' | 'invite' | 'rights' | null>(null);
  const [workArea, setWorkArea] = useState<TeamArea>('members');
  const [managerDraft, setManagerEditing] = useState(false);
  const [privateAnswers, setPrivateAnswers] = useState(false);
  const [privateWork, setPrivateWork] = useState(false);
  const [questionWork, setQuestionWork] = useState(false);
  const leaveQuestion = questionLabel(useUiLanguage())('leave');
  const [openHandoffs, setOpenHandoffs] = useState(false);
  const entry = managerEntry[useUiLanguage()];
  const managerEditing = managerDraft || privateAnswers;
  const leaveMessage = taskLabels(useUiLanguage())('leave');
  const allowLeave = () => (!managerEditing && !privateWork && !questionWork) ||
    window.confirm(questionWork ? leaveQuestion : privateAnswers ? leaveMessage : privateWork ? entry.leave : t.discardDraft);
  useLayoutEffect(() => area === 'team' && (managerEditing || privateWork || questionWork) ? registerLeaveGuard?.(allowLeave) : undefined,
    [area, registerLeaveGuard, managerEditing, privateAnswers, privateWork, questionWork, leaveQuestion, entry.leave, leaveMessage, t.discardDraft]);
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
      if (window.studio.supportsDeviceManager?.() && (saved.role === 'owner' || typeof window.studio.teamManagerDeputy === 'function')) {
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
  // Only an ID is needed when a temporary outage clears the page. The main process
  // checks that this is still the signed-in member before stopping either download.
  const [stopMemberId, setStopMemberId] = useState(expectedMemberId);
  const [error, setError] = useState('');
  const [rosterError, setRosterError] = useState('');
  const [refreshToken, setRefreshToken] = useState(0);
  const refreshMembers = () => setRefreshToken((value) => value + 1);
  const refused = useRef(onRefused);
  useLayoutEffect(() => { refused.current = onRefused; });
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
  const codeLimit = workspace && selectedProject ? codeLimitFor(workspace.member, selectedProject) : undefined;
  const identity = useContext(AccountActions);
  const a = accountText(useUiLanguage());
  const archived = selectedProject?.archived === true;
  const owner = workspace?.member.role === 'owner';
  const admin = owner || workspace?.member.role === 'admin';
  const teamName = workspace?.workspaceName ?? hosted?.name ?? t.team;
  const memberId = workspace?.member.id ?? '';
  const currentMember = members?.find((item) => item.id === memberId);
  // A list of members that did not arrive is no new role. Only a changed one starts the manager over.
  const [roleRevision, setRoleRevision] = useState(currentMember?.roleRevision);
  if (currentMember && currentMember.roleRevision !== roleRevision) setRoleRevision(currentMember.roleRevision);
  const managerOffline = Boolean(error || rosterError);
  // No answer refuses nothing. What somebody has open or typed on this page stays, and its own calls say if they get through.
  const refusedRead = [error, rosterError].some(reason => reason && !isTransportOutage(reason));
  const ownerPermission = currentMember?.role === 'owner' && currentMember.projectAccess === 'edit'
    && currentMember.canManageTask && currentMember.canStartAgent;
  const deputy = useTeamManagerDeputy({ workspaceId, projectId, memberId }, Boolean(admin && !managerOffline &&
    !localOwner && !archived && cloud?.onDevice && cloud.memberId === memberId && currentMember?.projectAccess === 'edit' &&
    selectedProject?.canAcceptPlan && selectedProject.canManageTask && selectedProject.canStartAgent));
  const deviceManager = (owner || deputy.acting) && !localOwner && cloud?.onDevice && cloud.memberId === memberId
    && selectedProject?.canAcceptPlan && selectedProject.canManageTask && selectedProject.canStartAgent
    && (ownerPermission || (deputy.acting && currentMember?.role === 'admin') ||
      (managerEditing && !currentMember && isTransportOutage(rosterError)))
    && typeof window.studio.deviceManagerSettings === 'function';
  const agentAccess = localOwner || error || !currentMember || !selectedProject || archived ? undefined
    : owner && currentMember.role === 'owner' ? 'owner'
    : selectedProject.canStartAgent && currentMember.canStartAgent && currentMember.projectAccess === 'edit' ? 'start'
    : currentMember.planningOnly ? 'planning' : currentMember.codePaused ? 'paused'
    : currentMember.role === 'developer' || currentMember.role === 'editor' ? 'ask' : undefined;
  const isHere = (target: {workspaceId: string; projectId: string} | null | undefined) =>
    target?.workspaceId === workspaceId && target.projectId === projectId;
  // Keep the current tab and its drafts if the host becomes available while
  // a standalone conversation is already open.
  const modalChat = workArea !== 'discussion' && selectedProject && memberId && projectId ? onOpenDiscussion : undefined;
  const openDiscussion = (topicCardId: string | null = null, runId?: string, fromNotification = false, draft?: string) => {
    if (!allowLeave()) return;
    if (modalChat) {
      modalChat({ workspaceId, projectId, memberId, topicCardId, ...(topicCardId && runId ? { runId } : {}), ...(draft && { draft }) });
      return;
    }
    setManagerRunFocus(current => !fromNotification && topicCardId && runId
      ? { cardId: topicCardId, runId, token: (current?.token ?? 0) + 1 } : null);
    setWorkArea('discussion');
  };
  const host = members?.find(member => member.role === 'owner')?.displayName;
  /** Both only prepare a message. Nothing goes to the team before the person sends it. */
  const mayWrite = !archived && !managerOffline && !!selectedProject?.canEditDraft;
  const askGrant = mayWrite && modalChat && host
    ? () => openDiscussion(null, undefined, false, `@${host} ${t.grantMessage}`) : undefined;
  const askInTeam = mayWrite ? () => openDiscussion(null, undefined, false, `@${MANAGER.name} `) : undefined;
  const openManagerRun = (cardId: string, runId: string) => openDiscussion(cardId, runId);

  useEffect(() => {
    if (focusManager && area === 'team' && allowLeave()) {
      setOpenHandoffs(Boolean(handoffFocus && isHere(handoffFocus)));
      setWorkArea('manager');
    }
  }, [focusManager]);
  useLayoutEffect(() => {
    if (workArea !== 'manager' || projectId === chatOverlayProjectId) setOpenHandoffs(false);
  }, [workArea, projectId, chatOverlayProjectId]);

  const handledDiscussion = useRef<number | null>(null);
  useEffect(() => {
    if (!focusDiscussion) { handledDiscussion.current = null; return; }
    if (area !== 'team' || !isHere(focusDiscussion) || !memberId || !selectedProject ||
      handledDiscussion.current === focusDiscussion.token) return;
    // Wait for the scoped membership. Polls, closing the dialog and a
    // cancelled leave confirmation must never reopen the same notification.
    handledDiscussion.current = focusDiscussion.token;
    openDiscussion(focusDiscussion.topicCardId, focusDiscussion.runId, true);
  }, [area, memberId, selectedProject?.id, focusDiscussion?.workspaceId, focusDiscussion?.projectId, focusDiscussion?.token]);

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
          setWorkspace(null); setBoard(null); setMembers(null); setHosted(null); setAccess(null); setRosterError('');
          setManagerRunFocus(null); setWorkArea('members');
          setPresence([]); setPresenceState('loading'); previousRoster = '';
        }
        viewer.current = next.member;
        setStopMemberId(next.projects.some(item => item.id === projectId && !item.archived) ? next.member.id : undefined);
        if (next.projects.some(item => item.id === projectId && item.archived)) closeManagement();
        if (!next.projects.some((item) => item.id === projectId)) {
          setWorkspace(next); setBoard(null); setMembers(null); setPresence([]); setHosted(null); closeManagement();
          setPresenceState('loading'); previousRoster = '';
          setError(projectId ? t.lost : '');
          if (projectId) refused.current?.();
          return;
        }
        const startedAt = Date.now();
        const includePresence = readPresence.current;
        const readScope = { workspaceId, projectId, expectedMemberId: next.member.id };
        const [boardResult, roster, locations] = await Promise.allSettled([
          window.studio.teamBoard(readScope), window.studio.teamProjectMembers(readScope),
          includePresence ? window.studio.teamProjectPresence(readScope) : Promise.resolve([]),
        ]);
        if (!active) return;
        // A refused membership check wins even if the board lost its connection.
        if (roster.status === 'rejected' && teamAccessDenied(roster.reason)) throw roster.reason;
        if (boardResult.status === 'rejected') throw boardResult.reason;
        // Keep the offline state until the board and membership checks have settled.
        setWorkspace(next); setBoard(boardResult.value); setError('');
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
          setStopMemberId(undefined); refused.current?.();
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
  const status = error ? <><p className="inline-error" role="alert">{shownFailure(language, error)}</p>
    {!workspace && teamAccessDenied(error) && <JoinAgain />}</> : !workspace ?
    <p className="team-workspace-muted" role="status">{t.connecting}</p> : !selectedProject ?
    <p className="team-workspace-muted">{t.noShared}</p> : null;

  if (area === 'activity') return <>
    {status}
    {selectedProject && memberId && board && <TeamProjectActivity key={memberId} {...scoped}
      memberId={memberId} board={board} boardReadAt={readStartedAt} offline={Boolean(error)}
      onOpenCard={openCard} onReload={refreshMembers} canStartAgent={selectedProject.canStartAgent} codeLimit={codeLimit} members={members}
      results={!refusedRead && !codeLimit && board.cards.some(c => c.coordination) && <TeamJointResults {...scoped}
        board={board} memberId={memberId} members={members} onCard={openCard} />}
      attention={overview => <TeamManagerAttention {...scoped} memberId={memberId} members={members} board={board}
        roleRevision={roleRevision} canManage={!!admin && selectedProject.canAcceptPlan}
        offline={Boolean(error)} overview={overview} onOpenCard={openCard} />} />}
    {!status && !board && <p className="team-workspace-muted" role="status">{t.loadingHistory}</p>}
  </>;
  if (area === 'usage') return <>
    {status}
    {selectedProject && memberId && board && <SharedUsagePanel key={memberId} {...scoped} memberId={memberId} cards={board.cards}
      canStartAgent={selectedProject.canStartAgent === true} onOpenCard={openCard}
      onOpenTeamRun={onOpenDiscussion && (run => onOpenDiscussion({ ...scoped, memberId: run.memberId, topicCardId: run.cardId, runId: run.runId }))} />}
    {!status && !board && <p className="team-workspace-muted" role="status">{t.loadingHistory}</p>}
  </>;
  if (area === 'whiteboard') return <>
    {status}
    {selectedProject && memberId && <TeamSharedWhiteboard key={memberId} {...scoped} memberId={memberId} board={board}
      projectMembers={members} canEdit={selectedProject.canEditDraft} canProposePlan={selectedProject.canProposePlan}
      canAcceptPlan={selectedProject.canAcceptPlan} openNodeId={isHere(focusWhiteboard) ? focusWhiteboard!.nodeId : null} openRequest={focusWhiteboard?.token}
      registerLeaveGuard={registerLeaveGuard} onOpenCard={openCard} />}
  </>;

  if (area === 'calendar') return <div className="standard-page team-project-calendar">
    {status}
    {selectedProject && <TeamCalendarView key={memberId} currentMemberId={memberId} {...scoped} canManage={admin && selectedProject.canManageTask}
      registerLeaveGuard={registerLeaveGuard}
      focusEvent={calendar?.eventId && calendar.startsAt ? { id: calendar.eventId, startsAt: calendar.startsAt, token: calendar.token } : null}
      members={members} cards={board?.cards.map(({ id, title, plannedDueDate, completedAt }) => ({ id, title, plannedDueDate, completedAt })) ?? []}
      boardTruncated={board?.truncated ?? false} onOpenCard={openCard} />}
  </div>;

  if (area === 'reviews') return <div key={memberId} className="standard-page team-project-reviews">
    <DecisionParts own={error || workspace && !selectedProject ? 'open' : workspace ? 'quiet' : 'loading'} heading={(spokenFor, inside) => <>
      {inside ? !spokenFor && <h2>{t.approvals}</h2> : <div className="view-header"><h2>{decisionCopy[language].decisions}</h2></div>}
      {(error || workspace) && status}
    </>}>{selectedProject && <>
      {owner && <TeamWaitingResults board={board} members={members} memberId={memberId}
        includeOwn={!!workspace?.resultPickup && !!(workspace.memberCorrections || selectedProject.memberCorrections) && !workspace.noResultPickup && !localOwner &&
          !board?.repositoryBases && !archived && !codeLimit && !error}
        onOpen={(cardId, transferId) => onOpenCard?.(cardId, transferId)} />}
      {owner && <TeamAgentRequests {...scoped} members={members} onChanged={refreshMembers} />}
      {admin && selectedProject.canAcceptPlan && <TeamManagerDecisionOverview {...scoped} memberId={memberId} onOpenNode={openNode}
        onOpenCard={(id, request) => {
          if (!onOpenCard) return false;
          onOpenCard(id, { proposalId: request }); return true;
        }} />}
      <CreationDecisions scope={{ projectId, ...(!localOwner && { team: { workspaceId, expectedMemberId: memberId } }) }} host={workspaceId} cards={board?.cards} onOpenCard={onOpenCard} />
      <TeamPlanRequestInbox {...scoped} board={board} canDecide={selectedProject.canAcceptPlan} focusRequestId={requestId} onOpenNode={openNode} />
      <TeamPlanBundleInbox {...scoped} board={board} canDecide={selectedProject.canAcceptPlan} focusRequestId={requestId} onOpenNode={openNode} />
      {owner && memberId && <TeamDecisionDrafts scope={{ workspaceId, projectId, memberId }} />}
      {owner && memberId && <RuleSuggestions projectId={projectId} team={{ workspaceId, projectId, memberId }} />}
      {memberId && <TeamDecisionList key={JSON.stringify([workspaceId, projectId, memberId])} scope={{ workspaceId, projectId, memberId }} canDecide={admin && !archived} members={archived ? undefined : members ?? undefined} />}
    </>}</DecisionParts>
  </div>;

  const managerActivity = <TeamManagerActivity {...scoped} expectedMemberId={memberId} isOwner={owner && !archived} coordinationCards={board?.cards} visibleCards={board?.cards.map((card) => card.id) ?? []}
            onOpenCard={openCard} onOpenRun={openManagerRun}
            onOpenCalendar={() => onOpenCalendar?.()} onOpenCalendarEvent={(event) => onOpenCalendar?.(event)} />;
  const activityWithManager = !archived && deviceManager && board && (!managerOffline || managerEditing);

  return <div className="team-workspace-page standard-page">
    <div key={memberId} className="team-workspace-content">
      <header className="team-workspace-header">
        <div className="team-heading"><h2>{teamName}</h2>
          {selectedProject && <div className="team-workspace-switches">
            {memberId && !refusedRead && !archived
              ? <TeamProjectProfile scope={{ ...scoped, expectedMemberId: memberId }} name={selectedProject.name}
                  editable={owner} onSaved={refreshMembers} />
              : <span>{selectedProject.name}{archived && ' ' + t.archivedTag}</span>}
          </div>}
        </div>
        <div className="team-workspace-header-actions">
          {cloud && !teamAccessDenied(error) && !identity?.personal?.teams.some(team => team.workspaceId === workspaceId) && onSignedOut && (!memberId || memberId === cloud.memberId) && <TeamAccountButton workspaceId={workspaceId}
            profileScope={selectedProject && !archived && memberId ? { workspaceId, projectId, memberId, expectedMemberId: memberId } : undefined}
            onProfileSaved={refreshMembers} displayName={cloud.displayName} onSignedOut={onSignedOut} onReconnected={onConnected} />}
          {owner && selectedProject && !archived ? <button type="button" className="primary-button" onClick={() => setAccess('invite')}><UserPlus size={16} />{t.invite}</button> : null}
          <BoardTools language={language}>
            {owner && selectedProject && !archived ? <button type="button" className="secondary-button team-manage-access"
              onClick={() => setAccess('rights')}><Settings2 size={16} aria-hidden="true" />{t.manageAccess}</button> : null}
            {identity && <button className="secondary-button" type="button" onClick={() => identity.open({ page: 'teams' })}><Users size={16} aria-hidden="true" />{a('teams')}</button>}
            {identity && localOwner && owner && selectedProject && <button className="secondary-button" type="button"
              onClick={() => identity.open({ page: 'devices', projectId })}><MonitorSmartphone size={16} aria-hidden="true" />{a('devices')}</button>}
            <button type="button" className="secondary-button team-add-access"
              onClick={() => identity ? identity.open({ page: 'join' }) : setAccess('start')}><KeyRound size={16} aria-hidden="true" />{t.redeem}</button>
          </BoardTools>
        </div>
      </header>
      {status}
      {!localOwner && projectId && stopMemberId && isUnanswered(error || rosterError) &&
        (!workspace || (selectedProject && workArea === 'members')) &&
        <StopTeamStateFollow workspaceId={workspaceId} projectId={projectId} expectedMemberId={stopMemberId} />}
      {workspace && selectedProject && <>
        <nav className="team-work-area-switch" aria-label={t.team}>
          {teamAreas.map(([item, Icon]) => <button key={item} type="button" data-area={item}
            aria-current={workArea === item ? 'page' : undefined}
            aria-haspopup={item === 'discussion' && modalChat ? 'dialog' : undefined}
            aria-expanded={item === 'discussion' && modalChat ? projectId === chatOverlayProjectId : undefined}
            onClick={() => {
              if (item === 'discussion' && modalChat) openDiscussion();
              else if (item !== workArea && allowLeave()) setWorkArea(item);
            }}>
            <Icon aria-hidden="true" size={16} />{t[item]}</button>)}
        </nav>
        {workArea === 'members' && <TeamMemberOverview {...scoped} hosted={hosted} projectMembers={members}
          rosterError={rosterError} currentMemberId={memberId} fallbackMember={workspace.member}
          onRoleChanged={archived ? undefined : refreshMembers} onRefresh={refreshMembers} presence={presence} presenceState={presenceState}
          canAssignColors={owner && !archived} agentAccess={agentAccess} offers={teamOffers(workspace)} cards={board?.cards} recentMemberRuns={board?.recentMemberRuns}
          observedAt={board?.observedAt} readStartedAt={readStartedAt} boardUnavailable={Boolean(error)} onOpenCard={onOpenCard} onAskGrant={askGrant} />}
        {workArea === 'members' && !refusedRead && !archived && memberId &&
          <ProjectRepositories {...scoped} expectedMemberId={memberId} covered={!!access} />}
        {workArea === 'members' && workspace.githubDeadlines && owner && !refusedRead && !archived &&
          <TeamGithubDeadlines workspaceId={workspaceId} expectedMemberId={memberId} onChanged={refreshMembers} />}
        {owner && !localOwner && (currentMember?.role === 'owner' && (archived || currentMember.projectAccess === 'edit') ||
          !currentMember && Boolean(rosterError)) &&
          <ManagedTeamProjects {...scoped} expectedMemberId={memberId} visible={membersVisible}
            offline={managerOffline} onChanged={refreshMembers} />}
        {/* Unmount the covered manager too. A modal on the same window doesn't trigger blur or visibilitychange. */}
        {workArea === 'manager' && projectId === chatOverlayProjectId && <p className="team-workspace-muted">{t.chatOpen}</p>}
        {workArea === 'manager' && projectId !== chatOverlayProjectId && <div className="team-manager-area">
          {archived ? <p className="team-workspace-muted">{t.openActive}</p> : deviceManager ? board && (!managerOffline || managerEditing)
            ? <DeviceTeamManager key={JSON.stringify([memberId, roleRevision, deputy.acting?.id])}
              {...scoped} memberId={memberId} board={board} onOpenCard={onOpenCard} onOpenRun={openManagerRun}
              members={members ?? []} onPrivateAnswers={setPrivateAnswers}
              onPrivateWork={setPrivateWork} onManagerNavigate={onManagerNavigate} onPlanApplied={refreshMembers}
              onFocusHandoffs={openHandoffs && handoffFocus?.memberId === memberId ? () => setOpenHandoffs(false) : undefined}
              profileAssignment={deputy.acting && deputy.current ? { id: deputy.acting.id, revision: deputy.current.revision } : undefined}
              offline={managerOffline} onEditing={setManagerEditing} onAskPrivately={onAskManager}>{managerActivity}</DeviceTeamManager>
            : <p className="team-workspace-muted" role="status">{t.needAccess}</p>
            : <TeamManagerSettingsPanel workspaceId={workspaceId} expectedMemberId={memberId} isOwner={owner} localOwner={Boolean(localOwner)}
              scope={{ ...scoped, memberId }} host={host} hosts={members?.filter(member => member.role === 'owner' || member.role === 'admin').map(member => member.id)}
              onAskPrivately={managerOffline ? undefined : onAskManager} onQuestion={owner ? undefined : askInTeam}>
              {!localOwner && !refusedRead && !planningLimitation(admin, selectedProject) && <ProjectPlanningButton className="secondary-button"
                scope={{ projectId, team: { workspaceId, expectedMemberId: memberId } }} onApplied={refreshMembers} />}
            </TeamManagerSettingsPanel>}
          {!activityWithManager && managerActivity}
          {!archived && !managerOffline && <TeamManagerDeputyPanel key={'deputy:' + memberId} state={deputy} owner={owner} members={members ?? []} />}
          {board && memberId && !refusedRead && !archived && !codeLimit && <TeamJointResults key={'joint:' + memberId} {...scoped} memberId={memberId}
            board={board} members={members} onCard={managerEditing ? undefined : onOpenCard} />}
          {board && !archived && <ManagerRunOrder key={selectedProject.id} cards={board.cards} offline={managerOffline}
            onOpenCard={!managerEditing && !managerOffline ? onOpenCard : undefined} />}
          {owner && memberId && !localOwner && !archived && typeof window.studio.teamMemberReviewRoute === 'function' &&
            <TeamMemberReviewRoutePanel key={'route:' + memberId} {...scoped} memberId={memberId} offline={managerOffline} />}
          {board && memberId && !localOwner && !managerOffline && currentMember?.canStartAgent && selectedProject.canStartAgent &&
            typeof window.studio.localTeamUsage === 'function' && <LocalTeamUsage key={'usage:' + memberId} {...scoped}
              expectedMemberId={memberId} cardTitles={new Map(board.cards.map(item => [item.id, item.title]))}
              quiet refreshKey={board.recentMemberRuns?.map(row => row.runId + row.state).join('|')} />}
        </div>}
        {memberId && !modalChat && <div hidden={workArea !== 'discussion'}>
          <TeamChatChannel {...scoped} memberId={memberId} canPost={!archived && selectedProject.canEditDraft}
            canPropose={!archived && selectedProject.canProposePlan} canAskManager={owner && !archived} localOwner={Boolean(localOwner)}
            canUseDescriptions={!archived && selectedProject.canStartAgent}
            canPlanProject={!archived && !planningLimitation(admin, selectedProject)} canAddCards={!archived && admin && selectedProject.canManageTask} onPlanApplied={refreshMembers}
            deviceMode={deviceManager && !managerOffline ? 'inline' : undefined} deviceDeputy={deputy.acting}
            deviceDeputyRevision={deputy.acting ? deputy.current?.revision : undefined}
            onDeviceManager={() => { if (allowLeave()) setWorkArea('manager'); }} onOpenCard={onOpenCard && (id => onOpenCard(id))} onRecheck={refreshMembers}
            onPrivateWork={setPrivateWork} onQuestionWork={setQuestionWork} onAskPrivately={archived ? undefined : onAskManager}
            onManagerNavigate={!archived && !managerOffline ? onManagerNavigate : undefined}
            topicCards={board?.cards.map(({ id, title }) => ({ id, title })) ?? []}
            focusTopic={managerRunFocus ?? (focusDiscussion && isHere(focusDiscussion) ?
              { cardId: focusDiscussion.topicCardId, runId: focusDiscussion.runId, token: focusDiscussion.token } : null)}
            active={workArea === 'discussion' && projectId !== chatOverlayProjectId} />
        </div>}
      </>}
      {access && access !== 'start' && owner && selectedProject && !archived ? <TeamAccessDialog key={access} mode={access} teamName={teamName}
        expectedMemberId={localOwner ? undefined : memberId}
        workspaceId={workspaceId} projectId={selectedProject.id} projectName={selectedProject.name}
        onDismiss={() => { refreshMembers(); setAccess(null); }} /> : null}
    </div>
    {/* A denied poll clears the member view but must not interrupt a new sign-in. */}
    {access === 'start' && <TeamAccessDialog mode="start" teamName={teamName} onSignedOut={onSignedOut}
      onConnectionChange={(id, project) => { setAccess(null); onConnected?.(id, project); }}
      onDismiss={() => setAccess(null)} />}
  </div>;
}
