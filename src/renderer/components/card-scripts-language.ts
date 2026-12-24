import type { LanguagePreference } from '../language';
import type { ScriptKind } from '../../shared/card-scripts';

type Copy = [de: string, en: string, fr: string, zh: string, ru: string];
const order: LanguagePreference[] = ['de', 'en', 'fr', 'zh-CN', 'ru'];

const copy = {
  title: ['Eigene Skripte', 'Your own scripts', 'Tes scripts', '自定义脚本', 'Свои скрипты'],
  hint: ['Sie starten nur in der Fassung, die du freigegeben hast.', 'They start only in the version you approved.', 'Ils ne démarrent que dans la version que tu as approuvée.', '它们只以你批准的版本启动。', 'Они запускаются только в одобренной тобой версии.'],
  prepare: ['Vorbereiten', 'Prepare', 'Préparer', '准备', 'Подготовка'],
  stop: ['Stoppen', 'Stop', 'Arrêter', '停止', 'Остановка'],
  prepareHint: ['Läuft einmal, bevor der erste Agent in einem neuen Ordner startet.', 'Runs once before the first agent starts in a new folder.', 'S’exécute une fois avant que le premier agent démarre dans un nouveau dossier.', '在首个智能体于新文件夹中启动前运行一次。', 'Запускается один раз до старта первого агента в новой папке.'],
  stopHint: ['Läuft, bevor du einen Arbeitsordner entfernst.', 'Runs before you remove a card folder.', 'S’exécute avant que tu supprimes un dossier.', '在你移除卡片文件夹之前运行。', 'Запускается перед удалением папки карточки.'],
  prepareNote: ['Läuft nur, wenn du die Karte selbst startest, nicht aus der Warteschlange oder einem Workflow.', 'Runs only if you start the card yourself, not from the queue or a workflow.', 'S’exécute seulement si tu démarres la carte toi-même, pas depuis la file d’attente ni un workflow.', '仅在你亲自启动卡片时运行，不会由队列或工作流触发。', 'Выполняется, только если карточку запускаешь ты, а не очередь или рабочий процесс.'],
  stopNote: ['Solange es dieses Skript gibt, räumt Branchloom nicht automatisch auf.', 'As long as this script exists, Branchloom does not clean up automatically.', 'Tant que ce script existe, Branchloom ne nettoie pas automatiquement.', '只要存在此脚本，Branchloom 就不会自动清理。', 'Пока есть этот скрипт, Branchloom не выполняет автоматическую очистку.'],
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
