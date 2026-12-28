import type { CardWaitState } from '../shared/card-waits';
import { memberRunFreshness } from '../shared/member-run-freshness';
import { finishedColumnName } from '../shared/review-destination';
import type { Standstill } from '../shared/standstill';
import type { Card, ProjectSnapshot } from '../shared/types';
import type { CollaborativeTeamBoard } from './team-remote-client';

/** What holds a card back, as far as somebody recorded it. It never says who is behind it. */
export interface CardState {
  waits?: readonly { cardId: string; state: CardWaitState }[];
  run?: 'running' | 'silent' | 'failed' | 'stopped' | 'interrupted' | 'limit';
  /** The agent goes on, but nothing shows that it gets anywhere. */
  still?: Standstill;
  /** What a person has to do before the card goes on. */
  needs?: readonly string[];
  /** The latest finished work that a member handed over to the owner of the project. */
  result?: keyof typeof RESULTS;
}
export type CardStates = ReadonlyMap<string, CardState>;
/** The same for the model, with the numbers of the listed cards. */
export interface StateFields { waitsFor?: string[]; toRelease?: string[]; ready?: string[]; run?: string; needs?: readonly string[]; result?: string }

export const NEEDS = { start: 'approval of its start', leave: 'approval to go on', answer: 'answer to a question', hand: 'a step by hand', look: 'a look at its last run',
  wireframe: 'approval of its wireframe', limit: 'a decision after the usage limit', check: 'a look at its failed check' } as const;
const RUNS: Record<NonNullable<CardState['run']>, string> = { running: 'running', silent: 'running, but its device has not reported lately', failed: 'failed', stopped: 'stopped',
  interrupted: 'interrupted when the app was closed', limit: 'paused at the usage limit' };
/** Only the owner of the project adopts the work of others. */
const RESULTS = { waiting: 'waits for the project owner to adopt it', adopted: 'adopted into the project', declined: 'not adopted' } as const;
/** A card that nobody listed. Its title stays here. */
const OTHER = 'other';

/** Without the command and the error themselves. They can hold more than a card does. */
function stillText({ kind, since, times }: Standstill): string {
  const minutes = Math.max(1, Math.floor((Date.now() - Date.parse(since)) / 60_000));
  return `running, but ${kind === 'repeat' ? `the same error came back ${times} times in a row` : kind === 'command' ? `the same command has not ended for ${minutes} minutes` : `nothing has come from it for ${minutes} minutes`}`;
}

type Placed = Pick<Card, 'archivedAt' | 'completedAt'>;
/** What a finished card or a note once waited for holds nothing back. */
export function stateFields({ waits = [], run, still, needs = [], result }: CardState, card: Placed, column: string, info: boolean, numberOf: (cardId: string) => string | undefined): StateFields {
  const ahead = !info && !card.archivedAt && !card.completedAt && !finishedColumnName(column);
  const first = (state: CardWaitState) => waits.filter(wait => wait.state === state).map(wait => numberOf(wait.cardId) ?? OTHER);
  const [waitsFor, toRelease, ready] = ahead ? [first('open'), first('confirm'), first('done')] : [[], [], []];
  return { ...(waitsFor.length && { waitsFor }), ...(toRelease.length && { toRelease }), ...(ready.length && { ready }),
    ...(run && (ahead || run === 'running' || run === 'silent') && { run: still && run === 'running' ? stillText(still) : RUNS[run] }), ...(ahead && needs.length && { needs }), ...(result && { result: RESULTS[result] }) };
}

const NO_GUESS = 'never derive an order from titles, columns or priorities.';
/** Only for a conversation that was given the states, so silence about them never looks like proof. */
export function statesPrompt(rows: readonly StateFields[], olderRuns: boolean, partial = false): string {
  const waiting = rows.some(row => row.waitsFor || row.toRelease || row.ready), held = rows.some(row => row.run || row.needs);
  return [waiting ? `waitsFor names the cards that must be finished first, toRelease finished ones that a person still has to release, ready those that no longer hold a card back. “other” is a card outside this list. When asked when a card can go on, name what it waits for. A card without these fields has no recorded prerequisite: say so and ${NO_GUESS}`
    : partial ? `No prerequisite is shown for the listed cards. Other cards are outside this selection. ${NO_GUESS}`
    : `Nobody recorded that a card waits for another one. Say so when asked and ${NO_GUESS}`,
  held ? 'run is the state of the latest agent run on a card, if it goes on or did not end well. needs is what a person still has to do. Who that is, is not recorded: say so instead of naming a person.'
    : 'No listed card has a running or failed agent run or waits for a person.',
  ...(rows.some(row => row.result) ? ['result says what became of the latest work that a member finished on a card and handed over. Work that waits is not in the project yet, so never call such a card done.'] : []),
  ...(olderRuns ? ['Only the latest runs of the team are known, an older failed run can be missing.'] : []),
  `When asked what is stuck, name the cards held back like this, overdue ones and those whose text gives a reason, or say that ${partial ? 'nothing in the listed cards is recorded as stuck. Never generalize from a subset to the whole project' : 'nothing recorded is stuck'}.`].join(' ');
}

/** Why nothing starts on any card. */
export const runsPausedPrompt = ({ runPause }: Pick<ProjectSnapshot, 'runPause'>): string[] =>
  runPause && runPause.state !== 'active' ? ['A person paused all agent runs of this project. Cite "board" for that.'] : [];

type SharedCard = Pick<CollaborativeTeamBoard['cards'][number], 'id' | 'runGate' | 'runningSince' | 'phase' | 'coordination' | 'lastResult'>;
/** The last report of a member about a card. A reservation is no run yet. */
export interface MemberReport { state: string; updatedAt: string; stopRequestedAt?: string | null }
export function memberRunState(report: MemberReport | null | undefined, observedAt: string): CardState['run'] {
  if (report?.state === 'dispatching' || report?.state === 'running') return memberRunFreshness(report.state, report.updatedAt, observedAt) === 'fresh' ? 'running' : 'silent';
  return report?.state !== 'failed' ? undefined : report.stopRequestedAt ? 'stopped' : 'failed';
}

/** Exactly what the shared board shows to every member, without the people. */
export function sharedCardStates<Shown extends SharedCard>(cards: readonly Shown[], reportOf: (card: Shown) => MemberReport | null | undefined, observedAt: string): CardStates {
  return new Map(cards.map(card => {
    const run = card.runningSince ? 'running' : memberRunState(reportOf(card), observedAt), needs = [...(card.phase?.wait ? [NEEDS[card.phase.wait]] : []), ...(card.coordination?.openQuestions ? [NEEDS.answer] : [])];
    return [card.id, { waits: card.runGate?.dependencies.map(({ prerequisiteCardId, status, hand }) => ({ cardId: prerequisiteCardId, state: status !== 'blocked' ? 'done' : hand ? 'confirm' : 'open' })), run, needs,
      ...(card.lastResult && { result: card.lastResult.decision ?? 'waiting' }) }];
  }));
}

/** The board of a hosted team. An older service hands over only the latest ended runs of the project. */
export function boardCardStates(board: CollaborativeTeamBoard): CardStates {
  const last = new Map<string, MemberReport>();
  for (const report of board.recentMemberRuns ?? []) if (!last.has(report.cardId) || Date.parse(last.get(report.cardId)!.updatedAt) < Date.parse(report.updatedAt)) last.set(report.cardId, report);
  return sharedCardStates(board.cards, card => card.memberRun ?? card.lastMemberRun ?? last.get(card.id), board.observedAt);
}
