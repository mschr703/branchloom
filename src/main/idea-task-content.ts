import { checkedTaskPlan, LEFT_OUT } from '../shared/idea-task-plan';
import { containsKnownCredential } from './team-member-content-scan';
import { suspiciousTeamPlanText } from './team-plan-snapshot';

/** Validate the shape, controls and each field's size first. A whole stage may
 * exceed the limit for a single description. Scan the entire normalized draft. */
export function checkedPlanningDraft(raw: unknown) {
  const draft = checkedTaskPlan(raw);
  if (suspiciousTeamPlanText(JSON.stringify(draft))) throw Error('Protected draft.');
  return draft;
}

/** The rest of a sentence goes as soon as it could be a password or a private path. */
function withoutSecrets(text: string): string {
  if (!suspiciousTeamPlanText(text)) return text;
  const kept = text.split(/(?<=[.!?])\s+/).map(sentence => {
    if (!suspiciousTeamPlanText(sentence)) return sentence;
    const words = sentence.split(' ');
    do words.pop(); while (words.length && suspiciousTeamPlanText([...words, LEFT_OUT].join(' ')));
    return [...words, LEFT_OUT].join(' ');
  }).join(' ');
  return suspiciousTeamPlanText(kept) ? LEFT_OUT : kept;
}

/** A model may put an example password into a test. That must not cost the whole answer. A real key still does. */
export function answerWithoutSecrets(value: unknown): unknown {
  if (typeof value === 'string') {
    if (containsKnownCredential(value)) throw Error('Protected draft.');
    return withoutSecrets(value);
  }
  if (Array.isArray(value)) return value.map(answerWithoutSecrets);
  return value && typeof value === 'object'
    ? Object.fromEntries(Object.entries(value).map(([key, inner]) => [key, answerWithoutSecrets(inner)])) : value;
}
