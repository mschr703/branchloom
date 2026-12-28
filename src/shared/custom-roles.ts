import type { SpecialistRole } from './card-specialists';
import type { ReviewerLevel } from './design-review';

export interface RoleScope { projectId: string; team?: { workspaceId: string; expectedMemberId: string } }
export type RoleMode = 'manual' | 'context' | 'required';
export type ToolChoice = 'proof' | 'replay';
export type RoleDraft = {
  id?: string;
  name: string;
  mission: string;
  agentId: string;
  /** Applies only to an explicit opinion on this role's local board review. */
  level?: ReviewerLevel;
  mode: RoleMode;
  skills: SpecialistRole[];
  tools: ToolChoice[];
  advisor: 'design' | 'disclosure' | null;
};
export type ProjectRole = RoleDraft & { id: string };
export type RoleLibrary = {
  revision: number;
  roles: ProjectRole[];
  agents: Array<{id: string; name: string; kind: string; model: string | null; canConsult?: true}>;
  available: SpecialistRole[];
};
export type RoleRequest = RoleScope & (
  { action: 'list' } |
  { action: 'save'; revision: number; role: RoleDraft } |
  { action: 'remove'; revision: number; id: string }
);
