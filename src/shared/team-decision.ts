import type { NamedDecision } from './decisions';
import { readCards, withCards, type NamedCard } from './manager-post';

/** What a decision of the team says. `said`: who had written it in the chat before somebody else kept it. */
export interface DecisionWords { what: string; why: string; said?: { by: string; words: string }; cards: NamedCard[] }
export type DecisionPost = ({ kind: 'decided'; replaces: NamedDecision[] } & DecisionWords) | { kind: 'withdrawn'; old: NamedDecision };

export const DECISION_STARTS = ['Entschieden: ', 'Gilt nicht mehr ('] as const;
const DECIDED = DECISION_STARTS[0], WITHDRAWN = /^Gilt nicht mehr \(([0-9a-f]{8})\): (\S.*)$/u;
const REASON = 'Grund: ', INSTEAD = /^Statt \(([0-9a-f]{8})\): (\S.*)$/u, SAID = /^Im Chat von (.{1,80}?): „(.+)“$/u;
/** A message has room for 2,000 characters, and the cards have to fit as well. */
export const TEAM_DECISION_REASON = 400;
const WORDS = 200, OLD = 120;
/** The one that says the same already may be among them. */
const REPLACES = 3;
const line = (text: string, most: number) => { const flat = text.replace(/\s+/gu, ' ').trim(); return flat.length > most ? flat.slice(0, most - 1).trimEnd() + '…' : flat; };
const old = ({ id, what }: NamedDecision) => `(${id.slice(0, 8)}): ${line(what, OLD)}`;

/** An ordinary message of whoever keeps the decision, so the server vouches for the person and the time, and an older version shows it as plain text. */
export function decisionPost({ what, why, said, replaces, cards }: DecisionWords & { replaces: readonly NamedDecision[] }): string {
  const reason = line(why, TEAM_DECISION_REASON);
  return withCards([DECIDED + line(what, 200), ...(reason ? [REASON + reason] : []), ...(said ? [`Im Chat von ${line(said.by, 80)}: „${line(said.words, WORDS)}“`] : []),
    ...replaces.slice(0, REPLACES).map(item => `Statt ${old(item)}`)].join('\n'), cards);
}
export const withdrawalPost = (item: NamedDecision) => `Gilt nicht mehr ${old(item)}`;

/** Null for everything that is not exactly such a message. */
export function readDecisionPost(body: string): DecisionPost | null {
  const gone = WITHDRAWN.exec(body);
  if (gone) return { kind: 'withdrawn', old: { id: gone[1]!, what: gone[2]! } };
  if (!body.startsWith(DECIDED)) return null;
  const { text, cards } = readCards(body), [head, ...rest] = text.trimEnd().split('\n'), what = head!.slice(DECIDED.length).trim();
  if (!what) return null;
  const why = rest[0]?.startsWith(REASON) ? rest.shift()!.slice(REASON.length).trim() : '', quote = SAID.exec(rest[0] ?? '');
  if (quote) rest.shift();
  const replaces = rest.map(row => INSTEAD.exec(row));
  // Somebody wrote more by hand. Then it is a message like any other.
  if (replaces.length > REPLACES || replaces.some(row => !row)) return null;
  return { kind: 'decided', what, why, ...(quote && { said: { by: quote[1]!, words: quote[2]! } }), replaces: replaces.map(row => ({ id: row![1]!, what: row![2]! })), cards };
}

export interface TeamDecision extends DecisionWords, NamedDecision {
  /** Who keeps it for the team. */ by: string; byId: string; at: string;
  /** `now` is missing when somebody only took it back. */
  replaced?: { by: string; at: string; now?: NamedDecision };
}
/** Newest first. */
export interface TeamDecisionList { current: TeamDecision[]; replaced: TeamDecision[] }
export interface DecisionMessage { id: string; authorId: string; authorName: string; body: string; createdAt: string; decides?: boolean }

/** Everything the messages of a team decided, oldest message first. `counts` says who may decide for the team. */
export function teamDecisions(messages: readonly DecisionMessage[], counts: (message: DecisionMessage) => boolean): TeamDecisionList {
  const all: TeamDecision[] = [];
  for (const message of messages) {
    const post = readDecisionPost(message.body);
    if (!post || !counts(message)) continue;
    const { id, authorName: by, authorId: byId, createdAt: at } = message;
    // Two that begin alike cannot be told apart.
    const holding = ({ id: short }: NamedDecision) => { const found = all.filter(item => item.id.startsWith(short)); return found.length === 1 && !found[0]!.replaced ? found[0] : undefined; };
    if (post.kind === 'withdrawn') { const found = holding(post.old); if (found) found.replaced = { by, at }; continue; }
    const { kind: _, replaces, ...words } = post, olds = replaces.flatMap(item => holding(item) ?? []);
    for (const item of olds) item.replaced = { by, at, now: { id, what: words.what } };
    // It takes the place of the old one, so it also belongs to its cards.
    const cards = [...words.cards, ...olds.flatMap(item => item.cards)];
    all.push({ id, ...words, cards: cards.filter((card, at) => cards.findIndex(other => other.id === card.id) === at), by, byId, at });
  }
  all.reverse();
  const current = all.filter(item => !item.replaced), same = new Set(current.map(item => item.what));
  // One that was decided again is no longer replaced.
  return { current, replaced: all.filter(item => item.replaced && !same.has(item.what)) };
}

/** Read out of the chat by the manager. Only the device of the owner has it, and it counts for nobody until somebody keeps it. */
export interface TeamDecisionDraft extends NamedDecision {
  why: string; words: string; /** Missing when the owner of this device said it. */ author?: string;
  replaces: NamedDecision[]; cards: NamedCard[]; at: string; /** The answer of the manager it stands below. */ answer: string;
}
export interface TeamDecisions extends TeamDecisionList {
  drafts: TeamDecisionDraft[];
  topics?: import('./team-decision-topics').DecisionTopics;
  /** The actual winner, also for a late reply. */
  outcome?: NamedDecision & { by: string };
}
export interface TeamDecisionScope { workspaceId: string; projectId: string; memberId: string }
export type DecideForTeam = TeamDecisionScope & ({ action: 'keep'; what: string; why: string; replaces: string[] } | { action: 'withdraw' | 'restore'; id: string }
  | { action: 'topic'; change: import('./team-decision-topics').DecisionTopicChange }
  | ({ action: 'draft'; id: string } & ({ keep: true; what?: string } | { keep: false })));
