import { useCallback, useEffect, useId, useRef, useState } from 'react';
import type { CodexModel } from '../../shared/codex-models';
import { agentLevels } from '../../shared/column-settings';
import { deviceManagerEfforts } from '../../shared/device-manager';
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

export type LevelProblem = 'provider' | 'model' | 'catalog' | 'unverified' | 'unreported';
/** The levels a place can start, or a card run: there the program itself decides about a level nobody could check.
 * A review takes Codex and Claude Code, both with fewer levels than a card run. The other places name their levels. */
export type LevelPlace = readonly ColumnEffort[] | 'card-run' | 'review';
/** What an empty field takes from the column, or from the choice saved for the card. */
export type ColumnValues = { from?: 'card' | 'column'; model?: string | null; effort?: ColumnEffort | null } | null;

/** Offer only what the Codex CLI on this device advertises for exactly this model, and what the place can start.
 * Claude Code advertises nothing and takes the next lower level by itself, so it gets every level of the place. */
export function levelChoices({ kind, model, effort, models, place }: {
  kind?: AgentKind | null; model: string | null; effort: ColumnEffort | null; models: CodexModel[] | undefined;
  place?: LevelPlace;
}): { levels: ColumnEffort[]; problem: LevelProblem | null } {
  const named = typeof place === 'string';
  const open = place === 'card-run' ? agentLevels(kind) : kind !== 'claude' ? []
    : place === 'review' ? deviceManagerEfforts : place ?? agentLevels(kind);
  if (kind !== 'codex') return { levels: [...open], problem: !open.length ? 'provider' : !effort ? null
    : named || open.includes(effort) ? 'unreported' : 'unverified' };
  if (!models) return { levels: [...open], problem: null };
  const advertised = model ? models.find(item => item.id === model)?.efforts ?? [] : [];
  if (!advertised.length && open.length) return { levels: [...open], problem: effort ? 'unreported' : null };
  const most: readonly ColumnEffort[] | undefined = place === 'review' ? deviceManagerEfforts : place === 'card-run' ? undefined : place;
  const levels = most ? advertised.filter(level => most.includes(level)) : advertised;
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
  return Boolean(profile) && Boolean(own || effort)
    && levelChoices({ kind: profile!.kind, model: own || column?.model || profile!.model || null, effort: effort || column?.effort || null, models, place }).problem === 'unverified'
    && (profile!.id !== saved?.agentId || own !== (saved.model ?? '') || effort !== (saved.effort ?? ''));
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
  onModel: (model: string) => void;
  onEffort: (effort: ColumnEffort | '') => void;
}) {
  const language = useUiLanguage();
  const t = agentSetupText(language);
  const list = useId();
  const hint = useId();
  const own = model.trim();
  const { levels, problem } = levelChoices({ kind: profile?.kind, model: own || column?.model || profile?.model || null,
    effort: effort || column?.effort || null, models: codex.models, place });
  const noModel = !profile || disabled || profile.kind === 'custom';
  const text = !profile || problem === 'provider' ? null
    : problem === 'model' ? t('needModel') : problem === 'catalog' ? t('noCatalog')
      : problem === 'unverified' ? t('notVerified')
        : problem === 'unreported' ? effort ? t(profile.kind === 'claude' ? 'claudeLevel' : profile.kind === 'antigravity' ? 'antigravityLevel' : 'codexLevel') : null
          : profile.kind === 'codex' && !codex.models && place !== 'card-run' ? t('checking') : null;
  return <>
    <label className="agent-setup-model">{t('model')}<input aria-label={name && t('modelFor').replace('{0}', () => name)}
      value={model} maxLength={200} disabled={noModel} list={list}
      placeholder={column?.model ? `${column.model} (${t(column.from ?? 'column')})` : profile?.model ? `${profile.model} (${t('profile')})` : t('cliDefault')}
      onChange={event => onModel(event.currentTarget.value)} /></label>
    <datalist id={list}>{(profile?.kind === 'claude' ? claudeModels : profile?.kind === 'codex' && codex.models?.filter(item => !item.hidden).map(item => item.id) || [])
      .map(id => <option key={id} value={id} />)}</datalist>
    <label className="agent-setup-level">{t('level')}<select aria-label={name && t('levelFor').replace('{0}', () => name)}
      value={effort} disabled={!profile || disabled || (!effort && !levels.length)} aria-describedby={text ? hint : undefined} aria-invalid={problem === 'unverified' || undefined}
      onChange={event => onEffort(event.currentTarget.value as ColumnEffort | '')}>
      <option value="">{column?.effort ? `${levelName(column.effort, language)} (${t(column.from ?? 'column')})` : t('cliDefault')}</option>
      {effort && !levels.includes(effort) && <option value={effort} disabled>
        {levelName(effort, language)}{problem === 'unverified' && ` · ${t('unverified')}`}</option>}
      {levels.map(level => <option key={level} value={level}>{levelName(level, language)}</option>)}
    </select></label>
    {text && <p className="agent-setup-hint" id={hint} role="status">{text}
      {(problem === 'catalog' || problem === 'unverified' || (problem === 'unreported' && profile?.kind === 'codex')) && <>{' '}
        <button type="button" className="text-button" disabled={disabled} onClick={codex.reload}>{t('recheck')}</button></>}</p>}
  </>;
}
