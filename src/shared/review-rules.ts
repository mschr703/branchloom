export type ReviewRuleSource = 'plan' | 'diff'
  /** Confirmed in the starter pack of the project. */ | 'starter'
  /** Suggested from a correction and accepted. The label holds the words it rests on. */ | 'correction';

export interface ReviewRule {
  id: string;
  projectId: string;
  body: string;
  enabled: boolean;
  sourceKind: ReviewRuleSource;
  sourceId: string;
  sourceLabel: string;
  createdAt: string;
  updatedAt: string;
  /** Only about how the agent writes to the person, as they said themselves. A change to it says nothing about a finished result.
   * Counts in a project of one's own. In a shared one every rule is about the result. */
  talkOnly?: true;
}

export interface CreateReviewRuleFromComment {
  projectId: string;
  sourceKind: Exclude<ReviewRuleSource, 'starter' | 'correction'>;
  sourceId: string;
  talkOnly?: boolean;
}

/** The first one matters most. A rule the project already has is not added again. */
export interface AddStarterRules {
  projectId: string;
  rules: string[];
}

export interface UpdateReviewRule {
  projectId: string;
  id: string;
  body?: string;
  enabled?: boolean;
  talkOnly?: boolean;
}
