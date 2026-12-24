import type { AdviceProgram } from '../shared/advice';
import { deviceManagerEfforts, type DeviceManagerEffort } from '../shared/device-manager';
import type { AgentPreset } from '../shared/types';
import { codexManagerEfforts } from './codex-manager-efforts';
import { isClaudeReviewer } from './isolated-claude-review';
import { isVisualReviewer } from './visual-review-cli';

/** Whom `runIsolatedTextReview` can ask. Both programs start without tools and never with options of the profile. */
export const isTextAdvisor = (agent: AgentPreset): agent is AgentPreset & { kind: AdviceProgram } => isVisualReviewer(agent) || isClaudeReviewer(agent);

/** The levels to offer. Codex ties them to a model of its catalog, Claude Code takes each of them with any model. */
export function advisorLevels() {
  let catalog: ReturnType<typeof codexManagerEfforts> | undefined;
  return ({ kind, model }: Pick<AgentPreset, 'kind' | 'model'>): DeviceManagerEffort[] | undefined =>
    kind === 'claude' ? [...deviceManagerEfforts] : model ? (catalog ??= codexManagerEfforts()).get(model) : undefined;
}

/** How shared answers name their source. */
export const advisorLabel = ({ kind, model }: Pick<AgentPreset, 'kind' | 'model'>) => `${kind === 'claude' ? 'Claude Code' : 'Codex'} · ${model ?? 'Standard'}`;
