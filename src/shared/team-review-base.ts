import type { JointOpen, JointProject } from './team-joint-result';

export function reviewBaseAction(action: unknown): boolean {
  return typeof action === 'string' && ['review-base', 'promote-base', 'review-base-consent',
    'stage-review-base', 'review-base-ready', 'review-base-active'].includes(action);
}

export const reviewBaseMessages = {
  legacy: 'Diese Version unterstützt die Übernahme noch nicht. Bitte aktualisiere die App und den Teamserver.',
  missing: 'Der freigegebene Commit fehlt in deiner Git-Kopie oder konnte nicht sicher gelesen werden. Wähle eine passende Projektkopie.',
  changed: 'Der gemeinsame Projektstand hat sich geändert. Bitte neu laden.',
  active: 'Ein Agent arbeitet noch. Warte vor dem Wechsel, bis alle Läufe beendet sind.',
  denied: 'Für die Übernahme fehlt die Berechtigung. Prüfe dein Konto und das Gerät des ursprünglichen Laufs.',
  unconfirmed: 'Der Wechsel konnte nicht bestätigt werden. Lade den Projektstand neu, bevor du fortfährst.',
  pending: 'Beide Autoren müssen zustimmen und das zweite Gerät muss die Kopie vorbereiten. Alternativ könnt ihr eure Zustimmungen zurückziehen.',
} as const;

export interface ReviewBasePreview {
  approval: string; branch: string; commit: string; baseCommit: string;
  expectedRevision: number; expiresAt: string; fileCount: number;
}
export interface ReviewBasePromote extends JointOpen { approval: string }
export interface ReviewBaseLocal extends JointProject {
  commit: string; expectedRevision: number; confirmed: true;
  /** Local comparison only. Never use a renderer path as the source for Git. */
  expectedCheckout?: { path: string; head: string };
}

/** Separate from the permission to put the reviewed result on the owner's local branch. */
export interface ReviewBaseSharing {
  commit: string; baseCommit: string; baseRevision: number; peerId: string;
  mine: boolean; peer: boolean; revision: number; seal: string; staged: boolean; expiresAt: string;
}
export interface ReviewBaseConsent extends JointOpen { grant: boolean; expectedRevision: number; seal: string }
export interface ReviewBaseStage extends JointOpen { seal: string }
export interface ReviewBaseStaged { commit: string; expectedRevision: number; fileCount: number }

export interface ReviewBaseHistory {
  projectId: string;
  entries: Array<{
    revision: number; commit: string; adoptedAt: string; groupId: string; groupRevision: number;
    /** Original source receipts, even after a later run on the same card. */
    sources: Array<{ cardId: string; runId: string }>;
  }>;
  truncated: boolean;
}
