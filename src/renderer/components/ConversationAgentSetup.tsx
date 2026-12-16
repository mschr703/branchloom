import { useLayoutEffect, useState } from 'react';
import type { ConversationProfile, ConversationScope } from '../../shared/conversation-agent';
import type { AgentPreset } from '../../shared/types';
import { agentOptionLabel } from './AgentIdentity';
import { usableIdeaAgent } from './IdeaAgentSetup';
import './idea-agent-setup.css';

interface Props {
  scope: ConversationScope;
  agents: AgentPreset[];
  disabled: boolean;
  onReadyChange(ready: boolean): void;
  onOpenAgents?: () => void;
}

export function ConversationAgentSetup(props: Props) {
  const { projectId, role, team } = props.scope;
  return <Choice {...props} key={JSON.stringify([projectId, role, team?.workspaceId, team?.expectedMemberId])} />;
}

function Choice({ scope, agents, disabled, onReadyChange, onOpenAgents }: Props) {
  const [profile, setProfile] = useState<ConversationProfile>();
  const [choice, setChoice] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  const available = agents.filter(usableIdeaAgent);
  const identity = available.map(agent => agent.id).join('|');
  const current = available.find(agent => agent.id === profile?.settings.agentId);
  const fallback = available.find(agent => agent.id === profile?.workflowId);
  const changed = choice !== (profile?.overrideId ?? '');
  const design = scope.role === 'design';
  const label = design ? 'Designgespräche' : 'freie Ideengespräche';

  useLayoutEffect(() => {
    let active = true;
    setProfile(undefined); setError('');
    const load = window.studio.conversationAgent?.(scope);
    if (!load) { setError('Profil oder Projektzugriff konnte nicht geprüft werden.'); return; }
    void load.then(value => {
      if (!active) return;
      setProfile(value);
      setChoice(value.overrideId ?? (available.some(agent => agent.id === value.workflowId) ? '' : available[0]?.id ?? ''));
    }).catch(() => { if (active) setError('Profil oder Projektzugriff konnte nicht geprüft werden.'); });
    return () => { active = false; };
  }, [identity, retry]);

  useLayoutEffect(() => {
    onReadyChange(Boolean(current) && !saving && !changed);
  }, [current?.id, saving, changed, onReadyChange]);

  async function save() {
    if (!profile || saving || disabled || !changed) return;
    setSaving(true); setError('');
    try {
      const result = await window.studio.saveConversationAgent({ scope, agentId: choice || null });
      setProfile(result);
      setChoice(result.overrideId ?? '');
    } catch { setError('Profil konnte nicht gespeichert werden. Prüfe Agent und Projektzugriff.'); }
    finally { setSaving(false); }
  }

  if (!profile && !error) return <p className="ideas-agent-setup" role="status">Profil wird geprüft…</p>;
  const model = profile?.settings.model ?? current?.model;
  const controls = <>
    {available.length > 0 && <div className="ideas-agent-controls"><label>Profil für {label}
      <select value={choice} disabled={disabled || saving} onChange={event => setChoice(event.currentTarget.value)}>
        <option value="">Workflow-Standard{fallback ? ' · ' + fallback.name : ' · nicht eingerichtet'}</option>
        {profile?.overrideId && !current && <option value={profile.overrideId} disabled>Profil nicht verfügbar</option>}
        {available.map(agent => <option key={agent.id} value={agent.id}>
          {agentOptionLabel(agent, design ? 'design' : 'planning')}{agent.model ? ' · ' + agent.model : ''}
        </option>)}
      </select>
    </label><button className="secondary-button" type="button" disabled={disabled || saving || !changed}
      onClick={() => void save()}>{saving ? 'Speichere…' : !choice ? 'Standard nutzen' :
        design ? 'Für Designgespräche wählen' : 'Für Ideengespräche wählen'}</button></div>}
    {!available.length && <p>Lege unter „Agenten“ ein aktives Codex-CLI-Profil an.</p>}
    {onOpenAgents && <button className="text-button" type="button" disabled={disabled || saving} onClick={onOpenAgents}>Agenten öffnen</button>}
    <small>Gilt nur für {label} in diesem Projekt{scope.team ? ' und für dein Teamkonto' : ''} auf diesem Gerät.</small>
  </>;
  return <section className="ideas-agent-setup conversation-agent" aria-label={'Profil für ' + label}>
    {profile && (!current ? <><strong>Wähle ein aktives Codex-Profil für {label}.</strong>{controls}</> :
      <details>
        <summary>{profile.overrideId ? 'Projektprofil' : 'Workflow-Standard'} · {current.name}{model ? ' · ' + model : ''}{changed ? ' · Auswahl noch offen' : ''}</summary>
        {controls}
      </details>)}
    {error && <p role="alert">{error} <button type="button" className="text-button" disabled={disabled || saving}
      onClick={() => setRetry(value => value + 1)}>Erneut prüfen</button></p>}
  </section>;
}
