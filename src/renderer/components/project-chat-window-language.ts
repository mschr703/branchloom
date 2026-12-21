import type { LanguagePreference } from '../language';

function line(de: string, en: string, fr: string, zh: string, ru: string) {
  return { de, en, fr, 'zh-CN': zh, ru };
}

const labels = {
  dock: line('Chat rechts andocken', 'Dock chat on the right', 'Ancrer la discussion à droite', '将聊天固定在右侧', 'Закрепить чат справа'),
  float: line('Chat als Fenster öffnen', 'Open chat in a floating window', 'Ouvrir la discussion en fenêtre flottante',
    '在浮动窗口中打开聊天', 'Открыть чат в плавающем окне'),
  pull: line('Zum Abdocken nach links ziehen', 'Drag left to undock', 'Faire glisser vers la gauche pour détacher',
    '向左拖动以取消停靠', 'Потяните влево, чтобы открепить'),
  width: line('Breite der Chatspalte', 'Chat panel width', 'Largeur de la discussion', '聊天栏宽度', 'Ширина панели чата'),
  widthKeys: line('Mit Pfeil links verbreitern, mit Pfeil rechts verkleinern. Pos1 setzt die Breite zurück.',
    'Use Left to widen and Right to narrow. Home resets the width.',
    'Flèche gauche pour élargir, droite pour réduire. Début rétablit la largeur initiale.',
    '按左方向键加宽，按右方向键缩窄，按 Home 键恢复默认宽度。', 'Стрелка влево расширяет панель, вправо сужает. Home сбрасывает ширину.'),
  maximize: line('Chat maximieren', 'Maximize chat', 'Agrandir la discussion', '最大化聊天窗口', 'Развернуть чат'),
  restore: line('Fenster wiederherstellen', 'Restore window', 'Restaurer la fenêtre', '还原窗口', 'Восстановить окно'),
  move: line('Fenster verschieben', 'Move window', 'Déplacer la fenêtre', '移动窗口', 'Переместить окно'),
  resize: line('Fenstergröße ändern', 'Resize window', 'Redimensionner la fenêtre', '调整窗口大小', 'Изменить размер окна'),
  moveKeys: line('Mit Pfeiltasten verschieben. Pos1 zentriert das Fenster.', 'Use arrow keys to move. Home centers the window.',
    'Déplacez avec les flèches. Début recentre la fenêtre.', '按方向键移动，按 Home 键居中。',
    'Стрелки перемещают окно. Home возвращает его в центр.'),
  resizeKeys: line('Mit Pfeiltasten vergrößern oder verkleinern. Pos1 setzt Größe und Position zurück.',
    'Use arrow keys to resize. Home resets size and position.',
    'Réglez la taille avec les flèches. Début rétablit la taille et la position initiales.', '按方向键调整大小，按 Home 键恢复默认大小和位置。',
    'Меняйте размер стрелками. Home возвращает исходный размер и положение.'),
};

export const chatWindowText = (language: LanguagePreference) => (key: keyof typeof labels) => labels[key][language];
