import { useCallback, useId, useLayoutEffect, useRef, useState } from 'react';
import { advicePrograms, isAdviceProgram } from '../../shared/advice';
import type { ConversationProfile, ConversationScope } from '../../shared/conversation-agent';
import type { AgentPreset } from '../../shared/types';
import { AgentIdentity, agentKindName } from './AgentIdentity';
import { useUiLanguage } from '../ui-language';
import { agentLabels, installHint } from './agent-language';
import { chatAgentText } from './chat-agent-language';
import { choiceProblem, ConversationAgentOptions, missingPrograms, standardProgramChecks } from './ConversationAgentOptions';
import { AgentChip, ProjectAgentPicker, usableIdeaAgent, type AgentOffer } from './IdeaAgentSetup';
import './idea-agent-setup.css';

interface Props {
  scope: ConversationScope;
  agents: AgentPreset[];
  disabled: boolean;
  onReadyChange(ready: boolean): void;
  onOpenAgents?: () => void;
  /** Only the name of the agent stands in the field, everything else opens above it. */
  popup?: boolean;
  /** The agent that answers while nobody has chosen one. Undefined while the choice is still being read. */
  onOffer?: (offer: AgentOffer<unknown> | null | undefined) => void;
}

export function ConversationAgentSetup(props: Props) {
  const { projectId, role, team } = props.scope;
  return <Choice {...props} key={JSON.stringify([projectId, role, team?.workspaceId, team?.expectedMemberId])} />;
}

function Choice({ scope, agents, disabled, onReadyChange, onOpenAgents, popup, onOffer }: Props) {
  const language = useUiLanguage();
  const t = agentLabels(language);
  const chat = chatAgentText[language];
  const disclosure = useRef<HTMLDetailsElement>(null);
  const [profile, setProfile] = useState<ConversationProfile>();
  const [choice, setChoice] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(false);
  const [retry, setRetry] = useState(0);
  const pickerId = useId();
  const [anchor, setAnchor] = useState<HTMLButtonElement | null>(null);
  const enabled = agents.filter(usableIdeaAgent);
  const identity = JSON.stringify(enabled.map(agent => [agent.id, agent.command, agent.args, agent.model]));
  const checks = standardProgramChecks(enabled, profile);
  const skill = profile?.designSkill;
  const available = enabled.filter(agent => !choiceProblem(agent, checks, skill));
  const missing = missingPrograms(checks, available.length > 0, profile?.settings.agentId);
  const current = enabled.find(agent => agent.id === profile?.settings.agentId &&
    !choiceProblem(agent, checks, skill, !profile?.overrideId));
  const selected = enabled.find(agent => agent.id === (choice || profile?.workflowId) &&
    !choiceProblem(agent, checks, skill, !choice));
  const canChoose = available.length > 0 || enabled.some(agent => agent.id === profile?.workflowId &&
    !choiceProblem(agent, checks, skill, true));
  const changed = choice !== (profile?.overrideId ?? '');
  const design = scope.role === 'design';
  const label = t('choose') + ' · ' + t(scope.role);
  // Somebody who chose before keeps that choice, also when its agent is gone.
  const offered = popup && onOffer && profile && !profile.settings.agentId
    ? available.find(agent => agent.role === 'planning') ?? available[0] : undefined;
  const saved = useRef('');
  saved.current = profile?.overrideId ?? '';
  const dismiss = useCallback(() => { setAnchor(null); setChoice(saved.current); setError(false); }, []);
  const take = useRef<() => Promise<unknown>>(undefined);
  take.current = async () => { setProfile(await window.studio.saveConversationAgent({ scope, agentId: offered!.id })); setChoice(offered!.id); };
  const offeredKey = offered && JSON.stringify([offered.id, offered.name]);
  const reading = !profile && !error;
  useLayoutEffect(() => {
    onOffer?.(offered ? { agent: offered, take: () => take.current!() } : reading ? undefined : null);
  }, [offeredKey, reading, onOffer]);
  useLayoutEffect(() => { if (disabled) setAnchor(null); }, [disabled]);

  useLayoutEffect(() => {
    let active = true;
    setProfile(undefined); setError(false);
    const load = window.studio.conversationAgent?.(scope);
    if (!load) { setError(true); return; }
    void load.then(value => {
      if (!active) return;
      setProfile(value);
      const hints = standardProgramChecks(enabled, value);
      const candidates = enabled.filter(agent => !choiceProblem(agent, hints, value.designSkill));
      const fallback = enabled.some(agent => agent.id === value.workflowId && !choiceProblem(agent, hints, value.designSkill, true));
      setChoice(value.overrideId ?? (fallback ? '' : candidates.length === 1 ? candidates[0]!.id : ''));
    }).catch(() => { if (active) setError(true); });
    return () => { active = false; };
  }, [identity, retry]);

  useLayoutEffect(() => {
    onReadyChange(Boolean(current) && !saving && !changed);
  }, [current?.id, saving, changed, onReadyChange]);

  async function save() {
    if (!profile || saving || disabled || !changed || !selected) return;
    setSaving(true); setError(false);
    try {
      const result = await window.studio.saveConversationAgent({ scope, agentId: choice || null });
      setProfile(result);
      setChoice(result.overrideId ?? '');
      if (anchor) { setAnchor(null); anchor.focus({ preventScroll: true }); }
      if (disclosure.current) {
        disclosure.current.open = false;
        disclosure.current.querySelector('summary')?.focus({ preventScroll: true });
      }
    } catch { setError(true); }
    finally { setSaving(false); }
  }

  function skillHint({ missing: absent }: NonNullable<ConversationProfile['designSkill']>) {
    const chosen = enabled.find(agent => agent.id === profile?.settings.agentId);
    return advicePrograms.every(program => absent.includes(program)) ? t(installHint(absent))
      : absent.some(program => program === chosen?.kind) ? t('designLauncher', chosen!.kind) : t('designProfile');
  }

  if (reading && !popup) return <p className="ideas-agent-setup" role="status">{t('loadingAgent')}</p>;
  const model = profile?.settings.model ?? current?.model;
  const controls = <>
    {canChoose && <div className="ideas-agent-controls"><label>{label}
      <select value={choice} disabled={disabled || saving} onChange={event => setChoice(event.currentTarget.value)}>
        <ConversationAgentOptions agents={agents} detections={checks} fallbackId={profile?.workflowId} selected={choice} skill={skill} />
      </select>
    </label><button className="secondary-button" type="button" disabled={disabled || saving || !changed || !selected}
      onClick={() => void save()}>{saving ? chat.savingSelection : !choice ? t('useDefault') :
        design ? t('selectDesign') : scope.role === 'create' ? t('selectCreate') : scope.role === 'picture' ? t('selectPicture') : chat.selectIdea}</button>
      {current && changed && <button className="text-button" type="button" disabled={disabled || saving}
        onClick={() => { setChoice(profile?.overrideId ?? ''); setError(false); }}>{t('cancel')}</button>}
    </div>}
    {!enabled.length && <p>{chat.createHint}</p>}
    {(onOpenAgents || missing.length > 0 || skill) && <div className="ideas-agent-controls">
      {onOpenAgents && <button className="text-button" type="button" disabled={disabled || saving} onClick={onOpenAgents}>{chat.openAgents}</button>}
      {(missing.length > 0 || skill) && <button type="button" className="text-button" disabled={disabled || saving}
        onClick={() => setRetry(value => value + 1)}>{t('retry')}</button>}
    </div>}
    {available.length > 0 && <small>{t(scope.team ? 'teamScope' : 'projectScope')} {agents.some(agent => !isAdviceProgram(agent.kind)) && t('adviceOnly')}</small>}
  </>;
  const failure = error && <p role="alert">{t('choiceFailed')} <button type="button" className="text-button" disabled={disabled || saving}
    onClick={() => setRetry(value => value + 1)}>{t('retry')}</button></p>;
  if (popup) {
    const agent = current ?? offered;
    return <>
      <AgentChip name={agent?.name} title={agent ? `${label} · ${agent.name} ${chat.via.replace('{0}', agentKindName(agent.kind, language))}` : label}
        panel={pickerId} open={!!anchor} disabled={disabled || reading} onClick={event => {
          if (anchor) { dismiss(); return; }
          if (offered) setChoice(offered.id);
          setAnchor(event.currentTarget);
        }} />
      {anchor && <ProjectAgentPicker id={pickerId} title={label} anchor={anchor} loading={reading} dismiss={dismiss}>
        {profile && missing.length > 0 && <p role="status">{t(installHint(missing))}</p>}
        {controls}{failure}
      </ProjectAgentPicker>}
    </>;
  }
  return <section className="ideas-agent-setup conversation-agent" aria-label={label}>
    {profile && (!current ? <>{skill ? <p role="status">{skillHint(skill)}</p>
      : missing.length ? <p role="status">{t(installHint(missing))}</p> : <strong>{t('chooseActive')}</strong>}{controls}</> :
      <details ref={disclosure}>
        <summary>
          <AgentIdentity agent={current} role={design ? 'design' : 'planning'} />
          <span>{[agentKindName(current.kind, language), model, t(profile.overrideId ? 'project' : 'defaultWorkflow')].filter(Boolean).join(' · ')}</span>
          <span className="conversation-agent-change">{t(changed ? 'changed' : 'choose')}</span>
        </summary>
        {controls}
      </details>)}
    {failure}
  </section>;
}
