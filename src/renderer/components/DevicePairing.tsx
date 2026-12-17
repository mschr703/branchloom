import { useEffect, useState } from 'react';
import { ArrowRight, ChevronUp, KeyRound, Laptop, Plus } from 'lucide-react';
import { useUiLanguage } from '../ui-language';
import { accountText } from './account-language';
import { teamAccessText } from './team-access-language';
import { DeviceConnection, deviceText, useDeviceProbe } from './DeviceConnection';
import { TeamWorkspaceSettings } from './TeamWorkspaceSettings';

type LocalProject = { id: string; name: string };
type Props = {
  projects: LocalProject[];
  activeId: string | null;
  resumeHosting?: boolean;
  join: () => void;
  add: () => void;
  local: (id: string) => void;
  busy: (value: boolean) => void;
};

export function DevicePairing({ projects, activeId, join, add, local, busy, resumeHosting }: Props) {
  const language = useUiLanguage();
  const t = accountText(language);
  const a = teamAccessText[language];
  const [sharing, setSharing] = useState(Boolean(resumeHosting));
  const [locked, setLocked] = useState(false);
  const [id, setId] = useState(() => projects.find(project => project.id === activeId)?.id ??
    (projects.length === 1 ? projects[0]!.id : ''));
  const selected = projects.find(project => project.id === id);
  useEffect(() => { busy(locked); }, [busy, locked]);

  return <section className="device-pairing" aria-label={t('devices')}>
    <div className="device-choices">
      <button type="button" disabled={locked} aria-expanded={sharing} onClick={() => setSharing(value => !value)}>
        <Laptop size={19} aria-hidden />{t('hosting')}{sharing && <ChevronUp size={16} aria-hidden />}
      </button>
      {!sharing && <button type="button" disabled={locked} onClick={join}>
        <KeyRound size={19} aria-hidden />{t('receiving')}<ArrowRight size={16} aria-hidden />
      </button>}
    </div>
    {sharing && <div className="device-host">
      <p>{t('memberHint')}</p>
      <div className="device-project">
        {projects.length > 0 && <label>{t('choose')}
          <select value={selected?.id ?? ''} disabled={locked} onChange={event => setId(event.currentTarget.value)}>
            <option disabled value="">{t('choose')}</option>
            {projects.map(project => <option key={project.id} value={project.id}>{project.name}</option>)}
          </select>
        </label>}
        <button type="button" className={projects.length ? 'text-button' : 'secondary-button'} disabled={locked}
          onClick={add}><Plus size={16} aria-hidden />{a.addProject}</button>
      </div>
      {selected && <ProjectHost key={selected.id} project={selected} lock={setLocked} local={local} />}
    </div>}
  </section>;
}

type Access = { state: 'checking' | 'failed' | 'denied' | 'private' } | { state: 'host'; workspaceId: string; team: string };

function ProjectHost({ project, lock, local }: { project: LocalProject; lock: Props['busy']; local: Props['local'] }) {
  const language = useUiLanguage();
  const t = accountText(language);
  const a = teamAccessText[language];
  const d = deviceText(language);
  const [access, setAccess] = useState<Access>({ state: 'checking' });
  const [attempt, setAttempt] = useState(0);
  const probe = useDeviceProbe(access.state === 'private' ? project.id : undefined);
  useEffect(() => {
    let current = true;
    const load = async (): Promise<Access> => {
      const [link, teams] = await Promise.all([window.studio.teamProjectLink(project.id), window.studio.localTeamDirectory()]);
      const host = teams.find(team => team.projects.some(item => item.id === project.id));
      if (!link && !host) return { state: 'private' };
      if (!host || link?.workspaceId !== host.workspaceId) return { state: 'denied' };
      return { state: 'host', workspaceId: host.workspaceId, team: host.name };
    };
    void load().then(result => { if (current) setAccess(result); })
      .catch(() => { if (current) setAccess({ state: 'failed' }); });
    return () => { current = false; };
  }, [project.id, attempt]);

  if (access.state === 'checking') return <p role="status">{t('checking')}</p>;
  if (access.state === 'host') return <>
    <h3>{d('host')} · <bdi>{access.team}</bdi></h3>
    <TeamWorkspaceSettings deviceOnly mode="invite" projectId={project.id} projectName={project.name}
      workspaceId={access.workspaceId} onBusyChange={lock} />
  </>;
  if (access.state !== 'private') return <div className="device-connection">
    <p role="alert">{access.state === 'denied' ? a.ownerOnly : d('chooseAgain')}</p>
    <button className="text-button" type="button" onClick={() => {
      setAccess({ state: 'checking' }); setAttempt(value => value + 1);
    }}>{a.retry}</button>
  </div>;
  return <>
    <p>{t('awake')}</p>
    <DeviceConnection {...probe} />
    <button type="button" disabled={probe.status !== 'ready'} className="primary-button"
      onClick={() => { if (probe.status === 'ready') local(project.id); }}>
      {d('localTeam')}<ArrowRight size={16} aria-hidden />
    </button>
  </>;
}
