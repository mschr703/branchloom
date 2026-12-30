import { useEffect, useRef, useState } from 'react';
import { agentPrograms } from '../../shared/agent-program';
import type { AgentDetection, AgentPreset } from '../../shared/types';
import { useUiLanguage } from '../ui-language';
import { agentOptionLabel } from './AgentIdentity';
import { availabilityText } from './agent-availability-language';
import { programLabels } from './agent-program-language';

type State = 'pending' | 'missing' | 'unresolved' | 'found' | 'customPrompt';
type Check = { key: string; results: AgentDetection[] };

type DeviceProgram = Pick<AgentPreset, 'id' | 'kind'> & Partial<Pick<AgentPreset, 'command'>>;

/** Look up existing device IDs only. No project, checkout, credential or team data is sent. */
export function useDevicePrograms(enabled: readonly DeviceProgram[], scope: string) {
  const [check, setCheck] = useState<Check>();
  const [refresh, setRefresh] = useState(0);
  const lastRefresh = useRef(0);
  const supported = typeof window !== 'undefined' && typeof window.studio?.locateAgents === 'function';
  const key = JSON.stringify([scope, refresh, enabled.map(agent => [agent.id, agent.kind, agent.command])]);
  useEffect(() => {
    if (!supported || !enabled.length) { setCheck(undefined); return; }
    let active = true;
    const requested = refresh !== lastRefresh.current;
    lastRefresh.current = refresh;
    void window.studio.locateAgents({ profileIds: enabled.map(agent => agent.id), refresh: requested })
      .then(results => { if (active) setCheck({ key, results }); })
      .catch(() => { if (active) setCheck({ key, results: [] }); });
    return () => { active = false; };
  }, [key, supported]);

  const status = (agent?: DeviceProgram): State | null => {
    if (!agent || !supported) return null;
    if (check?.key !== key) return 'pending';
    // The planning view receives IDs and kinds only. Full device profiles also pin the exact command.
    const result = check.results.find(item => item.profileId === agent.id && item.kind === agent.kind &&
      (!('command' in agent) || item.command === agent.command));
    if (result?.status === 'found' && result.available) return 'found';
    return result?.status === 'missing' ? 'missing' : 'unresolved';
  };
  return { status, refresh: () => setRefresh(previous => previous + 1) };
}

export function useAgentAvailability(agents: AgentPreset[], scope: string, team = false) {
  const language = useUiLanguage();
  const t = availabilityText(language);
  const enabled = agents.filter(agent => agent.enabled);
  const lookup = useDevicePrograms(enabled, scope);
  const status = (agent?: AgentPreset): State | null => {
    if (team && agent?.kind === 'custom' && !agent.args?.some(value => value.includes('{prompt}'))) return 'customPrompt';
    return lookup.status(agent);
  };
  const names = enabled.map(agent => agentOptionLabel(agent, agent.role, language));
  return {
    status,
    noneFound: enabled.length > 0 && enabled.every(agent => status(agent) === 'missing' || status(agent) === 'unresolved'),
    blocked: (agent?: AgentPreset) => {
      const current = status(agent);
      return current !== null && current !== 'found';
    },
    label: (agent: AgentPreset, label = agentOptionLabel(agent, agent.role, language)) => {
      const current = status(agent);
      const name = agentOptionLabel(agent, agent.role, language);
      const duplicate = names.indexOf(name) !== names.lastIndexOf(name);
      return [label, duplicate && agent.model && !label.includes(agent.model) && agent.model, duplicate && '#' + agent.id.slice(-6),
        current && current !== 'pending' && t(current)].filter(Boolean).join(' · ');
    },
    refresh: lookup.refresh,
  };
}

export function AgentAvailability({ agent, lookup, team, disabled }: {
  agent?: AgentPreset; lookup: ReturnType<typeof useAgentAvailability>; team?: boolean; disabled?: boolean;
}) {
  return <ProgramStatus state={lookup.status(agent) ?? (lookup.noneFound ? 'noneFound' : null)} kind={agent?.kind}
    refresh={lookup.refresh} team={team} disabled={disabled} />;
}

export function ProgramStatus({ state, kind, refresh, team, disabled }: {
  state: State | 'noneFound' | null; kind?: AgentPreset['kind']; refresh: () => void; team?: boolean; disabled?: boolean;
}) {
  const language = useUiLanguage();
  const t = availabilityText(language);
  const programs = programLabels(language);
  const [failed, setFailed] = useState(false);
  if (!state) return null;
  if (state === 'customPrompt') return <p className="field-help" role="status">{t(state)}</p>;
  const checking = state === 'pending';
  const missing = !checking && state !== 'found';
  return <div className="field-help agent-availability">
    <span role="status">{t(state)}{!checking && ' · ' + t(missing ? team ? 'teamRepair' : 'repair' : 'scope')}</span>{' '}
    {missing && kind && kind !== 'custom' && typeof window.studio?.agentProgramAction === 'function' && <>
      <button type="button" className="text-button" disabled={disabled} title={agentPrograms[kind].guide}
        onClick={() => {
          setFailed(false);
          void window.studio.agentProgramAction({ action: 'guide', kind }).then(result => setFailed(result !== 'guideOpened'))
            .catch(() => setFailed(true));
        }}>{agentPrograms[kind].provider} · {programs('guide')}</button>{' '}
    </>}
    {/* Keep this button and its focus in place while the program lookup runs. */}
    <button key="retry" type="button" className="text-button" disabled={disabled} aria-disabled={checking || undefined}
      onClick={() => { if (!checking) { setFailed(false); refresh(); } }}>{t('recheck')}</button>
    {failed && <small className="inline-error" role="alert">{programs('failed')}</small>}
  </div>;
}
