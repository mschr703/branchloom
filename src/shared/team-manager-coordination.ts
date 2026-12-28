/** Shown instead of any result that describes code. Older apps display it as an ordinary explanation. */
export const MANAGER_CODE_HIDDEN = 'Die Läufe sind beendet. Ergebnisse und Prüfungen sehen Personen mit Zugriff auf den Code.';

/** Shared projections. Proofs stay between a run and the coordinator. */
export interface TeamManagerCheck {
  kind: 'json-fields' | 'join-point';
  /** mappingCard owns the seam. recordsCard meets it from the opposite direction. */
  point?: import('./team-join-point').JoinPoint;
  mappingCardId: string;
  mappingFile: string;
  recordsCardId: string;
  recordsFile: string;
}
export interface TeamManagerProof {
  role: 'mapping' | 'records';
  issue: 'missing' | 'invalid' | 'unsafe' | null;
  keys: string[];
  digest: string | null;
}
export interface TeamManagerProposal {
  /** Optional direction for a pair. It carries no authority to alter the plan. */
  suggestedPredecessorId?: string;
  cardIds: string[];
  expectedCards: Record<string, number>;
  reason: string;
  agreement: string;
  source: 'evidence' | 'manager';
}
export interface TeamManagerScope {
  workspaceId: string;
  projectId: string;
}
export interface TeamManagerAnalysis extends TeamManagerScope {
  expectedMemberId?: string;
  expectedManagerId: string;
  expectedManagerRevision: number;
}
export interface TeamManagerRunStatus {
  cardId: string;
  runId: string | null;
  state: 'waiting' | 'running' | 'uncertain' | 'failed' | 'finished';
  at: string | null;
  digest?: string;
}
export interface TeamManagerGroupStatus {
  conflict?: import('./team-conflict').TeamConflict;
  /** Current explicitly shared counts only. No effect on run state, repairs or approval. */
  sharedChecks?: import('./team-manager-joint-checks').ManagerJointChecks;
  combinedTest?: { state: 'passed' | 'failed'; head: string; at: string; detail: string };
  locked: boolean;
  stale: boolean;
  groupId: string;
  revision: number;
  cardIds: string[];
  agreement: string;
  expectedCards: Record<string, number>;
  expectedMessages: number;
  check?: TeamManagerCheck;
  runs: TeamManagerRunStatus[];
  state: 'waiting' | 'running' | 'blocked' | 'unchecked' | 'passed' | 'failed';
  detail: string;
}
export interface TeamManagerCoordinationOverview extends TeamManagerScope {
  workAreas?: import('./team-work-areas').TeamWorkAreas;
  canManage: boolean;
  canAnalyze: boolean;
  truncated: boolean;
  proposals: TeamManagerProposal[];
  groups: TeamManagerGroupStatus[];
}
