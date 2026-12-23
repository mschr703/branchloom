import type { AnswerLanguage } from './answer-language';

/** Advisory local checks. Results cannot be used as approval or as an agent-run receipt. */
export interface CardProofCheck {
  state: 'missing' | 'stale' | 'failed' | 'documented';
  observation: string;
  question: string | null;
  fingerprint: string;
}

/** Only these operation errors may cross IPC unchanged. Never expose CLI output or file paths. */
export const visualCheckErrors = {
  stop: 'Das Beenden der Codex CLI konnte nicht bestätigt werden.',
  timeout: 'Das Zeitlimit von 90 Sekunden für die Bildprüfung wurde erreicht.',
  cleanup: 'Die temporären Dateien der Bildprüfung konnten nicht vollständig entfernt werden.',
} as const;

export interface VisualCheckSource { cardId: string; reportId: string }
export interface StartVisualCheck extends VisualCheckSource {
  reviewerId: string;
  approval: string;
  confirmed: true;
  /** The interface language, so that the assessment can be read. */ language?: AnswerLanguage;
}

export interface VisualCheckResult {
  reviewerId: string;
  reviewerName: string;
  model: string | null;
  finishedAt: string;
  observation: string;
  question: string | null;
}

export interface VisualCheckPreview extends VisualCheckSource {
  image: string;
  width: number;
  height: number;
  endedAt: string;
  stale: boolean;
  paused: boolean;
  attempts: number;
  limit: number;
  reviewers: Array<{ id: string; name: string; model: string | null; approval: string }>;
  linkedAgentId: string | null;
  result: VisualCheckResult | null;
}
