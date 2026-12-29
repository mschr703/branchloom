import { canAdvise } from '../shared/advice';
import type { MemberStartRequest } from '../shared/start-package';
import type { AgentPreset } from '../shared/types';

/** Who reads a card that says little before an agent begins: the manager of this device, or that agent itself where nobody chose a manager. */
export interface StartAsker { name: string; by: { recipientKey: string } | { agentId: string } }

export async function startAsker(agent?: Pick<AgentPreset, 'id' | 'name' | 'kind' | 'enabled'> | null): Promise<StartAsker | null> {
  const own = agent && canAdvise(agent) ? { name: agent.name, by: { agentId: agent.id } } : null;
  if (typeof window.studio.workflowAgentSettings !== 'function') return own;
  const { recipient } = await window.studio.workflowAgentSettings('private');
  return recipient ? { name: recipient.name, by: { recipientKey: recipient.key } } : own;
}

/** Chat and the card build the same request in a different order. No answers or brief text belong here. */
export function questionStartKey(request: MemberStartRequest): string {
  const fields = Object.entries({ ...request, expectedRules: request.expectedRules ?? '[]' }).filter(([, value]) => value !== undefined);
  return JSON.stringify(fields.sort(([a], [b]) => a.localeCompare(b)));
}

/** A click in chat can continue only the start previewed there. An empty key just opens the question. */
const pressed = new Map<string, { at: number; choice: string }>(), PRESSED_MS = 60_000;
export const pressStartElsewhere = (cardId: string, choice = ''): void => { pressed.set(cardId, { at: Date.now(), choice }); };
export function takePressedStart(cardId: string): string | undefined {
  const click = pressed.get(cardId);
  pressed.delete(cardId);
  return click && Date.now() - click.at < PRESSED_MS ? click.choice : undefined;
}
