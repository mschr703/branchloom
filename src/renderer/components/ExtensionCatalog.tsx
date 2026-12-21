import { useEffect, useRef, useState } from 'react';
import { Box, ChartColumn, Search, X } from 'lucide-react';
import type { ExtensionChange, ExtensionState } from '../../shared/extensions';
import type { LanguagePreference } from '../language';
import { extensionCopy } from './extension-copy';
import './extensions.css';

export function ExtensionCatalog({ language, onClose }: { language: LanguagePreference; onClose: () => void }) {
  const t = extensionCopy(language);
  const dialog = useRef<HTMLDialogElement>(null);
  const [entries, setEntries] = useState<ExtensionState[]>();
  const [installed, setInstalled] = useState(false);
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
  const visible = entries?.filter(entry => (!installed || entry.installed)
    && [entry.name, description(entry), entry.publisher].some(text => text.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase())));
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
      {(['catalog','installed'] as const).map(key => <button key={key} type="button" aria-pressed={installed === (key === 'installed')}
        onClick={() => { setInstalled(key === 'installed'); setPending(undefined); }}>{t(key)}</button>)}
      <label><Search size={16}/><input type="search" placeholder={t('search')} aria-label={t('search')} value={query}
        onChange={event => { setQuery(event.target.value); setPending(undefined); }}/></label>
    </div>
    {failed && <p role="alert">{t('error')}</p>}
    {visible?.length === 0 && <p role="status">{t('empty')}</p>}
    <div aria-busy={busy || (!entries && !failed)} className="extension-list">
      {visible?.map(entry => <article key={entry.id}>
        {entry.id === 'studio-models' ? <Box aria-hidden size={22}/> : <ChartColumn aria-hidden size={22}/>}
        <div>
          <h3>{entry.name}</h3>
          <p>{description(entry)}</p>
          <small>{entry.publisher} · v{entry.version}</small>
        </div>
        <div className="extension-actions">
          {(!entry.installed || entry.review) ? <button className="secondary-button" disabled={busy}
            aria-expanded={pending === entry.id} onClick={() => setPending(pending === entry.id ? undefined : entry.id)}>
            {t(entry.review ? 'review' : 'install')}</button>
            : <button className="secondary-button" disabled={busy}
              onClick={() => void change(entry, entry.enabled ? 'disable' : 'enable')}>{t(entry.enabled ? 'disable' : 'enable')}</button>}
          {entry.installed && <button className="text-button" disabled={busy}
            onClick={() => void change(entry, 'remove')}>{t('remove')}</button>}
        </div>
        {pending === entry.id && <section>
          <strong>{t('access')}</strong>
          <ul>{entry.permissions.map(permission => <li key={permission}>
            {t(({ 'studio:discover': 'discovery', 'studio:read-selection': 'selection', 'git:read-tree': 'git' } as const)[permission])}
          </li>)}</ul>
          <button className="primary-button" disabled={busy} onClick={() => void change(entry, 'install')}>{t('allow')}</button>
          <button className="text-button" disabled={busy} onClick={() => setPending(undefined)}>{t('cancel')}</button>
        </section>}
      </article>)}
    </div>
  </dialog>;
}
