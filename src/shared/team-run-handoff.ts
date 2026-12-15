import type { TeamCoordinationRef } from './team-coordination';
import { TEAM_CARD_LIMIT, TEAM_HISTORY_LIMIT } from './team-coordination';
import { validManagerId } from './team-manager-check-validation';

/** Only the direction within an approved agreement and the original source of a handoff. */
export interface TeamRunHandoff {
  groupId: string; revision: number;
  predecessors: { cardId: string; runId: string | null; noteIds?: string[] }[];
  successors: string[];
}

export function checkedRunHandoff(value: unknown, cardId: string, group?: TeamCoordinationRef): TeamRunHandoff {
  const hint = value as TeamRunHandoff;
  const fail = () => { throw Error('Die Reihenfolge passt nicht zur bestätigten Team-Absprache.'); };
  if (!group || !hint || !validManagerId(hint.groupId) || hint.groupId !== group.id || hint.revision !== group.revision
    || !Array.isArray(hint.predecessors) || !Array.isArray(hint.successors) ||
    !hint.predecessors.length && !hint.successors.length ||
    hint.predecessors.length + hint.successors.length >= TEAM_CARD_LIMIT) return fail();
  const ids = new Set([cardId]);
  const peer = (id: string) => {
    if (!validManagerId(id) || ids.has(id)) return fail();
    ids.add(id);
    return id;
  };
  return {
    groupId: hint.groupId, revision: hint.revision, successors: hint.successors.map(peer),
    predecessors: hint.predecessors.map(p => {
      if (!p || (p.runId !== null && !validManagerId(p.runId))) return fail();
      if (p.noteIds !== undefined && (p.runId !== null || !Array.isArray(p.noteIds)
        || p.noteIds.length > TEAM_HISTORY_LIMIT || !p.noteIds.every(validManagerId))) return fail();
      return { cardId: peer(p.cardId), runId: p.runId, ...(p.noteIds ? { noteIds: [...p.noteIds] } : {}) };
    }),
  };
}
