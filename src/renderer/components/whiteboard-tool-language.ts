import { useUiLanguage } from '../ui-language';

const hints = {
  de: ['Auf eine andere Box ziehen oder zwei Boxen anklicken.', 'Füge zuerst eine Box hinzu.',
    'Ausgewählt', 'Live verbunden', 'Verbindung läuft', 'Verbindung unterbrochen', 'Whiteboard aktualisieren'],
  en: ['Drag to another box or click two boxes.', 'Add a box first.',
    'Selected', 'Connected', 'Connecting', 'Disconnected', 'Refresh whiteboard'],
  fr: ['Glissez vers un autre bloc ou cliquez sur deux blocs.', 'Ajoutez d’abord un bloc.',
    'Sélection', 'Connecté', 'Connexion en cours', 'Déconnecté', 'Actualiser le tableau'],
  'zh-CN': ['拖到另一个内容框，或依次单击两个内容框。', '请先添加内容框。',
    '已选择', '已连接', '正在连接', '连接已断开', '刷新白板'],
  ru: ['Перетащите на другой блок или нажмите на два блока.', 'Сначала добавьте блок.',
    'Выбрано', 'Подключено', 'Подключение', 'Соединение прервано', 'Обновить доску'],
};

export function useWhiteboardHints() {
  const [connect, empty, selected, live, connecting, offline, refresh] = hints[useUiLanguage()];
  return { connect, empty, selected, live, connecting, offline, refresh };
}
