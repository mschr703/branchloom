import { nameForPost, readCards, type NamedCard } from './manager-post';
import { proofCount, type ProofPoint } from './run-proof';
import { RUNNING_STANDSTILLS } from './standstill';

/** How a run ended that belongs to a team chat. */
export type RunEndKind = 'done' | 'failed' | 'question';
/** 'stuck': Branchloom noticed at the device of a running agent that it may not get on. 'moves': by now it does. */
export type AgentPostKind = RunEndKind | 'stuck' | 'moves';
const words: Record<AgentPostKind, string> = { done: 'ist fertig', failed: 'hat abgebrochen', question: 'hat eine Frage', stuck: 'kommt vielleicht nicht weiter', moves: 'arbeitet weiter' };
const post = new RegExp(`^Agent \\(([^()\\r\\n]{1,60})\\) (${Object.values(words).join('|')})(?:\\.(?=\\n|$)|:\\n)`);
export const endsRun = (kind: AgentPostKind): kind is RunEndKind => kind !== 'stuck' && kind !== 'moves';
export const RESULT_LENGTH = 300, QUESTION_LENGTH = 600;
/** Said by Branchloom itself and nothing the agent wrote, so everybody in the chat may read it. */
export const RUN_CUT_OFF = 'Branchloom wurde geschlossen, während der Agent gearbeitet hat. Die Karte ist wieder frei.';

/** An ordinary message of the member whose device ran the agent, so older versions show it as plain text. */
export const agentPost = (agent: string, kind: AgentPostKind, text: string) =>
  `Agent (${nameForPost(agent, 'Agent')}) ${words[kind]}${text.trim() ? `:\n${text.trim()}` : '.'}`;

/** What the device of the agent found for the points of the card. The message counts all of them and names the first few, the missing ones first. */
export interface PostProof { shown: number; of: number; points: { state: ProofPoint['state']; text: string; /** What is missing, in the words of the agent. */ words?: string }[] }
const found: Record<ProofPoint['state'], string> = { shown: 'Stelle gefunden', open: 'Offen', unproven: 'Nicht belegt', silent: 'Nicht erwähnt' };
const states = Object.keys(found) as ProofPoint['state'][];
// Earlier chat messages retain the old wording. Only the title and rows together are structured.
const proofHead = /^Fundstellen für (\d{1,2}) von (\d{1,2})$/, oldProofHead = /^Nachgesehen: (\d{1,2}) von (\d{1,2}) belegt$/;
const readHead = (line: string) => proofHead.exec(line) ?? oldProofHead.exec(line);
const proofRow = /^- (Stelle gefunden|Belegt|Offen|Nicht belegt|Nicht erwähnt): (.+)$/;
const NAMED_POINTS = 4, POINT_LENGTH = 140, WORDS_LENGTH = 100, DIVIDER = ' – ';
const cut = (text: string, most: number) => { const line = text.replace(/\s+/g, ' ').trim(); return line.length > most ? line.slice(0, most - 1).trimEnd() + '…' : line; };

/** Below the words of the agent, as lines that an older version simply shows. */
export function withProof(text: string, points: readonly Pick<ProofPoint, 'state' | 'text' | 'words'>[]): string {
  // Such a line can only come from Branchloom.
  const said = text.split('\n').filter(line => !readHead(line.trim())).join('\n').trim();
  if (!points.length) return said;
  const { shown, of } = proofCount(points), first = [...points].sort((a, b) => Number(a.state === 'shown') - Number(b.state === 'shown')).slice(0, NAMED_POINTS);
  return [...(said ? [said, ''] : []), `Fundstellen für ${shown} von ${of}`,
    ...first.map(point => `- ${found[point.state]}: ${cut(point.text.replaceAll(DIVIDER, ' - '), POINT_LENGTH)}${point.state === 'open' && point.words ? DIVIDER + cut(point.words, WORDS_LENGTH) : ''}`)].join('\n');
}
export function readProof(text: string): { text: string; proof?: PostProof } {
  const lines = text.trim().split('\n'), at = lines.findIndex(line => readHead(line)), rows = lines.slice(at + 1).map(line => proofRow.exec(line));
  if (at < 0 || !rows.length || rows.length > NAMED_POINTS || rows.some(row => !row)) return { text: text.trim() };
  const [, shown, of] = readHead(lines[at]!)!;
  return { text: lines.slice(0, at).join('\n').trim(), proof: { shown: Number(shown), of: Number(of), points: rows.map(row => {
    const state = row![1] === 'Belegt' ? 'shown' : states.find(key => found[key] === row![1])!, [point = '', ...words] = row![2]!.split(DIVIDER);
    return { state, text: point, ...(state === 'open' && words.length && { words: words.join(DIVIDER) }) };
  }) } };
}

/** What shows that a running agent may not get on. `count` is in minutes, for 'repeat' how often in a row. The command and the error stay on the device. */
export interface PostTrouble { kind: typeof RUNNING_STANDSTILLS[number]; count: number }
const troubles: Record<PostTrouble['kind'], (count: number | string) => string> = {
  silent: count => `Seit ${count} Minuten kommt nichts Neues von ihm.`, command: count => `Ein Befehl läuft seit ${count} Minuten.`, repeat: count => `Derselbe Fehler kam ${count}-mal hintereinander.` };
export const troubleText = ({ kind, count }: PostTrouble) => troubles[kind](count);
function readTrouble(text: string): PostTrouble | undefined {
  for (const kind of RUNNING_STANDSTILLS) {
    const count = new RegExp(`^${troubles[kind]('(\\d{1,5})')}$`).exec(text)?.[1];
    if (count) return { kind, count: Number(count) };
  }
}

export interface AgentPost { agent: string; kind: AgentPostKind; text: string; proof?: PostProof; trouble?: PostTrouble; card: NamedCard }
/** Null for everything that does not name exactly one card. */
export function readAgentPost(body: string): AgentPost | null {
  const match = post.exec(body);
  if (!match) return null;
  const { text, cards } = readCards(body.slice(match[0].length));
  if (cards.length !== 1) return null;
  const kind = (Object.keys(words) as AgentPostKind[]).find(key => words[key] === match[2])!, trouble = kind === 'stuck' ? readTrouble(text.trim()) : undefined;
  // Only Branchloom says these two, in its own words.
  if (kind === 'stuck' ? !trouble : kind === 'moves' && text.trim()) return null;
  return { agent: match[1]!, kind, ...(trouble ? { text: '', trouble } : readProof(text)), card: cards[0]! };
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
  post: AgentPost & { kind: RunEndKind; id: string; by: string; byId: string; at: string };
  /** The first answer after a question. */
  answer?: { id: string; text: string; by: string; byId: string };
}
export type TroubleVoice = Pick<AgentPost, 'agent'> & { id: string; trouble: PostTrouble; at: string };
/** The cards whose agent may not get on, as far as the conversation heard last. The key is the short number in the message. */
export function agentTroubles(messages: readonly Message[]): Map<string, TroubleVoice> {
  const found = new Map<string, TroubleVoice>();
  for (const message of messages) {
    const said = readAgentPost(message.protectedBody ?? message.body);
    if (said?.trouble) found.set(said.card.id, { agent: said.agent, id: message.id, trouble: said.trouble, at: message.createdAt });
    else if (said) found.delete(said.card.id);
  }
  return found;
}
/** The last word of an agent at the end of its run on every card of a conversation, oldest message first. The key is the short number in the message. */
export function agentVoices(messages: readonly Message[]): Map<string, CardVoice> {
  const voices = new Map<string, CardVoice>();
  for (const message of messages) {
    const body = message.protectedBody ?? message.body, said = readAgentPost(body);
    if (said && !endsRun(said.kind)) continue;
    if (said) { voices.set(said.card.id, { post: { ...said, kind: said.kind as RunEndKind, id: message.id, by: message.authorName, byId: message.authorId, at: message.createdAt } }); continue; }
    const answer = readAgentAnswer(body), asked = answer && voices.get(answer.card.id);
    if (answer && asked?.post.kind === 'question') asked.answer ??= { id: message.id, text: answer.text, by: message.authorName, byId: message.authorId };
  }
  return voices;
}
