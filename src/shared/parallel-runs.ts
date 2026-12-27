import type { WaitingStart } from './start-package';

export const PROJECT_CAPACITIES = [1, 2, 3, 4, 5] as const;
export const MAX_PROJECT_CAPACITY = PROJECT_CAPACITIES.at(-1)!;

export interface RunDependency {
  prerequisiteCardId: string;
  prerequisiteTitle: string;
  source: 'split' | 'manual' | 'whiteboard';
  /** `released`: a person finished this card and confirmed that the next one may start. There is neither a run nor a check behind it. */
  status: 'blocked' | 'workflow' | 'approved' | 'released';
  approvalNote: string | null;
  reports: Array<{ id: string; endedAt: string }>;
  /** Only for a card that a person finished. */
  hand?: { releasedAt: string | null; by?: string; again?: true };
}

export interface WorkflowEdge {
  firstId: string;
  nextId: string;
  revision: number;
  /** Both cards and the exact edge the user saw. */
  stamp?: string;
}

export interface WorkflowCardLink {
  projectId: string;
  first: { id: string; updatedAt: string };
  next: { id: string; updatedAt: string };
  remove?: { revision: number };
  confirmed: true;
}

export interface CardRunGate {
  cardId: string;
  projectId: string;
  capacity: number;
  runningCount: number;
  running: Array<{ cardId: string; title: string; sessionId: string; worktreePath: string | null }>;
  dependency: RunDependency | null;
  dependencies: RunDependency[];
  blockers: string[];
  canStart: boolean;
  /** Runs on this computer across all projects. A null limit means that none was set. */
  device?: { limit: number | null; running: number };
  /** Why a start in Roblox Studio has to wait. Only set when it was asked for such a start. */
  studio?: string | null;
  /** Nothing but a free slot is missing. */
  waitsForSlot?: boolean;
  /** A person already asked for the start. It begins with the next free place. */
  startWaits?: WaitingStart;
  /** Nothing is missing but the end of the design review of a card before this one, and perhaps a free slot. */
  waitsForReview?: boolean;
}

export interface ReserveCardSessionInput {
  cardId: string;
  agentId: string;
  worktreePath?: string | null;
  codexThreadId?: string | null;
  /** One run of codex exec. Branchloom keeps its result, and nobody opens its conversation by hand. */
  codexEphemeral?: boolean;
  /** The run works in Roblox Studio. */
  studio?: boolean;
}
