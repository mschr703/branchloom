import { useEffect, useRef, useState, type ReactNode } from 'react';
import { FolderTree } from 'lucide-react';
import type { CardFolder, CardFoldersView } from '../../shared/worktree-removal';
import { languageLocale, type LanguagePreference } from '../language';
import { shownFailure } from '../phrase-book';
import { CardScriptRun } from './CardScriptRun';
import { cardFoldersText } from './card-folders-language';
import { messageOf } from './git-defaults-language';
import { SettingGroup } from './SettingRows';

const RECENT = 5;

/** Looks only on request, because every folder needs several Git checks. */
export function ProjectCardFolders({ projectId, language = 'de', status, children }: { projectId: string; language?: LanguagePreference; status?: ReactNode; children?: ReactNode }) {
  const t = cardFoldersText(language);
  const [view, setView] = useState<CardFoldersView | null>(null);
  const [asked, setAsked] = useState<string | null>(null);
  const [busy, setBusy] = useState<'check' | 'remove' | null>(null);
  const [error, setError] = useState('');
  const [failed, setFailed] = useState<string | null>(null);
  const open = useRef(true);
  useEffect(() => { open.current = true; return () => { open.current = false; }; }, []);

  async function look() {
    const next = await window.studio.cardFolders(projectId);
    if (open.current) { setView(next); setAsked(null); }
  }
  async function run(kind: 'check' | 'remove', action: () => Promise<string>) {
    if (busy) return;
    setBusy(kind); setError('');
    try {
      const problem = await action();
      if (open.current) setError(problem);
    } catch (reason) { if (open.current) setError(messageOf(reason)); }
    finally { if (open.current) setBusy(null); }
  }
  const remove = (item: CardFolder, withoutScript = false) => run('remove', async () => {
    setFailed(view?.stopScript ? item.cardId : null);
    const outcome = await window.studio.removeCardFolder({ projectId, cardId: item.cardId, token: item.token!, confirmed: true, ignored: item.ignored.length > 0, withoutScript });
    if (open.current) setFailed(null);
    await look();
    return outcome === 'removed' ? '' : t('changed');
  });
  const day = (value: string) => new Date(value).toLocaleDateString(languageLocale(language), { dateStyle: 'long' });

  return <SettingGroup icon={FolderTree} title={t('title')} hint={t('hint')} className="project-card-folders" action={<span className="setting-actions">{status}
    <button type="button" className="secondary-button" disabled={busy !== null} onClick={() => void run('check', async () => { await look(); return ''; })}>{t(busy === 'check' ? 'checking' : view ? 'again' : 'check')}</button></span>}>
    {children}
    {error ? <p role="alert">{shownFailure(language, error)}</p> : null}
    {view && !view.folders.length ? <p role="status">{t('none')}</p> : null}
    {view?.folders.length ? <ul className="project-folder-extras-list">{view.folders.map(item => <li key={item.cardId} data-card={item.cardId}>
      <div><strong><bdi>{item.title}</bdi></strong><p>{t(item.keep ?? 'free')}</p>{!item.keep && item.uploaded === false ? <p>{t('local')}</p> : null}{item.keep === 'unfinished' ? <p><bdi>{item.path}</bdi></p> : null}<p>{t('used', day(item.lastUsedAt))}</p>
        {asked === item.cardId ? <div className="project-card-folders-question" role="group" aria-label={t('question')}>
          <p><b>{t('question')}</b> <bdi>{item.path}</bdi></p><p>{t('stays', item.branch)}</p>
          {item.ignored.length ? <><p>{t('lost')}</p><ul className="project-card-folders-lost">{item.ignored.map(path => <li key={path}><bdi>{path}</bdi></li>)}</ul></> : null}
          {view.stopScript ? <p>{t('script')}</p> : null}
          {busy === 'remove' ? <CardScriptRun cardId={item.cardId} /> : null}
          <div><button type="button" className="secondary-button" disabled={busy !== null} onClick={() => void remove(item)}>{t(busy === 'remove' ? 'removing' : item.ignored.length ? 'confirmLost' : 'confirm')}</button>
            {failed === item.cardId && busy === null ? <button type="button" className="secondary-button" onClick={() => void remove(item, true)}>{t('withoutScript')}</button> : null}
            <button type="button" className="secondary-button" autoFocus disabled={busy !== null} onClick={() => setAsked(null)}>{t('keep')}</button></div>
        </div> : null}</div>
      {!item.token || asked === item.cardId ? null : <button type="button" className="secondary-button" aria-label={t('removeOne', item.title)} disabled={busy !== null} onClick={() => { setError(''); setFailed(null); setAsked(item.cardId); }}>{t('remove')}</button>}
    </li>)}</ul> : null}
    {view?.removed.length ? <div className="project-card-folders-removed"><h5>{t('removed')}</h5><ul>{view.removed.slice(0, RECENT).map(item => <li key={item.cardId}>{t(item.automatic ? 'removedAuto' : 'removedAt', item.title, item.at ? day(item.at) : '')}</li>)}</ul></div> : null}
  </SettingGroup>;
}
