import { useEffect, useRef, useState } from 'react';
import { SlidersHorizontal, UsersRound, Zap } from 'lucide-react';
import type { RoleScope } from '../../shared/custom-roles';
import type { LanguagePreference } from '../language';
import type { SharedProjectTarget } from '../use-team-projects';
import { PersonalPrompts } from './PersonalPrompts';
import { personalPromptText } from './personal-prompt-language';
import { readSavedPrompts } from './QuickPrompts';
import { quickPromptText } from './quick-prompt-language';
import { SettingGroup } from './SettingRows';
import { settingsCopy } from './settings-language';
import { settingsSectionText } from './settings-section-language';
import { useTeamProjectRead } from './useTeamProjectRead';
import './prompt-settings.css';

type PromptProps = { scope: RoleScope; name: string; language: LanguagePreference };

const Problem = ({ text, language, retry }: { text: string; language: LanguagePreference; retry: () => void }) =>
  <p role="alert">{text}{' '}<button type="button" className="text-button" onClick={retry}>{quickPromptText(language)('retry')}</button></p>;

/** The access is confirmed again and again. Private prompts disappear as soon as the account or its access changes. */
export function SharedPromptSettings({ project, language }: { project: SharedProjectTarget; language: LanguagePreference }) {
  const { data, kept, error, refresh } = useTeamProjectRead(project, async (scope, access) => ({ scope, name: access.project.name, archived: access.project.archived }));
  // Nobody refused anything while the team server is silent. A prompt somebody is writing then stays open.
  const shown = data ?? kept;
  const problem = error && <Problem text={settingsCopy[language].accessError} language={language} retry={refresh} />;
  if (!shown) return problem || <p role="status">{settingsCopy[language].checkingAccess}</p>;
  if (shown.archived) return problem || <p>{settingsSectionText(language)('archivedPrompts')}</p>;
  const { projectId, workspaceId, expectedMemberId } = shown.scope;
  return <>{problem}
    <div hidden={!data} inert={!data}><PromptSettings scope={{ projectId, team: { workspaceId, expectedMemberId } }} name={shown.name} language={language} /></div>
  </>;
}

/** A project hosted on this device only appears among the local ones. Its prompts belong to the owner of the team. */
export function HostedPromptSettings({ projectId, ...rest }: Omit<PromptProps, 'scope'> & { projectId: string }) {
  const [scope, setScope] = useState<RoleScope | null>();
  const [version, setVersion] = useState(0);
  useEffect(() => {
    let live = true;
    void window.studio.hostedTeamProject(projectId).then(team => {
      const owners = team?.members.filter(member => member.role === 'owner' && member.revokedAt === null) ?? [];
      const owner = team?.projectId === projectId && owners.length === 1 && owners[0]!.workspaceId === team.workspaceId ? owners[0]! : null;
      if (live) setScope(owner && { projectId, team: { workspaceId: owner.workspaceId, expectedMemberId: owner.id } });
    }).catch(() => { if (live) setScope(null); });
    return () => { live = false; };
  }, [projectId, version]);
  const words = quickPromptText(rest.language);
  return scope ? <PromptSettings {...rest} scope={scope} /> : scope === null
    ? <Problem text={words('failedOwn')} language={rest.language} retry={() => setVersion(value => value + 1)} /> : <p role="status">{words('loading')}</p>;
}

export function PromptSettings(props: PromptProps) {
  const { projectId, team } = props.scope;
  const key = JSON.stringify([projectId, team?.workspaceId, team?.expectedMemberId]);
  return <PromptOverview key={key} {...props} />;
}

function PromptOverview({ scope, name, language }: PromptProps) {
  const t = settingsSectionText(language), words = quickPromptText(language), personal = personalPromptText(language);
  const [saved, setSaved] = useState<Awaited<ReturnType<typeof readSavedPrompts>>>();
  const [managing, setManaging] = useState(false);
  const [version, setVersion] = useState(0);
  const trigger = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    let live = true;
    setSaved(undefined);
    void readSavedPrompts(scope).then(next => { if (live) setSaved(next); });
    const refresh = () => setVersion(value => value + 1);
    window.addEventListener('focus', refresh);
    return () => { live = false; window.removeEventListener('focus', refresh); };
  }, [version]);

  const row = ({ key, name, message }: { key: string; name: string; message: string }) => <li key={key}><strong><bdi>{name}</bdi></strong><span dir="auto">{message}</span></li>;
  const failure = (text: string) => <Problem text={text} language={language} retry={() => setVersion(value => value + 1)} />;
  return <div className="prompt-settings">
    <SettingGroup icon={Zap} title={personal('library')} hint={`${personal('scope')}. ${t('promptPlaces')}`} action={
      <button ref={trigger} type="button" className="secondary-button" aria-haspopup="dialog" onClick={() => setManaging(true)}>
        <SlidersHorizontal size={15} aria-hidden /> {words('manage')}</button>}>
      {saved?.failedOwn ? failure(words('failedOwn'))
        : !saved ? <p role="status">{words('loading')}</p>
          : saved.own?.length ? <ul>{[...saved.own].sort((a, b) => Number(b.favorite) - Number(a.favorite) || a.name.localeCompare(b.name, language)).map(row)}</ul>
            : <p className="prompt-settings-empty"><Zap size={16} aria-hidden /> {t('noPrompts')}</p>}
    </SettingGroup>
    {scope.team && saved && <SettingGroup icon={UsersRound} title={words('team')} hint={t('teamPrompts')}>
      {saved.failedTeam ? failure(words('failedTeam')) : saved.team?.length ? <ul>{saved.team.map(row)}</ul>
        : <p className="prompt-settings-empty"><UsersRound size={16} aria-hidden /> {t('noTeamPrompts')}</p>}
    </SettingGroup>}
    {managing && <PersonalPrompts scope={scope} project={name} blocked={false}
      close={() => { setManaging(false); setVersion(value => value + 1); trigger.current?.focus(); }} />}
  </div>;
}
