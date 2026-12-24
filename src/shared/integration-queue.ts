export type IntegrationState = 'queued' | 'ready' | 'blocked' | 'integrating' | 'integrated';

export interface IntegrationItem {
  id: number;
  projectId: string;
  cardId: string;
  sourceKind: 'local-run' | 'member-transfer';
  transferId: string | null;
  manifestSha256: string | null;
  previewToken: string | null;
  targetBranch: string;
  sourceHead: string;
  targetHead: string;
  cardFingerprint: string;
  state: IntegrationState;
  reason: string | null;
  createdAt: string;
  updatedAt: string;
  integratedHead: string | null;
  approvalMode: 'manual' | 'automatic' | null;
  reviewMode?: 'human' | 'queue-unattended' | null;
}

/** `fingerprint` names the complete comparison the person looked at. */
export interface SaveCardWork { cardId: string; fingerprint?: string }
export interface SavedCardWork {
  /** False when there was nothing to commit. */
  saved: boolean;
  /** Commit the card stands on now. */
  head: string;
  /** False when the folder holds something else than what was looked at. */
  same: boolean;
}

/** The exact member result displayed when the owner gave consent. */
export interface ExpectedMemberIntegration {
  transferId: string;
  previewToken: string;
  sourceHead: string;
}

export interface IntegrationPolicy {
  projectId: string;
  mode: 'manual' | 'automatic';
  updatedAt: string | null;
}
