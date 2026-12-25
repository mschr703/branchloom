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
}

export interface CreateReviewRuleFromComment {
  projectId: string;
  sourceKind: Exclude<ReviewRuleSource, 'starter' | 'correction'>;
  sourceId: string;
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
}
