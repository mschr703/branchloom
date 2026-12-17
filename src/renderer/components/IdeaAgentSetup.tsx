import { useUiLanguage } from '../ui-language';
import { chatAgentText } from './chat-agent-language';
import { AgentIdentity, agentOptionLabel } from './AgentIdentity';
import { useEffect, useLayoutEffect, useState } from 'react';
import type { ProjectSnapshot, WorkflowAgentSettings } from '../../shared/types';
import './idea-agent-setup.css';

type Agent = ProjectSnapshot['agents'][number];

export function usableIdeaAgent(agent: Agent | undefined): boolean {
  return Boolean(agent?.enabled && agent.kind === 'codex');
}

export function ideaAgentReady(settings: WorkflowAgentSettings | null, agents: Agent[]): boolean {
  return Boolean(settings?.agentId && usableIdeaAgent(agents.find((agent) => agent.id === settings.agentId)));
}

export function IdeaAgentSetup({ agents, onReadyChange, onOpenAgents, disabled = false, context = 'ideas', active = true }: {
  agents: Agent[]; onReadyChange: (ready: boolean) => void; onOpenAgents?: () => void; disabled?: boolean;
  context?: 'ideas' | 'project' | 'task'; active?: boolean;
}) {
  const language = useUiLanguage();
  const t = chatAgentText[language];
  const [settings, setSettings] = useState<WorkflowAgentSettings | null>(null);
  const [choice, setChoice] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const available = agents.filter(usableIdeaAgent);
  const ready = active && ideaAgentReady(settings, agents);
  const agentKey = agents.map((agent) => `${agent.id}:${agent.kind}:${agent.enabled}`).join('|');

  useEffect(() => { onReadyChange(ready); }, [ready, onReadyChange]);
  useLayoutEffect(() => {
    if (!active) return;
    let live = true;
    setLoading(true); setSettings(null); setError(''); onReadyChange(false);
    if (typeof window.studio?.workflowAgentSettings !== 'function') {
      setLoading(false);
      return;
    }
    void window.studio.workflowAgentSettings().then((saved) => {
      if (!live) return;
      setSettings(saved);
      setChoice((current) => agents.some((agent) => agent.id === saved.agentId && usableIdeaAgent(agent)) ? saved.agentId!
        : available.some((agent) => agent.id === current) ? current : available[0]?.id ?? '');
    }).catch(() => { if (live) setError(t.loadError); })
      .finally(() => { if (live) setLoading(false); });
    return () => { live = false; };
  }, [active, agentKey, onReadyChange]);

  async function save() {
    const selected = available.find((agent) => agent.id === choice);
    if (!selected || saving || disabled) return;
    setSaving(true); setError('');
    try {
      const saved = await window.studio.saveWorkflowAgentSettings({
        agentId: selected.id,
        model: settings?.agentId === selected.id ? settings.model : null,
        effort: settings?.agentId === selected.id ? settings.effort : null,
      });
      setSettings(saved);
    } catch { setError(t.workflowError); }
    finally { setSaving(false); }
  }

  if (loading) return <p className="ideas-agent-setup" role="status">{t.checking}</p>;
  if (ready) {
    const agent = available.find(item => item.id === settings?.agentId);
    return context === 'project' && agent ? <p className="project-chat-recipient">
      {t.private} <AgentIdentity agent={agent} /> <span>{t.via}</span>
    </p> : null;
  }
  return <section className="ideas-agent-setup" aria-label={t.workflow}>
    <strong>{t[context]}</strong>
    {available.length ? <div className="ideas-agent-controls"><label>{t.codexAgent}
      <select aria-label={context === 'project' ? t.projectAgent : context === 'task' ? t.taskAgent : t.ideaAgent} value={choice} disabled={disabled || saving} onChange={(event) => setChoice(event.target.value)}>
        {available.map((agent) => <option key={agent.id} value={agent.id}>{agentOptionLabel(agent, 'planning', language)}</option>)}
      </select></label><button className="secondary-button" type="button" disabled={disabled || saving || !choice} onClick={() => void save()}>{saving ? t.savingSelection : context === 'project' ? t.selectChat : context === 'task' ? t.selectTask : t.selectIdea}</button></div>
      : <><p>{t.createHint}</p>{onOpenAgents ? <button className="text-button" type="button" disabled={disabled} onClick={onOpenAgents}>{t.openAgents}</button> : null}</>}
    <small>{t.notice}</small>
    {error ? <p className="ideas-feedback error" role="alert">{error}</p> : null}
  </section>;
}
