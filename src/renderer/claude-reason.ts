import { claudeFailures } from '../shared/claude-failures';
import type { LanguagePreference } from './language';
import { shownFailure } from './phrase-book';

/** What Claude Code itself says about a missing answer. Every other reason stays with the caller. */
export const claudeReason = (language: LanguagePreference, reason: unknown): string | undefined => {
  const said = Object.values(claudeFailures).find(sentence => String(reason).includes(sentence));
  return said && shownFailure(language, said);
};
