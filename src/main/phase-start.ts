import type { Session } from '../shared/types';
import { phaseAgent } from './card-agent-choice';
import { prepareCardFolder } from './card-folder-preparation';
import type { SessionRunner } from './cli';
import { startsInOwnFolder } from './git-defaults';
import { phaseWaits } from './phase-rules';
import { assertPredecessorCode } from './predecessor-code';
import type { StudioStore } from './store';
import { checkPlanCardInputs } from './workflow-plan-inputs';

/** The person approves this one arrival. A second click, an earlier arrival or a run in between starts nothing. */
export async function approvePhaseStart(store: StudioStore, runner: Pick<SessionRunner, 'start'>, input: { projectId: string; cardId: string; entry: string }): Promise<Session> {
  if (!input || typeof input.projectId !== 'string' || typeof input.cardId !== 'string' || typeof input.entry !== 'string') throw new Error('Diese Karte ist nicht verfügbar.');
  const agentId = () => {
    const wait = phaseWaits(store, input.projectId)[input.cardId];
    if (wait?.kind !== 'start' || wait.entry !== input.entry) throw new Error('Diese Karte wartet nicht mehr auf den Start.');
    return phaseAgent(store, input.cardId, store.column(wait.columnId))!;
  };
  agentId();
  const useWorktree = startsInOwnFolder(store, input.cardId);
  checkPlanCardInputs(store, input.cardId, useWorktree);
  assertPredecessorCode(store, input.cardId, useWorktree);
  if (useWorktree) await prepareCardFolder(store, input.cardId);
  return runner.start({ cardId: input.cardId, agentId: agentId(), useWorktree });
}
