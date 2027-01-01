import { useCallback, useEffect, useId, useRef, useState, type CSSProperties } from 'react';
import { RotateCcw } from 'lucide-react';
import type { CodexModel } from '../../shared/codex-models';
import { agentLevels } from '../../shared/column-settings';
import { deviceManagerEfforts } from '../../shared/device-manager';
import type { AgentPreset, ColumnEffort } from '../../shared/types';
import type { LanguagePreference } from '../language';
import { useUiLanguage } from '../ui-language';
import { agentSetupText, levelMeanings, levelNames } from './agent-setup-language';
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

export type LevelProblem = 'provider' | 'model' | 'catalog' | 'unverified' | 'unreported';
/** A review takes Codex and Claude Code, both with fewer levels than a card run. */
export type LevelPlace = readonly ColumnEffort[] | 'card-run' | 'review';
/** What an empty field takes from the column, or from the choice saved for the card. */
export type ColumnValues = { from?: 'card' | 'column'; model?: string | null; effort?: ColumnEffort | null } | null;

/** Offer only what the Codex CLI on this device advertises for exactly this model, and what the place can start.
 * Claude Code advertises nothing and takes the next lower level by itself, so it gets every level of the place. */
export function levelChoices({ kind, model, effort, models, place }: {
  kind?: AgentKind | null; model: string | null; effort: ColumnEffort | null; models: CodexModel[] | undefined;
  place?: LevelPlace;
}): { levels: ColumnEffort[]; problem: LevelProblem | null } {
  const limit = place === 'review' ? deviceManagerEfforts : place === 'card-run' ? undefined : place;
  const provider = agentLevels(kind);
  const allowed = provider.filter(level => !limit || limit.includes(level));
  if (kind !== 'codex') {
    if (!allowed.length || (kind !== 'claude' && place !== 'card-run')) return { levels: [], problem: 'provider' };
    return { levels: allowed, problem: !effort ? null : allowed.includes(effort) ? 'unreported' : 'unverified' };
  }
  if (!models) return { levels: [], problem: null };
  const advertised = model ? models.find(item => item.id === model)?.efforts ?? [] : [];
  const levels = allowed.filter(level => advertised.includes(level));
  if (effort && !levels.includes(effort)) return { levels, problem: 'unverified' };
  return { levels, problem: levels.length ? null : model ? 'catalog' : 'model' };
}

/** Names that Claude Code itself keeps on the newest model. Any full model name works as well. */
const claudeModels = ['opus', 'sonnet', 'haiku', 'fable'];

type SavedSetup = { agentId: string | null; model: string | null; effort: ColumnEffort | null };

/** A saved combination may outlive the local catalog. Only a new one needs proof. */
export function levelNeedsProof(profile: Pick<AgentPreset, 'id' | 'kind' | 'model'> | undefined, { model, effort }: { model: string; effort: ColumnEffort | '' },
  saved: SavedSetup | null | undefined, models: CodexModel[] | undefined, place?: LevelPlace, column?: ColumnValues): boolean {
  const own = model.trim();
  const effective = effort || column?.effort;
  if (!profile || !effective || (!own && !effort)) return false;
  if (profile.id === saved?.agentId && own === (saved.model ?? '') && effort === (saved.effort ?? '')) return false;
  const { levels } = levelChoices({ kind: profile.kind, model: own || column?.model || profile.model || null, effort: effective, models, place });
  return !levels.includes(effective);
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

/** Zero always removes the override. An old, unverified value stays visible but never becomes a selectable stop. */
export function EffortSlider({ levels, effort, onEffort, name, label, defaultLabel, inherited, invalid, disabled, describedBy, className }: {
  levels: readonly ColumnEffort[];
  effort: ColumnEffort | '';
  onEffort: (effort: ColumnEffort | '') => void;
  name?: string;
  label?: string;
  defaultLabel?: string;
  /** The level that counts while none is chosen here. */
  inherited?: ColumnEffort | null;
  invalid?: boolean;
  disabled?: boolean;
  describedBy?: string;
  className?: string;
}) {
  const language = useUiLanguage(), t = agentSetupText(language);
  const list = useId();
  const title = label ?? t('level');
  const fallback = defaultLabel ?? t('cliDefault');
  const current = (effort ? levelName(effort, language) : fallback) + (invalid ? ` · ${t('unverified')}` : '');
  const stops = ['', ...levels].map(level => ({ level, text: level ? levelName(level, language) : fallback }));
  const reset = t('resetLevel').replace('{0}', () => fallback);
  const at = effort ? levels.indexOf(effort) + 1 : 0, moved = useRef<'up' | 'down'>(undefined);
  const place = (stop: number) => levels.length ? stop / levels.length : 0;
  const choose = (stop: number) => { moved.current = stop < at ? 'down' : 'up'; onEffort(levels[stop - 1] ?? ''); };
  // The colour belongs to the level, not to its place on this rail. An unverified one gets none.
  const counts = invalid ? undefined : effort || inherited || undefined;
  const meaning = counts ? levelMeanings[counts][language] : invalid || defaultLabel !== undefined ? '' : t('cliDecides');
  return <div className={`agent-setup-level ${className ?? ''}`} data-level={counts} data-inherited={!effort && counts ? true : undefined} data-moved={moved.current}><div className="effort-grid">
    <label><span className="effort-head">{title} <strong key={current} className="effort-value">{current}</strong></span>
      {meaning && <small key={meaning} className="effort-meaning">{meaning}</small>}
      <span className="effort-rail" style={{ '--at': place(at) } as CSSProperties}>
        <input type="range" min={0} max={levels.length} step={1} list={list}
          value={at} title={stops.map(stop => stop.text).join(' · ')}
          aria-label={name ? t('levelFor').replace('{0}', () => name) : title}
          aria-valuetext={current} aria-invalid={invalid || undefined} aria-describedby={describedBy} disabled={disabled || !levels.length}
          onChange={event => choose(event.currentTarget.valueAsNumber)} />
        <span className="effort-track" aria-hidden="true">{stops.map(({ level }, stop) => <i key={level} style={{ '--stop': place(stop) } as CSSProperties}
          data-passed={stop <= at || undefined} data-counts={!effort && level && level === counts ? true : undefined} />)}</span>
        <i className="effort-thumb" aria-hidden="true" />
      </span>
      <datalist id={list} className={levels.length ? 'effort-stops' : undefined}>{stops.map(({ level, text }, index) =>
        <option key={level} data-level={level} data-here={index === at || undefined} value={index} label={text} style={{ '--stop': place(index) } as CSSProperties}
          onClick={disabled ? undefined : () => choose(index)}>{text}</option>)}</datalist>
    </label>
    <button type="button" className="effort-reset" aria-label={name ? `${reset} · ${name}` : reset} title={reset} disabled={disabled || !effort}
      onClick={() => choose(0)}><RotateCcw size={15} aria-hidden="true" /></button>
  </div></div>;
}

export function AgentModelFields({ profile, model, effort, codex, place, column, name, disabled, onModel, onEffort }: {
  profile: Pick<AgentPreset, 'kind' | 'model'> | undefined;
  /** Empty means that the profile or the CLI decides. */
  model: string;
  effort: ColumnEffort | '';
  codex: ReturnType<typeof useCodexModels>;
  /** Leave it out when the place can start every level. */
  place?: LevelPlace;
  column?: ColumnValues;
  /** Tells several of these fields on one page apart. */
  name?: string;
  disabled?: boolean;
  /** Apply these together. A model change must never send a level the next model does not offer. */
  onModel: (model: string, effort: ColumnEffort | '') => void;
  onEffort: (effort: ColumnEffort | '') => void;
}) {
  const language = useUiLanguage();
  const t = agentSetupText(language);
  const list = useId();
  const hint = useId();
  const [resetModel, setResetModel] = useState<string>();
  const beforeTyping = useRef<ColumnEffort | ''>('');
  const own = model.trim();
  const { levels, problem } = levelChoices({ kind: profile?.kind, model: own || column?.model || profile?.model || null,
    effort: effort || column?.effort || null, models: codex.models, place });
  const noModel = !profile || disabled || profile.kind === 'custom';
  const text = !profile || problem === 'provider' ? null
    : problem === 'model' ? t('needModel') : problem === 'catalog' ? t('noCatalog')
      : problem === 'unverified' ? t('notVerified')
        : problem === 'unreported' ? effort ? t(profile.kind === 'claude' ? 'claudeLevel' : 'antigravityLevel') : null
          : profile.kind === 'codex' && !codex.models ? t('checking') : null;
  const reset = !effort && resetModel === own && !column?.effort;
  function changeModel(next: string) {
    const nextModel = next.trim() || column?.model || profile?.model || null;
    // A partial model name must not erase a compatible choice while the person is typing.
    const wanted = effort || beforeTyping.current;
    const keep = !wanted || levelChoices({ kind: profile?.kind, model: nextModel, effort: wanted, models: codex.models, place }).levels.includes(wanted);
    setResetModel(keep ? undefined : next.trim());
    onModel(next, keep ? wanted : '');
  }
  return <>
    <label className="agent-setup-model">{t('model')}<input aria-label={name && t('modelFor').replace('{0}', () => name)}
      value={model} maxLength={200} disabled={noModel} list={list}
      placeholder={column?.model ? `${column.model} (${t(column.from ?? 'column')})` : profile?.model ? `${profile.model} (${t('profile')})` : t('cliDefault')}
      onFocus={() => { beforeTyping.current = effort; }} onBlur={() => { beforeTyping.current = ''; }}
      onChange={event => changeModel(event.currentTarget.value)} /></label>
    <datalist id={list}>{(profile?.kind === 'claude' ? claudeModels : profile?.kind === 'codex' && codex.models?.filter(item => !item.hidden).map(item => item.id) || [])
      .map(id => <option key={id} value={id} />)}</datalist>
    <EffortSlider levels={levels} effort={effort} name={name} disabled={!profile || disabled}
      defaultLabel={column?.effort ? `${levelName(column.effort, language)} (${t(column.from ?? 'column')})` : undefined}
      inherited={column?.effort} invalid={problem === 'unverified'} describedBy={text || reset ? hint : undefined}
      onEffort={next => { setResetModel(undefined); onEffort(next); }} />
    {(text || reset) && <p className="agent-setup-hint" id={hint} role="status">{reset && t('levelReset')}{reset && text && ' '}{text}
      {profile?.kind === 'codex' && (problem === 'catalog' || problem === 'unverified') && <>{' '}
        <button type="button" className="text-button" disabled={disabled} onClick={codex.reload}>{t('recheck')}</button></>}</p>}
  </>;
}
