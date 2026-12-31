import type { CardResult } from '../main/team-member-results';
import type { IntegrationItem } from '../shared/integration-queue';
import type { HandoffNotes } from '../shared/run-handoff';
import { runOutcome, type RunOutcome } from '../shared/run-outcome';
import type { RunResult } from '../shared/run-results';
import type { SessionReview } from '../shared/session-review';
import type { Card, Session } from '../shared/types';
import type { ActivityRow } from './components/result-activity';

/** What the records say about the latest run of a card. Never a guess about the quality of the work. */
export type ResultStage = 'failed' | 'stopped' | 'checkFailed' | 'review' | 'queued' | 'ready' | 'blocked' | 'integrating'
  | 'adopted' | 'closed' | 'local' | 'game' | 'unchanged' | 'ended';
export const resultGroups = ['review', 'trouble', 'done'] as const;
export type ResultGroup = typeof resultGroups[number];

const groups: Partial<Record<ResultStage, ResultGroup>> = {
  checkFailed: 'review', review: 'review', queued: 'review', ready: 'review', blocked: 'review', integrating: 'review',
  failed: 'trouble', stopped: 'trouble', adopted: 'done', closed: 'done',
};
export const groupOf = (stage: ResultStage): ResultGroup | null => groups[stage] ?? null;

/** `bare` is the whole last message of an agent. It did not write it for others. */
export interface AgentNotes { notes: HandoffNotes; bare?: true }

/** What an agent that only read the work said about it afterwards. */
export interface WorkReview { verdict: SessionReview['verdict']; agentName: string; at: string; report?: string }

export interface ResultFacts {
  row: ActivityRow;
  review?: WorkReview;
  /** Only for a run on this device. */
  session?: Session;
  card?: Card;
  result?: RunResult;
  integration?: IntegrationItem;
  /** What the agent itself left at the end of the run. */
  notes?: AgentNotes;
  /** A shared team record names this run as adopted. */
  teamAdopted?: boolean;
  teamAdoptedAt?: number;
  teamCheckFailed?: boolean;
  /** This run of a member was handed over to the owner of a cloud project. `mine`: this person decides about it. */
  handedOver?: Pick<CardResult, 'transferId' | 'decision'> & Partial<Pick<CardResult, 'receivedAt'>> & { mine: boolean };
}

/** Files that differ at the end of the run, from the counted lines or from the older receipt. */
export const changedFiles = ({ row, result }: Pick<ResultFacts, 'row' | 'result'>): number | null =>
  result?.run.changes?.files ?? row.fileCount ?? row.files?.length ?? null;

export function resultStage(facts: ResultFacts): ResultStage {
  const { row: { item }, session, card, result, integration, teamAdopted, teamCheckFailed, handedOver } = facts;
  if (item.source === 'team') return teamAdopted || item.state === 'integrated' || handedOver?.decision === 'adopted' ? 'adopted'
    : item.state === 'attention' ? 'failed' : item.state === 'stopped' ? 'stopped'
      : item.checkFailed || teamCheckFailed ? 'checkFailed' : handedOver?.decision === null ? 'review' : 'ended';
  if (item.state === 'attention') return 'failed';
  // At the usage limit the program ends in the middle of its work, sometimes without an error.
  if (item.state === 'stopped' || session?.limitWait) return 'stopped';
  // An older adoption says nothing about work that came after it.
  const current = integration && (!session || integration.updatedAt >= session.startedAt) ? integration : undefined;
  if (current?.state === 'integrated' || item.state === 'integrated' || result?.inProject === true) return 'adopted';
  if (item.checkFailed) return 'checkFailed';
  if (current) return current.state as Exclude<IntegrationItem['state'], 'integrated'>;
  // Without the run whose work it read, a review has no result of its own to show.
  if (session?.review) return 'ended';
  const files = changedFiles(facts);
  // Work in Roblox Studio is in the game at once. Git knows nothing about it.
  const inGame = !files && result?.inGame;
  if (files === 0 && !inGame) return 'unchanged';
  // The person finished the card after this run, for example with a pull request that Git cannot match.
  if (card?.completedAt && card.completedAt >= item.at) return 'closed';
  if (inGame) return 'game';
  if (files === null) return 'ended';
  return session?.worktreePath ? 'review' : 'local';
}

/** Adoption needs a finished run with changes in the folder of its card, committed or not. Every check follows in the main process. */
export function canAdopt({ row, session, card, result }: ResultFacts, stage: ResultStage): boolean {
  return row.item.source === 'local' && ['review', 'queued', 'ready', 'blocked'].includes(stage) && !!session?.worktreePath
    && session.state === 'exited' && session.exitCode === 0 && !!card && !card.archivedAt
    && !!result?.run.changes && (result.run.changes.open || result.run.changes.base !== result.run.changes.head);
}

/** The agent's own words, sorted for reading. A run that broke off may have reported success before, then only what is missing counts. */
export function cardOutcome({ notes }: Pick<ResultFacts, 'notes'>, stage: ResultStage): RunOutcome {
  const outcome = runOutcome(notes?.bare ? null : notes?.notes);
  return stage === 'failed' || stage === 'stopped' ? { sentence: null, points: [], open: outcome.open } : outcome;
}
