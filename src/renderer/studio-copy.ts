import type { LanguagePreference } from './language';

/** A team can work only on its own local development file on this device. */
export const canSelectStudioGame = (shared: boolean, key: string) => !shared || key.startsWith('file:');

function line(de: string, en: string, fr: string, zh: string, ru: string) {
  return { de, en, fr, 'zh-CN': zh, ru };
}

const labels = {
  localCopy: line('Lokale Spielkopie für dieses Gerät', 'Local game copy for this device', 'Copie locale du jeu sur cet appareil', '此设备上的本地游戏副本', 'Локальная копия игры на этом устройстве'),
  openCopy: line('Speichere eine eigene Kopie als Datei und öffne sie in Studio. Teamagenten können Online-Spiele nicht bearbeiten.',
    'Save your own copy as a file and open it in Studio. Team agents cannot edit online games.',
    'Enregistrez votre copie dans un fichier et ouvrez-la dans Studio. Les agents d’équipe ne peuvent pas modifier les jeux en ligne.',
    '将自己的副本保存到文件并在 Studio 中打开。团队代理无法编辑在线游戏。', 'Сохраните свою копию в файл и откройте его в Studio. Агенты команды не могут изменять онлайн-игры.'),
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
export const studioCopy = (language: LanguagePreference) => (key: keyof typeof labels) => labels[key][language];
