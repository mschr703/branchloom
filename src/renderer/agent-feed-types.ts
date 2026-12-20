/** Local reports stay on the device. Shared entries may only use authorized team facts. */
export type FeedState = 'running' | 'finished' | 'attention' | 'stopped' | 'integrated' | 'update';
export interface AgentFeedItem {
  /** Stable per event, including source prefix. */
  id: string;
  source: 'local' | 'team';
  projectId: string;
  cardId: string;
  cardTitle: string;
  agentName: string;
  agentId?: string;
  sessionId?: string;
  runId?: string;
  at: string;
  state: FeedState;
  /** Human-readable event label in the selected UI language. */
  label: string;
  /** Short, safe, source-backed text. No raw terminal logs or hidden reasoning. */
  detail?: string;
  report?: string;
  commit?: string;
  checks?: string;
  questionId?: string;
  qaReportId?: string;
  superseded?: boolean;
  checkFailed?: boolean;
  nextStep?: string;
  canOpenCard?: boolean;
}
