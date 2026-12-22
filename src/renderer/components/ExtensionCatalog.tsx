import { useEffect, useRef, useState } from 'react';
import { Box, ChartColumn, Search, BookOpen, UserRoundCheck, X, LayoutGrid, Puzzle, MonitorCheck, ChevronDown } from 'lucide-react';
import type { ExtensionChange, ExtensionState } from '../../shared/extensions';
import type { LanguagePreference } from '../language';
import { extensionCopy } from './extension-copy';
import './extensions.css';

const categories = { catalog: LayoutGrid, plugins: Puzzle, skills: BookOpen, roles: UserRoundCheck, installed: MonitorCheck };
const topics = ['planning', 'design', 'development', 'reviewing'] as const;
type Topic = typeof topics[number];
const areas: Record<ExtensionState['id'] | LibraryPanel, Topic[]> = {
  'studio-models': ['design', 'development'],
  'repository-report': ['development', 'reviewing'],
  skills: ['reviewing', 'design'],
  roles: ['planning', 'reviewing'],
};

export type LibraryPanel = 'skills' | 'roles';
export function ExtensionCatalog({ language, onClose, onManage }: {
  language: LanguagePreference; onClose: () => void; onManage?: (target: LibraryPanel) => void;
}) {
  const t = extensionCopy(language);
  const dialog = useRef<HTMLDialogElement>(null);
  const [entries, setEntries] = useState<ExtensionState[]>();
  const [tab, setTab] = useState<keyof typeof categories>('catalog');
  const [topic, setTopic] = useState<Topic | ''>('');
  const [details, setDetails] = useState<string>();
  const [query, setQuery] = useState('');
  const [pending, setPending] = useState<string>();
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let current = true;
    const element = dialog.current!;
    element.showModal();
    window.studio.extensionCatalog().then(result => { if (current) setEntries(result); },
      () => { if (current) setFailed(true); });
    return () => { current = false; element.close(); };
  }, []);
  const description = (entry: ExtensionState) => t(entry.id === 'studio-models' ? 'studio' : 'report');
  const matches = (...fields: string[]) => fields.some(field => field.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()));
  const applies = (id: keyof typeof areas) => !topic || areas[id].includes(topic);
  function closeDetails() {
    setPending(undefined);
    setDetails(undefined);
  }
  const visible = entries?.filter(entry => (tab === 'catalog' || tab === 'plugins' || (tab === 'installed' && entry.installed))
    && applies(entry.id) && matches(entry.name, description(entry), entry.publisher, t('plugins')));
  const panels = (['skills','roles'] as const).filter(key => (tab === 'catalog' || tab === key)
    && applies(key) && matches(t(key), t(key === 'roles' ? 'rolesInfo' : 'skillsInfo')));
  async function change(entry: ExtensionState, action: ExtensionChange['action']) {
    if (busy) return;
    setBusy(true); setFailed(false);
    try {
      setEntries(await window.studio.changeExtension({ id: entry.id, version: entry.version, action }));
      closeDetails();
      window.dispatchEvent(new CustomEvent('branchloom:extensions-changed', { detail: entry.id }));
    } catch { setFailed(true); }
    finally { setBusy(false); }
  }
  return <dialog ref={dialog} className="extension-library" aria-labelledby="extension-heading"
    onCancel={e => { e.preventDefault(); if (!busy) { if (details) closeDetails(); else onClose(); } }}>
    <header>
      <div><h2 id="extension-heading">{t('title')}</h2><p>{t('device')}</p></div>
      <button className="icon-button" disabled={busy} aria-label={t('close')} onClick={onClose}><X size={18}/></button>
    </header>
    <div className="extension-body">
      <nav className="extension-filters" aria-label={t('title')}>
        {(Object.keys(categories) as (keyof typeof categories)[]).map(key => {
          const Icon = categories[key];
          return <button key={key} type="button" aria-pressed={tab === key} disabled={busy}
            onClick={() => { setTab(key); closeDetails(); }}><Icon size={17} aria-hidden />{t(key)}</button>;
        })}
      </nav>
      <div className="extension-content">
        <div className="extension-search">
          <label><Search size={16} aria-hidden /><input type="search" placeholder={t('search')} aria-label={t('search')}
            value={query} disabled={busy} onChange={event => { setQuery(event.target.value); closeDetails(); }}/></label>
          <select aria-label={t('topic')} disabled={busy} value={topic}
            onChange={e => { setTopic(e.target.value as Topic | ''); closeDetails(); }}>
            <option value="">{t('topics')}</option>
            {topics.map(key => <option value={key} key={key}>{t(key)}</option>)}
          </select>
        </div>
        {failed && <p role="alert">{t('error')}</p>}
        {!panels.length && visible?.length === 0 && <p role="status">{t('empty')}</p>}
        <div aria-busy={busy || (!entries && !failed)} className="extension-list">
          {visible?.map(entry => <article key={entry.id}>
            {entry.id === 'studio-models' ? <Box aria-hidden size={22}/> : <ChartColumn aria-hidden size={22}/>}
            <div>
              <h3><button type="button" className="extension-title" disabled={busy} aria-expanded={details === entry.id}
                onClick={() => { if (details === entry.id) closeDetails(); else { setDetails(entry.id); setPending(undefined); } }}>
                {entry.name}<ChevronDown size={16} aria-hidden /></button></h3>
              <p>{description(entry)}</p>
              <small>{entry.publisher} · {entry.installedVersion && entry.installedVersion !== entry.version &&
                <>v{entry.installedVersion} → </>}v{entry.version}</small>
              {entry.review && !entry.blocked && entry.installedVersion !== entry.version && <p>{t('accessSame')}</p>}
            </div>
            <div className="extension-actions">
              {entry.blocked ? <small role="status">{t('blocked')}</small> : (!entry.installed || entry.review) ? <button className="secondary-button" disabled={busy}
                aria-expanded={pending === entry.id} onClick={() => {
                  if (pending === entry.id) closeDetails();
                  else { setDetails(entry.id); setPending(entry.id); }
                }}>
                {t(entry.review ? 'review' : 'install')}</button>
                : <button className="secondary-button" disabled={busy}
                  onClick={() => void change(entry, entry.enabled ? 'disable' : 'enable')}>{t(entry.enabled ? 'disable' : 'enable')}</button>}
              {entry.installed && <button className="text-button" disabled={busy}
                onClick={() => void change(entry, 'remove')}>{t('remove')}</button>}
            </div>
            {details === entry.id && <section aria-label={entry.name}>
              <strong>{t('access')}</strong>
              <ul>{entry.permissions.map(permission => <li key={permission}>
                {t(({ 'studio:discover': 'discovery', 'studio:read-selection': 'selection', 'git:read-tree': 'git' } as const)[permission])}
              </li>)}</ul>
              {!entry.blocked && pending === entry.id && <>
                <button className="primary-button" disabled={busy} onClick={() => void change(entry, 'install')}>{t('allow')}</button>
                <button className="text-button" disabled={busy} onClick={closeDetails}>{t('cancel')}</button>
              </>}
            </section>}
          </article>)}
          {panels.map(key => <article key={key} data-library-panel={key}>
            {key === 'roles' ? <UserRoundCheck size={22} aria-hidden /> : <BookOpen size={22} aria-hidden />}
            <div><h3>{t(key)}</h3><p>{t(key === 'roles' ? 'rolesInfo' : 'skillsInfo')}</p>
              {!onManage && <small>{t('openProject')}</small>}</div>
            {onManage && <div className="extension-actions">
              <button type="button" className="secondary-button" disabled={busy}
                aria-label={t(key) + ' · ' + t('manage')} onClick={() => onManage(key)}>{t('manage')}</button>
            </div>}
          </article>)}
        </div>
      </div>
    </div>
  </dialog>;
}
