import { useEffect, useRef, useState } from 'react';
import type { ExtensionState } from '../../shared/extensions';
import { pausedPlugins, type TeamExtensionScope } from '../../shared/team-extensions';
import type { LanguagePreference } from '../language';
import { newerVersion, type SharedExtensions } from '../team-extensions';
import { extensionCopy } from './extension-copy';
import { PluginAccess } from './ProjectExtensions';
import { pluginPauseCopy } from './plugin-pause-copy';
import './signed-out.css';
import './plugin-pause.css';

/** What already opened by itself since the start of the app. After that the line at the top is enough. */
const shown = new Set<string>();

/** The project requires a plugin this person has not allowed yet. Everything but starting agents goes on. */
export function PluginPause({ language, scope, team, shared, onLeft }: {
  language: LanguagePreference; scope?: TeamExtensionScope; team?: string; shared?: SharedExtensions; onLeft: (message: string) => void;
}) {
  const t = pluginPauseCopy(language), [open, setOpen] = useState(false);
  const paused = pausedPlugins(shared?.duty), names = paused.map(({ id }) => shared!.list?.entries.find(({ item }) => item.kind === 'plugin' && item.id === id)?.item)
    .flatMap(item => item?.kind === 'plugin' ? [item.name] : []).join(', ');
  const key = scope && paused.length ? [scope.projectId, ...paused.map(({ id, version }) => `${id}@${version}`)].join('/') : '';
  useEffect(() => {
    if (!key) { setOpen(false); return; }
    // Nothing opens over a window somebody is working in.
    if (shown.has(key) || document.querySelector('dialog[open]')) return;
    shown.add(key);
    setOpen(true);
  }, [key]);
  if (!key || shared?.readOnly) return null;
  return <>
    <div className="signed-out-notice" role="status">
      <div><strong>{t('title')}</strong><p>{t('line').replace('{names}', names)}</p></div>
      <button type="button" className="primary-button" onClick={() => setOpen(true)}>{t('look')}</button>
    </div>
    {open && <PauseDialog language={language} scope={scope!} team={team} shared={shared!} onClose={() => setOpen(false)} onLeft={onLeft} />}
  </>;
}

function PauseDialog({ language, scope, team, shared, onClose, onLeft }: {
  language: LanguagePreference; scope: TeamExtensionScope; team?: string; shared: SharedExtensions; onClose: () => void; onLeft: (message: string) => void;
}) {
  const t = pluginPauseCopy(language), dialog = useRef<HTMLDialogElement>(null);
  const [plugins, setPlugins] = useState<ExtensionState[]>(), [busy, setBusy] = useState(false), [failure, setFailure] = useState('');
  useEffect(() => {
    let live = true;
    const element = dialog.current!;
    element.showModal();
    window.studio.extensionCatalog().then(result => { if (live) setPlugins(result); }, () => { if (live) setFailure(t('failed')); });
    return () => { live = false; element.close(); };
  }, []);
  const wanted = pausedPlugins(shared.duty).map(duty => ({ duty, plugin: plugins?.find(plugin => plugin.id === duty.id && !newerVersion(duty.version, plugin.version)) }));
  const usable = wanted.every(({ plugin }) => plugin && !plugin.blocked);
  async function allow() {
    setBusy(true); setFailure('');
    try {
      for (const { plugin } of wanted) if (plugin && !plugin.enabled) await window.studio.changeExtension({ id: plugin.id, version: plugin.version, action: plugin.installed && !plugin.review ? 'enable' : 'install' });
      // The list tells the team server and reads the answer. That also closes this window.
      window.dispatchEvent(new CustomEvent('branchloom:extensions-changed'));
    } catch { setFailure(t('failed')); }
    setBusy(false);
  }
  async function leave() {
    if (!window.confirm(t('leaveAsk').replace('{team}', team ?? '') + '\n\n' + t('leaveInfo'))) return;
    setBusy(true); setFailure('');
    try { await window.studio.leaveTeam({ workspaceId: scope.workspaceId, expectedMemberId: scope.expectedMemberId }); }
    catch (reason) { setFailure(/laufenden Agenten/.test(String(reason)) ? t('running') : t('leaveFailed')); setBusy(false); return; }
    onLeft(t('left').replace('{team}', team ?? ''));
  }
  return <dialog ref={dialog} className="plugin-pause" aria-labelledby="plugin-pause-heading" onCancel={event => { event.preventDefault(); if (!busy) onClose(); }}>
    <h2 id="plugin-pause-heading">{t('heading')}</h2>
    <p>{t('info')}</p>
    {plugins && wanted.map(({ duty, plugin }) => <section key={duty.id} aria-label={plugin?.name ?? duty.id}>
      <h3>{plugin?.name ?? duty.id}</h3>
      {plugin?.blocked ? <p>{t('blocked')}</p> : plugin ? <><p>{extensionCopy(language)(plugin.id === 'studio-models' ? 'studio' : 'report')}</p><PluginAccess entry={plugin} language={language} /></> : <p>{t('newerApp').replace('{version}', duty.version)}</p>}
    </section>)}
    {failure && <p role="alert">{failure}</p>}
    <footer>
      {plugins && usable && <button type="button" className="primary-button" disabled={busy} onClick={() => void allow()}>{extensionCopy(language)('allow')}</button>}
      <button type="button" className="secondary-button" disabled={busy} onClick={() => void leave()}>{t('leave')}</button>
      <button type="button" className="text-button" disabled={busy} onClick={onClose}>{t('later')}</button>
    </footer>
  </dialog>;
}
