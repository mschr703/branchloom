import { RULES_FOUND, type FoundRule } from '../shared/rule-suggestions';
import { listReviewRules } from './review-rules';
import { toldRules } from './rule-suggestions';
import { scanModelContext } from './sensitive-content';
import { chatRulesPart } from './start-package';
import type { StudioStore } from './store';

/** The manager answers anyway. A rule it reads out of a correction is one more field of that answer and no call of its own. */
export const ruleFields = {
  suggestedRules: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['rule', 'words'], properties: { rule: { type: 'string' }, words: { type: 'string' } } } },
};
export const NO_RULE = 'Leave suggestedRules empty.';
export const ruleRule = `When the last user message corrects you or an agent in a way that should hold for every later task in this project, or asks you to remember such a rule, and no project rule says it yet, put it into suggestedRules, at most ${RULES_FOUND}. rule is one short sentence in the user's language, words are the user's own words it rests on, copied exactly from that message. The app shows it below your answer, and only the user makes a rule of it, so do not claim that it counts already. A wish that only concerns one card is no rule. Otherwise leave suggestedRules empty.`;

/** The same in the chat of a team, where several people write and only the owner decides. */
export const teamRuleRule = `When a new message corrects you or an agent in a way that should hold for every later task in this project, or asks you to remember such a rule, and no project rule says it yet, put it into suggestedRules, at most ${RULES_FOUND}. rule is one short sentence in the language of that message, words are the words of its author it rests on, copied exactly. The app shows it below your reply to the owner of the project alone, who decides whether it becomes a rule for all agents, so do not claim that it counts already. A wish that only concerns one card is no rule. Otherwise leave suggestedRules empty.`;

/** What is broken is left out. The answer itself is worth more than a suggestion. */
export function suggestedRules(value: unknown): FoundRule[] {
  return Array.isArray(value) ? value.slice(0, RULES_FOUND).flatMap(item => { try { return toldRules([item]); } catch { return []; } }) : [];
}

export const rulesPrompt = (bodies: readonly string[], total = bodies.length, from?: string): string[] =>
  bodies.length ? [`${chatRulesPart(bodies, total, from).text}\nFollow them in your answers and in every draft you write.`] : [];

/** The rules the person accepted, as every agent gets them. One with recognizable credentials stays on this device instead of stopping the conversation. */
export const managerRules = (store: StudioStore, projectId: string): string[] =>
  rulesPrompt(listReviewRules(store, projectId).filter(rule => rule.enabled && !scanModelContext([{ field: 'rules', text: rule.body }]).length).map(rule => rule.body));
