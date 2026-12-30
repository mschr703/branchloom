import { phraseBook } from '../phrase-book';

/** What the private manager chat writes into a question, a card or a note. Saved text stays in the language it was written in. */
export const chatSavedText = phraseBook({
  'Zur Karte „{0}“ (#{1}):': ['About the card “{0}” (#{1}):', 'À propos de la carte « {0} » (#{1}) :', '关于卡片“{0}”（#{1}）：', 'О карточке «{0}» (#{1}):'],
  'Schritte:': ['Steps:', 'Étapes :', '步骤：', 'Шаги:'],
  'Im Gespräch angezeigte Belege:': ['Sources shown in the chat:', 'Sources affichées dans la discussion :', '对话中显示的来源：', 'Источники, показанные в чате:'],
  'Im Gespräch angezeigte Belege (Stand {0}):': ['Sources shown in the chat (as of {0}):', 'Sources affichées dans la discussion (état du {0}) :',
    '对话中显示的来源（截至 {0}）：', 'Источники, показанные в чате (по состоянию на {0}):'],
  'und {0} weitere': ['and {0} more', 'et {0} de plus', '另有 {0} 项', 'и ещё {0}'],
  '{0} {0|Quelle|Quellen}': ['{0} {0|source|sources}', '{0} {0|source|sources}', '{0} 个来源', '{0} {0|источник|источника|источников}'],
  'Diese Quellen belegen den später bearbeiteten Entwurf nicht automatisch.': ['These sources do not automatically support later changes to the draft.',
    'Ces sources ne confirment pas automatiquement les modifications ultérieures du brouillon.', '这些来源不会自动为之后对草稿所做的更改提供依据。',
    'Эти источники не подтверждают автоматически последующие изменения черновика.'],
  'Im Gespräch ohne Projektquelle entstanden.': ['Written in the chat without a source from the project.', 'Rédigé dans la discussion sans source du projet.',
    '在对话中写成，没有项目来源。', 'Написано в чате без источника из проекта.'],
});
