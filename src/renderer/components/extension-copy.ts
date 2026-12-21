import type { LanguagePreference } from '../language';

function row(de: string, en: string, fr: string, zh: string, ru: string) {
  return { de, en, fr, 'zh-CN': zh, ru };
}

export const extensionsLabel = row('Erweiterungen','Extensions','Extensions','扩展','Расширения');
const copy = {
  title: extensionsLabel,
  close: row('Schließen','Close','Fermer','关闭','Закрыть'),
  device: row('Kostenlos · Auf diesem Gerät','Free · On this device','Gratuit · Sur cet appareil','免费 · 仅限此设备','Бесплатно · На этом устройстве'),
  catalog: row('Alle','All','Toutes','全部','Все'),
  installed: row('Installiert','Installed','Installées','已安装','Установленные'),
  search: row('Erweiterungen durchsuchen','Search extensions','Rechercher des extensions','搜索扩展','Поиск расширений'),
  studio: row('Modelle aus Roblox Studio unter „Ergebnisse“ ansehen.','Preview models from Roblox Studio in Results.','Afficher les modèles du Studio connecté dans Résultats.','在结果中查看已连接 Studio 的模型。','Просмотр моделей из подключённой Studio в результатах.'),
  report: row('Dateitypen im letzten lokalen Commit unter Ergebnisse anzeigen.','Show file types from the latest local commit in Results.','Afficher les types de fichiers du dernier commit local dans Résultats.','在结果中显示最近一次本地提交的文件类型。','Показать типы файлов последнего локального коммита в результатах.'),
  discovery: row('Offene Studio-Fenster auf diesem Gerät finden.','Find open Studio windows on this device.','Détecter les fenêtres Studio ouvertes sur cet appareil.','查找此设备上打开的 Studio 窗口。','Найти открытые окна Studio на этом устройстве.'),
  selection: row('Ein festes Luau-Skript liest per MCP das ausgewählte Objekt samt Unterobjekten, Geometrie und Texturen. Die Vorschau bleibt lokal.','A fixed read-only Luau script loads the selected object, descendants, geometry and textures over MCP. The preview stays local.','Un script Luau fixe lit via MCP l’objet, ses descendants, géométries et textures. L’aperçu reste local.','固定的只读 Luau 脚本通过 MCP 读取所选对象、子对象、几何和纹理。预览保留在本地。','Скрипт Luau только читает объект, его потомков, геометрию и текстуры через MCP. Просмотр локальный.'),
  git: row('Dateinamen im lokalen Git-Stand lesen. Inhalte bleiben ungelesen.','Read local Git filenames only. File contents stay private.','Lire uniquement les noms de fichiers Git locaux.','仅读取本地 Git 文件名。','Читать только имена файлов в локальном Git.'),
  access: row('Benötigter Zugriff','Required access','Accès requis','所需权限','Необходимый доступ'),
  install: row('Installieren','Install','Installer','安装','Установить'),
  allow: row('Zulassen und installieren','Allow and install','Autoriser et installer','允许并安装','Разрешить и установить'),
  enable: row('Aktivieren','Enable','Activer','启用','Включить'),
  disable: row('Deaktivieren','Disable','Désactiver','禁用','Отключить'),
  remove: row('Entfernen','Remove','Retirer','移除','Удалить'),
  review: row('Aktualisierung prüfen','Review update','Vérifier la mise à jour','检查更新','Проверить обновление'),
  cancel: row('Abbrechen','Cancel','Annuler','取消','Отмена'),
  error: row('Erweiterungen konnten nicht aktualisiert werden.','Unable to refresh extensions.','Impossible d’actualiser les extensions.','无法刷新扩展。','Не удалось обновить расширения.'),
  empty: row('Keine passenden Erweiterungen.','No matching extensions.','Aucune extension correspondante.','没有匹配的扩展。','Нет подходящих расширений.'),
};
export const extensionCopy = (language: LanguagePreference) => (key: keyof typeof copy) => copy[key][language];
