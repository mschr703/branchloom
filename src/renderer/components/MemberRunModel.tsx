import { useState } from 'react';
import type { AgentPreset, ColumnEffort } from '../../shared/types';
import { boardLabels } from '../board-language';
import type { LanguagePreference } from '../language';
import { AgentModelFields, levelName, useCodexModels } from './AgentSetup';

/** Model and level for one run on this device. The team's choice fills them in, a change here counts for this run only. */
export function MemberRunModel({ language, profile, model, effort, disabled, onModel, onEffort }: {
  language: LanguagePreference; profile: AgentPreset; model: string; effort: ColumnEffort | ''; disabled: boolean;
  onModel: (model: string, effort: ColumnEffort | '') => void; onEffort: (effort: ColumnEffort | '') => void;
}) {
  const t = boardLabels(language);
  const [open, setOpen] = useState(false);
  const codex = useCodexModels(open && profile.kind === 'codex');
  return <details className="remote-worker-model" onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>{t('modelLabel')} {[model.trim() || profile.model || t('defaultCli'), effort && levelName(effort, language)].filter(Boolean).join(' · ')}</summary>
    <div className="remote-worker-model-fields"><AgentModelFields profile={profile} model={model} effort={effort} codex={codex} place="card-run"
      disabled={disabled} onModel={onModel} onEffort={onEffort} /></div>
  </details>;
}
