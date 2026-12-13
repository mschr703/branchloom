import type { AgentPreset } from '../shared/types';

type CaptionIdentity = {
  name: string;
  agentId?: string;
  sessionId?: string;
  kind?: AgentPreset['kind'];
  role?: AgentPreset['role'];
};

/** Search and exports keep the same text without having to parse a name out of it for display. */
export function agentCaption({ name, agentId, sessionId, kind, role }: CaptionIdentity, before = '', after = '') {
  return { identity: { name, agentId, sessionId, kind, role }, before, after, text: before + name + after };
}

export type AgentCaption = ReturnType<typeof agentCaption>;
