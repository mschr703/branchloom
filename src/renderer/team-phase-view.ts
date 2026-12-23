import type { CollaborativeTeamBoard } from '../main/team-remote-client';
import { canOnlyRead, laterColumns, wantsApproval, type PhasePreview, type PhaseRules } from '../shared/phase-rules';
import { agentKindName } from './components/AgentIdentity';
import { cardAgentCopy } from './components/card-agent-language';
import { phaseRulesCopy } from './components/phase-rules-language';
import type { LanguagePreference } from './language';
import { teamAgentName, teamAgentOf } from './team-card-agent-view';

type Lane = Pick<CollaborativeTeamBoard['columns'][number], 'id' | 'name' | 'startsAgent' | 'agent' | 'rules'>;
type Item = Pick<CollaborativeTeamBoard['cards'][number], 'id' | 'columnId' | 'agent' | 'phase' | 'runGate'>;

/** A shared board has its columns in order and names an automatic start differently. */
export const phaseColumns = <T extends Pick<Lane, 'startsAgent'>>(columns: readonly T[]) =>
  columns.map((column, position) => ({ ...column, position, autoStart: column.startsAgent === true }));

/** What somebody approves when this card goes on: the last run on screen. Undefined where no approval is needed. */
export function teamApproval(columns: readonly Lane[], card: Pick<Item, 'columnId' | 'phase'>, toId: string): { runId: string | null } | undefined {
  const rules = Object.fromEntries(columns.flatMap(column => column.rules ? [[column.id, column.rules]] : []));
  return wantsApproval(rules, phaseColumns(columns), card.columnId, toId) ? { runId: card.phase?.runId ?? null } : undefined;
}

/** The columns a rule can name, and the ones a card can reach by itself. */
export function nextColumns(columns: readonly Lane[], columnId: string) {
  const all = phaseColumns(columns), from = all.find(column => column.id === columnId);
  return { later: from ? laterColumns(all, from) : [], byItself: from ? laterColumns(all, from, true) : [] };
}

/** Whether a start on this device has to keep to reading. */
export const readsOnly = (columns: readonly Lane[], columnId: string): boolean => columns.find(column => column.id === columnId)?.rules?.access === 'read-only';

/** What the rules do with one card, told from the shared board alone. The coordinator and each device check again. */
export function teamPhasePreview(language: LanguagePreference, columns: readonly Lane[], column: Lane, card: Item | null, reference: boolean): PhasePreview {
  const t = phaseRulesCopy(language, true), rules: PhaseRules = column.rules!, named = (id: string | null | undefined) => {
    const found = columns.find(item => item.id === id);
    return found ? { id: found.id, name: found.name } : null;
  };
  const fixed = card?.agent ?? null, agent = card ? teamAgentOf({ columns: [...columns] }, card, column.id)?.setting ?? null : column.agent ?? null;
  const outcome = card && reference ? 'reference' : card?.columnId === column.id ? 'here' : rules.start === 'ask' && agent ? 'asks' : rules.start === 'auto' ? 'starts' : 'nothing';
  const blockers = outcome !== 'asks' && outcome !== 'starts' ? [] : [
    outcome === 'starts' && card?.agent?.hostReady === false && cardAgentCopy(language)('hostBlocks', { agent: teamAgentName(language, card.agent) }),
    rules.access === 'read-only' && agent && !canOnlyRead(agent.kind) && t('onlySome'),
    card?.runGate?.canStart === false && t('dependency'),
  ].filter((item): item is string => Boolean(item));
  const onward = rules.next === 'move' && !('resting' in rules) ? named(rules.nextColumnId) : rules.next === 'project' ? named(column.rules?.follows) : null;
  return { entry: { outcome, agent: agent && { id: agent.kind, name: agentKindName(agent.kind, language), model: agent.model, effort: agent.effort }, fixed: Boolean(fixed), own: null, blockers },
    turnEnd: onward ? { outcome: 'moves', column: onward } : { outcome: rules.next === 'approval' ? 'waits' : 'stays' },
    leave: rules.next === 'approval' ? { outcome: 'approval', column: named(rules.nextColumnId) } : { outcome: 'free' } };
}
