import { CARD_MEMORY_MAX_SOURCES, cardMemoryLabels, type CardMemoryItem } from './card-memory';
import type { CodexTokenUsage } from './usage';
import type { AgentPreset, ColumnEffort } from './types';

export type RunSource = 'card-text' | 'manual-prompt' | 'saved-card-plan' | 'approved-wireframe' | 'approved-design' | 'api-contract' | 'component-reference' | 'card-memory' | 'team-coordination' | 'codex-resume-id' | 'codex-resume-picker';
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
  memory?: { id: string; kind: CardMemoryItem['kind']; fingerprint: string; characters: number }[];
  promptDelivery: PromptDelivery;
  git: RunGitPoint;
  version: string | null;
  versionCheck: VersionCheck;
  versionCheckedAt: string | null;
  recordedAt: string;
}

/** Validate the same receipt before launch and before persisting its four metadata fields. */
export function assertRunMemory(memory: NonNullable<RunLaunchEvidence['memory']>): void {
  const invalid = 'Ungültiger Laufbeleg für das Projektwissen.';
  if (!Array.isArray(memory) || !memory.length || memory.length > CARD_MEMORY_MAX_SOURCES) throw new Error(invalid);
  const ids = new Set<string>();
  for (const item of memory) {
    if (!item || typeof item.kind !== 'string' || !Object.hasOwn(cardMemoryLabels, item.kind)
      || typeof item.id !== 'string' || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(item.id) || ids.has(item.id)
      || typeof item.fingerprint !== 'string' || !/^[a-f0-9]{64}$/i.test(item.fingerprint)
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
  preexistingChanges: boolean;
}

export interface SessionRunEvidence {
  sessionId: string;
  projectId: string;
  cardId: string;
  launch: RunLaunchEvidence | null;
  tokens?: CodexTokenUsage;
  gitResult?: RunGitResult | null;
  linkedQa: RunLinkedQa[];
}
