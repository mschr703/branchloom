import { CARD_MEMORY_MAX_SOURCES, cardMemoryLabels, gitMemoryStates, type CardMemoryItem, type GitMemoryReceipt } from './card-memory';
import type { StartPackageReceipt } from './start-package';
import type { CodexTokenUsage } from './usage';
import type { AgentPreset, ColumnEffort } from './types';

export const runSources = ['card-text', 'manual-prompt', 'saved-card-plan', 'task-revision', 'approved-wireframe',
  'linked-whiteboard', 'approved-design', 'api-contract', 'component-reference', 'card-memory', 'team-coordination',
  'codex-resume-id', 'claude-resume-id', 'codex-resume-picker'] as const;
export type RunSource = typeof runSources[number];
/** 'argv': handed over with the start, for an independent review over standard input. */
export type PromptDelivery = 'argv' | 'pty-delayed' | 'pty-written' | 'resume' | 'none' | 'unknown';
export type VersionCheck = 'unchecked' | 'ready' | 'timeout' | 'error';

export interface RunGitPoint {
  scope: 'project' | 'card-worktree';
  head: string | null;
  dirty: boolean | null;
  checkedAt: string;
}

/** A snapshot of locally observed launch facts, not a claim about model execution. */
export interface RunLaunchEvidence {
  sessionId: string;
  agentName: string;
  agentKind: AgentPreset['kind'];
  mode: 'interactive' | 'one-shot' | 'resume';
  configuredModel: string | null;
  configuredEffort: ColumnEffort | null;
  profileArgumentCount: number;
  sources: RunSource[];
  memory?: { id: string; kind: CardMemoryItem['kind']; fingerprint: string; characters: number; git?: GitMemoryReceipt }[];
  promptDelivery: PromptDelivery;
  git: RunGitPoint;
  version: string | null;
  versionCheck: VersionCheck;
  versionCheckedAt: string | null;
  recordedAt: string;
}

/** Validate the same metadata before launch and before persisting the receipt. */
export function assertRunMemory(memory: NonNullable<RunLaunchEvidence['memory']>): void {
  const invalid = 'Ungültiger Laufbeleg für das Projektwissen.';
  if (!Array.isArray(memory) || !memory.length || memory.length > CARD_MEMORY_MAX_SOURCES) throw new Error(invalid);
  const ids = new Set<string>();
  for (const item of memory) {
    if (!item || typeof item.kind !== 'string' || !Object.hasOwn(cardMemoryLabels, item.kind)
      || typeof item.id !== 'string' || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(item.id) || ids.has(item.id)
      || typeof item.fingerprint !== 'string' || !/^[a-f0-9]{64}$/i.test(item.fingerprint)
      || (item.git !== undefined && (!item.git || item.kind !== 'note' || typeof item.git.commit !== 'string'
        || !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(item.git.commit) || !gitMemoryStates.includes(item.git.state)))
      || !Number.isInteger(item.characters) || item.characters < 1 || item.characters > 550) throw new Error(invalid);
    ids.add(item.id);
  }
}

export interface RunLinkedQa {
  reportId: string;
  linkedAt: string;
  status: 'passed' | 'failed' | 'error';
  startedAt: string;
  endedAt: string;
  requestedUrl: string;
  viewportWidth: number;
  viewportHeight: number;
}

/** Git state observed at process exit, without attributing edits to the model. */
export interface RunGitResult {
  git: RunGitPoint;
  files: string[];
  fileCount: number;
  truncated: boolean;
  /** Null if the starting commit was observed but the initial file state could not be verified. */
  preexistingChanges: boolean | null;
}

export interface SessionRunEvidence {
  /** Device-local one-shot reply, never a shared result or verification. */
  finalMessage?: string;
  /** Transient text from the active local agent, only for the open run overview. */
  progressMessage?: string;
  /** Remaining work in this completed run's local handoff. Only for the open overview. */
  handoffOpen?: string;
  /** Missing file evidence for a successful local run in its own working copy. */
  fileCheckIssue?: 'start' | 'result';
  recentEvents?: { at: string; kind: 'turn-started' | 'turn-completed' | 'command-started' | 'command-finished' | 'file-change' | 'error';
    result: 'completed' | 'failed' | 'unknown' | null; fileCount: number | null }[];
  sessionId: string;
  projectId: string;
  cardId: string;
  launch: RunLaunchEvidence | null;
  /** The parts of the task text. Missing for runs from before they were recorded and for runs without a task. */
  startPackage?: StartPackageReceipt;
  tokens?: CodexTokenUsage;
  gitResult?: RunGitResult | null;
  linkedQa: RunLinkedQa[];
}
