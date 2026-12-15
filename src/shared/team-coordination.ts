export interface TeamCoordinationTarget {
  expectedMemberId?: string;
  workspaceId: string;
  projectId: string;
  cardId: string;
}

export type TeamCoordinationRef = Pick<TeamCoordinationGroup, 'id' | 'revision'>;
export interface TeamCoordinationLink {
  id: string;
  openQuestions: number;
  /** A hint to open the result. The current report and permissions are revalidated on demand. */
  reportSharedAt?: string;
  /** Omitted by older coordinators. A card cannot answer its own questions. */
  askedHere?: number;
}
export type TeamRunCoordinationTarget = Pick<TeamCoordinationPost, 'workspaceId' | 'projectId' | 'cardId' | 'deviceId' | 'runId' | 'groupId' | 'revision'>;

export interface TeamCoordinationCard {
  id: string;
  title: string;
  /** Current board revision for checking the cards the admin actually reviewed. */
  revision?: number;
  active: boolean;
  changed: boolean;
}

export interface TeamCoordinationMessage {
  id: string;
  cardId: string;
  runId: string;
  kind: 'note' | 'question' | 'answer';
  replyTo: string | null;
  text: string;
  createdAt: string;
  /** Answers only. This records a fetch by the asking run, not acceptance or implementation. */
  fetchedAt?: string | null;
  /** Questions only. Known terminal state of the originating run. */
  askingRunEnded?: boolean;
}

export interface TeamCoordinationGroup {
  check?: import('./team-manager-coordination').TeamManagerCheck;
  id: string;
  revision: number;
  agreement: string;
  updatedAt: string;
  stale: boolean;
  cards: TeamCoordinationCard[];
  messages: TeamCoordinationMessage[];
}

export interface TeamCoordinationSnapshot extends TeamCoordinationTarget {
  canManage: boolean;
  locked?: boolean;
  group: TeamCoordinationGroup | null;
}

export interface TeamCoordinationSave extends TeamCoordinationTarget {
  /** Separate, explicitly confirmed change, committed together with a new two-card agreement. */
  order?: import('./team-run-order').TeamRunOrderChange;
  check?: import('./team-manager-coordination').TeamManagerCheck | null;
  groupId: string | null;
  expectedRevision: number;
  expectedCards?: Record<string, number>;
  expectedMessages?: number;
  cardIds: string[];
  agreement: string;
  remove?: boolean;
}

export interface TeamCoordinationPost extends TeamCoordinationTarget {
  groupId: string;
  revision: number;
  runId: string;
  deviceId: string;
  mutationId: string;
  kind: TeamCoordinationMessage['kind'];
  text: string;
  replyTo?: string;
}

export const TEAM_AGREEMENT_LIMIT = 1200;
export const TEAM_MESSAGE_LIMIT = 480;
export const TEAM_HISTORY_LIMIT = 20;
export const TEAM_CARD_LIMIT = 8;
