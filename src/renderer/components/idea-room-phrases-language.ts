import type { LanguagePreference } from '../language';
import { phraseBook } from '../phrase-book';

export const ideaRoomPhrases = phraseBook({
  'Die Notiz gehört nicht zum aktuellen Projekt.': ['This note does not belong to the current project.', 'Cette note n’appartient pas au projet actuel.', '此笔记不属于当前项目。', 'Эта заметка не относится к текущему проекту.'],
  'Für Teamprojekte musst du die Vorschau fürs Team prüfen. Öffne das Projekt erneut.': ['Team projects need the team preview first. Open the project again.', 'Les projets d’équipe demandent d’abord l’aperçu pour l’équipe. Rouvrez le projet.', '团队项目需要先检查团队预览。请重新打开项目。', 'Для командных проектов сначала нужен предпросмотр для команды. Откройте проект ещё раз.'],
  'Das Projekt wurde gewechselt. Die Notiz wurde nicht platziert.': ['The project was switched. The note was not placed.', 'Le projet a changé. La note n’a pas été placée.', '项目已切换。笔记未放置。', 'Проект сменился. Заметка не размещена.'],
  'Die Notiz braucht einen Titel, bevor sie auf das Whiteboard kommt.': ['The note needs a title before it can go on the whiteboard.', 'La note a besoin d’un titre avant d’aller sur le tableau blanc.', '笔记需要标题才能放到白板上。', 'Чтобы поместить заметку на доску, дайте ей название.'],
  'Am Anfang der Spalte': ['At the start of the column', 'En début de colonne', '列开头', 'В начале столбца'],
  'Am Ende der Spalte': ['At the end of the column', 'En fin de colonne', '列末尾', 'В конце столбца'],
  'Nach „{0}“': ['After “{0}”', 'Après « {0} »', '在“{0}”之后', 'После «{0}»'],
});

/** Where a new card goes. The core names the place in German, and the title in it stays as it is. */
export const ideaPlacement = (language: LanguagePreference, label: string): string =>
  ideaRoomPhrases.retell(language, 'Nach „{0}“', label) ?? ideaRoomPhrases.message(language, label);
