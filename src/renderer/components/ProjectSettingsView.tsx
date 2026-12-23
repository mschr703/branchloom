import { useContext, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import type { Project } from '../../shared/types';
import { LANGUAGE_OPTIONS, languageText, type LanguagePreference } from '../language';
import { settingsCopy } from './settings-language';
import { OPEN_NOTIFICATION_SETTINGS } from '../notification-preferences';
import type { View } from '../project-views';
import type { SettingPlace } from '../settings-search';
import type { ThemePreference } from '../theme';
import type { SharedProjectTarget } from '../use-team-projects';
import { AccountActions } from './AccountEntry';
import { AgentBrowserSettings } from './AgentBrowserSettings';
import { DesignCheckSettings } from './DesignCheckSettings';
import { DeviceRunLimitSettings } from './DeviceRunLimit';
import { LocalWorkflowSettings } from './LocalWorkflowSettings';
import { ProjectAgentRights } from './ProjectAgentRights';
import { ProjectDirectReviewRoute } from './ProjectDirectReviewRoute';
import { ProjectGitDefaults } from './ProjectGitDefaults';
import { SharedProjectSettings, sharedSettingsSections, TeamPersonalPrompts } from './SharedProjectSettings';
import { ReleaseBuildInfo } from './ReleaseBuildInfo';
import { revealSetting, SettingsScope, SettingsSearch } from './SettingsSearch';
import { TeamBoardShare } from './TeamBoardShare';
import { ThemeSettings } from './ThemeSettings';
import { PerformanceSettings } from './PerformanceSettings';
import { ShortcutSettings } from './ShortcutSettings';
import { BoardSizeSettings } from './BoardSizeSettings';
import { VoiceInputSettings } from './VoiceInputSettings';
import './app-language-settings.css';

export type SettingsSection = 'app' | 'shortcuts' | 'voice' | 'project' | 'agents' | 'browser' | 'team' | 'workflows' | 'updates';

export function ProjectSettingsView({ project, teamLinked, sharedProject, language = 'de', onLanguageChange, onOpenAgents, onOpenTeam,
  onOpenWorkflows, onNavigate, initialSection, theme = 'light', onThemeChange }: {
  project?: Project | null;
  /** This local project is also the source of a team board. */
  teamLinked?: boolean;
  sharedProject?: SharedProjectTarget;
  language?: LanguagePreference;
  onLanguageChange?: (language: LanguagePreference) => void;
  onOpenAgents?: () => void;
  onOpenTeam?: () => void;
  onOpenWorkflows?: () => void;
  onNavigate?: (view: View) => void;
  initialSection?: SettingsSection;
  theme?: ThemePreference;
  onThemeChange?: (theme: ThemePreference) => void;
}) {
  const t = settingsCopy[language];
  const first = sharedProject ? 'team' : 'app';
  const [selected, setSelected] = useState<SettingsSection>(initialSection ?? first);
  const sections: SettingsSection[] = sharedProject ? ['app', 'shortcuts', 'voice', ...sharedSettingsSections, 'updates']
    : project ? ['app', 'shortcuts', 'voice', 'project', 'agents', 'workflows', 'browser', 'team', 'updates'] : ['app', 'shortcuts', 'voice', 'updates'];
  const active = sections.includes(selected) ? selected : first;
  const destinations = { team: onOpenTeam, agents: onOpenAgents, workflows: onOpenWorkflows };
  const name = sharedProject ? sharedProject.projectName : project?.name;

  const account = useContext(AccountActions);
  const page = useRef<HTMLDivElement>(null);
  const [jump, setJump] = useState<Extract<SettingPlace, { section: unknown }>>();

  // Wait for the chosen section to become visible before moving focus into it.
  useLayoutEffect(() => { if (jump && page.current) revealSetting(page.current, jump); }, [jump]);

  function openSetting(place: SettingPlace) {
    if ('section' in place) { setSelected(place.section); setJump({ ...place }); }
    else if ('view' in place) onNavigate?.(place.view);
    else if ('account' in place) account?.open({ page: 'teams' });
    else window.dispatchEvent(new Event(OPEN_NOTIFICATION_SETTINGS));
  }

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

  return <div ref={page} className="standard-page app-settings-page" data-shared={sharedProject ? 'true' : undefined}>
    <div className="view-header"><div>
      <h2>{name ? t.appAndProject : t.app}</h2>
      <p>{name ? t.projectSettings.replace('{name}', () => name) : t.device}</p>
    </div></div>
    <SettingsSearch key={sharedProject ? JSON.stringify([sharedProject.workspaceId, sharedProject.projectId]) : project?.id ?? ''}
      source={sharedProject ? 'shared' : !project ? 'none' : teamLinked ? 'linked' : 'local'} language={language} onOpen={openSetting}
      canOpen={place => 'view' in place ? Boolean(onNavigate) : !('account' in place) || Boolean(account)} />
    <div className="app-settings-layout">
      <div className="app-settings-navigation" role="tablist" aria-label={t.sections} onKeyDown={moveSection}>
        {sections.map((section) => <button key={section} id={`settings-tab-${section}`} role="tab" type="button" aria-selected={active === section} aria-controls={`settings-panel-${section}`} tabIndex={active === section ? 0 : -1} onClick={() => setSelected(section)}>{t[section]}</button>)}
      </div>
      <div className="app-settings-content">
        <section id="settings-panel-app" className="app-settings-panel" role="tabpanel" aria-labelledby="settings-tab-app" hidden={active !== 'app'}>
          <div className="app-settings-panel-heading"><h3>{t.appearance}</h3>
            <SettingsScope scope="device" language={language} /></div>
          {onThemeChange ? <ThemeSettings theme={theme} language={language} onChange={onThemeChange} /> : null}
          <BoardSizeSettings language={language} />
          <PerformanceSettings language={language} />
          <div className="app-language-settings"><div><h4 id="app-language-heading">{languageText(language, 'language')}</h4><p>{languageText(language, 'languageHint')}</p></div>
            <fieldset aria-labelledby="app-language-heading"><legend className="sr-only">{languageText(language, 'language')}</legend>
              {LANGUAGE_OPTIONS.map(({ value, label }) => <label key={value} lang={value}>
                <input type="radio" name="app-language" value={value} checked={language === value}
                  onClick={language === value ? () => onLanguageChange?.(value) : undefined}
                  onChange={() => onLanguageChange?.(value)} />
                {label}
              </label>)}
            </fieldset>
          </div>
          <DeviceRunLimitSettings language={language} />
        </section>
        <section id="settings-panel-shortcuts" className="app-settings-panel" role="tabpanel" aria-labelledby="settings-tab-shortcuts" hidden={active !== 'shortcuts'}>
          <div className="app-settings-panel-heading"><h3>{t.shortcuts}</h3>
            <SettingsScope scope="device" language={language} /></div>
          {active === 'shortcuts' && <ShortcutSettings language={language} />}
        </section>
        <section id="settings-panel-voice" className="app-settings-panel" role="tabpanel" aria-labelledby="settings-tab-voice" hidden={active !== 'voice'}>
          <div className="app-settings-panel-heading"><h3>{t.voice}</h3>
            <SettingsScope scope="device" language={language} /></div>
          {active === 'voice' && <VoiceInputSettings language={language} />}
        </section>
        {sharedProject ? sharedSettingsSections.map(section =>
          <section key={section} id={`settings-panel-${section}`} className="app-settings-panel" role="tabpanel"
            aria-labelledby={`settings-tab-${section}`} hidden={active !== section}>
            {active === section && <SharedProjectSettings
              key={JSON.stringify([sharedProject.workspaceId, sharedProject.projectId, sharedProject.expectedMemberId])}
              project={sharedProject} section={section} language={language} onOpen={destinations[section]} />}
          </section>) : project ? <>
          <section id="settings-panel-project" className="app-settings-panel" role="tabpanel" aria-labelledby="settings-tab-project" hidden={active !== 'project'}>
            <div className="app-settings-panel-heading"><h3>{languageText(language, 'projectPermissionsTitle')}</h3><p>{t.permissionsHint}</p>
              <SettingsScope scope="project" language={language} path={project.path} /></div>
            <ProjectAgentRights key={`rights-${project.id}`} projectId={project.id} language={language} />
            <ProjectDirectReviewRoute key={`direct-review-${project.id}`} projectId={project.id} language={language} />
            {active === 'project' && <DesignCheckSettings key={`design-${project.id}`} projectId={project.id} />}
            {active === 'project' && <ProjectGitDefaults key={`git-${project.id}`} projectId={project.id} language={language} />}
          </section>
          <section id="settings-panel-agents" className="app-settings-panel" role="tabpanel" aria-labelledby="settings-tab-agents" hidden={active !== 'agents'}>
            <div className="app-settings-panel-heading"><h3>{t.agents}</h3><p>{t.agentSettingsHint}</p>
              <SettingsScope scope="device" language={language} /></div>
            <button type="button" className="secondary-button" onClick={onOpenAgents} disabled={!onOpenAgents}>{t.openAgents}</button>
          </section>
          <section id="settings-panel-workflows" className="app-settings-panel" role="tabpanel" aria-labelledby="settings-tab-workflows" hidden={active !== 'workflows'}>
            {active === 'workflows' && <LocalWorkflowSettings key={project.id} projectId={project.id} path={project.path} language={language}
              onOpenWorkflows={onNavigate && (() => onNavigate('workflows'))} onOpenBoard={onNavigate && (() => onNavigate('board'))} />}
          </section>
          <section id="settings-panel-browser" className="app-settings-panel" role="tabpanel" aria-labelledby="settings-tab-browser" hidden={active !== 'browser'}>
            <div className="app-settings-panel-heading"><h3>{t.browserAccess}</h3><p>{t.browserAccessHint}</p>
              <SettingsScope scope="project" language={language} path={project.path} /></div>
            <AgentBrowserSettings key={project.id} projectId={project.id} language={language} />
          </section>
          <section id="settings-panel-team" className="app-settings-panel" role="tabpanel" aria-labelledby="settings-tab-team" hidden={active !== 'team'}>
            <div className="app-settings-panel-heading"><h3>{t.sharing}</h3><p>{t.sharingHint}</p>
              <SettingsScope scope="project" language={language} path={project.path} /></div>
            {active === 'team' && teamLinked && <TeamPersonalPrompts key={project.id}
              scope={{ projectId: project.id }} name={project.name} language={language} />}
            <TeamBoardShare key={`team-board-${project.id}`} projectId={project.id} language={language} />
          </section>
        </> : null}
        <section id="settings-panel-updates" className="app-settings-panel" role="tabpanel" aria-labelledby="settings-tab-updates" hidden={active !== 'updates'}>
          <div className="app-settings-panel-heading"><h3>{t.updates}</h3>
            <SettingsScope scope="device" language={language} /></div>
          {active === 'updates' && <ReleaseBuildInfo language={language} team={sharedProject} />}
        </section>
      </div>
    </div>
  </div>;
}
