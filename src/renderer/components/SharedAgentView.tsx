import { requireProjectMember } from '../project-member';
import { useCallback, useEffect, useState } from 'react';
import { ArrowRight, Laptop, RefreshCw, Workflow } from 'lucide-react';
import type { CollaborativeTeamBoard } from '../../main/team-remote-client';
import type { AgentPreset } from '../../shared/types';
import { boardPreferenceStorage } from '../board-view-preference';
import { readMemberAgentPreference, saveMemberAgentPreference } from '../member-agent-preference';
import { ConversationAssignments, type OpenConversation } from './ConversationAssignments';
import { AgentIdentity, agentOptionLabel } from './AgentIdentity';
import { DeviceTeamManager } from './DeviceTeamManager';
import { MemberAgentProfile } from './MemberAgentProfile';
import { TeamAgentSetupPanel } from './TeamAgentSetupPanel';
import { TeamManagerSettingsPanel } from './TeamManagerSettingsPanel';
import './agent-overview.css';

interface Scope { workspaceId: string; projectId: string; expectedMemberId?: string }
type Navigate = (view: 'team' | 'board') => void;
interface Access extends Scope {
  memberId: string;
  roleRevision: number;
  owner: boolean;
  canStart: boolean;
  deviceManager: boolean;
  board: CollaborativeTeamBoard;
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
  let deviceManager = false;
  if (owner && canStart && member.canManageTask && project.canManageTask && project.canAcceptPlan
    && window.studio.supportsDeviceManager?.() && typeof window.studio.deviceManagerSettings === 'function') {
    // A remote owner cannot edit the host's profiles. Only the verified device owner has a separate picker.
    const settings = await window.studio.teamManagerSettings(workspaceId, memberId).catch(() => null);
    if (settings?.workspaceId === workspaceId && settings.repliesSupported === false) {
      const confirmed = await window.studio.deviceManagerSettings({ workspaceId, projectId, memberId }).catch(() => null);
      deviceManager = confirmed?.workspaceId === workspaceId && confirmed.projectId === projectId && confirmed.memberId === memberId;
    }
  }
  return { workspaceId, projectId, memberId, roleRevision: member.roleRevision, owner, canStart, deviceManager, board };
}

function MemberProfileChoice({ workspaceId, projectId, memberId, onNavigate }: Access & { onNavigate?: Navigate }) {
  const [checkoutReady, setCheckoutReady] = useState(false);
  const trackCheckout = useCallback((path: string | null) => setCheckoutReady(Boolean(path)), []);
  const [profiles, setProfiles] = useState<AgentPreset[] | null>(null);
  const [selected, setSelected] = useState(() => readMemberAgentPreference(boardPreferenceStorage(), workspaceId, projectId, memberId));
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [reload, setReload] = useState(0);
  useEffect(() => {
    let current = true;
    setError(''); setProfiles(null);
    void window.studio.agents().then(items => {
      if (current) setProfiles(items.filter(item => item.enabled));
    }).catch(() => { if (current) setError('Die Geräteprofile konnten nicht geladen werden.'); });
    return () => { current = false; };
  }, [workspaceId, projectId, memberId, reload]);

  function choose(id: string) {
    const storage = boardPreferenceStorage();
    saveMemberAgentPreference(storage, workspaceId, projectId, memberId, id);
    if (readMemberAgentPreference(storage, workspaceId, projectId, memberId) !== id) {
      setError('Die Auswahl konnte auf diesem Gerät nicht gespeichert werden.'); setNotice(''); return;
    }
    setSelected(id); setError(''); setNotice('Für deine nächsten Karten in diesem Projekt vorausgewählt.');
  }

  const profile = selected === null ? profiles?.[0] : profiles?.find(item => item.id === selected);
  return <>
    <TeamAgentSetupPanel workspaceId={workspaceId} projectId={projectId} memberId={memberId}
      onCheckoutChange={trackCheckout} onOpenTeam={onNavigate && (() => onNavigate('team'))} />
    <section className="shared-agent-choice" aria-label="Lokaler Kartenagent">
      <h3><Laptop size={17} aria-hidden="true" /> Dein Kartenagent</h3>
      <p>Diese Vorauswahl gilt für dich auf diesem Gerät. Installiere das Programm lokal und melde dich bei Bedarf dort an.</p>
      {profiles ? <div className="shared-agent-controls">
        {profiles.length ? <label>Profil für dieses Projekt
          <select value={profile?.id ?? ''} onChange={event => choose(event.currentTarget.value)}>
            {!profile && <option value="" disabled>Profil nicht mehr verfügbar</option>}
            {profiles.map(item => <option key={item.id} value={item.id}>{agentOptionLabel(item)}</option>)}
          </select>
        </label> : <p>Noch kein aktives Geräteprofil.</p>}
        <MemberAgentProfile disabled={false} onSaved={item => {
          setProfiles(items => [...(items ?? []), item]);
          choose(item.id);
        }} />
      </div> : !error && <p role="status">Profile werden geladen …</p>}
      {error && <p role="alert" className="inline-error">{error}
        <button className="text-button" type="button" onClick={() => setReload(value => value + 1)}>Erneut laden</button>
      </p>}
      {notice && profile && <p role="status"><AgentIdentity agent={profile} /> · {notice}</p>}
      {checkoutReady && profile && <div className="shared-agent-next">
        <p>Öffne im Board eine Karte und wähle unter „Auf meinem Gerät ausführen“ die Aktion „Agent starten“.</p>
        {onNavigate && <button className="secondary-button" type="button" onClick={() => onNavigate('board')}>
          Zum Board <ArrowRight size={16} aria-hidden="true" />
        </button>}
      </div>}
    </section>
  </>;
}

type Props = Scope & { onOpenConversation?: OpenConversation; onNavigate?: Navigate };

function ProjectAgents({ workspaceId, projectId, expectedMemberId, onOpenConversation, onNavigate }: Props) {
  const [access, setAccess] = useState<Access | null>(null);
  const [error, setError] = useState('');
  const [reload, setReload] = useState(0);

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

  const automatic = access?.board.columns.filter(column => column.startsAgent) ?? [];
  return <div className="standard-page agent-overview">
    <header className="agent-overview-heading"><h2>Agenten</h2>
      <button className="icon-button" aria-label="Teamzugriff aktualisieren" title="Teamzugriff aktualisieren" type="button"
        onClick={() => { setError(''); setAccess(null); setReload(value => value + 1); }}><RefreshCw size={16} aria-hidden="true" /></button>
    </header>
    {error ? <p className="inline-error" role="alert">{error}</p> : !access ? <p role="status">Teamzugriff wird geprüft …</p> :
      <div key={JSON.stringify([access.memberId, access.roleRevision])}>
        {access.deviceManager ? <DeviceTeamManager workspaceId={workspaceId} projectId={projectId}
          memberId={access.memberId} board={access.board} profileOnly /> :
          <TeamManagerSettingsPanel workspaceId={workspaceId} expectedMemberId={access.memberId} isOwner={access.owner} localOwner={false} />}
        <ConversationAssignments projectId={projectId} team={access} onOpen={onOpenConversation} showPrograms />
        {access.canStart ? <MemberProfileChoice {...access} onNavigate={onNavigate} /> : <div className="shared-agent-next">
          <p>Für eigene Kartenläufe brauchst du Bearbeitungszugang und die Freigabe „Agentenstart“.
            Bitte den Team-Owner, deine Rechte für dieses Projekt zu prüfen.</p>
          {onNavigate && <button type="button" className="text-button" onClick={() => onNavigate('team')}>
            Team öffnen <ArrowRight size={16} aria-hidden="true" />
          </button>}
        </div>}
        <section className="shared-agent-scope">
          <h3><Workflow size={17} aria-hidden="true" /> Automatischer Start auf dem Board</h3>
          {automatic.length ? <ul>{automatic.map(column => <li key={column.id}>{column.name}</li>)}</ul>
            : <p>Für keine sichtbare Spalte ist ein automatischer Agentenstart gemeldet.</p>}
          <p>Die Teamansicht zeigt die freigegebenen Spalten. Die Workflow-Schritte und lokalen Profile anderer Mitglieder bleiben privat.</p>
        </section>
      </div>}
  </div>;
}

export function SharedAgentView(props: Props) {
  return <ProjectAgents key={JSON.stringify([props.workspaceId, props.projectId, props.expectedMemberId])} {...props} />;
}
