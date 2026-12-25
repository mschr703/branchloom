import { AGREEMENT_MS, readGoalAgreement, type GoalRef, type GoalStep, type PostedGoal } from '../shared/goal-post';

/** What became of a draft in the chat, read from the messages below it. */
export type ChatGoalState = { kind: 'open' } | { kind: 'asked'; /** Who agreed. */ by: string; byId: string } | { kind: 'replaced' | 'made' | 'dropped' | 'reached'; /** Where the chat goes on. */ messageId: string };
export interface GoalVoice { goal?: PostedGoal; step?: GoalRef & { step: GoalStep } }
type Message = { id: string; authorId: string; authorName: string; body: string; createdAt: string };

/** The key is the message with the draft, the oldest message comes first. `voice` holds what the manager said there. */
export function chatGoalStates(messages: readonly Message[], voice: (messageId: string) => GoalVoice | undefined, now = Date.now()): Map<string, ChatGoalState> {
  const states = new Map<string, ChatGoalState>(), newest = new Map<string, { messageId: string; draft: number }>();
  for (const message of messages) {
    const said = voice(message.id);
    if (said?.goal) {
      const { id, draft } = said.goal, before = newest.get(id);
      if (before && ['open', 'asked'].includes(states.get(before.messageId)!.kind)) states.set(before.messageId, { kind: 'replaced', messageId: message.id });
      newest.set(id, { messageId: message.id, draft }); states.set(message.id, { kind: 'open' });
    } else if (said?.step) {
      const { id, draft, step } = said.step, shown = newest.get(id);
      // A draft that was created or dropped before this step stays that way.
      if (shown?.draft === draft && ['open', 'asked'].includes(states.get(shown.messageId)!.kind)) states.set(shown.messageId, step === 'failed' ? { kind: 'open' } : { kind: step, messageId: message.id });
    } else if (!said) {
      const agreed = readGoalAgreement(message.body), shown = agreed && newest.get(agreed.id);
      if (shown?.draft === agreed?.draft && shown && states.get(shown.messageId)!.kind === 'open' && Date.parse(message.createdAt) > now - AGREEMENT_MS)
        states.set(shown.messageId, { kind: 'asked', by: message.authorName, byId: message.authorId });
    }
  }
  return states;
}
