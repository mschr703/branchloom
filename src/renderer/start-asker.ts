import { canAdvise } from '../shared/advice';
import type { AgentPreset } from '../shared/types';

/** Who reads a card that says little before an agent begins: the manager of this device, or that agent itself where nobody chose a manager. */
export interface StartAsker { name: string; by: { recipientKey: string } | { agentId: string } }

export async function startAsker(agent?: Pick<AgentPreset, 'id' | 'name' | 'kind' | 'enabled'> | null): Promise<StartAsker | null> {
  const own = agent && canAdvise(agent) ? { name: agent.name, by: { agentId: agent.id } } : null;
  if (typeof window.studio.workflowAgentSettings !== 'function') return own;
  const { recipient } = await window.studio.workflowAgentSettings('private');
  return recipient ? { name: recipient.name, by: { recipientKey: recipient.key } } : own;
}

/** Whoever pressed start somewhere else, for example in the chat, does not have to press it again on the card with the question. */
const pressed = new Map<string, number>(), PRESSED_MS = 60_000;
export const pressStartElsewhere = (cardId: string): void => { pressed.set(cardId, Date.now()); };
export function takePressedStart(cardId: string): boolean {
  const at = pressed.get(cardId);
  pressed.delete(cardId);
  return at !== undefined && Date.now() - at < PRESSED_MS;
}
