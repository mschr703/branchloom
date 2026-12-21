import type { TeamAgentScope } from './team-agent-setup';

export interface ResultPart {
  shape: 'Block' | 'Ball' | 'Cylinder' | 'Mesh';
  size: number[];
  color: number[];
  cf: number[];
  transparency: number;
  mesh?: { positions: number[]; uv?: number[]; pixels?: number[]; width?: number; height?: number };
}

export interface ResultModel {
  id: string;
  name: string;
  revision: string;
  source: 'studio' | 'project';
  skipped: number;
  data: { kind: 'parts'; parts: ResultPart[] } | { kind: 'glb'; bytes: Uint8Array };
}

export type ModelScope = { projectId: string; remote?: TeamAgentScope };
export type ModelRequest = ModelScope & {
  draft?: { cardId: string; runId?: string };
  // Only ids offered by the last explicit discovery can be bound. null disconnects.
  studioId?: string | null;
};
export interface StudioTarget { id: string; file: string }
export interface ModelResults {
  models: ResultModel[];
  rejected: number;
  studio?: StudioTarget;
  issue?: 'offline' | 'invalid' | 'empty';
  missingTextures?: number;
  noCheckout?: boolean;
}
