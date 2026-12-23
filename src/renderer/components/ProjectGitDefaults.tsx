import { useEffect, useRef, useState } from 'react';
import { FETCH_MINUTES, type GitDefaults, type GitDefaultsView, type GitFetchProblem } from '../../shared/git-defaults';
import { languageLocale, type LanguagePreference } from '../language';
import { shownFailure } from '../phrase-book';
import { gitDefaultsText, messageOf } from './git-defaults-language';
import { ProjectCardFolders } from './ProjectCardFolders';
import { ProjectCardScripts } from './ProjectCardScripts';
import { ProjectFolderExtras } from './ProjectFolderExtras';
import './project-git-defaults.css';

const problems = { 'no-remote': 'no-remote', 'sign-in': 'sign-in', offline: 'offline', missing: 'missing-remote', program: 'program', failed: 'unknown' } as const satisfies Record<GitFetchProblem, string>;

export function ProjectGitDefaults({ projectId, language = 'de' }: { projectId: string; language?: LanguagePreference }) {
  const t = gitDefaultsText(language);
  const [view, setView] = useState<GitDefaultsView | null>(null);
  const [busy, setBusy] = useState<'save' | 'fetch' | null>(null);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState('');
  const open = useRef(true);
  const autoFetch = view?.defaults.autoFetch ?? false;

  useEffect(() => {
    open.current = true;
    void window.studio.gitDefaults(projectId).then(next => { if (open.current) setView(next); }, reason => { if (open.current) setError(messageOf(reason)); });
    return () => { open.current = false; };
  }, [projectId]);

  // Automatic fetches happen without this page. Only then can something change by itself.
  useEffect(() => {
    if (!autoFetch || busy) return;
    const timer = setInterval(() => void window.studio.gitDefaults(projectId).then(next => { if (open.current) setView(next); }, () => undefined), 30_000);
    return () => clearInterval(timer);
  }, [projectId, autoFetch, busy]);

  async function run(kind: 'save' | 'fetch', action: () => Promise<GitDefaultsView>) {
    if (busy) return;
    setBusy(kind); setError(''); setSaved(false);
    try {
      const next = await action();
      if (open.current) { setView(next); setSaved(kind === 'save'); }
    } catch (reason) {
      if (!open.current) return;
      setError(messageOf(reason));
      const current = await window.studio.gitDefaults(projectId).catch(() => null);
      if (open.current && current) setView(current);
    } finally { if (open.current) setBusy(null); }
  }

  const change = (part: Partial<GitDefaults>) => view && void run('save', () => window.studio.saveGitDefaults({ projectId, repositoryId: view.repositoryId, defaults: { ...view.defaults, ...part } }));
  const time = (value: string) => new Date(value).toLocaleString(languageLocale(language), { dateStyle: 'long', timeStyle: 'short' });
  const branches = (remote: boolean) => view!.branches.filter(item => item.remote === remote).map(item => <option key={item.ref} value={item.ref}>{item.name}</option>);

  const check = (key: 'ownFolder' | 'autoFetch' | 'autoCleanup' | 'prRefresh' | 'prException', label: 'own' | 'auto' | 'cleanup' | 'pulls' | 'exception', hint: 'ownHint' | 'autoHint' | 'cleanupHint' | 'pullsHint' | 'exceptionHint') => <label className="project-git-defaults-check">
    <input type="checkbox" checked={view!.defaults[key]} disabled={busy === 'save'} onChange={event => change({ [key]: event.target.checked })} />
    <span><strong>{t(label)}</strong><small>{t(hint)}</small></span></label>;

  const defaults = view?.defaults, fetch = view?.fetch;
  const missing = view?.baseMissing ? defaults!.baseRef!.replace(/^refs\/(?:heads|remotes)\//, '') : null;
  return <section className="project-git-defaults" aria-labelledby={`git-defaults-${projectId}`} aria-busy={busy !== null || undefined}>
    <header><div><h3 id={`git-defaults-${projectId}`}>{t('title')}</h3><p>{t('hint')}</p></div><span role="status">{saved ? t('saved') : ''}</span></header>
    {error ? <p className="inline-error" role="alert">{shownFailure(language, error)}</p> : null}
    {!view && !error ? <p>{t('loading')}</p> : null}
    {view && defaults && fetch ? <>
      <div className="project-git-defaults-field">
        <label htmlFor={`git-base-${projectId}`}>{t('base')}</label>
        <select id={`git-base-${projectId}`} aria-describedby={`git-base-hint-${projectId}`} value={defaults.baseRef ?? ''} disabled={busy === 'save'} onChange={event => change({ baseRef: event.target.value || null })}>
          <option value="">{view.checkedOut ? t('follow', view.checkedOut) : t('followNone')}</option>
          {missing ? <option value={defaults.baseRef!}>{t('missingOption', missing)}</option> : null}
          {view.branches.some(item => !item.remote) ? <optgroup label={t('local')}>{branches(false)}</optgroup> : null}
          {view.branches.some(item => item.remote) ? <optgroup label={t('remote')}>{branches(true)}</optgroup> : null}
        </select>
        <p id={`git-base-hint-${projectId}`}>{t('baseHint')}</p>
        {missing ? <p className="inline-error" role="alert">{t('missing', missing)}</p> : null}
      </div>
      {check('ownFolder', 'own', 'ownHint')}
      {check('autoFetch', 'auto', 'autoHint')}
      {autoFetch ? <label className="project-git-defaults-interval">{t('every')}<select value={defaults.fetchMinutes} disabled={busy === 'save'} onChange={event => change({ fetchMinutes: Number(event.target.value) as GitDefaults['fetchMinutes'] })}>
        {FETCH_MINUTES.map(value => <option key={value} value={value}>{value === 60 ? t('hour') : t('minutes', String(value))}</option>)}</select></label> : null}
      <div className="project-git-defaults-fetch">
        <div><p>{fetch.lastSuccessAt ? t('last', time(fetch.lastSuccessAt)) : t('lastNever')}{fetch.lastSuccessAt && fetch.remote ? <> · <bdi>{fetch.remote}</bdi></> : null}</p>
          {fetch.problem && fetch.lastAttemptAt ? <p className="project-git-defaults-problem">{t('failed', time(fetch.lastAttemptAt), t(problems[fetch.problem]))}{autoFetch && fetch.nextAt ? ` ${t('next', time(fetch.nextAt))}` : ''}</p> : null}</div>
        <button type="button" className="secondary-button" disabled={busy !== null} onClick={() => void run('fetch', () => window.studio.fetchGitRemote(projectId))}>{t(busy === 'fetch' ? 'fetching' : 'now')}</button>
      </div>
      {check('prRefresh', 'pulls', 'pullsHint')}
      {check('prException', 'exception', 'exceptionHint')}
      <ProjectFolderExtras key={view.repositoryId} projectId={projectId} language={language} />
      <ProjectCardScripts key={`scripts-${view.repositoryId}`} projectId={projectId} language={language} />
      <ProjectCardFolders projectId={projectId} language={language}>{check('autoCleanup', 'cleanup', 'cleanupHint')}</ProjectCardFolders>
    </> : null}
  </section>;
}
