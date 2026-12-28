import { useEffect, useRef, useState } from 'react';
import { CloudDownload, GitBranch, GitPullRequest } from 'lucide-react';
import { FETCH_MINUTES, type GitDefaults, type GitDefaultsView, type GitFetchProblem } from '../../shared/git-defaults';
import type { ProjectGitLocation } from '../../shared/project-git-setup';
import { languageLocale, type LanguagePreference } from '../language';
import { shownFailure } from '../phrase-book';
import { gitDefaultsText, messageOf } from './git-defaults-language';
import { GitUploadSwitch } from './GitUpload';
import { ProjectCardFolders } from './ProjectCardFolders';
import { ProjectCardScripts } from './ProjectCardScripts';
import { ProjectFolderExtras } from './ProjectFolderExtras';
import { ProjectGitSetup } from './ProjectGitSetup';
import { SettingGroup, SettingRow, SettingSaved, SettingSelect, SettingSwitch } from './SettingRows';
import './project-git-defaults.css';

const problems = { 'no-remote': 'no-remote', 'sign-in': 'sign-in', offline: 'offline', missing: 'missing-remote', program: 'program', failed: 'unknown' } as const satisfies Record<GitFetchProblem, string>;

type Part = 'cards' | 'commits' | 'pullRequests' | 'cleanup';

export function ProjectGitDefaults({ projectId, language = 'de' }: { projectId: string; language?: LanguagePreference }) {
  const t = gitDefaultsText(language);
  const [view, setView] = useState<GitDefaultsView | null>(null);
  const [location, setLocation] = useState<ProjectGitLocation>();
  const setup = typeof window.studio.projectGitSetup === 'function';
  const ready = !setup || location?.status === 'connected' || location?.status === 'team';
  const [busy, setBusy] = useState<'save' | 'fetch' | null>(null);
  const [saved, setSaved] = useState<Part | null>(null);
  const [error, setError] = useState('');
  const open = useRef(true);
  const autoFetch = view?.defaults.autoFetch ?? false;

  useEffect(() => {
    setView(null); setError(''); setSaved(null);
    if (!ready) return;
    let active = true;
    open.current = true;
    void window.studio.gitDefaults(projectId).then(next => { if (active) setView(next); }, reason => { if (active) setError(messageOf(reason)); });
    return () => { active = false; open.current = false; };
  }, [projectId, location, ready]);

  // Automatic fetches happen without this page. Only then can something change by itself.
  useEffect(() => {
    if (!autoFetch || busy) return;
    let active = true;
    const timer = setInterval(() => void window.studio.gitDefaults(projectId).then(next => { if (active) setView(next); }, () => undefined), 30_000);
    return () => { active = false; clearInterval(timer); };
  }, [projectId, autoFetch, busy, location]);

  async function run(kind: 'save' | 'fetch', part: Part, action: () => Promise<GitDefaultsView>) {
    if (busy) return;
    setBusy(kind); setError(''); setSaved(null);
    try {
      const next = await action();
      if (open.current) { setView(next); setSaved(kind === 'save' ? part : null); }
    } catch (reason) {
      if (!open.current) return;
      setError(messageOf(reason));
      const current = await window.studio.gitDefaults(projectId).catch(() => null);
      if (open.current && current) setView(current);
    } finally { if (open.current) setBusy(null); }
  }

  const change = (part: Part, next: Partial<GitDefaults>) => view && void run('save', part, () => window.studio.saveGitDefaults({ projectId, repositoryId: view.repositoryId, defaults: { ...view.defaults, ...next } }));
  const time = (value: string) => new Date(value).toLocaleString(languageLocale(language), { dateStyle: 'long', timeStyle: 'short' });
  const branches = (remote: boolean) => view!.branches.filter(item => item.remote === remote).map(item => <option key={item.ref} value={item.ref}>{item.name}</option>);
  const status = (part: Part) => <SettingSaved>{saved === part ? t('saved') : ''}</SettingSaved>;
  const toggle = (part: Part, key: 'ownFolder' | 'autoFetch' | 'autoCleanup' | 'prRefresh' | 'prException', label: 'own' | 'auto' | 'cleanup' | 'pulls' | 'exception') =>
    <SettingSwitch name={key} label={t(label)} hint={t(`${label}Hint`)} checked={view!.defaults[key]} disabled={busy === 'save'} onChange={on => change(part, { [key]: on })} />;

  const defaults = view?.defaults, fetch = view?.fetch;
  const missing = view?.baseMissing ? defaults!.baseRef!.replace(/^refs\/(?:heads|remotes)\//, '') : null;
  return <section className="project-git-defaults" aria-label={t('title')} aria-busy={busy !== null || undefined}>
    {setup && <ProjectGitSetup key={projectId} projectId={projectId} language={language} disabled={busy !== null} onRead={setLocation} />}
    {error ? <p className="inline-error" role="alert">{shownFailure(language, error)}</p> : null}
    {ready && !view && !error ? <p>{t('loading')}</p> : null}
    {view && defaults && fetch ? <>
      <SettingGroup icon={GitBranch} title={t('cards')} action={status('cards')}>
        <SettingRow label={<label htmlFor={`git-base-${projectId}`}>{t('base')}</label>} hint={<span id={`git-base-hint-${projectId}`}>{t('baseHint')}</span>}>
          <select id={`git-base-${projectId}`} aria-describedby={`git-base-hint-${projectId}`} value={defaults.baseRef ?? ''} disabled={busy === 'save'} onChange={event => change('cards', { baseRef: event.target.value || null })}>
            <option value="">{view.checkedOut ? t('follow', view.checkedOut) : t('followNone')}</option>
            {missing ? <option value={defaults.baseRef!}>{t('missingOption', missing)}</option> : null}
            {view.branches.some(item => !item.remote) ? <optgroup label={t('local')}>{branches(false)}</optgroup> : null}
            {view.branches.some(item => item.remote) ? <optgroup label={t('remote')}>{branches(true)}</optgroup> : null}
          </select></SettingRow>
        {missing ? <p role="alert">{t('missing', missing)}</p> : null}
        {toggle('cards', 'ownFolder', 'own')}
      </SettingGroup>
      <SettingGroup icon={CloudDownload} title={t('commits')} action={status('commits')}>
        {toggle('commits', 'autoFetch', 'auto')}
        {autoFetch ? <SettingSelect name="fetchMinutes" label={t('every')} value={defaults.fetchMinutes} disabled={busy === 'save'} onChange={fetchMinutes => change('commits', { fetchMinutes })}
          options={FETCH_MINUTES.map(value => [value, value === 60 ? t('hour') : t('minutes', String(value))] as const)} /> : null}
        <SettingRow className="project-git-defaults-fetch" label={fetch.lastSuccessAt ? <>{t('last', time(fetch.lastSuccessAt))}{fetch.remote ? <> · <bdi>{fetch.remote}</bdi></> : null}</> : t('lastNever')}
          hint={fetch.problem && fetch.lastAttemptAt ? `${t('failed', time(fetch.lastAttemptAt), t(problems[fetch.problem]))}${autoFetch && fetch.nextAt ? ` ${t('next', time(fetch.nextAt))}` : ''}` : undefined}>
          <button type="button" className="secondary-button" disabled={busy !== null} onClick={() => void run('fetch', 'commits', () => window.studio.fetchGitRemote(projectId))}>{t(busy === 'fetch' ? 'fetching' : 'now')}</button></SettingRow>
        <GitUploadSwitch key={`upload-${view.repositoryId}`} scope={{ projectId }} />
      </SettingGroup>
      <SettingGroup icon={GitPullRequest} title={t('pullRequests')} action={status('pullRequests')}>
        {toggle('pullRequests', 'prRefresh', 'pulls')}
        {toggle('pullRequests', 'prException', 'exception')}
      </SettingGroup>
      <ProjectFolderExtras key={view.repositoryId} projectId={projectId} language={language} />
      <ProjectCardScripts key={`scripts-${view.repositoryId}`} projectId={projectId} language={language} />
      <ProjectCardFolders projectId={projectId} language={language} status={status('cleanup')}>{toggle('cleanup', 'autoCleanup', 'cleanup')}</ProjectCardFolders>
    </> : null}
  </section>;
}
