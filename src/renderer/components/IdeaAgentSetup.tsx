import { useUiLanguage } from '../ui-language';
import { chatAgentText } from './chat-agent-language';
import { agentLabels, installHint } from './agent-language';
import { agentKindName, agentOptionLabel } from './AgentIdentity';
import { AgentModelFields, levelNeedsProof, useCodexModels } from './AgentSetup';
import { agentSetupText } from './agent-setup-language';
import { ManagerGap, useSwitchedOn } from './ManagerGap';
import { choiceProblem, missingPrograms, standardProgramChecks, type StandardPrograms } from './ConversationAgentOptions';
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type MouseEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Bot, ChevronDown, Settings, X } from 'lucide-react';
import { canAdvise, isAdviceProgram } from '../../shared/advice';
import { deviceManagerEfforts } from '../../shared/device-manager';
import type { ColumnEffort, ProjectSnapshot, WorkflowAgentSettings } from '../../shared/types';
import type { ProjectChatRecipient } from '../../shared/project-chat';
import './idea-agent-setup.css';

type Agent = ProjectSnapshot['agents'][number];
/** The agent that answers while nobody has chosen one. The first question makes the choice. */
export interface AgentOffer<Taken = ProjectChatRecipient> { agent: Agent; take: () => Promise<Taken> }

export function usableIdeaAgent(agent: Agent | undefined): boolean {
  return Boolean(agent && canAdvise(agent));
}

export function ideaAgentReady(settings: WorkflowAgentSettings | null, agents: Agent[]): boolean {
  return Boolean(settings?.agentId && usableIdeaAgent(agents.find((agent) => agent.id === settings.agentId)));
}

export function ProjectAgentPicker({ id, title, anchor, loading, dismiss, children }: {
  id: string; title?: string; anchor: HTMLButtonElement; loading: boolean; dismiss: () => void; children: ReactNode;
}) {
  const t = chatAgentText[useUiLanguage()];
  const panel = useRef<HTMLDivElement>(null);
  const close = useCallback(() => {
    dismiss();
    anchor.focus({ preventScroll: true });
  }, [anchor, dismiss]);
  useLayoutEffect(() => {
    const box = panel.current!;
    function place() {
      const rect = anchor.getBoundingClientRect();
      const above = rect.top - 18;
      const below = window.innerHeight - rect.bottom - 18;
      const up = above >= below || above >= box.scrollHeight + 2;
      box.style.left = `${Math.max(12, Math.min(rect.left, window.innerWidth - box.offsetWidth - 12))}px`;
      box.style.maxHeight = `${Math.max(0, up ? above : below)}px`;
      box.style.bottom = up ? `${window.innerHeight - rect.top + 6}px` : 'auto';
      box.style.top = up ? 'auto' : `${rect.bottom + 6}px`;
    }
    function outside(event: Event) {
      if (event.target instanceof Node && !box.contains(event.target) && !anchor.contains(event.target)) dismiss();
    }
    function escape(event: KeyboardEvent) {
      if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing) return;
      event.preventDefault();
      event.stopPropagation();
      close();
    }
    place();
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(place);
    observer?.observe(anchor);
    observer?.observe(box);
    window.addEventListener('resize', place);
    document.addEventListener('scroll', place, true);
    document.addEventListener('pointerdown', outside, true);
    document.addEventListener('click', outside, true);
    document.addEventListener('focusin', outside, true);
    document.addEventListener('keydown', escape, true);
    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', place);
      document.removeEventListener('scroll', place, true);
      document.removeEventListener('pointerdown', outside, true);
      document.removeEventListener('click', outside, true);
      document.removeEventListener('focusin', outside, true);
      document.removeEventListener('keydown', escape, true);
    };
  }, [anchor, close, dismiss]);
  useLayoutEffect(() => {
    const box = panel.current!;
    (box.querySelector<HTMLElement>('select:enabled, .text-button:enabled') ?? box).focus({ preventScroll: true });
  }, [loading]);

  // Keep the popup outside the composer form, but inside the native chat dialog's focus boundary.
  return createPortal(<div ref={panel} id={id} role="dialog" aria-labelledby={id + '-title'} tabIndex={-1}
    className="ideas-agent-setup project-agent-picker">
    <div className="project-agent-heading"><strong id={id + '-title'}>{title ?? t.workflow}</strong>
      <button type="button" className="icon-button" aria-label={t.closePicker} title={t.closePicker} onClick={close}>
        <X aria-hidden="true" size={16} />
      </button>
    </div>
    {children}
  </div>, anchor.closest('dialog') ?? document.body);
}

/** The agent that answers, by name. Everything about the choice opens above it. */
export function AgentChip({ name, title, panel, open, disabled, onClick }: {
  name?: string; title: string; panel: string; open: boolean; disabled: boolean; onClick(event: MouseEvent<HTMLButtonElement>): void;
}) {
  const t = chatAgentText[useUiLanguage()];
  return <button type="button" className={`project-agent-trigger ${name ? 'agent-chip' : 'project-agent-choose'}`} disabled={disabled}
    aria-haspopup="dialog" aria-expanded={open} aria-controls={open ? panel : undefined} title={title} aria-label={name ? title : undefined} onClick={onClick}>
    {name ? <><bdi>{name}</bdi><ChevronDown size={14} aria-hidden="true" /></> : <><Bot size={17} aria-hidden="true" />{t.chooseAgent}</>}</button>;
}

export function IdeaAgentSetup({ agents: read, onReadyChange, onOpenAgents, onConfigured, onRecipient, onOffer, onProfile, disabled = false, context = 'ideas', active = true, popup: small = false }: {
  agents: Agent[]; onReadyChange: (ready: boolean) => void; onOpenAgents?: () => void; disabled?: boolean;
  onProfile?: (key: string) => void;
  onRecipient?: (recipient: ProjectChatRecipient | null | undefined) => void;
  /** Undefined while the choice is still being read. */
  onOffer?: (offer: AgentOffer | null | undefined) => void;
  context?: 'ideas' | 'project' | 'task'; active?: boolean; onConfigured?: () => void;
  /** Only the name of the agent stands in the field. The project chat always does it like this. */
  popup?: boolean;
}) {
  const language = useUiLanguage();
  const t = chatAgentText[language];
  const label = agentLabels(language);
  const [settings, setSettings] = useState<(WorkflowAgentSettings & { recipient?: ProjectChatRecipient | null }) | null>(null);
  const [programs, setPrograms] = useState<StandardPrograms>();
  const [retry, setRetry] = useState(0);
  const [choice, setChoice] = useState('');
  const [model, setModel] = useState('');
  const [effort, setEffort] = useState<ColumnEffort | ''>('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const project = context === 'project', popup = small || project;
  const pickerId = useId();
  const [anchor, setAnchor] = useState<HTMLButtonElement | null>(null);
  const generation = useRef(0);
  const returnAfterSave = useRef<HTMLButtonElement | null>(null);
  const dismiss = useCallback(() => { returnAfterSave.current = null; setAnchor(null); }, []);
  const codex = useCodexModels(project && Boolean(anchor));
  const [agents, switchedOn] = useSwitchedOn(read);
  const enabled = agents.filter(usableIdeaAgent);
  const checks = standardProgramChecks(enabled, programs);
  const available = enabled.filter(agent => !choiceProblem(agent, checks));
  const missing = missingPrograms(checks, available.length > 0, settings?.agentId);
  const ready = active && ideaAgentReady(settings, available) && (!project || settings?.recipient !== null);
  const agentKey = JSON.stringify(enabled.map(agent => [agent.id, agent.command, agent.args, agent.model, agent.name]));

  const chosen = available.find(agent => agent.id === choice);
  const needsProof = project && levelNeedsProof(chosen, { model, effort }, settings, codex.models, deviceManagerEfforts);
  /** Model and level belong to one agent. Another agent starts with its own profile. */
  function choose(agentId: string, saved = settings) {
    const own = saved?.agentId === agentId ? saved : null;
    setChoice(agentId); setModel(own?.model ?? ''); setEffort(own?.effort ?? '');
  }

  const canSend = ready && !(popup && (loading || saving));
  useLayoutEffect(() => { onRecipient?.(canSend ? settings?.recipient : null); }, [canSend, settings, onRecipient]);
  useEffect(() => { onReadyChange(canSend); }, [canSend, onReadyChange]);
  useEffect(() => {
    if (!returnAfterSave.current || !canSend || disabled) return;
    // Close in the same commit that enables the composer. Focus only once its field is usable.
    if (anchor) { setAnchor(null); return; }
    const trigger = returnAfterSave.current;
    returnAfterSave.current = null;
    if (onConfigured) onConfigured();
    else trigger.focus({ preventScroll: true });
  }, [canSend, anchor, disabled, onConfigured, settings]);
  useLayoutEffect(() => { if (!active || disabled || !popup) dismiss(); }, [active, disabled, popup, dismiss]);
  useLayoutEffect(() => {
    generation.current++;
    returnAfterSave.current = null;
    setSaving(false);
    if (!active) return;
    let live = true;
    setLoading(true); setSettings(null); setPrograms(undefined); setError(''); onReadyChange(false);
    if (typeof window.studio?.workflowAgentSettings !== 'function') {
      setLoading(false); setError(t.loadError);
      return;
    }
    // Saved notes share the workflow agent. Do not load or overwrite the free brainstorming choice.
    void window.studio.workflowAgentSettings(project ? 'private' : 'codex').then(({ codexStatus, claudeStatus, ...saved }) => {
      if (!live) return;
      setSettings(saved);
      setPrograms({ codexStatus, claudeStatus });
      const hints = standardProgramChecks(enabled, { codexStatus, claudeStatus });
      const candidates = enabled.filter(agent => !choiceProblem(agent, hints));
      choose(candidates.find(agent => agent.id === saved.agentId)?.id
        ?? (project && candidates.length > 1 ? '' : (candidates.find(agent => agent.id === choice)
          // Nobody chose yet. Codex keeps its place, although Claude Code comes first in the list.
          ?? candidates.find(agent => agent.kind === 'codex') ?? candidates[0])?.id ?? ''), saved);
    }).catch(() => { if (live) setError(t.loadError); })
      .finally(() => { if (live) setLoading(false); });
    return () => { live = false; generation.current++; };
  }, [active, agentKey, onReadyChange, context, retry]);

  /** Saves the choice and reads back who receives the chat, so that nothing goes to anybody else. */
  async function store(agentId: string, model: string | null, effort: WorkflowAgentSettings['effort']): Promise<NonNullable<typeof settings>> {
    const saved = await window.studio.saveWorkflowAgentSettings({ agentId, model, effort });
    if (popup && saved.agentId !== agentId) throw new Error(t.workflowError);
    if (!project || !settings || !('recipient' in settings)) return saved;
    const current = await window.studio.workflowAgentSettings('private');
    if (current.agentId !== agentId || !current.recipient) throw new Error(t.workflowError);
    return current;
  }
  const waiting = popup && active && !!onOffer && !loading && !!settings && !settings.agentId && (!project || 'recipient' in settings);
  const offered = waiting ? available.find(agent => agent.role === (project ? 'management' : 'planning')) ?? available[0] : undefined;
  useLayoutEffect(() => {
    if (canSend || offered) onProfile?.(JSON.stringify([offered?.id ?? settings?.agentId, settings?.model, settings?.effort]));
  }, [canSend, offered?.id, settings, onProfile]);
  const take = useRef<AgentOffer['take']>(undefined);
  take.current = async () => {
    if (!offered) throw new Error(t.workflowError);
    const request = generation.current;
    setSaving(true); setError('');
    try {
      const current = await store(offered.id, null, null);
      if (request !== generation.current) throw new Error(t.workflowError);
      setSettings(current);
      return current.recipient!;
    } finally { if (request === generation.current) setSaving(false); }
  };
  const offeredKey = offered && JSON.stringify([offered.id, offered.name, offered.model]);
  useLayoutEffect(() => {
    onOffer?.(offered ? { agent: offered, take: () => take.current!() } : loading ? undefined : null);
  }, [offeredKey, loading, onOffer]);

  async function save() {
    if (!chosen || !settings || saving || disabled || !active || needsProof) return;
    const selected = chosen;
    const request = generation.current;
    returnAfterSave.current = anchor;
    setSaving(true); setError('');
    try {
      // Only the picker of the chat shows both fields. Elsewhere they still hold what is saved for this agent.
      const saved = await store(selected.id, model.trim() || null, (effort || null) as WorkflowAgentSettings['effort']);
      if (request !== generation.current) return;
      setSettings(saved);
    } catch {
      if (request !== generation.current) return;
      returnAfterSave.current = null;
      if (project && 'recipient' in settings) setSettings(null);
      setError(t.workflowError);
    }
    finally { if (request === generation.current) setSaving(false); }
  }

  const recheck = <button type="button" className="text-button" disabled={disabled || saving}
    onClick={() => setRetry(value => value + 1)}>{label('retry')}</button>;
  const selection = <>
    <ManagerGap agentId={settings?.agentId} agents={agents} usable={enabled.map(agent => agent.id)} checked
      disabled={disabled || saving} onChanged={switchedOn} />
    {missing.length > 0 && <p role="status">{label(installHint(missing))}</p>}
    {available.length ? <div className="ideas-agent-controls"><label>{label('agent')}
      <select aria-label={project ? t.projectAgent : context === 'task' ? t.taskAgent : t.ideaAgent}
        value={choice} disabled={disabled || saving} onChange={event => {
          choose(event.target.value);
          if (project) setError('');
        }}>
        {project && !choice && <option value="" disabled>{t.chooseAgent}</option>}
        {enabled.map(agent => {
          const problem = choiceProblem(agent, checks);
          return <option key={agent.id} value={agent.id} disabled={!!problem}>
            {agentOptionLabel(agent, 'planning', language)}{problem && ' · ' + label(problem, agent.kind)}
          </option>;
        })}
      </select></label>
      {project && <details open={Boolean(settings?.agentId)}><summary>{agentSetupText(language)('both')}</summary>
        <div><AgentModelFields profile={chosen} model={model} effort={effort} codex={codex} place={deviceManagerEfforts}
          disabled={disabled || saving} onModel={setModel} onEffort={setEffort} /></div></details>}
      <button className="secondary-button" type="button" disabled={disabled || saving || !choice || needsProof}
        onClick={() => void save()}>{saving ? t.savingSelection : project ? choice && choice === settings?.agentId ? t.saveChoice : t.selectChat : context === 'task' ? t.selectTask : t.selectIdea}</button>
    </div>
      : !agents.some(agent => isAdviceProgram(agent.kind)) && <p>{t.createHint}</p>}
  </>;

  if (popup) {
    const agent = offered ?? (ready && available.find(item => item.id === settings?.agentId));
    const title = agent ? `${t.changeWorkflow} · ${agent.name} ${t.via.replace('{0}', agentKindName(agent.kind, language))}` : t.workflow;
    const open = active && !disabled && anchor;
    const toggle = (event: MouseEvent<HTMLButtonElement>) => {
      if (open) { dismiss(); return; }
      if (agent && !saving) choose(agent.id);
      setAnchor(event.currentTarget);
    };
    return <>
      {!project ? <AgentChip name={agent ? agent.name : undefined} title={title} panel={pickerId} open={!!open} disabled={disabled || !active || loading} onClick={toggle} /> :
      <button type="button" className={`project-agent-trigger ${agent ? 'project-chat-recipient' : 'project-agent-choose'}`}
        disabled={disabled || !active} aria-haspopup="dialog" aria-expanded={!!open} aria-controls={open ? pickerId : undefined}
        title={title} aria-label={agent ? title : undefined} onClick={toggle}>
        {agent ? <Settings size={17} aria-hidden="true" /> : <><Bot size={17} aria-hidden="true" />{t.chooseAgent}</>}
      </button>}
      {open && <ProjectAgentPicker id={pickerId} anchor={open} loading={loading} dismiss={dismiss}>
        {loading ? <p role="status">{t.checking}</p> : <>
          {settings && selection}
          {error && <p className="ideas-feedback error" role="alert">{error}</p>}
          {(!settings || missing.length > 0 || onOpenAgents) && <div className="ideas-agent-controls">
            {(!settings || missing.length > 0) && recheck}
            {onOpenAgents && <button className="text-button project-agent-open-agents" type="button" disabled={saving}
              onClick={() => { dismiss(); onOpenAgents(); }}>{t.openAgents}</button>}
          </div>}
          {settings && <small>{project ? t.workflowScope : t.notice}</small>}
        </>}
      </ProjectAgentPicker>}
    </>;
  }
  if (loading) return <p className="ideas-agent-setup" role="status">{t.checking}</p>;
  if (!settings && error) return <div className="ideas-agent-setup" role="alert">{error}{recheck}</div>;
  if (ready) return null;
  return <section className="ideas-agent-setup" aria-label={t.workflow}>
    <strong>{missing.length > 0 && settings?.agentId ? t.workflow : t[context]}</strong>
    {selection}
    {(missing.length > 0 || !enabled.length) && <div className="ideas-agent-controls">
      {onOpenAgents && <button className="text-button" type="button" disabled={disabled || saving} onClick={onOpenAgents}>{t.openAgents}</button>}
      {missing.length > 0 && recheck}
    </div>}
    <small>{t.notice}</small>
    {error ? <p className="ideas-feedback error" role="alert">{error}</p> : null}
  </section>;
}
