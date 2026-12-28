import { Fragment, useContext, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { Bell, Bot, CirclePlay, CircleUserRound, Columns3, FileDiff, FolderGit2, GitBranch, Globe2, Info, Keyboard, Languages, ListChecks, Mic, Palette, ShieldCheck, SquareTerminal,
  UsersRound, Zap, type LucideIcon } from 'lucide-react';
import type { Project } from '../../shared/types';
import { LANGUAGE_OPTIONS, languageText, type LanguagePreference } from '../language';
import { settingsCopy } from './settings-language';
import { viewName, type View } from '../project-views';
import type { SettingPlace, SettingScope } from '../settings-search';
import { settingsSearchText } from '../settings-search-language';
import type { ThemePreference } from '../theme';
import type { SharedProjectTarget } from '../use-team-projects';
import { AccountActions } from './AccountEntry';
import { AppInfo } from './AppInfo';
import { AgentSettings, type LocalAgentRoles } from './AgentSettings';
import { AgentBrowserSettings } from './AgentBrowserSettings';
import { DiffSettings } from './DiffSettings';
import { DesignCheckSettings } from './DesignCheckSettings';
import { DeviceRunLimitSettings } from './DeviceRunLimit';
import { NotificationSettingsPlace } from './NotificationSettings';
import { HostedPromptSettings, PromptSettings, SharedPromptSettings } from './PromptSettings';
import { sectionName, settingsSectionText } from './settings-section-language';
import { TerminalSettings } from './TerminalSettings';
import { LocalWorkflowSettings } from './LocalWorkflowSettings';
import { ProjectAgentRights } from './ProjectAgentRights';
import { ProjectDirectReviewRoute } from './ProjectDirectReviewRoute';
import { ProjectGitDefaults } from './ProjectGitDefaults';
import { SharedProjectSettings, sharedSettingsSections } from './SharedProjectSettings';
import { SettingsScope, SettingsSearch, useSettingJump, type SectionPlace } from './SettingsSearch';
import { TeamBoardShare } from './TeamBoardShare';
import { SettingIcon } from './SettingRows';
import { ThemeSettings } from './ThemeSettings';
import { PerformanceSettings } from './PerformanceSettings';
import { ShortcutSettings } from './ShortcutSettings';
import { BoardSizeSettings } from './BoardSizeSettings';
import { VoiceInputSettings } from './VoiceInputSettings';
import './app-language-settings.css';
import './settings-layout.css';

const deviceSections = ['app', 'board', 'runs', 'changes', 'terminal', 'notices', 'shortcuts', 'voice'] as const;
const appSections = ['updates'] as const;
const localSections = ['rights', 'browser', 'checks', 'git', 'prompts', 'agents', 'workflows', 'team'] as const;
const sharedSections = ['team', 'prompts', 'agents', 'checks', 'workflows'] as const;
export type SettingsSection = typeof deviceSections[number] | typeof appSections[number] | typeof localSections[number];

/** A section that is also a page of the project carries the symbol of that page. */
const icons: Record<SettingsSection, LucideIcon> = {
  rights: ShieldCheck, browser: Globe2, checks: ListChecks, git: FolderGit2, prompts: Zap, agents: Bot, workflows: GitBranch, team: UsersRound,
  app: Palette, board: Columns3, runs: CirclePlay, changes: FileDiff, terminal: SquareTerminal, notices: Bell, shortcuts: Keyboard, voice: Mic, updates: Info,
};

export function ProjectSettingsView({ project, teamLinked, sharedProject, agentRoles, language = 'de', onLanguageChange, onOpenAgents, onAgentsChanged, onOpenTeam,
  onOpenWorkflows, onNavigate, initialSection, initialTarget, theme = 'light', onThemeChange }: {
  project?: Project | null;
  /** This local project is also the source of a team board. */
  teamLinked?: boolean;
  sharedProject?: SharedProjectTarget;
  agentRoles?: LocalAgentRoles;
  language?: LanguagePreference;
  onLanguageChange?: (language: LanguagePreference) => void;
  onOpenAgents?: () => void;
  onAgentsChanged?: () => void;
  onOpenTeam?: () => void;
  onOpenWorkflows?: () => void;
  onNavigate?: (view: View) => void;
  initialSection?: SettingsSection;
  /** One setting in that section, as in `settingTargets`. */
  initialTarget?: string;
  theme?: ThemePreference;
  onThemeChange?: (theme: ThemePreference) => void;
}) {
  const t = settingsCopy[language];
  const first = sharedProject ? 'team' : 'app';
  const [selected, setSelected] = useState<SettingsSection>(initialSection ?? first);
  const s = settingsSectionText(language);
  const own: readonly SettingsSection[] = sharedProject ? sharedSections : project ? localSections : [];
  const groups = [{ name: s('groupProject'), sections: own }, { name: s('groupDevice'), sections: deviceSections as readonly SettingsSection[] },
    { name: s('groupApp'), sections: appSections as readonly SettingsSection[] }].filter(group => group.sections.length);
  const sections = groups.flatMap(group => group.sections);
  const active = sections.includes(selected) ? selected : first;
  const destinations = { checks: undefined, team: onOpenTeam, agents: onOpenAgents, workflows: onOpenWorkflows };
  const name = sharedProject ? sharedProject.projectName : project?.name;

  const account = useContext(AccountActions);
  const page = useRef<HTMLDivElement>(null);
  const [jump, setJump] = useState<SectionPlace | undefined>(initialSection && initialTarget ? { section: initialSection, target: initialTarget } : undefined);
  useSettingJump(page, jump);

  function openSetting(place: SettingPlace) {
    if ('section' in place) { setSelected(place.section); setJump({ ...place }); }
    else if ('view' in place) onNavigate?.(place.view);
    else account?.open({ page: 'teams' });
  }

  const openChecks = () => openSetting({ section: 'checks', target: '.project-design-check' });

  function moveSection(event: KeyboardEvent<HTMLElement>) {
    const currentIndex = sections.indexOf(active);
    const nextIndex = event.key === 'ArrowDown' || event.key === 'ArrowRight' ? (currentIndex + 1) % sections.length
      : event.key === 'ArrowUp' || event.key === 'ArrowLeft' ? (currentIndex - 1 + sections.length) % sections.length
        : event.key === 'Home' ? 0 : event.key === 'End' ? sections.length - 1 : -1;
    if (nextIndex < 0) return;
    event.preventDefault();
    setSelected(sections[nextIndex]!);
    event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]')[nextIndex]?.focus();
  }

  const panel = (section: SettingsSection, content: ReactNode, scope: SettingScope = 'device', hint?: string) =>
    <section key={section} id={`settings-panel-${section}`} className="app-settings-panel" role="tabpanel" aria-labelledby={`settings-tab-${section}`} hidden={active !== section}>
      <div className="app-settings-panel-heading"><h3>{sectionName(section, language)}</h3>{hint && <p>{hint}</p>}
        <SettingsScope scope={scope} language={language} path={scope === 'project' ? project?.path : undefined} /></div>
      {content}
    </section>;

  return <div ref={page} className="standard-page app-settings-page" data-shared={sharedProject ? 'true' : undefined}>
    <div className="view-header"><div>
      <h2>{viewName('settings', language)}</h2>
      <p>{name ? t.projectSettings.replace('{name}', () => name) : t.device}</p>
    </div>
    <SettingsSearch key={sharedProject ? JSON.stringify([sharedProject.workspaceId, sharedProject.projectId]) : project?.id ?? ''}
      source={sharedProject ? 'shared' : !project ? 'none' : teamLinked ? 'linked' : 'local'} language={language} onOpen={openSetting}
      canOpen={place => 'view' in place ? Boolean(onNavigate) : !('account' in place) || Boolean(account)} /></div>
    <div className="app-settings-layout">
      <div className="app-settings-side">
        <div className="app-settings-navigation" role="tablist" aria-orientation="vertical" aria-label={t.sections} onKeyDown={moveSection}>
          {groups.map(group => <Fragment key={group.name}>
            <span className="app-settings-group" role="presentation">{group.name}</span>
            {group.sections.map(section => {
              const Icon = icons[section];
              return <button key={section} id={`settings-tab-${section}`} role="tab" type="button" aria-selected={active === section}
                aria-controls={`settings-panel-${section}`} tabIndex={active === section ? 0 : -1} onClick={() => setSelected(section)}>
                <Icon size={17} strokeWidth={1.8} aria-hidden="true" />{sectionName(section, language)}</button>;
            })}
          </Fragment>)}
        </div>
        {/* A narrow window has no room for the list. */}
        <select className="app-settings-jump" aria-label={t.sections} value={active} onChange={event => setSelected(event.target.value as SettingsSection)}>
          {groups.map(group => <optgroup key={group.name} label={group.name}>{group.sections.map(section => <option key={section} value={section}>{sectionName(section, language)}</option>)}</optgroup>)}
        </select>
        {account && <button type="button" className="app-settings-account" onClick={() => account.open({ page: 'teams' })}>
          <CircleUserRound size={17} strokeWidth={1.8} aria-hidden="true" />{settingsSearchText(language)('account')}</button>}
      </div>
      <div className="app-settings-content">
        {panel('app', <>
          {onThemeChange ? <ThemeSettings theme={theme} language={language} onChange={onThemeChange} /> : null}
          <div className="app-language-settings"><SettingIcon icon={Languages} /><div><h4 id="app-language-heading">{languageText(language, 'language')}</h4><p>{languageText(language, 'languageHint')}</p></div>
            <fieldset aria-labelledby="app-language-heading"><legend className="sr-only">{languageText(language, 'language')}</legend>
              {LANGUAGE_OPTIONS.map(({ value, label }) => <label key={value} lang={value}>
                <input type="radio" name="app-language" value={value} checked={language === value}
                  onClick={language === value ? () => onLanguageChange?.(value) : undefined}
                  onChange={() => onLanguageChange?.(value)} />
                {label}
              </label>)}
            </fieldset>
          </div>
          <PerformanceSettings language={language} />
        </>)}
        {panel('board', active === 'board' && <BoardSizeSettings language={language} />)}
        {panel('runs', active === 'runs' && <DeviceRunLimitSettings language={language} />)}
        {panel('changes', active === 'changes' && <DiffSettings language={language} />)}
        {panel('terminal', active === 'terminal' && <TerminalSettings language={language} theme={theme} />)}
        {/* The bell fills this place, also while another section is open. So a search hit finds its setting at once. */}
        {panel('notices', <NotificationSettingsPlace />)}
        {panel('shortcuts', active === 'shortcuts' && <ShortcutSettings language={language} />)}
        {panel('voice', active === 'voice' && <VoiceInputSettings language={language} />)}
        {panel('updates', active === 'updates' && <AppInfo language={language} team={sharedProject} />)}
        {sharedProject ? panel('prompts', active === 'prompts' && <SharedPromptSettings project={sharedProject} language={language} />)
          : project && panel('prompts', active === 'prompts' && (teamLinked
            ? <HostedPromptSettings key={project.id} projectId={project.id} name={project.name} language={language} />
            : <PromptSettings key={project.id} scope={{ projectId: project.id }} name={project.name} language={language} />))}
        {sharedProject ? sharedSettingsSections.map(section =>
          <section key={section} id={`settings-panel-${section}`} className="app-settings-panel" role="tabpanel"
            aria-labelledby={`settings-tab-${section}`} hidden={active !== section}>
            {active === section && <SharedProjectSettings
              key={JSON.stringify([sharedProject.workspaceId, sharedProject.projectId, sharedProject.expectedMemberId])}
              project={sharedProject} section={section} language={language} onOpen={destinations[section]} onOpenChecks={openChecks} onNavigate={onNavigate} />}
          </section>) : project ? <>
          {panel('rights', <ProjectAgentRights key={project.id} projectId={project.id} language={language} onOpenAgents={onOpenAgents} />, 'project')}
          {panel('checks', active === 'checks' && <>
            <DesignCheckSettings key={`design-${project.id}`} projectId={project.id} />
            <ProjectDirectReviewRoute key={`direct-review-${project.id}`} projectId={project.id} language={language} />
          </>, 'project')}
          {panel('git', active === 'git' && <ProjectGitDefaults key={project.id} projectId={project.id} language={language} />, 'project')}
          {panel('agents', active === 'agents' && <AgentSettings key={project.id} projectId={project.id} language={language}
            roles={agentRoles?.snapshot.project.id === project.id ? agentRoles : undefined}
            onOpen={onOpenAgents} onChanged={onAgentsChanged} onOpenChecks={openChecks} onNavigate={onNavigate} />)}
          <section id="settings-panel-workflows" className="app-settings-panel" role="tabpanel" aria-labelledby="settings-tab-workflows" hidden={active !== 'workflows'}>
            {active === 'workflows' && <LocalWorkflowSettings key={project.id} projectId={project.id} path={project.path} language={language}
              onOpenWorkflows={onNavigate && (() => onNavigate('workflows'))} onOpenBoard={onNavigate && (() => onNavigate('board'))} />}
          </section>
          {panel('browser', <AgentBrowserSettings key={project.id} projectId={project.id} language={language} />, 'project', t.browserAccessHint)}
          {panel('team', <TeamBoardShare key={`team-board-${project.id}`} projectId={project.id} language={language} />, 'project', t.sharingHint)}
        </> : null}
      </div>
    </div>
  </div>;
}
