/** `look`: the agents of a card are done and a person should look at it. `managerCard`: the manager created it or still misses something. */
export type GlobalInboxKind = 'workflow' | 'queue' | 'session' | 'plan' | 'diff' | 'qa' | 'design' | 'disclosure' | 'guest' | 'card' | 'look' | 'managerCard';
export type GlobalInboxCategory = 'all' | 'approval' | 'manual' | 'review' | 'paused';

export interface GlobalInboxItem {
  id: string;
  kind: GlobalInboxKind;
  category: Exclude<GlobalInboxCategory, 'all'>;
  projectId: string;
  projectName: string;
  sourceId: string;
  /** Present only when the persisted source identifies exactly one CLI agent. */
  agentId?: string;
  title: string;
  detail: string;
  recordedAt: string;
}

export interface GlobalInboxPage {
  items: GlobalInboxItem[];
  hasMore: boolean;
  limitReached: boolean;
}

export interface GlobalInboxQuery {
  query?: string;
  category?: GlobalInboxCategory;
  offset?: number;
}
