/** Why Claude Code gave no answer, as far as it said so itself. The app puts it into words. */
export const claudeFailures = {
  missing: 'Claude Code was not found on this device.',
  old: 'This version of Claude Code is too old for advice.',
  login: 'Claude Code is not signed in.',
  limit: 'The usage limit of Claude Code is reached.',
  model: 'Claude Code cannot use the chosen model.',
} as const;
export type ClaudeCause = keyof typeof claudeFailures;

/** What a member hears about it from the team service. An app from before knows the first sentence and shows that one. */
export const teamClaudeFailures: Record<ClaudeCause, string> = {
  missing: 'Selected team manager CLI is unavailable or failed. Claude Code was not found there.',
  old: 'Selected team manager CLI is unavailable or failed. Its version of Claude Code is too old.',
  login: 'Selected team manager CLI is unavailable or failed. Claude Code is not signed in there.',
  limit: 'Selected team manager CLI is unavailable or failed. The usage limit of Claude Code is reached there.',
  model: 'Selected team manager CLI is unavailable or failed. Claude Code cannot use the chosen model there.',
};
export const claudeCause = (message: string) => (Object.keys(claudeFailures) as ClaudeCause[]).find(cause => claudeFailures[cause] === message);
