import { useMemo } from 'react';
import type { whiteboardInside } from '../../shared/whiteboard-levels';
import { viewName } from '../project-views';
import { fill } from '../shortcut-language';
import { useUiLanguage } from '../ui-language';

const strings = {
  de: ['Whiteboard', 'Öffnen', 'Öffnen: {name}', 'Zurück zu {name}', 'Pfad im Whiteboard', 'Weitere Ebenen', '{name} geöffnet',
    'Leer', '1 Element', '{n} Elemente', '{name} ist noch leer.', 'Hier ist Platz für die Einzelheiten. Oben links kommst du zurück zur vorherigen Stelle.',
    'Whiteboard „{name}“ entfernen?', 'Es ist leer.', 'Darin liegen: {list}.', 'Rückgängig holt alles zurück.',
    'Boxen', 'Whiteboards', 'Bereiche', 'Verbindungen', 'Linien',
    'Ein Whiteboard im Whiteboard. Ein Doppelklick auf die Box öffnet es.',
    'Verschieben', 'Auf eine andere Ebene verschieben', 'Wohin?', 'Neues Whiteboard', 'Name', 'Eine Ebene höher: {name}', 'Kommt mit: {list}', 'Verbindungen, die sich ändern', 'danach {line}', 'entfällt',
    'Bestätigte Startreihenfolgen und Verbindungen mit eigener Karte bleiben auf einer Ebene: {list}. Markiere beide Boxen oder löse zuerst die Verbindung.', 'So tief lassen sich Whiteboards nicht verschachteln.', 'Abbrechen',
    'Das gilt für alle im Projekt.', 'Darin liegen freigegebene oder verknüpfte Boxen, lokale Anhänge oder Bereiche, die du nur lesen kannst. Deshalb lässt es sich hier nicht löschen.', 'Dieses Whiteboard ist nicht mehr verfügbar. Dein Entwurf ist noch hier.', 'Auf dieser Ebene behalten', 'Der Inhalt dieses Whiteboards hat sich geändert. Sieh ihn dir an und lösche es danach erneut.',
    'Dabei würde sich etwas verschieben, das für dich geschützt ist: freigegebene Boxen und Verbindungen oder lokale Anhänge.', 'Das Whiteboard hat sich inzwischen geändert. Prüfe die Vorschau und verschiebe dann noch einmal.', 'Diese Box liegt jetzt in „{name}“.', 'Whiteboard hinzufügen'],
  en: ['Whiteboard', 'Open', 'Open: {name}', 'Back to {name}', 'Whiteboard path', 'More levels', '{name} opened',
    'Empty', '1 element', '{n} elements', '{name} is still empty.', 'There is room for the details here. The arrow at the top left takes you back to where you were.',
    'Remove the whiteboard “{name}”?', 'It is empty.', 'It contains: {list}.', 'Undo brings everything back.',
    'Boxes', 'Whiteboards', 'Areas', 'Connections', 'Lines',
    'A whiteboard inside the whiteboard. A double click on the box opens it.',
    'Move', 'Move to another level', 'Where to?', 'New whiteboard', 'Name', 'One level up: {name}', 'Comes along: {list}', 'Connections that change', 'then {line}', 'is removed',
    'Confirmed start orders and connections with a card of their own stay on one level: {list}. Mark both boxes or remove the connection first.', 'Whiteboards cannot be nested this deep.', 'Cancel',
    'This applies to everyone in the project.', 'It holds approved or linked boxes, local attachments or areas you can only read. That is why it cannot be deleted here.', 'This whiteboard is no longer available. Your draft is still here.', 'Keep it on this level', 'The contents of this whiteboard have changed. Look at them and then delete it again.',
    'This would move something that is protected from you: approved boxes and connections, or local attachments.', 'The whiteboard has changed in the meantime. Check the preview and then move again.', 'This box is now in “{name}”.', 'Add a whiteboard'],
  fr: ['Tableau blanc', 'Ouvrir', 'Ouvrir : {name}', 'Retour à {name}', 'Chemin dans le tableau', 'Autres niveaux', '{name} ouvert',
    'Vide', '1 élément', '{n} éléments', '{name} est encore vide.', 'Il y a ici de la place pour les détails. La flèche en haut à gauche vous ramène où vous étiez.',
    'Retirer le tableau blanc « {name} » ?', 'Il est vide.', 'Il contient : {list}.', 'Annuler rétablit tout.',
    'Blocs', 'Tableaux blancs', 'Zones', 'Liaisons', 'Lignes',
    'Un tableau blanc dans le tableau blanc. Un double-clic sur le bloc l’ouvre.',
    'Déplacer', 'Déplacer vers un autre niveau', 'Où ?', 'Nouveau tableau blanc', 'Nom', 'Un niveau plus haut : {name}', 'Suivent : {list}', 'Liaisons qui changent', 'puis {line}', 'supprimée',
    'Les ordres de départ confirmés et les liaisons ayant leur propre carte restent sur un seul niveau : {list}. Sélectionnez les deux blocs ou retirez d’abord la liaison.', 'Les tableaux blancs ne peuvent pas être imbriqués aussi profondément.', 'Annuler',
    'Cela vaut pour tout le projet.', 'Il contient des blocs validés ou liés, des pièces jointes locales ou des zones en lecture seule. Il ne peut donc pas être supprimé ici.', 'Ce tableau blanc n’est plus disponible. Votre brouillon est toujours là.', 'Le garder à ce niveau', 'Le contenu de ce tableau blanc a changé. Vérifiez-le, puis supprimez-le à nouveau.',
    'Cela déplacerait des éléments protégés pour vous : des blocs et liaisons validés ou des pièces jointes locales.', 'Le tableau a changé entre-temps. Vérifiez l’aperçu, puis déplacez à nouveau.', 'Ce bloc se trouve maintenant dans « {name} ».', 'Ajouter un tableau blanc'],
  'zh-CN': ['白板', '打开', '打开：{name}', '返回{name}', '白板路径', '更多层级', '已打开{name}',
    '空', '1 个元素', '{n} 个元素', '{name}还是空的。', '这里可以放置细节。点击左上角的箭头可返回之前的位置。',
    '移除白板“{name}”？', '其中没有内容。', '其中包含：{list}。', '撤销可恢复全部内容。',
    '内容框', '白板', '区域', '连线', '线条',
    '白板中的白板。双击内容框即可打开。',
    '移动', '移动到其他层级', '移到哪里？', '新建白板', '名称', '上一层：{name}', '一起移动：{list}', '将改变的连线', '之后为 {line}', '将移除',
    '已确认的启动顺序和带有卡片的连线必须留在同一层级：{list}。请同时选中两个内容框，或先移除连线。', '白板不能嵌套这么深。', '取消',
    '此操作对项目中的所有人生效。', '其中有已批准或已关联的内容框、本地附件或你只能查看的区域，因此无法在此删除。', '此白板已不可用。你的草稿仍在这里。', '保留在此层级', '此白板的内容已更改。请先查看，然后再次删除。',
    '这会移动对你受保护的内容：已批准的内容框和连线，或本地附件。', '白板在此期间已更改。请检查预览，然后再次移动。', '此内容框现在位于“{name}”。', '添加白板'],
  ru: ['Холст', 'Открыть', 'Открыть: {name}', 'Назад: {name}', 'Путь на холсте', 'Другие уровни', 'Открыто: {name}',
    'Пусто', '1 элемент', 'Элементов: {n}', '{name}: пока пусто.', 'Здесь есть место для подробностей. Стрелка вверху слева вернёт вас туда, где вы были.',
    'Удалить холст «{name}»?', 'Он пуст.', 'Внутри: {list}.', 'Отмена вернёт всё.',
    'Блоки', 'Холсты', 'Области', 'Связи', 'Линии',
    'Холст внутри холста. Двойной щелчок по блоку открывает его.',
    'Переместить', 'Переместить на другой уровень', 'Куда?', 'Новый холст', 'Название', 'На уровень выше: {name}', 'Вместе с этим: {list}', 'Связи, которые изменятся', 'затем {line}', 'удаляется',
    'Подтверждённый порядок запуска и связи со своей карточкой остаются на одном уровне: {list}. Выделите оба блока или сначала удалите связь.', 'Так глубоко вкладывать холсты нельзя.', 'Отмена',
    'Это касается всех в проекте.', 'Внутри есть утверждённые или связанные блоки, локальные вложения или области только для чтения. Поэтому здесь её нельзя удалить.', 'Этот холст больше недоступен. Ваш черновик всё ещё здесь.', 'Оставить на этом уровне', 'Содержимое этого холста изменилось. Проверьте его и удалите холст ещё раз.',
    'При этом переместится то, что для вас защищено: утверждённые блоки и связи или локальные вложения.', 'Холст тем временем изменился. Проверьте предпросмотр и переместите ещё раз.', 'Этот блок теперь находится здесь: «{name}».', 'Добавить холст'],
} as const;

type Contents = ReturnType<typeof whiteboardInside>;
type Listed = Pick<Contents, 'boxes' | 'boards' | 'sections' | 'connections' | 'lines'>;

export function useWhiteboardLevelText() {
  const language = useUiLanguage();
  return useMemo(() => {
    const [board, open, openNamed, back, path, more, opened, empty, one, many, emptyTitle, emptyText,
      remove, removeEmpty, removeList, removeUndo, boxes, boards, sections, connections, lines, about,
      move, moveTitle, moveWhere, moveNew, moveName, moveUp, moveWith, moveChanged, moveThen, moveGone, moveBlocked, moveDeep, cancel,
      forAll, teamKept, teamGone, teamStay, teamChanged, moveProtected, moveAgain, teamMoved, add] = strings[language];
    const listed = (inside: Listed) => ([[boxes, inside.boxes], [boards, inside.boards], [sections, inside.sections], [connections, inside.connections], [lines, inside.lines]] as const)
      .filter(([, n]) => n > 0).map(([label, n]) => label + ' ' + n).join(' · ');
    return { /** The board of the project, above all others. */ main: viewName('whiteboard', language), board, add, open, path, more, emptyText, about, move, moveTitle, moveWhere, moveNew, moveName, moveChanged, moveGone, moveDeep, cancel, teamKept, teamGone, teamStay, teamChanged, moveProtected, moveAgain,
      teamMoved: (name: string) => fill(teamMoved, { name }),
      moveUp: (name: string) => fill(moveUp, { name }), moveWith: (items: Listed) => fill(moveWith, { list: listed(items) }),
      moveThen: (line: string) => fill(moveThen, { line }), moveBlocked: (list: string) => fill(moveBlocked, { list }),
      openNamed: (name: string) => fill(openNamed, { name }), back: (name: string) => fill(back, { name }),
      opened: (name: string) => fill(opened, { name }), emptyTitle: (name: string) => fill(emptyTitle, { name }),
      count: ({ direct }: Contents) => !direct ? empty : direct === 1 ? one : fill(many, { n: String(direct) }),
      teamRemoval: (inside: Contents) => {
        const list = listed(inside);
        return [list ? fill(removeList, { list }) : removeEmpty, forAll, removeUndo].join(' ');
      },
      removal: (name: string, inside: Contents) => {
        const list = listed(inside);
        return [fill(remove, { name }), list ? fill(removeList, { list }) : removeEmpty, removeUndo].join(' ');
      } };
  }, [language]);
}
