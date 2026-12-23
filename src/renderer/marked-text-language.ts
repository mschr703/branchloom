import { boardLabels } from './board-language';
import type { LanguagePreference } from './language';
import { phraseBook } from './phrase-book';

/** Words the main process puts into titles and excerpts. The stored text stays, because code compares it. */
export const markedPhrases = phraseBook({
  '[Vertraulicher Titel ausgeblendet]': ['[Sensitive title hidden]', '[Titre confidentiel masqué]', '[机密标题已隐藏]', '[Конфиденциальный заголовок скрыт]'],
  '[Vertraulicher Plantext ausgeblendet]': ['[Sensitive planning text hidden]', '[Texte de plan confidentiel masqué]', '[机密计划内容已隐藏]', '[Конфиденциальный текст плана скрыт]'],
  'Priorität: {0}': ['Priority: {0}', 'Priorité : {0}', '优先级：{0}', 'Приоритет: {0}'],
  'Priorität: {0} Labels: {1}': ['Priority: {0} Labels: {1}', 'Priorité : {0} Étiquettes : {1}', '优先级：{0} 标签：{1}', 'Приоритет: {0} Метки: {1}'],
});

const hidden = new Map([
  ['[Sensitive title hidden]', '[Vertraulicher Titel ausgeblendet]'],
  ['[Sensitive planning text hidden]', '[Vertraulicher Plantext ausgeblendet]'],
] as const);

/** A title or plan text of the team. If it was protected, this says so in the language of the reader. */
export function shownText(language: LanguagePreference, text: string): string {
  const key = hidden.get(text as '[Sensitive title hidden]');
  return key ? markedPhrases.text(language, key) : text;
}

/** The index appends priority and labels in German to the description of a card. What people wrote stays as it is. */
export function shownExcerpt(language: LanguagePreference, hit: { kind: string; snippet: string }): string {
  const found = hit.kind === 'task' ? /(?<=^| )Priorität: (low|medium|high|urgent)(?: Labels: (.+))?$/.exec(hit.snippet) : null;
  if (!found) return hit.snippet;
  const priority = boardLabels(language)(found[1] as 'low' | 'medium' | 'high' | 'urgent');
  return hit.snippet.slice(0, found.index) + (found[2] ? markedPhrases.text(language, 'Priorität: {0} Labels: {1}', priority, found[2])
    : markedPhrases.text(language, 'Priorität: {0}', priority));
}
