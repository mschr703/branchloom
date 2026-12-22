import type { CardPriority } from './types';

export interface TeamBoardInvite {
  id: string;
  projectId: string;
  displayName: string;
  role: 'viewer';
  canComment: boolean;
  createdAt: string;
  expiresAt: string;
  revokedAt: string | null;
}

export interface TeamBoardSnapshot {
  projectName: string;
  observedAt: string;
  columns: Array<{ id: string; name: string; startsAgent?: boolean }>;
  cards: Array<{ id: string; columnId: string; title: string; priority: CardPriority;
    planningArea: string | null; nextStep: string | null; runningSince: string | null }>;
  queueState: 'off' | 'running' | 'paused';
  projectPauseState: 'active' | 'requested' | 'paused';
  truncated: boolean;
  /** All open cards of the project, also those that this answer leaves out. Older team servers do not say. */
  totalCards?: number;
}

export interface CreatedTeamBoardInvite {
  invite: TeamBoardInvite;
  secret: string;
}

export interface TeamBoardComment {
  id: string;
  projectId: string;
  cardId: string;
  cardTitle: string;
  inviteId: string;
  displayName: string;
  body: string;
  createdAt: string;
}
