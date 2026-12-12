export interface DirectReviewRoute {
  projectId: string;
  enabled: boolean;
  targetColumnId: string | null;
  revision: number;
  updatedAt: string | null;
}

export interface DirectAutoReviewOutcome {
  sessionId: string;
  state: 'pending' | 'moved' | 'skipped';
  reason: 'process' | 'git' | 'no-change' | 'turn' | 'revision' | 'route' | 'session' | 'move' | null;
  resolvedAt: string | null;
}
