import { useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { canAdvise } from '../../shared/advice';
import type { AgentDetection, AgentPreset } from '../../shared/types';
import { useUiLanguage } from '../ui-language';
import { agentLabels } from './agent-language';
import { AgentProgramHelp } from './AgentProgramHelp';
import './conversation-programs.css';

interface Props {
  agents: AgentPreset[];
  checks: AgentDetection[];
  onChecked: (checks: AgentDetection[]) => void;
  disabled: boolean;
}

/** The team view has no local profile list. Offer the same device-only CLI help here.
 * Version checks run only on request and only for the profiles shown here. */
export function ConversationPrograms({ agents, checks, onChecked, disabled }: Props) {
  const t = agentLabels(useUiLanguage());
  const [detecting, setDetecting] = useState(false);
  const [failure, setFailure] = useState(false);
  const enabled = agents.filter(canAdvise);
  const programs = [...new Map(enabled.map(agent => [agent.command, agent])).values()];

  async function check(version = false) {
    if (detecting) return;
    setDetecting(true); setFailure(false);
    const profileIds = enabled.map(agent => agent.id);
    try { onChecked(version ? await window.studio.detectAgents({ profileIds })
      : await window.studio.locateAgents({ profileIds, refresh: true })); }
    catch { onChecked([]); setFailure(true); }
    finally { setDetecting(false); }
  }

  return <section className="conversation-programs" aria-label={t('programs')}>
    <div className="agent-profiles-head">
      <strong>{t('programs')}</strong>
      <button className="text-button" type="button" disabled={disabled || detecting || !programs.length} onClick={() => void check(true)}>
        <RefreshCw size={15} aria-hidden className={detecting ? 'spin' : ''} />{t(detecting ? 'checking' : 'check')}
      </button>
    </div>
    {failure && <p className="inline-error" role="alert">{t('failure')}</p>}
    {!programs.length && <p>{t('chooseActive')}</p>}
    {programs.map(agent => {
      const match = checks.find(item => item.profileId === agent.id && item.kind === agent.kind && item.command === agent.command);
      return <div key={JSON.stringify([agent.id, agent.command])} className="conversation-program">
        <strong>{agent.command !== agent.kind ? agent.name : agent.kind === 'codex' ? 'Codex CLI' : 'Claude Code'}</strong>
        {match ? <AgentProgramHelp item={match} detecting={disabled || detecting} onRecheck={check} /> : <small>{t('unchecked')}</small>}
      </div>;
    })}
  </section>;
}
