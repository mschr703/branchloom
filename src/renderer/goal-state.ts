import type { ProjectGoal } from '../shared/project-goal';
import { finishedColumnName } from '../shared/review-destination';
import type { ProofCount } from '../shared/run-proof';
import type { Card, ProjectSnapshot } from '../shared/types';
import { waitsOf } from './card-waits';

/** `look`: the agent is through and a person has not closed the card yet. `held`: the running queue leaves it alone until a person lets it go.
    `confirm`: all it waited for is finished, by hand and not by an agent, so a person has to let it go as well. */
export type GoalStage = 'done' | 'running' | 'asks' | 'limit' | 'look' | 'failed' | 'stopped' | 'held' | 'confirm' | 'waits' | 'open' | 'archived';
export interface GoalCardState { id: string; title: string; stage: GoalStage; /** The first card it waits for. */ waitsFor?: string; proof?: ProofCount }
/** `none`: no card brings it about. `cards`: every card for it is finished, which does not prove that people can do it. */
export interface GoalSignState { text: string; state: 'none' | 'open' | 'cards' }
export interface GoalState { cards: GoalCardState[]; done: number; signs: GoalSignState[]; /** Where the work goes on. */ next?: GoalCardState; /** Every card is finished and no sign is without one. */ ready: boolean }

type Board = Pick<ProjectSnapshot, 'project' | 'cards' | 'columns' | 'sessions' | 'cardWaits' | 'managerCards' | 'proofCounts'>;

function cardStage(board: Board, card: Card): Pick<GoalCardState, 'stage' | 'waitsFor'> {
  if (card.completedAt || finishedColumnName(board.columns.find(column => column.id === card.columnId)?.name ?? '')) return { stage: 'done' };
  if (card.archivedAt) return { stage: 'archived' };
  const runs = board.sessions.filter(session => session.cardId === card.id), live = runs.find(session => session.state === 'running');
  if (live) return { stage: live.standstill?.kind === 'question' ? 'asks' : 'running' };
  if (board.managerCards?.[card.id]?.held) return { stage: 'held' };
  const last = runs.reduce<typeof runs[number] | undefined>((latest, session) => latest && latest.startedAt > session.startedAt ? latest : session, undefined);
  if (last) return { stage: last.answerPausedAt ? 'asks' : last.limitWait ? 'limit' : last.state === 'stopped' ? 'stopped' : last.state === 'exited' && last.exitCode === 0 ? 'look' : 'failed' };
  const waits = waitsOf(board, card.id), first = waits.find(wait => wait.state === 'open') ?? waits.find(wait => wait.state === 'confirm');
  return first ? { stage: first.state === 'open' ? 'waits' : 'confirm', waitsFor: first.title } : { stage: 'open' };
}

/** How a goal stands, counted from its cards alone. */
export function goalState(board: Board, goal: Pick<ProjectGoal, 'signs' | 'cards'>): GoalState {
  const listed = goal.cards.flatMap(({ cardId, signs }) => {
    const card = board.cards.find(item => item.id === cardId), proof = board.proofCounts?.[cardId];
    return card ? [{ signs, state: { id: card.id, title: card.title, ...cardStage(board, card), ...(proof && { proof }) } }] : [];
  });
  const cards = listed.map(item => item.state);
  const signs = goal.signs.map((text, index): GoalSignState => {
    const own = listed.filter(item => item.state.stage !== 'archived' && item.signs.includes(index));
    return { text, state: !own.length ? 'none' : own.every(item => item.state.stage === 'done') ? 'cards' : 'open' };
  });
  const ahead = cards.filter(card => card.stage !== 'done' && card.stage !== 'archived');
  return { cards, done: cards.filter(card => card.stage === 'done').length, signs, next: ahead.find(card => card.stage !== 'waits') ?? ahead[0],
    ready: cards.length > 0 && !ahead.length && signs.every(sign => sign.state === 'cards') };
}
