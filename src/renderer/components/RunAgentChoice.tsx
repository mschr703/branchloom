import { useEffect, useState, type ReactNode } from 'react';
import type { CardAgent } from '../../shared/card-agent-choice';
import type { AgentPreset, ColumnEffort } from '../../shared/types';
import type { LanguagePreference } from '../language';
import { AgentModelFields, AgentSetupLine, levelNeedsProof, useCodexModels } from './AgentSetup';
import { cardPanelCopy } from './card-panel-language';
import './run-agent-choice.css';

/** Model and level that somebody sets for one start. Empty means that the card, its column or the profile decides. */
export function useRunSettings(card: { id: string }, agent: AgentPreset | undefined, base: CardAgent | null) {
  const [own, setOwn] = useState<{ key: string; model: string; effort: ColumnEffort | '' } | null>(null);
  const [open, setOpen] = useState(false);
  // Another card or agent starts with its own defaults again.
  const key = `${card.id}/${agent?.id ?? ''}`;
  const { model, effort } = own?.key === key ? own : { model: '', effort: '' as const };
  const inherited = base?.agentId === agent?.id ? base : null;
  const codex = useCodexModels((open || Boolean(model || effort)) && agent?.kind === 'codex');
  useEffect(() => setOpen(false), [card.id]);
  return {
    model, effort, inherited, codex, open, setOpen,
    change: (next: { model?: string; effort?: ColumnEffort | '' }) => setOwn({ key, model, effort, ...next }),
    /** A level that this device cannot start for the chosen model. */
    blocked: levelNeedsProof(agent, { model, effort }, null, codex.models, 'card-run', inherited),
    /** Only what was set here travels with the start. */
    request: { ...(model.trim() ? { model: model.trim() } : {}), ...(effort ? { effort } : {}) },
  };
}

/** One line says what will start. Opened, it changes agent, model and level for this start only. */
export function RunAgentChoice({ language, agents, chosen, settings, disabled, label, onAgent, children }: {
  language: LanguagePreference; agents: readonly AgentPreset[]; chosen: AgentPreset | undefined;
  settings: ReturnType<typeof useRunSettings>; disabled: boolean;
  label: (agent: AgentPreset) => string; onAgent: (id: string) => void; children?: ReactNode;
}) {
  const t = cardPanelCopy[language];
  const { model, effort, inherited, codex, open, setOpen, change } = settings;
  const custom = chosen?.kind === 'custom';
  // Without an agent the field stands open. It stays the same field after the choice, and what belongs to it appears below.
  return <details className="card-agent-choice" open={open || !chosen} onToggle={event => { if (chosen) setOpen(event.currentTarget.open); }}>
    <summary hidden={!chosen}>{chosen && <AgentSetupLine name={chosen.name} kind={chosen.kind} role={chosen.role}
      {...(custom ? {} : { model: model.trim() || inherited?.model || chosen.model || null, effort: effort || inherited?.effort || null })} />}
      <span className="card-agent-change">{t.changeAgent}</span></summary>
    <div className="card-agent-choice-fields"><label className="field-label">{t.agentForRun}<select value={chosen?.id ?? ''} disabled={disabled} onChange={event => { onAgent(event.target.value); setOpen(true); }}>
      {!chosen && <option value="">{t.chooseAgent}</option>}
      {agents.map(agent => <option key={agent.id} value={agent.id}>{label(agent)}</option>)}</select></label>
      {chosen && !custom && <AgentModelFields profile={chosen} model={model} effort={effort} codex={codex} place="card-run" column={inherited && { from: inherited.source, model: inherited.model === chosen.model ? null : inherited.model, effort: inherited.effort }}
        disabled={disabled} onModel={(model, effort) => change({ model, effort })} onEffort={value => change({ effort: value })} />}
      {children}
    </div>
  </details>;
}
