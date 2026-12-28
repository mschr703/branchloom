import type { AgentPreset, AgentRole, SessionState } from './types';

export type UsageOrigin = 'direct' | 'workflow' | 'queue' | 'unknown';

export const USAGE_PAGE_LIMIT = 10_000;
/** How far back one request reaches: twelve weeks and the twelve before them, to compare. */
export const USAGE_DAYS = 170;

/** Codex reports cached input as a subset of input, never a third billable total. */
export interface CodexTokenUsage {
  inputTokens: number;
  cachedInputTokens: number | null;
  outputTokens: number;
}

/** Ephemeral receipt for one local advisory response. Never part of a plan or shared design history. */
export interface AdvisoryUsage {
  name: string;
  /** Missing in a receipt from before Claude Code could answer. */
  kind?: import('./types').AgentPreset['kind'];
  role: 'design' | 'planning';
  tokens?: CodexTokenUsage;
}

/** Validate on ingestion and when reading old databases. Keep even a full page's sum exact. */
export function codexTokenUsage(input: unknown, cached: unknown, output: unknown): CodexTokenUsage | null {
  const count = (value: unknown): value is number =>
    typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
  if (!count(input) || !count(output) || input + output > Math.floor(Number.MAX_SAFE_INTEGER / USAGE_PAGE_LIMIT)
    || (cached != null && (!count(cached) || cached > input))) return null;
  return { inputTokens: input, cachedInputTokens: cached ?? null, outputTokens: output };
}

/** Character counts are separate from provider-reported tokens, with no conversion or cost estimate. */
export interface RunContextCounts {
  addedCharacters: number;
  /** Full length of an isolated follow-up task, never part of addedCharacters. */
  promptCharacters?: number;
  sourceCount?: number;
  omittedCharacters?: number;
  omittedSources?: number;
}

export interface LocalTeamUsageRequest {
  workspaceId: string;
  projectId: string;
  expectedMemberId: string;
  cardId?: string;
  runId?: string;
  /** Local activity search, one page of visible worker IDs. No context details. */
  visibleRuns?: string[];
}

export interface LocalTeamUsagePage {
  runs: { cardId: string; runId: string; tokens: CodexTokenUsage | null; context: RunContextCounts | null;
    /** Missing in records from before Claude Code was measured. Their tokens come from Codex. */
    launch?: LocalRunLaunch;
    /** What went along with the start. Only for a question about one run. */
    startPackage?: import('./start-package').StartPackageReceipt }[];
  truncated: boolean;
}

/** Counted from the structured events of one run. Parts that the program does not report stay null. */
export interface RunWorkCounts {
  commands: number;
  fileChanges: number;
  /** MCP calls, web searches, other tools and calls that coordinate sub-agents. */
  tools: number;
  subagents: number;
  cacheWriteTokens: number | null;
  /** Events were lost, so the real numbers can be higher. */
  partial: boolean;
}

/** What a program said about its own run besides tokens and steps. The cost is its estimate from list prices, not a bill. */
export interface RunReceipt {
  /** The full name of the model, also where the profile only chose an alias. */
  model: string | null;
  /** US dollars. */
  reportedCost: number | null;
  cacheWriteTokens: number | null;
}

/** Which program ran on this device, and what it said about itself. */
export type LocalRunLaunch = { provider: import('./types').AgentPreset['kind']; model: string | null; effort: string | null } & Partial<Omit<RunReceipt, 'model'>>;

/** The checkout at the end of a run compared with the commit at its start. It does not say who wrote a line. */
export interface RunGitChanges {
  base: string;
  head: string;
  /** The end also holds changes without a commit. */
  open: boolean;
  files: number;
  /** Null when only the files were recorded. */
  added: number | null;
  removed: number | null;
  /** Files without lines, such as pictures, or too large to count. */
  uncounted: number;
  /** Earlier open changes, a merge or another run in the same folder are part of the comparison. */
  mixed: boolean;
  /** One short mark per file, so that several runs can be added up without counting a file twice. */
  keys: string[];
}

/** Only for a finished run with a known end. A terminal that stays open does not show when its agent worked. */
export interface RunTime {
  /** From start to end without the time below. Null when the run was not a single run. */
  activeMs: number | null;
  /** At least one question to a person was open. */
  waitingMs: number;
  questions: number;
}

/** Small, output-free local record for usage summaries. No provider token data is inferred here. */
export interface UsageSession {
  /** Recorded review launch, irrespective of the selected profile's usual role. */
  review?: true;
  id: string;
  cardId: string;
  cardTitle: string;
  agentId: string;
  /** Local profile at the start. Never fill gaps from today's settings. */
  agentName?: string;
  role?: AgentRole;
  state: SessionState;
  startedAt: string;
  endedAt: string | null;
  exitCode: number | null;
  origin: UsageOrigin;
  workflowId: string | null;
  workflowName: string | null;
  tokens?: CodexTokenUsage;
  memory?: { sources: number; excerptCharacters: number };
  work?: RunWorkCounts;
  changes?: RunGitChanges;
  time?: RunTime;
  /** Recorded at the start. Runs from older versions have none. Null means that the profile left the choice to the CLI. */
  launch?: { provider: string; model: string | null; effort: string | null; cacheWriteTokens?: number | null };
  /** US dollars at the list price, as the CLI itself reported them at the end. Never a bill. */
  reportedCost?: number;
}

export const modelCallPurposes = ['manager', 'planning', 'ideas', 'whiteboard', 'design', 'review', 'results', 'other'] as const;
export type ModelCallPurpose = typeof modelCallPurposes[number];

/** One question to a model outside of agent runs, such as a reply of the manager. Never part of a run or of its figures. */
export interface ModelCall {
  /** Added only when joining pages on this device. */
  projectId?: string;
  purpose: ModelCallPurpose;
  /** Only facts available when this CLI invocation started. Older records have none. */
  agentId?: string;
  agentName?: string;
  role?: AgentRole;
  provider?: AgentPreset['kind'];
  /** The model selected for the invocation. Missing when left to the CLI. */
  model?: string;
  cardId?: string;
  startedAt: string;
  durationMs: number;
  completed: boolean;
  tokens?: CodexTokenUsage;
}

export interface UsageSessionPage { sessions: UsageSession[]; truncated: boolean; calls?: ModelCall[] }
