import type { ColumnEffort, WorkflowAgentSettings } from './types';

export type ConversationScope = {
  projectId: string;
  /** `create` draws icons. `picture` makes pictures, which only Codex can do. `build` builds 3D models. */
  role: 'design' | 'ideas' | 'create' | 'picture' | 'build';
  team?: { workspaceId: string; expectedMemberId: string };
};

export type ConversationChoice = {
  scope: ConversationScope;
  /** null explicitly restores the read-only workflow fallback. */
  agentId: string | null;
  /** How that agent works here, for the roles in `tunedRoles`. Without them its own profile decides. */
  model?: string | null;
  effort?: ColumnEffort | null;
};
/** These conversations pass their own model and reasoning level to the local launcher. */
export const tunedRoles: readonly ConversationScope['role'][] = ['ideas', 'design', 'create', 'picture', 'build'];

export interface ConversationProfile {
  settings: WorkflowAgentSettings;
  overrideId: string | null;
  workflowId: string | null;
  /** Passive lookup of the standard commands "codex" and "claude" on this device. No version or login check. */
  codexStatus?: 'found' | 'missing';
  claudeStatus?: 'found' | 'missing';
  /** Present only for an active design skill. The inherited model may differ from the profile's own model.
   * `missing` names the programs that are not there for it. */
  designSkill?: { eligible: string[]; inherited: string | null; missing: ('codex' | 'claude')[] };
}
