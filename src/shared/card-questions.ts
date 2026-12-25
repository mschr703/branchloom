import type { AnswerLanguage } from './answer-language';
import { fold, searchTerms } from './telling-words';

/** Whoever has to answer more than two questions would rather have written the card. */
export const QUESTION_LIMITS = { questions: 2, text: 200, options: 4, option: 90, answer: 500 } as const;

/** What the manager would like to know. The first suggestion is the one that fits best without an answer. */
export interface AskedQuestion { text: string; options: string[] }
/** The same in a draft, where the card does not exist yet. */
export interface DraftQuestion extends AskedQuestion { answer?: string }
export interface CardQuestion extends DraftQuestion {
  id: string;
  answeredAt?: string;
  /** An agent has already begun without an answer. */
  passed?: true;
}
export interface CardQuestions {
  cardId: string;
  questions: CardQuestion[];
  /** The card says so little that somebody should look at it before an agent begins. Nobody has done so for this text yet. */
  unsure: boolean;
}
/** Names a card of a shared project on the device of a member. Questions and answers stay there. */
export interface QuestionTeam { workspaceId: string; expectedMemberId: string; expectedRevision: number }
export type CardQuestionCall = { projectId: string; cardId: string; team?: QuestionTeam } & (
  | { action: 'read' }
  /** One question to the agent of the manager, or to the one that is about to start where nobody chose a manager. Only for a card that is unsure. */
  | { action: 'ask'; recipientKey?: string; agentId?: string; language?: AnswerLanguage }
  /** From a draft of the manager. It has looked at the card, also when it has no question. */
  | { action: 'keep'; questions: DraftQuestion[] }
  | { action: 'answer'; id: string; answer: string });

/** What still waits for the person. */
export const openQuestions = (questions: readonly CardQuestion[]): CardQuestion[] => questions.filter(item => item.answer === undefined && !item.passed);

const line = (value: unknown, limit: number) => typeof value === 'string' ? value.replaceAll('\0', '').replace(/\s+/gu, ' ').trim().slice(0, limit).replace(/[\ud800-\udbff]$/u, '').trimEnd() : '';

/** Reads questions of an agent, a window or the disk. One without a real choice is left out. */
export function readQuestions(value: unknown, most: number = QUESTION_LIMITS.questions): DraftQuestion[] {
  const seen = new Set<string>();
  return (Array.isArray(value) ? value : []).flatMap((item): DraftQuestion[] => {
    const given = item && typeof item === 'object' ? item as Record<string, unknown> : {};
    const text = line(given.text ?? given.question, QUESTION_LIMITS.text), answer = line(given.answer, QUESTION_LIMITS.answer);
    const options = (Array.isArray(given.options) ? given.options : []).map(option => line(option, QUESTION_LIMITS.option))
      .filter((option, index, all) => option && all.findIndex(other => fold(other) === fold(option)) === index).slice(0, QUESTION_LIMITS.options);
    if (!text || options.length < 2 || seen.has(fold(text))) return [];
    seen.add(fold(text));
    return [{ text, options, ...(answer && { answer }) }];
  }).slice(0, most);
}

/** Words that say that something should happen, but not what. */
const vague = new Set(fold(`andern anlegen anpassen ausbauen bauen beheben besser bessere besserer besseres bug bugs einbauen einrichten erstellen erweitern fehler fertig fertigstellen fixen
  funktion funktionen funktioniert gehen geht gut hinzufugen irgendwas irgendwie konnen korrigieren kummern machen neu neue neuen neuer neues optimieren problem probleme prufen reparieren sache sachen schon schone
  schoner sollte sollten testen todo uberarbeiten update updaten verbessern verbesserung weiter weitermachen
  add adjust better broken build change check create done feature features finish fix fixes function get good implement improve improvements issue issues make new nice nicer problem problems redo refactor
  rework some something stuff thing things test tidy update updates work working works
  ajouter ameliorer bien changer corriger creer faire finir meilleur meilleure mettre mieux modifier nouveau nouvelle probleme refaire revoir tester verifier
  добавить изменить исправить лучше новая новое новые новый обновить ошибка ошибки переделать поправить починить проблема проверить сделать создать улучшить функция
  优化 修复 修改 功能 增加 实现 完善 改进 新增 更新 添加 问题`).split(/\s+/u));
const ENOUGH = 5;

/** Whether a card names less than five things. Only words decide, no model. A quoted text, a number or a file name points at one certain place and counts twice. */
export function saysLittle(...texts: string[]): boolean {
  const text = texts.join('\n'), named = text.match(/[„“”"«»][^„“”"«»\n]{2,60}[„“”"«»]|`[^`\n]+`|https?:\/\/\S+|[\p{L}\p{N}_-]+[./\\][\p{L}\p{N}_-]+|\p{N}+/gu)?.length ?? 0;
  return searchTerms(text).filter(term => !vague.has(term)).length + named * 2 < ENOUGH;
}
