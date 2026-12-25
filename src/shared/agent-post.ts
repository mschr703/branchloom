import { nameForPost, readCards, type NamedCard } from './manager-post';

/** How a run ended that belongs to a team chat. */
export type AgentPostKind = 'done' | 'failed' | 'question';
const words: Record<AgentPostKind, string> = { done: 'ist fertig', failed: 'hat abgebrochen', question: 'hat eine Frage' };
const post = /^Agent \(([^()\r\n]{1,60})\) (ist fertig|hat abgebrochen|hat eine Frage)(?:\.(?=\n|$)|:\n)/;
export const RESULT_LENGTH = 300, QUESTION_LENGTH = 600;
/** Said by Branchloom itself and nothing the agent wrote, so everybody in the chat may read it. */
export const RUN_CUT_OFF = 'Branchloom wurde geschlossen, während der Agent gearbeitet hat. Die Karte ist wieder frei.';

/** An ordinary message of the member whose device ran the agent, so older versions show it as plain text. */
export const agentPost = (agent: string, kind: AgentPostKind, text: string) =>
  `Agent (${nameForPost(agent, 'Agent')}) ${words[kind]}${text.trim() ? `:\n${text.trim()}` : '.'}`;

export interface AgentPost { agent: string; kind: AgentPostKind; text: string; card: NamedCard }
/** Null for everything that does not name exactly one card. */
export function readAgentPost(body: string): AgentPost | null {
  const match = post.exec(body);
  if (!match) return null;
  const { text, cards } = readCards(body.slice(match[0].length));
  return cards.length === 1 ? { agent: match[1]!, kind: (Object.keys(words) as AgentPostKind[]).find(kind => words[kind] === match[2])!, text: text.trim(), card: cards[0]! } : null;
}

const ANSWER = 'Antwort an den Agenten:\n';
export const agentAnswer = (text: string) => ANSWER + text.trim();
export function readAgentAnswer(body: string): { text: string; card: NamedCard } | null {
  if (!body.startsWith(ANSWER)) return null;
  const { text, cards } = readCards(body.slice(ANSWER.length));
  return cards.length === 1 && text.trim() ? { text: text.trim(), card: cards[0]! } : null;
}

type Message = { id: string; authorId: string; authorName: string; body: string; protectedBody?: string; createdAt: string };
export interface CardVoice {
  /** What the agent said last about this card. */
  post: AgentPost & { id: string; by: string; byId: string; at: string };
  /** The first answer after a question. */
  answer?: { id: string; text: string; by: string; byId: string };
}
/** The last word of an agent on every card of a conversation, oldest message first. The key is the short number in the message. */
export function agentVoices(messages: readonly Message[]): Map<string, CardVoice> {
  const voices = new Map<string, CardVoice>();
  for (const message of messages) {
    const body = message.protectedBody ?? message.body, said = readAgentPost(body);
    if (said) { voices.set(said.card.id, { post: { ...said, id: message.id, by: message.authorName, byId: message.authorId, at: message.createdAt } }); continue; }
    const answer = readAgentAnswer(body), asked = answer && voices.get(answer.card.id);
    if (answer && asked?.post.kind === 'question') asked.answer ??= { id: message.id, text: answer.text, by: message.authorName, byId: message.authorId };
  }
  return voices;
}
