import { useUiLanguage } from '../ui-language';
import { chatAgentText } from './chat-agent-language';
import { agentLabels } from './agent-language';
import { AgentIdentity, agentOptionLabel } from './AgentIdentity';
import { choiceProblem, standardCodexChecks } from './ConversationAgentOptions';
import { useEffect, useLayoutEffect, useState } from 'react';
import type { ProjectSnapshot, WorkflowAgentSettings } from '../../shared/types';
import type { ConversationProfile } from '../../shared/conversation-agent';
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
  const label = agentLabels(language);
  const [settings, setSettings] = useState<WorkflowAgentSettings | null>(null);
  const [codexStatus, setCodexStatus] = useState<ConversationProfile['codexStatus']>();
  const [retry, setRetry] = useState(0);
  const [choice, setChoice] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const enabled = agents.filter(usableIdeaAgent);
  const checks = standardCodexChecks(enabled, codexStatus);
  const available = enabled.filter(agent => !choiceProblem(agent, checks));
  const missing = available.length < enabled.length;
  const ready = active && ideaAgentReady(settings, available);
  const agentKey = JSON.stringify(enabled.map(agent => [agent.id, agent.command]));

  useEffect(() => { onReadyChange(ready); }, [ready, onReadyChange]);
  useLayoutEffect(() => {
    if (!active) return;
    let live = true;
    setLoading(true); setSettings(null); setCodexStatus(undefined); setError(''); onReadyChange(false);
    if (typeof window.studio?.workflowAgentSettings !== 'function') {
      setLoading(false); setError(t.loadError);
      return;
    }
    // Saved notes share the workflow agent. Do not load or overwrite the free brainstorming choice.
    const read = context === 'ideas' ? window.studio.workflowAgentSettings('codex') : window.studio.workflowAgentSettings();
    void read.then(({ codexStatus, ...saved }) => {
      if (!live) return;
      setSettings(saved);
      setCodexStatus(codexStatus);
      const hints = standardCodexChecks(enabled, codexStatus);
      const candidates = enabled.filter(agent => !choiceProblem(agent, hints));
      setChoice(current => candidates.find(agent => agent.id === saved.agentId)?.id
        ?? candidates.find(agent => agent.id === current)?.id ?? candidates[0]?.id ?? '');
    }).catch(() => { if (live) setError(t.loadError); })
      .finally(() => { if (live) setLoading(false); });
    return () => { live = false; };
  }, [active, agentKey, onReadyChange, context, retry]);

  async function save() {
    const selected = available.find((agent) => agent.id === choice);
    if (!selected || !settings || saving || disabled) return;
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
  const recheck = <button type="button" className="text-button" disabled={disabled || saving}
    onClick={() => setRetry(value => value + 1)}>{label('retry')}</button>;
  if (!settings && error) return <div className="ideas-agent-setup" role="alert">{error}{recheck}</div>;
  if (ready) {
    const agent = available.find(item => item.id === settings?.agentId);
    return context === 'project' && agent ? <p className="project-chat-recipient">
      {t.private} <AgentIdentity agent={agent} /> <span>{t.via}</span>
    </p> : null;
  }
  return <section className="ideas-agent-setup" aria-label={t.workflow}>
    <strong>{missing && settings?.agentId ? t.workflow : t[context]}</strong>
    {missing && <p role="status">{label('installCodex')}</p>}
    {available.length ? <div className="ideas-agent-controls"><label>{t.codexAgent}
      <select aria-label={context === 'project' ? t.projectAgent : context === 'task' ? t.taskAgent : t.ideaAgent} value={choice} disabled={disabled || saving} onChange={(event) => setChoice(event.target.value)}>
        {enabled.map(agent => {
          const problem = choiceProblem(agent, checks);
          return <option key={agent.id} value={agent.id} disabled={!!problem}>
            {agentOptionLabel(agent, 'planning', language)}{problem && ' · ' + label(problem)}
          </option>;
        })}
      </select></label><button className="secondary-button" type="button" disabled={disabled || saving || !choice} onClick={() => void save()}>{saving ? t.savingSelection : context === 'project' ? t.selectChat : context === 'task' ? t.selectTask : t.selectIdea}</button></div>
      : !enabled.length && <p>{t.createHint}</p>}
    {(missing || !enabled.length) && <div className="ideas-agent-controls">
      {onOpenAgents && <button className="text-button" type="button" disabled={disabled || saving} onClick={onOpenAgents}>{t.openAgents}</button>}
      {missing && recheck}
    </div>}
    <small>{t.notice}</small>
    {error ? <p className="ideas-feedback error" role="alert">{error}</p> : null}
  </section>;
}
