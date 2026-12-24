import { markedForOwner } from '../shared/team-project-discussion';

/** A mention is ordinary text, so older versions show it as well. It names a person of this project or the manager. */
export interface Mentionable { id: string; name: string }
export const MANAGER = { id: 'manager', name: 'Manager' } as const satisfies Mentionable;
export interface MentionPart { text: string; mention?: Mentionable }

const continues = /^(?:[\p{L}\p{N}_]|[-'’][\p{L}\p{N}])/u;
const joined = /[\p{L}\p{N}_@.+-]$/u;
const same = (a: string, b: string) => a.localeCompare(b, undefined, { sensitivity: 'accent' }) === 0;

/** Splits a message at its mentions. The longest name wins, so “@Jo Berg” never marks “Jo”. */
export function mentionParts(text: string, people: readonly Mentionable[]): MentionPart[] {
  const names = [MANAGER, ...people].filter(person => person.name?.trim()).sort((a, b) => b.name.length - a.name.length);
  const parts: MentionPart[] = [];
  let from = 0;
  for (let at = text.indexOf('@'); at >= 0; at = text.indexOf('@', at + 1)) {
    if (joined.test(text.slice(Math.max(0, at - 2), at))) continue;
    const rest = text.slice(at + 1);
    const mention = names.find(({ name }) => same(rest.slice(0, name.length), name) && !continues.test(rest.slice(name.length)));
    if (!mention) continue;
    if (at > from) parts.push({ text: text.slice(from, at) });
    from = at + 1 + mention.name.length;
    parts.push({ text: text.slice(at, from), mention });
    at = from - 1;
  }
  if (from < text.length) parts.push({ text: text.slice(from) });
  return parts;
}

/** Equal names cannot be told apart in a text. Everybody with that name is meant then. */
export const mentions = (text: string, person: Mentionable, people: readonly Mentionable[]) =>
  mentionParts(text, people).some(({ mention }) => mention && mention !== MANAGER && person.name && same(mention.name, person.name));
export const mentionsManager = (text: string) => mentionParts(text, []).some(({ mention }) => mention === MANAGER);

/** The team server recognises a question for the manager only at the start of a message. */
export function forManager(text: string): string {
  const body = text.trim();
  if (markedForOwner(body) || !mentionsManager(body)) return body;
  const parts = mentionParts(body, []);
  const rest = parts[0]!.mention ? body.slice(parts[0]!.text.length).replace(/^\s*[,;:.!?]*\s*/u, '')
    : parts.map(part => part.mention ? part.mention.name : part.text).join('');
  return `@${MANAGER.name} ${rest}`.trim();
}

export interface MentionQuery { /** Position of the @. */ start: number; end: number; text: string }

/** What is being typed after an @ right before the caret. */
export function mentionQuery(text: string, caret: number): MentionQuery | null {
  const start = text.lastIndexOf('@', caret - 1);
  if (start < 0 || joined.test(text.slice(Math.max(0, start - 2), start))) return null;
  const query = text.slice(start + 1, caret);
  return query.length > 60 || /[\r\n]/.test(query) || /^\s/.test(query) ? null : { start, end: caret, text: query };
}

const fold = (value: string) => value.normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase();
/** People whose first or last name begins like the typed text. */
export function mentionMatches<T extends Mentionable>(query: string, people: readonly T[]): T[] {
  const typed = fold(query);
  const rank = ({ name }: T) => fold(name).startsWith(typed) ? 0 : fold(name).split(/\s+/).some((_, i, words) => words.slice(i).join(' ').startsWith(typed)) ? 1 : 2;
  return people.map(person => ({ person, rank: rank(person) })).filter(item => item.rank < 2).sort((a, b) => a.rank - b.rank).map(item => item.person);
}

/** Puts the chosen name in place of the typed text and says where to go on. */
export function insertMention(text: string, query: MentionQuery, person: Mentionable): { text: string; caret: number } {
  const after = text.slice(query.end), name = `@${person.name}${/^\s/.test(after) ? '' : ' '}`;
  return { text: text.slice(0, query.start) + name + after, caret: query.start + name.length + (/^\s/.test(after) ? 1 : 0) };
}

/** An answer of the manager that a person sent to the team. The first line is plain text, so older versions show it too. */
const post = /^Manager \(([^()\r\n]{1,60})\):\n/;
export const managerPost = (agent: string, text: string) =>
  `${MANAGER.name} (${agent.replace(/[()\s]+/g, ' ').trim().slice(0, 60).trim() || MANAGER.name}):\n${text.trim()}`;
/** It names the person who sent it as the author. The line only says that they used the manager. */
export function readManagerPost(body: string): { agent: string; text: string } | null {
  const match = post.exec(body);
  return match && body.slice(match[0].length).trim() ? { agent: match[1]!, text: body.slice(match[0].length) } : null;
}

/** Which agent answered for the team, newest first. */
export const managerPostsNewestFirst = (messages: readonly { authorId: string; body: string; createdAt: string }[]) => messages.flatMap(({ authorId, body, createdAt }) => {
  const post = readManagerPost(body);
  return post ? [{ authorId, agent: post.agent, at: createdAt }] : [];
}).sort((a, b) => b.at.localeCompare(a.at));
