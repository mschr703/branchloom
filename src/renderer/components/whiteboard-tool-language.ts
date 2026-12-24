import { useUiLanguage } from '../ui-language';

const hints = {
  de: ['Auf eine andere Box ziehen oder zwei Boxen anklicken.', 'Füge zuerst eine Box hinzu.',
    'Ausgewählt', 'Live verbunden', 'Verbindung läuft', 'Verbindung unterbrochen', 'Whiteboard aktualisieren',
    'Stand veraltet', 'Konflikte', 'Ausstehend',
    'Dein Entwurf wird noch gespeichert. Danach kannst du wechseln.', 'Gespeichert. Du kannst jetzt wechseln.',
    'Rückgängig', 'Wiederholen', 'Diese Stelle auf dem Whiteboard wurde inzwischen geändert. Es wurde nichts zurückgenommen.',
    'Vollbild', 'Vollbild verlassen', 'Nach oben ziehen für Vollbild', 'Nach unten ziehen, um das Vollbild zu verlassen'],
  en: ['Drag to another box or click two boxes.', 'Add a box first.',
    'Selected', 'Connected', 'Connecting', 'Disconnected', 'Refresh whiteboard',
    'Showing an older state', 'Conflicts', 'Waiting to send',
    'Your draft is still being saved. You can leave right after.', 'Saved. You can leave now.',
    'Undo', 'Redo', 'This part of the whiteboard has changed since. Nothing was undone.',
    'Full screen', 'Leave full screen', 'Pull up for full screen', 'Pull down to leave full screen'],
  fr: ['Glissez vers un autre bloc ou cliquez sur deux blocs.', 'Ajoutez d’abord un bloc.',
    'Sélection', 'Connecté', 'Connexion en cours', 'Déconnecté', 'Actualiser le tableau',
    'Version ancienne affichée', 'Conflits', 'En attente d’envoi',
    'Votre brouillon est en cours d’enregistrement. Vous pourrez quitter ensuite.', 'Enregistré. Vous pouvez quitter.',
    'Annuler', 'Rétablir', 'Cette partie du tableau a changé entre-temps. Rien n’a été annulé.',
    'Plein écran', 'Quitter le plein écran', 'Tirer vers le haut pour le plein écran', 'Tirer vers le bas pour quitter le plein écran'],
  'zh-CN': ['拖到另一个内容框，或依次单击两个内容框。', '请先添加内容框。',
    '已选择', '已连接', '正在连接', '连接已断开', '刷新白板',
    '显示的不是最新内容', '冲突', '等待发送',
    '草稿仍在保存，保存后即可离开。', '已保存，现在可以离开。',
    '撤销', '重做', '白板的这一部分已被更改，未撤销任何内容。',
    '全屏', '退出全屏', '向上拉进入全屏', '向下拉退出全屏'],
  ru: ['Перетащите на другой блок или нажмите на два блока.', 'Сначала добавьте блок.',
    'Выбрано', 'Подключено', 'Подключение', 'Соединение прервано', 'Обновить доску',
    'Показана старая версия', 'Конфликты', 'Ждут отправки',
    'Черновик ещё сохраняется. После этого можно перейти.', 'Сохранено. Теперь можно перейти.',
    'Отменить', 'Повторить', 'Эта часть доски уже изменилась. Ничего не отменено.',
    'На весь экран', 'Выйти из полноэкранного режима', 'Потяните вверх, чтобы открыть на весь экран', 'Потяните вниз, чтобы выйти из полноэкранного режима'],
} as const;

export function useWhiteboardHints() {
  const [connect, empty, selected, live, connecting, offline, refresh, stale, conflict, pending, leaveWait, leaveReady, undo, redo, stepConflict, full, leaveFull, pullUp, pullDown] = hints[useUiLanguage()];
  return { connect, empty, selected, live, connecting, offline, refresh, stale, conflict, pending, leaveWait, leaveReady, undo, redo, stepConflict, full, leaveFull, pullUp, pullDown };
}
