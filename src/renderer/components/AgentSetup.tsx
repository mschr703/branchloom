import { useCallback, useEffect, useId, useRef, useState } from 'react';
import type { CodexModel } from '../../shared/codex-models';
import type { AgentPreset, ColumnEffort } from '../../shared/types';
import type { LanguagePreference } from '../language';
import { useUiLanguage } from '../ui-language';
import { agentSetupText, levelNames } from './agent-setup-language';
import { AgentIdentity, agentKindName } from './AgentIdentity';
import './agent-setup.css';

type AgentKind = AgentPreset['kind'];

export interface AgentSetupValues {
  name: string;
  kind?: AgentKind | null;
  /** Null is a known CLI default. Leave it undefined when nobody reported a model. */
  model?: string | null;
  modelFrom?: 'profile';
  effort?: string | null;
}

export function levelName(effort: string, language: LanguagePreference): string {
  return Object.hasOwn(levelNames, effort) ? levelNames[effort as ColumnEffort][language] : effort;
}

function details({ name, kind, model, modelFrom, effort }: AgentSetupValues, language: LanguagePreference) {
  const t = agentSetupText(language);
  const provider = kind ? agentKindName(kind, language) : '';
  const named = provider && name.toLowerCase().includes(provider.split(' ')[0]!.toLowerCase());
  const open = model === null && effort === null;
  return [
    ['provider', named ? '' : provider],
    ['model', open ? t('cliDefault') : model === undefined ? '' : model === null ? `${t('model')}: ${t('cliDefault')}`
      : model + (modelFrom === 'profile' ? ` (${t('profile')})` : '')],
    ['level', open || effort === undefined ? '' : effort === null ? `${t('level')}: ${t('cliDefault')}` : levelName(effort, language)],
  ].filter(part => part[1]) as Array<[part: string, text: string]>;
}

/** Name, provider, model and level in the same order wherever an agent is shown or started. */
export function agentSetup(setup: AgentSetupValues, language: LanguagePreference): string {
  return [setup.name, ...details(setup, language).map(part => part[1])].join(' · ');
}

export function AgentSetupLine(setup: AgentSetupValues & { role?: AgentPreset['role'] }) {
  const language = useUiLanguage();
  const parts = details(setup, language);
  return <span className="agent-setup" title={agentSetup(setup, language)}>
    <AgentIdentity name={setup.name} kind={setup.kind} role={setup.role} />
    {parts.length > 0 && <span className="agent-setup-details">{parts.map(([part, text], index) =>
      <span key={part} data-part={part}>{index ? ' · ' : ''}{text}</span>)}</span>}
  </span>;
}

export type LevelProblem = 'provider' | 'model' | 'catalog' | 'unverified';

/** Offer only what the Codex CLI on this device advertises for exactly this model. */
export function levelChoices({ kind, model, effort, models }: {
  kind?: AgentKind | null; model: string | null; effort: ColumnEffort | null; models: CodexModel[] | undefined;
}): { levels: ColumnEffort[]; problem: LevelProblem | null } {
  if (kind !== 'codex') return { levels: [], problem: 'provider' };
  if (!models) return { levels: [], problem: null };
  const levels = model ? models.find(item => item.id === model)?.efforts ?? [] : [];
  if (effort && !levels.includes(effort)) return { levels, problem: 'unverified' };
  return { levels, problem: levels.length ? null : model ? 'catalog' : 'model' };
}

/** Undefined while reading. A failed read is an empty catalog and never verifies a level. */
export function useCodexModels(active: boolean) {
  const [models, setModels] = useState<CodexModel[]>();
  const request = useRef(0);
  const reload = useCallback(() => {
    const current = ++request.current;
    const read = typeof window.studio?.codexModels === 'function' ? window.studio.codexModels() : Promise.resolve([]);
    void read.catch(() => []).then(value => { if (current === request.current) setModels(value); });
  }, []);
  useEffect(() => {
    if (active) reload();
    return () => { request.current++; };
  }, [active, reload]);
  return { models, reload };
}

export function AgentModelFields({ profile, model, effort, codex, disabled, onModel, onEffort }: {
  profile: Pick<AgentPreset, 'kind' | 'model'> | undefined;
  /** Empty means that the profile or the CLI decides. */
  model: string;
  effort: ColumnEffort | '';
  codex: ReturnType<typeof useCodexModels>;
  disabled?: boolean;
  onModel: (model: string) => void;
  onEffort: (effort: ColumnEffort | '') => void;
}) {
  const language = useUiLanguage();
  const t = agentSetupText(language);
  const list = useId();
  const hint = useId();
  const own = model.trim();
  const { levels, problem } = levelChoices({ kind: profile?.kind, model: own || profile?.model || null,
    effort: effort || null, models: codex.models });
  const text = !profile || problem === 'provider' ? null
    : problem === 'model' ? t('needModel') : problem === 'catalog' ? t('noCatalog')
      : problem === 'unverified' ? t('notVerified') : !codex.models ? t('checking') : null;
  return <>
    <label className="agent-setup-model">{t('model')}<input value={model} maxLength={200} disabled={!profile || disabled} list={list}
      placeholder={profile?.model ? `${profile.model} (${t('profile')})` : t('cliDefault')}
      onChange={event => onModel(event.currentTarget.value)} /></label>
    <datalist id={list}>{codex.models?.filter(item => !item.hidden).map(item => <option key={item.id} value={item.id} />)}</datalist>
    <label className="agent-setup-level">{t('level')}<select value={effort} disabled={!profile || disabled || (!effort && !levels.length)}
      aria-describedby={text ? hint : undefined} aria-invalid={problem === 'unverified' || undefined}
      onChange={event => onEffort(event.currentTarget.value as ColumnEffort | '')}>
      <option value="">{t('cliDefault')}</option>
      {effort && !levels.includes(effort) && <option value={effort} disabled>
        {levelName(effort, language)}{problem === 'unverified' && ` · ${t('unverified')}`}</option>}
      {levels.map(level => <option key={level} value={level}>{levelName(level, language)}</option>)}
    </select></label>
    {text && <p className="agent-setup-hint" id={hint} role="status">{text}
      {(problem === 'catalog' || problem === 'unverified') && <>{' '}
        <button type="button" className="text-button" disabled={disabled} onClick={codex.reload}>{t('recheck')}</button></>}</p>}
  </>;
}
