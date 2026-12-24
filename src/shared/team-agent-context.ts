import { checkedEarlierRun, type TeamEarlierRun } from './team-earlier-run';

/** What the agents of the owner already got for a project on their own device. A hosted team server cannot find it itself. */
export interface AgentContext {
  /** Rules that are switched on, newest first. */
  rules: string[];
  /** Files and folders of the project a card names. A folder ends with a slash. */
  paths: { cardId: string; entries: string[] }[];
  runs: AgentContextRun[];
}

export interface AgentContextRun extends Omit<TeamEarlierRun, 'onHost' | 'moved'> {
  cardId: string;
  /** The person stopped it. Their own confirmation says whether it was done. */
  stopped: boolean;
  /** The task was already a different one before the move. */
  changed: boolean;
}

/** How much the team server stored, one path at a time. `skipped`: cards it does not have, or a text that may name credentials or private paths. */
export interface AgentContextReceipt { rules: number; paths: number; runs: number; skipped: number; at: string; repeated: boolean }

export interface AgentRule { body: string; enabled: boolean }
/** The whole list with its revision, so that nobody writes over rules they have not seen. */
export interface AgentRules { revision: number; rules: AgentRule[] }
export interface AgentRulesChange { workspaceId: string; projectId: string; expectedMemberId: string; expectedRevision: number; rules: AgentRule[] }
export interface CardPathsChange { workspaceId: string; projectId: string; expectedMemberId: string; cardId: string; expectedRevision: number; mutationId: string; paths: string[] }
export interface CardPathsReceipt { cardId: string; revision: number; paths: string[]; repeated: boolean }

/** `checked`: this device has the commit runs of the card start from. Then no path means that the commit does not hold it. */
export interface CheckedProjectPath { checked: boolean; path: string | null }

export const AGENT_CONTEXT_BYTES = 2 * 1024 * 1024;
export const AGENT_RULES_BYTES = 256 * 1024;
export const CARD_PATHS_BYTES = 32 * 1024;
export const AGENT_RULES = 30;
export const AGENT_RULE_LENGTH = 2_000;
export const CARD_PATHS = 20;
const CARDS = 5_000;
export const AGENT_CONTEXT_WITHHELD = 'This text may name credentials or private paths. Nothing was saved.';
export const AGENT_RULES_CHANGED = 'Project rules changed. Reload before saving them.';
export const CARD_PATHS_BUSY = 'Team card has an active agent run. Finish it before changing its files.';
export const CARD_PATHS_REUSED = 'Mutation ID was already used for other files of a card.';
export const AGENT_CONTEXT_ANSWERS: readonly unknown[] = [AGENT_CONTEXT_WITHHELD, AGENT_RULES_CHANGED, CARD_PATHS_BUSY, CARD_PATHS_REUSED,
  'A team member has reserved this card for a run on their device.', 'Card changed. Reload before applying this team action.', 'Team card is unavailable.'];
export const AGENT_CONTEXT_UNSUPPORTED = 'Dieser Teamserver kann Projektregeln, Dateipfade und Laufberichte noch nicht aufnehmen. Bitte den Teamserver aktualisieren.';

const invalid = (): never => { throw Error('Invalid request body'); };
const id = (value: unknown) => typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(value) ? value : invalid();

/** A path every device can look up in its own copy of the project. */
export const validProjectPath = (value: unknown): value is string => typeof value === 'string' && value.length <= 301 && !/[\\\p{Cc}]|^[a-z]:/iu.test(value)
  && value.replace(/\/$/, '').split('/').every((part) => part.trim() !== '' && part !== '.' && part !== '..');

function list(value: unknown, most: number): unknown[] { return Array.isArray(value) && value.length <= most ? value : invalid(); }
const once = <T>(items: T[], key: (item: T) => string): T[] => new Set(items.map(key)).size === items.length ? items : invalid();

export const checkedAgentRule = (value: unknown): string =>
  typeof value === 'string' && value.trim() && value.length <= AGENT_RULE_LENGTH && !value.includes('\0') ? value : invalid();
export const checkedCardPaths = (value: unknown): string[] => once(list(value, CARD_PATHS).map((entry) => validProjectPath(entry) ? entry : invalid()), (entry) => entry);

const count = (value: unknown): number => Number.isSafeInteger(value) && (value as number) >= 0 ? value as number : invalid();

export const checkedAgentRules = (value: unknown): AgentRule[] => once(list(value, AGENT_RULES).map((item) => {
  const { body, enabled } = (item ?? {}) as Partial<AgentRule>;
  return Object.keys(item ?? {}).length === 2 && typeof enabled === 'boolean' ? { body: checkedAgentRule(body), enabled } : invalid();
}), ({ body }) => body);

/** A change as it travels. Who asks and for which project the request already says. */
export function checkedRulesInput(value: unknown): Pick<AgentRulesChange, 'expectedRevision' | 'rules'> {
  const { expectedRevision, rules } = (value ?? {}) as Partial<AgentRulesChange>;
  return Object.keys(value ?? {}).length === 2 ? { expectedRevision: count(expectedRevision), rules: checkedAgentRules(rules) } : invalid();
}

export function checkedPathsChange(value: unknown): CardPathsChange {
  const { workspaceId, projectId, expectedMemberId, cardId, expectedRevision, mutationId, paths } = (value ?? {}) as Partial<CardPathsChange>;
  return Object.keys(value ?? {}).length === 7 ? { workspaceId: id(workspaceId), projectId: id(projectId), expectedMemberId: id(expectedMemberId), cardId: id(cardId),
    expectedRevision: count(expectedRevision), mutationId: id(mutationId), paths: checkedCardPaths(paths) } : invalid();
}

function checkedRun(value: unknown): AgentContextRun {
  const { cardId, stopped, changed } = (value ?? {}) as Partial<AgentContextRun>;
  if (typeof stopped !== 'boolean' || typeof changed !== 'boolean') return invalid();
  let run: TeamEarlierRun;
  try { run = checkedEarlierRun(value); } catch { return invalid(); }
  const { onHost: _host, moved: _moved, ...left } = run;
  return { cardId: id(cardId), ...left, runId: id(run.runId), stopped, changed };
}

export function checkedAgentContext(value: unknown): AgentContext {
  if (!value || typeof value !== 'object' || Object.keys(value).sort().join() !== 'paths,rules,runs') return invalid();
  const { rules, paths, runs } = value as Record<keyof AgentContext, unknown>;
  return { rules: list(rules, AGENT_RULES).map(checkedAgentRule),
    paths: once(list(paths, CARDS).map((item) => {
      const { cardId, entries } = (item ?? {}) as Partial<AgentContext['paths'][number]>;
      return { cardId: id(cardId), entries: checkedCardPaths(entries) };
    }), ({ cardId }) => cardId),
    runs: once(list(runs, 2 * CARDS).map(checkedRun), ({ runId }) => runId) };
}

const refused = (): never => { throw Error('Coordinator returned an invalid response.'); };

export function checkedRulesAnswer(value: unknown): AgentRules {
  const { revision, rules } = (value ?? {}) as Partial<AgentRules>;
  try { return { revision: count(revision), rules: checkedAgentRules(rules) }; } catch { return refused(); }
}

export function checkedPathsReceipt(change: CardPathsChange, value: unknown): CardPathsReceipt {
  const { cardId, revision, paths, repeated } = (value ?? {}) as Partial<CardPathsReceipt>;
  if (cardId !== change.cardId || revision !== change.expectedRevision + 1 || typeof repeated !== 'boolean' || JSON.stringify(paths) !== JSON.stringify(change.paths)) return refused();
  return { cardId, revision, paths: change.paths, repeated };
}

export function checkedAgentContextReceipt(value: unknown): AgentContextReceipt {
  const { rules, paths, runs, skipped, at, repeated } = (value ?? {}) as Partial<AgentContextReceipt>;
  if (![rules, paths, runs, skipped].every((count) => Number.isSafeInteger(count) && count! >= 0) || typeof at !== 'string' || Number.isNaN(Date.parse(at)) || typeof repeated !== 'boolean') return refused();
  return { rules: rules!, paths: paths!, runs: runs!, skipped: skipped!, at, repeated };
}
