import type Database from 'better-sqlite3';
import type { TitledSketch } from '../shared/chat-sketch';
import type { ProjectChatFinding } from '../shared/project-chat';
import type { ManagerCardChange } from '../shared/team-card-change';
import type { Card } from '../shared/types';
import { titleRelevance } from './project-card-context';
import { READ_DESCRIPTION, withheldCardDescription } from './team-card-brief';
import { teamMemberHasProjectCapability } from './team-workspace';

const MAX_CARDS = 8;
const MAX_TEXT = 12_000;
const OVERVIEW_TEXT = 320;
const MAX_PIECE = 240;
const MAX_ANSWER = 2_000;
const MAX_PASSAGE = 240;

export interface TeamManagerCardSource { id: string; title: string; column: string; updatedAt: string;
  /** Exact passage of the approved description behind this link. */ quote?: string }
export interface TeamManagerFinding extends ProjectChatFinding {
  /** A change to an existing card that members submit and an admin decides. */ change?: ManagerCardChange;
  /** A drawing. It reaches the whiteboard only when a person saves it there. */ sketch?: TitledSketch;
}
export interface SuppliedDescription { description: string | null;
  descriptionState: 'complete' | 'excerpt' | 'empty' | 'withheld' | 'omitted' }
type SuppliedCard = Omit<TeamManagerCardSource, 'quote'> & Partial<SuppliedDescription> & { nextStep?: string | null };

/** Older versions and readers without the right only ever find this text. */
export const PROTECTED_REPLY_NOTICE =
  'Diese Antwort wurde mit Kartenbeschreibungen erstellt. Sichtbar ist sie nur für Mitglieder, die Beschreibungen öffnen dürfen.';

/** Same right as opening an approved description. An answer made from it never widens that circle. */
export function mayOpenDescriptions(db: Database.Database, memberId: string, projectId: string): boolean {
  return teamMemberHasProjectCapability(db, memberId, projectId, READ_DESCRIPTION);
}

export function visibleReply(row: { body: string; cited_cards_json: string; protected_json: string | null; finding_json?: string | null }, allowed: boolean):
  { body: string; citedCards: TeamManagerCardSource[]; usesDescriptions?: true; restricted?: true } & TeamManagerFinding {
  const open = { body: row.body, citedCards: JSON.parse(row.cited_cards_json) as TeamManagerCardSource[],
    ...JSON.parse(row.finding_json ?? '{}') as TeamManagerFinding };
  if (row.protected_json === null) return open;
  return { ...(allowed ? JSON.parse(row.protected_json) as typeof open : { ...open, restricted: true }), usesDescriptions: true };
}

const fold = (text: string) => text.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/ß/g, 'ss');
const plain = (text: string) => ` ${fold(text).replace(/[^\p{L}\p{N}]+/gu, ' ').trim()} `;
const filler = new Set(plain(`aber alle als auch auf aus bei bitte brauchen braucht das dass dem den der des die diese diesem
  diesen dieser dieses doch ein eine einem einen einer eines für gibt habe haben hat hier ich ihr ins ist jetzt kann karte
  karten kein keine man mehr mit muss nach nicht noch nur oder projekt schon sein sich sie sind soll sollen über und uns unser
  unsere unter viel viele vom von vor war waren warum was welche welchem welchen welcher welches wem wen wenn wer werden wie
  wieviel wir wird wurde wurden zum zur
  about all and any are can card cards does for from has have how its many much need not our project should that the their
  them there these this was were what when where which who why will with would you
  aux avec ces cette combien dans des elle est les leur mais nous par pas pour projet quel quelle quelles quels que qui quoi
  sont sur une vous
  где для или как какая какие какой когда кто мы нам наш она они при проект сколько там что это`).trim().split(' '));

function searchTerms(text: string): string[] {
  const parts = plain(text).match(/\p{Script=Han}+|(?:(?!\p{Script=Han})[\p{L}\p{N}])+/gu) ?? [];
  // Chinese has no spaces between words. Neighbouring pairs find them without a dictionary.
  const words = parts.flatMap(part => /\p{Script=Han}/u.test(part) && part.length > 2
    ? Array.from({ length: part.length - 1 }, (_, at) => part.slice(at, at + 2)) : [part]);
  return [...new Set(words)].filter(word => !filler.has(word) &&
    (word.length > 2 || /^(?:ui|ux|qa|ci|\p{N}{2}|\p{Script=Han}{2})$/u.test(word))).slice(0, 60);
}

/** Inflected words share their beginning. Longer parts also count inside compounds. */
function mentions(text: string, term: string): boolean {
  if (/\p{Script=Han}/u.test(term)) return text.includes(term);
  if (term.length < 4 || /\p{N}/u.test(term)) return text.includes(` ${term} `);
  const stem = term.slice(0, Math.max(4, term.length - 2));
  return text.includes(' ' + stem) || text.includes(term + ' ') || (stem.length > 4 && text.includes(stem));
}

/** Everything the search reads. An idea has the same parts as a card. */
type SearchedText = Pick<Card, 'id' | 'title' | 'description' | 'planningArea' | 'nextStep' | 'archivedAt'>;

/** Ranks active approved texts for one question. Rare words decide, a title counts more than a mention. */
export function descriptionSearch<T extends SearchedText>(cards: readonly T[], question: string, earlier: string) {
  const texts = cards.map(card => ({ card, title: plain(card.title), description: card.archivedAt ? '' : plain(card.description),
    plan: plain(`${card.planningArea ?? ''} ${card.nextStep ?? ''}`) }));
  const asked = searchTerms(question);
  const terms = [...asked, ...searchTerms(earlier).filter(term => !asked.includes(term))].map(term => {
    const seen = texts.filter(text => [text.title, text.plan, text.description].some(value => mentions(value, term))).length;
    // Earlier messages keep a follow-up question on its topic without outweighing the question itself.
    return { term, weight: seen ? Math.log(1 + cards.length / seen) * (asked.includes(term) ? 1 : 0.3) : 0 };
  }).filter(({ weight }) => weight > 0);
  const named = titleRelevance(question);
  const score = (text: typeof texts[number], description = text.description) => (named(text.card.title) === 100 ? 3 : 0) +
    terms.reduce((sum, { term, weight }) => sum + weight * ((mentions(text.title, term) ? 3 : 0) +
      (mentions(text.plan, term) ? 2 : 0) + (mentions(description, term) ? 1 : 0)), 0);

  const select = (topicCardId: string | null) => {
    const ranked = texts.map(text => ({ text, score: score(text) }))
      .sort((a, b) => b.score - a.score || a.text.card.id.localeCompare(b.text.card.id));
    const enough = (ranked[0]?.score ?? 0) / 5;
    const topic = cards.filter(card => card.id === topicCardId);
    // A withheld text must not reveal through the selection which words it contains.
    const matching = ranked.filter(item => item.score > 0 && item.score >= enough && item.text.card.id !== topicCardId &&
      !(item.text.description.trim() && score(item.text, '') <= 0 && withheldCardDescription(item.text.card.description)))
      .map(item => item.text.card);
    const chosen = [...topic, ...matching].slice(0, MAX_CARDS);
    return { chosen, more: topic.length + matching.length - chosen.length };
  };

  /** Short texts stay whole. The rest of the budget goes to the long ones. */
  const describe = (chosen: readonly SearchedText[], limit = MAX_TEXT) => {
    const result = new Map<string, SuppliedDescription>();
    let budget = limit;
    [...chosen].sort((a, b) => a.description.length - b.description.length).forEach((card, index) => {
      const item = suppliedDescription(card, Math.floor(budget / (chosen.length - index)), (text, limit) => excerpt(text, limit, terms));
      budget -= item.description?.length ?? 0;
      result.set(card.id, item);
    });
    return result;
  };
  return { select, describe };
}

/** An overview shows how each described card begins. */
export function openingDescription(card: Card, included: boolean): SuppliedDescription {
  return suppliedDescription(card, included ? OVERVIEW_TEXT : 0, (text, limit) => text.slice(0, limit).trimEnd() + ' …');
}

function suppliedDescription(card: SearchedText, limit: number, shorten: (text: string, limit: number) => string): SuppliedDescription {
  const text = card.description.trim();
  if (card.archivedAt || !limit) return { description: null, descriptionState: 'omitted' };
  if (!text) return { description: null, descriptionState: 'empty' };
  if (withheldCardDescription(card.description)) return { description: null, descriptionState: 'withheld' };
  return text.length <= limit ? { description: text, descriptionState: 'complete' }
    : { description: shorten(text, limit), descriptionState: 'excerpt' };
}

/** Sentences around the asked words, wherever they stand in a long text. */
function excerpt(text: string, limit: number, terms: readonly { term: string; weight: number }[]): string {
  const pieces: { start: number; end: number; score: number; plain: string }[] = [];
  for (let start = 0; start < text.length;) {
    const rest = text.slice(start, start + MAX_PIECE);
    const sentence = /^[^]*?(?:[.!?](?=\s)|[。！？]|\n)\s*/u.exec(rest)?.[0].length;
    const end = start + (sentence || (rest.length === MAX_PIECE && rest.lastIndexOf(' ') + 1) || rest.length);
    const value = plain(text.slice(start, end));
    pieces.push({ start, end, plain: value,
      score: terms.reduce((sum, { term, weight }) => sum + (mentions(value, term) ? weight : 0), 0) });
    start = end;
  }
  const chosen = new Set<number>();
  let left = limit;
  const take = (index: number): boolean => {
    const piece = pieces[index];
    if (!piece || chosen.has(index)) return true;
    if (piece.end - piece.start > left) return false;
    chosen.add(index);
    left -= piece.end - piece.start;
    return true;
  };
  const ranked = pieces.map((_, index) => index).filter(index => pieces[index]!.score > 0)
    .sort((a, b) => pieces[b]!.score - pieces[a]!.score || a - b);
  // Cover every asked word once before a frequent word fills the space.
  for (const { term } of [...terms].sort((a, b) => b.weight - a.weight)) take(ranked.find(index => mentions(pieces[index]!.plain, term)) ?? -1);
  for (const index of [...chosen]) { take(index + 1); take(index - 1); }
  for (const index of ranked) take(index);
  for (let index = 0; index < pieces.length && take(index); index++);
  let result = '';
  let last = 0;
  for (const index of [...chosen].sort((a, b) => a - b)) {
    const { start, end } = pieces[index]!;
    result += (start > last ? '… ' : '') + text.slice(start, end);
    last = end;
  }
  return result.trimEnd() + (last < text.length ? ' …' : '');
}

const token = /\p{Script=Han}|(?<![\p{L}\p{N}])[-−+±]?\p{N}+(?:[.,:/–-]\p{N}+)*(?![\p{L}\p{N}])|[%‰€$£¥°]|(?:(?!\p{Script=Han})[\p{L}\p{M}\p{N}])+/gu;
const tokens = (text: string) => [...text.matchAll(token)].map(match => ({ start: match.index, end: match.index + match[0].length,
  word: fold(match[0]).replace(/[−–]/g, '-') }));

/** The passage as saved in the card, or null. Case, spacing and markup may differ, words and numbers may not. */
function savedPassage(card: SuppliedCard, quote: string): string | null {
  const wanted = tokens(quote).map(item => item.word);
  if (!wanted.length) return null;
  for (const text of [card.description, card.nextStep]) {
    const words = text ? tokens(text) : [];
    const first = words.findIndex((_, index) => wanted.every((word, offset) => words[index + offset]?.word === word));
    if (first < 0) continue;
    const passage = text!.slice(words[first]!.start, words[first + wanted.length - 1]!.end).replace(/\s+/gu, ' ');
    return passage.length <= MAX_PASSAGE ? passage : passage.slice(0, MAX_PASSAGE - 1).trimEnd() + '…';
  }
  return null;
}

/** Two cards can share a title. The quoted passage, not the model’s ID alone, decides which one is linked. */
export function provenCards(cards: readonly SuppliedCard[], citations: readonly { id: string; quote: string }[]): TeamManagerCardSource[] {
  const result = new Map<string, TeamManagerCardSource>();
  for (const { id, quote } of citations) {
    let card = cards.find(item => item.id === id);
    if (!card) throw new Error('Team manager did not cite a supplied planning card.');
    let passage = savedPassage(card, quote);
    // One short word or number may stand anywhere. Only a longer passage can move the link.
    if (!passage && quote.length >= 8 && tokens(quote).length > 1) {
      const others = cards.filter(item => savedPassage(item, quote));
      if (others.length === 1) { card = others[0]!; passage = savedPassage(card, quote); }
    }
    const { title, column, updatedAt } = card;
    if (!result.get(card.id)?.quote) result.set(card.id, { id: card.id, title, column, updatedAt, ...(passage && { quote: passage }) });
  }
  return [...result.values()];
}

/** People read titles. The links keep the exact IDs. */
export function withCardTitles(text: string, cards: readonly { id: string; title: string; column: string }[]): string {
  const replaced = (label: (card: typeof cards[number]) => string) =>
    text.replace(/\b[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\b/giu, id => {
      const card = cards.find(item => item.id === id.toLowerCase());
      return card ? label(card) : id;
    });
  const named = replaced(card => {
    const twins = cards.filter(item => item.title === card.title);
    if (twins.length === 1) return `„${card.title}“`;
    return `„${card.title}“ (${card.column}${twins.filter(item => item.column === card.column).length > 1 ? ', #' + card.id.slice(0, 6) : ''})`;
  });
  return named.length <= MAX_ANSWER ? named : replaced(card => '#' + card.id.slice(0, 6));
}
