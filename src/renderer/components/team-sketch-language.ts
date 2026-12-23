import { phraseBook } from '../phrase-book';

/** A drawing from a conversation that people compare on the shared whiteboard. */
export const teamSketchText = phraseBook({
  'Skizze: {0}': ['Sketch: {0}', 'Esquisse : {0}', '草图：{0}', 'Эскиз: {0}'],
  'Skizze ansehen': ['View sketch', 'Voir l’esquisse', '查看草图', 'Посмотреть эскиз'],
  'Auf dem Team-Whiteboard ansehen': ['View on the team whiteboard', 'Voir sur le tableau blanc d’équipe', '在团队白板上查看', 'Посмотреть на холсте команды'],
  'Auf dem Team-Whiteboard siehst du sie als Vorschau. Erst wenn du sie dort übernimmst, sehen alle im Projekt die Boxen.': [
    'The team whiteboard shows it as a preview. Everyone in the project sees the boxes only once you apply it there.',
    'Le tableau blanc d’équipe l’affiche en aperçu. Tout le projet ne voit les blocs qu’une fois l’esquisse appliquée.',
    '团队白板会以预览方式显示草图。只有在那里应用后，项目中的所有人才能看到这些文本框。',
    'На холсте команды эскиз показан для просмотра. Все в проекте увидят блоки, только когда вы его там примените.'],
  'Die Boxen können Text aus Kartenbeschreibungen enthalten.': ['The boxes may contain text from card descriptions.', 'Les blocs peuvent contenir du texte issu des descriptions de cartes.',
    '这些文本框可能包含卡片描述中的文字。', 'В блоках может быть текст из описаний карточек.'],
  'Zum Übernehmen fehlt dir das Recht, Entwürfe zu bearbeiten.': ['You need the right to edit drafts to apply it.', 'Il faut le droit de modifier les brouillons pour l’appliquer.',
    '你没有编辑草稿的权限，无法应用。', 'Чтобы применить эскиз, нужно право изменять черновики.'],
});
