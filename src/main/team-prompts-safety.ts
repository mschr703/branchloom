import type { TeamPromptBody } from '../shared/team-prompts';
import { scanModelContext } from './sensitive-content';
import { containsKnownCredential } from './team-member-content-scan';

export function sensitivePromptText(text: string) {
  return containsKnownCredential(text) || !!scanModelContext([{ field: 'Prompt', text }]).length ||
    /(?:[a-z]:[\\/]|\\\\[^\\\s]+\\|file:\/\/|(?:^|[\s("'=])(?:~?\/|\.\.[\\/])[\w.-]+[\\/])/iu.test(text);
}

/** Check both sides of the connection. Never echo a rejected template into an error. */
export function assertShareablePrompt(prompt: TeamPromptBody): void {
  for (const text of [prompt.name, prompt.message]) {
    if (sensitivePromptText(text) || /\bbranchloom:\/\/|\b[^\s@]+@[^\s@]+\.[^\s@]+/iu.test(text))
      throw Error('Invalid request body');
  }
}
