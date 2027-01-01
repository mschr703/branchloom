/** Local reports stay on the device. Shared entries may only use authorized team facts. */
export type FeedState = 'running' | 'finished' | 'attention' | 'stopped' | 'integrated' | 'update';
export type ResultIntent = 'why' | 'revise' | 'try';
export interface AgentFeedItem {
  /** Stable per event, including source prefix. */
  id: string;
  source: 'local' | 'team';
  projectId: string;
  cardId: string;
  cardTitle: string;
  agentName: string;
  agentId?: string;
  /** The member whose agent worked. Two members can have the same name. */
  personId?: string;
  /** Reserved or being handed over, but not working yet. */
  starting?: boolean;
  sessionId?: string;
  runId?: string;
  /** Confirmed team transition, even if it is added after the original success event. */
  reviewMovedAt?: string;
  at: string;
  state: FeedState;
  /** Human-readable event label in the selected UI language. */
  label: string;
  /** Short, safe, source-backed text. No raw terminal logs or hidden reasoning. */
  detail?: string;
  /** The run ended at its usage limit and its work is not done. When it goes on, or what it waits for. */
  limit?: string;
  /** It runs, but nothing shows that it gets anywhere: since when, and what shows it. */
  stuck?: { since: string; text: string };
  report?: string;
  commit?: string;
  checks?: string;
  questionId?: string;
  /** Preferred action target, with errors taking precedence over later passing checks. */
  qaReportId?: string;
  /** Stable set of linked report identities for unread markers and proactive notices. */
  qaReportIds?: string[];
  superseded?: boolean;
  checkFailed?: boolean;
  nextStep?: string;
  canOpenCard?: boolean;
}
