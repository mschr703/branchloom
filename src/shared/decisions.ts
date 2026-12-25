import type { AnswerLanguage } from './answer-language';
import { mentions, plain, searchTerms } from './telling-words';

/** A kept decision is an ordinary note with this label, so it also stands in Memory. */
const decisionLabels: Record<AnswerLanguage, string> = { de: 'entscheidung', en: 'decision', fr: 'décision', 'zh-CN': '决定', ru: 'решение' };
/** A newer one took its place. The note stays and says so itself, also after an export. */
const replacedLabels: Record<AnswerLanguage, string> = { de: 'ersetzte entscheidung', en: 'replaced decision', fr: 'décision remplacée', 'zh-CN': '已被取代的决定', ru: 'заменённое решение' };
const languages = Object.keys(decisionLabels) as AnswerLanguage[];
const same = (tag: string) => tag.trim().toLowerCase();
const languageOf = (tags: readonly string[], labels: Record<AnswerLanguage, string>) => languages.find(language => tags.some(tag => same(tag) === labels[language]));

export const decisionLabel = (language: AnswerLanguage) => decisionLabels[language];
export const isReplaced = (tags: readonly string[]) => languageOf(tags, replacedLabels) !== undefined;
export const isDecision = (tags: readonly string[]) => !isReplaced(tags) && languageOf(tags, decisionLabels) !== undefined;
const swapped = (tags: readonly string[], from: Record<AnswerLanguage, string>, to: Record<AnswerLanguage, string>) => {
  const language = languageOf(tags, from);
  return language ? [...new Set(tags.map(tag => same(tag) === from[language] ? to[language] : tag))] : [...tags];
};
export const replacedTags = (tags: readonly string[]) => swapped(tags, decisionLabels, replacedLabels);
export const restoredTags = (tags: readonly string[]) => swapped(tags, replacedLabels, decisionLabels);
/** What else a person wrote on the note. */
export const otherTags = (tags: readonly string[]) => tags.filter(tag => !languages.some(language => [decisionLabels[language], replacedLabels[language]].includes(same(tag))));

export const DECISION_TEXT = 200, DECISION_REASON = 2_000;
/** For one answer of the manager. */
export const DECISIONS_FOUND = 2;

export interface NamedDecision { id: string; what: string }
export interface DecisionCard { id: string; title: string }
/** Something the person of this device decided in this project. */
export interface ProjectDecision extends NamedDecision {
  /** `answer`: what the person told an agent that had asked. It stays with its question and is no note. */
  kind: 'note' | 'answer';
  why: string;
  question?: string;
  /** The words of the person in the chat with the manager. */
  words?: string;
  at: string;
  /** The cards it was made for. Others are found by their words. */
  cards: DecisionCard[];
  /** `by` is missing once the newer one was deleted. */
  replaced?: { at: string | null; by: NamedDecision | null };
}

/** Read out of what the person wrote to the manager. It counts for no agent until they keep it. */
export interface DecisionDraft extends NamedDecision {
  projectId: string;
  why: string;
  words: string;
  replaces: NamedDecision[];
  cards: DecisionCard[];
  at: string;
}

/** What the manager read out of a message. The IDs are those of saved decisions and cards. */
export interface FoundDecision { decision: string; reason: string; words: string; replaces: string[]; cards: string[] }

/** Newest first. */
export interface ProjectDecisions { current: ProjectDecision[]; replaced: ProjectDecision[]; drafts: DecisionDraft[] }

export interface KeepDecision { projectId: string; what: string; why: string; replaces: string[]; language: AnswerLanguage }
export type DecideDecisionDraft = { projectId: string; id: string } & ({ keep: true; what?: string; language: AnswerLanguage } | { keep: false });

/** Words that stand in many decisions and say nothing about their subject. */
const weak = new Set(`immer nie niemals alles nichts nimmt nehmen bleibt bleiben kommt kommen macht machen steht stehen gilt gelten beim ohne wollen sollte darf duerfen
  always never everything nothing make makes use uses used take takes stay stays only every without must should
  toujours jamais tout rien fait faire reste rester seulement sans doit
  всегда никогда все ничего только без должен`.split(/\s+/));
export const telling = (text: string) => searchTerms(text).filter(term => !weak.has(term));

/** Decisions on the same subject, which the one a person is writing may replace. At most two, the closest first. */
export function decisionsLike<T extends { what: string; question?: string }>(text: string, current: readonly T[]): T[] {
  const terms = telling(text);
  return current.map(item => { const known = plain(`${item.question ?? ''} ${item.what}`); return { item, hits: terms.filter(term => mentions(known, term)).length }; })
    .filter(({ hits }) => hits > 0 && hits * 2 >= terms.length).sort((a, b) => b.hits - a.hits).slice(0, 2).map(({ item }) => item);
}
