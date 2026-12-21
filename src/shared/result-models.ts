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
  studioPath?: string;
  studioCardId?: string;
};
export interface StudioTarget { id: string; file: string }
export interface StudioBinding extends StudioTarget { objectPath: string; cardId?: string }

/** An exact sequence of Workspace children, never a filesystem path or Luau expression. */
export function studioPathNames(path: unknown): string[] | null {
  if (typeof path !== 'string' || path.length > 512) return null;
  const [root, ...names] = path.split('/');
  if (root !== 'Workspace' || !names.length || names.length > 16 || names.some(name =>
    !name || name.trim() !== name || name.length > 110 || name === '.' || name === '..' ||
    /[\\:\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069\ud800-\udfff]/u.test(name))) return null;
  return names;
}

export interface ModelResults {
  models: ResultModel[];
  rejected: number;
  studio?: StudioBinding;
  issue?: 'offline' | 'invalid' | 'empty' | 'missingPath';
  missingTextures?: number;
  noCheckout?: boolean;
}
