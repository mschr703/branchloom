import { useMemo } from 'react';
import { useUiLanguage } from '../ui-language';

const strings = {
  de: ['Vorschlag', 'Vorher', 'Nachher', 'Verschieben', 'Ändern', 'Ergänzen', 'Entfernen', 'Verbindungen',
    'Verschoben', 'Geändert', 'Neu', 'Entfällt', 'Übernehmen', 'Verwerfen', 'Bleibt ein Entwurf und lässt sich in einem Schritt zurücknehmen.',
    'Übernommen. Rückgängig mit Strg+Z.', 'Der Vorschlag enthielt eine Änderung, die hier nicht möglich ist. Deshalb wurde nichts vorbereitet.',
    'Das Whiteboard wurde inzwischen geändert. Es wurde nichts übernommen. Stelle die Frage noch einmal.',
    'Verbindungen entfallen', 'Neue Form', 'Auf der Fläche ansehen', 'Auf dem Whiteboard zeigen', 'Wird übernommen…', 'Ohne Text'],
  en: ['Proposal', 'Before', 'After', 'Move', 'Change', 'Add', 'Remove', 'Connections',
    'Moved', 'Changed', 'New', 'Removed', 'Apply', 'Discard', 'Stays a draft and can be undone in one step.',
    'Applied. Undo with Ctrl+Z.', 'The proposal contained a change that is not possible here, so nothing was prepared.',
    'The whiteboard has changed since. Nothing was applied. Ask again.',
    'Connections removed', 'New shape', 'View on the canvas', 'Show on the whiteboard', 'Applying…', 'No text'],
  fr: ['Proposition', 'Avant', 'Après', 'Déplacer', 'Modifier', 'Ajouter', 'Retirer', 'Liaisons',
    'Déplacé', 'Modifié', 'Nouveau', 'Retiré', 'Appliquer', 'Ignorer', 'Reste un brouillon et s’annule en une seule étape.',
    'Appliqué. Annuler avec Ctrl+Z.', 'La proposition contenait une modification impossible ici. Rien n’a été préparé.',
    'Le tableau a changé entre-temps. Rien n’a été appliqué. Posez de nouveau la question.',
    'Liaisons retirées', 'Nouvelle forme', 'Voir sur la surface', 'Montrer sur le tableau', 'Application…', 'Sans texte'],
  'zh-CN': ['建议', '更改前', '更改后', '移动', '修改', '添加', '移除', '连线',
    '已移动', '已修改', '新增', '将移除', '应用', '放弃', '仍为草稿，可一步撤销。',
    '已应用。按 Ctrl+Z 撤销。', '建议中包含此处无法执行的更改，因此未准备任何内容。',
    '白板已发生变化，未应用任何内容。请重新提问。',
    '将移除的连线', '新形状', '在画布上查看', '在白板上显示', '正在应用…', '无文字'],
  ru: ['Предложение', 'До', 'После', 'Переместить', 'Изменить', 'Добавить', 'Удалить', 'Связи',
    'Перемещено', 'Изменено', 'Новое', 'Удаляется', 'Применить', 'Отклонить', 'Останется черновиком, отменяется одним шагом.',
    'Применено. Отменить: Ctrl+Z.', 'В предложении было изменение, которое здесь невозможно. Ничего не подготовлено.',
    'Доска уже изменилась. Ничего не применено. Задайте вопрос ещё раз.',
    'Удаляемые связи', 'Новая форма', 'Посмотреть на доске', 'Показать на доске', 'Применяется…', 'Без текста'],
} as const;

function named([title, before, after, move, edit, add, remove, line, moved, edited, added, removed, apply, discard, draft, applied, refused, conflict,
  lines, shape, reveal, show, applying, empty]: (typeof strings)[keyof typeof strings]) {
  return { title, before, after, groups: { move, edit, add, remove, line }, marks: { move: moved, edit: edited, add: added, remove: removed },
    apply, discard, draft, applied, refused, conflict, lines, shape, reveal, show, applying, empty };
}

export function useProposalText() {
  const language = useUiLanguage();
  return useMemo(() => named(strings[language]), [language]);
}
