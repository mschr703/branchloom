import { useCallback, useId, useLayoutEffect, useRef, useState } from 'react';
import { advicePrograms, isAdviceProgram } from '../../shared/advice';
import { tunedRoles, type ConversationProfile, type ConversationScope } from '../../shared/conversation-agent';
import { deviceManagerEfforts } from '../../shared/device-manager';
import type { AgentPreset, ColumnEffort } from '../../shared/types';
import { AgentIdentity, agentKindName, withProgram } from './AgentIdentity';
import { useUiLanguage } from '../ui-language';
import { agentLabels, installHint } from './agent-language';
import { AgentModelFields, levelName, levelNeedsProof, useCodexModels } from './AgentSetup';
import { agentSetupText } from './agent-setup-language';
import { chatAgentText } from './chat-agent-language';
import { choiceProblem, ConversationAgentOptions, missingPrograms, standardProgramChecks } from './ConversationAgentOptions';
import { AgentChip, ProjectAgentPicker, usableIdeaAgent, type AgentOffer } from './IdeaAgentSetup';
import './idea-agent-setup.css';

interface Props {
  scope: ConversationScope;
  agents: AgentPreset[];
  disabled: boolean;
  onReadyChange(ready: boolean): void;
  onProfile?: (key: string) => void;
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

function Choice({ scope, agents, disabled, onReadyChange, onOpenAgents, popup, onOffer, onProfile }: Props) {
  const language = useUiLanguage();
  const t = agentLabels(language);
  const chat = chatAgentText[language];
  const disclosure = useRef<HTMLDetailsElement>(null);
  const [profile, setProfile] = useState<ConversationProfile>();
  const [choice, setChoice] = useState('');
  const [model, setModel] = useState('');
  const [effort, setEffort] = useState<ColumnEffort | ''>('');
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
  const tuned = tunedRoles.includes(scope.role) && enabled.find(agent => agent.id === choice);
  const codex = useCodexModels(Boolean(tuned && tuned.kind === 'codex' && (!popup || anchor)));
  const kept = profile?.overrideId && profile.overrideId === choice ? profile.settings : undefined;
  const changed = choice !== (profile?.overrideId ?? '') || Boolean(tuned) && (model.trim() !== (kept?.model ?? '') || effort !== (kept?.effort ?? ''));
  const needsProof = Boolean(tuned) && levelNeedsProof(tuned || undefined, { model, effort }, kept, codex.models, deviceManagerEfforts);
  const design = scope.role === 'design';
  const label = t('choose') + ' · ' + t(scope.role);
  // Somebody who chose before keeps that choice, also when its agent is gone.
  const offered = popup && onOffer && profile && !profile.settings.agentId
    ? available.find(agent => agent.role === 'planning') ?? available[0] : undefined;
  const saved = useRef<ConversationProfile>(undefined);
  saved.current = profile;
  /** Model and level belong to one agent. Another one starts with its own profile. */
  const choose = useCallback((id: string) => {
    const own = saved.current?.overrideId === id ? saved.current.settings : undefined;
    setChoice(id); setModel(own?.model ?? ''); setEffort(own?.effort ?? '');
  }, []);
  const dismiss = useCallback(() => { setAnchor(null); choose(saved.current?.overrideId ?? ''); setError(false); }, []);
  const take = useRef<() => Promise<unknown>>(undefined);
  take.current = async () => {
    const result = await window.studio.saveConversationAgent({ scope, agentId: offered!.id });
    if (result.settings.agentId !== offered!.id) throw Error();
    setProfile(saved.current = result); choose(offered!.id);
  };
  useLayoutEffect(() => {
    if (current || offered) onProfile?.(JSON.stringify([offered?.id ?? current?.id, profile?.settings.model, profile?.settings.effort]));
  }, [current?.id, offered?.id, profile, onProfile]);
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
      setProfile(saved.current = value);
      const hints = standardProgramChecks(enabled, value);
      const candidates = enabled.filter(agent => !choiceProblem(agent, hints, value.designSkill));
      const fallback = enabled.some(agent => agent.id === value.workflowId && !choiceProblem(agent, hints, value.designSkill, true));
      choose(value.overrideId ?? (fallback ? '' : candidates.length === 1 ? candidates[0]!.id : ''));
    }).catch(() => { if (active) setError(true); });
    return () => { active = false; };
  }, [identity, retry]);

  useLayoutEffect(() => {
    onReadyChange(Boolean(current) && !saving && !changed);
  }, [current?.id, saving, changed, onReadyChange]);

  async function save() {
    if (!profile || saving || disabled || !changed || !selected || needsProof) return;
    setSaving(true); setError(false);
    try {
      const tuning = tuned && (model.trim() || effort || kept?.model || kept?.effort) ? { model: model.trim() || null, effort: effort || null } : {};
      const result = await window.studio.saveConversationAgent({ scope, agentId: choice || null, ...tuning });
      setProfile(saved.current = result);
      choose(result.overrideId ?? '');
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
  const works = profile?.settings.model ?? current?.model;
  const controls = <>
    {canChoose && <div className="ideas-agent-controls"><label>{label}
      <select value={choice} disabled={disabled || saving} onChange={event => choose(event.currentTarget.value)}>
        <ConversationAgentOptions agents={agents} detections={checks} fallbackId={profile?.workflowId} selected={choice} skill={skill} />
      </select>
    </label>{tuned && <details open><summary>{agentSetupText(language)('both')}</summary>
      <div><AgentModelFields profile={tuned} model={model} effort={effort} codex={codex} place={deviceManagerEfforts}
        disabled={disabled || saving} onModel={(model, effort) => { setModel(model); setEffort(effort); }} onEffort={setEffort} /></div></details>}<button className="secondary-button" type="button" disabled={disabled || saving || !changed || !selected || needsProof}
      onClick={() => void save()}>{saving ? chat.savingSelection : !choice ? t('useDefault') : tuned && kept ? chat.saveChoice :
        design ? t('selectDesign') : scope.role === 'create' ? t('selectCreate') : scope.role === 'picture' ? t('selectPicture') : scope.role === 'build' ? t('selectBuild') : chat.selectIdea}</button>
      {current && changed && <button className="text-button" type="button" disabled={disabled || saving}
        onClick={() => { choose(profile?.overrideId ?? ''); setError(false); }}>{t('cancel')}</button>}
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
      <AgentChip name={agent && scope.role === 'ideas' ? withProgram(agent.name, agent.kind, language) : agent?.name}
        title={agent ? `${label} · ${agent.name} ${chat.via.replace('{0}', agentKindName(agent.kind, language))}` : label}
        panel={pickerId} open={!!anchor} disabled={disabled || reading} onClick={event => {
          if (anchor) { dismiss(); return; }
          if (offered) choose(offered.id);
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
          <span>{[agentKindName(current.kind, language), works, profile.settings.effort && levelName(profile.settings.effort, language),
            t(profile.overrideId ? 'project' : 'defaultWorkflow')].filter(Boolean).join(' · ')}</span>
          <span className="conversation-agent-change">{t(changed ? 'changed' : 'choose')}</span>
        </summary>
        {controls}
      </details>)}
    {failure}
  </section>;
}
