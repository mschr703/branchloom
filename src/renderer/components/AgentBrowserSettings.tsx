import { useEffect, useState } from 'react';
import { Globe2 } from 'lucide-react';
import { BROWSER_STEP_RIGHTS, NO_BROWSER_RIGHTS, type AgentBrowserPolicy, type AgentBrowserRights } from '../../shared/agent-browser';
import { failureText } from '../failure-text';
import type { LanguagePreference } from '../language';
import { shownFailure } from '../phrase-book';
import { agentBrowserCopy } from './agent-browser-language';
import { SettingIcon } from './SettingRows';
import './agent-browser-settings.css';

const off = (projectId: string, origin = ''): Required<AgentBrowserPolicy> => ({ projectId, enabled: false, origin, rights: { ...NO_BROWSER_RIGHTS, targets: [] } });
const complete = (policy: AgentBrowserPolicy): Required<AgentBrowserPolicy> => ({ ...policy, rights: policy.rights ?? off('').rights });
const lines = (text: string): string[] => text.split('\n').map(line => line.trim()).filter(Boolean);

export function AgentBrowserSettings({ projectId, language = 'de' }: { projectId: string; language?: LanguagePreference }) {
  const t = agentBrowserCopy(language);
  const [policy, setPolicy] = useState(() => off(projectId));
  const [savedPolicy, setSavedPolicy] = useState(() => off(projectId));
  const [targets, setTargets] = useState('');
  const [available, setAvailable] = useState<boolean | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState<'saved' | 'moved' | null>(null);
  const busy = loading || saving || policy.projectId !== projectId;
  const input: Required<AgentBrowserPolicy> = { ...policy, rights: { ...policy.rights, targets: lines(targets) } };
  const changed = JSON.stringify(input) !== JSON.stringify(savedPolicy);

  function show(next: AgentBrowserPolicy) {
    const full = complete(next);
    // The order of the keys is the one of this form, so an unchanged form compares as unchanged.
    const { projectId: id, enabled, origin, rights: { navigate, reload, click, type, targets: more } } = full;
    const same = { projectId: id, enabled, origin, rights: { navigate, reload, click, type, targets: more } };
    setPolicy(same); setSavedPolicy(same); setTargets(more.join('\n'));
  }

  useEffect(() => {
    let active = true;
    setLoading(true); setError(''); setNotice(null);
    Promise.all([window.studio.agentBrowserPolicy(projectId), window.studio.agentBrowserAvailable()])
      .then(([saved, serviceAvailable]) => { if (active) { show(saved); setAvailable(serviceAvailable); } })
      .catch((reason: unknown) => { if (active) setError(failureText(reason)); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [projectId]);

  async function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setSaving(true); setError(''); setNotice(null);
    try {
      show(await window.studio.setAgentBrowserPolicy(input));
      setNotice('saved');
      setAvailable(await window.studio.agentBrowserAvailable());
    } catch (reason) { setError(failureText(reason)); }
    finally { setSaving(false); }
  }

  /** What was allowed belongs to the old address. Leaving it turns everything off once. */
  function move(origin: string) {
    if (policy.enabled && policy.origin === savedPolicy.origin && savedPolicy.enabled) { setPolicy(off(projectId, origin)); setTargets(''); setNotice('moved'); }
    else setPolicy({ ...policy, origin });
  }
  function read(enabled: boolean) { setPolicy({ ...off(projectId, policy.origin), enabled }); setTargets(''); }
  const allow = (right: Exclude<keyof AgentBrowserRights, 'targets'>, value: boolean) => setPolicy({ ...policy, rights: { ...policy.rights, [right]: value } });
  const granted = [t('read'), ...BROWSER_STEP_RIGHTS.filter(right => savedPolicy.rights[right]).map(right => t(right))].join(', ');

  return <section className="agent-browser-settings" aria-label={t('label')}>
    <SettingIcon icon={Globe2} />
    <div className="agent-browser-settings-head"><div><h3>{t('title')}</h3><p>{t('hint')}</p></div><span>{t(changed ? 'unsaved' : savedPolicy.enabled ? 'allowed' : 'blocked')}</span></div>
    <form onSubmit={(event) => void save(event)}>
      <label>{t('address')}<input type="url" value={policy.origin} disabled={busy} onChange={(event) => move(event.target.value)} placeholder="http://127.0.0.1:5173" spellCheck={false} aria-describedby="agent-browser-origin-help" /></label>
      <p id="agent-browser-origin-help">{t('addressHint')}</p>
      <fieldset disabled={busy}><legend>{t('rights')}</legend>
        <label className="agent-browser-choice"><input type="checkbox" checked={policy.enabled} onChange={(event) => read(event.target.checked)} /><span><strong>{t('read')}</strong> <small>{t('readHint')}</small></span></label>
        {BROWSER_STEP_RIGHTS.map(right => <label key={right} className="agent-browser-choice"><input type="checkbox" checked={policy.rights[right]} disabled={!policy.enabled} onChange={(event) => allow(right, event.target.checked)} /><span><strong>{t(right)}</strong> <small>{t(`${right}Hint`)}</small></span></label>)}
      </fieldset>
      <details open={savedPolicy.rights.targets.length > 0}><summary>{t('targets')} · {lines(targets).length || t('onlyLocal')}</summary>
        <label>{t('targetsLabel')}<textarea rows={3} value={targets} disabled={busy || !policy.enabled} onChange={(event) => setTargets(event.target.value)} placeholder="https://fonts.example" spellCheck={false} aria-describedby="agent-browser-targets-help" /></label>
        <p id="agent-browser-targets-help">{t('targetsHint')}</p></details>
      <div className="agent-browser-actions"><button type="submit" className="secondary-button" disabled={busy}>{t(saving ? 'saving' : 'save')}</button><small>{t('noScript')}</small></div>
    </form>
    {available === false ? <p className="agent-browser-unavailable" role="status">{t('unavailable')}</p> : null}
    {error ? <p className="inline-error" role="alert">{shownFailure(language, error)}</p> : null}
    {notice ? <p className="agent-browser-notice" role="status">{notice === 'moved' ? t('moved') : savedPolicy.enabled ? t('saved').replace('{origin}', () => savedPolicy.origin).replace('{rights}', () => granted) : t('denied')}</p> : null}
  </section>;
}
