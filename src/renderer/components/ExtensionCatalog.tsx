import { useEffect, useRef, useState } from 'react';
import { Box, ChartColumn, Search, BookOpen, UserRoundCheck, X } from 'lucide-react';
import type { ExtensionChange, ExtensionState } from '../../shared/extensions';
import type { LanguagePreference } from '../language';
import { extensionCopy } from './extension-copy';
import './extensions.css';

export type LibraryPanel = 'skills' | 'roles';
export function ExtensionCatalog({ language, onClose, onManage }: {
  language: LanguagePreference; onClose: () => void; onManage?: (target: LibraryPanel) => void;
}) {
  const t = extensionCopy(language);
  const dialog = useRef<HTMLDialogElement>(null);
  const [entries, setEntries] = useState<ExtensionState[]>();
  const [tab, setTab] = useState<'catalog'|'installed'|'plugins'|LibraryPanel>('catalog');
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
  const visible = entries?.filter(entry => (tab === 'catalog' || tab === 'plugins' || (tab === 'installed' && entry.installed))
    && matches(entry.name, description(entry), entry.publisher, t('plugins')));
  const panels = (['skills','roles'] as const).filter(key => (tab === 'catalog' || tab === key)
    && matches(t(key), t(key === 'roles' ? 'rolesInfo' : 'skillsInfo')));
  async function change(entry: ExtensionState, action: ExtensionChange['action']) {
    if (busy) return;
    setBusy(true); setFailed(false);
    try {
      setEntries(await window.studio.changeExtension({ id: entry.id, version: entry.version, action }));
      setPending(undefined);
      window.dispatchEvent(new CustomEvent('branchloom:extensions-changed', { detail: entry.id }));
    } catch { setFailed(true); }
    finally { setBusy(false); }
  }
  return <dialog ref={dialog} className="extension-library" aria-labelledby="extension-heading"
    onCancel={e => { e.preventDefault(); if (pending) setPending(undefined); else onClose(); }}>
    <header>
      <div><h2 id="extension-heading">{t('title')}</h2><p>{t('device')}</p></div>
      <button className="icon-button" aria-label={t('close')} onClick={onClose}><X size={18}/></button>
    </header>
    <div className="extension-filters">
      {(['catalog','plugins','skills','roles','installed'] as const).map(key => <button key={key} type="button" aria-pressed={tab === key}
        onClick={() => { setTab(key); setPending(undefined); }}>{t(key)}</button>)}
      <label><Search size={16}/><input type="search" placeholder={t('search')} aria-label={t('search')} value={query}
        onChange={event => { setQuery(event.target.value); setPending(undefined); }}/></label>
    </div>
    {failed && <p role="alert">{t('error')}</p>}
    {!panels.length && visible?.length === 0 && <p role="status">{t('empty')}</p>}
    <div aria-busy={busy || (!entries && !failed)} className="extension-list">
      {visible?.map(entry => <article key={entry.id}>
        {entry.id === 'studio-models' ? <Box aria-hidden size={22}/> : <ChartColumn aria-hidden size={22}/>}
        <div>
          <h3>{entry.name}</h3>
          <p>{description(entry)}</p>
          <small>{entry.publisher} · {entry.installedVersion && entry.installedVersion !== entry.version &&
            <>v{entry.installedVersion} → </>}v{entry.version}</small>
          {entry.review && !entry.blocked && entry.installedVersion !== entry.version && <p>{t('accessSame')}</p>}
        </div>
        <div className="extension-actions">
          {entry.blocked ? <small role="status">{t('blocked')}</small> : (!entry.installed || entry.review) ? <button className="secondary-button" disabled={busy}
            aria-expanded={pending === entry.id} onClick={() => setPending(pending === entry.id ? undefined : entry.id)}>
            {t(entry.review ? 'review' : 'install')}</button>
            : <button className="secondary-button" disabled={busy}
              onClick={() => void change(entry, entry.enabled ? 'disable' : 'enable')}>{t(entry.enabled ? 'disable' : 'enable')}</button>}
          {entry.installed && <button className="text-button" disabled={busy}
            onClick={() => void change(entry, 'remove')}>{t('remove')}</button>}
        </div>
        {!entry.blocked && pending === entry.id && <section>
          <strong>{t('access')}</strong>
          <ul>{entry.permissions.map(permission => <li key={permission}>
            {t(({ 'studio:discover': 'discovery', 'studio:read-selection': 'selection', 'git:read-tree': 'git' } as const)[permission])}
          </li>)}</ul>
          <button className="primary-button" disabled={busy} onClick={() => void change(entry, 'install')}>{t('allow')}</button>
          <button className="text-button" disabled={busy} onClick={() => setPending(undefined)}>{t('cancel')}</button>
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
  </dialog>;
}
