import type { SpecialistRole } from './card-specialists';

export interface RoleScope { projectId: string; team?: { workspaceId: string; expectedMemberId: string } }
export type RoleMode = 'manual' | 'context' | 'required';
export type ToolChoice = 'proof' | 'replay';
export type RoleDraft = {
  id?: string;
  name: string;
  mission: string;
  agentId: string;
  mode: RoleMode;
  skills: SpecialistRole[];
  tools: ToolChoice[];
  advisor: 'design' | 'disclosure' | null;
};
export type ProjectRole = RoleDraft & { id: string };
export type RoleLibrary = {
  revision: number;
  roles: ProjectRole[];
  agents: Array<{id: string; name: string; kind: string; model: string | null}>;
  available: SpecialistRole[];
};
export type RoleRequest = RoleScope & (
  { action: 'list' } |
  { action: 'save'; revision: number; role: RoleDraft } |
  { action: 'remove'; revision: number; id: string }
);
