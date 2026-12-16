import { ArrowRight } from 'lucide-react';
import type { LanguagePreference } from '../language';
import type { SharedProjectTarget } from '../use-team-projects';
import { useTeamProjectRead, type TeamProjectAccess, type TeamReadScope } from './useTeamProjectRead';
import './shared-project-settings.css';

export const sharedSettingsSections = ['team', 'agents', 'workflows'] as const;
type Section = typeof sharedSettingsSections[number];

const roleNames = {
  owner: { de: 'Owner', en: 'Owner' }, admin: { de: 'Admin', en: 'Admin' },
  editor: { de: 'Mitglied', en: 'Member' }, developer: { de: 'Entwicklung', en: 'Developer' },
  viewer: { de: 'Ansicht', en: 'Viewer' },
};
const rights = [
  { key: 'canEditDraft', de: 'Entwürfe bearbeiten', en: 'Edit drafts' },
  { key: 'canManageTask', de: 'Aufgaben verwalten', en: 'Manage tasks' },
  { key: 'canProposePlan', de: 'Pläne vorschlagen', en: 'Propose plans' },
  { key: 'canAcceptPlan', de: 'Pläne freigeben', en: 'Approve plans' },
  { key: 'canStartAgent', de: 'Agenten starten', en: 'Start agents' },
  { key: 'canShareResult', de: 'Ergebnisse teilen', en: 'Share results' },
] as const;

/** Read just the selected section. Administration stays in the corresponding project view. */
async function readSection(section: Section, scope: Required<TeamReadScope>, { member, project }: TeamProjectAccess) {
  if (section === 'team') {
    const members = await window.studio.teamProjectMembers(scope);
    const me = members.find(item => item.id === member.id);
    if (!me || me.role !== member.role) throw new Error();
    const grants = {
      canEditDraft: project.canEditDraft && me.canEditDraft,
      canManageTask: project.canManageTask && me.canManageTask,
      canProposePlan: project.canProposePlan,
      canAcceptPlan: project.canAcceptPlan,
      canStartAgent: project.canStartAgent && me.canStartAgent,
      canShareResult: project.canShareResult && me.canShareResult !== false,
    };
    return { section, count: members.length, name: me.displayName, role: me.role, edit: me.projectAccess === 'edit', grants } as const;
  }
  if (section === 'agents') {
    const manager = await window.studio.teamManagerSettings(scope.workspaceId, scope.expectedMemberId);
    if (manager.workspaceId !== scope.workspaceId) throw new Error();
    return { section, manager } as const;
  }
  const board = await window.studio.teamBoard(scope);
  const automatic = board.columns.filter(column => column.startsAgent).length;
  const waiting = board.cards.filter(card => !card.completedAt && card.runGate?.dependencies.length && !card.runGate.canStart);
  return { section, pause: board.projectPauseState, truncated: board.truncated, waiting: waiting.length,
    automatic: board.columns.every(column => typeof column.startsAgent === 'boolean') ? automatic : null } as const;
}

export function SharedProjectSettings({ project, section, language, onOpen }: {
  project: SharedProjectTarget; section: Section; language: LanguagePreference; onOpen?: () => void;
}) {
  const { data, error, refresh } = useTeamProjectRead(project, (scope, access) => readSection(section, scope, access));
  const en = language === 'en';
  const title = {
    team: en ? 'Members & permissions' : 'Mitglieder & Rechte',
    agents: en ? 'Agents & team manager' : 'Agenten & Team-Manager',
    workflows: en ? 'Coordinate cards' : 'Karten koordinieren',
  };
  const action = {
    team: data?.section === 'team' && data.role === 'owner'
      ? (en ? 'Manage team' : 'Team verwalten') : (en ? 'View members' : 'Mitglieder öffnen'),
    agents: en ? 'Open agents' : 'Agenten öffnen',
    workflows: en ? 'Open workflows' : 'Workflows öffnen',
  };
  const yes = en ? 'Yes' : 'Ja';
  const no = en ? 'No' : 'Nein';
  return <div className="shared-project-settings">
    <div className="app-settings-panel-heading">
      <h3>{title[section]}</h3>
      {onOpen && data && <button className="secondary-button" type="button" onClick={onOpen}>
        {action[section]} <ArrowRight size={16} aria-hidden="true" />
      </button>}
    </div>
    {error ? <div role="alert">
      {en ? 'Unable to confirm access. Check your connection and team account.' : error}
      <button type="button" className="text-button" onClick={refresh}>{en ? 'Retry' : 'Erneut prüfen'}</button>
    </div> : !data ? <p role="status">{en ? 'Checking project access…' : 'Projektzugriff wird geprüft…'}</p>
      : data.section === 'team' ? <>
        <p>{en ? `${data.count} ${data.count === 1 ? 'person has' : 'people have'} access to this project.`
          : `${data.count} ${data.count === 1 ? 'Person hat' : 'Personen haben'} Zugriff auf dieses Projekt.`}</p>
        <h4>{en ? 'Your permissions' : 'Deine Rechte'} · <bdi>{data.name}</bdi> · {roleNames[data.role][language]}</h4>
        <dl>{rights.map(right => {
          const granted = data.edit && data.grants[right.key];
          return <div key={right.key}><dt>{right[language]}</dt><dd data-granted={granted}>{granted ? yes : no}</dd></div>;
        })}</dl>
      </> : data.section === 'agents' ? <>
        <p>{en ? 'Open Agents to view the manager and choose conversation profiles for this device.'
          : 'Unter „Agenten“ findest du den Manager und wählst die Gesprächsprofile für dieses Gerät.'}</p>
        <dl>
          <div><dt>{en ? 'Fixed team manager' : 'Fester Team-Manager'}</dt>
            <dd>{data.manager.agentId ? <>
              <bdi>{data.manager.agentName ?? (en ? 'Profile selected' : 'Profil gewählt')}</bdi>
              {data.manager.agentEnabled === false && (en ? ' · disabled' : ' · deaktiviert')}
            </> : en ? 'No shared profile selected' : 'Kein gemeinsames Profil gewählt'}</dd>
          </div>
          <div><dt>{en ? 'Questions from members' : 'Fragen von Mitgliedern'}</dt>
            <dd>{data.manager.repliesSupported === false ? (en ? 'Team replies unavailable' : 'Teamantworten nicht verfügbar')
              : data.manager.agentId && data.manager.memberQuestionsEnabled && data.manager.agentEnabled !== false
                ? (en ? 'With planning permission' : 'Mit Planungsrecht') : no}</dd>
          </div>
        </dl>
      </> : <>
        <p>{en ? 'Check the order and dependencies between cards. Choose which manager suggestions to accept.'
          : 'Prüfe Reihenfolge und Abhängigkeiten der Karten. Entscheide, welche Vorschläge des Managers du übernimmst.'}</p>
        <dl>
          <div><dt>{en ? 'Project pause' : 'Projektpause'}</dt>
            <dd>{data.pause === 'requested' ? (en ? 'Requested' : 'Angefordert') : data.pause === 'paused' ? yes : no}</dd>
          </div>
          {data.automatic !== null && <div><dt>{en ? 'Columns with automatic start' : 'Spalten mit Autostart'}</dt>
            <dd>{data.automatic}</dd></div>}
          <div><dt>{en ? 'Cards waiting on prerequisites' : 'Karten mit offenen Voraussetzungen'}</dt>
            <dd>{data.waiting}</dd></div>
        </dl>
        {data.truncated && <p role="status">{en ? 'Only the first 200 cards were checked.' : 'Nur die ersten 200 Karten wurden geprüft.'}</p>}
      </>}
  </div>;
}
