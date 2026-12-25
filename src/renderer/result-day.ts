import type { RunOutcome } from '../shared/run-outcome';
import type { ActivityRow } from './components/result-activity';
import { cardOutcome, type ResultStage } from './result-review';
import type { CompletedCard, ResultCard } from './use-result-cards';

/** `away`: since the person was last here. Only after a pause. */
export const resultPeriods = ['away', 'today', 'yesterday', 'week', 'all'] as const;
export type ResultPeriod = typeof resultPeriods[number];
/** `others`: something is stuck, but with the agent of another member. */
export type DayGroup = 'needs' | 'others' | 'running' | 'done';

export interface DayEntry {
  id: string;
  group: DayGroup;
  title: string;
  /** Missing for a card that a person finished without an agent. */
  row?: ActivityRow;
  /** Missing while the run goes on. */
  card?: ResultCard;
  stage?: ResultStage;
  /** When it became what it is now. */
  at: string;
  /** Whose agent it was, in a team. Who marks a card as done is not recorded here. */
  person?: string;
  outcome: RunOutcome;
}

const waiting: ReadonlySet<ResultStage> = new Set(['failed', 'stopped', 'checkFailed', 'review', 'queued', 'ready', 'blocked', 'unchanged']);
/** A person finished the card after the run, so nothing about it is left to decide. */
const settled = ({ completedAt, row: { item } }: ResultCard) => !!completedAt && completedAt >= item.at;

/** The run ended with a question, and nobody has decided about its work since. */
export const asksTeam = ({ facts, stage }: Pick<ResultCard, 'facts' | 'stage'>) => stage === 'ended' && !facts.handedOver && !!cardOutcome(facts, stage).question;

/** `src/main/finished-runs.ts` asks the same in SQL for the finished runs of this device. */
export function dayGroup(row: ActivityRow, card: ResultCard | undefined, me: string | undefined): DayGroup | null {
  const { item } = row;
  if (!card) return row.question || item.stuck ? 'needs' : 'running';
  // The owner has cleared up this run. Its result is unknown.
  if (item.state === 'update') return null;
  if (settled(card)) return 'done';
  const wait = card.facts.session?.limitWait;
  // At the usage limit the same run goes on by itself, unless a person has to decide.
  if (card.stage === 'integrating' || (wait && !wait.ask)) return 'running';
  if (!waiting.has(card.stage) && !asksTeam(card)) return 'done';
  // What was handed over waits for the owner, also when it is an own run.
  if (card.stage === 'review' && card.facts.handedOver) return card.facts.handedOver.mine ? 'needs' : 'others';
  return item.source === 'team' && item.personId !== me ? 'others' : 'needs';
}

/** Work counts as finished when it was adopted or the card was closed. Only without either, the end of the run counts. */
function finishedAt(card: ResultCard): string {
  const { stage, completedAt, facts: { row: { item }, integration, teamAdoptedAt } } = card;
  if (stage === 'adopted' && integration?.state === 'integrated' && integration.updatedAt >= item.at) return integration.updatedAt;
  if (stage === 'adopted' && teamAdoptedAt && teamAdoptedAt >= Date.parse(item.at)) return new Date(teamAdoptedAt).toISOString();
  return settled(card) && stage !== 'adopted' ? completedAt! : item.at;
}

export const personOf = ({ item }: ActivityRow, me: string | undefined) => item.source === 'local' ? me ?? '' : item.personId ?? item.agentName;

const silent: RunOutcome = { sentence: null, points: [], open: [] };
export function dayEntries({ all, live, byHand }: { all: ResultCard[]; live: ActivityRow[]; byHand: CompletedCard[] }, me: string | undefined): DayEntry[] {
  const entries = [...live.map(row => ({ row, card: undefined })), ...all.filter(({ row }) => !row.item.starting).map(card => ({ row: card.row, card }))];
  return [...entries.flatMap(({ row, card }): DayEntry[] => {
    const group = dayGroup(row, card, me);
    if (!group) return [];
    const stage = card && group === 'done' && waiting.has(card.stage) ? 'closed' : card?.stage;
    return [{ id: row.item.cardId, title: row.item.cardTitle, group, row, card, stage, at: card && group === 'done' ? finishedAt(card) : row.item.at, person: personOf(row, me),
      outcome: card && stage ? cardOutcome(card.facts, stage) : silent }];
  }), ...byHand.map(({ id, title, completedAt }): DayEntry => ({ id, title, group: 'done', stage: 'closed', at: completedAt, outcome: silent }))]
    .sort((a, b) => Number(!!b.row?.question) - Number(!!a.row?.question) || Date.parse(b.at) - Date.parse(a.at));
}

/** Days begin and weeks turn over in the time zone of this device. A week begins on Monday. */
export function inPeriod(at: string, period: ResultPeriod, now: Date, since = Infinity): boolean {
  if (period === 'all') return true;
  if (period === 'away') return Date.parse(at) > since;
  const day = (back: number) => new Date(now.getFullYear(), now.getMonth(), now.getDate() - back).getTime(), time = Date.parse(at);
  if (period === 'yesterday') return time >= day(1) && time < day(0);
  return time >= day(period === 'week' ? (now.getDay() + 6) % 7 : 0);
}
