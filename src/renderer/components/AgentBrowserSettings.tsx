import { useEffect, useState } from 'react';
import type { AgentBrowserPolicy } from '../../shared/agent-browser';
import type { LanguagePreference } from '../language';
import { projectSettingsCopy } from './project-settings-language';
import './agent-browser-settings.css';

const messageOf = (reason: unknown): string => reason instanceof Error ? reason.message : String(reason);

export function AgentBrowserSettings({ projectId, language = 'de' }: { projectId: string; language?: LanguagePreference }) {
  const t = projectSettingsCopy[language];
  const [policy, setPolicy] = useState<AgentBrowserPolicy>({ projectId, enabled: false, origin: '' });
  const [savedPolicy, setSavedPolicy] = useState<AgentBrowserPolicy>({ projectId, enabled: false, origin: '' });
  const [available, setAvailable] = useState<boolean | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState(false);

  useEffect(() => {
    let active = true;
    setLoading(true); setError(''); setNotice(false);
    Promise.all([window.studio.agentBrowserPolicy(projectId), window.studio.agentBrowserAvailable()])
      .then(([saved, serviceAvailable]) => { if (active) { setPolicy(saved); setSavedPolicy(saved); setAvailable(serviceAvailable); } })
      .catch((reason: unknown) => { if (active) setError(messageOf(reason)); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [projectId]);

  async function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving || loading || policy.projectId !== projectId) return;
    setSaving(true); setError(''); setNotice(false);
    try {
      const saved = await window.studio.setAgentBrowserPolicy(policy);
      setPolicy(saved);
      setSavedPolicy(saved);
      setNotice(true);
      setAvailable(await window.studio.agentBrowserAvailable());
    } catch (reason) { setError(messageOf(reason)); }
    finally { setSaving(false); }
  }

  return <section className="agent-browser-settings" aria-label={t.browserLabel}>
    <div className="agent-browser-settings-head"><div><h3>{t.browserTitle}</h3><p>{t.browserHint}</p></div><span>{policy.enabled !== savedPolicy.enabled || policy.origin !== savedPolicy.origin ? t.unsaved : savedPolicy.enabled ? t.allowed : t.blocked}</span></div>
    <form onSubmit={(event) => void save(event)}>
      <label>{t.address}<input type="url" value={policy.origin} disabled={loading || saving || policy.projectId !== projectId} onChange={(event) => setPolicy((old) => ({ ...old, origin: event.target.value }))} placeholder="http://127.0.0.1:5173" spellCheck={false} aria-describedby="agent-browser-origin-help" /></label>
      <p id="agent-browser-origin-help">{t.originHint}</p>
      <label className="agent-browser-choice"><input type="checkbox" checked={policy.enabled} disabled={loading || saving || policy.projectId !== projectId} onChange={(event) => setPolicy((old) => ({ ...old, enabled: event.target.checked }))} /><span>{t.allowBrowser}</span></label>
      <div className="agent-browser-actions"><button type="submit" className="secondary-button" disabled={loading || saving || policy.projectId !== projectId}>{saving ? t.saving : t.saveBrowser}</button><small>{t.browserLimit}</small></div>
    </form>
    {available === false ? <p className="agent-browser-unavailable" role="status">{t.browserUnavailable}</p> : null}
    {error ? <p className="inline-error" role="alert">{error}</p> : null}
    {notice ? <p className="agent-browser-notice" role="status">{savedPolicy.enabled
      ? t.browserSaved.replace('{origin}', () => savedPolicy.origin) : t.browserDenied}</p> : null}
  </section>;
}
