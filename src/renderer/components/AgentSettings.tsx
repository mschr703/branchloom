import { useEffect, useState, type ReactNode } from 'react';
import { ArrowRight, Bot, ChevronRight, UsersRound } from 'lucide-react';
import { keptAgents } from '../../shared/agent-removal';
import type { AgentPreset, Column, ProjectSnapshot } from '../../shared/types';
import type { LanguagePreference } from '../language';
import { boardLabels } from '../board-language';
import { AgentIdentity, agentKindName, agentRoleName } from './AgentIdentity';
import { AgentSetupLine } from './AgentSetup';
import { ConversationAssignments, type OpenConversation } from './ConversationAssignments';
import { RoleLibraryPanel } from './RoleLibraryPanel';
import { TeamManagerSettingsPanel } from './TeamManagerSettingsPanel';
import { quickPromptText } from './quick-prompt-language';
import { SettingGroup, SettingSwitch } from './SettingRows';
import { settingsCopy } from './settings-language';
import { settingsSectionText } from './settings-section-language';
import './agent-overview.css';
import './agent-settings.css';

export type LocalAgentRoles = {
  snapshot: Pick<ProjectSnapshot, 'project' | 'team' | 'columns'>;
  /** The board owns saving, validation and the rules of the column. */
  editColumn: (column: Column, agents: AgentPreset[]) => ReactNode;
};

function ColumnRoles({ roles: { snapshot, editColumn }, agents, language }: {
  roles: LocalAgentRoles; agents: AgentPreset[]; language: LanguagePreference;
}) {
  const [editing, setEditing] = useState('');
  const t = settingsSectionText(language);
  const columns = snapshot.columns.filter(column => column.projectId === snapshot.project.id).sort((a, b) => a.position - b.position);
  if (!columns.length) return null;
  return <details className="settings-column-roles">
    <summary>{t('cardRoles')}</summary>
    <p>{t('cardRoleHint')}</p>
    {columns.map(column => {
      const profile = agents.find(agent => agent.id === column.agentId);
      const open = editing === column.id;
      return <div key={column.id}>
        <button type="button" className="role-line" aria-expanded={open} onClick={() => setEditing(open ? '' : column.id)}>
          <ChevronRight size={16} aria-hidden /><strong>{column.name}</strong>
          {profile ? <><AgentSetupLine name={profile.name} kind={profile.kind} model={column.model ?? profile.model} effort={column.effort} />
            {!profile.enabled && settingsCopy[language].disabled}</> : boardLabels(language)('noAgentYet')}
        </button>
        {open && editColumn(column, agents)}
      </div>;
    })}
  </details>;
}

export function AgentSettings({ language, projectId, roles, onOpen, onChanged, onOpenChecks, onNavigate }: {
  language: LanguagePreference; projectId?: string; roles?: LocalAgentRoles;
  onOpen?: () => void; onChanged?: () => void; onOpenChecks?: () => void; onNavigate?: OpenConversation;
}) {
  const t = settingsSectionText(language), words = quickPromptText(language);
  const [agents, setAgents] = useState<AgentPreset[] | null>();
  const [saving, setSaving] = useState('');
  const [failed, setFailed] = useState(false);
  const [version, setVersion] = useState(0);
  useEffect(() => {
    let live = true;
    void window.studio.agents().then(all => { if (live) setAgents(keptAgents(all)); }).catch(() => { if (live) setAgents(null); });
    return () => { live = false; };
  }, [version]);

  async function enable(agent: AgentPreset, enabled: boolean) {
    setSaving(agent.id); setFailed(false);
    try {
      const saved = await window.studio.saveAgent({ ...agent, enabled });
      setAgents(current => current?.map(item => item.id === saved.id ? saved : item));
      onChanged?.();
    } catch { setFailed(true); }
    finally { setSaving(''); }
  }

  const team = roles?.snapshot.team;
  return <>
    {projectId && agents && <SettingGroup icon={UsersRound} title={t('roleSettings')} hint={t('roleScope')} className="agent-role-settings">
      <div className="agent-overview">
        {team && <TeamManagerSettingsPanel key={team.workspaceId} workspaceId={team.workspaceId} isOwner profiles={agents} />}
        <ConversationAssignments projectId={projectId} agents={agents} onOpen={onNavigate} managerLabel={t('privateManager')} showPrograms />
        {roles && <ColumnRoles roles={roles} language={language} agents={agents} />}
        {onOpenChecks && <button className="role-trigger" type="button" onClick={onOpenChecks}>
          <ArrowRight size={16} aria-hidden />{t('reviewers')}</button>}
        <RoleLibraryPanel projectId={projectId} reload={version} />
      </div>
    </SettingGroup>}
    <SettingGroup icon={Bot} title={t('agentsTitle')} hint={t('agentsHint')} className="agent-settings" action={
      <button type="button" className="secondary-button" onClick={onOpen} disabled={!onOpen}>{settingsCopy[language].openAgents} <ArrowRight size={15} aria-hidden="true" /></button>}>
      {agents === null ? <p role="alert">{t('agentsUnread')}{' '}<button type="button" className="text-button" onClick={() => setVersion(value => value + 1)}>{words('retry')}</button></p>
        : !agents ? <p role="status">{t('agentsLoading')}</p>
          : agents.length ? agents.map(agent => <SettingSwitch key={agent.id} name={`agent-${agent.id}`} checked={agent.enabled} disabled={Boolean(saving)} onChange={enabled => void enable(agent, enabled)}
            label={<AgentIdentity agent={agent} />} hint={[agentKindName(agent.kind, language), agentRoleName(agent.role, language), agent.model].filter(Boolean).join(' · ')} />)
            : <p>{t('noAgents')}</p>}
      {failed && <p role="alert">{t('saveFailed')}</p>}
    </SettingGroup>
  </>;
}
