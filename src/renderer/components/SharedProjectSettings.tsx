import { useState } from 'react';
import { ArrowRight, Bot, ChevronRight, Folder, Network, ShieldCheck } from 'lucide-react';
import type { LanguagePreference } from '../language';
import type { View } from '../project-views';
import type { SharedProjectTarget } from '../use-team-projects';
import { useTeamProjectRead, type TeamProjectAccess, type TeamReadScope } from './useTeamProjectRead';
import { TeamReviewSettings } from './TeamReviewSettings';
import { ClaudeCommandSettings } from './ClaudeCommands';
import { SettingGroup, SettingIcon } from './SettingRows';
import { settingsCopy } from './settings-language';
import { sectionName, settingsSectionText } from './settings-section-language';
import { SharedAgentView } from './SharedAgentView';
import { agentSetup } from './AgentSetup';
import { teamManagerSetup } from './TeamManagerSettingsPanel';
import { SettingsScope } from './SettingsSearch';
import { namedProjectOwner, TeamProjectProfile } from './TeamProjectProfile';
import './shared-project-settings.css';

export const sharedSettingsSections = ['team', 'agents', 'checks', 'workflows'] as const;
type Section = typeof sharedSettingsSections[number];

const rights = ['canEditDraft', 'canManageTask', 'canProposePlan', 'canAcceptPlan', 'canStartAgent', 'canShareResult'] as const;

/** Read just the selected section. Administration stays in the corresponding project view. */
async function readSection(section: Section, scope: Required<TeamReadScope>, { member, project }: TeamProjectAccess) {
  if (section === 'team') {
    const members = await window.studio.teamProjectMembers(scope);
    const me = members.find(item => item.id === member.id);
    if (!me || me.role !== member.role) throw new Error();
    const ownerName = namedProjectOwner(members, me.id);
    const grants = {
      canEditDraft: project.canEditDraft && me.canEditDraft,
      canManageTask: project.canManageTask && me.canManageTask,
      canProposePlan: project.canProposePlan,
      canAcceptPlan: project.canAcceptPlan,
      canStartAgent: project.canStartAgent && me.canStartAgent,
      canShareResult: project.canShareResult && me.canShareResult !== false,
    };
    return { section, count: members.length, name: me.displayName, role: me.role, edit: me.projectAccess === 'edit',
      scope, projectName: project.name, archived: project.archived, grants, ownerName } as const;
  }
  if (section === 'checks') return { section, scope } as const;
  if (section === 'agents') {
    const manager = await window.studio.teamManagerSettings(scope.workspaceId, scope.expectedMemberId);
    if (manager.workspaceId !== scope.workspaceId) throw new Error();
    return { section, manager, scope } as const;
  }
  const board = await window.studio.teamBoard(scope);
  const automatic = board.columns.filter(column => column.startsAgent).length;
  const waiting = board.cards.filter(card => !card.completedAt && card.runGate?.dependencies.length && !card.runGate.canStart);
  return { section, pause: board.projectPauseState, truncated: board.truncated, waiting: waiting.length,
    automatic: board.columns.every(column => typeof column.startsAgent === 'boolean') ? automatic : null } as const;
}

export function SharedProjectSettings({ project, section, language, onOpen, onOpenChecks, onNavigate }: {
  project: SharedProjectTarget; section: Section; language: LanguagePreference; onOpen?: () => void;
  onOpenChecks?: () => void; onNavigate?: (view: View) => void;
}) {
  const { data, error, refresh } = useTeamProjectRead(project, (scope, access) => readSection(section, scope, access));
  const t = settingsCopy[language];
  const labels = settingsSectionText(language);
  const [roles, setRoles] = useState(false);
  const action = {
    team: data?.section === 'team' && data.role === 'owner'
      ? t.manageTeam : t.viewTeam,
    agents: t.viewAgents,
    checks: sectionName('checks', language),
    workflows: t.openWorkflows,
  };
  return <div className="shared-project-settings">
    <div className="app-settings-panel-heading">
      <h3>{sectionName(section, language)}</h3>
      {onOpen && data && <button className="secondary-button" type="button" onClick={onOpen}>
        {action[section]} <ArrowRight size={16} aria-hidden="true" />
      </button>}
      <SettingsScope scope={section === 'checks' ? 'device' : 'team'} language={language} />
    </div>
    {error ? <div role="alert">
      {t.accessError}
      <button type="button" className="text-button" onClick={refresh}>{t.retry}</button>
    </div> : !data ? <p role="status">{t.checkingAccess}</p>
      : data.section === 'checks' ? <TeamReviewSettings profiles scope={{ projectId: data.scope.projectId,
        team: { workspaceId: data.scope.workspaceId, expectedMemberId: data.scope.expectedMemberId } }} />
      : data.section === 'team' ? <>
        {!data.archived && <div className="setting-group shared-project-profile"><SettingIcon icon={Folder} /><TeamProjectProfile scope={data.scope} name={data.projectName} onSaved={refresh}
          editable={data.role === 'owner' && data.edit} showContact ownerName={data.ownerName} /></div>}
        <SettingGroup icon={ShieldCheck} title={t.yourPermissions} hint={<><bdi>{data.name}</bdi> · {t[data.role]}</>}
          action={<span className="setting-saved">{data.count === 1 ? t.oneMember : t.memberCount.replace('{count}', String(data.count))}</span>}><dl>{rights.map(right => {
          const granted = data.edit && data.grants[right];
          return <div key={right}><dt>{t[right]}</dt><dd data-granted={granted}>{granted ? t.yes : t.no}</dd></div>;
        })}</dl></SettingGroup>
      </> : data.section === 'agents' ? <>
        <SettingGroup icon={Bot} title={t.agentsTitle} hint={labels('teamRoleScope')} className="agent-role-settings"><dl>
          <div><dt>{t.manager}</dt>
            <dd>{data.manager.agentId ? <>
              <bdi>{data.manager.agentName ? agentSetup(teamManagerSetup(data.manager), language) : t.selected}</bdi>
              {data.manager.agentEnabled === false && t.disabled}
            </> : t.noProfile}</dd>
          </div>
          <div><dt>{t.questions}</dt>
            <dd>{data.manager.repliesSupported === false ? t.noReplies
              : data.manager.agentId && data.manager.memberQuestionsEnabled && data.manager.agentEnabled !== false
                ? t.planningPermission : t.no}</dd>
          </div>
        </dl>
          <button type="button" className="role-trigger" aria-expanded={roles} onClick={() => setRoles(!roles)}>
            <ChevronRight size={16} aria-hidden />{labels('roleSetup')}</button>
          {roles && <SharedAgentView {...data.scope} settingsOnly onOpenConversation={onNavigate} onNavigate={onNavigate} />}
          {onOpenChecks && <button className="role-trigger" type="button" onClick={onOpenChecks}>
            <ArrowRight size={16} aria-hidden />{labels('reviewers')}</button>}
        </SettingGroup>
        <ClaudeCommandSettings projectId={project.projectId} language={language} />
      </> : <>
        <SettingGroup icon={Network} title={t.workflowsTitle} hint={t.workflowHint}><dl>
          <div><dt>{t.pause}</dt>
            <dd>{data.pause === 'requested' ? t.requested : data.pause === 'paused' ? t.yes : t.no}</dd>
          </div>
          {data.automatic !== null && <div><dt>{t.automatic}</dt>
            <dd>{data.automatic}</dd></div>}
          <div><dt>{t.waiting}</dt>
            <dd>{data.waiting}</dd></div>
        </dl></SettingGroup>
        {data.truncated && <p role="status">{t.truncated}</p>}
      </>}
  </div>;
}
