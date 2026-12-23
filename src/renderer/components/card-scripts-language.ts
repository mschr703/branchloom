import type { LanguagePreference } from '../language';
import type { ScriptKind } from '../../shared/card-scripts';

type Copy = [de: string, en: string, fr: string, zh: string, ru: string];
const order: LanguagePreference[] = ['de', 'en', 'fr', 'zh-CN', 'ru'];

const copy = {
  title: ['Eigene Skripte für Arbeitsordner', 'Your own scripts for card folders', 'Tes scripts pour les dossiers des cartes', '用于卡片文件夹的自定义脚本', 'Свои скрипты для папок карточек'],
  hint: ['Sie gelten nur auf diesem Gerät und starten nur in der Fassung, die du freigegeben hast.', 'They apply only on this device and start only in the version you approved.', 'Ils ne valent que sur cet appareil et ne démarrent que dans la version que tu as approuvée.', '它们仅在此设备上有效，且只以你批准的版本启动。', 'Они действуют только на этом устройстве и запускаются только в одобренной тобой версии.'],
  prepare: ['Vorbereiten', 'Prepare', 'Préparer', '准备', 'Подготовка'],
  stop: ['Stoppen', 'Stop', 'Arrêter', '停止', 'Остановка'],
  prepareHint: ['Läuft einmal in einem neuen Arbeitsordner, bevor der erste Agent darin startet. Nur wenn du die Karte selbst startest. Warteschlange, Abläufe und Team starten kein Skript.',
    'Runs once in a new card folder before the first agent starts in it. Only if you start the card yourself. The queue, workflows and the team never start a script.',
    'S’exécute une fois dans un nouveau dossier, avant que le premier agent y démarre. Seulement si tu démarres la carte toi-même. La file d’attente, les workflows et l’équipe ne lancent aucun script.',
    '在新的卡片文件夹中，于首个智能体启动前运行一次。仅当你亲自启动卡片时才会运行。队列、工作流和团队不会启动脚本。',
    'Запускается один раз в новой папке до старта первого агента. Только если карточку запускаешь ты. Очередь, процессы и команда скрипты не запускают.'],
  stopHint: ['Läuft im Arbeitsordner, bevor du ihn entfernst. Solange es ein Stoppskript gibt, lässt das automatische Aufräumen alle Ordner stehen.',
    'Runs in the card folder before you remove it. As long as there is a stop script, the automatic cleanup leaves all folders alone.',
    'S’exécute dans le dossier avant que tu le supprimes. Tant qu’il existe un script d’arrêt, le nettoyage automatique laisse tous les dossiers en place.',
    '在你移除卡片文件夹之前于其中运行。只要存在停止脚本，自动清理就会保留所有文件夹。',
    'Запускается в папке перед тем, как ты её удалишь. Пока есть скрипт остановки, автоматическая очистка не трогает папки.'],
  add: ['Skript hinzufügen', 'Add script', 'Ajouter un script', '添加脚本', 'Добавить скрипт'],
  change: ['Ändern', 'Change', 'Modifier', '更改', 'Изменить'],
  remove: ['Entfernen', 'Remove', 'Supprimer', '移除', 'Удалить'],
  field: ['Befehle zum {0}', 'Commands for “{0}”', 'Commandes pour « {0} »', '“{0}”的命令', 'Команды: {0}'],
  fieldHint: ['Ein Befehl pro Zeile. Jeder startet im Arbeitsordner. Schlägt einer fehl, folgt keiner mehr.', 'One command per line. Each starts in the card folder. If one fails, none of the others follow.', 'Une commande par ligne. Chacune démarre dans le dossier de la carte. Si l’une échoue, les suivantes ne démarrent pas.', '每行一条命令。每条都在卡片文件夹中启动。如果其中一条失败，后面的不再执行。', 'По одной команде в строке. Каждая запускается в папке карточки. Если одна завершится с ошибкой, следующие не запустятся.'],
  check: ['Fassung prüfen', 'Review version', 'Vérifier la version', '检查版本', 'Проверить версию'],
  cancel: ['Abbrechen', 'Cancel', 'Annuler', '取消', 'Отмена'],
  review: ['Diese Fassung freigeben?', 'Approve this version?', 'Approuver cette version ?', '批准此版本？', 'Одобрить эту версию?'],
  reviewCard: ['Diese Fassung aus „{0}“ freigeben?', 'Approve this version from “{0}”?', 'Approuver cette version de « {0} » ?', '批准来自“{0}”的此版本？', 'Одобрить эту версию из «{0}»?'],
  files: ['Diese Dateien des Repositories gehören dazu. Ändert sich eine, startet nichts, bis du neu prüfst. Was sie selbst aufrufen, prüft Branchloom nicht.',
    'These files of the repository belong to it. If one changes, nothing starts until you review again. Branchloom does not check what they call themselves.',
    'Ces fichiers du dépôt en font partie. Si l’un change, rien ne démarre avant une nouvelle vérification. Branchloom ne vérifie pas ce qu’ils appellent eux-mêmes.',
    '这些仓库文件属于该版本。如果其中任何一个发生变化，在你重新检查之前不会启动。Branchloom 不检查它们自身调用的内容。',
    'Эти файлы репозитория входят в версию. Если один из них изменится, ничего не запустится до новой проверки. Что они вызывают сами, Branchloom не проверяет.'],
  noFiles: ['Der Text nennt keine Datei des Repositories.', 'The text names no file of the repository.', 'Le texte ne nomme aucun fichier du dépôt.', '文本未提及仓库中的任何文件。', 'В тексте не назван ни один файл репозитория.'],
  scripts: ['{0}, nur die Skripte', '{0}, scripts only', '{0}, scripts uniquement', '{0}，仅脚本部分', '{0}, только скрипты'],
  approve: ['Genau diese Fassung freigeben', 'Approve exactly this version', 'Approuver exactement cette version', '仅批准此版本', 'Одобрить именно эту версию'],
  approved: ['Freigegeben am {0}', 'Approved on {0}', 'Approuvé le {0}', '批准于 {0}', 'Одобрено {0}'],
  prepareRuns: ['Das Vorbereitungsskript läuft:', 'The preparation script is running:', 'Le script de préparation est en cours :', '准备脚本正在运行：', 'Выполняется скрипт подготовки:'],
  stopRuns: ['Das Stoppskript läuft:', 'The stop script is running:', 'Le script d’arrêt est en cours :', '停止脚本正在运行：', 'Выполняется скрипт остановки:'],
  end: ['Skript beenden', 'End script', 'Terminer le script', '结束脚本', 'Завершить скрипт'],
  waiting: ['In „{0}“ ist {1} anders als in der freigegebenen Fassung. Das Skript startet dort nicht.', 'In “{0}”, {1} differs from the approved version. The script does not start there.', 'Dans « {0} », {1} diffère de la version approuvée. Le script n’y démarre pas.', '在“{0}”中，{1} 与已批准的版本不同。脚本不会在那里启动。', 'В «{0}» {1} отличается от одобренной версии. Скрипт там не запускается.'],
} satisfies Record<string, Copy> & Record<ScriptKind, Copy>;

export function cardScriptsText(language: LanguagePreference): (key: keyof typeof copy, ...values: string[]) => string {
  const index = order.indexOf(language);
  return (key, ...values) => copy[key][index]!.replace(/\{(\d)\}/g, (_, position: string) => values[Number(position)] ?? '');
}
