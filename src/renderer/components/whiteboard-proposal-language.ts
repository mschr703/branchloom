import { useMemo } from 'react';
import { comboLabel, fill } from '../shortcut-language';
import { useShortcuts } from '../shortcuts';
import { useUiLanguage } from '../ui-language';

const strings = {
  de: ['Vorschlag', 'Vorher', 'Nachher', 'Verschieben', 'Ändern', 'Ergänzen', 'Entfernen', 'Verbindungen',
    'Verschoben', 'Geändert', 'Neu', 'Entfällt', 'Übernehmen', 'Verwerfen', 'Bleibt ein Entwurf und lässt sich in einem Schritt zurücknehmen.',
    'Übernommen.', 'Der Vorschlag enthielt eine Änderung, die hier nicht möglich ist. Deshalb wurde nichts vorbereitet.',
    'Das Whiteboard wurde inzwischen geändert. Es wurde nichts übernommen. Stelle die Frage noch einmal.',
    'Verbindungen entfallen', 'Neue Form', 'Auf der Fläche ansehen', 'Auf dem Whiteboard zeigen', 'Wird übernommen…', 'Ohne Text',
    'Inzwischen geändert', 'Etwas davon wurde inzwischen geändert. Nimm es heraus oder frage noch einmal.',
    'Bleibt ein Entwurf. Nach dem Übernehmen sehen ihn alle im Projekt.', 'Übernommen. Alle im Projekt sehen die Änderung.', 'Rückgängig mit {keys}.',
    'Vorhandene Karte', 'Diese Skizze liegt schon auf dem Whiteboard.',
    'Freie Fläche', 'Platz entfernt', 'Neue Spalte.', 'Neues Whiteboard.', 'Einzeln auswählen'],
  en: ['Proposal', 'Before', 'After', 'Move', 'Change', 'Add', 'Remove', 'Connections',
    'Moved', 'Changed', 'New', 'Removed', 'Apply', 'Discard', 'Stays a draft and can be undone in one step.',
    'Applied.', 'The proposal contained a change that is not possible here, so nothing was prepared.',
    'The whiteboard has changed since. Nothing was applied. Ask again.',
    'Connections removed', 'New shape', 'View on the canvas', 'Show on the whiteboard', 'Applying…', 'No text',
    'Changed since', 'Part of this has changed since. Take it out or ask again.',
    'Stays a draft. Everyone in the project sees it once applied.', 'Applied. Everyone in the project sees the change.', 'Undo with {keys}.',
    'Existing card', 'This sketch is already on the whiteboard.',
    'Open canvas', 'Place removed', 'New column.', 'New whiteboard.', 'Choose individually'],
  fr: ['Proposition', 'Avant', 'Après', 'Déplacer', 'Modifier', 'Ajouter', 'Retirer', 'Liaisons',
    'Déplacé', 'Modifié', 'Nouveau', 'Retiré', 'Appliquer', 'Ignorer', 'Reste un brouillon et s’annule en une seule étape.',
    'Appliqué.', 'La proposition contenait une modification impossible ici. Rien n’a été préparé.',
    'Le tableau a changé entre-temps. Rien n’a été appliqué. Posez de nouveau la question.',
    'Liaisons retirées', 'Nouvelle forme', 'Voir sur la surface', 'Montrer sur le tableau', 'Application…', 'Sans texte',
    'Modifié entre-temps', 'Une partie a changé entre-temps. Retirez-la ou posez de nouveau la question.',
    'Reste un brouillon. Une fois appliqué, tout le projet le voit.', 'Appliqué. Tout le projet voit la modification.', 'Annuler avec {keys}.',
    'Carte existante', 'Cette esquisse est déjà sur le tableau blanc.',
    'Surface libre', 'Place supprimée', 'Nouvelle colonne.', 'Nouveau tableau blanc.', 'Choisir une par une'],
  'zh-CN': ['建议', '更改前', '更改后', '移动', '修改', '添加', '移除', '连线',
    '已移动', '已修改', '新增', '将移除', '应用', '放弃', '仍为草稿，可一步撤销。',
    '已应用。', '建议中包含此处无法执行的更改，因此未准备任何内容。',
    '白板已发生变化，未应用任何内容。请重新提问。',
    '将移除的连线', '新形状', '在画布上查看', '在白板上显示', '正在应用…', '无文字',
    '期间已更改', '其中部分内容已发生变化。请取消该项或重新提问。',
    '仍为草稿。应用后，项目中的所有人都能看到。', '已应用。项目中的所有人都能看到此更改。', '按 {keys} 撤销。',
    '现有卡片', '此草图已在白板上。',
    '空白画布', '位置已移除', '新列。', '新白板。', '逐项选择'],
  ru: ['Предложение', 'До', 'После', 'Переместить', 'Изменить', 'Добавить', 'Удалить', 'Связи',
    'Перемещено', 'Изменено', 'Новое', 'Удаляется', 'Применить', 'Отклонить', 'Останется черновиком, отменяется одним шагом.',
    'Применено.', 'В предложении было изменение, которое здесь невозможно. Ничего не подготовлено.',
    'Доска уже изменилась. Ничего не применено. Задайте вопрос ещё раз.',
    'Удаляемые связи', 'Новая форма', 'Посмотреть на доске', 'Показать на доске', 'Применяется…', 'Без текста',
    'Уже изменено', 'Часть этого уже изменилась. Уберите её или задайте вопрос ещё раз.',
    'Останется черновиком. После применения его увидят все в проекте.', 'Применено. Изменение видят все в проекте.', 'Отменить: {keys}.',
    'Существующая карточка', 'Этот эскиз уже есть на холсте.',
    'Свободное поле', 'Место удалено', 'Новый столбец.', 'Новый холст.', 'Выбрать по отдельности'],
} as const;

function named([title, before, after, move, edit, add, remove, line, moved, edited, added, removed, apply, discard, draft, applied, refused, conflict,
  lines, shape, reveal, show, applying, empty, changed, outdated, teamDraft, teamApplied, teamUndo, card, present, canvas, gone, newColumn, newBoard, pick]: (typeof strings)[keyof typeof strings]) {
  return { title, before, after, groups: { move, edit, add, remove, line }, marks: { move: moved, edit: edited, add: added, remove: removed, card },
    apply, discard, draft, applied, refused, conflict, lines, shape, reveal, show, applying, empty, changed, outdated, teamDraft, teamApplied, teamUndo, present, canvas, gone, newColumn, newBoard, pick };
}

export function useProposalText() {
  const language = useUiLanguage();
  const [undo] = useShortcuts()['wb:undo'];
  return useMemo(() => {
    const text = named(strings[language]);
    // Without a key only the button is left, and it needs no explanation.
    const teamUndo = undo ? fill(text.teamUndo, { keys: comboLabel(undo, language) }) : '';
    return { ...text, teamUndo, applied: text.applied + (teamUndo && language !== 'zh-CN' ? ' ' : '') + teamUndo };
  }, [language, undo]);
}
