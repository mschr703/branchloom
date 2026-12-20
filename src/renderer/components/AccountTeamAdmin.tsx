import { SavePlanCopy } from './TeamPlanFile';
import { useState } from 'react';
import { ArrowUpRight, FolderPlus, Settings2, UserPlus, Users, Workflow } from 'lucide-react';
import { languageText } from '../language';
import { useUiLanguage } from '../ui-language';
import { accountText } from './account-language';
import { teamAccessText } from './team-access-language';
import { teamProjectText } from './team-project-language';
import { InvitationCapacity, useInvitationCapacity } from './TeamInvitation';
import { TeamWorkspaceSettings } from './TeamWorkspaceSettings';
import { ManagedTeamProjects } from './ManagedTeamProjects';
import type { AccountTeam } from './AccountDirectory';

type Section = 'projects' | 'invite' | 'rights';
export function AccountTeamAdmin({ team, add, open, busy, onChanged }: {
  team: AccountTeam; add: () => void; open: (id: string, area: 'members' | 'manager') => void;
  busy: (working: boolean) => void; onChanged: () => void;
}) {
  const language = useUiLanguage();
  const t = accountText(language);
  const a = teamAccessText[language];
  const p = teamProjectText[language];
  const [section, setSection] = useState<Section>('projects');
  const [id, setId] = useState(team.projects[0]?.id);
  const managed = team.source === 'personal' || team.source === 'cloud';
  const state = useInvitationCapacity(team.workspaceId, managed);
  const project = team.projects.find(item => item.id === id);
  const picker = <label>{p.project}
    <select value={project?.id ?? ''} onChange={event => setId(event.currentTarget.value)}>
      {!project && <option value="">{p.chooseProject}</option>}
      {team.projects.map(item => <option value={item.id} key={item.id}>{item.name}</option>)}
    </select>
  </label>;
  return <section className="team-admin account-form">
    <div className="account-primary"><strong>{team.label ?? team.workspaceName}</strong>
      <small>{managed ? 'Cloud' : t('onDevice')} · {t('owner')}</small>
    </div>
    <nav aria-label={t('manage')} className="team-admin-tabs">
      <button type="button" aria-pressed={section === 'projects'} onClick={() => setSection('projects')}>{languageText(language, 'projects')}</button>
      <button type="button" aria-pressed={section === 'invite'} onClick={() => setSection('invite')}><UserPlus size={15} />{p.invite}</button>
      <button type="button" aria-pressed={section === 'rights'} onClick={() => setSection('rights')}><Settings2 size={15} />{p.permissions}</button>
    </nav>
    {section === 'projects' ? <>
      {managed && <InvitationCapacity state={state} />}
      <button className="secondary-button" type="button" onClick={add}><FolderPlus size={16} />{t('add')}</button>
      {managed && <ManagedTeamProjects workspaceId={team.workspaceId} expectedMemberId={team.memberId}
        projectId={team.projects[0]?.id ?? ''} expanded visible offline={false}
        onWorking={busy} onChanged={onChanged} />}
      <SavePlanCopy key={[team.workspaceId, team.memberId].join('/')} team={team} busy={busy} />
      {team.projects.map(item => <div key={item.id} className="account-line team-admin-project">
        <strong className="account-primary">{item.name}</strong>
        <button type="button" className="text-button" onClick={() => open(item.id, 'members')}>
          <Users size={15} />{p.members}<ArrowUpRight size={13} /></button>
        <button type="button" className="text-button" onClick={() => open(item.id, 'manager')}>
          <Workflow size={15} />{p.manager}<ArrowUpRight size={13} /></button>
      </div>)}
    </> : <>
      {picker}
      {project && <TeamWorkspaceSettings key={section + project.id} mode={section} projectId={project.id}
        workspaceId={team.workspaceId} projectName={project.name} onBusyChange={busy} />}
    </>}
  </section>;
}
