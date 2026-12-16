import type { DraftTurn } from './task-draft';

export interface FeatureRequest { title: string; body: string }
export interface BrainstormReply { reply: string; features: FeatureRequest[] }
export interface BrainstormTeam { workspaceId: string; expectedMemberId: string }
export interface BrainstormInput {
  projectId: string; team?: BrainstormTeam;
  note?: { id: string; updatedAt: string };
  includeProject: boolean;
  turns: DraftTurn[];
}
export type ShareFeature = FeatureRequest & BrainstormTeam & { projectId: string; mutationId: string };

export const FEATURE_TITLE = 120;
export const FEATURE_BODY = 600;
export const BRAINSTORM_HISTORY = 3;
export const BRAINSTORM_QUESTION = 1500;
export const BRAINSTORM_LIMIT = 9000;
