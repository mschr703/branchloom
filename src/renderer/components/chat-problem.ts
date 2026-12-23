import { failureText } from '../failure-text';
import type { LanguagePreference } from '../language';
import { shownFailure } from '../phrase-book';
import { projectChatText } from './project-chat-language';
import { deadlineError } from './workflow-language';

/** Kept as it came and put into words only for display, so that it also follows a change of language. */
export type ChatProblem =
  | { own: 'full' | 'reviewFirst' | 'changedRecipient' | 'missing' }
  | { reason: unknown; during?: 'history' | 'idea' | 'queue'; agent?: undefined }
  /** The named agent was asked and did not answer. */
  | { reason: unknown; during?: undefined; agent: string };

const ended = /^Workflow agent failed or timed out \((.+?)\)/;

export function chatProblemText(problem: ChatProblem, language: LanguagePreference): string {
  const t = projectChatText[language];
  if ('own' in problem) return problem.own === 'missing' ? `${t.missing} ${t.uncertain}` : t[problem.own];
  const { reason, during, agent } = problem;
  if (during === 'queue') return deadlineError(reason, language);
  // The process was stopped from outside when it left no exit code. That is what happens once the time is up.
  const code = agent && ended.exec(failureText(reason))?.[1];
  if (code) return (code === 'unknown' ? t.agentSlow : t.agentSilent).replace('{agent}', () => agent);
  const said = shownFailure(language, reason);
  return during === 'history' ? `${t.saveError}: ${said}` : during === 'idea' ? `${said} ${t.uncertain}` : said;
}
