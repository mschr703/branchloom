import { requireProjectMember } from '../project-member';
import { useCallback, useEffect, useState } from 'react';
import { ArrowRight, Laptop, RefreshCw, Workflow } from 'lucide-react';
import type { CollaborativeTeamBoard } from '../../main/team-remote-client';
import type { DeviceManagerScope } from '../../shared/device-manager';
import type { AgentPreset } from '../../shared/types';
import { boardPreferenceStorage } from '../board-view-preference';
import { readMemberAgentPreference, saveMemberAgentPreference } from '../member-agent-preference';
import type { LibraryTarget } from '../team-extensions';
import { extensionCopy } from './extension-copy';
import { useUiLanguage } from '../ui-language';
import { RoleLibraryPanel } from './RoleLibraryPanel';
import { ReviewSkills } from './ReviewSkills';
import { ConversationAssignments, type OpenConversation } from './ConversationAssignments';
import { AgentIdentity } from './AgentIdentity';
import { AgentAvailability, useAgentAvailability } from './AgentAvailability';
import { availabilityText } from './agent-availability-language';
import { agentLabels } from './agent-language';
import { DeviceTeamManager } from './DeviceTeamManager';
import { MemberAgentProfile } from './MemberAgentProfile';
import { TeamAgentSetupPanel } from './TeamAgentSetupPanel';
import { TeamManagerSettingsPanel } from './TeamManagerSettingsPanel';
import { useTeamRunText, type TeamRunPhrase } from './team-run-phrases-language';
import './agent-overview.css';

interface Scope { workspaceId: string; projectId: string; expectedMemberId?: string }
type Navigate = (view: 'team' | 'board') => void;
interface ManagerAccess {
  deviceManager: boolean;
  deputy?: { id: string; revision: number; expiresAt: number; state: 'offer' | 'transfer' | 'active' };
}
interface Access extends Scope, ManagerAccess {
  memberId: string;
  roleRevision: number;
  owner: boolean;
  canStart: boolean;
  board: CollaborativeTeamBoard;
}

// A team appointment alone never unlocks the profile picker. Main checks the acceptance
// on this device again when loading or changing the profile.
async function managerAccess(scope: DeviceManagerScope, owner: boolean): Promise<ManagerAccess> {
  const { workspaceId, projectId, memberId } = scope;
  const unavailable = { deviceManager: false };
  if (!window.studio.supportsDeviceManager?.() || typeof window.studio.deviceManagerSettings !== 'function' ||
    (!owner && typeof window.studio.teamManagerDeputy !== 'function')) return unavailable;
  const host = await window.studio.teamManagerSettings(workspaceId, memberId).catch(() => null);
  if (host?.workspaceId !== workspaceId || host.repliesSupported !== false) return unavailable;
  const grant = owner ? undefined : await window.studio.teamManagerDeputy(scope).catch(() => null);
  const assignment = grant?.assignment;
  if (!owner) {
    if (!grant || grant.workspaceId !== workspaceId || grant.projectId !== projectId || grant.memberId !== memberId ||
      !Number.isSafeInteger(grant.revision) || grant.revision < 1 || !assignment?.id || assignment.deputyId !== memberId ||
      !assignment.ownerId || assignment.ownerId === memberId || !Number.isSafeInteger(assignment.expiresAt) ||
      assignment.expiresAt <= Date.now()) return unavailable;
    if (assignment.active !== true || grant.acceptedHere !== true) return { deviceManager: false,
      deputy: { id: assignment.id, revision: grant.revision, expiresAt: assignment.expiresAt,
        state: assignment.active ? 'transfer' : 'offer' } };
  }
  const local = await window.studio.deviceManagerSettings(scope).catch(() => null);
  if (!local || local.workspaceId !== workspaceId || local.projectId !== projectId || local.memberId !== memberId)
    return unavailable;
  if (owner) return { deviceManager: !local.deputy };
  const confirmed = local.deputy;
  if (!grant || !assignment || local.assignmentRevision !== grant.revision || confirmed?.active !== true || confirmed.id !== assignment.id ||
    confirmed.deputyId !== memberId || confirmed.ownerId !== assignment.ownerId ||
    confirmed.expiresAt !== assignment.expiresAt || confirmed.expiresAt <= Date.now()) return unavailable;
  return { deviceManager: true,
    deputy: { id: assignment.id, revision: grant.revision, expiresAt: assignment.expiresAt, state: 'active' } };
}

async function currentAccess({ workspaceId, projectId, expectedMemberId }: Scope): Promise<Access> {
  const workspace = await window.studio.teamWorkspace(workspaceId);
  const project = workspace.projects.find(item => item.id === projectId);
  requireProjectMember(workspace.member, workspaceId, expectedMemberId);
  const memberId = workspace.member.id;
  if (!project || !memberId) throw new Error('Das Projekt ist nicht für dich freigegeben.');
  const scope = { workspaceId, projectId, expectedMemberId: memberId };
  const [roster, board] = await Promise.all([window.studio.teamProjectMembers(scope), window.studio.teamBoard(scope)]);
  const member = roster.find(item => item.id === memberId);
  if (!member || member.role !== workspace.member.role) throw new Error('Deine Teamrechte haben sich geändert.');
  const owner = member.role === 'owner';
  const canStart = Boolean(member.projectAccess === 'edit' && member.canStartAgent && project.canStartAgent);
  const manager = (owner || member.role === 'admin') && !project.archived && canStart &&
    member.canManageTask && project.canManageTask && project.canAcceptPlan
    ? await managerAccess({ workspaceId, projectId, memberId }, owner) : { deviceManager: false };
  return { workspaceId, projectId, memberId, roleRevision: member.roleRevision, owner, canStart, ...manager, board };
}

function MemberProfileChoice({ workspaceId, projectId, memberId, onNavigate, onCreated, settingsOnly }: Access & { onNavigate?: Navigate; onCreated: () => void; settingsOnly?: boolean }) {
  const [checkoutReady, setCheckoutReady] = useState(false);
  const trackCheckout = useCallback((path: string | null) => setCheckoutReady(Boolean(path)), []);
  const [profiles, setProfiles] = useState<AgentPreset[] | null>(null);
  const [selected, setSelected] = useState(() => readMemberAgentPreference(boardPreferenceStorage(), workspaceId, projectId, memberId));
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<'readError' | 'saveError' | ''>('');
  const [reload, setReload] = useState(0);
  useEffect(() => {
    let current = true;
    setError(''); setProfiles(null);
    void window.studio.agents().then(items => {
      if (current) setProfiles(items.filter(item => item.enabled));
    }).catch(() => { if (current) setError('readError'); });
    return () => { current = false; };
  }, [workspaceId, projectId, memberId, reload]);

  function choose(id: string) {
    const storage = boardPreferenceStorage();
    saveMemberAgentPreference(storage, workspaceId, projectId, memberId, id);
    if (readMemberAgentPreference(storage, workspaceId, projectId, memberId) !== id) {
      setError('saveError'); setSaved(false); return;
    }
    setSelected(id); setError(''); setSaved(true);
  }

  const profile = profiles?.find(item => item.id === selected);
  const lookup = useAgentAvailability(profiles ?? [], JSON.stringify([workspaceId, projectId, memberId]), true);
  const language = useUiLanguage();
  const path = availabilityText(language);
  return <>
    {!settingsOnly && <TeamAgentSetupPanel workspaceId={workspaceId} projectId={projectId} memberId={memberId}
      onCheckoutChange={trackCheckout} onOpenTeam={onNavigate && (() => onNavigate('team'))} />}
    <section className="shared-agent-choice" aria-label={path('cardAgent')}>
      <h3><Laptop size={17} aria-hidden="true" /> {path('cardAgent')}</h3>
      <p>{path('preference')}</p>
      {profiles ? <div className="shared-agent-controls">
        {profiles.length ? <label>{path('forProject')}
          <select value={profile?.id ?? ''} onChange={event => {
            if (profiles.some(item => item.id === event.currentTarget.value)) choose(event.currentTarget.value);
          }}>
            {!profile && <option value="" disabled>{path(selected ? 'unavailable' : 'choose')}</option>}
            {profiles.map(item => <option key={item.id} value={item.id}>{lookup.label(item)}</option>)}
          </select>
        </label> : <p>{path('empty')}</p>}
        <MemberAgentProfile disabled={false} onSaved={item => {
          setProfiles(items => [...(items ?? []), item]);
          choose(item.id);
          onCreated();
        }} />
      </div> : !error && <p role="status">{path('load')}</p>}
      {error && <p role="alert" className="inline-error">{path(error)}
        <button className="text-button" type="button" onClick={() => setReload(value => value + 1)}>{agentLabels(language)('retry')}</button>
      </p>}
      {saved && profile && <p role="status"><AgentIdentity agent={profile} /> · {path('saved')}</p>}
      <AgentAvailability key={profile?.id} agent={profile} lookup={lookup} team />
      {checkoutReady && profile && !lookup.blocked(profile) && <div className="shared-agent-next">
        <p>{path('start')}</p>
        {onNavigate && <button className="secondary-button" type="button" onClick={() => onNavigate('board')}>
          {path('board')} <ArrowRight size={16} aria-hidden="true" />
        </button>}
      </div>}
    </section>
  </>;
}

const managerLinks = {
  de: { offer: 'Dir wurde die Vertretung für dieses Projekt angeboten.', transfer: 'Die Vertretung ist auf einem anderen Gerät aktiv.',
    open: 'Zum Team-Manager' },
  en: { offer: 'You’ve been asked to act as deputy for this project.', transfer: 'Your deputy role is active on another device.',
    open: 'Open team manager' },
  fr: { offer: 'On vous propose de remplacer le responsable de ce projet.', transfer: 'Votre délégation est active sur un autre appareil.',
    open: 'Ouvrir le gestionnaire d’équipe' },
  'zh-CN': { offer: '你已收到此项目的代理邀请。', transfer: '你的代理权限已在另一台设备上启用。',
    open: '打开团队管理器' },
  ru: { offer: 'Вам предложили стать заместителем в этом проекте.', transfer: 'Ваши полномочия заместителя действуют на другом устройстве.',
    open: 'Открыть менеджера команды' },
};

type Props = Scope & { libraryTarget?: LibraryTarget; onOpenConversation?: OpenConversation; onNavigate?: Navigate; onOpenManager?: () => void; settingsOnly?: boolean };

function ProjectAgents({ libraryTarget, workspaceId, projectId, expectedMemberId, onOpenConversation, onNavigate, onOpenManager, settingsOnly }: Props) {
  const t = useTeamRunText();
  const [profileRevision, setProfileRevision] = useState(0);
  const refreshProfiles = () => setProfileRevision(value => value + 1);
  const [access, setAccess] = useState<Access | null>(null);
  const [error, setError] = useState<TeamRunPhrase | ''>('');
  const [reload, setReload] = useState(0);
  const language = useUiLanguage();
  const link = managerLinks[language];

  useEffect(() => {
    let current = true;
    let pending = false;
    const load = async () => {
      if (pending) return;
      pending = true;
      try {
        const next = await currentAccess({ workspaceId, projectId, expectedMemberId });
        if (current) { setAccess(next); setError(''); }
      } catch {
        if (current) { setAccess(null); setError('Der Teamzugriff ist nicht bestätigt. Prüfe Verbindung und Projektfreigabe.'); }
      } finally { pending = false; }
    };
    void load();
    const refresh = () => { if (!document.hidden) void load(); };
    const timer = setInterval(refresh, 8_000);
    document.addEventListener('visibilitychange', refresh);
    return () => { current = false; clearInterval(timer); document.removeEventListener('visibilitychange', refresh); };
  }, [workspaceId, projectId, expectedMemberId, reload]);

  // Expiry also applies while the page is hidden or the next authenticated read is still pending.
  const expiresAt = access?.deputy?.expiresAt;
  useEffect(() => {
    if (!expiresAt) return;
    const timer = setTimeout(() => setAccess(value => value?.deputy?.expiresAt === expiresAt
      ? { ...value, deputy: undefined, deviceManager: false } : value), Math.max(0, expiresAt - Date.now()));
    return () => clearTimeout(timer);
  }, [expiresAt]);

  const deputy = access?.deputy;
  const managerRole = access?.deviceManager ? (access.owner ? 'owner' : 'deputy') : access?.owner ? 'design-only' : undefined;
  const managerKey = JSON.stringify([managerRole, deputy?.id, deputy?.revision]);
  const automatic = access?.board.columns.filter(column => column.startsAgent) ?? [];
  return <div className={settingsOnly ? 'agent-overview' : 'standard-page agent-overview'}>
    {(!settingsOnly || error) && <header className="agent-overview-heading">{!settingsOnly && <h2>{t('Agenten')}</h2>}
      <button className="icon-button" aria-label={t('Teamzugriff aktualisieren')} title={t('Teamzugriff aktualisieren')} type="button"
        onClick={() => { setError(''); setAccess(null); setReload(value => value + 1); }}><RefreshCw size={16} aria-hidden="true" /></button>
    </header>}
    {error ? <p className="inline-error" role="alert">{t(error)}</p> : !access ? <p role="status">{t('Teamzugriff wird geprüft …')}</p> :
      <div key={JSON.stringify([access.memberId, access.roleRevision])}>
        {((libraryTarget?.panel === 'roles' && !access.canStart && !access.owner) ||
          (libraryTarget?.panel === 'skills' && !managerRole)) && <p role="status">{extensionCopy(language)('limited')}</p>}
        {access.deviceManager ? <DeviceTeamManager key={managerKey} workspaceId={workspaceId} projectId={projectId}
          memberId={access.memberId} board={access.board} profileOnly profileAssignment={deputy} /> :
          !settingsOnly && !deputy && <TeamManagerSettingsPanel workspaceId={workspaceId} expectedMemberId={access.memberId} isOwner={access.owner} localOwner={false} />}
        {(access.deviceManager || deputy) && (onOpenManager || deputy && deputy.state !== 'active') && <div className="shared-agent-next">
          {deputy && deputy.state !== 'active' && <p>{link[deputy.state]}</p>}
          {onOpenManager && <button type="button" className="text-button" onClick={onOpenManager}>
            {link.open} <ArrowRight size={16} aria-hidden="true" />
          </button>}
        </div>}
        <ConversationAssignments projectId={projectId} team={access} onOpen={onOpenConversation} showPrograms profileRevision={profileRevision} />
        {(access.canStart || access.owner) && <RoleLibraryPanel reveal={libraryTarget?.panel === 'roles' ? libraryTarget : undefined} projectId={projectId} reload={profileRevision}
          owner={access.owner} team={{ workspaceId, expectedMemberId: access.memberId }} />}
        {!settingsOnly && managerRole && <ReviewSkills reveal={libraryTarget?.panel === 'skills' ? libraryTarget : undefined} key={'skills-' + managerKey} projectId={projectId} managerRole={managerRole}
          assignmentId={managerRole === 'deputy' ? deputy?.id : undefined}
          assignmentRevision={managerRole === 'deputy' ? deputy?.revision : undefined}
          team={{ workspaceId, expectedMemberId: access.memberId }} onDesignChange={refreshProfiles} />}
        {access.canStart ? <MemberProfileChoice {...access} settingsOnly={settingsOnly} onNavigate={onNavigate} onCreated={refreshProfiles} /> : <div className="shared-agent-next">
          <p>{t('Für eigene Agenten brauchst du eine Freigabe. Auf der Teamseite kannst du sie anfragen.')}</p>
          {onNavigate && <button type="button" className="text-button" onClick={() => onNavigate('team')}>
            {t('Team öffnen')} <ArrowRight size={16} aria-hidden="true" />
          </button>}
        </div>}
        {!settingsOnly && <section className="shared-agent-scope">
          <h3><Workflow size={17} aria-hidden="true" /> {t('Automatischer Start auf dem Board')}</h3>
          {automatic.length ? <ul>{automatic.map(column => <li key={column.id}>{column.name}</li>)}</ul>
            : <p>{t('Für keine sichtbare Spalte ist ein automatischer Agentenstart gemeldet.')}</p>}
          <p>{t('Die Teamansicht zeigt die freigegebenen Spalten. Die Workflow-Schritte und lokalen Profile anderer Mitglieder bleiben privat.')}</p>
        </section>}
      </div>}
  </div>;
}

export function SharedAgentView(props: Props) {
  return <ProjectAgents key={JSON.stringify([props.workspaceId, props.projectId, props.expectedMemberId])} {...props} />;
}
