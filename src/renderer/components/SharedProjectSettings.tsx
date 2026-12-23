import { ArrowRight, LockKeyhole } from 'lucide-react';
import { useRef, useState } from 'react';
import { validProfileName } from '../../shared/team-profile';
import type { LanguagePreference } from '../language';
import type { SharedProjectTarget } from '../use-team-projects';
import { useTeamProjectRead, type TeamProjectAccess, type TeamReadScope } from './useTeamProjectRead';
import { settingsCopy } from './settings-language';
import { SettingsScope } from './SettingsSearch';
import { PersonalPrompts } from './PersonalPrompts';
import { personalPromptText } from './personal-prompt-language';
import { teamPromptText } from './team-prompt-language';
import { TeamProjectProfile } from './TeamProjectProfile';
import './shared-project-settings.css';

export const sharedSettingsSections = ['team', 'agents', 'workflows'] as const;
type Section = typeof sharedSettingsSections[number];

const rights = ['canEditDraft', 'canManageTask', 'canProposePlan', 'canAcceptPlan', 'canStartAgent', 'canShareResult'] as const;

/** Read just the selected section. Administration stays in the corresponding project view. */
async function readSection(section: Section, scope: Required<TeamReadScope>, { member, project }: TeamProjectAccess) {
  if (section === 'team') {
    const members = await window.studio.teamProjectMembers(scope);
    const me = members.find(item => item.id === member.id);
    if (!me || me.role !== member.role) throw new Error();
    const owners = members.filter(item => item.role === 'owner');
    const owner = owners.length === 1 ? owners[0] : undefined;
    const ownerName = owner && owner.id !== me.id && owner.projectAccess === 'edit' &&
      validProfileName(owner.displayName) ? owner.displayName : undefined;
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

export function TeamPersonalPrompts({ scope, name, language }: {
  scope: Required<TeamReadScope> | { projectId: string }; name: string; language: LanguagePreference;
}) {
  const [open, setOpen] = useState<Required<TeamReadScope>>();
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const t = personalPromptText(language);
  async function show() {
    if ('workspaceId' in scope) return setOpen(scope);
    // A project hosted here only appears in the local switcher. Resolve its owner on demand.
    setLoading(true);
    setFailed(false);
    try {
      const hosted = await window.studio.hostedTeamProject(scope.projectId);
      const owners = hosted?.members.filter(m => m.role === 'owner' && m.revokedAt === null);
      if (!hosted || hosted.projectId !== scope.projectId || !owners || owners.length !== 1 ||
          owners[0]!.workspaceId !== hosted.workspaceId) return setFailed(true);
      setOpen({ projectId: scope.projectId, workspaceId: hosted.workspaceId, expectedMemberId: owners[0]!.id });
    } catch { setFailed(true); }
    finally { setLoading(false); }
  }
  return <>
    <p>
      <button ref={trigger} type="button" className="secondary-button" aria-haspopup="dialog" disabled={loading} onClick={() => void show()}>
        <LockKeyhole size={15} aria-hidden="true" /> {t('library')}
      </button>{' '}
      <small>{t('scope')}. {teamPromptText(language)('sharing')}</small>
    </p>
    {failed && <p role="alert">{t('unavailable')}</p>}
    {open && <PersonalPrompts scope={{ projectId: open.projectId, team: {
      workspaceId: open.workspaceId, expectedMemberId: open.expectedMemberId,
    } }} project={name} blocked={false} close={() => { setOpen(undefined); trigger.current?.focus(); }} />}
  </>;
}

export function SharedProjectSettings({ project, section, language, onOpen }: {
  project: SharedProjectTarget; section: Section; language: LanguagePreference; onOpen?: () => void;
}) {
  const { data, error, refresh } = useTeamProjectRead(project, (scope, access) => readSection(section, scope, access));
  const t = settingsCopy[language];
  const title = {
    team: t.teamTitle,
    agents: t.agentsTitle,
    workflows: t.workflowsTitle,
  };
  const action = {
    team: data?.section === 'team' && data.role === 'owner'
      ? t.manageTeam : t.viewTeam,
    agents: t.viewAgents,
    workflows: t.openWorkflows,
  };
  return <div className="shared-project-settings">
    <div className="app-settings-panel-heading">
      <h3>{title[section]}</h3>
      {onOpen && data && <button className="secondary-button" type="button" onClick={onOpen}>
        {action[section]} <ArrowRight size={16} aria-hidden="true" />
      </button>}
      <SettingsScope scope="team" language={language} />
    </div>
    {error ? <div role="alert">
      {t.accessError}
      <button type="button" className="text-button" onClick={refresh}>{t.retry}</button>
    </div> : !data ? <p role="status">{t.checkingAccess}</p>
      : data.section === 'team' ? <>
        {!data.archived && <TeamProjectProfile scope={data.scope} name={data.projectName} onSaved={refresh}
          editable={data.role === 'owner' && data.edit} showContact ownerName={data.ownerName} />}
        {!data.archived && typeof window.studio.personalPrompts === 'function' &&
          <TeamPersonalPrompts key={data.scope.expectedMemberId} scope={data.scope} name={data.projectName} language={language} />}
        <p>{data.count === 1 ? t.oneMember : t.memberCount.replace('{count}', String(data.count))}</p>
        <h4>{t.yourPermissions} · <bdi>{data.name}</bdi> · {t[data.role]}</h4>
        <dl>{rights.map(right => {
          const granted = data.edit && data.grants[right];
          return <div key={right}><dt>{t[right]}</dt><dd data-granted={granted}>{granted ? t.yes : t.no}</dd></div>;
        })}</dl>
      </> : data.section === 'agents' ? <>
        <p>{t.profilesHint}</p>
        <dl>
          <div><dt>{t.manager}</dt>
            <dd>{data.manager.agentId ? <>
              <bdi>{data.manager.agentName ?? t.selected}</bdi>
              {data.manager.agentEnabled === false && t.disabled}
            </> : t.noProfile}</dd>
          </div>
          <div><dt>{t.questions}</dt>
            <dd>{data.manager.repliesSupported === false ? t.noReplies
              : data.manager.agentId && data.manager.memberQuestionsEnabled && data.manager.agentEnabled !== false
                ? t.planningPermission : t.no}</dd>
          </div>
        </dl>
      </> : <>
        <p>{t.workflowHint}</p>
        <dl>
          <div><dt>{t.pause}</dt>
            <dd>{data.pause === 'requested' ? t.requested : data.pause === 'paused' ? t.yes : t.no}</dd>
          </div>
          {data.automatic !== null && <div><dt>{t.automatic}</dt>
            <dd>{data.automatic}</dd></div>}
          <div><dt>{t.waiting}</dt>
            <dd>{data.waiting}</dd></div>
        </dl>
        {data.truncated && <p role="status">{t.truncated}</p>}
      </>}
  </div>;
}
