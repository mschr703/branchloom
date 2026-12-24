import type { TeamProjectMessageResult } from './team-project-discussion';
import type { AdviceProgram } from './advice';
import type { DeviceManagerEffort } from './device-manager';
import type { WhiteboardChange } from './whiteboard-changes';

/** Display information and a local freshness check. Never a remote profile identifier. */
export interface TeamWhiteboardManager {
  name: string;
  kind: AdviceProgram;
  model: string | null;
  effort: DeviceManagerEffort | null;
  key: string;
}

/** Why no manager can answer. A fixed word only, never a name, a role or a server message. */
export type WhiteboardManagerMissing = 'none' | 'unusable' | 'rights' | 'paused' | 'unreachable';
export type WhiteboardManagerState = { manager: TeamWhiteboardManager; missing?: undefined }
  | { manager: null; missing: WhiteboardManagerMissing };

export const whiteboardManagerChanged = 'Das Managerprofil oder der Teamzugriff hat sich geändert. Prüfe die Auswahl erneut.';

export const TEAM_WHITEBOARD_AI_MESSAGE_PREFIX = 'AI-Entwurf · Team-Whiteboard\n';

export type TeamWhiteboardAiInput = {
  workspaceId: string;
  projectId: string;
  nodeIds: string[];
  question: string;
  history?: TeamWhiteboardAiTurn[];
} & ({
  provider?: 'ollama'; model: string; thinkingMode?: 'fast' | 'standard'; consent?: never; managerKey?: never; recipientKey?: never; proposal?: never;
} | {
  provider: 'codex'; model?: never; thinkingMode?: never; managerKey?: string;
  /** The workflow agent shown before sending. Required without a manager. */
  recipientKey?: string;
  consent: { confirmed: true; expectedMemberId: string; expectedBoardRevision: number };
  /** The unsaved edits a follow-up question may correct. */
  proposal?: WhiteboardChange[];
});

export interface TeamWhiteboardAiSource {
  id: string;
  revision: number;
  title: string;
  description: string;
  planState: 'draft' | 'accepted';
}

export interface TeamWhiteboardAiReply {
  workspaceId: string;
  projectId: string;
  memberId: string;
  sourceFingerprint: string;
  sources: TeamWhiteboardAiSource[];
  connections: Array<{ id: string; revision: number; sourceId: string; targetId: string; label: string }>;
  answer: string;
  citedNodeIds: string[];
  provider?: 'ollama' | 'codex';
  managerKey?: string;
  recipientKey?: string;
  model: string;
  /** Edits to compare on the canvas. Missing where the host or the member's rights cannot save them as one step. */
  proposal?: WhiteboardChange[];
  /** The model suggested edits that are not possible here. None of them is offered. */
  proposalRefused?: true;
}

/** Local context for a follow-up question. It is never a saved team message or a source. */
export interface TeamWhiteboardAiTurn {
  question: string;
  reply: TeamWhiteboardAiReply;
}

/** A human explicitly shares this local model draft as their own team message. */
export interface ShareTeamWhiteboardAiInput {
  reply: TeamWhiteboardAiReply;
  body: string;
  mutationId: string;
}

export type ShareTeamWhiteboardAiResult = TeamProjectMessageResult;
