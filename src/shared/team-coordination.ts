export interface TeamCoordinationTarget {
  workspaceId: string;
  projectId: string;
  cardId: string;
}

export type TeamCoordinationRef = Pick<TeamCoordinationGroup, 'id' | 'revision'>;
export type TeamRunCoordinationTarget = Pick<TeamCoordinationPost, 'workspaceId' | 'projectId' | 'cardId' | 'deviceId' | 'runId' | 'groupId' | 'revision'>;

export interface TeamCoordinationCard {
  id: string;
  title: string;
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
}

export interface TeamCoordinationGroup {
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
  groupId: string | null;
  expectedRevision: number;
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
export const TEAM_CARD_LIMIT = 8;
