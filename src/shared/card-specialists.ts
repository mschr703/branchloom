/** A local inventory. These findings never grant permissions or satisfy an acceptance criterion. */
export const specialistRoles = ['qa', 'design', 'disclosure', 'architecture'] as const;
export type SpecialistRole = typeof specialistRoles[number];
export const specialistLabels = {
  qa: 'Qualitätssicherung',
  design: 'Design',
  disclosure: 'Datenschutz und Sicherheit',
  architecture: 'Architektur und API-Vertrag',
};
export interface SpecialistFinding {
  role: SpecialistRole;
  state: 'missing' | 'stale' | 'attention' | 'recorded' | 'pending' | 'unavailable';
  /** Written from fixed local text and counts. Only role and observation may enter the text request. */
  observation: string;
  source?: string;
  checkedAt?: string;
  reportId?: string;
  contract?: { revision: number; checkId?: string };
  question: string | null;
}

/** Project only facts backed by a readable source. Never pass local source labels or drafts. */
export function specialistFacts(findings: SpecialistFinding[]) {
  return findings.filter(finding => finding.source && finding.state !== 'unavailable' && finding.state !== 'pending')
    .map(({ role, observation }) => ({ role, observation }));
}

export interface SpecialistOpinion {
  role: SpecialistRole;
  observation: string;
  question: string;
}

interface Scope { projectId: string; cardId: string }
export interface CardSpecialistPreview extends Scope {
  criteria?: import('./review-skills').ReviewCriteria[];
  revision: number;
  roles: SpecialistRole[];
  paused: boolean;
  fingerprint: string;
  findings: SpecialistFinding[];
  reviewers: Array<{ id: string; name: string; model: string | null; approval: string }>;
  attempts: number;
  limit: number;
  opinion: (SpecialistOpinion & { reviewerName: string; model: string | null; finishedAt: string }) | null;
}

export interface SetCardSpecialists extends Scope {
  roles: SpecialistRole[];
  expectedRevision: number;
}

export interface StartCardSpecialists extends Scope {
  reviewerId: string;
  approval: string;
  confirmed: true;
}

export const specialistErrors = {
  stale: 'Der Stand hat sich geändert. Prüfe die Angaben erneut.',
  limit: 'Das Projektlimit für die letzten 24 Stunden ist erreicht.',
  cancelled: 'Textprüfung gestoppt.',
  timeout: 'Das Zeitlimit von 90 Sekunden für die Textprüfung wurde erreicht.',
  stop: 'Das Beenden der Codex CLI konnte nicht bestätigt werden.',
  cleanup: 'Die temporäre Schemadatei konnte nicht vollständig entfernt werden.',
  busy: 'Eine andere Textprüfung läuft bereits.',
  failed: 'Keine verwertbare Textmeinung. Prüfe das Codex-Profil und die Anmeldung.',
} as const;
