export const DESIGN_RULE_LIMIT = 900;
export const DESIGN_QUESTION_LIMIT = 1_500;
export const DESIGN_HISTORY_LIMIT = 6;

export interface DesignRules {
  text: string;
  requestScreenshot: boolean;
  allowOwnerReview?: boolean;
}

export type DesignExchangeTime = { askedAt?: string; repliedAt?: string };

export interface DesignGuide {
  projectId: string;
  workspaceId: string | null;
  revision: number;
  history: ({ question: string; reply: string } & DesignExchangeTime)[];
  draft: DesignRules;
  approved: (DesignRules & { revision: number; workspaceId: string | null }) | null;
}

type GuideKey = Pick<DesignGuide, 'projectId' | 'workspaceId'> & { expectedRevision: number };
export type DesignDiscussion = GuideKey & { question: string; draft: DesignRules; previewChanges?: boolean };
/** Suggestions are returned to this editor only. Approval and image permissions never come from the agent. */
export type DesignReply = DesignGuide & { suggestedText?: string; usage?: import('./usage').AdvisoryUsage };
export type DesignDecision = GuideKey & ({ action: 'save'; draft: DesignRules } | { action: 'approve' | 'revoke' | 'clearHistory' });

export type TeamDesignScope = { projectId: string; workspaceId: string; expectedMemberId?: string };
export type TeamDesignSnapshot = {
  projectId: string; workspaceId: string; memberId: string; projectName: string;
  approved: DesignGuide['approved'];
  /** Absent for anyone except the authenticated owner. */
  ownerGuide?: DesignGuide;
  paused: boolean;
  /** Missing if the team server does not know a style yet. */
  style?: import('./project-style').SharedStyle;
  /** The team server keeps a collection for the project. */
  creations?: true;
};
export type TeamDesignDecision = DesignDecision & TeamDesignScope & { expectedMemberId: string };
export type TeamDesignDiscussion = DesignDiscussion & TeamDesignScope & { expectedMemberId: string };
export type TeamDesignUpdate = TeamDesignDecision | (TeamDesignDiscussion & DesignExchangeTime & { action: 'exchange'; reply: string });

export interface DesignProof {
  sessionId: string; cardId: string; cardTitle: string; capturedAt: string; revision: number;
  source: 'browser' | 'agent' | 'missing' | 'storage'; image: string | null;
}
