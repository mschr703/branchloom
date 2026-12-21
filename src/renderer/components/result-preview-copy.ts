import type { LanguagePreference } from '../language';

const labels = {
  title: ['Ergebnisse', 'Results', 'Résultats', '结果', 'Результаты'],
  models: ['3D-Modelle', '3D models', 'Modèles 3D', '3D 模型', '3D-модели'],
  web: ['Website', 'Website', 'Site web', '网站', 'Сайт'],
  checks: ['Prüfungen', 'Checks', 'Vérifications', '检查', 'Проверки'],
  current: ['Projektordner', 'Project folder', 'Dossier du projet', '项目文件夹', 'Папка проекта'],
  team: ['Lokale Teamkopie', 'Local team checkout', 'Copie locale d’équipe', '本地团队副本', 'Локальная копия команды'],
  draft: ['Entwurf', 'Draft', 'Brouillon', '草稿', 'Черновик'],
  source: ['Modellquelle', 'Model source', 'Source des modèles', '模型来源', 'Источник модели'],
  connect: ['Studio verbinden', 'Connect Studio', 'Connecter Studio', '连接 Studio', 'Подключить Studio'],
  search: ['Studio suchen', 'Find Studio', 'Rechercher Studio', '查找 Studio', 'Найти Studio'],
  disconnect: ['Trennen', 'Disconnect', 'Déconnecter', '断开连接', 'Отключить'],
  loading: ['Modelle werden gelesen …', 'Reading models…', 'Lecture des modèles…', '正在读取模型…', 'Загрузка моделей…'],
  files: ['Speichere GLB oder glTF mit PNG/JPEG im Projektordner', 'Save GLB or glTF with PNG/JPEG in the project folder', 'Enregistrez GLB ou glTF avec PNG/JPEG dans le dossier du projet', '将含 PNG/JPEG 的 GLB 或 glTF 保存到项目文件夹', 'Сохраните GLB или glTF с PNG/JPEG в папке проекта'],
  hint: ['In Roblox Studio liest Branchloom nur Workspace.BranchloomPreview im gewählten lokalen Fenster. Die Vorschau bleibt auf diesem Gerät.', 'Branchloom reads only Workspace.BranchloomPreview in the selected local Roblox Studio window. The preview stays on this device.', 'Seul Workspace.BranchloomPreview de la fenêtre Roblox Studio locale choisie est lu. L’aperçu reste sur cet appareil.', '仅读取所选本地 Roblox Studio 窗口中的 Workspace.BranchloomPreview。预览保留在此设备。', 'Читается только Workspace.BranchloomPreview в выбранном локальном окне Roblox Studio. Просмотр остаётся на устройстве.'],
  missing: ['Öffne eine lokale .rbxl- oder .rbxlx-Datei in Studio und aktiviere den MCP-Server im Bearbeitungsmodus.', 'Open a local .rbxl or .rbxlx file in Studio and enable the MCP server in Edit mode.', 'Ouvrez un fichier local .rbxl ou .rbxlx dans Studio et activez le serveur MCP en mode édition.', '在 Studio 编辑模式中打开本地 .rbxl 或 .rbxlx 文件并启用 MCP 服务器。', 'Откройте локальный .rbxl или .rbxlx в Studio и включите MCP-сервер в режиме редактирования.'],
  offline: ['Studio ist nicht mehr erreichbar. Wähle das Fenster erneut.', 'Studio is unavailable. Select the window again.', 'Studio indisponible. Sélectionnez à nouveau la fenêtre.', 'Studio 不可用，请重新选择窗口。', 'Studio недоступна. Выберите окно снова.'],
  invalid: ['Die Studio-Antwort war ungültig oder zu groß. Exportiere das Modell als glTF.', 'The Studio response was invalid or too large. Export the model as glTF.', 'Réponse de Studio trop grande ou invalide. Exportez en glTF.', 'Studio 响应无效或过大。请导出 glTF。', 'Недопустимый или слишком большой ответ Studio. Экспортируйте glTF.'],
  empty: ['Keine unterstützten Modelle in Workspace.BranchloomPreview.', 'No supported models in Workspace.BranchloomPreview.', 'Aucun modèle pris en charge dans Workspace.BranchloomPreview.', 'Workspace.BranchloomPreview 中无支持的模型。', 'В Workspace.BranchloomPreview нет поддерживаемых моделей.'],
  partial: ['Einige Modelle oder Texturen fehlen. Prüfe den Export und die Dateigröße.', 'Some models or textures are unavailable. Check the export and file size.', 'Modèles ou textures manquants. Vérifiez l’export et la taille.', '部分模型或纹理缺失。请检查导出和大小。', 'Часть моделей или текстур недоступна. Проверьте экспорт и размер.'],
  denied: ['Für diese Quelle fehlt eine verfügbare, freigegebene Arbeitskopie.', 'This source needs an available authorized checkout.', 'Une copie autorisée est requise pour cette source.', '此来源需要已授权的工作副本。', 'Для этого источника нужна доступная рабочая копия с разрешением.'],
  folder: ['Dieser Kartenentwurf enthält keine Modelle in BranchloomPreview.', 'This card draft has no models in BranchloomPreview.', 'Aucun modèle dans BranchloomPreview pour ce brouillon.', '此卡片草稿的 BranchloomPreview 中没有模型。', 'В BranchloomPreview этого черновика нет моделей.'],
  shared: ['Das Team sieht eingecheckte Dateien nach der Git-Aktualisierung.', 'Teammates see committed files after updating Git.', 'L’équipe voit les fichiers validés après la mise à jour Git.', '团队更新 Git 后可见已提交的文件。', 'Команда видит файлы после обновления Git.'],
} as const;

export const resultPreviewCopy = (language: LanguagePreference) =>
  (key: keyof typeof labels) => labels[key][({ de: 0, en: 1, fr: 2, 'zh-CN': 3, ru: 4 } as const)[language]];
