import type { SessionState } from './types';
import type { DirectAutoReviewOutcome } from './direct-auto-review';

export type ConnectionSignal = 'online' | 'offline';

export interface SessionConnectionEvent {
  signal: ConnectionSignal;
  observedAt: string;
}

/** Local process and Git observations. None of these proves that the task is complete. */
export interface SessionFinalizationReceipt {
  stopRequestedAt: string | null;
  processExitedAt: string | null;
  processExitCode: number | null;
  gitCapture: 'pending' | 'captured' | 'failed';
  gitCaptureFinishedAt: string | null;
  reviewMarkedAt: string | null;
  reviewColumnId: string | null;
}

export interface DirectSessionReviewGate {
  eligible: boolean;
  reason: string | null;
  sourceColumnId: string | null;
  cardUpdatedAt: string | null;
}

export interface SessionRecoveryState {
  sessionId: string;
  signal: ConnectionSignal;
  checkedAt: string;
  sessionState: SessionState;
  process: 'attached' | 'unconfirmed' | 'ended' | 'interrupted';
  events: SessionConnectionEvent[];
  finalization?: SessionFinalizationReceipt | null;
  review?: DirectSessionReviewGate;
  /** Set while this run is paused because a question waits for its person. */
  answerPause?: { question: string; pausedAt: string; minutes: number } | null;
  autoReview?: DirectAutoReviewOutcome | null;
}
