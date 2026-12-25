export const BASIS_PICKER_UNAVAILABLE = 'Nach einem Basiswechsel ist nur ein neues verknüpftes Codex-Gespräch zulässig.';
export const BASIS_RESUME_STALE = 'Der Karten-Worktree wurde aktualisiert. Bitte einen neuen Lauf starten.';
export const BASIS_RESUME_UNCERTAIN = 'Die Aktualisierung ist nicht bestätigt. Bitte Git prüfen und einen neuen Lauf starten.';

export type BasisResumeRestriction = 'picker' | 'advanced' | 'inspect';

export interface CardBasisTarget { projectId: string; cardId: string }

export interface BasisChange {
  path: string;
  source: 'edit' | 'file' | 'folder' | null;
  reference: string | null;
}

/** Commit observations, never a claim about authorship or semantic conflicts. */
export interface CardBasis {
  cardId: string;
  cardTitle: string;
  launchHead: string | null;
  sourceHead: string;
  projectHead: string;
  commonHead: string;
  comparedFrom: string;
  relation: 'current' | 'behind' | 'diverged';
  changes: BasisChange[];
  changedCount: number;
  relevantCount: number;
}

export type BasisBlock = 'busy' | 'uncertain' | 'dirty' | 'manual' | 'changed';
export interface CardBasisPreview extends CardBasis {
  confirmation: string | null;
  blockedBy: BasisBlock | null;
}
export interface CardBasisApproval extends CardBasisTarget { confirmation: string; confirmed: true }
/** `linked`: a folder that an agent linked in there cannot be taken away, so nothing was changed. */
export type BasisOutcome = 'advanced' | 'changed' | 'inspect' | 'linked';
