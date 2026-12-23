import { useMemo } from 'react';
import type { whiteboardInside } from '../../shared/whiteboard-levels';
import { fill } from '../shortcut-language';
import { useUiLanguage } from '../ui-language';

const strings = {
  de: ['Unterboard', 'Öffnen', 'Öffnen: {name}', 'Zurück zu {name}', 'Pfad im Whiteboard', 'Weitere Ebenen', '{name} geöffnet',
    'Leer', '1 Element', '{n} Elemente', '{name} ist noch leer.', 'Hier ist Platz für die Einzelheiten. Oben links kommst du zurück zur vorherigen Stelle.',
    'Unterboard „{name}“ entfernen?', 'Es ist leer.', 'Darin liegen: {list}.', 'Rückgängig holt alles zurück.',
    'Boxen', 'Unterboards', 'Bereiche', 'Verbindungen', 'Linien',
    'Ein eigenes Whiteboard in dieser Box. Ein Doppelklick auf die Box öffnet es ebenfalls.'],
  en: ['Sub-board', 'Open', 'Open: {name}', 'Back to {name}', 'Whiteboard path', 'More levels', '{name} opened',
    'Empty', '1 element', '{n} elements', '{name} is still empty.', 'There is room for the details here. The arrow at the top left takes you back to where you were.',
    'Remove the sub-board “{name}”?', 'It is empty.', 'It contains: {list}.', 'Undo brings everything back.',
    'Boxes', 'Sub-boards', 'Areas', 'Connections', 'Lines',
    'A whiteboard of its own inside this box. A double click on the box opens it too.'],
  fr: ['Sous-tableau', 'Ouvrir', 'Ouvrir : {name}', 'Retour à {name}', 'Chemin dans le tableau', 'Autres niveaux', '{name} ouvert',
    'Vide', '1 élément', '{n} éléments', '{name} est encore vide.', 'Il y a ici de la place pour les détails. La flèche en haut à gauche vous ramène où vous étiez.',
    'Retirer le sous-tableau « {name} » ?', 'Il est vide.', 'Il contient : {list}.', 'Annuler rétablit tout.',
    'Blocs', 'Sous-tableaux', 'Zones', 'Liaisons', 'Lignes',
    'Un tableau à part dans ce bloc. Un double-clic sur le bloc l’ouvre aussi.'],
  'zh-CN': ['子白板', '打开', '打开：{name}', '返回{name}', '白板路径', '更多层级', '已打开{name}',
    '空', '1 个元素', '{n} 个元素', '{name}还是空的。', '这里可以放置细节。点击左上角的箭头可返回之前的位置。',
    '移除子白板“{name}”？', '其中没有内容。', '其中包含：{list}。', '撤销可恢复全部内容。',
    '内容框', '子白板', '区域', '连线', '线条',
    '此内容框内有一个独立的白板。双击内容框也可打开。'],
  ru: ['Вложенная доска', 'Открыть', 'Открыть: {name}', 'Назад: {name}', 'Путь на доске', 'Другие уровни', 'Открыто: {name}',
    'Пусто', '1 элемент', 'Элементов: {n}', '{name}: пока пусто.', 'Здесь есть место для подробностей. Стрелка вверху слева вернёт вас туда, где вы были.',
    'Удалить вложенную доску «{name}»?', 'Она пуста.', 'Внутри: {list}.', 'Отмена вернёт всё.',
    'Блоки', 'Вложенные доски', 'Области', 'Связи', 'Линии',
    'Отдельная доска внутри этого блока. Двойной щелчок по блоку тоже открывает её.'],
} as const;

type Contents = ReturnType<typeof whiteboardInside>;

export function useWhiteboardLevelText() {
  const language = useUiLanguage();
  return useMemo(() => {
    const [board, open, openNamed, back, path, more, opened, empty, one, many, emptyTitle, emptyText,
      remove, removeEmpty, removeList, removeUndo, boxes, boards, sections, connections, lines, about] = strings[language];
    return { board, open, path, more, emptyText, about,
      openNamed: (name: string) => fill(openNamed, { name }), back: (name: string) => fill(back, { name }),
      opened: (name: string) => fill(opened, { name }), emptyTitle: (name: string) => fill(emptyTitle, { name }),
      count: ({ direct }: Contents) => !direct ? empty : direct === 1 ? one : fill(many, { n: String(direct) }),
      removal: (name: string, inside: Contents) => {
        const list = ([[boxes, inside.boxes], [boards, inside.boards], [sections, inside.sections], [connections, inside.connections], [lines, inside.lines]] as const)
          .filter(([, n]) => n > 0).map(([label, n]) => label + ' ' + n).join(' · ');
        return [fill(remove, { name }), list ? fill(removeList, { list }) : removeEmpty, removeUndo].join(' ');
      } };
  }, [language]);
}
