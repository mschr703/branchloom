import { useEffect, useState } from 'react';
import { ArrowRight, Bot } from 'lucide-react';
import { keptAgents } from '../../shared/agent-removal';
import type { AgentPreset } from '../../shared/types';
import type { LanguagePreference } from '../language';
import { AgentIdentity, agentKindName, agentRoleName } from './AgentIdentity';
import { quickPromptText } from './quick-prompt-language';
import { SettingGroup, SettingSwitch } from './SettingRows';
import { settingsCopy } from './settings-language';
import { settingsSectionText } from './settings-section-language';

/** Which profiles of this device may be chosen. Everything else about them stays in the agents view. */
export function AgentSettings({ language, onOpen, onChanged }: { language: LanguagePreference; onOpen?: () => void; onChanged?: () => void }) {
  const t = settingsSectionText(language), words = quickPromptText(language);
  const [agents, setAgents] = useState<AgentPreset[] | null>();
  const [saving, setSaving] = useState('');
  const [failed, setFailed] = useState(false);
  const [version, setVersion] = useState(0);
  useEffect(() => {
    let live = true;
    void window.studio.agents().then(all => { if (live) setAgents(keptAgents(all)); }).catch(() => { if (live) setAgents(null); });
    return () => { live = false; };
  }, [version]);

  async function enable(agent: AgentPreset, enabled: boolean) {
    setSaving(agent.id); setFailed(false);
    try {
      const saved = await window.studio.saveAgent({ ...agent, enabled });
      setAgents(current => current?.map(item => item.id === saved.id ? saved : item));
      onChanged?.();
    } catch { setFailed(true); }
    finally { setSaving(''); }
  }

  return <SettingGroup icon={Bot} title={t('agentsTitle')} hint={t('agentsHint')} className="agent-settings" action={
    <button type="button" className="secondary-button" onClick={onOpen} disabled={!onOpen}>{settingsCopy[language].openAgents} <ArrowRight size={15} aria-hidden="true" /></button>}>
    {agents === null ? <p role="alert">{t('agentsUnread')}{' '}<button type="button" className="text-button" onClick={() => setVersion(value => value + 1)}>{words('retry')}</button></p>
      : !agents ? <p role="status">{t('agentsLoading')}</p>
        : agents.length ? agents.map(agent => <SettingSwitch key={agent.id} name={`agent-${agent.id}`} checked={agent.enabled} disabled={Boolean(saving)} onChange={enabled => void enable(agent, enabled)}
          label={<AgentIdentity agent={agent} />} hint={[agentKindName(agent.kind, language), agentRoleName(agent.role, language), agent.model].filter(Boolean).join(' · ')} />)
          : <p>{t('noAgents')}</p>}
    {failed && <p role="alert">{t('saveFailed')}</p>}
  </SettingGroup>;
}
