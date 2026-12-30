import { disabledAgentMessage } from '../shared/agent-program-message';
import { canOnlyRead, type PhasePreview, type PhaseRules } from '../shared/phase-rules';
import { cardAgentChoice, launchSettings, phaseAgent } from './card-agent-choice';
import { isCardReference } from './card-reference-lock';
import { wireframeStartBlockReason } from './card-wireframe-gate';
import { destinationAfterTurn } from './direct-auto-review';
import { startsInOwnFolder } from './git-defaults';
import { cardRunGate } from './parallel-runs';
import { COLUMN_NEEDS_AGENT, phaseRules, readOnlyRefusal } from './phase-rules';
import { pendingBoardReviews } from './board-reviews';
import type { StudioStore } from './store';
import { checkPlanCardInputs } from './workflow-plan-inputs';

const reasonOf = (check: () => unknown): string[] => {
  try { check(); return []; } catch (error) { return [error instanceof Error ? error.message : String(error)]; }
};

/** What the rules of a column would do with one card. It reads the same checks a start uses and changes nothing. */
export function phasePreview(store: StudioStore, input: { projectId: string; columnId: string; cardId: string | null }): PhasePreview {
  const column = store.column(input.columnId), card = input.cardId ? store.card(input.cardId) : null;
  if (column.projectId !== input.projectId || (card && card.projectId !== input.projectId)) throw new Error('Diese Auswahl gehört nicht zum gewählten Projekt.');
  const rules = phaseRules(store, column.id), named = (id: string) => ({ id, name: store.column(id).name });
  const after = rules.access === 'read-only' ? null : destinationAfterTurn(store, input.projectId, column.id);
  const open = card ? pendingBoardReviews(store.db, card.projectId, card.id) : 0;
  return { entry: entryOf(store, column, card, rules),
    turnEnd: after ? { outcome: 'moves', column: named(after.targetId) } : { outcome: rules.next === 'approval' ? 'waits' : 'stays' },
    leave: rules.next === 'approval' ? { outcome: 'approval', column: rules.nextColumnId ? named(rules.nextColumnId) : null } : open ? { outcome: 'reviewed', open } : { outcome: 'free' } };
}

function entryOf(store: StudioStore, column: ReturnType<StudioStore['column']>, card: ReturnType<StudioStore['card']> | null, rules: PhaseRules): PhasePreview['entry'] {
  const choice = card ? cardAgentChoice(store.db, card.id) : null, agentId = choice?.agentId ?? column.agentId;
  const agent = store.agents().find(item => item.id === agentId) ?? null;
  const settings = !agent ? { model: null, effort: null } : choice ? launchSettings(store, card!.id, agent) : { model: column.model, effort: column.effort };
  const entry: PhasePreview['entry'] = { outcome: 'nothing', fixed: Boolean(choice), own: card ? startsInOwnFolder(store, card.id) : null, blockers: [],
    agent: agent && { id: agent.id, name: agent.name, model: settings.model ?? agent.model, effort: settings.effort } };
  if (card && isCardReference(store.db, card.id)) return { ...entry, outcome: 'reference' };
  if (card?.columnId === column.id) return { ...entry, outcome: 'here' };
  if (rules.start === 'none') return entry;
  entry.outcome = rules.start === 'ask' ? 'asks' : 'starts';
  // In the words of the start itself, which also say what to do.
  const refused = choice ? reasonOf(() => phaseAgent(store, card!.id, column))
    : !agent ? [COLUMN_NEEDS_AGENT] : !agent.enabled ? [disabledAgentMessage(agent.name)] : [];
  entry.blockers = [...new Set([
    ...(refused.length ? refused : agent && rules.access === 'read-only' && !canOnlyRead(agent.kind) ? [readOnlyRefusal(agent.name)] : []),
    ...(card ? [wireframeStartBlockReason(store, card.id) ?? '', ...cardRunGate(store, card.id, entry.own ? undefined : null).blockers,
      ...reasonOf(() => checkPlanCardInputs(store, card.id, entry.own!))] : []),
  ].filter(Boolean))];
  return entry;
}
