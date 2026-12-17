import type { WorkflowAgentSettings } from './types';

export type ConversationScope = {
  projectId: string;
  role: 'design' | 'ideas';
  team?: { workspaceId: string; expectedMemberId: string };
};

export type ConversationChoice = {
  scope: ConversationScope;
  /** null explicitly restores the read-only workflow fallback. */
  agentId: string | null;
};

export interface ConversationProfile {
  settings: WorkflowAgentSettings;
  overrideId: string | null;
  workflowId: string | null;
  /** Passive lookup of the standard "codex" command on this device. No version or login check. */
  codexStatus?: 'found' | 'missing';
}
