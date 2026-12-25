import { nameForPost, readCards, type NamedCard } from './manager-post';
import { proofCount, type ProofPoint } from './run-proof';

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

/** What the device of the agent found for the points of the card. The message counts all of them and names the first few, the missing ones first. */
export interface PostProof { shown: number; of: number; points: { state: ProofPoint['state']; text: string; /** What is missing, in the words of the agent. */ words?: string }[] }
const found: Record<ProofPoint['state'], string> = { shown: 'Belegt', open: 'Offen', unproven: 'Nicht belegt', silent: 'Nicht erwähnt' };
const states = Object.keys(found) as ProofPoint['state'][];
const proofHead = /^Nachgesehen: (\d{1,2}) von (\d{1,2}) belegt$/, proofRow = /^- (Belegt|Offen|Nicht belegt|Nicht erwähnt): (.+)$/;
const NAMED_POINTS = 4, POINT_LENGTH = 140, WORDS_LENGTH = 100, DIVIDER = ' – ';
const cut = (text: string, most: number) => { const line = text.replace(/\s+/g, ' ').trim(); return line.length > most ? line.slice(0, most - 1).trimEnd() + '…' : line; };

/** Below the words of the agent, as lines that an older version simply shows. */
export function withProof(text: string, points: readonly Pick<ProofPoint, 'state' | 'text' | 'words'>[]): string {
  // Such a line can only come from Branchloom.
  const said = text.split('\n').filter(line => !proofHead.test(line.trim())).join('\n').trim();
  if (!points.length) return said;
  const { shown, of } = proofCount(points), first = [...points].sort((a, b) => Number(a.state === 'shown') - Number(b.state === 'shown')).slice(0, NAMED_POINTS);
  return [...(said ? [said, ''] : []), `Nachgesehen: ${shown} von ${of} belegt`,
    ...first.map(point => `- ${found[point.state]}: ${cut(point.text.replaceAll(DIVIDER, ' - '), POINT_LENGTH)}${point.state === 'open' && point.words ? DIVIDER + cut(point.words, WORDS_LENGTH) : ''}`)].join('\n');
}
export function readProof(text: string): { text: string; proof?: PostProof } {
  const lines = text.trim().split('\n'), at = lines.findIndex(line => proofHead.test(line)), rows = lines.slice(at + 1).map(line => proofRow.exec(line));
  if (at < 0 || !rows.length || rows.length > NAMED_POINTS || rows.some(row => !row)) return { text: text.trim() };
  const [, shown, of] = proofHead.exec(lines[at]!)!;
  return { text: lines.slice(0, at).join('\n').trim(), proof: { shown: Number(shown), of: Number(of), points: rows.map(row => {
    const state = states.find(key => found[key] === row![1])!, [point = '', ...words] = row![2]!.split(DIVIDER);
    return { state, text: point, ...(state === 'open' && words.length && { words: words.join(DIVIDER) }) };
  }) } };
}

export interface AgentPost { agent: string; kind: AgentPostKind; text: string; proof?: PostProof; card: NamedCard }
/** Null for everything that does not name exactly one card. */
export function readAgentPost(body: string): AgentPost | null {
  const match = post.exec(body);
  if (!match) return null;
  const { text, cards } = readCards(body.slice(match[0].length));
  return cards.length === 1 ? { agent: match[1]!, kind: (Object.keys(words) as AgentPostKind[]).find(kind => words[kind] === match[2])!, ...readProof(text), card: cards[0]! } : null;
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
