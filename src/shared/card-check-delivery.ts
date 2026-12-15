import type { VisualCheckSource } from './card-checks';
import type { AgentPreset } from './types';

/** Fetched records a request by the session capability, never model receipt or action. */
export interface CardCheckDeliveryReceipt extends VisualCheckSource {
  id: string;
  sessionId: string;
  agentName: string;
  state: 'pending' | 'fetched' | 'cancelled' | 'expired';
  createdAt: string;
  updatedAt: string;
}

export interface CardCheckDeliveryPreview extends VisualCheckSource {
  sessionId: string;
  agentName: string;
  agentKind: AgentPreset['kind'];
  question: string;
  finishedAt: string;
  approval: string | null;
  receipt: CardCheckDeliveryReceipt | null;
}

/** The renderer cannot provide a question, a destination command or a new task. */
export interface SubmitCardCheckDelivery extends VisualCheckSource {
  sessionId: string;
  approval: string;
  confirmed: true;
}

export interface CancelCardCheckDelivery extends VisualCheckSource {
  sessionId: string;
  id: string;
}
