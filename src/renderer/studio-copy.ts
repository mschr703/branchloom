import type { LanguagePreference } from './language';

/** A team can work only on its own local development file on this device. */
export const canSelectStudioGame = (shared: boolean, key: string) => !shared || key.startsWith('file:');

function line(de: string, en: string, fr: string, zh: string, ru: string) {
  return { de, en, fr, 'zh-CN': zh, ru };
}

const labels = {
  localCopy: line('Lokale Spielkopie für dieses Gerät', 'Local game copy for this device', 'Copie locale du jeu sur cet appareil', '此设备上的本地游戏副本', 'Локальная копия игры на этом устройстве'),
  personal: line('Speichere dein Spiel in Studio als Datei und erstelle für Modelle hier eine Entwicklungskopie. Agenten mit Studio-Zugriff arbeiten direkt am ausgewählten Spiel.',
    'Save your game to a file in Studio, then create a development copy here for placing models. Agents with Studio access work directly on the selected game.',
    'Enregistrez le jeu dans un fichier dans Studio, puis créez ici une copie de développement pour placer des modèles. Les agents ayant accès à Studio travaillent directement sur le jeu sélectionné.',
    '请先在 Studio 中将游戏保存为文件，再在此创建用于放置模型的开发副本。有 Studio 访问权限的智能体会直接修改所选游戏。',
    'Сохраните игру в Studio в файл, затем создайте здесь копию для размещения моделей. Агенты с доступом к Studio работают прямо в выбранной игре.'),
  unchanged: line('Beim Kopieren bleiben Spielauswahl und Agentenrechte unverändert.',
    'Copying leaves the selected game and agent permissions unchanged.',
    'La copie ne modifie ni le jeu sélectionné ni les autorisations des agents.',
    '创建副本不会更改所选游戏或智能体权限。', 'При копировании выбор игры и права агентов не меняются.'),
  changed: line('Das Projekt hat sich geändert. Öffne die Studio-Freigaben erneut.',
    'The project changed. Reopen Studio permissions.',
    'Le projet a changé. Rouvrez les autorisations Studio.',
    '项目已更改。请重新打开 Studio 权限设置。', 'Проект изменился. Откройте разрешения Studio заново.'),
  openCopy: line('Öffne die Entwicklungskopie dieses Projekts in Studio oder erstelle sie in den Studio-Freigaben. Teamagenten können Online-Spiele nicht bearbeiten.',
    'Open this project’s development copy in Studio or create one in Studio permissions. Team agents cannot edit online games.',
    'Ouvrez la copie de développement du projet dans Studio ou créez-en une dans les autorisations Studio. Les agents de l’équipe ne peuvent pas modifier les jeux en ligne.',
    '在 Studio 中打开此项目的开发副本，或在 Studio 权限设置中创建一个。团队智能体无法编辑在线游戏。',
    'Откройте копию проекта для разработки в Studio или создайте её в разрешениях Studio. Агенты команды не могут изменять онлайн-игры.'),
  create: line('Entwicklungskopie erstellen', 'Create development copy', 'Créer une copie de développement', '创建开发副本', 'Создать копию для разработки'),
  creating: line('Kopie wird erstellt …', 'Creating copy…', 'Création de la copie…', '正在创建副本…', 'Создаётся копия…'),
  created: line('Öffne „{0}“ in Roblox Studio und wähle die Kopie dann hier aus.',
    'Open “{0}” in Roblox Studio, then select the copy here.',
    'Ouvrez « {0} » dans Roblox Studio, puis sélectionnez cette copie ici.',
    '在 Roblox Studio 中打开“{0}”，然后在此处选择该副本。', 'Откройте «{0}» в Roblox Studio, затем выберите эту копию здесь.'),
  failed: line('Die Kopie konnte nicht erstellt werden. Prüfe, ob die Spieldatei lesbar ist und genug Speicherplatz frei ist.',
    'Could not create the copy. Check that the game file is readable and you have enough disk space.',
    'Impossible de créer la copie. Vérifiez que le fichier du jeu est lisible et que vous avez assez d’espace disque.',
    '无法创建副本。请确认游戏文件可读且磁盘空间充足。', 'Не удалось создать копию. Проверьте, доступен ли файл игры для чтения и достаточно ли места на диске.'),
  oldWindow: line('{0} (voriges Fenster)', '{0} (previous window)', '{0} (fenêtre précédente)', '{0}（之前的窗口）', '{0} (предыдущее окно)'),
  reselect: line('Ein anderes Studio-Fenster zeigt eine Datei mit demselben Namen. Wähle die offene Kopie erneut aus.',
    'A file with the same name is open in another Studio window. Select the open copy again.',
    'Un fichier du même nom est ouvert dans une autre fenêtre Studio. Sélectionnez à nouveau la copie ouverte.',
    '另一个 Studio 窗口中打开了同名文件。请重新选择打开的副本。', 'В другом окне Studio открыт одноимённый файл. Снова выберите открытую копию.'),
  grants: line('Die Auswahl gilt nur hier. Die Rechte für Codex und Claude Code legst du für jedes Gerät einzeln fest.',
    'This choice applies here only. Set Codex and Claude Code permissions separately on each device.',
    'Ce choix s’applique ici uniquement. Réglez les droits de Codex et Claude Code sur chaque appareil.',
    '此选择仅适用于本设备。请在每台设备上分别设置 Codex 和 Claude Code 权限。', 'Выбор действует только здесь. Разрешения для Codex и Claude Code задаются на каждом устройстве отдельно.'),
  studioRights: line('Studio-Freigaben öffnen', 'Open Studio permissions', 'Autorisations Studio', '打开 Studio 权限设置', 'Разрешения Studio'),
  replace: line('Dieses Online-Spiel ist noch verbunden. Wähle eine lokale Kopie oder „Nicht verwenden“, um die Verknüpfung zu entfernen.',
    'This online game is still linked. Select a local copy or choose “Do not use” to remove the link.',
    'Ce jeu en ligne est encore lié. Choisissez une copie locale ou « Ne pas utiliser » pour supprimer le lien.',
    '此在线游戏仍已关联。请选择本地副本，或选择“不使用”来移除关联。', 'Онлайн-игра всё ещё подключена. Выберите локальную копию или «Не использовать», чтобы отключить её.'),
};
export const studioCopy = (language: LanguagePreference) => (key: keyof typeof labels, file = '') =>
  labels[key][language].replace('{0}', () => file);
