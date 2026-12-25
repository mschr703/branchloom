import type { Combo } from '../shared/shortcuts';
import type { LanguagePreference } from './language';
import { viewName, type View } from './project-views';
import { shortcutArea, shortcutKeys, type ShortcutArea, type ShortcutId, type ShortcutProblem } from './shortcuts';

const line = (de: string, en: string, fr: string, zh: string, ru: string) => ({ de, en, fr, 'zh-CN': zh, ru });

const keyNames: Record<string, Record<LanguagePreference, string>> = {
  Mod: line('Strg', 'Ctrl', 'Ctrl', 'Ctrl', 'Ctrl'),
  Shift: line('Umschalt', 'Shift', 'Maj', 'Shift', 'Shift'),
  Enter: line('Enter', 'Enter', 'Entrée', 'Enter', 'Enter'),
  Space: line('Leertaste', 'Space', 'Espace', '空格', 'Пробел'),
  ArrowUp: line('↑', '↑', '↑', '↑', '↑'), ArrowDown: line('↓', '↓', '↓', '↓', '↓'),
  ArrowLeft: line('←', '←', '←', '←', '←'), ArrowRight: line('→', '→', '→', '→', '→'),
  Home: line('Pos1', 'Home', 'Début', 'Home', 'Home'), End: line('Ende', 'End', 'Fin', 'End', 'End'),
  PageUp: line('Bild ↑', 'Page Up', 'Page préc.', 'Page Up', 'Page Up'), PageDown: line('Bild ↓', 'Page Down', 'Page suiv.', 'Page Down', 'Page Down'),
  Insert: line('Einfg', 'Insert', 'Inser', 'Insert', 'Insert'), Delete: line('Entf', 'Delete', 'Suppr', 'Delete', 'Delete'),
  Plus: line('+', '+', '+', '+', '+'),
  Mouse3: line('Mittlere Maustaste', 'Middle mouse button', 'Bouton central de la souris', '鼠标中键', 'Средняя кнопка мыши'),
  Mouse4: line('Maustaste 4 (Zurück)', 'Mouse button 4 (Back)', 'Bouton 4 de la souris (Précédent)', '鼠标按键 4（后退）', 'Кнопка мыши 4 (Назад)'),
  Mouse5: line('Maustaste 5 (Vor)', 'Mouse button 5 (Forward)', 'Bouton 5 de la souris (Suivant)', '鼠标按键 5（前进）', 'Кнопка мыши 5 (Вперёд)'),
};
const macNames: Record<string, string> = { Mod: '⌘', Alt: '⌥', Shift: '⇧' };
const mac = typeof navigator !== 'undefined' && /^Mac/i.test(navigator.platform);

export const comboParts = (combo: Combo, language: LanguagePreference): string[] =>
  combo.split('+').map(part => mac && macNames[part] || keyNames[part]?.[language] || part);
export const comboLabel = (combo: Combo, language: LanguagePreference) => comboParts(combo, language).join('+');

const open = line('{view} öffnen', 'Open {view}', 'Ouvrir : {view}', '打开{view}', 'Открыть: {view}');
const titles: Record<Exclude<ShortcutId, `open:${string}`>, Record<LanguagePreference, string>> = {
  search: line('Im Projekt suchen', 'Search the project', 'Rechercher dans le projet', '在项目中搜索', 'Поиск по проекту'),
  feedbackPhoto: line('Bild aufnehmen, während eine Feedback-Runde läuft', 'Take a picture while a feedback round is running', 'Prendre une image pendant un tour de retours', '在反馈记录进行时截图', 'Сделать снимок во время сбора отзывов'),
  moveCard: line('Karte in eine andere Spalte verschieben', 'Move card to another column', 'Déplacer la carte vers une autre colonne', '将卡片移到其他列', 'Переместить карточку в другой столбец'),
  send: line('Nachricht senden oder Auswahl bestätigen', 'Send message or confirm selection', 'Envoyer le message ou confirmer la sélection', '发送消息或确认选择', 'Отправить сообщение или подтвердить выбор'),
  dictate: line('Diktieren, solange die Taste gedrückt ist', 'Dictate while the key is held down', 'Dicter tant que la touche est maintenue', '按住按键时听写', 'Диктовать, пока клавиша нажата'),
  linkNote: line('In einer Notiz eine andere Notiz verknüpfen', 'Link another note inside a note', 'Lier une autre note dans une note', '在笔记中链接另一篇笔记', 'Связать заметку с другой заметкой'),
  leaveTerminal: line('Terminal verlassen', 'Leave the terminal', 'Quitter le terminal', '离开终端', 'Выйти из терминала'),
  'wb:selectAll': line('Alle Boxen auswählen', 'Select all boxes', 'Sélectionner tous les blocs', '选择所有方框', 'Выделить все блоки'),
  'wb:fit': line('Alles einpassen', 'Fit everything', 'Tout ajuster à l’écran', '全部适应屏幕', 'Показать всё целиком'),
  'wb:note': line('Notiz hinzufügen', 'Add note', 'Ajouter une note', '添加便签', 'Добавить заметку'),
  'wb:text': line('Text hinzufügen', 'Add text', 'Ajouter un texte', '添加文本', 'Добавить текст'),
  'wb:column': line('Spalte hinzufügen', 'Add column', 'Ajouter une colonne', '添加列', 'Добавить столбец'),
  'wb:list': line('Aufgabenliste hinzufügen', 'Add task list', 'Ajouter une liste de tâches', '添加任务列表', 'Добавить список задач'),
  'wb:line': line('Linie zeichnen', 'Draw line', 'Tracer une ligne', '绘制线条', 'Нарисовать линию'),
  'wb:connect': line('Verbinden', 'Connect', 'Relier', '连接', 'Соединить'),
  'wb:undo': line('Rückgängig', 'Undo', 'Annuler', '撤销', 'Отменить'),
  'wb:redo': line('Wiederholen', 'Redo', 'Rétablir', '重做', 'Повторить'),
  'wb:full': line('Whiteboard im Vollbild', 'Whiteboard in full screen', 'Tableau blanc en plein écran', '白板全屏', 'Холст на весь экран'),
  'wb:help': line('Tasten des Whiteboards zeigen', 'Show whiteboard keys', 'Afficher les touches du tableau blanc', '显示白板快捷键', 'Показать клавиши холста'),
};
export const shortcutTitle = (id: ShortcutId, language: LanguagePreference) => id.startsWith('open:')
  ? open[language].replace('{view}', () => viewName(id.slice(5) as View, language)) : titles[id as keyof typeof titles][language];

/** The list starts with the keys that already do something. Views come without a key. */
export const shortcutGroups = ['app', 'board', 'text', 'terminal', 'views', 'whiteboard'] as const;
export type ShortcutGroup = typeof shortcutGroups[number];
export const shortcutGroup = (id: ShortcutId): ShortcutGroup => id.startsWith('open:') ? 'views' : shortcutArea(id);

const groups: Record<ShortcutArea | 'views', { name: Record<LanguagePreference, string>; hint: Record<LanguagePreference, string> }> = {
  app: { name: line('Überall', 'Everywhere', 'Partout', '所有位置', 'Везде'),
    hint: line('Auch beim Schreiben und in der Webvorschau, aber nicht in einem Terminal.', 'Also while writing and in the web preview, but not inside a terminal.', 'Aussi pendant la saisie et dans l’aperçu web, mais pas dans un terminal.', '输入文字时和网页预览中也有效，但在终端中无效。', 'Также при вводе текста и в просмотре сайта, но не в терминале.') },
  views: { name: line('Ansichten öffnen', 'Open views', 'Ouvrir les vues', '打开视图', 'Открыть разделы'),
    hint: line('Anfangs ohne Taste. Gelten nicht in einem Terminal und nicht in der Webvorschau.', 'Without a key at first. They do not work inside a terminal or the web preview.', 'Sans touche au départ. Inactifs dans un terminal et dans l’aperçu web.', '初始没有按键。在终端和网页预览中无效。', 'Сначала без клавиш. Не действуют в терминале и в просмотре сайта.') },
  board: { name: line('Auf dem Board', 'On the board', 'Sur le tableau', '在看板上', 'На доске'),
    hint: line('Wenn eine Karte ausgewählt ist.', 'When a card has the focus.', 'Quand une carte est sélectionnée.', '选中卡片时有效。', 'Когда выбрана карточка.') },
  text: { name: line('Beim Schreiben', 'While writing', 'Pendant la saisie', '输入文字时', 'При вводе текста'),
    hint: line('Solange eine Eingabehilfe Zeichen zusammensetzt, lösen Kürzel nichts aus.', 'Shortcuts do nothing while an input method is composing characters.', 'Les raccourcis restent inactifs tant qu’une méthode de saisie compose des caractères.', '输入法组字期间，快捷键不会触发。', 'Пока метод ввода составляет символы, сочетания не срабатывают.') },
  terminal: { name: line('Im Terminal', 'In the terminal', 'Dans le terminal', '在终端中', 'В терминале'),
    hint: line('Alle anderen Tasten gehören dem laufenden Programm.', 'Every other key belongs to the running program.', 'Toutes les autres touches reviennent au programme en cours.', '其他按键都交给正在运行的程序。', 'Все остальные клавиши получает запущенная программа.') },
  whiteboard: { name: line('Auf dem Whiteboard', 'On the whiteboard', 'Sur le tableau blanc', '在白板上', 'На холсте'),
    hint: line('Auf der Fläche, aber nicht beim Schreiben. Esc beendet Auswahl und Verbinden und bleibt fest.', 'On the canvas, but not while writing. Esc ends selecting and connecting and stays fixed.', 'Sur la surface, mais pas pendant la saisie. Échap termine la sélection et la liaison et reste fixe.', '在画布上有效，输入文字时无效。Esc 用于结束选择和连接，无法更改。', 'На холсте, но не при вводе текста. Esc завершает выделение и соединение, его изменить нельзя.') },
};
export const groupText = (group: ShortcutGroup, language: LanguagePreference) => ({ name: groups[group].name[language], hint: groups[group].hint[language] });

const strings = {
  title: line('Tastenkürzel', 'Keyboard shortcuts', 'Raccourcis clavier', '键盘快捷键', 'Сочетания клавиш'),
  search: line('Aktion oder Taste suchen', 'Search action or key', 'Rechercher une action ou une touche', '搜索操作或按键', 'Поиск действия или клавиши'),
  none: line('Kein Kürzel passt zu „{query}“.', 'No shortcut matches “{query}”.', 'Aucun raccourci ne correspond à « {query} ».', '没有与“{query}”匹配的快捷键。', 'Нет сочетаний для «{query}».'),
  clear: line('Suche leeren', 'Clear search', 'Effacer la recherche', '清除搜索', 'Очистить поиск'),
  unset: line('Nicht belegt', 'Not set', 'Non défini', '未设置', 'Не задано'),
  fixed: line('Fest', 'Fixed', 'Fixe', '固定', 'Нельзя изменить'),
  change: line('Ändern', 'Change', 'Modifier', '更改', 'Изменить'),
  close: line('Fertig', 'Done', 'Terminé', '完成', 'Готово'),
  first: line('Kürzel', 'Shortcut', 'Raccourci', '快捷键', 'Сочетание'),
  second: line('Alternative', 'Alternative', 'Alternative', '备用快捷键', 'Запасное'),
  record: line('Aufnehmen', 'Record', 'Enregistrer', '录制', 'Записать'),
  recording: line('Tasten drücken', 'Press keys', 'Appuyez sur les touches', '请按键', 'Нажмите клавиши'),
  recordingHold: line('Taste oder Maustaste drücken', 'Press a key or mouse button', 'Appuyez sur une touche ou un bouton de la souris', '请按按键或鼠标按键', 'Нажмите клавишу или кнопку мыши'),
  escape: line('Esc bricht ab.', 'Esc cancels.', 'Échap annule.', '按 Esc 取消。', 'Esc — отмена.'),
  remove: line('Entfernen', 'Remove', 'Supprimer', '移除', 'Удалить'),
  reset: line('Standard wiederherstellen ({keys})', 'Restore default ({keys})', 'Rétablir la valeur par défaut ({keys})', '恢复默认（{keys}）', 'Вернуть по умолчанию ({keys})'),
  resetAll: line('Alle zurücksetzen', 'Reset all', 'Tout réinitialiser', '全部重置', 'Сбросить все'),
  resetDone: line('Alle Kürzel sind wieder wie am Anfang.', 'All shortcuts are back to their defaults.', 'Tous les raccourcis sont revenus à leur valeur par défaut.', '所有快捷键已恢复默认。', 'Все сочетания снова такие, как в начале.'),
  undo: line('Rückgängig', 'Undo', 'Annuler', '撤销', 'Отменить'),
  saved: line('„{title}“ liegt jetzt auf {keys}.', '“{title}” now uses {keys}.', '« {title} » utilise maintenant {keys}.', '“{title}”现在使用 {keys}。', '«{title}»: теперь {keys}.'),
  removed: line('„{title}“ hat jetzt kein Kürzel.', '“{title}” now has no shortcut.', '« {title} » n’a plus de raccourci.', '“{title}”现在没有快捷键。', '«{title}»: сочетание удалено.'),
  free: line('Frei wäre:', 'Available:', 'Disponible :', '可用：', 'Свободно:'),
  taken: line('{keys} ist schon belegt mit „{other}“. Nichts wurde geändert.', '{keys} is already used by “{other}”. Nothing was changed.', '{keys} est déjà utilisé par « {other} ». Rien n’a été modifié.', '{keys} 已用于“{other}”。未作更改。', '{keys} уже занято: «{other}». Ничего не изменено.'),
  reserved: line('{keys} braucht das System oder die Textbearbeitung.', '{keys} is needed by the system or for editing text.', '{keys} est réservé au système ou à l’édition de texte.', '{keys} 由系统或文本编辑使用。', '{keys} нужно системе или для правки текста.'),
  modifier: line('{keys} allein würde beim Schreiben stören. Nimm Strg oder Alt dazu, oder eine F-Taste.', '{keys} alone would get in the way while writing. Add Ctrl or Alt, or use a function key.', '{keys} seul gênerait la saisie. Ajoutez Ctrl ou Alt, ou utilisez une touche de fonction.', '单独使用 {keys} 会影响输入。请加上 Ctrl 或 Alt，或使用功能键。', 'Одна клавиша {keys} мешала бы вводу. Добавьте Ctrl или Alt либо возьмите функциональную клавишу.'),
  navigation: line('{keys} öffnet Karten oder bewegt die Auswahl.', '{keys} opens cards or moves the focus.', '{keys} ouvre les cartes ou déplace la sélection.', '{keys} 用于打开卡片或移动焦点。', '{keys} открывает карточки или перемещает выбор.'),
  canvas: line('{keys} bewegt Boxen oder bedient, was gerade ausgewählt ist.', '{keys} moves boxes or uses what is selected.', '{keys} déplace les blocs ou actionne l’élément sélectionné.', '{keys} 用于移动方框或操作当前选中的内容。', '{keys} перемещает блоки или управляет выбранным элементом.'),
  shell: line('{keys} braucht das Programm im Terminal. Nimm eine F-Taste oder Strg mit Umschalt.', '{keys} is needed by the program in the terminal. Use a function key or Ctrl with Shift.', '{keys} est utilisé par le programme du terminal. Prenez une touche de fonction ou Ctrl avec Maj.', '{keys} 由终端中的程序使用。请使用功能键或 Ctrl 加 Shift。', '{keys} нужно программе в терминале. Возьмите функциональную клавишу или Ctrl с Shift.'),
  required: line('Ohne Kürzel kämst du mit der Tastatur nicht mehr aus dem Terminal.', 'Without a shortcut, the keyboard could not leave the terminal.', 'Sans raccourci, le clavier ne pourrait plus quitter le terminal.', '没有快捷键，就无法用键盘离开终端。', 'Без сочетания с клавиатуры нельзя выйти из терминала.'),
  unusable: line('Diese Taste lässt sich nicht als Kürzel verwenden.', 'This key cannot be used as a shortcut.', 'Cette touche ne peut pas servir de raccourci.', '此按键不能用作快捷键。', 'Эту клавишу нельзя использовать.'),
  ime: line('Eine Eingabehilfe ist aktiv. Schalte zum Aufnehmen kurz auf direkte Eingabe um.', 'An input method is active. Switch to direct input while recording.', 'Une méthode de saisie est active. Passez en saisie directe pour enregistrer.', '输入法处于开启状态。录制时请切换到直接输入。', 'Включён метод ввода. На время записи переключитесь на прямой ввод.'),
};
export type ShortcutText = Record<keyof typeof strings, string>;
export const shortcutText = (language: LanguagePreference) =>
  Object.fromEntries(Object.entries(strings).map(([key, value]) => [key, value[language]])) as ShortcutText;

export const fill = (text: string, values: Record<string, string>) => text.replace(/\{(\w+)\}/g, (all, key: string) => values[key] ?? all);

export function problemText(problem: ShortcutProblem, language: LanguagePreference): string {
  return fill(strings[problem.kind][language], { keys: comboLabel(problem.combo, language),
    other: problem.kind === 'taken' ? shortcutTitle(problem.by, language) : '' });
}

/** Existing hints name Ctrl/⌘ + Enter. After a change they name the key that really works, or stay away. */
export function withShortcut(id: ShortcutId, hint: string, language: LanguagePreference): string {
  const [combo] = shortcutKeys(id);
  if (!combo) return '';
  return combo === 'Mod+Enter' ? hint : hint.replace(/(?:Strg|Ctrl)\/⌘ \+ (?:Enter|Entrée)/, () => comboLabel(combo, language));
}
