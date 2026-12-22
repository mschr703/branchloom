import { useUiLanguage } from '../ui-language';

const hints = {
  de: ['Auf eine andere Box ziehen oder zwei Boxen anklicken.', 'Füge zuerst eine Box hinzu.',
    'Ausgewählt', 'Live verbunden', 'Verbindung läuft', 'Verbindung unterbrochen', 'Whiteboard aktualisieren',
    'Stand veraltet', 'Konflikte', 'Ausstehend', 'Alle',
    'Dein Entwurf wird noch gespeichert. Danach kannst du wechseln.', 'Gespeichert. Du kannst jetzt wechseln.',
    'Rückgängig', 'Wiederholen', 'Diese Stelle auf dem Whiteboard wurde inzwischen geändert. Es wurde nichts zurückgenommen.'],
  en: ['Drag to another box or click two boxes.', 'Add a box first.',
    'Selected', 'Connected', 'Connecting', 'Disconnected', 'Refresh whiteboard',
    'Showing an older state', 'Conflicts', 'Waiting to send', 'All',
    'Your draft is still being saved. You can leave right after.', 'Saved. You can leave now.',
    'Undo', 'Redo', 'This part of the whiteboard has changed since. Nothing was undone.'],
  fr: ['Glissez vers un autre bloc ou cliquez sur deux blocs.', 'Ajoutez d’abord un bloc.',
    'Sélection', 'Connecté', 'Connexion en cours', 'Déconnecté', 'Actualiser le tableau',
    'Version ancienne affichée', 'Conflits', 'En attente d’envoi', 'Tout',
    'Votre brouillon est en cours d’enregistrement. Vous pourrez quitter ensuite.', 'Enregistré. Vous pouvez quitter.',
    'Annuler', 'Rétablir', 'Cette partie du tableau a changé entre-temps. Rien n’a été annulé.'],
  'zh-CN': ['拖到另一个内容框，或依次单击两个内容框。', '请先添加内容框。',
    '已选择', '已连接', '正在连接', '连接已断开', '刷新白板',
    '显示的不是最新内容', '冲突', '等待发送', '全选',
    '草稿仍在保存，保存后即可离开。', '已保存，现在可以离开。',
    '撤销', '重做', '白板的这一部分已被更改，未撤销任何内容。'],
  ru: ['Перетащите на другой блок или нажмите на два блока.', 'Сначала добавьте блок.',
    'Выбрано', 'Подключено', 'Подключение', 'Соединение прервано', 'Обновить доску',
    'Показана старая версия', 'Конфликты', 'Ждут отправки', 'Все',
    'Черновик ещё сохраняется. После этого можно перейти.', 'Сохранено. Теперь можно перейти.',
    'Отменить', 'Повторить', 'Эта часть доски уже изменилась. Ничего не отменено.'],
} as const;

export function useWhiteboardHints() {
  const [connect, empty, selected, live, connecting, offline, refresh, stale, conflict, pending, all, leaveWait, leaveReady, undo, redo, stepConflict] = hints[useUiLanguage()];
  return { connect, empty, selected, live, connecting, offline, refresh, stale, conflict, pending, all, leaveWait, leaveReady, undo, redo, stepConflict };
}
